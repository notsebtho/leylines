export interface Affine2D {
  /** Standard SVG/CSS 2D affine matrix: x' = a*x + c*y + e, y' = b*x + d*y + f */
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/** Half-size of the SVG viewBox (-500..500 on both axes). */
export const ZONE_VIEW_HALF = 500;
/** Distance from center (0,0) to each diamond corner (N, E, S, W) in viewBox units. */
export const DIAMOND_RADIUS = 448;

export const DIAMOND_POINTS = `0,${-DIAMOND_RADIUS} ${DIAMOND_RADIUS},0 0,${DIAMOND_RADIUS} ${-DIAMOND_RADIUS},0`;

export const COMPASS_CORNERS = [
  { label: 'N', x: 0, y: -474 },
  { label: 'E', x: 476, y: 0 },
  { label: 'S', x: 0, y: 478 },
  { label: 'W', x: -476, y: 0 },
] as const;

export function applyAffine(m: Affine2D, x: number, y: number): { x: number; y: number } {
  return {
    x: m.a * x + m.c * y + m.e,
    y: m.b * x + m.d * y + m.f,
  };
}

export function affineToSvg(m: Affine2D): string {
  return `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;
}

/**
 * Compute the single shared 2D affine matrix mapping raw zone coordinates
 * (`bounds = [x0, y0, x1, y1]`, y down) into the centered SVG viewBox (-500..500).
 *
 * In game orientation (`flat = false`), normalised coordinates (x, y) in -0.5..0.5 map to:
 *   u = (x + y) / sqrt(2)   (screen right)
 *   v = (x - y) / sqrt(2)   (screen down)
 * scaled by DIAMOND_RADIUS * sqrt(2) so corners land at:
 *   top-left     -> W (-R, 0)
 *   top-right    -> S (0, +R)
 *   bottom-right -> E (+R, 0)
 *   bottom-left  -> N (0, -R)
 *
 * Equivalent to `scaleY(-1) rotate(-45deg)` on the base image; both the base `<image>`
 * and every overlay marker position use this exact matrix.
 */
export function zoneToViewMatrix(bounds: [number, number, number, number], flat = false): Affine2D {
  const [x0, y0, x1, y1] = bounds;
  const w = Math.max(1e-6, x1 - x0);
  const h = Math.max(1e-6, y1 - y0);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;

  if (flat) {
    const span = ZONE_VIEW_HALF * 2;
    return {
      a: span / w,
      b: 0,
      c: 0,
      d: span / h,
      e: -(span * cx) / w,
      f: -(span * cy) / h,
    };
  }

  const r = DIAMOND_RADIUS;
  return {
    a: r / w,
    b: r / w,
    c: r / h,
    d: -r / h,
    e: -r * (cx / w + cy / h),
    f: -r * (cx / w - cy / h),
  };
}
