import { zoneById } from '../shared/zones';
import type { Connection } from '../shared/types';
import type { Pt } from './layout';

export type NodeRole = 'hub' | 'exit' | 'bridge';

export interface RoadLayoutState {
  /** Frozen coordinates for hubs/bridges + derived (or manually pinned) coordinates for dead-end exits. */
  pos: Map<string, Pt>;
  /** Nodes manually dragged/pinned by the user. */
  pinned: Set<string>;
  /** Parent hub for each dead-end exit node. */
  exitParent: Map<string, string>;
  /** Whether a multi-node initial layout has already been frozen (so hubs stay frozen afterwards). */
  initialized: boolean;
}

export interface RoadGraph {
  hubs: string[];
  exitsByHub: Map<string, string[]>;
  bridges: string[];
  roles: Map<string, NodeRole>;
  hubEdges: Connection[];
  exitEdges: Connection[];
  bridgeEdges: Connection[];
  adj: Map<string, Set<string>>;
}

// Generous spacing so exit fans (~240–320 units) never overlap neighbouring hubs or fans
export const HUB_SPACING = 540;
export const MIN_HUB_DIST = 480;
export const SPOKE_BASE_RADIUS = 240;
export const SPOKE_MAX_SINGLE_RADIUS = 285;
export const SPOKE_RING_STEP = 85;
export const EXIT_ARC_GAP = 140; // >= ~45px along the arc at default zoom
export const HUB_EDGE_CLEARANCE = 0.52; // ~30° minimum angular clearance from any hub-to-hub edge

export function emptyRoadLayout(): RoadLayoutState {
  return { pos: new Map(), pinned: new Set(), exitParent: new Map(), initialized: false };
}

/** Classify connections into hub-to-hub roads, dead-end world exit spokes, and rare multi-hub world bridges. */
export function buildRoadGraph(conns: Connection[], extraHubs: string[] = []): RoadGraph {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
  };
  for (const c of conns) {
    link(c.from, c.to);
    link(c.to, c.from);
  }
  for (const id of extraHubs) {
    if (zoneById.get(id)?.kind === 'road' && !adj.has(id)) adj.set(id, new Set());
  }

  const roles = new Map<string, NodeRole>();
  const hubs: string[] = [];
  const bridges: string[] = [];
  const exitsByHub = new Map<string, string[]>();

  for (const id of adj.keys()) {
    const z = zoneById.get(id);
    if (z?.kind === 'road') {
      roles.set(id, 'hub');
      hubs.push(id);
      exitsByHub.set(id, []);
    }
  }
  hubs.sort();

  for (const [id, nbs] of adj) {
    if (roles.has(id)) continue;
    const hubNbs = [...nbs].filter((n) => roles.get(n) === 'hub').sort();
    if (hubNbs.length === 1) {
      roles.set(id, 'exit');
      exitsByHub.get(hubNbs[0])!.push(id);
    } else if (hubNbs.length > 1) {
      roles.set(id, 'bridge');
      bridges.push(id);
    }
  }
  for (const list of exitsByHub.values()) list.sort();
  bridges.sort();

  const hubEdges: Connection[] = [];
  const exitEdges: Connection[] = [];
  const bridgeEdges: Connection[] = [];
  for (const c of conns) {
    const ra = roles.get(c.from);
    const rb = roles.get(c.to);
    if (ra === 'hub' && rb === 'hub') hubEdges.push(c);
    else if (ra === 'exit' || rb === 'exit') exitEdges.push(c);
    else if (ra === 'bridge' || rb === 'bridge') bridgeEdges.push(c);
  }

  return { hubs, exitsByHub, bridges, roles, hubEdges, exitEdges, bridgeEdges, adj };
}

/** Find the widest angular gap (center angle and width in radians) given occupied angles in [-PI, PI]. */
export function widestAngularGap(angles: number[]): { center: number; width: number } {
  if (angles.length === 0) return { center: -Math.PI / 2, width: Math.PI * 2 };
  const sorted = [...angles].map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((a, b) => a - b);
  let bestWidth = -1;
  let bestCenter = -Math.PI / 2;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
    const w = b - a;
    if (w > bestWidth) {
      bestWidth = w;
      bestCenter = a + w / 2;
    }
  }
  return { center: Math.atan2(Math.sin(bestCenter), Math.cos(bestCenter)), width: bestWidth };
}

function segCrosses(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const ccw = (p1: Pt, p2: Pt, p3: Pt) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

/** Lay out a fresh connected component of hubs around (0, 0) using a balanced radial tree + separation pass. */
function layoutFreshHubComponent(
  comp: string[],
  hubAdj: Map<string, string[]>,
  hubEdges: Connection[],
  preferredRoot?: string | null,
): Map<string, Pt> {
  const root =
    preferredRoot && comp.includes(preferredRoot)
      ? preferredRoot
      : [...comp].sort((a, b) => (hubAdj.get(b)!.length - hubAdj.get(a)!.length) || a.localeCompare(b))[0];

  const children = new Map<string, string[]>();
  const seen = new Set([root]);
  const order = [root];
  for (let i = 0; i < order.length; i++) {
    const u = order[i];
    const ch: string[] = [];
    for (const v of hubAdj.get(u) ?? []) {
      if (!seen.has(v)) {
        seen.add(v);
        ch.push(v);
        order.push(v);
      }
    }
    children.set(u, ch);
  }

  const weight = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const u = order[i];
    const ch = children.get(u)!;
    weight.set(u, ch.length === 0 ? 1 : ch.reduce((s, c) => s + weight.get(c)!, 0));
  }

  const localPos = new Map<string, Pt>();
  localPos.set(root, { x: 0, y: 0 });
  const placeChildren = (u: string, a0: number, a1: number, depth: number) => {
    const ch = children.get(u)!;
    if (ch.length === 0) return;
    const p = localPos.get(u)!;
    // Keep 1-child and 2-child root chains oriented horizontally (left/right) so hub labels sit cleanly above
    if (depth === 1 && ch.length === 1) {
      const c = ch[0];
      localPos.set(c, { x: p.x + HUB_SPACING, y: p.y });
      placeChildren(c, -Math.PI * 0.55, Math.PI * 0.55, depth + 1);
      return;
    }
    if (depth === 1 && ch.length === 2) {
      const [cLeft, cRight] = ch;
      localPos.set(cLeft, { x: p.x - HUB_SPACING, y: p.y });
      placeChildren(cLeft, Math.PI - Math.PI * 0.48, Math.PI + Math.PI * 0.48, depth + 1);
      localPos.set(cRight, { x: p.x + HUB_SPACING, y: p.y });
      placeChildren(cRight, -Math.PI * 0.48, Math.PI * 0.48, depth + 1);
      return;
    }
    const totalW = ch.reduce((s, c) => s + weight.get(c)!, 0);
    let curA = a0;
    for (const c of ch) {
      const share = (a1 - a0) * (weight.get(c)! / totalW);
      const mid = curA + share / 2;
      const step = HUB_SPACING * (depth === 1 && ch.length > 4 ? 1.15 : 1);
      localPos.set(c, { x: p.x + Math.cos(mid) * step, y: p.y + Math.sin(mid) * step });
      const cone = Math.min(Math.max(share * 1.15, 0.9), Math.PI * 1.35);
      placeChildren(c, mid - cone / 2, mid + cone / 2, depth + 1);
      curA += share;
    }
  };
  placeChildren(root, -Math.PI, Math.PI, 1);

  const compSet = new Set(comp);
  const compEdges = hubEdges.filter((e) => compSet.has(e.from) && compSet.has(e.to));
  if (comp.length > 1) {
    for (let it = 0; it < 140; it++) {
      const f = new Map(comp.map((id) => [id, { x: 0, y: 0 }]));
      for (const e of compEdges) {
        const a = localPos.get(e.from)!;
        const b = localPos.get(e.to)!;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const k = ((d - HUB_SPACING) / d) * 0.06;
        f.get(e.from)!.x += dx * k; f.get(e.from)!.y += dy * k;
        f.get(e.to)!.x -= dx * k; f.get(e.to)!.y -= dy * k;
      }
      const repDist = HUB_SPACING * 1.2;
      for (let i = 0; i < comp.length; i++) {
        for (let j = i + 1; j < comp.length; j++) {
          const a = localPos.get(comp[i])!;
          const b = localPos.get(comp[j])!;
          const dx = b.x - a.x, dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > repDist * repDist) continue;
          const d = Math.sqrt(d2) || 1;
          const push = ((repDist - d) / d) * 0.3;
          f.get(comp[i])!.x -= dx * push; f.get(comp[i])!.y -= dy * push;
          f.get(comp[j])!.x += dx * push; f.get(comp[j])!.y += dy * push;
        }
      }
      for (const id of comp) {
        if (id === root) continue;
        const p = localPos.get(id)!, d = f.get(id)!;
        p.x += Math.max(-30, Math.min(30, d.x));
        p.y += Math.max(-30, Math.min(30, d.y));
      }
    }
  }
  return localPos;
}

/** Partition a set of hub IDs into connected components. */
function hubComponents(hubs: string[], hubAdj: Map<string, string[]>, preferredRoot?: string | null): string[][] {
  const allowed = new Set(hubs);
  const visited = new Set<string>();
  const comps: string[][] = [];
  for (const h of hubs) {
    if (visited.has(h)) continue;
    const comp: string[] = [];
    const q = [h];
    visited.add(h);
    while (q.length) {
      const cur = q.shift()!;
      comp.push(cur);
      for (const n of hubAdj.get(cur) ?? []) {
        if (allowed.has(n) && !visited.has(n)) { visited.add(n); q.push(n); }
      }
    }
    comps.push(comp);
  }
  comps.sort((a, b) => {
    const aHas = preferredRoot && a.includes(preferredRoot) ? 1 : 0;
    const bHas = preferredRoot && b.includes(preferredRoot) ? 1 : 0;
    return bHas - aHas || b.length - a.length || a[0].localeCompare(b[0]);
  });
  return comps;
}

/**
 * Derive clean, collision-free exit positions around a hub:
 * - Only placed in angular gaps NOT occupied by hub-to-hub edges (>= HUB_EDGE_CLEARANCE away).
 * - Radius scales with exit count so adjacent exits are >= EXIT_ARC_GAP apart along the arc.
 * - Falls back to a staggered 2nd ring if too many exits share one gap.
 * - Manually pinned exits stay fixed where the user dropped them.
 */
function placeHubExitFan(
  hubPos: Pt,
  exits: string[],
  hubEdgeAngles: number[],
  pinned: Set<string>,
  pos: Map<string, Pt>,
) {
  const unpinned = exits.filter((ex) => !pinned.has(ex));
  if (unpinned.length === 0) return;

  // Include pinned exits as occupied angles so unpinned exits avoid them too
  const occupied = [...hubEdgeAngles];
  for (const ex of exits) {
    if (pinned.has(ex) && pos.has(ex)) {
      const ep = pos.get(ex)!;
      occupied.push(Math.atan2(ep.y - hubPos.y, ep.x - hubPos.x));
    }
  }

  const n = unpinned.length;
  if (occupied.length === 0) {
    // Standalone hub (no hub-to-hub edges): distribute evenly around full 360°
    const step = (Math.PI * 2) / n;
    const reqR = n > 1 ? Math.max(SPOKE_BASE_RADIUS, EXIT_ARC_GAP / step) : SPOKE_BASE_RADIUS;
    if (reqR <= SPOKE_MAX_SINGLE_RADIUS) {
      for (let i = 0; i < n; i++) {
        const ang = -Math.PI / 2 + i * step;
        pos.set(unpinned[i], { x: hubPos.x + Math.cos(ang) * reqR, y: hubPos.y + Math.sin(ang) * reqR });
      }
    } else {
      // Staggered 2-ring fan around full circle
      const innerCount = Math.ceil(n / 2);
      const outerCount = n - innerCount;
      const innerStep = (Math.PI * 2) / innerCount;
      for (let i = 0; i < innerCount; i++) {
        const ang = -Math.PI / 2 + i * innerStep;
        pos.set(unpinned[i], {
          x: hubPos.x + Math.cos(ang) * SPOKE_BASE_RADIUS,
          y: hubPos.y + Math.sin(ang) * SPOKE_BASE_RADIUS,
        });
      }
      const outerR = SPOKE_BASE_RADIUS + SPOKE_RING_STEP;
      for (let j = 0; j < outerCount; j++) {
        const ang = -Math.PI / 2 + (j + 0.5) * innerStep;
        pos.set(unpinned[innerCount + j], {
          x: hubPos.x + Math.cos(ang) * outerR,
          y: hubPos.y + Math.sin(ang) * outerR,
        });
      }
    }
    return;
  }

  // Compute all open angular gaps between occupied hub edges
  const sorted = occupied.map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((a, b) => a - b);
  const gaps: { start: number; width: number; usableStart: number; usableWidth: number }[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
    const w = b - a;
    const pad = Math.min(HUB_EDGE_CLEARANCE, w * 0.35);
    const usableWidth = Math.max(0, w - 2 * pad);
    gaps.push({ start: a, width: w, usableStart: a + pad, usableWidth });
  }
  gaps.sort((a, b) => b.usableWidth - a.usableWidth);

  // Distribute exits across usable gaps proportionally so exits don't bunch on one side
  const goodGaps = gaps.filter((g) => g.usableWidth >= 0.25);
  const chosenGaps = goodGaps.length > 0 ? goodGaps : [gaps[0]];
  const totalUsable = chosenGaps.reduce((s, g) => s + Math.max(0.1, g.usableWidth), 0);

  const allocations: { gap: (typeof gaps)[number]; count: number }[] = [];
  if (n === 1 || chosenGaps.length === 1) {
    allocations.push({ gap: chosenGaps[0], count: n });
  } else if (n === 2 && chosenGaps[1].usableWidth >= 1.35) {
    // Two exits with two large open gaps (e.g. a hub between two hub edges): place one in each gap
    allocations.push({ gap: chosenGaps[0], count: 1 }, { gap: chosenGaps[1], count: 1 });
  } else if (n === 2 && chosenGaps[0].usableWidth >= 1.0) {
    allocations.push({ gap: chosenGaps[0], count: n });
  } else {
    let remaining = n;
    for (let gi = 0; gi < chosenGaps.length && remaining > 0; gi++) {
      const g = chosenGaps[gi];
      const ideal = Math.round((n * Math.max(0.1, g.usableWidth)) / totalUsable);
      const count = gi === chosenGaps.length - 1 ? remaining : Math.min(remaining, Math.max(0, ideal));
      if (count > 0) {
        allocations.push({ gap: g, count });
        remaining -= count;
      }
    }
    if (remaining > 0) allocations[0].count += remaining;
  }

  let cursor = 0;
  for (const { gap, count } of allocations) {
    const mid = gap.usableStart + gap.usableWidth / 2;
    if (count === 1) {
      pos.set(unpinned[cursor++], {
        x: hubPos.x + Math.cos(mid) * SPOKE_BASE_RADIUS,
        y: hubPos.y + Math.sin(mid) * SPOKE_BASE_RADIUS,
      });
      continue;
    }

    // Spread evenly across the gap; give generous ~60° separation for 2–4 exits so dots and labels never crowd
    const idealStep = Math.max(EXIT_ARC_GAP / SPOKE_BASE_RADIUS, 1.05); // ~60°
    const maxSpread = Math.min(gap.usableWidth, Math.max(gap.usableWidth * 0.82, (count - 1) * idealStep));
    const span = Math.min(gap.usableWidth, (count - 1) * idealStep);
    const useSpan = count <= 4 ? Math.min(maxSpread, Math.max(span, Math.min(gap.usableWidth, (count - 1) * 1.1))) : gap.usableWidth;
    const reqRadius = Math.max(SPOKE_BASE_RADIUS, ((count - 1) * EXIT_ARC_GAP) / Math.max(0.25, useSpan));

    if (reqRadius <= SPOKE_MAX_SINGLE_RADIUS) {
      const a0 = mid - useSpan / 2;
      for (let i = 0; i < count && cursor < n; i++) {
        const ang = a0 + (i / (count - 1)) * useSpan;
        pos.set(unpinned[cursor++], {
          x: hubPos.x + Math.cos(ang) * reqRadius,
          y: hubPos.y + Math.sin(ang) * reqRadius,
        });
      }
    } else {
      // Too many exits for one ring in this gap: split into 2 concentric rings with staggered angles
      const innerCount = Math.ceil(count / 2);
      const outerCount = count - innerCount;
      const a0 = gap.usableStart;
      const usable = Math.max(0.3, gap.usableWidth);
      const innerR = Math.min(
        SPOKE_MAX_SINGLE_RADIUS,
        Math.max(SPOKE_BASE_RADIUS, innerCount > 1 ? ((innerCount - 1) * EXIT_ARC_GAP) / usable : SPOKE_BASE_RADIUS),
      );
      const outerR = innerR + SPOKE_RING_STEP;
      const innerAngles: number[] = [];
      for (let i = 0; i < innerCount && cursor < n; i++) {
        const frac = innerCount === 1 ? 0.5 : i / (innerCount - 1);
        const ang = a0 + frac * usable;
        innerAngles.push(ang);
        pos.set(unpinned[cursor++], {
          x: hubPos.x + Math.cos(ang) * innerR,
          y: hubPos.y + Math.sin(ang) * innerR,
        });
      }
      for (let j = 0; j < outerCount && cursor < n; j++) {
        // Stagger halfway between inner ring angles
        const ang =
          innerAngles.length >= 2 && j < innerAngles.length - 1
            ? (innerAngles[j] + innerAngles[j + 1]) / 2
            : a0 + ((j + 0.5) / outerCount) * usable;
        pos.set(unpinned[cursor++], {
          x: hubPos.x + Math.cos(ang) * outerR,
          y: hubPos.y + Math.sin(ang) * outerR,
        });
      }
    }
  }
}

/**
 * Update Road Graph layout:
 * - Hubs (and bridges) are strictly FROZEN once placed — adding a connection NEVER moves any existing hub.
 * - Unpinned dead-end exits are derived cleanly from their parent hub so a hub's fan re-flows evenly
 *   when exits are added or removed, without moving any hub.
 */
export function updateRoadLayout(
  graph: RoadGraph,
  prev: RoadLayoutState,
  preferredRoot?: string | null,
): RoadLayoutState {
  const pos = new Map<string, Pt>();
  const pinned = new Set(prev.pinned);
  const exitParent = new Map<string, string>();

  // Copy ALL existing hub/bridge positions and manually pinned exit positions verbatim
  for (const [id, p] of prev.pos) {
    const role = graph.roles.get(id);
    if (role !== 'exit' || pinned.has(id)) {
      pos.set(id, { x: p.x, y: p.y });
    }
  }

  const hubAdj = new Map<string, string[]>();
  for (const h of graph.hubs) hubAdj.set(h, []);
  for (const c of graph.hubEdges) {
    hubAdj.get(c.from)?.push(c.to);
    hubAdj.get(c.to)?.push(c.from);
  }
  for (const nbs of hubAdj.values()) nbs.sort();

  const hasConnections = graph.hubEdges.length > 0 || graph.exitEdges.length > 0 || graph.bridgeEdges.length > 0;
  // Treat as initial batch until real connections have been laid out (prevents a pre-loaded solo `home`
  // placeholder from throwing the whole first load into incremental fallback mode)
  const isInitial = !prev.initialized && hasConnections;
  let initialized = prev.initialized || isInitial;

  if (isInitial && graph.hubs.length > 0) {
    pos.clear();
    const comps = hubComponents(graph.hubs, hubAdj, preferredRoot);
    // Pack disconnected components in a balanced 2D shelf so multi-component graphs stay compact (~4:3)
    const fanMargin = 310;
    const gap = 250;
    let rowStartX = 0;
    let rowX = 0;
    let rowY = 0;
    let rowMaxY = 0;
    let maxRowWidth = 1800;

    for (let ci = 0; ci < comps.length; ci++) {
      const comp = comps[ci];
      const localPos = layoutFreshHubComponent(comp, hubAdj, hubEdgesOf(graph), preferredRoot);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of localPos.values()) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const boxW = (maxX - minX) + fanMargin * 2;
      const boxH = (maxY - minY) + fanMargin * 2;

      if (ci === 0) {
        maxRowWidth = Math.max(1800, boxW * 1.08);
        for (const [id, p] of localPos) pos.set(id, { x: p.x, y: p.y });
        rowStartX = minX - fanMargin;
        rowX = rowStartX;
        rowY = maxY + fanMargin + gap;
        rowMaxY = rowY;
      } else {
        if (rowX > rowStartX && (rowX - rowStartX) + boxW > maxRowWidth) {
          // Wrap to a new row cleanly below the previous row
          rowX = rowStartX;
          rowY = rowMaxY + gap;
          rowMaxY = rowY + boxH;
        } else {
          rowMaxY = Math.max(rowMaxY, rowY + boxH);
        }
        const shiftX = rowX - (minX - fanMargin);
        const shiftY = rowY - (minY - fanMargin);
        for (const [id, p] of localPos) pos.set(id, { x: p.x + shiftX, y: p.y + shiftY });
        rowX += boxW + gap;
      }
    }
  } else {
    // Incremental placement for newly added hubs (existing hubs NEVER move!)
    const unplaced = graph.hubs.filter((h) => !pos.has(h));

    // 1. Place hubs connected to already-placed hubs in BFS order
    let progress = true;
    while (progress) {
      progress = false;
      for (const h of unplaced) {
        if (pos.has(h)) continue;
        const placedNbs = (hubAdj.get(h) ?? []).filter((n) => pos.has(n));
        if (placedNbs.length === 0) continue;

        const parent = placedNbs[0];
        const pp = pos.get(parent)!;
        const existingHubPts = graph.hubs.filter((x) => pos.has(x)).map((x) => ({ id: x, p: pos.get(x)! }));
        const existingEdgePts = graph.hubEdges
          .filter((e) => pos.has(e.from) && pos.has(e.to))
          .map((e) => [pos.get(e.from)!, pos.get(e.to)!] as const);

        let bestPt: Pt = { x: pp.x + HUB_SPACING, y: pp.y };
        let bestScore = -Infinity;
        for (const radius of [HUB_SPACING, HUB_SPACING * 1.35, HUB_SPACING * 1.75, HUB_SPACING * 2.2]) {
          for (let k = 0; k < 24; k++) {
            const ang = (k / 24) * Math.PI * 2;
            const cand = { x: pp.x + Math.cos(ang) * radius, y: pp.y + Math.sin(ang) * radius };
            let minHubD = Infinity;
            for (const other of existingHubPts) {
              const d = Math.hypot(cand.x - other.p.x, cand.y - other.p.y);
              if (d < minHubD) minHubD = d;
            }
            let crossings = 0;
            for (const [a, b] of existingEdgePts) {
              if (a === pp || b === pp) continue;
              if (segCrosses(pp, cand, a, b)) crossings++;
            }
            let extraDist = 0;
            for (let j = 1; j < placedNbs.length; j++) {
              const np = pos.get(placedNbs[j])!;
              extraDist += Math.hypot(cand.x - np.x, cand.y - np.y);
            }
            const clearBonus = Math.min(minHubD, MIN_HUB_DIST * 1.15);
            const overlapPenalty = minHubD < MIN_HUB_DIST ? (MIN_HUB_DIST - minHubD) * 8 : 0;
            const score = clearBonus - overlapPenalty - crossings * 320 - radius * 0.2 - extraDist * 0.12;
            if (score > bestScore) {
              bestScore = score;
              bestPt = cand;
            }
          }
          if (bestScore > MIN_HUB_DIST * 0.85) break;
        }
        pos.set(h, bestPt);
        progress = true;
      }
    }

    // 2. Lay out any brand-new disconnected hub components cleanly beside the existing bounding box
    const remaining = unplaced.filter((h) => !pos.has(h));
    if (remaining.length > 0) {
      let maxExistingX = pos.size === 0 ? -450 : -Infinity;
      for (const p of pos.values()) if (p.x > maxExistingX) maxExistingX = p.x;
      let nextRightX = maxExistingX + 230;
      const newComps = hubComponents(remaining, hubAdj, preferredRoot);
      for (const comp of newComps) {
        const localPos = layoutFreshHubComponent(comp, hubAdj, graph.hubEdges, preferredRoot);
        let minX = Infinity, maxX = -Infinity;
        for (const p of localPos.values()) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
        }
        const fanMargin = 230;
        const shiftX = pos.size === 0 ? 0 : nextRightX - (minX - fanMargin) + 220;
        for (const [id, p] of localPos) pos.set(id, { x: p.x + shiftX, y: p.y });
        nextRightX = maxX + shiftX + fanMargin;
      }
    }
  }

  // Place any unplaced bridge exits (world zones connected to 2+ hubs) midway between their hubs
  for (const b of graph.bridges) {
    if (pos.has(b)) continue;
    const nbs = [...(graph.adj.get(b) ?? [])].map((n) => pos.get(n)).filter(Boolean) as Pt[];
    if (nbs.length > 0) {
      const cx = nbs.reduce((s, p) => s + p.x, 0) / nbs.length;
      const cy = nbs.reduce((s, p) => s + p.y, 0) / nbs.length;
      pos.set(b, { x: cx, y: cy + 52 });
    }
  }

  // Derive dead-end exit fans around each hub (smoothly re-flows a hub's unpinned exits without moving any hub)
  for (const [hub, exits] of graph.exitsByHub) {
    const hp = pos.get(hub);
    if (!hp || exits.length === 0) continue;
    for (const ex of exits) exitParent.set(ex, hub);

    const hubEdgeAngles: number[] = [];
    for (const n of graph.adj.get(hub) ?? []) {
      if (graph.roles.get(n) === 'exit') continue;
      const np = pos.get(n);
      if (np) hubEdgeAngles.push(Math.atan2(np.y - hp.y, np.x - hp.x));
    }
    placeHubExitFan(hp, exits, hubEdgeAngles, pinned, pos);
  }

  return { pos, pinned, exitParent, initialized };
}

function hubEdgesOf(graph: RoadGraph): Connection[] {
  return graph.hubEdges;
}

/** Drag/pin a node to a new position. Moving a hub carries its unpinned dead-end exits along with it. */
export function moveRoadNode(
  state: RoadLayoutState,
  graph: RoadGraph,
  id: string,
  nextPt: Pt,
): RoadLayoutState {
  const cur = state.pos.get(id);
  if (!cur) return state;
  const dx = nextPt.x - cur.x;
  const dy = nextPt.y - cur.y;
  const pos = new Map(state.pos);
  const pinned = new Set(state.pinned);
  pos.set(id, { x: nextPt.x, y: nextPt.y });
  pinned.add(id);

  if (graph.roles.get(id) === 'hub') {
    for (const ex of graph.exitsByHub.get(id) ?? []) {
      if (pinned.has(ex)) continue;
      const ep = pos.get(ex);
      if (ep) pos.set(ex, { x: ep.x + dx, y: ep.y + dy });
    }
  }
  return { ...state, pos, pinned };
}

/** BFS hop distance from a focal node across active connections. */
export function computeHops(focalId: string | null, adj: Map<string, Set<string>>): Map<string, number> {
  const hops = new Map<string, number>();
  if (!focalId || !adj.has(focalId)) return hops;
  hops.set(focalId, 0);
  const q = [focalId];
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    const d = hops.get(u)!;
    for (const v of adj.get(u) ?? []) {
      if (!hops.has(v)) {
        hops.set(v, d + 1);
        q.push(v);
      }
    }
  }
  return hops;
}
