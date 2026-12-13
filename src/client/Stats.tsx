import { useCallback, useEffect, useRef, useState } from 'react';
import type { FlagReview, MemberStats, RewardsStatus, SilverAuditEntry, SilverMemberBalance } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatAgo, formatSilver, parseSilverInput, portalName } from '../shared/parse';
import { api } from './api';

type AdjustAction = 'payout' | 'add' | 'deduct';

export function Stats({ isAdmin, onFlagsChange }: { isAdmin: boolean; onFlagsChange?: (count: number) => void }) {
  const [days, setDays] = useState(7);
  const [rows, setRows] = useState<MemberStats[] | null>(null);
  const [rewards, setRewards] = useState<RewardsStatus | null>(null);
  const [flags, setFlags] = useState<FlagReview[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Admin silver adjustment & audit trail state
  const [members, setMembers] = useState<SilverMemberBalance[]>([]);
  const [audit, setAudit] = useState<SilverAuditEntry[]>([]);
  const [adjUserId, setAdjUserId] = useState('');
  const [adjAction, setAdjAction] = useState<AdjustAction>('payout');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);
  const [adjStatus, setAdjStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const adminRef = useRef<HTMLElement>(null);

  const loadAdminSilver = useCallback(() => {
    if (!isAdmin) return;
    api.silverAudit({ limit: 40 })
      .then(({ entries, members: list }) => {
        setAudit(entries);
        setMembers(list);
        setAdjUserId((cur) => (cur && list.some((m) => m.userId === cur) ? cur : list[0]?.userId ?? ''));
      })
      .catch(() => {});
  }, [isAdmin]);

  const loadStats = useCallback(() => {
    api.stats(days).then(setRows).catch(() => setRows([]));
    api.rewards().then(setRewards).catch(() => {});
    loadAdminSilver();
  }, [days, loadAdminSilver]);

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

  const selectForAdjust = (r: MemberStats) => {
    setAdjUserId(r.userId);
    setAdjAction(r.silverBalance > 0 ? 'payout' : 'add');
    setAdjAmount(r.silverBalance > 0 ? String(r.silverBalance) : '');
    setAdjNote('');
    setAdjStatus(null);
    adminRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const selectedMember = members.find((m) => m.userId === adjUserId) ?? null;
  const parsedAmount = parseSilverInput(adjAmount);
  const signedDelta = parsedAmount === null ? null : adjAction === 'add' ? parsedAmount : -parsedAmount;
  const previewBalance = selectedMember && signedDelta !== null ? selectedMember.balance + signedDelta : null;
  const canSubmitAdjust = Boolean(
    !adjBusy &&
    selectedMember &&
    signedDelta !== null &&
    previewBalance !== null &&
    previewBalance >= 0 &&
    (adjAction === 'payout' || adjNote.trim().length > 0),
  );

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMember || signedDelta === null || !canSubmitAdjust) return;
    setAdjBusy(true);
    setAdjStatus(null);
    try {
      const kind = adjAction === 'payout' ? 'payout' : 'adjustment';
      const res = await api.adjustSilver({
        userId: selectedMember.userId,
        amount: signedDelta,
        kind,
        note: adjNote.trim() || undefined,
      });
      setAdjAmount('');
      setAdjNote('');
      setAdjStatus({
        ok: true,
        text: `${selectedMember.user}: ${signedDelta > 0 ? '+' : ''}${formatSilver(signedDelta)} (balance now ${formatSilver(res.balance)})`,
      });
      loadStats();
    } catch (err) {
      setAdjStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAdjBusy(false);
    }
  };

  const hoName = (rewards && zoneById.get(rewards.hoZoneId)?.name) || 'Sectun-Qinsom';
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
                {formatSilver(rewards.myBalance)} <span>{rewards.myBalance < 0 ? 'silver owed back (a paid entry was flagged wrong)' : 'silver'}</span>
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
                  <span className={r.silverBalance > 0 ? 'silver-amt' : r.silverBalance < 0 ? 'warn-time' : 'muted'}>{formatSilver(r.silverBalance)}</span>
                  {isAdmin && (
                    <button
                      type="button"
                      className="ghost pay-btn"
                      onClick={() => selectForAdjust(r)}
                      title={`Pay out or adjust ${r.user}'s silver balance`}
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

      {isAdmin && (
        <section ref={adminRef} className="admin-silver">
          <h3>Admin · Adjust silver</h3>
          {members.length === 0 ? (
            <p className="muted small">No members on this map yet.</p>
          ) : (
            <form className="admin-silver-form" onSubmit={submitAdjust}>
              <label className="field">
                <span>Member</span>
                <select value={adjUserId} onChange={(e) => { setAdjUserId(e.target.value); setAdjStatus(null); }}>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.user} ({formatSilver(m.balance)})
                    </option>
                  ))}
                </select>
              </label>
              <div className="seg admin-adj-seg">
                <button type="button" className={adjAction === 'payout' ? 'on' : ''} onClick={() => setAdjAction('payout')}>Payout (-)</button>
                <button type="button" className={adjAction === 'add' ? 'on' : ''} onClick={() => setAdjAction('add')}>Add (+)</button>
                <button type="button" className={adjAction === 'deduct' ? 'on' : ''} onClick={() => setAdjAction('deduct')}>Deduct (-)</button>
              </div>
              <div className="admin-amt-row">
                <input
                  value={adjAmount}
                  onChange={(e) => { setAdjAmount(e.target.value); setAdjStatus(null); }}
                  placeholder="Amount (e.g. 250k, 1.5m)"
                  aria-label="Silver amount"
                />
                {adjAction !== 'add' && selectedMember && selectedMember.balance > 0 && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => { setAdjAmount(String(selectedMember.balance)); setAdjStatus(null); }}
                    title={`Fill full balance (${selectedMember.balance.toLocaleString()})`}
                  >
                    Full ({formatSilver(selectedMember.balance)})
                  </button>
                )}
              </div>
              <input
                value={adjNote}
                maxLength={200}
                onChange={(e) => { setAdjNote(e.target.value); setAdjStatus(null); }}
                placeholder={adjAction === 'payout' ? 'Note (optional, default: In-game payout)' : 'Reason (required for audit trail)'}
                aria-label="Reason or note"
              />
              {selectedMember && previewBalance !== null && (
                <div className={`small ${previewBalance < 0 ? 'err' : 'muted'}`}>
                  {previewBalance < 0
                    ? `Exceeds current balance (${selectedMember.balance.toLocaleString()} silver)`
                    : `${selectedMember.user}: ${formatSilver(selectedMember.balance)} → ${formatSilver(previewBalance)} (${signedDelta! > 0 ? '+' : ''}${formatSilver(signedDelta!)})`}
                </div>
              )}
              <button className="secondary" type="submit" disabled={!canSubmitAdjust}>
                {adjBusy ? 'Saving…' : adjAction === 'payout' ? 'Record payout' : adjAction === 'add' ? 'Add silver' : 'Deduct silver'}
              </button>
              {adjStatus && <div className={`small ${adjStatus.ok ? 'ok' : 'err'}`}>{adjStatus.text}</div>}
            </form>
          )}

          <div className="audit-wrap">
            <h4>Audit trail</h4>
            {audit.length === 0 ? (
              <p className="muted small">No payouts or adjustments recorded yet.</p>
            ) : (
              <ul className="audit-list">
                {audit.map((a) => (
                  <li key={a.id} className="audit-item">
                    <div className="audit-head">
                      <span className={`audit-amt ${a.amount > 0 ? 'ok' : 'warn'}`}>
                        {a.amount > 0 ? '+' : ''}{formatSilver(a.amount)}
                      </span>
                      <strong>{a.user}</strong>
                      <span className="audit-tag">{a.kind === 'payout' ? 'Payout' : 'Adjust'}</span>
                    </div>
                    {a.note && <div className="audit-note">{a.note}</div>}
                    <div className="muted small">
                      by {a.actor} · <time title={new Date(a.createdAt).toLocaleString()}>{formatAgo(a.createdAt)}</time>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
