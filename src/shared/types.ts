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

export type EventKind = 'add' | 'verify' | 'correct' | 'delete' | 'flag';
export type DeleteReason = 'collapsed' | 'wrong' | 'mine';

export interface MemberStats {
  user: string;
  added: number;
  verified: number;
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
