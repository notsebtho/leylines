import { describe, expect, it } from 'vitest';
import { createAuth, evaluateAccess, loadAuthConfig, parseCookies } from './auth';
import { openDb, type UserRecord } from './db';

const baseUser = (overrides: Partial<UserRecord> = {}): UserRecord => ({
  id: '100',
  username: 'alice',
  discordName: 'AliceNick',
  portalBind: null,
  homeZone: null,
  flatView: false,
  showAllTimers: false,
  displayName: 'AliceNick',
  avatar: null,
  guilds: ['g1'],
  roles: [],
  guildOwner: false,
  accessToken: null,
  refreshToken: null,
  tokenExpiresAt: null,
  rolesCheckedAt: Date.now(),
  updatedAt: Date.now(),
  ...overrides,
});

describe('access evaluation', () => {
  it('grants edit to guild members when no role gates are configured', () => {
    const cfg = loadAuthConfig({ DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 'sec', DISCORD_GUILD_ID: 'g1' });
    expect(evaluateAccess(baseUser(), cfg, [])).toBe('edit');
    expect(evaluateAccess(baseUser({ guilds: ['other'] }), cfg, [])).toBe('none');
  });

  it('enforces view/edit/admin role gates inside the guild', () => {
    const cfg = loadAuthConfig({
      DISCORD_CLIENT_ID: 'id',
      DISCORD_CLIENT_SECRET: 'sec',
      DISCORD_GUILD_ID: 'g1',
      DISCORD_VIEW_ROLE_IDS: 'r-view',
      DISCORD_EDIT_ROLE_IDS: 'r-edit',
      DISCORD_ADMIN_ROLE_IDS: 'r-admin',
    });
    expect(evaluateAccess(baseUser({ roles: [] }), cfg, [])).toBe('none');
    expect(evaluateAccess(baseUser({ roles: ['r-view'] }), cfg, [])).toBe('view');
    expect(evaluateAccess(baseUser({ roles: ['r-view', 'r-edit'] }), cfg, [])).toBe('edit');
    expect(evaluateAccess(baseUser({ roles: ['r-admin'] }), cfg, [])).toBe('admin');
    expect(evaluateAccess(baseUser({ guilds: ['other'], roles: ['r-admin'] }), cfg, [])).toBe('none');
  });

  it('grants admin to guild owner, DISCORD_ADMIN_USER_IDS, and map_access DB rules', () => {
    const cfg = loadAuthConfig({
      DISCORD_CLIENT_ID: 'id',
      DISCORD_CLIENT_SECRET: 'sec',
      DISCORD_GUILD_ID: 'g1',
      DISCORD_VIEW_ROLE_IDS: 'r-view',
      DISCORD_ADMIN_USER_IDS: '999',
    });
    expect(evaluateAccess(baseUser({ guildOwner: true }), cfg, [])).toBe('admin');
    expect(evaluateAccess(baseUser({ id: '999', guilds: [] }), cfg, [])).toBe('admin');
    expect(evaluateAccess(baseUser({ id: '200', guilds: ['g2'] }), cfg, [{ subjectType: 'guild', subjectId: 'g2', level: 'view' }])).toBe('view');
  });

  it('parses cookies cleanly', () => {
    expect(parseCookies('a=1; leylines_session=abc%20123; empty=')).toEqual({ a: '1', leylines_session: 'abc 123', empty: '' });
  });

  it('authenticates API_KEY for view/edit but blocks invalid keys and admin actions', async () => {
    const db = openDb(':memory:');
    const cfg = loadAuthConfig({ NODE_ENV: 'production', API_KEY: 'super-secret-key' });
    const auth = createAuth(db, cfg);
    const makeReply = () => {
      const r: any = { statusCode: 200, payload: null, code(c: number) { this.statusCode = c; return this; }, send(p: any) { this.payload = p; return this; } };
      return r;
    };

    const rOk = makeReply();
    const u1 = await auth.requireMapAccess({ headers: { authorization: 'Bearer super-secret-key' } } as any, rOk, 'main', 'edit');
    expect(u1?.access).toBe('edit');
    expect(rOk.statusCode).toBe(200);

    const rHeader = makeReply();
    const u2 = await auth.requireMapAccess({ headers: { 'x-api-key': 'super-secret-key' } } as any, rHeader, 'main', 'view');
    expect(u2?.access).toBe('edit');

    const rBad = makeReply();
    expect(await auth.requireMapAccess({ headers: { authorization: 'Bearer wrong' } } as any, rBad, 'main', 'edit')).toBeNull();
    expect(rBad.statusCode).toBe(401);

    const rAdmin = makeReply();
    expect(await auth.requireMapAccess({ headers: { 'x-api-key': 'super-secret-key' } } as any, rAdmin, 'main', 'admin')).toBeNull();
    expect(rAdmin.statusCode).toBe(403);
  });
});

describe('automatic Discord role refresh without relogin', () => {
  const mkCfg = () =>
    loadAuthConfig({
      DISCORD_CLIENT_ID: 'cid',
      DISCORD_CLIENT_SECRET: 'csec',
      DISCORD_GUILD_ID: 'g1',
      DISCORD_VIEW_ROLE_IDS: 'r-view',
      DISCORD_EDIT_ROLE_IDS: 'r-edit',
    });

  const makeReply = () => {
    const r: any = { statusCode: 200, payload: null, code(c: number) { this.statusCode = c; return this; }, send(p: any) { this.payload = p; return this; } };
    return r;
  };

  it('picks up newly granted roles and revoked roles automatically via stored OAuth tokens', async () => {
    const db = openDb(':memory:');
    const cfg = mkCfg();

    let liveRoles: string[] = [];
    const fetchMock = (async (url: string) => {
      if (url.endsWith('/users/@me/guilds')) {
        return new Response(JSON.stringify([{ id: 'g1', owner: false }]), { status: 200 });
      }
      if (url.endsWith('/users/@me/guilds/g1/member')) {
        return new Response(JSON.stringify({ nick: 'Alice', roles: liveRoles }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    const auth = createAuth(db, cfg, { roleRefreshTtlMs: 1000, manualRefreshCooldownMs: 0, fetchFn: fetchMock });
    // User signed in before having any role
    db.upsertUser({
      id: 'u1',
      username: 'alice',
      discordName: 'Alice',
      avatar: null,
      guilds: ['g1'],
      roles: [],
      guildOwner: false,
      accessToken: 'tok-1',
      refreshToken: 'ref-1',
      tokenExpiresAt: Date.now() + 3600_000,
      rolesCheckedAt: Date.now() - 5000,
    });
    const session = db.createSession('u1', 60_000);
    const req = { headers: { cookie: `leylines_session=${session}` } } as any;

    // Initially blocked (no role)
    const r0 = makeReply();
    expect(await auth.requireMapAccess(req, r0, 'main', 'view')).toBeNull();
    expect(r0.statusCode).toBe(403);

    // Officer grants avaread (r-view) in Discord -> force refresh unlocks view without relog!
    liveRoles = ['r-view'];
    db.touchRolesCheckedAt('u1', Date.now() - 5000);
    const r1 = makeReply();
    const uView = await auth.requireMapAccess(req, r1, 'main', 'view');
    expect(uView?.access).toBe('view');
    const r1Edit = makeReply();
    expect(await auth.requireMapAccess(req, r1Edit, 'main', 'edit')).toBeNull();
    expect(r1Edit.statusCode).toBe(403);

    // Officer grants avaadd (r-edit) -> edit unlocks automatically
    liveRoles = ['r-view', 'r-edit'];
    db.touchRolesCheckedAt('u1', Date.now() - 5000);
    const r2 = makeReply();
    const uEdit = await auth.requireMapAccess(req, r2, 'main', 'edit');
    expect(uEdit?.access).toBe('edit');

    // Officer removes both roles -> user is automatically locked out on next refresh!
    liveRoles = [];
    db.touchRolesCheckedAt('u1', Date.now() - 5000);
    const r3 = makeReply();
    expect(await auth.requireMapAccess(req, r3, 'main', 'view')).toBeNull();
    expect(r3.statusCode).toBe(403);
    expect(await auth.stillHasViewAccess(req, 'main')).toBe(false);
  });

  it('renews an expired access_token using refresh_token and survives transient Discord 5xx errors', async () => {
    const db = openDb(':memory:');
    const cfg = mkCfg();

    let tokenRenewed = false;
    let failTransient = false;
    const fetchMock = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/oauth2/token')) {
        tokenRenewed = true;
        return new Response(JSON.stringify({ access_token: 'tok-fresh', refresh_token: 'ref-2', expires_in: 3600 }), { status: 200 });
      }
      if (failTransient) return new Response('service unavailable', { status: 503 });
      const authHdr = (init?.headers as Record<string, string>)?.authorization;
      if (authHdr !== 'Bearer tok-fresh') return new Response('unauthorized', { status: 401 });
      if (url.endsWith('/users/@me/guilds')) {
        return new Response(JSON.stringify([{ id: 'g1', owner: false }]), { status: 200 });
      }
      if (url.endsWith('/users/@me/guilds/g1/member')) {
        return new Response(JSON.stringify({ nick: 'Bob', roles: ['r-edit'] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    const auth = createAuth(db, cfg, { roleRefreshTtlMs: 1000, manualRefreshCooldownMs: 0, fetchFn: fetchMock });
    db.upsertUser({
      id: 'u2',
      username: 'bob',
      discordName: 'Bob',
      avatar: null,
      guilds: ['g1'],
      roles: ['r-view'],
      guildOwner: false,
      accessToken: 'tok-expired',
      refreshToken: 'ref-1',
      tokenExpiresAt: Date.now() - 10_000,
      rolesCheckedAt: Date.now() - 5000,
    });
    const session = db.createSession('u2', 60_000);
    const req = { headers: { cookie: `leylines_session=${session}` } } as any;

    const r1 = makeReply();
    const u = await auth.requireMapAccess(req, r1, 'main', 'edit');
    expect(tokenRenewed).toBe(true);
    expect(u?.access).toBe('edit');
    expect(db.getUser('u2')?.refreshToken).toBe('ref-2');

    // Transient 503 from Discord must NOT falsely kick an authorized user out
    failTransient = true;
    db.touchRolesCheckedAt('u2', Date.now() - 5000);
    const r2 = makeReply();
    const uDuringOutage = await auth.requireMapAccess(req, r2, 'main', 'edit');
    expect(uDuringOutage?.access).toBe('edit');
  });
});

describe('db users, sessions, and Discord display names', () => {
  it('preserves user settings across Discord profile refreshes and resolves names in connections & stats', () => {
    const db = openDb(':memory:');
    const u1 = db.upsertUser({
      id: '12345',
      username: 'seb',
      discordName: 'SebDiscord',
      avatar: 'hash',
      guilds: ['g1'],
      roles: ['r1'],
      guildOwner: false,
    });
    expect(u1.displayName).toBe('SebDiscord');

    const token = db.createSession(u1.id, 60_000);
    expect(db.getSessionUser(token)?.id).toBe('12345');

    db.upsert('main', u1.id, { from: 'TNL-001', to: 'TNL-002', size: 7, minutesLeft: 120 });
    expect(db.live('main')[0].createdBy).toBe('SebDiscord');
    expect(db.stats('main', 0)[0]).toMatchObject({ userId: '12345', user: 'SebDiscord', added: 1 });

    // Setting portalBind, homeZone, flatView, and showAllTimers updates user and persists across Discord refreshes
    expect(db.setUserPortalBind(u1.id, '4301')?.portalBind).toBe('4301');
    expect(db.setUserHome(u1.id, 'TNL-193')?.homeZone).toBe('TNL-193');
    expect(db.setUserFlatView(u1.id, true)?.flatView).toBe(true);
    expect(db.setUserShowAllTimers(u1.id, true)?.showAllTimers).toBe(true);

    // Re-logging in via Discord preserves portalBind, homeZone, flatView, and showAllTimers while refreshing Discord nick/roles
    const refreshed = db.upsertUser({
      id: '12345',
      username: 'seb',
      discordName: 'SebNewNick',
      avatar: 'hash2',
      guilds: ['g1'],
      roles: ['r1', 'r2'],
      guildOwner: true,
    });
    expect(refreshed.portalBind).toBe('4301');
    expect(refreshed.homeZone).toBe('TNL-193');
    expect(refreshed.flatView).toBe(true);
    expect(refreshed.showAllTimers).toBe(true);
    expect(refreshed.displayName).toBe('SebNewNick');
    expect(refreshed.roles).toEqual(['r1', 'r2']);
    expect(db.live('main')[0].createdBy).toBe('SebNewNick');
    expect(db.stats('main', 0)[0]).toMatchObject({ userId: '12345', user: 'SebNewNick', added: 1 });

    // Logout revokes session
    db.deleteSession(token);
    expect(db.getSessionUser(token)).toBeNull();
  });
});

describe('wrong-entry flag admin review', () => {
  it('holds non-admin wrong flags for admin review without lowering accuracy until confirmed', () => {
    const db = openDb(':memory:');
    db.upsertUser({ id: 'mapper', username: 'mapper', discordName: 'Mapper', avatar: null, guilds: ['g1'], roles: [], guildOwner: false });
    db.upsertUser({ id: 'troll', username: 'troll', discordName: 'Troll', avatar: null, guilds: ['g1'], roles: [], guildOwner: false });
    db.upsertUser({ id: 'admin', username: 'admin', discordName: 'Admin', avatar: null, guilds: ['g1'], roles: [], guildOwner: true });

    const c1 = db.upsert('main', 'mapper', { from: 'TNL-001', to: 'TNL-002', size: 7, minutesLeft: 120 }).conn;
    const c2 = db.upsert('main', 'mapper', { from: 'TNL-002', to: 'TNL-003', size: 20, minutesLeft: 120 }).conn;
    const c3 = db.upsert('main', 'mapper', { from: 'TNL-003', to: 'TNL-004', size: 7, minutesLeft: 120 }).conn;
    const c4 = db.upsert('main', 'mapper', { from: 'TNL-004', to: 'TNL-005', size: 7, minutesLeft: 120 }).conn;

    // Non-admin flags c1 and c2 as wrong: both leave live map immediately, queued for review, accuracy stays 100%
    expect(db.remove('main', 'troll', c1.id, 'wrong', { isAdmin: false })).toBe(true);
    expect(db.remove('main', 'troll', c2.id, 'wrong', { isAdmin: false })).toBe(true);
    expect(db.live('main').map((c) => c.id)).toEqual([c3.id, c4.id]);

    const pending = db.pendingFlags('main');
    expect(pending).toHaveLength(2);
    expect(pending[0]).toMatchObject({ flaggedBy: 'Troll', createdBy: 'Mapper' });
    expect(db.stats('main', 0).find((s) => s.userId === 'mapper')).toMatchObject({ added: 4, flaggedWrong: 0, accuracy: 1 });

    // Admin dismisses first flag -> accuracy still 100%
    const flagC1 = pending.find((f) => f.connectionId === c1.id)!;
    const flagC2 = pending.find((f) => f.connectionId === c2.id)!;
    expect(db.reviewFlag('main', flagC1.id, 'admin', 'dismiss')).toBe(true);
    expect(db.reviewFlag('main', flagC1.id, 'admin', 'approve')).toBe(false); // cannot double-review
    expect(db.pendingFlags('main')).toHaveLength(1);
    expect(db.stats('main', 0).find((s) => s.userId === 'mapper')).toMatchObject({ flaggedWrong: 0, accuracy: 1 });

    // Admin confirms second flag -> accuracy drops to 3/4 (75%)
    expect(db.reviewFlag('main', flagC2.id, 'admin', 'approve')).toBe(true);
    expect(db.pendingFlags('main')).toHaveLength(0);
    expect(db.stats('main', 0).find((s) => s.userId === 'mapper')).toMatchObject({ flaggedWrong: 1, accuracy: 0.75 });

    // Admin directly flagging c3 as wrong auto-approves immediately (2/4 = 50%), no pending item
    expect(db.remove('main', 'admin', c3.id, 'wrong', { isAdmin: true })).toBe(true);
    expect(db.pendingFlags('main')).toHaveLength(0);
    expect(db.stats('main', 0).find((s) => s.userId === 'mapper')).toMatchObject({ flaggedWrong: 2, accuracy: 0.5 });

    // Mapper flagging their own entry c4 removes it without creating a pending review or changing accuracy
    expect(db.remove('main', 'mapper', c4.id, 'wrong', { isAdmin: false })).toBe(true);
    expect(db.pendingFlags('main')).toHaveLength(0);
    expect(db.stats('main', 0).find((s) => s.userId === 'mapper')).toMatchObject({ flaggedWrong: 2, accuracy: 0.5 });
  });
});

describe('shared zone notes', () => {
  it('stores zone-scoped notes with author/timestamp and restricts deletion to author or admin', () => {
    const db = openDb(':memory:');
    db.upsertUser({ id: 'u1', username: 'alice', discordName: 'Alice', avatar: null, guilds: ['g1'], roles: [], guildOwner: false });
    db.upsertUser({ id: 'u2', username: 'bob', discordName: 'Bob', avatar: null, guilds: ['g1'], roles: [], guildOwner: false });
    db.upsertUser({ id: 'adm', username: 'admin', discordName: 'Officer', avatar: null, guilds: ['g1'], roles: [], guildOwner: true });

    const n1 = db.addNote('main', 'u1', 'TNL-183', 'West HO belongs to Friendly Guild');
    const n2 = db.addNote('main', 'u2', 'TNL-183', 'East HO is hostile, watch gate');
    const n3 = db.addNote('main', 'u1', 'TNL-225', 'Royal red tunnel');

    expect(n1).toMatchObject({ zoneId: 'TNL-183', body: 'West HO belongs to Friendly Guild', createdBy: 'Alice', createdById: 'u1' });
    expect(n1.createdAt).toBeGreaterThan(0);

    expect(db.listNotes('main')).toHaveLength(3);
    expect(db.listNotes('main', 'TNL-183').map((n) => n.id)).toEqual([n2.id, n1.id]);
    expect(db.listNotes('main', 'TNL-225').map((n) => n.id)).toEqual([n3.id]);

    // Non-author non-admin cannot delete someone else's note
    expect(db.deleteNote('main', n1.id, 'u2', false)).toEqual({ ok: false, forbidden: true });

    // Author can delete their own note
    expect(db.deleteNote('main', n1.id, 'u1', false)).toEqual({ ok: true, zoneId: 'TNL-183' });
    expect(db.listNotes('main', 'TNL-183').map((n) => n.id)).toEqual([n2.id]);

    // Admin can delete any note
    expect(db.deleteNote('main', n2.id, 'adm', true)).toEqual({ ok: true, zoneId: 'TNL-183' });
    expect(db.listNotes('main', 'TNL-183')).toEqual([]);
  });
});
