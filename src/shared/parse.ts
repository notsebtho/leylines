import { searchZones, type Zone } from './zones';

export const SIZES = [7, 20] as const;
export type PortalSize = (typeof SIZES)[number];
export const DEFAULT_SIZE: PortalSize = 7;

/**
 * Parse a time-left string into minutes.
 * Accepts 4:12, 4h12, 4h12m, 4h, 45m, 412 (h + mm), 0:45.
 */
export function parseTime(s: string): number | null {
  const t = s.trim().toLowerCase();
  let m = t.match(/^(\d{1,2})[:h]\s*(\d{1,2})m?$/);
  if (m) return +m[1] * 60 + +m[2];
  m = t.match(/^(\d{1,2})h$/);
  if (m) return +m[1] * 60;
  m = t.match(/^(\d{1,3})m$/);
  if (m) return +m[1];
  m = t.match(/^(\d{1,2})(\d{2})$/); // 412 -> 4h12
  if (m && +m[2] < 60) return +m[1] * 60 + +m[2];
  return null;
}

/** Strict time formats with explicit delimiters/units (never confused with a 3-digit zone number like "225"). */
function parseExplicitTime(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (!/[:hm]/.test(t)) return null;
  return parseTime(t);
}

export interface LineParse {
  fromQuery?: string;
  toQuery: string;
  minutes: number | null;
  size: PortalSize;
  from?: Zone;
  to?: Zone;
  /** Other close matches for the destination, to show while typing. */
  toOptions: Zone[];
  error?: string;
}

/**
 * Parse one line of power-user entry: "[from >] to time [size]".
 * Size defaults to 7. Accepts partial names, bare codes ("RR-225"), numbers ("225"),
 * or pasted Portaler format ("Hetitos-Iuaerom [RR-225] 4:12 20").
 */
export function parseLine(line: string): LineParse {
  let fromQuery: string | undefined;
  let rest = line;
  const arrow = line.split(/\s*(?:>|->|→)\s*/);
  if (arrow.length === 2) { fromQuery = arrow[0]; rest = arrow[1]; }

  const words = rest.trim().split(/\s+/).filter(Boolean);
  let minutes: number | null = null;
  let size: PortalSize = DEFAULT_SIZE;
  let invalidSize = false;
  let timeIdx = -1;
  let sizeIdx = -1;

  // Pass 1: locate explicit time token (e.g. "4:12", "4h12", "45m") from the right so a leading zone number ("225 4:12") isn't consumed as time
  for (let i = words.length - 1; i >= 0; i--) {
    const t = parseExplicitTime(words[i]);
    if (t !== null) { minutes = t; timeIdx = i; break; }
  }
  // Pass 2: locate trailing portal size token (7, 20, or rejected 2) if after/separate from zone query
  for (let i = words.length - 1; i >= 0; i--) {
    if (i === timeIdx) continue;
    if (/^\d+$/.test(words[i])) {
      const n = +words[i];
      if (SIZES.includes(n as PortalSize)) { size = n as PortalSize; sizeIdx = i; break; }
      if (n === 2) { invalidSize = true; sizeIdx = i; break; }
    }
    // Stop scanning for size once we hit non-numeric zone words (unless we haven't passed time yet)
    if (i < timeIdx || timeIdx === -1) break;
  }
  // Pass 3: if no explicit time token was found, accept compact 3–4 digit time ("412" -> 4h12) from the right
  if (minutes === null) {
    for (let i = words.length - 1; i >= 1; i--) {
      if (i === sizeIdx) continue;
      const t = parseTime(words[i]);
      if (t !== null) { minutes = t; timeIdx = i; break; }
    }
  }

  const zoneWords = words.filter((_, i) => i !== timeIdx && i !== sizeIdx);
  const toQuery = zoneWords.join(' ');
  const toOptions = toQuery ? searchZones(toQuery, { limit: 5 }) : [];
  const from = fromQuery ? searchZones(fromQuery, { limit: 1 })[0] : undefined;
  const res: LineParse = { fromQuery, toQuery, minutes, size, from, to: toOptions[0], toOptions };
  if (invalidSize) res.error = 'Size 2 portals are not supported; use 7 or 20';
  else if (!toQuery) res.error = 'Type a zone name';
  else if (!res.to) res.error = `No zone matches "${toQuery}"`;
  else if (fromQuery && !from) res.error = `No zone matches "${fromQuery}"`;
  else if (minutes === null) res.error = 'Add the time left, like 4:12';
  return res;
}

export function formatMinutes(min: number): string {
  if (min <= 0) return 'expired';
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
