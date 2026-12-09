import raw from '../../data/zones.json';

export type ZoneColor = 'blue' | 'yellow' | 'red' | 'black' | 'road';

export interface Zone {
  id: string;
  name: string;
  kind: 'world' | 'road';
  type: string;
  color: ZoneColor;
  tier: number | null;
  city?: boolean;
  hideout?: boolean;
  /** World-map position from the game files; null for Roads zones. */
  pos: [number, number] | null;
  /** Fixed world-map neighbours (world zones only). */
  nb: string[];
}

export const zones: Zone[] = raw as Zone[];
export const zoneById = new Map(zones.map((z) => [z.id, z]));

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ']/g, '');
const parts = (s: string) => norm(s).split(/[\s-]+/).filter(Boolean);

interface Indexed { zone: Zone; full: string; parts: string[] }
const index: Indexed[] = zones.map((zone) => ({
  zone,
  full: norm(zone.name).replace(/[\s-]+/g, ''),
  parts: parts(zone.name),
}));

/**
 * Score how well a typed query matches a zone name. Higher is better, 0 is no match.
 * "qii nus" matches "Qiient-Al-Nusom": each typed word is the start of a name part, in order.
 */
export function scoreZone(query: string, z: Indexed): number {
  const q = parts(query);
  if (!q.length) return 0;
  const joined = q.join('');
  if (z.full === joined) return 1000;
  // every typed word starts a name part, in order
  let i = 0;
  let ok = true;
  for (const w of q) {
    while (i < z.parts.length && !z.parts[i].startsWith(w)) i++;
    if (i >= z.parts.length) { ok = false; break; }
    i++;
  }
  if (ok) return 800 - z.parts.length * 5 + (z.parts[0].startsWith(q[0]) ? 100 : 0);
  if (z.full.startsWith(joined)) return 600;
  if (z.full.includes(joined)) return 400;
  // letters in order (subsequence), for sloppy typing
  let j = 0;
  for (const c of z.full) if (c === joined[j]) j++;
  if (j === joined.length && joined.length >= 3) return 200 - (z.full.length - joined.length);
  return 0;
}

export function searchZones(query: string, opts: { kind?: Zone['kind']; limit?: number } = {}): Zone[] {
  const { kind, limit = 8 } = opts;
  return index
    .filter((x) => !kind || x.zone.kind === kind)
    .map((x) => ({ x, s: scoreZone(query, x) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.x.zone.name.localeCompare(b.x.zone.name))
    .slice(0, limit)
    .map((r) => r.x.zone);
}
