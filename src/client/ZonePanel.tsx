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
  portal: 'Portal spot', hideout: 'Hideout plot', camp_solo: 'Solo camp', camp_group: 'Group camp', boss: 'Boss',
  dungeon_solo: 'Solo dungeon', dungeon_group: 'Group dungeon', dungeon_raid: 'Raid dungeon', resource: 'Resources', mists: 'Mists portal',
};
const RES_COLOR: Record<string, string> = { wood: '#8a6a3f', rock: '#b9b4a8', ore: '#7d8fa3', fiber: '#c7b46a', hide: '#a7714f' };

function Marker({ k, res, s }: { k: SlotKind; res?: string[]; s: number }) {
  switch (k) {
    case 'portal': return <circle r={s * 0.9} fill="none" stroke="#e8a33d" strokeWidth={s * 0.35} />;
    case 'mists': return <circle r={s * 0.9} fill="none" stroke="#6fd0d8" strokeWidth={s * 0.35} />;
    case 'hideout': return <path d={`M${-s} ${s * 0.8}V${-s * 0.1}L0 ${-s}L${s} ${-s * 0.1}V${s * 0.8}Z`} fill="#5fbf6a" stroke="#1f2a22" strokeWidth={s * 0.15} />;
    case 'camp_solo': return <rect x={-s * 0.6} y={-s * 0.6} width={s * 1.2} height={s * 1.2} fill="#8fd46b" transform="rotate(45)" />;
    case 'camp_group': return <rect x={-s * 0.8} y={-s * 0.8} width={s * 1.6} height={s * 1.6} fill="#d46b6b" transform="rotate(45)" />;
    case 'boss': return <path d={`M${-s} ${s * 0.6}L${-s} ${-s * 0.6}L${-s * 0.4} 0L0 ${-s}L${s * 0.4} 0L${s} ${-s * 0.6}L${s} ${s * 0.6}Z`} fill="#e8c23d" stroke="#3a2f10" strokeWidth={s * 0.12} />;
    case 'resource': {
      const [a = 'rock', b = a] = res ?? [];
      return (
        <g>
          <path d={`M0 ${-s}L${s} 0L0 ${s}Z`} fill={RES_COLOR[b] ?? '#999'} />
          <path d={`M0 ${-s}L${-s} 0L0 ${s}Z`} fill={RES_COLOR[a] ?? '#999'} />
        </g>
      );
    }
    default: // dungeons
      return <path d={`M${-s} ${s * 0.7}Q0 ${-s * 1.6} ${s} ${s * 0.7}Z`} fill="#6fb7c9" stroke="#182a30" strokeWidth={s * 0.12} />;
  }
}

/** Where zone pictures come from, keyed by game zone id (e.g. TNL-183). Defaults to bundled copies in public/zones. */
const IMAGE_BASE: string = (import.meta.env.VITE_ZONE_IMAGE_BASE ?? '/zones').replace(/\/$/, '');

function ZonePicture({ id, d, onMissing }: { id: string; d: Details; onMissing: () => void }) {
  const [x0, y0, x1, y1] = d.bounds;
  const s = Math.max(x1 - x0, y1 - y0) / 34;
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (loaded) return;
    const t = setTimeout(onMissing, 8000); // a blocked or slow image server shouldn't leave an empty box
    return () => clearTimeout(t);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`zone-pic ${loaded ? '' : 'loading'}`}>
      <img src={`${IMAGE_BASE}/${id}.webp`} alt="Zone map" onLoad={() => setLoaded(true)} onError={onMissing} />
      {/* same coordinates as the picture: the zone's minimap bounds */}
      <svg viewBox={`${x0} ${y0} ${x1 - x0} ${y1 - y0}`} preserveAspectRatio="none">
        {d.slots.map((sl, i) => (
          <g key={i} transform={`translate(${sl.x},${sl.y})`} opacity={0.9}>
            <title>{LABEL[sl.k]}{sl.res ? `: ${sl.res.join(', ')}` : ''}</title>
            <Marker k={sl.k} res={sl.res} s={s} />
          </g>
        ))}
      </svg>
    </div>
  );
}

function ZoneLayout({ d }: { d: Details }) {
  const [x0, y0, x1, y1] = d.bounds;
  const size = Math.max(x1 - x0, y1 - y0);
  const s = size / 34;
  const kinds = [...new Set(d.slots.map((x) => x.k))];
  return (
    <>
      <svg className="zone-layout" viewBox={`${x0 - s} ${y0 - s} ${size + 2 * s} ${size + 2 * s}`} role="img" aria-label="Zone layout">
        <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={s} fill="#2a2333" />
        {d.slots.map((sl, i) => (
          <g key={i} transform={`translate(${sl.x},${sl.y})`}>
            <title>{LABEL[sl.k]}{sl.res ? `: ${sl.res.join(', ')}` : ''}</title>
            <Marker k={sl.k} res={sl.res} s={s} />
          </g>
        ))}
      </svg>
      <div className="zone-key">
        {kinds.map((k) => (
          <span key={k}>
            <svg viewBox="-12 -12 24 24" width="14" height="14"><Marker k={k} s={9} /></svg>
            {LABEL[k]} ×{d.slots.filter((x) => x.k === k).length}
          </span>
        ))}
      </div>
    </>
  );
}

interface Props {
  zone: Zone;
  conns: Connection[];
  now: number;
  isHome: boolean;
  canEdit: boolean;
  canSetHome: boolean;
  onFrom: () => void;
  onRouteTo: () => void;
  onSetHome: () => void;
  onPick: (z: Zone) => void;
}

export function ZonePanel({ zone, conns, now, isHome, canEdit, canSetHome, onFrom, onRouteTo, onSetHome, onPick }: Props) {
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
      {canSetHome && !isHome && <button className="ghost wide" onClick={onSetHome}>Make this our home</button>}
    </div>
  );
}
