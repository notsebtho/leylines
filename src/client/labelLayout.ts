import { widestAngularGap } from './roadLayout';

export interface ScreenBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  pad: number;
}

export interface ScreenNode {
  id: string;
  sx: number;
  sy: number;
  r: number;
}

export interface LabelCandidate {
  id: string;
  text: string;
  sx: number;
  sy: number;
  nodeRadiusPx: number;
  fontSizePx: number;
  incidentAngles: number[];
  /** Preferred outward direction (e.g. along an exit spoke). */
  preferredAngle?: number;
}

export interface PlacedLabel {
  id: string;
  text: string;
  /** Text baseline anchor in screen pixels. */
  sx: number;
  sy: number;
  anchor: 'start' | 'middle' | 'end';
  fontSizePx: number;
  box: ScreenBox;
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measureTextWidth(text: string, fontSizePx: number): number {
  if (typeof document !== 'undefined') {
    if (measureCtx === undefined) {
      try {
        measureCtx = document.createElement('canvas').getContext('2d');
      } catch {
        measureCtx = null;
      }
    }
    if (measureCtx) {
      measureCtx.font = `500 ${fontSizePx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      return Math.ceil(measureCtx.measureText(text).width);
    }
  }
  return Math.ceil(text.length * fontSizePx * 0.64);
}

export function rectsOverlap(a: ScreenBox, b: ScreenBox, pad = 0): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/** Exact Liang-Barsky segment vs axis-aligned rectangle intersection test. */
export function segmentIntersectsRect(seg: ScreenSegment, rect: ScreenBox, extraPad = 0): boolean {
  const pad = seg.pad + extraPad;
  const minX = rect.x - pad;
  const maxX = rect.x + rect.w + pad;
  const minY = rect.y - pad;
  const maxY = rect.y + rect.h + pad;

  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, seg.x1 - minX],
    [dx, maxX - seg.x1],
    [-dy, seg.y1 - minY],
    [dy, maxY - seg.y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function circleIntersectsRect(cx: number, cy: number, r: number, rect: ScreenBox): boolean {
  const nearestX = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
  const nearestY = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < r * r;
}

/**
 * Place labels radially away from each node's edges in priority order.
 * Guarantees:
 *  - Zero label-label overlaps
 *  - Zero label-edge overlaps
 *  - Zero label-node overlaps
 * Any candidate with no collision-free slot is dropped.
 */
export function placeLabels(
  candidates: LabelCandidate[],
  segments: ScreenSegment[],
  nodes: ScreenNode[],
  viewport: { w: number; h: number },
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const angleOffsets = [0, 0.32, -0.32, 0.65, -0.65, 1.0, -1.0, 1.4, -1.4, 1.9, -1.9, Math.PI];
  const haloPadX = 6;
  const haloPadY = 4;

  for (const c of candidates) {
    // Quick offscreen skip
    if (c.sx < -40 || c.sy < -40 || c.sx > viewport.w + 40 || c.sy > viewport.h + 40) continue;

    const textW = measureTextWidth(c.text, c.fontSizePx);
    const boxW = textW + haloPadX * 2;
    const boxH = Math.ceil(c.fontSizePx * 1.25) + haloPadY * 2;

    const baseAngle =
      c.preferredAngle !== undefined
        ? c.preferredAngle
        : widestAngularGap(c.incidentAngles).center;

    let winner: PlacedLabel | null = null;
    for (const distBoost of [8, 15, 22]) {
      const offset = c.nodeRadiusPx + distBoost;
      for (const delta of angleOffsets) {
        const ang = baseAngle + delta;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const ax = c.sx + ca * offset;
        const ay = c.sy + sa * offset;

        let anchor: 'start' | 'middle' | 'end';
        let boxX: number;
        if (ca > 0.35) {
          anchor = 'start';
          boxX = ax - haloPadX;
        } else if (ca < -0.35) {
          anchor = 'end';
          boxX = ax - textW - haloPadX;
        } else {
          anchor = 'middle';
          boxX = ax - boxW / 2;
        }

        // Shift box vertically so labels above sit cleanly above and labels below sit cleanly below
        let boxY: number;
        if (sa < -0.35) boxY = ay - boxH + haloPadY;
        else if (sa > 0.35) boxY = ay - haloPadY;
        else boxY = ay - boxH / 2;

        const box: ScreenBox = { x: boxX, y: boxY, w: boxW, h: boxH };

        // 1. Must stay inside viewport
        if (box.x < 6 || box.y < 6 || box.x + box.w > viewport.w - 6 || box.y + box.h > viewport.h - 6) {
          continue;
        }
        // 2. Must not overlap any already-placed label
        let collides = false;
        for (const p of placed) {
          if (rectsOverlap(box, p.box, 3)) { collides = true; break; }
        }
        if (collides) continue;

        // 3. Must not sit on top of any visible edge
        for (const seg of segments) {
          if (segmentIntersectsRect(seg, box, 3)) { collides = true; break; }
        }
        if (collides) continue;

        // 4. Must not overlap any visible node circle
        for (const n of nodes) {
          if (circleIntersectsRect(n.sx, n.sy, n.r + 3, box)) { collides = true; break; }
        }
        if (collides) continue;

        // SVG baseline y sits ~75% down inside the text area
        const baselineY = box.y + haloPadY + c.fontSizePx * 0.88;
        const textX = anchor === 'start' ? box.x + haloPadX : anchor === 'end' ? box.x + box.w - haloPadX : box.x + box.w / 2;
        winner = { id: c.id, text: c.text, sx: textX, sy: baselineY, anchor, fontSizePx: c.fontSizePx, box };
        break;
      }
      if (winner) break;
    }

    if (winner) placed.push(winner);
  }

  return placed;
}
