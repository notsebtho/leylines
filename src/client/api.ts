import type { AuthStatus, AuthUser, Connection, DeleteReason, MemberStats, NewConnection } from '../shared/types';

export const MAP_ID = 'main';

export type StreamMsg =
  | { type: 'upsert'; conn: Connection }
  | { type: 'delete'; id: number }
  | { type: 'home'; home: string | null };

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
  me: () => call<AuthStatus>('GET', `/api/auth/me?map=${MAP_ID}`),
  updateMe: (patch: { ign?: string | null; portalBind?: string | null }) =>
    call<{ user: AuthUser }>('PUT', `/api/auth/me?map=${MAP_ID}`, patch),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  map: () => call<{ id: string; name: string; home: string | null }>('GET', `/api/maps/${MAP_ID}`),
  setHome: (home: string | null) => call<{ home: string | null }>('PUT', `/api/maps/${MAP_ID}/home`, { home }),
  list: () => call<Connection[]>('GET', `/api/maps/${MAP_ID}/connections`),
  add: (c: NewConnection) =>
    call<{ conn: Connection; result: 'added' | 'unchanged' | 'corrected' }>('POST', `/api/maps/${MAP_ID}/connections`, c),
  remove: (id: number, reason: DeleteReason) => call('DELETE', `/api/maps/${MAP_ID}/connections/${id}?reason=${reason}`),
  routeUsed: (ids: number[]) => call('POST', `/api/maps/${MAP_ID}/route-used`, { ids }),
  stats: (days: number) => call<MemberStats[]>('GET', `/api/maps/${MAP_ID}/stats?days=${days}`),
  stream: (on: (msg: StreamMsg) => void) => {
    const es = new EventSource(`/api/maps/${MAP_ID}/stream`);
    es.onmessage = (e) => on(JSON.parse(e.data));
    return () => es.close();
  },
};
