import type { I18nKey } from './i18n';

export type SlotKind = 'portal' | 'hideout' | 'camp_solo' | 'camp_group' | 'boss' | 'dungeon_solo' | 'dungeon_group' | 'dungeon_raid' | 'resource' | 'mists';
export interface Slot {
  k: SlotKind;
  x: number;
  y: number;
  res?: string[];
  /** Gold and green chests only: the large one (absent on small). */
  lg?: number;
}
export interface Details {
  bounds: [number, number, number, number];
  slots: Slot[];
  resources: { name: string; tiers: string }[];
  mobs: { name: string; tiers: string }[];
}

// ~350 KB, so only fetched the first time someone opens a Roads zone or Find
let detailsP: Promise<Record<string, Details>> | null = null;
export const loadDetails = () => (detailsP ??= import('../../data/zone-details.json').then((m) => m.default as unknown as Record<string, Details>));

export const SLOT_LABEL_KEY: Record<SlotKind, I18nKey> = {
  portal: 'slotPortal',
  hideout: 'slotHideout',
  camp_solo: 'slotCampSolo',
  camp_group: 'slotCampGroup',
  boss: 'slotBoss',
  dungeon_solo: 'slotDungeonSolo',
  dungeon_group: 'slotDungeonGroup',
  dungeon_raid: 'slotDungeonRaid',
  resource: 'slotResource',
  mists: 'slotMists',
};

export const SLOT_ICON: Partial<Record<SlotKind, string>> = {
  camp_solo: '/icons/chest-green.webp',
  camp_group: '/icons/chest-blue.webp',
  boss: '/icons/chest-gold.webp',
  hideout: '/icons/hideout.webp',
  dungeon_solo: '/icons/dungeon-solo.webp',
  dungeon_group: '/icons/dungeon-group.webp',
  dungeon_raid: '/icons/dungeon-raid.webp',
};

export const RES_ICON: Record<string, string> = {
  wood: '/icons/res-wood.webp',
  rock: '/icons/res-rock.webp',
  ore: '/icons/res-ore.webp',
  fiber: '/icons/res-fiber.webp',
  hide: '/icons/res-hide.webp',
};
