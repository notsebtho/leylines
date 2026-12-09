import { useMemo, useState } from 'react';
import { formatZoneDisplay, zoneById, type Zone } from '../shared/zones';
import type { Connection } from '../shared/types';
import { formatExactRemaining, WARN_MINUTES } from './edgeStyle';
import { ZoneName } from './ZoneName';

interface Props {
  conns: Connection[];
  now: number;
  hoveredConnId: number | null;
  onHoverConn: (id: number | null) => void;
  onPickConn: (c: Connection, targetZone: Zone) => void;
}

/**
 * Collapsible side list sorted by soonest expiry.
 * Hovering a row highlights that connection in both Panel A and Panel B.
 */
export function ExpiryList({ conns, now, hoveredConnId, onHoverConn, onPickConn }: Props) {
  const [open, setOpen] = useState(false);

  const sorted = useMemo(
    () => [...conns].sort((a, b) => a.expiresAt - b.expiresAt),
    [conns],
  );
  const soonCount = useMemo(
    () => sorted.filter((c) => c.expiresAt > now && (c.expiresAt - now) / 60_000 < WARN_MINUTES).length,
    [sorted, now],
  );

  return (
    <div className={`expiry-drawer ${open ? 'open' : ''}`}>
      <button className="expiry-toggle" onClick={() => setOpen((o) => !o)}>
        <span>Timers ({sorted.length})</span>
        {soonCount > 0 && <span className="soon-pill">{soonCount} &lt;2h</span>}
        <span className="chev">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <ul className="expiry-rows">
          {sorted.length === 0 ? (
            <li className="muted small">No active portals.</li>
          ) : (
            sorted.map((c) => {
              const a = zoneById.get(c.from);
              const b = zoneById.get(c.to);
              const left = (c.expiresAt - now) / 60_000;
              const isGhost = left <= 0;
              const isWarn = left > 0 && left < WARN_MINUTES;
              return (
                <li
                  key={c.id}
                  className={`expiry-row ${c.id === hoveredConnId ? 'hi' : ''} ${isGhost ? 'ghost' : ''}`}
                  onMouseEnter={() => onHoverConn(c.id)}
                  onMouseLeave={() => onHoverConn(null)}
                  onClick={() => {
                    const target = (b?.kind === 'road' ? b : a) ?? a ?? b;
                    if (target) onPickConn(c, target);
                  }}
                >
                  <i className={`dot-sz ${c.size === 20 ? 's20' : 's7'}`} />
                  <span className="expiry-names" title={`${a ? formatZoneDisplay(a) : c.from} → ${b ? formatZoneDisplay(b) : c.to}`}>
                    {a ? <ZoneName zone={a} /> : c.from} → {b ? <ZoneName zone={b} /> : c.to}
                  </span>
                  <b className={isWarn ? 'warn-time' : isGhost ? 'muted' : ''}>
                    {formatExactRemaining(left)}
                  </b>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
