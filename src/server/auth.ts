import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccessLevel, AuthUser } from '../shared/types';
import { PORTAL_BIND_IDS } from '../shared/route';
import { zoneById } from '../shared/zones';
import type { AccessRule, Db, UserRecord } from './db';

const SESSION_COOKIE = 'leylines_session';
const STATE_COOKIE = 'leylines_oauth_state';
const SESSION_TTL_SEC = 30 * 86_400;
const DISCORD_API = 'https://discord.com/api/v10';
export const ROLE_REFRESH_TTL_MS = 3 * 60_000;
const MANUAL_REFRESH_COOLDOWN_MS = 10_000;
const TOKEN_RENEW_SKEW_MS = 5 * 60_000;
const TRANSIENT_BACKOFF_MS = 60_000;

const RANK: Record<AccessLevel, number> = { none: 0, view: 1, edit: 2, admin: 3 };
const maxLevel = (a: AccessLevel, b: AccessLevel): AccessLevel => (RANK[a] >= RANK[b] ? a : b);
const splitIds = (v: string | undefined): string[] =>
  (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export interface AuthConfig {
  authMode: 'discord' | 'dev';
  clientId: string;
  clientSecret: string;
  apiKey: string;
  publicUrl: string;
  redirectUri: string;
  guildId: string;
  viewRoleIds: string[];
  editRoleIds: string[];
  adminRoleIds: string[];
  adminUserIds: string[];
  isProd: boolean;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const clientId = env.DISCORD_CLIENT_ID?.trim() || '';
  const clientSecret = env.DISCORD_CLIENT_SECRET?.trim() || '';
  const isProd = env.NODE_ENV === 'production';
  return {
    authMode: (clientId && clientSecret) || isProd ? 'discord' : 'dev',
    clientId,
    clientSecret,
    apiKey: env.API_KEY?.trim() || '',
    publicUrl: (env.PUBLIC_URL?.trim() || '').replace(/\/$/, ''),
    redirectUri: env.DISCORD_REDIRECT_URI?.trim() || '',
    guildId: env.DISCORD_GUILD_ID?.trim() || '',
    viewRoleIds: splitIds(env.DISCORD_VIEW_ROLE_IDS),
    editRoleIds: splitIds(env.DISCORD_EDIT_ROLE_IDS),
    adminRoleIds: splitIds(env.DISCORD_ADMIN_ROLE_IDS),
    adminUserIds: splitIds(env.DISCORD_ADMIN_USER_IDS),
    isProd,
  };
}

export function evaluateAccess(user: UserRecord, cfg: AuthConfig, dbRules: AccessRule[]): AccessLevel {
  let level: AccessLevel = 'none';
  if (cfg.adminUserIds.includes(user.id)) level = 'admin';

  for (const r of dbRules) {
    if (
      (r.subjectType === 'user' && r.subjectId === user.id) ||
      (r.subjectType === 'guild' && user.guilds.includes(r.subjectId)) ||
      (r.subjectType === 'role' && user.roles.includes(r.subjectId))
    ) {
      level = maxLevel(level, r.level);
    }
  }

  if (cfg.guildId && user.guilds.includes(cfg.guildId)) {
    if (user.guildOwner) level = maxLevel(level, 'admin');
    const hasRoleGates = cfg.viewRoleIds.length > 0 || cfg.editRoleIds.length > 0 || cfg.adminRoleIds.length > 0;
    if (cfg.adminRoleIds.some((id) => user.roles.includes(id))) level = maxLevel(level, 'admin');
    if (cfg.editRoleIds.some((id) => user.roles.includes(id))) level = maxLevel(level, 'edit');
    if (cfg.viewRoleIds.some((id) => user.roles.includes(id))) level = maxLevel(level, 'view');
    if (!hasRoleGates) level = maxLevel(level, 'edit');
  }

  return level;
}

export function hasAccess(level: AccessLevel, required: Exclude<AccessLevel, 'none'>): boolean {
  return RANK[level] >= RANK[required];
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function serializeCookie(name: string, value: string, opts: { maxAge: number; path: string; secure: boolean }): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path}`,
    `Max-Age=${opts.maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

function appendCookie(reply: FastifyReply, cookie: string) {
  const prev = reply.getHeader('set-cookie');
  if (!prev) reply.header('set-cookie', cookie);
  else if (Array.isArray(prev)) reply.header('set-cookie', [...prev, cookie]);
  else reply.header('set-cookie', [String(prev), cookie]);
}

function isHttps(req: FastifyRequest, cfg: AuthConfig): boolean {
  if (cfg.publicUrl.startsWith('https://')) return true;
  if (cfg.isProd) return true;
  return req.protocol === 'https';
}

function originOf(req: FastifyRequest, cfg: AuthConfig): string {
  if (cfg.publicUrl) return cfg.publicUrl;
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:5173';
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
  return `${proto}://${host}`;
}

function redirectUriOf(req: FastifyRequest, cfg: AuthConfig): string {
  return cfg.redirectUri || `${originOf(req, cfg)}/api/auth/discord/callback`;
}

function avatarUrlOf(u: UserRecord): string | null {
  return u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null;
}

function toAuthUser(u: UserRecord, access: AccessLevel): AuthUser {
  return {
    id: u.id,
    username: u.username,
    discordName: u.discordName,
    portalBind: u.portalBind,
    homeZone: u.homeZone,
    flatView: u.flatView,
    showAllTimers: u.showAllTimers,
    displayName: u.displayName,
    avatarUrl: avatarUrlOf(u),
    access,
  };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

async function discordGet<T>(
  path: string,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ status: number; data: T | null }> {
  try {
    const res = await fetchFn(`${DISCORD_API}${path}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: (await res.json()) as T };
  } catch {
    return { status: 0, data: null };
  }
}

interface DiscordTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
}

function extractApiKey(req: FastifyRequest): string | null {
  const direct = req.headers['x-api-key'];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const authz = req.headers.authorization;
  if (typeof authz === 'string') {
    const m = authz.match(/^Bearer\s+(.+)$/i);
    if (m?.[1]?.trim()) return m[1].trim();
  }
  return null;
}

export interface CreateAuthOptions {
  roleRefreshTtlMs?: number;
  manualRefreshCooldownMs?: number;
  fetchFn?: typeof fetch;
}

export function createAuth(db: Db, cfg: AuthConfig, opts: CreateAuthOptions = {}) {
  const roleRefreshTtlMs = opts.roleRefreshTtlMs ?? ROLE_REFRESH_TTL_MS;
  const manualCooldownMs = opts.manualRefreshCooldownMs ?? MANUAL_REFRESH_COOLDOWN_MS;
  const fetchFn = opts.fetchFn ?? fetch;
  const inFlightRefresh = new Map<string, Promise<UserRecord>>();

  const resolveSessionUser = (req: FastifyRequest): UserRecord | null => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    return token ? db.getSessionUser(token) : null;
  };

  /** Exchange a stored Discord refresh_token for a fresh access_token + refresh_token pair. */
  const renewDiscordToken = async (
    refreshToken: string,
  ): Promise<{ ok: true; accessToken: string; refreshToken: string; tokenExpiresAt: number } | { ok: false; revoked: boolean }> => {
    if (!cfg.clientId || !cfg.clientSecret) return { ok: false, revoked: false };
    try {
      const res = await fetchFn(`${DISCORD_API}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
      });
      if (!res.ok) {
        return { ok: false, revoked: res.status === 400 || res.status === 401 };
      }
      const data = (await res.json()) as DiscordTokenResponse;
      if (!data.access_token) return { ok: false, revoked: false };
      return {
        ok: true,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || refreshToken,
        tokenExpiresAt: Date.now() + Math.max(60, Number(data.expires_in ?? 604_800)) * 1000,
      };
    } catch {
      return { ok: false, revoked: false };
    }
  };

  /**
   * Re-fetch a user's Discord guild membership and roles when stale (> roleRefreshTtlMs)
   * or explicitly requested (subject to manualCooldownMs). Deduplicates concurrent calls per user.
   */
  const refreshUserRoles = async (u: UserRecord, refreshOpts?: { force?: boolean }): Promise<UserRecord> => {
    if (cfg.authMode !== 'discord' || !cfg.guildId) return u;
    if (!u.accessToken && !u.refreshToken) return u;

    const now = Date.now();
    const minAge = refreshOpts?.force ? manualCooldownMs : roleRefreshTtlMs;
    if (now - u.rolesCheckedAt < minAge) return u;

    const existing = inFlightRefresh.get(u.id);
    if (existing) return existing;

    const run = (async (): Promise<UserRecord> => {
      const backOff = () => {
        // Retry in ~60s on transient Discord/network errors without revoking valid access
        db.touchRolesCheckedAt(u.id, Math.max(0, Date.now() - roleRefreshTtlMs + TRANSIENT_BACKOFF_MS));
        return db.getUser(u.id) ?? u;
      };
      const revokeTokens = () => {
        return (
          db.updateUserDiscordAuth(u.id, {
            guilds: [],
            roles: [],
            guildOwner: false,
            accessToken: null,
            refreshToken: null,
            tokenExpiresAt: null,
            rolesCheckedAt: Date.now(),
          }) ?? u
        );
      };

      let accessToken = u.accessToken;
      let refreshToken = u.refreshToken;
      let tokenExpiresAt = u.tokenExpiresAt;

      const tryRenew = async (): Promise<'ok' | 'revoked' | 'transient'> => {
        if (!refreshToken) return 'revoked';
        const renewed = await renewDiscordToken(refreshToken);
        if (!renewed.ok) return renewed.revoked ? 'revoked' : 'transient';
        accessToken = renewed.accessToken;
        refreshToken = renewed.refreshToken;
        tokenExpiresAt = renewed.tokenExpiresAt;
        return 'ok';
      };

      // Renew token proactively if missing or close to expiry
      if (!accessToken || (tokenExpiresAt !== null && Date.now() >= tokenExpiresAt - TOKEN_RENEW_SKEW_MS)) {
        const r = await tryRenew();
        if (r === 'revoked') return revokeTokens();
        if (r === 'transient') return backOff();
      }

      if (!accessToken) return u;

      let guildsRes = await discordGet<{ id: string; owner?: boolean }[]>('/users/@me/guilds', accessToken, fetchFn);
      if (guildsRes.status === 401) {
        const r = await tryRenew();
        if (r === 'revoked') return revokeTokens();
        if (r === 'transient' || !accessToken) return backOff();
        guildsRes = await discordGet<{ id: string; owner?: boolean }[]>('/users/@me/guilds', accessToken, fetchFn);
        if (guildsRes.status === 401) return revokeTokens();
      }
      if (!guildsRes.data) return backOff();

      const guilds = guildsRes.data.map((g) => g.id);
      const targetGuild = guildsRes.data.find((g) => g.id === cfg.guildId);
      if (!targetGuild) {
        // User left or was kicked from the guild
        return (
          db.updateUserDiscordAuth(u.id, {
            guilds,
            roles: [],
            guildOwner: false,
            accessToken,
            refreshToken,
            tokenExpiresAt,
            rolesCheckedAt: Date.now(),
          }) ?? u
        );
      }

      const memRes = await discordGet<{ nick?: string | null; roles?: string[] }>(
        `/users/@me/guilds/${encodeURIComponent(cfg.guildId)}/member`,
        accessToken,
        fetchFn,
      );
      if (memRes.status === 403 || memRes.status === 404) {
        return (
          db.updateUserDiscordAuth(u.id, {
            guilds,
            roles: [],
            guildOwner: false,
            accessToken,
            refreshToken,
            tokenExpiresAt,
            rolesCheckedAt: Date.now(),
          }) ?? u
        );
      }
      if (!memRes.data) return backOff();

      const nextNick = memRes.data.nick?.trim().slice(0, 40);
      return (
        db.updateUserDiscordAuth(u.id, {
          guilds,
          roles: memRes.data.roles ?? [],
          guildOwner: Boolean(targetGuild.owner),
          discordName: nextNick || u.discordName,
          accessToken,
          refreshToken,
          tokenExpiresAt,
          rolesCheckedAt: Date.now(),
        }) ?? u
      );
    })();

    inFlightRefresh.set(u.id, run);
    try {
      return await run;
    } finally {
      inFlightRefresh.delete(u.id);
    }
  };

  const resolveForMap = async (
    req: FastifyRequest,
    mapId: string,
    refreshOpts?: { force?: boolean },
  ): Promise<{ user: AuthUser | null; canRefreshRoles: boolean }> => {
    if (cfg.authMode === 'dev') {
      const name = String(req.headers['x-user'] ?? '').trim().slice(0, 40);
      return {
        user: name
          ? { id: name, username: name, discordName: name, portalBind: null, homeZone: null, flatView: false, showAllTimers: false, displayName: name, avatarUrl: null, access: 'admin' }
          : null,
        canRefreshRoles: false,
      };
    }
    const rawUser = resolveSessionUser(req);
    if (!rawUser) return { user: null, canRefreshRoles: false };
    const u = await refreshUserRoles(rawUser, refreshOpts);
    const rules = db.getAccessRules(mapId);
    const access = evaluateAccess(u, cfg, rules);
    return {
      user: toAuthUser(u, access),
      canRefreshRoles: Boolean(u.accessToken || u.refreshToken),
    };
  };

  const isApiKeyRequest = (req: FastifyRequest): boolean => {
    const provided = extractApiKey(req);
    return Boolean(provided && cfg.apiKey && safeEqual(provided, cfg.apiKey));
  };

  /**
   * Require authentication and minimum access level for a map route.
   * Automatically refreshes stale Discord roles (~3 min TTL) so role grants and revocations
   * take effect promptly without requiring users to sign out and back in.
   * Supports API_KEY via `Authorization: Bearer <key>` or `x-api-key: <key>` (grants edit access).
   * Returns null after sending a 401/403 response if unauthorized.
   */
  const requireMapAccess = async (
    req: FastifyRequest,
    reply: FastifyReply,
    mapId: string,
    required: Exclude<AccessLevel, 'none'>,
  ): Promise<AuthUser | null> => {
    const providedKey = extractApiKey(req);
    if (providedKey !== null) {
      if (!cfg.apiKey || !safeEqual(providedKey, cfg.apiKey)) {
        reply.code(401).send({ error: 'Invalid API key' });
        return null;
      }
      if (!hasAccess('edit', required)) {
        reply.code(403).send({ error: 'Admin access required' });
        return null;
      }
      return { id: 'api', username: 'api', discordName: 'API', portalBind: null, homeZone: null, flatView: false, showAllTimers: false, displayName: 'API', avatarUrl: null, access: 'edit' };
    }
    if (cfg.authMode === 'dev') {
      const name = String(req.headers['x-user'] ?? '').trim().slice(0, 40);
      // In dev mode, allow read-only GET/stream without a name so the UI loads like before; writes require a name.
      if (!name) {
        if (required === 'view') {
          return { id: 'dev', username: 'dev', discordName: 'dev', portalBind: null, homeZone: null, flatView: false, showAllTimers: false, displayName: 'dev', avatarUrl: null, access: 'view' };
        }
        reply.code(401).send({ error: 'Set your name first' });
        return null;
      }
      return { id: name, username: name, discordName: name, portalBind: null, homeZone: null, flatView: false, showAllTimers: false, displayName: name, avatarUrl: null, access: 'admin' };
    }
    const { user } = await resolveForMap(req, mapId);
    if (!user) {
      reply.code(401).send({ error: 'Sign in with Discord first' });
      return null;
    }
    if (!hasAccess(user.access, required)) {
      reply.code(403).send({ error: required === 'view' ? 'No access to this map' : required === 'admin' ? 'Admin access required' : 'No edit access' });
      return null;
    }
    return user;
  };

  /** Re-check whether an active SSE stream's user still holds view access (refreshes stale Discord roles). */
  const stillHasViewAccess = async (req: FastifyRequest, mapId: string): Promise<boolean> => {
    if (cfg.authMode === 'dev' || isApiKeyRequest(req)) return true;
    const { user } = await resolveForMap(req, mapId);
    return Boolean(user && hasAccess(user.access, 'view'));
  };

  const registerRoutes = (app: FastifyInstance) => {
    app.get<{ Querystring: { map?: string; refresh?: string } }>('/api/auth/me', async (req) => {
      const mapId = req.query.map || 'main';
      if (cfg.authMode === 'dev') return { authMode: 'dev' as const, user: null };
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const { user, canRefreshRoles } = await resolveForMap(req, mapId, { force });
      return { authMode: 'discord' as const, user, canRefreshRoles };
    });

    app.put<{ Body: { portalBind?: string | null; homeZone?: string | null; flatView?: boolean; showAllTimers?: boolean }; Querystring: { map?: string } }>('/api/auth/me', async (req, reply) => {
      if (cfg.authMode === 'dev') return reply.code(400).send({ error: 'Discord sign-in is not enabled' });
      const current = resolveSessionUser(req);
      if (!current) return reply.code(401).send({ error: 'Sign in with Discord first' });
      let updated: UserRecord | null = current;
      if (req.body && 'portalBind' in req.body) {
        const pb = req.body.portalBind ? String(req.body.portalBind).trim() : null;
        if (pb !== null && !PORTAL_BIND_IDS.has(pb)) {
          return reply.code(400).send({ error: 'Portal bind must be one of the 5 Outlands portal cities (or null)' });
        }
        updated = db.setUserPortalBind(current.id, pb);
      }
      if (req.body && 'homeZone' in req.body) {
        const hz = req.body.homeZone ? String(req.body.homeZone).trim() : null;
        if (hz !== null && !zoneById.has(hz)) {
          return reply.code(400).send({ error: 'Unknown zone' });
        }
        updated = db.setUserHome(current.id, hz);
      }
      if (req.body && 'flatView' in req.body) {
        updated = db.setUserFlatView(current.id, Boolean(req.body.flatView));
      }
      if (req.body && 'showAllTimers' in req.body) {
        updated = db.setUserShowAllTimers(current.id, Boolean(req.body.showAllTimers));
      }
      if (!updated) return reply.code(404).send({ error: 'User not found' });
      const mapId = req.query.map || 'main';
      const rules = db.getAccessRules(mapId);
      const access = evaluateAccess(updated, cfg, rules);
      return { user: toAuthUser(updated, access) };
    });

    app.get('/api/auth/discord', async (req, reply) => {
      if (!cfg.clientId || !cfg.clientSecret) {
        return reply.code(503).send({ error: 'Discord sign-in is not configured on this server' });
      }
      const state = crypto.randomBytes(24).toString('hex');
      const secure = isHttps(req, cfg);
      appendCookie(reply, serializeCookie(STATE_COOKIE, state, { maxAge: 600, path: '/api/auth/discord', secure }));
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: redirectUriOf(req, cfg),
        response_type: 'code',
        scope: 'identify guilds guilds.members.read',
        state,
      });
      return reply.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
    });

    app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/auth/discord/callback', async (req, reply) => {
      const secure = isHttps(req, cfg);
      const fail = (reason: string) => reply.redirect(`/?auth_error=${encodeURIComponent(reason)}`);

      appendCookie(reply, serializeCookie(STATE_COOKIE, '', { maxAge: 0, path: '/api/auth/discord', secure }));
      if (!cfg.clientId || !cfg.clientSecret) return fail('Discord sign-in is not configured');
      if (req.query.error) return fail(req.query.error === 'access_denied' ? 'Discord sign-in cancelled' : req.query.error);

      const expectedState = parseCookies(req.headers.cookie)[STATE_COOKIE] || '';
      const gotState = req.query.state || '';
      if (!req.query.code || !expectedState || !safeEqual(expectedState, gotState)) {
        return fail('Invalid sign-in state; please try again');
      }

      // Exchange authorization code for an access token + refresh token
      const tokenRes = await fetchFn(`${DISCORD_API}/oauth2/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          grant_type: 'authorization_code',
          code: req.query.code,
          redirect_uri: redirectUriOf(req, cfg),
        }),
      });
      if (!tokenRes.ok) {
        req.log.warn({ status: tokenRes.status }, 'Discord token exchange failed');
        return fail('Could not complete Discord sign-in');
      }
      const tokenJson = (await tokenRes.json()) as DiscordTokenResponse;
      if (!tokenJson.access_token) return fail('Discord did not return an access token');
      const tokenExpiresAt = Date.now() + Math.max(60, Number(tokenJson.expires_in ?? 604_800)) * 1000;

      const meRes = await discordGet<{ id: string; username: string; global_name?: string | null; avatar?: string | null }>(
        '/users/@me',
        tokenJson.access_token,
        fetchFn,
      );
      if (!meRes.data) return fail('Could not load Discord profile');
      const me = meRes.data;

      const guildsRes = await discordGet<{ id: string; owner?: boolean }[]>('/users/@me/guilds', tokenJson.access_token, fetchFn);
      const guildsList = guildsRes.data ?? [];
      const guilds = guildsList.map((g) => g.id);
      const targetGuild = cfg.guildId ? guildsList.find((g) => g.id === cfg.guildId) : undefined;

      let nick: string | null = null;
      let roles: string[] = [];
      if (cfg.guildId && targetGuild) {
        const memRes = await discordGet<{ nick?: string | null; roles?: string[] }>(
          `/users/@me/guilds/${encodeURIComponent(cfg.guildId)}/member`,
          tokenJson.access_token,
          fetchFn,
        );
        if (memRes.data) {
          nick = memRes.data.nick ?? null;
          roles = memRes.data.roles ?? [];
        }
      }

      const discordName = (nick || me.global_name || me.username).trim().slice(0, 40);
      db.upsertUser({
        id: me.id,
        username: me.username,
        discordName,
        avatar: me.avatar ?? null,
        guilds,
        roles,
        guildOwner: Boolean(targetGuild?.owner),
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? null,
        tokenExpiresAt,
        rolesCheckedAt: Date.now(),
      });

      const sessionToken = db.createSession(me.id, SESSION_TTL_SEC * 1000);
      appendCookie(reply, serializeCookie(SESSION_COOKIE, sessionToken, { maxAge: SESSION_TTL_SEC, path: '/', secure }));
      return reply.redirect('/');
    });

    app.post('/api/auth/logout', async (req, reply) => {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token) db.deleteSession(token);
      appendCookie(reply, serializeCookie(SESSION_COOKIE, '', { maxAge: 0, path: '/', secure: isHttps(req, cfg) }));
      return { ok: true };
    });
  };

  return { cfg, isApiKeyRequest, requireMapAccess, stillHasViewAccess, refreshUserRoles, registerRoutes };
}
