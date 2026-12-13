import { realZoneId, zoneById } from '../shared/zones';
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

// Exits are full-size nodes spaced identically to hubs: spoke length === hub-to-hub spacing.
export const HUB_SPACING = 360;
/** Whitespace between the home chain and the off chains, and between off chains (world units). */
export const MAIN_CHAIN_GAP = 1100;
export const OFF_CHAIN_GAP_X = 760;
export const OFF_CHAIN_GAP_Y = 640;
export const SPOKE_BASE_RADIUS = HUB_SPACING;
export const SPOKE_RING_STEP = 155;
export const MIN_SPOKE_ANGLE = (36 * Math.PI) / 180; // >= ~35° between adjacent exit spokes
export const HUB_EDGE_CLEARANCE = (38 * Math.PI) / 180; // minimum clearance from any hub-to-hub edge
export const MIN_HUB_DIST = HUB_SPACING * 0.92;
const LABEL_FOOTPRINT_PAD = 95;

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
    const z = zoneById.get(realZoneId(id));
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

export function segCrosses(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const ccw = (p1: Pt, p2: Pt, p3: Pt) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

function closestPointOnSeg(p: Pt, a: Pt, b: Pt): Pt {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-6) return a;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
  return { x: a.x + t * vx, y: a.y + t * vy };
}

function pointToSegDist(p: Pt, a: Pt, b: Pt): number {
  const q = closestPointOnSeg(p, a, b);
  return Math.hypot(p.x - q.x, p.y - q.y);
}

/** Estimate the outer world radius occupied by a hub's exit fan (including exit node + label margin). */
export function hubFanFootprint(exitCount: number, hubDegree: number): number {
  if (exitCount <= 0) return 110;
  const singleCap = Math.max(1, Math.floor((Math.PI * 2 - hubDegree * HUB_EDGE_CLEARANCE * 1.8) / MIN_SPOKE_ANGLE));
  const rings = exitCount > singleCap ? 2 : 1;
  const outerR = SPOKE_BASE_RADIUS + (rings - 1) * SPOKE_RING_STEP;
  return outerR + LABEL_FOOTPRINT_PAD;
}

/**
 * Ideal hub-to-hub edge length between two adjacent hubs:
 * - Uses HUB_SPACING verbatim when hubs have light exit fans (<= 3 exits in wide gaps), so hub-to-hub edges
 *   and hub-to-exit spokes match 1:1.
 * - Expands gently when adjacent hubs both carry heavy exit fans (e.g. 5–8 exits each in stress graphs) so
 *   full-length exit fans never overlap each other.
 */
function adjacentHubEdgeLength(u: string, v: string, exitsByHub: Map<string, string[]>, hubAdj: Map<string, string[]>): number {
  const eu = exitsByHub.get(u)?.length ?? 0;
  const ev = exitsByHub.get(v)?.length ?? 0;
  const du = hubAdj.get(u)?.length ?? 0;
  const dv = hubAdj.get(v)?.length ?? 0;
  // Light hubs keep exact 1:1 HUB_SPACING because exits stay in wide gaps well clear of the shared edge
  if (eu + ev <= 4 && Math.max(eu, ev) <= 3 && Math.max(du, dv) <= 2) {
    return HUB_SPACING;
  }
  if (eu === 0 && ev === 0) return HUB_SPACING;
  // Reserve fan clearance when either hub's exits must encroach within ~60° of the shared hub edge
  const fu = eu === 0 ? 90 : hubFanFootprint(eu, du);
  const fv = ev === 0 ? 90 : hubFanFootprint(ev, dv);
  // Two full fans pointing partially toward each other need ~0.78 * (fu + fv) along the edge
  return Math.max(HUB_SPACING, Math.round((fu + fv) * 0.84));
}

/**
 * Derive clean, collision-free exit positions around a hub:
 * - Spoke length starts at SPOKE_BASE_RADIUS === HUB_SPACING (never shrunk into short stubs).
 * - Only placed in angular gaps NOT occupied by hub-to-hub edges (>= HUB_EDGE_CLEARANCE away).
 * - Keeps >= MIN_SPOKE_ANGLE (~36°) between adjacent spokes; splits into staggered concentric rings
 *   whenever more exits exist than fit cleanly in one ring.
 * - Manually pinned exits stay fixed where the user dropped them.
 */
export function placeHubExitFan(
  hubPos: Pt,
  exits: string[],
  hubEdgeAngles: number[],
  pinned: Set<string>,
  pos: Map<string, Pt>,
) {
  const unpinned = exits.filter((ex) => !pinned.has(ex));
  if (unpinned.length === 0) return;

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
    const maxSingle = Math.max(1, Math.floor((Math.PI * 2) / MIN_SPOKE_ANGLE));
    if (n <= maxSingle) {
      const step = (Math.PI * 2) / n;
      for (let i = 0; i < n; i++) {
        const ang = -Math.PI / 2 + i * step;
        pos.set(unpinned[i], {
          x: hubPos.x + Math.cos(ang) * SPOKE_BASE_RADIUS,
          y: hubPos.y + Math.sin(ang) * SPOKE_BASE_RADIUS,
        });
      }
    } else {
      const rings = Math.ceil(n / maxSingle);
      let cursor = 0;
      for (let rIdx = 0; rIdx < rings && cursor < n; rIdx++) {
        const remaining = n - cursor;
        const ringCount = rIdx === rings - 1 ? remaining : Math.ceil(remaining / (rings - rIdx));
        const step = (Math.PI * 2) / ringCount;
        const offset = (rIdx % 2) * (step / 2);
        const radius = SPOKE_BASE_RADIUS + rIdx * SPOKE_RING_STEP;
        for (let i = 0; i < ringCount && cursor < n; i++) {
          const ang = -Math.PI / 2 + i * step + offset;
          pos.set(unpinned[cursor++], {
            x: hubPos.x + Math.cos(ang) * radius,
            y: hubPos.y + Math.sin(ang) * radius,
          });
        }
      }
    }
    return;
  }

  // Compute all open angular gaps between occupied hub edges
  const sorted = occupied.map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((a, b) => a - b);
  const gaps: { start: number; width: number; usableStart: number; usableWidth: number; wideClearStart: number; wideClearWidth: number }[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
    const w = b - a;
    const minPad = Math.min(HUB_EDGE_CLEARANCE, w * 0.35);
    const widePad = Math.min(1.12, w * 0.34); // ~64° clearance when gap is generous (prevents adjacent-hub fan clashes at 1x spacing)
    gaps.push({
      start: a,
      width: w,
      usableStart: a + minPad,
      usableWidth: Math.max(0, w - 2 * minPad),
      wideClearStart: a + widePad,
      wideClearWidth: Math.max(0, w - 2 * widePad),
    });
  }
  gaps.sort((a, b) => b.usableWidth - a.usableWidth);

  const goodGaps = gaps.filter((g) => g.usableWidth >= 0.2);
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

    // Prefer wideClearWidth (~64° from hub edges) when all `count` exits fit at >= MIN_SPOKE_ANGLE;
    // otherwise expand into full usableWidth (~38° from hub edges) before splitting into staggered rings.
    const maxSingleInWide = Math.floor(gap.wideClearWidth / MIN_SPOKE_ANGLE) + 1;
    const maxSingleInFull = Math.floor(gap.usableWidth / MIN_SPOKE_ANGLE) + 1;

    if (count <= maxSingleInFull) {
      const availSpan = count <= maxSingleInWide ? gap.wideClearWidth : gap.usableWidth;
      // Comfortable ~54° step for 2–4 exits (capped to available span), or evenly filling the gap
      const idealStep = Math.max(MIN_SPOKE_ANGLE, 0.94);
      const useSpan = count <= 4 ? Math.min(availSpan, (count - 1) * idealStep) : availSpan;
      const a0 = mid - useSpan / 2;
      for (let i = 0; i < count && cursor < n; i++) {
        const ang = a0 + (i / (count - 1)) * useSpan;
        pos.set(unpinned[cursor++], {
          x: hubPos.x + Math.cos(ang) * SPOKE_BASE_RADIUS,
          y: hubPos.y + Math.sin(ang) * SPOKE_BASE_RADIUS,
        });
      }
    } else {
      // More exits than fit in one ring at >= 36°: split into staggered concentric rings
      const usable = Math.max(0.35, gap.usableWidth);
      const a0 = gap.usableStart;
      const capPerRing = Math.max(2, maxSingleInFull);
      const rings = Math.max(2, Math.ceil(count / capPerRing));
      let placedInGap = 0;
      let prevRingAngles: number[] = [];

      for (let rIdx = 0; rIdx < rings && placedInGap < count && cursor < n; rIdx++) {
        const left = count - placedInGap;
        const ringCount = rIdx === rings - 1 ? left : Math.ceil(left / (rings - rIdx));
        const radius = SPOKE_BASE_RADIUS + rIdx * SPOKE_RING_STEP;
        const ringAngles: number[] = [];

        if (rIdx % 2 === 1 && prevRingAngles.length >= 2) {
          // Stagger halfway between previous ring's spokes
          for (let j = 0; j < ringCount && cursor < n; j++) {
            const ang =
              j < prevRingAngles.length - 1
                ? (prevRingAngles[j] + prevRingAngles[j + 1]) / 2
                : a0 + ((j + 0.5) / ringCount) * usable;
            ringAngles.push(ang);
            pos.set(unpinned[cursor++], {
              x: hubPos.x + Math.cos(ang) * radius,
              y: hubPos.y + Math.sin(ang) * radius,
            });
            placedInGap++;
          }
        } else {
          for (let i = 0; i < ringCount && cursor < n; i++) {
            const frac = ringCount === 1 ? 0.5 : i / (ringCount - 1);
            const ang = a0 + frac * usable;
            ringAngles.push(ang);
            pos.set(unpinned[cursor++], {
              x: hubPos.x + Math.cos(ang) * radius,
              y: hubPos.y + Math.sin(ang) * radius,
            });
            placedInGap++;
          }
        }
        prevRingAngles = ringAngles;
      }
    }
  }
}

/** Lay out a fresh connected component of hubs around (0, 0) with footprint-aware spacing and edge clearance. */
function layoutFreshHubComponent(
  comp: string[],
  hubAdj: Map<string, string[]>,
  hubEdges: Connection[],
  exitsByHub: Map<string, string[]>,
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
      const step = adjacentHubEdgeLength(u, c, exitsByHub, hubAdj);
      localPos.set(c, { x: p.x + step, y: p.y });
      placeChildren(c, -Math.PI * 0.55, Math.PI * 0.55, depth + 1);
      return;
    }
    if (depth === 1 && ch.length === 2) {
      const [cLeft, cRight] = ch;
      const stepL = adjacentHubEdgeLength(u, cLeft, exitsByHub, hubAdj);
      const stepR = adjacentHubEdgeLength(u, cRight, exitsByHub, hubAdj);
      localPos.set(cLeft, { x: p.x - stepL, y: p.y });
      placeChildren(cLeft, Math.PI - Math.PI * 0.48, Math.PI + Math.PI * 0.48, depth + 1);
      localPos.set(cRight, { x: p.x + stepR, y: p.y });
      placeChildren(cRight, -Math.PI * 0.48, Math.PI * 0.48, depth + 1);
      return;
    }
    const totalW = ch.reduce((s, c) => s + weight.get(c)!, 0);
    let curA = a0;
    for (const c of ch) {
      const share = (a1 - a0) * (weight.get(c)! / totalW);
      const mid = curA + share / 2;
      const baseStep = adjacentHubEdgeLength(u, c, exitsByHub, hubAdj);
      const step = baseStep * (depth === 1 && ch.length > 4 ? 1.15 : 1);
      localPos.set(c, { x: p.x + Math.cos(mid) * step, y: p.y + Math.sin(mid) * step });
      const cone = Math.min(Math.max(share * 1.15, 0.9), Math.PI * 1.35);
      placeChildren(c, mid - cone / 2, mid + cone / 2, depth + 1);
      curA += share;
    }
  };
  placeChildren(root, -Math.PI, Math.PI, 1);

  const compSet = new Set(comp);
  const compEdges = hubEdges.filter((e) => compSet.has(e.from) && compSet.has(e.to));
  const edgePairSet = new Set<string>();
  const edgeTargetLen = new Map<Connection, number>();
  for (const e of compEdges) {
    edgePairSet.add(`${e.from}|${e.to}`);
    edgePairSet.add(`${e.to}|${e.from}`);
    edgeTargetLen.set(e, adjacentHubEdgeLength(e.from, e.to, exitsByHub, hubAdj));
  }
  const footprint = new Map<string, number>();
  for (const id of comp) {
    footprint.set(id, hubFanFootprint(exitsByHub.get(id)?.length ?? 0, hubAdj.get(id)?.length ?? 0));
  }

  if (comp.length > 1) {
    for (let it = 0; it < 180; it++) {
      const f = new Map(comp.map((id) => [id, { x: 0, y: 0 }]));
      // 1. Edge springs toward footprint-aware target length
      for (const e of compEdges) {
        const a = localPos.get(e.from)!;
        const b = localPos.get(e.to)!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const target = edgeTargetLen.get(e)!;
        const k = ((d - target) / d) * 0.07;
        f.get(e.from)!.x += dx * k;
        f.get(e.from)!.y += dy * k;
        f.get(e.to)!.x -= dx * k;
        f.get(e.to)!.y -= dy * k;
      }
      // 2. Footprint-aware hub-hub repulsion so non-adjacent exit fans never overlap
      for (let i = 0; i < comp.length; i++) {
        for (let j = i + 1; j < comp.length; j++) {
          const u = comp[i];
          const v = comp[j];
          const a = localPos.get(u)!;
          const b = localPos.get(v)!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const isAdj = edgePairSet.has(`${u}|${v}`);
          const repDist = isAdj
            ? adjacentHubEdgeLength(u, v, exitsByHub, hubAdj)
            : Math.max(HUB_SPACING * 1.35, footprint.get(u)! + footprint.get(v)!);
          const d2 = dx * dx + dy * dy;
          if (d2 >= repDist * repDist) continue;
          const d = Math.sqrt(d2) || 1;
          const push = ((repDist - d) / d) * 0.34;
          f.get(u)!.x -= dx * push;
          f.get(u)!.y -= dy * push;
          f.get(v)!.x += dx * push;
          f.get(v)!.y += dy * push;
        }
      }
      // 3. Hub-to-non-incident-edge repulsion so passing hub edges never slice through another hub's exit fan
      for (const id of comp) {
        const p = localPos.get(id)!;
        const minEdgeClear = footprint.get(id)! + 55;
        for (const e of compEdges) {
          if (e.from === id || e.to === id) continue;
          const a = localPos.get(e.from)!;
          const b = localPos.get(e.to)!;
          const q = closestPointOnSeg(p, a, b);
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const d = Math.hypot(dx, dy);
          if (d >= minEdgeClear) continue;
          const nx = d > 1e-3 ? dx / d : 0;
          const ny = d > 1e-3 ? dy / d : -1;
          const push = (minEdgeClear - d) * 0.22;
          f.get(id)!.x += nx * push;
          f.get(id)!.y += ny * push;
          f.get(e.from)!.x -= nx * push * 0.25;
          f.get(e.from)!.y -= ny * push * 0.25;
          f.get(e.to)!.x -= nx * push * 0.25;
          f.get(e.to)!.y -= ny * push * 0.25;
        }
      }
      for (const id of comp) {
        if (id === root) continue;
        const p = localPos.get(id)!;
        const d = f.get(id)!;
        p.x += Math.max(-36, Math.min(36, d.x));
        p.y += Math.max(-36, Math.min(36, d.y));
      }
    }
  }
  return localPos;
}

/** Measure exact bounding box of a component INCLUDING its full exit fans so shelf packing has zero overlaps/crossings. */
function measureComponentBoundsWithFans(
  comp: string[],
  localPos: Map<string, Pt>,
  graph: RoadGraph,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const tempPos = new Map<string, Pt>();
  for (const [id, p] of localPos) tempPos.set(id, { x: p.x, y: p.y });
  const emptyPinned = new Set<string>();
  for (const hub of comp) {
    const hp = tempPos.get(hub);
    const exits = graph.exitsByHub.get(hub) ?? [];
    if (!hp || exits.length === 0) continue;
    const hubEdgeAngles: number[] = [];
    for (const n of graph.adj.get(hub) ?? []) {
      if (graph.roles.get(n) === 'exit') continue;
      const np = tempPos.get(n);
      if (np) hubEdgeAngles.push(Math.atan2(np.y - hp.y, np.x - hp.x));
    }
    placeHubExitFan(hp, exits, hubEdgeAngles, emptyPinned, tempPos);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of tempPos.values()) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    minX: minX - LABEL_FOOTPRINT_PAD,
    maxX: maxX + LABEL_FOOTPRINT_PAD,
    minY: minY - 85,
    maxY: maxY + 85,
  };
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
 * Update Road Graph layout:
 * - Hubs (and bridges) are strictly FROZEN once placed — adding a connection NEVER moves any existing hub.
 * - Unpinned dead-end exits are derived cleanly from their parent hub at full HUB_SPACING length,
 *   re-flowing smoothly when exits are added or removed without moving any hub.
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

  // A bridge (a world zone linked to 2+ Roads zones) joins those Roads groups, so it's laid out like a hub.
  // Leaving bridges out used to split the groups into separate islands joined by one map-wide line.
  const layoutNodes = [...graph.hubs, ...graph.bridges];
  const layoutEdges = [...graph.hubEdges, ...graph.bridgeEdges];
  const hubAdj = new Map<string, string[]>();
  for (const h of layoutNodes) hubAdj.set(h, []);
  for (const c of layoutEdges) {
    hubAdj.get(c.from)?.push(c.to);
    hubAdj.get(c.to)?.push(c.from);
  }
  for (const nbs of hubAdj.values()) nbs.sort();

  const hasConnections = graph.hubEdges.length > 0 || graph.exitEdges.length > 0 || graph.bridgeEdges.length > 0;
  // Treat as initial batch until real connections have been laid out (prevents a pre-loaded solo `home`
  // placeholder from throwing the whole first load into incremental fallback mode)
  const isInitial = !prev.initialized && hasConnections;
  const initialized = prev.initialized || isInitial;

  if (isInitial && graph.hubs.length > 0) {
    pos.clear();
    const comps = hubComponents(layoutNodes, hubAdj, preferredRoot);
    // Pack disconnected components in disjoint 2D shelf boxes (exact fan+label bounds -> zero inter-component crossings)
    // The canvas is unbounded, so spend whitespace freely: the home chain gets a wide moat,
    // and off chains get clear gaps between each other so they read as separate at a glance.
    const compGapX = OFF_CHAIN_GAP_X;
    const compGapY = OFF_CHAIN_GAP_Y;
    let rowStartX = 0;
    let rowX = 0;
    let rowY = 0;
    let rowMaxY = 0;
    let maxRowWidth = 1800;

    for (let ci = 0; ci < comps.length; ci++) {
      const comp = comps[ci];
      const localPos = layoutFreshHubComponent(comp, hubAdj, layoutEdges, graph.exitsByHub, preferredRoot);
      const b = measureComponentBoundsWithFans(comp, localPos, graph);
      const boxW = b.maxX - b.minX;
      const boxH = b.maxY - b.minY;

      if (ci === 0) {
        maxRowWidth = Math.max(1800, boxW * 1.12);
        for (const [id, p] of localPos) pos.set(id, { x: p.x, y: p.y });
        rowStartX = b.minX;
        rowX = rowStartX;
        // Moat below the home chain grows with its size, so a big main chain doesn't crowd its neighbours
        rowY = b.maxY + Math.max(MAIN_CHAIN_GAP, 0.5 * Math.max(boxW, boxH));
        rowMaxY = rowY;
      } else {
        if (rowX > rowStartX && (rowX - rowStartX) + boxW > maxRowWidth) {
          rowX = rowStartX;
          rowY = rowMaxY + compGapY;
          rowMaxY = rowY + boxH;
        } else {
          rowMaxY = Math.max(rowMaxY, rowY + boxH);
        }
        const shiftX = rowX - b.minX;
        const shiftY = rowY - b.minY;
        for (const [id, p] of localPos) pos.set(id, { x: p.x + shiftX, y: p.y + shiftY });
        rowX += boxW + compGapX;
      }
    }
  } else {
    // Incremental placement for newly added hubs (existing hubs NEVER move!)
    const unplaced = layoutNodes.filter((h) => !pos.has(h));

    // 1. Place hubs connected to already-placed hubs in BFS order with footprint-aware clearance
    let progress = true;
    while (progress) {
      progress = false;
      for (const h of unplaced) {
        if (pos.has(h)) continue;
        const placedNbs = (hubAdj.get(h) ?? []).filter((n) => pos.has(n));
        if (placedNbs.length === 0) continue;

        const parent = placedNbs[0];
        const pp = pos.get(parent)!;
        const baseStep = adjacentHubEdgeLength(parent, h, graph.exitsByHub, hubAdj);
        const myFootprint = hubFanFootprint(graph.exitsByHub.get(h)?.length ?? 0, hubAdj.get(h)?.length ?? 0);
        const existingHubs = layoutNodes
          .filter((x) => pos.has(x))
          .map((x) => ({
            id: x,
            p: pos.get(x)!,
            fp: hubFanFootprint(graph.exitsByHub.get(x)?.length ?? 0, hubAdj.get(x)?.length ?? 0),
          }));
        const existingEdgePts = layoutEdges
          .filter((e) => pos.has(e.from) && pos.has(e.to))
          .map((e) => [pos.get(e.from)!, pos.get(e.to)!] as const);

        let bestPt: Pt = { x: pp.x + baseStep, y: pp.y };
        let bestScore = -Infinity;
        for (const mult of [1, 1.35, 1.75, 2.25]) {
          const radius = baseStep * mult;
          for (let k = 0; k < 24; k++) {
            const ang = (k / 24) * Math.PI * 2;
            const cand = { x: pp.x + Math.cos(ang) * radius, y: pp.y + Math.sin(ang) * radius };
            let minClearance = Infinity;
            let overlapPenalty = 0;
            for (const other of existingHubs) {
              const d = Math.hypot(cand.x - other.p.x, cand.y - other.p.y);
              const req = other.id === parent ? baseStep * 0.92 : Math.max(HUB_SPACING, myFootprint + other.fp);
              if (d < minClearance) minClearance = d;
              if (d < req) overlapPenalty += (req - d) * 8;
            }
            let crossings = 0;
            let segPenalty = 0;
            for (const [a, b] of existingEdgePts) {
              if (a === pp || b === pp) continue;
              if (segCrosses(pp, cand, a, b)) crossings++;
              const sd = pointToSegDist(cand, a, b);
              if (sd < myFootprint) segPenalty += (myFootprint - sd) * 4;
            }
            let extraDist = 0;
            for (let j = 1; j < placedNbs.length; j++) {
              const np = pos.get(placedNbs[j])!;
              extraDist += Math.hypot(cand.x - np.x, cand.y - np.y);
            }
            const score = Math.min(minClearance, HUB_SPACING * 2) - overlapPenalty - segPenalty - crossings * 500 - radius * 0.18 - extraDist * 0.12;
            if (score > bestScore) {
              bestScore = score;
              bestPt = cand;
            }
          }
          if (bestScore > HUB_SPACING * 0.7) break;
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
      let nextRightX = maxExistingX + SPOKE_BASE_RADIUS + LABEL_FOOTPRINT_PAD;
      const newComps = hubComponents(remaining, hubAdj, preferredRoot);
      for (const comp of newComps) {
        const localPos = layoutFreshHubComponent(comp, hubAdj, layoutEdges, graph.exitsByHub, preferredRoot);
        const b = measureComponentBoundsWithFans(comp, localPos, graph);
        const shiftX = pos.size === 0 ? 0 : nextRightX - b.minX + MAIN_CHAIN_GAP;
        for (const [id, p] of localPos) pos.set(id, { x: p.x + shiftX, y: p.y });
        nextRightX = b.maxX + shiftX;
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

  // Derive dead-end exit fans around each hub (full HUB_SPACING length, smooth re-flow without moving any hub)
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

/**
 * Move several nodes together by the same offset (multi-select drag), keeping their positions relative to
 * each other. Each moved node is pinned; exits of moved hubs come along unless they're pinned elsewhere.
 */
export function moveRoadNodes(state: RoadLayoutState, graph: RoadGraph, ids: Iterable<string>, dx: number, dy: number): RoadLayoutState {
  const pos = new Map(state.pos);
  const pinned = new Set(state.pinned);
  const moving = new Set([...ids].filter((id) => pos.has(id)));
  for (const id of [...moving]) {
    if (graph.roles.get(id) !== 'hub') continue;
    for (const ex of graph.exitsByHub.get(id) ?? []) if (!pinned.has(ex)) moving.add(ex);
  }
  for (const id of moving) {
    const p = pos.get(id);
    if (!p) continue;
    pos.set(id, { x: p.x + dx, y: p.y + dy });
  }
  for (const id of ids) if (pos.has(id)) pinned.add(id);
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

/**
 * Best rigid fit (rotation, optional mirror, translation) that maps `from` points onto `to` points
 * (2D Procrustes). Used so a fresh layout lands where the old one was and only changed areas move.
 */
export function fitRigid(from: Pt[], to: Pt[], allowMirror = true): (p: Pt) => Pt {
  const n = from.length;
  if (n === 0) return (p) => p;
  const mean = (ps: Pt[]) => ({ x: ps.reduce((s, p) => s + p.x, 0) / n, y: ps.reduce((s, p) => s + p.y, 0) / n });
  const ca = mean(from);
  const cb = mean(to);
  if (n === 1) return (p) => ({ x: p.x - ca.x + cb.x, y: p.y - ca.y + cb.y });
  const best = (mirror: boolean) => {
    let sxx = 0, sxy = 0, err = 0;
    for (let i = 0; i < n; i++) {
      const ax = from[i].x - ca.x;
      const ay = (from[i].y - ca.y) * (mirror ? -1 : 1);
      const bx = to[i].x - cb.x;
      const by = to[i].y - cb.y;
      sxx += ax * bx + ay * by;
      sxy += ax * by - ay * bx;
    }
    const th = Math.atan2(sxy, sxx);
    const c = Math.cos(th), s = Math.sin(th);
    const f = (p: Pt): Pt => {
      const x = p.x - ca.x;
      const y = (p.y - ca.y) * (mirror ? -1 : 1);
      return { x: x * c - y * s + cb.x, y: x * s + y * c + cb.y };
    };
    for (let i = 0; i < n; i++) {
      const q = f(from[i]);
      err += (q.x - to[i].x) ** 2 + (q.y - to[i].y) ** 2;
    }
    return { f, err };
  };
  const plain = best(false);
  if (!allowMirror) return plain.f;
  const mir = best(true);
  return mir.err < plain.err ? mir.f : plain.f;
}

/**
 * Full re-layout that stays recognisable: every change gets a fresh, low-crossing layout, which is then
 * rotated/shifted to line up with the previous one. Dragged (pinned) nodes keep their spot, and their
 * exits move with them. `tidy` drops pins and alignment for a clean slate.
 */
export function relayoutRoadGraph(
  graph: RoadGraph,
  prev: RoadLayoutState,
  preferredRoot?: string | null,
  opts: { tidy?: boolean } = {},
): RoadLayoutState {
  const fresh = updateRoadLayout(graph, emptyRoadLayout(), preferredRoot);
  if (opts.tidy) return { ...fresh, pinned: new Set() };

  // The fresh layout is deterministic, so usually most zones land exactly where they were. Only when the
  // whole thing shifted or turned (e.g. a new hub joined near the root) do we rotate it back into line.
  const common = [...fresh.pos.keys()].filter((id) => graph.roles.get(id) !== 'exit' && prev.pos.has(id));
  if (common.length > 0) {
    const f = fitRigid(common.map((id) => fresh.pos.get(id)!), common.map((id) => prev.pos.get(id)!));
    const cost = (map: (p: Pt) => Pt) => {
      let moved = 0, dist = 0;
      for (const id of common) {
        const q = map(fresh.pos.get(id)!);
        const p = prev.pos.get(id)!;
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d > 1) moved++;
        dist += d;
      }
      return moved * 1e6 + dist;
    };
    if (cost(f) < cost((p) => p)) for (const [id, p] of fresh.pos) fresh.pos.set(id, f(p));
  }

  const pinned = new Set([...prev.pinned].filter((id) => graph.roles.has(id)));
  for (const id of pinned) {
    const want = prev.pos.get(id);
    const cur = fresh.pos.get(id);
    if (!want || !cur) continue;
    const dx = want.x - cur.x;
    const dy = want.y - cur.y;
    fresh.pos.set(id, { ...want });
    if (graph.roles.get(id) === 'hub') {
      for (const ex of graph.exitsByHub.get(id) ?? []) {
        if (pinned.has(ex)) continue;
        const ep = fresh.pos.get(ex);
        if (ep) fresh.pos.set(ex, { x: ep.x + dx, y: ep.y + dy });
      }
    }
  }
  return { ...fresh, pinned };
}
