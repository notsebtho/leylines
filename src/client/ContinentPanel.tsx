import { useEffect, useMemo, useRef, useState } from 'react';
import { zoneById, zones, type Zone } from '../shared/zones';
import type { Connection } from '../shared/types';
import { worldPos, type Pt } from './layout';
import { COLOR_20, COLOR_7, COLOR_WARN, formatExactRemaining, WARN_MINUTES } from './edgeStyle';

interface Props {
  conns: Connection[];
  now: number;
  selected: Zone | null;
  hoveredNodeId: string | null;
  hoveredConnId: number | null;
  onHoverNode: (id: string | null) => void;
  onSelectZone: (z: Zone) => void;
}

// Precompute world-to-world links (skipping cross-sea Royal <-> Outlands Portal lines)
const continentLinks: [Pt, Pt][] = [];
for (const z of zones) {
  if (z.kind !== 'world') continue;
  for (const n of z.nb) {
    const other = zoneById.get(n);
    if (z.id < n && other && !(z.city && other.city) && worldPos.has(n)) {
      continentLinks.push([worldPos.get(z.id)!, worldPos.get(n)!]);
    }
  }
}

// Desaturated zone-type colors for dimmed continent reference
const MUTED_WORLD: Record<string, string> = {
  blue: '#536e8c',
  yellow: '#8a7e4f',
  red: '#85534d',
  black: '#474c54',
};

const WORLD_LIST = [...worldPos.entries()].map(([id, pt]) => ({ zone: zoneById.get(id)!, pt }));

// Default world bounds
const DEFAULT_VIEW = (() => {
  const xs = WORLD_LIST.map((w) => w.pt.x);
  const ys = WORLD_LIST.map((w) => w.pt.y);
  const pad = 120;
  const minX = Math.min(...xs) - pad;
  const maxX = Math.max(...xs) + pad;
  const minY = Math.min(...ys) - pad;
  const maxY = Math.max(...ys) + pad;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
})();

/**
 * Panel B: Dimmed continent reference.
 * - Background world zones small at ~40% opacity, links ~10% behind a toggle.
 * - Plots ONLY active world exits at their real game positions — zero road lines.
 * - Hover and selection link both ways with Panel A.
 */
export function ContinentPanel({
  conns,
  now,
  selected,
  hoveredNodeId,
  hoveredConnId,
  onHoverNode,
  onSelectZone,
}: Props) {
  const [showLinks, setShowLinks] = useState(true);
  const [view, setView] = useState(DEFAULT_VIEW);
  const [px, setPx] = useState({ w: 360, h: 700 });
  const [tipPos, setTipPos] = useState<Pt | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx({ w: el.clientWidth || 1, h: el.clientHeight || 1 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ppu = Math.min(px.w / Math.max(1, view.w), px.h / Math.max(1, view.h));

  // Active world exits (ONLY world zones touched by an active portal — no road lines)
  const exits = useMemo(() => {
    const map = new Map<string, { zone: Zone; pt: Pt; conns: Connection[]; soonestLeft: number; has20: boolean }>();
    for (const c of conns) {
      for (const id of [c.from, c.to]) {
        const z = zoneById.get(id);
        const pt = worldPos.get(id);
        if (!z || z.kind !== 'world' || !pt) continue;
        const left = (c.expiresAt - now) / 60_000;
        const cur = map.get(id);
        if (!cur) {
          map.set(id, { zone: z, pt, conns: [c], soonestLeft: left, has20: c.size === 20 });
        } else {
          cur.conns.push(c);
          if (left < cur.soonestLeft) cur.soonestLeft = left;
          if (c.size === 20) cur.has20 = true;
        }
      }
    }
    return map;
  }, [conns, now]);

  // Exits linked to whatever is hovered or selected in Panel A / expiry list
  const highlightedExits = useMemo(() => {
    const set = new Set<string>();
    const addIfExit = (id: string | null | undefined) => {
      if (!id) return;
      if (exits.has(id)) set.add(id);
      // If a Road hub is hovered/selected, light up every world exit connected to that hub
      for (const c of conns) {
        if (c.from === id && exits.has(c.to)) set.add(c.to);
        if (c.to === id && exits.has(c.from)) set.add(c.from);
      }
    };
    addIfExit(hoveredNodeId);
    if (hoveredConnId != null) {
      const c = conns.find((x) => x.id === hoveredConnId);
      if (c) {
        if (exits.has(c.from)) set.add(c.from);
        if (exits.has(c.to)) set.add(c.to);
      }
    }
    return set;
  }, [hoveredNodeId, hoveredConnId, conns, exits]);

  const selectedExits = useMemo(() => {
    const set = new Set<string>();
    if (!selected) return set;
    if (exits.has(selected.id)) set.add(selected.id);
    for (const c of conns) {
      if (c.from === selected.id && exits.has(c.to)) set.add(c.to);
      if (c.to === selected.id && exits.has(c.from)) set.add(c.from);
    }
    return set;
  }, [selected, conns, exits]);

  const zoomAt = (factor: number, cx: number, cy: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    const offX = (px.w - view.w * ppu) / 2;
    const offY = (px.h - view.h * ppu) / 2;
    const wx = view.x + (cx - r.left - offX) / ppu;
    const wy = view.y + (cy - r.top - offY) / ppu;
    const w = Math.min(DEFAULT_VIEW.w * 1.4, Math.max(300, view.w * factor));
    const h = (w / view.w) * view.h;
    setView({ x: wx - ((wx - view.x) * w) / view.w, y: wy - ((wy - view.y) * h) / view.h, w, h });
  };

  const hoveredExit = hoveredNodeId ? exits.get(hoveredNodeId) ?? null : null;

  return (
    <div
      ref={wrapRef}
      className="panel-b"
      onPointerMove={(e) => {
        const r = wrapRef.current?.getBoundingClientRect();
        if (r) setTipPos({ x: e.clientX - r.left, y: e.clientY - r.top });
      }}
      onPointerLeave={() => { setTipPos(null); onHoverNode(null); }}
    >
      <div className="panel-b-bar">
        <span className="panel-b-title">Continent · {exits.size} exits</span>
        <div className="panel-b-actions">
          <button className={showLinks ? 'on' : ''} onClick={() => setShowLinks((s) => !s)} title="Toggle world links">
            Links
          </button>
          <button onClick={() => setView(DEFAULT_VIEW)} title="Reset continent zoom">Fit</button>
        </div>
      </div>

      <svg
        ref={svgRef}
        className="map continent-map"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        onWheel={(e) => { e.preventDefault(); zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }}
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          if (!d.moved) return;
          (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
          setView((v) => ({ ...v, x: v.x - dx / ppu, y: v.y - dy / ppu }));
          d.x = e.clientX;
          d.y = e.clientY;
        }}
        onPointerUp={() => { drag.current = null; }}
      >
        {/* Background world links at ~10% opacity */}
        {showLinks && (
          <g className="continent-links">
            {continentLinks.map(([a, b], i) => (
              <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            ))}
          </g>
        )}

        {/* Dimmed continent zone dots (~40% opacity, desaturated zone colors) */}
        <g className="continent-dots">
          {WORLD_LIST.map(({ zone, pt }) => (
            <circle
              key={zone.id}
              cx={pt.x}
              cy={pt.y}
              r={(zone.city ? 3.5 : 2.2) / ppu}
              fill={MUTED_WORLD[zone.color] ?? '#555'}
              fillOpacity={zone.city ? 0.52 : 0.38}
            />
          ))}
        </g>

        {/* Active exits ONLY (bright markers at real world positions; zero road lines) */}
        <g className="continent-exits">
          {[...exits.values()].map((ex) => {
            const isHi = highlightedExits.has(ex.zone.id);
            const isSel = selectedExits.has(ex.zone.id);
            const color = ex.soonestLeft < WARN_MINUTES ? COLOR_WARN : ex.has20 ? COLOR_20 : COLOR_7;
            const r = (isHi || isSel ? 6.5 : 4.6) / ppu;
            return (
              <g
                key={ex.zone.id}
                data-exit-id={ex.zone.id}
                className={`cexit ${isHi ? 'hi' : ''} ${isSel ? 'sel' : ''}`}
                transform={`translate(${ex.pt.x},${ex.pt.y})`}
                onPointerEnter={() => onHoverNode(ex.zone.id)}
                onPointerLeave={() => onHoverNode(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!drag.current?.moved) onSelectZone(ex.zone);
                }}
              >
                <circle className="hit" r={11 / ppu} />
                {(isHi || isSel) && (
                  <circle
                    r={r * 1.75}
                    fill="none"
                    stroke={isHi ? '#ffffff' : '#f5d478'}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <circle
                  r={r}
                  fill={color}
                  fillOpacity={ex.soonestLeft <= 0 ? 0.35 : 0.96}
                  stroke="#111318"
                  strokeWidth={1.4}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </g>
      </svg>

      {/* Hover tooltip for Continent exits */}
      {hoveredExit && tipPos && (
        <div
          className="map-tooltip"
          style={{
            left: Math.min(px.w - 220, Math.max(10, tipPos.x + 12)),
            top: Math.min(px.h - 120, Math.max(38, tipPos.y + 12)),
          }}
        >
          <div className="tip-head">
            <strong>{hoveredExit.zone.name}</strong>
            <span className="tip-code cap">{hoveredExit.zone.color}</span>
          </div>
          <ul className="tip-list">
            {hoveredExit.conns.map((c) => {
              const hub = zoneById.get(c.from === hoveredExit.zone.id ? c.to : c.from);
              const left = (c.expiresAt - now) / 60_000;
              return (
                <li key={c.id}>
                  <i className={`dot-sz ${c.size === 20 ? 's20' : 's7'}`} />
                  <span>via {hub?.name ?? '?'}</span>
                  <b className={left < WARN_MINUTES ? 'warn-time' : ''}>{formatExactRemaining(left)}</b>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
