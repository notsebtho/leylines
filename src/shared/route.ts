import { zoneById, zones, type Zone } from './zones';
import type { Connection } from './types';

export interface RouteOptions {
  /** Rough minutes to cross one zone. */
  minutesPerZone?: number;
  /** Extra cost for crossing red / black world zones (1 = no penalty). */
  redPenalty?: number;
  blackPenalty?: number;
  now?: number;
}

export interface RouteStep {
  zone: Zone;
  /** Connection used to get here, if it was a mapped portal. */
  via?: Connection;
  /** Minutes from the start when you reach this zone. */
  eta: number;
}

/** Build the fixed world-map adjacency once. */
const worldEdges = new Map<string, string[]>();
for (const z of zones) if (z.kind === 'world') worldEdges.set(z.id, z.nb);

/**
 * Cheapest route over the world map plus mapped Roads portals.
 * A portal is only used if it's still open when you'd reach it.
 */
export function findRoute(from: string, to: string, conns: Connection[], opts: RouteOptions = {}): RouteStep[] | null {
  const { minutesPerZone = 3, redPenalty = 1.5, blackPenalty = 2, now = Date.now() } = opts;
  const portalEdges = new Map<string, Connection[]>();
  for (const c of conns) {
    (portalEdges.get(c.from) ?? portalEdges.set(c.from, []).get(c.from)!).push(c);
    (portalEdges.get(c.to) ?? portalEdges.set(c.to, []).get(c.to)!).push(c);
  }
  const zoneCost = (id: string) => {
    const z = zoneById.get(id);
    if (!z || z.kind === 'road') return 1;
    return z.color === 'red' ? redPenalty : z.color === 'black' ? blackPenalty : 1;
  };

  const cost = new Map<string, number>([[from, 0]]);
  const eta = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, { id: string; via?: Connection }>();
  const done = new Set<string>();
  // small graph (~800 nodes): a linear scan for the minimum is fine
  const open = new Set([from]);
  while (open.size) {
    let cur = '';
    let best = Infinity;
    for (const id of open) { const c = cost.get(id)!; if (c < best) { best = c; cur = id; } }
    open.delete(cur);
    if (cur === to) break;
    done.add(cur);
    const t = eta.get(cur)!;
    const next: { id: string; via?: Connection }[] = (worldEdges.get(cur) ?? []).map((id) => ({ id }));
    for (const c of portalEdges.get(cur) ?? []) {
      // must still be open when we step through it
      if (c.expiresAt > now + t * 60_000) next.push({ id: c.from === cur ? c.to : c.from, via: c });
    }
    for (const n of next) {
      if (done.has(n.id)) continue;
      const nc = best + zoneCost(n.id);
      if (nc < (cost.get(n.id) ?? Infinity)) {
        cost.set(n.id, nc);
        eta.set(n.id, t + minutesPerZone);
        prev.set(n.id, { id: cur, via: n.via });
        open.add(n.id);
      }
    }
  }
  if (!cost.has(to)) return null;
  const steps: RouteStep[] = [];
  let id: string | undefined = to;
  while (id) {
    const p = prev.get(id);
    steps.unshift({ zone: zoneById.get(id)!, via: p?.via, eta: eta.get(id)! });
    id = p?.id;
  }
  return steps;
}
