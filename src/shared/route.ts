import { BRECILIEN_ID, BRECILIEN_STATIC_ROAD_SET, zoneById, zones, type Zone } from './zones';
import type { Connection } from './types';

export interface PortalBindCity {
  royalId: string;
  portalId: string;
  name: string;
}

/** The five Outlands portal cities a player can be portal-bound to (excludes the three Rests). */
export const PORTAL_BINDS: readonly PortalBindCity[] = [
  { royalId: '0000', portalId: '0301', name: 'Thetford Portal' },
  { royalId: '4000', portalId: '4301', name: 'Fort Sterling Portal' },
  { royalId: '1000', portalId: '1301', name: 'Lymhurst Portal' },
  { royalId: '2000', portalId: '2301', name: 'Bridgewatch Portal' },
  { royalId: '3004', portalId: '3301', name: 'Martlock Portal' },
];

export const PORTAL_BIND_IDS = new Set(PORTAL_BINDS.map((p) => p.portalId));

/** Map each city-warp edge key ("a|b") to its Outlands portal city ID. */
const CITY_WARP_PORTAL = new Map<string, string>();
for (const p of PORTAL_BINDS) {
  CITY_WARP_PORTAL.set(`${p.royalId}|${p.portalId}`, p.portalId);
  CITY_WARP_PORTAL.set(`${p.portalId}|${p.royalId}`, p.portalId);
}

export interface RouteOptions {
  /** Rough minutes to cross one zone. */
  minutesPerZone?: number;
  /** Extra cost for crossing red / black world zones (1 = no penalty). */
  redPenalty?: number;
  blackPenalty?: number;
  /** Outlands portal city ID the player is bound to (e.g. '4301' for Fort Sterling Portal), or null/undefined if unbound. */
  portalBind?: string | null;
  now?: number;
}

export interface RouteStep {
  zone: Zone;
  /** Connection used to get here, if it was a mapped portal. */
  via?: Connection;
  /** True when entering Brecilien via a permanent one-way static portal from a Deep Road. */
  staticPortal?: boolean;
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
  const { minutesPerZone = 3, redPenalty = 1.5, blackPenalty = 2, portalBind = null, now = Date.now() } = opts;
  const boundPortal = portalBind && PORTAL_BIND_IDS.has(portalBind) ? portalBind : null;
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
  const prev = new Map<string, { id: string; via?: Connection; staticPortal?: boolean }>();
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
    const next: { id: string; via?: Connection; staticPortal?: boolean }[] = [];
    for (const id of worldEdges.get(cur) ?? []) {
      const warpPortal = CITY_WARP_PORTAL.get(`${cur}|${id}`);
      // If portal-bound, block every Royal <-> Outlands Portal city warp except the player's bound portal city
      if (warpPortal && boundPortal && warpPortal !== boundPortal) continue;
      next.push({ id });
    }
    // Permanent one-way static portals from the 10 TUNNEL_DEEP Roads into Brecilien (never out of Brecilien)
    if (BRECILIEN_STATIC_ROAD_SET.has(cur) && zoneById.has(BRECILIEN_ID)) {
      next.push({ id: BRECILIEN_ID, staticPortal: true });
    }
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
        prev.set(n.id, { id: cur, via: n.via, staticPortal: n.staticPortal });
        open.add(n.id);
      }
    }
  }
  if (!cost.has(to)) return null;
  const steps: RouteStep[] = [];
  let id: string | undefined = to;
  while (id) {
    const p = prev.get(id);
    steps.unshift({ zone: zoneById.get(id)!, via: p?.via, staticPortal: p?.staticPortal, eta: eta.get(id)! });
    id = p?.id;
  }
  return steps;
}
