import { useCallback, useEffect, useState } from 'react';
import type { FlagReview, SilverAuditEntry, SilverMemberBalance } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatAgo, formatSilver, parseSilverInput, portalName } from '../shared/parse';
import { api } from './api';

type AdjustAction = 'payout' | 'add' | 'deduct';

interface Props {
  initialMemberId?: string | null;
  onFlagsChange?: (count: number) => void;
}

export function AdminPanel({ initialMemberId, onFlagsChange }: Props) {
  const [flags, setFlags] = useState<FlagReview[] | null>(null);
  const [busyFlagId, setBusyFlagId] = useState<number | null>(null);

  const [members, setMembers] = useState<SilverMemberBalance[]>([]);
  const [audit, setAudit] = useState<SilverAuditEntry[]>([]);
  const [adjUserId, setAdjUserId] = useState(initialMemberId ?? '');
  const [adjAction, setAdjAction] = useState<AdjustAction>('payout');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjBusy, setAdjBusy] = useState(false);
  const [adjStatus, setAdjStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const loadFlags = useCallback(() => {
    api.flags()
      .then((list) => {
        setFlags(list);
        onFlagsChange?.(list.length);
      })
      .catch(() => setFlags([]));
  }, [onFlagsChange]);

  const loadSilver = useCallback(() => {
    api.silverAudit({ limit: 50 })
      .then(({ entries, members: list }) => {
        setAudit(entries);
        setMembers(list);
        setAdjUserId((cur) => {
          if (cur && list.some((m) => m.userId === cur)) return cur;
          if (initialMemberId && list.some((m) => m.userId === initialMemberId)) return initialMemberId;
          return list[0]?.userId ?? '';
        });
      })
      .catch(() => {});
  }, [initialMemberId]);

  useEffect(() => {
    loadFlags();
    loadSilver();
  }, [loadFlags, loadSilver]);

  useEffect(() => {
    if (!initialMemberId) return;
    setAdjUserId(initialMemberId);
    const m = members.find((x) => x.userId === initialMemberId);
    if (m) {
      setAdjAction(m.balance > 0 ? 'payout' : 'add');
      setAdjAmount(m.balance > 0 ? String(m.balance) : '');
    }
    setAdjNote('');
    setAdjStatus(null);
  }, [initialMemberId]); // eslint-disable-line react-hooks/exhaustive-deps

  const decideFlag = async (id: number, decision: 'approve' | 'dismiss') => {
    setBusyFlagId(id);
    try {
      await api.reviewFlag(id, decision);
      setFlags((prev) => {
        const next = (prev ?? []).filter((f) => f.id !== id);
        onFlagsChange?.(next.length);
        return next;
      });
      loadSilver();
    } catch { /* ignore */ }
    finally { setBusyFlagId(null); }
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
      loadSilver();
    } catch (err) {
      setAdjStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAdjBusy(false);
    }
  };

  return (
    <div className="admin-panel">
      <section className={`flag-review ${flags && flags.length > 0 ? 'has-flags' : 'empty'}`}>
        <h3>Flags to review{flags && flags.length > 0 ? ` (${flags.length})` : ''}</h3>
        {!flags ? (
          <p className="muted small">Loading…</p>
        ) : flags.length === 0 ? (
          <p className="muted small">No pending wrong-entry flags.</p>
        ) : (
          <>
            <p className="muted small">Wrong flags remove the portal from the map right away, but only affect accuracy &amp; silver once confirmed here.</p>
            <ul className="flag-list">
              {flags.map((f) => {
                const fromName = (f.from && zoneById.get(f.from)?.name) || f.from || 'Unknown';
                const toName = (f.to && zoneById.get(f.to)?.name) || f.to || 'Unknown';
                const busy = busyFlagId === f.id;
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
                      <button className="ghost warn" disabled={busy} onClick={() => decideFlag(f.id, 'approve')}>Confirm wrong</button>
                      <button className="ghost" disabled={busy} onClick={() => decideFlag(f.id, 'dismiss')}>Dismiss</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <section className="admin-silver">
        <h3>Adjust silver</h3>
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
    </div>
  );
}
