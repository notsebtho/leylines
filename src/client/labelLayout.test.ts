import { describe, expect, it } from 'vitest';
import { leaderFor, LEADER_GAP_PX } from './labelLayout';

const node = { id: 'n', kind: 'hub' as const, text: 'Zone', sx: 100, sy: 100, nodeRadiusPx: 8, fontSizePx: 12 };

describe('label leader lines', () => {
  it('skips the line when the label sits right next to its node', () => {
    expect(leaderFor(node, { x: 80, y: 74, w: 40, h: 16 })).toBeUndefined();
  });

  it('draws from the node edge to the nearest corner of a far label', () => {
    const l = leaderFor(node, { x: 140, y: 40, w: 60, h: 16 })!;
    expect(l).toBeDefined();
    expect([l.x2, l.y2]).toEqual([140, 56]);
    expect(Math.hypot(l.x1 - 100, l.y1 - 100)).toBeCloseTo(10, 5);
    expect(Math.hypot(140 - 100, 56 - 100) - node.nodeRadiusPx).toBeGreaterThan(LEADER_GAP_PX);
  });
});
