import type { RewardSettings } from '../shared/rewards';
import type { AuthStatus, AuthUser, Connection, DeleteReason, FlagReview, Locale, MemberStats, NewConnection, RewardsStatus, SilverAuditEntry, SilverMemberBalance, ZoneNote, ZoneTag, ZoneTagKind } from '../shared/types';

export const MAP_ID = 'main';

export type StreamMsg =
  | { type: 'upsert'; conn: Connection }
  | { type: 'delete'; id: number }
  | { type: 'note:add'; note: ZoneNote }
  | { type: 'note:delete'; id: number; zoneId: string }
  | { type: 'tag:set'; tag: ZoneTag }
  | { type: 'tag:clear'; zoneId: string }
  | { type: 'map:home'; home: string | null };

export function getUser(): string {
  try { return localStorage.getItem('rm.user') ?? ''; } catch { return ''; }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const devUser = getUser();
  if (devUser) headers['x-user'] = devUser;
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? data.message ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  me: (opts?: { refresh?: boolean }) =>
    call<AuthStatus>('GET', `/api/auth/me?map=${MAP_ID}${opts?.refresh ? '&refresh=1' : ''}`),
  updateMe: (patch: { portalBind?: string | null; homeZone?: string | null; flatView?: boolean; showAllTimers?: boolean; locale?: Locale | null }) =>
    call<{ user: AuthUser }>('PUT', `/api/auth/me?map=${MAP_ID}`, patch),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  map: () => call<{ id: string; name: string; home: string | null }>('GET', `/api/maps/${MAP_ID}`),
  saveMapHome: (home: string | null) => call<{ home: string | null }>('PUT', `/api/maps/${MAP_ID}/home`, { home }),
  list: () => call<Connection[]>('GET', `/api/maps/${MAP_ID}/connections`),
  add: (c: NewConnection) =>
    call<{ conn: Connection; result: 'added' | 'unchanged' | 'corrected'; silverEarned?: number; royalBonus?: boolean }>('POST', `/api/maps/${MAP_ID}/connections`, c),
  remove: (id: number, reason: DeleteReason) => call('DELETE', `/api/maps/${MAP_ID}/connections/${id}?reason=${reason}`),
  routeUsed: (ids: number[]) => call('POST', `/api/maps/${MAP_ID}/route-used`, { ids }),
  stats: (days: number) => call<MemberStats[]>('GET', `/api/maps/${MAP_ID}/stats?days=${days}`),
  rewards: () => call<RewardsStatus>('GET', `/api/maps/${MAP_ID}/rewards`),
  saveRewardSettings: (settings: RewardSettings) =>
    call<{ settings: RewardSettings }>('PUT', `/api/maps/${MAP_ID}/rewards/settings`, settings),
  silverAudit: (opts?: { userId?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.userId) qs.set('userId', opts.userId);
    if (opts?.limit) qs.set('limit', String(opts.limit));
    const q = qs.toString();
    return call<{ entries: SilverAuditEntry[]; members: SilverMemberBalance[] }>('GET', `/api/maps/${MAP_ID}/silver/audit${q ? `?${q}` : ''}`);
  },
  adjustSilver: (body: { userId: string; amount: number; kind: 'payout' | 'adjustment'; note?: string }) =>
    call<{ ok: true; entry: SilverAuditEntry; balance: number }>('POST', `/api/maps/${MAP_ID}/silver/adjust`, body),
  flags: () => call<FlagReview[]>('GET', `/api/maps/${MAP_ID}/flags`),
  reviewFlag: (id: number, decision: 'approve' | 'dismiss') =>
    call<{ ok: true }>('POST', `/api/maps/${MAP_ID}/flags/${id}`, { decision }),
  notes: (zoneId?: string) =>
    call<ZoneNote[]>('GET', `/api/maps/${MAP_ID}/notes${zoneId ? `?zone=${encodeURIComponent(zoneId)}` : ''}`),
  addNote: (zoneId: string, body: string) =>
    call<ZoneNote>('POST', `/api/maps/${MAP_ID}/notes`, { zoneId, body }),
  deleteNote: (id: number) =>
    call<{ ok: true }>('DELETE', `/api/maps/${MAP_ID}/notes/${id}`),
  tags: () => call<ZoneTag[]>('GET', `/api/maps/${MAP_ID}/tags`),
  setTag: (zoneId: string, tag: ZoneTagKind | null) =>
    call<{ ok: true; tag: ZoneTag | null }>('PUT', `/api/maps/${MAP_ID}/tags/${encodeURIComponent(zoneId)}`, { tag }),
  stream: (on: (msg: StreamMsg) => void) => {
    const es = new EventSource(`/api/maps/${MAP_ID}/stream`);
    es.onmessage = (e) => on(JSON.parse(e.data));
    return () => es.close();
  },
};
