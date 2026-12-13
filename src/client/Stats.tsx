import { useCallback, useEffect, useState } from 'react';
import type { FlagReview, MemberStats, RewardsStatus } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatAgo, formatSilver, portalName } from '../shared/parse';
import { api } from './api';

export function Stats({ isAdmin, onFlagsChange }: { isAdmin: boolean; onFlagsChange?: (count: number) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<MemberStats[] | null>(null);
  const [rewards, setRewards] = useState<RewardsStatus | null>(null);
  const [flags, setFlags] = useState<FlagReview[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [payingUserId, setPayingUserId] = useState<string | null>(null);

  const loadStats = useCallback(() => {
    api.stats(days).then(setRows).catch(() => setRows([]));
    api.rewards().then(setRewards).catch(() => {});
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

  const payMember = async (r: MemberStats) => {
    if (r.silverBalance <= 0) return;
    if (!window.confirm(`Mark ${r.silverBalance.toLocaleString()} silver as paid to ${r.user}?`)) return;
    setPayingUserId(r.userId);
    try {
      await api.payout(r.userId);
      loadStats();
    } catch { /* ignore */ }
    finally { setPayingUserId(null); }
  };

  const hoName = (rewards && zoneById.get(rewards.hoZoneId)?.name) || 'HO';
  const capPct = rewards ? Math.min(100, Math.round((rewards.myTodayConnectionSilver / Math.max(1, rewards.dailyCap)) * 100)) : 0;

  return (
    <div className="stats">
      {isAdmin && flags.length > 0 && (
        <section className="flag-review">
          <h3>Flags to review ({flags.length})</h3>
          <p className="muted small">Wrong flags remove the portal from the map right away, but only affect accuracy & silver once confirmed here.</p>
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
      {rewards && (
        <section className="rewards-card">
          <div className="rewards-top">
            <div>
              <div className="muted small">Your silver balance</div>
              <div className="rewards-bal" title={`${rewards.myBalance.toLocaleString()} silver`}>
                {formatSilver(rewards.myBalance)} <span>silver</span>
              </div>
            </div>
            <span className="utc-pill" title="Daily limits and Royal bonus reset at 00:00 UTC">UTC {rewards.dayUtc}</span>
          </div>
          <div className="rewards-prog">
            <div className="rewards-prog-head small">
              <span>{hoName} connections today ({formatSilver(rewards.connectionReward)}/ea)</span>
              <b>{formatSilver(rewards.myTodayConnectionSilver)} / {formatSilver(rewards.dailyCap)}</b>
            </div>
            <div className="rewards-bar" role="progressbar" aria-valuenow={capPct} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${capPct}%` }} />
            </div>
          </div>
          <div className={`rewards-royal small ${rewards.royalClaimedBy ? 'claimed' : 'open'}`}>
            {rewards.royalClaimedBy ? (
              <>
                <b>Daily Royal ({formatSilver(rewards.royalBonus)}):</b> Claimed by <strong>{rewards.royalClaimedBy.user}</strong>
                {rewards.royalClaimedBy.zoneName && <> ({rewards.royalClaimedBy.zoneName})</>}
              </>
            ) : (
              <>
                <b>Daily Royal ({formatSilver(rewards.royalBonus)}):</b> Open — first to link {hoName} to the royal continent wins!
              </>
            )}
          </div>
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
        <table className="stats-table">
          <thead>
            <tr>
              <th>Member</th>
              <th title="New portals mapped">Add</th>
              <th title="Fixed someone's timer or size">Fix</th>
              <th title="Times others routed through their portals">Use</th>
              <th title="Entries not confirmed wrong by an admin">Acc</th>
              <th title={`Current unpaid silver balance (10k/ea connected to ${hoName}, up to 250k/UTC day + 500k daily Royal)`}>Silver</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td className="stats-user">{r.user}</td>
                <td>{r.added}</td>
                <td>{r.corrected}</td>
                <td>{r.usedInRoutes}</td>
                <td className={r.accuracy < 0.9 ? 'warn' : ''}>{Math.round(r.accuracy * 100)}%</td>
                <td
                  className="silver-cell"
                  title={`Balance: ${r.silverBalance.toLocaleString()} silver · Earned in window: ${r.silverEarned.toLocaleString()}${r.royalBonuses > 0 ? ` (${r.royalBonuses}× Royal bonus)` : ''}`}
                >
                  <span className={r.silverBalance > 0 ? 'silver-amt' : 'muted'}>{formatSilver(r.silverBalance)}</span>
                  {isAdmin && r.silverBalance > 0 && (
                    <button
                      type="button"
                      className="ghost pay-btn"
                      disabled={payingUserId === r.userId}
                      onClick={() => payMember(r)}
                      title={`Mark ${r.silverBalance.toLocaleString()} silver as paid`}
                    >
                      Pay
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
