import Database from 'better-sqlite3';
import type { Connection, DeleteReason, EventKind, MemberStats, NewConnection } from '../shared/types';
import type { PortalSize } from '../shared/parse';

export function openDb(file = process.env.DB_FILE ?? 'leylines.db') {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    create table if not exists maps (
      id text primary key,
      name text not null,
      owner text not null,
      created_at integer not null
    );
    -- who may see / edit a map: a Discord guild, a role in one, or one user
    create table if not exists map_access (
      map_id text not null references maps(id),
      subject_type text not null check (subject_type in ('guild','role','user')),
      subject_id text not null,
      level text not null check (level in ('view','edit','admin')),
      primary key (map_id, subject_type, subject_id)
    );
    create table if not exists connections (
      id integer primary key,
      map_id text not null references maps(id),
      from_zone text not null,
      to_zone text not null,
      size integer not null,
      expires_at integer not null,
      created_by text not null,
      created_at integer not null,
      updated_at integer not null,
      deleted_at integer
    );
    create index if not exists conn_live on connections(map_id, deleted_at, expires_at);
    -- every change, for contribution stats
    create table if not exists events (
      id integer primary key,
      map_id text not null,
      user text not null,
      kind text not null,
      connection_id integer,
      credited_to text,          -- for flags / route uses: whose entry it was
      reason text,
      at integer not null
    );
    create index if not exists events_map_at on events(map_id, at);
  `);
  // added after the first version: guild home (a Roads hideout zone, usually)
  if (!(db.prepare(`pragma table_info(maps)`).all() as any[]).some((c) => c.name === 'home_zone')) {
    db.exec(`alter table maps add column home_zone text`);
  }
  db.prepare(`insert or ignore into maps (id,name,owner,created_at) values ('main','Main map','system',?)`).run(Date.now());

  const row = (r: any): Connection => ({
    id: r.id, from: r.from_zone, to: r.to_zone, size: r.size as PortalSize,
    expiresAt: r.expires_at, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const logEvent = db.prepare(
    `insert into events (map_id,user,kind,connection_id,credited_to,reason,at) values (?,?,?,?,?,?,?)`,
  );
  const log = (mapId: string, user: string, kind: EventKind | 'route', connId: number | null, credited: string | null = null, reason: string | null = null) =>
    logEvent.run(mapId, user, kind, connId, credited, reason, Date.now());

  return {
    getMap(mapId: string) {
      const m = db.prepare(`select id, name, home_zone from maps where id=?`).get(mapId) as any;
      return m ? { id: m.id as string, name: m.name as string, home: (m.home_zone as string | null) ?? null } : null;
    },
    setHome(mapId: string, zone: string | null) {
      db.prepare(`update maps set home_zone=? where id=?`).run(zone, mapId);
    },

    live(mapId: string, now = Date.now()): Connection[] {
      return db
        .prepare(`select * from connections where map_id=? and deleted_at is null and expires_at>? order by id`)
        .all(mapId, now)
        .map(row);
    },

    /**
     * Add a connection, or refresh it if the same pair is already mapped.
     * A refresh only earns credit when the timer actually moved, so re-entering the same thing can't farm stats.
     */
    upsert(mapId: string, user: string, c: NewConnection): { conn: Connection; result: 'added' | 'verified' | 'unchanged' | 'corrected' } {
      const now = Date.now();
      const expiresAt = now + (c.minutesLeft - (c.seenMinutesAgo ?? 0)) * 60_000;
      const existing = db
        .prepare(
          `select * from connections where map_id=? and deleted_at is null and expires_at>?
           and ((from_zone=? and to_zone=?) or (from_zone=? and to_zone=?))`,
        )
        .get(mapId, now, c.from, c.to, c.to, c.from) as any;
      return db.transaction(() => {
        if (!existing) {
          const info = db
            .prepare(`insert into connections (map_id,from_zone,to_zone,size,expires_at,created_by,created_at,updated_at) values (?,?,?,?,?,?,?,?)`)
            .run(mapId, c.from, c.to, c.size, expiresAt, user, now, now);
          log(mapId, user, 'add', Number(info.lastInsertRowid));
          return { conn: row(db.prepare(`select * from connections where id=?`).get(info.lastInsertRowid)), result: 'added' as const };
        }
        const drift = Math.abs(existing.expires_at - expiresAt);
        const sizeChanged = existing.size !== c.size;
        if (drift < 2 * 60_000 && !sizeChanged) {
          // same timer: confirms it, but no extra credit if it was confirmed in the last 30 minutes
          const recent = db.prepare(`select 1 from events where connection_id=? and kind in ('add','verify','correct') and at>?`).get(existing.id, now - 30 * 60_000);
          if (!recent) log(mapId, user, 'verify', existing.id);
          return { conn: row(existing), result: recent ? ('unchanged' as const) : ('verified' as const) };
        }
        db.prepare(`update connections set expires_at=?, size=?, updated_at=? where id=?`).run(expiresAt, c.size, now, existing.id);
        log(mapId, user, 'correct', existing.id, existing.created_by);
        return { conn: row(db.prepare(`select * from connections where id=?`).get(existing.id)), result: 'corrected' as const };
      })();
    },

    remove(mapId: string, user: string, id: number, reason: DeleteReason) {
      const c = db.prepare(`select * from connections where id=? and map_id=? and deleted_at is null`).get(id, mapId) as any;
      if (!c) return false;
      db.prepare(`update connections set deleted_at=? where id=?`).run(Date.now(), id);
      log(mapId, user, reason === 'wrong' ? 'flag' : 'delete', id, c.created_by, reason);
      return true;
    },

    /** Credit the people whose portals a member actually routed through. */
    routeUsed(mapId: string, user: string, ids: number[]) {
      const get = db.prepare(`select created_by from connections where id=? and map_id=?`);
      for (const id of ids) {
        const c = get.get(id, mapId) as any;
        if (c) log(mapId, user, 'route', id, c.created_by);
      }
    },

    stats(mapId: string, sinceMs: number): MemberStats[] {
      const rows = db
        .prepare(
          `select u.user,
             sum(case when e.kind='add' and e.user=u.user then 1 else 0 end) added,
             sum(case when e.kind='verify' and e.user=u.user then 1 else 0 end) verified,
             sum(case when e.kind='correct' and e.user=u.user then 1 else 0 end) corrected,
             sum(case when e.kind='route' and e.credited_to=u.user and e.user<>u.user then 1 else 0 end) used,
             sum(case when e.kind='flag' and e.credited_to=u.user and e.user<>u.user then 1 else 0 end) flagged
           from (select distinct user from events where map_id=@m and at>=@s
                 union select distinct credited_to from events where map_id=@m and at>=@s and credited_to is not null) u
           join events e on e.map_id=@m and e.at>=@s
           group by u.user`,
        )
        .all({ m: mapId, s: sinceMs }) as any[];
      return rows
        .map((r) => ({
          user: r.user, added: r.added, verified: r.verified, corrected: r.corrected,
          usedInRoutes: r.used, flaggedWrong: r.flagged,
          accuracy: r.added ? Math.max(0, 1 - r.flagged / r.added) : 1,
        }))
        .filter((s) => s.added + s.verified + s.corrected + s.usedInRoutes > 0)
        .sort((a, b) => b.added + b.verified + b.corrected - (a.added + a.verified + a.corrected));
    },
  };
}
export type Db = ReturnType<typeof openDb>;
