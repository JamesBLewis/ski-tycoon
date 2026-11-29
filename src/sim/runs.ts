import { DEG } from '../core/rng';
import { slopeClass, type Vec2 } from '../config';
import type { Terrain } from '../world/terrain';

export const RUN_STEP = 3;
export const RUN_MIN_WIDTH = 16;
export const RUN_MAX_WIDTH = 46;
export const RUN_DEFAULT_WIDTH = 26;
const RUN_MIN_LENGTH = 50;
/** How far a run may climb back above its lowest point before it counts as "uphill". */
const UPHILL_TOLERANCE = 3;

export interface RunData {
  id: number;
  name: string;
  pts: Vec2[];
  width: number;
}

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
export function planRun(pts: Vec2[], width: number, terrain: Terrain): RunPlan {
  const samples = sampleSpline(pts);
  const n = samples.length;
  const plan: RunPlan = {
    valid: false, reason: '', badFrom: -1, n,
    x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
    tx: new Float32Array(n), tz: new Float32Array(n), slope: new Float32Array(n),
    length: 0, drop: 0, avgSlope: 0, maxSlope: 0, difficulty: 0,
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
  plan.difficulty = slopeClass(sorted[Math.floor((n - 1) * 0.8)]);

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
  else if (plan.drop < 6) plan.reason = 'Not enough vertical drop';
  else plan.valid = true;
  return plan;
}

/** A built ski run: a spline with a width, sampled over the terrain. */
export class Run {
  id: number;
  name: string;
  pts: Vec2[];
  width: number;
  plan!: RunPlan;
  /** Live count of skiers on the run, maintained by the skier system. */
  skiers = 0;
  visitsToday = 0;
  visitsTotal = 0;

  constructor(data: RunData, terrain: Terrain) {
    this.id = data.id;
    this.name = data.name;
    this.pts = data.pts.map((p) => ({ x: p.x, z: p.z }));
    this.width = data.width;
    this.rebuild(terrain);
  }

  rebuild(terrain: Terrain) {
    this.plan = planRun(this.pts, this.width, terrain);
  }

  get length() { return this.plan.length; }
  get difficulty() { return this.plan.difficulty; }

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
    return { id: this.id, name: this.name, pts: this.pts.map((p) => ({ x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 })), width: this.width };
  }
}

export interface RunSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  slope: number;
}
export const newRunSample = (): RunSample => ({ x: 0, z: 0, tx: 0, tz: 1, slope: 0 });

export function runCost(plan: RunPlan, width: number): number {
  return Math.round((plan.length * 5 * (0.5 + width / RUN_DEFAULT_WIDTH / 2)) / 10) * 10;
}
