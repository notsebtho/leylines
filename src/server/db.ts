import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type { AccessLevel, Connection, DeleteReason, EventKind, FlagReview, MemberStats, NewConnection, ZoneNote } from '../shared/types';
import type { PortalSize } from '../shared/parse';

export interface UserRecord {
  id: string;
  username: string;
  discordName: string;
  portalBind: string | null;
  homeZone: string | null;
  flatView: boolean;
  showAllTimers: boolean;
  displayName: string;
  avatar: string | null;
  guilds: string[];
  roles: string[];
  guildOwner: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  tokenExpiresAt: number | null;
  rolesCheckedAt: number;
  updatedAt: number;
}

export interface AccessRule {
  subjectType: 'guild' | 'role' | 'user';
  subjectId: string;
  level: Exclude<AccessLevel, 'none'>;
}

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
    create table if not exists users (
      id text primary key,
      username text not null,
      discord_name text not null,
      ign text,
      avatar text,
      guilds_json text not null default '[]',
      roles_json text not null default '[]',
      guild_owner integer not null default 0,
      updated_at integer not null
    );
    create table if not exists sessions (
      token text primary key,
      user_id text not null references users(id) on delete cascade,
      expires_at integer not null,
      created_at integer not null
    );
    create index if not exists sessions_expires on sessions(expires_at);
    create table if not exists zone_notes (
      id integer primary key,
      map_id text not null references maps(id),
      zone_id text not null,
      body text not null,
      created_by text not null,
      created_at integer not null,
      deleted_at integer
    );
    create index if not exists zone_notes_map_zone on zone_notes(map_id, deleted_at, zone_id, created_at);
  `);
  // added after the first version: guild home (a Roads hideout zone, usually)
  if (!(db.prepare(`pragma table_info(maps)`).all() as any[]).some((c) => c.name === 'home_zone')) {
    db.exec(`alter table maps add column home_zone text`);
  }
  const userCols = db.prepare(`pragma table_info(users)`).all() as any[];
  if (!userCols.some((c) => c.name === 'portal_bind')) {
    db.exec(`alter table users add column portal_bind text`);
  }
  if (!userCols.some((c) => c.name === 'home_zone')) {
    db.exec(`alter table users add column home_zone text`);
  }
  if (!userCols.some((c) => c.name === 'access_token')) {
    db.exec(`alter table users add column access_token text`);
  }
  if (!userCols.some((c) => c.name === 'refresh_token')) {
    db.exec(`alter table users add column refresh_token text`);
  }
  if (!userCols.some((c) => c.name === 'token_expires_at')) {
    db.exec(`alter table users add column token_expires_at integer`);
  }
  if (!userCols.some((c) => c.name === 'roles_checked_at')) {
    db.exec(`alter table users add column roles_checked_at integer`);
  }
  if (!userCols.some((c) => c.name === 'flat_view')) {
    db.exec(`alter table users add column flat_view integer not null default 0`);
  }
  if (!userCols.some((c) => c.name === 'show_all_timers')) {
    db.exec(`alter table users add column show_all_timers integer not null default 0`);
  }
  const eventCols = db.prepare(`pragma table_info(events)`).all() as any[];
  if (!eventCols.some((c) => c.name === 'review_status')) {
    db.exec(`alter table events add column review_status text`);
    // Preserve any historical pre-migration flags as already approved
    db.exec(`update events set review_status='approved' where kind='flag' and review_status is null`);
  }
  if (!eventCols.some((c) => c.name === 'reviewed_by')) {
    db.exec(`alter table events add column reviewed_by text`);
  }
  if (!eventCols.some((c) => c.name === 'reviewed_at')) {
    db.exec(`alter table events add column reviewed_at integer`);
  }
  db.prepare(`insert or ignore into maps (id,name,owner,created_at) values ('main','Main map','system',?)`).run(Date.now());

  const row = (r: any): Connection => ({
    id: r.id, from: r.from_zone, to: r.to_zone, size: r.size as PortalSize,
    expiresAt: r.expires_at, createdBy: r.created_by_name ?? r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
  });
  const userRow = (r: any): UserRecord => {
    const portalBind = (r.portal_bind as string | null) ?? null;
    const homeZone = (r.home_zone as string | null) ?? null;
    const discordName = r.discord_name as string;
    return {
      id: r.id,
      username: r.username,
      discordName,
      portalBind,
      homeZone,
      flatView: Boolean(r.flat_view),
      showAllTimers: Boolean(r.show_all_timers),
      displayName: discordName || r.username,
      avatar: (r.avatar as string | null) ?? null,
      guilds: JSON.parse(r.guilds_json || '[]'),
      roles: JSON.parse(r.roles_json || '[]'),
      guildOwner: Boolean(r.guild_owner),
      accessToken: (r.access_token as string | null) ?? null,
      refreshToken: (r.refresh_token as string | null) ?? null,
      tokenExpiresAt: typeof r.token_expires_at === 'number' ? r.token_expires_at : null,
      rolesCheckedAt: typeof r.roles_checked_at === 'number' ? r.roles_checked_at : (r.updated_at as number),
      updatedAt: r.updated_at,
    };
  };
  const selectConn = `select c.*, coalesce(u.discord_name, c.created_by) created_by_name
                      from connections c left join users u on u.id = c.created_by`;
  const selectNote = `select n.*, coalesce(u.discord_name, n.created_by) created_by_name
                      from zone_notes n left join users u on u.id = n.created_by`;
  const noteRow = (r: any): ZoneNote => ({
    id: r.id,
    zoneId: r.zone_id,
    body: r.body,
    createdBy: r.created_by_name ?? r.created_by,
    createdById: r.created_by,
    createdAt: r.created_at,
  });
  const logEvent = db.prepare(
    `insert into events (map_id,user,kind,connection_id,credited_to,reason,at,review_status,reviewed_by,reviewed_at) values (?,?,?,?,?,?,?,?,?,?)`,
  );
  const log = (
    mapId: string,
    user: string,
    kind: EventKind | 'route',
    connId: number | null,
    credited: string | null = null,
    reason: string | null = null,
    review?: { status: 'pending' | 'approved' | 'dismissed'; reviewedBy?: string | null; reviewedAt?: number | null },
  ) =>
    logEvent.run(
      mapId,
      user,
      kind,
      connId,
      credited,
      reason,
      Date.now(),
      review?.status ?? null,
      review?.reviewedBy ?? null,
      review?.reviewedAt ?? null,
    );

  return {
    upsertUser(u: {
      id: string;
      username: string;
      discordName: string;
      avatar: string | null;
      guilds: string[];
      roles: string[];
      guildOwner: boolean;
      accessToken?: string | null;
      refreshToken?: string | null;
      tokenExpiresAt?: number | null;
      rolesCheckedAt?: number;
    }): UserRecord {
      const now = Date.now();
      const checkedAt = u.rolesCheckedAt ?? now;
      db.prepare(
        `insert into users (id,username,discord_name,avatar,guilds_json,roles_json,guild_owner,access_token,refresh_token,token_expires_at,roles_checked_at,updated_at)
         values (?,?,?,?,?,?,?,?,?,?,?,?)
         on conflict(id) do update set
           username=excluded.username,
           discord_name=excluded.discord_name,
           avatar=excluded.avatar,
           guilds_json=excluded.guilds_json,
           roles_json=excluded.roles_json,
           guild_owner=excluded.guild_owner,
           access_token=coalesce(excluded.access_token, users.access_token),
           refresh_token=coalesce(excluded.refresh_token, users.refresh_token),
           token_expires_at=coalesce(excluded.token_expires_at, users.token_expires_at),
           roles_checked_at=excluded.roles_checked_at,
           updated_at=excluded.updated_at`,
      ).run(
        u.id,
        u.username,
        u.discordName,
        u.avatar,
        JSON.stringify(u.guilds),
        JSON.stringify(u.roles),
        u.guildOwner ? 1 : 0,
        u.accessToken ?? null,
        u.refreshToken ?? null,
        u.tokenExpiresAt ?? null,
        checkedAt,
        now,
      );
      return userRow(db.prepare(`select * from users where id=?`).get(u.id));
    },
    updateUserDiscordAuth(
      id: string,
      patch: {
        guilds?: string[];
        roles?: string[];
        guildOwner?: boolean;
        discordName?: string;
        accessToken?: string | null;
        refreshToken?: string | null;
        tokenExpiresAt?: number | null;
        rolesCheckedAt: number;
      },
    ): UserRecord | null {
      const cur = this.getUser(id);
      if (!cur) return null;
      const now = Date.now();
      db.prepare(
        `update users set
           discord_name=?,
           guilds_json=?,
           roles_json=?,
           guild_owner=?,
           access_token=?,
           refresh_token=?,
           token_expires_at=?,
           roles_checked_at=?,
           updated_at=?
         where id=?`,
      ).run(
        patch.discordName ?? cur.discordName,
        JSON.stringify(patch.guilds ?? cur.guilds),
        JSON.stringify(patch.roles ?? cur.roles),
        (patch.guildOwner ?? cur.guildOwner) ? 1 : 0,
        patch.accessToken !== undefined ? patch.accessToken : cur.accessToken,
        patch.refreshToken !== undefined ? patch.refreshToken : cur.refreshToken,
        patch.tokenExpiresAt !== undefined ? patch.tokenExpiresAt : cur.tokenExpiresAt,
        patch.rolesCheckedAt,
        now,
        id,
      );
      return this.getUser(id);
    },
    touchRolesCheckedAt(id: string, checkedAt: number) {
      db.prepare(`update users set roles_checked_at=? where id=?`).run(checkedAt, id);
    },
    getUser(id: string): UserRecord | null {
      const r = db.prepare(`select * from users where id=?`).get(id);
      return r ? userRow(r) : null;
    },
    setUserPortalBind(id: string, portalBind: string | null): UserRecord | null {
      db.prepare(`update users set portal_bind=?, updated_at=? where id=?`).run(portalBind, Date.now(), id);
      return this.getUser(id);
    },
    setUserHome(id: string, homeZone: string | null): UserRecord | null {
      db.prepare(`update users set home_zone=?, updated_at=? where id=?`).run(homeZone, Date.now(), id);
      return this.getUser(id);
    },
    setUserFlatView(id: string, flatView: boolean): UserRecord | null {
      db.prepare(`update users set flat_view=?, updated_at=? where id=?`).run(flatView ? 1 : 0, Date.now(), id);
      return this.getUser(id);
    },
    setUserShowAllTimers(id: string, showAllTimers: boolean): UserRecord | null {
      db.prepare(`update users set show_all_timers=?, updated_at=? where id=?`).run(showAllTimers ? 1 : 0, Date.now(), id);
      return this.getUser(id);
    },
    createSession(userId: string, ttlMs = 30 * 86_400_000): string {
      const now = Date.now();
      db.prepare(`delete from sessions where expires_at<=?`).run(now);
      const token = crypto.randomBytes(32).toString('hex');
      db.prepare(`insert into sessions (token,user_id,expires_at,created_at) values (?,?,?,?)`).run(token, userId, now + ttlMs, now);
      return token;
    },
    getSessionUser(token: string, now = Date.now()): UserRecord | null {
      const r = db
        .prepare(`select u.* from sessions s join users u on u.id=s.user_id where s.token=? and s.expires_at>?`)
        .get(token, now);
      return r ? userRow(r) : null;
    },
    deleteSession(token: string) {
      db.prepare(`delete from sessions where token=?`).run(token);
    },
    getAccessRules(mapId: string): AccessRule[] {
      return (db.prepare(`select subject_type, subject_id, level from map_access where map_id=?`).all(mapId) as any[]).map((r) => ({
        subjectType: r.subject_type,
        subjectId: r.subject_id,
        level: r.level,
      }));
    },

    getMap(mapId: string) {
      const m = db.prepare(`select id, name, home_zone from maps where id=?`).get(mapId) as any;
      return m ? { id: m.id as string, name: m.name as string, home: (m.home_zone as string | null) ?? null } : null;
    },
    setHome(mapId: string, zone: string | null) {
      db.prepare(`update maps set home_zone=? where id=?`).run(zone, mapId);
    },

    legacySizeTwo(mapId?: string): { id: number; mapId: string; from: string; to: string; expiresAt: number }[] {
      const sql = mapId
        ? `select id, map_id, from_zone, to_zone, expires_at from connections where size=2 and deleted_at is null and map_id=? order by id`
        : `select id, map_id, from_zone, to_zone, expires_at from connections where size=2 and deleted_at is null order by id`;
      const rows = (mapId ? db.prepare(sql).all(mapId) : db.prepare(sql).all()) as any[];
      return rows.map((r) => ({ id: r.id, mapId: r.map_id, from: r.from_zone, to: r.to_zone, expiresAt: r.expires_at }));
    },

    live(mapId: string, now = Date.now(), ghostMs = 5 * 60_000): Connection[] {
      return db
        .prepare(`${selectConn} where c.map_id=? and c.deleted_at is null and c.size in (7, 20) and c.expires_at>? order by c.id`)
        .all(mapId, now - ghostMs)
        .map(row);
    },

    /**
     * Add a connection, or fix it if the same pair is already mapped with a different timer (> ~1 min) or size.
     * Re-entering an unchanged portal does not earn stats credit.
     */
    upsert(mapId: string, user: string, c: NewConnection): { conn: Connection; result: 'added' | 'unchanged' | 'corrected' } {
      const now = Date.now();
      const expiresAt = now + (c.minutesLeft - (c.seenMinutesAgo ?? 0)) * 60_000;
      const existing = db
        .prepare(
          `${selectConn} where c.map_id=? and c.deleted_at is null and c.expires_at>?
           and ((c.from_zone=? and c.to_zone=?) or (c.from_zone=? and c.to_zone=?))`,
        )
        .get(mapId, now, c.from, c.to, c.to, c.from) as any;
      return db.transaction(() => {
        if (!existing) {
          const info = db
            .prepare(`insert into connections (map_id,from_zone,to_zone,size,expires_at,created_by,created_at,updated_at) values (?,?,?,?,?,?,?,?)`)
            .run(mapId, c.from, c.to, c.size, expiresAt, user, now, now);
          log(mapId, user, 'add', Number(info.lastInsertRowid));
          return { conn: row(db.prepare(`${selectConn} where c.id=?`).get(info.lastInsertRowid)), result: 'added' as const };
        }
        const drift = Math.abs(existing.expires_at - expiresAt);
        const sizeChanged = existing.size !== c.size;
        if (drift < 2 * 60_000 && !sizeChanged) {
          return { conn: row(existing), result: 'unchanged' as const };
        }
        db.prepare(`update connections set expires_at=?, size=?, updated_at=? where id=?`).run(expiresAt, c.size, now, existing.id);
        log(mapId, user, 'correct', existing.id, existing.created_by);
        return { conn: row(db.prepare(`${selectConn} where c.id=?`).get(existing.id)), result: 'corrected' as const };
      })();
    },

    remove(mapId: string, user: string, id: number, reason: DeleteReason, opts?: { isAdmin?: boolean }) {
      const c = db.prepare(`select * from connections where id=? and map_id=? and deleted_at is null`).get(id, mapId) as any;
      if (!c) return false;
      const now = Date.now();
      db.prepare(`update connections set deleted_at=? where id=?`).run(now, id);
      if (reason === 'wrong' && c.created_by !== user) {
        log(
          mapId,
          user,
          'flag',
          id,
          c.created_by,
          reason,
          opts?.isAdmin
            ? { status: 'approved', reviewedBy: user, reviewedAt: now }
            : { status: 'pending' },
        );
      } else {
        log(mapId, user, 'delete', id, c.created_by, reason);
      }
      return true;
    },

    pendingFlags(mapId: string): FlagReview[] {
      const rows = db
        .prepare(
          `select e.id, e.connection_id, e.at,
                  e.user flagger_id, coalesce(uf.discord_name, e.user) flagger_name,
                  e.credited_to creator_id, coalesce(uc.discord_name, e.credited_to) creator_name,
                  c.from_zone, c.to_zone, c.size
           from events e
           left join connections c on c.id = e.connection_id
           left join users uf on uf.id = e.user
           left join users uc on uc.id = e.credited_to
           where e.map_id=? and e.kind='flag' and e.review_status='pending'
           order by e.at desc`,
        )
        .all(mapId) as any[];
      return rows.map((r) => ({
        id: r.id,
        connectionId: r.connection_id ?? null,
        from: r.from_zone ?? null,
        to: r.to_zone ?? null,
        size: (r.size as PortalSize | null) ?? null,
        flaggedBy: r.flagger_name,
        flaggedById: r.flagger_id,
        createdBy: r.creator_name,
        createdById: r.creator_id,
        flaggedAt: r.at,
      }));
    },

    reviewFlag(mapId: string, eventId: number, adminId: string, decision: 'approve' | 'dismiss'): boolean {
      const status = decision === 'approve' ? 'approved' : 'dismissed';
      const info = db
        .prepare(
          `update events
           set review_status=?, reviewed_by=?, reviewed_at=?
           where id=? and map_id=? and kind='flag' and review_status='pending'`,
        )
        .run(status, adminId, Date.now(), eventId, mapId);
      return info.changes > 0;
    },

    listNotes(mapId: string, zoneId?: string): ZoneNote[] {
      if (zoneId) {
        return db
          .prepare(`${selectNote} where n.map_id=? and n.zone_id=? and n.deleted_at is null order by n.created_at desc, n.id desc`)
          .all(mapId, zoneId)
          .map(noteRow);
      }
      return db
        .prepare(`${selectNote} where n.map_id=? and n.deleted_at is null order by n.created_at desc, n.id desc`)
        .all(mapId)
        .map(noteRow);
    },

    addNote(mapId: string, userId: string, zoneId: string, body: string): ZoneNote {
      const now = Date.now();
      const cleaned = body.trim().slice(0, 500);
      const info = db
        .prepare(`insert into zone_notes (map_id,zone_id,body,created_by,created_at) values (?,?,?,?,?)`)
        .run(mapId, zoneId, cleaned, userId, now);
      return noteRow(db.prepare(`${selectNote} where n.id=?`).get(info.lastInsertRowid));
    },

    deleteNote(mapId: string, id: number, actorId: string, isAdmin: boolean): { ok: true; zoneId: string } | { ok: false; forbidden?: boolean } {
      const n = db.prepare(`select id, zone_id, created_by from zone_notes where id=? and map_id=? and deleted_at is null`).get(id, mapId) as any;
      if (!n) return { ok: false };
      if (!isAdmin && n.created_by !== actorId) return { ok: false, forbidden: true };
      db.prepare(`update zone_notes set deleted_at=? where id=?`).run(Date.now(), id);
      return { ok: true, zoneId: n.zone_id };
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
          `select u.user user_id,
             coalesce(usr.discord_name, u.user) user,
             sum(case when e.kind='add' and e.user=u.user then 1 else 0 end) added,
             sum(case when e.kind='correct' and e.user=u.user then 1 else 0 end) corrected,
             sum(case when e.kind='route' and e.credited_to=u.user and e.user<>u.user then 1 else 0 end) used,
             sum(case when e.kind='flag' and e.review_status='approved' and e.credited_to=u.user and e.user<>u.user then 1 else 0 end) flagged
           from (select distinct user from events where map_id=@m and at>=@s
                 union select distinct credited_to from events where map_id=@m and at>=@s and credited_to is not null) u
           left join users usr on usr.id = u.user
           join events e on e.map_id=@m and e.at>=@s
           group by u.user`,
        )
        .all({ m: mapId, s: sinceMs }) as any[];
      return rows
        .map((r) => ({
          userId: r.user_id, user: r.user, added: r.added, corrected: r.corrected,
          usedInRoutes: r.used, flaggedWrong: r.flagged,
          accuracy: r.added ? Math.max(0, 1 - r.flagged / r.added) : 1,
        }))
        .filter((s) => s.added + s.corrected + s.usedInRoutes > 0)
        .sort((a, b) => b.added + b.corrected - (a.added + a.corrected));
    },
  };
}
export type Db = ReturnType<typeof openDb>;
