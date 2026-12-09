import { describe, expect, it } from 'vitest';
import { canUserSetHome, createAuth, evaluateAccess, loadAuthConfig, parseCookies } from './auth';
import { openDb, type UserRecord } from './db';

const baseUser = (overrides: Partial<UserRecord> = {}): UserRecord => ({
  id: '100',
  username: 'alice',
  discordName: 'AliceNick',
  ign: null,
  portalBind: null,
  displayName: 'AliceNick',
  avatar: null,
  guilds: ['g1'],
  roles: [],
  guildOwner: false,
  updatedAt: Date.now(),
  ...overrides,
});

describe('access evaluation', () => {
  it('grants edit to guild members when no role gates are configured', () => {
    const cfg = loadAuthConfig({ DISCORD_CLIENT_ID: 'id', DISCORD_CLIENT_SECRET: 'sec', DISCORD_GUILD_ID: 'g1' });
    expect(evaluateAccess(baseUser(), cfg, [])).toBe('edit');
    expect(evaluateAccess(baseUser({ guilds: ['other'] }), cfg, [])).toBe('none');
    expect(canUserSetHome('edit', cfg, [])).toBe(true);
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
    expect(canUserSetHome('edit', cfg, [])).toBe(false);
    expect(canUserSetHome('admin', cfg, [])).toBe(true);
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

  it('authenticates API_KEY for view/edit but blocks invalid keys and admin actions', () => {
    const db = openDb(':memory:');
    const cfg = loadAuthConfig({ NODE_ENV: 'production', API_KEY: 'super-secret-key' });
    const auth = createAuth(db, cfg);
    const makeReply = () => {
      const r: any = { statusCode: 200, payload: null, code(c: number) { this.statusCode = c; return this; }, send(p: any) { this.payload = p; return this; } };
      return r;
    };

    const rOk = makeReply();
    const u1 = auth.requireMapAccess({ headers: { authorization: 'Bearer super-secret-key' } } as any, rOk, 'main', 'edit');
    expect(u1?.access).toBe('edit');
    expect(rOk.statusCode).toBe(200);

    const rHeader = makeReply();
    const u2 = auth.requireMapAccess({ headers: { 'x-api-key': 'super-secret-key' } } as any, rHeader, 'main', 'view');
    expect(u2?.access).toBe('edit');

    const rBad = makeReply();
    expect(auth.requireMapAccess({ headers: { authorization: 'Bearer wrong' } } as any, rBad, 'main', 'edit')).toBeNull();
    expect(rBad.statusCode).toBe(401);

    const rAdmin = makeReply();
    expect(auth.requireMapAccess({ headers: { 'x-api-key': 'super-secret-key' } } as any, rAdmin, 'main', 'admin')).toBeNull();
    expect(rAdmin.statusCode).toBe(403);
  });
});

describe('db users, sessions, and IGN display names', () => {
  it('preserves IGN across Discord profile refreshes and resolves names in connections & stats', () => {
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

    // Setting IGN and portalBind updates user and persists across Discord refreshes
    const updated = db.setUserIgn(u1.id, 'SebInGame')!;
    expect(updated.displayName).toBe('SebInGame');
    expect(db.setUserPortalBind(u1.id, '4301')?.portalBind).toBe('4301');
    expect(db.live('main')[0].createdBy).toBe('SebInGame');
    expect(db.stats('main', 0)[0]).toMatchObject({ userId: '12345', user: 'SebInGame', added: 1 });

    // Re-logging in via Discord preserves IGN and portalBind while refreshing Discord nick/roles
    const refreshed = db.upsertUser({
      id: '12345',
      username: 'seb',
      discordName: 'SebNewNick',
      avatar: 'hash2',
      guilds: ['g1'],
      roles: ['r1', 'r2'],
      guildOwner: true,
    });
    expect(refreshed.ign).toBe('SebInGame');
    expect(refreshed.portalBind).toBe('4301');
    expect(refreshed.displayName).toBe('SebInGame');
    expect(refreshed.roles).toEqual(['r1', 'r2']);

    // Clearing IGN falls back to refreshed Discord nick
    expect(db.setUserIgn(u1.id, '')?.displayName).toBe('SebNewNick');

    // Logout revokes session
    db.deleteSession(token);
    expect(db.getSessionUser(token)).toBeNull();
  });
});
