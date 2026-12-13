import { useCallback, useEffect, useState } from 'react';
import type { MemberStats, RewardsStatus } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatSilver } from '../shared/parse';
import { api } from './api';

export function Stats({ isAdmin, onAdjustMember }: { isAdmin: boolean; onAdjustMember?: (userId: string) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<MemberStats[] | null>(null);
  const [rewards, setRewards] = useState<RewardsStatus | null>(null);

  const loadStats = useCallback(() => {
    api.stats(days).then(setRows).catch(() => setRows([]));
    api.rewards().then(setRewards).catch(() => {});
  }, [days]);

  useEffect(() => {
    setRows(null);
    loadStats();
  }, [loadStats]);

  const hoName = (rewards && zoneById.get(rewards.hoZoneId)?.name) || 'Sectun-Qinsom';
  const capPct = rewards ? Math.min(100, Math.round((rewards.myTodayConnectionSilver / Math.max(1, rewards.dailyCap)) * 100)) : 0;

  return (
    <div className="stats">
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
                  {isAdmin && onAdjustMember && (
                    <button
                      type="button"
                      className="ghost pay-btn"
                      onClick={() => onAdjustMember(r.userId)}
                      title={`Adjust ${r.user}'s silver in Admin tab`}
                    >
                      ±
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
