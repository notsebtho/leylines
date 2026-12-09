export type CityKind = 'royal' | 'portal' | 'rest';

export interface CityStyle {
  id: string;
  name: string;
  kind: CityKind;
  fill: string;
  stroke: string;
}

/**
 * The six Royal Cities (faction colours), five Outlands Portal Cities (matching faction colours),
 * and three Outlands Rests (Arthur's, Morgana's, Merlyn's Rest).
 */
export const ROYAL_CITIES = new Map<string, CityStyle>([
  ['0000', { id: '0000', name: 'Thetford', kind: 'royal', fill: '#a855f7', stroke: '#1b1029' }],
  ['4000', { id: '4000', name: 'Fort Sterling', kind: 'royal', fill: '#f8fafc', stroke: '#1e293b' }],
  ['1000', { id: '1000', name: 'Lymhurst', kind: 'royal', fill: '#22c55e', stroke: '#0c2918' }],
  ['3003', { id: '3003', name: 'Caerleon', kind: 'royal', fill: '#14171f', stroke: '#e2e8f0' }],
  ['2000', { id: '2000', name: 'Bridgewatch', kind: 'royal', fill: '#f97316', stroke: '#291306' }],
  ['3004', { id: '3004', name: 'Martlock', kind: 'royal', fill: '#3b82f6', stroke: '#0e1d3a' }],
]);

export const PORTAL_CITIES = new Map<string, CityStyle>([
  ['0301', { id: '0301', name: 'Thetford Portal', kind: 'portal', fill: '#a855f7', stroke: '#1b1029' }],
  ['4301', { id: '4301', name: 'Fort Sterling Portal', kind: 'portal', fill: '#f8fafc', stroke: '#1e293b' }],
  ['1301', { id: '1301', name: 'Lymhurst Portal', kind: 'portal', fill: '#22c55e', stroke: '#0c2918' }],
  ['2301', { id: '2301', name: 'Bridgewatch Portal', kind: 'portal', fill: '#f97316', stroke: '#291306' }],
  ['3301', { id: '3301', name: 'Martlock Portal', kind: 'portal', fill: '#3b82f6', stroke: '#0e1d3a' }],
]);

export const REST_CITIES = new Map<string, CityStyle>([
  ['4300', { id: '4300', name: "Arthur's Rest", kind: 'rest', fill: '#e5c97b', stroke: '#1c1912' }],
  ['0008', { id: '0008', name: "Morgana's Rest", kind: 'rest', fill: '#e5c97b', stroke: '#1c1912' }],
  ['1012', { id: '1012', name: "Merlyn's Rest", kind: 'rest', fill: '#e5c97b', stroke: '#1c1912' }],
]);

export const CITY_MARKERS = new Map<string, CityStyle>([
  ...ROYAL_CITIES,
  ...PORTAL_CITIES,
  ...REST_CITIES,
]);

export const CITY_KIND_LABEL: Record<CityKind, string> = {
  royal: 'Royal City',
  portal: 'Portal City',
  rest: 'Outlands Rest',
};

/**
 * Distinguishing SVG city emblem centered at (0, 0) with half-size `r`:
 * - Royal City: 3-turret crown in faction colour
 * - Portal City: bold glowing ring (portal aperture) in matching faction colour
 * - Outlands Rest: fortress shield/diamond with inner keep dot in warm gold
 */
export function CityGlyph({
  city,
  r,
  opacity = 1,
}: {
  city: CityStyle;
  r: number;
  opacity?: number;
}) {
  if (city.kind === 'royal') {
    const d =
      `M${(-0.88 * r).toFixed(2)} ${(0.72 * r).toFixed(2)}` +
      `L${(-0.96 * r).toFixed(2)} ${(-0.42 * r).toFixed(2)}` +
      `L${(-0.42 * r).toFixed(2)} ${(-0.04 * r).toFixed(2)}` +
      `L0 ${(-0.86 * r).toFixed(2)}` +
      `L${(0.42 * r).toFixed(2)} ${(-0.04 * r).toFixed(2)}` +
      `L${(0.96 * r).toFixed(2)} ${(-0.42 * r).toFixed(2)}` +
      `L${(0.88 * r).toFixed(2)} ${(0.72 * r).toFixed(2)}Z`;
    const isDark = city.id === '3003';
    return (
      <path
        d={d}
        fill={city.fill}
        fillOpacity={opacity}
        stroke={city.stroke}
        strokeWidth={isDark ? 2.0 : 1.5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    );
  }

  if (city.kind === 'portal') {
    // Double-ring portal glyph in faction colour with dark aperture center
    return (
      <g opacity={opacity}>
        <circle r={r * 0.96} fill="#0e1014" stroke="#0e1014" strokeWidth={2.2} vectorEffect="non-scaling-stroke" />
        <circle r={r * 0.78} fill="#141822" stroke={city.fill} strokeWidth={2.6} vectorEffect="non-scaling-stroke" />
        <circle r={r * 0.28} fill={city.fill} />
      </g>
    );
  }

  // Outlands Rest: fortress shield / bastion pentagon with dark center
  const d =
    `M0 ${(-0.96 * r).toFixed(2)}` +
    `L${(0.86 * r).toFixed(2)} ${(-0.34 * r).toFixed(2)}` +
    `L${(0.62 * r).toFixed(2)} ${(0.82 * r).toFixed(2)}` +
    `L${(-0.62 * r).toFixed(2)} ${(0.82 * r).toFixed(2)}` +
    `L${(-0.86 * r).toFixed(2)} ${(-0.34 * r).toFixed(2)}Z`;
  return (
    <g opacity={opacity}>
      <path
        d={d}
        fill={city.fill}
        stroke={city.stroke}
        strokeWidth={1.6}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle r={r * 0.24} fill={city.stroke} />
    </g>
  );
}

export const RoyalCityGlyph = CityGlyph;
