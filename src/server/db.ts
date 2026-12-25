import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type { AccessLevel, Connection, DeleteReason, EventKind, FlagReview, Locale, MemberStats, NewConnection, RewardsStatus, SilverAuditEntry, SilverMemberBalance, ZoneNote, ZoneTag, ZoneTagKind } from '../shared/types';
import { LOCALES } from '../shared/types';
import type { PortalSize } from '../shared/parse';
import { DEFAULT_REWARD_SETTINGS, validateRewardSettings, type RewardSettings } from '../shared/rewards';
import { DEFAULT_HOME_ID } from '../shared/reachability';
import { isRoyalZoneOf, zoneById } from '../shared/zones';

export function utcDay(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export interface UserRecord {
  id: string;
  username: string;
  discordName: string;
  portalBind: string | null;
  homeZone: string | null;
  flatView: boolean;
  showAllTimers: boolean;
  locale: Locale | null;
  displayName: string;
  avatar: string | null;
  /** Only ever DISCORD_GUILD_ID (when the user is a member) — the full server list is never fetched or stored. */
  guilds: string[];
  roles: string[];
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
    create table if not exists zone_tags (
      map_id text not null references maps(id),
      zone_id text not null,
      tag text not null check (tag in ('rally', 'danger', 'friendly')),
      updated_by text not null,
      updated_at integer not null,
      primary key (map_id, zone_id)
    );
    create table if not exists silver_ledger (
      id integer primary key,
      map_id text not null references maps(id),
      user_id text not null,
      kind text not null check (kind in ('connection', 'royal_daily', 'payout', 'adjustment')),
      amount integer not null,
      connection_id integer,
      actor_id text,
      day_utc text not null,
      note text,
      created_at integer not null,
      revoked_at integer
    );
    create index if not exists silver_ledger_map_user on silver_ledger(map_id, user_id, revoked_at);
    create index if not exists silver_ledger_map_day on silver_ledger(map_id, kind, day_utc, revoked_at);
  `);
  // Upgrade any pre-existing silver_ledger table that lacks 'adjustment' in its CHECK constraint or actor_id column
  const ledgerSchema = (db.prepare(`select sql from sqlite_master where type='table' and name='silver_ledger'`).get() as any)?.sql as string | undefined;
  if (ledgerSchema && (!ledgerSchema.includes("'adjustment'") || !ledgerSchema.includes('actor_id'))) {
    db.transaction(() => {
      db.exec(`alter table silver_ledger rename to silver_ledger_old`);
      db.exec(`
        create table silver_ledger (
          id integer primary key,
          map_id text not null references maps(id),
          user_id text not null,
          kind text not null check (kind in ('connection', 'royal_daily', 'payout', 'adjustment')),
          amount integer not null,
          connection_id integer,
          actor_id text,
          day_utc text not null,
          note text,
          created_at integer not null,
          revoked_at integer
        );
        insert into silver_ledger (id,map_id,user_id,kind,amount,connection_id,actor_id,day_utc,note,created_at,revoked_at)
        select id,map_id,user_id,kind,amount,connection_id,null,day_utc,note,created_at,revoked_at from silver_ledger_old;
        drop table silver_ledger_old;
        create index if not exists silver_ledger_map_user on silver_ledger(map_id, user_id, revoked_at);
        create index if not exists silver_ledger_map_day on silver_ledger(map_id, kind, day_utc, revoked_at);
      `);
    })();
  }
  // Default home for members who haven't picked their own (null = DEFAULT_HOME_ID). Older databases also have an unused
  // home_zone column from before homes were per-user; its value may be stale, so it isn't read.
  if (!(db.prepare(`pragma table_info(maps)`).all() as any[]).some((c) => c.name === 'default_home')) {
    db.exec(`alter table maps add column default_home text`);
  }
  // Reward rules used to be fixed and always on. Maps from before this column keep those rules; new maps start with
  // rewards off (null = DEFAULT_REWARD_SETTINGS).
  if (!(db.prepare(`pragma table_info(maps)`).all() as any[]).some((c) => c.name === 'reward_settings')) {
    db.transaction(() => {
      db.exec(`alter table maps add column reward_settings text`);
      db.prepare(`update maps set reward_settings=?`).run(JSON.stringify({ ...DEFAULT_REWARD_SETTINGS, enabled: true }));
    })();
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
  if (!userCols.some((c) => c.name === 'locale')) {
    db.exec(`alter table users add column locale text`);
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
  // v1: stop keeping every Discord server a user is in. Wipe the old lists and force a role re-check, which now
  // only asks Discord about DISCORD_GUILD_ID.
  if ((db.pragma('user_version', { simple: true }) as number) < 1) {
    db.transaction(() => {
      db.exec(`update users set guilds_json='[]', guild_owner=0, roles_checked_at=0`);
      db.pragma('user_version = 1');
    })();
  }
  db.exec(`create index if not exists events_route on events(map_id, user, kind, connection_id)`);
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
      locale: (LOCALES as readonly string[]).includes(r.locale) ? (r.locale as Locale) : null,
      displayName: discordName || r.username,
      avatar: (r.avatar as string | null) ?? null,
      guilds: JSON.parse(r.guilds_json || '[]'),
      roles: JSON.parse(r.roles_json || '[]'),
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
  const selectTag = `select t.*, coalesce(u.discord_name, t.updated_by) updated_by_name
                     from zone_tags t left join users u on u.id = t.updated_by`;
  const tagRow = (r: any): ZoneTag => ({
    zoneId: r.zone_id,
    tag: r.tag as ZoneTagKind,
    updatedBy: r.updated_by_name ?? r.updated_by,
    updatedById: r.updated_by,
    updatedAt: r.updated_at,
  });
  // A member's unpaid silver. Can be negative: if silver that was already paid out is later revoked
  // (an approved "wrong" flag), the member owes it back and new rewards fill that first.
  const balanceStmt = db.prepare(`select coalesce(sum(amount), 0) bal from silver_ledger where map_id=? and user_id=? and revoked_at is null`);
  const balanceOf = (mapId: string, userId: string): number => (balanceStmt.get(mapId, userId) as { bal: number }).bal;
  const rewardSettingsStmt = db.prepare(`select reward_settings from maps where id=?`);
  const rewardSettingsOf = (mapId: string): RewardSettings => {
    const raw = (rewardSettingsStmt.get(mapId) as { reward_settings: string | null } | undefined)?.reward_settings;
    if (!raw) return DEFAULT_REWARD_SETTINGS;
    const res = validateRewardSettings(JSON.parse(raw));
    // Unreadable rules: stop paying until an admin saves valid ones again
    return 'settings' in res ? res.settings : DEFAULT_REWARD_SETTINGS;
  };
  const defaultHomeStmt = db.prepare(`select default_home from maps where id=?`);
  const defaultHomeOf = (mapId: string): string => {
    const home = (defaultHomeStmt.get(mapId) as { default_home: string | null } | undefined)?.default_home;
    return home && zoneById.has(home) ? home : DEFAULT_HOME_ID;
  };
  const revokeSilverFor = db.prepare(`update silver_ledger set revoked_at=? where map_id=? and connection_id=? and revoked_at is null`);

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
      accessToken?: string | null;
      refreshToken?: string | null;
      tokenExpiresAt?: number | null;
      rolesCheckedAt?: number;
    }): UserRecord {
      const now = Date.now();
      const checkedAt = u.rolesCheckedAt ?? now;
      db.prepare(
        `insert into users (id,username,discord_name,avatar,guilds_json,roles_json,access_token,refresh_token,token_expires_at,roles_checked_at,updated_at)
         values (?,?,?,?,?,?,?,?,?,?,?)
         on conflict(id) do update set
           username=excluded.username,
           discord_name=excluded.discord_name,
           avatar=excluded.avatar,
           guilds_json=excluded.guilds_json,
           roles_json=excluded.roles_json,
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
    setUserLocale(id: string, locale: Locale | null): UserRecord | null {
      db.prepare(`update users set locale=?, updated_at=? where id=?`).run(locale, Date.now(), id);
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
      const m = db.prepare(`select id, name, default_home from maps where id=?`).get(mapId) as any;
      return m ? { id: m.id as string, name: m.name as string, home: (m.default_home as string | null) ?? null } : null;
    },
    setHome(mapId: string, zone: string | null) {
      db.prepare(`update maps set default_home=? where id=?`).run(zone, mapId);
    },
    setRewardSettings(mapId: string, settings: RewardSettings) {
      db.prepare(`update maps set reward_settings=? where id=?`).run(JSON.stringify(settings), mapId);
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
     * If the map has rewards on (see RewardSettings), every newly added connection earns silver up to a daily limit,
     * wherever it is, and the first person each UTC day whose portal links the map's default home to a Royal zone of
     * the chosen colors earns a separate bonus.
     */
    upsert(
      mapId: string,
      user: string,
      c: NewConnection,
      now = Date.now(),
    ): { conn: Connection; result: 'added' | 'unchanged' | 'corrected'; silverEarned: number; royalBonus: boolean } {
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
          const connId = Number(info.lastInsertRowid);
          log(mapId, user, 'add', connId);

          let silverEarned = 0;
          let royalBonus = false;
          const rewards = rewardSettingsOf(mapId);
          if (user !== 'api' && rewards.enabled) {
            const hoZoneId = defaultHomeOf(mapId);
            const liveRows = db
              .prepare(`select id, from_zone, to_zone, created_by from connections where map_id=? and deleted_at is null and size in (7, 20) and expires_at>? order by id asc`)
              .all(mapId, now) as { id: number; from_zone: string; to_zone: string; created_by: string }[];

            const reachFromHo = (rows: typeof liveRows): Set<string> => {
              const adj = new Map<string, string[]>();
              for (const r of rows) {
                (adj.get(r.from_zone) ?? adj.set(r.from_zone, []).get(r.from_zone)!).push(r.to_zone);
                (adj.get(r.to_zone) ?? adj.set(r.to_zone, []).get(r.to_zone)!).push(r.from_zone);
              }
              const seen = new Set<string>();
              if (!adj.has(hoZoneId)) return seen;
              seen.add(hoZoneId);
              const q = [hoZoneId];
              for (let i = 0; i < q.length; i++) {
                for (const nxt of adj.get(q[i]) ?? []) {
                  if (!seen.has(nxt)) {
                    seen.add(nxt);
                    q.push(nxt);
                  }
                }
              }
              return seen;
            };
            const reachable = reachFromHo(liveRows);

            const day = utcDay(now);
            // Pay for every new portal, wherever it is, up to the daily limit per member per UTC day.
            // No reward if the same pair was already rewarded and that portal hasn't expired yet (delete-and-readd farming).
            const pairAlreadyRewarded = db
              .prepare(
                `select 1 from silver_ledger s
                 join connections prev on prev.id = s.connection_id
                 where s.map_id=? and s.kind='connection' and s.revoked_at is null
                   and prev.id <> ? and prev.expires_at > ?
                   and ((prev.from_zone=? and prev.to_zone=?) or (prev.from_zone=? and prev.to_zone=?))
                 limit 1`,
              )
              .get(mapId, connId, now, c.from, c.to, c.to, c.from);
            const insertLedger = db.prepare(
              `insert into silver_ledger (map_id,user_id,kind,amount,connection_id,day_utc,note,created_at) values (?,?,?,?,?,?,?,?)`,
            );
            if (!pairAlreadyRewarded) {
              const earnedToday = (
                db
                  .prepare(`select coalesce(sum(amount), 0) total from silver_ledger where map_id=? and user_id=? and kind='connection' and day_utc=? and revoked_at is null`)
                  .get(mapId, user, day) as { total: number }
              ).total;
              const award = Math.min(rewards.connectionReward, Math.max(0, (rewards.dailyCap ?? Infinity) - earnedToday));
              if (award > 0) {
                insertLedger.run(mapId, user, 'connection', award, connId, day, null, now);
                silverEarned += award;
              }
            }

            if (rewards.royalBonus > 0 && reachable.size > 0) {
              // Daily Royal bonus (separate from the daily limit): first person each UTC day whose portal makes a Royal
              // zone of a chosen color reachable from HO that wasn't before. A link that already existed doesn't count.
              const reachableBefore = reachFromHo(liveRows.filter((r) => r.id !== connId));
              const newlyLinked = (z: string) =>
                z !== hoZoneId && reachable.has(z) && !reachableBefore.has(z) && isRoyalZoneOf(z, rewards.royalColors);
              let royalZoneId: string | null = newlyLinked(c.from) ? c.from : newlyLinked(c.to) ? c.to : null;
              if (!royalZoneId) {
                for (const nid of reachable) {
                  if (newlyLinked(nid)) { royalZoneId = nid; break; }
                }
              }
              if (royalZoneId) {
                const alreadyClaimed = db
                  .prepare(`select 1 from silver_ledger where map_id=? and kind='royal_daily' and day_utc=? and revoked_at is null limit 1`)
                  .get(mapId, day);
                if (!alreadyClaimed) {
                  const royalName = zoneById.get(royalZoneId)?.name ?? royalZoneId;
                  insertLedger.run(mapId, user, 'royal_daily', rewards.royalBonus, connId, day, royalName, now);
                  silverEarned += rewards.royalBonus;
                  royalBonus = true;
                }
              }
            }
          }

          return {
            conn: row(db.prepare(`${selectConn} where c.id=?`).get(connId)),
            result: 'added' as const,
            silverEarned,
            royalBonus,
          };
        }
        const drift = Math.abs(existing.expires_at - expiresAt);
        const sizeChanged = existing.size !== c.size;
        if (drift < 2 * 60_000 && !sizeChanged) {
          return { conn: row(existing), result: 'unchanged' as const, silverEarned: 0, royalBonus: false };
        }
        db.prepare(`update connections set expires_at=?, size=?, updated_at=? where id=?`).run(expiresAt, c.size, now, existing.id);
        log(mapId, user, 'correct', existing.id, existing.created_by);
        return {
          conn: row(db.prepare(`${selectConn} where c.id=?`).get(existing.id)),
          result: 'corrected' as const,
          silverEarned: 0,
          royalBonus: false,
        };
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
        if (opts?.isAdmin) revokeSilverFor.run(now, mapId, id);
      } else {
        log(mapId, user, 'delete', id, c.created_by, reason);
        // Deleting your own portal gives back its silver, so a made-up entry can't be cashed in and then removed
        // before anyone gets the chance to flag it.
        if (c.created_by === user) revokeSilverFor.run(now, mapId, id);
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
      const now = Date.now();
      return db.transaction(() => {
        const ev = db
          .prepare(`select id, connection_id from events where id=? and map_id=? and kind='flag' and review_status='pending'`)
          .get(eventId, mapId) as any;
        if (!ev) return false;
        db.prepare(`update events set review_status=?, reviewed_by=?, reviewed_at=? where id=?`).run(status, adminId, now, eventId);
        if (decision === 'approve' && ev.connection_id) revokeSilverFor.run(now, mapId, ev.connection_id);
        return true;
      })();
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

    listTags(mapId: string): ZoneTag[] {
      return db
        .prepare(`${selectTag} where t.map_id=? order by t.updated_at desc`)
        .all(mapId)
        .map(tagRow);
    },

    setTag(mapId: string, zoneId: string, tag: ZoneTagKind, userId: string, now = Date.now()): ZoneTag {
      db.prepare(
        `insert into zone_tags (map_id,zone_id,tag,updated_by,updated_at) values (?,?,?,?,?)
         on conflict(map_id,zone_id) do update set tag=excluded.tag, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      ).run(mapId, zoneId, tag, userId, now);
      return tagRow(db.prepare(`${selectTag} where t.map_id=? and t.zone_id=?`).get(mapId, zoneId));
    },

    clearTag(mapId: string, zoneId: string): boolean {
      const info = db.prepare(`delete from zone_tags where map_id=? and zone_id=?`).run(mapId, zoneId);
      return info.changes > 0;
    },

    /** Credit the people whose portals a member actually routed through. */
    routeUsed(mapId: string, user: string, ids: number[]) {
      const get = db.prepare(`select created_by from connections where id=? and map_id=?`);
      const already = db.prepare(`select 1 from events where map_id=? and user=? and kind='route' and connection_id=? limit 1`);
      for (const id of new Set(ids)) {
        const c = get.get(id, mapId) as any;
        // Each member credits a portal once, so the leaderboard can't be pumped by resending the same route
        if (c && !already.get(mapId, user, id)) log(mapId, user, 'route', id, c.created_by);
      }
    },

    rewardsStatus(mapId: string, userId: string, now = Date.now()): RewardsStatus {
      const day = utcDay(now);
      const myBalance = balanceOf(mapId, userId);
      const myTodayConnectionSilver = (
        db
          .prepare(
            `select coalesce(sum(amount), 0) total from silver_ledger
             where map_id=? and user_id=? and kind='connection' and day_utc=? and revoked_at is null`,
          )
          .get(mapId, userId, day) as any
      ).total as number;
      const royal = db
        .prepare(
          `select s.user_id, coalesce(u.discord_name, s.user_id) user_name, s.note, s.amount, s.created_at
           from silver_ledger s
           left join users u on u.id = s.user_id
           where s.map_id=? and s.kind='royal_daily' and s.day_utc=? and s.revoked_at is null
           order by s.id asc limit 1`,
        )
        .get(mapId, day) as any;
      return {
        dayUtc: day,
        settings: rewardSettingsOf(mapId),
        homeZoneId: defaultHomeOf(mapId),
        myBalance,
        myTodayConnectionSilver,
        royalClaimedBy: royal
          ? { userId: royal.user_id, user: royal.user_name, zoneName: royal.note ?? null, amount: royal.amount, at: royal.created_at }
          : null,
      };
    },

    adjustSilver(
      mapId: string,
      userId: string,
      adminId: string,
      delta: number,
      opts: { kind?: 'payout' | 'adjustment'; note?: string; now?: number } = {},
    ): { ok: true; entry: SilverAuditEntry; balance: number } | { ok: false; error: string } {
      const amount = Math.round(delta);
      if (!Number.isFinite(amount) || amount === 0) return { ok: false, error: 'Amount must be non-zero' };
      const kind: 'payout' | 'adjustment' = opts.kind === 'payout' ? 'payout' : 'adjustment';
      if (kind === 'payout' && amount > 0) return { ok: false, error: 'Payout amount must be negative' };
      const now = opts.now ?? Date.now();
      const note = (opts.note ?? '').trim().slice(0, 200) || (kind === 'payout' ? 'In-game payout' : '');
      if (kind === 'adjustment' && !note) return { ok: false, error: 'Please include a short reason for the adjustment' };

      return db.transaction(() => {
        const curBal = balanceOf(mapId, userId);
        const nextBal = curBal + amount;
        if (amount < 0 && nextBal < 0) {
          return { ok: false as const, error: `Cannot reduce balance below 0 (current balance: ${curBal.toLocaleString()})` };
        }
        const info = db
          .prepare(
            `insert into silver_ledger (map_id,user_id,kind,amount,connection_id,actor_id,day_utc,note,created_at) values (?,?,?,?,?,?,?,?,?)`,
          )
          .run(mapId, userId, kind, amount, null, adminId, utcDay(now), note, now);
        const row = db
          .prepare(
            `select s.id, s.user_id, coalesce(u.discord_name, s.user_id) user_name,
                    s.kind, s.amount, s.actor_id, coalesce(a.discord_name, s.actor_id, 'Admin') actor_name,
                    s.note, s.created_at
             from silver_ledger s
             left join users u on u.id = s.user_id
             left join users a on a.id = s.actor_id
             where s.id=?`,
          )
          .get(info.lastInsertRowid) as any;
        return {
          ok: true as const,
          entry: {
            id: row.id,
            userId: row.user_id,
            user: row.user_name,
            kind: row.kind,
            amount: row.amount,
            actorId: row.actor_id ?? null,
            actor: row.actor_name,
            note: row.note ?? null,
            createdAt: row.created_at,
          },
          balance: nextBal,
        };
      })();
    },

    silverAudit(mapId: string, opts: { userId?: string; limit?: number } = {}): SilverAuditEntry[] {
      const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
      const rows = db
        .prepare(
          `select s.id, s.user_id, coalesce(u.discord_name, s.user_id) user_name,
                  s.kind, s.amount, s.actor_id, coalesce(a.discord_name, s.actor_id, 'Admin') actor_name,
                  s.note, s.created_at
           from silver_ledger s
           left join users u on u.id = s.user_id
           left join users a on a.id = s.actor_id
           where s.map_id=@m and (@u is null or s.user_id=@u) and s.kind in ('payout','adjustment') and s.revoked_at is null
           order by s.created_at desc, s.id desc
           limit @limit`,
        )
        .all({ m: mapId, u: opts.userId ?? null, limit }) as any[];
      return rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        user: r.user_name,
        kind: r.kind,
        amount: r.amount,
        actorId: r.actor_id ?? null,
        actor: r.actor_name,
        note: r.note ?? null,
        createdAt: r.created_at,
      }));
    },

    silverMembers(mapId: string): SilverMemberBalance[] {
      const rows = db
        .prepare(
          `select m.user_id,
                  coalesce(u.discord_name, m.user_id) user_name,
                  coalesce(b.balance, 0) balance
           from (
             select id user_id from users
             union select distinct user user_id from events where map_id=@m
             union select distinct user_id from silver_ledger where map_id=@m
           ) m
           left join users u on u.id = m.user_id
           left join (
             select user_id, sum(amount) balance
             from silver_ledger
             where map_id=@m and revoked_at is null
             group by user_id
           ) b on b.user_id = m.user_id
           where m.user_id <> 'api'
           order by coalesce(b.balance, 0) desc, lower(coalesce(u.discord_name, m.user_id)) asc`,
        )
        .all({ m: mapId }) as any[];
      return rows.map((r) => ({
        userId: r.user_id,
        user: r.user_name,
        balance: r.balance as number,
      }));
    },

    stats(mapId: string, sinceMs: number): MemberStats[] {
      const eventRows = db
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
           where u.user <> 'api'
           group by u.user`,
        )
        .all({ m: mapId, s: sinceMs }) as any[];

      const silverRows = db
        .prepare(
          `select s.user_id,
             coalesce(usr.discord_name, s.user_id) user,
             coalesce(sum(s.amount), 0) balance,
             coalesce(sum(case when s.created_at>=@s and s.kind in ('connection','royal_daily') then s.amount else 0 end), 0) earned,
             sum(case when s.created_at>=@s and s.kind='royal_daily' then 1 else 0 end) royals
           from silver_ledger s
           left join users usr on usr.id = s.user_id
           where s.map_id=@m and s.revoked_at is null and s.user_id <> 'api'
           group by s.user_id`,
        )
        .all({ m: mapId, s: sinceMs }) as any[];

      const byUser = new Map<string, MemberStats>();
      for (const r of eventRows) {
        byUser.set(r.user_id, {
          userId: r.user_id,
          user: r.user,
          added: r.added,
          corrected: r.corrected,
          usedInRoutes: r.used,
          flaggedWrong: r.flagged,
          accuracy: r.added ? Math.max(0, 1 - r.flagged / r.added) : 1,
          silverBalance: 0,
          silverEarned: 0,
          royalBonuses: 0,
        });
      }
      for (const s of silverRows) {
        const balance = s.balance as number;
        const existing = byUser.get(s.user_id);
        if (existing) {
          existing.silverBalance = balance;
          existing.silverEarned = s.earned;
          existing.royalBonuses = s.royals;
        } else if (balance !== 0 || s.earned > 0) {
          byUser.set(s.user_id, {
            userId: s.user_id,
            user: s.user,
            added: 0,
            corrected: 0,
            usedInRoutes: 0,
            flaggedWrong: 0,
            accuracy: 1,
            silverBalance: balance,
            silverEarned: s.earned,
            royalBonuses: s.royals,
          });
        }
      }
      return [...byUser.values()]
        .filter((s) => s.added + s.corrected + s.usedInRoutes > 0 || s.silverBalance !== 0 || s.silverEarned > 0)
        .sort((a, b) => (b.added + b.corrected) - (a.added + a.corrected) || b.silverBalance - a.silverBalance);
    },
  };
}
export type Db = ReturnType<typeof openDb>;
