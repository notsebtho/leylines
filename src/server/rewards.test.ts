import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_REWARD_SETTINGS, validateRewardSettings, type RewardSettings } from '../shared/rewards';
import { openDb } from './db';

const t0 = Date.UTC(2026, 11, 14, 12, 0, 0);
const setup = (patch: Partial<RewardSettings> = {}) => {
  const db = openDb(':memory:');
  const set = (p: Partial<RewardSettings>) => db.setRewardSettings('main', { ...DEFAULT_REWARD_SETTINGS, enabled: true, ...p });
  set(patch);
  let n = 0;
  const add = (from: string, to: string, user = 'u1') => db.upsert('main', user, { from, to, size: 7, minutesLeft: 240 }, t0 + ++n);
  return { db, set, add };
};

describe('reward settings', () => {
  it('starts off on a new map and pays nothing', () => {
    const db = openDb(':memory:');
    expect(db.rewardsStatus('main', 'u1').settings).toEqual(DEFAULT_REWARD_SETTINGS);
    expect(db.upsert('main', 'u1', { from: 'TNL-183', to: '3249', size: 7, minutesLeft: 60 })).toMatchObject({ silverEarned: 0, royalBonus: false });
  });

  it('keeps the old always-on rules for a map from before settings existed, and only migrates once', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'leylines-'));
    try {
      const file = path.join(dir, 'old.db');
      openDb(file);
      const raw = new Database(file);
      raw.exec('alter table maps drop column reward_settings');
      raw.close();
      const upgraded = openDb(file);
      expect(upgraded.rewardsStatus('main', 'u1').settings).toEqual({
        enabled: true, connectionReward: 10_000, dailyCap: 250_000, royalBonus: 500_000, royalColors: ['blue', 'yellow']
      });
      upgraded.setRewardSettings('main', { ...DEFAULT_REWARD_SETTINGS, enabled: false });
      expect(openDb(file).rewardsStatus('main', 'u1').settings.enabled).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('uses custom amounts, a partial last payment at the limit, and no limit when null', () => {
    const { set, add } = setup({ connectionReward: 4_000, dailyCap: 6_000, royalBonus: 0 });
    expect(add('TNL-001', 'TNL-002').silverEarned).toBe(4_000);
    expect(add('TNL-001', 'TNL-003').silverEarned).toBe(2_000);
    expect(add('TNL-001', 'TNL-004').silverEarned).toBe(0);
    set({ connectionReward: 4_000, dailyCap: null, royalBonus: 0 });
    expect(add('TNL-001', 'TNL-005').silverEarned).toBe(4_000);
  });

  it('measures the bonus from the default home of the map, for the chosen colors', () => {
    const { db, add } = setup({ connectionReward: 0, royalBonus: 70_000, royalColors: ['red'] });
    db.setHome('main', 'TNL-100');
    expect(db.rewardsStatus('main', 'u1').homeZoneId).toBe('TNL-100');
    expect(add('TNL-183', '2009')).toMatchObject({ silverEarned: 0, royalBonus: false }); // red, but not from this home
    expect(add('TNL-100', '3220')).toMatchObject({ silverEarned: 0, royalBonus: false }); // yellow
    expect(add('TNL-100', '3201')).toMatchObject({ silverEarned: 70_000, royalBonus: true }); // red
  });

  it('pays no bonus when the bonus is 0, and does not count the home zone itself', () => {
    expect(setup({ royalBonus: 0 }).add('TNL-183', '3249')).toMatchObject({ silverEarned: 10_000, royalBonus: false });
    const { db, add } = setup();
    db.setHome('main', '3220');
    expect(add('3220', 'TNL-001')).toMatchObject({ silverEarned: 10_000, royalBonus: false });
  });

  it('keeps earned silver payable after rewards are turned off', () => {
    const { db, set, add } = setup();
    add('TNL-001', 'TNL-002');
    set({ enabled: false });
    expect(add('TNL-001', 'TNL-003').silverEarned).toBe(0);
    expect(db.rewardsStatus('main', 'u1', t0).myBalance).toBe(10_000);
    expect(db.adjustSilver('main', 'u1', 'adm', -10_000, { kind: 'payout' })).toMatchObject({ ok: true, balance: 0 });
  });

  it('rejects bad settings', () => {
    const ok = DEFAULT_REWARD_SETTINGS;
    expect(validateRewardSettings({ ...ok, royalColors: ['red', 'blue', 'blue'], extra: 1 })).toEqual({ settings: { ...ok, royalColors: ['blue', 'red'] } });
    for (const bad of [
      null, {}, { ...ok, enabled: 'yes' }, { ...ok, connectionReward: -1 }, { ...ok, connectionReward: 1.5 }, { ...ok, connectionReward: '10' },
      { ...ok, dailyCap: 0 }, { ...ok, royalBonus: 2e9 }, { ...ok, royalColors: ['black'] }, { ...ok, royalColors: [] },
    ]) expect(validateRewardSettings(bad)).toHaveProperty('error');
  });
});

describe('default home', () => {
  it('can be set and cleared, and ignores the stale home_zone column in old databases', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'leylines-'));
    try {
      const file = path.join(dir, 'old.db');
      openDb(file);
      const raw = new Database(file);
      raw.exec(`alter table maps drop column default_home; alter table maps add column home_zone text; update maps set home_zone='TNL-100'`);
      raw.close();
      const db = openDb(file);
      expect(db.getMap('main')?.home).toBeNull();
      db.setHome('main', 'TNL-050');
      expect(openDb(file).getMap('main')?.home).toBe('TNL-050');
      db.setHome('main', null);
      expect(db.getMap('main')?.home).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
