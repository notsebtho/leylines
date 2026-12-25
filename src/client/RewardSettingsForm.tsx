import { useState } from 'react';
import { ROYAL_COLORS, type RewardSettings, type RoyalColor } from '../shared/rewards';
import { zoneById, type Zone } from '../shared/zones';
import { parseSilverInput } from '../shared/parse';
import { api } from './api';
import { useI18n, type I18nKey } from './i18n';
import { ZonePicker } from './ZonePicker';

export const ROYAL_COLOR_KEYS: Record<RoyalColor, I18nKey> = {
  blue: 'royalColorBlue', yellow: 'royalColorYellow', red: 'royalColorRed',
};

/** Exact, unlike formatSilver, so saving an untouched form never rounds an amount. */
const toField = (n: number | null) => (n ? n.toLocaleString('en-US') : '');
/** Blank or 0 = 0; null = not a valid amount. */
const fromField = (s: string) => (/^\s*0*\s*$/.test(s) ? 0 : parseSilverInput(s));

export function RewardSettingsForm({ settings, onSaved }: { settings: RewardSettings; onSaved: (s: RewardSettings) => void }) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [reward, setReward] = useState(toField(settings.connectionReward));
  const [cap, setCap] = useState(toField(settings.dailyCap));
  const [bonus, setBonus] = useState(toField(settings.royalBonus));
  const [colors, setColors] = useState<RoyalColor[]>(settings.royalColors);
  const [home, setHome] = useState<Zone | null>(zoneById.get(settings.homeZoneId) ?? null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const connectionReward = fromField(reward);
  const dailyCap = fromField(cap);
  const royalBonus = fromField(bonus);
  const problem =
    connectionReward === null || dailyCap === null || royalBonus === null ? t('rewardsBadAmount')
      : royalBonus > 0 && colors.length === 0 ? t('rewardsNeedColor')
        : !home ? t('rewardsNeedHome')
          : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || connectionReward === null || dailyCap === null || royalBonus === null || !home) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.saveRewardSettings({
        enabled, connectionReward, dailyCap: dailyCap || null, royalBonus, royalColors: colors, homeZoneId: home.id,
      });
      onSaved(res.settings);
      setStatus({ ok: true, text: t('rewardsSaved') });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const amount = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
    <label className="field">
      <span>{label}</span>
      <input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} />
    </label>
  );

  return (
    <section className="admin-silver">
      <h3>{t('rewardSettings')}</h3>
      <form className="admin-silver-form" onSubmit={submit} onChange={() => setStatus(null)}>
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          {t('rewardsEnabled')}
        </label>
        {enabled && (
          <>
            {amount(t('rewardPerConnection'), reward, setReward, t('rewardNone'))}
            {amount(t('rewardDailyCap'), cap, setCap, t('rewardNoLimit'))}
            {amount(t('rewardRoyalBonus'), bonus, setBonus, t('rewardNone'))}
            <div className="reward-colors" role="group" aria-label={t('rewardRoyalColors')}>
              <span className="small muted">{t('rewardRoyalColors')}</span>
              {ROYAL_COLORS.map((c) => (
                <label key={c} className="check">
                  <input
                    type="checkbox"
                    checked={colors.includes(c)}
                    onChange={(e) => setColors((cur) => (e.target.checked ? [...cur, c] : cur.filter((x) => x !== c)))}
                  />
                  <span className={`dot c-${c}`} />
                  {t(ROYAL_COLOR_KEYS[c])}
                </label>
              ))}
            </div>
            <ZonePicker label={t('rewardHomeZone')} value={home} onChange={(z) => { setHome(z); setStatus(null); }} />
          </>
        )}
        <p className="muted small">{t('rewardsHelp')}</p>
        {problem && <div className="small err">{problem}</div>}
        <button className="secondary" type="submit" disabled={busy || Boolean(problem)}>
          {busy ? t('saving') : t('rewardsSave')}
        </button>
        {status && <div className={`small ${status.ok ? 'ok' : 'err'}`} role="status">{status.text}</div>}
      </form>
    </section>
  );
}
