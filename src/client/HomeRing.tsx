/**
 * The home marker: a ring of uneven standing stones (the same motif as the Leylines logo).
 * Drawn around whatever node your home is, so the node's own shape still shows through.
 */

// Eight stones with uneven lengths and gaps, in degrees (0 = east, clockwise).
const STONES: [number, number][] = [
  [-116, -66], [-56, -28], [-18, 18], [28, 62], [72, 110], [120, 150], [160, 194], [204, 236],
];

function arc(r: number, a0: number, a1: number): string {
  const p = (a: number) => {
    const t = (a * Math.PI) / 180;
    return `${(r * Math.cos(t)).toFixed(3)} ${(r * Math.sin(t)).toFixed(3)}`;
  };
  return `M${p(a0)} A${r} ${r} 0 0 1 ${p(a1)}`;
}

export const HOME_IVORY = '#e8e1cf';

/** Ring centred on 0,0 in the caller's units. `width` is the stone thickness. */
export function HomeRing({ r, width, opacity = 1, casing = '#101217' }: { r: number; width: number; opacity?: number; casing?: string }) {
  return (
    <g className="home-ring" opacity={opacity} pointerEvents="none" aria-hidden="true">
      {STONES.map(([a0, a1]) => (
        <path key={`c${a0}`} d={arc(r, a0, a1)} fill="none" stroke={casing} strokeWidth={width * 1.7} />
      ))}
      {STONES.map(([a0, a1]) => (
        <path key={a0} d={arc(r, a0, a1)} fill="none" stroke={HOME_IVORY} strokeWidth={width} />
      ))}
    </g>
  );
}

/** Small inline icon version for buttons, tags and the legend. */
export function HomeIcon({ size = 14, title }: { size?: number; title?: string }) {
  return (
    <svg className="home-icon" width={size} height={size} viewBox="-10 -10 20 20" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <HomeRing r={7.2} width={2.6} casing="transparent" />
      <circle r={2.3} fill={HOME_IVORY} />
    </svg>
  );
}
