import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { zoneById, type Zone } from '../shared/zones';
import { LOCALES, type AuthStatus, type Connection, type Locale, type ZoneNote, type ZoneTag, type ZoneTagKind } from '../shared/types';
import { PORTAL_BIND_IDS, PORTAL_BINDS, type RouteStep } from '../shared/route';
import { DEFAULT_HOME_ID } from '../shared/reachability';
import { formatMinutes } from '../shared/parse';
import type { Pt } from './layout';
import { api, getUser } from './api';
import { detectBrowserLocale, I18nContext, LOCALE_NAMES, makeI18n, type I18nKey } from './i18n';
import { Entry, type EntryMode } from './Entry';
import { RoadGraph } from './RoadGraph';
import { ContinentPanel } from './ContinentPanel';
import { ExpiryList } from './ExpiryList';
import { GHOST_MINUTES } from './edgeStyle';
import { RoutePanel } from './RoutePanel';
import { Stats } from './Stats';
import { AdminPanel } from './AdminPanel';
import { ZoneBadge } from './ZoneBadge';
import { ZonePanel } from './ZonePanel';
import { ZonePicker } from './ZonePicker';
import { EMPTY_FIND, FindPanel, findPicks, pickedLabel, type FindState } from './FindPanel';
import { loadDetails, type Details } from './zoneDetails';
import { distancesFromHome, searchNearby } from '../shared/nearby';

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

type Tab = 'add' | 'map' | 'route' | 'find' | 'zone' | 'stats' | 'admin' | 'settings';
const TAB_KEY: Record<Tab, I18nKey> = { add: 'tabAdd', map: 'tabMap', route: 'tabRoute', find: 'tabFind', zone: 'tabZone', stats: 'tabStats', admin: 'tabAdmin', settings: 'tabSettings' };
const TAB_ICON: Record<Tab, string> = {
  add: 'M12 5v14M5 12h14',
  map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 15V9a4 4 0 0 1 4-4h4M18 9v6a4 4 0 0 1-4 4h-4',
  find: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20',
  zone: 'M12 3l9 9-9 9-9-9z',
  stats: 'M5 20V10M12 20V4M19 20v-7',
  admin: 'M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6l7-3z',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
};
const PHONE_QUERY = '(max-width: 760px)';

function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

export function Mark({ size = 22 }: { size?: number }) {
  return <img className="mark" src="/icon.svg" width={size} height={size} alt="" />;
}

function LangSwitcher({ locale, onChange }: { locale: Locale; onChange: (l: Locale) => void }) {
  return (
    <div className="lang-pills" role="group" aria-label="Language">
      {LOCALES.map((loc) => (
        <button key={loc} type="button" className={loc === locale ? 'on' : ''} onClick={() => onChange(loc)}>
          {LOCALE_NAMES[loc]}
        </button>
      ))}
    </div>
  );
}

function DiscordIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function readAuthError(): string | null {
  const params = new URLSearchParams(window.location.search);
  const err = params.get('auth_error');
  if (err) {
    params.delete('auth_error');
    const qs = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
  }
  return err;
}

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(() => readAuthError());
  const [checkingAccess, setCheckingAccess] = useState(false);
  const [conns, setConns] = useState<Connection[]>([]);
  const [notes, setNotes] = useState<ZoneNote[]>([]);
  const [tags, setTags] = useState<ZoneTag[]>([]);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<Tab>('add');
  const [mode, setMode] = useState<EntryMode>(() => (store.get('rm.mode') as EntryMode) || 'form');
  const [devUser, setDevUser] = useState(getUser());
  const [portalBind, setPortalBindState] = useState<string | null>(() => {
    const saved = store.get('rm.portalBind');
    return saved && PORTAL_BIND_IDS.has(saved) ? saved : null;
  });
  const [from, setFromState] = useState<Zone | null>(() => zoneById.get(store.get('rm.from') ?? '') ?? null);
  const [selected, setSelected] = useState<Zone | null>(null);
  const [route, setRoute] = useState<RouteStep[] | null>(null);
  const [takenRoute, setTakenRoute] = useState<RouteStep[] | null>(null);
  const [routeTo, setRouteTo] = useState<{ zone: Zone; n: number } | null>(null);
  const [home, setHome] = useState<string | null>(() => {
    const saved = store.get('rm.home');
    return saved && zoneById.has(saved) ? saved : null;
  });
  // The map's default home, set by admins. Cached so the map doesn't jump while it loads.
  const [mapHome, setMapHomeState] = useState<string | null>(() => store.get('rm.mapHome') || null);
  const [flatView, setFlatViewState] = useState<boolean>(() => store.get('rm.flatView') === '1');
  const [showAllTimers, setShowAllTimersState] = useState<boolean>(() => store.get('rm.showAllTimers') === '1');
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = store.get('rm.locale');
    return saved && (LOCALES as readonly string[]).includes(saved) ? (saved as Locale) : detectBrowserLocale();
  });
  const [pendingFlags, setPendingFlags] = useState(0);
  const [adminMemberId, setAdminMemberId] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredConnId, setHoveredConnId] = useState<number | null>(null);
  const phone = usePhone();
  const [showContinent, setShowContinent] = useState(() => !window.matchMedia(PHONE_QUERY).matches);
  const [anchorsA, setAnchorsA] = useState<Map<string, Pt>>(() => new Map());
  const [anchorsB, setAnchorsB] = useState<Map<string, Pt>>(() => new Map());
  const workspaceRef = useRef<HTMLElement>(null);
  const onAnchorsA = useCallback((m: Map<string, Pt>) => setAnchorsA(m), []);
  const onAnchorsB = useCallback((m: Map<string, Pt>) => setAnchorsB(m), []);

  const setFrom = (z: Zone | null) => { setFromState(z); store.set('rm.from', z?.id ?? ''); };
  const center = (id: string) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  const selectNode = (z: Zone) => {
    setSelected(z);
    if (canEdit) setFrom(z);
    if (tab !== 'add' && tab !== 'zone') setTab('zone');
  };
  const jumpToZone = (z: Zone) => { setSelected(z); if (canEdit) setFrom(z); center(z.id); };
  const setMapHome = useCallback((id: string | null) => { setMapHomeState(id); store.set('rm.mapHome', id ?? ''); }, []);
  const saveHome = (id: string | null) => {
    const next = id && zoneById.has(id) ? id : null;
    setHome(next);
    store.set('rm.home', next ?? '');
    if (auth?.authMode === 'discord' && auth.user) {
      api.updateMe({ homeZone: next })
        .then(({ user }) => setAuth((a) => (a ? { ...a, user } : a)))
        .catch((e) => alertLine(e));
    }
  };

  // Phone map strip follows where you are.
  useEffect(() => {
    if (phone && from) center(from.id);
  }, [phone, from?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyAuth = useCallback((res: AuthStatus, isInitial = false) => {
    setAuth(res);
    if (res.user) {
      if (res.user.portalBind !== undefined) {
        const pb = res.user.portalBind && PORTAL_BIND_IDS.has(res.user.portalBind) ? res.user.portalBind : null;
        setPortalBindState(pb);
        store.set('rm.portalBind', pb ?? '');
      }
      if (res.user.homeZone !== undefined) {
        const hz = res.user.homeZone && zoneById.has(res.user.homeZone) ? res.user.homeZone : null;
        setHome(hz);
        store.set('rm.home', hz ?? '');
      }
      if (res.user.flatView !== undefined) {
        const fv = Boolean(res.user.flatView);
        setFlatViewState(fv);
        store.set('rm.flatView', fv ? '1' : '0');
      }
      if (res.user.showAllTimers !== undefined) {
        const sat = Boolean(res.user.showAllTimers);
        setShowAllTimersState(sat);
        store.set('rm.showAllTimers', sat ? '1' : '0');
      }
      if (res.user.locale && (LOCALES as readonly string[]).includes(res.user.locale)) {
        setLocaleState(res.user.locale);
        store.set('rm.locale', res.user.locale);
      }
    }
    if (isInitial) {
      if (res.authMode === 'dev') setTab(getUser() ? 'add' : 'settings');
      else if (res.user && res.user.access === 'view') setTab('route');
    }
  }, []);

  useEffect(() => {
    api.me()
      .then((res) => applyAuth(res, true))
      .catch((e) => {
        setAuthError((e as Error).message);
        setAuth({ authMode: 'discord', user: null });
      });
  }, [applyAuth]);

  const hasAccess = auth !== null && (auth.authMode === 'dev' || (auth.user !== null && auth.user.access !== 'none'));
  const canEdit = auth !== null && (auth.authMode === 'dev' || (auth.user !== null && (auth.user.access === 'edit' || auth.user.access === 'admin')));
  const isAdmin = auth !== null && (auth.authMode === 'dev' || (auth.user !== null && auth.user.access === 'admin'));
  const canManage = auth !== null && (auth.authMode === 'dev' || auth.user?.canManage === true);

  // Auto-sync Discord role changes without requiring re-login:
  // - Waiting for role (access === 'none'): re-check on tab focus/visibility or via "Check again" (no polling timer)
  // - Active session: check every 3 minutes and on tab focus so role grants/revocations take effect promptly
  useEffect(() => {
    if (!auth || auth.authMode !== 'discord' || !auth.user) return;
    const waitingForRole = auth.user.access === 'none';
    const sync = () => {
      api.me({ refresh: waitingForRole })
        .then((res) => applyAuth(res, false))
        .catch(() => {});
    };
    const timer = waitingForRole ? null : setInterval(sync, 3 * 60_000);
    const onFocus = () => { if (document.visibilityState === 'visible') sync(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [auth?.authMode, auth?.user?.id, auth?.user?.access, applyAuth]);

  const checkAccessNow = async () => {
    if (auth && !auth.canRefreshRoles) {
      // Pre-upgrade session without stored OAuth tokens: do one Discord OAuth round-trip
      window.location.href = '/api/auth/discord';
      return;
    }
    setCheckingAccess(true);
    try {
      const res = await api.me({ refresh: true });
      applyAuth(res, false);
    } catch { /* ignore transient error */ }
    finally { setCheckingAccess(false); }
  };

  useEffect(() => {
    if (!hasAccess) return;
    api.map().then((m) => setMapHome(m.home)).catch(() => {});
    api.list().then(setConns).catch(() => {});
    api.notes().then(setNotes).catch(() => {});
    api.tags().then(setTags).catch(() => {});
    if (isAdmin) {
      api.flags().then((list) => setPendingFlags(list.length)).catch(() => {});
    } else {
      setPendingFlags(0);
    }
    const stop = api.stream((m) => {
      if (m.type === 'note:add') {
        setNotes((ns) => [m.note, ...ns.filter((n) => n.id !== m.note.id)]);
      } else if (m.type === 'note:delete') {
        setNotes((ns) => ns.filter((n) => n.id !== m.id));
      } else if (m.type === 'tag:set') {
        setTags((ts) => [m.tag, ...ts.filter((x) => x.zoneId !== m.tag.zoneId)]);
      } else if (m.type === 'tag:clear') {
        setTags((ts) => ts.filter((x) => x.zoneId !== m.zoneId));
      } else if (m.type === 'map:home') {
        setMapHome(m.home);
      } else {
        setConns((cs) => (m.type === 'delete' ? cs.filter((c) => c.id !== m.id) : [...cs.filter((c) => c.id !== m.conn.id), m.conn]));
        if (m.type === 'delete' && isAdmin) {
          api.flags().then((list) => setPendingFlags(list.length)).catch(() => {});
        }
      }
    });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => { stop(); clearInterval(t); };
  }, [hasAccess, isAdmin, setMapHome]);

  const logout = async () => {
    await api.logout().catch(() => {});
    setConns([]);
    setNotes([]);
    setTags([]);
    setPendingFlags(0);
    setHome(null);
    setAuth({ authMode: 'discord', user: null });
  };

  const savePortalBind = (id: string | null) => {
    const next = id && PORTAL_BIND_IDS.has(id) ? id : null;
    setPortalBindState(next);
    store.set('rm.portalBind', next ?? '');
    if (auth?.authMode === 'discord' && auth.user) {
      api.updateMe({ portalBind: next })
        .then(({ user }) => setAuth((a) => (a ? { ...a, user } : a)))
        .catch((e) => alertLine(e));
    }
  };

  const saveFlatView = (next: boolean) => {
    setFlatViewState(next);
    store.set('rm.flatView', next ? '1' : '0');
    if (auth?.authMode === 'discord' && auth.user) {
      api.updateMe({ flatView: next })
        .then(({ user }) => setAuth((a) => (a ? { ...a, user } : a)))
        .catch((e) => alertLine(e));
    }
  };

  const saveShowAllTimers = (next: boolean) => {
    setShowAllTimersState(next);
    store.set('rm.showAllTimers', next ? '1' : '0');
    if (auth?.authMode === 'discord' && auth.user) {
      api.updateMe({ showAllTimers: next })
        .then(({ user }) => setAuth((a) => (a ? { ...a, user } : a)))
        .catch((e) => alertLine(e));
    }
  };

  const saveLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    store.set('rm.locale', next);
    if (auth?.authMode === 'discord' && auth.user) {
      api.updateMe({ locale: next })
        .then(({ user }) => setAuth((a) => (a ? { ...a, user } : a)))
        .catch((e) => alertLine(e));
    }
  }, [auth?.authMode, auth?.user]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const i18n = useMemo(() => makeI18n(locale, saveLocale), [locale, saveLocale]);
  const { t, portalLabel, accessLabel } = i18n;

  const activeRoute = tab === 'route' ? (route ?? takenRoute) : takenRoute;

  // Cross-split bridge curves connecting each route portal exit between Panel A and Panel B
  const splitBridges = useMemo(() => {
    if (!showContinent || !activeRoute || activeRoute.length < 2) return [];
    const el = workspaceRef.current;
    if (!el) return [];
    const rect = el.getBoundingClientRect();
    const seen = new Set<string>();
    const out: { id: string; x1: number; y1: number; x2: number; y2: number; d: string }[] = [];
    for (let i = 1; i < activeRoute.length; i++) {
      if (!activeRoute[i].via) continue;
      for (const z of [activeRoute[i - 1].zone, activeRoute[i].zone]) {
        if (z.kind !== 'world' || seen.has(z.id)) continue;
        const a = anchorsA.get(z.id);
        const b = anchorsB.get(z.id);
        if (!a || !b) continue;
        seen.add(z.id);
        const x1 = a.x - rect.left;
        const y1 = a.y - rect.top;
        const x2 = b.x - rect.left;
        const y2 = b.y - rect.top;
        const dx = Math.abs(x2 - x1);
        const bend = Math.max(48, dx * 0.36);
        const d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${(x1 + bend).toFixed(1)} ${y1.toFixed(1)} ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        out.push({ id: z.id, x1, y1, x2, y2, d });
      }
    }
    return out;
  }, [showContinent, activeRoute, anchorsA, anchorsB]);

  // Active portals (live) vs visible portals (including 5-min recently expired ghost window)
  const visibleConns = useMemo(
    () => conns.filter((c) => c.expiresAt > now - GHOST_MINUTES * 60_000),
    [conns, now],
  );
  const live = useMemo(
    () => visibleConns.filter((c) => c.expiresAt > now),
    [visibleConns, now],
  );
  const defaultHome = mapHome && zoneById.has(mapHome) ? mapHome : DEFAULT_HOME_ID;
  const effectiveHome = home ?? defaultHome;

  // Find: the filters live here so the map highlight stays on every tab
  const [find, setFind] = useState<FindState>(EMPTY_FIND);
  const [details, setDetails] = useState<Record<string, Details> | null>(null);
  const picks = useMemo(() => findPicks(find), [find]);
  const wantDetails = tab === 'find' || picks.length > 0;
  useEffect(() => {
    if (wantDetails && !details) loadDetails().then(setDetails).catch(alertLine);
  }, [wantDetails, details]);
  const distances = useMemo(() => distancesFromHome(effectiveHome, live, now), [effectiveHome, live, now]);
  const found = useMemo(
    () => (details ? searchNearby(details, distances, picks, find.mode, find.maxJumps) : null),
    [details, distances, picks, find.mode, find.maxJumps],
  );
  const findCounts = useMemo(
    () => (found && picks.length > 0 && distances.size > 0 ? new Map(found.results.map((r) => [r.zoneId, r.total])) : undefined),
    [found, picks, distances],
  );

  const notesByZone = useMemo(() => {
    const map = new Map<string, ZoneNote[]>();
    for (const n of notes) {
      const list = map.get(n.zoneId);
      if (list) list.push(n);
      else map.set(n.zoneId, [n]);
    }
    return map;
  }, [notes]);
  const tagsByZone = useMemo(() => new Map(tags.map((tg) => [tg.zoneId, tg])), [tags]);
  const currentUserId = auth?.authMode === 'discord' ? (auth.user?.id ?? null) : (devUser || null);
  const addZoneNote = async (zoneId: string, body: string) => {
    const note = await api.addNote(zoneId, body);
    setNotes((ns) => [note, ...ns.filter((n) => n.id !== note.id)]);
  };
  const deleteZoneNote = async (id: number) => {
    await api.deleteNote(id);
    setNotes((ns) => ns.filter((n) => n.id !== id));
  };
  const setZoneTag = (zoneId: string, tag: ZoneTagKind | null) => {
    api.setTag(zoneId, tag)
      .then((res) => {
        if (res.tag) setTags((ts) => [res.tag!, ...ts.filter((x) => x.zoneId !== zoneId)]);
        else setTags((ts) => ts.filter((x) => x.zoneId !== zoneId));
      })
      .catch((e) => alertLine(e));
  };

  if (!auth) {
    return (
      <I18nContext.Provider value={i18n}>
        <div className="auth-screen">
          <div className="auth-card">
            <h1><Mark /> Leylines</h1>
            <p className="muted">{t('loading')}</p>
          </div>
        </div>
      </I18nContext.Provider>
    );
  }

  if (auth.authMode === 'discord' && !auth.user) {
    return (
      <I18nContext.Provider value={i18n}>
        <div className="auth-screen">
          <div className="auth-card">
            <h1><Mark /> Leylines</h1>
            <p className="muted">{t('signInBlurb')}</p>
            {authError && <p className="err">{authError}</p>}
            <a className="discord-btn" href="/api/auth/discord">
              <DiscordIcon /> {t('signInDiscord')}
            </a>
            <LangSwitcher locale={locale} onChange={saveLocale} />
          </div>
        </div>
      </I18nContext.Provider>
    );
  }

  if (auth.authMode === 'discord' && auth.user && auth.user.access === 'none') {
    return (
      <I18nContext.Provider value={i18n}>
        <div className="auth-screen">
          <div className="auth-card">
            <h1><Mark /> Leylines</h1>
            <div className="profile-card">
              {auth.user.avatarUrl
                ? <img className="avatar" src={auth.user.avatarUrl} alt="" />
                : <span className="avatar fallback">{auth.user.displayName.slice(0, 1).toUpperCase()}</span>}
              <div>
                <strong>{auth.user.displayName}</strong>
                <div className="muted small">@{auth.user.username}</div>
              </div>
            </div>
            <p className="muted">{t('noAccessBlurb')}</p>
            <div className="row">
              <button className="discord-btn" disabled={checkingAccess} onClick={checkAccessNow}>
                {checkingAccess ? t('checking') : t('checkAgain')}
              </button>
              <button className="secondary" onClick={logout}>{t('signOut')}</button>
            </div>
            <LangSwitcher locale={locale} onChange={saveLocale} />
          </div>
        </div>
      </I18nContext.Provider>
    );
  }

  const here = from ? live.filter((c) => c.from === from.id || c.to === from.id) : [];
  const homeZone = home ? zoneById.get(home) ?? null : null;
  const effectiveHomeZone = zoneById.get(effectiveHome) ?? null;
  const tabs: Tab[] = [
    ...(canEdit ? (['add'] as Tab[]) : []),
    ...(phone ? (['map'] as Tab[]) : []),
    'route',
    'find',
    ...(selected ? (['zone'] as Tab[]) : []),
    'stats',
    ...(isAdmin ? (['admin'] as Tab[]) : []),
    'settings',
  ];
  const activeTab = tabs.includes(tab) ? tab : tabs[0];

  return (
    <I18nContext.Provider value={i18n}>
    <div className={`app ${phone ? 'phone' : ''} tab-${activeTab}`}>
      <aside className="panel">
        <header>
          <h1><Mark /> Leylines</h1>
          <span className="muted small">{t('portalsOpen', { n: live.length })}</span>
        </header>
        <nav className="tabs">
          {tabs.map((tKey) => (
            <button key={tKey} className={tKey === activeTab ? 'on' : ''} onClick={() => setTab(tKey)} aria-current={tKey === activeTab ? 'page' : undefined}>
              <svg className="tab-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={TAB_ICON[tKey]} /></svg>
              <span>
                {t(TAB_KEY[tKey])}
                {tKey === 'admin' && isAdmin && pendingFlags > 0 && <span className="tab-badge" title={t('pendingFlagsBadgeTip', { n: pendingFlags })}>{pendingFlags}</span>}
              </span>
            </button>
          ))}
        </nav>
        {activeTab === 'add' && canEdit && (
          <>
            <Entry mode={mode} from={from} setFrom={setFrom} />
            {from && (
              <section className="here">
                <h3>{t('mappedFrom')} <ZoneBadge zone={from} compact /></h3>
                {here.length === 0 ? <p className="muted">{t('nothingYet')}</p> : (
                  <ul>
                    {here.map((c) => {
                      const other = zoneById.get(c.from === from.id ? c.to : c.from)!;
                      return (
                        <li
                          key={c.id}
                          onMouseEnter={() => setHoveredConnId(c.id)}
                          onMouseLeave={() => setHoveredConnId(null)}
                        >
                          <button className="link" onClick={() => { setSelected(other); setFrom(other); center(other.id); }} title={t('goThere')}>
                            <ZoneBadge zone={other} compact />
                          </button>
                          <small>{formatMinutes((c.expiresAt - now) / 60_000)} · {portalLabel(c.size)} · {c.createdBy}</small>
                          <span className="acts">
                            <button className="ghost" title={t('portalClosedTip')} onClick={() => api.remove(c.id, 'collapsed')}>{t('closed')}</button>
                            <button
                              className="ghost"
                              title={isAdmin ? t('wrongTipAdmin') : t('wrongTipEditor')}
                              onClick={() => api.remove(c.id, 'wrong')}
                            >
                              {t('wrong')}
                            </button>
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
        {activeTab === 'route' && (
          <RoutePanel
            conns={live}
            home={effectiveHomeZone}
            target={routeTo}
            portalBind={portalBind}
            onPortalBind={savePortalBind}
            onRoute={setRoute}
            onTakeRoute={(r) => { setTakenRoute(r); setShowContinent(true); }}
            now={now}
          />
        )}
        {activeTab === 'find' && (
          <FindPanel
            state={find}
            onChange={setFind}
            found={found}
            homeZone={effectiveHomeZone}
            homeConnected={distances.size > 0}
            now={now}
            onPick={jumpToZone}
            onHover={setHoveredNodeId}
            onRouteTo={(z) => { setRouteTo((r) => ({ zone: z, n: (r?.n ?? 0) + 1 })); setTab('route'); }}
          />
        )}
        {activeTab === 'zone' && selected && (
          <ZonePanel
            zone={selected} conns={live} now={now} isHome={selected.id === effectiveHome}
            flatView={flatView}
            onToggleFlatView={() => saveFlatView(!flatView)}
            notes={notesByZone.get(selected.id) ?? []}
            tag={tagsByZone.get(selected.id) ?? null}
            canEdit={canEdit}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            onAddNote={(body) => addZoneNote(selected.id, body)}
            onDeleteNote={deleteZoneNote}
            onSetTag={(tg) => setZoneTag(selected.id, tg)}
            onRouteTo={() => { setRouteTo((r) => ({ zone: selected, n: (r?.n ?? 0) + 1 })); setTab('route'); }}
            onSetHome={() => saveHome(selected.id)}
            onPick={(z) => { selectNode(z); center(z.id); }}
          />
        )}
        {activeTab === 'stats' && (
          <Stats
            canManage={canManage}
            onAdjustMember={(uid) => {
              setAdminMemberId(uid);
              setTab('admin');
            }}
          />
        )}
        {activeTab === 'admin' && isAdmin && (
          <AdminPanel canManage={canManage} initialMemberId={adminMemberId} onFlagsChange={setPendingFlags} mapHome={mapHome} onMapHomeChange={setMapHome} />
        )}
        {activeTab === 'settings' && (
          <div className="entry">
            {auth.authMode === 'discord' && auth.user ? (
              <>
                <div className="profile-card">
                  {auth.user.avatarUrl
                    ? <img className="avatar" src={auth.user.avatarUrl} alt="" />
                    : <span className="avatar fallback">{auth.user.displayName.slice(0, 1).toUpperCase()}</span>}
                  <div className="profile-info">
                    <strong>{auth.user.displayName}</strong>
                    <div className="muted small">
                      @{auth.user.username} <span className="access-tag">{accessLabel(auth.user.access)}</span>
                    </div>
                  </div>
                  <button className="ghost" onClick={logout}>{t('signOut')}</button>
                </div>
              </>
            ) : (
              <>
                <label className="field"><span>{t('devNameLabel')}</span>
                  <input value={devUser} onChange={(e) => { setDevUser(e.target.value); store.set('rm.user', e.target.value.trim()); }} placeholder={t('devNamePlaceholder')} />
                </label>
                <p className="muted small">{t('devModeNote')}</p>
              </>
            )}
            <label className="field">
              <span>{t('language')}</span>
              <select value={locale} onChange={(e) => saveLocale(e.target.value as Locale)}>
                {LOCALES.map((loc) => (
                  <option key={loc} value={loc}>{LOCALE_NAMES[loc]}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('portalLockLabel')}</span>
              <select value={portalBind ?? ''} onChange={(e) => savePortalBind(e.target.value || null)}>
                <option value="">{t('anyUnbound')}</option>
                {PORTAL_BINDS.map((p) => (
                  <option key={p.portalId} value={p.portalId}>{p.name}</option>
                ))}
              </select>
            </label>
            <p className="muted small">{t('portalLockNote')}</p>
            {canEdit && (
              <>
                <div className="field"><span>{t('entryMode')}</span>
                  <div className="seg">
                    <button className={mode === 'form' ? 'on' : ''} onClick={() => { setMode('form'); store.set('rm.mode', 'form'); }}>{t('entryForm')}</button>
                    <button className={mode === 'line' ? 'on' : ''} onClick={() => { setMode('line'); store.set('rm.mode', 'line'); }}>{t('entryLine')}</button>
                  </div>
                </div>
                <p className="muted small">
                  {mode === 'form' ? t('entryFormNote') : t('entryLineNote')}
                </p>
              </>
            )}
            <ZonePicker label={t('yourHome')} value={homeZone} onChange={(z) => saveHome(z?.id ?? null)} placeholder={t('homeDefaultPlaceholder', { name: zoneById.get(defaultHome)?.name ?? defaultHome })} />
            <label className="check">
              <input type="checkbox" checked={showAllTimers} onChange={(e) => saveShowAllTimers(e.target.checked)} />
              {t('showAllTimers')}
            </label>
            <p className="muted small">{t('showAllTimersNote')}</p>
          </div>
        )}
      </aside>

      {/* Linked two-panel map workspace: Panel A (Road graph) + Panel B (Continent reference) */}
      <main ref={workspaceRef} className={`workspace ${showContinent ? 'split' : 'solo'}`}>
        <div className="panel-a-wrap">
          <RoadGraph
            conns={visibleConns}
            now={now}
            home={effectiveHome}
            current={from}
            selected={selected}
            route={activeRoute}
            focus={focus}
            showAllTimers={showAllTimers}
            notesByZone={notesByZone}
            tagsByZone={tagsByZone}
            findCounts={findCounts}
            findLabel={picks.length > 0 && found ? `${pickedLabel(find, t)} · ${found.results.length} ${t(found.results.length === 1 ? 'zoneSingular' : 'zonePlural')}` : null}
            onClearFind={() => setFind(EMPTY_FIND)}
            canEdit={canEdit}
            isAdmin={isAdmin}
            hoveredNodeId={hoveredNodeId}
            hoveredConnId={hoveredConnId}
            onHoverNode={setHoveredNodeId}
            onHoverConn={setHoveredConnId}
            onSelectZone={selectNode}
            onJumpToZone={jumpToZone}
            onSetTag={setZoneTag}
            onRemoveConn={(id, reason) => { api.remove(id, reason).catch((e) => alertLine(e)); }}
            onRouteTo={(z) => { setRouteTo((r) => ({ zone: z, n: (r?.n ?? 0) + 1 })); setTab('route'); }}
            onSetHome={saveHome}
            onQuickAddSaved={(savedFrom) => setFrom(savedFrom)}
            onClearRoute={() => { setRoute(null); setTakenRoute(null); }}
            onRouteAnchors={onAnchorsA}
            onCenterHome={() => {
              const z = zoneById.get(effectiveHome);
              if (z) setSelected(z);
              center(effectiveHome);
            }}
          />
          <div className="panel-a-top-right">
            <button
              className={`continent-toggle ${showContinent ? 'on' : ''}`}
              onClick={() => setShowContinent((s) => !s)}
              title={t('continentToggleTip')}
            >
              {t('continentBtn')}
            </button>
            <ExpiryList
              conns={visibleConns}
              now={now}
              hoveredConnId={hoveredConnId}
              onHoverConn={setHoveredConnId}
              onPickConn={(_c, target) => jumpToZone(target)}
            />
          </div>
        </div>

        {showContinent && (
          <ContinentPanel
            conns={visibleConns}
            now={now}
            homeId={effectiveHome}
            selected={selected}
            route={activeRoute}
            hoveredNodeId={hoveredNodeId}
            hoveredConnId={hoveredConnId}
            onHoverNode={setHoveredNodeId}
            onSelectZone={(z) => {
              selectNode(z);
              center(z.id);
            }}
            onRouteAnchors={onAnchorsB}
          />
        )}

        {/* Route bridge lines crossing the Panel A <-> Panel B split */}
        {splitBridges.length > 0 && (
          <svg className="split-route-overlay" aria-hidden="true">
            {splitBridges.map((b) => (
              <g key={b.id} data-bridge-id={b.id}>
                <path className="split-bridge-glow" d={b.d} />
                <path className="split-bridge-line" d={b.d} />
                <circle className="split-bridge-pip" cx={b.x1} cy={b.y1} r={3.5} />
                <circle className="split-bridge-pip" cx={b.x2} cy={b.y2} r={3.5} />
              </g>
            ))}
          </svg>
        )}
      </main>
    </div>
    </I18nContext.Provider>
  );
}

function alertLine(e: unknown) {
  console.warn((e as Error).message);
}
