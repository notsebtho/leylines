import { describe, expect, it } from 'vitest';
import { parseLine, parseSilverInput, parseTime } from './parse';
import { BRECILIEN_ID, BRECILIEN_STATIC_ROADS, getZoneCodeInfo, resolveZone, searchZones, zoneById, zones } from './zones';
import { findRoute } from './route';
import type { Connection } from './types';

const road = zones.find((z) => z.kind === 'road')!;
const words = road.name.split('-').map((p) => p.slice(0, 3).toLowerCase()).join(' ');

describe('parseTime', () => {
  it.each([
    ['4:12', 252], ['4h12', 252], ['4h12m', 252], ['4h 12m', 252], ['412', 252], ['0:45', 45], ['45m', 45], ['3h', 180],
  ])('%s', (s, m) => expect(parseTime(s)).toBe(m));
  it('rejects junk', () => { expect(parseTime('qii')).toBeNull(); expect(parseTime('7')).toBeNull(); });
});

describe('zone search & resolution', () => {
  it('excludes tutorial zones', () => {
    const names = new Set(zones.map((z) => z.name));
    expect(names.has('Forgotten Woods')).toBe(false);
    expect(names.has('Mountain Fort')).toBe(false);
    expect(names.has('The Cove')).toBe(false);
  });
  it('finds a Roads zone from the start of each part', () => {
    expect(searchZones(words)[0].name).toBe(road.name);
  });
  it('finds world zones by prefix', () => {
    expect(searchZones('thetf')[0].name).toMatch(/^Thetford/);
  });
  it('derives Portaler-style codes for all Roads zones and none for world zones', () => {
    const expected: [string, string, string, string][] = [
      ['TNL-013', 'Touos-Uoemtum', 'R-013', 'R - Royal'],
      ['TNL-225', 'Hetitos-Iuaerom', 'RR-225', 'RR - Royal Red'],
      ['TNL-183', 'Sectun-Qinsom', 'HD-183', 'HD - Hideout Deep'],
      ['TNL-339', 'Suyitos-Oyarlos', 'DR-339', 'DR - Deep Raid'],
      ['TNL-098', 'Soues-Uzurtum', 'M-098', 'M - Medium'],
      ['TNL-335', 'Sasitos-Oyarlum', 'BM-335', 'BM - Black Medium'],
      ['TNL-242', 'Cetitos-Aiayrom', 'BL-242', 'BL - Black Low'],
      ['TNL-340', 'Fuyitos-Acalun', 'L-340', 'L - Low'],
      ['TNL-380', 'Secent-Et-Vyntum', 'H-380', 'H - Hideout'],
    ];
    for (const [id, name, code, tooltip] of expected) {
      const z = zoneById.get(id)!;
      expect(z.name).toBe(name);
      expect(z.code).toBe(code);
      expect(getZoneCodeInfo(z)?.tooltip).toBe(tooltip);
    }
    expect(zones.filter((z) => z.kind === 'road').every((z) => Boolean(z.code))).toBe(true);
    expect(zones.filter((z) => z.kind === 'world').every((z) => z.code === undefined)).toBe(true);
  });
  it('does not match Roads zones by code strings like RR-225 or HD-183', () => {
    expect(searchZones('RR-225')).toEqual([]);
    expect(searchZones('HD-183')).toEqual([]);
    expect('error' in resolveZone('RR-225')).toBe(true);
    expect('error' in resolveZone('HD-183')).toBe(true);
  });
  it('resolves zones by ID, exact name, prefix, or minor OCR typo', () => {
    expect(resolveZone(road.id)).toEqual({ zone: road });
    expect(resolveZone(road.id.toLowerCase())).toEqual({ zone: road });
    expect(resolveZone(road.name)).toEqual({ zone: road });
    expect(resolveZone('Thetford')).toMatchObject({ zone: { name: 'Thetford' } });
    // 1-char typo in a long Roads zone name
    const typo = road.name.slice(0, -1) + (road.name.endsWith('z') ? 'a' : 'z');
    expect(resolveZone(typo)).toEqual({ zone: road });
    expect('error' in resolveZone('NotARealZoneXYZ')).toBe(true);
  });
});

describe('parseLine', () => {
  it('defaults size to 7', () => {
    const p = parseLine(`${words} 4:12`);
    expect(p).toMatchObject({ minutes: 252, size: 7 });
    expect(p.error).toBeUndefined();
    expect(p.to?.name).toBe(road.name);
  });
  it('takes an explicit size', () => expect(parseLine(`${words} 4:12 20`).size).toBe(20));
  it('takes gold and blue by name', () => {
    const g = parseLine(`${words} 4:12 g`);
    expect(g.size).toBe(20);
    expect(g.error).toBeUndefined();
    expect(parseLine(`${words} 4:12 gold`).size).toBe(20);
    expect(parseLine(`${words} 4:12 blue`).size).toBe(7);
  });
  it('takes an explicit from', () => {
    const p = parseLine(`thetford > ${words} 1:05 20`);
    expect(p.from?.name).toMatch(/^Thetford/);
    expect(p).toMatchObject({ minutes: 65, size: 20 });
  });
  it('rejects size 2 portals', () => {
    expect(parseLine(`${words} 4:12 2`).error).toMatch(/Size 2/);
  });
  it('asks for a time when missing', () => expect(parseLine(words).error).toMatch(/time/));
});

describe('findRoute', () => {
  const thet = searchZones('thetford', { kind: 'world' })[0];
  const lym = searchZones('lymhurst', { kind: 'world' })[0];
  it('routes over the world map', () => {
    const r = findRoute(thet.id, lym.id, []);
    expect(r?.[0].zone.id).toBe(thet.id);
    expect(r?.at(-1)?.zone.id).toBe(lym.id);
  });
  it('uses a portal shortcut when open, skips it when it closes too soon', () => {
    const now = Date.now();
    const mk = (id: number, from: string, to: string, mins: number): Connection =>
      ({ id, from, to, size: 7, expiresAt: now + mins * 60_000, createdBy: 'a', createdAt: now, updatedAt: now });
    const baseline = findRoute(thet.id, lym.id, [])!.length;
    const open = [mk(1, thet.id, road.id, 120), mk(2, road.id, lym.id, 120)];
    const r = findRoute(thet.id, lym.id, open, { now })!;
    expect(r.length).toBeLessThan(baseline);
    expect(r.some((s) => s.via)).toBe(true);
    const closing = [mk(1, thet.id, road.id, 120), mk(2, road.id, lym.id, 1)];
    expect(findRoute(thet.id, lym.id, closing, { now })!.some((s) => s.via?.id === 2)).toBe(false);
  });
  it('enforces portal binding to a single Royal <-> Outlands portal city', () => {
    const martlock = '3004';
    const martlockPortal = '3301';
    const fortSterling = '4000';
    const fortSterlingPortal = '4301';

    // Unbound: direct 1-hop warp Martlock -> Martlock Portal
    const unbound = findRoute(martlock, martlockPortal, [])!;
    expect(unbound.map((s) => s.zone.id)).toEqual([martlock, martlockPortal]);

    // Bound to Fort Sterling Portal: direct Fort Sterling <-> Fort Sterling Portal still works
    const boundOwn = findRoute(fortSterling, fortSterlingPortal, [], { portalBind: fortSterlingPortal })!;
    expect(boundOwn.map((s) => s.zone.id)).toEqual([fortSterling, fortSterlingPortal]);

    // Bound to Fort Sterling Portal: Martlock -> Martlock Portal MUST NOT jump directly; routes via Fort Sterling Portal
    const boundOther = findRoute(martlock, martlockPortal, [], { portalBind: fortSterlingPortal })!;
    expect(boundOther.length).toBeGreaterThan(2);
    expect(boundOther.some((s) => s.zone.id === fortSterlingPortal)).toBe(true);
    for (let i = 1; i < boundOther.length; i++) {
      const pair = [boundOther[i - 1].zone.id, boundOther[i].zone.id].sort().join('|');
      expect(pair).not.toBe('3004|3301');
    }

    // Bound to Fort Sterling Portal: CAN still reach Martlock Portal via a mapped Roads connection
    const now = Date.now();
    const viaRoads: Connection[] = [
      { id: 10, from: martlock, to: road.id, size: 7, expiresAt: now + 120 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
      { id: 11, from: road.id, to: martlockPortal, size: 7, expiresAt: now + 120 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
    ];
    const shortcut = findRoute(martlock, martlockPortal, viaRoads, { now, portalBind: fortSterlingPortal })!;
    expect(shortcut.map((s) => s.zone.id)).toEqual([martlock, road.id, martlockPortal]);
  });

  it('includes Brecilien and its 10 permanent one-way static Deep Road portals (including Hiles-Izizaum)', () => {
    expect(zoneById.get(BRECILIEN_ID)?.name).toBe('Brecilien');
    expect(BRECILIEN_STATIC_ROADS).toHaveLength(10);
    expect(BRECILIEN_STATIC_ROADS).toContain('TNL-148'); // Hiles-Izizaum

    const now = Date.now();
    const sectun = 'TNL-183';
    const hiles = 'TNL-148';
    const cieitos = 'TNL-350';
    const conns: Connection[] = [
      { id: 1, from: sectun, to: hiles, size: 7, expiresAt: now + 120 * 60_000, createdBy: 'a', createdAt: now, updatedAt: now },
    ];

    // Route into Brecilien via Hiles-Izizaum works automatically via staticPortal
    const toBrec = findRoute(sectun, BRECILIEN_ID, conns, { now })!;
    expect(toBrec.map((s) => s.zone.id)).toEqual([sectun, hiles, BRECILIEN_ID]);
    expect(toBrec.at(-1)?.staticPortal).toBe(true);

    // Static portals are strictly one-way INTO Brecilien — cannot route out of Brecilien to another Deep Road
    expect(findRoute(BRECILIEN_ID, cieitos, conns, { now })).toBeNull();
    expect(findRoute(hiles, cieitos, conns, { now })).toBeNull();
  });
});

describe('parseSilverInput', () => {
  it('parses shorthand k/m and plain numbers', () => {
    expect(parseSilverInput('250k')).toBe(250_000);
    expect(parseSilverInput('1.5M')).toBe(1_500_000);
    expect(parseSilverInput('500,000')).toBe(500_000);
    expect(parseSilverInput('10.5k')).toBe(10_500);
    expect(parseSilverInput('0')).toBeNull();
    expect(parseSilverInput('-100k')).toBeNull();
    expect(parseSilverInput('abc')).toBeNull();
  });
});
