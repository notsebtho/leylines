import { HomeRing } from './HomeRing';
import { useEffect, useMemo, useRef, useState } from 'react';
import { zoneById, zones, type Zone } from '../shared/zones';
import type { Connection } from '../shared/types';
import type { RouteStep } from '../shared/route';
import { computeReachableFromHome } from '../shared/reachability';
import { worldPos, type Pt } from './layout';
import { COLOR_20, COLOR_7, COLOR_WARN, WARN_MINUTES } from './edgeStyle';
import { CITY_MARKERS, CityGlyph } from './RoyalCityIcon';
import { ZoneName } from './ZoneName';
import { useI18n } from './i18n';

interface Props {
  conns: Connection[];
  now: number;
  homeId: string;
  selected: Zone | null;
  route: RouteStep[] | null;
  hoveredNodeId: string | null;
  hoveredConnId: number | null;
  onHoverNode: (id: string | null) => void;
  onSelectZone: (z: Zone) => void;
  onRouteAnchors?: (anchors: Map<string, Pt>) => void;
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
const SPECIAL_CITY_LIST = WORLD_LIST.filter(({ zone }) => CITY_MARKERS.has(zone.id));
const PLAIN_WORLD_LIST = WORLD_LIST.filter(({ zone }) => !CITY_MARKERS.has(zone.id));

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
  homeId,
  selected,
  route,
  hoveredNodeId,
  hoveredConnId,
  onHoverNode,
  onSelectZone,
  onRouteAnchors,
}: Props) {
  const { t, colorLabel, cityKindLabel, formatRemaining } = useI18n();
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
  const offX = (px.w - view.w * ppu) / 2;
  const offY = (px.h - view.h * ppu) / 2;
  const toScreen = (p: Pt): Pt => ({ x: offX + (p.x - view.x) * ppu, y: offY + (p.y - view.y) * ppu });

  // Overland segments & world nodes traced along the active route
  const routeWorld = useMemo(() => {
    const segs: { a: Pt; b: Pt; isPortalWarp: boolean; key: string }[] = [];
    const nodeIds = new Set<string>();
    const portalTouchIds = new Set<string>();
    if (!route || route.length === 0) return { segs, nodeIds, portalTouchIds };

    for (let i = 0; i < route.length; i++) {
      const z = route[i].zone;
      if (worldPos.has(z.id)) nodeIds.add(z.id);
      if (i > 0) {
        const prev = route[i - 1].zone;
        const pa = worldPos.get(prev.id);
        const pb = worldPos.get(z.id);
        if (route[i].via) {
          // Roads portal transition touching a world zone
          if (pa) portalTouchIds.add(prev.id);
          if (pb) portalTouchIds.add(z.id);
        } else if (pa && pb) {
          segs.push({ a: pa, b: pb, isPortalWarp: Boolean(prev.city && z.city), key: `${i}-${prev.id}-${z.id}` });
        }
      }
    }
    return { segs, nodeIds, portalTouchIds };
  }, [route]);

  // Report viewport client coordinates of visible route world zones for cross-split bridge lines
  useEffect(() => {
    if (!onRouteAnchors) return;
    const map = new Map<string, Pt>();
    const el = svgRef.current;
    if (el && route && route.length > 0) {
      const rect = el.getBoundingClientRect();
      for (const id of routeWorld.nodeIds) {
        const pt = worldPos.get(id);
        if (!pt) continue;
        const sp = toScreen(pt);
        if (sp.x >= 0 && sp.x <= px.w && sp.y >= 0 && sp.y <= px.h) {
          map.set(id, { x: rect.left + sp.x, y: rect.top + sp.y });
        }
      }
    }
    onRouteAnchors(map);
  }, [route, routeWorld.nodeIds, view, px, onRouteAnchors]); // eslint-disable-line react-hooks/exhaustive-deps

  // Connected-component reachability from effective home, plus the selected system's chain
  // whenever the user clicks a mapped system outside home's component.
  // Applies ONLY to road-exit markers; permanent landmarks (Royal, Portal, Rest cities) are always visible.
  const homeReach = useMemo(() => computeReachableFromHome(homeId, conns, now), [homeId, conns, now]);
  const selectedReach = useMemo(
    () =>
      selected && selected.id !== homeId && !homeReach.reachableNodes.has(selected.id)
        ? computeReachableFromHome(selected.id, conns, now)
        : null,
    [selected, homeId, homeReach.reachableNodes, conns, now],
  );
  const reach = useMemo(() => {
    if (!selectedReach || !selectedReach.homeConnected) return homeReach;
    const reachableNodes = new Set(homeReach.reachableNodes);
    for (const id of selectedReach.reachableNodes) reachableNodes.add(id);
    const reachableExits = new Set(homeReach.reachableExits);
    for (const id of selectedReach.reachableExits) reachableExits.add(id);
    return {
      homeId: homeReach.homeId,
      homeConnected: homeReach.homeConnected,
      reachableNodes,
      reachableExits,
    };
  }, [homeReach, selectedReach]);
  const showingSelectedChain = Boolean(selectedReach && selectedReach.homeConnected);
  const reachableConns = useMemo(
    () =>
      conns.filter(
        (c) => c.expiresAt > now && reach.reachableNodes.has(c.from) && reach.reachableNodes.has(c.to),
      ),
    [conns, now, reach.reachableNodes],
  );

  // Reachable world exits ONLY — unreachable exits are never stored, plotted, or hover-linked here
  const exits = useMemo(() => {
    const map = new Map<string, { zone: Zone; pt: Pt; conns: Connection[]; soonestLeft: number; has20: boolean }>();
    for (const c of reachableConns) {
      for (const id of [c.from, c.to]) {
        if (!reach.reachableExits.has(id)) continue;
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
  }, [reachableConns, reach.reachableExits, now]);

  // Hover/selection linking ONLY applies to visible (reachable) exits
  const highlightedExits = useMemo(() => {
    const set = new Set<string>();
    const addIfReachable = (id: string | null | undefined) => {
      if (!id || !reach.reachableNodes.has(id)) return;
      if (exits.has(id)) set.add(id);
      for (const c of reachableConns) {
        if (c.from === id && exits.has(c.to)) set.add(c.to);
        if (c.to === id && exits.has(c.from)) set.add(c.from);
      }
    };
    addIfReachable(hoveredNodeId);
    if (hoveredConnId != null) {
      const c = reachableConns.find((x) => x.id === hoveredConnId);
      if (c) {
        if (exits.has(c.from)) set.add(c.from);
        if (exits.has(c.to)) set.add(c.to);
      }
    }
    return set;
  }, [hoveredNodeId, hoveredConnId, reach.reachableNodes, reachableConns, exits]);

  const selectedExits = useMemo(() => {
    const set = new Set<string>();
    if (!selected || !reach.reachableNodes.has(selected.id)) return set;
    if (exits.has(selected.id)) set.add(selected.id);
    for (const c of reachableConns) {
      if (c.from === selected.id && exits.has(c.to)) set.add(c.to);
      if (c.to === selected.id && exits.has(c.from)) set.add(c.from);
    }
    return set;
  }, [selected, reach.reachableNodes, reachableConns, exits]);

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
  const hoveredCity = hoveredNodeId && !hoveredExit && CITY_MARKERS.has(hoveredNodeId) ? zoneById.get(hoveredNodeId) ?? null : null;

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
        <span
          className="panel-b-title"
          title={showingSelectedChain && selected
            ? t('continentShowingPlusTip', { home: zoneById.get(reach.homeId)?.name ?? reach.homeId, zone: selected.name })
            : t('continentShowingTip', { home: zoneById.get(reach.homeId)?.name ?? reach.homeId })}
        >
          {t('continentHeader', { n: exits.size })}{showingSelectedChain && selected ? ` (+ ${selected.name})` : ''}
        </span>
        <div className="panel-b-actions">
          <button className={showLinks ? 'on' : ''} onClick={() => setShowLinks((s) => !s)} title={t('linksTip')}>
            {t('linksBtn')}
          </button>
          <button onClick={() => setView(DEFAULT_VIEW)} title={t('resetContinentTip')}>{t('fitBtn')}</button>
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
          {PLAIN_WORLD_LIST.map(({ zone, pt }) => (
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

        {/* Active route overland trace on the continent */}
        {routeWorld.segs.length > 0 && (
          <g className="continent-route">
            {routeWorld.segs.map((s) => {
              if (s.isPortalWarp) {
                const mx = (s.a.x + s.b.x) / 2;
                const my = (s.a.y + s.b.y) / 2;
                const dx = s.b.x - s.a.x;
                const dy = s.b.y - s.a.y;
                const cx = mx - dy * 0.14;
                const cy = my + dx * 0.14;
                const d = `M${s.a.x} ${s.a.y} Q${cx} ${cy} ${s.b.x} ${s.b.y}`;
                return (
                  <g key={s.key}>
                    <path className="route-glow" d={d} fill="none" />
                    <path className="route-warp" d={d} fill="none" />
                  </g>
                );
              }
              return (
                <g key={s.key}>
                  <line className="route-glow" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
                  <line className="route-core" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
                </g>
              );
            })}
          </g>
        )}

        {/* World waypoints along the active route */}
        {routeWorld.nodeIds.size > 0 && (
          <g className="continent-route-nodes">
            {[...routeWorld.nodeIds].map((id) => {
              const pt = worldPos.get(id)!;
              const isTouch = routeWorld.portalTouchIds.has(id);
              const isEnd = route && (route[0].zone.id === id || route[route.length - 1].zone.id === id);
              return (
                <circle
                  key={id}
                  cx={pt.x}
                  cy={pt.y}
                  r={(isTouch || isEnd ? 5.5 : 3.2) / ppu}
                  fill={isEnd ? '#e8e1cf' : '#ffffff'}
                  stroke="#111318"
                  strokeWidth={1.3}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </g>
        )}

        {/* Active exits ONLY (bright markers at real world positions; zero road lines) */}
        <g className="continent-exits">
          {[...exits.values()].filter((ex) => !CITY_MARKERS.has(ex.zone.id)).map((ex) => {
            const isHi = highlightedExits.has(ex.zone.id);
            const isSel = selectedExits.has(ex.zone.id);
            const isOnRoute = routeWorld.nodeIds.has(ex.zone.id);
            const color = ex.soonestLeft < WARN_MINUTES ? COLOR_WARN : ex.has20 ? COLOR_20 : COLOR_7;
            const r = (isHi || isSel || isOnRoute ? 6.5 : 4.6) / ppu;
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
                {(isHi || isSel || isOnRoute) && (
                  <circle
                    r={r * 1.75}
                    fill="none"
                    stroke={isHi ? '#ffffff' : '#ffffff'}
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

        {/* Home marker, when home is a world zone on the continent */}
        {worldPos.get(homeId) && (
          <g transform={`translate(${worldPos.get(homeId)!.x},${worldPos.get(homeId)!.y})`}>
            <HomeRing r={10.5 / ppu} width={2.4 / ppu} />
          </g>
        )}

        {/* Royal Cities (6), Outlands Portal Cities (5), and Outlands Rests (3) — always marked on top */}
        <g className="continent-cities">
          {SPECIAL_CITY_LIST.map(({ zone, pt }) => {
            const city = CITY_MARKERS.get(zone.id)!;
            const isHi = hoveredNodeId === zone.id || highlightedExits.has(zone.id);
            const isSel = selected?.id === zone.id || selectedExits.has(zone.id);
            const isOnRoute = routeWorld.nodeIds.has(zone.id);
            const baseR = city.kind === 'royal' ? 7.6 : 6.8;
            const r = (isHi || isSel || isOnRoute ? baseR + 2.0 : baseR) / ppu;
            return (
              <g
                key={zone.id}
                data-city-id={zone.id}
                data-city-kind={city.kind}
                className={`croyal ${city.kind} ${isHi ? 'hi' : ''} ${isSel ? 'sel' : ''}`}
                transform={`translate(${pt.x},${pt.y})`}
                onPointerEnter={() => onHoverNode(zone.id)}
                onPointerLeave={() => onHoverNode(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!drag.current?.moved) onSelectZone(zone);
                }}
              >
                <circle className="hit" r={12 / ppu} />
                {(isHi || isSel || isOnRoute) && (
                  <circle
                    r={r * 1.55}
                    fill="none"
                    stroke={isHi ? '#ffffff' : '#ffffff'}
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <CityGlyph city={city} r={r} opacity={0.98} />
              </g>
            );
          })}
        </g>
      </svg>

      {/* Hint when home isn't connected to any mapped road and no selected chain has exits */}
      {!reach.homeConnected && exits.size === 0 && (
        <div className="continent-hint" role="status">
          {t('homeNotConnected', { name: zoneById.get(reach.homeId)?.name ?? reach.homeId })}
        </div>
      )}

      {/* Hover tooltip for Continent exits and Cities */}
      {(hoveredExit || hoveredCity) && tipPos && (
        <div
          className="map-tooltip"
          style={{
            left: Math.min(px.w - 220, Math.max(10, tipPos.x + 12)),
            top: Math.min(px.h - 120, Math.max(38, tipPos.y + 12)),
          }}
        >
          {hoveredExit ? (
            <>
              <div className="tip-head">
                <strong>{hoveredExit.zone.name}</strong>
                <span className="tip-code cap">
                  {CITY_MARKERS.has(hoveredExit.zone.id)
                    ? cityKindLabel(CITY_MARKERS.get(hoveredExit.zone.id)!.kind)
                    : colorLabel(hoveredExit.zone.color)}
                </span>
              </div>
              <ul className="tip-list">
                {hoveredExit.conns.map((c) => {
                  const hub = zoneById.get(c.from === hoveredExit.zone.id ? c.to : c.from);
                  const left = (c.expiresAt - now) / 60_000;
                  return (
                    <li key={c.id}>
                      <i className={`dot-sz ${c.size === 20 ? 's20' : 's7'}`} />
                      <span>{t('viaHub')} {hub ? <ZoneName zone={hub} /> : '?'}</span>
                      <b className={left < WARN_MINUTES ? 'warn-time' : ''}>{formatRemaining(left)}</b>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : hoveredCity && (
            <>
              <div className="tip-head">
                <strong>{hoveredCity.name}</strong>
                <span className="tip-code">{cityKindLabel(CITY_MARKERS.get(hoveredCity.id)!.kind)}</span>
              </div>
              <div className="muted small">{t('clickToOpenZone')}</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
