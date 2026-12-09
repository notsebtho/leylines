import { useEffect, useState } from 'react';
import { zoneById, type Zone } from '../shared/zones';
import { formatMinutes } from '../shared/parse';
import type { Connection } from '../shared/types';
import { ZoneBadge } from './ZoneBadge';

type SlotKind = 'portal' | 'hideout' | 'camp_solo' | 'camp_group' | 'boss' | 'dungeon_solo' | 'dungeon_group' | 'dungeon_raid' | 'resource' | 'mists';
interface Details {
  bounds: [number, number, number, number];
  slots: { k: SlotKind; x: number; y: number; res?: string[] }[];
  resources: { name: string; tiers: string }[];
  mobs: { name: string; tiers: string }[];
}

// ~350 KB, so only fetched the first time someone opens a Roads zone
let detailsP: Promise<Record<string, Details>> | null = null;
const loadDetails = () => (detailsP ??= import('../../data/zone-details.json').then((m) => m.default as unknown as Record<string, Details>));

const LABEL: Record<SlotKind, string> = {
  portal: 'Portal spot',
  hideout: 'Hideout plot',
  camp_solo: 'Green chest',
  camp_group: 'Blue chest',
  boss: 'Gold chest',
  dungeon_solo: 'Solo dungeon',
  dungeon_group: 'Group dungeon',
  dungeon_raid: 'Raid dungeon',
  resource: 'Resource node',
  mists: 'Mists portal',
};

const KEY_ORDER: SlotKind[] = [
  'boss', 'camp_group', 'camp_solo', 'resource', 'hideout',
  'portal', 'mists', 'dungeon_raid', 'dungeon_group', 'dungeon_solo',
];

/** Styled treasure chest icon (green = solo, blue = group, gold = raid/boss) centered at (0, 0). */
function ChestGlyph({
  s,
  body,
  lid,
  stroke,
  clasp,
  ornate = false,
}: {
  s: number;
  body: string;
  lid: string;
  stroke: string;
  clasp: string;
  ornate?: boolean;
}) {
  const w = s * 1.15;
  const h = s * 0.9;
  const sw = s * 0.16;
  return (
    <g>
      {/* Subtle dark halo for legibility over both dark terrain and bright gold roads */}
      <rect
        x={-w - sw}
        y={-h - sw}
        width={(w + sw) * 2}
        height={(h + sw) * 2}
        rx={s * 0.4}
        fill="#0d0f14"
        fillOpacity={0.72}
      />
      {/* Chest lower body */}
      <rect
        x={-w}
        y={-h * 0.18}
        width={w * 2}
        height={h * 1.16}
        rx={s * 0.18}
        fill={body}
        stroke={stroke}
        strokeWidth={sw}
      />
      {/* Arched chest lid */}
      <path
        d={`M${-w} ${-h * 0.12} Q${-w} ${-h * 0.96} 0 ${-h * 0.96} Q${w} ${-h * 0.96} ${w} ${-h * 0.12} Z`}
        fill={lid}
        stroke={stroke}
        strokeWidth={sw}
        strokeLinejoin="round"
      />
      {/* Vertical trim straps for blue/gold chests */}
      {ornate && (
        <>
          <line x1={-w * 0.56} y1={-h * 0.82} x2={-w * 0.56} y2={h * 0.92} stroke={clasp} strokeWidth={s * 0.15} strokeOpacity={0.85} />
          <line x1={w * 0.56} y1={-h * 0.82} x2={w * 0.56} y2={h * 0.92} stroke={clasp} strokeWidth={s * 0.15} strokeOpacity={0.85} />
        </>
      )}
      {/* Seam + center lock clasp */}
      <line x1={-w} y1={-h * 0.12} x2={w} y2={-h * 0.12} stroke={stroke} strokeWidth={sw * 0.95} />
      <rect
        x={-s * 0.24}
        y={-s * 0.34}
        width={s * 0.48}
        height={s * 0.52}
        rx={s * 0.1}
        fill={clasp}
        stroke={stroke}
        strokeWidth={sw * 0.7}
      />
    </g>
  );
}

/** Recognisable miniature resource icon centered at (0, 0) with half-size `s`. */
function ResourceGlyph({ type, s }: { type: string; s: number }) {
  const sw = s * 0.16;
  switch (type) {
    case 'wood':
      // Pine tree + trunk
      return (
        <g>
          <rect x={-s * 0.2} y={s * 0.32} width={s * 0.4} height={s * 0.58} fill="#9c6b3b" stroke="#24170b" strokeWidth={sw * 0.7} />
          <path
            d={`M0 ${-s * 0.95} L${s * 0.78} ${s * 0.05} L${s * 0.36} ${s * 0.05} L${s * 0.88} ${s * 0.52} L${-s * 0.88} ${s * 0.52} L${-s * 0.36} ${s * 0.05} L${-s * 0.78} ${s * 0.05} Z`}
            fill="#56b368"
            stroke="#132b18"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </g>
      );
    case 'rock':
      // Faceted stone block
      return (
        <g>
          <path
            d={`M${-s * 0.88} ${s * 0.42} L${-s * 0.65} ${-s * 0.56} L${s * 0.15} ${-s * 0.84} L${s * 0.88} ${-s * 0.22} L${s * 0.72} ${s * 0.72} L${-s * 0.38} ${s * 0.78} Z`}
            fill="#cfc9bc"
            stroke="#262420"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d={`M${-s * 0.65} ${-s * 0.56} L${s * 0.05} ${s * 0.05} L${s * 0.88} ${-s * 0.22} L${s * 0.72} ${s * 0.72} L${-s * 0.38} ${s * 0.78} L${-s * 0.88} ${s * 0.42} Z`}
            fill="#9b9589"
            fillOpacity={0.55}
          />
        </g>
      );
    case 'ore':
      // Metallic ore chunk with bright crystal facets
      return (
        <g>
          <path
            d={`M${-s * 0.82} ${s * 0.55} L${-s * 0.7} ${-s * 0.25} L${-s * 0.15} ${-s * 0.88} L${s * 0.62} ${-s * 0.52} L${s * 0.86} ${s * 0.32} L${s * 0.18} ${s * 0.82} Z`}
            fill="#7da4c9"
            stroke="#142334"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d={`M${-s * 0.15} ${-s * 0.88} L${s * 0.26} ${-s * 0.12} L${-s * 0.42} ${s * 0.08} Z`}
            fill="#dbeafe"
            fillOpacity={0.85}
          />
        </g>
      );
    case 'fiber':
      // Golden hemp/wheat leaf sheaf
      return (
        <g>
          <path
            d={`M0 ${s * 0.88} Q${-s * 0.15} 0 ${-s * 0.72} ${-s * 0.55} Q${-s * 0.08} ${-s * 0.48} 0 ${s * 0.12} Q${s * 0.08} ${-s * 0.48} ${s * 0.72} ${-s * 0.55} Q${s * 0.15} 0 0 ${s * 0.88} Z`}
            fill="#e5cf65"
            stroke="#332b0d"
            strokeWidth={sw * 0.9}
            strokeLinejoin="round"
          />
          <path
            d={`M0 ${s * 0.65} Q${-s * 0.22} ${-s * 0.35} 0 ${-s * 0.95} Q${s * 0.22} ${-s * 0.35} 0 ${s * 0.65} Z`}
            fill="#f5e79e"
            stroke="#332b0d"
            strokeWidth={sw * 0.8}
          />
        </g>
      );
    case 'hide':
      // Stretched leather hide pelt
      return (
        <path
          d={`M${-s * 0.78} ${-s * 0.72} Q0 ${-s * 0.42} ${s * 0.78} ${-s * 0.72} Q${s * 0.52} 0 ${s * 0.84} ${s * 0.68} Q0 ${s * 0.45} ${-s * 0.84} ${s * 0.68} Q${-s * 0.52} 0 ${-s * 0.78} ${-s * 0.72} Z`}
          fill="#c97b52"
          stroke="#2f170c"
          strokeWidth={sw}
          strokeLinejoin="round"
        />
      );
    default:
      return <circle r={s * 0.7} fill="#9ca3af" stroke="#1f2937" strokeWidth={sw} />;
  }
}

function Marker({ k, res, s }: { k: SlotKind; res?: string[]; s: number }) {
  switch (k) {
    case 'portal':
      return (
        <g>
          <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.55} />
          <circle r={s * 0.82} fill="none" stroke="#e8a33d" strokeWidth={s * 0.34} />
        </g>
      );
    case 'mists':
      return (
        <g>
          <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.55} />
          <circle r={s * 0.82} fill="none" stroke="#6fd0d8" strokeWidth={s * 0.34} />
        </g>
      );
    case 'hideout':
      return (
        <path
          d={`M${-s * 0.95} ${s * 0.8}V${-s * 0.1}L0 ${-s * 0.95}L${s * 0.95} ${-s * 0.1}V${s * 0.8}Z`}
          fill="#d8e0ec"
          stroke="#14161a"
          strokeWidth={s * 0.2}
          strokeLinejoin="round"
        />
      );
    case 'camp_solo':
      return <ChestGlyph s={s * 0.96} body="#22c55e" lid="#4ade80" stroke="#0b2615" clasp="#fef08a" />;
    case 'camp_group':
      return <ChestGlyph s={s * 1.08} body="#2563eb" lid="#60a5fa" stroke="#0c1b3b" clasp="#e0f2fe" ornate />;
    case 'boss':
      return <ChestGlyph s={s * 1.22} body="#eab308" lid="#fde047" stroke="#2e1e04" clasp="#ffffff" ornate />;
    case 'resource': {
      const list = res && res.length > 0 ? res.slice(0, 2) : ['rock'];
      if (list.length === 1) {
        return (
          <g>
            <circle r={s * 1.02} fill="#0d0f14" fillOpacity={0.74} />
            <ResourceGlyph type={list[0]} s={s * 0.82} />
          </g>
        );
      }
      // Dual resource site (all Roads resource spots pair two resources): clean dark pill with both icons
      return (
        <g>
          <rect
            x={-s * 1.55}
            y={-s * 0.92}
            width={s * 3.1}
            height={s * 1.84}
            rx={s * 0.92}
            fill="#0d0f14"
            fillOpacity={0.78}
            stroke="#363d4a"
            strokeWidth={s * 0.12}
          />
          <g transform={`translate(${-s * 0.72},0)`}><ResourceGlyph type={list[0]} s={s * 0.72} /></g>
          <g transform={`translate(${s * 0.72},0)`}><ResourceGlyph type={list[1]} s={s * 0.72} /></g>
        </g>
      );
    }
    default: // dungeons
      return (
        <path
          d={`M${-s * 0.95} ${s * 0.7}Q0 ${-s * 1.55} ${s * 0.95} ${s * 0.7}Z`}
          fill="#6fb7c9"
          stroke="#132228"
          strokeWidth={s * 0.18}
        />
      );
  }
}

function ZoneKey({ d }: { d: Details }) {
  const present = KEY_ORDER.filter((k) => d.slots.some((sl) => sl.k === k));
  const resTypes = [...new Set(d.slots.flatMap((sl) => (sl.k === 'resource' && sl.res ? sl.res : [])))];
  return (
    <div className="zone-key">
      {present.map((k) => {
        const count = d.slots.filter((x) => x.k === k).length;
        if (k === 'resource' && resTypes.length > 0) {
          return (
            <span key={k}>
              {resTypes.map((rt) => (
                <svg key={rt} viewBox="-12 -12 24 24" width="14" height="14" aria-hidden="true">
                  <ResourceGlyph type={rt} s={9} />
                </svg>
              ))}
              {LABEL[k]} ×{count}
            </span>
          );
        }
        return (
          <span key={k}>
            <svg viewBox="-16 -14 32 28" width="16" height="14" aria-hidden="true"><Marker k={k} s={9} /></svg>
            {LABEL[k]} ×{count}
          </span>
        );
      })}
    </div>
  );
}

/** Where zone pictures come from, keyed by game zone id (e.g. TNL-183). Defaults to bundled copies in public/zones. */
const IMAGE_BASE: string = (import.meta.env.VITE_ZONE_IMAGE_BASE ?? '/zones').replace(/\/$/, '');

function ZonePicture({ id, d, onMissing }: { id: string; d: Details; onMissing: () => void }) {
  const [x0, y0, x1, y1] = d.bounds;
  const s = Math.max(x1 - x0, y1 - y0) / 26;
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (loaded) return;
    const t = setTimeout(onMissing, 8000); // a blocked or slow image server shouldn't leave an empty box
    return () => clearTimeout(t);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className={`zone-pic ${loaded ? '' : 'loading'}`}>
        <img src={`${IMAGE_BASE}/${id}.webp`} alt="Zone map" onLoad={() => setLoaded(true)} onError={onMissing} />
        {/* same coordinates as the picture: the zone's minimap bounds */}
        <svg viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} preserveAspectRatio="none">
          {d.slots.map((sl, i) => (
            <g key={i} transform={`translate(${sl.x},${sl.y})`}>
              <title>{LABEL[sl.k]}{sl.res ? `: ${sl.res.join(', ')}` : ''}</title>
              <Marker k={sl.k} res={sl.res} s={s} />
            </g>
          ))}
        </svg>
      </div>
      <ZoneKey d={d} />
    </>
  );
}

function ZoneLayout({ d }: { d: Details }) {
  const [x0, y0, x1, y1] = d.bounds;
  const size = Math.max(x1 - x0, y1 - y0);
  const s = size / 26;
  return (
    <>
      <svg className="zone-layout" viewBox={`${x0 - s} ${y0 - s} ${size + 2 * s} ${size + 2 * s}`} role="img" aria-label="Zone layout">
        <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={s} fill="#1f232c" />
        {d.slots.map((sl, i) => (
          <g key={i} transform={`translate(${sl.x},${sl.y})`}>
            <title>{LABEL[sl.k]}{sl.res ? `: ${sl.res.join(', ')}` : ''}</title>
            <Marker k={sl.k} res={sl.res} s={s} />
          </g>
        ))}
      </svg>
      <ZoneKey d={d} />
    </>
  );
}

interface Props {
  zone: Zone;
  conns: Connection[];
  now: number;
  isHome: boolean;
  canEdit: boolean;
  onFrom: () => void;
  onRouteTo: () => void;
  onSetHome: () => void;
  onPick: (z: Zone) => void;
}

export function ZonePanel({ zone, conns, now, isHome, canEdit, onFrom, onRouteTo, onSetHome, onPick }: Props) {
  const [d, setD] = useState<Details | null>(null);
  const [view, setView] = useState<'picture' | 'layout'>(IMAGE_BASE ? 'picture' : 'layout');
  const [noPic, setNoPic] = useState(false);
  useEffect(() => {
    setD(null);
    setNoPic(false);
    if (zone.kind === 'road') loadDetails().then((all) => setD(all[zone.id] ?? null));
  }, [zone]);
  const links = conns.filter((c) => c.from === zone.id || c.to === zone.id);
  const label = zone.kind === 'road'
    ? `Roads${zone.hideout ? ', hideout zone' : ''}${zone.tier ? `, T${zone.tier}` : ''}`
    : `${zone.city ? 'City, ' : ''}${zone.color} zone`;

  return (
    <div className="entry zone-panel">
      <div>
        <h2>{zone.name}{isHome && <span className="home-tag">Home</span>}</h2>
        <p className="muted cap">{label}</p>
      </div>
      <div className="row">
        {canEdit && <button className="primary" onClick={onFrom}>I'm here: map from it</button>}
        <button className={canEdit ? 'secondary' : 'primary'} onClick={onRouteTo}>Route here</button>
      </div>

      {zone.kind === 'road' && IMAGE_BASE && !noPic && (
        <div className="seg small-seg">
          <button className={view === 'picture' ? 'on' : ''} onClick={() => setView('picture')}>Picture</button>
          <button className={view === 'layout' ? 'on' : ''} onClick={() => setView('layout')}>Layout</button>
        </div>
      )}
      {zone.kind === 'road' && (d ? (
        <>
          {IMAGE_BASE && !noPic && view === 'picture'
            ? <ZonePicture key={zone.id} id={zone.id} d={d} onMissing={() => setNoPic(true)} />
            : <ZoneLayout d={d} />}
          {d.resources.length > 0 && (
            <section><h3>Resources</h3>
              <ul className="kv">{d.resources.map((r) => <li key={r.name}><span>{r.name}</span><b>{r.tiers}</b></li>)}</ul>
            </section>
          )}
          {d.mobs.length > 0 && (
            <section><h3>Mobs</h3>
              <ul className="kv">{d.mobs.map((m) => <li key={m.name}><span>{m.name}</span><b>{m.tiers}</b></li>)}</ul>
            </section>
          )}
        </>
      ) : <p className="muted">Loading zone layout…</p>)}

      <section>
        <h3>Open portals</h3>
        {links.length === 0 ? <p className="muted">None mapped.</p> : (
          <ul className="steps">
            {links.map((c) => {
              const other = zoneById.get(c.from === zone.id ? c.to : c.from)!;
              return (
                <li key={c.id}>
                  <button className="link" onClick={() => onPick(other)}><ZoneBadge zone={other} compact /></button>
                  <small> {formatMinutes((c.expiresAt - now) / 60_000)}, size {c.size}</small>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {!isHome && <button className="ghost wide" onClick={onSetHome}>Set as my home</button>}
    </div>
  );
}
