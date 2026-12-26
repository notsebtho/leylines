import { DEFAULT_HOME_ID } from './reachability';
import type { Connection } from './types';
import { zoneById } from './zones';

export interface Distance {
  jumps: number;
  /** When the way there closes (epoch ms); null at home. */
  expiresAt: number | null;
}

/**
 * Jumps from home to every zone in its chain, over the same connections as computeReachableFromHome
 * (non-expired, undirected). Among the shortest paths, the one that stays open longest counts.
 * Empty when home has no open portals.
 */
export function distancesFromHome(homeId: string | null | undefined, conns: Connection[], now: number): Map<string, Distance> {
  const home = homeId && zoneById.has(homeId) ? homeId : DEFAULT_HOME_ID;
  const adj = new Map<string, [string, number][]>();
  const link = (a: string, b: string, expiresAt: number) => {
    (adj.get(a) ?? adj.set(a, []).get(a)!).push([b, expiresAt]);
  };
  for (const c of conns) {
    if (c.expiresAt <= now) continue;
    link(c.from, c.to, c.expiresAt);
    link(c.to, c.from, c.expiresAt);
  }

  const out = new Map<string, Distance>();
  if (!adj.has(home)) return out;
  out.set(home, { jumps: 0, expiresAt: null });
  const queue = [home];
  // Breadth first, so a zone's own value is final before it is used for the next ring
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    const here = out.get(u)!;
    for (const [v, edge] of adj.get(u)!) {
      const expiresAt = Math.min(edge, here.expiresAt ?? Infinity);
      const seen = out.get(v);
      if (!seen) {
        out.set(v, { jumps: here.jumps + 1, expiresAt });
        queue.push(v);
      } else if (seen.jumps === here.jumps + 1 && expiresAt > seen.expiresAt!) {
        seen.expiresAt = expiresAt;
      }
    }
  }
  return out;
}

export const FIND_FILTERS = [
  'goldLarge', 'goldSmall', 'blue', 'greenLarge', 'greenSmall',
  'dungeonSolo', 'dungeonGroup', 'dungeonRaid',
  'ore', 'rock', 'wood', 'fiber', 'hide',
] as const;
export type FindFilter = (typeof FIND_FILTERS)[number];
export type MatchMode = 'any' | 'all';
export type FilterCounts = Record<FindFilter, number>;

interface SearchSlot {
  k: string;
  res?: string[];
  lg?: number;
}

export interface Match extends Distance {
  zoneId: string;
  /** Per filter, for the picked filters only. */
  counts: Partial<FilterCounts>;
  total: number;
}

const zeroCounts = () => Object.fromEntries(FIND_FILTERS.map((f) => [f, 0])) as FilterCounts;

function filtersOf(s: SearchSlot): FindFilter[] {
  switch (s.k) {
    case 'boss': return [s.lg ? 'goldLarge' : 'goldSmall'];
    case 'camp_group': return ['blue'];
    case 'camp_solo': return [s.lg ? 'greenLarge' : 'greenSmall'];
    case 'dungeon_solo': return ['dungeonSolo'];
    case 'dungeon_group': return ['dungeonGroup'];
    case 'dungeon_raid': return ['dungeonRaid'];
    case 'resource': return (s.res ?? []) as FindFilter[];
    default: return [];
  }
}

/**
 * Roads zones in the chain that have what was picked. Each pick is one thing the member wants and may
 * cover several filters (gold of any size); `mode` says whether a zone needs any or all of the picks.
 * `totals` covers every filter within `maxJumps`, picked or not.
 */
export function searchNearby(
  details: Record<string, { slots: SearchSlot[] }>,
  distances: Map<string, Distance>,
  picks: FindFilter[][],
  mode: MatchMode = 'any',
  maxJumps: number | null = null,
): { results: Match[]; totals: FilterCounts } {
  const totals = zeroCounts();
  const results: Match[] = [];
  for (const [zoneId, dist] of distances) {
    if (maxJumps !== null && dist.jumps > maxJumps) continue;
    if (zoneById.get(zoneId)?.kind !== 'road' || !details[zoneId]) continue;
    const here = zeroCounts();
    for (const slot of details[zoneId].slots) {
      for (const f of filtersOf(slot)) {
        here[f]++;
        totals[f]++;
      }
    }
    const has = (pick: FindFilter[]) => pick.some((f) => here[f] > 0);
    if (picks.length === 0 || !(mode === 'all' ? picks.every(has) : picks.some(has))) continue;
    const counts: Partial<FilterCounts> = {};
    let total = 0;
    for (const f of new Set(picks.flat())) {
      if (!here[f]) continue;
      counts[f] = here[f];
      total += here[f];
    }
    results.push({ zoneId, ...dist, counts, total });
  }
  results.sort((a, b) =>
    a.jumps - b.jumps || b.total - a.total || zoneById.get(a.zoneId)!.name.localeCompare(zoneById.get(b.zoneId)!.name));
  return { results, totals };
}
