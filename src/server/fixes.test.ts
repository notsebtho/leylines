import { afterEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAuth, loadAuthConfig } from './auth';
import { openDb } from './db';
import { DEFAULT_REWARD_SETTINGS } from '../shared/rewards';

const rewardsDb = () => {
  const db = openDb(':memory:');
  db.setRewardSettings('main', { ...DEFAULT_REWARD_SETTINGS, enabled: true });
  return db;
};

const users = (db: ReturnType<typeof openDb>, ...ids: string[]) =>
  ids.forEach((id) => db.upsertUser({ id, username: id, discordName: id, avatar: null, guilds: ['g1'], roles: [] }));

describe('daily Royal bonus', () => {
  it('goes only to the portal that newly links a Royal zone, not to whoever adds anything first', () => {
    const db = rewardsDb();
    users(db, 'u1', 'u2', 'u3');
    const day1 = Date.UTC(2026, 11, 13, 22, 0, 0);
    const day2 = Date.UTC(2026, 11, 14, 0, 1, 0);

    db.upsert('main', 'u1', { from: 'TNL-183', to: 'TNL-001', size: 7, minutesLeft: 600 }, day1);
    expect(db.upsert('main', 'u1', { from: 'TNL-001', to: '3249', size: 7, minutesLeft: 600 }, day1 + 1000).royalBonus).toBe(true);

    // Next UTC day, yesterday's Royal link is still open. An unrelated portal doesn't earn the bonus...
    const unrelated = db.upsert('main', 'u2', { from: 'TNL-300', to: 'TNL-301', size: 7, minutesLeft: 60 }, day2);
    expect(unrelated).toMatchObject({ royalBonus: false, silverEarned: 10_000 });
    // ...and neither does a HO-connected portal that links no new Royal zone.
    const nearHo = db.upsert('main', 'u2', { from: 'TNL-183', to: 'TNL-002', size: 7, minutesLeft: 60 }, day2 + 1000);
    expect(nearHo).toMatchObject({ royalBonus: false, silverEarned: 10_000 });

    // Linking a new Royal zone does.
    const royal = db.upsert('main', 'u3', { from: 'TNL-002', to: '3220', size: 7, minutesLeft: 60 }, day2 + 2000);
    expect(royal).toMatchObject({ royalBonus: true, silverEarned: 510_000 });
  });

  it('pays no bonus for a red Royal zone and leaves the day open for a later blue/yellow link', () => {
    const db = rewardsDb();
    users(db, 'u1', 'u2');
    const day1 = Date.UTC(2026, 11, 13, 22, 0, 0);

    db.upsert('main', 'u1', { from: 'TNL-183', to: 'TNL-001', size: 7, minutesLeft: 600 }, day1);
    // HO-linked portal to a red Royal zone (2009 = Astolat): only the normal 10k connection silver, no 500k bonus...
    const red = db.upsert('main', 'u1', { from: 'TNL-001', to: '2009', size: 7, minutesLeft: 600 }, day1 + 1000);
    expect(red).toMatchObject({ royalBonus: false, silverEarned: 10_000 });
    // ...and the daily bonus is still unclaimed.
    expect(db.rewardsStatus('main', 'u1', day1 + 1000).royalClaimedBy).toBeNull();

    // A same-day link to a yellow Royal zone by another user still wins the 500k bonus.
    const yellow = db.upsert('main', 'u2', { from: 'TNL-001', to: '3220', size: 7, minutesLeft: 600 }, day1 + 2000);
    expect(yellow).toMatchObject({ royalBonus: true, silverEarned: 510_000 });
  });
});

describe('deleting your own portal', () => {
  it('hands its silver back, so a made-up entry cannot be cashed in and hidden', () => {
    const db = rewardsDb();
    users(db, 'u1', 'u2');
    const t = Date.UTC(2026, 11, 14, 12, 0, 0);
    const fake = db.upsert('main', 'u1', { from: 'TNL-183', to: 'TNL-050', size: 7, minutesLeft: 60 }, t);
    expect(fake.silverEarned).toBe(10_000);
    db.remove('main', 'u1', fake.conn.id, 'mine');
    expect(db.rewardsStatus('main', 'u1', t + 1000).myBalance).toBe(0);

    // Someone else reporting a collapse keeps the mapper's silver
    const real = db.upsert('main', 'u1', { from: 'TNL-183', to: 'TNL-051', size: 7, minutesLeft: 60 }, t + 2000);
    db.remove('main', 'u2', real.conn.id, 'collapsed');
    expect(db.rewardsStatus('main', 'u1', t + 3000).myBalance).toBe(10_000);
  });
});

describe('silver balance', () => {
  it('shows the same real number everywhere, including silver owed back after a paid entry is flagged', () => {
    const db = rewardsDb();
    users(db, 'u1', 'adm');
    const t = Date.UTC(2026, 11, 14, 12, 0, 0);
    const c = db.upsert('main', 'u1', { from: 'TNL-183', to: 'TNL-050', size: 7, minutesLeft: 60 }, t);
    expect(db.adjustSilver('main', 'u1', 'adm', -10_000, { kind: 'payout', now: t + 1000 })).toMatchObject({ ok: true, balance: 0 });
    db.remove('main', 'adm', c.conn.id, 'wrong', { isAdmin: true });

    expect(db.rewardsStatus('main', 'u1', t + 2000).myBalance).toBe(-10_000);
    expect(db.silverMembers('main').find((m) => m.userId === 'u1')?.balance).toBe(-10_000);
    expect(db.adjustSilver('main', 'u1', 'adm', -1_000, { kind: 'payout', now: t + 3000 })).toMatchObject({ ok: false });

    const bonus = db.adjustSilver('main', 'u1', 'adm', 50_000, { kind: 'adjustment', note: 'event prize', now: t + 4000 });
    expect(bonus).toMatchObject({ ok: true, balance: 40_000 });
    expect(db.rewardsStatus('main', 'u1', t + 4000).myBalance).toBe(40_000);
    expect(db.stats('main', 0).find((s) => s.userId === 'u1')?.silverBalance).toBe(40_000);
    expect(db.silverAudit('main', { userId: 'u1' }).map((e) => e.amount)).toEqual([50_000, -10_000]);
  });
});

describe('connection silver', () => {
  it('pays 10k for any new portal, once per mapper, up to 250k per UTC day', () => {
    const db = rewardsDb();
    users(db, 'u1', 'u2');
    const t = Date.UTC(2026, 11, 14, 12, 0, 0);
    // Far from Sectun-Qinsom still pays, and linking it to the hideout later pays nobody extra
    expect(db.upsert('main', 'u1', { from: 'TNL-001', to: 'TNL-002', size: 7, minutesLeft: 300 }, t).silverEarned).toBe(10_000);
    expect(db.upsert('main', 'u2', { from: 'TNL-183', to: 'TNL-001', size: 7, minutesLeft: 300 }, t + 1).silverEarned).toBe(10_000);
    expect(db.rewardsStatus('main', 'u1', t + 2).myBalance).toBe(10_000);
    // Re-entering a live portal (a timer fix) isn't a new connection
    expect(db.upsert('main', 'u2', { from: 'TNL-002', to: 'TNL-001', size: 7, minutesLeft: 200 }, t + 3).silverEarned).toBe(0);
    // Daily cap
    for (let i = 0; i < 30; i++) db.upsert('main', 'u1', { from: 'TNL-050', to: `TNL-${100 + i}`, size: 7, minutesLeft: 300 }, t + 10 + i);
    expect(db.rewardsStatus('main', 'u1', t + 100).myTodayConnectionSilver).toBe(250_000);
  });
});

describe('route credit', () => {
  it('counts each member and portal once', () => {
    const db = rewardsDb();
    users(db, 'u1', 'u2');
    const c = db.upsert('main', 'u1', { from: 'TNL-001', to: 'TNL-002', size: 7, minutesLeft: 60 });
    for (let i = 0; i < 20; i++) db.routeUsed('main', 'u2', [c.conn.id, c.conn.id]);
    expect(db.stats('main', 0).find((s) => s.userId === 'u1')?.usedInRoutes).toBe(1);
  });
});

describe('unknown maps', () => {
  it('are refused before anything is read or written', async () => {
    const db = rewardsDb();
    const auth = createAuth(db, loadAuthConfig({ NODE_ENV: 'production', API_KEY: 'k' }));
    const reply: any = { statusCode: 200, code(c: number) { this.statusCode = c; return this; }, send() { return this; } };
    expect(await auth.requireMapAccess({ headers: { 'x-api-key': 'k' } } as any, reply, 'not-a-map', 'edit')).toBeNull();
    expect(reply.statusCode).toBe(404);
  });
});

describe('Discord sign-in never asks for the server list', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it('wipes server lists saved by older versions', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'leylines-'));
    dirs.push(dir);
    const file = path.join(dir, 'db.sqlite');
    openDb(file).upsertUser({ id: 'u1', username: 'u1', discordName: 'u1', avatar: null, guilds: [], roles: ['r1'] });
    const raw = new Database(file);
    raw.prepare(`update users set guilds_json='["g1","other-server","another"]', roles_checked_at=123`).run();
    raw.pragma('user_version = 0');
    raw.close();

    const u = openDb(file).getUser('u1')!;
    expect(u.guilds).toEqual([]);
    expect(u.rolesCheckedAt).toBe(0); // re-checked with Discord on the next request
  });

  it('asks only for identify + guilds.members.read and stores only our server', async () => {
    const db = rewardsDb();
    const cfg = loadAuthConfig({ DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'sec', DISCORD_GUILD_ID: 'g1', PUBLIC_URL: 'https://leylines.test' });
    const called: string[] = [];
    const fetchFn = (async (url: string) => {
      called.push(url);
      if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
      if (url.endsWith('/users/@me')) return Response.json({ id: 'u9', username: 'zed', global_name: 'Zed', avatar: null });
      if (url.endsWith('/users/@me/guilds/g1/member')) return Response.json({ nick: 'ZedNick', roles: ['r1'] });
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch;
    const app = Fastify();
    createAuth(db, cfg, { fetchFn }).registerRoutes(app);

    const start = await app.inject({ method: 'GET', url: '/api/auth/discord' });
    const authorize = new URL(start.headers.location as string);
    expect(authorize.searchParams.get('scope')).toBe('identify guilds.members.read');
    const state = authorize.searchParams.get('state')!;

    const cb = await app.inject({
      method: 'GET',
      url: `/api/auth/discord/callback?code=c1&state=${state}`,
      headers: { cookie: `leylines_oauth_state=${state}` },
    });
    expect(cb.headers.location).toBe('/');
    expect(called.some((u) => u.endsWith('/users/@me/guilds'))).toBe(false);
    expect(db.getUser('u9')).toMatchObject({ guilds: ['g1'], roles: ['r1'], discordName: 'ZedNick' });
    await app.close();
  });
});
