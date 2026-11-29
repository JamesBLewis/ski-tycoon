import type { Vec2 } from '../config';
import { DEG } from '../core/rng';
import type { Terrain } from '../world/terrain';
import { sampleSpline } from './runs';

/** The valley road every resort starts with, along the southern edge of the map. */
export const MAIN_ROAD: Vec2[] = [
  { x: -600, z: 566 }, { x: -300, z: 556 }, { x: -80, z: 546 }, { x: 60, z: 546 }, { x: 300, z: 560 }, { x: 600, z: 572 },
];
export const ROAD_WIDTH = 9;
/** Steepest pitch a road can climb, in degrees: anything more needs switchbacks. */
export const ROAD_MAX_GRADE = 10;
export const ROAD_COST_PER_UNIT = 20;
export const ROAD_MIN_LENGTH = 30;
/** A new road has to start this close to the existing network. */
export const ROAD_SNAP = 30;
/** A car park has to sit this close to a road. */
export const PARKING_REACH = 44;
/** Guests the shuttle buses can bring up the valley road each day without any parking. */
export const BUS_CAPACITY = 180;

const STEP = 6;

export interface RoadData {
  id: number;
  pts: Vec2[];
}

export interface RoadPlan {
  valid: boolean;
  reason: string;
  /** Index of the first sample that is too steep, or -1. */
  badFrom: number;
  samples: Vec2[];
  length: number;
  maxGrade: number;
  cost: number;
}

/** Closest point on a polyline. */
export function nearestOnPath(path: Vec2[], x: number, z: number): { dist: number; x: number; z: number } {
  let best = { dist: Infinity, x: path[0].x, z: path[0].z };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const px = a.x + dx * t, pz = a.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.dist) best = { dist: d, x: px, z: pz };
  }
  return best;
}

/** Closest point on any road of a network. */
export function nearestOnNetwork(network: Vec2[][], x: number, z: number): { dist: number; x: number; z: number } {
  let best = { dist: Infinity, x, z };
  for (const path of network) {
    const n = nearestOnPath(path, x, z);
    if (n.dist < best.dist) best = n;
  }
  return best;
}

/** Check a proposed road: it must branch off the network and never get too steep to drive. */
export function planRoad(pts: Vec2[], terrain: Terrain, network: Vec2[][]): RoadPlan {
  const samples = pts.length >= 2 ? sampleSpline(pts, STEP) : pts.slice();
  const plan: RoadPlan = { valid: false, reason: '', badFrom: -1, samples, length: 0, maxGrade: 0, cost: 0 };
  if (samples.length < 2) {
    plan.reason = 'Place at least two points';
    return plan;
  }
  let inBounds = true;
  const y = samples.map((p) => terrain.heightAt(p.x, p.z));
  for (let i = 0; i < samples.length; i++) {
    if (i > 0) plan.length += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
    if (!terrain.inBounds(samples[i].x, samples[i].z, 4)) inBounds = false;
    // Pitch over a car-and-a-bit, so one lumpy sample does not condemn the whole road.
    const j = Math.min(samples.length - 1, i + 3);
    if (j > i) {
      const run = Math.hypot(samples[j].x - samples[i].x, samples[j].z - samples[i].z) || 1;
      const grade = Math.atan2(Math.abs(y[j] - y[i]), run) * DEG;
      plan.maxGrade = Math.max(plan.maxGrade, grade);
      if (grade > ROAD_MAX_GRADE && plan.badFrom < 0) plan.badFrom = i;
    }
  }
  plan.cost = Math.round((plan.length * ROAD_COST_PER_UNIT) / 100) * 100;
  if (!inBounds) plan.reason = 'Too close to the edge of the map';
  else if (nearestOnNetwork(network, pts[0].x, pts[0].z).dist > ROAD_SNAP) plan.reason = 'Start from the valley road or another road';
  else if (plan.length < ROAD_MIN_LENGTH) plan.reason = 'Too short';
  else if (plan.badFrom >= 0) plan.reason = `Too steep to drive (${Math.round(plan.maxGrade)}°). Zig-zag across the slope`;
  else plan.valid = true;
  return plan;
}

export class Road {
  id: number;
  pts: Vec2[];
  samples: Vec2[];
  length = 0;

  constructor(data: RoadData) {
    this.id = data.id;
    this.pts = data.pts.map((p) => ({ ...p }));
    this.samples = sampleSpline(this.pts, STEP);
    for (let i = 1; i < this.samples.length; i++) this.length += Math.hypot(this.samples[i].x - this.samples[i - 1].x, this.samples[i].z - this.samples[i - 1].z);
  }

  get cost(): number {
    return Math.round((this.length * ROAD_COST_PER_UNIT) / 100) * 100;
  }

  toData(): RoadData {
    const r = (v: number) => Math.round(v * 10) / 10;
    return { id: this.id, pts: this.pts.map((p) => ({ x: r(p.x), z: r(p.z) })) };
  }
}
