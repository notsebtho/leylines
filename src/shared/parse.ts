import { searchZones, type Zone } from './zones';

export const SIZES = [7, 20] as const;
export type PortalSize = (typeof SIZES)[number];
export const DEFAULT_SIZE: PortalSize = 7;

/** Players call them blue and gold portals; 7 and 20 are their charge counts. */
export const PORTAL_NAME: Record<PortalSize, string> = { 7: 'Blue', 20: 'Gold' };
export const portalName = (size: number) => PORTAL_NAME[size as PortalSize] ?? `Size ${size}`;
const SIZE_WORDS: Record<string, PortalSize> = { b: 7, blue: 7, g: 20, gold: 20 };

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
 * Size defaults to 7. Zone words can be partial: "qii nus 4:12" or "qii nus 4:12 20".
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
  const zoneWords: string[] = [];
  for (const w of words) {
    if (minutes === null) {
      const t = parseTime(w);
      if (t !== null) { minutes = t; continue; }
    }
    if (SIZE_WORDS[w.toLowerCase()]) { size = SIZE_WORDS[w.toLowerCase()]; continue; }
    if (/^\d+$/.test(w)) {
      if (SIZES.includes(+w as PortalSize)) { size = +w as PortalSize; continue; }
      if (+w === 2) { invalidSize = true; continue; }
    }
    zoneWords.push(w);
  }
  const toQuery = zoneWords.join(' ');
  const toOptions = toQuery ? searchZones(toQuery, { limit: 5 }) : [];
  const from = fromQuery ? searchZones(fromQuery, { limit: 1 })[0] : undefined;
  const res: LineParse = { fromQuery, toQuery, minutes, size, from, to: toOptions[0], toOptions };
  if (invalidSize) res.error = 'Size 2 portals are gone; use blue (7) or gold (20)';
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

export function formatAgo(at: number, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatSilver(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${+(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${+(abs / 1_000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

/** Parse a positive silver amount such as "250k", "1.5m", "500,000", or "10000". */
export function parseSilverInput(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/[,\s_]/g, '');
  const m = cleaned.match(/^(\d+(?:\.\d+)?)([km])?$/);
  if (!m) return null;
  const base = Number(m[1]);
  if (!Number.isFinite(base) || base <= 0) return null;
  const mult = m[2] === 'm' ? 1_000_000 : m[2] === 'k' ? 1_000 : 1;
  const val = Math.round(base * mult);
  return val > 0 && Number.isSafeInteger(val) ? val : null;
}
