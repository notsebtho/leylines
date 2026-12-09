import type { Connection } from '../shared/types';

export const COLOR_7 = '#4f9cf9';
export const COLOR_20 = '#e5b84b';
export const COLOR_WARN = '#e88b3a'; // < 2h expiry warning (amber-orange; never red/purple)
export const COLOR_GHOST = '#8a7460'; // recently expired ghost (<= 5 min)

export const WARN_MINUTES = 120;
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
 * Encode portal size (blue = 7-man, yellow = 20-man) and time remaining on the line itself:
 * - >= 2h: full opacity & thickness in size color
 * - < 2h: opacity and thickness taper as expiry nears, shifting to warning amber-orange
 * - <= 0 (ghost window up to 5 min): faint dotted ghost
 */
export function getEdgeVisual(
  conn: Connection,
  now: number,
  opts: { isHubEdge: boolean; dimmed: boolean; highlighted: boolean },
): EdgeVisual {
  const minutesLeft = (conn.expiresAt - now) / 60_000;
  const baseColor = conn.size === 20 ? COLOR_20 : COLOR_7;
  const baseWidth = opts.isHubEdge ? 3.1 : 2.1;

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
    // t = 0 at expiry, 1 at 2h
    const t = Math.max(0, Math.min(1, minutesLeft / WARN_MINUTES));
    const widthPx = (opts.isHubEdge ? 1.7 : 1.3) + t * (baseWidth - (opts.isHubEdge ? 1.7 : 1.3));
    const rawOpacity = 0.42 + t * 0.46;
    return {
      stroke: COLOR_WARN,
      opacity: opts.highlighted ? 1 : opts.dimmed ? rawOpacity * 0.35 : rawOpacity,
      widthPx: opts.highlighted ? widthPx + 1.5 : widthPx,
      dash: minutesLeft < 30 ? '6 4' : undefined,
      expired: false,
      warning: true,
      minutesLeft,
    };
  }

  // Healthy (>= 2h)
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
