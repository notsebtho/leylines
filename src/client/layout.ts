import { zoneById, zones } from '../shared/zones';
import type { Connection } from '../shared/types';

export const SCALE = 4;
export type Pt = { x: number; y: number };

/** World zones sit where the game's own world map puts them (y flipped for screen). */
export const worldPos = new Map<string, Pt>(
  zones.filter((z) => z.pos).map((z) => [z.id, { x: z.pos![0] * SCALE, y: -z.pos![1] * SCALE }]),
);

const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; };
const jitter = (id: string, k: number) => ((hash(id + k) % 1000) / 1000) * 2 - 1;

/**
 * Place Roads zones near the world zones their portals lead to, then relax so they don't overlap.
 * Zones whose chain never reaches the world map go in a column to the west.
 * Pass the previous positions so the map doesn't jump around on every update.
 */
export function layoutRoads(conns: Connection[], prev: Map<string, Pt>, extra: string[] = []): Map<string, Pt> {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
  for (const c of conns) { link(c.from, c.to); link(c.to, c.from); }
  for (const id of extra) if (!adj.has(id)) adj.set(id, new Set()); // e.g. home, shown even with no portals
  const roads = [...adj.keys()].filter((id) => zoneById.get(id)?.kind === 'road');
  const pos = new Map<string, Pt>();
  const at = (id: string) => worldPos.get(id) ?? pos.get(id);

  // breadth-first outward from the world map
  let frontier = roads.filter((id) => prev.has(id) || [...adj.get(id)!].some((n) => worldPos.has(n)));
  for (const id of frontier) {
    const p = prev.get(id);
    if (p) { pos.set(id, { ...p }); continue; }
    const anchors = [...adj.get(id)!].map((n) => worldPos.get(n)).filter(Boolean) as Pt[];
    const cx = anchors.reduce((s, a) => s + a.x, 0) / anchors.length;
    const cy = anchors.reduce((s, a) => s + a.y, 0) / anchors.length;
    pos.set(id, { x: cx + jitter(id, 1) * 60, y: cy + jitter(id, 2) * 60 });
  }
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) for (const n of adj.get(id)!) {
      if (pos.has(n) || worldPos.has(n)) continue;
      const p = pos.get(id)!;
      pos.set(n, prev.get(n) ?? { x: p.x + jitter(n, 1) * 80, y: p.y + jitter(n, 2) * 80 });
      next.push(n);
    }
    frontier = next;
  }
  // chains with no known world exit: a column west of the Royal continent
  const royal = [...worldPos].filter(([id]) => zoneById.get(id)!.color !== 'black').map(([, p]) => p);
  const westX = Math.min(...royal.map((p) => p.x)) - 320;
  const topY = Math.min(...royal.map((p) => p.y));
  let row = 0;
  for (const id of roads) {
    if (pos.has(id)) continue;
    const stack = [id];
    const base = { x: westX, y: topY + row * 220 };
    row++;
    while (stack.length) {
      const cur = stack.pop()!;
      if (pos.has(cur)) continue;
      pos.set(cur, prev.get(cur) ?? { x: base.x + jitter(cur, 1) * 120, y: base.y + jitter(cur, 2) * 80 });
      for (const n of adj.get(cur)!) if (!pos.has(n) && !worldPos.has(n)) stack.push(n);
    }
  }

  // relax: springs on portals, push apart from other Roads zones
  const ids = [...pos.keys()];
  for (let it = 0; it < 120; it++) {
    const f = new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
    for (const c of conns) {
      const a = at(c.from), b = at(c.to);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const k = ((d - 90) / d) * 0.08;
      f.get(c.from) && (f.get(c.from)!.x += dx * k, f.get(c.from)!.y += dy * k);
      f.get(c.to) && (f.get(c.to)!.x -= dx * k, f.get(c.to)!.y -= dy * k);
    }
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = pos.get(ids[i])!, b = pos.get(ids[j])!;
      const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
      if (d2 > 140 * 140) continue;
      const d = Math.sqrt(d2) || 1, push = ((140 - d) / d) * 0.25;
      f.get(ids[i])!.x -= dx * push; f.get(ids[i])!.y -= dy * push;
      f.get(ids[j])!.x += dx * push; f.get(ids[j])!.y += dy * push;
    }
    for (const id of ids) {
      if (prev.has(id) && it > 20) continue; // keep known zones mostly still
      const p = pos.get(id)!, d = f.get(id)!;
      p.x += Math.max(-20, Math.min(20, d.x));
      p.y += Math.max(-20, Math.min(20, d.y));
    }
  }
  return pos;
}
