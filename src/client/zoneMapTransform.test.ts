import { describe, expect, it } from 'vitest';
import details from '../../data/zone-details.json';
import { applyAffine, DIAMOND_RADIUS, ZONE_VIEW_HALF, zoneToViewMatrix } from './zoneMapTransform';

describe('zoneToViewMatrix (in-game diamond orientation)', () => {
  it('maps the four corners to W, S, E, N respectively', () => {
    const bounds: [number, number, number, number] = [-1010, -1020, 290, 280];
    const [x0, y0, x1, y1] = bounds;
    const m = zoneToViewMatrix(bounds, false);

    // top-left -> W (-R, 0)
    const tl = applyAffine(m, x0, y0);
    expect(tl.x).toBeCloseTo(-DIAMOND_RADIUS, 6);
    expect(tl.y).toBeCloseTo(0, 6);

    // top-right -> S (0, +R)
    const tr = applyAffine(m, x1, y0);
    expect(tr.x).toBeCloseTo(0, 6);
    expect(tr.y).toBeCloseTo(DIAMOND_RADIUS, 6);

    // bottom-right -> E (+R, 0)
    const br = applyAffine(m, x1, y1);
    expect(br.x).toBeCloseTo(DIAMOND_RADIUS, 6);
    expect(br.y).toBeCloseTo(0, 6);

    // bottom-left -> N (0, -R)
    const bl = applyAffine(m, x0, y1);
    expect(bl.x).toBeCloseTo(0, 6);
    expect(bl.y).toBeCloseTo(-DIAMOND_RADIUS, 6);

    // center -> (0, 0)
    const ctr = applyAffine(m, (x0 + x1) / 2, (y0 + y1) / 2);
    expect(ctr.x).toBeCloseTo(0, 6);
    expect(ctr.y).toBeCloseTo(0, 6);
  });

  it('places Sectun-Qinsom (TNL-183) reference landmarks in exact in-game quadrants', () => {
    const d = (details as unknown as Record<string, { bounds: [number, number, number, number]; slots: { k: string; x: number; y: number }[] }>)['TNL-183'];
    const m = zoneToViewMatrix(d.bounds, false);
    const pts = d.slots.map((s) => ({ ...s, ...applyAffine(m, s.x, s.y) }));

    // Three portals: NW (x<0,y<0), NE (x>0,y<0), SE (x>0,y>0), and NONE on SW (x<0,y>0)
    const portals = pts.filter((p) => p.k === 'portal');
    expect(portals).toHaveLength(3);
    expect(portals.some((p) => p.x < 0 && p.y < 0)).toBe(true); // NW
    expect(portals.some((p) => p.x > 0 && p.y < 0)).toBe(true); // NE
    expect(portals.some((p) => p.x > 0 && p.y > 0)).toBe(true); // SE
    expect(portals.some((p) => p.x < 0 && p.y > 0)).toBe(false); // None SW

    // Two blue chests: one up-left of center, one down-right of center
    const blues = pts.filter((p) => p.k === 'camp_group');
    expect(blues).toHaveLength(2);
    expect(blues.some((p) => p.x < 0 && p.y < 0)).toBe(true);
    expect(blues.some((p) => p.x > 0 && p.y > 0)).toBe(true);

    // Green chest near top (north) corner, up-left
    const green = pts.find((p) => p.k === 'camp_solo')!;
    expect(green.x).toBeLessThan(0);
    expect(green.y).toBeLessThan(-200);

    // Rock/stone resource node near bottom-left
    const res = pts.find((p) => p.k === 'resource')!;
    expect(res.x).toBeLessThan(0);
    expect(res.y).toBeGreaterThan(150);
  });

  it('maps corners axis-aligned in flat view', () => {
    const bounds: [number, number, number, number] = [-1010, -1020, 290, 280];
    const [x0, y0, x1, y1] = bounds;
    const m = zoneToViewMatrix(bounds, true);

    const tl = applyAffine(m, x0, y0);
    expect(tl.x).toBeCloseTo(-ZONE_VIEW_HALF, 6);
    expect(tl.y).toBeCloseTo(-ZONE_VIEW_HALF, 6);
    const br = applyAffine(m, x1, y1);
    expect(br.x).toBeCloseTo(ZONE_VIEW_HALF, 6);
    expect(br.y).toBeCloseTo(ZONE_VIEW_HALF, 6);
  });
});
