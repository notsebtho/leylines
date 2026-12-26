import { describe, expect, it } from 'vitest';
import { createAuth, evaluateAccess, loadAuthConfig, parseCookies } from './auth';
import { DEFAULT_REWARD_SETTINGS } from '../shared/rewards';
import { openDb, type UserRecord } from './db';

const baseUser = (overrides: Partial<UserRecord> = {}): UserRecord => ({
  id: '100',
  username: 'alice',
  discordName: 'AliceNick',
  portalBind: null,
  homeZone: null,
  flatView: false,
  showAllTimers: false,
  locale: null,
  displayName: 'AliceNick',
  avatar: null,
  guilds: ['g1'],
  roles: [],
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

  it('grants admin via DISCORD_ADMIN_USER_IDS and map_access DB rules', () => {
    const cfg = loadAuthConfig({
      DISCORD_CLIENT_ID: 'id',
      DISCORD_CLIENT_SECRET: 'sec',
      DISCORD_GUILD_ID: 'g1',
      DISCORD_VIEW_ROLE_IDS: 'r-view',
      DISCORD_ADMIN_USER_IDS: '999',
    });
    expect(evaluateAccess(baseUser({ id: '999', guilds: [] }), cfg, [])).toBe('admin');
    expect(evaluateAccess(baseUser({ id: '200', guilds: ['g2'] }), cfg, [{ subjectType: 'guild', subjectId: 'g2', level: 'view' }])).toBe('view');
  });

  it('lets only listed managers past requireManager, not admin roles or admin user IDs', async () => {
    const db = openDb(':memory:');
    const env = {
      DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 'sec', DISCORD_GUILD_ID: 'g1',
      DISCORD_ADMIN_ROLE_IDS: 'r-admin', DISCORD_ADMIN_USER_IDS: 'listed-admin',
    };
    const cfg = loadAuthConfig({ ...env, DISCORD_MANAGER_USER_IDS: 'boss' });
    const auth = createAuth(db, cfg);
    const attempt = async (id: string, roles: string[], gate: 'manage' | 'review') => {
      db.upsertUser({ id, username: id, discordName: id, avatar: null, guilds: ['g1'], roles });
      const token = db.createSession(id, 60_000);
      const reply: any = { statusCode: 200, code(c: number) { this.statusCode = c; return this; }, send() { return this; } };
      const req = { headers: { cookie: `leylines_session=${token}` } } as any;
      const user = gate === 'manage' ? await auth.requireManager(req, reply, 'main') : await auth.requireMapAccess(req, reply, 'main', 'admin');
      return { ok: user !== null, status: reply.statusCode };
    };
    expect(await attempt('officer', ['r-admin'], 'review')).toEqual({ ok: true, status: 200 });
    expect(await attempt('officer', ['r-admin'], 'manage')).toEqual({ ok: false, status: 403 });
    expect(await attempt('listed-admin', [], 'manage')).toEqual({ ok: false, status: 403 });
    expect(await attempt('boss', [], 'manage')).toEqual({ ok: true, status: 200 });

    // Blank falls back to the built-in list
    expect(loadAuthConfig({ ...env, DISCORD_MANAGER_USER_IDS: '' }).managerUserIds).toEqual(['538448095726534659', '143987746363408384']);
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
      if (url.endsWith('/users/@me/guilds')) throw new Error('must not list all servers');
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
      if (url.endsWith('/users/@me/guilds')) throw new Error('must not list all servers');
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
    });
    expect(u1.displayName).toBe('SebDiscord');

    const token = db.createSession(u1.id, 60_000);
    expect(db.getSessionUser(token)?.id).toBe('12345');

    db.upsert('main', u1.id, { from: 'TNL-001', to: 'TNL-002', size: 7, minutesLeft: 120 });
    expect(db.live('main')[0].createdBy).toBe('SebDiscord');
    expect(db.stats('main', 0)[0]).toMatchObject({ userId: '12345', user: 'SebDiscord', added: 1 });

    // Setting portalBind, homeZone, flatView, showAllTimers, and locale updates user and persists across Discord refreshes
    expect(db.setUserPortalBind(u1.id, '4301')?.portalBind).toBe('4301');
    expect(db.setUserHome(u1.id, 'TNL-193')?.homeZone).toBe('TNL-193');
    expect(db.setUserFlatView(u1.id, true)?.flatView).toBe(true);
    expect(db.setUserShowAllTimers(u1.id, true)?.showAllTimers).toBe(true);
    expect(db.setUserLocale(u1.id, 'es')?.locale).toBe('es');

    // Re-logging in via Discord preserves portalBind, homeZone, flatView, showAllTimers, and locale while refreshing Discord nick/roles
    const refreshed = db.upsertUser({
      id: '12345',
      username: 'seb',
      discordName: 'SebNewNick',
      avatar: 'hash2',
      guilds: ['g1'],
      roles: ['r1', 'r2'],
    });
    expect(refreshed.portalBind).toBe('4301');
    expect(refreshed.homeZone).toBe('TNL-193');
    expect(refreshed.flatView).toBe(true);
    expect(refreshed.showAllTimers).toBe(true);
    expect(refreshed.locale).toBe('es');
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
    db.upsertUser({ id: 'mapper', username: 'mapper', discordName: 'Mapper', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'troll', username: 'troll', discordName: 'Troll', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'admin', username: 'admin', discordName: 'Admin', avatar: null, guilds: ['g1'], roles: [] });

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
    db.upsertUser({ id: 'u1', username: 'alice', discordName: 'Alice', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'u2', username: 'bob', discordName: 'Bob', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'adm', username: 'admin', discordName: 'Officer', avatar: null, guilds: ['g1'], roles: [] });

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

  it('sets, replaces, lists, and clears shared zone status tags', () => {
    const db = openDb(':memory:');
    db.upsertUser({ id: 'u1', username: 'alice', discordName: 'Alice', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'u2', username: 'bob', discordName: 'Bob', avatar: null, guilds: ['g1'], roles: [] });

    const t1 = db.setTag('main', 'TNL-183', 'rally', 'u1', 1000);
    expect(t1).toMatchObject({ zoneId: 'TNL-183', tag: 'rally', updatedBy: 'Alice', updatedById: 'u1', updatedAt: 1000 });
    expect(db.listTags('main')).toHaveLength(1);

    // Replacing a tag on the same zone overwrites cleanly
    const t2 = db.setTag('main', 'TNL-183', 'danger', 'u2', 2000);
    expect(t2).toMatchObject({ zoneId: 'TNL-183', tag: 'danger', updatedBy: 'Bob', updatedById: 'u2', updatedAt: 2000 });
    expect(db.listTags('main')).toHaveLength(1);

    db.setTag('main', 'TNL-225', 'friendly', 'u1', 3000);
    expect(db.listTags('main').map((t) => [t.zoneId, t.tag])).toEqual([
      ['TNL-225', 'friendly'],
      ['TNL-183', 'danger'],
    ]);

    expect(db.clearTag('main', 'TNL-183')).toBe(true);
    expect(db.clearTag('main', 'TNL-183')).toBe(false);
    expect(db.listTags('main')).toHaveLength(1);
  });
});

describe('silver rewards, daily caps, Royal bonus, and <api> exclusion', () => {
  it('excludes api from leaderboard, awards 10k per new connection up to 250k/UTC day, and 500k daily Royal bonus separately', () => {
    const db = openDb(':memory:');
    db.setRewardSettings('main', { ...DEFAULT_REWARD_SETTINGS, enabled: true });
    db.upsertUser({ id: 'u1', username: 'alice', discordName: 'Alice', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'u2', username: 'bob', discordName: 'Bob', avatar: null, guilds: ['g1'], roles: [] });
    db.upsertUser({ id: 'adm', username: 'admin', discordName: 'Officer', avatar: null, guilds: ['g1'], roles: [] });

    const day1 = Date.UTC(2026, 11, 13, 12, 0, 0);
    const day2 = Date.UTC(2026, 11, 14, 0, 5, 0); // next UTC day

    // API entries must NOT appear on leaderboard or earn silver
    const apiRes = db.upsert('main', 'api', { from: 'TNL-183', to: 'TNL-001', size: 7, minutesLeft: 240 }, day1);
    expect(apiRes.silverEarned).toBe(0);
    expect(db.stats('main', 0).find((s) => s.userId === 'api')).toBeUndefined();

    // A member's personal home doesn't move the bonus; it's measured from the map's default home (TNL-183 unless set)
    db.setUserHome('u1', 'TNL-100');

    // Any new portal earns 10k, even one nowhere near Sectun-Qinsom (TNL-183)
    const disconn = db.upsert('main', 'u1', { from: 'TNL-100', to: 'TNL-101', size: 7, minutesLeft: 240 }, day1);
    expect(disconn.silverEarned).toBe(10_000);
    expect(db.rewardsStatus('main', 'u1', day1).homeZoneId).toBe('TNL-183');

    // Each portal is paid once, to its own mapper, when it's entered (no extra pay when a chain gets linked later)
    const bridge = db.upsert('main', 'u1', { from: 'TNL-001', to: 'TNL-100', size: 7, minutesLeft: 240 }, day1);
    expect(bridge.silverEarned).toBe(10_000);
    expect(bridge.royalBonus).toBe(false);

    // Deleting your own portal hands its silver back; re-adding just earns it once more (no farming)
    expect(db.remove('main', 'u1', bridge.conn.id, 'collapsed')).toBe(true);
    expect(db.rewardsStatus('main', 'u1', day1 + 5_000).myBalance).toBe(10_000);
    const readd = db.upsert('main', 'u1', { from: 'TNL-001', to: 'TNL-100', size: 7, minutesLeft: 240 }, day1 + 10_000);
    expect(readd.silverEarned).toBe(10_000);
    expect(db.rewardsStatus('main', 'u1', day1 + 10_000).myBalance).toBe(20_000);

    // Connecting HO to Brecilien (5003) or Outlands black zone (4358) does NOT trigger the Royal bonus
    const blackExit = db.upsert('main', 'u1', { from: 'TNL-001', to: '4358', size: 7, minutesLeft: 240 }, day1 + 20_000);
    expect(blackExit.silverEarned).toBe(10_000);
    expect(blackExit.royalBonus).toBe(false);
    const brecExit = db.upsert('main', 'u1', { from: 'TNL-001', to: '5003', size: 7, minutesLeft: 240 }, day1 + 30_000);
    expect(brecExit.silverEarned).toBe(10_000);
    expect(brecExit.royalBonus).toBe(false);

    // Fill Alice up to the 250k/day connection cap (she already has 40k -> add 23 more = 21 rewarded + 2 capped)
    for (let i = 0; i < 23; i++) {
      const target = `TNL-${String(20 + i).padStart(3, '0')}`;
      db.upsert('main', 'u1', { from: 'TNL-001', to: target, size: 7, minutesLeft: 240 }, day1 + 40_000 + i * 1000);
    }
    const statusAtCap = db.rewardsStatus('main', 'u1', day1 + 100_000);
    expect(statusAtCap.myTodayConnectionSilver).toBe(250_000);
    expect(statusAtCap.myBalance).toBe(250_000);
    expect(statusAtCap.royalClaimedBy).toBeNull();

    // Even AT the 250k/day cap, finding the first Royal connection of the UTC day (3249 = Bellever Tor, blue Royal) awards 500k!
    const royal1 = db.upsert('main', 'u1', { from: 'TNL-001', to: '3249', size: 7, minutesLeft: 240 }, day1 + 120_000);
    expect(royal1.royalBonus).toBe(true);
    expect(royal1.silverEarned).toBe(500_000);
    expect(db.rewardsStatus('main', 'u1', day1 + 120_000)).toMatchObject({
      myBalance: 750_000,
      myTodayConnectionSilver: 250_000,
      royalClaimedBy: { userId: 'u1', user: 'Alice', zoneName: 'Bellever Tor', amount: 500_000 },
    });

    // Second Royal connection on the same UTC day by Bob does NOT get the 500k bonus (only 10k connection silver)
    const royal2 = db.upsert('main', 'u2', { from: 'TNL-001', to: '3220', size: 7, minutesLeft: 240 }, day1 + 130_000);
    expect(royal2.royalBonus).toBe(false);
    expect(royal2.silverEarned).toBe(10_000);

    // If an admin confirms Alice's fake Royal entry as wrong, her 500k bonus is revoked AND today's Royal bonus re-opens!
    expect(db.remove('main', 'adm', royal1.conn.id, 'wrong', { isAdmin: true })).toBe(true);
    expect(db.rewardsStatus('main', 'u1', day1 + 140_000).myBalance).toBe(250_000);
    expect(db.rewardsStatus('main', 'u2', day1 + 140_000).royalClaimedBy).toBeNull();

    // Bob now maps another Royal connection on day1 -> claims the reopened 500k bonus!
    const royal3 = db.upsert('main', 'u2', { from: 'TNL-001', to: '1220', size: 7, minutesLeft: 240 }, day1 + 150_000);
    expect(royal3.royalBonus).toBe(true);
    expect(royal3.silverEarned).toBe(510_000);
    expect(db.rewardsStatus('main', 'u2', day1 + 150_000).myBalance).toBe(520_000);

    // Next UTC day resets both the 250k daily cap and the daily Royal bonus!
    const nextDayRoyal = db.upsert('main', 'u1', { from: 'TNL-183', to: '3220', size: 7, minutesLeft: 240 }, day2);
    expect(nextDayRoyal.royalBonus).toBe(true);
    expect(nextDayRoyal.silverEarned).toBe(510_000);
    expect(db.rewardsStatus('main', 'u1', day2).myBalance).toBe(760_000);

    // Admin payout settles Alice's unpaid balance to 0
    expect(db.adjustSilver('main', 'u1', 'adm', -760_000, { kind: 'payout', now: day2 + 1000 })).toMatchObject({ ok: true, balance: 0 });
    expect(db.rewardsStatus('main', 'u1', day2 + 1000).myBalance).toBe(0);

    // Admin manual adjustments (+ and -) with audit trail and overdraft protection
    expect(db.adjustSilver('main', 'u1', 'adm', 500_000, { kind: 'adjustment', note: '' })).toMatchObject({ ok: false });
    const bonus = db.adjustSilver('main', 'u1', 'adm', 500_000, { kind: 'adjustment', note: 'Retroactive Royal bonus', now: day2 + 2000 });
    expect(bonus).toMatchObject({ ok: true, balance: 500_000 });
    expect(db.adjustSilver('main', 'u1', 'adm', -600_000, { kind: 'payout', note: 'Overpay test', now: day2 + 3000 })).toMatchObject({ ok: false });
    const partial = db.adjustSilver('main', 'u1', 'adm', -200_000, { kind: 'payout', note: 'Mailed 200k in-game', now: day2 + 4000 });
    expect(partial).toMatchObject({ ok: true, balance: 300_000 });

    const audit = db.silverAudit('main');
    expect(audit.slice(0, 3)).toMatchObject([
      { user: 'Alice', actor: 'Officer', kind: 'payout', amount: -200_000, note: 'Mailed 200k in-game' },
      { user: 'Alice', actor: 'Officer', kind: 'adjustment', amount: 500_000, note: 'Retroactive Royal bonus' },
      { user: 'Alice', actor: 'Officer', kind: 'payout', amount: -760_000, note: 'In-game payout' },
    ]);
    expect(db.silverMembers('main').find((m) => m.userId === 'u1')).toMatchObject({ user: 'Alice', balance: 300_000 });
  });
});
