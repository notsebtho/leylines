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
  kind: 'hub' | 'exit';
  text: string;
  /** Optional bracketed Portaler-style code (e.g. "[RR-225]") for Roads hubs; undefined for exits. */
  code?: string;
  /** Hover tooltip for the code (e.g. "RR - Royal Red"). */
  codeTooltip?: string;
  sx: number;
  sy: number;
  nodeRadiusPx: number;
  fontSizePx: number;
  /** Angles (radians) of all visible edges connected to this node. */
  incidentAngles?: number[];
  /** Outward radial direction from parent hub to exit dot (radians). */
  preferredAngle?: number;
}

export interface PlacedLabel {
  id: string;
  text: string;
  code?: string;
  codeTooltip?: string;
  /** When true, render `code` on a smaller second line below `text` to avoid crowding/dropping. */
  twoLine: boolean;
  /** Text baseline anchor in screen pixels (line 1). */
  sx: number;
  sy: number;
  /** Baseline Y for line 2 when `twoLine` is true. */
  line2Sy?: number;
  anchor: 'start' | 'middle' | 'end';
  fontSizePx: number;
  codeFontSizePx: number;
  box: ScreenBox;
  /** Thin line from the node's edge to the label, set when the label had to sit noticeably far from its node. */
  leader?: { x1: number; y1: number; x2: number; y2: number };
}

/** Beyond this many px past the node's edge, a label gets a leader line so it's clear which node it names. */
export const LEADER_GAP_PX = 10;

export function leaderFor(c: LabelCandidate, box: ScreenBox): PlacedLabel['leader'] {
  const nx = Math.max(box.x, Math.min(c.sx, box.x + box.w));
  const ny = Math.max(box.y, Math.min(c.sy, box.y + box.h));
  const d = Math.hypot(nx - c.sx, ny - c.sy);
  if (d - c.nodeRadiusPx <= LEADER_GAP_PX) return undefined;
  const k = (c.nodeRadiusPx + 2) / d;
  return { x1: c.sx + (nx - c.sx) * k, y1: c.sy + (ny - c.sy) * k, x2: nx, y2: ny };
}

let measureCtx: CanvasRenderingContext2D | null | undefined;
function measureTextWidth(text: string, fontSizePx: number, bold: boolean): number {
  if (typeof document !== 'undefined') {
    if (measureCtx === undefined) {
      try {
        measureCtx = document.createElement('canvas').getContext('2d');
      } catch {
        measureCtx = null;
      }
    }
    if (measureCtx) {
      measureCtx.font = `${bold ? 600 : 500} ${fontSizePx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      return Math.ceil(measureCtx.measureText(text).width);
    }
  }
  return Math.ceil(text.length * fontSizePx * (bold ? 0.65 : 0.62));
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

interface SlotSpec {
  anchor: 'start' | 'middle' | 'end';
  boxX: number;
  boxY: number;
}

function hubSlots(c: LabelCandidate, boxW: number, boxH: number, haloX: number): SlotSpec[] {
  // Consistent rule: ABOVE the hub by default; fall back to above-side, BELOW, then RIGHT/LEFT,
  // and finally any open angular wedge only on collision (e.g., dense 8–10 spoke hubs).
  const r = c.nodeRadiusPx;
  const aboveY = c.sy - r - 6 - boxH;
  const belowY = c.sy + r + 6;
  const midY = c.sy - boxH / 2;
  const rightX = c.sx + r + 8 - haloX;
  const leftX = c.sx - r - 8 - boxW + haloX;

  const slots: SlotSpec[] = [
    // 1. Directly above (default consistent rule for all hubs)
    { anchor: 'middle', boxX: c.sx - boxW / 2, boxY: aboveY },
    // 2. Above-left / above-right corners & slightly taller above (stays above while clearing shallow edges)
    { anchor: 'end', boxX: c.sx - r - 2 - boxW + haloX, boxY: aboveY },
    { anchor: 'start', boxX: c.sx + r + 2 - haloX, boxY: aboveY },
    { anchor: 'middle', boxX: c.sx - boxW / 2, boxY: aboveY - 10 },
    { anchor: 'end', boxX: c.sx - r - 4 - boxW + haloX, boxY: aboveY - 8 },
    { anchor: 'start', boxX: c.sx + r + 4 - haloX, boxY: aboveY - 8 },
    { anchor: 'middle', boxX: c.sx - boxW / 2, boxY: aboveY - 20 },
    // 3. Fallback: directly below + below corners
    { anchor: 'middle', boxX: c.sx - boxW / 2, boxY: belowY },
    { anchor: 'end', boxX: c.sx - r - 2 - boxW + haloX, boxY: belowY },
    { anchor: 'start', boxX: c.sx + r + 2 - haloX, boxY: belowY },
    { anchor: 'middle', boxX: c.sx - boxW / 2, boxY: belowY + 10 },
    { anchor: 'end', boxX: c.sx - r - 4 - boxW + haloX, boxY: belowY + 8 },
    { anchor: 'start', boxX: c.sx + r + 4 - haloX, boxY: belowY + 8 },
    // 4. Fallback: right / left side
    { anchor: 'start', boxX: rightX, boxY: midY },
    { anchor: 'end', boxX: leftX, boxY: midY },
    { anchor: 'start', boxX: rightX, boxY: midY - 8 },
    { anchor: 'end', boxX: leftX, boxY: midY - 8 },
    { anchor: 'start', boxX: rightX, boxY: midY + 8 },
    { anchor: 'end', boxX: leftX, boxY: midY + 8 },
  ];

  // 5. Final fallback for dense multi-spoke hubs: try EVERY angular gap sorted by how easily a horizontal
  //    label clears its bounding spokes (horizontal wedges let start/end labels extend radially outward!)
  if (c.incidentAngles && c.incidentAngles.length > 0) {
    const sorted = [...c.incidentAngles].map((a) => Math.atan2(Math.sin(a), Math.cos(a))).sort((a, b) => a - b);
    const gaps: { center: number; width: number; score: number }[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const b = i + 1 < sorted.length ? sorted[i + 1] : sorted[0] + Math.PI * 2;
      const w = b - a;
      const center = Math.atan2(Math.sin(a + w / 2), Math.cos(a + w / 2));
      const horizBonus = 1 + 0.55 * Math.abs(Math.cos(center));
      const topBonus = Math.sin(center) < -0.2 ? 1.15 : 1;
      gaps.push({ center, width: w, score: w * horizBonus * topBonus });
    }
    gaps.sort((a, b) => b.score - a.score);

    for (const gap of gaps.slice(0, 5)) {
      for (const dist of [r + 14, r + 24, r + 36, r + 50]) {
        for (const dAng of [0, 0.16, -0.16]) {
          const ang = gap.center + dAng;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const ax = c.sx + ca * dist;
          const ay = c.sy + sa * dist;
          const anchor: 'start' | 'middle' | 'end' = ca > 0.25 ? 'start' : ca < -0.25 ? 'end' : 'middle';
          const boxX = anchor === 'start' ? ax - haloX : anchor === 'end' ? ax - boxW + haloX : ax - boxW / 2;
          const boxY = sa < -0.35 ? ay - boxH : sa > 0.35 ? ay : ay - boxH / 2;
          slots.push({ anchor, boxX, boxY });
        }
      }
    }
  }
  return slots;
}

function exitSlots(c: LabelCandidate, boxW: number, boxH: number, haloX: number): SlotSpec[] {
  // Always within ~8–10px of the exit dot, radially outward from hub:
  // left-aligned ('start') on the right side, right-aligned ('end') on the left side.
  // Collisions resolved ONLY by small nudges or flipping side — never floating away from the dot.
  const r = c.nodeRadiusPx;
  const gap = r + 8; // directly beyond the full-size circle border (~8px gap)
  const ang = c.preferredAngle ?? -Math.PI / 2;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);

  const rightSlot = (dy = 0): SlotSpec => ({
    anchor: 'start',
    boxX: c.sx + gap - haloX,
    boxY: c.sy - boxH / 2 + dy,
  });
  const leftSlot = (dy = 0): SlotSpec => ({
    anchor: 'end',
    boxX: c.sx - gap - boxW + haloX,
    boxY: c.sy - boxH / 2 + dy,
  });
  const aboveSlot = (dx = 0): SlotSpec => ({
    anchor: 'middle',
    boxX: c.sx - boxW / 2 + dx,
    boxY: c.sy - gap - boxH + 1,
  });
  const belowSlot = (dx = 0): SlotSpec => ({
    anchor: 'middle',
    boxX: c.sx - boxW / 2 + dx,
    boxY: c.sy + gap - 1,
  });

  // Nearly straight up or straight down: center above/below first, then flip/side
  if (Math.abs(ca) < 0.22) {
    const primary = sa < 0 ? aboveSlot : belowSlot;
    const opposite = sa < 0 ? belowSlot : aboveSlot;
    const preferRight = ca >= 0;
    return [
      primary(0),
      primary(preferRight ? 10 : -10),
      primary(preferRight ? -10 : 10),
      preferRight ? rightSlot(sa < 0 ? -4 : 4) : leftSlot(sa < 0 ? -4 : 4),
      preferRight ? leftSlot(sa < 0 ? -4 : 4) : rightSlot(sa < 0 ? -4 : 4),
      opposite(0),
    ];
  }

  const aboveStart = (): SlotSpec => ({
    anchor: 'start',
    boxX: c.sx - r - haloX,
    boxY: c.sy - gap - boxH + 1,
  });
  const aboveEnd = (): SlotSpec => ({
    anchor: 'end',
    boxX: c.sx + r - boxW + haloX,
    boxY: c.sy - gap - boxH + 1,
  });
  const belowStart = (): SlotSpec => ({
    anchor: 'start',
    boxX: c.sx - r - haloX,
    boxY: c.sy + gap - 1,
  });
  const belowEnd = (): SlotSpec => ({
    anchor: 'end',
    boxX: c.sx + r - boxW + haloX,
    boxY: c.sy + gap - 1,
  });

  // Right side of hub -> left-aligned ('start'); Left side -> right-aligned ('end')
  const primary = ca >= 0 ? rightSlot : leftSlot;
  const flipped = ca >= 0 ? leftSlot : rightSlot;
  const dyPref = sa < -0.25 ? -5 : sa > 0.25 ? 5 : 0;
  const vertPrimary = sa < 0 ? aboveSlot : belowSlot;
  const vertOpposite = sa < 0 ? belowSlot : aboveSlot;
  const inwardEdgeVert = ca >= 0 ? (sa < 0 ? aboveEnd : belowEnd) : (sa < 0 ? aboveStart : belowStart);
  const inwardEdgeVertOpp = ca >= 0 ? (sa < 0 ? belowEnd : aboveEnd) : (sa < 0 ? belowStart : aboveStart);

  return [
    primary(dyPref),
    primary(0),
    primary(-6),
    primary(6),
    vertPrimary(ca >= 0 ? 6 : -6),
    ca >= 0 ? aboveStart() : aboveEnd(),
    ca >= 0 ? belowStart() : belowEnd(),
    inwardEdgeVert(),
    flipped(dyPref),
    flipped(0),
    flipped(-6),
    flipped(6),
    vertOpposite(ca >= 0 ? 6 : -6),
    inwardEdgeVertOpp(),
  ];
}

/**
 * Place labels in strict priority order:
 * - Hubs: above by default; below/side only on collision.
 * - Exits: tightly adjacent (~8–10px) radially outward from hub; resolve collisions by nudging/flipping only.
 * Guarantees:
 *  - Zero label-label overlaps
 *  - Zero label-edge overlaps
 *  - Zero label-node overlaps
 */
export function placeLabels(
  candidates: LabelCandidate[],
  segments: ScreenSegment[],
  nodes: ScreenNode[],
  viewport: { w: number; h: number },
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const haloX = 3;
  const haloY = 2;
  const topInset = viewport.h > 260 ? 50 : 4;
  const bottomInset = viewport.h > 260 ? 40 : 4;

  const fitsSlot = (box: ScreenBox): boolean => {
    // 1. Inside viewport (stay clear of the top toolbar ~50px and bottom legend ~40px)
    if (box.x < 4 || box.y < topInset || box.x + box.w > viewport.w - 4 || box.y + box.h > viewport.h - bottomInset) {
      return false;
    }
    // 2. Zero label-label overlap
    for (const p of placed) {
      if (rectsOverlap(box, p.box, 2)) return false;
    }
    // 3. Zero label-edge overlap
    for (const seg of segments) {
      if (segmentIntersectsRect(seg, box, 2)) return false;
    }
    // 4. Zero label-node overlap
    for (const n of nodes) {
      if (circleIntersectsRect(n.sx, n.sy, n.r + 2, box)) return false;
    }
    return true;
  };

  for (const c of candidates) {
    if (c.sx < -40 || c.sy < -40 || c.sx > viewport.w + 40 || c.sy > viewport.h + 40) continue;

    const codeInlineSize = Math.round(c.fontSizePx * 0.92 * 10) / 10;
    const nameW = measureTextWidth(c.text, c.fontSizePx, true);
    const codeInlineW = c.code ? measureTextWidth(` ${c.code}`, codeInlineSize, false) : 0;
    const singleBoxW = nameW + codeInlineW + haloX * 2;
    const singleBoxH = Math.ceil(c.fontSizePx * 1.2) + haloY * 2;

    const singleSlots = c.kind === 'hub' ? hubSlots(c, singleBoxW, singleBoxH, haloX) : exitSlots(c, singleBoxW, singleBoxH, haloX);

    let winner: PlacedLabel | null = null;
    for (const sl of singleSlots) {
      const box: ScreenBox = { x: sl.boxX, y: sl.boxY, w: singleBoxW, h: singleBoxH };
      if (!fitsSlot(box)) continue;

      const baselineY = box.y + haloY + c.fontSizePx * 0.88;
      const textX = sl.anchor === 'start' ? box.x + haloX : sl.anchor === 'end' ? box.x + box.w - haloX : box.x + box.w / 2;
      winner = {
        id: c.id,
        text: c.text,
        code: c.code,
        codeTooltip: c.codeTooltip,
        twoLine: false,
        sx: textX,
        sy: baselineY,
        anchor: sl.anchor,
        fontSizePx: c.fontSizePx,
        codeFontSizePx: codeInlineSize,
        box,
      };
      break;
    }

    // Two-line fallback for crowded spots: keep the name on line 1 and move [CODE] to a smaller second line
    if (!winner && c.code) {
      const line1W = measureTextWidth(c.text, c.fontSizePx, true);
      const codeStackSize = Math.max(9.5, c.fontSizePx - 2);
      const line2W = measureTextWidth(c.code, codeStackSize, false);
      const line1H = Math.ceil(c.fontSizePx * 1.12);
      const line2H = Math.ceil(codeStackSize * 1.12);
      const twoBoxW = Math.max(line1W, line2W) + haloX * 2;
      const twoBoxH = line1H + 1 + line2H + haloY * 2;

      const twoSlots = c.kind === 'hub' ? hubSlots(c, twoBoxW, twoBoxH, haloX) : exitSlots(c, twoBoxW, twoBoxH, haloX);
      for (const sl of twoSlots) {
        const box: ScreenBox = { x: sl.boxX, y: sl.boxY, w: twoBoxW, h: twoBoxH };
        if (!fitsSlot(box)) continue;

        const baseline1Y = box.y + haloY + c.fontSizePx * 0.88;
        const baseline2Y = box.y + haloY + line1H + 1 + codeStackSize * 0.88;
        const textX = sl.anchor === 'start' ? box.x + haloX : sl.anchor === 'end' ? box.x + box.w - haloX : box.x + box.w / 2;
        winner = {
          id: c.id,
          text: c.text,
          code: c.code,
          codeTooltip: c.codeTooltip,
          twoLine: true,
          sx: textX,
          sy: baseline1Y,
          line2Sy: baseline2Y,
          anchor: sl.anchor,
          fontSizePx: c.fontSizePx,
          codeFontSizePx: codeStackSize,
          box,
        };
        break;
      }
    }

    if (winner) {
      winner.leader = leaderFor(c, winner.box);
      placed.push(winner);
    }
  }

  return placed;
}
