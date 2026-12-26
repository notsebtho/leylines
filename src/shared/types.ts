import type { PortalSize } from './parse';
import type { RewardSettings } from './rewards';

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
export const LOCALES = ['en', 'es', 'pt'] as const;
export type Locale = (typeof LOCALES)[number];

export interface AuthUser {
  id: string;
  username: string;
  discordName: string;
  portalBind: string | null;
  homeZone: string | null;
  flatView: boolean;
  showAllTimers: boolean;
  locale: Locale | null;
  displayName: string;
  avatarUrl: string | null;
  access: AccessLevel;
  /** May change reward settings, the default home and silver balances. Set per user, never by role. */
  canManage: boolean;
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
  /** Share of this member's entries not later confirmed wrong by an admin, 0–1. */
  accuracy: number;
  /** Current unpaid silver balance (all-time). */
  silverBalance: number;
  /** Silver earned within the requested stats window. */
  silverEarned: number;
  /** Number of daily Royal bonuses won within the requested stats window. */
  royalBonuses: number;
}

export interface RewardsStatus {
  dayUtc: string;
  settings: RewardSettings;
  /** The map's default home, which the Royal bonus is measured from. */
  homeZoneId: string;
  myBalance: number;
  myTodayConnectionSilver: number;
  royalClaimedBy: { userId: string; user: string; zoneName: string | null; amount: number; at: number } | null;
}

export interface SilverAuditEntry {
  id: number;
  userId: string;
  user: string;
  kind: 'payout' | 'adjustment';
  amount: number;
  actorId: string | null;
  actor: string;
  note: string | null;
  createdAt: number;
}

export interface SilverMemberBalance {
  userId: string;
  user: string;
  balance: number;
}

export interface FlagReview {
  id: number;
  connectionId: number | null;
  from: string | null;
  to: string | null;
  size: PortalSize | null;
  flaggedBy: string;
  flaggedById: string;
  createdBy: string;
  createdById: string;
  flaggedAt: number;
}

export interface ZoneNote {
  id: number;
  zoneId: string;
  body: string;
  createdBy: string;
  createdById: string;
  createdAt: number;
}

export const ZONE_TAGS = ['rally', 'danger', 'friendly'] as const;
export type ZoneTagKind = (typeof ZONE_TAGS)[number];

export interface ZoneTag {
  zoneId: string;
  tag: ZoneTagKind;
  updatedBy: string;
  updatedById: string;
  updatedAt: number;
}

export interface NewConnection {
  from: string;
  to: string;
  size: PortalSize;
  minutesLeft: number;
  /** How long ago the player read the timer in game (batch mode). */
  seenMinutesAgo?: number;
}
