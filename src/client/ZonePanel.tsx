import { HomeIcon } from './HomeRing';
import { useEffect, useId, useMemo, useState } from 'react';
import { BRECILIEN_ID, BRECILIEN_STATIC_ROADS, BRECILIEN_STATIC_ROAD_SET, getZoneCodeInfo, zoneById, type Zone } from '../shared/zones';
import { formatMinutes } from '../shared/parse';
import { ZONE_TAGS, type Connection, type ZoneNote, type ZoneTag, type ZoneTagKind } from '../shared/types';
import { ZoneBadge } from './ZoneBadge';
import { ZoneName } from './ZoneName';
import { useI18n, type I18nKey } from './i18n';
import {
  affineToSvg,
  applyAffine,
  COMPASS_CORNERS,
  DIAMOND_POINTS,
  ZONE_VIEW_HALF,
  zoneToViewMatrix,
} from './zoneMapTransform';

type SlotKind = 'portal' | 'hideout' | 'camp_solo' | 'camp_group' | 'boss' | 'dungeon_solo' | 'dungeon_group' | 'dungeon_raid' | 'resource' | 'mists';
interface Slot {
  k: SlotKind;
  x: number;
  y: number;
  res?: string[];
}
interface Details {
  bounds: [number, number, number, number];
  slots: Slot[];
  resources: { name: string; tiers: string }[];
  mobs: { name: string; tiers: string }[];
}

// ~350 KB, so only fetched the first time someone opens a Roads zone
let detailsP: Promise<Record<string, Details>> | null = null;
const loadDetails = () => (detailsP ??= import('../../data/zone-details.json').then((m) => m.default as unknown as Record<string, Details>));

const SLOT_LABEL_KEY: Record<SlotKind, I18nKey> = {
  portal: 'slotPortal',
  hideout: 'slotHideout',
  camp_solo: 'slotCampSolo',
  camp_group: 'slotCampGroup',
  boss: 'slotBoss',
  dungeon_solo: 'slotDungeonSolo',
  dungeon_group: 'slotDungeonGroup',
  dungeon_raid: 'slotDungeonRaid',
  resource: 'slotResource',
  mists: 'slotMists',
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

function slotTooltipText(sl: Slot, t: (k: I18nKey) => string): string {
  return `${t(SLOT_LABEL_KEY[sl.k])}${sl.res && sl.res.length ? `: ${sl.res.join(', ')}` : ''}`;
}

function Marker({ k, res, s, active }: { k: SlotKind; res?: string[]; s: number; active?: boolean }) {
  if (k === 'portal') {
    return (
      <g>
        {active && <circle r={s * 1.35} fill="none" stroke="#ffffff" strokeWidth={s * 0.22} />}
        <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.6} />
        <circle r={s * 0.82} fill="none" stroke="#e8a33d" strokeWidth={s * 0.34} />
      </g>
    );
  }
  if (k === 'mists') {
    return (
      <g>
        {active && <circle r={s * 1.35} fill="none" stroke="#ffffff" strokeWidth={s * 0.22} />}
        <circle r={s * 0.9} fill="#0d0f14" fillOpacity={0.6} />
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
          {active && <circle r={s * 1.4} fill="none" stroke="#ffffff" strokeWidth={s * 0.2} />}
          <circle r={s * 1.1} fill="#0d0f14" fillOpacity={0.74} />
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
          fillOpacity={0.8}
          stroke={active ? '#ffffff' : '#363d4a'}
          strokeWidth={active ? s * 0.2 : s * 0.12}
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
      {active && <circle r={sz * 0.56} fill="none" stroke="#ffffff" strokeWidth={s * 0.2} />}
      <circle r={sz * 0.46} fill="#0d0f14" fillOpacity={0.64} />
      <image href={href} x={-sz / 2} y={-sz / 2} width={sz} height={sz} />
    </g>
  );
}

interface KeyItem {
  k: SlotKind;
  count: number;
  resTypes: string[];
}

function buildKeyItems(d: Details): KeyItem[] {
  const resTypes = [...new Set(d.slots.flatMap((sl) => (sl.k === 'resource' && sl.res ? sl.res : [])))];
  return KEY_ORDER
    .filter((k) => d.slots.some((sl) => sl.k === k))
    .map((k) => ({
      k,
      count: d.slots.filter((x) => x.k === k).length,
      resTypes: k === 'resource' ? resTypes : [],
    }));
}

function KeyItemBadge({ item, compact }: { item: KeyItem; compact?: boolean }) {
  const { t } = useI18n();
  const label = t(SLOT_LABEL_KEY[item.k]);
  const title = `${label} ×${item.count}`;
  if (item.k === 'resource' && item.resTypes.length > 0) {
    return (
      <span title={title}>
        {item.resTypes.slice(0, compact ? 2 : 4).map((rt) => RES_ICON[rt] && (
          <img key={rt} src={RES_ICON[rt]} alt={rt} width="15" height="15" />
        ))}
        {compact ? `×${item.count}` : `${label} ×${item.count}`}
      </span>
    );
  }
  const href = SLOT_ICON[item.k];
  return (
    <span title={title}>
      {href ? (
        <img src={href} alt="" width="15" height="15" />
      ) : (
        <svg viewBox="-14 -14 28 28" width="14" height="14" aria-hidden="true"><Marker k={item.k} s={9} /></svg>
      )}
      {compact ? `×${item.count}` : `${label} ×${item.count}`}
    </span>
  );
}

function ZoneKey({ items }: { items: KeyItem[] }) {
  return (
    <div className="zone-key">
      {items.map((item) => <KeyItemBadge key={item.k} item={item} />)}
    </div>
  );
}

/** Where zone pictures come from, keyed by game zone id (e.g. TNL-183). Defaults to bundled copies in public/zones. */
const IMAGE_BASE: string = (import.meta.env.VITE_ZONE_IMAGE_BASE ?? '/zones').replace(/\/$/, '');

function ZonePicture({ id, d, flatView, onToggleFlatView }: { id: string; d: Details; flatView: boolean; onToggleFlatView: () => void }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const clipId = useId();

  const [x0, y0, x1, y1] = d.bounds;
  const w = x1 - x0;
  const h = y1 - y0;

  // Single shared matrix transforming both the base image and all overlay marker positions
  const matrix = useMemo(() => zoneToViewMatrix(d.bounds, flatView), [d.bounds, flatView]);
  const matrixSvg = useMemo(() => affineToSvg(matrix), [matrix]);
  const keyItems = useMemo(() => buildKeyItems(d), [d]);
  const markerScale = flatView ? 38 : 35;

  const activeIdx = hoveredIdx ?? selectedIdx;
  const activeSlot = activeIdx !== null ? d.slots[activeIdx] ?? null : null;

  // Split compact corner legend across bottom-left and bottom-right free triangles in diamond mode
  const split = Math.ceil(keyItems.length / 2);
  const blItems = keyItems.slice(0, split);
  const brItems = keyItems.slice(split);

  return (
    <>
      <div className={`zone-pic ${flatView ? 'flat' : 'diamond'}`}>
        <svg
          className="zone-pic-svg"
          viewBox={`${-ZONE_VIEW_HALF} ${-ZONE_VIEW_HALF} ${ZONE_VIEW_HALF * 2} ${ZONE_VIEW_HALF * 2}`}
          onClick={() => setSelectedIdx(null)}
        >
          {!flatView && (
            <defs>
              <clipPath id={clipId}>
                <polygon points={DIAMOND_POINTS} />
              </clipPath>
            </defs>
          )}

          {/* Base zone image takes the full orientation matrix (clipped cleanly to the diamond) */}
          {IMAGE_BASE && !failed && (
            <g clipPath={flatView ? undefined : `url(#${clipId})`}>
              <image
                href={`${IMAGE_BASE}/${id}.webp`}
                x={x0}
                y={y0}
                width={w}
                height={h}
                preserveAspectRatio="none"
                transform={matrixSvg}
                onError={() => setFailed(true)}
              />
            </g>
          )}

          {!flatView && (
            <polygon className="diamond-frame" points={DIAMOND_POINTS} />
          )}

          {/* Compass labels at the four corners of the diamond (matching in-game N/E/S/W) */}
          {!flatView && COMPASS_CORNERS.map((c) => (
            <text
              key={c.label}
              x={c.x}
              y={c.y}
              className="compass-label"
              textAnchor="middle"
              dominantBaseline="central"
            >
              {c.label}
            </text>
          ))}

          {/* Markers placed at transformed positions, rendered upright and unmirrored */}
          <g className="zone-markers">
            {d.slots.map((sl, i) => {
              const pt = applyAffine(matrix, sl.x, sl.y);
              const tip = slotTooltipText(sl, t);
              const isActive = activeIdx === i;
              return (
                <g
                  key={i}
                  className={`zone-marker ${isActive ? 'active' : ''}`}
                  data-slot-kind={sl.k}
                  data-slot-index={i}
                  transform={`translate(${pt.x},${pt.y})`}
                  onPointerEnter={() => setHoveredIdx(i)}
                  onPointerLeave={() => setHoveredIdx((cur) => (cur === i ? null : cur))}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedIdx((cur) => (cur === i ? null : i));
                  }}
                >
                  <title>{tip}</title>
                  <circle className="hit" r={markerScale * 1.45} />
                  <Marker k={sl.k} res={sl.res} s={markerScale} active={isActive} />
                </g>
              );
            })}
          </g>
        </svg>

        {/* Top-right free corner: optional Flat view toggle (persists per user, default OFF) */}
        <button
          type="button"
          className={`zone-view-toggle ${flatView ? 'on' : ''}`}
          aria-pressed={flatView}
          onClick={onToggleFlatView}
          title={flatView ? t('flatViewTipOn') : t('flatViewTipOff')}
        >
          {t('flatView')}
        </button>

        {/* Top-left free corner: upright readout for hovered or clicked marker */}
        {activeSlot && (
          <div className="zone-marker-tip" role="status">
            {slotTooltipText(activeSlot, t)}
          </div>
        )}

        {/* Bottom-left & bottom-right free corner space: compact legend in diamond view */}
        {!flatView && keyItems.length > 0 && (
          <>
            <div className="zone-corner-key bl">
              {blItems.map((item) => <KeyItemBadge key={item.k} item={item} compact />)}
            </div>
            {brItems.length > 0 && (
              <div className="zone-corner-key br">
                {brItems.map((item) => <KeyItemBadge key={item.k} item={item} compact />)}
              </div>
            )}
          </>
        )}
      </div>

      {/* Full legend row below when in top-down flat view (no free corners) */}
      {flatView && <ZoneKey items={keyItems} />}
    </>
  );
}

interface Props {
  zone: Zone;
  conns: Connection[];
  now: number;
  isHome: boolean;
  flatView: boolean;
  onToggleFlatView: () => void;
  notes: ZoneNote[];
  tag: ZoneTag | null;
  canEdit: boolean;
  isAdmin: boolean;
  currentUserId: string | null;
  onAddNote: (body: string) => Promise<void>;
  onDeleteNote: (id: number) => Promise<void>;
  onSetTag: (tag: ZoneTagKind | null) => void;
  onRouteTo: () => void;
  onSetHome: () => void;
  onPick: (z: Zone) => void;
}

export function ZonePanel({
  zone,
  conns,
  now,
  isHome,
  flatView,
  onToggleFlatView,
  notes,
  tag,
  canEdit,
  isAdmin,
  currentUserId,
  onAddNote,
  onDeleteNote,
  onSetTag,
  onRouteTo,
  onSetHome,
  onPick,
}: Props) {
  const { t, portalLabel, colorLabel, tagLabel, formatAgo } = useI18n();
  const [d, setD] = useState<Details | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteErr, setNoteErr] = useState<string | null>(null);
  useEffect(() => {
    setD(null);
    setNoteDraft('');
    setNoteErr(null);
    if (zone.kind === 'road') loadDetails().then((all) => setD(all[zone.id] ?? null));
  }, [zone]);

  const submitNote = async () => {
    const body = noteDraft.trim();
    if (!body || noteBusy) return;
    setNoteBusy(true);
    setNoteErr(null);
    try {
      await onAddNote(body);
      setNoteDraft('');
    } catch (e) {
      setNoteErr((e as Error).message);
    } finally {
      setNoteBusy(false);
    }
  };
  const links = conns.filter((c) => c.from === zone.id || c.to === zone.id);
  const codeInfo = getZoneCodeInfo(zone);
  const isBrecilien = zone.id === BRECILIEN_ID;
  const hasStaticBrecilien = BRECILIEN_STATIC_ROAD_SET.has(zone.id);
  const brecilienZone = zoneById.get(BRECILIEN_ID);
  const mappedBrecilienEntrances = isBrecilien
    ? BRECILIEN_STATIC_ROADS
        .filter((id) => conns.some((c) => c.from === id || c.to === id))
        .map((id) => zoneById.get(id)!)
        .filter(Boolean)
    : [];
  const label = zone.kind === 'road'
    ? `${t('roadsLabel')}${codeInfo ? ` · ${codeInfo.label}` : ''}${zone.tier ? ` · T${zone.tier}` : ''}`
    : isBrecilien
      ? t('brecilienSub')
      : zone.city
        ? t('zoneSubCity', { color: colorLabel(zone.color) })
        : t('zoneSubPlain', { color: colorLabel(zone.color) });

  return (
    <div className="entry zone-panel">
      <div>
        <h2>
          <span><ZoneName zone={zone} /></span>
          {isHome && <span className="home-tag"><HomeIcon size={13} /> {t('homeTag')}</span>}
          {tag && <span className={`tag-badge ${tag.tag}`}>{tagLabel(tag.tag)}</span>}
        </h2>
        <p className="muted cap">{label}</p>
        {tag && (
          <p className="muted small" style={{ margin: '2px 0 0' }}>
            {tagLabel(tag.tag)} · {tag.updatedBy} · {formatAgo(tag.updatedAt, now)}
          </p>
        )}
      </div>
      <button className="primary" onClick={onRouteTo}>{t('routeHere')}</button>

      {canEdit && (
        <div className="zone-tag-bar">
          {ZONE_TAGS.map((tg) => (
            <button
              key={tg}
              type="button"
              className={`tag-pill ${tg} ${tag?.tag === tg ? 'on' : ''}`}
              onClick={() => onSetTag(tag?.tag === tg ? null : tg)}
            >
              {tagLabel(tg)}
            </button>
          ))}
        </div>
      )}

      {(notes.length > 0 || canEdit) && (
        <section className="zone-notes">
          <h3>{t('notes')}{notes.length > 0 ? ` (${notes.length})` : ''}</h3>
          {notes.length > 0 && (
            <ul className="note-list">
              {notes.map((n) => {
                const canDelete = isAdmin || (currentUserId !== null && n.createdById === currentUserId);
                return (
                  <li key={n.id} className="note-item">
                    <div className="note-body">{n.body}</div>
                    <div className="note-meta">
                      <span>
                        <strong>{n.createdBy}</strong> ·{' '}
                        <time title={new Date(n.createdAt).toLocaleString()}>{formatAgo(n.createdAt, now)}</time>
                      </span>
                      {canDelete && (
                        <button
                          type="button"
                          className="ghost note-del"
                          title={t('deleteNote')}
                          onClick={() => onDeleteNote(n.id).catch((e) => setNoteErr((e as Error).message))}
                        >
                          {t('delete')}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {canEdit && (
            <form
              className="note-form"
              onSubmit={(e) => { e.preventDefault(); submitNote(); }}
            >
              <textarea
                rows={2}
                maxLength={500}
                value={noteDraft}
                onChange={(e) => { setNoteDraft(e.target.value); setNoteErr(null); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitNote();
                  }
                }}
                placeholder={t('notePlaceholder')}
              />
              <div className="note-form-bar">
                {noteErr ? <span className="err small">{noteErr}</span> : <span className="muted small">{t('noteVisibleEveryone')}</span>}
                <button className="secondary" type="submit" disabled={noteBusy || !noteDraft.trim()}>
                  {noteBusy ? t('saving') : t('addNote')}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {zone.kind === 'road' && (d ? (
        <>
          <ZonePicture key={zone.id} id={zone.id} d={d} flatView={flatView} onToggleFlatView={onToggleFlatView} />
          {d.resources.length > 0 && (
            <section><h3>{t('resources')}</h3>
              <ul className="kv">{d.resources.map((r) => <li key={r.name}><span>{r.name}</span><b>{r.tiers}</b></li>)}</ul>
            </section>
          )}
          {d.mobs.length > 0 && (
            <section><h3>{t('mobs')}</h3>
              <ul className="kv">{d.mobs.map((m) => <li key={m.name}><span>{m.name}</span><b>{m.tiers}</b></li>)}</ul>
            </section>
          )}
        </>
      ) : <p className="muted">{t('loadingZoneMap')}</p>)}

      <section>
        <h3>{t('openPortals')}</h3>
        {links.length === 0 && !hasStaticBrecilien && mappedBrecilienEntrances.length === 0 ? <p className="muted">{t('noneMapped')}</p> : (
          <ul className="steps">
            {hasStaticBrecilien && brecilienZone && (
              <li key="static-brecilien">
                <button className="link" onClick={() => onPick(brecilienZone)}><ZoneBadge zone={brecilienZone} compact /></button>
                <small className="brec-time"> {t('staticOneWay')}</small>
              </li>
            )}
            {mappedBrecilienEntrances.map((roadZ) => (
              <li key={`in-${roadZ.id}`}>
                <button className="link" onClick={() => onPick(roadZ)}><ZoneBadge zone={roadZ} compact /></button>
                <small className="brec-time"> {t('staticEntranceOnMap')}</small>
              </li>
            ))}
            {links.map((c) => {
              const other = zoneById.get(c.from === zone.id ? c.to : c.from)!;
              return (
                <li key={c.id}>
                  <button className="link" onClick={() => onPick(other)}><ZoneBadge zone={other} compact /></button>
                  <small> {formatMinutes((c.expiresAt - now) / 60_000)}, {portalLabel(c.size).toLowerCase()}</small>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {isBrecilien && (
        <section>
          <h3>{t('staticBrecEntrances', { n: BRECILIEN_STATIC_ROADS.length })}</h3>
          <p className="muted small">{t('staticBrecDesc')}</p>
          <ul className="steps">
            {BRECILIEN_STATIC_ROADS.map((id) => {
              const rz = zoneById.get(id);
              if (!rz) return null;
              return (
                <li key={id}>
                  <button className="link" onClick={() => onPick(rz)}><ZoneBadge zone={rz} compact /></button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {!isHome && <button className="ghost wide" onClick={onSetHome}>{t('setAsMyHome')}</button>}
    </div>
  );
}
