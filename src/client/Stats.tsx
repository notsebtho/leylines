import { useEffect, useState } from 'react';
import type { MemberStats } from '../shared/types';
import { api } from './api';

export function Stats() {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<MemberStats[] | null>(null);
  useEffect(() => { setRows(null); api.stats(days).then(setRows).catch(() => setRows([])); }, [days]);

  return (
    <div className="stats">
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
            <tr><th>Member</th><th title="New portals mapped">Added</th><th title="Re-checked a timer in game">Verified</th>
              <th title="Fixed someone's timer or size">Fixed</th><th title="Times others routed through their portals">Used</th>
              <th title="Entries not later flagged wrong">Accuracy</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.user}>
                <td>{r.user}</td><td>{r.added}</td><td>{r.verified}</td><td>{r.corrected}</td><td>{r.usedInRoutes}</td>
                <td className={r.accuracy < 0.9 ? 'warn' : ''}>{Math.round(r.accuracy * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
