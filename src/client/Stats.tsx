import { useCallback, useEffect, useState } from 'react';
import type { FlagReview, MemberStats } from '../shared/types';
import { zoneById } from '../shared/zones';
import { portalName } from '../shared/parse';
import { api } from './api';

function formatAgo(at: number): string {
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function Stats({ isAdmin, onFlagsChange }: { isAdmin: boolean; onFlagsChange?: (count: number) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<MemberStats[] | null>(null);
  const [flags, setFlags] = useState<FlagReview[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadStats = useCallback(() => {
    api.stats(days).then(setRows).catch(() => setRows([]));
  }, [days]);

  useEffect(() => {
    setRows(null);
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (!isAdmin) { setFlags([]); return; }
    api.flags()
      .then((list) => {
        setFlags(list);
        onFlagsChange?.(list.length);
      })
      .catch(() => {});
  }, [isAdmin, onFlagsChange]);

  const decide = async (id: number, decision: 'approve' | 'dismiss') => {
    setBusyId(id);
    try {
      await api.reviewFlag(id, decision);
      setFlags((prev) => {
        const next = prev.filter((f) => f.id !== id);
        onFlagsChange?.(next.length);
        return next;
      });
      loadStats();
    } catch { /* ignore */ }
    finally { setBusyId(null); }
  };

  return (
    <div className="stats">
      {isAdmin && flags.length > 0 && (
        <section className="flag-review">
          <h3>Flags to review ({flags.length})</h3>
          <p className="muted small">Wrong flags remove the portal from the map right away, but only affect accuracy once confirmed here.</p>
          <ul className="flag-list">
            {flags.map((f) => {
              const fromName = (f.from && zoneById.get(f.from)?.name) || f.from || 'Unknown';
              const toName = (f.to && zoneById.get(f.to)?.name) || f.to || 'Unknown';
              const busy = busyId === f.id;
              return (
                <li key={f.id} className="flag-item">
                  <div className="flag-conn">
                    <strong>{fromName} ↔ {toName}</strong>
                    {f.size && <span className="muted small"> · {portalName(f.size)}</span>}
                  </div>
                  <div className="muted small">
                    Mapped by <strong>{f.createdBy}</strong> · Flagged by {f.flaggedBy} · {formatAgo(f.flaggedAt)}
                  </div>
                  <div className="flag-acts">
                    <button className="ghost warn" disabled={busy} onClick={() => decide(f.id, 'approve')}>Confirm wrong</button>
                    <button className="ghost" disabled={busy} onClick={() => decide(f.id, 'dismiss')}>Dismiss</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div className="stats-head">
        <h2>Contributions</h2>
        <div className="seg">
          {[1, 7, 30, 90].map((d) => (
            <button key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d === 1 ? 'Today' : `${d}d`}</button>
          ))}
        </div>
      </div>
      {!rows ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">Nobody has mapped in this window yet.</p> : (
        <table>
          <thead>
            <tr><th>Member</th><th title="New portals mapped">Added</th>
              <th title="Fixed someone's timer or size">Fixed</th><th title="Times others routed through their portals">Used</th>
              <th title="Entries not confirmed wrong by an admin">Accuracy</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td>{r.user}</td><td>{r.added}</td><td>{r.corrected}</td><td>{r.usedInRoutes}</td>
                <td className={r.accuracy < 0.9 ? 'warn' : ''}>{Math.round(r.accuracy * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
