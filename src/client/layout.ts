import { zones } from '../shared/zones';

export const SCALE = 4;
export type Pt = { x: number; y: number };

/** World zones sit where the game's own world map puts them (y flipped for screen). */
export const worldPos = new Map<string, Pt>(
  zones.filter((z) => z.pos).map((z) => [z.id, { x: z.pos![0] * SCALE, y: -z.pos![1] * SCALE }]),
);
