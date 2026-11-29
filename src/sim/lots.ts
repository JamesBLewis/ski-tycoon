import type { Vec2 } from '../config';
import { DEG } from '../core/rng';
import type { Terrain } from '../world/terrain';

/**
 * Car parks are not buildings. A car park is a patch of ground that has been cleared and sealed
 * beside a road, and the bays, aisles and lanes are painted on to fit whatever size it is.
 *
 * Each lot has a local frame: +z points out of the front edge towards the road it hangs off,
 * x runs along that road. Cars come in through a driveway at the front-left, run up the left
 * lane, along an aisle to their bay, and leave along the same aisle to the right lane and out
 * through the front-right driveway: one way round, so nobody meets anybody head on.
 */

/** Painted bay: across, and nose to tail. */
export const BAY_W = 2.8;
export const BAY_D = 5.4;
/** Aisle between two rows of bays. */
export const AISLE = 6.4;
/** The in and out lanes down each end. */
export const SIDE_LANE = 6.4;
/** Kerb and verge round the edge. */
export const LOT_KERB = 1.5;
/** One double row: bays, aisle, bays. */
export const LOT_MODULE = BAY_D * 2 + AISLE;
export const LOT_MIN_W = 2 * (LOT_KERB + SIDE_LANE) + 3 * BAY_W;
export const LOT_MIN_D = 2 * LOT_KERB + AISLE + BAY_D;
export const LOT_MAX_W = 180;
export const LOT_MAX_D = 110;
/** Clearing and sealing the ground, per square unit, and the paint and lighting per bay. */
export const LOT_COST_PER_AREA = 2.4;
export const LOT_COST_PER_BAY = 210;
/** Ploughing and lighting, per game hour. */
export const LOT_UPKEEP_PER_BAY = 0.28;
/** How far the front edge's driveways may sit from the middle of the road. */
export const LOT_ROAD_REACH = 14;
/** Steepest a car park may sit on, in degrees. */
export const LOT_MAX_GRADE = 9;

/** Where a lot sits: the centre, which way the front faces, and how big it is. */
export interface LotSpec {
  x: number;
  z: number;
  rot: number;
  w: number;
  d: number;
}

export interface LotData extends LotSpec {
  id: number;
  name: string;
  open: boolean;
}

export interface LotBay {
  /** Local position of the bay centre. */
  x: number;
  z: number;
  /** Local heading of a car parked in it. */
  rot: number;
  /** Index into `aisles`. */
  aisle: number;
}

export interface LotLayout {
  bays: LotBay[];
  /** Local z of each aisle's centre line. */
  aisles: number[];
  /** Local x of the in lane (left) and the out lane (right). */
  inX: number;
  outX: number;
  /** Bays per row, and rows. */
  perRow: number;
  rows: number;
}

/** Round a width to whole bays, so the paint always fits. */
export function fitWidth(w: number): number {
  const n = Math.max(3, Math.round((Math.abs(w) - 2 * (LOT_KERB + SIDE_LANE)) / BAY_W));
  return 2 * (LOT_KERB + SIDE_LANE) + n * BAY_W;
}

/** Round a depth to whole rows: a double row is a bay, an aisle and a bay; a single row is an aisle and a bay. */
export function fitDepth(d: number): number {
  const half = AISLE + BAY_D;
  const usable = Math.max(half, Math.abs(d) - 2 * LOT_KERB);
  const options: number[] = [];
  for (let m = 0; m * LOT_MODULE <= LOT_MAX_D; m++) {
    if (m > 0) options.push(m * LOT_MODULE);
    options.push(m * LOT_MODULE + half);
  }
  let best = options[0];
  for (const o of options) if (Math.abs(o - usable) < Math.abs(best - usable)) best = o;
  return best + 2 * LOT_KERB;
}

/** Paint the bays: rows from the back to the front, an aisle between each pair. */
export function lotLayout(w: number, d: number): LotLayout {
  const inner = w - 2 * (LOT_KERB + SIDE_LANE);
  const perRow = Math.max(0, Math.floor(inner / BAY_W + 1e-6));
  const usable = d - 2 * LOT_KERB;
  const modules = Math.floor(usable / LOT_MODULE + 1e-6);
  const single = usable - modules * LOT_MODULE >= AISLE + BAY_D - 1e-6;
  const depth = modules * LOT_MODULE + (single ? AISLE + BAY_D : 0);
  const bays: LotBay[] = [];
  const aisles: number[] = [];
  let z = -depth / 2;
  const x0 = -(perRow * BAY_W) / 2;
  const row = (zc: number, rot: number, aisle: number) => {
    for (let i = 0; i < perRow; i++) bays.push({ x: x0 + (i + 0.5) * BAY_W, z: zc, rot, aisle });
  };
  for (let m = 0; m < modules; m++) {
    const a = aisles.length;
    aisles.push(z + BAY_D + AISLE / 2);
    row(z + BAY_D / 2, Math.PI, a);
    row(z + BAY_D + AISLE + BAY_D / 2, 0, a);
    z += LOT_MODULE;
  }
  if (single) {
    // A last single row along the front, served by its own aisle behind it.
    const a = aisles.length;
    aisles.push(z + AISLE / 2);
    row(z + AISLE + BAY_D / 2, 0, a);
  }
  const lane = w / 2 - LOT_KERB - SIDE_LANE / 2;
  return { bays, aisles, inX: -lane, outX: lane, perRow, rows: modules * 2 + (single ? 1 : 0) };
}

export function lotCost(w: number, d: number, bays: number): number {
  return Math.round((w * d * LOT_COST_PER_AREA + bays * LOT_COST_PER_BAY) / 100) * 100;
}

/** Local to world. */
export function lotToWorld(spec: LotSpec, lx: number, lz: number, out: Vec2 = { x: 0, z: 0 }): Vec2 {
  const c = Math.cos(spec.rot), s = Math.sin(spec.rot);
  out.x = spec.x + lx * c + lz * s;
  out.z = spec.z - lx * s + lz * c;
  return out;
}

/** World to local. */
export function lotToLocal(spec: LotSpec, x: number, z: number, out: Vec2 = { x: 0, z: 0 }): Vec2 {
  const c = Math.cos(spec.rot), s = Math.sin(spec.rot);
  const dx = x - spec.x, dz = z - spec.z;
  out.x = dx * c - dz * s;
  out.z = dx * s + dz * c;
  return out;
}

/** Is a world point inside the lot, grown by `pad`? */
export function insideLot(spec: LotSpec, x: number, z: number, pad = 0): boolean {
  const p = lotToLocal(spec, x, z);
  return Math.abs(p.x) <= spec.w / 2 + pad && Math.abs(p.z) <= spec.d / 2 + pad;
}

/** Steepest pitch across the lot, sampled every few units. */
export function lotGrade(spec: LotSpec, terrain: Terrain): number {
  const step = 6;
  const nx = Math.max(1, Math.ceil(spec.w / step)), nz = Math.max(1, Math.ceil(spec.d / step));
  const hs: number[] = [];
  const p = { x: 0, z: 0 };
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      lotToWorld(spec, -spec.w / 2 + (spec.w * i) / nx, -spec.d / 2 + (spec.d * j) / nz, p);
      hs.push(terrain.heightAt(p.x, p.z));
    }
  }
  let worst = 0;
  const dx = spec.w / nx, dz = spec.d / nz;
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const h = hs[j * (nx + 1) + i];
      if (i < nx) worst = Math.max(worst, Math.atan2(Math.abs(hs[j * (nx + 1) + i + 1] - h), dx));
      if (j < nz) worst = Math.max(worst, Math.atan2(Math.abs(hs[(j + 1) * (nx + 1) + i] - h), dz));
    }
  }
  return worst * DEG;
}

/** Do two rotated rectangles overlap (separating axis test)? Each is a centre, a yaw and half sizes. */
export function boxesOverlap(
  a: { x: number; z: number; rot: number; hw: number; hd: number },
  b: { x: number; z: number; rot: number; hw: number; hd: number },
  gap = 0,
): boolean {
  const axes = [a.rot, b.rot].flatMap((r) => [[Math.cos(r), -Math.sin(r)], [Math.sin(r), Math.cos(r)]]);
  const corners = (o: typeof a) => {
    const c = Math.cos(o.rot), s = Math.sin(o.rot);
    const hw = o.hw + gap / 2, hd = o.hd + gap / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [o.x + u * hw * c + v * hd * s, o.z - u * hw * s + v * hd * c]);
  };
  const ca = corners(a), cb = corners(b);
  for (const [ax, az] of axes) {
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (const [x, z] of ca) {
      const p = x * ax + z * az;
      amin = Math.min(amin, p);
      amax = Math.max(amax, p);
    }
    for (const [x, z] of cb) {
      const p = x * ax + z * az;
      bmin = Math.min(bmin, p);
      bmax = Math.max(bmax, p);
    }
    if (amax <= bmin || bmax <= amin) return false;
  }
  return true;
}

export class Lot {
  id: number;
  name: string;
  x: number;
  z: number;
  rot: number;
  w: number;
  d: number;
  open: boolean;
  layout!: LotLayout;
  /** Still has a road at both driveways. */
  connected = true;
  /** Road points the driveways join. */
  inAccess: Vec2 = { x: 0, z: 0 };
  outAccess: Vec2 = { x: 0, z: 0 };
  /** Bumped when it is resized, so views know to repaint it. */
  version = 0;

  constructor(data: LotData) {
    this.id = data.id;
    this.name = data.name;
    this.x = data.x;
    this.z = data.z;
    this.rot = data.rot;
    this.w = data.w;
    this.d = data.d;
    this.open = data.open;
    this.relayout();
  }

  relayout() {
    this.layout = lotLayout(this.w, this.d);
    this.version++;
  }

  get bays(): number { return this.layout.bays.length; }
  get cost(): number { return lotCost(this.w, this.d, this.bays); }
  get upkeep(): number { return 1 + this.bays * LOT_UPKEEP_PER_BAY; }

  /** Where the driveways meet the front edge. */
  entry(out: Vec2 = { x: 0, z: 0 }): Vec2 { return lotToWorld(this, this.layout.inX, this.d / 2, out); }
  exit(out: Vec2 = { x: 0, z: 0 }): Vec2 { return lotToWorld(this, this.layout.outX, this.d / 2, out); }

  bayPos(i: number, out: Vec2 = { x: 0, z: 0 }): Vec2 {
    const b = this.layout.bays[i];
    return lotToWorld(this, b.x, b.z, out);
  }

  /** Front driveway, up the in lane, along the aisle and into bay `i`. */
  pathIn(i: number): Vec2[] {
    const L = this.layout, b = L.bays[i], az = L.aisles[b.aisle];
    return [[L.inX, this.d / 2], [L.inX, az], [b.x, az], [b.x, b.z]].map(([x, z]) => lotToWorld(this, x, z));
  }

  /** Out of bay `i`, on along the aisle, down the out lane and through the front driveway. */
  pathOut(i: number): Vec2[] {
    const L = this.layout, b = L.bays[i], az = L.aisles[b.aisle];
    return [[b.x, b.z], [b.x, az], [L.outX, az], [L.outX, this.d / 2]].map(([x, z]) => lotToWorld(this, x, z));
  }

  toData(): LotData {
    const r = (v: number) => Math.round(v * 100) / 100;
    return { id: this.id, name: this.name, x: r(this.x), z: r(this.z), rot: r(this.rot), w: r(this.w), d: r(this.d), open: this.open };
  }
}
