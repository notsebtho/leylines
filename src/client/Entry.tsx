import { useEffect, useMemo, useRef, useState } from 'react';
import { formatZoneDisplay, type Zone } from '../shared/zones';
import { DEFAULT_SIZE, SIZES, formatMinutes, parseLine, type PortalSize } from '../shared/parse';
import { api } from './api';
import { ZonePicker } from './ZonePicker';
import { ZoneBadge } from './ZoneBadge';

export type EntryMode = 'form' | 'line';

interface Props {
  mode: EntryMode;
  from: Zone | null;
  setFrom: (z: Zone | null) => void;
}

const RESULT_TEXT = {
  added: 'Added',
  unchanged: 'Already mapped',
  corrected: 'Updated',
};

/** Shared save + chain: after saving, the destination becomes the next From. */
function useSave(from: Zone | null, setFrom: (z: Zone) => void) {
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (to: Zone, minutes: number, size: PortalSize, seenAgo: number, fromOverride?: Zone) => {
    const src = fromOverride ?? from;
    if (!src) { setStatus({ ok: false, text: 'Pick where you are (From) first' }); return false; }
    setBusy(true);
    try {
      const r = await api.add({ from: src.id, to: to.id, size, minutesLeft: minutes, seenMinutesAgo: seenAgo });
      setStatus({ ok: true, text: `${RESULT_TEXT[r.result]}: ${formatZoneDisplay(src)} → ${formatZoneDisplay(to)}, ${formatMinutes(minutes)}, size ${size}` });
      setFrom(to);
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
  return (
    <label className="field seen">
      <span>Read the timer</span>
      <select value={value} onChange={(e) => onChange(+e.target.value)}>
        <option value={0}>just now</option>
        {[1, 2, 3, 5, 10].map((m) => <option key={m} value={m}>{m} min ago</option>)}
      </select>
    </label>
  );
}

export function Entry({ mode, from, setFrom }: Props) {
  return mode === 'form' ? <FormEntry from={from} setFrom={setFrom} /> : <LineEntry from={from} setFrom={setFrom} />;
}

function FormEntry({ from, setFrom }: Omit<Props, 'mode'>) {
  const [to, setTo] = useState<Zone | null>(null);
  const [h, setH] = useState('');
  const [m, setM] = useState('');
  const [size, setSize] = useState<PortalSize>(() => {
    try {
      const saved = Number(localStorage.getItem('rm.size'));
      return SIZES.includes(saved as PortalSize) ? (saved as PortalSize) : DEFAULT_SIZE;
    } catch { return DEFAULT_SIZE; }
  });
  const [seen, setSeen] = useState(0);
  const toRef = useRef<HTMLInputElement>(null);
  const hRef = useRef<HTMLInputElement>(null);
  const { save, status, busy } = useSave(from, setFrom);
  useEffect(() => { try { localStorage.setItem('rm.size', String(size)); } catch { /* private mode */ } }, [size]);

  const minutes = (Number(h) || 0) * 60 + (Number(m) || 0);
  const submit = async () => {
    if (!to || minutes <= 0) return;
    if (await save(to, minutes, size, seen)) {
      setTo(null); setH(''); setM(''); setSeen(0);
      toRef.current?.focus();
    }
  };

  return (
    <form className="entry" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <ZonePicker label="From" value={from} onChange={setFrom} placeholder="Where you are" onPicked={() => toRef.current?.focus()} />
      <ZonePicker ref={toRef} label="To" value={to} onChange={setTo} placeholder="Zone name or code (e.g. RR-225)" onPicked={() => hRef.current?.focus()} />
      <div className="row">
        <label className="field"><span>Hours</span>
          <input ref={hRef} inputMode="numeric" value={h} maxLength={2} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} placeholder="4" />
        </label>
        <label className="field"><span>Minutes</span>
          <input inputMode="numeric" value={m} maxLength={2} onChange={(e) => setM(e.target.value.replace(/\D/g, ''))} placeholder="12" />
        </label>
      </div>
      <div className="field"><span>Size</span>
        <div className="seg">
          {SIZES.map((s) => (
            <button type="button" key={s} className={s === size ? 'on' : ''} onClick={() => setSize(s)}>{s}</button>
          ))}
        </div>
      </div>
      <SeenAgo value={seen} onChange={setSeen} />
      <button className="primary" disabled={busy || !to || !from || minutes <= 0}>Save</button>
      {status && <p className={status.ok ? 'ok' : 'err'}>{status.text}</p>}
    </form>
  );
}

function LineEntry({ from, setFrom }: Omit<Props, 'mode'>) {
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
      <div className="from-line">From {src ? <ZoneBadge zone={src} compact /> : <em>type "zone &gt;" first, or pick on the map</em>}</div>
      <label className="field">
        <span>Zone, time left, size (7 if left out)</span>
        <input
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="mono"
          value={line}
          onChange={(e) => setLine(e.target.value)}
          placeholder="qii nus 4:12 or RR-225 4:12"
        />
      </label>
      {line && (
        <div className="preview">
          {p.to ? <>→ <ZoneBadge zone={p.to} compact /></> : null}
          {p.minutes !== null && <span>{formatMinutes(p.minutes)}</span>}
          <span>size {p.size}</span>
          {p.toOptions.length > 1 && (
            <div className="alts">also: {p.toOptions.slice(1, 4).map((z) => formatZoneDisplay(z)).join(', ')}</div>
          )}
          {p.error && <div className="err">{p.error}</div>}
        </div>
      )}
      <SeenAgo value={seen} onChange={setSeen} />
      <button className="primary" disabled={busy || !!p.error || !src}>Save (Enter)</button>
      {status && <p className={status.ok ? 'ok' : 'err'}>{status.text}</p>}
    </form>
  );
}
