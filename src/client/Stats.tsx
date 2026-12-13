import { useCallback, useEffect, useState } from 'react';
import type { MemberStats, RewardsStatus } from '../shared/types';
import { zoneById } from '../shared/zones';
import { formatSilver } from '../shared/parse';
import { api } from './api';
import { useI18n } from './i18n';

export function Stats({ isAdmin, onAdjustMember }: { isAdmin: boolean; onAdjustMember?: (userId: string) => void }) {
  const { t } = useI18n();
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
              <div className="muted small">{t('yourSilverBalance')}</div>
              <div className="rewards-bal" title={`${rewards.myBalance.toLocaleString()} ${t('silverWord')}`}>
                {formatSilver(rewards.myBalance)} <span>{t('silverWord')}</span>
              </div>
            </div>
            <span className="utc-pill" title={t('utcResetTip')}>UTC {rewards.dayUtc}</span>
          </div>
          <div className="rewards-prog">
            <div className="rewards-prog-head small">
              <span>{t('hoConnectionsToday', { ho: hoName, reward: formatSilver(rewards.connectionReward) })}</span>
              <b>{formatSilver(rewards.myTodayConnectionSilver)} / {formatSilver(rewards.dailyCap)}</b>
            </div>
            <div className="rewards-bar" role="progressbar" aria-valuenow={capPct} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${capPct}%` }} />
            </div>
          </div>
          <div className={`rewards-royal small ${rewards.royalClaimedBy ? 'claimed' : 'open'}`}>
            {rewards.royalClaimedBy ? (
              <>
                <b>{t('dailyRoyalPrefix', { bonus: formatSilver(rewards.royalBonus) })}</b> {t('dailyRoyalClaimed')} <strong>{rewards.royalClaimedBy.user}</strong>
                {rewards.royalClaimedBy.zoneName && <> ({rewards.royalClaimedBy.zoneName})</>}
              </>
            ) : (
              <>
                <b>{t('dailyRoyalPrefix', { bonus: formatSilver(rewards.royalBonus) })}</b> {t('dailyRoyalOpen', { ho: hoName })}
              </>
            )}
          </div>
        </section>
      )}
      <div className="stats-head">
        <h2>{t('contributions')}</h2>
        <div className="seg">
          {[1, 7, 30, 90].map((d) => (
            <button key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d === 1 ? t('today') : `${d}d`}</button>
          ))}
        </div>
      </div>
      {!rows ? <p className="muted">{t('loading')}</p> : rows.length === 0 ? <p className="muted">{t('noActivityWindow')}</p> : (
        <table className="stats-table">
          <thead>
            <tr>
              <th>{t('colMember')}</th>
              <th title={t('colAddTip')}>{t('colAdd')}</th>
              <th title={t('colFixTip')}>{t('colFix')}</th>
              <th title={t('colUseTip')}>{t('colUse')}</th>
              <th title={t('colAccTip')}>{t('colAcc')}</th>
              <th title={t('colSilverTip', { ho: hoName })}>{t('colSilver')}</th>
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
                  title={`${t('silverCellTip', { bal: r.silverBalance.toLocaleString(), earned: r.silverEarned.toLocaleString() })}${r.royalBonuses > 0 ? t('royalBonusCountTip', { n: r.royalBonuses }) : ''}`}
                >
                  <span className={r.silverBalance > 0 ? 'silver-amt' : 'muted'}>{formatSilver(r.silverBalance)}</span>
                  {isAdmin && onAdjustMember && (
                    <button
                      type="button"
                      className="ghost pay-btn"
                      onClick={() => onAdjustMember(r.userId)}
                      title={t('adjustInAdminTip', { user: r.user })}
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
