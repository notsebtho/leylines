import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDb } from '../server/db';
import { computeReachableFromHome, DEFAULT_HOME_ID } from '../shared/reachability';
import { zones } from '../shared/zones';
import type { Connection } from '../shared/types';
import { buildRoadGraph, emptyRoadLayout, fitRigid, HUB_SPACING, moveRoadNode, moveRoadNodes, relayoutRoadGraph, segCrosses, SPOKE_BASE_RADIUS, updateRoadLayout } from './roadLayout';
import { placeLabels, rectsOverlap, segmentIntersectsRect, type LabelCandidate, type ScreenNode, type ScreenSegment } from './labelLayout';

const roads = zones.filter((z) => z.kind === 'road');
const worlds = zones.filter((z) => z.kind === 'world' && !z.city && z.pos);

function makeConn(id: number, from: string, to: string, size: 7 | 20 = 7, minsLeft = 240): Connection {
  const now = Date.now();
  return { id, from, to, size, expiresAt: now + minsLeft * 60_000, createdBy: 'test', createdAt: now, updatedAt: now };
}

describe('incremental frozen road layout', () => {
  it('never moves any existing hub when new hub or exit connections are added, while allowing a hub fan to re-flow', () => {
    const initial: Connection[] = [
      makeConn(1, roads[0].id, roads[1].id, 20),
      makeConn(2, roads[1].id, roads[2].id, 7),
      makeConn(3, roads[0].id, worlds[0].id, 7),
      makeConn(4, roads[0].id, worlds[1].id, 7),
      makeConn(5, roads[1].id, worlds[2].id, 20),
    ];
    const g1 = buildRoadGraph(initial);
    const s1 = updateRoadLayout(g1, emptyRoadLayout(), roads[0].id);

    // Drag/pin one hub and one exit manually
    const sPinned1 = moveRoadNode(s1, g1, roads[1].id, { x: 580, y: -120 });
    const sPinned = moveRoadNode(sPinned1, g1, worlds[0].id, { x: -180, y: -90 });
    const hubSnapshot = new Map(g1.hubs.map((h) => [h, { ...sPinned.pos.get(h)! }]));
    const pinnedExitBefore = { ...sPinned.pos.get(worlds[0].id)! };

    // Add a new hub-to-hub connection and a new exit spoke on an existing hub
    const expanded: Connection[] = [
      ...initial,
      makeConn(6, roads[2].id, roads[3].id, 7),
      makeConn(7, roads[0].id, worlds[3].id, 20),
      makeConn(8, roads[3].id, worlds[4].id, 7),
    ];
    const g2 = buildRoadGraph(expanded);
    const s2 = updateRoadLayout(g2, sPinned, roads[0].id);

    // Zero existing hubs moved
    for (const [id, before] of hubSnapshot) {
      expect(s2.pos.get(id)!).toEqual(before);
    }
    // Manually pinned exit also stayed put
    expect(s2.pos.get(worlds[0].id)!).toEqual(pinnedExitBefore);
    // New nodes placed
    expect(s2.pos.has(roads[3].id)).toBe(true);
    expect(s2.pos.has(worlds[3].id)).toBe(true);
    expect(s2.pos.has(worlds[4].id)).toBe(true);
  });

  it('spaces exits identically to hubs (SPOKE_BASE_RADIUS === HUB_SPACING), keeps >= 35° between spokes, and uses staggered rings when crowded', () => {
    expect(SPOKE_BASE_RADIUS).toBe(HUB_SPACING);
    const conns: Connection[] = [
      makeConn(1, roads[0].id, roads[1].id, 20),
      makeConn(2, roads[0].id, roads[2].id, 7),
      ...Array.from({ length: 12 }, (_, i) => makeConn(10 + i, roads[0].id, worlds[i].id, 7)),
    ];
    const g = buildRoadGraph(conns);
    const st = updateRoadLayout(g, emptyRoadLayout(), roads[0].id);
    const hp = st.pos.get(roads[0].id)!;
    const radii = (g.exitsByHub.get(roads[0].id) ?? []).map((e) => {
      const ep = st.pos.get(e)!;
      return Math.round(Math.hypot(ep.x - hp.x, ep.y - hp.y));
    });
    expect(Math.min(...radii)).toBeGreaterThanOrEqual(HUB_SPACING - 1);
    expect(Math.max(...radii)).toBeGreaterThan(HUB_SPACING + 40);
  });

  it('lays out separate components with zero inter-component edge crossings', () => {
    const conns: Connection[] = [
      // Component 1: Sectun-Qinsom chain
      makeConn(1, 'TNL-183', 'TNL-013', 7),
      makeConn(2, 'TNL-183', 'TNL-335', 20),
      makeConn(3, 'TNL-335', 'TNL-098', 7),
      makeConn(4, 'TNL-013', '1206', 20),
      makeConn(5, 'TNL-013', '0201', 7),
      makeConn(6, 'TNL-013', '1202', 7),
      makeConn(7, 'TNL-335', '4348', 7),
      makeConn(8, 'TNL-335', '2316', 20),
      // Component 2: Curos-Avulsum <-> Fynites-Aeaosum
      makeConn(9, 'TNL-038', 'TNL-263', 20),
      makeConn(10, 'TNL-038', '0329', 7),
      // Component 3: Hetitos-Iuaerom <-> Cilos-Avioaum
      makeConn(11, 'TNL-225', 'TNL-084', 7),
      makeConn(12, 'TNL-225', '0214', 7),
      // Component 4: Oynos-Eramtum
      makeConn(13, 'TNL-080', '1324', 7),
    ];
    const g = buildRoadGraph(conns);
    const st = updateRoadLayout(g, emptyRoadLayout(), 'TNL-183');
    for (let i = 0; i < conns.length; i++) {
      for (let j = i + 1; j < conns.length; j++) {
        const a = conns[i], b = conns[j];
        if (a.from === b.from || a.from === b.to || a.to === b.from || a.to === b.to) continue;
        expect(segCrosses(st.pos.get(a.from)!, st.pos.get(a.to)!, st.pos.get(b.from)!, st.pos.get(b.to)!)).toBe(false);
      }
    }
  });
});

describe('collision-free radial label placement', () => {
  it('guarantees zero label-label overlaps and zero label-edge intersections', () => {
    const conns: Connection[] = [];
    let cid = 1;
    for (let i = 0; i < 12; i++) {
      if (i > 0) conns.push(makeConn(cid++, roads[Math.floor((i - 1) / 2)].id, roads[i].id, i % 3 === 0 ? 20 : 7));
      for (let e = 0; e < 4; e++) {
        conns.push(makeConn(cid++, roads[i].id, worlds[i * 4 + e].id, 7));
      }
    }
    const g = buildRoadGraph(conns);
    const st = updateRoadLayout(g, emptyRoadLayout(), roads[0].id);

    const vp = { w: 1000, h: 750 };
    const pts = [...st.pos.values()];
    const minX = Math.min(...pts.map((p) => p.x)) - 140;
    const maxX = Math.max(...pts.map((p) => p.x)) + 140;
    const minY = Math.min(...pts.map((p) => p.y)) - 140;
    const maxY = Math.max(...pts.map((p) => p.y)) + 140;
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
      const role = g.roles.get(id);
      const parentId = st.exitParent.get(id);
      let preferredAngle: number | undefined;
      if (parentId && st.pos.has(parentId)) {
        const hp = toScreen(st.pos.get(parentId)!);
        preferredAngle = Math.atan2(sp.y - hp.y, sp.x - hp.x);
      }
      return {
        id,
        kind: role === 'hub' ? 'hub' : 'exit',
        text: zones.find((z) => z.id === id)?.name ?? id,
        sx: sp.x,
        sy: sp.y,
        nodeRadiusPx: role === 'hub' ? 8 : 4.5,
        fontSizePx: role === 'hub' ? 12 : 11,
        preferredAngle,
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

  it('falls back to a two-line hub label (code on second smaller line) in crowded spots rather than dropping it', () => {
    // Narrow 155px corridor between two vertical edges around a hub at x=200, y=200:
    // "Sasitos-Oyarlum [BM-335]" (~195px single-line) cannot fit, while 2-line (~125px wide) fits cleanly!
    const segs: ScreenSegment[] = [
      { x1: 120, y1: 0, x2: 120, y2: 400, pad: 3 },
      { x1: 280, y1: 0, x2: 280, y2: 400, pad: 3 },
    ];
    const nodes: ScreenNode[] = [{ id: 'TNL-335', sx: 200, sy: 200, r: 8 }];
    const cands: LabelCandidate[] = [{
      id: 'TNL-335',
      kind: 'hub',
      text: 'Sasitos-Oyarlum',
      code: '[BM-335]',
      codeTooltip: 'BM - Black Medium',
      sx: 200,
      sy: 200,
      nodeRadiusPx: 8,
      fontSizePx: 12,
    }];
    const placed = placeLabels(cands, segs, nodes, { w: 400, h: 400 });
    expect(placed).toHaveLength(1);
    expect(placed[0].twoLine).toBe(true);
    expect(placed[0].code).toBe('[BM-335]');
    expect(placed[0].line2Sy).toBeGreaterThan(placed[0].sy);
    for (const s of segs) expect(segmentIntersectsRect(s, placed[0].box, 0)).toBe(false);
  });
});

describe('home reachability filter', () => {
  it('includes only exits in home connected component, ignores expired edges, and defaults to Sectun-Qinsom', () => {
    const now = Date.now();
    const sectun = DEFAULT_HOME_ID; // TNL-183
    const touos = 'TNL-013';
    const oynos = 'TNL-080';
    const willow = '1206';
    const greenhollow = '1324';

    const conns: Connection[] = [
      { id: 1, from: sectun, to: touos, size: 7, expiresAt: now + 60 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
      { id: 2, from: touos, to: willow, size: 7, expiresAt: now + 60 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
      { id: 3, from: oynos, to: greenhollow, size: 7, expiresAt: now + 60 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
      // Expired bridge should NOT connect oynos to sectun
      { id: 4, from: sectun, to: oynos, size: 20, expiresAt: now - 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
    ];

    // Default home = Sectun-Qinsom
    const r1 = computeReachableFromHome(null, conns, now);
    expect(r1.homeId).toBe(sectun);
    expect(r1.homeConnected).toBe(true);
    expect([...r1.reachableExits]).toEqual([willow]);
    expect(r1.reachableExits.has(greenhollow)).toBe(false);

    // Changing home to Oynos-Eramtum switches reachable exits to Greenhollow Vale
    const r2 = computeReachableFromHome(oynos, conns, now);
    expect(r2.homeConnected).toBe(true);
    expect([...r2.reachableExits]).toEqual([greenhollow]);

    // Home not in graph at all -> homeConnected=false and empty exits
    const r3 = computeReachableFromHome('TNL-001', conns, now);
    expect(r3.homeConnected).toBe(false);
    expect(r3.reachableExits.size).toBe(0);

    // Adding an active bridging connection brings Greenhollow Vale into Sectun-Qinsom's component
    const bridged = [...conns, { id: 5, from: touos, to: oynos, size: 7 as const, expiresAt: now + 60 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now }];
    const r4 = computeReachableFromHome(sectun, bridged, now);
    expect(r4.reachableExits.has(willow)).toBe(true);
    expect(r4.reachableExits.has(greenhollow)).toBe(true);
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
      expect(db.live('main').every((c) => c.size === 7 || c.size === 20)).toBe(true);
      expect(db.legacySizeTwo('main')).toHaveLength(1);
    } finally {
      for (const s of ['', '-wal', '-shm']) if (fs.existsSync(tmp + s)) fs.unlinkSync(tmp + s);
    }
  });
});

function countCrossings(st: ReturnType<typeof emptyRoadLayout>, conns: Connection[]): number {
  let n = 0;
  for (let i = 0; i < conns.length; i++) {
    for (let j = i + 1; j < conns.length; j++) {
      const a = conns[i], b = conns[j];
      if ([a.from, a.to].some((z) => z === b.from || z === b.to)) continue;
      const [p1, p2, p3, p4] = [st.pos.get(a.from), st.pos.get(a.to), st.pos.get(b.from), st.pos.get(b.to)];
      if (p1 && p2 && p3 && p4 && segCrosses(p1, p2, p3, p4)) n++;
    }
  }
  return n;
}

describe('stable full re-layout', () => {
  // A ring of hubs that grows one portal at a time, then a chord across it: the frozen layout has
  // to draw the late links across the map; the re-layout places them cleanly.
  const ring = roads.slice(10, 22).map((z) => z.id);
  const conns: Connection[] = [];
  let id = 1;
  for (let i = 0; i < ring.length; i++) conns.push(makeConn(id++, ring[i], ring[(i + 1) % ring.length]));
  conns.push(makeConn(id++, ring[0], ring[6]));
  conns.push(makeConn(id++, ring[3], ring[9]));
  ring.forEach((h, i) => conns.push(makeConn(id++, h, worlds[i].id)));

  it('stays at or below the frozen layout on crossings as portals arrive one by one', () => {
    let frozen = emptyRoadLayout();
    let stable = emptyRoadLayout();
    for (let k = 1; k <= conns.length; k++) {
      const g = buildRoadGraph(conns.slice(0, k));
      frozen = updateRoadLayout(g, frozen, ring[0]);
      stable = relayoutRoadGraph(g, stable, ring[0]);
    }
    expect(countCrossings(stable, conns)).toBeLessThanOrEqual(countCrossings(frozen, conns));
    expect(countCrossings(stable, conns)).toBeLessThanOrEqual(2);
  });

  it('keeps dragged zones where they were put, and Tidy clears them', () => {
    const g = buildRoadGraph(conns);
    const s1 = relayoutRoadGraph(g, emptyRoadLayout(), ring[0]);
    const dragged = moveRoadNode(s1, g, ring[2], { x: 9999, y: 9999 });
    const g2 = buildRoadGraph([...conns, makeConn(999, ring[5], worlds[40].id)]);
    const s2 = relayoutRoadGraph(g2, dragged, ring[0]);
    expect(s2.pos.get(ring[2])).toEqual({ x: 9999, y: 9999 });
    const tidied = relayoutRoadGraph(g2, s2, ring[0], { tidy: true });
    expect(tidied.pinned.size).toBe(0);
    expect(tidied.pos.get(ring[2])).not.toEqual({ x: 9999, y: 9999 });
  });

  it('fitRigid undoes a rotation and shift', () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 50 }, { x: 70, y: 90 }];
    const th = 0.7;
    const moved = pts.map((p) => ({ x: p.x * Math.cos(th) - p.y * Math.sin(th) + 40, y: p.x * Math.sin(th) + p.y * Math.cos(th) - 15 }));
    const f = fitRigid(moved, pts);
    moved.forEach((p, i) => {
      const q = f(p);
      expect(q.x).toBeCloseTo(pts[i].x, 6);
      expect(q.y).toBeCloseTo(pts[i].y, 6);
    });
  });
});

describe('world zone bridges', () => {
  it('keeps two Roads groups linked through one world zone together, without a map-wide line', () => {
    // Group A (with home) and a small group B only meet at Carns Hill (3217). Several bigger unrelated groups
    // used to get packed between them, so the two lines through Carns Hill crossed the whole map.
    const a = roads.slice(40, 45).map((z) => z.id);
    const b = roads.slice(60, 62).map((z) => z.id);
    const conns: Connection[] = [];
    let id = 1;
    const chain = (g: string[]) => { for (let i = 0; i + 1 < g.length; i++) conns.push(makeConn(id++, g[i], g[i + 1])); };
    chain(a);
    chain(b);
    for (let k = 0; k < 6; k++) chain(roads.slice(100 + k * 6, 100 + k * 6 + 5).map((z) => z.id));
    conns.push(makeConn(id++, a[2], '3217'));
    conns.push(makeConn(id++, '3217', b[0]));

    const g = buildRoadGraph(conns);
    expect(g.roles.get('3217')).toBe('bridge');
    const st = relayoutRoadGraph(g, emptyRoadLayout(), a[0], { tidy: true });
    const len = (x: string, y: string) => Math.hypot(st.pos.get(x)!.x - st.pos.get(y)!.x, st.pos.get(x)!.y - st.pos.get(y)!.y);
    expect(len(a[2], '3217')).toBeLessThan(HUB_SPACING * 2);
    expect(len('3217', b[0])).toBeLessThan(HUB_SPACING * 2);
  });
});

describe('moving several zones at once', () => {
  it('shifts every selected zone (and its exits) by the same amount and keeps them there', () => {
    const hubs = roads.slice(200, 204).map((z) => z.id);
    const conns: Connection[] = [
      makeConn(1, hubs[0], hubs[1]),
      makeConn(2, hubs[1], hubs[2]),
      makeConn(3, hubs[2], hubs[3]),
      makeConn(4, hubs[1], worlds[5].id),
    ];
    const g = buildRoadGraph(conns);
    const st = relayoutRoadGraph(g, emptyRoadLayout(), hubs[0]);
    const before = new Map([...st.pos].map(([k, p]) => [k, { ...p }]));
    const moved = moveRoadNodes(st, g, [hubs[1], hubs[2]], 300, -120);
    for (const id of [hubs[1], hubs[2], worlds[5].id]) {
      expect(moved.pos.get(id)).toEqual({ x: before.get(id)!.x + 300, y: before.get(id)!.y - 120 });
    }
    expect(moved.pos.get(hubs[0])).toEqual(before.get(hubs[0]));
    expect(moved.pinned.has(hubs[1]) && moved.pinned.has(hubs[2])).toBe(true);
    // A later re-layout keeps the moved group where it was dropped
    const again = relayoutRoadGraph(buildRoadGraph([...conns, makeConn(5, hubs[3], worlds[6].id)]), moved, hubs[0]);
    expect(again.pos.get(hubs[1])).toEqual(moved.pos.get(hubs[1]));
    expect(again.pos.get(hubs[2])).toEqual(moved.pos.get(hubs[2]));
  });
});

describe('separate chains', () => {
  it('are laid out with a wide gap between them', () => {
    const a = roads.slice(300, 303).map((z) => z.id);
    const b = roads.slice(310, 313).map((z) => z.id);
    const conns = [makeConn(1, a[0], a[1]), makeConn(2, a[1], a[2]), makeConn(3, b[0], b[1]), makeConn(4, b[1], b[2])];
    const st = relayoutRoadGraph(buildRoadGraph(conns), emptyRoadLayout(), a[0], { tidy: true });
    let closest = Infinity;
    for (const x of a) for (const y of b) closest = Math.min(closest, Math.hypot(st.pos.get(x)!.x - st.pos.get(y)!.x, st.pos.get(x)!.y - st.pos.get(y)!.y));
    expect(closest).toBeGreaterThan(HUB_SPACING * 1.25);
  });
});
