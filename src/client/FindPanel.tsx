import { useEffect } from 'react';
import type { FilterCounts, FindFilter, Match, MatchMode } from '../shared/nearby';
import { formatMinutes } from '../shared/parse';
import { zoneById, type Zone } from '../shared/zones';
import { useI18n, type I18nCtx, type I18nKey } from './i18n';
import { ZoneBadge } from './ZoneBadge';
import { RES_ICON, SLOT_ICON } from './zoneDetails';

type ChipId = 'gold' | 'blue' | 'green' | 'ore' | 'rock' | 'wood' | 'fiber' | 'hide' | 'dungeonSolo' | 'dungeonGroup' | 'dungeonRaid';
type Size = 'any' | 'large' | 'small';

interface Chip {
  id: ChipId;
  label: I18nKey;
  icon: string;
  filters: FindFilter[];
}

const GROUPS: { title: I18nKey; chips: Chip[] }[] = [
  {
    title: 'findChests',
    chips: [
      { id: 'gold', label: 'slotBoss', icon: SLOT_ICON.boss!, filters: ['goldLarge', 'goldSmall'] },
      { id: 'blue', label: 'slotCampGroup', icon: SLOT_ICON.camp_group!, filters: ['blue'] },
      { id: 'green', label: 'slotCampSolo', icon: SLOT_ICON.camp_solo!, filters: ['greenLarge', 'greenSmall'] },
    ],
  },
  {
    title: 'findResources',
    chips: [
      { id: 'ore', label: 'resOre', icon: RES_ICON.ore, filters: ['ore'] },
      { id: 'rock', label: 'resRock', icon: RES_ICON.rock, filters: ['rock'] },
      { id: 'wood', label: 'resWood', icon: RES_ICON.wood, filters: ['wood'] },
      { id: 'fiber', label: 'resFiber', icon: RES_ICON.fiber, filters: ['fiber'] },
      { id: 'hide', label: 'resHide', icon: RES_ICON.hide, filters: ['hide'] },
    ],
  },
  {
    title: 'findDungeons',
    chips: [
      { id: 'dungeonSolo', label: 'slotDungeonSolo', icon: SLOT_ICON.dungeon_solo!, filters: ['dungeonSolo'] },
      { id: 'dungeonGroup', label: 'slotDungeonGroup', icon: SLOT_ICON.dungeon_group!, filters: ['dungeonGroup'] },
      { id: 'dungeonRaid', label: 'slotDungeonRaid', icon: SLOT_ICON.dungeon_raid!, filters: ['dungeonRaid'] },
    ],
  },
];
const CHIPS = GROUPS.flatMap((g) => g.chips);
const MAX_JUMPS = [3, 5, 10];

export interface FindState {
  picked: ChipId[];
  size: { gold: Size; green: Size };
  mode: MatchMode;
  maxJumps: number | null;
}

export const EMPTY_FIND: FindState = { picked: [], size: { gold: 'any', green: 'any' }, mode: 'any', maxJumps: null };

const sizeOf = (s: FindState, id: ChipId): Size => (id === 'gold' || id === 'green' ? s.size[id] : 'any');

/** The filters a chip stands for, narrowed to the chosen chest size. */
function chipFilters(s: FindState, chip: Chip): FindFilter[] {
  const size = sizeOf(s, chip.id);
  return size === 'any' ? chip.filters : [chip.filters[size === 'large' ? 0 : 1]];
}

export const findPicks = (s: FindState) => CHIPS.filter((c) => s.picked.includes(c.id)).map((c) => chipFilters(s, c));

export function pickedLabel(s: FindState, t: I18nCtx['t']) {
  return CHIPS.filter((c) => s.picked.includes(c.id))
    .map((c) => {
      const size = sizeOf(s, c.id);
      return size === 'any' ? t(c.label) : `${t(c.label)} (${t(size === 'large' ? 'sizeLarge' : 'sizeSmall').toLowerCase()})`;
    })
    .join(', ');
}

const sum = (counts: Partial<FilterCounts> | undefined, filters: FindFilter[]) =>
  filters.reduce((n, f) => n + (counts?.[f] ?? 0), 0);

interface Props {
  state: FindState;
  onChange: (s: FindState) => void;
  /** Null while the zone data loads. */
  found: { results: Match[]; totals: FilterCounts } | null;
  homeZone: Zone | null;
  homeConnected: boolean;
  now: number;
  onPick: (z: Zone) => void;
  onHover: (id: string | null) => void;
  onRouteTo: (z: Zone) => void;
}

export function FindPanel({ state, onChange, found, homeZone, homeConnected, now, onPick, onHover, onRouteTo }: Props) {
  const { t } = useI18n();
  // Leaving the tab never fires mouseleave on the hovered row
  useEffect(() => () => onHover(null), [onHover]);

  const picked = CHIPS.filter((c) => state.picked.includes(c.id));
  const toggle = (id: ChipId) =>
    onChange({ ...state, picked: state.picked.includes(id) ? state.picked.filter((x) => x !== id) : [...state.picked, id] });
  const results = found?.results ?? [];
  const homeName = homeZone?.name ?? '';

  return (
    <div className="entry">
      {GROUPS.map((g) => (
        <section key={g.title} className="find-group">
          <h3>{t(g.title)}</h3>
          <div className="find-chips">
            {g.chips.map((c) => {
              const n = sum(found?.totals, chipFilters(state, c));
              return (
                <button key={c.id} type="button" className={`find-chip ${found && n === 0 ? 'none' : ''}`}
                  aria-pressed={state.picked.includes(c.id)} onClick={() => toggle(c.id)}>
                  <img src={c.icon} alt="" width="20" height="20" />
                  {t(c.label)}
                  {found && <b>{n}</b>}
                </button>
              );
            })}
          </div>
          {g.chips.map((c) => (c.id === 'gold' || c.id === 'green') && state.picked.includes(c.id) && (
            <div key={c.id} className="find-size">
              <span>{t(c.label)}</span>
              <div className="seg" role="group" aria-label={t(c.label)}>
                {(['any', 'large', 'small'] as const).map((size) => {
                  const on = sizeOf(state, c.id) === size;
                  return (
                    <button key={size} type="button" className={on ? 'on' : ''} aria-pressed={on}
                      onClick={() => onChange({ ...state, size: { ...state.size, [c.id]: size } })}>
                      {t(size === 'any' ? 'sizeAny' : size === 'large' ? 'sizeLarge' : 'sizeSmall')}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}

      <label className="field">
        <span>{t('findMaxDistance')}</span>
        <select value={state.maxJumps ?? ''} onChange={(e) => onChange({ ...state, maxJumps: Number(e.target.value) || null })}>
          <option value="">{t('findAnyDistance')}</option>
          {MAX_JUMPS.map((n) => <option key={n} value={n}>{t('findUpToJumps', { n })}</option>)}
        </select>
      </label>
      {picked.length > 1 && (
        <div className="field">
          <span>{t('findMatch')}</span>
          <div className="seg" role="group" aria-label={t('findMatch')}>
            {(['any', 'all'] as const).map((mode) => (
              <button key={mode} type="button" className={state.mode === mode ? 'on' : ''} aria-pressed={state.mode === mode}
                onClick={() => onChange({ ...state, mode })}>
                {t(mode === 'any' ? 'findMatchAny' : 'findMatchAll')}
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="find-summary">
        <span>
          {!found ? <span className="muted">{t('loading')}</span>
            : !homeConnected ? <span className="muted">{t('findNoPortals', { name: homeName })}</span>
            : picked.length === 0 ? <span className="muted">{t('findPickSomething')}</span>
            : results.length === 0 ? <span className="muted">{t('findNoMatches')}</span>
            : t('findSummary', {
              count: results.reduce((n, r) => n + r.total, 0),
              zones: results.length,
              zoneWord: t(results.length === 1 ? 'zoneSingular' : 'zonePlural'),
              name: homeName,
            })}
        </span>
        {(picked.length > 0 || state.maxJumps !== null) && (
          <button type="button" className="ghost" onClick={() => onChange(EMPTY_FIND)}>{t('findClear')}</button>
        )}
      </p>

      {results.length > 0 && (
        <ul className="find-results">
          {results.map((r) => {
            const zone = zoneById.get(r.zoneId)!;
            return (
              <li key={r.zoneId} onMouseEnter={() => onHover(r.zoneId)} onMouseLeave={() => onHover(null)}>
                <button type="button" className="link" onClick={() => onPick(zone)}>
                  <ZoneBadge zone={zone} compact />
                  <span className="find-meta">
                    {picked.map((c) => {
                      const n = sum(r.counts, c.filters);
                      return n > 0 && (
                        <span key={c.id}><img src={c.icon} alt={t(c.label)} title={t(c.label)} width="16" height="16" />×{n}</span>
                      );
                    })}
                    <span>{r.jumps === 0 ? t('findHomeRow') : r.jumps === 1 ? t('findOneJump') : t('jumpsShort', { n: r.jumps })}</span>
                    {r.expiresAt !== null && <span>{t('findOpenFor', { left: formatMinutes((r.expiresAt - now) / 60_000) })}</span>}
                  </span>
                </button>
                {r.jumps > 0 && <button type="button" className="ghost" onClick={() => onRouteTo(zone)}>{t('findRoute')}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
