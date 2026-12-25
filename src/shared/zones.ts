import raw from '../../data/zones.json';
import { deriveZoneCode, formatZoneDisplay, getZoneCodeInfo, ROAD_TYPE_CODES } from './zoneCodes';

export { deriveZoneCode, formatZoneDisplay, getZoneCodeInfo, ROAD_TYPE_CODES };
export type { RoadTypeCodeSpec, ZoneCodeInfo } from './zoneCodes';

export type ZoneColor = 'blue' | 'yellow' | 'red' | 'black' | 'road';

export interface Zone {
  id: string;
  name: string;
  kind: 'world' | 'road';
  type: string;
  color: ZoneColor;
  tier: number | null;
  /** Derived Roads zone code for display on hover tooltips and zone details (e.g. "RR-225"). */
  code?: string;
  city?: boolean;
  hideout?: boolean;
  /** World-map position from the game files; null for Roads zones. */
  pos: [number, number] | null;
  /** Fixed world-map neighbours (world zones only). */
  nb: string[];
}

export const zones: Zone[] = (raw as Zone[]).map((z) => {
  const code = deriveZoneCode(z);
  return code ? { ...z, code } : z;
});
export const zoneById = new Map(zones.map((z) => [z.id, z]));

/** Brecilien (Mists city, unreachable overland; entered via Mists or static one-way portals in the 10 TUNNEL_DEEP Roads). */
export const BRECILIEN_ID = '5003';
/** True for world zones that earn the daily Royal link bonus (blue and yellow only — excludes red Royal zones, Outlands black zones and Brecilien). */
export function isRoyalBonusZone(id: string): boolean {
  if (id === BRECILIEN_ID) return false;
  const z = zoneById.get(id);
  return Boolean(z && z.kind === 'world' && (z.color === 'blue' || z.color === 'yellow'));
}
/** The 10 Tier-8 Deep Roads zones that each contain a permanent one-way static portal into Brecilien. */
export const BRECILIEN_STATIC_ROADS: readonly string[] = zones
  .filter((z) => z.kind === 'road' && z.type === 'TUNNEL_DEEP')
  .map((z) => z.id);
export const BRECILIEN_STATIC_ROAD_SET = new Set(BRECILIEN_STATIC_ROADS);

/** Synthetic per-hub node ID for rendering a static Brecilien exit spoke on the Road Graph without stretching across branches. */
export const staticBrecilienNodeId = (hubId: string) => `${BRECILIEN_ID}@${hubId}`;
export const isStaticBrecilienNode = (id: string) => id.startsWith(`${BRECILIEN_ID}@`);
/** Strip any synthetic "@hubId" suffix to get the canonical Zone ID. */
export const realZoneId = (id: string) => (id.includes('@') ? id.slice(0, id.indexOf('@')) : id);

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f']/g, '');
const parts = (s: string) => norm(s).split(/[\s-]+/).filter(Boolean);

interface Indexed {
  zone: Zone;
  full: string;
  parts: string[];
}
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

const zoneByUpperId = new Map(zones.map((z) => [z.id.toUpperCase(), z]));
const zoneByFullName = new Map(index.map((x) => [x.full, x.zone]));

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], cur[j - 1]);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Resolve a zone from an internal ID ("TNL-183") or name ("Qiient-Al-Nusom", "Thetford", or minor OCR typo).
 * Returns either the matched zone or an error message explaining why it failed/was ambiguous.
 */
export function resolveZone(input: string): { zone: Zone } | { error: string } {
  const rawInput = input.trim();
  if (!rawInput) return { error: 'Missing zone name or ID' };

  const byId = zoneById.get(rawInput) ?? zoneByUpperId.get(rawInput.toUpperCase());
  if (byId) return { zone: byId };

  const full = norm(rawInput).replace(/[\s-]+/g, '');
  const exact = zoneByFullName.get(full);
  if (exact) return { zone: exact };

  const scored = index
    .map((x) => ({ z: x.zone, s: scoreZone(rawInput, x) }))
    .filter((r) => r.s >= 400)
    .sort((a, b) => b.s - a.s || a.z.name.localeCompare(b.z.name));
  if (scored.length === 1 || (scored.length > 1 && scored[0].s > scored[1].s)) {
    return { zone: scored[0].z };
  }
  if (scored.length > 1) {
    return { error: `Ambiguous zone "${rawInput}": ${scored.slice(0, 4).map((r) => r.z.name).join(', ')}` };
  }

  // Fallback for minor 1-2 character OCR typos on full zone names
  if (full.length >= 6) {
    const maxDist = full.length >= 10 ? 2 : 1;
    const fuzzy = index
      .map((x) => ({ z: x.zone, d: editDistance(full, x.full, maxDist) }))
      .filter((r) => r.d <= maxDist)
      .sort((a, b) => a.d - b.d || a.z.name.localeCompare(b.z.name));
    if (fuzzy.length === 1 || (fuzzy.length > 1 && fuzzy[0].d < fuzzy[1].d)) {
      return { zone: fuzzy[0].z };
    }
    if (fuzzy.length > 1) {
      return { error: `Ambiguous zone "${rawInput}": ${fuzzy.slice(0, 4).map((r) => r.z.name).join(', ')}` };
    }
  }

  return { error: `Unknown zone "${rawInput}"` };
}
