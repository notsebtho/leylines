import { describe, expect, it } from 'vitest';
import details from '../../data/zone-details.json';
import { distancesFromHome, searchNearby } from './nearby';
import { computeReachableFromHome, DEFAULT_HOME_ID } from './reachability';
import type { Connection } from './types';
import { zones } from './zones';

const NOW = 1_000_000;
const [home, a, b, c, far] = zones.filter((z) => z.kind === 'road').map((z) => z.id);
const conn = (from: string, to: string, expiresAt: number): Connection =>
  ({ id: 0, from, to, size: 7, expiresAt: NOW + expiresAt, createdBy: 't', createdAt: 0, updatedAt: 0 });

describe('distancesFromHome', () => {
  it('counts jumps in both directions and ignores expired portals', () => {
    const d = distancesFromHome(home, [conn(a, home, 100), conn(a, b, 200), conn(b, c, 0)], NOW);
    expect(d.get(home)).toEqual({ jumps: 0, expiresAt: null });
    expect(d.get(a)).toEqual({ jumps: 1, expiresAt: NOW + 100 });
    expect(d.get(b)).toEqual({ jumps: 2, expiresAt: NOW + 100 });
    expect(d.has(c)).toBe(false);
  });

  it('keeps the longest-open of the shortest paths, not of longer ones', () => {
    const conns = [
      conn(home, a, 100), conn(a, c, 900),
      conn(home, b, 500), conn(b, c, 300),
      conn(c, far, 1000),
    ];
    const d = distancesFromHome(home, conns, NOW);
    expect(d.get(c)).toEqual({ jumps: 2, expiresAt: NOW + 300 });
    expect(d.get(far)).toEqual({ jumps: 3, expiresAt: NOW + 300 });
    // a direct but short-lived portal still wins on jumps
    expect(distancesFromHome(home, [...conns, conn(home, c, 10)], NOW).get(c)).toEqual({ jumps: 1, expiresAt: NOW + 10 });
  });

  it('reaches the same zones as computeReachableFromHome', () => {
    const conns = [conn(DEFAULT_HOME_ID, a, 100), conn(a, b, 100), conn(c, far, 100), conn(b, c, -1)];
    for (const h of [DEFAULT_HOME_ID, null, 'nope', c, home]) {
      expect(new Set(distancesFromHome(h, conns, NOW).keys())).toEqual(computeReachableFromHome(h, conns, NOW).reachableNodes);
    }
  });
});

describe('searchNearby', () => {
  const data = {
    [home]: { slots: [{ k: 'boss', lg: 1 }, { k: 'resource', res: ['ore', 'wood'] }] },
    [a]: { slots: [{ k: 'boss' }, { k: 'camp_group' }, { k: 'camp_solo', lg: 1 }, { k: 'camp_solo' }] },
    [b]: { slots: [{ k: 'boss' }, { k: 'boss' }, { k: 'boss' }, { k: 'dungeon_raid' }] },
    [c]: { slots: [{ k: 'boss' }] },
    [far]: { slots: [{ k: 'camp_group' }] },
  };
  const distances = distancesFromHome(home, [conn(home, a, 100), conn(home, b, 100), conn(a, c, 100)], NOW);
  const gold = ['goldLarge', 'goldSmall'] as const;
  const ids = (r: ReturnType<typeof searchNearby>) => r.results.map((m) => m.zoneId);

  it('sorts by jumps, then count, and skips zones outside the chain', () => {
    const r = searchNearby(data, distances, [[...gold]]);
    expect(ids(r)).toEqual([home, b, a, c]);
    expect(r.results[1]).toMatchObject({ jumps: 1, total: 3, counts: { goldSmall: 3 } });
  });

  it('matches any or all of the picks, a pick covering either size', () => {
    expect(ids(searchNearby(data, distances, [[...gold], ['blue']], 'any'))).toEqual([home, b, a, c]);
    expect(ids(searchNearby(data, distances, [[...gold], ['blue']], 'all'))).toEqual([a]);
    expect(ids(searchNearby(data, distances, [['goldLarge']]))).toEqual([home]);
  });

  it('counts a two-resource slot once for each', () => {
    const r = searchNearby(data, distances, [['ore'], ['wood']], 'all');
    expect(r.results[0]).toMatchObject({ zoneId: home, total: 2, counts: { ore: 1, wood: 1 } });
  });

  it('totals the chain within max jumps, whatever is picked', () => {
    expect(searchNearby(data, distances, []).totals).toMatchObject({ goldLarge: 1, goldSmall: 5, blue: 1, greenLarge: 1, greenSmall: 1 });
    const near = searchNearby(data, distances, [['blue']], 'any', 0);
    expect(near.totals).toMatchObject({ goldLarge: 1, goldSmall: 0, blue: 0, ore: 1 });
    expect(near.results).toEqual([]);
  });

  it('has chest sizes in the game data', () => {
    const count = (k: string) => Object.values(details).flatMap((z) => z.slots).filter((s) => s.k === k && 'lg' in s).length;
    expect([count('boss'), count('camp_solo')]).toEqual([106, 168]);
  });
});
