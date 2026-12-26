import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BRECILIEN_ID,
  BRECILIEN_STATIC_ROAD_SET,
  getZoneCodeInfo,
  isStaticBrecilienNode,
  realZoneId,
  searchZones,
  staticBrecilienNodeId,
  zoneById,
  type Zone,
} from '../shared/zones';
import { ZONE_TAGS, type Connection, type DeleteReason, type ZoneNote, type ZoneTag, type ZoneTagKind } from '../shared/types';
import type { RouteStep } from '../shared/route';
import type { Pt } from './layout';
import {
  buildRoadGraph,
  computeHops,
  emptyRoadLayout,
  moveRoadNode,
  moveRoadNodes,
  relayoutRoadGraph,
  type RoadLayoutState,
} from './roadLayout';
import { placeLabels, type LabelCandidate, type ScreenNode, type ScreenSegment } from './labelLayout';
import { COLOR_7, COLOR_20, getEdgeVisual, WARN_MINUTES } from './edgeStyle';
import { BlackMarketRoadGlyph, CITY_MARKERS, CityGlyph, RoyalRoadGlyph } from './RoyalCityIcon';
import { ZoneName } from './ZoneName';
import { HomeIcon, HomeRing } from './HomeRing';
import { QuickAddPopover } from './QuickAddPopover';
import { useI18n } from './i18n';

const TAG_COLOR: Record<ZoneTagKind, string> = {
  rally: '#f59e0b',
  danger: '#ef4444',
  friendly: '#22c55e',
};

type ContextMenuState =
  | { kind: 'node'; x: number; y: number; zone: Zone; soloConn: Connection | null }
  | { kind: 'edge'; x: number; y: number; conn: Connection; from: Zone | null; to: Zone | null }
  | { kind: 'canvas'; x: number; y: number };

interface Props {
  conns: Connection[];
  now: number;
  home: string | null;
  current: Zone | null;
  selected: Zone | null;
  route: RouteStep[] | null;
  focus: { id: string; n: number } | null;
  showAllTimers?: boolean;
  notesByZone?: Map<string, ZoneNote[]>;
  tagsByZone?: Map<string, ZoneTag>;
  /** Find results (zone id → match count). Set while a filter is active: matches are ringed, the rest dimmed. */
  findCounts?: Map<string, number>;
  findLabel?: string | null;
  onClearFind?: () => void;
  canEdit?: boolean;
  isAdmin?: boolean;
  hoveredNodeId: string | null;
  hoveredConnId: number | null;
  onHoverNode: (id: string | null) => void;
  onHoverConn: (id: number | null) => void;
  onSelectZone: (z: Zone) => void;
  onJumpToZone: (z: Zone) => void;
  onCenterHome: () => void;
  onSetTag?: (zoneId: string, tag: ZoneTagKind | null) => void;
  onRemoveConn?: (connId: number, reason: DeleteReason) => void;
  onRouteTo?: (z: Zone) => void;
  onSetHome?: (zoneId: string) => void;
  onQuickAddSaved?: (from: Zone) => void;
  onClearRoute?: () => void;
  onRouteAnchors?: (anchors: Map<string, Pt>) => void;
}

const LOCAL_HUB_HOPS = 3;

const WORLD_FILL: Record<string, string> = {
  blue: '#5b82b0',
  yellow: '#b5a35a',
  red: '#ad655b',
  black: '#6b7280',
  road: '#cbd5e1',
};

/**
 * Panel A: Arbitrary-coordinate Road graph.
 * - Hubs are full nodes; dead-end world exits fan cleanly on short straight spokes.
 * - Layout is incremental then frozen; users can manually drag/pin any node.
 * - Local 2–3 hop detail; zoomed-out hubs collapse exits into "Name +N".
 * - Collision-free radial labels with dark text halo (zero label-label or label-edge overlaps).
 */
export function RoadGraph({
  conns,
  now,
  home,
  current,
  selected,
  route,
  focus,
  showAllTimers = false,
  notesByZone,
  tagsByZone,
  findCounts,
  findLabel,
  onClearFind,
  canEdit = false,
  isAdmin = false,
  hoveredNodeId,
  hoveredConnId,
  onHoverNode,
  onHoverConn,
  onSelectZone,
  onJumpToZone,
  onCenterHome,
  onSetTag,
  onRemoveConn,
  onRouteTo,
  onSetHome,
  onQuickAddSaved,
  onClearRoute,
  onRouteAnchors,
}: Props) {
  const { t, portalLabel, colorLabel, tagLabel, formatAgo, formatRemaining } = useI18n();
  const extraHubs = useMemo(
    () => (conns.length === 0 && home && zoneById.get(home)?.kind === 'road' ? [home] : []),
    [conns.length, home],
  );
  // Automatically attach a permanent static Brecilien exit spoke to any mapped TUNNEL_DEEP hub (Hiles-Izizaum + 9 others)
  const displayConns = useMemo(() => {
    const deepHubs = new Set<string>();
    for (const c of conns) {
      if (BRECILIEN_STATIC_ROAD_SET.has(c.from)) deepHubs.add(c.from);
      if (BRECILIEN_STATIC_ROAD_SET.has(c.to)) deepHubs.add(c.to);
    }
    for (const h of extraHubs) {
      if (BRECILIEN_STATIC_ROAD_SET.has(h)) deepHubs.add(h);
    }
    if (deepHubs.size === 0 || !zoneById.has(BRECILIEN_ID)) return conns;
    const out = [...conns];
    let idx = 0;
    for (const hubId of [...deepHubs].sort()) {
      out.push({
        id: -10_000 - idx++,
        from: hubId,
        to: staticBrecilienNodeId(hubId),
        size: 7,
        expiresAt: Number.MAX_SAFE_INTEGER,
        createdBy: 'static',
        createdAt: 0,
        updatedAt: 0,
      });
    }
    return out;
  }, [conns, extraHubs]);
  const graph = useMemo(() => buildRoadGraph(displayConns, extraHubs), [displayConns, extraHubs]);

  // Every change gets a fresh low-crossing layout, lined up with the previous one (see relayoutRoadGraph).
  // Zones that move glide to their new spot so people can follow them.
  const [target, setTarget] = useState<RoadLayoutState>(() => emptyRoadLayout());
  const instantRef = useRef(false);
  const layoutRoot = home ?? current?.id ?? null;
  useEffect(() => {
    setTarget((prev) => relayoutRoadGraph(graph, prev, layoutRoot));
  }, [graph]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLayout = (fn: (prev: RoadLayoutState) => RoadLayoutState) => { instantRef.current = true; setTarget(fn); };
  const pendingFitRef = useRef(false);
  const tidy = () => {
    setTarget((prev) => relayoutRoadGraph(graph, prev, layoutRoot, { tidy: true }));
    pendingFitRef.current = true;
  };

  const [shownPos, setShownPos] = useState<Map<string, Pt>>(() => new Map());
  const shownRef = useRef(shownPos);
  shownRef.current = shownPos;
  useEffect(() => {
    const from = shownRef.current;
    const to = target.pos;
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let moving = false;
    for (const [id, p] of to) {
      const q = from.get(id);
      if (q && Math.hypot(q.x - p.x, q.y - p.y) > 1) { moving = true; break; }
    }
    if (instantRef.current || !moving || reduce) {
      instantRef.current = false;
      setShownPos(to);
      return;
    }
    const start = performance.now();
    const DURATION = 480;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / DURATION);
      const e = 1 - (1 - k) ** 3;
      const m = new Map<string, Pt>();
      for (const [id, p] of to) {
        const q = from.get(id);
        m.set(id, q ? { x: q.x + (p.x - q.x) * e, y: q.y + (p.y - q.y) * e } : p);
      }
      setShownPos(k < 1 ? m : to);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  // What's drawn: animated positions, falling back to the target for zones that just appeared.
  const layout = useMemo<RoadLayoutState>(() => {
    const pos = new Map<string, Pt>();
    for (const [id, p] of target.pos) pos.set(id, shownPos.get(id) ?? p);
    return { ...target, pos };
  }, [target, shownPos]);

  const [view, setView] = useState({ x: -700, y: -500, w: 1400, h: 1000 });
  const [px, setPx] = useState({ w: 900, h: 700 });
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null);
  const [jumpQuery, setJumpQuery] = useState('');
  const [jumpOpen, setJumpOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ from: Zone | null; x: number; y: number } | null>(null);
  const ctxRef = useRef<HTMLDivElement>(null);
  const gridId = useId();

  useEffect(() => {
    if (!ctxMenu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    const onDown = (e: PointerEvent) => {
      if (ctxRef.current && !ctxRef.current.contains(e.target as Node)) setCtxMenu(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [ctxMenu]);

  const localPosOf = (e: React.MouseEvent): Pt => {
    const r = wrapRef.current?.getBoundingClientRect();
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: 24, y: 60 };
  };

  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const framedRef = useRef(false);
  const panDrag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const nodeDrag = useRef<{ id: string; startClient: Pt; moved: boolean; group?: string[]; last?: Pt } | null>(null);
  // Multi-select: Shift+drag on empty map draws a box, Shift+click toggles one node; drag any selected node to
  // move the whole group. Esc or a plain click on empty map clears it.
  const [multi, setMulti] = useState<Set<string>>(() => new Set());
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  useEffect(() => {
    if (multi.size === 0) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMulti(new Set()); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [multi.size]);
  const pointers = useRef(new Map<number, Pt>());
  const pinch = useRef<number | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx({ w: el.clientWidth || 1, h: el.clientHeight || 1 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Frame a set of world points cleanly into the current viewport, leaving guaranteed screen-px margin for outer labels
  const framePoints = (pts: Pt[], pad = 160, minSpanW = 520, minSpanH = 420, marginPxX = 0, marginPxY = 0) => {
    if (!pts.length) return;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs) - pad;
    const maxX = Math.max(...xs) + pad;
    const minY = Math.min(...ys) - pad;
    const maxY = Math.max(...ys) + pad;
    const spanW = Math.max(minSpanW, maxX - minX);
    const spanH = Math.max(minSpanH, maxY - minY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    if (marginPxX > 0 || marginPxY > 0) {
      const availW = Math.max(200, px.w - 2 * marginPxX);
      const availH = Math.max(200, px.h - 2 * marginPxY);
      const scale = Math.min(availW / spanW, availH / spanH);
      const w = px.w / scale;
      const h = px.h / scale;
      setView({ x: cx - w / 2, y: cy - h / 2, w, h });
      return;
    }

    const aspect = px.w / Math.max(1, px.h);
    let w = spanW;
    let h = spanH;
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    setView({ x: cx - w / 2, y: cy - h / 2, w, h });
  };

  // Fit shows everything, with your home (the map's default unless you set another) in the middle of the screen
  const fitPositions = (positions: Map<string, Pt>) => {
    const pts = [...positions.values()];
    const h = home ? positions.get(home) : undefined;
    if (!h || pts.length === 0) return framePoints(pts, 15, 480, 380, 150, 68);
    let rx = 0;
    let ry = 0;
    for (const p of pts) {
      rx = Math.max(rx, Math.abs(p.x - h.x));
      ry = Math.max(ry, Math.abs(p.y - h.y));
    }
    framePoints([{ x: h.x - rx, y: h.y - ry }, { x: h.x + rx, y: h.y + ry }], 15, 480, 380, 150, 68);
  };
  const fitAll = () => fitPositions(layout.pos);
  useEffect(() => {
    if (!pendingFitRef.current) return;
    pendingFitRef.current = false;
    fitPositions(target.pos);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focal node for 2–3 hop local detail
  const focalId = useMemo(() => {
    if (selected && layout.pos.has(selected.id)) return selected.id;
    if (current && layout.pos.has(current.id)) return current.id;
    if (home && layout.pos.has(home)) return home;
    let bestHub: string | null = null;
    let bestDeg = -1;
    for (const h of graph.hubs) {
      const deg = graph.adj.get(h)?.size ?? 0;
      if (deg > bestDeg) { bestDeg = deg; bestHub = h; }
    }
    return bestHub;
  }, [selected, current, home, layout.pos, graph]);

  const hops = useMemo(() => computeHops(focalId, graph.adj), [focalId, graph.adj]);
  const isSmallGraph = conns.length <= 25;

  // Default framing once connections have loaded:
  // - Small graphs (<= 25 conns): fit every node cleanly
  // - Larger graphs: frame the focal 3-hop neighborhood cleanly (all exits stay expanded at every zoom)
  useEffect(() => {
    if (framedRef.current || conns.length === 0 || layout.pos.size < 2 || px.w <= 1) return;
    framedRef.current = true;
    if (isSmallGraph) {
      // Reserve ~150px horizontal & ~68px vertical screen margin so outer exit labels fit cleanly inside Panel A
      framePoints([...layout.pos.values()], 15, 480, 380, 150, 68);
      return;
    }
    const localPts: Pt[] = [];
    for (const h of graph.hubs) {
      if ((hops.get(h) ?? 99) > LOCAL_HUB_HOPS) continue;
      const hp = layout.pos.get(h);
      if (hp) localPts.push(hp);
      for (const ex of graph.exitsByHub.get(h) ?? []) {
        const ep = layout.pos.get(ex);
        if (ep) localPts.push(ep);
      }
    }
    if (localPts.length >= 2) {
      framePoints(localPts, 60, 480, 380, 140, 64);
    } else {
      fitAll();
    }
  }, [conns.length, layout.pos.size, px.w]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-center when focus changes (Home, Me, Jump search, Continent click, Expiry list click)
  useEffect(() => {
    if (!focus) return;
    let targetId = focus.id;
    let p = layout.pos.get(targetId);
    if (!p && focus.id === BRECILIEN_ID) {
      // Find any mapped static Brecilien exit spoke on the road graph
      for (const [nid, pt] of layout.pos) {
        if (isStaticBrecilienNode(nid)) { targetId = nid; p = pt; break; }
      }
    }
    if (!p) return;
    framedRef.current = true;
    setView((v) => {
      const targetW = Math.min(v.w, px.w / 0.56);
      const targetH = (targetW / Math.max(1, px.w)) * px.h;
      return { x: p!.x - targetW / 2, y: p!.y - targetH / 2, w: targetW, h: targetH };
    });
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Screen transform helpers (matching preserveAspectRatio="xMidYMid meet")
  const ppu = Math.min(px.w / Math.max(1, view.w), px.h / Math.max(1, view.h));
  const offX = (px.w - view.w * ppu) / 2;
  const offY = (px.h - view.h * ppu) / 2;
  const toScreen = (p: Pt): Pt => ({ x: offX + (p.x - view.x) * ppu, y: offY + (p.y - view.y) * ppu });
  const clientToWorld = (cx: number, cy: number): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    const sx = cx - r.left;
    const sy = cy - r.top;
    return { x: view.x + (sx - offX) / ppu, y: view.y + (sy - offY) / ppu };
  };
  const zoomAt = (factor: number, cx: number, cy: number) => {
    const wp = clientToWorld(cx, cy);
    const w = Math.min(12000, Math.max(260, view.w * factor));
    const h = (w / view.w) * view.h;
    setView({
      x: wp.x - ((wp.x - view.x) * w) / view.w,
      y: wp.y - ((wp.y - view.y) * h) / view.h,
      w,
      h,
    });
  };

  // Highlighted nodes / connections from hover or active route (only nodes actually traversed via Roads in Panel A)
  const routeNodeIds = useMemo(() => {
    const s = new Set<string>();
    if (!route || route.length === 0) return s;
    for (let i = 1; i < route.length; i++) {
      if (route[i].via) {
        s.add(route[i - 1].zone.id);
        s.add(route[i].zone.id);
      } else if (route[i].staticPortal && route[i].zone.id === BRECILIEN_ID) {
        s.add(route[i - 1].zone.id);
        s.add(staticBrecilienNodeId(route[i - 1].zone.id));
      }
    }
    if (route[0].zone.kind === 'road') s.add(route[0].zone.id);
    if (route[route.length - 1].zone.kind === 'road') s.add(route[route.length - 1].zone.id);
    return s;
  }, [route]);
  const routeConnIds = useMemo(() => new Set(route?.flatMap((s) => (s.via ? [s.via.id] : []))), [route]);

  // Actual portal segments traced along Panel A (only consecutive steps linked by a Roads or static Brecilien portal)
  const routeSegments = useMemo(() => {
    if (!route || route.length < 2) return [];
    const segs: { a: Pt; b: Pt; key: string }[] = [];
    for (let i = 1; i < route.length; i++) {
      if (!route[i].via && !route[i].staticPortal) continue;
      const fromId = route[i - 1].zone.id;
      const toId = route[i].staticPortal && route[i].zone.id === BRECILIEN_ID
        ? staticBrecilienNodeId(fromId)
        : route[i].zone.id;
      const pa = layout.pos.get(fromId);
      const pb = layout.pos.get(toId);
      if (pa && pb) segs.push({ a: pa, b: pb, key: `${i}-${fromId}-${toId}` });
    }
    return segs;
  }, [route, layout.pos]);

  // Report viewport client coordinates of visible route nodes so the workspace overlay can bridge across the split
  useEffect(() => {
    if (!onRouteAnchors) return;
    const map = new Map<string, Pt>();
    const el = svgRef.current;
    if (el && route && route.length > 0) {
      const rect = el.getBoundingClientRect();
      for (const step of route) {
        const p = layout.pos.get(step.zone.id);
        if (!p) continue;
        const sp = toScreen(p);
        if (sp.x >= 0 && sp.x <= px.w && sp.y >= 0 && sp.y <= px.h) {
          map.set(step.zone.id, { x: rect.left + sp.x, y: rect.top + sp.y });
        }
      }
    }
    onRouteAnchors(map);
  }, [route, layout.pos, view, px, onRouteAnchors]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoveredConn = useMemo(
    () => (hoveredConnId != null ? displayConns.find((c) => c.id === hoveredConnId) ?? null : null),
    [hoveredConnId, displayConns],
  );
  const highlightedNodes = useMemo(() => {
    const s = new Set<string>();
    if (hoveredNodeId) {
      s.add(hoveredNodeId);
      // If hovering a dead-end exit (e.g. from Continent panel), also highlight its parent hub
      const p = layout.exitParent.get(hoveredNodeId);
      if (p) s.add(p);
    }
    if (hoveredConn) {
      s.add(hoveredConn.from);
      s.add(hoveredConn.to);
    }
    return s;
  }, [hoveredNodeId, hoveredConn, layout.exitParent]);

  // Visible connections & nodes (all mapped exits stay visible at every zoom level)
  const visibleConns = useMemo(
    () => displayConns.filter((c) => layout.pos.has(c.from) && layout.pos.has(c.to)),
    [displayConns, layout.pos],
  );

  const visibleNodeIds = useMemo(() => {
    const out: string[] = [];
    for (const h of graph.hubs) if (layout.pos.has(h)) out.push(h);
    for (const b of graph.bridges) if (layout.pos.has(b)) out.push(b);
    for (const exits of graph.exitsByHub.values()) {
      for (const ex of exits) if (layout.pos.has(ex)) out.push(ex);
    }
    return out;
  }, [graph, layout.pos]);

  // Compute node role & screen-space radius (all nodes stay full size & brightness regardless of distance)
  const nodeMeta = useMemo(() => {
    const map = new Map<string, { role: 'hub' | 'exit' | 'bridge'; radiusPx: number }>();
    for (const id of visibleNodeIds) {
      const rid = realZoneId(id);
      const role = graph.roles.get(id) ?? 'hub';
      // Exits share the exact same footprint/size as hubs (circle vs square distinguishes them)
      const radiusPx = rid === selected?.id ? 10 : 8;
      map.set(id, { role, radiusPx });
    }
    return map;
  }, [visibleNodeIds, graph.roles, selected?.id]);

  // Screen-space collision-free radial label placement (Guarantees Criteria #1 & #2)
  const placedLabels = useMemo(() => {
    const segments: ScreenSegment[] = [];
    const incidentByNode = new Map<string, number[]>();
    const addInc = (id: string, ang: number) => {
      (incidentByNode.get(id) ?? incidentByNode.set(id, []).get(id)!).push(ang);
    };
    for (const c of visibleConns) {
      const pa = toScreen(layout.pos.get(c.from)!);
      const pb = toScreen(layout.pos.get(c.to)!);
      const isHubEdge = graph.roles.get(c.from) === 'hub' && graph.roles.get(c.to) === 'hub';
      segments.push({ x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, pad: isHubEdge ? 3.5 : 2.5 });
      addInc(c.from, Math.atan2(pb.y - pa.y, pb.x - pa.x));
      addInc(c.to, Math.atan2(pa.y - pb.y, pa.x - pb.x));
    }

    const screenNodes: ScreenNode[] = visibleNodeIds.map((id) => {
      const sp = toScreen(layout.pos.get(id)!);
      const r = nodeMeta.get(id)?.radiusPx ?? 6;
      return { id, sx: sp.x, sy: sp.y, r: realZoneId(id) === home ? r * 2.8 : r };
    });

    const mkCandidate = (id: string): LabelCandidate | null => {
      const z = zoneById.get(realZoneId(id));
      const p = layout.pos.get(id);
      const meta = nodeMeta.get(id);
      if (!z || !p || !meta) return null;
      const sp = toScreen(p);
      const parentId = layout.exitParent.get(id);
      let preferredAngle: number | undefined;
      if (parentId && layout.pos.has(parentId)) {
        const hp = toScreen(layout.pos.get(parentId)!);
        preferredAngle = Math.atan2(sp.y - hp.y, sp.x - hp.x);
      }
      return {
        id,
        kind: meta.role === 'hub' ? 'hub' : 'exit',
        text: z.name,
        sx: sp.x,
        sy: sp.y,
        nodeRadiusPx: realZoneId(id) === home ? meta.radiusPx * 2.8 : meta.radiusPx,
        fontSizePx: id === selected?.id ? 13 : 12,
        incidentAngles: incidentByNode.get(id) ?? [],
        preferredAngle,
      };
    };

    // Strict priority order: selected (+ route) > hubs > hovered > selected hub's exits > rest (local exits)
    const seen = new Set<string>();
    const ordered: LabelCandidate[] = [];
    const push = (id: string | null | undefined) => {
      if (!id || seen.has(id)) return;
      const c = mkCandidate(id);
      if (c) { seen.add(id); ordered.push(c); }
    };

    // 1. Selected + route waypoints
    push(selected?.id);
    if (route) {
      for (const step of route) push(step.zone.id);
    }

    // 2. All hubs (sorted by hop distance from focal zone, then degree)
    const hubsByPriority = [...graph.hubs].sort((a, b) => {
      const ha = hops.get(a) ?? 99;
      const hb = hops.get(b) ?? 99;
      if (ha !== hb) return ha - hb;
      return (graph.adj.get(b)?.size ?? 0) - (graph.adj.get(a)?.size ?? 0);
    });
    for (const h of hubsByPriority) push(h);

    // 3. Hovered
    push(hoveredNodeId);

    // 4. Exits of the selected hub (guaranteed label priority when its hub is selected)
    if (selected && graph.exitsByHub.has(selected.id)) {
      for (const ex of graph.exitsByHub.get(selected.id)!) push(ex);
    }

    // 5. Rest (all visible exits & bridges, closest first)
    const remainingNodes = visibleNodeIds
      .filter((id) => !seen.has(id))
      .sort((a, b) => (hops.get(a) ?? 99) - (hops.get(b) ?? 99));
    for (const ex of remainingNodes) push(ex);

    return placeLabels(ordered, segments, screenNodes, px);
  }, [visibleConns, visibleNodeIds, layout.pos, layout.exitParent, graph, nodeMeta, selected?.id, hoveredNodeId, hops, px, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Quick jump search options (mapped zones first, then all zones)
  const jumpOptions = useMemo(() => {
    if (!jumpOpen || !jumpQuery.trim()) return [];
    const matches = searchZones(jumpQuery, { limit: 10 });
    return matches.sort((a, b) => (layout.pos.has(b.id) ? 1 : 0) - (layout.pos.has(a.id) ? 1 : 0)).slice(0, 6);
  }, [jumpOpen, jumpQuery, layout.pos]);

  // Tooltip data for hovered node or edge
  const tooltip = useMemo(() => {
    if (hoveredNodeId) {
      const rid = realZoneId(hoveredNodeId);
      const z = zoneById.get(rid);
      if (!z) return null;
      const nodeConns = conns
        .filter((c) => c.from === rid || c.to === rid)
        .sort((a, b) => a.expiresAt - b.expiresAt);
      const hasStaticBrecilien = BRECILIEN_STATIC_ROAD_SET.has(rid);
      return { kind: 'node' as const, zone: z, conns: nodeConns, hasStaticBrecilien };
    }
    if (hoveredConn) {
      const isStatic = hoveredConn.id < 0;
      return {
        kind: 'edge' as const,
        conn: hoveredConn,
        isStatic,
        from: zoneById.get(realZoneId(hoveredConn.from)),
        to: zoneById.get(realZoneId(hoveredConn.to)),
      };
    }
    return null;
  }, [hoveredNodeId, hoveredConn, conns]);

  // Screen-space timer pills for portals closing within 2h (or all live portals when showAllTimers is on).
  // Sorted by soonest expiry so urgent <2h portals always get placement priority first.
  const timerPills = useMemo(() => {
    const out: { id: number; x: number; y: number; text: string; size: number; urgent: boolean }[] = [];
    const boxes: { x: number; y: number; w: number; h: number }[] = placedLabels.map((l) => l.box);
    const hit = (b: { x: number; y: number; w: number; h: number }) =>
      boxes.some((o) => b.x < o.x + o.w + 2 && b.x + b.w + 2 > o.x && b.y < o.y + o.h + 2 && b.y + b.h + 2 > o.y);
    const candidates = visibleConns
      .filter((c) => c.id >= 0 && c.expiresAt > now && (showAllTimers || (c.expiresAt - now) / 60_000 < WARN_MINUTES))
      .sort((a, b) => a.expiresAt - b.expiresAt);
    for (const c of candidates) {
      const pa = layout.pos.get(c.from);
      const pb = layout.pos.get(c.to);
      if (!pa || !pb) continue;
      const a = toScreen(pa);
      const b = toScreen(pb);
      if (Math.hypot(b.x - a.x, b.y - a.y) < 36) continue;
      const minsLeft = (c.expiresAt - now) / 60_000;
      const text = formatRemaining(minsLeft);
      const w = 16 + text.length * 6.4;
      const h = 18;
      for (const t of [0.5, 0.36, 0.64, 0.24, 0.76]) {
        const cx = a.x + (b.x - a.x) * t;
        const cy = a.y + (b.y - a.y) * t;
        const box = { x: cx - w / 2, y: cy - h / 2, w, h };
        const topInset = px.h > 260 ? 52 : 4; // clear of the toolbar
        const bottomInset = px.h > 260 ? 44 : 4; // clear of the legend
        if (box.x < 4 || box.y < topInset || box.x + w > px.w - 4 || box.y + h > px.h - bottomInset) continue;
        if (hit(box)) continue;
        boxes.push(box);
        out.push({ id: c.id, x: cx, y: cy, text, size: c.size, urgent: minsLeft < WARN_MINUTES });
        break;
      }
    }
    return out;
  }, [visibleConns, now, showAllTimers, layout, placedLabels, view, px.w, px.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const updatePointerTip = (e: React.PointerEvent | React.MouseEvent) => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r) return;
    setTipPos({ x: e.clientX - r.left, y: e.clientY - r.top });
  };

  const handleNodeClick = (id: string) => {
    const z = zoneById.get(realZoneId(id));
    if (!z) return;
    onSelectZone(z);
  };

  const findDimmed = (id: string) => {
    if (!findCounts) return false;
    const rid = realZoneId(id);
    return !(findCounts.has(rid) || rid === home || rid === selected?.id || routeNodeIds.has(id) || routeNodeIds.has(rid));
  };

  // Adaptive world-space dotted grid spacing (keeps dots ~24–64px apart on screen as you zoom)
  const visW = Math.max(view.w, px.w / Math.max(1e-4, ppu));
  const visH = Math.max(view.h, px.h / Math.max(1e-4, ppu));
  let gridStep = 40;
  while (gridStep * ppu < 24 && gridStep < 4096) gridStep *= 2;
  while (gridStep * ppu > 64 && gridStep > 5) gridStep /= 2;

  return (
    <div
      ref={wrapRef}
      className="panel-a"
      onPointerMove={updatePointerTip}
      onPointerLeave={() => { setTipPos(null); onHoverNode(null); onHoverConn(null); }}
    >
      <svg
        ref={svgRef}
        className="map road-map"
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        onWheel={(e) => {
          e.preventDefault();
          setCtxMenu(null);
          zoomAt(e.deltaY > 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setQuickAdd(null);
          const pt = localPosOf(e);
          setCtxMenu({ kind: 'canvas', x: pt.x, y: pt.y });
        }}
        onPointerDown={(e) => {
          if (e.button === 2) return;
          setCtxMenu(null);
          if (nodeDrag.current) return;
          if (e.shiftKey && e.button === 0) {
            const pt = localPosOf(e);
            (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
            setMarquee({ a: pt, b: pt });
            return;
          }
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          panDrag.current = { x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          if (marquee) {
            const pt = localPosOf(e);
            setMarquee((m) => (m ? { a: m.a, b: pt } : m));
            return;
          }
          if (nodeDrag.current) {
            const d = nodeDrag.current;
            if (Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) > 4) d.moved = true;
            if (!d.moved) return;
            const wp = clientToWorld(e.clientX, e.clientY);
            if (d.group) {
              const last = d.last ?? clientToWorld(d.startClient.x, d.startClient.y);
              const group = d.group;
              setLayout((prev) => moveRoadNodes(prev, graph, group, wp.x - last.x, wp.y - last.y));
              d.last = wp;
              return;
            }
            setLayout((prev) => moveRoadNode(prev, graph, d.id, wp));
            return;
          }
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
          const d = panDrag.current;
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
        onPointerUp={(e) => {
          if (marquee) {
            const x0 = Math.min(marquee.a.x, marquee.b.x), x1 = Math.max(marquee.a.x, marquee.b.x);
            const y0 = Math.min(marquee.a.y, marquee.b.y), y1 = Math.max(marquee.a.y, marquee.b.y);
            setMarquee(null);
            if (x1 - x0 < 4 && y1 - y0 < 4) return;
            const inside = [...layout.pos].filter(([, p]) => {
              const sp = toScreen(p);
              return sp.x >= x0 && sp.x <= x1 && sp.y >= y0 && sp.y <= y1;
            }).map(([id]) => id);
            setMulti((prev) => new Set([...prev, ...inside]));
            return;
          }
          if (nodeDrag.current) {
            const d = nodeDrag.current;
            nodeDrag.current = null;
            if (!d.moved && !d.group) handleNodeClick(d.id);
            return;
          }
          // A plain click on empty map clears a multi-selection
          if (panDrag.current && !panDrag.current.moved && multi.size > 0) setMulti(new Set());
          pointers.current.delete(e.pointerId);
          if (pointers.current.size < 2) pinch.current = null;
          panDrag.current = null;
        }}
      >
        {/* Subtle world-space dotted grid background */}
        <defs>
          <pattern id={gridId} width={gridStep} height={gridStep} patternUnits="userSpaceOnUse">
            <circle cx={gridStep / 2} cy={gridStep / 2} r={1.15 / ppu} fill="#e8e1cf" fillOpacity={0.14} />
          </pattern>
        </defs>
        <rect
          x={view.x - visW}
          y={view.y - visH}
          width={visW * 3}
          height={visH * 3}
          fill={`url(#${gridId})`}
          pointerEvents="none"
        />

        {/* Active route trace along Roads portals */}
        {routeSegments.length > 0 && (
          <g className="route-trace">
            {routeSegments.map((s) => (
              <g key={s.key}>
                <line className="route-glow" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
                <line className="route-core" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
              </g>
            ))}
          </g>
        )}

        {/* Edges (NO timer text on edges; size = blue/yellow, time = opacity/thickness/amber warning, teal dashed = static Brecilien) */}
        <g className="road-edges">
          {visibleConns.map((c) => {
            const a = layout.pos.get(c.from)!;
            const b = layout.pos.get(c.to)!;
            const isStaticBrec = c.id < 0;
            const isHubEdge = graph.roles.get(c.from) === 'hub' && graph.roles.get(c.to) === 'hub';
            const isHighlighted =
              c.id === hoveredConnId ||
              routeConnIds.has(c.id) ||
              (hoveredNodeId !== null && (c.from === hoveredNodeId || c.to === hoveredNodeId || realZoneId(c.to) === hoveredNodeId));
            const vis = isStaticBrec
              ? {
                  stroke: '#6fd0d8',
                  opacity: isHighlighted ? 1 : 0.88,
                  widthPx: isHighlighted ? 4.2 : 2.8,
                  dash: '7 5',
                }
              : getEdgeVisual(c, now, { isHubEdge, highlighted: isHighlighted });
            return (
              <g
                key={c.id}
                className={`road-edge ${isStaticBrec ? 'static-brecilien' : ''} ${!isHighlighted && findDimmed(c.from) && findDimmed(c.to) ? 'find-dim' : ''}`}
                onPointerEnter={() => { onHoverNode(null); onHoverConn(c.id); }}
                onPointerLeave={() => onHoverConn(null)}
                onContextMenu={(e) => {
                  if (isStaticBrec) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setQuickAdd(null);
                  const pt = localPosOf(e);
                  setCtxMenu({
                    kind: 'edge',
                    x: pt.x,
                    y: pt.y,
                    conn: c,
                    from: zoneById.get(realZoneId(c.from)) ?? null,
                    to: zoneById.get(realZoneId(c.to)) ?? null,
                  });
                }}
              >
                {/* Wide transparent hit line for effortless hovering */}
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="transparent"
                  strokeWidth={12 / ppu}
                />
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={vis.stroke}
                  strokeOpacity={vis.opacity}
                  strokeWidth={vis.widthPx}
                  strokeDasharray={vis.dash}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </g>

        {/* Nodes: Hubs (squares; Royal Crown for [R], Caerleon Black-Market Crown for [RR]) & Full-Size Exits (circles / city glyphs) */}
        <g className="road-nodes">
          {visibleNodeIds.map((id) => {
            const p = layout.pos.get(id)!;
            const rid = realZoneId(id);
            const z = zoneById.get(rid);
            const meta = nodeMeta.get(id);
            if (!z || !meta) return null;
            const rMap = meta.radiusPx / ppu;
            const isSelected = rid === selected?.id;
            const isCurrent = rid === current?.id;
            const isHome = rid === home;
            const isHighlighted = highlightedNodes.has(id) || highlightedNodes.has(rid);
            const isPinned = layout.pinned.has(id);
            const isOnRoute = routeNodeIds.has(id) || routeNodeIds.has(rid);
            const city = CITY_MARKERS.get(rid);
            const isRoyalHub = z.type === 'TUNNEL_ROYAL';
            const isRoyalRedHub = z.type === 'TUNNEL_ROYAL_RED';
            const hubFill = z.hideout ? '#e2c066' : '#d8e0ec';
            const hasNotes = (notesByZone?.get(rid)?.length ?? 0) > 0;
            const zoneTag = tagsByZone?.get(rid) ?? null;
            const matches = findCounts?.get(rid);

            return (
              <g
                key={id}
                data-node-id={id}
                data-zone-id={rid}
                data-role={meta.role}
                data-zone-tag={zoneTag?.tag}
                data-road-type={isRoyalRedHub ? 'RR' : isRoyalHub ? 'R' : isStaticBrecilienNode(id) ? 'BRECILIEN' : undefined}
                className={`rnode ${meta.role} ${isSelected ? 'sel' : ''} ${isHighlighted ? 'hi' : ''} ${isHome ? 'home' : ''} ${isCurrent ? 'cur' : ''} ${isOnRoute ? 'on-route' : ''} ${multi.has(id) ? 'multi' : ''} ${findDimmed(id) ? 'find-dim' : ''}`}
                transform={`translate(${p.x},${p.y})`}
                onPointerEnter={() => { onHoverConn(null); onHoverNode(isStaticBrecilienNode(id) ? id : rid); }}
                onPointerLeave={() => onHoverNode(null)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuickAdd(null);
                  const pt = localPosOf(e);
                  const incidentLive = conns.filter((c) => c.id >= 0 && (c.from === rid || c.to === rid));
                  setCtxMenu({
                    kind: 'node',
                    x: pt.x,
                    y: pt.y,
                    zone: z,
                    soloConn: incidentLive.length === 1 ? incidentLive[0] : null,
                  });
                }}
                onPointerDown={(e) => {
                  if (e.button === 2) return;
                  setCtxMenu(null);
                  e.stopPropagation();
                  if (e.shiftKey) {
                    // Shift+click adds or removes this node from the multi-selection
                    setMulti((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    });
                    return;
                  }
                  (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                  const group = multi.has(id) && multi.size > 1 ? [...multi] : undefined;
                  nodeDrag.current = { id, startClient: { x: e.clientX, y: e.clientY }, moved: false, group };
                }}
              >
                <circle className="hit" r={Math.max(12, meta.radiusPx + 6) / ppu} />
                {multi.has(id) && <circle className="multi-ring" r={rMap * 1.7} />}
                {zoneTag && (
                  <circle
                    className={`tag-ring ${zoneTag.tag}`}
                    r={rMap * 1.95}
                    fill="none"
                    stroke={TAG_COLOR[zoneTag.tag]}
                    strokeWidth={2.4}
                    strokeDasharray={zoneTag.tag === 'rally' ? '5 3' : undefined}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {matches && <circle className="find-ring" r={rMap * 1.75} />}
                {isHome && <HomeRing r={rMap * 2.4} width={rMap * 0.38} opacity={1} />}
                {meta.role === 'hub' ? (
                  <>
                    {(isSelected || isHighlighted || isOnRoute) && (
                      isRoyalHub || isRoyalRedHub ? (
                        <circle
                          r={rMap * 1.75}
                          fill="none"
                          stroke={isSelected ? '#f8fafc' : isOnRoute ? '#ffffff' : '#93c5fd'}
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      ) : (
                        <rect
                          x={-(rMap * 1.48)}
                          y={-(rMap * 1.48)}
                          width={rMap * 2.96}
                          height={rMap * 2.96}
                          rx={rMap * 0.45}
                          fill="none"
                          stroke={isSelected ? '#f8fafc' : isOnRoute ? '#ffffff' : '#93c5fd'}
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                        />
                      )
                    )}
                    {isRoyalHub ? (
                      <RoyalRoadGlyph
                        r={rMap * 1.38}
                        opacity={0.98}
                        stroke={isCurrent ? '#4f9cf9' : '#14161a'}
                        strokeWidth={isCurrent ? 2.4 : 1.6}
                      />
                    ) : isRoyalRedHub ? (
                      <BlackMarketRoadGlyph
                        r={rMap * 1.38}
                        opacity={0.98}
                        stroke={isCurrent ? '#4f9cf9' : '#ef5350'}
                        strokeWidth={isCurrent ? 2.6 : 2.1}
                      />
                    ) : (
                      <rect
                        x={-rMap}
                        y={-rMap}
                        width={rMap * 2}
                        height={rMap * 2}
                        rx={rMap * 0.35}
                        fill={hubFill}
                        fillOpacity={0.96}
                        stroke={isCurrent ? '#4f9cf9' : '#14161a'}
                        strokeWidth={isCurrent ? 2.6 : 1.6}
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {isPinned && !isRoyalHub && !isRoyalRedHub && (
                      <circle r={rMap * 0.28} fill="#14161a" />
                    )}
                  </>
                ) : city ? (
                  <>
                    {(isSelected || isHighlighted || isOnRoute) && (
                      <circle
                        r={rMap * 2.0}
                        fill="none"
                        stroke={isOnRoute ? '#ffffff' : '#f8fafc'}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    <CityGlyph city={city} r={rMap * 1.45} opacity={1} />
                  </>
                ) : (
                  <>
                    {(isSelected || isHighlighted || isOnRoute) && (
                      <circle
                        r={rMap * 1.48}
                        fill="none"
                        stroke={isSelected ? '#f8fafc' : isOnRoute ? '#ffffff' : '#93c5fd'}
                        strokeWidth={2}
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    <circle
                      r={rMap}
                      fill={WORLD_FILL[z.color] ?? '#94a3b8'}
                      fillOpacity={0.96}
                      stroke={isCurrent ? '#4f9cf9' : '#14161a'}
                      strokeWidth={isCurrent ? 2.6 : 1.6}
                      vectorEffect="non-scaling-stroke"
                    />
                  </>
                )}
                {zoneTag && (
                  <g className="tag-pip" transform={`translate(${-rMap * 0.95},${-rMap * 0.95})`}>
                    <circle
                      r={rMap * 0.56}
                      fill={TAG_COLOR[zoneTag.tag]}
                      stroke="#14161a"
                      strokeWidth={1.3}
                      vectorEffect="non-scaling-stroke"
                    />
                    {zoneTag.tag === 'danger' && (
                      <>
                        <line x1={0} y1={-rMap * 0.28} x2={0} y2={rMap * 0.06} stroke="#14161a" strokeWidth={1.6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                        <circle cy={rMap * 0.24} r={rMap * 0.09} fill="#14161a" />
                      </>
                    )}
                    {zoneTag.tag === 'friendly' && (
                      <path
                        d={`M${-rMap * 0.24} ${rMap * 0.02} L${-rMap * 0.05} ${rMap * 0.22} L${rMap * 0.27} ${-rMap * 0.2}`}
                        fill="none"
                        stroke="#0c1a10"
                        strokeWidth={1.6}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {zoneTag.tag === 'rally' && (
                      <polygon
                        points={`0,${-rMap * 0.3} ${rMap * 0.26},0 0,${rMap * 0.3} ${-rMap * 0.26},0`}
                        fill="#1c1406"
                      />
                    )}
                  </g>
                )}
                {hasNotes && (
                  <g className="note-pip" transform={`translate(${rMap * 0.92},${-rMap * 0.92})`}>
                    <rect
                      x={-rMap * 0.44}
                      y={-rMap * 0.48}
                      width={rMap * 0.88}
                      height={rMap * 0.96}
                      rx={rMap * 0.16}
                      fill="#f5f0e1"
                      stroke="#14161a"
                      strokeWidth={1.3}
                      vectorEffect="non-scaling-stroke"
                    />
                    <line x1={-rMap * 0.22} y1={-rMap * 0.12} x2={rMap * 0.22} y2={-rMap * 0.12} stroke="#14161a" strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
                    <line x1={-rMap * 0.22} y1={rMap * 0.16} x2={rMap * 0.14} y2={rMap * 0.16} stroke="#14161a" strokeWidth={1.1} vectorEffect="non-scaling-stroke" />
                  </g>
                )}
                {matches && (
                  <g className="find-badge" transform={`translate(${rMap * 1.15},${rMap * 1.15})`}>
                    <circle r={rMap * 0.85} />
                    <text textAnchor="middle" dominantBaseline="central" fontSize={rMap * 1.15}>{matches}</text>
                  </g>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Screen-space collision-free radial label layer (exact 1:1 px match with collision checks) */}
      <svg className="label-overlay" width={px.w} height={px.h} aria-hidden="true">
        {placedLabels.map((lbl) => lbl.leader && (
          <line key={`leader-${lbl.id}`} className={`label-leader ${findDimmed(lbl.id) ? 'find-dim' : ''}`} x1={lbl.leader.x1} y1={lbl.leader.y1} x2={lbl.leader.x2} y2={lbl.leader.y2} />
        ))}
        {placedLabels.map((lbl) => (
          <text
            key={lbl.id}
            data-label-id={lbl.id}
            data-two-line={lbl.twoLine ? '1' : undefined}
            x={lbl.sx}
            y={lbl.sy}
            textAnchor={lbl.anchor}
            fontSize={lbl.fontSizePx}
            className={`node-label ${lbl.id === selected?.id ? 'sel' : ''} ${graph.roles.get(lbl.id) === 'hub' ? 'hub' : 'exit'} ${findDimmed(lbl.id) ? 'find-dim' : ''}`}
          >
            {lbl.twoLine ? (
              <>
                <tspan x={lbl.sx} y={lbl.sy}>{lbl.text}</tspan>
                {lbl.code && (
                  <tspan className="node-code" x={lbl.sx} y={lbl.line2Sy} fontSize={lbl.codeFontSizePx}>
                    {lbl.code}
                    {lbl.codeTooltip && <title>{lbl.codeTooltip}</title>}
                  </tspan>
                )}
              </>
            ) : (
              <>
                {lbl.text}
                {lbl.code && (
                  <tspan className="node-code" fontSize={lbl.codeFontSizePx}>
                    {' '}{lbl.code}
                    {lbl.codeTooltip && <title>{lbl.codeTooltip}</title>}
                  </tspan>
                )}
              </>
            )}
          </text>
        ))}
      </svg>

      {marquee && (
        <div
          className="marquee"
          style={{
            left: Math.min(marquee.a.x, marquee.b.x),
            top: Math.min(marquee.a.y, marquee.b.y),
            width: Math.abs(marquee.b.x - marquee.a.x),
            height: Math.abs(marquee.b.y - marquee.a.y),
          }}
        />
      )}
      {multi.size > 0 && (
        <div className="multi-hint">
          {t('multiHint', { n: multi.size })}
        </div>
      )}

      {/* Always-visible timers on portals closing within 2h (or all portals when enabled in Settings) */}
      {timerPills.length > 0 && (
        <div className="timer-layer" aria-hidden="true">
          {timerPills.map((t) => (
            <span key={t.id} className={`timer-pill ${t.urgent ? 'urgent' : ''}`} style={{ left: t.x, top: t.y }}>
              <i style={{ background: t.size === 20 ? COLOR_20 : COLOR_7 }} />
              {t.text}
            </span>
          ))}
        </div>
      )}

      {/* Empty state */}
      {conns.length === 0 && (
        <div className="empty-overlay">
          <p className="muted">{t('emptyMap')}</p>
        </div>
      )}

      {/* Top-left toolbar: Jump search + Home / Fit / Tidy */}
      <div className="map-toolbar">
        <div className="jump-box">
          <input
            type="search"
            value={jumpQuery}
            placeholder={t('jumpToZone')}
            aria-label={t('jumpToZone')}
            onFocus={() => setJumpOpen(true)}
            onBlur={() => setTimeout(() => setJumpOpen(false), 140)}
            onChange={(e) => { setJumpQuery(e.target.value); setJumpOpen(true); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && jumpOptions.length > 0) {
                e.preventDefault();
                onJumpToZone(jumpOptions[0]);
                setJumpQuery('');
                setJumpOpen(false);
              } else if (e.key === 'Escape') {
                setJumpOpen(false);
              }
            }}
          />
          {jumpOptions.length > 0 && (
            <ul className="jump-options">
              {jumpOptions.map((z) => (
                <li
                  key={z.id}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onJumpToZone(z);
                    setJumpQuery('');
                    setJumpOpen(false);
                  }}
                >
                  <span>{z.name}</span>
                  <small className="muted">{layout.pos.has(z.id) ? t('onMap') : z.kind === 'road' ? (z.tier ? `T${z.tier}` : t('roadsLabel')) : colorLabel(z.color)}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
        {home && <button className="home-btn" onClick={onCenterHome} title={t('centerOnZone', { name: zoneById.get(home)?.name ?? t('homeBtn') })}><HomeIcon size={15} /> {t('homeBtn')}</button>}
        <button onClick={fitAll} title={t('fitTip')}>{t('fitBtn')}</button>
        <button onClick={tidy} title={t('tidyTip')}>{t('tidyBtn')}</button>
      </div>

      {/* Hover tooltip: shows zone code (e.g. [RR-225]), type/tier, status tag, notes, and exact remaining timers */}
      {tooltip && tipPos && !ctxMenu && !quickAdd && (
        <div
          className="map-tooltip"
          style={{
            left: Math.min(px.w - 275, Math.max(12, tipPos.x + 14)),
            top: Math.min(px.h - 150, Math.max(12, tipPos.y + 14)),
          }}
        >
          {tooltip.kind === 'node' ? (
            <>
              <div className="tip-head">
                <strong><ZoneName zone={tooltip.zone} /></strong>
                <span className="tip-code">{tooltip.zone.tier ? `T${tooltip.zone.tier}` : tooltip.zone.id}</span>
              </div>
              <div className="muted small cap">
                {tooltip.zone.kind === 'road'
                  ? `${t('roadHub')}${getZoneCodeInfo(tooltip.zone) ? ` · ${getZoneCodeInfo(tooltip.zone)!.label}` : ''}`
                  : tooltip.zone.id === BRECILIEN_ID
                    ? t('mistsCityTip')
                    : t('zoneExitTip', { color: colorLabel(tooltip.zone.color) })}
              </div>
              {(() => {
                const zTag = tagsByZone?.get(tooltip.zone.id);
                if (!zTag) return null;
                return (
                  <div className="tip-tag-row">
                    <span className={`tag-badge ${zTag.tag}`}>{tagLabel(zTag.tag)}</span>
                    <span className="muted small">{zTag.updatedBy} · {formatAgo(zTag.updatedAt, now)}</span>
                  </div>
                );
              })()}
              {(tooltip.conns.length > 0 || tooltip.hasStaticBrecilien) && (
                <ul className="tip-list">
                  {tooltip.hasStaticBrecilien && (
                    <li>
                      <i className="dot-sz brec" />
                      <span>Brecilien</span>
                      <b className="brec-time">{t('staticWord')}</b>
                    </li>
                  )}
                  {tooltip.conns.slice(0, 8).map((c) => {
                    const other = zoneById.get(c.from === tooltip.zone.id ? c.to : c.from);
                    const left = (c.expiresAt - now) / 60_000;
                    return (
                      <li key={c.id}>
                        <i className={`dot-sz ${c.size === 20 ? 's20' : 's7'}`} />
                        <span>{other ? <ZoneName zone={other} /> : '?'}</span>
                        <b className={left < WARN_MINUTES ? 'warn-time' : ''}>{formatRemaining(left)}</b>
                      </li>
                    );
                  })}
                  {tooltip.conns.length > 8 && <li className="muted">{t('moreItems', { n: tooltip.conns.length - 8 })}</li>}
                </ul>
              )}
              {(() => {
                const zNotes = notesByZone?.get(tooltip.zone.id);
                if (!zNotes || zNotes.length === 0) return null;
                return (
                  <div className="tip-notes">
                    {zNotes.slice(0, 2).map((n) => (
                      <div key={n.id} className="tip-note">
                        <div className="tip-note-body">{n.body}</div>
                        <div className="muted small">{n.createdBy} · {formatAgo(n.createdAt, now)}</div>
                      </div>
                    ))}
                    {zNotes.length > 2 && (
                      <div className="muted small">
                        {t('moreNotes', { n: zNotes.length - 2, word: zNotes.length - 2 === 1 ? t('noteSingular') : t('notePlural') })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          ) : (
            <>
              <div className="tip-head">
                <strong>
                  {tooltip.from ? <ZoneName zone={tooltip.from} /> : tooltip.conn.from} → {tooltip.to ? <ZoneName zone={tooltip.to} /> : tooltip.conn.to}
                </strong>
              </div>
              {tooltip.isStatic ? (
                <>
                  <div className="tip-meta">
                    <i className="dot-sz brec" />
                    <span>{t('staticPortal')}</span>
                    <span>·</span>
                    <b className="brec-time">{t('permanentOneWay')}</b>
                  </div>
                  <div className="muted small">{t('alwaysConnectsBrec')}</div>
                </>
              ) : (
                <>
                  <div className="tip-meta">
                    <i className={`dot-sz ${tooltip.conn.size === 20 ? 's20' : 's7'}`} />
                    <span>{t('chargesFormat', { portal: portalLabel(tooltip.conn.size), n: tooltip.conn.size })}</span>
                    <span>·</span>
                    <b className={(tooltip.conn.expiresAt - now) / 60_000 < WARN_MINUTES ? 'warn-time' : ''}>
                      {formatRemaining((tooltip.conn.expiresAt - now) / 60_000)}
                    </b>
                  </div>
                  <div className="muted small">{t('mappedByLine', { user: tooltip.conn.createdBy })}</div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Right-click context menu */}
      {ctxMenu && (
        <div
          ref={ctxRef}
          className="ctx-menu"
          role="menu"
          style={{
            left: Math.max(8, Math.min(px.w - 236, ctxMenu.x)),
            top: Math.max(8, Math.min(px.h - (ctxMenu.kind === 'node' ? 280 : 190), ctxMenu.y)),
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {ctxMenu.kind === 'node' && (() => {
            const curTag = tagsByZone?.get(ctxMenu.zone.id)?.tag ?? null;
            return (
              <>
                <div className="ctx-head">
                  <strong><ZoneName zone={ctxMenu.zone} /></strong>
                </div>
                {canEdit && (
                  <>
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        setQuickAdd({ from: ctxMenu.zone, x: ctxMenu.x, y: ctxMenu.y });
                        setCtxMenu(null);
                      }}
                    >
                      + {t('ctxAddFromHere')}
                    </button>
                    {onSetTag && (
                      <div className="ctx-tags">
                        <span className="muted small">{t('tagStatus')}</span>
                        <div className="ctx-tag-row">
                          {ZONE_TAGS.map((tg) => (
                            <button
                              key={tg}
                              type="button"
                              className={`tag-pill ${tg} ${curTag === tg ? 'on' : ''}`}
                              onClick={() => {
                                onSetTag(ctxMenu.zone.id, curTag === tg ? null : tg);
                                setCtxMenu(null);
                              }}
                            >
                              {tagLabel(tg)}
                            </button>
                          ))}
                        </div>
                        {curTag && (
                          <button
                            type="button"
                            className="ctx-item muted"
                            onClick={() => { onSetTag(ctxMenu.zone.id, null); setCtxMenu(null); }}
                          >
                            {t('tagClear')}
                          </button>
                        )}
                      </div>
                    )}
                    {ctxMenu.soloConn && onRemoveConn && (
                      <>
                        <div className="ctx-sep" />
                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => { onRemoveConn(ctxMenu.soloConn!.id, 'collapsed'); setCtxMenu(null); }}
                        >
                          {t('ctxRemoveClosed')}
                        </button>
                        <button
                          type="button"
                          className="ctx-item warn"
                          title={isAdmin ? t('wrongTipAdmin') : t('wrongTipEditor')}
                          onClick={() => { onRemoveConn(ctxMenu.soloConn!.id, 'wrong'); setCtxMenu(null); }}
                        >
                          {t('ctxFlagWrong')}
                        </button>
                      </>
                    )}
                    <div className="ctx-sep" />
                  </>
                )}
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => { onSelectZone(ctxMenu.zone); setCtxMenu(null); }}
                >
                  {t('ctxOpenZone')}
                </button>
                {onRouteTo && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => { onRouteTo(ctxMenu.zone); setCtxMenu(null); }}
                  >
                    {t('routeHere')}
                  </button>
                )}
                {onSetHome && ctxMenu.zone.id !== home && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => { onSetHome(ctxMenu.zone.id); setCtxMenu(null); }}
                  >
                    {t('setAsMyHome')}
                  </button>
                )}
              </>
            );
          })()}

          {ctxMenu.kind === 'edge' && (
            <>
              <div className="ctx-head">
                <strong>
                  {ctxMenu.from?.name ?? ctxMenu.conn.from} ↔ {ctxMenu.to?.name ?? ctxMenu.conn.to}
                </strong>
                <div className="muted small">
                  {portalLabel(ctxMenu.conn.size)} · {formatRemaining((ctxMenu.conn.expiresAt - now) / 60_000)}
                </div>
              </div>
              {canEdit && onRemoveConn && (
                <>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => { onRemoveConn(ctxMenu.conn.id, 'collapsed'); setCtxMenu(null); }}
                  >
                    {t('ctxRemoveClosed')}
                  </button>
                  <button
                    type="button"
                    className="ctx-item warn"
                    title={isAdmin ? t('wrongTipAdmin') : t('wrongTipEditor')}
                    onClick={() => { onRemoveConn(ctxMenu.conn.id, 'wrong'); setCtxMenu(null); }}
                  >
                    {t('ctxFlagWrong')}
                  </button>
                  <div className="ctx-sep" />
                </>
              )}
              {ctxMenu.from && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => { onSelectZone(ctxMenu.from!); setCtxMenu(null); }}
                >
                  {t('ctxInspectZone', { name: ctxMenu.from.name })}
                </button>
              )}
              {ctxMenu.to && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => { onSelectZone(ctxMenu.to!); setCtxMenu(null); }}
                >
                  {t('ctxInspectZone', { name: ctxMenu.to.name })}
                </button>
              )}
            </>
          )}

          {ctxMenu.kind === 'canvas' && (
            <>
              {canEdit && (
                <>
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      setQuickAdd({ from: current ?? selected ?? null, x: ctxMenu.x, y: ctxMenu.y });
                      setCtxMenu(null);
                    }}
                  >
                    + {t('ctxAddConnection')}
                  </button>
                  <div className="ctx-sep" />
                </>
              )}
              <button type="button" className="ctx-item" onClick={() => { fitAll(); setCtxMenu(null); }}>
                {t('fitTip')}
              </button>
              <button type="button" className="ctx-item" onClick={() => { tidy(); setCtxMenu(null); }}>
                {t('tidyBtn')}
              </button>
            </>
          )}
        </div>
      )}

      {/* Inline quick-add portal popover triggered from right-click menu */}
      {quickAdd && canEdit && (
        <QuickAddPopover
          initialFrom={quickAdd.from}
          x={quickAdd.x}
          y={quickAdd.y}
          bounds={px}
          onSaved={(savedFrom) => onQuickAddSaved?.(savedFrom)}
          onClose={() => setQuickAdd(null)}
        />
      )}

      {/* Bottom row: route pill on the left, legend on the right; they stack when there isn't room for both */}
      <div className="map-bottom">
      {route && route.length > 1 && (
        <div className="route-pill">
          <span className="route-pill-dot" />
          <span>{route[0].zone.name} → {route[route.length - 1].zone.name}</span>
          <small className="muted">{t('jumpsShort', { n: route.length - 1 })}</small>
          {onClearRoute && <button onClick={onClearRoute} title={t('clearRouteTip')} aria-label={t('clearRouteTip')}>✕</button>}
        </div>
      )}

      {findLabel && (
        <div className="route-pill find-pill">
          <span className="route-pill-dot" />
          <span className="find-pill-text" title={findLabel}>{findLabel}</span>
          {onClearFind && <button onClick={onClearFind} title={t('findClear')} aria-label={t('findClear')}>✕</button>}
        </div>
      )}

      {/* Legend: portal type by color, time left by line style, then node shapes */}
      <div className="legend">
        <span><i className="lg s7" />{t('portalBlue')}</span>
        <span><i className="lg s20" />{t('portalGold')}</span>
        <span><i className="lg soft-lg" />&lt;4h</span>
        <span><i className="lg warn-lg" />&lt;2h</span>
        <span><HomeIcon size={13} />{t('legendHome')}</span>
        <span><i className="sq hub-sq" />{t('legendHub')}</span>
        <span title={t('legendRoyalTip')}>
          <svg width="13" height="13" viewBox="-10 -10 20 20" aria-hidden="true"><RoyalRoadGlyph r={8.5} /></svg>{t('legendRoyal')}
        </span>
        <span title={t('legendCaerleonTip')}>
          <svg width="13" height="13" viewBox="-10 -10 20 20" aria-hidden="true"><BlackMarketRoadGlyph r={8.5} /></svg>Caerleon
        </span>
        <span><i className="dot exit-dot" />{t('legendExit')}</span>
      </div>
      </div>
    </div>
  );
}
