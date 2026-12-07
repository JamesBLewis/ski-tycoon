import { DEG } from '../core/rng';
import { SLOPE_CLASSES, slopeClass, slopeGrade, type Vec2 } from '../config';
import type { Terrain } from '../world/terrain';
import { MogulField } from './moguls';

export const RUN_STEP = 3;
export const RUN_MIN_WIDTH = 16;
export const RUN_MAX_WIDTH = 64;
export const RUN_DEFAULT_WIDTH = 26;
const RUN_MIN_LENGTH = 50;

/**
 * What sort of run it is. A `piste` is the ordinary groomed trail cut through the trees. A `track`
 * is a cat track: a narrow, gentle road across the hill that links runs together and gets
 * beginners home. A `glade` is wide, ungroomed off-piste where the trees are thinned rather than
 * cleared; it skis a grade harder than its pitch and is at its best after a snowfall.
 */
export type RunKind = 'piste' | 'track' | 'glade';

export interface RunKindDef {
  name: string;
  blurb: string;
  minWidth: number;
  maxWidth: number;
  defaultWidth: number;
  /** Price per unit of run relative to a piste of the same width. */
  costScale: number;
  /** Can a snowcat groom it? */
  groomable: boolean;
}

export const RUN_KINDS: Record<RunKind, RunKindDef> = {
  piste: {
    name: 'Piste', blurb: 'A groomed trail cut through the trees. Make it wide for a cruising boulevard.',
    minWidth: RUN_MIN_WIDTH, maxWidth: RUN_MAX_WIDTH, defaultWidth: RUN_DEFAULT_WIDTH, costScale: 1, groomable: true,
  },
  track: {
    name: 'Cat Track', blurb: 'A narrow, gentle road across the hill. Links runs together and gets beginners home.',
    minWidth: 8, maxWidth: 14, defaultWidth: 10, costScale: 0.7, groomable: true,
  },
  glade: {
    name: 'Glade', blurb: 'Wide, ungroomed off-piste between thinned trees. Skis a grade harder; experts love it after a snowfall.',
    minWidth: 30, maxWidth: 90, defaultWidth: 50, costScale: 0.3, groomable: false,
  },
};
export const RUN_KIND_ORDER: RunKind[] = ['piste', 'track', 'glade'];
/** A cat track this steep (sustained pitch, degrees) is too steep to be one. */
export const TRACK_MAX_SLOPE = SLOPE_CLASSES[0];
/** In a glade, roughly this share of the trees is left standing, never closer together than `GLADE_TREE_GAP`. */
export const GLADE_KEEP = 0.6;
export const GLADE_TREE_GAP = 8;
/** How close a guest in a glade will pass a tree trunk, in world units. */
const TREE_BERTH = 2.6;
/** How far a run may climb back above its lowest point before it counts as "uphill". */
const UPHILL_TOLERANCE = 3;

export interface RunData {
  id: number;
  name: string;
  pts: Vec2[];
  width: number;
  /** Groomed every night. Optional so older saves still load. */
  groom?: boolean;
  /** Snow condition, 0 (scraped off and mogulled) to 100 (fresh corduroy). */
  condition?: number;
  /** Terrain park with jumps and rails. */
  park?: boolean;
  /** Floodlit for night skiing. */
  lit?: boolean;
  /** Extra cover from snow guns, in cm. */
  madeSnow?: number;
  /** Snow guns down the side of the run. */
  snowmaking?: boolean;
  /** Winch anchor at the top, so a snowcat can groom the steep pitches. */
  winch?: boolean;
  /** How much of the run carries corduroy, in snowcat passes (see `Run.groomed`). */
  groomed?: number;
  /** New snow lying on the surface, in cm. */
  dusting?: number;
  /** How far the moguls have crept uphill, in world units. */
  mogulDrift?: number;
  /** Piste, cat track or glade. Older saves only had pistes. */
  kind?: RunKind;
  /** Closed by the resort. */
  shut?: boolean;
  /** Unsettled new snow on the start zone, in cm. */
  load?: number;
}

/** How much a run's moguls take over how guests ski it: 0 on a smooth run, 1 in a full field. */
export const bumpMode = (bumpiness: number) => {
  const t = Math.min(1, Math.max(0, (bumpiness - 0.25) / 0.3));
  return t * t * (3 - 2 * t);
};

/** What is making a run ski harder (or easier) than its pitch alone, each in grades. */
export interface Hazards {
  /** Fresh corduroy flatters everybody: negative. */
  corduroy: number;
  moguls: number;
  /** Scraped down to the hard layer. */
  ice: number;
  /** Rocks and grass showing through thin cover. */
  thin: number;
  /** Too many people for the width. */
  crowd: number;
}
/** A full mogul field makes a run ski most of a grade harder; worn to ice, half a grade more. */
const MOGUL_GRADES = 0.9;
const ICE_GRADES = 0.5;
const THIN_GRADES = 0.4;
const CROWD_GRADES = 0.3;
const CORDUROY_GRADES = 0.15;
/** Below this condition the snow is scraped enough to count as icy. */
const ICY_BELOW = 50;
/** Cover in cm under which rocks start to matter, and at which the run shuts (mirrors `sim/weather.ts`). */
const THIN_AT = 30;
const BARE_AT = 10;

export type RunUpgrade = 'park' | 'lit' | 'snowmaking' | 'winch';
/** Width of one grooming pass (the snowcat's tiller), in world units. */
export const LANE_WIDTH = 9;
/** Runs with a pitch steeper than this cannot be groomed without a winch anchor. */
export const WINCH_ABOVE = 28;
export const WINCH_COST = 6000;
/** Snowmaking: cm of cover per game hour on a cold night, and where it tops out. */
export const SNOWMAKING_RATE = 1.6;
export const MADE_SNOW_MAX = 55;

export interface ParkFeature {
  /** Distance from the top of the run. */
  s: number;
  /** Sideways offset from the centreline. */
  off: number;
  kind: 'kicker' | 'rail' | 'box';
}

/** Distance a guest stays airborne (or on the rail) after hitting a feature. */
export const FEATURE_LENGTH = 9;
/** A kicker's take-off starts this far above the feature's spot, which is its lip, and is this high and half this wide there. */
export const KICKER_RUN_IN = 9;
export const KICKER_HEIGHT = 2.6;
export const KICKER_HALF = 3.4;
/**
 * How high a kicker's take-off stands above the slope, `d` along the run from the lip (negative on
 * the way up to it): a curve that steepens towards the lip. The model is built from it and guests
 * ride up it, so nobody skis through the snow.
 */
export function kickerProfile(d: number): number {
  if (d <= -KICKER_RUN_IN || d > 0) return 0;
  return KICKER_HEIGHT * Math.pow(1 + d / KICKER_RUN_IN, 1.7);
}
export const PARK_COST = 4500;
/** Floodlights: price per unit of run to install, and per unit per game hour to run. */
const LIGHT_COST = 9;
const LIGHT_RUN_COST = 0.045;

/** How fast skiers chew up the snow: condition lost per unit skied, per unit of piste area. */
const WEAR_RATE = 16;
/** Below this a run has bumped up so badly that it skis a grade harder. */
export const ROUGH_BELOW = 25;
/** New snow that hides corduroy completely, and the most that is worth tracking, in cm. */
export const DUSTING_HIDES = 9;
const DUSTING_MAX = 30;
/** A rough run goes back to its normal grade once groomed above this. */
const SMOOTH_ABOVE = 55;
/** Grooming price per unit of piste area. */
const GROOM_RATE = 0.02;


export interface RunPlan {
  valid: boolean;
  reason: string;
  /** Index of the first sample that breaks the downhill rule, or -1. */
  badFrom: number;
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Unit tangent (direction of travel) in the ground plane. */
  tx: Float32Array;
  tz: Float32Array;
  /** Smoothed descent angle along the path, in degrees (positive = downhill). */
  slope: Float32Array;
  length: number;
  drop: number;
  avgSlope: number;
  maxSlope: number;
  difficulty: number;
  /** The difficulty without the steps: 1.2 is an easy blue, 1.9 a hard one (see `slopeGrade`). */
  grade: number;
}

/** Uniform Catmull-Rom through the control points, resampled every RUN_STEP units. */
export function sampleSpline(pts: Vec2[], step = RUN_STEP): Vec2[] {
  if (pts.length < 2) return pts.slice();
  const dense: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const segs = Math.max(4, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / 2));
    for (let k = 0; k < segs; k++) {
      const t = k / segs, t2 = t * t, t3 = t2 * t;
      dense.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        z: 0.5 * (2 * p1.z + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
      });
    }
  }
  dense.push({ ...pts[pts.length - 1] });
  // Resample at even arc length.
  let total = 0;
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    total += Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
    cum.push(total);
  }
  const count = Math.max(2, Math.round(total / step) + 1);
  const out: Vec2[] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const d = (i / (count - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const span = cum[j + 1] - cum[j] || 1;
    const t = (d - cum[j]) / span;
    out.push({ x: dense[j].x + (dense[j + 1].x - dense[j].x) * t, z: dense[j].z + (dense[j + 1].z - dense[j].z) * t });
  }
  return out;
}

/** Sample a proposed run over the terrain, rate it and check it can be skied. */
export function planRun(pts: Vec2[], width: number, terrain: Terrain, kind: RunKind = 'piste'): RunPlan {
  const samples = sampleSpline(pts);
  const n = samples.length;
  const plan: RunPlan = {
    valid: false, reason: '', badFrom: -1, n,
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
    tx: new Float32Array(n), tz: new Float32Array(n), slope: new Float32Array(n),
    length: 0, drop: 0, avgSlope: 0, maxSlope: 0, difficulty: 0, grade: 0,
  };
  if (pts.length < 2 || n < 2) {
    plan.reason = 'Place at least two points';
    return plan;
  }
  let inBounds = true;
  for (let i = 0; i < n; i++) {
    plan.x[i] = samples[i].x;
    plan.z[i] = samples[i].z;
    plan.y[i] = terrain.heightAt(samples[i].x, samples[i].z);
    if (!terrain.inBounds(samples[i].x, samples[i].z, width / 2 + 4)) inBounds = false;
  }
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const dx = plan.x[b] - plan.x[a], dz = plan.z[b] - plan.z[a];
    const d = Math.hypot(dx, dz) || 1;
    plan.tx[i] = dx / d;
    plan.tz[i] = dz / d;
    if (i > 0) length += Math.hypot(plan.x[i] - plan.x[i - 1], plan.z[i] - plan.z[i - 1]);
  }
  plan.length = length;
  const step = length / (n - 1);

  // Descent angle, smoothed over ~24 units so a single facet edge doesn't set the rating.
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    raw[i] = Math.atan2(plan.y[a] - plan.y[b], (b - a) * step) * DEG;
  }
  const win = 4;
  let sum = 0, max = -90;
  const sorted: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - win); k <= Math.min(n - 1, i + win); k++) {
      s += raw[k];
      c++;
    }
    plan.slope[i] = s / c;
    sum += plan.slope[i];
    if (plan.slope[i] > max) max = plan.slope[i];
    sorted.push(plan.slope[i]);
  }
  sorted.sort((a, b) => a - b);
  plan.avgSlope = sum / n;
  plan.maxSlope = max;
  plan.drop = plan.y[0] - plan.y[n - 1];
  // Rated by its steepest sustained pitch (80th percentile), like a real trail map.
  const pitch = sorted[Math.floor((n - 1) * 0.8)];
  plan.difficulty = slopeClass(pitch);
  plan.grade = slopeGrade(pitch);
  // Picking a line between trees in deep snow is a grade harder than the pitch alone.
  if (kind === 'glade') {
    plan.difficulty = Math.min(3, plan.difficulty + 1);
    plan.grade = Math.min(3.99, plan.grade + 1);
  }

  // Downhill check.
  let lowest = plan.y[0];
  for (let i = 1; i < n; i++) {
    if (plan.y[i] > lowest + UPHILL_TOLERANCE) {
      plan.badFrom = i;
      break;
    }
    if (plan.y[i] < lowest) lowest = plan.y[i];
  }

  if (!inBounds) plan.reason = 'Too close to the edge of the map';
  else if (plan.badFrom >= 0) plan.reason = 'Runs must go downhill';
  else if (length < RUN_MIN_LENGTH) plan.reason = 'Too short';
  else if (kind === 'track' && pitch > TRACK_MAX_SLOPE) plan.reason = `Too steep for a cat track (${Math.round(pitch)}°): run it across the slope`;
  // A cat track only has to keep rolling; anything else needs a proper fall line.
  else if (plan.drop < (kind === 'track' ? 2 : 6)) plan.reason = 'Not enough vertical drop';
  else plan.valid = true;
  return plan;
}

/** A tree left standing in a glade, in the run's own frame: `s` down it, `off` to the side. */
export interface GladeTree {
  s: number;
  off: number;
}

/** A built ski run: a spline with a width, sampled over the terrain. */
export class Run {
  id: number;
  name: string;
  pts: Vec2[];
  width: number;
  kind: RunKind;
  plan!: RunPlan;
  /** Trees still standing inside a glade, sorted by `s`. Guests weave round them. */
  trees: GladeTree[] = [];
  /** Live count of skiers on the run, maintained by the skier system. */
  /** Snow condition, 0..100. Skiers wear it down; grooming restores it. */
  condition = 100;
  /** Send a snowcat up this run every night. */
  groom = true;
  /** Bumped up enough to ski one grade harder than it is rated. */
  rough = false;
  /** A snowcat is working on the run right now. */
  grooming = false;
  /** Which pass the cat is on, which way it is heading, and how far down the run it is. */
  groomLane = 0;
  groomUp = true;
  groomS = 0;
  /** Condition when the cat started: the ungroomed part of the run still looks like this. */
  groomFrom = 100;
  /**
   * Where a snowcat has left corduroy, counted in passes: 0 means never groomed, `groomLanes`
   * means every pass is done, and 2.5 means two passes plus half of the third. Passes always
   * go in the same order (the first up the left of the run, the next down beside it, and so
   * on), so this one number says exactly which strips of snow have been groomed.
   */
  groomed = 0;
  /**
   * Centimetres of new snow lying on top of whatever skiers and snowcats last did to the run. It
   * hides the corduroy and rounds off the bumps until it is skied off or groomed in.
   */
  dusting = 0;
  /** The bumps skiers have built on the run (see `sim/moguls.ts`). */
  moguls!: MogulField;
  snowmaking = false;
  winch = false;
  park = false;
  lit = false;
  /** Cover added by snow guns, in cm. */
  madeSnow = 0;
  /** Total snow depth right now (natural, scaled by altitude, plus machine-made), in cm. */
  depth = 90;
  /** Average height of the run as a fraction of the mountain (0 = valley, 1 = summit). */
  altitude = 0.5;
  /** Why guests cannot use the run right now, if they can't. */
  closed: '' | 'snow' | 'dark' | 'shut' = '';
  /** Roped off by the resort until it is reopened. */
  shut = false;
  /**
   * Lift towers and terminals standing on the piste, in the run's own frame (distance down, offset
   * across, radius). Skiers steer round them. Set by `Game.changed`.
   */
  obstacles: { s: number; off: number; r: number }[] = [];
  /**
   * Stretches where this run comes down on to a green one: skiers are warned to slow down, by
   * `banners` staggered across the middle of the piste just above each. Set by `Game.changed`.
   */
  slowZones: { from: number; to: number }[] = [];
  banners: { s: number; off: number }[] = [];

  /** Whether `s` down the run is inside a slow zone. */
  slowAt(s: number): boolean {
    for (const z of this.slowZones) if (s >= z.from && s <= z.to) return true;
    return false;
  }
  /** Ski patrol has skied it since the lifts closed: nobody is left on it, and the snowcats may start. */
  swept = false;
  /** A snowcat has been called out to it in the daytime: closed until the cat has finished. */
  awaitingCat = false;
  /** Guests who have fallen, and who have been hurt, on the run today. */
  fallsToday = 0;
  injuriesToday = 0;
  /**
   * New snow lying on the run's start zone (cm) that has not yet bonded to the pack, slid, or been
   * dealt with by ski patrol. Enough of it on a steep enough run is an avalanche waiting to happen:
   * see `Avalanches.danger`.
   */
  load = 0;
  private crownPlan: RunPlan | null = null;
  private crownS = 0;
  private slabS = 0;
  /** About to close for the night: guests stop relying on it to get home. */
  closingSoon = false;
  features: ParkFeature[] = [];
  skiers = 0;
  visitsToday = 0;
  visitsTotal = 0;

  constructor(data: RunData, terrain: Terrain) {
    this.id = data.id;
    this.name = data.name;
    this.pts = data.pts.map((p) => ({ x: p.x, z: p.z }));
    this.width = data.width;
    this.kind = data.kind ?? 'piste';
    this.groom = this.groomable && (data.groom ?? true);
    this.condition = data.condition ?? 100;
    this.rough = this.condition < ROUGH_BELOW;
    this.park = data.park ?? false;
    this.lit = data.lit ?? false;
    this.madeSnow = data.madeSnow ?? 0;
    this.dusting = data.dusting ?? 0;
    this.snowmaking = data.snowmaking ?? false;
    this.winch = data.winch ?? false;
    this.shut = data.shut ?? false;
    this.load = data.load ?? 0;
    this.rebuild(terrain);
    this.groomed = Math.min(this.groomLanes, Math.max(0, data.groomed ?? 0));
    this.moguls.drift = Math.max(0, data.mogulDrift ?? 0);
  }

  rebuild(terrain: Terrain) {
    this.plan = planRun(this.pts, this.width, terrain, this.kind);
    let sum = 0;
    for (let i = 0; i < this.plan.n; i++) sum += this.plan.y[i];
    this.altitude = Math.min(1, Math.max(0, sum / this.plan.n / terrain.maxHeight));
    this.layOutPark();
    // Bump sites depend on the run's shape: lay them out again and regrow them to its condition.
    const plan = this.plan;
    this.moguls = new MogulField({
      length: plan.length,
      width: this.width,
      slopeAt: (s) => plan.slope[Math.min(plan.n - 1, Math.max(0, Math.round((s / plan.length) * (plan.n - 1))))],
    }, this.id);
    this.moguls.settle(this.condition);
  }

  /** Jumps, rails and boxes down a terrain park, alternating sides of the run. */
  layOutPark() {
    this.features = [];
    if (!this.park) return;
    const kinds: ParkFeature['kind'][] = ['kicker', 'rail', 'kicker', 'box'];
    let k = 0;
    for (let s = 46; s < this.length - 38; s += 46) {
      this.features.push({ s, off: (k % 2 ? 1 : -1) * this.width * 0.2, kind: kinds[k % kinds.length] });
      k++;
    }
  }

  get def(): RunKindDef { return RUN_KINDS[this.kind]; }
  /** Snowcats can work it (glades are left as nature made them). */
  get groomable(): boolean { return this.def.groomable; }
  /** Whether a terrain park can go on this run. */
  get parkable(): boolean { return this.kind === 'piste' && this.plan.difficulty <= 2 && this.length >= 150; }

  /** Note which trees are still standing in a glade, in the run's own frame. */
  setTrees(points: { x: number; z: number }[]) {
    const p = this.plan;
    this.trees = [];
    if (this.kind !== 'glade') return;
    for (const t of points) {
      const near = this.nearest(t.x, t.z);
      const i = Math.min(p.n - 1, Math.round((near.s / p.length) * (p.n - 1)));
      // Which side of the centreline (the run's +off side is (-tz, tx)).
      const off = (t.x - p.x[i]) * -p.tz[i] + (t.z - p.z[i]) * p.tx[i];
      if (Math.abs(off) < this.width * 0.5 + 1) this.trees.push({ s: near.s, off });
    }
    this.trees.sort((a, b) => a.s - b.s);
  }

  /**
   * Steer a line round whatever is standing on the piste: a padded lift tower, or a terminal behind
   * its rope fence. Like `dodgeTrees`, but the berth depends on the size of the thing.
   */
  dodge(s: number, off: number, from = off, extra = 0): number {
    // The stretch of the run's width that is blocked around `off`. A terminal is a row of
    // overlapping circles, so the blocked stretches are merged: stepping out of one must not
    // mean stepping into the next.
    let a = off, b = off, blocked = false;
    for (let grown = true; grown;) {
      grown = false;
      for (const o of this.obstacles) {
        // (`extra`: more room for something wider than a skier, and more warning to swing out in.)
        const reach = o.r + 10 + extra * 2;
        const ds = Math.abs(o.s - s);
        if (ds >= reach) continue;
        const berth = (o.r + 1.4 + extra) * Math.sqrt(1 - ds / reach);
        const lo = o.off - berth, hi = o.off + berth;
        if (lo < b && hi > a && (lo < a || hi > b)) {
          a = Math.min(a, lo);
          b = Math.max(b, hi);
          grown = blocked = true;
        }
      }
    }
    if (!blocked) return off;
    // Round it on whichever side they are already on.
    return from >= (a + b) / 2 ? b : a;
  }

  /**
   * Steer a line at sideways offset `off`, distance `s` down the run, round any tree in the way.
   * Returns the offset to ski at (unchanged on open snow).
   */
  dodgeTrees(s: number, off: number, from = off): number {
    const t = this.trees;
    if (!t.length) return off;
    // Binary search for the first tree a few units above.
    let lo = 0, hi = t.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (t[mid].s < s - 7) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < t.length && t[i].s < s + 7; i++) {
      const d = off - t[i].off;
      // A smooth bulge round the trunk: full berth level with it, easing off above and below.
      const along = 1 - Math.abs(t[i].s - s) / 7;
      const berth = TREE_BERTH * Math.sqrt(Math.max(0, along));
      if (Math.abs(d) < berth) off = t[i].off + (from - t[i].off >= 0 ? berth : -berth);
    }
    return off;
  }
  get lightCost(): number { return Math.round((this.length * LIGHT_COST) / 100) * 100; }
  /** Electricity per game hour while the floodlights are on. */
  get lightRunCost(): number { return this.length * LIGHT_RUN_COST; }
  /**
   * Too steep for a snowcat to hold on without a winch cable. Only ever a piste: a cat track is the
   * road the cats cut for themselves, so they can drive all of it, steep step or not.
   */
  get needsWinch(): boolean { return this.kind === 'piste' && this.plan.maxSlope > WINCH_ABOVE; }
  get snowmakingCost(): number { return Math.round((this.length * 14) / 100) * 100; }
  /** Power and water per game hour while the guns are blowing. */
  get snowmakingRunCost(): number { return this.length * 0.07; }
  /** Passes a snowcat needs to cover the full width. */
  get groomLanes(): number { return Math.max(1, Math.ceil((this.width - 2) / LANE_WIDTH)); }
  /** Roughly how many seconds a cat needs for this run. */
  get groomSeconds(): number { return (this.groomLanes * this.length) / 13; }
  /** What the ungroomed part of the run looks like (it keeps its old wear while a cat works). */
  get surface(): number { return this.grooming ? this.groomFrom : this.condition; }

  startGrooming() {
    this.grooming = true;
    this.groomFrom = this.condition;
    this.groomLane = 0;
    this.groomUp = true;
    this.groomS = this.length;
  }

  /** How many passes the working cat has done so far, counting the current one fractionally. */
  get groomDone(): number {
    if (!this.grooming) return 0;
    const pass = this.groomUp ? (this.length - this.groomS) / this.length : this.groomS / this.length;
    return Math.min(this.groomLanes, this.groomLane + Math.max(0, pass));
  }

  /** The cat has moved: condition climbs with the share of the run it has covered. */
  groomProgress(lane: number, up: boolean, s: number) {
    this.groomLane = lane;
    this.groomUp = up;
    this.groomS = s;
    this.condition = this.groomFrom + (100 - this.groomFrom) * Math.min(1, this.groomDone / this.groomLanes);
    // The tiller flattens every bump it passes over.
    this.moguls.flatten((ms, off) => this.isGroomedAt(ms, off));
  }

  /**
   * Sideways offset from the centreline of pass `lane`. Passes are a tiller-width apart, centred
   * on the run, and held back from the edges on a run narrower than its passes.
   */
  laneOffset(lane: number): number {
    const lanes = this.groomLanes;
    const edge = Math.max(0, this.width * 0.5 - 2);
    return Math.min(edge, Math.max(-edge, -lanes * LANE_WIDTH * 0.5 + (lane + 0.5) * LANE_WIDTH));
  }

  /** Which pass covers a point `off` to the side of the centreline. */
  laneAt(off: number): number {
    const lanes = this.groomLanes;
    return Math.min(lanes - 1, Math.max(0, Math.floor((off + lanes * LANE_WIDTH * 0.5) / LANE_WIDTH)));
  }

  /**
   * The stretch of pass `lane` (distances from the top) that is groomed once `done` passes are
   * complete, or null if the cat has not reached it. Even passes run uphill, odd ones down.
   */
  groomedSpan(lane: number, done: number): [number, number] | null {
    if (lane < Math.floor(done)) return [0, this.length];
    if (lane > Math.floor(done)) return null;
    const part = (done - lane) * this.length;
    if (part <= 0) return null;
    return lane % 2 === 0 ? [this.length - part, this.length] : [0, part];
  }

  /** Has the working cat already been over this spot tonight? (`off` is the sideways offset from the centreline.) */
  isGroomedAt(s: number, off: number): boolean {
    if (!this.grooming) return false;
    const span = this.groomedSpan(this.laneAt(off), this.groomDone);
    return !!span && s >= span[0] && s <= span[1];
  }

  /** The cat has finished every pass. Returns true if the run stopped being rough. */
  finishGrooming(): boolean {
    this.grooming = false;
    this.awaitingCat = false;
    this.dusting = 0;
    this.groomed = this.groomLanes;
    this.moguls.clear();
    return this.restore(100);
  }

  /** The cat left part-way: keep what was done. */
  settleGrooming() {
    // Passes always go in the same order, so the corduroy now covers whichever reached further.
    this.groomed = Math.max(this.groomed, this.groomDone);
    this.grooming = false;
    this.awaitingCat = false;
    this.restore(this.condition);
  }

  /** Where a slide on this run would let go: the top of its steepest stretch, as a distance down it. */
  get crown(): number {
    this.findSlab();
    return this.crownS;
  }

  /** The middle of that stretch: where a skier's weight is most likely to set it off. */
  get slab(): number {
    this.findSlab();
    return this.slabS;
  }

  private findSlab() {
    const p = this.plan;
    if (this.crownPlan === p) return;
    this.crownPlan = p;
    let i = 0;
    for (let k = 1; k < p.n; k++) if (p.slope[k] > p.slope[i]) i = k;
    // The whole of that pitch goes, so the crown is where it first steepens.
    let top = i, bottom = i;
    while (top > 0 && p.slope[top - 1] >= p.maxSlope - 5) top--;
    while (bottom < p.n - 1 && p.slope[bottom + 1] >= p.maxSlope - 5) bottom++;
    const at = (k: number) => (k / Math.max(1, p.n - 1)) * p.length;
    // (Never right at the top: there has to be somewhere to stand above it.)
    this.crownS = Math.min(Math.max(10, at(top)), p.length * 0.8);
    this.slabS = Math.min(Math.max(this.crownS + 8, (at(top) + at(bottom)) / 2), p.length - 2);
  }

  get length() { return this.plan.length; }
  /** How bumped up the run is, 0 (smooth) to 1 (a full mogul field). */
  get bumpiness() { return this.moguls.mean; }
  /** The grade on the trail map, from the terrain alone. */
  get difficulty() { return this.plan.difficulty; }
  /** How the run actually skis today: a grade harder once it is badly bumped up. */
  get rating() { return Math.min(3, this.plan.difficulty + (this.rough ? 1 : 0)); }

  /** Not part of the mountain right now: no snow, or roped off. (An unlit run after dark can still be skied home.) */
  get out(): boolean { return this.closed === 'snow' || this.closed === 'shut'; }

  /** How thin the cover is, from 0 (plenty) to 1 (about to close). */
  get thinness(): number {
    return Math.min(1, Math.max(0, (THIN_AT - this.depth) / (THIN_AT - BARE_AT)));
  }

  /** Skiers per thousand square units of piste. */
  get density(): number {
    return (this.skiers / (this.length * this.width)) * 1000;
  }

  /** Everything about the state of the run that changes how hard it skis. */
  hazards(): Hazards {
    const cord = this.condition > 88 && this.groomed >= this.groomLanes * 0.5 ? 1 - this.buried : 0;
    return {
      corduroy: -CORDUROY_GRADES * cord,
      moguls: MOGUL_GRADES * bumpMode(this.bumpiness),
      ice: ICE_GRADES * Math.max(0, 1 - this.condition / ICY_BELOW),
      thin: THIN_GRADES * this.thinness,
      crowd: CROWD_GRADES * Math.min(1, Math.max(0, (this.density - 1.8) / 2)),
    };
  }

  /** The part of that which looking after the snow would fix: grooming, snowmaking. */
  get neglect(): number {
    const h = this.hazards();
    return h.corduroy + h.moguls + h.ice + h.thin;
  }

  /**
   * How hard the run skis right now, on the same scale as its grade: the pitch, plus whatever the
   * snow and the crowd add. A blue graded 1.5 that has been left to turn to icy moguls skis like
   * a 2.9: a hard black.
   */
  get challenge(): number {
    const h = this.hazards();
    return this.plan.grade + h.corduroy + h.moguls + h.ice + h.thin + h.crowd;
  }
  /** What one grooming pass costs. */
  get groomCost() { return Math.round((this.length * this.width * GROOM_RATE) / 5) * 5; }

  /**
   * A skier has travelled `dist` along the run. Narrow, steep and busy runs wear fastest.
   * If we know where they are (`s` down the run, `off` to the side), the snow they scraped
   * builds the bump there; `soft` is above 1 in fresh snow, which piles up faster.
   * Returns true if the run just tipped over into "rough".
   */
  wear(dist: number, factor = 1, s?: number, off = 0, soft = 1): boolean {
    const drop = Math.min(this.condition, (dist * factor * WEAR_RATE * (1 + this.plan.difficulty * 0.3)) / (this.length * this.width));
    this.condition -= drop;
    // Skiers pack the new snow down as they go.
    if (this.dusting > 0) this.dusting = Math.max(0, this.dusting - drop * 0.05);
    if (s !== undefined && drop > 0) this.moguls.deposit(s, off, drop, soft);
    if (!this.rough && this.condition < ROUGH_BELOW) {
      this.rough = true;
      return true;
    }
    return false;
  }

  /** An avalanche has left its debris between `from` and `to`. Returns true if the run just became rough. */
  debris(from: number, to: number, drop: number): boolean {
    const lost = Math.min(this.condition, drop);
    this.condition -= lost;
    // Lumps all the way down the slide path, wall to wall.
    const n = Math.max(4, Math.round((to - from) / 6));
    for (let i = 0; i < n; i++) {
      const s = from + ((i + 0.5) / n) * (to - from);
      this.moguls.deposit(s, (((i * 7) % 9) / 8 - 0.5) * this.width * 0.8, lost / n, 1.5);
    }
    if (!this.rough && this.condition < ROUGH_BELOW) {
      this.rough = true;
      return true;
    }
    return false;
  }

  /** Set the condition after grooming. Returns true if the run stopped being rough. */
  restore(condition: number): boolean {
    const before = this.condition;
    this.condition = Math.min(100, Math.max(this.condition, condition));
    // New snow fills the troughs: every bump shrinks in proportion.
    if (this.condition > before && before < 100) this.moguls.soften((100 - this.condition) / (100 - before));
    if (this.rough && this.condition > SMOOTH_ABOVE) {
      this.rough = false;
      return true;
    }
    return false;
  }

  /** Snow has fallen on the run: it lies over the corduroy and fills in the troughs between the bumps. */
  snowOn(cm: number) {
    this.dusting = Math.min(DUSTING_MAX, this.dusting + cm);
    this.moguls.soften(Math.exp(-cm * 0.035));
  }

  /** How far the corduroy is hidden under new snow, 0 (crisp) to 1 (gone). */
  get buried(): number {
    return Math.min(1, this.dusting / DUSTING_HIDES);
  }

  /** Interpolated centreline sample at distance s from the top. */
  at(s: number, out: RunSample): RunSample {
    const p = this.plan;
    const f = Math.min(p.n - 1.0001, Math.max(0, (s / p.length) * (p.n - 1)));
    const i = Math.floor(f), t = f - i;
    out.x = p.x[i] + (p.x[i + 1] - p.x[i]) * t;
    out.z = p.z[i] + (p.z[i + 1] - p.z[i]) * t;
    out.tx = p.tx[i] + (p.tx[i + 1] - p.tx[i]) * t;
    out.tz = p.tz[i] + (p.tz[i + 1] - p.tz[i]) * t;
    out.slope = p.slope[i] + (p.slope[i + 1] - p.slope[i]) * t;
    return out;
  }

  /** Closest point on the centreline to (x,z). */
  nearest(x: number, z: number): { s: number; dist: number } {
    const p = this.plan;
    let best = Infinity, bi = 0;
    for (let i = 0; i < p.n; i++) {
      const d = (p.x[i] - x) * (p.x[i] - x) + (p.z[i] - z) * (p.z[i] - z);
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    return { s: (bi / (p.n - 1)) * p.length, dist: Math.sqrt(best) };
  }

  toData(): RunData {
    return { id: this.id, name: this.name, pts: this.pts.map((p) => ({ x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 })), width: this.width, groom: this.groom, condition: Math.round(this.condition), park: this.park, lit: this.lit, madeSnow: Math.round(this.madeSnow), snowmaking: this.snowmaking, winch: this.winch, groomed: Math.round(this.groomed * 100) / 100, dusting: Math.round(this.dusting * 10) / 10, mogulDrift: Math.round(this.moguls.drift * 1000) / 1000, kind: this.kind, ...(this.shut ? { shut: true } : {}), ...(this.load > 0.5 ? { load: Math.round(this.load * 10) / 10 } : {}) };
  }
}

export interface Mogul {
  x: number;
  z: number;
  /** Heading straight down the run here: the bump's local +Z. */
  angle: number;
  /** How steeply the run falls away here, in radians: the bump tilts with the slope. */
  pitch: number;
  /** 0..1 */
  h: number;
  /** Half-length along the run and half-width across it, in world units. */
  halfL: number;
  halfW: number;
}

/** Every mogul on a run big enough to draw, placed in the world. */
export function mogulSpots(run: Run): Mogul[] {
  const out: Mogul[] = [];
  const p = run.plan;
  for (const b of run.moguls.bumps()) {
    const i = Math.min(p.n - 1, Math.max(0, Math.round((b.s / run.length) * (p.n - 1))));
    out.push({
      x: p.x[i] - p.tz[i] * b.off,
      z: p.z[i] + p.tx[i] * b.off,
      angle: Math.atan2(p.tx[i], p.tz[i]),
      pitch: Math.max(0, p.slope[i]) / DEG,
      h: b.h,
      halfL: b.halfL,
      halfW: b.halfW,
    });
  }
  return out;
}

export interface RunSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  slope: number;
}
export const newRunSample = (): RunSample => ({ x: 0, z: 0, tx: 0, tz: 1, slope: 0 });

export function runCost(plan: RunPlan, width: number, kind: RunKind = 'piste'): number {
  return Math.round((plan.length * 5 * (0.5 + width / RUN_DEFAULT_WIDTH / 2) * RUN_KINDS[kind].costScale) / 10) * 10;
}
