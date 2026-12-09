import { useEffect, useMemo, useRef, useState } from 'react';
import { zoneById, zones, type Zone } from '../shared/zones';
import { formatMinutes } from '../shared/parse';
import type { Connection } from '../shared/types';
import type { RouteStep } from '../shared/route';
import { layoutRoads, worldPos, type Pt } from './layout';

interface Props {
  /** Change `n` to re-center on `id`, even if it's the same zone. */
  focus: { id: string; n: number } | null;
  home: string | null;
  conns: Connection[];
  route: RouteStep[] | null;
  current: Zone | null;
  onPick: (z: Zone) => void;
  now: number;
}

const worldLinks: [Pt, Pt][] = [];
for (const z of zones) if (z.kind === 'world') for (const n of z.nb) {
  const other = zoneById.get(n);
  // Skip drawing cross-map Royal City <-> Outlands Portal lines (kept in z.nb for routing)
  if (z.id < n && other && !(z.city && other.city) && worldPos.has(n)) {
    worldLinks.push([worldPos.get(z.id)!, worldPos.get(n)!]);
  }
}
const SIZE_CLASS = { 2: 's2', 7: 's7', 20: 's20' } as const;

/** World map with live Roads portals on top. Drag to pan, wheel or pinch to zoom, tap a zone to set it as From. */
export function MapView({ focus, home, conns, route, current, onPick, now }: Props) {
  const prevPos = useRef(new Map<string, Pt>());
  const roadPos = useMemo(
    () => (prevPos.current = layoutRoads(conns, prevPos.current, home && zoneById.get(home)?.kind === 'road' ? [home] : [])),
    [conns, home],
  );
  const at = (id: string) => worldPos.get(id) ?? roadPos.get(id);
  const [view, setView] = useState({ x: -1100, y: -1750, w: 2200, h: 3500 });
  const svg = useRef<SVGSVGElement>(null);
  const [px, setPx] = useState({ w: 1000, h: 800 });
  useEffect(() => {
    const el = svg.current!;
    const ro = new ResizeObserver(() => setPx({ w: el.clientWidth || 1, h: el.clientHeight || 1 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const framed = useRef(false);
  // Center on a zone when asked (Home button, picking a zone from a list)
  useEffect(() => {
    if (!focus) return;
    const p = at(focus.id);
    if (!p) return;
    framed.current = true;
    setView((v) => {
      const w = Math.min(v.w, px.w / 0.9), h = (w / v.w) * v.h; // zoom in to readable labels if we're far out
      return { x: p.x - w / 2, y: p.y - h / 2, w, h };
    });
  }, [focus, roadPos]); // eslint-disable-line react-hooks/exhaustive-deps

  // First time portals arrive, frame them (plus the world zones they touch) instead of the whole world.
  useEffect(() => {
    if (framed.current || !conns.length || !svg.current) return;
    framed.current = true;
    const pts = conns.flatMap((c) => [at(c.from), at(c.to)]).filter(Boolean) as Pt[];
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const pad = 150;
    const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
    setView({ x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y });
  }, [conns]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  // screen pixels per map unit, with preserveAspectRatio=meet
  const ppu = Math.min(px.w / view.w, px.h / view.h);
  const zoomLevel = ppu;
  const fs = (n: number) => n / ppu; // n screen pixels, in map units
  const r = (n: number) => Math.min(n / ppu, n * 1.5); // fixed screen size up close, shrink with the map when zoomed out

  const routeIds = new Set(route?.map((s) => s.zone.id));
  const routeConn = new Set(route?.flatMap((s) => (s.via ? [s.via.id] : [])));
  const toUnits = (dx: number) => dx / ppu;

  const zoomAt = (factor: number, cx: number, cy: number) => {
    const r = svg.current!.getBoundingClientRect();
    const px = view.x + ((cx - r.left) / r.width) * view.w;
    const py = view.y + ((cy - r.top) / r.height) * view.h;
    const w = Math.min(6000, Math.max(200, view.w * factor));
    const h = (w / view.w) * view.h;
    setView({ x: px - ((px - view.x) * w) / view.w, y: py - ((py - view.y) * h) / view.h, w, h });
  };

  const labelWorld = (z: Zone) => (z.city && zoomLevel > 0.15) || zoomLevel > 0.9 || routeIds.has(z.id) || z.id === current?.id || z.id === home;

  return (
    <svg
      ref={svg}
      className="map"
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      preserveAspectRatio="xMidYMid meet"
      onWheel={(e) => zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY)}
      onPointerDown={(e) => {
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        drag.current = { x: e.clientX, y: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const p = pointers.current;
        if (!p.has(e.pointerId)) return;
        p.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (p.size === 2) {
          const [a, b] = [...p.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch.current) zoomAt(pinch.current / d, (a.x + b.x) / 2, (a.y + b.y) / 2);
          pinch.current = d;
          return;
        }
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
        if (!d.moved) return;
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        setView((v) => ({ ...v, x: v.x - toUnits(dx), y: v.y - toUnits(dy) }));
        d.x = e.clientX; d.y = e.clientY;
      }}
      onPointerUp={(e) => {
        pointers.current.delete(e.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
        if (drag.current?.moved) { e.preventDefault(); }
        setTimeout(() => (drag.current = null));
      }}
    >
      <g className="world-links">
        {worldLinks.map(([a, b], i) => <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />)}
      </g>
      <g className="portals">
        {conns.map((c) => {
          const a = at(c.from), b = at(c.to);
          if (!a || !b) return null;
          const left = (c.expiresAt - now) / 60_000;
          return (
            <g key={c.id} className={`portal ${SIZE_CLASS[c.size]} ${left < 30 ? 'dying' : ''} ${routeConn.has(c.id) ? 'on-route' : ''}`}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              {zoomLevel > 0.45 && <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} className="ttl" fontSize={fs(11)}>{formatMinutes(left)}</text>}
            </g>
          );
        })}
      </g>
      {route && route.length > 1 && (
        <polyline className="route" points={route.map((s) => at(s.zone.id)).filter(Boolean).map((p) => `${p!.x},${p!.y}`).join(' ')} />
      )}
      <g className="nodes">
        {[...worldPos].map(([id, p]) => {
          const z = zoneById.get(id)!;
          return (
            <g key={id} className={`node c-${z.color} ${z.city ? 'city' : ''} ${id === current?.id ? 'current' : ''} ${id === home ? 'home' : ''}`}
              transform={`translate(${p.x},${p.y})`} onClick={() => !drag.current?.moved && onPick(z)}>
              <circle className="hit" r={fs(14)} />
              <circle r={r(z.city ? 7 : 4)} />
              {labelWorld(z) && <text y={-r(z.city ? 7 : 4) - fs(5)} fontSize={fs(z.city ? 13 : 12)}>{z.name}</text>}
            </g>
          );
        })}
        {[...roadPos].map(([id, p]) => {
          const z = zoneById.get(id)!;
          return (
            <g key={id} className={`node road ${z.hideout ? 'ho' : ''} ${id === current?.id ? 'current' : ''} ${id === home ? 'home' : ''}`}
              transform={`translate(${p.x},${p.y})`} onClick={() => !drag.current?.moved && onPick(z)}>
              <circle className="hit" r={fs(16)} />
              <rect x={-r(5)} y={-r(5)} width={r(10)} height={r(10)} rx={r(2)} />
              {(zoomLevel > 0.45 || routeIds.has(id) || id === current?.id || id === home) && (
                <text y={-r(5) - fs(5)} fontSize={fs(12)}>{z.name}{z.tier ? ` T${z.tier}` : ''}</text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
