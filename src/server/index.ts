import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb } from './db';
import { zoneById } from '../shared/zones';
import { SIZES, type PortalSize } from '../shared/parse';
import type { DeleteReason, NewConnection } from '../shared/types';

const db = openDb();
const app = Fastify({ logger: { level: 'warn' } });

// TODO: Discord OAuth. Until then the client sends a display name, and every map is open.
const userOf = (req: any): string => {
  const u = String(req.headers['x-user'] ?? '').trim().slice(0, 40);
  if (!u) throw Object.assign(new Error('Set your name first'), { statusCode: 401 });
  return u;
};
// TODO: check map_access against the user's Discord guilds and roles.
const canEdit = (_user: string, _mapId: string) => true;

// live updates: one stream per open map tab
const listeners = new Map<string, Set<(msg: string) => void>>();
const broadcast = (mapId: string, payload: unknown) => {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const send of listeners.get(mapId) ?? []) send(msg);
};

app.get<{ Params: { map: string } }>('/api/maps/:map', async (req, reply) => db.getMap(req.params.map) ?? reply.code(404).send({ error: 'No such map' }));

// TODO: admins only, once Discord roles are wired up
app.put<{ Params: { map: string }; Body: { home: string | null } }>('/api/maps/:map/home', async (req, reply) => {
  const user = userOf(req);
  if (!canEdit(user, req.params.map)) return reply.code(403).send({ error: 'No edit access' });
  const home = req.body?.home ?? null;
  if (home !== null && !zoneById.has(home)) return reply.code(400).send({ error: 'Unknown zone' });
  db.setHome(req.params.map, home);
  broadcast(req.params.map, { type: 'home', home });
  return { home };
});

app.get<{ Params: { map: string } }>('/api/maps/:map/connections', async (req) => db.live(req.params.map));

app.post<{ Params: { map: string }; Body: NewConnection }>('/api/maps/:map/connections', async (req, reply) => {
  const user = userOf(req);
  const { map } = req.params;
  if (!canEdit(user, map)) return reply.code(403).send({ error: 'No edit access' });
  const b = req.body ?? ({} as NewConnection);
  const from = zoneById.get(b.from);
  const to = zoneById.get(b.to);
  if (!from || !to || from.id === to.id) return reply.code(400).send({ error: 'Pick two different zones' });
  if (from.kind === 'world' && to.kind === 'world') return reply.code(400).send({ error: 'At least one side must be a Roads zone' });
  if (!SIZES.includes(b.size as PortalSize)) return reply.code(400).send({ error: 'Size must be 2, 7 or 20' });
  const minutes = Number(b.minutesLeft);
  if (!(minutes > 0 && minutes <= 24 * 60)) return reply.code(400).send({ error: 'Time left must be between 1 minute and 24 hours' });
  const seen = Math.max(0, Math.min(60, Number(b.seenMinutesAgo ?? 0)));
  const res = db.upsert(map, user, { from: from.id, to: to.id, size: b.size, minutesLeft: minutes, seenMinutesAgo: seen });
  if (res.result !== 'unchanged') broadcast(map, { type: 'upsert', conn: res.conn });
  return res;
});

app.delete<{ Params: { map: string; id: string }; Querystring: { reason?: DeleteReason } }>(
  '/api/maps/:map/connections/:id',
  async (req, reply) => {
    const user = userOf(req);
    const reason: DeleteReason = (['collapsed', 'wrong', 'mine'] as const).includes(req.query.reason as DeleteReason)
      ? (req.query.reason as DeleteReason)
      : 'collapsed';
    if (!db.remove(req.params.map, user, Number(req.params.id), reason)) return reply.code(404).send({ error: 'Not found' });
    broadcast(req.params.map, { type: 'delete', id: Number(req.params.id) });
    return { ok: true };
  },
);

app.post<{ Params: { map: string }; Body: { ids: number[] } }>('/api/maps/:map/route-used', async (req) => {
  db.routeUsed(req.params.map, userOf(req), (req.body?.ids ?? []).slice(0, 50).map(Number));
  return { ok: true };
});

app.get<{ Params: { map: string }; Querystring: { days?: string } }>('/api/maps/:map/stats', async (req) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
  return db.stats(req.params.map, Date.now() - days * 86_400_000);
});

app.get<{ Params: { map: string } }>('/api/maps/:map/stream', (req, reply) => {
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
await app.listen({ port, host: '0.0.0.0' });
console.log(`API on :${port}`);
