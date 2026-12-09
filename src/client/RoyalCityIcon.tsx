export interface RoyalCityStyle {
  id: string;
  name: string;
  faction: string;
  fill: string;
  stroke: string;
}

/**
 * The six Albion Royal Cities with their faction colours:
 * Thetford (purple), Fort Sterling (white), Lymhurst (green),
 * Caerleon (black), Bridgewatch (orange), Martlock (blue).
 */
export const ROYAL_CITIES = new Map<string, RoyalCityStyle>([
  ['0000', { id: '0000', name: 'Thetford', faction: 'Thetford', fill: '#a855f7', stroke: '#1b1029' }],
  ['4000', { id: '4000', name: 'Fort Sterling', faction: 'Fort Sterling', fill: '#f8fafc', stroke: '#1e293b' }],
  ['1000', { id: '1000', name: 'Lymhurst', faction: 'Lymhurst', fill: '#22c55e', stroke: '#0c2918' }],
  ['3003', { id: '3003', name: 'Caerleon', faction: 'Caerleon', fill: '#14171f', stroke: '#e2e8f0' }],
  ['2000', { id: '2000', name: 'Bridgewatch', faction: 'Bridgewatch', fill: '#f97316', stroke: '#291306' }],
  ['3004', { id: '3004', name: 'Martlock', faction: 'Martlock', fill: '#3b82f6', stroke: '#0e1d3a' }],
]);

/** Crisp 3-turret crown/citadel glyph centered at (0, 0) with half-size `r`. */
export function RoyalCityGlyph({
  city,
  r,
  opacity = 1,
}: {
  city: RoyalCityStyle;
  r: number;
  opacity?: number;
}) {
  // Crown / citadel silhouette in normalized [-1, 1] space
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
