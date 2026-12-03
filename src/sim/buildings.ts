import { VILLAGE, type Vec2 } from '../config';
import type { Terrain } from '../world/terrain';
import { footBox, type Box, type Footprint } from './snap';

export interface BuildingType {
  key: string;
  name: string;
  blurb: string;
  cost: number;
  /** Upkeep per game hour. */
  upkeep: number;
  capacity: number;
  /** Seconds a guest spends inside. */
  stay: number;
  /** Default price charged per visit. */
  price: number;
  food: boolean;
  /** Fraction of hunger removed by a visit. */
  relief: number;
  energy: number;
  joy: number;
  /** Footprint radius, for placement and tree clearing. */
  radius: number;
  /** Guests go inside (lodges, huts, lookouts). */
  visit: boolean;
  /** The ground it covers, for snapping and for keeping clear of its neighbours. */
  foot: Footprint;
  /** Needs a member of staff on site before it can serve anyone. */
  staffed: boolean;
  /** Sells lift tickets. */
  tickets: boolean;
  /** Public toilets. */
  toilet?: boolean;
  /** Guests it sleeps. `price` is then the nightly rate per guest. */
  beds?: number;
  /** Gives lessons: a guest comes out a grade better. */
  school?: boolean;
  /** Rents skis, boards and boots to guests who arrive without. */
  hire?: boolean;
  /** The resort's own lodge: it comes with the mountain, and is upgraded rather than built or demolished. */
  fixed?: boolean;
}

/** The most a guest will pay for the toilet without a fight. */
export const TOILET_FAIR = 2;
export const TOILET_MAX = 8;


export const BUILDING_TYPES: Record<string, BuildingType> = {
  lodge: {
    key: 'lodge', name: 'Lodge', blurb: 'A big restaurant. Hungry guests eat, rest and warm up.',
    cost: 16000, upkeep: 52, capacity: 26, stay: 9, price: 16, food: true, relief: 1, energy: 22, joy: 6, radius: 17, visit: true, foot: { w: 30, d: 22, oz: 1.5 }, staffed: true, tickets: false,
  },
  hut: {
    key: 'hut', name: 'Cocoa Hut', blurb: 'A small snack stop. Put one up the mountain.',
    cost: 4500, upkeep: 14, capacity: 7, stay: 4.5, price: 7, food: true, relief: 0.65, energy: 8, joy: 4, radius: 8, visit: true, foot: { w: 13, d: 11, oz: 1 }, staffed: true, tickets: false,
  },
  cafe: {
    key: 'cafe', name: 'Café', blurb: 'Coffee and cake. Quick, popular, and happiest next to a lift.',
    cost: 7000, upkeep: 17, capacity: 10, stay: 4, price: 9, food: true, relief: 0.7, energy: 12, joy: 5, radius: 8, visit: true, foot: { w: 12, d: 14, oz: 3 }, staffed: true, tickets: false,
  },
  lookout: {
    key: 'lookout', name: 'Lookout', blurb: 'A viewing deck. The higher it sits, the happier it makes guests.',
    cost: 3000, upkeep: 5, capacity: 10, stay: 3.5, price: 0, food: false, relief: 0, energy: 0, joy: 5, radius: 8, visit: true, foot: { w: 10, d: 10, oz: 0 }, staffed: false, tickets: false,
  },
};
BUILDING_TYPES.toilet = {
  key: 'toilet', name: 'Toilets', blurb: 'Everyone needs one eventually. Free to use... unless you decide otherwise.',
  cost: 2600, upkeep: 6, capacity: 6, stay: 2.4, price: 0, food: false, relief: 0, energy: 0, joy: 0, radius: 7, visit: true, foot: { w: 12, d: 11, oz: 1.5 }, staffed: false, tickets: false, toilet: true,
};
BUILDING_TYPES.kiosk = {
  key: 'kiosk', name: 'Ticket Kiosk', blurb: 'Two more ticket windows. Put one wherever guests arrive, and the morning queue halves.',
  cost: 3200, upkeep: 9, capacity: 0, stay: 0, price: 0, food: false, relief: 0, energy: 0, joy: 0, radius: 7, visit: false, foot: { w: 12, d: 15, oz: 3.5 }, staffed: true, tickets: true,
};
BUILDING_TYPES.staffbase = {
  key: 'staffbase', name: 'Staff Base', blurb: 'Bunks and a snowmobile garage for eight more operators. Build it near the lifts they open.',
  cost: 9000, upkeep: 13, capacity: 0, stay: 0, price: 0, food: false, relief: 0, energy: 0, joy: 0, radius: 12, visit: false, foot: { w: 26, d: 19, oz: 4 }, staffed: false, tickets: false,
};
BUILDING_TYPES.hire = {
  key: 'hire', name: 'Ski Hire', blurb: 'Skis, boards and boots for guests who turn up without. Put it where they arrive: it is their first stop after the ticket window.',
  cost: 6000, upkeep: 22, capacity: 6, stay: 5, price: 15, food: false, relief: 0, energy: 0, joy: 0, radius: 8, visit: false, foot: { w: 14, d: 12, oz: 1 }, staffed: true, tickets: false, hire: true,
};
BUILDING_TYPES.school = {
  key: 'school', name: 'Ski School', blurb: 'Beginners book a lesson and most come out a grade better, ready for runs they could not ski before.',
  cost: 9000, upkeep: 38, capacity: 10, stay: 16, price: 34, food: false, relief: 0, energy: 0, joy: 6, radius: 9, visit: false, foot: { w: 16, d: 13, oz: 1 }, staffed: true, tickets: false, school: true,
};
BUILDING_TYPES.chalet = {
  key: 'chalet', name: 'Chalet', blurb: 'Sleeps 16. Guests who stay the night are on the snow for first chair: no drive up, no parking space and no ticket queue.',
  cost: 18000, upkeep: 20, capacity: 0, stay: 0, price: 60, food: false, relief: 0, energy: 0, joy: 0, radius: 10, visit: false, foot: { w: 17, d: 14, oz: 1 }, staffed: false, tickets: false, beds: 16,
};
BUILDING_TYPES.hotel = {
  key: 'hotel', name: 'Hotel', blurb: 'Sleeps 56. A resort people stay at for days draws more of them, and fills the lifts before the first bus arrives.',
  cost: 55000, upkeep: 64, capacity: 0, stay: 0, price: 80, food: false, relief: 0, energy: 0, joy: 0, radius: 17, visit: false, foot: { w: 34, d: 20, oz: 1.5 }, staffed: false, tickets: false, beds: 56,
};
BUILDING_TYPES.base = {
  key: 'base', name: 'Base Lodge', blurb: 'Where the resort starts: ticket windows, a canteen and toilets under one roof. Upgrade it as the crowds grow.',
  cost: 0, upkeep: 12, capacity: 10, stay: 5.5, price: 11, food: true, relief: 0.75, energy: 12, joy: 2, radius: 14, visit: true, foot: { w: 25, d: 15, oz: 0 }, staffed: true, tickets: true, toilet: true, fixed: true,
};
/** What each level of the base lodge offers, and what the upgrade to it costs. */
export const BASE_LEVELS = [
  { windows: 2, capacity: 10, cost: 0, name: 'Day shelter' },
  { windows: 4, capacity: 22, cost: 14000, name: 'Base lodge' },
  { windows: 6, capacity: 40, cost: 32000, name: 'Grand lodge' },
];
/** Where it stands in the village, facing the slopes. */
export const BASE_SPOT = { x: VILLAGE.x + 34, z: VILLAGE.z + 52, rot: Math.PI };
/** Ticket windows at a kiosk. */
export const KIOSK_WINDOWS = 2;
/** Share of each skill level that turns up without their own gear. */
export const HIRE_SHARE = [0.6, 0.35, 0.15, 0.05];
/** Share of each skill level that wants a lesson, given the chance. */
export const LESSON_SHARE = [0.32, 0.12, 0.05, 0];
/** The classes a ski school runs, by the level of guest they take, and what each needs on the mountain. */
export const SCHOOL_CLASSES = [
  { name: 'First-timers', needs: 'a magic carpet and a green run' },
  { name: 'Improvers', needs: 'a blue run' },
  { name: 'Steeps clinic', needs: 'a black run' },
] as const;
/** What a lesson adds to a pupil's ability, in grades: enough to lift about seven in ten up a level. */
export const LESSON_GAIN = [0.45, 1.0] as const;
/** How far a guest will walk from where they arrived to the hire shop or the ski school. */
export const SERVICE_REACH = 240;
export const BUILDING_ORDER = ['lodge', 'cafe', 'hut', 'toilet', 'lookout', 'hire', 'school', 'chalet', 'hotel', 'kiosk', 'staffbase'];

export interface BuildingData {
  id: number;
  type: string;
  name: string;
  x: number;
  z: number;
  rot: number;
  price: number;
  open: boolean;
  /** Set for a summit café that belongs to a lift. */
  liftId?: number;
  /** How far the base lodge has been upgraded (1 to 3). */
  level?: number;
}

export class Building {
  id: number;
  type: BuildingType;
  name: string;
  x: number;
  z: number;
  y = 0;
  rot: number;
  price: number;
  open: boolean;
  liftId: number;
  /** How far it has been upgraded. Only the base lodge has levels. */
  level = 1;
  /** Its member of staff has arrived for the day (always true for places that need nobody). */
  staffed = true;
  occupants = 0;
  /** Guests with a room here tonight, and how many of them are in bed. */
  booked = 0;
  asleep = 0;
  visitsToday = 0;
  visitsTotal = 0;
  incomeToday = 0;

  constructor(data: BuildingData, type: BuildingType, terrain: Terrain) {
    this.id = data.id;
    this.type = type;
    this.name = data.name;
    this.x = data.x;
    this.z = data.z;
    this.rot = data.rot;
    this.price = data.price;
    this.open = data.open;
    this.liftId = data.liftId ?? -1;
    this.level = Math.min(BASE_LEVELS.length, Math.max(1, data.level ?? 1));
    this.y = siteHeight(terrain, this.x, this.z, type.radius);
  }

  /** Guests it holds at once. */
  get capacity(): number {
    return this.type.fixed ? BASE_LEVELS[this.level - 1].capacity : this.type.capacity;
  }

  /** Ticket windows it sells from. */
  get windows(): number {
    return !this.type.tickets ? 0 : this.type.fixed ? BASE_LEVELS[this.level - 1].windows : KIOSK_WINDOWS;
  }

  /** What using the toilets costs: at the base lodge they come with the building. */
  get looFee(): number {
    return this.type.toilet && !this.type.food ? this.price : 0;
  }

  /** Open and with somebody behind the counter. */
  get serving(): boolean {
    return this.open && this.staffed;
  }

  /** The ground it stands on. */
  get box(): Box {
    return footBox(this.type.foot, this.x, this.z, this.rot);
  }

  /** Where guests walk to (just in front of the door). */
  door(out: Vec2): Vec2 {
    const r = this.type.radius * 0.8;
    out.x = this.x + Math.sin(this.rot) * r;
    out.z = this.z + Math.cos(this.rot) * r;
    return out;
  }

  toData(): BuildingData {
    const r = (v: number) => Math.round(v * 10) / 10;
    return { id: this.id, type: this.type.key, name: this.name, x: r(this.x), z: r(this.z), rot: this.rot, price: this.price, open: this.open, ...(this.liftId >= 0 ? { liftId: this.liftId } : {}), ...(this.level > 1 ? { level: this.level } : {}) };
  }
}

/** Floor height for a building: the highest ground under its footprint. */
export function siteHeight(terrain: Terrain, x: number, z: number, radius: number): number {
  let y = terrain.heightAt(x, z);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    y = Math.max(y, terrain.heightAt(x + Math.cos(a) * radius * 0.8, z + Math.sin(a) * radius * 0.8));
  }
  return y;
}

export interface SitePlan {
  valid: boolean;
  reason: string;
}

export function planBuilding(type: BuildingType, x: number, z: number, terrain: Terrain): SitePlan {
  if (!terrain.inBounds(x, z, type.radius + 10)) return { valid: false, reason: 'Too close to the edge of the map' };
  let lo = Infinity, hi = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const h = terrain.heightAt(x + Math.cos(a) * type.radius * 0.8, z + Math.sin(a) * type.radius * 0.8);
    lo = Math.min(lo, h);
    hi = Math.max(hi, h);
  }
  if (hi - lo > type.radius * 0.75) return { valid: false, reason: 'Too steep to build here' };
  return { valid: true, reason: '' };
}
