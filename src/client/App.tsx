import { useEffect, useState } from 'react';
import { zoneById, type Zone } from '../shared/zones';
import type { Connection } from '../shared/types';
import type { RouteStep } from '../shared/route';
import { formatMinutes } from '../shared/parse';
import { api, getUser } from './api';
import { Entry, type EntryMode } from './Entry';
import { MapView } from './MapView';
import { RoutePanel } from './RoutePanel';
import { Stats } from './Stats';
import { ZoneBadge } from './ZoneBadge';
import { ZonePanel } from './ZonePanel';
import { ZonePicker } from './ZonePicker';

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

type Tab = 'add' | 'route' | 'zone' | 'stats' | 'settings';
const TAB_LABEL: Record<Tab, string> = { add: 'Add', route: 'Route', zone: 'Zone', stats: 'Stats', settings: 'Settings' };

export function App() {
  const [conns, setConns] = useState<Connection[]>([]);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<Tab>(getUser() ? 'add' : 'settings');
  const [mode, setMode] = useState<EntryMode>(() => (store.get('rm.mode') as EntryMode) || 'form');
  const [user, setUser] = useState(getUser());
  const [from, setFromState] = useState<Zone | null>(() => zoneById.get(store.get('rm.from') ?? '') ?? null);
  const [selected, setSelected] = useState<Zone | null>(null);
  const [route, setRoute] = useState<RouteStep[] | null>(null);
  const [routeTo, setRouteTo] = useState<{ zone: Zone; n: number } | null>(null);
  const [home, setHome] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const setFrom = (z: Zone | null) => { setFromState(z); store.set('rm.from', z?.id ?? ''); };
  const center = (id: string) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  const openZone = (z: Zone) => { setSelected(z); setTab('zone'); };
  const saveHome = (id: string | null) => api.setHome(id).then((r) => setHome(r.home)).catch((e) => alertLine(e));

  useEffect(() => {
    api.map().then((m) => { setHome(m.home); if (m.home) center(m.home); }).catch(() => {});
    api.list().then(setConns).catch(() => {});
    const stop = api.stream((m) => {
      if (m.type === 'home') return setHome(m.home);
      setConns((cs) => (m.type === 'delete' ? cs.filter((c) => c.id !== m.id) : [...cs.filter((c) => c.id !== m.conn.id), m.conn]));
    });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => { stop(); clearInterval(t); };
  }, []);
  const live = conns.filter((c) => c.expiresAt > now);
  const here = from ? live.filter((c) => c.from === from.id || c.to === from.id) : [];
  const homeZone = home ? zoneById.get(home) ?? null : null;
  const tabs: Tab[] = selected ? ['add', 'route', 'zone', 'stats', 'settings'] : ['add', 'route', 'stats', 'settings'];

  return (
    <div className="app">
      <aside className="panel">
        <header>
          <h1>Leylines</h1>
          <span className="muted">{live.length} portals open</span>
        </header>
        <nav className="tabs">
          {tabs.map((t) => (
            <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>
          ))}
        </nav>
        {tab === 'add' && (
          <>
            <Entry mode={mode} from={from} setFrom={setFrom} />
            {from && (
              <section className="here">
                <h3>Mapped from <ZoneBadge zone={from} compact /></h3>
                {here.length === 0 ? <p className="muted">Nothing yet.</p> : (
                  <ul>
                    {here.map((c) => {
                      const other = zoneById.get(c.from === from.id ? c.to : c.from)!;
                      return (
                        <li key={c.id}>
                          <button className="link" onClick={() => setFrom(other)} title="Go there">
                            <ZoneBadge zone={other} compact />
                          </button>
                          <small>{formatMinutes((c.expiresAt - now) / 60_000)} · {c.size} · {c.createdBy}</small>
                          <span className="acts">
                            <button className="ghost" title="Portal closed" onClick={() => api.remove(c.id, 'collapsed')}>Closed</button>
                            <button className="ghost" title="This entry was never right" onClick={() => api.remove(c.id, 'wrong')}>Wrong</button>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
        {tab === 'route' && <RoutePanel conns={live} start={from ?? homeZone} target={routeTo} onRoute={setRoute} now={now} />}
        {tab === 'zone' && selected && (
          <ZonePanel
            zone={selected} conns={live} now={now} isHome={selected.id === home}
            onFrom={() => { setFrom(selected); setTab('add'); }}
            onRouteTo={() => { setRouteTo((r) => ({ zone: selected, n: (r?.n ?? 0) + 1 })); setTab('route'); }}
            onSetHome={() => saveHome(selected.id)}
            onPick={(z) => { openZone(z); center(z.id); }}
          />
        )}
        {tab === 'stats' && <Stats />}
        {tab === 'settings' && (
          <div className="entry">
            <label className="field"><span>Your in-game name</span>
              <input value={user} onChange={(e) => { setUser(e.target.value); store.set('rm.user', e.target.value.trim()); }} placeholder="Shown on your entries" />
            </label>
            <p className="muted small">Discord sign-in replaces this before launch.</p>
            <div className="field"><span>Entry mode</span>
              <div className="seg">
                <button className={mode === 'form' ? 'on' : ''} onClick={() => { setMode('form'); store.set('rm.mode', 'form'); }}>Form</button>
                <button className={mode === 'line' ? 'on' : ''} onClick={() => { setMode('line'); store.set('rm.mode', 'line'); }}>Line (power user)</button>
              </div>
            </div>
            <p className="muted small">
              {mode === 'form' ? 'Pick zones from a list, then enter the time and size.' : 'One line: zone words, time left, optional size (7 if left out). Example: qii nus 4:12. Start with "zone >" to set where you are.'}
            </p>
            <ZonePicker label="Our home (shared with the whole map)" value={homeZone} onChange={(z) => saveHome(z?.id ?? null)} placeholder="e.g. your hideout zone" />
          </div>
        )}
      </aside>
      <main className="mapwrap">
        <MapView focus={focus} home={home} conns={live} route={tab === 'route' ? route : null} current={from} now={now} onPick={openZone} />
        <div className="map-buttons">
          {homeZone && <button onClick={() => center(homeZone.id)} title={`Center on ${homeZone.name}`}>⌂ Home</button>}
          {from && from.id !== home && <button onClick={() => center(from.id)} title={`Center on ${from.name}`}>◎ Me</button>}
        </div>
        <div className="legend">
          <span><i className="lg s2" />2</span><span><i className="lg s7" />7</span><span><i className="lg s20" />20</span>
          <span><i className="dot c-blue" />blue</span><span><i className="dot c-yellow" />yellow</span>
          <span><i className="dot c-red" />red</span><span><i className="dot c-black" />black</span><span><i className="sq" />Roads</span>
        </div>
      </main>
    </div>
  );
}

function alertLine(e: unknown) {
  console.warn((e as Error).message);
}
