import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AccessLevel, AuthUser } from '../shared/types';
import { PORTAL_BIND_IDS } from '../shared/route';
import type { AccessRule, Db, UserRecord } from './db';

const SESSION_COOKIE = 'leylines_session';
const STATE_COOKIE = 'leylines_oauth_state';
const SESSION_TTL_SEC = 30 * 86_400;
const DISCORD_API = 'https://discord.com/api/v10';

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

export function canUserSetHome(level: AccessLevel, cfg: AuthConfig, dbRules: AccessRule[]): boolean {
  const hasAdminGate = cfg.adminRoleIds.length > 0 || cfg.adminUserIds.length > 0 || dbRules.some((r) => r.level === 'admin');
  return hasAdminGate ? level === 'admin' : RANK[level] >= RANK.edit;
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

function toAuthUser(u: UserRecord, access: AccessLevel, canSetHome: boolean): AuthUser {
  return {
    id: u.id,
    username: u.username,
    discordName: u.discordName,
    ign: u.ign,
    portalBind: u.portalBind,
    displayName: u.displayName,
    avatarUrl: avatarUrlOf(u),
    access,
    canSetHome,
  };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

async function discordGet<T>(path: string, accessToken: string): Promise<{ status: number; data: T | null }> {
  const res = await fetch(`${DISCORD_API}${path}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return { status: res.status, data: null };
  return { status: res.status, data: (await res.json()) as T };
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

export function createAuth(db: Db, cfg: AuthConfig) {
  const resolveSessionUser = (req: FastifyRequest): UserRecord | null => {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    return token ? db.getSessionUser(token) : null;
  };

  const resolveForMap = (req: FastifyRequest, mapId: string): { user: AuthUser | null } => {
    if (cfg.authMode === 'dev') {
      const name = String(req.headers['x-user'] ?? '').trim().slice(0, 40);
      return {
        user: name
          ? { id: name, username: name, discordName: name, ign: null, portalBind: null, displayName: name, avatarUrl: null, access: 'admin', canSetHome: true }
          : null,
      };
    }
    const u = resolveSessionUser(req);
    if (!u) return { user: null };
    const rules = db.getAccessRules(mapId);
    const access = evaluateAccess(u, cfg, rules);
    return { user: toAuthUser(u, access, canUserSetHome(access, cfg, rules)) };
  };

  const isApiKeyRequest = (req: FastifyRequest): boolean => {
    const provided = extractApiKey(req);
    return Boolean(provided && cfg.apiKey && safeEqual(provided, cfg.apiKey));
  };

  /**
   * Require authentication and minimum access level for a map route.
   * Supports API_KEY via `Authorization: Bearer <key>` or `x-api-key: <key>` (grants edit access).
   * Returns null after sending a 401/403 response if unauthorized.
   */
  const requireMapAccess = (
    req: FastifyRequest,
    reply: FastifyReply,
    mapId: string,
    required: Exclude<AccessLevel, 'none'>,
  ): AuthUser | null => {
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
      return { id: 'api', username: 'api', discordName: 'API', ign: null, portalBind: null, displayName: 'API', avatarUrl: null, access: 'edit', canSetHome: false };
    }
    if (cfg.authMode === 'dev') {
      const name = String(req.headers['x-user'] ?? '').trim().slice(0, 40);
      // In dev mode, allow read-only GET/stream without a name so the UI loads like before; writes require a name.
      if (!name) {
        if (required === 'view') {
          return { id: 'dev', username: 'dev', discordName: 'dev', ign: null, portalBind: null, displayName: 'dev', avatarUrl: null, access: 'view', canSetHome: false };
        }
        reply.code(401).send({ error: 'Set your name first' });
        return null;
      }
      return { id: name, username: name, discordName: name, ign: null, portalBind: null, displayName: name, avatarUrl: null, access: 'admin', canSetHome: true };
    }
    const { user } = resolveForMap(req, mapId);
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

  const registerRoutes = (app: FastifyInstance) => {
    app.get<{ Querystring: { map?: string } }>('/api/auth/me', async (req) => {
      const mapId = req.query.map || 'main';
      if (cfg.authMode === 'dev') return { authMode: 'dev' as const, user: null };
      const { user } = resolveForMap(req, mapId);
      return { authMode: 'discord' as const, user };
    });

    app.put<{ Body: { ign?: string | null; portalBind?: string | null }; Querystring: { map?: string } }>('/api/auth/me', async (req, reply) => {
      if (cfg.authMode === 'dev') return reply.code(400).send({ error: 'Discord sign-in is not enabled' });
      const current = resolveSessionUser(req);
      if (!current) return reply.code(401).send({ error: 'Sign in with Discord first' });
      let updated: UserRecord | null = current;
      if (req.body && 'ign' in req.body) {
        updated = db.setUserIgn(current.id, req.body.ign ?? null);
      }
      if (req.body && 'portalBind' in req.body) {
        const pb = req.body.portalBind ? String(req.body.portalBind).trim() : null;
        if (pb !== null && !PORTAL_BIND_IDS.has(pb)) {
          return reply.code(400).send({ error: 'Portal bind must be one of the 5 Outlands portal cities (or null)' });
        }
        updated = db.setUserPortalBind(current.id, pb);
      }
      if (!updated) return reply.code(404).send({ error: 'User not found' });
      const mapId = req.query.map || 'main';
      const rules = db.getAccessRules(mapId);
      const access = evaluateAccess(updated, cfg, rules);
      return { user: toAuthUser(updated, access, canUserSetHome(access, cfg, rules)) };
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

      // Exchange authorization code for an access token
      const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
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
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenJson.access_token) return fail('Discord did not return an access token');

      const meRes = await discordGet<{ id: string; username: string; global_name?: string | null; avatar?: string | null }>(
        '/users/@me',
        tokenJson.access_token,
      );
      if (!meRes.data) return fail('Could not load Discord profile');
      const me = meRes.data;

      const guildsRes = await discordGet<{ id: string; owner?: boolean }[]>('/users/@me/guilds', tokenJson.access_token);
      const guildsList = guildsRes.data ?? [];
      const guilds = guildsList.map((g) => g.id);
      const targetGuild = cfg.guildId ? guildsList.find((g) => g.id === cfg.guildId) : undefined;

      let nick: string | null = null;
      let roles: string[] = [];
      if (cfg.guildId && targetGuild) {
        const memRes = await discordGet<{ nick?: string | null; roles?: string[] }>(
          `/users/@me/guilds/${encodeURIComponent(cfg.guildId)}/member`,
          tokenJson.access_token,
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

  return { cfg, isApiKeyRequest, requireMapAccess, registerRoutes };
}
