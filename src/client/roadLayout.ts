import { zoneById } from '../shared/zones';
import type { Connection } from '../shared/types';
import type { Pt } from './layout';

export type NodeRole = 'hub' | 'exit' | 'bridge';

export interface RoadLayoutState {
  /** Frozen coordinates for every placed node (hub, dead-end exit, or bridge exit). */
  pos: Map<string, Pt>;
  /** Nodes manually dragged/pinned by the user. */
  pinned: Set<string>;
  /** Parent hub for each dead-end exit node. */
  exitParent: Map<string, string>;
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

export const HUB_SPACING = 380;
export const MIN_HUB_DIST = 280;
export const SPOKE_RADIUS = 112;

export function emptyRoadLayout(): RoadLayoutState {
  return { pos: new Map(), pinned: new Set(), exitParent: new Map() };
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

  // First identify all Road hubs
  for (const id of adj.keys()) {
    const z = zoneById.get(id);
    if (z?.kind === 'road') {
      roles.set(id, 'hub');
      hubs.push(id);
      exitsByHub.set(id, []);
    }
  }
  hubs.sort();

  // Classify world endpoints: degree 1 -> dead-end exit fanned around its hub; degree >= 2 -> bridge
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

/**
 * Place newly-seen nodes incrementally without EVER moving any node already in `prev.pos`.
 * - Initial batch: clean radial tree per hub component + separation pass, then frozen.
 * - Subsequent updates: new hubs placed in the cleanest open spot near their parent hub;
 *   new dead-end exits placed in the widest open angular gap around their hub.
 */
export function updateRoadLayout(
  graph: RoadGraph,
  prev: RoadLayoutState,
  preferredRoot?: string | null,
): RoadLayoutState {
  // Copy existing frozen positions verbatim — existing nodes NEVER move
  const pos = new Map<string, Pt>();
  for (const [id, p] of prev.pos) pos.set(id, { x: p.x, y: p.y });
  const pinned = new Set(prev.pinned);
  const exitParent = new Map(prev.exitParent);

  // Build hub-only adjacency
  const hubAdj = new Map<string, string[]>();
  for (const h of graph.hubs) hubAdj.set(h, []);
  for (const c of graph.hubEdges) {
    hubAdj.get(c.from)?.push(c.to);
    hubAdj.get(c.to)?.push(c.from);
  }
  for (const nbs of hubAdj.values()) nbs.sort();

  const isInitial = prev.pos.size === 0;
  const newlyPlacedHubs = new Set<string>();

  if (isInitial && graph.hubs.length > 0) {
    // 1. Partition hubs into connected components
    const visited = new Set<string>();
    const comps: string[][] = [];
    for (const h of graph.hubs) {
      if (visited.has(h)) continue;
      const comp: string[] = [];
      const q = [h];
      visited.add(h);
      while (q.length) {
        const cur = q.shift()!;
        comp.push(cur);
        for (const n of hubAdj.get(cur) ?? []) {
          if (!visited.has(n)) { visited.add(n); q.push(n); }
        }
      }
      comps.push(comp);
    }
    // Primary component (preferredRoot or largest) goes first at origin
    comps.sort((a, b) => {
      const aHas = preferredRoot && a.includes(preferredRoot) ? 1 : 0;
      const bHas = preferredRoot && b.includes(preferredRoot) ? 1 : 0;
      return bHas - aHas || b.length - a.length || a[0].localeCompare(b[0]);
    });

    let nextOffsetX = 0;
    for (const comp of comps) {
      // Pick root: preferredRoot if in component, else highest-degree hub
      const root =
        preferredRoot && comp.includes(preferredRoot)
          ? preferredRoot
          : [...comp].sort((a, b) => (hubAdj.get(b)!.length - hubAdj.get(a)!.length) || a.localeCompare(b))[0];

      // Build BFS spanning tree from root
      const children = new Map<string, string[]>();
      const parent = new Map<string, string>();
      const seen = new Set([root]);
      const order = [root];
      for (let i = 0; i < order.length; i++) {
        const u = order[i];
        const ch: string[] = [];
        for (const v of hubAdj.get(u) ?? []) {
          if (!seen.has(v)) {
            seen.add(v);
            parent.set(v, u);
            ch.push(v);
            order.push(v);
          }
        }
        children.set(u, ch);
      }

      // Subtree leaf weight for balanced angular wedges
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
        const totalW = ch.reduce((s, c) => s + weight.get(c)!, 0);
        let curA = a0;
        for (const c of ch) {
          const share = (a1 - a0) * (weight.get(c)! / totalW);
          const mid = curA + share / 2;
          const step = HUB_SPACING * (depth === 1 && ch.length > 4 ? 1.15 : 1);
          localPos.set(c, { x: p.x + Math.cos(mid) * step, y: p.y + Math.sin(mid) * step });
          // Spread grandchildren cleanly in a cone pointing outward
          const cone = Math.min(Math.max(share * 1.15, 0.9), Math.PI * 1.35);
          placeChildren(c, mid - cone / 2, mid + cone / 2, depth + 1);
          curA += share;
        }
      };
      placeChildren(root, -Math.PI, Math.PI, 1);

      // Gentle relaxation ONLY within this fresh component to eliminate any hub crowding
      const compSet = new Set(comp);
      const compEdges = graph.hubEdges.filter((e) => compSet.has(e.from) && compSet.has(e.to));
      for (let it = 0; it < 140; it++) {
        const f = new Map(comp.map((id) => [id, { x: 0, y: 0 }]));
        // Edge springs
        for (const e of compEdges) {
          const a = localPos.get(e.from)!;
          const b = localPos.get(e.to)!;
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy) || 1;
          const k = ((d - HUB_SPACING) / d) * 0.06;
          f.get(e.from)!.x += dx * k; f.get(e.from)!.y += dy * k;
          f.get(e.to)!.x -= dx * k; f.get(e.to)!.y -= dy * k;
        }
        // Repulsion between hubs so exit fans have plenty of room
        for (let i = 0; i < comp.length; i++) {
          for (let j = i + 1; j < comp.length; j++) {
            const a = localPos.get(comp[i])!;
            const b = localPos.get(comp[j])!;
            const dx = b.x - a.x, dy = b.y - a.y;
            const d2 = dx * dx + dy * dy;
            const repDist = HUB_SPACING * 1.45;
            if (d2 > repDist * repDist) continue;
            const d = Math.sqrt(d2) || 1;
            const push = ((repDist - d) / d) * 0.28;
            f.get(comp[i])!.x -= dx * push; f.get(comp[i])!.y -= dy * push;
            f.get(comp[j])!.x += dx * push; f.get(comp[j])!.y += dy * push;
          }
        }
        for (const id of comp) {
          if (id === root) continue;
          const p = localPos.get(id)!, d = f.get(id)!;
          p.x += Math.max(-24, Math.min(24, d.x));
          p.y += Math.max(-24, Math.min(24, d.y));
        }
      }

      // Pack component beside previously placed components
      let minX = Infinity, maxX = -Infinity;
      for (const p of localPos.values()) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
      }
      const shiftX = pos.size === 0 ? 0 : nextOffsetX - minX + 440;
      for (const [id, p] of localPos) {
        pos.set(id, { x: p.x + shiftX, y: p.y });
        newlyPlacedHubs.add(id);
      }
      nextOffsetX = pos.size === localPos.size ? maxX : maxX + shiftX;
    }
  } else {
    // Incremental placement for any newly added hubs (existing hubs NEVER move!)
    const unplaced = graph.hubs.filter((h) => !pos.has(h));
    // Place hubs adjacent to already-placed hubs first (BFS order)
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
            // Pull gently toward additional already-placed neighbors if this closes a loop
            let extraDist = 0;
            for (let j = 1; j < placedNbs.length; j++) {
              const np = pos.get(placedNbs[j])!;
              extraDist += Math.hypot(cand.x - np.x, cand.y - np.y);
            }
            const clearBonus = Math.min(minHubD, MIN_HUB_DIST * 1.2);
            const overlapPenalty = minHubD < MIN_HUB_DIST ? (MIN_HUB_DIST - minHubD) * 8 : 0;
            const score = clearBonus - overlapPenalty - crossings * 260 - radius * 0.25 - extraDist * 0.15;
            if (score > bestScore) {
              bestScore = score;
              bestPt = cand;
            }
          }
          if (bestScore > MIN_HUB_DIST * 0.85) break;
        }
        pos.set(h, bestPt);
        newlyPlacedHubs.add(h);
        progress = true;
      }
    }

    // Any completely disconnected new hubs go to the right of the current bounding box
    let maxX = 0;
    for (const p of pos.values()) if (p.x > maxX) maxX = p.x;
    let slot = 0;
    for (const h of unplaced) {
      if (pos.has(h)) continue;
      pos.set(h, { x: maxX + 440 + Math.floor(slot / 3) * HUB_SPACING, y: (slot % 3 - 1) * HUB_SPACING });
      newlyPlacedHubs.add(h);
      slot++;
    }
  }

  // Place any unplaced bridge exits (world zones connected to 2+ hubs) midway between their hubs
  for (const b of graph.bridges) {
    if (pos.has(b)) continue;
    const nbs = [...(graph.adj.get(b) ?? [])].map((n) => pos.get(n)).filter(Boolean) as Pt[];
    if (nbs.length > 0) {
      const cx = nbs.reduce((s, p) => s + p.x, 0) / nbs.length;
      const cy = nbs.reduce((s, p) => s + p.y, 0) / nbs.length;
      pos.set(b, { x: cx, y: cy + 36 });
    }
  }

  // Place dead-end exits around their parent hub (without moving any already-placed exit!)
  for (const [hub, exits] of graph.exitsByHub) {
    const hp = pos.get(hub);
    if (!hp || exits.length === 0) continue;
    for (const ex of exits) exitParent.set(ex, hub);

    const unplacedExits = exits.filter((ex) => !pos.has(ex));
    if (unplacedExits.length === 0) continue;

    // Collect occupied angles at this hub (hub-to-hub edges, bridges, AND any already-placed exits)
    const occupiedAngles: number[] = [];
    for (const n of graph.adj.get(hub) ?? []) {
      const np = pos.get(n);
      if (!np) continue;
      occupiedAngles.push(Math.atan2(np.y - hp.y, np.x - hp.x));
    }

    if (unplacedExits.length === exits.length) {
      // Fresh fan: spread all exits across the widest open angular gap(s) away from hub edges
      const n = unplacedExits.length;
      if (occupiedAngles.length === 0) {
        for (let i = 0; i < n; i++) {
          const ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
          const r = n > 5 && i % 2 === 1 ? SPOKE_RADIUS + 24 : SPOKE_RADIUS;
          pos.set(unplacedExits[i], { x: hp.x + Math.cos(ang) * r, y: hp.y + Math.sin(ang) * r });
        }
      } else {
        // Build all open angular gaps between occupied hub-edge angles so hubs with many exits can use multiple gaps if needed
        const sorted = [...occupiedAngles].map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((a, b) => a - b);
        const gaps: { start: number; width: number }[] = [];
        for (let i = 0; i < sorted.length; i++) {
          const a = sorted[i];
          const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
          gaps.push({ start: a, width: b - a });
        }
        gaps.sort((a, b) => b.width - a.width);

        // If the widest gap can comfortably fit all exits (~26 deg each + edge margins), keep them in one clean fan;
        // otherwise distribute across the top gaps proportionally to their angular width.
        const edgePad = 0.34;
        const widestUsable = Math.max(0, gaps[0].width - 2 * edgePad);
        const minSpacing = 0.44;
        const allocations: { gap: { start: number; width: number }; count: number }[] = [];
        if (n <= 1 || widestUsable >= (n - 1) * minSpacing || gaps.length === 1) {
          allocations.push({ gap: gaps[0], count: n });
        } else {
          const usableGaps = gaps.filter((g) => g.width > edgePad * 2 + 0.15);
          const chosen = usableGaps.length > 0 ? usableGaps : [gaps[0]];
          const totalW = chosen.reduce((s, g) => s + Math.max(0.1, g.width - 2 * edgePad), 0);
          let remaining = n;
          for (let gIdx = 0; gIdx < chosen.length; gIdx++) {
            const g = chosen[gIdx];
            const share =
              gIdx === chosen.length - 1
                ? remaining
                : Math.min(remaining, Math.max(1, Math.round((n * Math.max(0.1, g.width - 2 * edgePad)) / totalW)));
            if (share > 0) allocations.push({ gap: g, count: share });
            remaining -= share;
            if (remaining <= 0) break;
          }
        }

        let cursor = 0;
        for (const { gap, count } of allocations) {
          const pad = Math.min(edgePad, gap.width * 0.18);
          const usable = Math.max(0.25, gap.width - 2 * pad);
          const start = gap.start + pad;
          for (let i = 0; i < count && cursor < n; i++) {
            const frac = count === 1 ? 0.5 : i / (count - 1);
            const ang = start + frac * usable;
            const r = count > 4 && i % 2 === 1 ? SPOKE_RADIUS + 26 : SPOKE_RADIUS;
            pos.set(unplacedExits[cursor++], { x: hp.x + Math.cos(ang) * r, y: hp.y + Math.sin(ang) * r });
          }
        }
      }
    } else {
      // Incremental exit addition: place each new exit into the current widest gap without moving existing exits
      const currentAngles = [...occupiedAngles];
      for (const ex of unplacedExits) {
        const gap = widestAngularGap(currentAngles);
        const ang = gap.center;
        pos.set(ex, { x: hp.x + Math.cos(ang) * SPOKE_RADIUS, y: hp.y + Math.sin(ang) * SPOKE_RADIUS });
        currentAngles.push(ang);
      }
    }
  }

  return { pos, pinned, exitParent };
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
  return { pos, pinned, exitParent: state.exitParent };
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
