import { DEFAULT_HOME_ID } from './reachability';
import { zoneById } from './zones';

export const ROYAL_COLORS = ['blue', 'yellow', 'red'] as const;
export type RoyalColor = (typeof ROYAL_COLORS)[number];

/** Per-map reward rules, set by admins. Changes apply to new portals only; silver already earned stays. */
export interface RewardSettings {
  enabled: boolean;
  /** Silver for each new connection; 0 = none. */
  connectionReward: number;
  /** Most connection silver one member can earn per UTC day; null = no limit. */
  dailyCap: number | null;
  /** Silver for the first link of the UTC day between homeZoneId and a Royal zone; 0 = none. */
  royalBonus: number;
  /** Royal zone colors that win the bonus. */
  royalColors: RoyalColor[];
  homeZoneId: string;
}

/** Starting point for a new map: off, with example amounts ready for an admin to turn on. */
export const DEFAULT_REWARD_SETTINGS: RewardSettings = {
  enabled: false,
  connectionReward: 10_000,
  dailyCap: 250_000,
  royalBonus: 500_000,
  royalColors: ['blue', 'yellow'],
  homeZoneId: DEFAULT_HOME_ID,
};

export const MAX_REWARD = 1_000_000_000;
const isAmount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_REWARD;

/** Check untrusted settings (API body or stored JSON). */
export function validateRewardSettings(input: unknown): { settings: RewardSettings } | { error: string } {
  const s = (input ?? {}) as Partial<Record<keyof RewardSettings, unknown>>;
  if (typeof s.enabled !== 'boolean') return { error: 'enabled must be true or false' };
  if (!isAmount(s.connectionReward)) return { error: 'Connection reward must be a whole number from 0 to 1 billion' };
  if (s.dailyCap !== null && !(isAmount(s.dailyCap) && s.dailyCap > 0)) {
    return { error: 'Daily limit must be a whole number from 1 to 1 billion, or null for no limit' };
  }
  if (!isAmount(s.royalBonus)) return { error: 'Royal bonus must be a whole number from 0 to 1 billion' };
  const colors = s.royalColors;
  if (!Array.isArray(colors) || colors.some((c) => !ROYAL_COLORS.includes(c))) {
    return { error: 'Royal zone colors must be blue, yellow or red' };
  }
  if (s.royalBonus > 0 && colors.length === 0) return { error: 'Pick at least one zone color for the Royal bonus' };
  if (typeof s.homeZoneId !== 'string' || !zoneById.has(s.homeZoneId)) return { error: 'Pick a valid home zone' };
  return {
    settings: {
      enabled: s.enabled,
      connectionReward: s.connectionReward,
      dailyCap: s.dailyCap,
      royalBonus: s.royalBonus,
      royalColors: ROYAL_COLORS.filter((c) => colors.includes(c)),
      homeZoneId: s.homeZoneId,
    },
  };
}
