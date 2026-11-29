import { Rng, clamp } from '../core/rng';
import {
  CLOSE_HOUR, GAME_MIN_PER_SEC, MAX_GUESTS, NIGHT_SPEEDUP, OPEN_HOUR, START_MONEY, VILLAGE, VILLAGE_RADIUS, type Vec2,
} from '../config';
import { Forest } from '../world/forest';
import { Terrain } from '../world/terrain';
import { Building, BUILDING_TYPES, planBuilding, type BuildingData } from './buildings';
import { ResortGraph } from './graph';
import { Lift, LIFT_COLORS, LIFT_TYPES, planLift, type LiftData } from './lifts';
import { buildingName, liftName, runName } from './names';
import { Run, planRun, runCost, type RunData } from './runs';
import { SkierSystem, St, type Skier } from './skiers';

export type LedgerKey = 'tickets' | 'food' | 'rewards' | 'upkeep' | 'construction';
export type Ledger = Record<LedgerKey, number>;
export interface DaySummary {
  day: number;
  guests: number;
  income: number;
  expenses: number;
  rating: number;
}
export interface Issue {
  kind: 'run' | 'lift';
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
}

const TREE_COST = 12;
const REFUND = 0.3;
const emptyLedger = (): Ledger => ({ tickets: 0, food: 0, rewards: 0, upkeep: 0, construction: 0 });
type Listener = (...args: any[]) => void;

export const GOALS: Goal[] = [
  { text: 'Build a lift that starts in the village', reward: 2000, progress: (g) => [g.lifts.filter((l) => g.inVillage(l.a)).length, 1] },
  { text: 'Build a run from the top of a lift back down to the village', reward: 3000, progress: (g) => [g.lifts.some((l) => g.inVillage(l.a) && g.graph.home[3][g.graph.topOf(l.id)?.id ?? 0] < Infinity && g.graph.topOf(l.id) !== undefined) ? 1 : 0, 1] },
  { text: 'Welcome your first 30 guests', reward: 3000, progress: (g) => [g.guestsTotal, 30] },
  { text: 'Build a lodge or hut so guests can eat', reward: 4000, progress: (g) => [g.buildings.filter((b) => b.type.food).length, 1] },
  { text: 'Offer a green, a blue and a black run', reward: 6000, progress: (g) => [[0, 1, 2].filter((d) => g.runs.some((r) => r.difficulty === d)).length, 3] },
  { text: 'Have 100 guests on the mountain at once', reward: 8000, progress: (g) => [g.peakGuests, 100] },
  { text: 'Reach a resort rating of 75% with 60+ guests', reward: 10000, progress: (g) => [g.skiers.count >= 60 ? Math.round(g.rating) : Math.min(74, Math.round(g.rating)), 75] },
  { text: 'Build a gondola', reward: 10000, progress: (g) => [g.lifts.filter((l) => l.type.key === 'gondola').length, 1] },
  { text: 'Run 5 lifts and 12 runs', reward: 15000, progress: (g) => [Math.min(5, g.lifts.length) + Math.min(12, g.runs.length), 17] },
  { text: 'Host 300 guests at once', reward: 25000, progress: (g) => [g.peakGuests, 300] },
];

/** The whole simulation: world, structures, guests, clock and money. No rendering in here. */
export class Game {
  readonly terrain: Terrain;
  readonly forest: Forest;
  readonly graph = new ResortGraph();
  readonly skiers: SkierSystem;
  rng: Rng;
  lifts: Lift[] = [];
  runs: Run[] = [];
  buildings: Building[] = [];
  money = START_MONEY;
  ticketPrice = 35;
  /** Game minutes since midnight of day 1. */
  time = 7.9 * 60;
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

  constructor(readonly seed: number) {
    this.terrain = new Terrain(seed);
    this.forest = new Forest(this.terrain, seed);
    this.rng = new Rng(seed * 101 + 7);
    this.skiers = new SkierSystem(this);
    this.rebuildGraph();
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
  toast(text: string, kind: 'info' | 'good' | 'bad' = 'info') {
    this.emit('toast', text, kind);
  }

  // ---------------------------------------------------------------- clock

  get day(): number { return Math.floor(this.time / 1440) + 1; }
  get hour(): number { return (this.time / 60) % 24; }
  get isOpen(): boolean { return this.hour >= OPEN_HOUR && this.hour < CLOSE_HOUR; }
  /** Lifts have stopped loading sightseers: everyone heads home. */
  get closing(): boolean { return !this.isOpen; }
  /** Nothing to watch: the mountain is shut and empty, so the clock can race to morning. */
  get idle(): boolean { return this.skiers.count === 0 && (this.hour >= CLOSE_HOUR + 0.25 || this.hour < OPEN_HOUR - 0.5); }

  tick(realDt: number) {
    if (this.speed === 0) return;
    let dt = Math.min(realDt, 0.25) * this.speed;
    if (this.idle) dt *= NIGHT_SPEEDUP;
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
    this.sweepNow = crossed(19.5);

    if (this.isOpen) {
      const hours = (dt * GAME_MIN_PER_SEC) / 60;
      let upkeep = 0;
      for (const l of this.lifts) if (l.open) upkeep += l.type.upkeep;
      for (const b of this.buildings) if (b.open) upkeep += b.type.upkeep;
      if (upkeep) this.spend(upkeep * hours, 'upkeep');
      this.spawnGuests(dt);
    }
    if (crossed(OPEN_HOUR)) this.toast('The lifts are open!', 'info');
    if (crossed(CLOSE_HOUR)) this.toast('Last chair. Guests are heading home.', 'info');

    this.skiers.updateLifts(dt);
    this.skiers.update(dt);
    if (this.skiers.count > this.peakGuests) this.peakGuests = this.skiers.count;

    this.slowTimer += dt;
    if (this.slowTimer > 0.5) {
      this.slowTimer = 0;
      this.updateRating();
      this.checkGoals();
    }
    if (crossed(20)) this.closeDay();
  }

  /** How many guests the resort would like to hold right now. */
  get targetGuests(): number {
    const openLifts = this.lifts.filter((l) => l.open).length;
    if (!openLifts) return 0;
    const size = 22 + 17 * this.runs.length + 15 * openLifts + 6 * this.buildings.length;
    const popularity = 0.35 + this.rating / 100;
    const ratio = this.ticketPrice / this.fairPrice;
    const price = clamp(1.5 - 0.6 * ratio, 0.1, 1.25);
    return Math.min(MAX_GUESTS, Math.round(size * popularity * price));
  }

  private spawnGuests(dt: number) {
    const h = this.hour;
    if (h > 15) return;
    const target = this.targetGuests;
    // Guests trickle in from opening, peaking mid-morning.
    const window = h < 9 ? 0.55 : h < 12.5 ? 1 : 0.5;
    const rate = clamp((target - this.skiers.count) / 22, 0, 3) * window;
    this.spawnAcc += rate * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      this.skiers.spawn();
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
    const l = this.ledger;
    // Demolition refunds can leave construction net positive for the day: count that as income.
    const income = l.tickets + l.food + l.rewards + Math.max(0, l.construction);
    const expenses = -(l.upkeep + Math.min(0, l.construction));
    this.history.push({ day: this.day, guests: this.guestsToday, income, expenses, rating: Math.round(this.rating) });
    if (this.history.length > 14) this.history.shift();
    const profit = l.tickets + l.food + l.upkeep;
    this.toast(`Day ${this.day} done: ${this.guestsToday} guests, ${profit >= 0 ? 'profit' : 'loss'} of $${Math.abs(Math.round(profit)).toLocaleString()}`, profit >= 0 ? 'good' : 'bad');
    this.ledger = emptyLedger();
    this.guestsToday = 0;
    this.thoughts.clear();
    this.skiers.turnedAway = [0, 0, 0, 0];
    for (const lift of this.lifts) lift.ridersToday = 0;
    for (const r of this.runs) r.visitsToday = 0;
    for (const b of this.buildings) {
      b.visitsToday = 0;
      b.incomeToday = 0;
    }
    this.emit('dayEnd');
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
    const food = this.buildings.filter((b) => b.type.food).length;
    const fun = this.buildings.length - food;
    this.fairPrice = Math.min(150, 22 + 6 * this.lifts.length + 2.2 * this.runs.length + 3 * Math.min(4, food) + 2 * Math.min(4, fun) + 4 * grades);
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
    return new Set([...this.lifts.map((l) => l.name), ...this.runs.map((r) => r.name), ...this.buildings.map((b) => b.name)]);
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
    const cost = plan.cost + this.liftTreeCost(a, b, lift.gauge);
    if (!opts.free && cost > this.money) return { ok: false, reason: `Not enough money ($${cost.toLocaleString()} needed)` };
    this.forest.clearAlong(corridor(a, b), lift.gauge * 0.5 + 5);
    this.forest.clearCircle(a.x, a.z, 13);
    this.forest.clearCircle(b.x, b.z, 13);
    if (!opts.free) this.spend(cost, 'construction');
    this.lifts.push(lift);
    this.changed();
    return { ok: true, reason: '', item: lift };
  }

  runTreeCost(plan: { n: number; x: Float32Array; z: Float32Array }, width: number): number {
    return this.forest.countAlong(planPoints(plan), width * 0.5 + 3) * TREE_COST;
  }

  addRun(pts: Vec2[], width: number, opts: { free?: boolean; data?: RunData } = {}): BuildResult<Run> {
    const plan = planRun(pts, width, this.terrain);
    if (!plan.valid) return { ok: false, reason: plan.reason };
    const cost = runCost(plan, width) + this.runTreeCost(plan, width);
    if (!opts.free && cost > this.money) return { ok: false, reason: `Not enough money ($${cost.toLocaleString()} needed)` };
    const data: RunData = opts.data ?? { id: this.nextId++, name: runName(plan.difficulty, this.takenNames(), this.rng), pts, width };
    const run = new Run(data, this.terrain);
    this.forest.clearAlong(planPoints(run.plan), width * 0.5 + 3);
    if (!opts.free) this.spend(cost, 'construction');
    this.runs.push(run);
    this.changed();
    return { ok: true, reason: '', item: run };
  }

  addBuilding(typeKey: string, x: number, z: number, rot: number, opts: { free?: boolean; data?: BuildingData } = {}): BuildResult<Building> {
    const type = BUILDING_TYPES[typeKey];
    const site = planBuilding(type, x, z, this.terrain);
    if (!site.valid) return { ok: false, reason: site.reason };
    for (const b of this.buildings) {
      if (Math.hypot(b.x - x, b.z - z) < b.type.radius + type.radius) return { ok: false, reason: 'Too close to another building' };
    }
    for (const l of this.lifts) {
      if (Math.hypot(l.a.x - x, l.a.z - z) < type.radius + 9 || Math.hypot(l.b.x - x, l.b.z - z) < type.radius + 9) return { ok: false, reason: 'Too close to a lift station' };
    }
    if (!opts.free && type.cost > this.money) return { ok: false, reason: `Not enough money ($${type.cost.toLocaleString()} needed)` };
    const data: BuildingData = opts.data ?? {
      id: this.nextId++, type: typeKey, name: buildingName(typeKey, this.takenNames(), this.rng), x, z, rot, price: type.price, open: true,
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
      if (sk.alive && sk.liftId === id && (sk.state === St.Ride || sk.state === St.Queue)) {
        sk.y = this.terrain.heightAt(sk.x, sk.z);
        this.skiers.strand(sk, null);
      }
    }
    this.lifts = this.lifts.filter((l) => l !== lift);
    this.earn(Math.round(lift.plan.cost * REFUND), 'construction');
    this.changed();
  }

  removeRun(id: number) {
    const run = this.runById(id);
    if (!run) return;
    this.runs = this.runs.filter((r) => r !== run);
    this.earn(Math.round(runCost(run.plan, run.width) * REFUND), 'construction');
    this.changed();
  }

  removeBuilding(id: number) {
    const b = this.buildingById(id);
    if (!b) return;
    this.buildings = this.buildings.filter((o) => o !== b);
    this.earn(Math.round(b.type.cost * REFUND), 'construction');
    this.changed();
  }

  setLiftOpen(id: number, open: boolean) {
    const lift = this.liftById(id);
    if (!lift || lift.open === open) return;
    lift.open = open;
    this.changed();
  }

  setBuildingOpen(id: number, open: boolean) {
    const b = this.buildingById(id);
    if (!b || b.open === open) return;
    b.open = open;
    this.changed();
  }

  /** Structures changed: rebuild the navigation graph and tell the views. */
  changed() {
    this.rebuildGraph();
    this.version++;
    this.emit('structures');
  }

  private rebuildGraph() {
    this.graph.build(this.lifts, this.runs, this.buildings);
    this.updateFairPrice();
    this.findIssues();
  }

  /** Static checks on the network so the player hears about dead ends before guests do. */
  private findIssues() {
    const g = this.graph;
    const issues: Issue[] = [];
    // What can be reached from the village at all?
    const reach = new Set<number>([g.village.id]);
    const stack = [g.village];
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
    for (const r of this.runs) {
      const nodes = g.nodesOfRun(r.id)!;
      const start = nodes[0], end = nodes[nodes.length - 1];
      if (g.home[3][end.id] === Infinity) issues.push({ kind: 'run', id: r.id, text: `${r.name}: a dead end. Finish it at a lift, another run or the village` });
      else if (!nodes.some((n) => reach.has(n.id)) || !reach.has(start.id) && !nodes.some((n) => n !== end && reach.has(n.id))) issues.push({ kind: 'run', id: r.id, text: `${r.name}: nothing leads to the top of this run` });
    }
    this.issues = issues;
    this.flagged.clear();
  }

  // ---------------------------------------------------------------- saving

  toSave(): SaveData {
    return {
      v: 1, seed: this.seed, money: Math.round(this.money), ticketPrice: this.ticketPrice, time: Math.round(this.time),
      ratingEma: Math.round(this.ratingEma), guestsTotal: this.guestsTotal, peakGuests: this.peakGuests, goalIndex: this.goalIndex,
      nextId: this.nextId, history: this.history,
      lifts: this.lifts.map((l) => l.toData()), runs: this.runs.map((r) => r.toData()), buildings: this.buildings.map((b) => b.toData()),
    };
  }

  static fromSave(data: SaveData): Game {
    const g = new Game(data.seed);
    for (const l of data.lifts) g.addLift(l.type, l.a, l.b, { free: true, data: l });
    for (const r of data.runs) g.addRun(r.pts, r.width, { free: true, data: r });
    for (const b of data.buildings) g.addBuilding(b.type, b.x, b.z, b.rot, { free: true, data: b });
    g.money = data.money;
    g.ticketPrice = data.ticketPrice;
    g.time = data.time;
    g.rating = g.ratingEma = data.ratingEma;
    g.guestsTotal = data.guestsTotal;
    g.peakGuests = data.peakGuests;
    g.goalIndex = data.goalIndex;
    g.nextId = data.nextId;
    g.history = data.history ?? [];
    return g;
  }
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
