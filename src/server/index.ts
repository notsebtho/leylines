import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb } from './db';
import { createAuth, loadAuthConfig } from './auth';
import { zoneById } from '../shared/zones';
import { SIZES, type PortalSize } from '../shared/parse';
import type { DeleteReason, NewConnection } from '../shared/types';

// Load local env files if present (real env vars take precedence when loadEnvFile skips existing keys; load .env.local then .env)
for (const f of ['.env.local', '.env']) {
  if (existsSync(f)) {
    try { process.loadEnvFile(f); } catch { /* ignore */ }
  }
}

const db = openDb();
const authCfg = loadAuthConfig();
const auth = createAuth(db, authCfg);
const app = Fastify({ logger: { level: 'warn' }, trustProxy: true });

auth.registerRoutes(app);

// live updates: one stream per open map tab
const listeners = new Map<string, Set<(msg: string) => void>>();
const broadcast = (mapId: string, payload: unknown) => {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const send of listeners.get(mapId) ?? []) send(msg);
};

app.get<{ Params: { map: string } }>('/api/maps/:map', async (req, reply) => {
  if (!auth.requireMapAccess(req, reply, req.params.map, 'view')) return;
  return db.getMap(req.params.map) ?? reply.code(404).send({ error: 'No such map' });
});

app.put<{ Params: { map: string }; Body: { home: string | null } }>('/api/maps/:map/home', async (req, reply) => {
  const user = auth.requireMapAccess(req, reply, req.params.map, 'edit');
  if (!user) return;
  if (!user.canSetHome) return reply.code(403).send({ error: 'Admin access required' });
  const home = req.body?.home ?? null;
  if (home !== null && !zoneById.has(home)) return reply.code(400).send({ error: 'Unknown zone' });
  db.setHome(req.params.map, home);
  broadcast(req.params.map, { type: 'home', home });
  return { home };
});

app.get<{ Params: { map: string } }>('/api/maps/:map/connections', async (req, reply) => {
  if (!auth.requireMapAccess(req, reply, req.params.map, 'view')) return;
  return db.live(req.params.map);
});

app.post<{ Params: { map: string }; Body: NewConnection }>('/api/maps/:map/connections', async (req, reply) => {
  const { map } = req.params;
  const user = auth.requireMapAccess(req, reply, map, 'edit');
  if (!user) return;
  const b = req.body ?? ({} as NewConnection);
  const from = zoneById.get(b.from);
  const to = zoneById.get(b.to);
  if (!from || !to || from.id === to.id) return reply.code(400).send({ error: 'Pick two different zones' });
  if (from.kind === 'world' && to.kind === 'world') return reply.code(400).send({ error: 'At least one side must be a Roads zone' });
  if (!SIZES.includes(b.size as PortalSize)) return reply.code(400).send({ error: 'Size must be 2, 7 or 20' });
  const minutes = Number(b.minutesLeft);
  if (!(minutes > 0 && minutes <= 24 * 60)) return reply.code(400).send({ error: 'Time left must be between 1 minute and 24 hours' });
  const seen = Math.max(0, Math.min(60, Number(b.seenMinutesAgo ?? 0)));
  const res = db.upsert(map, user.id, { from: from.id, to: to.id, size: b.size, minutesLeft: minutes, seenMinutesAgo: seen });
  if (res.result !== 'unchanged') broadcast(map, { type: 'upsert', conn: res.conn });
  return res;
});

app.delete<{ Params: { map: string; id: string }; Querystring: { reason?: DeleteReason } }>(
  '/api/maps/:map/connections/:id',
  async (req, reply) => {
    const user = auth.requireMapAccess(req, reply, req.params.map, 'edit');
    if (!user) return;
    const reason: DeleteReason = (['collapsed', 'wrong', 'mine'] as const).includes(req.query.reason as DeleteReason)
      ? (req.query.reason as DeleteReason)
      : 'collapsed';
    if (!db.remove(req.params.map, user.id, Number(req.params.id), reason)) return reply.code(404).send({ error: 'Not found' });
    broadcast(req.params.map, { type: 'delete', id: Number(req.params.id) });
    return { ok: true };
  },
);

app.post<{ Params: { map: string }; Body: { ids: number[] } }>('/api/maps/:map/route-used', async (req, reply) => {
  const user = auth.requireMapAccess(req, reply, req.params.map, 'view');
  if (!user) return;
  db.routeUsed(req.params.map, user.id, (req.body?.ids ?? []).slice(0, 50).map(Number));
  return { ok: true };
});

app.get<{ Params: { map: string }; Querystring: { days?: string } }>('/api/maps/:map/stats', async (req, reply) => {
  if (!auth.requireMapAccess(req, reply, req.params.map, 'view')) return;
  const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
  return db.stats(req.params.map, Date.now() - days * 86_400_000);
});

app.get<{ Params: { map: string } }>('/api/maps/:map/stream', (req, reply) => {
  if (!auth.requireMapAccess(req, reply, req.params.map, 'view')) return;
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (m: string) => reply.raw.write(m);
  const set = listeners.get(req.params.map) ?? listeners.set(req.params.map, new Set()).get(req.params.map)!;
  set.add(send);
  const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);
  req.raw.on('close', () => { clearInterval(ping); set.delete(send); });
});

if (process.env.NODE_ENV === 'production') {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
  await app.register(fastifyStatic, { root });
  app.setNotFoundHandler((_req, reply) => reply.sendFile('index.html'));
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
await app.listen({ port, host });
console.log(`API on http://${host}:${port} (auth: ${authCfg.authMode})`);
if (authCfg.authMode === 'discord' && !authCfg.guildId && !authCfg.adminUserIds.length) {
  console.warn('Warning: DISCORD_GUILD_ID is not set; only users in map_access or DISCORD_ADMIN_USER_IDS will have access.');
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    await app.close();
    process.exit(0);
  });
}
