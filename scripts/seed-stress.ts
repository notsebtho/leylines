/**
 * Generate a synthetic local SQLite test database with realistic Albion Roads topology:
 * hubs with 3–8 dead-end exit spokes, long hub chains, realistic 7/20 sizes, and expiry spread.
 *
 * Usage:
 *   npx tsx scripts/seed-stress.ts                           # -> stress-test.db (~400 connections)
 *   npx tsx scripts/seed-stress.ts --db small-test.db --small # -> small-test.db (10 connections)
 *   npx tsx scripts/seed-stress.ts --db stress-test.db --target 450 --seed 42
 */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDb } from '../src/server/db';
import { zones } from '../src/shared/zones';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const isSmall = args.includes('--small');
const dbFile = arg('--db', isSmall ? 'small-test.db' : 'stress-test.db');
const target = isSmall ? 10 : Math.max(50, Math.min(600, Number(arg('--target', '400'))));
const seedInit = Number(arg('--seed', '20261209'));

if (path.basename(dbFile) === 'leylines.db') {
  console.error('Refusing to overwrite leylines.db. Pass a dedicated test DB file (e.g. --db stress-test.db).');
  process.exit(1);
}

// Deterministic Mulberry32 PRNG
let s = seedInit >>> 0;
const rand = () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const hideoutRoads = shuffle(zones.filter((z) => z.kind === 'road' && z.hideout));
const normalRoads = shuffle(zones.filter((z) => z.kind === 'road' && !z.hideout));
const worldExits = shuffle(zones.filter((z) => z.kind === 'world' && !z.city && z.pos));

interface EdgeSpec {
  from: string;
  to: string;
  size: 7 | 20;
  minutesFromNow: number; // negative = recently expired (ghost window)
  mapper: string;
}

const mappers = ['Aelric', 'Bryn', 'Corvus', 'Dahlia', 'Eryx', 'Fenn', 'Garrick', 'Hesper'];
const edges: EdgeSpec[] = [];
const seenPairs = new Set<string>();
const usedWorlds = new Set<string>();

const addEdge = (from: string, to: string, size?: 7 | 20, minutesFromNow?: number) => {
  if (from === to) return false;
  const key = from < to ? `${from}|${to}` : `${to}|${from}`;
  if (seenPairs.has(key)) return false;
  seenPairs.add(key);

  const sz: 7 | 20 = size ?? (rand() < 0.72 ? 7 : 20);
  let mins = minutesFromNow;
  if (mins === undefined) {
    const p = rand();
    if (p < 0.05) mins = -(1 + Math.floor(rand() * 4)); // recently expired (1–4 min ago)
    else if (p < 0.22) mins = 12 + Math.floor(rand() * 105); // expiring soon (< 2h)
    else mins = 125 + Math.floor(rand() * 820); // healthy (2h–15.5h)
  }
  edges.push({ from, to, size: sz, minutesFromNow: mins, mapper: pick(mappers) });
  return true;
};

let worldCursor = 0;
const nextWorld = (): string | null => {
  while (worldCursor < worldExits.length) {
    const id = worldExits[worldCursor++].id;
    if (!usedWorlds.has(id)) {
      usedWorlds.add(id);
      return id;
    }
  }
  return null;
};

let homeId: string;

if (isSmall) {
  // Realistic ~10-connection active guild map
  const h0 = hideoutRoads[0].id;
  const h1 = normalRoads[0].id;
  const h2 = normalRoads[1].id;
  const h3 = normalRoads[2].id;
  homeId = h0;
  addEdge(h0, h1, 20, 410);
  addEdge(h1, h2, 7, 290);
  addEdge(h2, h3, 7, 85); // < 2h warning
  for (let i = 0; i < 3; i++) { const w = nextWorld(); if (w) addEdge(h0, w, i === 0 ? 20 : 7, 180 + i * 95); }
  for (let i = 0; i < 2; i++) { const w = nextWorld(); if (w) addEdge(h1, w, 7, i === 0 ? 45 : 320); }
  for (let i = 0; i < 2; i++) { const w = nextWorld(); if (w) addEdge(h2, w, 7, i === 0 ? 25 : 510); }
} else {
  // ~75 Road hubs organized into long chains + branches + 2 small disconnected scouting pockets
  const hubPool = [
    ...hideoutRoads.slice(0, 14),
    ...normalRoads.slice(0, 62),
  ].map((z) => z.id);
  homeId = hubPool[0];

  // Primary spine: 14-hub chain from home
  const spineLen = 14;
  for (let i = 0; i < spineLen - 1; i++) {
    addEdge(hubPool[i], hubPool[i + 1], i % 3 === 0 ? 20 : 7);
  }

  // Long branches off the spine (lengths 5–9)
  let nextHub = spineLen;
  const branchAnchors = [0, 2, 4, 6, 8, 10, 12];
  for (const anchorIdx of branchAnchors) {
    const len = 5 + Math.floor(rand() * 5);
    let prev = hubPool[anchorIdx];
    for (let k = 0; k < len && nextHub < hubPool.length - 10; k++) {
      const cur = hubPool[nextHub++];
      addEdge(prev, cur);
      // occasional secondary spur
      if (k === 2 && nextHub < hubPool.length - 10 && rand() < 0.65) {
        const spurA = hubPool[nextHub++];
        addEdge(cur, spurA);
        if (nextHub < hubPool.length - 10 && rand() < 0.6) {
          const spurB = hubPool[nextHub++];
          addEdge(spurA, spurB);
        }
      }
      prev = cur;
    }
  }

  // A few natural loops between nearby branches
  for (let i = 0; i < 6; i++) {
    const a = hubPool[Math.floor(rand() * nextHub)];
    const b = hubPool[Math.floor(rand() * nextHub)];
    addEdge(a, b);
  }

  // 2 disconnected scouting pockets (4–5 hubs each)
  for (let p = 0; p < 2 && nextHub < hubPool.length - 2; p++) {
    const pocketLen = Math.min(5, hubPool.length - nextHub);
    for (let k = 0; k < pocketLen - 1; k++) {
      addEdge(hubPool[nextHub + k], hubPool[nextHub + k + 1]);
    }
    nextHub += pocketLen;
  }

  const activeHubs = hubPool.slice(0, nextHub);

  // Fan 3–8 dead-end world exits around hubs until we reach target (~400)
  for (let idx = 0; idx < activeHubs.length && edges.length < target; idx++) {
    const hub = activeHubs[idx];
    const desiredExits = idx < 18 ? 5 + Math.floor(rand() * 4) : 3 + Math.floor(rand() * 4); // 3–8 spokes
    for (let e = 0; e < desiredExits && edges.length < target; e++) {
      const w = nextWorld();
      if (!w) break;
      addEdge(hub, w);
    }
  }

  // Top up with extra exits on major hubs if still below target
  let idx = 0;
  while (edges.length < target) {
    const w = nextWorld();
    if (!w) break;
    addEdge(activeHubs[idx % activeHubs.length], w);
    idx++;
  }
}

// Reset test DB cleanly
for (const suffix of ['', '-wal', '-shm']) {
  const f = dbFile + suffix;
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

const appDb = openDb(dbFile);
appDb.setHome('main', homeId);

// Insert directly so we can represent both healthy, expiring-soon, and recently-expired (ghost) connections
const raw = new Database(dbFile);
const now = Date.now();
const insConn = raw.prepare(
  `insert into connections (map_id,from_zone,to_zone,size,expires_at,created_by,created_at,updated_at) values ('main',?,?,?,?,?,?,?)`,
);
const insEvt = raw.prepare(
  `insert into events (map_id,user,kind,connection_id,credited_to,reason,at) values ('main',?,'add',?,null,null,?)`,
);

raw.transaction(() => {
  for (const e of edges) {
    const createdAt = now - (10 + Math.floor(rand() * 180)) * 60_000;
    const expiresAt = now + e.minutesFromNow * 60_000;
    const info = insConn.run(e.from, e.to, e.size, expiresAt, e.mapper, createdAt, createdAt);
    insEvt.run(e.mapper, Number(info.lastInsertRowid), createdAt);
  }
})();
raw.close();

const hubEdges = edges.filter((e) => {
  const a = zones.find((z) => z.id === e.from);
  const b = zones.find((z) => z.id === e.to);
  return a?.kind === 'road' && b?.kind === 'road';
}).length;
const expiring = edges.filter((e) => e.minutesFromNow > 0 && e.minutesFromNow < 120).length;
const ghost = edges.filter((e) => e.minutesFromNow <= 0).length;

console.log(
  `Seeded ${dbFile}: ${edges.length} connections (${hubEdges} hub-hub, ${edges.length - hubEdges} hub-exit; ` +
    `${expiring} <2h warning, ${ghost} recently expired; home=${homeId})`,
);
