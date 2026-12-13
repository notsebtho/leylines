import type { AuthStatus, AuthUser, Connection, DeleteReason, FlagReview, MemberStats, NewConnection, RewardsStatus, ZoneNote } from '../shared/types';

export const MAP_ID = 'main';

export type StreamMsg =
  | { type: 'upsert'; conn: Connection }
  | { type: 'delete'; id: number }
  | { type: 'note:add'; note: ZoneNote }
  | { type: 'note:delete'; id: number; zoneId: string };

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
  updateMe: (patch: { portalBind?: string | null; homeZone?: string | null; flatView?: boolean; showAllTimers?: boolean }) =>
    call<{ user: AuthUser }>('PUT', `/api/auth/me?map=${MAP_ID}`, patch),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  map: () => call<{ id: string; name: string; home: string | null }>('GET', `/api/maps/${MAP_ID}`),
  list: () => call<Connection[]>('GET', `/api/maps/${MAP_ID}/connections`),
  add: (c: NewConnection) =>
    call<{ conn: Connection; result: 'added' | 'unchanged' | 'corrected'; silverEarned?: number; royalBonus?: boolean }>('POST', `/api/maps/${MAP_ID}/connections`, c),
  remove: (id: number, reason: DeleteReason) => call('DELETE', `/api/maps/${MAP_ID}/connections/${id}?reason=${reason}`),
  routeUsed: (ids: number[]) => call('POST', `/api/maps/${MAP_ID}/route-used`, { ids }),
  stats: (days: number) => call<MemberStats[]>('GET', `/api/maps/${MAP_ID}/stats?days=${days}`),
  rewards: () => call<RewardsStatus>('GET', `/api/maps/${MAP_ID}/rewards`),
  payout: (userId: string, amount?: number) =>
    call<{ ok: true; paid: number; balance: number }>('POST', `/api/maps/${MAP_ID}/payouts`, { userId, ...(amount !== undefined ? { amount } : {}) }),
  flags: () => call<FlagReview[]>('GET', `/api/maps/${MAP_ID}/flags`),
  reviewFlag: (id: number, decision: 'approve' | 'dismiss') =>
    call<{ ok: true }>('POST', `/api/maps/${MAP_ID}/flags/${id}`, { decision }),
  notes: (zoneId?: string) =>
    call<ZoneNote[]>('GET', `/api/maps/${MAP_ID}/notes${zoneId ? `?zone=${encodeURIComponent(zoneId)}` : ''}`),
  addNote: (zoneId: string, body: string) =>
    call<ZoneNote>('POST', `/api/maps/${MAP_ID}/notes`, { zoneId, body }),
  deleteNote: (id: number) =>
    call<{ ok: true }>('DELETE', `/api/maps/${MAP_ID}/notes/${id}`),
  stream: (on: (msg: StreamMsg) => void) => {
    const es = new EventSource(`/api/maps/${MAP_ID}/stream`);
    es.onmessage = (e) => on(JSON.parse(e.data));
    return () => es.close();
  },
};
