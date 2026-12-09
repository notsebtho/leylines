export interface RoadTypeCodeSpec {
  readonly prefix: string;
  readonly label: string;
  /** True when the prefix is a best guess pending confirmation from real data. */
  readonly guessed?: boolean;
}

/**
 * Single source of truth mapping Albion Roads tunnel types to Portaler-style code letters
 * and friendly names. To adjust a guessed code (TUNNEL_HIGH / TUNNEL_BLACK_HIGH), edit ONLY here.
 */
export const ROAD_TYPE_CODES: Record<string, RoadTypeCodeSpec> = {
  TUNNEL_ROYAL:        { prefix: 'R',  label: 'Royal' },
  TUNNEL_ROYAL_RED:    { prefix: 'RR', label: 'Royal Red' },
  TUNNEL_LOW:          { prefix: 'L',  label: 'Low' },
  TUNNEL_MEDIUM:       { prefix: 'M',  label: 'Medium' },
  TUNNEL_HIGH:         { prefix: 'HI', label: 'High', guessed: true },
  TUNNEL_BLACK_LOW:    { prefix: 'BL', label: 'Black Low' },
  TUNNEL_BLACK_MEDIUM: { prefix: 'BM', label: 'Black Medium' },
  TUNNEL_BLACK_HIGH:   { prefix: 'BH', label: 'Black High', guessed: true },
  TUNNEL_HIDEOUT:      { prefix: 'H',  label: 'Hideout' },
  TUNNEL_HIDEOUT_DEEP: { prefix: 'HD', label: 'Hideout Deep' },
  TUNNEL_DEEP:         { prefix: 'D',  label: 'Deep' },
  TUNNEL_DEEP_RAID:    { prefix: 'DR', label: 'Deep Raid' },
};

export interface ZoneCodeInfo {
  code: string;
  prefix: string;
  number: string;
  label: string;
  tooltip: string;
}

/** Extract the numeric suffix from a Roads zone ID while preserving leading zeros (e.g. "TNL-013" -> "013"). */
export function extractRoadIdNumber(id: string): string | null {
  const m = /-(\d+)$/.exec(id);
  return m ? m[1] : null;
}

/** Derive Portaler-style code details for a Roads zone, or null for non-Roads/world zones. */
export function getZoneCodeInfo(zone: { id: string; kind: 'world' | 'road'; type: string } | null | undefined): ZoneCodeInfo | null {
  if (!zone || zone.kind !== 'road') return null;
  const spec = ROAD_TYPE_CODES[zone.type];
  if (!spec) return null;
  const num = extractRoadIdNumber(zone.id);
  if (!num) return null;
  return {
    code: `${spec.prefix}-${num}`,
    prefix: spec.prefix,
    number: num,
    label: spec.label,
    tooltip: `${spec.prefix} - ${spec.label}`,
  };
}

/** Derive the Portaler-style code string (e.g. "RR-225") for a Roads zone, or undefined for world zones. */
export function deriveZoneCode(zone: { id: string; kind: 'world' | 'road'; type: string }): string | undefined {
  return getZoneCodeInfo(zone)?.code;
}

/** Format a zone as "Name [CODE]" for Roads zones, or plain "Name" for world zones. */
export function formatZoneDisplay(zone: { name: string; code?: string } | null | undefined): string {
  if (!zone) return '';
  return zone.code ? `${zone.name} [${zone.code}]` : zone.name;
}
