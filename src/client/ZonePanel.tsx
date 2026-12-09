import { useEffect, useState } from 'react';
import { getZoneCodeInfo, zoneById, type Zone } from '../shared/zones';
import { formatMinutes } from '../shared/parse';
import type { Connection } from '../shared/types';
import { ZoneBadge } from './ZoneBadge';
import { ZoneName } from './ZoneName';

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

const SLOT_ICON: Partial<Record<SlotKind, string>> = {
  camp_solo: '/icons/chest-green.webp',
  camp_group: '/icons/chest-blue.webp',
  boss: '/icons/chest-gold.webp',
  hideout: '/icons/hideout.webp',
  dungeon_solo: '/icons/dungeon-solo.webp',
  dungeon_group: '/icons/dungeon-group.webp',
  dungeon_raid: '/icons/dungeon-raid.webp',
};

const RES_ICON: Record<string, string> = {
  wood: '/icons/res-wood.webp',
  rock: '/icons/res-rock.webp',
  ore: '/icons/res-ore.webp',
  fiber: '/icons/res-fiber.webp',
  hide: '/icons/res-hide.webp',
};

function Marker({ k, res, s }: { k: SlotKind; res?: string[]; s: number }) {
  if (k === 'portal') {
    return (
      <g>
        <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.55} />
        <circle r={s * 0.82} fill="none" stroke="#e8a33d" strokeWidth={s * 0.34} />
      </g>
    );
  }
  if (k === 'mists') {
    return (
      <g>
        <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.55} />
        <circle r={s * 0.82} fill="none" stroke="#6fd0d8" strokeWidth={s * 0.34} />
      </g>
    );
  }
  if (k === 'resource') {
    const list = (res && res.length > 0 ? res.slice(0, 2) : ['rock']).filter((r) => r in RES_ICON);
    if (list.length <= 1) {
      const href = RES_ICON[list[0] ?? 'rock'];
      const sz = s * 2.1;
      return (
        <g>
          <circle r={s * 1.1} fill="#0d0f14" fillOpacity={0.72} />
          <image href={href} x={-sz / 2} y={-sz / 2} width={sz} height={sz} />
        </g>
      );
    }
    const sz = s * 1.68;
    return (
      <g>
        <rect
          x={-s * 1.72}
          y={-s * 1.02}
          width={s * 3.44}
          height={s * 2.04}
          rx={s * 1.02}
          fill="#0d0f14"
          fillOpacity={0.78}
          stroke="#363d4a"
          strokeWidth={s * 0.12}
        />
        <image href={RES_ICON[list[0]]} x={-s * 0.78 - sz / 2} y={-sz / 2} width={sz} height={sz} />
        <image href={RES_ICON[list[1]]} x={s * 0.78 - sz / 2} y={-sz / 2} width={sz} height={sz} />
      </g>
    );
  }

  const href = SLOT_ICON[k];
  if (!href) return null;
  const scale = k === 'boss' ? 2.85 : k === 'camp_group' ? 2.55 : k === 'camp_solo' ? 2.3 : 2.35;
  const sz = s * scale;
  return (
    <g>
      <circle r={sz * 0.46} fill="#0d0f14" fillOpacity={0.62} />
      <image href={href} x={-sz / 2} y={-sz / 2} width={sz} height={sz} />
    </g>
  );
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
              {resTypes.map((rt) => RES_ICON[rt] && (
                <img key={rt} src={RES_ICON[rt]} alt={rt} width="16" height="16" />
              ))}
              {LABEL[k]} ×{count}
            </span>
          );
        }
        const href = SLOT_ICON[k];
        return (
          <span key={k}>
            {href ? (
              <img src={href} alt="" width="16" height="16" />
            ) : (
              <svg viewBox="-14 -14 28 28" width="15" height="15" aria-hidden="true"><Marker k={k} s={9} /></svg>
            )}
            {LABEL[k]} ×{count}
          </span>
        );
      })}
    </div>
  );
}

/** Where zone pictures come from, keyed by game zone id (e.g. TNL-183). Defaults to bundled copies in public/zones. */
const IMAGE_BASE: string = (import.meta.env.VITE_ZONE_IMAGE_BASE ?? '/zones').replace(/\/$/, '');

function ZonePicture({ id, d }: { id: string; d: Details }) {
  const [x0, y0, x1, y1] = d.bounds;
  const s = Math.max(x1 - x0, y1 - y0) / 26;
  const [failed, setFailed] = useState(false);
  return (
    <>
      <div className="zone-pic">
        {IMAGE_BASE && !failed && (
          <img src={`${IMAGE_BASE}/${id}.webp`} alt="Zone map" onError={() => setFailed(true)} />
        )}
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
  useEffect(() => {
    setD(null);
    if (zone.kind === 'road') loadDetails().then((all) => setD(all[zone.id] ?? null));
  }, [zone]);
  const links = conns.filter((c) => c.from === zone.id || c.to === zone.id);
  const codeInfo = getZoneCodeInfo(zone);
  const label = zone.kind === 'road'
    ? `Roads${codeInfo ? ` · ${codeInfo.label}` : ''}${zone.tier ? ` · T${zone.tier}` : ''}`
    : `${zone.city ? 'City, ' : ''}${zone.color} zone`;

  return (
    <div className="entry zone-panel">
      <div>
        <h2><span><ZoneName zone={zone} /></span>{isHome && <span className="home-tag">Home</span>}</h2>
        <p className="muted cap">{label}</p>
      </div>
      <div className="row">
        {canEdit && <button className="primary" onClick={onFrom}>I'm here: map from it</button>}
        <button className={canEdit ? 'secondary' : 'primary'} onClick={onRouteTo}>Route here</button>
      </div>

      {zone.kind === 'road' && (d ? (
        <>
          <ZonePicture key={zone.id} id={zone.id} d={d} />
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
      ) : <p className="muted">Loading zone map…</p>)}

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
