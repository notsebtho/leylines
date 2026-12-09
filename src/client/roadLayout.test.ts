import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDb } from '../server/db';
import { zones } from '../shared/zones';
import type { Connection } from '../shared/types';
import { buildRoadGraph, emptyRoadLayout, moveRoadNode, updateRoadLayout } from './roadLayout';
import { placeLabels, rectsOverlap, segmentIntersectsRect, type LabelCandidate, type ScreenNode, type ScreenSegment } from './labelLayout';

const roads = zones.filter((z) => z.kind === 'road');
const worlds = zones.filter((z) => z.kind === 'world' && !z.city && z.pos);

function makeConn(id: number, from: string, to: string, size: 7 | 20 = 7, minsLeft = 240): Connection {
  const now = Date.now();
  return { id, from, to, size, expiresAt: now + minsLeft * 60_000, createdBy: 'test', createdAt: now, updatedAt: now };
}

describe('incremental frozen road layout', () => {
  it('never moves any existing node when new hub or exit connections are added', () => {
    const initial: Connection[] = [
      makeConn(1, roads[0].id, roads[1].id, 20),
      makeConn(2, roads[1].id, roads[2].id, 7),
      makeConn(3, roads[0].id, worlds[0].id, 7),
      makeConn(4, roads[0].id, worlds[1].id, 7),
      makeConn(5, roads[1].id, worlds[2].id, 20),
    ];
    const g1 = buildRoadGraph(initial);
    const s1 = updateRoadLayout(g1, emptyRoadLayout(), roads[0].id);

    // Drag/pin one hub manually too
    const sPinned = moveRoadNode(s1, g1, roads[1].id, { x: 420, y: -110 });
    const snapshot = new Map([...sPinned.pos.entries()].map(([k, p]) => [k, { ...p }]));

    // Add both a new hub-to-hub connection and a new exit spoke on an existing hub
    const expanded: Connection[] = [
      ...initial,
      makeConn(6, roads[2].id, roads[3].id, 7),
      makeConn(7, roads[0].id, worlds[3].id, 20),
      makeConn(8, roads[3].id, worlds[4].id, 7),
    ];
    const g2 = buildRoadGraph(expanded);
    const s2 = updateRoadLayout(g2, sPinned, roads[0].id);

    for (const [id, before] of snapshot) {
      const after = s2.pos.get(id)!;
      expect(after).toEqual(before);
    }
    expect(s2.pos.has(roads[3].id)).toBe(true);
    expect(s2.pos.has(worlds[3].id)).toBe(true);
    expect(s2.pos.has(worlds[4].id)).toBe(true);
  });
});

describe('collision-free radial label placement', () => {
  it('guarantees zero label-label overlaps and zero label-edge intersections', () => {
    const conns: Connection[] = [];
    let cid = 1;
    for (let i = 0; i < 20; i++) {
      if (i > 0) conns.push(makeConn(cid++, roads[Math.floor((i - 1) / 2)].id, roads[i].id, i % 3 === 0 ? 20 : 7));
      for (let e = 0; e < 5; e++) {
        conns.push(makeConn(cid++, roads[i].id, worlds[i * 5 + e].id, 7));
      }
    }
    const g = buildRoadGraph(conns);
    const st = updateRoadLayout(g, emptyRoadLayout(), roads[0].id);

    const vp = { w: 1000, h: 750 };
    const pts = [...st.pos.values()];
    const minX = Math.min(...pts.map((p) => p.x)) - 120;
    const maxX = Math.max(...pts.map((p) => p.x)) + 120;
    const minY = Math.min(...pts.map((p) => p.y)) - 120;
    const maxY = Math.max(...pts.map((p) => p.y)) + 120;
    const ppu = Math.min(vp.w / (maxX - minX), vp.h / (maxY - minY));
    const toScreen = (p: { x: number; y: number }) => ({ x: (p.x - minX) * ppu, y: (p.y - minY) * ppu });

    const segments: ScreenSegment[] = conns.map((c) => {
      const a = toScreen(st.pos.get(c.from)!);
      const b = toScreen(st.pos.get(c.to)!);
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, pad: 3 };
    });
    const nodes: ScreenNode[] = [...st.pos.entries()].map(([id, p]) => {
      const sp = toScreen(p);
      return { id, sx: sp.x, sy: sp.y, r: g.roles.get(id) === 'hub' ? 8 : 4.5 };
    });
    const candidates: LabelCandidate[] = [...st.pos.entries()].map(([id, p]) => {
      const sp = toScreen(p);
      return {
        id,
        text: zones.find((z) => z.id === id)?.name ?? id,
        sx: sp.x,
        sy: sp.y,
        nodeRadiusPx: g.roles.get(id) === 'hub' ? 8 : 4.5,
        fontSizePx: 12,
        incidentAngles: [],
      };
    });

    const placed = placeLabels(candidates, segments, nodes, vp);
    expect(placed.length).toBeGreaterThan(5);

    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(rectsOverlap(placed[i].box, placed[j].box, 0)).toBe(false);
      }
      for (const seg of segments) {
        expect(segmentIntersectsRect(seg, placed[i].box, 0)).toBe(false);
      }
    }
  });
});

describe('legacy size-2 handling', () => {
  it('reports existing size-2 rows without deleting them and excludes them from live()', () => {
    const tmp = path.join(os.tmpdir(), `leylines-legacy-test-${Date.now()}.db`);
    try {
      const db = openDb(tmp);
      db.upsert('main', 'alice', { from: roads[0].id, to: roads[1].id, size: 7, minutesLeft: 120 });
      const raw = new Database(tmp);
      const now = Date.now();
      raw
        .prepare(`insert into connections (map_id,from_zone,to_zone,size,expires_at,created_by,created_at,updated_at) values ('main',?,?,2,?,'bob',?,?)`)
        .run(roads[2].id, roads[3].id, now + 120 * 60_000, now, now);
      raw.close();

      const reported = db.legacySizeTwo('main');
      expect(reported).toHaveLength(1);
      expect(reported[0]).toMatchObject({ from: roads[2].id, to: roads[3].id });
      // Still untouched in DB, excluded from live()
      expect(db.live('main').every((c) => c.size === 7 || c.size === 20)).toBe(true);
      expect(db.legacySizeTwo('main')).toHaveLength(1);
    } finally {
      for (const s of ['', '-wal', '-shm']) if (fs.existsSync(tmp + s)) fs.unlinkSync(tmp + s);
    }
  });
});
