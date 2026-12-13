import type { PortalSize } from './parse';

export interface Connection {
  id: number;
  from: string; // zone id
  to: string; // zone id
  size: PortalSize;
  expiresAt: number; // epoch ms
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export type EventKind = 'add' | 'correct' | 'delete' | 'flag';
export type DeleteReason = 'collapsed' | 'wrong' | 'mine';
export type AccessLevel = 'none' | 'view' | 'edit' | 'admin';

export interface AuthUser {
  id: string;
  username: string;
  discordName: string;
  ign: string | null;
  portalBind: string | null;
  homeZone: string | null;
  displayName: string;
  avatarUrl: string | null;
  access: AccessLevel;
}

export interface AuthStatus {
  authMode: 'discord' | 'dev';
  user: AuthUser | null;
  /** True when the session can refresh Discord roles in-place without re-authenticating. */
  canRefreshRoles?: boolean;
}

export interface MemberStats {
  userId: string;
  user: string;
  added: number;
  corrected: number;
  usedInRoutes: number;
  flaggedWrong: number;
  /** Share of this member's entries not later flagged wrong, 0–1. */
  accuracy: number;
}

export interface NewConnection {
  from: string;
  to: string;
  size: PortalSize;
  minutesLeft: number;
  /** How long ago the player read the timer in game (batch mode). */
  seenMinutesAgo?: number;
}
