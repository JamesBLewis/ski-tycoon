import { Rng, clamp } from '../core/rng';
import { Avalanches } from './avalanche';
import {
  CLOSE_HOUR, DIFF_NAMES, DIFFICULTIES, GAME_MIN_PER_SEC, M_PER_UNIT, MAX_GUESTS, OPEN_HOUR, VILLAGE, VILLAGE_RADIUS, type Difficulty, type Vec2,
} from '../config';
import { Forest } from '../world/forest';
import { Terrain } from '../world/terrain';
import type { SculptMode } from '../world/terrain';
import { BASE_LEVELS, BASE_SPOT, Building, BUILDING_TYPES, planBuilding, SCHOOL_CLASSES, type BuildingData } from './buildings';
import { DEPOT, Groomers } from './groomers';
import { ResortGraph } from './graph';
import { Lift, LIFT_CLOSE_RANGE, LIFT_COLORS, LIFT_OPEN_RANGE, LIFT_TYPES, LIFT_UPGRADES, planLift, type LiftData, type LiftUpgrade } from './lifts';
import { buildingName, liftName, runName, staffName } from './names';
import { Patrol } from './patrol';
import { Crew, CREW_LEAD } from './crew';
import { Tickets } from './tickets';
import { Wildlife } from './wildlife';
import { BUS_COST_PER_DAY, CAR_SEATS, GUESTS_PER_BUS, MAX_BUSES, PARKING_FEE, PARKING_MAX, Traffic } from './traffic';
import { boxesOverlap, insideLot, Lot, lotCost, lotGrade, lotLayout, LOT_MAX_D, LOT_MAX_GRADE, LOT_MAX_W, LOT_MIN_D, LOT_MIN_W, LOT_ROAD_REACH, type LotData, type LotSpec } from './lots';
import { footBox, type Box } from './snap';
import { MAIN_ROAD, nearestOnNetwork, nearestOnPath, planRoad, Road, ROAD_WIDTH, type RoadData } from './roads';
import { GLADE_KEEP, GLADE_TREE_GAP, MADE_SNOW_MAX, PARK_COST, Run, RUN_KINDS, SNOWMAKING_RATE, WINCH_ABOVE, WINCH_COST, planRun, runCost, type RunData, type RunKind, type RunUpgrade, newRunSample } from './runs';
import { CLOSED_COVER, SEASON_DAYS, SKY_NAMES, Weather, type WeatherData } from './weather';
import { SkierSystem, St, type Skier } from './skiers';

export type LedgerKey = 'tickets' | 'food' | 'lodging' | 'services' | 'parking' | 'rewards' | 'lifts' | 'wages' | 'energy' | 'upkeep' | 'grooming' | 'interest' | 'marketing' | 'fines' | 'construction';
export type Ledger = Record<LedgerKey, number>;
export interface DaySummary {
  day: number;
  guests: number;
  income: number;
  expenses: number;
  rating: number;
}
/** Running totals for the winter in progress. */
export interface SeasonStats {
  guests: number;
  /** Operating profit: takings less running costs. Construction and rewards do not count. */
  profit: number;
  ratingSum: number;
  days: number;
}
export interface SeasonTargets {
  guests: number;
  profit: number;
  rating: number;
}
/** How a finished winter went. */
export interface SeasonReport {
  /** 1 for the resort's first winter. */
  season: number;
  outlook: string;
  guests: number;
  profit: number;
  rating: number;
  targets: SeasonTargets;
  /** Which of the three targets were met: guests, profit, rating. */
  hit: boolean[];
  stars: number;
  bonus: number;
}
const TARGETS: [number, number, number][] = [
  [900, 0, 58], [1800, 8000, 62], [2800, 20000, 66], [3800, 40000, 70], [4800, 65000, 73], [5800, 90000, 76],
];
/** What the board expects of winter number `n` (0 for the first). They want more every year. */
export function seasonTargets(n: number): SeasonTargets {
  const [guests, profit, rating] = TARGETS[Math.min(TARGETS.length - 1, Math.max(0, n))];
  return { guests, profit, rating };
}
/**
 * Next winter's targets: the board's own ladder, or a bit better than the winter just gone,
 * whichever is more. A resort that is already big is expected to perform like one.
 */
export function nextTargets(n: number, last: { guests: number; profit: number; rating: number }): SeasonTargets {
  const ladder = seasonTargets(n);
  return {
    guests: Math.max(ladder.guests, Math.ceil((last.guests * 1.05) / 50) * 50),
    profit: Math.max(ladder.profit, Math.ceil((last.profit * 1.05) / 1000) * 1000),
    rating: Math.max(ladder.rating, Math.min(85, last.rating - 2)),
  };
}
/** Cash for each target met, growing with the seasons. */
const STAR_BONUS = 3000;

export interface Campaign {
  name: string;
  blurb: string;
  cost: number;
  /** Extra demand while it runs: 0.2 is a fifth more guests wanting to come. */
  boost: number;
  days: number;
}
export const CAMPAIGNS: Record<string, Campaign> = {
  radio: { name: 'Radio ads', blurb: 'Snow reports on the city stations.', cost: 2500, boost: 0.15, days: 3 },
  tv: { name: 'TV campaign', blurb: 'Prime-time ads in the capitals.', cost: 9000, boost: 0.35, days: 5 },
};
export const CAMPAIGN_ORDER = ['radio', 'tv'];

/** The bank: interest per day on the loan, a steeper rate on an overdraft, and how long it waits. */
export const LOAN_RATE = 0.008;
const OVERDRAFT_RATE = 0.02;
export const LOAN_STEP = 5000;
export const RED_DAYS = 3;
/** Day tickets sold from this hour on are afternoon tickets. */
export const AFTERNOON = 12.5;

/** Why a guest was hurt. `conditions` is the one the resort could have prevented by looking after the snow. */
export type NoticeKind = 'info' | 'good' | 'bad';
/** Something the player was told, kept for the inbox. `x`/`z` are where it happened, when it happened somewhere. */
export interface Notice {
  id: number;
  /** Game minutes since the resort opened. */
  time: number;
  text: string;
  kind: NoticeKind;
  x?: number;
  z?: number;
}
/** How much faster an empty night passes, and one with snowcats or ski patrol still out. Gentle: it should not look like a jump. */
export const EMPTY_NIGHT_PACE = 4;
export const WORKING_NIGHT_PACE = 2;
/** Slow zones: how far above the meeting with a green run the banners go, the longest a zone gets, and the sampling step. */
export const SLOW_LEAD = 30;
const SLOW_MAX = 45;
const SLOW_STEP = 4;
/** How much room a banner takes up on the piste, as an obstacle. */
export const BANNER_RADIUS = 1.3;
/** A guest nobody came for, frozen where they were left: a snowman in their hat and scarf until the season ends. */
export interface Snowman {
  x: number;
  z: number;
  /** Colours of the hat and jacket they were wearing. */
  hat: number;
  jacket: number;
  name: string;
  day: number;
}
/** How many snowmen the mountain keeps (the oldest melt first). */
export const SNOWMEN_KEPT = 40;
/** How many notices the inbox keeps. */
export const NOTICES_KEPT = 60;
export type InjuryCause = 'collision' | 'conditions' | 'terrain' | 'weather' | 'park' | 'lift' | 'avalanche' | 'vehicle';
export const INJURY_CAUSES: InjuryCause[] = ['conditions', 'collision', 'terrain', 'weather', 'park', 'lift', 'avalanche', 'vehicle'];
const noInjuries = (): Record<InjuryCause, number> => ({ collision: 0, conditions: 0, terrain: 0, weather: 0, park: 0, lift: 0, avalanche: 0, vehicle: 0 });
/** Injuries per hundred guests that people shrug off as part of skiing; above it, word gets round. */
export const SAFE_RATE = 1;

export interface Issue {
  kind: 'run' | 'lift' | 'building' | 'lot';
  id: number;
  text: string;
}
export interface Goal {
  text: string;
  reward: number;
  progress(g: Game): [number, number];
}
export interface BuildResult<T> {
  ok: boolean;
  reason: string;
  item?: T;
}
export interface SaveData {
  v: number;
  seed: number;
  money: number;
  ticketPrice: number;
  time: number;
  ratingEma: number;
  guestsTotal: number;
  peakGuests: number;
  goalIndex: number;
  nextId: number;
  history: DaySummary[];
  lifts: LiftData[];
  runs: RunData[];
  buildings: BuildingData[];
  staff?: Staff;
  roster?: Roster;
  weather?: WeatherData;
  roads?: RoadData[];
  /** Earthworks: [vertex, height change, ...]. */
  terrain?: number[];
  buses?: number;
  lots?: LotData[];
  loan?: number;
  inRed?: number;
  /** From when a foreclosed resort could take a rescue package: old saves still carry it. */
  bailouts?: number;
  season?: SeasonStats;
  targets?: SeasonTargets;
  seasonNo?: number;
  stars?: number;
  reports?: SeasonReport[];
  afternoonPct?: number;
  stayPct?: number;
  campaign?: { key: string; daysLeft: number } | null;
  injuryRate?: number;
  difficulty?: Difficulty;
  parkingFee?: number;
  snowmen?: Snowman[];
}

const TREE_COST = 12;
/** Trees felled round a car park: snow gums spread wide, so clear well past the kerb. */
const LOT_CLEARING = 7;
/** Game hours before first chair that guests start turning up. */
const ARRIVE_LEAD = 1.3;
/** Earthworks: brush size, height moved at the centre of one pass, and price per unit of height moved. */
export const SCULPT_RADIUS = 42;
const SCULPT_STRENGTH = 3.2;
const SCULPT_COST = 9;
/** Pulling something down costs this share of what it cost to build (a crew, a crane and a lot of trucks). */
export const DEMOLISH_SHARE = 0.15;
/** What it costs to demolish something that cost `built`. */
export const demolitionCost = (built: number) => Math.max(100, Math.round((built * DEMOLISH_SHARE) / 100) * 100);
const emptyLedger = (): Ledger => ({ tickets: 0, food: 0, lodging: 0, services: 0, parking: 0, rewards: 0, lifts: 0, wages: 0, energy: 0, upkeep: 0, grooming: 0, interest: 0, marketing: 0, fines: 0, construction: 0 });
const emptySeason = (): SeasonStats => ({ guests: 0, profit: 0, ratingSum: 0, days: 0 });

export type StaffRole = 'groomers' | 'mechanics' | 'patrol' | 'operators';
export type Staff = Record<StaffRole, number>;
export type Roster = Record<StaffRole, string[]>;
/** Daily wage per member of staff. */
export const WAGES: Staff = { groomers: 300, mechanics: 400, patrol: 300, operators: 150 };
export const STAFF_MAX = 8;
/** Unlit runs close at dusk and reopen at dawn. */
export const DUSK = 18.4;
export const DAWN = 7;
/** Chance per running game hour that a lift breaks down, before mechanics. */
const BREAKDOWN_RATE: Record<string, number> = { carpet: 0.006, rope: 0.01, tbar: 0.012, double: 0.022, quad: 0.02, gondola: 0.026 };
/** What an outside contractor charges when there are no mechanics on staff. */
const CALLOUT_FEE = 1200;
/**
 * The hour by which ski patrol has to have swept the mountain. On the game's clock a lift ride
 * takes the best part of two hours, so the sweep gets the whole evening: room for a patroller to
 * sweep down from their post, ride back up and sweep down again, two or three times over.
 */
export const SWEEP_BY = 23.4;
/** Hours after last chair that the sweep sets off. */
export const SWEEP_AFTER = 0.4;
/** Guests stop relying on a lift this many hours before it shuts. */
const LAST_CHAIR_WARNING = 0.75;
type Listener = (...args: any[]) => void;

export const GOALS: Goal[] = [
  { text: 'Build a lift that starts in the village', reward: 1500, progress: (g) => [g.lifts.filter((l) => g.inVillage(l.a)).length, 1] },
  { text: 'Build a run from the top of a lift back down to the village', reward: 2000, progress: (g) => [g.lifts.some((l) => g.inVillage(l.a) && g.graph.home[3][g.graph.topOf(l.id)?.id ?? 0] < Infinity && g.graph.topOf(l.id) !== undefined) ? 1 : 0, 1] },
  { text: 'Welcome your first 30 guests', reward: 2000, progress: (g) => [g.guestsTotal, 30] },
  { text: 'Build a lodge or hut so guests can eat', reward: 2500, progress: (g) => [g.buildings.filter((b) => b.type.food && !b.type.fixed).length, 1] },
  { text: 'Open a ski hire shop and a ski school', reward: 4000, progress: (g) => [(g.buildings.some((b) => b.type.hire) ? 1 : 0) + (g.buildings.some((b) => b.type.school) ? 1 : 0), 2] },
  { text: 'Offer a green, a blue and a black run', reward: 4000, progress: (g) => [[0, 1, 2].filter((d) => g.runs.some((r) => r.difficulty === d)).length, 3] },
  { text: 'Have 100 guests on the mountain at once', reward: 5000, progress: (g) => [g.peakGuests, 100] },
  { text: 'Build a chalet or hotel so guests can stay the night', reward: 6000, progress: (g) => [g.beds > 0 ? 1 : 0, 1] },
  { text: 'Reach a resort rating of 75% with 60+ guests', reward: 6000, progress: (g) => [g.skiers.count >= 60 ? Math.round(g.rating) : Math.min(74, Math.round(g.rating)), 75] },
  { text: 'Build a gondola', reward: 8000, progress: (g) => [g.lifts.filter((l) => l.type.key === 'gondola').length, 1] },
  { text: 'Run 5 lifts and 12 runs', reward: 8000, progress: (g) => [Math.min(5, g.lifts.length) + Math.min(12, g.runs.length), 17] },
  { text: 'Host 300 guests at once', reward: 12000, progress: (g) => [g.peakGuests, 300] },
  { text: 'Meet all three targets in one season', reward: 15000, progress: (g) => [g.reports.reduce((n, r) => Math.max(n, r.stars), 0), 3] },
];

/** The whole simulation: world, structures, guests, clock and money. No rendering in here. */
export class Game {
  readonly terrain: Terrain;
  readonly forest: Forest;
  readonly graph = new ResortGraph();
  readonly skiers: SkierSystem;
  readonly weather: Weather;
  readonly patrol: Patrol;
  /** Guests left out overnight, or hurt and never fetched, this winter. */
  snowmen: Snowman[] = [];
  /** Everything the player has been told lately, oldest first (not saved). */
  notices: Notice[] = [];
  private nextNotice = 1;
  /** Slides coming down right now (and their debris), and today's tally. */
  readonly avalanches: Avalanches;
  staff: Staff = { groomers: 1, mechanics: 0, patrol: 1, operators: 3 };
  /** Everyone who has worked each role, in hiring order. The first `staff[role]` are on the books. */
  roster: Roster = { groomers: [], mechanics: [], patrol: [], operators: [] };
  /** Shuttle buses contracted to run up the valley each day. */
  buses = 2;
  crew!: Crew;
  tickets!: Tickets;
  traffic!: Traffic;
  wildlife!: Wildlife;
  readonly groomers: Groomers;
  /** The network with everything open, used for warnings and for routing the snowcats. */
  dayGraph = new ResortGraph();
  /** Bumped whenever the snow surface changes in a way the view should repaint. */
  surfaceVersion = 0;
  rng: Rng;
  lifts: Lift[] = [];
  runs: Run[] = [];
  buildings: Building[] = [];
  money: number;
  /** What each car pays to park. */
  parkingFee = PARKING_FEE;
  ticketPrice = 25;
  /** Game minutes since midnight of day 1. */
  time = 6.6 * 60;
  speed = 1;
  rating = 62;
  ratingEma = 62;
  ledger: Ledger = emptyLedger();
  history: DaySummary[] = [];
  guestsToday = 0;
  guestsTotal = 0;
  peakGuests = 0;
  thoughts = new Map<string, { text: string; mood: number; count: number }>();
  issues: Issue[] = [];
  goalIndex = 0;
  nextId = 1;
  /** Bumped whenever lifts, runs or buildings change, so views know to rebuild. */
  version = 0;
  sweepNow = false;
  fairPrice = 25;
  private spawnAcc = 0;
  private slowTimer = 0;
  private listeners = new Map<string, Listener[]>();
  private flagged = new Set<number>();
  private fullDay = 0;
  private jamDay = 0;
  roads: Road[] = [];
  /** Car parks: cleared, sealed ground beside a road, painted with as many bays as fit. */
  lots: Lot[] = [];
  /** The winter in progress, how many have been completed, and how they went. */
  season: SeasonStats = emptySeason();
  /** What the board wants from this winter. */
  targets: SeasonTargets = seasonTargets(0);
  seasonNo = 0;
  stars = 0;
  reports: SeasonReport[] = [];
  /** Owed to the bank. */
  loan = 0;
  /** Day-ends in a row spent overdrawn with no credit left. */
  inRed = 0;
  /** Out of money with nobody left to borrow from: the resort has been sold, and the clock has stopped for good. */
  bankrupt = false;
  /** Afternoon tickets and hotel guests' passes, as a percentage of the day ticket. */
  afternoonPct = 70;
  stayPct = 85;
  campaign: { key: string; daysLeft: number } | null = null;
  /** Guests hurt today, by cause, and the resort's running record in injuries per hundred guests. */
  injuries: Record<InjuryCause, number> = noInjuries();
  injuryRate = 0;

  constructor(readonly seed: number, readonly difficulty: Difficulty = 'normal') {
    this.money = DIFFICULTIES[difficulty].money;
    this.terrain = new Terrain(seed);
    this.forest = new Forest(this.terrain, seed);
    this.addBase();
    this.rng = new Rng(seed * 101 + 7);
    this.skiers = new SkierSystem(this);
    this.weather = new Weather(seed);
    this.patrol = new Patrol(this);
    this.avalanches = new Avalanches(this);
    this.groomers = new Groomers(this);
    this.crew = new Crew(this);
    this.tickets = new Tickets(this);
    this.traffic = new Traffic(this);
    this.wildlife = new Wildlife(this);
    this.forest.clearCircle(DEPOT.x, DEPOT.z - 4, 30);
    this.rebuildGraph();
    this.groomers.syncFleet(this.staff.groomers);
    this.tickets.sync();
    this.crew.settle();
    this.patrol.settle();
    this.rebuildGraph();
  }

  /** The base lodge every resort starts with: tickets, a canteen and toilets, in the village. */
  private addBase() {
    const type = BUILDING_TYPES.base;
    this.buildings.push(new Building({ id: this.nextId++, type: 'base', name: type.name, x: BASE_SPOT.x, z: BASE_SPOT.z, rot: BASE_SPOT.rot, price: type.price, open: true }, type, this.terrain));
  }

  get base(): Building | undefined {
    return this.buildings.find((b) => b.type.fixed);
  }

  /** Price of the next level of the base lodge, or 0 when there is none. */
  get baseUpgradeCost(): number {
    const b = this.base;
    return b && b.level < BASE_LEVELS.length ? BASE_LEVELS[b.level].cost : 0;
  }

  /** Extend the base lodge: more ticket windows and a bigger canteen. */
  upgradeBase(): BuildResult<Building> {
    const b = this.base;
    if (!b || b.level >= BASE_LEVELS.length) return { ok: false, reason: 'The base lodge is as big as it gets' };
    const cost = BASE_LEVELS[b.level].cost;
    if (cost > this.money) return this.refuse(`Not enough money ($${cost.toLocaleString()} needed)`);
    this.spend(cost, 'construction');
    b.level++;
    this.toast(`${b.name} extended: ${b.windows} ticket windows and room for ${b.capacity}`, 'good');
    this.changed();
    return { ok: true, reason: '', item: b };
  }

  /** The authorities (or the lawyers) want paying. */
  fine(amount: number, why: string, at?: Vec2) {
    this.spend(amount, 'fines');
    this.toast(`${why} Fined $${amount.toLocaleString()}.`, 'bad', at);
  }

  /**
   * Which classes a ski school can run right now, by guest level (see `SCHOOL_CLASSES`):
   * first-timers need a magic carpet and a green run, improvers a blue, the steeps clinic a black.
   * Whether a school has been built is a separate question.
   */
  get schoolClasses(): boolean[] {
    const has = (d: number) => this.runs.some((r) => r.difficulty === d && !r.out);
    return [this.lifts.some((l) => l.type.key === 'carpet' && l.open) && has(0), has(1), has(2)];
  }

  /** There is a class for guests of this level. */
  teaches(skill: number): boolean {
    return !!this.schoolClasses[skill];
  }

  /** Leave a snowman where a guest was abandoned. */
  addSnowman(s: Snowman) {
    this.snowmen.push(s);
    if (this.snowmen.length > SNOWMEN_KEPT) this.snowmen.shift();
    this.emit('saveable');
  }

  setParkingFee(fee: number) {
    this.parkingFee = clamp(Math.round(fee), 0, PARKING_MAX);
    this.emit('saveable');
  }

  // ---------------------------------------------------------------- events

  on(event: string, fn: Listener) {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
  }
  emit(event: string, ...args: any[]) {
    for (const fn of this.listeners.get(event) ?? []) fn(...args);
  }
  /**
   * Tell the player something. It pops up for a few seconds and is kept in `notices`, with the
   * place it is about: `at` if the caller knows it, otherwise wherever the first lift, run,
   * building or car park named in the text is.
   */
  toast(text: string, kind: NoticeKind = 'info', at?: Vec2) {
    const where = at ?? this.locate(text);
    const notice: Notice = { id: this.nextNotice++, time: this.time, text, kind, ...(where ? { x: where.x, z: where.z } : {}) };
    this.notices.push(notice);
    if (this.notices.length > NOTICES_KEPT) this.notices.shift();
    this.emit('toast', text, kind, notice);
  }

  /** Where the thing a message talks about is: the earliest-mentioned lift, run, building or car park. */
  locate(text: string): Vec2 | null {
    let best: Vec2 | null = null, at = Infinity, len = 0;
    const consider = (name: string, x: number, z: number) => {
      if (name.length < 3) return;
      const i = text.indexOf(name);
      // The first name in the sentence wins; of two starting together, the longer ("Base Lodge ticket windows").
      if (i < 0 || i > at || (i === at && name.length <= len)) return;
      at = i;
      len = name.length;
      best = { x, z };
    };
    for (const r of this.runs) consider(r.name, r.plan.x[r.plan.n >> 1], r.plan.z[r.plan.n >> 1]);
    for (const l of this.lifts) consider(l.name, l.a.x, l.a.z);
    for (const b of this.buildings) consider(b.name, b.x, b.z);
    for (const l of this.lots) consider(l.name, l.x, l.z);
    return best;
  }

  // ---------------------------------------------------------------- clock

  get day(): number { return Math.floor(this.time / 1440) + 1; }
  get hour(): number { return (this.time / 60) % 24; }
  /** The resort opens with its first lift and closes with its last. */
  get openHour(): number {
    let h = Infinity;
    for (const l of this.lifts) if (l.open && l.openHour < h) h = l.openHour;
    return h === Infinity ? OPEN_HOUR : h;
  }
  get closeHour(): number {
    let h = -Infinity;
    for (const l of this.lifts) if (l.open && l.closeHour > h) h = l.closeHour;
    return h === -Infinity ? CLOSE_HOUR : h;
  }
  get isOpen(): boolean { return this.hour >= this.openHour && this.hour < this.closeHour; }
  /** The last lift has stopped loading: everyone heads home. */
  get closing(): boolean { return !this.isOpen; }
  /** After dusk only floodlit runs can be skied. */
  get dark(): boolean { return this.hour >= DUSK || this.hour < DAWN; }
  /** Nothing to watch: the mountain is shut and empty, so the clock can race to morning. */
  get idle(): boolean { return this.skiers.awake === 0 && (this.hour >= this.closeHour + 0.25 || this.hour < this.openHour - CREW_LEAD - 0.05) && !this.traffic.inTransit; }

  /**
   * How much faster than the player's setting the clock runs just now: a little quicker through
   * the empty hours, and less so while there are snowcats or patrollers out to watch. Never by day.
   */
  get nightPace(): number {
    if (!this.idle) return 1;
    return this.groomers.active || this.patrol.active ? WORKING_NIGHT_PACE : EMPTY_NIGHT_PACE;
  }

  tick(realDt: number) {
    if (this.speed === 0 || this.bankrupt) return;
    let dt = Math.min(realDt, 0.25) * this.speed * this.nightPace;
    while (dt > 1e-6) {
      const h = Math.min(dt, 0.1);
      this.step(h);
      dt -= h;
    }
  }

  private step(dt: number) {
    const before = this.hour;
    this.time += dt * GAME_MIN_PER_SEC;
    const after = this.hour;
    const crossed = (h: number) => before < h && after >= h;
    const open = this.openHour, close = this.closeHour;
    this.sweepNow = crossed(Math.min(23.2, close + 2.5));
    const hours = (dt * GAME_MIN_PER_SEC) / 60;

    // A new day's weather arrives before dawn.
    if (crossed(5)) {
      this.newWeatherDay();
      this.traffic.newDay();
      this.tickets.newDay();
      this.wildlife.newDay();
    }
    // The crew rides out before first chair and home again once the hill has emptied.
    if (crossed(open - CREW_LEAD)) this.crew.startDay();
    // They lock up an hour after last chair, or once ski patrol has finished the sweep and no longer needs a lift.
    if (after >= Math.min(23.5, close + 1) && this.crew.working && (!this.staff.patrol || !this.patrol.sweeping || after >= SWEEP_BY + 0.05)) this.crew.endDay();
    this.weather.update(hours, after);
    const fall = this.weather.rate(after) * hours;
    this.avalanches.snow(fall, hours);
    const melt = this.weather.tempAt(after) > 0 ? this.weather.meltRate(after) * hours : 0;
    let resurfaced = false;
    for (const r of this.runs) {
      // Falling snow fills in the bumps; a thaw eats machine-made snow too.
      if (fall > 0) r.snowOn(fall);
      if (fall > 0 && r.restore(r.condition + fall * 1.2)) resurfaced = true;
      if (melt > 0 && r.madeSnow > 0) r.madeSnow = Math.max(0, r.madeSnow - melt);
    }
    this.runSnowmaking(hours);

    // Lifts and runs open and close with the clock, the weather and the snow.
    if (this.refreshStates() || resurfaced) this.rebuildGraph();
    for (const l of this.lifts) {
      if (crossed(l.closeHour) && l.open && l.closeHour < close) this.toast(`${l.name} has closed for the day`, 'info');
    }
    if (crossed(open)) this.toast('The lifts are open!', 'info');
    if (crossed(close)) {
      this.toast('Last chair. Guests are heading home.', 'info');
      this.patrol.lastChair();
    }
    // Patrol gives the hill a little while to empty, then skis every run top to bottom.
    if (crossed(Math.min(23.3, close + SWEEP_AFTER))) this.patrol.startSweep();
    if (crossed(SWEEP_BY)) this.patrol.endSweep();

    if (this.isOpen) {
      let upkeep = 0;
      for (const b of this.buildings) if (b.open) upkeep += b.type.upkeep;
      for (const l of this.lots) if (l.open) upkeep += l.upkeep;
      if (upkeep) this.spend(upkeep * hours, 'upkeep');
      // Floodlights burn power while guests are out after dark.
      if (this.dark) for (const r of this.runs) if (r.lit) this.spend(r.lightRunCost * hours, 'energy');
    }
    // Guests set off early enough to be at the lifts for first chair.
    if (after >= open - ARRIVE_LEAD && after < close) this.spawnGuests(dt);
    // Staff are on the payroll around the clock, and the bus contract is paid by the day.
    const wages = (this.staff.groomers * WAGES.groomers + this.staff.mechanics * WAGES.mechanics + this.staff.patrol * WAGES.patrol + this.staff.operators * WAGES.operators) / 24;
    if (wages) this.spend(wages * hours, 'wages');
    if (this.buses) this.spend((this.buses * BUS_COST_PER_DAY * hours) / 24, 'upkeep');
    this.crew.update(dt);
    this.traffic.update(dt);
    this.tickets.update(dt);
    if (this.traffic.delayAvg > 14 && this.jamDay !== this.day) {
      this.jamDay = this.day;
      this.toast('Traffic is crawling up to the resort. Spread car parks over more roads, or contract more buses.', 'bad');
    }
    this.updateBreakdowns(hours);

    this.skiers.updateLifts(dt);
    // A lift costs money for every hour it turns, including while it clears the last riders.
    for (const l of this.lifts) {
      if (!l.running) continue;
      const cost = l.runCost * hours;
      l.costToday += cost;
      this.spend(cost, 'lifts');
    }
    this.skiers.update(dt);
    this.patrol.update(dt);
    this.avalanches.update(dt);
    this.wildlife.update(dt);
    if (this.skiers.count > this.peakGuests) this.peakGuests = this.skiers.count;

    // The cats go out once most guests are off the hill, and are back in the shed before opening.
    if (crossed(Math.min(23.2, close + 1.5))) this.startNightGrooming();
    if (crossed(open - 0.4)) {
      const missed = this.groomers.endNight();
      if (missed.length) this.toast(`The groomers ran out of night: ${missed.map((r) => r.name).join(', ')} ${missed.length > 1 ? 'were' : 'was'} not finished. Hire another groomer.`, 'bad');
    }
    this.groomers.update(dt);

    this.slowTimer += dt;
    if (this.slowTimer > 0.5) {
      this.slowTimer = 0;
      this.updateRating();
      this.checkGoals();
    }
    if (crossed(Math.min(23.6, close + 3))) this.closeDay();
  }

  /**
   * Work out which lifts are taking riders and which runs can be skied right now, from the clock,
   * breakdowns, the weather and the snow cover. Returns true if anything changed.
   */
  private refreshStates(): boolean {
    const h = this.hour;
    let changed = false;
    const storm = this.weather.storming(h);
    for (const l of this.lifts) {
      // A storm shuts chairs and gondolas whose top station is high and exposed.
      const hold = storm && l.topAltitude > l.windLimit;
      if (hold && !l.windHold && l.open) this.toast(`${l.name} is on wind hold until the storm eases`, 'bad');
      l.windHold = hold;
      l.unstaffed = l.open && !this.crew.isStaffed('lift', l.id);
      const accepting = l.open && !l.broken && !hold && !l.unstaffed && h >= l.openHour && h < l.closeHour;
      const soon = accepting && h >= l.closeHour - LAST_CHAIR_WARNING;
      if (accepting !== l.accepting || soon !== l.closingSoon) changed = true;
      l.accepting = accepting;
      l.closingSoon = soon;
    }
    const dark = this.dark;
    for (const r of this.runs) {
      r.depth = this.weather.base * (0.72 + 0.56 * r.altitude) + r.madeSnow;
      // A little hysteresis so a run on the edge does not flicker open and shut.
      const noSnow = r.closed === 'snow' ? r.depth < CLOSED_COVER + 3 : r.depth < CLOSED_COVER;
      // A run with a snowcat on it (or on its way, in the daytime) is closed to guests.
      const cat = r.awaitingCat || (r.grooming && this.isOpen);
      // So is one loaded with new snow, until ski patrol has made it safe.
      const control = this.avalanches.closedForControl(r);
      const closed = noSnow ? 'snow' : r.shut || cat || control ? 'shut' : dark && !r.lit ? 'dark' : '';
      const soon = !r.lit && !dark && h >= DUSK - 0.75;
      if (closed !== r.closed) {
        if (closed === 'snow') this.toast(`${r.name} has closed: only ${Math.round(r.depth)} cm of snow left`, 'bad');
        else if (r.closed === 'snow') this.toast(`${r.name} has enough snow to reopen`, 'good');
        changed = true;
      }
      if (soon !== r.closingSoon) changed = true;
      r.closed = closed;
      r.closingSoon = soon;
    }
    return changed;
  }

  // ---------------------------------------------------------------- weather, snowmaking, breakdowns

  private newWeatherDay() {
    const w = this.weather.nextDay();
    if (this.weather.seasonDay === 0) this.openSeason();
    if (this.campaign && --this.campaign.daysLeft <= 0) {
      this.toast(`The ${CAMPAIGNS[this.campaign.key]?.name.toLowerCase() ?? 'campaign'} has run its course`, 'info');
      this.campaign = null;
    }
    if (w.overnight > 0) for (const r of this.runs) r.restore(r.condition + w.overnight * 1.2);
    // The night's fall is lying on the steep ground too, and it has not had time to settle.
    if (this.weather.seasonDay !== 0) this.avalanches.snow(w.overnight, 0);
    const temp = `${w.temp > 0 ? '+' : ''}${w.temp}°C`;
    if (this.weather.seasonDay === 0) { /* the opening has its own announcement */ }
    else if (w.sky === 'rain') this.toast(`Rain today (${temp}). It eats the snow and keeps guests at home.`, 'bad');
    else if (w.sky === 'storm') this.toast(`Storm today (${temp}). High lifts may go on wind hold.`, 'bad');
    else if (w.overnight >= 8) this.toast(`${w.overnight} cm of fresh snow overnight. Powder day!`, 'good');
    else if (w.temp > 2) this.toast(`A thaw today (${temp}): the snow is melting.`, 'info');
    else this.toast(`${SKY_NAMES[w.sky]} today, ${temp}.`, 'info');
    this.rebuildGraph();
  }

  /** A summer has passed: the snow is new, the machinery has been serviced and a new winter opens. */
  private openSeason() {
    // Last winter's snowmen went with the thaw.
    this.snowmen = [];
    for (const r of this.runs) {
      r.madeSnow = 0;
      r.dusting = 0;
      r.load = 0;
      r.moguls.clear();
      r.restore(100);
      // A cat still out on last winter's final night is finishing a run that is already new snow.
      if (r.grooming) r.groomFrom = 100;
      else r.groomed = r.groomLanes;
    }
    for (const l of this.lifts) {
      l.broken = false;
      l.repairLeft = 0;
    }
    this.surfaceChanged();
    const t = this.targets;
    this.toast(`Season ${this.seasonNo + 1} opens. ${this.weather.outlook()} is forecast, with ${Math.round(this.weather.base)} cm on the ground. The board wants ${t.guests.toLocaleString()} guests.`, 'info');
  }

  /** The last day of the winter is done: add it up against the targets and pay the bonus. */
  private endSeason() {
    const s = this.season, t = this.targets;
    // A winter joined part-way (an old save) is judged on the days that were played.
    const part = Math.min(1, Math.max(1, s.days) / SEASON_DAYS);
    const targets = { guests: Math.round(t.guests * part), profit: Math.round(t.profit * part), rating: t.rating };
    const rating = Math.round(s.ratingSum / Math.max(1, s.days));
    const hit = [s.guests >= targets.guests, s.profit >= targets.profit, rating >= targets.rating];
    const stars = hit.filter(Boolean).length;
    const bonus = Math.round(stars * STAR_BONUS * (1 + this.seasonNo * 0.5));
    const report: SeasonReport = { season: this.seasonNo + 1, outlook: this.weather.outlook(), guests: s.guests, profit: Math.round(s.profit), rating, targets, hit, stars, bonus };
    if (bonus) this.earn(bonus, 'rewards');
    this.stars += stars;
    this.reports.push(report);
    if (this.reports.length > 12) this.reports.shift();
    this.seasonNo++;
    this.targets = nextTargets(this.seasonNo, { guests: Math.round(s.guests / part), profit: s.profit / part, rating });
    this.season = emptySeason();
    // Everybody goes home for the summer, hotel guests included.
    this.skiers.clear();
    this.toast(`Season ${report.season} is over: ${stars} of 3 targets met${bonus ? `, and a bonus of $${bonus.toLocaleString()}` : ''}.`, stars >= 2 ? 'good' : 'info');
    this.emit('seasonEnd', report);
  }

  /** How the winter in progress stands against its targets, counting today so far. */
  seasonProgress(): { guests: number; profit: number; rating: number; targets: SeasonTargets; day: number } {
    const s = this.season;
    return {
      guests: s.guests + this.guestsToday,
      profit: Math.round(s.profit + this.operatingProfit),
      rating: Math.round((s.ratingSum + this.rating) / (s.days + 1)),
      targets: this.targets,
      day: this.weather.seasonDay + 1,
    };
  }

  /** Today's takings less today's running costs. */
  get operatingProfit(): number {
    const l = this.ledger;
    return l.tickets + l.food + l.lodging + l.services + l.parking + l.lifts + l.wages + l.energy + l.upkeep + l.grooming + l.interest + l.marketing + l.fines;
  }

  // ---------------------------------------------------------------- the bank and the marketing department

  /** What everything standing on the mountain cost to build. */
  get assetValue(): number {
    let v = 0;
    for (const l of this.lifts) v += l.plan.cost;
    for (const r of this.runs) v += runCost(r.plan, r.width, r.kind);
    for (const b of this.buildings) v += b.type.cost;
    for (const l of this.lots) v += l.cost;
    return v;
  }

  /** The most the bank will lend: a base facility plus a share of what the resort is worth. */
  get loanLimit(): number {
    return DIFFICULTIES[this.difficulty].credit + Math.floor((this.assetValue * 0.3) / LOAN_STEP) * LOAN_STEP;
  }

  borrow(amount = LOAN_STEP): boolean {
    const take = Math.min(amount, this.loanLimit - this.loan);
    if (take <= 0) return this.refuse<null>('The bank will not lend any more against this resort').ok;
    this.loan += take;
    this.money += take;
    this.emit('saveable');
    return true;
  }

  repay(amount = LOAN_STEP): boolean {
    const pay = Math.min(amount, this.loan, Math.max(0, Math.floor(this.money)));
    if (pay <= 0) return false;
    this.loan -= pay;
    this.money -= pay;
    this.emit('saveable');
    return true;
  }

  /** End of the day at the bank: cover an overdraft from the loan while there is credit, then start counting. */
  private checkSolvency() {
    if (this.money < 0) {
      const room = this.loanLimit - this.loan;
      if (room > 0) {
        const need = Math.min(room, Math.ceil(-this.money / 1000) * 1000);
        this.loan += need;
        this.money += need;
        this.toast(`Overdrawn: the bank has added $${need.toLocaleString()} to your loan (now $${this.loan.toLocaleString()} of $${this.loanLimit.toLocaleString()}).`, 'bad');
      }
    }
    if (this.money >= 0) {
      this.inRed = 0;
      return;
    }
    this.inRed++;
    if (this.inRed >= RED_DAYS) {
      this.bankrupt = true;
      this.toast('Nobody will lend to you any more. The resort has been sold.', 'bad');
      this.emit('bankrupt');
    } else {
      const left = RED_DAYS - this.inRed;
      this.toast(`Overdrawn, with no credit left. ${left} day${left === 1 ? '' : 's'} to get back in the black before the bank forces a sale.`, 'bad');
    }
  }

  /** Buy advertising: more people want to come for the next few days. */
  startCampaign(key: string): boolean {
    const c = CAMPAIGNS[key];
    if (!c) return false;
    if (this.campaign) return this.refuse<null>('A campaign is already running').ok;
    if (c.cost > this.money) return this.refuse<null>(`Not enough money ($${c.cost.toLocaleString()} needed)`).ok;
    this.spend(c.cost, 'marketing');
    this.campaign = { key, daysLeft: c.days };
    this.toast(`${c.name} booked: expect more guests for the next ${c.days} days`, 'good');
    this.emit('saveable');
    return true;
  }

  /** What a guest pays for today's lift pass: less after lunch, and less again on a hotel booking. */
  ticketFor(resident: boolean): number {
    const pct = resident ? this.stayPct : this.hour >= AFTERNOON ? this.afternoonPct : 100;
    return Math.max(1, Math.round((this.ticketPrice * pct) / 100));
  }

  /** Beds in chalets and hotels that are open. */
  get beds(): number {
    return this.buildings.reduce((n, b) => n + (b.open ? b.type.beds ?? 0 : 0), 0);
  }

  /** Snow guns run on cold nights and build up cover on the runs that have them. */
  private runSnowmaking(hours: number) {
    const h = this.hour;
    this.snowmakingOn = (h >= 20 || h < 6.5) && this.weather.tempAt(h) <= -1;
    if (!this.snowmakingOn) return;
    for (const r of this.runs) {
      if (!r.snowmaking || r.madeSnow >= MADE_SNOW_MAX) continue;
      r.madeSnow = Math.min(MADE_SNOW_MAX, r.madeSnow + SNOWMAKING_RATE * hours);
      this.spend(r.snowmakingRunCost * hours, 'energy');
    }
  }
  /** Cold enough, and late enough, for the snow guns to be blowing. */
  snowmakingOn = false;

  /** Lifts break down now and then. Mechanics make it rarer and get them turning again sooner. */
  private updateBreakdowns(hours: number) {
    let changed = false;
    for (const l of this.lifts) {
      if (l.broken) {
        l.repairLeft -= hours * (0.45 + this.staff.mechanics);
        if (l.repairLeft <= 0) {
          l.broken = false;
          changed = true;
          const fixer = this.staffNames('mechanics')[l.breakdowns % Math.max(1, this.staff.mechanics)];
          this.toast(`${l.name} is repaired and turning again${fixer ? ` (thanks, ${fixer.split(' ')[0]})` : ''}`, 'good');
        }
      } else if (l.accepting && this.day > 1 && this.rng.next() < ((BREAKDOWN_RATE[l.type.key] ?? 0.02) * hours) / (1 + 0.9 * this.staff.mechanics)) {
        l.broken = true;
        l.breakdowns++;
        l.repairLeft = this.rng.range(1, 1.8);
        changed = true;
        if (this.staff.mechanics === 0) {
          this.spend(CALLOUT_FEE, 'wages');
          this.toast(`${l.name} has broken down. With no mechanics on staff, a contractor is on the way ($${CALLOUT_FEE.toLocaleString()}).`, 'bad');
        } else this.toast(`${l.name} has broken down. ${this.staffNames('mechanics')[l.breakdowns % this.staff.mechanics]} is on it.`, 'bad');
      }
    }
    if (changed) this.rebuildGraph();
  }

  /** Names of the staff currently employed in a role. Letting one go drops the newest hire. */
  staffNames(role: StaffRole): string[] {
    const list = this.roster[role];
    if (list.length < this.staff[role]) {
      // Its own generator, so naming staff never shifts the simulation's random sequence.
      const rng = new Rng(this.seed * 31 + list.length * 7919 + ['groomers', 'mechanics', 'patrol', 'operators'].indexOf(role) * 104729);
      const taken = new Set(Object.values(this.roster).flat());
      while (list.length < this.staff[role]) {
        const name = staffName(taken, rng);
        taken.add(name);
        list.push(name);
      }
    }
    return list.slice(0, this.staff[role]);
  }

  setStaff(role: StaffRole, count: number) {
    this.staff[role] = clamp(Math.round(count), 0, role === 'operators' ? this.crew.beds : STAFF_MAX);
    this.groomers.syncFleet(this.staff.groomers);
    this.crew.sync();
    this.rebuildGraph();
    this.emit('saveable');
  }

  /** Is there anything at all for a guest to ski, once the lifts are turning? */
  get viable(): boolean {
    return this.skiers.viableSkills().some(Boolean);
  }

  setBuses(count: number) {
    this.buses = clamp(Math.round(count), 0, MAX_BUSES);
    this.emit('saveable');
  }

  /** An operator has reached (or left) their post: lifts and buildings open or shut accordingly. */
  staffingChanged() {
    this.rebuildGraph();
  }

  setLiftHours(id: number, openHour: number, closeHour: number) {
    const lift = this.liftById(id);
    if (!lift) return;
    lift.openHour = clamp(Math.round(openHour), LIFT_OPEN_RANGE[0], LIFT_OPEN_RANGE[1]);
    lift.closeHour = clamp(Math.round(closeHour), LIFT_CLOSE_RANGE[0], LIFT_CLOSE_RANGE[1]);
    this.rebuildGraph();
    this.emit('saveable');
  }

  /** Runs booked for grooming that need it, worst snow first. */
  groomList(): Run[] {
    return this.runs.filter((r) => r.groom && r.condition <= 97 && r.closed !== 'snow' && !r.grooming).sort((a, b) => a.condition - b.condition);
  }

  /** Will the fleet get through tonight's list? Seconds of work needed against seconds available. */
  groomingLoad(): { needed: number; available: number; tooSteep: number } {
    const list = this.groomList();
    const doable = list.filter((r) => !r.needsWinch || r.winch);
    const needed = doable.reduce((sum, r) => sum + r.groomSeconds + 45, 0);
    const nightHours = 24 - (this.closeHour + 1.5) + (this.openHour - 0.4);
    return { needed, available: (this.staff.groomers * nightHours * 60) / GAME_MIN_PER_SEC, tooSteep: list.length - doable.length };
  }

  /** The snow has changed in a way the view needs to repaint (a cat finished, a run was upgraded). */
  surfaceChanged() {
    this.surfaceVersion++;
  }

  /** Something changed which runs or lifts are usable: rebuild the navigation graph. */
  networkChanged() {
    this.rebuildGraph();
  }

  /** Buy (or remove) an upgrade for a run. */
  setRunUpgrade(id: number, upgrade: RunUpgrade, on: boolean): boolean {
    const run = this.runById(id);
    if (!run || run[upgrade] === on) return false;
    if (on) {
      if (upgrade === 'park' && !run.parkable) return false;
      const cost = this.runUpgradeCost(run, upgrade);
      if (cost > this.money) {
        this.toast(`Not enough money ($${cost.toLocaleString()} needed)`, 'bad');
        return false;
      }
      this.spend(cost, 'construction');
      this.toast({
        park: `${run.name} is now a terrain park`,
        lit: `${run.name} is floodlit: keep a lift open late for night skiing`,
        snowmaking: `${run.name} has snow guns: they run on cold nights`,
        winch: `${run.name} has a winch anchor: the snowcats can groom it now`,
      }[upgrade], 'good');
    }
    run[upgrade] = on;
    if (upgrade === 'park') run.layOutPark();
    if (upgrade === 'winch' && on) run.groom = true;
    this.changed();
    return true;
  }

  runUpgradeCost(run: Run, upgrade: RunUpgrade): number {
    return upgrade === 'park' ? PARK_COST : upgrade === 'lit' ? run.lightCost : upgrade === 'snowmaking' ? run.snowmakingCost : WINCH_COST;
  }

  // ---------------------------------------------------------------- snow and grooming

  /** A run has been skied into moguls and now skis a grade harder. */
  runWentRough(run: Run) {
    this.rebuildGraph();
    this.toast(`${run.name} is badly chopped up and now skis like a ${DIFF_NAMES[run.rating]} run. It needs grooming.`, 'bad');
  }

  /** After the lifts close, a snowcat sets off up every run that is booked for grooming. */
  private startNightGrooming() {
    const { queued, tooSteep } = this.groomers.startNight();
    if (queued && this.staff.groomers) this.toast(`The snowcats are heading out: ${queued} run${queued > 1 ? 's' : ''} to groom tonight`, 'info');
    else if (queued) this.toast('No groomers on staff: nothing will be groomed tonight.', 'bad');
    if (tooSteep.length) this.toast(`${tooSteep.map((r) => r.name).join(', ')} ${tooSteep.length > 1 ? 'are' : 'is'} too steep to groom without a winch anchor`, 'info');
  }

  /** Calling a cat out in the daytime costs overtime. */
  groomNowCost(run: Run): number { return run.groomCost; }

  /** Send a snowcat to groom one run straight away. */
  groomNow(id: number): boolean {
    const run = this.runById(id);
    if (!run || run.grooming || !run.groomable) return false;
    if (!this.staff.groomers) {
      this.toast('There are no groomers on staff to send', 'bad');
      return false;
    }
    if (run.needsWinch && !run.winch) {
      this.toast(`${run.name} is too steep to groom without a winch anchor`, 'bad');
      return false;
    }
    const cost = this.groomNowCost(run);
    if (cost > this.money) {
      this.toast(`Not enough money to call out a snowcat for ${run.name}`, 'bad');
      return false;
    }
    this.spend(cost, 'grooming');
    this.groomers.callOut(run);
    const driver = this.staffNames('groomers')[run.id % this.staff.groomers];
    this.toast(`${driver} is taking a snowcat to ${run.name}`, 'good');
    return true;
  }

  /** Rope a run off (or take the rope down). Guests on it ski it out; nobody else starts down. */
  setRunShut(id: number, shut: boolean) {
    const run = this.runById(id);
    if (!run || run.shut === shut) return;
    run.shut = shut;
    this.toast(shut ? `${run.name} is closed until you reopen it` : `${run.name} is open again`, 'info');
    this.changed();
  }

  /** How hard a run skis right now, weather included, on the grade scale (see `Run.challenge`). */
  challenge(run: Run): number {
    return run.challenge + this.weatherGrades;
  }

  /** What the weather adds to every run: flat light and wind in a storm, heavy slush in the rain. */
  get weatherGrades(): number {
    return this.weather.storming(this.hour) ? 0.35 : this.weather.raining ? 0.2 : 0;
  }

  /** A guest has been hurt. It goes on the resort's record, and on its conscience if the snow was to blame. */
  injured(run: Run, cause: InjuryCause) {
    this.injuries[cause]++;
    run.injuriesToday++;
    if (cause === 'conditions') this.ratingEma = Math.max(0, this.ratingEma - 0.2);
    // (Somebody hurt falling off a lift, or buried, is not a comment on the state of the run.)
    if (cause === 'vehicle') this.ratingEma = Math.max(0, this.ratingEma - 1);
    if (run.injuriesToday === 3 && cause !== 'lift' && cause !== 'avalanche' && cause !== 'vehicle') {
      const h = run.hazards();
      const why = h.moguls + h.ice > 0.5 ? 'It is skied out: send a snowcat, or close it.'
        : h.thin > 0.15 ? 'The cover is too thin: close it, or make snow.'
          : h.crowd > 0.15 ? 'It is too crowded: guests need more runs like it.' : 'Ski patrol is stretched.';
      this.toast(`Three guests have been hurt on ${run.name} today. ${why}`, 'bad');
      this.findIssues();
    }
  }

  get injuriesToday(): number {
    return INJURY_CAUSES.reduce((n, c) => n + this.injuries[c], 0);
  }

  /** How the safety record colours demand: a resort where people keep getting hurt loses its day-trippers. */
  get safetyFactor(): number {
    return clamp(1.03 - 0.035 * Math.max(0, this.injuryRate - SAFE_RATE), 0.75, 1.03);
  }

  setRunGroom(id: number, groom: boolean) {
    const run = this.runById(id);
    if (!run || (groom && !run.groomable)) return;
    run.groom = groom;
    this.emit('saveable');
  }

  // ---------------------------------------------------------------- earthworks

  /** What a guest stands on at (x, z): the snow, or a station deck or ramp built up over it. */
  surfaceAt(x: number, z: number): number {
    let y = this.terrain.heightAt(x, z);
    for (const l of this.lifts) {
      if (Math.abs(x - l.a.x) + Math.abs(z - l.a.z) > 110 && Math.abs(x - l.b.x) + Math.abs(z - l.b.z) > 60) continue;
      const deck = l.deckAt(x, z);
      if (deck > y) y = deck;
    }
    return y;
  }

  /** Ground that cannot be reshaped: the village, and anything standing on foundations. */
  terrainLocked(x: number, z: number): boolean {
    if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE_RADIUS + 14) return true;
    if (Math.hypot(x - DEPOT.x, z - DEPOT.z) < 34) return true;
    for (const l of this.lifts) if (Math.hypot(l.a.x - x, l.a.z - z) < 20 || Math.hypot(l.b.x - x, l.b.z - z) < 20 || l.deckAt(x, z) > -Infinity) return true;
    for (const b of this.buildings) if (Math.hypot(b.x - x, b.z - z) < b.type.radius + 12) return true;
    for (const l of this.lots) if (insideLot(l, x, z, 8)) return true;
    return false;
  }

  /**
   * One pass of the bulldozer. Refused, and undone, if it would leave a lift, run or road
   * that could no longer have been built.
   */
  sculpt(x: number, z: number, mode: SculptMode, radius = SCULPT_RADIUS): BuildResult<null> {
    const t = this.terrain;
    if (!t.inBounds(x, z, 20)) return { ok: false, reason: 'Too close to the edge of the map' };
    const res = t.sculpt(x, z, radius, mode, SCULPT_STRENGTH, (vx, vz) => this.terrainLocked(vx, vz));
    if (!res.index.length) return { ok: false, reason: this.terrainLocked(x, z) ? 'The ground here is built on' : 'Nothing to move here' };
    const cost = Math.max(40, Math.round((res.moved * SCULPT_COST) / 10) * 10);
    const reach = radius + 30;
    let broken = '';
    if (cost > this.money) broken = `Not enough money ($${cost.toLocaleString()} needed)`;
    for (const l of this.lifts) {
      if (broken || nearestOnPath([l.a, l.b], x, z).dist > reach) continue;
      const plan = planLift(l.type, l.a, l.b, t, l.has('detachable'));
      if (!plan.valid) broken = `That would undermine ${l.name}: ${plan.reason.toLowerCase()}`;
    }
    for (const r of this.runs) {
      if (broken || r.nearest(x, z).dist > reach + r.width * 0.5) continue;
      const plan = planRun(r.pts, r.width, t, r.kind);
      if (!plan.valid) broken = `That would spoil ${r.name}: ${plan.reason.toLowerCase()}`;
    }
    for (const r of this.roads) {
      if (broken || nearestOnPath(r.samples, x, z).dist > reach) continue;
      if (!planRoad(r.pts, t, this.roadNetwork).valid) broken = 'That would make the road too steep to drive';
    }
    for (const l of this.lots) {
      if (broken || !insideLot(l, x, z, reach)) continue;
      if (lotGrade(l, t) > LOT_MAX_GRADE) broken = `That would tip ${l.name} too steep to park on`;
    }
    if (broken) {
      t.restore(res);
      return { ok: false, reason: broken };
    }
    this.spend(cost, 'construction');
    for (const l of this.lifts) if (nearestOnPath([l.a, l.b], x, z).dist <= reach) l.rebuild(t);
    for (const r of this.runs) if (r.nearest(x, z).dist <= reach + r.width * 0.5) r.rebuild(t);
    this.forest.reseat(t);
    this.changed();
    this.emit('terrain');
    return { ok: true, reason: '', item: null };
  }

  // ---------------------------------------------------------------- roads and parking

  /** Every drivable line on the map: the valley road plus whatever has been built. */
  get roadNetwork(): Vec2[][] {
    return [MAIN_ROAD, ...this.roads.map((r) => r.samples)];
  }

  nearRoad(x: number, z: number, reach = LOT_ROAD_REACH): boolean {
    return nearestOnNetwork(this.roadNetwork, x, z).dist < reach;
  }

  roadById(id: number) { return this.roads.find((r) => r.id === id); }

  roadTreeCost(samples: Vec2[]): number {
    return this.forest.countAlong(samples, ROAD_WIDTH * 0.5 + 3) * TREE_COST;
  }

  addRoad(pts: Vec2[], opts: { free?: boolean; data?: RoadData } = {}): BuildResult<Road> {
    const plan = planRoad(pts, this.terrain, this.roadNetwork);
    if (!plan.valid && !opts.data) return { ok: false, reason: plan.reason };
    const cost = plan.cost + this.roadTreeCost(plan.samples);
    if (!opts.free && cost > this.money) return { ok: false, reason: `Not enough money ($${cost.toLocaleString()} needed)` };
    const road = new Road(opts.data ?? { id: this.nextId++, pts });
    this.forest.clearAlong(road.samples, ROAD_WIDTH * 0.5 + 3);
    if (!opts.free) this.spend(cost, 'construction');
    this.roads.push(road);
    this.changed();
    return { ok: true, reason: '', item: road };
  }

  removeRoad(id: number) {
    const road = this.roadById(id);
    if (!road) return;
    this.roads = this.roads.filter((r) => r !== road);
    this.spend(demolitionCost(road.cost), 'construction');
    this.changed();
  }

  /** Car parks that are open and still have a road to them. */
  get carParks(): Lot[] {
    return this.lots.filter((l) => l.open && l.connected);
  }

  /** Guests who can come by car: five to a car, one car to a bay. */
  get parkingCapacity(): number {
    return this.carParks.reduce((sum, l) => sum + l.bays * CAR_SEATS, 0);
  }

  /** How many guests can get to the resort at once: by shuttle bus, plus everyone who can park. */
  get arrivalCapacity(): number {
    return this.buses * GUESTS_PER_BUS + this.parkingCapacity;
  }

  lotById(id: number) { return this.lots.find((l) => l.id === id); }

  /** The ground that is spoken for: every building's and car park's footprint. */
  footprints(skipLot = -1, skipBuilding = -1): Box[] {
    const out: Box[] = [];
    for (const b of this.buildings) if (b.id !== skipBuilding) out.push(b.box);
    for (const l of this.lots) if (l.id !== skipLot) out.push({ x: l.x, z: l.z, rot: l.rot, hw: l.w / 2, hd: l.d / 2 });
    return out;
  }

  /** Does any road (or the valley road) pass through this box, grown by `pad`? */
  private roadThrough(box: Box, pad: number): boolean {
    const spec = { x: box.x, z: box.z, rot: box.rot, w: box.hw * 2, d: box.hd * 2 };
    for (const path of this.roadNetwork) {
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i], b = path[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
        for (let k = 0; k <= n; k++) if (insideLot(spec, a.x + ((b.x - a.x) * k) / n, a.z + ((b.z - a.z) * k) / n, pad)) return true;
      }
    }
    return false;
  }

  /** Check a car park: size, slope, a road at both driveways, and nothing already in the way. */
  planLot(spec: LotSpec, skipId = -1): { valid: boolean; reason: string; cost: number; bays: number } {
    const layout = lotLayout(spec.w, spec.d);
    const bays = layout.bays.length;
    const old = this.lotById(skipId);
    const area = lotCost(spec.w, spec.d, bays) - (old ? old.cost : 0);
    const trees = this.forest.countInBox(spec, LOT_CLEARING) * TREE_COST;
    const out = { valid: false, reason: '', cost: Math.max(0, area) + trees, bays };
    const fail = (reason: string) => ({ ...out, reason });
    if (spec.w < LOT_MIN_W - 0.01 || spec.d < LOT_MIN_D - 0.01 || bays < 3) return fail('Too small for a car park');
    if (spec.w > LOT_MAX_W + 0.01 || spec.d > LOT_MAX_D + 0.01) return fail('Too big: split it into two car parks');
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
      x: spec.x + u * (spec.w / 2) * Math.cos(spec.rot) + v * (spec.d / 2) * Math.sin(spec.rot),
      z: spec.z - u * (spec.w / 2) * Math.sin(spec.rot) + v * (spec.d / 2) * Math.cos(spec.rot),
    }));
    if (corners.some((c) => !this.terrain.inBounds(c.x, c.z, 6))) return fail('Too close to the edge of the map');
    const lot = new Lot({ id: -1, name: '', open: true, ...spec });
    const net = this.roadNetwork;
    if (nearestOnNetwork(net, lot.entry().x, lot.entry().z).dist > LOT_ROAD_REACH || nearestOnNetwork(net, lot.exit().x, lot.exit().z).dist > LOT_ROAD_REACH) {
      return fail('The front has to sit along a road, for the way in and the way out');
    }
    const box = { x: spec.x, z: spec.z, rot: spec.rot, hw: spec.w / 2, hd: spec.d / 2 };
    if (this.roadThrough(box, ROAD_WIDTH / 2 - 1)) return fail('A road runs through it');
    const grade = lotGrade(spec, this.terrain);
    if (grade > LOT_MAX_GRADE) return fail(`Too steep to park on (${Math.round(grade)}°). Level the ground first`);
    if (Math.hypot(spec.x - VILLAGE.x, spec.z - VILLAGE.z) < VILLAGE_RADIUS * 0.55 + Math.max(spec.w, spec.d) / 2) return fail('Too close to the village square');
    for (const o of this.footprints(skipId)) if (boxesOverlap(box, o, 1)) return fail('Something is already built there');
    for (const l of this.lifts) {
      for (const p of [l.a, l.b]) if (insideLot(spec, p.x, p.z, 9)) return fail('Too close to a lift station');
    }
    for (const r of this.runs) {
      for (const b of layout.bays.concat({ x: 0, z: 0, rot: 0, aisle: 0 })) {
        const w = { x: spec.x + b.x * Math.cos(spec.rot) + b.z * Math.sin(spec.rot), z: spec.z - b.x * Math.sin(spec.rot) + b.z * Math.cos(spec.rot) };
        if (r.nearest(w.x, w.z).dist < r.width * 0.5 + 3) return fail('Keep the car park off the ski runs');
      }
      for (let i = 0; i < r.plan.n; i += 3) if (insideLot(spec, r.plan.x[i], r.plan.z[i], r.width * 0.5)) return fail('Keep the car park off the ski runs');
    }
    return { ...out, valid: true };
  }

  addLot(spec: LotSpec, opts: { free?: boolean; data?: LotData } = {}): BuildResult<Lot> {
    const plan = this.planLot(spec);
    if (!plan.valid && !opts.data) return { ok: false, reason: plan.reason };
    if (!opts.free && plan.cost > this.money) return { ok: false, reason: `Not enough money ($${plan.cost.toLocaleString()} needed)` };
    const lot = new Lot(opts.data ?? { id: this.nextId++, name: buildingName('carpark', this.takenNames(), this.rng), open: true, ...spec });
    this.forest.clearBox(lot, LOT_CLEARING);
    if (!opts.free) this.spend(plan.cost, 'construction');
    this.lots.push(lot);
    this.changed();
    return { ok: true, reason: '', item: lot };
  }

  /** Grow or shrink a car park. The paint is redone to fit; only new ground is paid for. */
  resizeLot(id: number, spec: LotSpec): BuildResult<Lot> {
    const lot = this.lotById(id);
    if (!lot) return { ok: false, reason: 'No such car park' };
    const plan = this.planLot(spec, id);
    if (!plan.valid) return { ok: false, reason: plan.reason };
    if (plan.cost > this.money) return { ok: false, reason: `Not enough money ($${plan.cost.toLocaleString()} needed)` };
    const before = lot.cost;
    Object.assign(lot, { x: spec.x, z: spec.z, rot: spec.rot, w: spec.w, d: spec.d });
    lot.relayout();
    this.forest.clearBox(lot, LOT_CLEARING);
    // (Making one smaller costs nothing, and pays nothing back.)
    if (plan.cost > 0) this.spend(plan.cost, 'construction');
    this.changed();
    return { ok: true, reason: '', item: lot };
  }

  removeLot(id: number) {
    const lot = this.lotById(id);
    if (!lot) return;
    this.lots = this.lots.filter((l) => l !== lot);
    this.spend(demolitionCost(lot.cost), 'construction');
    this.changed();
  }

  setLotOpen(id: number, open: boolean) {
    const lot = this.lotById(id);
    if (!lot || lot.open === open) return;
    lot.open = open;
    this.changed();
  }

  /** Work out which car parks still have a road at both driveways, and where those meet it. */
  private connectLots() {
    const net = this.roadNetwork;
    for (const l of this.lots) {
      const a = nearestOnNetwork(net, l.entry().x, l.entry().z), b = nearestOnNetwork(net, l.exit().x, l.exit().z);
      l.connected = a.dist <= LOT_ROAD_REACH + 0.5 && b.dist <= LOT_ROAD_REACH + 0.5;
      l.inAccess = { x: a.x, z: a.z };
      l.outAccess = { x: b.x, z: b.z };
    }
  }

  /** Guests who would come today if only they could get here. */
  turnedBack = 0;

  /** How many guests the resort would like to hold right now. */
  get targetGuests(): number {
    const wanted = this.guestDemand;
    // Hotel guests woke up here: they need neither a bus seat nor a parking space today.
    const room = Math.min(MAX_GUESTS, this.arrivalCapacity + this.skiers.residents);
    this.turnedBack = Math.max(0, wanted - room);
    return Math.min(room, wanted);
  }

  /** Demand for the resort as it stands, before anybody has to find a parking space. */
  get guestDemand(): number {
    const openLifts = this.lifts.filter((l) => l.open).length;
    if (!openLifts) return 0;
    const open = this.runs.filter((r) => !r.out);
    // Somewhere to stay turns a day trip into a holiday, and a ski school brings the beginners.
    const school = this.buildings.some((b) => b.open && b.type.school), hire = this.buildings.some((b) => b.open && b.type.hire);
    const size = 38 + 17 * open.length + 10 * open.filter((r) => r.park).length + 15 * openLifts + 6 * this.buildings.filter((b) => b.type.visit && !b.type.fixed).length + 0.8 * this.beds + (school ? 8 : 0);
    const popularity = 0.35 + this.rating / 100;
    const ratio = this.ticketPrice / this.fairPrice;
    const price = clamp(1.5 - 0.6 * ratio, 0.1, 1.25);
    // After dark only the floodlit part of the mountain counts.
    const night = this.dark ? open.filter((r) => r.lit).length / Math.max(1, open.length) : 1;
    const ads = this.campaign ? CAMPAIGNS[this.campaign.key]?.boost ?? 0 : 0;
    return Math.round(size * popularity * price * this.weather.demand * this.weather.crowds * (1 + ads) * (hire ? 1.03 : 1) * this.safetyFactor * night);
  }

  private spawnGuests(dt: number) {
    const h = this.hour, open = this.openHour, close = this.closeHour;
    if (h > close - 2) return;
    const target = this.targetGuests;
    // Guests trickle in from opening, peaking mid-morning.
    // After lunch it is only worth the drive for the price of an afternoon ticket.
    const window = h < close - 4.5 ? 1 : 0.5 * clamp(1.9 - (1.3 * this.afternoonPct) / 100, 0.4, 1.5);
    const rate = clamp((target - this.skiers.count - this.traffic.inTransit) / 22, 0, 3) * window;
    if (this.turnedBack > 25 && this.skiers.count >= target - 4 && this.fullDay !== this.day) {
      this.fullDay = this.day;
      this.toast('Every bus seat and parking space is taken. Build a car park beside a road to let more guests in.', 'info');
    }
    this.spawnAcc += rate * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      this.traffic.arrive();
    }
  }

  private updateRating() {
    let sum = 0, n = 0;
    for (const s of this.skiers.pool) {
      if (s.alive) {
        sum += s.happiness;
        n++;
      }
    }
    const target = n >= 5 ? 0.5 * this.ratingEma + 0.5 * (sum / n) : this.ratingEma;
    this.rating += (target - this.rating) * 0.2;
  }

  onGuestLeft(sk: Skier) {
    this.ratingEma += (sk.happiness - this.ratingEma) * 0.035;
    this.traffic.guestLeft(sk.homeLot);
  }

  logThought(text: string, mood: number) {
    const t = this.thoughts.get(text);
    if (t) t.count++;
    else this.thoughts.set(text, { text, mood, count: 1 });
  }

  flagDeadEnd(runId: number) {
    if (this.flagged.has(runId)) return;
    this.flagged.add(runId);
    const run = this.runById(runId);
    if (run) this.toast(`Guests are getting stuck at the bottom of ${run.name}`, 'bad');
  }

  private closeDay() {
    this.traffic.flush();
    // The bank takes its interest: a little on the loan, a lot on an overdraft.
    if (this.loan > 0) this.spend(this.loan * LOAN_RATE, 'interest');
    if (this.money < 0) this.spend(-this.money * OVERDRAFT_RATE, 'interest');
    const l = this.ledger;
    const earned = l.tickets + l.food + l.lodging + l.services + l.parking;
    // Anything that leaves construction net positive for the day counts as income.
    const income = earned + l.rewards + Math.max(0, l.construction);
    const running = l.lifts + l.wages + l.energy + l.upkeep + l.grooming + l.interest + l.marketing + l.fines;
    const expenses = -(running + Math.min(0, l.construction));
    this.history.push({ day: this.day, guests: this.guestsToday, income, expenses, rating: Math.round(this.rating) });
    if (this.history.length > 14) this.history.shift();
    const profit = earned + running;
    // The safety record: mostly the last few days, so one bad day is forgiven and a habit is not.
    const hurt = this.injuriesToday;
    if (this.guestsToday >= 20 || hurt) this.injuryRate += ((hurt / Math.max(40, this.guestsToday)) * 100 - this.injuryRate) * 0.4;
    this.injuries = noInjuries();
    this.season.guests += this.guestsToday;
    this.season.profit += profit;
    this.season.ratingSum += this.rating;
    this.season.days++;
    this.toast(`Day ${this.day} done: ${this.guestsToday} guests, ${profit >= 0 ? 'profit' : 'loss'} of $${Math.abs(Math.round(profit)).toLocaleString()}`, profit >= 0 ? 'good' : 'bad');
    this.ledger = emptyLedger();
    this.guestsToday = 0;
    this.thoughts.clear();
    this.skiers.turnedAway = [0, 0, 0, 0];
    for (const lift of this.lifts) {
      lift.ridersToday = lift.tumblesToday = lift.sideRidersToday = 0;
      lift.costToday = 0;
    }
    for (const r of this.runs) r.visitsToday = r.fallsToday = r.injuriesToday = 0;
    this.avalanches.newDay();
    this.patrol.newDay();
    for (const b of this.buildings) {
      b.visitsToday = 0;
      b.incomeToday = 0;
    }
    this.checkSolvency();
    this.emit('dayEnd');
    if (this.weather.seasonDay === SEASON_DAYS - 1) this.endSeason();
  }

  // ---------------------------------------------------------------- money

  spend(amount: number, key: LedgerKey) {
    this.money -= amount;
    this.ledger[key] -= amount;
  }
  earn(amount: number, key: LedgerKey) {
    this.money += amount;
    this.ledger[key] += amount;
  }

  private updateFairPrice() {
    const grades = new Set(this.runs.map((r) => r.difficulty)).size;
    const food = this.buildings.filter((b) => b.type.food && !b.type.fixed).length;
    const fun = this.buildings.filter((b) => b.type.visit && !b.type.fixed).length - food;
    const comfy = this.lifts.reduce((n, l) => n + l.upgrades.size, 0);
    const stay = this.buildings.filter((b) => b.type.beds).length;
    const extras = (this.buildings.some((b) => b.type.school) ? 1 : 0) + (this.buildings.some((b) => b.type.hire) ? 1 : 0) + Math.min(3, stay);
    // Each extra lift and run is worth a little less than the one before: a big resort can charge
    // more than a small one, but nothing like in proportion, so growth has to pay through numbers.
    this.fairPrice = Math.min(120, extras + 14 + 6.5 * Math.sqrt(this.lifts.length) + 3 * Math.sqrt(this.runs.length) + 1.5 * Math.min(4, food) + Math.min(4, fun) + 2 * grades + 1.5 * Math.min(3, this.runs.filter((r) => r.park).length) + Math.min(4, this.runs.filter((r) => r.lit).length) + 0.4 * Math.min(15, comfy));
  }

  // ---------------------------------------------------------------- goals

  get goal(): Goal | null { return GOALS[this.goalIndex] ?? null; }

  private checkGoals() {
    const goal = this.goal;
    if (!goal) return;
    const [cur, target] = goal.progress(this);
    if (cur >= target) {
      this.earn(goal.reward, 'rewards');
      this.goalIndex++;
      this.toast(`Goal complete! +$${goal.reward.toLocaleString()}`, 'good');
      this.emit('goal');
    }
  }

  // ---------------------------------------------------------------- lookups

  liftById(id: number) { return this.lifts.find((l) => l.id === id); }
  runById(id: number) { return this.runs.find((r) => r.id === id); }
  buildingById(id: number) { return this.buildings.find((b) => b.id === id); }
  inVillage(p: Vec2): boolean { return Math.hypot(p.x - VILLAGE.x, p.z - VILLAGE.z) < VILLAGE_RADIUS; }
  private takenNames(): Set<string> {
    return new Set([...this.lifts.map((l) => l.name), ...this.runs.map((r) => r.name), ...this.buildings.map((b) => b.name), ...this.lots.map((l) => l.name)]);
  }

  // ---------------------------------------------------------------- building

  /** Price of felling the trees in a lift corridor. */
  liftTreeCost(a: Vec2, b: Vec2, gauge: number): number {
    return this.forest.countAlong(corridor(a, b), gauge * 0.5 + 5) * TREE_COST;
  }

  addLift(typeKey: string, a: Vec2, b: Vec2, opts: { free?: boolean; data?: LiftData } = {}): BuildResult<Lift> {
    const type = LIFT_TYPES[typeKey];
    const plan = planLift(type, a, b, this.terrain);
    if (!plan.valid) return { ok: false, reason: plan.reason };
    const data: LiftData = opts.data ?? {
      id: this.nextId++, type: typeKey, name: liftName(typeKey, this.takenNames(), this.rng), a, b, open: true,
      color: LIFT_COLORS[this.lifts.length % LIFT_COLORS.length],
    };
    const lift = new Lift(data, type, this.terrain);
    // Outside its working day, a lift that stores its carriers starts with them in the barn.
    if (!(this.hour >= lift.openHour - 1.2 && this.hour < lift.closeHour)) lift.stowAll();
    const cost = plan.cost + this.liftTreeCost(a, b, lift.gauge);
    if (!opts.free && cost > this.money) return { ok: false, reason: `Not enough money ($${cost.toLocaleString()} needed)` };
    this.forest.clearAlong(corridor(a, b), lift.gauge * 0.5 + 5);
    // Room for the terminals, the queue behind the bottom one and the ramp beyond the top one.
    for (const k of [-1, 0, 1]) {
      this.forest.clearCircle(a.x + lift.dirX * k * 11, a.z + lift.dirZ * k * 11, 15);
      this.forest.clearCircle(b.x + lift.dirX * k * 11, b.z + lift.dirZ * k * 11, 15);
    }
    if (!opts.free) this.spend(cost, 'construction');
    this.lifts.push(lift);
    this.changed();
    return { ok: true, reason: '', item: lift };
  }

  runTreeCost(plan: { n: number; x: Float32Array; z: Float32Array }, width: number, kind: RunKind = 'piste'): number {
    const pts = planPoints(plan);
    // A glade only fells the trees it has to; the rest stay for guests to weave through.
    const felled = kind === 'glade' ? this.forest.thinAlong(pts, width * 0.5, GLADE_KEEP, GLADE_TREE_GAP, false) : this.forest.countAlong(pts, width * 0.5 + 3);
    return felled * TREE_COST;
  }

  addRun(pts: Vec2[], width: number, opts: { free?: boolean; data?: RunData; kind?: RunKind } = {}): BuildResult<Run> {
    const kind = opts.data?.kind ?? opts.kind ?? 'piste';
    const def = RUN_KINDS[kind];
    if (!opts.data && (width < def.minWidth || width > def.maxWidth)) return { ok: false, reason: `A ${def.name.toLowerCase()} is ${def.minWidth * M_PER_UNIT} to ${def.maxWidth * M_PER_UNIT} m wide` };
    const plan = planRun(pts, width, this.terrain, kind);
    if (!plan.valid) return { ok: false, reason: plan.reason };
    const cost = runCost(plan, width, kind) + this.runTreeCost(plan, width, kind);
    if (!opts.free && cost > this.money) return { ok: false, reason: `Not enough money ($${cost.toLocaleString()} needed)` };
    const data: RunData = opts.data ?? { id: this.nextId++, name: runName(plan.difficulty, this.takenNames(), this.rng, kind), pts, width, kind };
    const run = new Run(data, this.terrain);
    // Too steep for a snowcat: it starts out as an ungroomed bumps run until it gets a winch anchor.
    if (!opts.data && run.needsWinch) run.groom = false;
    // (A cat track with one steep step used to be switched off the same way, with no anchor to buy:
    // a save from then gets its grooming back.)
    if (opts.data && kind === 'track' && !run.groom && run.plan.maxSlope > WINCH_ABOVE) run.groom = true;
    if (kind === 'glade') this.forest.thinAlong(planPoints(run.plan), width * 0.5, GLADE_KEEP, GLADE_TREE_GAP);
    else this.forest.clearAlong(planPoints(run.plan), width * 0.5 + 3);
    if (!opts.free) this.spend(cost, 'construction');
    this.runs.push(run);
    this.changed();
    return { ok: true, reason: '', item: run };
  }

  /** How comfortable a ride on this lift is in the current weather, 0 to 100. */
  liftComfort(lift: Lift): number {
    const h = this.hour;
    return lift.comfort(this.weather.tempAt(h), this.weather.rate(h) > 0 || this.weather.raining, this.weather.storming(h));
  }

  /** Bolt an upgrade on to a lift. Upgrades are permanent. */
  setLiftUpgrade(id: number, key: LiftUpgrade): BuildResult<Lift> {
    const lift = this.liftById(id);
    const def = LIFT_UPGRADES[key];
    if (!lift || !def) return { ok: false, reason: 'No such lift' };
    if (lift.has(key)) return { ok: false, reason: 'Already fitted' };
    if (!def.fits(lift.type)) return { ok: false, reason: `Not available on a ${lift.type.name}` };
    const first = def.needs?.(lift);
    if (first) return this.refuse(`${lift.name} needs ${LIFT_UPGRADES[first].name(lift.type).toLowerCase()} first`);
    if (key === 'detachable') {
      const plan = planLift(lift.type, lift.a, lift.b, this.terrain, true);
      if (!plan.valid) return this.refuse(`${lift.name} has no room for a detachable terminal: ${plan.reason.toLowerCase()}`);
    }
    const cost = def.cost(lift);
    if (cost > this.money) return this.refuse(`Not enough money ($${cost.toLocaleString()} needed)`);
    if (key === 'cafe') {
      // Find room beside the top station, clear of the unloading area and of any run.
      let built = false;
      const spots: number[][] = [];
      for (const out of [17, 27, 38]) for (const along of [2, -10, 12, -24]) spots.push([out, along], [-out, along]);
      for (const [out, along] of spots) {
        const off = Math.sign(out) * (lift.gauge * 0.5 + Math.abs(out));
        const x = lift.b.x - lift.dirZ * off + lift.dirX * along, z = lift.b.z + lift.dirX * off + lift.dirZ * along;
        if (this.runs.some((r) => r.nearest(x, z).dist < r.width * 0.5 + 7)) continue;
        const rot = Math.atan2(lift.b.x - x, lift.b.z - z);
        const res = this.addBuilding('cafe', x, z, rot, { free: true, liftId: lift.id });
        if (res.ok) {
          built = true;
          break;
        }
      }
      if (!built) return this.refuse('There is no room for a café beside the top station');
    }
    this.spend(cost, 'construction');
    lift.upgrades.add(key);
    // A wider chair or a longer terminal changes the shape of the line itself.
    lift.rebuild(this.terrain);
    this.toast(`${lift.name}: ${def.name(lift.type).toLowerCase()} fitted`, 'good');
    this.changed();
    return { ok: true, reason: '', item: lift };
  }

  private refuse<T>(reason: string): BuildResult<T> {
    this.toast(reason, 'bad');
    return { ok: false, reason };
  }

  addBuilding(typeKey: string, x: number, z: number, rot: number, opts: { free?: boolean; data?: BuildingData; liftId?: number } = {}): BuildResult<Building> {
    const type = BUILDING_TYPES[typeKey];
    const site = planBuilding(type, x, z, this.terrain);
    if (!site.valid) return { ok: false, reason: site.reason };
    const box = footBox(type.foot, x, z, rot);
    if (!opts.data) {
      for (const o of this.footprints()) if (boxesOverlap(box, o, 1)) return { ok: false, reason: 'Too close to something already built' };
      if (this.roadThrough(box, ROAD_WIDTH / 2)) return { ok: false, reason: 'That is on the road' };
    }
    for (const l of this.lifts) {
      if (Math.hypot(l.a.x - x, l.a.z - z) < type.radius + 9 || Math.hypot(l.b.x - x, l.b.z - z) < type.radius + 9) return { ok: false, reason: 'Too close to a lift station' };
    }
    // A ski school with nowhere to teach is just a shed: it needs the nursery slope first.
    if (type.school && !opts.data && !this.schoolClasses[0]) {
      return this.refuse(`A ski school needs ${SCHOOL_CLASSES[0].needs} to teach beginners on. Build ${this.lifts.some((l) => l.type.key === 'carpet') ? 'a green run' : 'a magic carpet'} first`);
    }
    if (!opts.free && type.cost > this.money) return { ok: false, reason: `Not enough money ($${type.cost.toLocaleString()} needed)` };
    const data: BuildingData = opts.data ?? {
      id: this.nextId++, type: typeKey, name: buildingName(typeKey, this.takenNames(), this.rng), x, z, rot, price: type.price, open: true,
      liftId: opts.liftId,
    };
    const b = new Building(data, type, this.terrain);
    this.forest.clearCircle(x, z, type.radius + 5);
    if (!opts.free) this.spend(type.cost, 'construction');
    this.buildings.push(b);
    this.changed();
    return { ok: true, reason: '', item: b };
  }

  removeLift(id: number) {
    const lift = this.liftById(id);
    if (!lift) return;
    // Put everyone riding or queueing back on the snow.
    for (const sk of this.skiers.pool) {
      if (sk.alive && sk.liftId === id && (sk.state === St.Ride || sk.state === St.Queue || sk.state === St.Load)) {
        sk.y = this.terrain.heightAt(sk.x, sk.z);
        this.skiers.strand(sk, null);
      }
    }
    this.lifts = this.lifts.filter((l) => l !== lift);
    this.buildings = this.buildings.filter((b) => b.liftId !== id);
    this.spend(demolitionCost(lift.plan.cost), 'construction');
    this.changed();
  }

  removeRun(id: number) {
    const run = this.runById(id);
    if (!run) return;
    this.runs = this.runs.filter((r) => r !== run);
    this.spend(demolitionCost(runCost(run.plan, run.width, run.kind)), 'construction');
    this.changed();
  }

  removeBuilding(id: number) {
    const b = this.buildingById(id);
    if (!b) return;
    if (b.type.fixed) {
      this.toast(`${b.name} comes with the mountain: it can be extended, not demolished`, 'info');
      return;
    }
    this.buildings = this.buildings.filter((o) => o !== b);
    const owner = this.liftById(b.liftId);
    if (owner) {
      owner.upgrades.delete('cafe');
      owner.version++;
    }
    this.spend(demolitionCost(b.type.cost), 'construction');
    this.changed();
  }

  /** What demolishing something would cost, for the prompt before it is done. */
  demolitionCostOf(kind: 'lift' | 'run' | 'building' | 'road' | 'lot', id: number): number {
    const built = kind === 'lift' ? this.liftById(id)?.plan.cost
      : kind === 'run' ? ((r) => (r ? runCost(r.plan, r.width, r.kind) : undefined))(this.runById(id))
        : kind === 'building' ? this.buildingById(id)?.type.cost
          : kind === 'road' ? this.roadById(id)?.cost : this.lotById(id)?.cost;
    return built === undefined ? 0 : demolitionCost(built);
  }

  setLiftOpen(id: number, open: boolean) {
    const lift = this.liftById(id);
    if (!lift || lift.open === open) return;
    lift.open = open;
    this.changed();
  }

  setBuildingOpen(id: number, open: boolean) {
    const b = this.buildingById(id);
    if (!b || b.open === open || b.type.fixed) return;
    b.open = open;
    this.changed();
  }

  /** Structures changed: rebuild the navigation graph and tell the views. */
  changed() {
    // Something may have felled trees in a glade: guests should stop weaving round them.
    for (const r of this.runs) if (r.kind === 'glade') r.setTrees(this.forest.treesAlong(planPoints(r.plan), r.width * 0.5 + 1));
    this.connectLots();
    this.markObstacles();
    this.markSlowZones();
    this.traffic.syncLots();
    this.crew.sync();
    this.tickets.sync();
    this.rebuildGraph();
    this.version++;
    this.emit('structures');
  }

  /**
   * Where a blue or black run crosses or runs out on to a green one, the faster run gets a slow
   * zone leading into the meeting: two "SLOW" banners staggered across the middle of it, which
   * skiers have to turn round, and a stretch where everyone eases off.
   */
  private markSlowZones() {
    const sample = newRunSample();
    for (const r of this.runs) {
      r.slowZones = [];
      r.banners = [];
      if (r.difficulty < 1 || r.out) continue;
      const zones: { from: number; to: number }[] = [];
      for (const g of this.runs) {
        if (g === r || g.difficulty !== 0 || g.out) continue;
        let enter = -1;
        for (let s = 0; s <= r.length + SLOW_STEP; s += SLOW_STEP) {
          const at = Math.min(s, r.length);
          r.at(at, sample);
          const on = s <= r.length && g.nearest(sample.x, sample.z).dist < g.width * 0.5 + 2;
          if (on && enter < 0) enter = at;
          if (!on && enter >= 0) {
            // (A run that sets off from a green one needs no warning: nobody is going fast yet.)
            if (enter >= SLOW_LEAD + 12) zones.push({ from: enter - SLOW_LEAD, to: Math.min(r.length, Math.min(at, enter + SLOW_MAX)) });
            enter = -1;
          }
        }
      }
      zones.sort((a, b) => a.from - b.from);
      for (const z of zones) {
        const last = r.slowZones[r.slowZones.length - 1];
        if (last && z.from <= last.to + 20) {
          last.to = Math.max(last.to, z.to);
          continue;
        }
        r.slowZones.push(z);
        // The banners: one either side of the centreline, a few metres apart down the hill.
        const side = Math.min(5, r.width * 0.17);
        r.banners.push({ s: z.from + 4, off: -side }, { s: z.from + 14, off: side });
      }
      // Something to ski round, not through (snowcats too).
      for (const b of r.banners) r.obstacles.push({ s: b.s, off: b.off, r: BANNER_RADIUS });
      if (r.banners.length) r.obstacles.sort((a, b) => a.s - b.s);
    }
  }

  /**
   * Lift towers and terminals standing on a piste. A tower in a run gets a crash pad, a terminal
   * a run passes gets a rope fence, and the run is told about both so that skiers go round.
   */
  private markObstacles() {
    for (const r of this.runs) r.obstacles = [];
    for (const l of this.lifts) {
      const pads = new Set<number>();
      let base = false, top = false;
      const sup = l.plan.supports;
      const mark = (x: number, z: number, radius: number): boolean => {
        let hit = false;
        for (const r of this.runs) {
          const near = r.nearest(x, z);
          // Only where the piste carries on past it: a run that simply arrives at a station is not "through" it.
          if (near.dist > r.width * 0.5 + radius * 0.5 || near.s < 6 || near.s > r.length - 6) continue;
          const i = Math.min(r.plan.n - 1, Math.round((near.s / r.length) * (r.plan.n - 1)));
          const off = (x - r.plan.x[i]) * -r.plan.tz[i] + (z - r.plan.z[i]) * r.plan.tx[i];
          r.obstacles.push({ s: near.s, off, r: radius });
          hit = true;
        }
        return hit;
      };
      sup.forEach((s, i) => {
        // (A magic carpet has no towers to pad: skiers just keep off the belt.)
        if (s.role === 'tower' && mark(s.x, s.z, l.type.surface ? 1.4 : 2.2) && l.type.key !== 'carpet') pads.add(i);
      });
      if (!l.type.surface) {
        // The terminals: a row of circles from the bullwheel to the mouth.
        const girth = l.gauge * 0.5 + 3.6, reach = Math.max(8, l.plan.terminal);
        for (let d = -3; d <= reach; d += girth) {
          if (mark(l.a.x + l.dirX * d, l.a.z + l.dirZ * d, girth)) base = true;
          if (mark(l.b.x - l.dirX * d, l.b.z - l.dirZ * d, girth)) top = true;
        }
      }
      const key = `${[...pads].join(',')}|${base ? 1 : 0}${top ? 1 : 0}`;
      if (key !== l.padKey) {
        l.padKey = key;
        l.pads = pads;
        l.fencedBase = base;
        l.fencedTop = top;
        l.version++;
      }
    }
    for (const r of this.runs) r.obstacles.sort((a, b) => a.s - b.s);
  }

  private rebuildGraph() {
    this.refreshStates();
    this.graph.build(this.lifts, this.runs, this.buildings, this.carParks);
    this.updateFairPrice();
    this.findIssues();
  }

  /** Something a warning depends on has changed without anything being built. */
  checkIssues() {
    this.findIssues();
  }

  /** Static checks on the network so the player hears about dead ends before guests do. */
  private findIssues() {
    // Judge the network as it is with every switched-on lift running, so a resort does not
    // light up with warnings each night just because the lifts have stopped.
    const states = this.lifts.map((l) => [l.accepting, l.closingSoon] as const);
    const runStates = this.runs.map((r) => [r.closed, r.closingSoon] as const);
    for (const l of this.lifts) {
      l.accepting = l.open;
      l.closingSoon = false;
    }
    for (const r of this.runs) {
      r.closed = r.shut ? 'shut' : '';
      r.closingSoon = false;
    }
    const g = new ResortGraph();
    g.build(this.lifts, this.runs, this.buildings, this.carParks);
    this.dayGraph = g;
    this.lifts.forEach((l, i) => {
      l.accepting = states[i][0];
      l.closingSoon = states[i][1];
    });
    this.runs.forEach((r, i) => {
      r.closed = runStates[i][0];
      r.closingSoon = runStates[i][1];
    });
    const issues: Issue[] = [];
    // What can be reached from the village at all?
    const reach = new Set<number>(g.bases.map((v) => v.id));
    const stack = [...g.bases];
    while (stack.length) {
      const n = stack.pop()!;
      for (const e of n.out) {
        if (!reach.has(e.to)) {
          reach.add(e.to);
          stack.push(g.nodes[e.to]);
        }
      }
    }
    for (const l of this.lifts) {
      const base = g.baseOf(l.id)!, top = g.topOf(l.id)!;
      if (!l.open) continue;
      if (!reach.has(base.id)) issues.push({ kind: 'lift', id: l.id, text: `${l.name}: guests can't reach the base station` });
      else if (g.home[3][top.id] === Infinity) issues.push({ kind: 'lift', id: l.id, text: `${l.name}: no run leads down from the top` });
    }
    for (const p of this.crew.unfilled()) {
      const text = `${p.name[0].toUpperCase()}${p.name.slice(1)}: nobody to open it. Hire another operator${this.staff.operators >= this.crew.beds ? ' (and build a staff base to house them)' : ''}`;
      if (p.kind === 'lift') issues.push({ kind: 'lift', id: p.id, text });
      else if (p.id >= 0) issues.push({ kind: 'building', id: p.id, text });
    }
    for (const l of this.lots) {
      if (l.open && !l.connected) issues.push({ kind: 'lot', id: l.id, text: `${l.name}: no road reaches its driveways, so nobody can park here` });
    }
    // A school whose nursery slope has gone cannot take the people it is mostly there for.
    if (!this.schoolClasses[0]) {
      for (const b of this.buildings) if (b.type.school && b.open) issues.push({ kind: 'building', id: b.id, text: `${b.name}: no ${this.lifts.some((l) => l.type.key === 'carpet' && l.open) ? 'green run' : 'magic carpet'} to teach beginners on` });
    }
    for (const r of this.runs) {
      if (r.shut) continue;
      const nodes = g.nodesOfRun(r.id)!;
      const start = nodes[0], end = nodes[nodes.length - 1];
      if (g.home[3][end.id] === Infinity) issues.push({ kind: 'run', id: r.id, text: `${r.name}: a dead end. Finish it at a lift, another run or the village` });
      else if (!nodes.some((n) => reach.has(n.id)) || !reach.has(start.id) && !nodes.some((n) => n !== end && reach.has(n.id))) issues.push({ kind: 'run', id: r.id, text: `${r.name}: nothing leads to the top of this run` });
    }
    for (const l of this.lifts) {
      if (l.broken) issues.push({ kind: 'lift', id: l.id, text: `${l.name}: broken down. ${this.staff.mechanics ? 'Mechanics are working on it' : 'Hire mechanics to fix lifts faster'}` });
    }
    for (const r of this.runs) {
      if (r.closed === 'snow') issues.push({ kind: 'run', id: r.id, text: `${r.name}: closed, not enough snow. ${r.snowmaking ? 'Its snow guns need a cold night' : 'Snowmaking would rebuild the cover'}` });
    }
    if (!this.staff.patrol) {
      for (const r of this.runs) if (!r.shut && r.closed !== 'snow' && this.avalanches.danger(r) > 0) issues.push({ kind: 'run', id: r.id, text: `${r.name}: loaded with new snow and no ski patrol to make it safe. Shut it, or a skier may set off an avalanche` });
    }
    for (const r of this.runs) {
      if (r.injuriesToday >= 3) issues.push({ kind: 'run', id: r.id, text: `${r.name}: ${r.injuriesToday} guests hurt here today. Groom it, thin the crowd, or close it` });
    }
    for (const r of this.runs) {
      if (r.rough) issues.push({ kind: 'run', id: r.id, text: `${r.name}: chopped up and skiing like a ${DIFF_NAMES[r.rating]}. It needs grooming` });
    }
    this.issues = issues;
    this.flagged.clear();
  }

  // ---------------------------------------------------------------- saving

  toSave(): SaveData {
    return {
      v: 2, seed: this.seed, difficulty: this.difficulty, parkingFee: this.parkingFee, ...(this.snowmen.length ? { snowmen: this.snowmen.map((s) => ({ ...s, x: Math.round(s.x * 10) / 10, z: Math.round(s.z * 10) / 10 })) } : {}), money: Math.round(this.money), ticketPrice: this.ticketPrice, time: Math.round(this.time),
      ratingEma: Math.round(this.ratingEma), guestsTotal: this.guestsTotal, peakGuests: this.peakGuests, goalIndex: this.goalIndex,
      nextId: this.nextId, history: this.history,
      lifts: this.lifts.map((l) => l.toData()), runs: this.runs.map((r) => r.toData()), buildings: this.buildings.map((b) => b.toData()),
      staff: { ...this.staff }, roster: this.roster, weather: this.weather.toData(), roads: this.roads.map((r) => r.toData()), terrain: this.terrain.edits(), buses: this.buses,
      lots: this.lots.map((l) => l.toData()),
      loan: this.loan, inRed: this.inRed, season: { ...this.season, profit: Math.round(this.season.profit), ratingSum: Math.round(this.season.ratingSum) },
      injuryRate: Math.round(this.injuryRate * 100) / 100,
      targets: this.targets, seasonNo: this.seasonNo, stars: this.stars, reports: this.reports, afternoonPct: this.afternoonPct, stayPct: this.stayPct, campaign: this.campaign,
    };
  }

  static fromSave(data: SaveData): Game {
    const g = new Game(data.seed, data.difficulty && DIFFICULTIES[data.difficulty] ? data.difficulty : 'normal');
    // A save that knows about the base lodge brings its own (with its level and prices).
    const ownBase = data.buildings.some((b) => b.type === 'base');
    if (ownBase) g.buildings = [];
    if (data.terrain?.length) {
      g.terrain.applyEdits(data.terrain);
      g.forest.reseat(g.terrain);
    }
    for (const r of data.roads ?? []) g.addRoad(r.pts, { free: true, data: r });
    for (const l of data.lifts) g.addLift(l.type, l.a, l.b, { free: true, data: l });
    for (const r of data.runs) g.addRun(r.pts, r.width, { free: true, data: r });
    for (const l of data.lots ?? []) g.addLot(l, { free: true, data: l });
    for (const b of data.buildings) {
      if (b.type === 'carpark') g.lots.push(migrateCarPark(g, b));
      else if (BUILDING_TYPES[b.type]) g.addBuilding(b.type, b.x, b.z, b.rot, { free: true, data: b });
    }
    g.money = data.money;
    g.ticketPrice = data.ticketPrice;
    g.time = data.time;
    for (const l of g.lifts) {
      if (g.hour >= l.openHour - 1.2 && g.hour < l.closeHour) l.unstowAll();
      else l.stowAll();
    }
    g.rating = g.ratingEma = data.ratingEma;
    g.guestsTotal = data.guestsTotal;
    g.peakGuests = data.peakGuests;
    // Three goals were added part-way down the list after the first release.
    const gi = data.goalIndex;
    g.goalIndex = (data.v ?? 1) >= 2 ? gi : gi < 4 ? gi : gi < 6 ? gi + 1 : gi + 2;
    g.nextId = data.nextId;
    g.loan = data.loan ?? 0;
    g.inRed = data.inRed ?? 0;
    if (data.season) g.season = { ...data.season };
    g.seasonNo = data.seasonNo ?? 0;
    g.targets = data.targets ?? seasonTargets(g.seasonNo);
    g.stars = data.stars ?? 0;
    g.reports = data.reports ?? [];
    g.injuryRate = data.injuryRate ?? 0;
    g.afternoonPct = data.afternoonPct ?? 70;
    g.stayPct = data.stayPct ?? 85;
    g.campaign = data.campaign && CAMPAIGNS[data.campaign.key] ? { ...data.campaign } : null;
    g.history = data.history ?? [];
    if (data.staff) g.staff = { ...g.staff, ...data.staff };
    if (data.roster) g.roster = { ...g.roster, ...data.roster };
    // Saves from before operators existed: hire one for every post there is housing for.
    if (data.staff?.operators === undefined) g.staff.operators = Math.min(g.crew.beds, g.crew.posts().length);
    if (data.buses !== undefined) g.buses = Math.min(MAX_BUSES, data.buses);
    g.parkingFee = data.parkingFee ?? PARKING_FEE;
    g.snowmen = (data.snowmen ?? []).slice(-SNOWMEN_KEPT).map((s) => ({ ...s }));
    // An older save's ids start at 1, which is where a new game puts the base lodge: move it clear.
    if (!g.base) g.addBase();
    else if (!ownBase) g.base.id = g.nextId++;
    g.groomers.syncFleet(g.staff.groomers);
    if (data.weather) g.weather.load(data.weather);
    g.tickets.sync();
    g.crew.settle();
    g.patrol.settle();
    g.rebuildGraph();
    return g;
  }
}

/** Saves from before car parks were laid out as lots: turn the old square pad into a lot facing its road. */
function migrateCarPark(g: Game, b: BuildingData): Lot {
  const near = nearestOnNetwork(g.roadNetwork, b.x, b.z);
  const rot = near.dist > 0.5 ? Math.atan2(near.x - b.x, near.z - b.z) : b.rot;
  return new Lot({ id: b.id, name: b.name, open: b.open, x: b.x, z: b.z, rot, w: 34.6, d: 25.2 });
}

function corridor(a: Vec2, b: Vec2): Vec2[] {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const n = Math.max(1, Math.ceil(d / 6));
  const pts: Vec2[] = [];
  for (let i = 0; i <= n; i++) pts.push({ x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n });
  return pts;
}

function planPoints(plan: { n: number; x: Float32Array; z: Float32Array }): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < plan.n; i += 2) pts.push({ x: plan.x[i], z: plan.z[i] });
  pts.push({ x: plan.x[plan.n - 1], z: plan.z[plan.n - 1] });
  return pts;
}
