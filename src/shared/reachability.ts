import { zoneById } from './zones';
import type { Connection } from './types';

/** Built-in home zone, used when neither the member nor the map's admins have set one (Sectun-Qinsom). */
export const DEFAULT_HOME_ID = 'TNL-183';

export interface HomeReachability {
  homeId: string;
  /** Whether home is connected to at least one active (non-expired) road connection. */
  homeConnected: boolean;
  /** Every node (hub or exit) in the undirected connected component containing home. */
  reachableNodes: Set<string>;
  /** Every world exit zone reachable from home over active road connections. */
  reachableExits: Set<string>;
}

/**
 * Compute all road nodes and world exits reachable from `homeId` over active (non-expired)
 * connections in the road graph (undirected, any number of hops, any portal size).
 */
export function computeReachableFromHome(
  homeId: string | null | undefined,
  conns: Connection[],
  now: number,
): HomeReachability {
  const effectiveHome = homeId && zoneById.has(homeId) ? homeId : DEFAULT_HOME_ID;
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
  };

  for (const c of conns) {
    if (c.expiresAt <= now) continue; // Expired connections do not count
    link(c.from, c.to);
    link(c.to, c.from);
  }

  const reachableNodes = new Set<string>();
  const reachableExits = new Set<string>();

  if (!adj.has(effectiveHome)) {
    return { homeId: effectiveHome, homeConnected: false, reachableNodes, reachableExits };
  }

  reachableNodes.add(effectiveHome);
  const queue = [effectiveHome];
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    if (zoneById.get(u)?.kind === 'world') reachableExits.add(u);
    for (const v of adj.get(u) ?? []) {
      if (!reachableNodes.has(v)) {
        reachableNodes.add(v);
        queue.push(v);
      }
    }
  }

  return { homeId: effectiveHome, homeConnected: true, reachableNodes, reachableExits };
}
