import raw from '../../data/zones.json';
import { deriveZoneCode, extractRoadIdNumber, formatZoneDisplay, getZoneCodeInfo, ROAD_TYPE_CODES } from './zoneCodes';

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
  /** Derived Portaler-style zone code for Roads zones (e.g. "RR-225"); undefined for world zones. */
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

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f']/g, '');
const parts = (s: string) => norm(s).split(/[\s-]+/).filter(Boolean);
const flatCode = (s: string) => s.toLowerCase().replace(/[\s\-[\]]+/g, '');

/** Strip a trailing bracketed Portaler-style code like "Hetitos-Iuaerom [RR-225]" -> { name: "Hetitos-Iuaerom", code: "RR-225" }. */
export function splitBracketedCode(input: string): { name: string; code: string | null } {
  const trimmed = input.trim();
  const m = /^(.*?)\s*\[([^\]]+)\]\s*$/.exec(trimmed);
  if (!m) return { name: trimmed, code: null };
  return { name: m[1].trim(), code: m[2].trim() };
}

interface Indexed {
  zone: Zone;
  full: string;
  parts: string[];
  codeFlat: string;
  codeNum: string;
  codeNumTrim: string;
  idFlat: string;
}
const index: Indexed[] = zones.map((zone) => {
  const codeNum = zone.kind === 'road' ? (extractRoadIdNumber(zone.id) ?? '') : '';
  return {
    zone,
    full: norm(zone.name).replace(/[\s-]+/g, ''),
    parts: parts(zone.name),
    codeFlat: zone.code ? flatCode(zone.code) : '',
    codeNum,
    codeNumTrim: codeNum ? String(Number(codeNum)) : '',
    idFlat: flatCode(zone.id),
  };
});

function scoreNameOnly(query: string, z: Indexed): number {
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

/**
 * Score how well a typed query matches a zone name, Portaler-style code ("RR-225", "rr225"),
 * or numeric suffix ("225", "013"). Higher is better, 0 is no match.
 */
export function scoreZone(query: string, z: Indexed): number {
  const trimmed = query.trim();
  if (!trimmed) return 0;

  // Handle pasted "Hetitos-Iuaerom [RR-225]" or bare "[RR-225]"
  const { name: namePart, code: bracketCode } = splitBracketedCode(trimmed);
  if (bracketCode) {
    const bc = flatCode(bracketCode);
    const codeMatch = z.codeFlat && (z.codeFlat === bc || z.idFlat === bc);
    const nameScore = namePart ? scoreNameOnly(namePart, z) : 0;
    if (codeMatch) return 1200 + (nameScore > 0 ? Math.min(200, nameScore / 5) : 0);
    if (nameScore > 0) return nameScore;
  }

  let best = scoreNameOnly(namePart || trimmed, z);

  // Code & number matching for Roads zones
  if (z.codeFlat) {
    const qf = flatCode(trimmed);
    if (qf) {
      if (z.codeFlat === qf) best = Math.max(best, 1150);
      else if (z.idFlat === qf) best = Math.max(best, 1100);
      else if (/^\d+$/.test(qf)) {
        if (z.codeNum === qf) best = Math.max(best, 1080);
        else if (z.codeNumTrim === qf) best = Math.max(best, 1020);
        else if (qf.length >= 2 && z.codeNum.startsWith(qf)) best = Math.max(best, 720);
      } else if (qf.length >= 2 && z.codeFlat.startsWith(qf)) {
        best = Math.max(best, 860);
      }
    }
  }

  return best;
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
const zoneByCodeFlat = new Map(index.filter((x) => x.codeFlat).map((x) => [x.codeFlat, x.zone]));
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
 * Resolve a zone from an ID ("TNL-183"), Portaler code ("RR-225", "rr225"),
 * pasted "Hetitos-Iuaerom [RR-225]", or name ("Qiient-Al-Nusom", "Thetford", or minor OCR typo).
 * Returns either the matched zone or an error message explaining why it failed/was ambiguous.
 */
export function resolveZone(input: string): { zone: Zone } | { error: string } {
  const rawInput = input.trim();
  if (!rawInput) return { error: 'Missing zone name or ID' };

  // 1. Strip trailing bracketed code if present, and use the code to disambiguate
  const { name: strippedName, code: bracketCode } = splitBracketedCode(rawInput);
  if (bracketCode) {
    const codeKey = flatCode(bracketCode);
    const byBracketCode =
      zoneByCodeFlat.get(codeKey) ??
      zoneByUpperId.get(bracketCode.toUpperCase());
    if (byBracketCode) return { zone: byBracketCode };
  }

  // 2. Direct ID or bare Portaler code ("TNL-225", "RR-225", "rr225")
  const candidate = strippedName || rawInput;
  const byId = zoneById.get(candidate) ?? zoneByUpperId.get(candidate.toUpperCase());
  if (byId) return { zone: byId };

  const byCode = zoneByCodeFlat.get(flatCode(candidate));
  if (byCode) return { zone: byCode };

  // 3. Exact normalized name
  const full = norm(candidate).replace(/[\s-]+/g, '');
  const exact = zoneByFullName.get(full);
  if (exact) return { zone: exact };

  // 4. Scored name / number match
  const scored = index
    .map((x) => ({ z: x.zone, s: scoreZone(candidate, x) }))
    .filter((r) => r.s >= 400)
    .sort((a, b) => b.s - a.s || a.z.name.localeCompare(b.z.name));
  if (scored.length === 1 || (scored.length > 1 && scored[0].s > scored[1].s)) {
    return { zone: scored[0].z };
  }
  if (scored.length > 1) {
    return { error: `Ambiguous zone "${rawInput}": ${scored.slice(0, 4).map((r) => formatZoneDisplay(r.z)).join(', ')}` };
  }

  // 5. Fallback for minor 1-2 character OCR typos on full zone names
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
      return { error: `Ambiguous zone "${rawInput}": ${fuzzy.slice(0, 4).map((r) => formatZoneDisplay(r.z)).join(', ')}` };
    }
  }

  return { error: `Unknown zone "${rawInput}"` };
}
