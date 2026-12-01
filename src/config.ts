/** Shared tuning constants. World units are abstract; the UI shows them as metres via M_PER_UNIT. */
export const WORLD_SIZE = 1200;
export const GRID = 96;
export const M_PER_UNIT = 2;

export const VILLAGE = { x: 0, z: 430 };
/** Lift bases and run ends inside this radius count as "in the village". */
export const VILLAGE_RADIUS = 115;
/** Lift stations and run ends closer than this are connected. */
export const LINK_RADIUS = 38;
/** Guests will walk this far from a junction to reach a lodge or hut. */
export const AMENITY_RADIUS = 80;

/** Slope thresholds in degrees: below [0] is green, [1] blue, [2] black, above is double black. */
export const SLOPE_CLASSES = [13.5, 23, 32] as const;

export const DIFF_NAMES = ['Green', 'Blue', 'Black', 'Double Black'] as const;
export const DIFF_COLORS = ['#2fa84f', '#2d7dd2', '#1c2230', '#1c2230'] as const;
export const DIFF_HEX = [0x2fa84f, 0x2d7dd2, 0x1c2230, 0xc0392b] as const;
export const SKILL_NAMES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'] as const;

/** Game clock: minutes of game time per real second at 1x speed. */
export const GAME_MIN_PER_SEC = 2;
export const OPEN_HOUR = 8;
export const CLOSE_HOUR = 17;
export const NIGHT_SPEEDUP = 14;

export const START_MONEY = 45000;
/** How much the resort starts with and how far the bank will back it. That is the whole of the difficulty. */
export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Record<Difficulty, { name: string; blurb: string; money: number; credit: number }> = {
  easy: { name: 'Easy', blurb: '$75,000 in the bank and a patient lender', money: 75000, credit: 40000 },
  normal: { name: 'Normal', blurb: '$45,000 and an ordinary overdraft', money: START_MONEY, credit: 30000 },
  hard: { name: 'Hard', blurb: '$28,000 and a bank that wants it back', money: 28000, credit: 18000 },
};
export const DIFFICULTY_ORDER: Difficulty[] = ['easy', 'normal', 'hard'];
export const MAX_GUESTS = 600;

export function slopeClass(deg: number): number {
  if (deg < SLOPE_CLASSES[0]) return 0;
  if (deg < SLOPE_CLASSES[1]) return 1;
  if (deg < SLOPE_CLASSES[2]) return 2;
  return 3;
}

/**
 * The same scale without the steps: 0 to 1 is green, 1 to 2 blue, 2 to 3 black, 3 and up double black.
 * A pitch half way through the blue band grades 1.5. `Math.floor` of it is `slopeClass`.
 */
export function slopeGrade(deg: number): number {
  const [a, b, c] = SLOPE_CLASSES;
  if (deg < a) return Math.max(0, deg) / a;
  if (deg < b) return 1 + (deg - a) / (b - a);
  if (deg < c) return 2 + (deg - b) / (c - b);
  return 3 + Math.min(0.99, (deg - c) / 12);
}

export interface Vec2 {
  x: number;
  z: number;
}
