import { useEffect, useMemo, useRef, useState } from 'react';
import type { Zone } from '../shared/zones';
import { DEFAULT_SIZE, SIZES, formatMinutes, formatSilver, parseLine, parseTime, type PortalSize } from '../shared/parse';
import { api } from './api';
import { useI18n } from './i18n';
import { ZonePicker } from './ZonePicker';
import { ZoneBadge } from './ZoneBadge';

export type EntryMode = 'form' | 'line';

interface Props {
  mode: EntryMode;
  from: Zone | null;
  setFrom: (z: Zone | null) => void;
}

const RESULT_KEY = {
  added: 'resAdded',
  unchanged: 'resUnchanged',
  corrected: 'resCorrected',
} as const;

/** Shared save: keep From on the zone you mapped from so multiple portals from the same map can be entered back-to-back. */
function useSave(from: Zone | null, setFrom: (z: Zone) => void) {
  const { t, portalLabel } = useI18n();
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (to: Zone, minutes: number, size: PortalSize, seenAgo: number, fromOverride?: Zone) => {
    const src = fromOverride ?? from;
    if (!src) { setStatus({ ok: false, text: t('pickFromFirst') }); return false; }
    setBusy(true);
    try {
      const r = await api.add({ from: src.id, to: to.id, size, minutesLeft: minutes, seenMinutesAgo: seenAgo });
      const bonusNote = r.silverEarned && r.silverEarned > 0
        ? ` · +${formatSilver(r.silverEarned)} ${t('silverWord')}${r.royalBonus ? ` (${t('royalBonusTag')})` : ''}`
        : '';
      setStatus({ ok: true, text: `${t(RESULT_KEY[r.result])}: ${src.name} → ${to.name}, ${formatMinutes(minutes)}, ${portalLabel(size).toLowerCase()}${bonusNote}` });
      setFrom(src);
      return true;
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { save, status, busy };
}

function SeenAgo({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useI18n();
  return (
    <label className="field seen">
      <span>{t('readTimer')}</span>
      <select value={value} onChange={(e) => onChange(+e.target.value)}>
        <option value={0}>{t('justNow')}</option>
        {[1, 2, 3, 5, 10].map((m) => <option key={m} value={m}>{t('minAgo', { m })}</option>)}
      </select>
    </label>
  );
}

export function Entry({ mode, from, setFrom }: Props) {
  return mode === 'form' ? <FormEntry from={from} setFrom={setFrom} /> : <LineEntry from={from} setFrom={setFrom} />;
}

/** Accepts 4:12, 4h12, 412, 45m, plus a bare number of minutes (e.g. 45) when it can't be h+mm. */
function parseTimeField(v: string): number | null {
  const t = parseTime(v.replace(/\s+/g, ''));
  if (t !== null) return t;
  const m = v.trim().match(/^(\d{1,2})\s+(\d{1,2})$/); // "4 12"
  if (m && +m[2] < 60) return +m[1] * 60 + +m[2];
  if (/^\d{1,2}$/.test(v.trim())) return +v.trim(); // "45" = 45 minutes
  return null;
}

export function SizeToggle({ value, onChange }: { value: PortalSize; onChange: (s: PortalSize) => void }) {
  const { t, portalLabel } = useI18n();
  return (
    <div className="seg size-seg" role="radiogroup" aria-label={t('portalType')}>
      {SIZES.map((s) => (
        <button
          type="button"
          role="radio"
          aria-checked={s === value}
          key={s}
          className={`${s === value ? 'on' : ''} ${s === 20 ? 'gold' : 'blue'}`}
          onClick={() => onChange(s)}
        >
          <b>{portalLabel(s)}</b>
          <small>{s}</small>
        </button>
      ))}
    </div>
  );
}

function FormEntry({ from, setFrom }: Omit<Props, 'mode'>) {
  const { t } = useI18n();
  const [to, setTo] = useState<Zone | null>(null);
  const [time, setTime] = useState('');
  const [size, setSize] = useState<PortalSize>(() => {
    try {
      const saved = Number(localStorage.getItem('rm.size'));
      return SIZES.includes(saved as PortalSize) ? (saved as PortalSize) : DEFAULT_SIZE;
    } catch { return DEFAULT_SIZE; }
  });
  const [seen, setSeen] = useState(0);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const { save, status, busy } = useSave(from, setFrom);
  useEffect(() => { try { localStorage.setItem('rm.size', String(size)); } catch { /* private mode */ } }, [size]);

  // Coming back from the game: put the cursor where the next thing gets typed.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (document.activeElement && document.activeElement !== document.body) return;
      (from ? (to ? timeRef : toRef) : fromRef).current?.focus();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [from, to]);

  const minutes = parseTimeField(time);
  const submit = async () => {
    if (!to || !minutes || minutes <= 0) return;
    if (await save(to, minutes, size, seen)) {
      setTo(null); setTime(''); setSeen(0);
      toRef.current?.focus();
    }
  };

  return (
    <form className="entry" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <ZonePicker ref={fromRef} label={t('from')} value={from} onChange={setFrom} placeholder={t('whereYouAre')} onPicked={() => toRef.current?.focus()} />
      <ZonePicker ref={toRef} label={t('to')} value={to} onChange={setTo} placeholder={t('typeLetters')} onPicked={() => timeRef.current?.focus()} />
      <div className="row">
        <label className="field"><span>{t('timeLeft')}</span>
          <input
            ref={timeRef}
            inputMode="numeric"
            autoComplete="off"
            value={time}
            onChange={(e) => setTime(e.target.value.replace(/[^0-9:hm ]/gi, ''))}
            placeholder="4:12"
            aria-describedby="time-hint"
          />
          <small id="time-hint" className={`hint ${time && minutes === null ? 'err' : ''}`}>
            {time ? (minutes !== null ? formatMinutes(minutes) : t('timeHintErr')) : '\u00a0'}
          </small>
        </label>
        <div className="field"><span>{t('portal')}</span>
          <SizeToggle value={size} onChange={setSize} />
        </div>
      </div>
      <SeenAgo value={seen} onChange={setSeen} />
      <button className="primary" disabled={busy || !to || !from || !minutes}>{t('savePortal')}</button>
      {status && <p className={status.ok ? 'ok' : 'err'}>{status.text}</p>}
    </form>
  );
}

function LineEntry({ from, setFrom }: Omit<Props, 'mode'>) {
  const { t, portalLabel } = useI18n();
  const [line, setLine] = useState('');
  const [seen, setSeen] = useState(0);
  const p = useMemo(() => parseLine(line), [line]);
  const { save, status, busy } = useSave(from, setFrom);
  const src = p.from ?? from;

  return (
    <form
      className="entry"
      onSubmit={async (e) => {
        e.preventDefault();
        if (p.error || !p.to || p.minutes === null) return;
        if (await save(p.to, p.minutes, p.size, seen, p.from)) { setLine(''); setSeen(0); }
      }}
    >
      <div className="from-line">{t('from')} {src ? <ZoneBadge zone={src} compact /> : <em>{t('lineFromEmpty')}</em>}</div>
      <label className="field">
        <span>{t('lineFieldLabel')}</span>
        <input
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="mono"
          value={line}
          onChange={(e) => setLine(e.target.value)}
          placeholder="qii nus 4:12"
        />
      </label>
      {line && (
        <div className="preview">
          {p.to ? <>→ <ZoneBadge zone={p.to} compact /></> : null}
          {p.minutes !== null && <span>{formatMinutes(p.minutes)}</span>}
          <span className={`size-tag ${p.size === 20 ? 'gold' : 'blue'}`}>{portalLabel(p.size)}</span>
          {p.toOptions.length > 1 && (
            <div className="alts">{t('lineAlso')} {p.toOptions.slice(1, 4).map((z) => z.name).join(', ')}</div>
          )}
          {p.error && <div className="err">{p.error}</div>}
        </div>
      )}
      <SeenAgo value={seen} onChange={setSeen} />
      <button className="primary" disabled={busy || !!p.error || !src}>{t('saveEnter')}</button>
      {status && <p className={status.ok ? 'ok' : 'err'}>{status.text}</p>}
    </form>
  );
}
