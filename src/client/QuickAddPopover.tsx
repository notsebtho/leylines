import { useEffect, useRef, useState } from 'react';
import type { Zone } from '../shared/zones';
import { DEFAULT_SIZE, SIZES, formatMinutes, formatSilver, parseTime, type PortalSize } from '../shared/parse';
import { api } from './api';
import { SizeToggle } from './Entry';
import { ZonePicker } from './ZonePicker';
import { useI18n } from './i18n';

function parseTimeField(v: string): number | null {
  const t = parseTime(v.replace(/\s+/g, ''));
  if (t !== null) return t;
  const m = v.trim().match(/^(\d{1,2})\s+(\d{1,2})$/);
  if (m && +m[2] < 60) return +m[1] * 60 + +m[2];
  if (/^\d{1,2}$/.test(v.trim())) return +v.trim();
  return null;
}

const RESULT_KEY = {
  added: 'resAdded',
  unchanged: 'resUnchanged',
  corrected: 'resCorrected',
} as const;

interface Props {
  initialFrom: Zone | null;
  x: number;
  y: number;
  bounds: { w: number; h: number };
  onSaved?: (from: Zone) => void;
  onClose: () => void;
}

export function QuickAddPopover({ initialFrom, x, y, bounds, onSaved, onClose }: Props) {
  const { t, portalLabel } = useI18n();
  const [from, setFrom] = useState<Zone | null>(initialFrom);
  const [to, setTo] = useState<Zone | null>(null);
  const [time, setTime] = useState('');
  const [size, setSize] = useState<PortalSize>(() => {
    try {
      const saved = Number(localStorage.getItem('rm.size'));
      return SIZES.includes(saved as PortalSize) ? (saved as PortalSize) : DEFAULT_SIZE;
    } catch { return DEFAULT_SIZE; }
  });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try { localStorage.setItem('rm.size', String(size)); } catch { /* ignore */ }
  }, [size]);

  useEffect(() => {
    (initialFrom ? toRef : fromRef).current?.focus();
  }, [initialFrom]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e: PointerEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [onClose]);

  const minutes = parseTimeField(time);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!from || !to || !minutes || minutes <= 0 || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const r = await api.add({ from: from.id, to: to.id, size, minutesLeft: minutes, seenMinutesAgo: 0 });
      const bonusNote = r.silverEarned && r.silverEarned > 0
        ? ` · +${formatSilver(r.silverEarned)} ${t('silverWord')}${r.royalBonus ? ` (${t('royalBonusTag')})` : ''}`
        : '';
      setStatus({
        ok: true,
        text: `${t(RESULT_KEY[r.result])}: ${from.name} → ${to.name}, ${formatMinutes(minutes)}, ${portalLabel(size).toLowerCase()}${bonusNote}`,
      });
      onSaved?.(from);
      setTo(null);
      setTime('');
      toRef.current?.focus();
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const popW = Math.min(316, Math.max(250, bounds.w - 24));
  const popH = 340;
  const left = Math.max(12, Math.min(bounds.w - popW - 12, x));
  const top = Math.max(48, Math.min(bounds.h - popH - 12, y));

  return (
    <div
      ref={popRef}
      className="quick-add-pop"
      style={{ left, top, width: popW }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="quick-add-head">
        <strong>{t('quickAddTitle')}</strong>
        <button type="button" className="ghost" onClick={onClose} aria-label={t('closeWord')}>✕</button>
      </div>
      <form className="entry" onSubmit={submit}>
        <ZonePicker ref={fromRef} label={t('from')} value={from} onChange={setFrom} placeholder={t('whereYouAre')} onPicked={() => toRef.current?.focus()} />
        <ZonePicker ref={toRef} label={t('to')} value={to} onChange={setTo} placeholder={t('typeLetters')} onPicked={() => timeRef.current?.focus()} />
        <div className="row">
          <label className="field">
            <span>{t('timeLeft')}</span>
            <input
              ref={timeRef}
              inputMode="numeric"
              autoComplete="off"
              value={time}
              onChange={(e) => setTime(e.target.value.replace(/[^0-9:hm ]/gi, ''))}
              placeholder="4:12"
            />
            <small className={`hint ${time && minutes === null ? 'err' : ''}`}>
              {time ? (minutes !== null ? formatMinutes(minutes) : t('timeHintErr')) : '\u00a0'}
            </small>
          </label>
          <div className="field">
            <span>{t('portal')}</span>
            <SizeToggle value={size} onChange={setSize} />
          </div>
        </div>
        <button className="primary" type="submit" disabled={busy || !from || !to || !minutes}>{t('savePortal')}</button>
        {status && <p className={`small ${status.ok ? 'ok' : 'err'}`} style={{ margin: 0 }}>{status.text}</p>}
      </form>
    </div>
  );
}
