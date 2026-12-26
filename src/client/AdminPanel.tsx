import { useCallback, useEffect, useState } from 'react';
import type { FlagReview, SilverAuditEntry, SilverMemberBalance } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatSilver, parseSilverInput } from '../shared/parse';
import type { RewardSettings } from '../shared/rewards';
import { api } from './api';
import { MapHomeForm } from './MapHomeForm';
import { RewardSettingsForm } from './RewardSettingsForm';
import { useI18n } from './i18n';

type AdjustAction = 'payout' | 'add' | 'deduct';

interface Props {
  /** Without this, the panel only reviews flags and shows the silver audit trail. */
  canManage: boolean;
  initialMemberId?: string | null;
  onFlagsChange?: (count: number) => void;
  mapHome: string | null;
  onMapHomeChange: (home: string | null) => void;
}

export function AdminPanel({ canManage, initialMemberId, onFlagsChange, mapHome, onMapHomeChange }: Props) {
  const { t, portalLabel, formatAgo } = useI18n();
  const [flags, setFlags] = useState<FlagReview[] | null>(null);
  const [busyFlagId, setBusyFlagId] = useState<number | null>(null);

  const [rewards, setRewards] = useState<RewardSettings | null>(null);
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
    api.rewards().then((r) => setRewards(r.settings)).catch(() => {});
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
        text: `${selectedMember.user}: ${signedDelta > 0 ? '+' : ''}${formatSilver(signedDelta)} (${t('balanceNow', { bal: formatSilver(res.balance) })})`,
      });
      loadSilver();
    } catch (err) {
      setAdjStatus({ ok: false, text: (err as Error).message });
    } finally {
      setAdjBusy(false);
    }
  };

  // With rewards off, keep the payout tools only while someone still has a balance or there is history to show
  const showSilver = rewards?.enabled !== false || audit.length > 0 || members.some((m) => m.balance !== 0);

  return (
    <div className="admin-panel">
      <section className={`flag-review ${flags && flags.length > 0 ? 'has-flags' : 'empty'}`}>
        <h3>{t('flagsToReview')}{flags && flags.length > 0 ? ` (${flags.length})` : ''}</h3>
        {!flags ? (
          <p className="muted small">{t('loading')}</p>
        ) : flags.length === 0 ? (
          <p className="muted small">{t('noPendingFlags')}</p>
        ) : (
          <>
            <p className="muted small">{t('flagsHelp')}</p>
            <ul className="flag-list">
              {flags.map((f) => {
                const fromName = (f.from && zoneById.get(f.from)?.name) || f.from || t('unknown');
                const toName = (f.to && zoneById.get(f.to)?.name) || f.to || t('unknown');
                const busy = busyFlagId === f.id;
                return (
                  <li key={f.id} className="flag-item">
                    <div className="flag-conn">
                      <strong>{fromName} ↔ {toName}</strong>
                      {f.size && <span className="muted small"> · {portalLabel(f.size)}</span>}
                    </div>
                    <div className="muted small">
                      {t('mappedBy')} <strong>{f.createdBy}</strong> · {t('flaggedBy')} {f.flaggedBy} · {formatAgo(f.flaggedAt)}
                    </div>
                    <div className="flag-acts">
                      <button className="ghost warn" disabled={busy} onClick={() => decideFlag(f.id, 'approve')}>{t('confirmWrong')}</button>
                      <button className="ghost" disabled={busy} onClick={() => decideFlag(f.id, 'dismiss')}>{t('dismiss')}</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {canManage && <MapHomeForm home={mapHome} onSaved={onMapHomeChange} />}

      {canManage && rewards && <RewardSettingsForm settings={rewards} home={mapHome} onSaved={setRewards} />}

      {showSilver && <section className="admin-silver">
        {canManage && <h3>{t('adjustSilver')}</h3>}
        {canManage && (members.length === 0 ? (
          <p className="muted small">{t('noMembersYet')}</p>
        ) : (
          <form className="admin-silver-form" onSubmit={submitAdjust}>
            <label className="field">
              <span>{t('member')}</span>
              <select value={adjUserId} onChange={(e) => { setAdjUserId(e.target.value); setAdjStatus(null); }}>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user} ({formatSilver(m.balance)})
                  </option>
                ))}
              </select>
            </label>
            <div className="seg admin-adj-seg">
              <button type="button" className={adjAction === 'payout' ? 'on' : ''} onClick={() => setAdjAction('payout')}>{t('actionPayout')}</button>
              <button type="button" className={adjAction === 'add' ? 'on' : ''} onClick={() => setAdjAction('add')}>{t('actionAdd')}</button>
              <button type="button" className={adjAction === 'deduct' ? 'on' : ''} onClick={() => setAdjAction('deduct')}>{t('actionDeduct')}</button>
            </div>
            <div className="admin-amt-row">
              <input
                value={adjAmount}
                onChange={(e) => { setAdjAmount(e.target.value); setAdjStatus(null); }}
                placeholder={t('amountPlaceholder')}
                aria-label={t('amountAria')}
              />
              {adjAction !== 'add' && selectedMember && selectedMember.balance > 0 && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => { setAdjAmount(String(selectedMember.balance)); setAdjStatus(null); }}
                  title={t('fullBtnTip', { amount: selectedMember.balance.toLocaleString() })}
                >
                  {t('fullBtn', { amount: formatSilver(selectedMember.balance) })}
                </button>
              )}
            </div>
            <input
              value={adjNote}
              maxLength={200}
              onChange={(e) => { setAdjNote(e.target.value); setAdjStatus(null); }}
              placeholder={adjAction === 'payout' ? t('notePayoutPlaceholder') : t('noteAdjustPlaceholder')}
              aria-label={t('noteAria')}
            />
            {selectedMember && previewBalance !== null && (
              <div className={`small ${previewBalance < 0 ? 'err' : 'muted'}`}>
                {previewBalance < 0
                  ? t('exceedsBalance', { bal: selectedMember.balance.toLocaleString() })
                  : `${selectedMember.user}: ${formatSilver(selectedMember.balance)} → ${formatSilver(previewBalance)} (${signedDelta! > 0 ? '+' : ''}${formatSilver(signedDelta!)})`}
              </div>
            )}
            <button className="secondary" type="submit" disabled={!canSubmitAdjust}>
              {adjBusy ? t('saving') : adjAction === 'payout' ? t('recordPayout') : adjAction === 'add' ? t('addSilver') : t('deductSilver')}
            </button>
            {adjStatus && <div className={`small ${adjStatus.ok ? 'ok' : 'err'}`}>{adjStatus.text}</div>}
          </form>
        ))}

        <div className="audit-wrap">
          <h4>{t('auditTrail')}</h4>
          {audit.length === 0 ? (
            <p className="muted small">{t('noAuditYet')}</p>
          ) : (
            <ul className="audit-list">
              {audit.map((a) => (
                <li key={a.id} className="audit-item">
                  <div className="audit-head">
                    <span className={`audit-amt ${a.amount > 0 ? 'ok' : 'warn'}`}>
                      {a.amount > 0 ? '+' : ''}{formatSilver(a.amount)}
                    </span>
                    <strong>{a.user}</strong>
                    <span className="audit-tag">{a.kind === 'payout' ? t('tagPayout') : t('tagAdjust')}</span>
                  </div>
                  {a.note && <div className="audit-note">{a.note}</div>}
                  <div className="muted small">
                    {t('byActor', { actor: a.actor })} · <time title={new Date(a.createdAt).toLocaleString()}>{formatAgo(a.createdAt)}</time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>}
    </div>
  );
}
