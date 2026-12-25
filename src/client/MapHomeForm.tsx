import { useState } from 'react';
import { DEFAULT_HOME_ID } from '../shared/reachability';
import { zoneById, type Zone } from '../shared/zones';
import { api } from './api';
import { useI18n } from './i18n';
import { ZonePicker } from './ZonePicker';

const builtIn = zoneById.get(DEFAULT_HOME_ID)?.name ?? DEFAULT_HOME_ID;

/** Admin setting: the home shown to members who haven't picked their own. */
export function MapHomeForm({ home, onSaved }: { home: string | null; onSaved: (home: string | null) => void }) {
  const { t } = useI18n();
  const [zone, setZone] = useState<Zone | null>(home ? zoneById.get(home) ?? null : null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.saveMapHome(zone?.id ?? null);
      onSaved(res.home);
      setStatus({ ok: true, text: t('mapHomeSaved', { name: zone?.name ?? builtIn }) });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-silver">
      <h3>{t('mapHome')}</h3>
      <form className="admin-silver-form" onSubmit={submit}>
        <ZonePicker
          label={t('mapHomeLabel')}
          value={zone}
          onChange={(z) => { setZone(z); setStatus(null); }}
          placeholder={t('homeDefaultPlaceholder', { name: builtIn })}
        />
        <p className="muted small">{t('mapHomeHelp')}</p>
        <button className="secondary" type="submit" disabled={busy}>{busy ? t('saving') : t('mapHomeSave')}</button>
        {status && <div className={`small ${status.ok ? 'ok' : 'err'}`} role="status">{status.text}</div>}
      </form>
    </section>
  );
}
