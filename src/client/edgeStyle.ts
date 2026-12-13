import type { Connection } from '../shared/types';

export const COLOR_7 = '#5b8fd9'; // blue portal (7 charges)
export const COLOR_20 = '#d1a94a'; // gold portal (20 charges)
export const COLOR_WARN = '#e0574c'; // < 2h: red dotted line, timer always shown
export const COLOR_GHOST = '#6b6f78'; // recently expired ghost (<= 5 min)

export const WARN_MINUTES = 120;
/** Softer warning: < 4h keeps the portal color but switches to a dashed line. */
export const SOFT_WARN_MINUTES = 240;
export const GHOST_MINUTES = 5;

export interface EdgeVisual {
  stroke: string;
  opacity: number;
  widthPx: number;
  dash?: string;
  expired: boolean;
  warning: boolean;
  minutesLeft: number;
}

/**
 * Encode portal type (blue / gold) and time remaining on the line itself:
 * - >= 4h: solid line in the portal color
 * - 2h–4h: dashed line, still in the portal color (soft warning)
 * - < 2h: red dotted line (the map also shows its timer next to it)
 * - <= 0 (ghost window up to 5 min): faint gray dotted ghost
 */
export function getEdgeVisual(
  conn: Connection,
  now: number,
  opts: { isHubEdge: boolean; dimmed: boolean; highlighted: boolean },
): EdgeVisual {
  const minutesLeft = (conn.expiresAt - now) / 60_000;
  const baseColor = conn.size === 20 ? COLOR_20 : COLOR_7;
  const baseWidth = 3.0;

  if (minutesLeft <= 0) {
    return {
      stroke: COLOR_GHOST,
      opacity: opts.highlighted ? 0.65 : opts.dimmed ? 0.12 : 0.26,
      widthPx: opts.highlighted ? 2.4 : 1.4,
      dash: '2 5',
      expired: true,
      warning: true,
      minutesLeft,
    };
  }

  if (minutesLeft < WARN_MINUTES) {
    return {
      stroke: COLOR_WARN,
      opacity: opts.highlighted ? 1 : opts.dimmed ? 0.4 : 0.95,
      widthPx: opts.highlighted ? baseWidth + 1.3 : baseWidth,
      dash: '0.1 5.5',
      expired: false,
      warning: true,
      minutesLeft,
    };
  }

  if (minutesLeft < SOFT_WARN_MINUTES) {
    return {
      stroke: baseColor,
      opacity: opts.highlighted ? 1 : opts.dimmed ? 0.26 : 0.85,
      widthPx: opts.highlighted ? baseWidth + 1.5 : baseWidth,
      dash: '9 6',
      expired: false,
      warning: false,
      minutesLeft,
    };
  }

  // Healthy (>= 4h)
  return {
    stroke: baseColor,
    opacity: opts.highlighted ? 1 : opts.dimmed ? 0.26 : 0.9,
    widthPx: opts.highlighted ? baseWidth + 1.5 : baseWidth,
    expired: false,
    warning: false,
    minutesLeft,
  };
}

export function formatExactRemaining(minutesLeft: number): string {
  if (minutesLeft <= 0) {
    const ago = Math.max(1, Math.round(-minutesLeft));
    return `Expired ${ago}m ago`;
  }
  const total = Math.round(minutesLeft);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
