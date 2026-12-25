import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openDb } from './db';
import { createAuth, loadAuthConfig, ROLE_REFRESH_TTL_MS } from './auth';
import { resolveZone, zoneById } from '../shared/zones';
import { DEFAULT_SIZE, parseTime, SIZES, type PortalSize } from '../shared/parse';
import { validateRewardSettings } from '../shared/rewards';
import { ZONE_TAGS, type DeleteReason, type NewConnection, type ZoneTagKind } from '../shared/types';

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
const closeStreams = new Set<() => void>();
const broadcast = (mapId: string, payload: unknown) => {
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const send of listeners.get(mapId) ?? []) send(msg);
};

app.get<{ Params: { map: string } }>('/api/maps/:map', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  return db.getMap(req.params.map);
});

app.put<{ Params: { map: string }; Body: { home?: string | null } }>('/api/maps/:map/home', async (req, reply) => {
  const { map } = req.params;
  if (!(await auth.requireMapAccess(req, reply, map, 'admin'))) return;
  const home = req.body?.home;
  if (home !== null && !(typeof home === 'string' && zoneById.has(home))) return reply.code(400).send({ error: 'Pick a valid home zone' });
  db.setHome(map, home);
  broadcast(map, { type: 'map:home', home });
  return { home };
});

app.get<{ Params: { map: string } }>('/api/maps/:map/connections', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  return db.live(req.params.map);
});

app.post<{ Params: { map: string }; Body: NewConnection }>('/api/maps/:map/connections', async (req, reply) => {
  const { map } = req.params;
  const user = await auth.requireMapAccess(req, reply, map, 'edit');
  if (!user) return;
  const b = req.body ?? ({} as NewConnection);
  const from = zoneById.get(b.from);
  const to = zoneById.get(b.to);
  if (!from || !to || from.id === to.id) return reply.code(400).send({ error: 'Pick two different zones' });
  if (from.kind === 'world' && to.kind === 'world') return reply.code(400).send({ error: 'At least one side must be a Roads zone' });
  if (!SIZES.includes(b.size as PortalSize)) {
    return reply.code(400).send({ error: Number(b.size) === 2 ? 'Size 2 portals are not supported; use 7 or 20' : 'Size must be 7 or 20' });
  }
  const minutes = Number(b.minutesLeft);
  if (!(minutes > 0 && minutes <= 24 * 60)) return reply.code(400).send({ error: 'Time left must be between 1 minute and 24 hours' });
  const seen = Math.max(0, Math.min(60, Number(b.seenMinutesAgo ?? 0)));
  const res = db.upsert(map, user.id, { from: from.id, to: to.id, size: b.size, minutesLeft: minutes, seenMinutesAgo: seen });
  if (res.result !== 'unchanged') broadcast(map, { type: 'upsert', conn: res.conn });
  return res;
});

interface BulkItem {
  from?: string;
  to?: string;
  size?: number | string;
  minutesLeft?: number | string;
  timeLeft?: string | number;
  seenMinutesAgo?: number | string;
}

interface BulkBody {
  connections?: BulkItem[];
  portals?: BulkItem[];
  seenMinutesAgo?: number | string;
  user?: string;
  dryRun?: boolean;
}

app.post<{ Params: { map: string }; Querystring: { dryRun?: string }; Body: BulkBody | BulkItem[] }>(
  '/api/maps/:map/connections/bulk',
  async (req, reply) => {
    const { map } = req.params;
    const authUser = await auth.requireMapAccess(req, reply, map, 'edit');
    if (!authUser) return;

    const body = req.body;
    const items = Array.isArray(body) ? body : (body?.connections ?? body?.portals);
    if (!Array.isArray(items) || items.length === 0) {
      return reply.code(400).send({ error: 'Provide a non-empty array of connections (body array or { connections: [...] })' });
    }
    if (items.length > 200) {
      return reply.code(400).send({ error: 'At most 200 connections per bulk request' });
    }

    const dryRun =
      req.query.dryRun === '1' ||
      req.query.dryRun === 'true' ||
      (!Array.isArray(body) && Boolean(body?.dryRun));
    const defaultSeen = !Array.isArray(body) ? Number(body?.seenMinutesAgo ?? 0) : 0;
    const actor =
      auth.isApiKeyRequest(req) && !Array.isArray(body) && typeof body?.user === 'string' && body.user.trim()
        ? body.user.trim().slice(0, 40)
        : authUser.id;

    let added = 0;
    let corrected = 0;
    let unchanged = 0;
    const results: { index: number; status: 'added' | 'corrected' | 'unchanged' | 'valid'; from: string; to: string; size: PortalSize; minutesLeft: number; conn?: unknown }[] = [];
    const errors: { index: number; error: string; item: BulkItem }[] = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i] ?? {};
      const rf = resolveZone(String(it.from ?? ''));
      if ('error' in rf) { errors.push({ index: i, error: `from: ${rf.error}`, item: it }); continue; }
      const rt = resolveZone(String(it.to ?? ''));
      if ('error' in rt) { errors.push({ index: i, error: `to: ${rt.error}`, item: it }); continue; }
      const from = rf.zone;
      const to = rt.zone;
      if (from.id === to.id) { errors.push({ index: i, error: 'Pick two different zones', item: it }); continue; }
      if (from.kind === 'world' && to.kind === 'world') {
        errors.push({ index: i, error: 'At least one side must be a Roads zone', item: it });
        continue;
      }

      const rawSize = it.size === undefined || it.size === '' ? DEFAULT_SIZE : Number(it.size);
      if (!SIZES.includes(rawSize as PortalSize)) {
        errors.push({ index: i, error: rawSize === 2 ? 'Size 2 portals are not supported; use 7 or 20' : 'Size must be 7 or 20', item: it });
        continue;
      }
      const size = rawSize as PortalSize;

      let minutes: number | null = null;
      if (it.minutesLeft !== undefined && it.minutesLeft !== '') {
        minutes = Number(it.minutesLeft);
      } else if (typeof it.timeLeft === 'number') {
        minutes = it.timeLeft;
      } else if (typeof it.timeLeft === 'string') {
        minutes = parseTime(it.timeLeft);
      }
      if (minutes === null || !Number.isFinite(minutes) || !(minutes > 0 && minutes <= 24 * 60)) {
        errors.push({ index: i, error: 'Provide minutesLeft (1–1440) or timeLeft (e.g. "4:12", "4h 12m", "52m")', item: it });
        continue;
      }

      const seen = Math.max(0, Math.min(60, Number(it.seenMinutesAgo ?? defaultSeen ?? 0) || 0));
      if (dryRun) {
        results.push({ index: i, status: 'valid', from: from.name, to: to.name, size, minutesLeft: minutes });
        continue;
      }

      const res = db.upsert(map, actor, { from: from.id, to: to.id, size, minutesLeft: minutes, seenMinutesAgo: seen });
      if (res.result !== 'unchanged') broadcast(map, { type: 'upsert', conn: res.conn });
      if (res.result === 'added') added++;
      else if (res.result === 'corrected') corrected++;
      else unchanged++;
      results.push({ index: i, status: res.result, from: from.name, to: to.name, size, minutesLeft: minutes, conn: res.conn });
    }

    return { dryRun, added, corrected, unchanged, failed: errors.length, results, errors };
  },
);

app.delete<{ Params: { map: string; id: string }; Querystring: { reason?: DeleteReason } }>(
  '/api/maps/:map/connections/:id',
  async (req, reply) => {
    const user = await auth.requireMapAccess(req, reply, req.params.map, 'edit');
    if (!user) return;
    const reason: DeleteReason = (['collapsed', 'wrong', 'mine'] as const).includes(req.query.reason as DeleteReason)
      ? (req.query.reason as DeleteReason)
      : 'collapsed';
    if (!db.remove(req.params.map, user.id, Number(req.params.id), reason, { isAdmin: user.access === 'admin' })) {
      return reply.code(404).send({ error: 'Not found' });
    }
    broadcast(req.params.map, { type: 'delete', id: Number(req.params.id) });
    return { ok: true };
  },
);

app.get<{ Params: { map: string } }>('/api/maps/:map/flags', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'admin'))) return;
  return db.pendingFlags(req.params.map);
});

app.post<{ Params: { map: string; id: string }; Body: { decision?: 'approve' | 'dismiss' } }>(
  '/api/maps/:map/flags/:id',
  async (req, reply) => {
    const user = await auth.requireMapAccess(req, reply, req.params.map, 'admin');
    if (!user) return;
    const decision = req.body?.decision;
    if (decision !== 'approve' && decision !== 'dismiss') {
      return reply.code(400).send({ error: 'Decision must be "approve" or "dismiss"' });
    }
    if (!db.reviewFlag(req.params.map, Number(req.params.id), user.id, decision)) {
      return reply.code(404).send({ error: 'Pending flag not found' });
    }
    return { ok: true };
  },
);

app.get<{ Params: { map: string }; Querystring: { zone?: string } }>('/api/maps/:map/notes', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  return db.listNotes(req.params.map, req.query.zone?.trim() || undefined);
});

app.post<{ Params: { map: string }; Body: { zoneId?: string; body?: string } }>('/api/maps/:map/notes', async (req, reply) => {
  const { map } = req.params;
  const user = await auth.requireMapAccess(req, reply, map, 'edit');
  if (!user) return;
  const zoneId = String(req.body?.zoneId ?? '').trim();
  const zone = zoneById.get(zoneId);
  if (!zone) return reply.code(400).send({ error: 'Unknown zone' });
  const body = String(req.body?.body ?? '').trim();
  if (!body) return reply.code(400).send({ error: 'Note cannot be empty' });
  if (body.length > 500) return reply.code(400).send({ error: 'Note must be 500 characters or fewer' });
  const note = db.addNote(map, user.id, zone.id, body);
  broadcast(map, { type: 'note:add', note });
  return note;
});

app.delete<{ Params: { map: string; id: string } }>('/api/maps/:map/notes/:id', async (req, reply) => {
  const { map } = req.params;
  const user = await auth.requireMapAccess(req, reply, map, 'edit');
  if (!user) return;
  const id = Number(req.params.id);
  const res = db.deleteNote(map, id, user.id, user.access === 'admin');
  if (!res.ok) {
    return reply.code(res.forbidden ? 403 : 404).send({ error: res.forbidden ? 'Only the author or an admin can delete this note' : 'Note not found' });
  }
  broadcast(map, { type: 'note:delete', id, zoneId: res.zoneId });
  return { ok: true };
});

app.get<{ Params: { map: string } }>('/api/maps/:map/tags', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  return db.listTags(req.params.map);
});

app.put<{ Params: { map: string; zoneId: string }; Body: { tag?: ZoneTagKind | null } }>(
  '/api/maps/:map/tags/:zoneId',
  async (req, reply) => {
    const { map, zoneId } = req.params;
    const user = await auth.requireMapAccess(req, reply, map, 'edit');
    if (!user) return;
    const zone = zoneById.get(zoneId);
    if (!zone) return reply.code(400).send({ error: 'Unknown zone' });
    const raw = req.body?.tag ?? null;
    if (raw === null || (raw as string) === '') {
      db.clearTag(map, zone.id);
      broadcast(map, { type: 'tag:clear', zoneId: zone.id });
      return { ok: true, tag: null };
    }
    if (!(ZONE_TAGS as readonly string[]).includes(raw)) {
      return reply.code(400).send({ error: `Tag must be one of: ${ZONE_TAGS.join(', ')} (or null)` });
    }
    const saved = db.setTag(map, zone.id, raw as ZoneTagKind, user.id);
    broadcast(map, { type: 'tag:set', tag: saved });
    return { ok: true, tag: saved };
  },
);

app.post<{ Params: { map: string }; Body: { ids: number[] } }>('/api/maps/:map/route-used', async (req, reply) => {
  const user = await auth.requireMapAccess(req, reply, req.params.map, 'view');
  if (!user) return;
  db.routeUsed(req.params.map, user.id, (req.body?.ids ?? []).slice(0, 50).map(Number));
  return { ok: true };
});

app.get<{ Params: { map: string }; Querystring: { days?: string } }>('/api/maps/:map/stats', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  const days = Math.min(365, Math.max(1, Number(req.query.days ?? 30)));
  return db.stats(req.params.map, Date.now() - days * 86_400_000);
});

app.get<{ Params: { map: string } }>('/api/maps/:map/rewards', async (req, reply) => {
  const user = await auth.requireMapAccess(req, reply, req.params.map, 'view');
  if (!user) return;
  return db.rewardsStatus(req.params.map, user.id);
});

app.put<{ Params: { map: string }; Body: unknown }>('/api/maps/:map/rewards/settings', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'admin'))) return;
  const res = validateRewardSettings(req.body);
  if ('error' in res) return reply.code(400).send(res);
  db.setRewardSettings(req.params.map, res.settings);
  return res;
});

app.get<{ Params: { map: string }; Querystring: { userId?: string; limit?: string } }>('/api/maps/:map/silver/audit', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'admin'))) return;
  const userId = req.query.userId?.trim() || undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 50;
  return {
    entries: db.silverAudit(req.params.map, { userId, limit: Number.isFinite(limit) ? limit : 50 }),
    members: db.silverMembers(req.params.map),
  };
});

app.post<{ Params: { map: string }; Body: { userId?: string; amount?: number; kind?: 'payout' | 'adjustment'; note?: string } }>(
  '/api/maps/:map/silver/adjust',
  async (req, reply) => {
    const admin = await auth.requireMapAccess(req, reply, req.params.map, 'admin');
    if (!admin) return;
    const userId = String(req.body?.userId ?? '').trim();
    if (!userId) return reply.code(400).send({ error: 'Pick a member first' });
    if (userId === 'api') return reply.code(400).send({ error: 'Cannot adjust silver for api' });
    const amount = Number(req.body?.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      return reply.code(400).send({ error: 'Enter a non-zero silver amount' });
    }
    const kind = req.body?.kind === 'payout' ? 'payout' : 'adjustment';
    const res = db.adjustSilver(req.params.map, userId, admin.id, amount, { kind, note: req.body?.note });
    if (!res.ok) return reply.code(400).send({ error: res.error });
    return { ok: true, entry: res.entry, balance: res.balance };
  },
);

app.get<{ Params: { map: string } }>('/api/maps/:map/stream', async (req, reply) => {
  if (!(await auth.requireMapAccess(req, reply, req.params.map, 'view'))) return;
  reply.hijack();
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  reply.raw.write(': connected\n\n');
  const send = (m: string) => reply.raw.write(m);
  const set = listeners.get(req.params.map) ?? listeners.set(req.params.map, new Set()).get(req.params.map)!;
  set.add(send);
  const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25_000);
  // Periodically re-verify stream user still has view access so revoked roles stop receiving live updates promptly
  const roleCheck = setInterval(() => {
    auth.stillHasViewAccess(req, req.params.map)
      .then((ok) => { if (!ok) cleanup(); })
      .catch(() => {});
  }, ROLE_REFRESH_TTL_MS);
  const cleanup = () => {
    clearInterval(ping);
    clearInterval(roleCheck);
    set.delete(send);
    closeStreams.delete(cleanup);
    if (!reply.raw.writableEnded) reply.raw.end();
  };
  closeStreams.add(cleanup);
  req.raw.on('close', cleanup);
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
const legacySize2 = db.legacySizeTwo();
if (legacySize2.length > 0) {
  console.warn(
    `Notice: found ${legacySize2.length} existing size-2 connection row(s) in DB (not deleted; excluded from live map): ids=${legacySize2.slice(0, 10).map((r) => r.id).join(',')}`,
  );
}
if (authCfg.authMode === 'discord' && !authCfg.guildId && !authCfg.adminUserIds.length) {
  console.warn('Warning: DISCORD_GUILD_ID is not set; only users in map_access or DISCORD_ADMIN_USER_IDS will have access.');
}

let closing = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    const force = setTimeout(() => process.exit(0), 2000);
    force.unref();
    for (const close of [...closeStreams]) close();
    app.server.closeAllConnections?.();
    await app.close().catch(() => {});
    process.exit(0);
  });
}
