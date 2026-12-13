import { useEffect, useState } from 'react';
import type { Zone } from '../shared/zones';
import { findRoute, PORTAL_BINDS, type RouteStep } from '../shared/route';
import type { Connection } from '../shared/types';
import { formatMinutes } from '../shared/parse';
import { ZonePicker } from './ZonePicker';
import { ZoneBadge } from './ZoneBadge';
import { api } from './api';

interface Props {
  conns: Connection[];
  start: Zone | null;
  /** User's home zone (used as default From when clicking "Route here"). */
  home: Zone | null;
  /** Set from elsewhere (a zone's "Route here"); `n` changes on each request. */
  target: { zone: Zone; n: number } | null;
  portalBind: string | null;
  onPortalBind: (id: string | null) => void;
  onRoute: (r: RouteStep[] | null) => void;
  onTakeRoute?: (r: RouteStep[]) => void;
  now: number;
}

export function RoutePanel({ conns, start, home, target, portalBind, onPortalBind, onRoute, onTakeRoute, now }: Props) {
  const [from, setFrom] = useState<Zone | null>(target ? (home ?? start) : (start ?? home));
  const [to, setTo] = useState<Zone | null>(target?.zone ?? null);
  useEffect(() => {
    if (target) {
      setTo(target.zone);
      if (home) setFrom(home);
    }
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  const [avoid, setAvoid] = useState(true);
  const [route, setRoute] = useState<RouteStep[] | null>(null);
  const [taken, setTaken] = useState(false);
  useEffect(() => { if (!from && start) setFrom(start); }, [start]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const opts = avoid ? { now, portalBind } : { now, portalBind, redPenalty: 1, blackPenalty: 1 };
    const r = from && to ? findRoute(from.id, to.id, conns, opts) : null;
    setRoute(r);
    onRoute(r);
    setTaken(false);
  }, [from, to, conns, avoid, portalBind]); // eslint-disable-line react-hooks/exhaustive-deps

  const portals = route?.filter((s) => s.via || s.staticPortal) ?? [];
  return (
    <div className="entry">
      <ZonePicker label="From" value={from} onChange={setFrom} />
      <ZonePicker label="To" value={to} onChange={setTo} placeholder="Anywhere: cities, zones, Roads" />
      <label className="field">
        <span>Portal lock</span>
        <select value={portalBind ?? ''} onChange={(e) => onPortalBind(e.target.value || null)}>
          <option value="">Any (unbound)</option>
          {PORTAL_BINDS.map((p) => (
            <option key={p.portalId} value={p.portalId}>{p.name}</option>
          ))}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={avoid} onChange={(e) => setAvoid(e.target.checked)} /> Prefer safer zones</label>
      {from && to && !route && <p className="err">No route with the portals mapped right now.</p>}
      {route && (
        <>
          <p className="muted">{route.length - 1} jumps, about {formatMinutes(route.at(-1)!.eta)}, {portals.length} Roads portal{portals.length === 1 ? '' : 's'}</p>
          <ol className="steps">
            {route.map((s, i) => (
              <li key={i}>
                <ZoneBadge zone={s.zone} compact />
                {s.via && <small> via portal, {formatMinutes((s.via.expiresAt - now) / 60_000)} left</small>}
                {s.staticPortal && <small className="brec-time"> via static Brecilien portal</small>}
              </li>
            ))}
          </ol>
          {route.length > 1 && (
            <button className="secondary" disabled={taken}
              onClick={async () => {
                const mappedPortals = portals.filter((s) => s.via);
                if (mappedPortals.length > 0) await api.routeUsed(mappedPortals.map((s) => s.via!.id)).catch(() => {});
                onTakeRoute?.(route);
                setTaken(true);
              }}>
              {taken ? 'Route pinned on map' : "I'm taking this route"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
