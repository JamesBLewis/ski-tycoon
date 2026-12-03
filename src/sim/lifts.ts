import { DEG } from '../core/rng';
import { GAME_MIN_PER_SEC, type Vec2 } from '../config';
import type { Terrain } from '../world/terrain';

export interface LiftType {
  key: string;
  name: string;
  blurb: string;
  seats: number;
  /** Line speed in units per second. */
  speed: number;
  /** Distance between carriers along the cable. */
  spacing: number;
  /** Cable height above the ground at each support. */
  cableH: number;
  minClear: number;
  maxSpan: number;
  minLen: number;
  maxLen: number;
  /** Steepest average grade the lift can climb, in degrees. */
  maxSlope: number;
  baseCost: number;
  costPerUnit: number;
  /** Running cost per game hour while the lift turns: a fixed part plus a part per unit of line. */
  upkeep: number;
  upkeepPerUnit: number;
  /** Surface lifts drag riders along the snow. */
  surface: boolean;
  hang: number;
  family: 'surface' | 'chair' | 'cabin';
  /** How pleasant the ride is on a fine day, 0 to 100. */
  comfort: number;
  /** Least height the top station must gain over the base. */
  minRise: number;
}

export const LIFT_TYPES: Record<string, LiftType> = {
  carpet: {
    key: 'carpet', name: 'Magic Carpet', blurb: 'A conveyor belt for first-timers. Short and very gentle.',
    seats: 1, speed: 2.8, spacing: 5, cableH: 0.3, minClear: -99, maxSpan: 7, minLen: 18, maxLen: 110, maxSlope: 12,
    baseCost: 2200, costPerUnit: 16, upkeep: 9, upkeepPerUnit: 0.08, surface: true, hang: 0, family: 'surface', comfort: 58, minRise: 3,
  },
  rope: {
    key: 'rope', name: 'Rope Tow', blurb: 'The cheapest way up a short hill. Hard work on the arms.',
    seats: 1, speed: 5.4, spacing: 8, cableH: 2.3, minClear: 1.5, maxSpan: 26, minLen: 30, maxLen: 170, maxSlope: 16,
    baseCost: 1500, costPerUnit: 9, upkeep: 10, upkeepPerUnit: 0.07, surface: true, hang: 1.3, family: 'surface', comfort: 24, minRise: 5,
  },
  tbar: {
    key: 'tbar', name: 'T-Bar', blurb: 'Cheap and short. Great for a beginner area.',
    seats: 2, speed: 8, spacing: 15, cableH: 5, minClear: 3.2, maxSpan: 45, minLen: 40, maxLen: 260, maxSlope: 20,
    baseCost: 3500, costPerUnit: 14, upkeep: 20, upkeepPerUnit: 0.1, surface: true, hang: 3.6, family: 'surface', comfort: 36, minRise: 8,
  },
  double: {
    key: 'double', name: 'Double Chair', blurb: 'A slow, affordable workhorse.',
    seats: 2, speed: 8.5, spacing: 15, cableH: 11, minClear: 6, maxSpan: 75, minLen: 60, maxLen: 520, maxSlope: 38,
    baseCost: 9000, costPerUnit: 26, upkeep: 50, upkeepPerUnit: 0.14, surface: false, hang: 4.2, family: 'chair', comfort: 50, minRise: 8,
  },
  quad: {
    key: 'quad', name: 'Quad Chair', blurb: 'Twice the seats on a heavier rope. No faster than a double until it is made detachable.',
    seats: 4, speed: 8, spacing: 15, cableH: 12, minClear: 6.5, maxSpan: 85, minLen: 80, maxLen: 700, maxSlope: 40,
    baseCost: 22000, costPerUnit: 48, upkeep: 108, upkeepPerUnit: 0.22, surface: false, hang: 4.4, family: 'chair', comfort: 55, minRise: 8,
  },
  gondola: {
    key: 'gondola', name: 'Gondola', blurb: 'Long, high and fast. Reaches the summits.',
    seats: 8, speed: 15, spacing: 46, cableH: 17, minClear: 9, maxSpan: 130, minLen: 150, maxLen: 1100, maxSlope: 46,
    baseCost: 48000, costPerUnit: 82, upkeep: 195, upkeepPerUnit: 0.3, surface: false, hang: 5.2, family: 'cabin', comfort: 86, minRise: 8,
  },
};
export const LIFT_ORDER = ['carpet', 'rope', 'tbar', 'double', 'quad', 'gondola'];
/**
 * A surface lift can be built up a slope this many degrees steeper than it is meant for. Nobody
 * will stop you; whether the riders stay on is their business.
 */
export const BRAVE = 18;
/** A surface lift tolerates a short pitch this much steeper than its average. */
const PITCH_SLACK = 9;

/** Things that can be bolted on to a lift after it is built. */
/** How far apart riders sit across a chair (and stand across a surface lift's carrier). */
export const SEAT_GAP = 1.15;
export const SURFACE_GAP = 1.5;

export type LiftUpgrade = 'seats' | 'detachable' | 'bubble' | 'heated' | 'footrests' | 'loader' | 'lanes' | 'tunnel' | 'cafe';

export interface LiftUpgradeDef {
  key: LiftUpgrade;
  name: (t: LiftType) => string;
  blurb: string;
  fits: (t: LiftType) => boolean;
  cost: (l: Lift) => number;
  /** Another upgrade that has to be fitted first. */
  needs?: (l: Lift) => LiftUpgrade | null;
}

const hundreds = (v: number) => Math.max(100, Math.round(v / 100) * 100);
export const LIFT_UPGRADES: Record<LiftUpgrade, LiftUpgradeDef> = {
  seats: {
    key: 'seats', name: (t) => (t.family === 'cabin' ? 'Ten-seat cabins' : t.seats <= 2 ? 'Triple chairs' : 'Six-pack chairs'),
    blurb: 'Wider carriers: more guests on every one. A six-seater is too heavy to load at full speed, so it needs detachable grips.',
    fits: (t) => t.family !== 'surface', cost: (l) => hundreds(l.plan.cost * 0.4),
    needs: (l) => (l.type.family === 'chair' && l.type.seats >= 4 && !l.has('detachable') ? 'detachable' : null),
  },
  detachable: {
    key: 'detachable', name: () => 'Detachable grips',
    blurb: 'Chairs let go of the rope in a long terminal and crawl round for easy loading, then fly up the line at nearly twice the speed.',
    fits: (t) => t.family === 'chair', cost: (l) => hundreds(l.plan.cost * 0.6),
  },
  bubble: {
    key: 'bubble', name: () => 'Weather bubbles',
    blurb: 'Hoods that open in the station and close on the line keep out the cold and snow, and the lift rides out all but the highest storms. Needs detachable grips.',
    fits: (t) => t.family === 'chair', cost: (l) => hundreds(l.plan.cost * 0.3),
    needs: (l) => (l.has('detachable') ? null : 'detachable'),
  },
  heated: {
    key: 'heated', name: () => 'Heated seats',
    blurb: 'Power rails in the bottom terminal warm each seat as it passes. Takes the edge off a cold day. Needs detachable grips.',
    fits: (t) => t.family === 'chair', cost: (l) => hundreds(l.plan.cost * 0.12),
    needs: (l) => (l.has('detachable') ? null : 'detachable'),
  },
  footrests: {
    key: 'footrests', name: () => 'Footrests',
    blurb: 'Safety bars with somewhere to rest tired legs.',
    fits: (t) => t.family === 'chair', cost: (l) => hundreds(900 + l.carriers.length * 60),
  },
  loader: {
    key: 'loader', name: () => 'Loading carpet',
    blurb: 'A conveyor at the load board carries riders along with the chair, so a fixed-grip line can run 15% faster.',
    fits: (t) => t.family === 'chair', cost: () => 3800,
  },
  lanes: {
    key: 'lanes', name: () => 'Singles and ski school lanes',
    blurb: 'Two extra lanes beside the queue. Singles fill the seats groups leave empty, so chairs go up full; ski school classes get every other chair. For chairs of three seats or more.',
    fits: (t) => t.family === 'chair', cost: () => 2800,
    needs: (l) => (l.seats >= 3 ? null : 'seats'),
  },
  tunnel: {
    key: 'tunnel', name: () => 'Weather tunnel',
    blurb: 'A glazed gallery over the belt: warm and dry whatever the sky is doing.',
    fits: (t) => t.key === 'carpet', cost: (l) => hundreds(1500 + l.L * 55),
  },
  cafe: {
    key: 'cafe', name: () => 'Summit café',
    blurb: 'A café beside the top station, for coffee with a view.',
    fits: (t) => t.key !== 'carpet' && t.key !== 'rope', cost: () => 7000,
  },
};
export const LIFT_UPGRADE_ORDER: LiftUpgrade[] = ['seats', 'detachable', 'bubble', 'heated', 'footrests', 'loader', 'lanes', 'tunnel', 'cafe'];

export const LIFT_COLORS = [0xd94a3d, 0xf2a03d, 0x2f9c95, 0x7a5cc9, 0xe06c9f, 0x3d7dd9, 0x6aa84f, 0xf2c94c];

export interface LiftData {
  id: number;
  type: string;
  name: string;
  a: Vec2;
  b: Vec2;
  open: boolean;
  color: number;
  /** Daily operating hours (24h clock). Optional so older saves still load. */
  openHour?: number;
  closeHour?: number;
  upgrades?: LiftUpgrade[];
}

/** How far up the line from the bottom bullwheel riders sit down, and how far short of the top one they stand up. */
export const LOAD_AT = 2.4;
export const UNLOAD_AT = 3.2;
/** Length of line inside a detachable terminal, over which carriers slow down and speed up again. */
export const TERMINAL = 17;
/** Speed through a detachable station, as a fraction of line speed. */
export const STATION_CRAWL = 0.2;
/** Distance from each station to its first tower, where the rope climbs out of the low terminal. */
const FIRST_TOWER = 15;
/** Level rope at a fixed-grip station: out past the load board to the hold-down sheaves on the nose. */
export const NOSE = 4.5;
/** Grade of the ramp from the snow up to a station deck that has had to be raised. */
export const RAMP_GRADE = 0.2;
/** The most a deck can be built up above the ground at its low end. */
const MAX_DECK_RISE = 9;

/**
 * Height of the rope at a station. Chairs and cabins come down to a low terminal so that a seat
 * passes knee-high over the loading board; surface lifts keep their rope where it is.
 */
export function stationHeight(type: LiftType): number {
  return type.family === 'surface' ? type.cableH : type.hang + (type.family === 'cabin' ? 1.3 : 1.25);
}

const TABLE_STEP = 2;

/** Queue maze layout: rows of two per lane, distance from the station, and spacing. */
export const QUEUE_ROWS = 9;
export const QUEUE_ROW_GAP = 2.3;
export const QUEUE_LANE_GAP = 3.6;
/** Lanes that get rope fences (longer queues spill out past them). */
export const QUEUE_FENCED_LANES = 3;

/** The straight lanes beside the maze on a lift with singles and ski school lanes: which is which, how many they hold, and how far apart people stand. */
export const SINGLES = 1;
export const SCHOOL = 2;
export type QueueLane = 0 | typeof SINGLES | typeof SCHOOL;
export const SIDE_LANE_ROOM = 10;
export const SIDE_LANE_GAP = 1.9;
/** Length of one lane of the maze, and of one lane plus the turn into the next. */
const LANE_LEN = (QUEUE_ROWS - 1) * QUEUE_ROW_GAP;
const LANE_PITCH = LANE_LEN + QUEUE_LANE_GAP;
/** Seconds a ticket turnstile stays open after a pass is read, and the timing gates after a chair goes by. */
export const SCAN_OPEN = 0.5;
export const GATE_OPEN = 0.9;

export const LIFT_OPEN_RANGE = [6, 11] as const;
export const LIFT_CLOSE_RANGE = [13, 22] as const;

export interface Support {
  /** Horizontal distance from the base station. */
  d: number;
  x: number;
  z: number;
  ground: number;
  top: number;
  /**
   * What stands here. A `station` is the bullwheel end of a terminal and a `mouth` is the other end,
   * where the rope leaves it; between the two the rope runs level. Everything else is a line tower.
   */
  role: 'station' | 'mouth' | 'tower';
}

export interface LiftPlan {
  valid: boolean;
  reason: string;
  supports: Support[];
  /** Horizontal length. */
  dist: number;
  /** Length along the cable. */
  length: number;
  rise: number;
  grade: number;
  cost: number;
  /** Length of level rope inside each terminal, from the bullwheel to the mouth. 0 for surface lifts. */
  terminal: number;
  /** Degrees steeper than this kind of lift is meant for (surface lifts only; 0 when it is within its limits). */
  steep: number;
  /** Something the builder should know about a plan that is nevertheless allowed. */
  warning: string;
}

/** Work out towers and cable for a proposed lift line and check it can be built. */
export function planLift(type: LiftType, a: Vec2, b: Vec2, terrain: Terrain, detachable = false): LiftPlan {
  const dx = b.x - a.x, dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  const plan: LiftPlan = { valid: false, reason: '', supports: [], dist, length: dist, rise: 0, grade: 0, cost: 0, terminal: 0, steep: 0, warning: '' };
  if (dist < 1) {
    plan.reason = 'Pick the top station';
    return plan;
  }
  const ux = dx / dist, uz = dz / dist;
  const ground = (d: number) => terrain.heightAt(a.x + ux * d, a.z + uz * d);
  const mk = (d: number): Support => {
    const g = ground(d);
    return { d, x: a.x + ux * d, z: a.z + uz * d, ground: g, top: g + type.cableH, role: 'tower' };
  };

  // Regular spacing first, then add a tower wherever the cable gets too close to the snow
  // (this is what puts a tower on the lip of every ridge).
  let sup: Support[] = [];
  // How many supports at each end belong to the station rather than the line.
  let ends = 1;
  let deckRise = 0;
  if (type.family === 'surface') {
    const segs = Math.max(1, Math.ceil(dist / type.maxSpan));
    for (let i = 0; i <= segs; i++) sup.push(mk((dist * i) / segs));
    sup[0].role = sup[sup.length - 1].role = 'station';
  } else {
    // An aerial lift has a terminal at each end. The rope runs level through it, at seat height above
    // a flat deck, from the bullwheel to the mouth; only there does it start to climb to the first
    // tower. A detachable terminal is long (the carriers slow down and speed up inside it), a
    // fixed-grip one only reaches the hold-down sheaves on its nose.
    let gap = FIRST_TOWER;
    let term = detachable || type.family === 'cabin' ? TERMINAL : NOSE;
    if (dist < 2 * (term + gap) + 10) gap = 8;
    if (dist < 2 * (term + gap) + 10) term = Math.max(NOSE, (dist - 2 * gap - 10) / 2);
    plan.terminal = term;
    const sh = stationHeight(type);
    // The deck sits at the highest ground under the terminal, so the level rope clears all of it.
    let baseDeck = -Infinity, topDeck = -Infinity;
    for (let d = 0; d <= term + 1.99; d += 2) {
      baseDeck = Math.max(baseDeck, ground(Math.min(d, term)));
      topDeck = Math.max(topDeck, ground(dist - Math.min(d, term)));
    }
    deckRise = Math.max(baseDeck - ground(0), topDeck - ground(dist - term));
    const end = (d: number, deck: number, role: Support['role']): Support => ({ d, x: a.x + ux * d, z: a.z + uz * d, ground: deck, top: deck + sh, role });
    sup.push(end(0, baseDeck, 'station'), end(term, baseDeck, 'mouth'));
    const from = term + gap, to = dist - term - gap;
    if (to - from < 4) sup.push(mk(dist / 2));
    else {
      const segs = Math.max(1, Math.ceil((to - from) / type.maxSpan));
      for (let i = 0; i <= segs; i++) sup.push(mk(from + ((to - from) * i) / segs));
    }
    sup.push(end(dist - term, topDeck, 'mouth'), end(dist, topDeck, 'station'));
    ends = 3;
  }
  for (let iter = 0; iter < 60; iter++) {
    let worst = type.minClear, worstD = -1, worstSeg = -1;
    // The rope inside the terminals and the short climb out of them are meant to be low: only the line between towers is checked.
    for (let i = ends - 1; i < sup.length - ends; i++) {
      const s0 = sup[i], s1 = sup[i + 1];
      const span = s1.d - s0.d;
      for (let d = s0.d + 4; d < s1.d - 3.9; d += 4) {
        const cy = s0.top + ((s1.top - s0.top) * (d - s0.d)) / span;
        const clear = cy - ground(d);
        if (clear < worst) {
          worst = clear;
          worstD = d;
          worstSeg = i;
        }
      }
    }
    if (worstSeg < 0) break;
    const s0 = sup[worstSeg], s1 = sup[worstSeg + 1];
    if (worstD - s0.d < 9 || s1.d - worstD < 9) {
      // No room for another tower: raise the nearer one instead.
      const near = worstD - s0.d < s1.d - worstD ? s0 : s1;
      near.top += 2.5;
      if (near.top - near.ground > 60) break;
    } else {
      sup.splice(worstSeg + 1, 0, mk(worstD));
    }
  }
  plan.supports = sup;
  let length = 0;
  for (let i = 0; i < sup.length - 1; i++) {
    length += Math.hypot(sup[i + 1].d - sup[i].d, sup[i + 1].top - sup[i].top);
  }
  plan.length = length;
  plan.rise = sup[sup.length - 1].ground - sup[0].ground;
  plan.grade = Math.atan2(plan.rise, dist) * DEG;
  plan.cost = Math.round((type.baseCost + type.costPerUnit * length) / 100) * 100;

  let steepest = 0;
  if (type.surface) {
    for (let d = 0; d < dist - 8; d += 8) steepest = Math.max(steepest, Math.atan2(ground(d + 8) - ground(d), 8) * DEG);
  }

  if (!terrain.inBounds(a.x, a.z, 24) || !terrain.inBounds(b.x, b.z, 24)) plan.reason = 'Too close to the edge of the map';
  else if (dist < type.minLen) plan.reason = `Too short (min ${Math.round(type.minLen * 2)} m)`;
  else if (dist > type.maxLen) plan.reason = `Too long for a ${type.name} (max ${Math.round(type.maxLen * 2)} m)`;
  else if (plan.rise < type.minRise) plan.reason = 'The top station must be higher than the base';
  else if (!type.surface && plan.grade > type.maxSlope) plan.reason = `Too steep for a ${type.name}`;
  else if (type.surface && (plan.grade > type.maxSlope + BRAVE || steepest > type.maxSlope + PITCH_SLACK + BRAVE)) {
    plan.reason = `Too steep even for the brave (${Math.round(Math.max(plan.grade, steepest))}°): nobody could hold on to a ${type.name} up that`;
  } else if (terrain.slopeAt(a.x, a.z) > 30 || terrain.slopeAt(b.x, b.z) > 34) plan.reason = 'Stations need flatter ground';
  else if (deckRise > MAX_DECK_RISE) plan.reason = `The ground is too steep for a ${Math.round(plan.terminal * 2)} m terminal`;
  else plan.valid = true;
  if (plan.valid && type.surface) {
    // Past what it is meant for, the line can still be built. It is the guests' choice to ride it.
    plan.steep = Math.max(0, plan.grade - type.maxSlope, steepest - type.maxSlope - PITCH_SLACK);
    if (plan.steep > 0) {
      plan.warning = `${Math.round(Math.max(plan.grade, steepest - PITCH_SLACK))}°: steeper than a ${type.name} is meant for (${type.maxSlope}°). Most riders will fall off, and rescues there risk an avalanche`;
    }
  }
  return plan;
}

export interface Carrier {
  /** Position on the loop: 0..L going up, L..2L coming back down. */
  u: number;
  riders: number[];
  /** Off the rope and in the barn for the night. */
  parked?: boolean;
}

/**
 * Where a lift that stores its carriers overnight is in that routine: every carrier out on the
 * `line`; `stowing` them one at a time as they come round to the bottom station; all `stowed`; or
 * `launching` them back on to the rope, evenly spaced, before the first guests.
 */
export type StowCycle = 'line' | 'stowing' | 'stowed' | 'launching';
const ease = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** A built lift: geometry, moving carriers, and the queue at the base. */
export class Lift {
  id: number;
  type: LiftType;
  name: string;
  a: Vec2;
  b: Vec2;
  /** Switched on by the player. Whether it is actually turning also depends on the clock. */
  open: boolean;
  openHour: number;
  closeHour: number;
  /** Taking new riders right now (switched on and inside its operating hours). */
  accepting = false;
  /** Closes within the hour: guests stop relying on it to get home. */
  closingSoon = false;
  /** Carriers are moving (accepting, or still clearing the last riders after closing). */
  running = false;
  /** Ski patrollers riding, or about to: the lift keeps turning for them after hours. */
  reserved = 0;
  /** Supports standing on a piste (they get a crash pad), and stations a piste runs past (a rope fence). */
  pads = new Set<number>();
  fencedBase = false;
  fencedTop = false;
  padKey = '';
  cycle: StowCycle = 'line';
  /** Seconds since the last carrier was launched. */
  private launchT = 0;
  /** Broken down and waiting for the mechanics. */
  broken = false;
  /** Game hours of repair work still to do. */
  repairLeft = 0;
  breakdowns = 0;
  /** Switched on, but its operator has not arrived (or there is nobody to send). */
  unstaffed = false;
  /** Stopped because a storm is blowing across its top station. */
  windHold = false;
  /** Height of the top station as a fraction of the mountain. */
  topAltitude = 0.5;
  costToday = 0;
  upgrades = new Set<LiftUpgrade>();
  /** Bumped whenever the lift needs redrawing (new towers, new upgrades). */
  version = 0;
  color: number;
  plan!: LiftPlan;
  dirX = 0;
  dirZ = 1;
  /** Cable polyline: cumulative length and points. */
  private cum: number[] = [];
  L = 1;
  /** Length of the half-turn around a bullwheel. */
  arc = 0;
  /** Once round: up the line, around the top wheel, down, and around the bottom one. */
  loop = 2;
  /** Seconds a carrier takes to go once round. */
  loopTime = 1;
  /** Arc length against time for one circuit, sampled every `TABLE_STEP` units. */
  private timeAt: number[] = [0];
  carriers: Carrier[] = [];
  queue: number[] = [];
  /** The singles lane and the ski school lane (lifts with that upgrade only), front first. */
  singles: number[] = [];
  school: number[] = [];
  /** Ski school classes are given every other chair: true when the next one is theirs. */
  schoolTurn = false;
  /** Riders who have been let through the gate and are standing on the load board for the next carrier. */
  loading: number[] = [];
  /** Seconds left before the timing gates at the wait line swing shut again. */
  gate = 0;
  /** The same for each of the two ticket turnstiles at the mouth of the maze. */
  scan = [0, 0];
  ridersToday = 0;
  /** Riders who boarded from the singles or the ski school lane today. */
  sideRidersToday = 0;
  /** Riders who have fallen off today (a surface lift built steeper than it is meant for). */
  tumblesToday = 0;
  ridersTotal = 0;
  /** Smoothed queue wait in seconds. */
  waitAvg = 0;

  constructor(data: LiftData, type: LiftType, terrain: Terrain) {
    this.id = data.id;
    this.type = type;
    this.name = data.name;
    this.a = { ...data.a };
    this.b = { ...data.b };
    this.open = data.open;
    this.openHour = data.openHour ?? 8;
    this.closeHour = data.closeHour ?? 17;
    this.color = data.color;
    for (const u of data.upgrades ?? []) if (LIFT_UPGRADES[u]?.fits(type)) this.upgrades.add(u);
    this.rebuild(terrain);
  }

  rebuild(terrain: Terrain) {
    this.version++;
    this.plan = planLift(this.type, this.a, this.b, terrain, this.has('detachable'));
    const s = this.plan.supports;
    this.dirX = (this.b.x - this.a.x) / this.plan.dist;
    this.dirZ = (this.b.z - this.a.z) / this.plan.dist;
    this.cum = [0];
    for (let i = 0; i < s.length - 1; i++) {
      this.cum.push(this.cum[i] + Math.hypot(s[i + 1].d - s[i].d, s[i + 1].top - s[i].top));
    }
    const oldLoop = this.loop;
    this.L = this.cum[this.cum.length - 1];
    this.arc = (Math.PI * this.gauge) / 2;
    this.loop = 2 * this.L + 2 * this.arc;
    this.topAltitude = s[s.length - 1].ground / terrain.maxHeight;
    this.retime();
    if (this.carriers.length) {
      // The line changed under the carriers: keep them (and their riders), just rescale.
      for (const c of this.carriers) c.u = (c.u / oldLoop) * this.loop;
      this.respace();
      return;
    }
    // Carriers sit `spacing` apart out on the line; in a detachable terminal they bunch up.
    this.respace();
  }

  /**
   * Detachable chairs with bubbles, and gondola cabins, do not spend the night out on the rope:
   * at shutdown each one is run off into the barn as it comes round, and at startup they are fed
   * back on one by one.
   */
  get stows(): boolean {
    return this.type.family === 'cabin' || (this.has('detachable') && this.has('bubble'));
  }

  /** Every carrier is in the barn. */
  get garaged(): boolean {
    return this.cycle === 'stowed';
  }

  /** Carriers out on the rope right now. */
  get onLine(): number {
    let n = 0;
    for (const c of this.carriers) if (!c.parked) n++;
    return n;
  }

  /** Put every carrier away at once (a lift built or loaded outside its working day). */
  stowAll() {
    if (!this.stows) return;
    for (const c of this.carriers) if (!c.riders.length) c.parked = true;
    this.cycle = this.onLine ? 'stowing' : 'stowed';
  }

  /**
   * Run the storage routine for `dt` seconds. `wanted`: there are riders to carry right now.
   * `soon`: there will be shortly (staffed, and about to open). Returns whether the rope turns.
   */
  turn(dt: number, wanted: boolean, soon: boolean): boolean {
    if (!this.stows) {
      if (this.cycle !== 'line') {
        for (const c of this.carriers) c.parked = false;
        this.cycle = 'line';
      }
      return wanted;
    }
    switch (this.cycle) {
      case 'line':
        if (wanted || soon) return wanted;
        // Nothing left to carry: start taking them off.
        this.cycle = 'stowing';
        return true;
      case 'stowing':
        if (wanted || soon) {
          this.cycle = 'launching';
          this.launchT = Infinity;
          return true;
        }
        if (!this.onLine) {
          this.cycle = 'stowed';
          return false;
        }
        return true;
      case 'stowed':
        if (!wanted && !soon) return false;
        this.cycle = 'launching';
        this.launchT = Infinity;
        return true;
      default: {
        if (!wanted && !soon) {
          this.cycle = 'stowing';
          return true;
        }
        // One carrier on to the rope every slot, so they end up an equal time apart.
        this.launchT += dt;
        const slot = this.loopTime / this.carriers.length;
        if (this.launchT >= slot) {
          const next = this.carriers.find((c) => c.parked);
          if (next) {
            next.parked = false;
            next.u = 0;
            this.launchT = this.launchT === Infinity ? 0 : this.launchT - slot;
          }
        }
        if (this.onLine === this.carriers.length) this.cycle = 'line';
        return true;
      }
    }
  }

  /** Bring every carrier out at once (a resort loaded in the middle of its day). */
  unstowAll() {
    for (const c of this.carriers) c.parked = false;
    this.cycle = 'line';
  }

  /** A carrier has come round to the bottom station: during shutdown, that is where it leaves the rope. */
  home(c: Carrier) {
    if (this.cycle === 'stowing' && !c.riders.length) c.parked = true;
  }

  /**
   * How far a chair's restraint bar is raised: 0 down across the riders' laps, 1 right up. It comes
   * down once they are clear of the load board and goes up on the approach to the top. An empty
   * chair travels with it up; a bubble chair shuts everything outside the stations, both ways.
   */
  barOpen(c: Carrier): number {
    if (this.has('bubble')) return Math.min(1, this.inStation(c.u) * 1.6);
    if (!c.riders.length || c.u >= this.L) return 1;
    return 1 - ease((c.u - LOAD_AT - 1.5) / 8) * (1 - ease((c.u - (this.L - UNLOAD_AT - 14)) / 9));
  }

  /** How far a gondola cabin's doors are open: wide in the stations, shut for the whole of the line. */
  doorOpen(c: Carrier): number {
    return ease(this.inStation(c.u) * 2.2 - 0.7);
  }

  /** Grips let go of the rope in the stations, so carriers crawl through them (gondolas, and chairs once upgraded). */
  get detaches(): boolean {
    return this.type.family === 'cabin' || this.has('detachable');
  }

  /** 1 inside a terminal, falling to 0 once a carrier is out on the line. */
  inStation(u: number): number {
    const v = ((u % this.loop) + this.loop) % this.loop;
    let d: number;
    if (v < this.L) d = Math.min(v, this.L - v);
    else if (v < this.L + this.arc) d = 0;
    else if (v < 2 * this.L + this.arc) d = Math.min(v - this.L - this.arc, 2 * this.L + this.arc - v);
    else d = 0;
    // Dead slow for the first third of the terminal (the load and unload points), then winding up to line speed.
    return Math.max(0, Math.min(1, (1 - d / Math.max(NOSE, this.plan.terminal)) * 1.5));
  }

  /** How fast a carrier at u is moving. */
  speedAt(u: number): number {
    if (!this.detaches) return this.speed;
    const near = this.inStation(u);
    // Gondola cabins creep past a level platform, slower still than a chair.
    const crawl = this.type.family === 'cabin' ? STATION_CRAWL * 0.5 : STATION_CRAWL;
    return this.speed * (1 - (1 - crawl) * near * near);
  }

  /** Rebuild the table of time against distance around the loop. */
  private retime() {
    const n = Math.max(8, Math.ceil(this.loop / TABLE_STEP));
    this.timeAt = [0];
    for (let i = 0; i < n; i++) {
      const u0 = (i * this.loop) / n, step = this.loop / n;
      this.timeAt.push(this.timeAt[i] + step / this.speedAt(u0 + step / 2));
    }
    this.loopTime = this.timeAt[n];
  }

  /** Seconds from the start of the loop to u. */
  private timeTo(u: number): number {
    const n = this.timeAt.length - 1;
    const f = (Math.max(0, Math.min(this.loop, u)) / this.loop) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return this.timeAt[i] + (this.timeAt[i + 1] - this.timeAt[i]) * (f - i);
  }

  private atTime(t: number): number {
    const n = this.timeAt.length - 1;
    const w = ((t % this.loopTime) + this.loopTime) % this.loopTime;
    let lo = 0, hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.timeAt[mid] <= w) lo = mid;
      else hi = mid;
    }
    const span = this.timeAt[lo + 1] - this.timeAt[lo] || 1;
    return ((lo + (w - this.timeAt[lo]) / span) / n) * this.loop;
  }

  /**
   * Put the carriers an equal time apart, keeping their order. On a fixed-grip lift that is an equal
   * distance; on a detachable one they close up in the stations and string out on the line.
   */
  respace() {
    this.retime();
    // A faster line needs more carriers to keep them the same distance apart out on the rope.
    const want = Math.max(2, Math.floor((this.loopTime * this.speed) / this.type.spacing));
    while (this.carriers.length < want) this.carriers.push({ u: ((this.carriers.length + 0.5) / want) * this.loop, riders: [] });
    const order = [...this.carriers].sort((p, q) => p.u - q.u);
    const t0 = order.length ? this.timeTo(order[0].u) : 0;
    order.forEach((c, i) => (c.u = this.atTime(t0 + (i / order.length) * this.loopTime)));
  }

  /** Move a carrier on by dt seconds. */
  advance(c: Carrier, dt: number): void {
    c.u += this.speedAt(c.u) * dt;
    if (c.u >= this.loop) c.u -= this.loop;
  }

  /** Gap between the up and down cables. */
  get gauge(): number {
    const k = this.type.key;
    return k === 'gondola' ? 5 : k === 'tbar' ? 2.6 : k === 'rope' ? 2.4 : k === 'carpet' ? 0 : this.has('seats') ? 4.6 : 3.8;
  }

  has(u: LiftUpgrade): boolean {
    return this.upgrades.has(u);
  }

  /** Riders per carrier, with any wider chairs or cabins fitted. */
  get seats(): number {
    return this.type.seats + (this.has('seats') ? (this.type.seats <= 2 ? 1 : 2) : 0);
  }

  /** Line speed in units per second. */
  get speed(): number {
    // A loading carpet only helps a fixed-grip chair: a detachable one is already crawling at the load board.
    return this.type.speed * (this.has('detachable') ? 1.9 : this.has('loader') ? 1.15 : 1);
  }

  /** A storm stops the lift if its top station sits higher than this fraction of the mountain. */
  get windLimit(): number {
    if (this.type.surface) return Infinity;
    return 0.5 + (this.has('bubble') ? 0.24 : 0) + (this.has('detachable') ? 0.08 : 0);
  }

  /** How much of the weather the riders are sheltered from, 0 to 1. */
  get shelter(): number {
    return this.type.family === 'cabin' || this.has('tunnel') ? 1 : this.has('bubble') ? 0.85 : 0;
  }

  /** Degrees steeper than this kind of lift is meant for (0 for one within its limits). */
  get steep(): number {
    return this.plan.steep;
  }

  /** Comfort of a ride right now, 0 to 100: the hardware, less whatever the weather throws at an open seat. */
  comfort(temp = -3, snowing = false, storm = false): number {
    let c = this.type.comfort;
    // Clinging to a belt or a bar up a slope it was never meant for is nobody's idea of a rest.
    c -= Math.min(30, this.steep * 2.5);
    if (this.has('footrests')) c += 12;
    if (this.has('bubble')) c += 14;
    if (this.has('detachable')) c += 8;
    if (this.has('loader')) c += 5;
    if (this.has('tunnel')) c += 24;
    if (this.has('heated')) c += 6;
    // A long, slow haul on an open chair wears thin.
    if (this.type.family === 'chair') c -= Math.min(12, Math.max(0, this.rideTime - 38) / 3.5);
    const cold = Math.min(1, Math.max(0, (-4 - temp) / 9)) * 16 + (snowing ? 8 : 0) + (storm ? 14 : 0);
    c -= cold * (1 - this.shelter) * (this.has('heated') ? 0.6 : 1);
    return Math.max(0, Math.min(100, Math.round(c)));
  }

  /** Riders per second when every seat is full. */
  get capacityPerSec(): number {
    return (this.seats * this.carriers.length) / this.loopTime;
  }

  /** Riders per game hour. */
  get capacityPerHour(): number {
    return Math.round((this.capacityPerSec * 60) / GAME_MIN_PER_SEC);
  }

  /** What it costs to keep this lift turning for one game hour. */
  get runCost(): number {
    const extra = (this.has('detachable') ? 0.3 : 0) + (this.has('seats') ? 0.1 : 0) + (this.has('bubble') ? 0.08 : 0) + (this.has('heated') ? 0.06 : 0) + (this.has('loader') ? 0.05 : 0) + (this.has('tunnel') ? 0.15 : 0);
    return Math.round((this.type.upkeep + this.type.upkeepPerUnit * this.L) * (1 + extra));
  }

  get rideTime(): number {
    return this.timeTo(this.L - UNLOAD_AT) - this.timeTo(LOAD_AT);
  }

  get estWait(): number {
    return this.queue.length / this.capacityPerSec;
  }

  /**
   * Point on the rope at u, measured round the loop from the bottom bullwheel: up the line on one
   * side, around the top wheel, down the other side and around the bottom wheel. `heading` is the
   * direction of travel there.
   */
  cablePoint(u: number, out: { x: number; y: number; z: number; heading?: number }) {
    const s = this.plan.supports;
    const half = this.gauge * 0.5;
    const yaw = Math.atan2(this.dirX, this.dirZ);
    const v = ((u % this.loop) + this.loop) % this.loop;
    const turn = (phi: number, top: boolean) => {
      // Half a turn around a wheel: `phi` runs from 0 where the carrier arrives to pi where it leaves.
      const sup = top ? s[s.length - 1] : s[0];
      const sign = top ? 1 : -1;
      const side = sign * Math.cos(phi) * half, along = sign * Math.sin(phi) * half;
      out.x = (top ? this.b.x : this.a.x) + this.dirX * along - this.dirZ * side;
      out.z = (top ? this.b.z : this.a.z) + this.dirZ * along + this.dirX * side;
      out.y = sup.top;
      out.heading = yaw + (top ? 0 : Math.PI) + phi;
      return out;
    };
    if (v >= this.L && v < this.L + this.arc) return turn(((v - this.L) / this.arc) * Math.PI, true);
    if (v >= 2 * this.L + this.arc) return turn(((v - 2 * this.L - this.arc) / (this.arc || 1)) * Math.PI, false);
    const up = v < this.L;
    const d = up ? v : 2 * this.L + this.arc - v;
    let i = 0;
    while (i < this.cum.length - 2 && this.cum[i + 1] < d) i++;
    const t = (d - this.cum[i]) / (this.cum[i + 1] - this.cum[i] || 1);
    const hd = s[i].d + (s[i + 1].d - s[i].d) * t;
    const side = (up ? 1 : -1) * half;
    out.x = this.a.x + this.dirX * hd - this.dirZ * side;
    out.z = this.a.z + this.dirZ * hd + this.dirX * side;
    out.y = s[i].top + (s[i + 1].top - s[i].top) * t;
    out.heading = up ? yaw : yaw + Math.PI;
    return out;
  }

  /** How far behind the bottom bullwheel the front of the queue waits: just clear of the carriers swinging round it. */
  get queueStart(): number {
    return Math.max(4.4, this.gauge * 0.5 + 2.8);
  }

  /**
   * Where the i-th person in the queue stands. The line is a switchback maze behind the station:
   * pairs shuffle up one lane, turn, and come back down the next. The front row is the "wait here"
   * line. Returns the direction that lane moves in (+1 towards the station, -1 away from it).
   */
  queueSlot(i: number, out: Vec2): number {
    const pair = Math.floor(i / 2), col = i % 2;
    const lane = Math.floor(pair / QUEUE_ROWS), q = pair % QUEUE_ROWS;
    const towards = lane % 2 === 0;
    const along = towards ? q : QUEUE_ROWS - 1 - q;
    const back = this.queueStart + along * QUEUE_ROW_GAP;
    // Lane 0 lines up with the uphill cable; further lanes stack away from the operator's hut.
    const side = this.gauge * 0.5 - lane * QUEUE_LANE_GAP + (col - 0.5) * 1.5;
    out.x = this.a.x - this.dirX * back - this.dirZ * side;
    out.z = this.a.z - this.dirZ * back + this.dirX * side;
    return towards ? 1 : -1;
  }

  /**
   * Height of the station decks and the ramp up to the bottom one at (x, z), or -Infinity away from
   * them. A terminal on sloping ground is built up level, so guests there stand above the snow.
   */
  deckAt(x: number, z: number): number {
    if (this.type.family === 'surface') return -Infinity;
    const s = this.plan.supports, term = this.plan.terminal, half = this.gauge * 0.5;
    let rx = x - this.a.x, rz = z - this.a.z;
    let along = rx * this.dirX + rz * this.dirZ, side = -rx * this.dirZ + rz * this.dirX;
    if (along < term + 2 && along > -70) {
      if (along > -(half + 1.2)) {
        if (Math.abs(side) < half + 6.5) return s[0].ground + 0.4;
      } else if (side < half + 3.4 + (this.sideLanes ? QUEUE_LANE_GAP * 2 : 0) && side > half - QUEUE_LANE_GAP * (QUEUE_FENCED_LANES + 1) - 1.5) {
        // The ramp runs down from the back of the deck, under the queue maze.
        return s[0].ground + 0.4 + (along + half + 1.2) * RAMP_GRADE;
      }
    }
    rx = x - this.b.x;
    rz = z - this.b.z;
    along = rx * this.dirX + rz * this.dirZ;
    side = -rx * this.dirZ + rz * this.dirX;
    if (along > -(term + 2) && along < half + 2 && Math.abs(side) < half + 6.5) return s[s.length - 1].ground + 0.4;
    return -Infinity;
  }

  /**
   * The queue as a path. `t` is the distance a guest still has to shuffle to reach the wait line:
   * 0 at the front, growing back along lane 0, round the turn into lane 1, and so on. Guests walk
   * this path rather than cutting across the fences.
   */
  slotT(i: number): number {
    const pair = Math.floor(i / 2);
    return Math.floor(pair / QUEUE_ROWS) * LANE_PITCH + (pair % QUEUE_ROWS) * QUEUE_ROW_GAP;
  }

  /** This lift has a singles lane and a ski school lane beside its queue. */
  get sideLanes(): boolean {
    return this.has('lanes') && this.seats >= 3;
  }

  /** The people queueing in one lane: the maze (0), singles or ski school. */
  laneQueue(lane: QueueLane): number[] {
    return lane === SINGLES ? this.singles : lane === SCHOOL ? this.school : this.queue;
  }

  /** Everybody waiting to ride, whichever lane they are in. */
  get waiting(): number {
    return this.queue.length + this.singles.length + this.school.length;
  }

  /** Take a guest out of whichever lane they are standing in. */
  leaveQueue(id: number) {
    for (const list of [this.queue, this.singles, this.school]) {
      const i = list.indexOf(id);
      if (i >= 0) list.splice(i, 1);
    }
  }

  /** How far the mouth of a side lane is from its front: where guests walk to before joining it. */
  get sideEntry(): number {
    return LANE_LEN + 4;
  }

  /**
   * The point `t` back from the front of a side lane. They run straight, beside lane 0 of the maze
   * on the operator's side: singles next to it, ski school outside that.
   */
  sidePoint(lane: QueueLane, t: number, out: Vec2): Vec2 {
    const back = this.queueStart + Math.max(0, t);
    const side = this.gauge * 0.5 + lane * QUEUE_LANE_GAP;
    out.x = this.a.x - this.dirX * back - this.dirZ * side;
    out.z = this.a.z - this.dirZ * back + this.dirX * side;
    return out;
  }

  /** Where the fenced lanes end. Anyone further back than this is standing in the open. */
  get mazeEnd(): number {
    return QUEUE_FENCED_LANES * LANE_PITCH - QUEUE_LANE_GAP;
  }

  /** The line of ticket turnstiles, a little outside the last fenced lane. */
  get scanLine(): number {
    return this.mazeEnd + 2.6;
  }

  /** Where guests walk to before joining: outside the turnstiles. */
  get mazeEntry(): number {
    return this.mazeEnd + 6;
  }

  /** The point `t` along the queue path, for someone in column `col` (0 or 1) of their pair. Returns the lane's direction, as `queueSlot` does. */
  mazePoint(t: number, col: number, out: Vec2): number {
    let lane = Math.min(QUEUE_FENCED_LANES - 1, Math.floor(Math.max(0, t) / LANE_PITCH));
    const r = t - lane * LANE_PITCH;
    const towards = lane % 2 === 0;
    let along: number, laneF = lane;
    if (r <= LANE_LEN || lane === QUEUE_FENCED_LANES - 1) {
      // In a lane (the last one carries straight on, out through the turnstiles).
      along = towards ? r : LANE_LEN - r;
    } else {
      // Rounding the open end of the fence into the next lane.
      along = towards ? LANE_LEN : 0;
      laneF = lane + (r - LANE_LEN) / QUEUE_LANE_GAP;
      lane++;
    }
    const back = this.queueStart + along;
    const side = this.gauge * 0.5 - laneF * QUEUE_LANE_GAP + (col - 0.5) * 1.5;
    out.x = this.a.x - this.dirX * back - this.dirZ * side;
    out.z = this.a.z - this.dirZ * back + this.dirX * side;
    return towards ? 1 : -1;
  }

  /** Where rider k of n stands on the load board, waiting for the carrier coming round behind them. */
  loadSlot(k: number, n: number, out: Vec2): Vec2 {
    const side = this.gauge * 0.5 + (k - (n - 1) / 2) * (this.type.surface ? 1.5 : 1.15);
    out.x = this.a.x + this.dirX * LOAD_AT - this.dirZ * side;
    out.z = this.a.z + this.dirZ * LOAD_AT + this.dirX * side;
    return out;
  }

  /** Where riders regroup at the top: straight ahead off the unload ramp, clear of the station. */
  exitPoint(out: Vec2): Vec2 {
    const far = this.gauge * 0.5 + (this.type.surface ? 6 : 12);
    out.x = this.b.x + this.dirX * far;
    out.z = this.b.z + this.dirZ * far;
    return out;
  }

  toData(): LiftData {
    const r = (v: number) => Math.round(v * 10) / 10;
    return { id: this.id, type: this.type.key, name: this.name, a: { x: r(this.a.x), z: r(this.a.z) }, b: { x: r(this.b.x), z: r(this.b.z) }, open: this.open, color: this.color, openHour: this.openHour, closeHour: this.closeHour, upgrades: [...this.upgrades] };
  }
}
