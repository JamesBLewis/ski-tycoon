import * as THREE from 'three';
import { QUEUE_FENCED_LANES, QUEUE_LANE_GAP, QUEUE_ROW_GAP, QUEUE_ROWS, QUEUE_START, type Lift } from '../sim/lifts';
import { MeshBuilder } from './meshkit';

export const PAL = {
  snow: 0xf4f8ff,
  wood: 0x8c5b3e,
  woodDark: 0x63402c,
  woodLight: 0xb48153,
  stone: 0x8b929c,
  stoneDark: 0x69717d,
  steel: 0x5a6474,
  steelDark: 0x363d4a,
  concrete: 0xb9c0c9,
  door: 0x47301f,
  glassDark: 0x26303f,
  pine: 0x1f5a45,
  pineDark: 0x1f4439,
  larch: 0xd89c34,
  trunk: 0x5d4030,
  asphalt: 0x4f5764,
  skin: 0xe8b796,
  pants: 0x2c3442,
};

export interface Model {
  body: MeshBuilder;
  /** Windows, lamps and fires: drawn with a material that glows at night. */
  glow: MeshBuilder;
}
export const newModel = (): Model => ({ body: new MeshBuilder(), glow: new MeshBuilder() });

interface ChaletOpts {
  sx: number;
  sz: number;
  wallH: number;
  roofH: number;
  wall?: number;
  storeys?: number;
  chimney?: boolean;
}

/** A snowy gabled cabin. Local +Z is the front (door side). Floor at y = 0. */
export function chalet(m: Model, o: ChaletOpts) {
  const { body: b, glow: w } = m;
  const wall = o.wall ?? PAL.wood;
  const storeys = o.storeys ?? 1;
  b.box(0, -9, 0, o.sx + 0.8, 9.9, o.sz + 0.8, PAL.stone); // footing reaches down the slope
  b.box(0, 0.9, 0, o.sx, o.wallH, o.sz, wall);
  const eave = 0.9 + o.wallH;
  b.gable(0, eave - 0.1, 0, o.sx + 2.6, o.roofH, o.sz + 2.2, PAL.snow, PAL.woodDark);
  b.box(0, eave - 0.45, 0, o.sx + 2.2, 0.4, o.sz + 1.8, PAL.woodDark);
  if (o.chimney !== false) b.box(o.sx * 0.26, eave + o.roofH * 0.25, -o.sz * 0.18, 1.5, o.roofH * 0.95, 1.5, PAL.stoneDark, PAL.snow);
  b.box(0, 0.9, o.sz / 2 + 0.08, 1.9, 3.1, 0.2, PAL.door);
  const floorH = o.wallH / storeys;
  for (let s = 0; s < storeys; s++) {
    const y = 0.9 + s * floorH + floorH * 0.42;
    const n = Math.max(1, Math.floor(o.sx / 4.2));
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * o.sx;
      if (s === 0 && Math.abs(x) < 1.8) continue;
      w.box(x, y, o.sz / 2 + 0.08, 1.5, 1.6, 0.16, 0xffffff);
      w.box(x, y, -o.sz / 2 - 0.08, 1.5, 1.6, 0.16, 0xffffff);
    }
    const nz = Math.max(1, Math.floor(o.sz / 4.5));
    for (let i = 0; i < nz; i++) {
      const z = ((i + 0.5) / nz - 0.5) * o.sz;
      w.box(o.sx / 2 + 0.08, y, z, 0.16, 1.6, 1.5, 0xffffff);
      w.box(-o.sx / 2 - 0.08, y, z, 0.16, 1.6, 1.5, 0xffffff);
    }
  }
}

function lamp(m: Model, x: number, z: number) {
  m.body.cyl(x, -2, z, 0.16, 6.6, 5, PAL.steelDark);
  m.body.box(x, 4.9, z, 0.9, 0.18, 0.9, PAL.steelDark, PAL.snow);
  m.glow.box(x, 4.2, z, 0.6, 0.7, 0.6, 0xffffff);
}

function firePit(m: Model, x: number, z: number) {
  m.body.cyl(x, -1, z, 1.9, 1.6, 8, PAL.stoneDark, 1.7, PAL.stone);
  m.glow.cyl(x, 0.5, z, 0.9, 2.2, 5, 0xffffff, 0);
}

function fence(b: MeshBuilder, x0: number, z0: number, x1: number, z1: number) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 3.5));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n;
    b.box(x, -1, z, 0.3, 2.4, 0.3, PAL.woodDark, PAL.snow);
  }
  b.beam([x0, 1, z0], [x1, 1, z1], 0.22, PAL.wood);
  b.beam([x0, 0.45, z0], [x1, 0.45, z1], 0.2, PAL.wood);
}

export function buildingModel(type: string, accent = 0xd94a3d): Model {
  const m = newModel();
  const { body: b, glow: w } = m;
  if (type === 'lodge') {
    b.at(0, 0, -2);
    chalet(m, { sx: 24, sz: 13, wallH: 8.5, roofH: 6.5, storeys: 2 });
    b.at(-9.5, 0, 5, Math.PI / 2);
    chalet(m, { sx: 11, sz: 9, wallH: 5, roofH: 4, chimney: false });
    b.at(0, 0, 0);
    // Sun deck with a railing and a couple of tables.
    b.box(3.5, -8, 8.5, 17, 9, 7.5, PAL.woodLight);
    fence(b, -5, 12, 12, 12);
    fence(b, 12, 12, 12, 5);
    for (const [tx, tz] of [[1, 8.5], [7, 8.5]]) {
      b.box(tx, 1, tz, 2.6, 1.1, 1.4, PAL.wood, PAL.snow);
      b.box(tx, 1, tz - 1.4, 2.6, 0.6, 0.5, PAL.woodDark);
      b.box(tx, 1, tz + 1.4, 2.6, 0.6, 0.5, PAL.woodDark);
    }
    // Banner over the door.
    b.box(0, 4.6, 4.75, 5.5, 1.3, 0.25, accent);
  } else if (type === 'hut') {
    chalet(m, { sx: 8, sz: 6.5, wallH: 4, roofH: 3, chimney: true });
    // Striped serving awning.
    for (let i = 0; i < 4; i++) b.box(-3 + i * 2, 3.6, 4.3, 2, 0.25, 2.2, i % 2 ? PAL.snow : accent);
    b.box(0, 1.9, 3.5, 6, 0.3, 0.9, PAL.woodLight);
    w.box(0, 2.9, 3.3, 5, 1.3, 0.16, 0xffffff);
    b.cyl(5.6, -2, 2.5, 0.18, 5.6, 5, PAL.woodDark);
    b.box(5.6, 2.6, 2.5, 0.25, 1.1, 2.2, accent);
  } else {
    // Lookout deck on stilts.
    for (const [px, pz] of [[-3.6, -3.6], [3.6, -3.6], [-3.6, 3.6], [3.6, 3.6]]) b.cyl(px, -9, pz, 0.35, 12.4, 5, PAL.woodDark);
    b.box(0, 3.3, 0, 9, 0.5, 9, PAL.woodLight);
    fence(b.at(0, 3.8, 0), -4.3, -4.3, 4.3, -4.3);
    fence(b, -4.3, -4.3, -4.3, 4.3);
    fence(b, 4.3, -4.3, 4.3, 4.3);
    fence(b, -4.3, 4.3, -1.2, 4.3);
    b.at(0, 0, 0);
    for (let i = 0; i < 6; i++) b.box(1.6, -8 + i * 0.6, 5 + (5 - i) * 0.9, 2.4, 8.5, 0.9, PAL.wood);
    b.cyl(-3.2, 3.8, -3.2, 0.14, 6.5, 5, PAL.steelDark);
    b.box(-2.1, 9, -3.2, 2.2, 1.3, 0.12, accent);
    b.cyl(2.6, 3.8, -3, 0.2, 1.5, 5, PAL.steelDark);
    b.box(2.6, 5.3, -3, 0.5, 0.5, 1.1, PAL.steelDark);
  }
  return m;
}

/** The pre-built village: welcome centre, cottages, lamps, a fire pit and a shuttle stop. */
export function villageModel(place: (x: number, z: number) => number, cx: number, cz: number): Model {
  const m = newModel();
  const { body: b } = m;
  const put = (dx: number, dz: number, rot: number) => {
    const y = place(cx + dx, cz + dz);
    m.body.at(cx + dx, y, cz + dz, rot);
    m.glow.at(cx + dx, y, cz + dz, rot);
  };
  // Welcome centre faces the slopes (north = -Z).
  put(34, 52, Math.PI);
  chalet(m, { sx: 22, sz: 12, wallH: 8, roofH: 6, storeys: 2 });
  b.box(0, 4.4, -6.3, 7, 1.4, 0.25, 0xd94a3d);
  b.cyl(-9.5, 0.9, 0, 0.2, 17, 5, PAL.steelDark);
  b.box(-8, 15.6, 0, 3, 1.8, 0.12, 0xd94a3d);

  const cottages: [number, number, number, number][] = [
    [-52, 58, 2.6, 0x8c5b3e], [-70, 34, 2.1, 0x5c7d99], [-36, 78, 3.0, 0x9a4a3f], [66, 30, -2.2, 0xa9803a],
    [62, 70, -2.8, 0x8c5b3e], [-78, 66, 2.4, 0x6f8f6a], [8, 92, 3.14, 0x5c7d99],
  ];
  for (const [dx, dz, rot, col] of cottages) {
    put(dx, dz, rot);
    chalet(m, { sx: 10 + (Math.abs(dx) % 4), sz: 8, wallH: 4.6, roofH: 3.8, wall: col });
  }
  for (const [dx, dz] of [[-18, 30], [18, 30], [-30, 8], [30, 8], [0, 52], [-20, 62], [50, 52], [-48, 40]]) {
    put(dx, dz, 0);
    lamp(m, 0, 0);
  }
  put(-6, 34, 0);
  firePit(m, 0, 0);
  for (const a of [0.4, 1.9, 3.5, 5.0]) b.box(Math.cos(a) * 5, -1, Math.sin(a) * 5, 2.6, 1.8, 0.9, PAL.wood, PAL.snow);

  // Shuttle stop and a few parked cars on the road in.
  put(34, 96, Math.PI / 2);
  b.box(0, 0.6, 0, 3.6, 3.4, 10, 0xf2c94c, PAL.snow);
  b.box(0, 2.2, 0, 3.7, 1.1, 8.6, PAL.glassDark);
  for (const z of [-3.2, 3.2]) b.box(0, 0, z, 3.9, 1.2, 1.6, PAL.steelDark);
  const cars: [number, number, number][] = [[-22, 104, 0xd94a3d], [-12, 104, 0x3d7dd9], [-2, 104, 0xe9edf2], [-32, 104, 0x3fb68b], [-42, 104, 0xf2a03d], [-52, 104, 0x5a6474]];
  for (const [dx, dz, col] of cars) {
    put(dx, dz, 0);
    b.box(0, 0.5, 0, 3, 1.5, 6, col);
    b.box(0, 2, -0.3, 2.7, 1.2, 3.2, PAL.glassDark, PAL.snow);
  }
  put(0, 0, 0);
  return m;
}

// ---------------------------------------------------------------- lifts

const yawOf = (l: Lift) => Math.atan2(l.dirX, l.dirZ);

function station(m: Model, lift: Lift, top: boolean) {
  const { body: b, glow: w } = m;
  const s = lift.plan.supports;
  const sup = top ? s[s.length - 1] : s[0];
  const h = sup.top - sup.ground;
  const g = lift.gauge;
  const key = lift.type.key;
  // Local +Z points out of the back of the station (away from the line).
  const rot = yawOf(lift) + (top ? 0 : Math.PI);
  b.at(sup.x, sup.ground, sup.z, rot);
  w.at(sup.x, sup.ground, sup.z, rot);
  const wide = g + (key === 'gondola' ? 9 : 5.5);
  const long = key === 'gondola' ? 20 : key === 'tbar' ? 7 : 13;
  b.box(0, -10, long * 0.18, wide + 1, 10.4, long + 2, PAL.concrete, PAL.snow);
  if (key === 'gondola') {
    for (const sx of [-1, 1]) {
      b.box(sx * (wide / 2 - 0.5), 0.4, long * 0.18, 1, h + 2, long, 0xdfe5ec);
      for (let i = 0; i < 4; i++) w.box(sx * (wide / 2 + 0.05), h * 0.45, long * 0.18 - long / 2 + 2.5 + i * 4.6, 0.14, h * 0.45, 2.6, 0xffffff);
    }
    b.box(0, 0.4, long * 0.68 - 0.4, wide, h + 2, 1, 0xdfe5ec);
    b.box(0, h + 2.3, long * 0.18, wide + 2, 1.6, long + 2.5, lift.color, PAL.snow);
    b.box(0, h + 1.9, long * 0.18, wide + 1, 0.5, long + 1.5, PAL.steelDark);
  } else if (key === 'tbar') {
    b.cyl(0, 0, 1.5, 0.45, h + 0.6, 6, PAL.steel);
    b.box(0, h + 0.5, 1.2, g + 2.4, 0.5, 4.6, lift.color, PAL.snow);
    b.box(-(g / 2 + 2.6), 0.4, 0.5, 2.8, 2.9, 2.8, PAL.wood, PAL.snow);
    w.box(-(g / 2 + 2.6), 1.9, -0.95, 1.4, 1, 0.14, 0xffffff);
  } else {
    b.cyl(0, 0, 3.4, 0.85, h + 0.8, 6, PAL.steel);
    b.cyl(0, 0, -3.2, 0.5, h + 0.8, 6, PAL.steel);
    b.box(0, h + 0.7, 1.2, g + 4.6, 1.5, long - 1, lift.color, PAL.snow);
    b.box(0, h + 0.35, 1.2, g + 3.8, 0.4, long - 2, PAL.steelDark);
    b.box(-(g / 2 + 3.4), 0.4, 1, 3.4, 3.3, 3.4, PAL.wood, PAL.snow);
    w.box(-(g / 2 + 3.4), 2.1, -0.75, 1.8, 1.2, 0.14, 0xffffff);
  }
  b.disc(0, h, 2.2, g / 2, 0.35, 10, PAL.steelDark);
}

/** Rope-and-post fences marking the switchback lanes of the lift queue. */
function queueFences(b: MeshBuilder, lift: Lift, height: (x: number, z: number) => number) {
  b.at(0, 0, 0);
  const sideX = -lift.dirZ, sideZ = lift.dirX;
  const near = QUEUE_START - 1.6, far = QUEUE_START + (QUEUE_ROWS - 1) * QUEUE_ROW_GAP + 1.6;
  const at = (back: number, side: number): [number, number, number] => {
    const x = lift.a.x - lift.dirX * back + sideX * side, z = lift.a.z - lift.dirZ * back + sideZ * side;
    return [x, height(x, z), z];
  };
  // One fence either side of each lane; alternate ends are left open so the line can turn.
  for (let k = 0; k <= QUEUE_FENCED_LANES; k++) {
    const side = lift.gauge * 0.5 + QUEUE_LANE_GAP * 0.5 - k * QUEUE_LANE_GAP;
    const inner = k > 0 && k < QUEUE_FENCED_LANES;
    const from = inner && k % 2 === 0 ? near + 3.4 : near;
    const to = inner && k % 2 === 1 ? far - 3.4 : far;
    const posts = Math.max(2, Math.round((to - from) / 4.2));
    let prev: [number, number, number] | null = null;
    for (let i = 0; i <= posts; i++) {
      const p = at(from + ((to - from) * i) / posts, side);
      b.box(p[0], p[1] - 1, p[2], 0.26, 2.5, 0.26, PAL.woodDark, 0xf2a03d);
      if (prev) b.beam([prev[0], prev[1] + 1.25, prev[2]], [p[0], p[1] + 1.25, p[2]], 0.12, 0xf2a03d);
      prev = p;
    }
  }
}

/** Towers, stations, queue fences and cables for one lift, in world coordinates. */
export function liftStructure(lift: Lift, height: (x: number, z: number) => number): Model {
  const m = newModel();
  const b = m.body;
  const s = lift.plan.supports;
  const g = lift.gauge;
  const heavy = lift.type.key === 'gondola';
  const yaw = yawOf(lift);
  station(m, lift, false);
  station(m, lift, true);
  for (let i = 1; i < s.length - 1; i++) {
    const t = s[i];
    const h = t.top - t.ground;
    b.at(t.x, t.ground, t.z, yaw);
    const r = (heavy ? 0.85 : lift.type.surface ? 0.32 : 0.55) * (h > 24 ? 1.35 : 1);
    b.cyl(0, -6, 0, r * 1.25, h + 6.3, 6, PAL.steel, r * 0.8);
    b.box(0, h - 0.1, 0, g + 1.8, 0.5, 0.75, PAL.steelDark);
    for (const sx of [-1, 1]) b.box((sx * g) / 2, h - 0.45, 0, 0.4, 0.35, heavy ? 4 : 2.6, PAL.steelDark);
    b.box(0, h + 0.4, 0, 1, 0.5, 1, lift.color, PAL.snow);
  }
  queueFences(b, lift, height);
  b.at(0, 0, 0);
  const sideX = -lift.dirZ, sideZ = lift.dirX;
  for (let i = 0; i < s.length - 1; i++) {
    for (const sgn of [-1, 1]) {
      const ox = sideX * sgn * g * 0.5, oz = sideZ * sgn * g * 0.5;
      b.beam([s[i].x + ox, s[i].top, s[i].z + oz], [s[i + 1].x + ox, s[i + 1].top, s[i + 1].z + oz], heavy ? 0.3 : 0.22, PAL.steelDark);
    }
  }
  return m;
}

/** One chair, cabin or T-bar. Origin is the grip on the cable; +Z is the direction of travel. */
export function carrierGeometry(lift: Lift): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const hang = lift.type.hang;
  const key = lift.type.key;
  if (key === 'gondola') {
    b.beam([0, 0, 0], [0, -hang + 2.9, 0], 0.3, PAL.steelDark);
    b.box(0, -hang - 0.9, 0, 3.3, 3.6, 3.7, lift.color);
    b.box(0, -hang + 0.5, 0, 3.4, 1.5, 3.8, PAL.glassDark);
    b.box(0, -hang + 2.7, 0, 2.9, 0.3, 3.3, PAL.snow);
  } else if (key === 'tbar') {
    b.beam([0, 0, 0], [0, -hang + 1.5, 0], 0.16, PAL.steelDark);
    b.box(0, -hang + 1.35, 0, 2.7, 0.2, 0.2, lift.color);
  } else {
    const width = lift.type.seats * 1.15 + 0.4;
    b.beam([0, 0, 0], [0, -hang + 2.9, 0], 0.2, PAL.steelDark);
    b.box(0, -hang + 2.8, -0.2, width, 0.18, 0.18, PAL.steelDark);
    for (const sx of [-1, 1]) b.beam([(sx * width) / 2, -hang + 2.8, -0.2], [(sx * width) / 2, -hang + 0.4, -0.5], 0.16, PAL.steelDark);
    b.box(0, -hang + 0.3, 0, width, 0.22, 1.2, lift.color);
    b.box(0, -hang + 0.5, -0.6, width, 1.3, 0.2, lift.color);
  }
  return b.build();
}

// ---------------------------------------------------------------- nature and people

export function treeGeometry(golden: boolean): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const base = golden ? PAL.larch : PAL.pine;
  const tip = golden ? 0xfff1cf : PAL.snow;
  b.cyl(0, -2, 0, 0.55, 4.5, 5, PAL.trunk, 0.4, PAL.trunk, false);
  b.cyl(0, 1.6, 0, 3.5, 5, 6, base, 0, tip, false);
  b.cyl(0, 4.4, 0, 2.8, 4.6, 6, base, 0, tip, false);
  b.cyl(0, 7.2, 0, 2.0, 4.4, 6, base, 0, tip, false);
  return b.build();
}

/** Guests are drawn as four instanced parts so jackets and hats can be tinted per person. */
export function skierParts(): Record<'jacket' | 'hat' | 'skis' | 'board' | 'skisCarried' | 'boardCarried', THREE.BufferGeometry> {
  const white = 0xffffff;
  const jacket = new MeshBuilder();
  jacket.box(0, 1.3, 0, 1.25, 1.5, 0.85, white);
  jacket.box(-0.82, 1.5, 0.12, 0.38, 1.15, 0.45, white);
  jacket.box(0.82, 1.5, 0.12, 0.38, 1.15, 0.45, white);
  const hat = new MeshBuilder();
  hat.box(0, 3.25, 0, 0.82, 0.42, 0.82, white);
  hat.box(0, 3.67, 0, 0.3, 0.28, 0.3, white);
  const body = (b: MeshBuilder) => {
    b.box(-0.3, 0.12, 0, 0.45, 1.2, 0.55, PAL.pants);
    b.box(0.3, 0.12, 0, 0.45, 1.2, 0.55, PAL.pants);
    b.box(0, 2.8, 0, 0.72, 0.5, 0.7, PAL.skin);
    b.box(0, 2.92, 0.3, 0.74, 0.24, 0.16, PAL.glassDark);
  };
  const skis = new MeshBuilder();
  body(skis);
  skis.box(-0.32, 0, 0.25, 0.26, 0.1, 3.5, 0x39414f);
  skis.box(0.32, 0, 0.25, 0.26, 0.1, 3.5, 0x39414f);
  skis.beam([-0.95, 1.9, 0.3], [-1.05, 0.1, -0.5], 0.08, PAL.steelDark);
  skis.beam([0.95, 1.9, 0.3], [1.05, 0.1, -0.5], 0.08, PAL.steelDark);
  const board = new MeshBuilder();
  body(board);
  // The body is turned sideways for boarders, so the board runs along local X.
  board.box(0, 0, 0, 3.3, 0.12, 0.8, 0x3a3f8f);
  // On foot: skis over the shoulder, or the board under one arm.
  const skisCarried = new MeshBuilder();
  body(skisCarried);
  skisCarried.beam([0.78, 0.9, -0.9], [0.62, 4.4, 0.75], 0.24, 0x39414f);
  skisCarried.beam([0.98, 0.9, -0.9], [0.82, 4.4, 0.75], 0.24, 0x39414f);
  const boardCarried = new MeshBuilder();
  body(boardCarried);
  boardCarried.box(1.12, 0.7, 0, 0.16, 2.9, 0.85, 0x3a3f8f);
  return { jacket: jacket.build(), hat: hat.build(), skis: skis.build(), board: board.build(), skisCarried: skisCarried.build(), boardCarried: boardCarried.build() };
}

/** A snowcat (piste groomer). Origin on the snow under its centre; +Z is forwards. */
export function snowcatModel(): Model {
  const m = newModel();
  const { body: b, glow: w } = m;
  const red = 0xd94a3d;
  for (const sx of [-1, 1]) {
    b.box(sx * 2.1, 0, 0, 1.3, 1.5, 8.4, PAL.steelDark);
    b.box(sx * 2.1, 1.5, 0, 1.5, 0.25, 8.0, PAL.snow);
  }
  b.box(0, 0.9, 0.2, 3.4, 1.5, 7.2, red);
  b.box(0, 2.4, 1.1, 3.2, 2.1, 3.2, red, PAL.snow);
  b.box(0, 2.9, 1.2, 3.3, 1.2, 3.3, PAL.glassDark);
  b.box(0, 4.5, 1.1, 3.4, 0.2, 3.4, PAL.snow);
  // Front blade and rear tiller.
  b.box(0, 0.1, 5.2, 6.4, 1.7, 0.5, 0xf2c94c);
  b.beam([-1.2, 1.2, 4.2], [-1.2, 0.9, 5.1], 0.3, PAL.steelDark);
  b.beam([1.2, 1.2, 4.2], [1.2, 0.9, 5.1], 0.3, PAL.steelDark);
  b.box(0, 0.1, -5.3, 6.2, 0.7, 1.5, PAL.steel);
  b.box(0, 0.05, -6.4, 6.4, 0.25, 1.2, 0xf2c94c);
  // Work lights.
  for (const sx of [-1, 1]) w.box(sx * 1.1, 4.7, 2.5, 0.6, 0.45, 0.4, 0xffffff);
  w.box(0, 4.75, 0.2, 0.5, 0.5, 0.5, 0xffffff);
  return m;
}

export function markerGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.cyl(0, -1, 0, 0.16, 3.6, 4, 0xffffff, 0.16, 0xffffff, false);
  b.disc(0, 2.8, 0, 0.55, 0.3, 6, 0xffffff);
  return b.build();
}
