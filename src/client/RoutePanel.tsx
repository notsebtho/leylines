import { useEffect, useState } from 'react';
import type { Zone } from '../shared/zones';
import { findRoute, PORTAL_BINDS, type RouteStep } from '../shared/route';
import type { Connection } from '../shared/types';
import { formatMinutes } from '../shared/parse';
import { ZonePicker } from './ZonePicker';
import { ZoneBadge } from './ZoneBadge';
import { api } from './api';
import { useI18n } from './i18n';

interface Props {
  conns: Connection[];
  /** User's home zone (default origin unless the user changes From). */
  home: Zone | null;
  /** Set from elsewhere (a zone's "Route here"); `n` changes on each request. */
  target: { zone: Zone; n: number } | null;
  portalBind: string | null;
  onPortalBind: (id: string | null) => void;
  onRoute: (r: RouteStep[] | null) => void;
  onTakeRoute?: (r: RouteStep[]) => void;
  now: number;
}

export function RoutePanel({ conns, home, target, portalBind, onPortalBind, onRoute, onTakeRoute, now }: Props) {
  const { t } = useI18n();
  const [customFrom, setCustomFrom] = useState<Zone | null | undefined>(undefined);
  const from = customFrom !== undefined ? customFrom : home;
  const [to, setTo] = useState<Zone | null>(target?.zone ?? null);
  useEffect(() => {
    if (target) {
      setTo(target.zone);
      setCustomFrom(undefined);
    }
  }, [target]);
  const [avoid, setAvoid] = useState(true);
  const [route, setRoute] = useState<RouteStep[] | null>(null);
  const [taken, setTaken] = useState(false);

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
      <ZonePicker label={t('from')} value={from} onChange={(z) => setCustomFrom(z)} />
      <ZonePicker label={t('to')} value={to} onChange={setTo} placeholder={t('routeToPlaceholder')} />
      <label className="field">
        <span>{t('portalLock')}</span>
        <select value={portalBind ?? ''} onChange={(e) => onPortalBind(e.target.value || null)}>
          <option value="">{t('anyUnbound')}</option>
          {PORTAL_BINDS.map((p) => (
            <option key={p.portalId} value={p.portalId}>{p.name}</option>
          ))}
        </select>
      </label>
      <label className="check"><input type="checkbox" checked={avoid} onChange={(e) => setAvoid(e.target.checked)} /> {t('preferSafer')}</label>
      {from && to && !route && <p className="err">{t('noRouteFound')}</p>}
      {route && (
        <>
          <p className="muted">
            {t('routeSummary', {
              jumps: route.length - 1,
              eta: formatMinutes(route.at(-1)!.eta),
              portals: portals.length,
              portalWord: portals.length === 1 ? t('portalSingular') : t('portalPlural'),
            })}
          </p>
          <ol className="steps">
            {route.map((s, i) => (
              <li key={i}>
                <ZoneBadge zone={s.zone} compact />
                {s.via && <small> {t('viaPortalLeft', { left: formatMinutes((s.via.expiresAt - now) / 60_000) })}</small>}
                {s.staticPortal && <small className="brec-time"> {t('viaStaticBrec')}</small>}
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
              {taken ? t('routePinned') : t('takingRoute')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
