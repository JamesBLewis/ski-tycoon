import type { Vec2 } from '../config';
import { fitDepth, fitWidth, LOT_KERB, lotToLocal, type LotSpec } from './lots';
import { ROAD_WIDTH } from './roads';

/**
 * Snapping, in the spirit of a city builder: nothing lives on a fixed world grid, but every
 * road and every structure carries its own grid. A building dropped near a road turns to face
 * it and lines up along it; one dropped near another building or car park squares up to it and
 * sits flush against it or on its grid. Rotating still works: it turns in quarter turns
 * relative to whatever it has snapped to.
 */

/** Grid pitch along roads and around structures, in world units (8 m). */
export const GRID = 4;
/** Gap left between two structures snapped side by side. */
export const SNAP_GAP = 2;
/** Gap between a road's kerb and the front of anything snapped to it. */
export const KERB_GAP = 2;
/** How far beyond its own footprint a structure looks for something to snap to. */
export const SNAP_REACH = 14;

/** A rectangle on the ground: centre, yaw (local +z is its front) and half sizes. */
export interface Box {
  x: number;
  z: number;
  rot: number;
  hw: number;
  hd: number;
}

/** A footprint relative to its owner's origin: width, depth and how far forward its centre sits. */
export interface Footprint {
  w: number;
  d: number;
  oz: number;
}

export interface Snapped {
  x: number;
  z: number;
  rot: number;
  /** What it snapped to, if anything. */
  to: 'road' | 'structure' | null;
}

export interface RoadHit {
  /** Closest point on the road centre line. */
  x: number;
  z: number;
  dist: number;
  /** Unit direction along the road there. */
  tx: number;
  tz: number;
  /** Which road, and how far along it. */
  path: Vec2[];
  s: number;
}

const QUARTER = Math.PI / 2;

/** Footprint box for something standing at (x, z) facing `rot`. */
export function footBox(fp: Footprint, x: number, z: number, rot: number): Box {
  return { x: x + Math.sin(rot) * fp.oz, z: z + Math.cos(rot) * fp.oz, rot, hw: fp.w / 2, hd: fp.d / 2 };
}

/** The origin that puts a footprint's centre at (x, z). */
function originOf(fp: Footprint, cx: number, cz: number, rot: number): Vec2 {
  return { x: cx - Math.sin(rot) * fp.oz, z: cz - Math.cos(rot) * fp.oz };
}

/** Half the box's extent along a unit direction. */
function reachAlong(b: { hw: number; hd: number; rot: number }, ux: number, uz: number): number {
  const c = Math.cos(b.rot), s = Math.sin(b.rot);
  return Math.abs(b.hw * (ux * c - uz * s)) + Math.abs(b.hd * (ux * s + uz * c));
}

/** Closest point on any road, with the road's direction there. */
export function nearestRoad(network: Vec2[][], x: number, z: number): RoadHit | null {
  let best: RoadHit | null = null;
  for (const path of network) {
    let acc = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (len * len)));
      const px = a.x + dx * t, pz = a.z + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (!best || d < best.dist) best = { x: px, z: pz, dist: d, tx: dx / len, tz: dz / len, path, s: acc + len * t };
      acc += len;
    }
  }
  return best;
}

/** The point and direction a given distance along a polyline. */
export function pointAlong(path: Vec2[], s: number): { x: number; z: number; tx: number; tz: number } {
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    if (s <= acc + len || i === path.length - 2) {
      const t = Math.max(0, Math.min(1, (s - acc) / len));
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, tx: (b.x - a.x) / len, tz: (b.z - a.z) / len };
    }
    acc += len;
  }
  const p = path[path.length - 1];
  return { x: p.x, z: p.z, tx: 1, tz: 0 };
}

/**
 * Snap a structure being placed. `rot` is the player's chosen rotation: free when nothing is
 * near, and taken as whole quarter turns relative to whatever it snaps to.
 */
export function snapStructure(fp: Footprint, x: number, z: number, rot: number, network: Vec2[][], others: Box[]): Snapped {
  const turns = Math.round(rot / QUARTER);
  const here = footBox(fp, x, z, rot);
  const size = Math.max(fp.w, fp.d) / 2;

  // Another structure close by?
  let near: Box | null = null, nd = Infinity;
  for (const o of others) {
    const p = lotToLocal({ x: o.x, z: o.z, rot: o.rot, w: 0, d: 0 }, here.x, here.z);
    const gap = Math.max(Math.abs(p.x) - o.hw, Math.abs(p.z) - o.hd, 0);
    if (gap < size + SNAP_REACH && gap < nd) {
      nd = gap;
      near = o;
    }
  }

  // A road close by?
  const road = nearestRoad(network, here.x, here.z);
  let roadGap = Infinity;
  if (road) {
    const nx = (here.x - road.x) / (road.dist || 1), nz = (here.z - road.z) / (road.dist || 1);
    roadGap = road.dist - ROAD_WIDTH / 2 - reachAlong(here, nx, nz);
  }

  if (road && roadGap < SNAP_REACH && roadGap <= nd) {
    // Face the road (or turn by quarters from facing it), stand back from the kerb, and line up
    // with the road's grid.
    let nx = -road.tz, nz = road.tx;
    if ((here.x - road.x) * nx + (here.z - road.z) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const face = Math.atan2(-nx, -nz) + turns * QUARTER;
    const s = Math.round(road.s / GRID) * GRID;
    const on = pointAlong(road.path, s);
    let px = -on.tz, pz = on.tx;
    if (px * nx + pz * nz < 0) {
      px = -px;
      pz = -pz;
    }
    const box = { hw: fp.w / 2, hd: fp.d / 2, rot: face };
    const back = ROAD_WIDTH / 2 + KERB_GAP + reachAlong(box, px, pz);
    const o = originOf(fp, on.x + px * back, on.z + pz * back, face);
    return { x: o.x, z: o.z, rot: face, to: 'road' };
  }

  if (near) {
    // Square up to the neighbour and sit on its grid, flush against it when close.
    const r = near.rot + turns * QUARTER;
    const odd = Math.abs(turns) % 2 === 1;
    const w2 = (odd ? fp.d : fp.w) / 2, d2 = (odd ? fp.w : fp.d) / 2;
    const box = footBox(fp, x, z, r);
    const frame = { x: near.x, z: near.z, rot: near.rot, w: 0, d: 0 };
    const p = lotToLocal(frame, box.x, box.z);
    const flushX = near.hw + w2 + SNAP_GAP, flushZ = near.hd + d2 + SNAP_GAP;
    const snapAxis = (v: number, flush: number, half: number, mine: number) => {
      if (Math.abs(Math.abs(v) - flush) < GRID * 1.5) return Math.sign(v || 1) * flush;
      // Otherwise line an edge up with the neighbour's edge when close, or fall on its grid.
      for (const edge of [-half + mine, half - mine]) if (Math.abs(v - edge) < GRID * 0.75) return edge;
      return Math.round(v / GRID) * GRID;
    };
    let lx = snapAxis(p.x, flushX, near.hw, w2), lz = snapAxis(p.z, flushZ, near.hd, d2);
    // Still overlapping? Push out the short way.
    if (Math.abs(lx) < flushX && Math.abs(lz) < flushZ) {
      if (flushX - Math.abs(lx) < flushZ - Math.abs(lz)) lx = Math.sign(lx || 1) * flushX;
      else lz = Math.sign(lz || 1) * flushZ;
    }
    const c = Math.cos(near.rot), s = Math.sin(near.rot);
    const cx = near.x + lx * c + lz * s, cz = near.z - lx * s + lz * c;
    const o = originOf(fp, cx, cz, r);
    return { x: o.x, z: o.z, rot: r, to: 'structure' };
  }

  return { x, z, rot, to: null };
}

/**
 * A car park laid out from a road. `a` is the first tap (beside the road) and `b` the far
 * corner; the front edge runs along the road at `a`, and the size rounds to whole bays and rows.
 * Returns null when `a` is not near a road.
 */
export function lotFromRoad(network: Vec2[][], a: Vec2, b: Vec2, reach = 60): LotSpec | null {
  const road = nearestRoad(network, a.x, a.z);
  if (!road || road.dist > reach) return null;
  // Line the corner up with the road's grid.
  const s = Math.round(road.s / GRID) * GRID;
  const on = pointAlong(road.path, s);
  let nx = -on.tz, nz = on.tx;
  if ((a.x - road.x) * nx + (a.z - road.z) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const front = ROAD_WIDTH / 2 + KERB_GAP - LOT_KERB;
  const corner = { x: on.x + nx * front, z: on.z + nz * front };
  return lotFromCorner(corner, on.tx, on.tz, nx, nz, b);
}

/** A lot with one front corner pinned, the front along (tx, tz) and the depth along (nx, nz), reaching for `b`. */
export function lotFromCorner(corner: Vec2, tx: number, tz: number, nx: number, nz: number, b: Vec2): LotSpec {
  const u = (b.x - corner.x) * tx + (b.z - corner.z) * tz;
  const v = (b.x - corner.x) * nx + (b.z - corner.z) * nz;
  const w = fitWidth(u), d = fitDepth(Math.max(0, v));
  const su = u < 0 ? -1 : 1;
  const x = corner.x + tx * su * (w / 2) + nx * (d / 2);
  const z = corner.z + tz * su * (w / 2) + nz * (d / 2);
  // The front (+z) faces back towards the road.
  return { x, z, rot: Math.atan2(-nx, -nz), w, d };
}

/** Resize an existing lot: the front corner furthest from `b` stays put, and the lot grows towards `b`. */
export function resizeLot(spec: LotSpec, b: Vec2): LotSpec {
  const ex = { x: Math.cos(spec.rot), z: -Math.sin(spec.rot) };
  const ez = { x: Math.sin(spec.rot), z: Math.cos(spec.rot) };
  const corners = [-1, 1].map((sx) => ({ x: spec.x + ex.x * sx * spec.w / 2 + ez.x * spec.d / 2, z: spec.z + ex.z * sx * spec.w / 2 + ez.z * spec.d / 2 }));
  const [c0, c1] = corners;
  const anchor = Math.hypot(c0.x - b.x, c0.z - b.z) > Math.hypot(c1.x - b.x, c1.z - b.z) ? c0 : c1;
  return lotFromCorner(anchor, ex.x, ex.z, -ez.x, -ez.z, b);
}
