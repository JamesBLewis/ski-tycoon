import { lotToWorld, type Lot } from '../sim/lots';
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
  /** A second model to add alongside (built with its own placement). */
  extra?: Model;
}
/** Where the snowcat shed stands, relative to the village centre. */
export const DEPOT_OFFSET = { x: 92, z: 86 };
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
  } else if (type === 'toilet') {
    // A neat little block: two doors, two signs, a frosted window strip and a vent stack.
    chalet(m, { sx: 9, sz: 6, wallH: 3.8, roofH: 2.2, chimney: false, wall: 0xdfe5ec });
    for (const [sx, col] of [[-2.3, 0x3d7dd9], [2.3, 0xe06c9f]] as [number, number][]) {
      b.box(sx, 0.9, 3.05, 1.6, 2.7, 0.16, PAL.woodDark);
      b.box(sx, 3.75, 3.1, 1.1, 0.9, 0.12, col);
      b.box(sx + 0.55, 2.1, 3.16, 0.16, 0.16, 0.1, 0xf2c94c);
    }
    w.box(0, 3.6, -3.06, 6.5, 0.6, 0.12, 0xffffff);
    b.cyl(3.4, 4.6, -1.5, 0.22, 2.6, 6, PAL.steel);
    b.box(0, -6, 5, 8, 6.4, 3.4, PAL.concrete, PAL.snow);
    b.cyl(-5.4, -2, 3.6, 0.16, 6.4, 5, PAL.steelDark);
    b.box(-5.4, 3.3, 3.6, 0.2, 1.2, 1.6, accent);
  } else if (type === 'kiosk') {
    // A ticket booth: two lit windows under an awning, rope lanes out front, a tall sign.
    chalet(m, { sx: 8, sz: 5, wallH: 3.6, roofH: 2.2, chimney: false });
    for (const sx of [-2, 2]) w.box(sx, 1.7, 2.6, 2.2, 1.5, 0.16, 0xffffff);
    b.box(0, 1.5, 2.9, 7, 0.25, 0.7, PAL.woodLight);
    for (let i = 0; i < 4; i++) b.box(-3 + i * 2, 3.7, 3.7, 2, 0.22, 2.2, i % 2 ? PAL.snow : accent);
    for (const sx of [-3.6, -1.2, 1.2, 3.6]) {
      for (const sz of [5, 8, 11]) b.box(sx, -1, sz, 0.2, 2.3, 0.2, PAL.steelDark, accent);
      b.beam([sx, 1.15, 5], [sx, 1.15, 11], 0.1, accent);
    }
    b.cyl(5.4, -2, 1.5, 0.2, 9, 5, PAL.steelDark);
    b.box(5.4, 5.6, 1.5, 0.3, 1.6, 3.2, accent);
    w.box(5.58, 6, 1.5, 0.1, 0.8, 2.4, 0xffffff);
  } else if (type === 'staffbase') {
    // Bunkhouse with a snowmobile garage: roller doors, a fuel tank, a radio mast.
    chalet(m, { sx: 16, sz: 10, wallH: 5.2, roofH: 4, chimney: true, wall: 0x6b7482 });
    for (const sx of [-4.6, 0, 4.6]) {
      b.box(sx, 0.9, 5.05, 3.6, 3.4, 0.2, 0xcfd6e0);
      for (let k = 0; k < 4; k++) b.box(sx, 1.2 + k * 0.8, 5.18, 3.6, 0.08, 0.06, 0x8a93a0);
    }
    b.box(0, 4.5, 5.1, 14, 0.5, 0.3, accent);
    b.box(-10.5, -4, -2, 3.2, 5.2, 5.6, PAL.concrete, PAL.snow);
    b.cyl(-10.5, 1.2, -2, 1.3, 3.4, 8, 0xdfe5ec, 1.3, PAL.snow);
    b.cyl(7, 6, -3.5, 0.14, 9, 5, PAL.steelDark);
    for (const y of [10, 12.5]) b.box(7, y, -3.5, 1.6, 0.12, 0.12, PAL.steelDark);
    w.box(7, 15, -3.5, 0.3, 0.3, 0.3, 0xffffff);
    b.box(0, -8, 9.5, 17, 8.3, 8, 0xdfe6f0);
  } else if (type === 'cafe') {
    chalet(m, { sx: 9, sz: 7, wallH: 3.8, roofH: 2.6, chimney: false });
    // A glazed front, a terrace and a pair of parasols.
    w.box(0, 1.3, 3.6, 6.4, 1.9, 0.16, 0xffffff);
    b.box(0, -6, 6.6, 11, 6.4, 6, PAL.woodLight);
    fence(b, -5.4, 9.5, 5.4, 9.5);
    for (const tx of [-3, 3]) {
      b.cyl(tx, 0.4, 6.8, 0.1, 3.4, 5, PAL.steelDark);
      b.cyl(tx, 3.4, 6.8, 2, 0.9, 6, accent, 0.1, PAL.snow);
      b.cyl(tx, 0.4, 6.8, 0.75, 1, 6, PAL.wood, 0.75, PAL.woodLight);
    }
    b.box(0, 3.9, 3.75, 4.4, 1, 0.22, accent);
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

/** Street furniture for a car park, in world space: lamps down the back and the lanes, and a pay machine by the way in. */
export function lotProps(lot: Lot, place: (x: number, z: number) => number, accent = 0x3d7dd9): Model {
  const m = newModel();
  const put = (lx: number, lz: number, rot = 0) => {
    const p = lotToWorld(lot, lx, lz);
    const y = place(p.x, p.z);
    m.body.at(p.x, y, p.z, lot.rot + rot);
    m.glow.at(p.x, y, p.z, lot.rot + rot);
  };
  const L = lot.layout;
  const back = -lot.d / 2 + 0.8, front = lot.d / 2 - 0.8;
  // Lamps along the back kerb, and down the outside of each lane.
  const n = Math.max(1, Math.round(lot.w / 26));
  for (let i = 0; i <= n; i++) {
    put(-lot.w / 2 + 0.8 + ((lot.w - 1.6) * i) / n, back);
    lamp(m, 0, 0);
  }
  for (const x of [-lot.w / 2 + 0.8, lot.w / 2 - 0.8]) {
    for (let z = back + 24; z < front - 8; z += 24) {
      put(x, z);
      lamp(m, 0, 0);
    }
  }
  // Pay machine and sign at the way in.
  put(L.inX - 4.4, front - 6, Math.PI / 2);
  m.body.box(0, -1, 0, 1.1, 2.9, 0.8, accent, PAL.snow);
  m.glow.box(0, 1.2, 0.42, 0.7, 0.5, 0.06, 0xffffff);
  put(L.inX - 4.4, front - 2);
  m.body.cyl(0, -1, 0, 0.12, 4.6, 5, PAL.steelDark);
  m.body.box(0, 3.4, 0, 1.4, 1.4, 0.14, accent);
  m.glow.box(0, 3.4, 0.08, 0.6, 0.8, 0.04, 0xffffff);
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

  // Shuttle stop: a shelter and a sign beside the bay where the buses pull in.
  put(42, 92, Math.PI / 2);
  for (const z of [-3, 3]) b.cyl(0, 0, z, 0.16, 3.6, 5, PAL.steelDark);
  b.box(0.6, 3.5, 0, 2.6, 0.24, 7.4, 0x3d7dd9, PAL.snow);
  b.box(1.5, 0.3, 0, 0.14, 3.2, 7, PAL.glassDark);
  b.box(0.7, 0.9, 0, 1, 0.2, 5.6, PAL.woodLight);
  b.cyl(-1.2, 0, 5.2, 0.12, 5, 5, PAL.steelDark);
  b.box(-1.2, 4.2, 5.2, 0.14, 1.4, 1.4, 0x3d7dd9);
  // Snowcat shed, doors facing the slopes.
  const shed = shedModel();
  const sy = place(cx + DEPOT_OFFSET.x, cz + DEPOT_OFFSET.z + 4);
  shed.body.at(cx + DEPOT_OFFSET.x, sy, cz + DEPOT_OFFSET.z + 4, Math.PI);
  shed.glow.at(cx + DEPOT_OFFSET.x, sy, cz + DEPOT_OFFSET.z + 4, Math.PI);
  m.extra = shed;
  put(0, 0, 0);
  return m;
}

// ---------------------------------------------------------------- wildlife (origin on the snow, +Z forward)

export function wombatGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const fur = 0x6f5a48, dark = 0x4a3b30;
  b.box(0, 0.3, -0.1, 1.5, 1.05, 2.3, fur, 0x7d6753);
  b.box(0, 0.45, 1.25, 1.15, 0.85, 0.75, fur, 0x7d6753);
  b.box(0, 0.62, 1.66, 0.5, 0.34, 0.14, dark);
  for (const sx of [-1, 1]) {
    b.box(sx * 0.42, 1.25, 1.05, 0.26, 0.24, 0.14, dark);
    for (const sz of [-0.85, 0.75]) b.box(sx * 0.52, 0, sz, 0.42, 0.4, 0.5, dark);
  }
  return b.build();
}

export function kangarooGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const fur = 0x9c8a74, pale = 0xcdbfa8, dark = 0x5d5044;
  // Big haunches, an upright chest, a small head with tall ears, and the tail as a third leg.
  b.box(0, 0.75, -0.25, 1.05, 1.25, 1.5, fur);
  b.box(0, 1.75, 0.35, 0.85, 1.45, 0.85, fur, fur);
  b.box(0, 1.8, 0.74, 0.5, 1.1, 0.12, pale);
  b.box(0, 3.15, 0.6, 0.5, 0.55, 0.95, fur);
  b.box(0, 3.2, 1.08, 0.3, 0.26, 0.14, dark);
  for (const sx of [-1, 1]) {
    b.box(sx * 0.2, 3.65, 0.35, 0.16, 0.6, 0.12, fur, dark);
    b.box(sx * 0.5, 0.2, 0.1, 0.34, 0.95, 0.6, fur);
    b.box(sx * 0.5, 0, 0.55, 0.3, 0.2, 1.3, dark);
    b.box(sx * 0.42, 2.1, 0.85, 0.16, 0.6, 0.2, fur);
  }
  b.beam([0, 1.1, -0.95], [0, 0.18, -2.5], 0.32, fur);
  return b.build();
}

export function emuGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const feather = 0x4f4238, shag = 0x62534a, skin = 0x5f7f96, leg = 0x3a3530;
  b.box(0, 1.55, -0.2, 1.25, 1.2, 2.3, feather, shag);
  b.box(0, 1.45, -1.45, 0.9, 0.9, 0.5, shag);
  b.beam([0, 2.5, 0.8], [0, 4.1, 1.2], 0.26, skin);
  b.box(0, 4, 1.25, 0.36, 0.36, 0.5, 0x2e2a28);
  b.box(0, 4.08, 1.62, 0.16, 0.12, 0.34, 0x8a7a55);
  for (const sx of [-1, 1]) {
    b.beam([sx * 0.3, 1.6, -0.1], [sx * 0.3, 0.1, 0.05], 0.14, leg);
    b.box(sx * 0.3, 0, 0.22, 0.26, 0.1, 0.6, leg);
  }
  return b.build();
}

/** A bird in flight, wings spread. */
export function birdGeometry(kind: 'cockatoo' | 'rosella'): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const body = kind === 'cockatoo' ? 0xf7f7f2 : 0xc8243a;
  const wing = kind === 'cockatoo' ? 0xf7f7f2 : 0x2f5fc0;
  b.box(0, -0.15, 0, 0.42, 0.36, 1.15, body);
  b.box(0, 0, 0.05, 2.7, 0.07, 0.7, wing);
  b.box(0, -0.05, -0.75, 0.34, 0.06, 0.5, kind === 'cockatoo' ? 0xf7f7f2 : 0x24408a);
  b.box(0, 0, 0.62, 0.3, 0.3, 0.32, body);
  b.box(0, 0.05, 0.84, 0.12, 0.12, 0.14, kind === 'cockatoo' ? 0x3a3a3a : 0xe9e2d0);
  if (kind === 'cockatoo') b.box(0, 0.3, 0.5, 0.1, 0.32, 0.36, 0xf7d046);
  return b.build();
}

/** A snowmobile and its rider. Origin on the snow under the seat; +Z is forward. */
export function snowmobileGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const hull = 0xf2c94c, dark = 0x20242e;
  b.box(0, 0.25, -1, 1.1, 0.45, 2.6, dark);
  b.box(0, 0.55, 0.4, 1.3, 0.75, 2.4, hull);
  b.box(0, 1.25, 1.1, 1.15, 0.5, 0.9, hull, 0x2a2e36);
  b.box(0, 1.55, 1.45, 1, 0.55, 0.12, PAL.glassDark);
  b.box(0, 1.2, -0.7, 0.9, 0.3, 1.7, dark);
  b.box(0, 1.7, 0.75, 1.5, 0.1, 0.1, dark);
  for (const sx of [-1, 1]) {
    b.beam([sx * 0.4, 0.7, 1.4], [sx * 0.85, 0.12, 2.1], 0.12, dark);
    b.box(sx * 0.85, 0, 2, 0.3, 0.1, 1.9, 0x39414f);
  }
  // Rider in staff blue.
  b.box(0, 1.5, -0.45, 1.15, 1.4, 0.8, 0x2f6fb5);
  b.box(-0.7, 1.9, 0.15, 0.3, 0.3, 1.1, 0x2f6fb5);
  b.box(0.7, 1.9, 0.15, 0.3, 0.3, 1.1, 0x2f6fb5);
  b.box(0, 2.9, -0.45, 0.7, 0.6, 0.7, 0x20242e);
  b.box(-0.45, 0.7, -0.2, 0.4, 0.9, 0.9, dark);
  b.box(0.45, 0.7, -0.2, 0.4, 0.9, 0.9, dark);
  return b.build();
}

/** A shuttle bus. Origin on the road at its middle; +Z is forward. */
export function busGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.box(0, 0.7, 0, 3.4, 3.2, 11.5, 0xf2c94c, PAL.snow);
  b.box(0, 2.1, -0.2, 3.5, 1.1, 10.4, PAL.glassDark);
  b.box(0, 2.0, 5.7, 3, 1.4, 0.2, PAL.glassDark);
  b.box(0, 0.9, 5.76, 2.6, 0.5, 0.12, 0x2a2e36);
  b.box(0, 3.4, 5.5, 1.8, 0.4, 0.3, 0x2a2e36);
  for (const sx of [-1, 1]) for (const sz of [-3.6, 3.6]) b.box(sx * 1.6, 0, sz, 0.5, 1.2, 1.6, 0x2a2e36);
  // Ski racks along the roof.
  b.box(0, 4, -1, 2.6, 0.3, 6, 0x8a93a0);
  return b.build();
}

/** A parked car. Vertex colours are tinted per instance, so the body is white and the glass grey. */
export function carGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.box(0, 0.45, 0, 1.9, 0.85, 4.2, 0xffffff);
  b.box(0, 1.3, -0.25, 1.7, 0.75, 2.3, 0x596273, 0xe9eef5);
  for (const sx of [-1, 1]) for (const sz of [-1.3, 1.3]) b.box(sx * 0.9, 0.05, sz, 0.3, 0.75, 0.8, 0x2a2e36);
  return b.build();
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
  if (key === 'carpet') {
    // A low deck and a hooped gate at each end of the belt.
    b.box(0, -6, 1.6, 4.6, 6.3, 5.4, PAL.concrete, PAL.snow);
    for (const sx of [-1, 1]) b.box(sx * 1.9, 0.3, 0.4, 0.32, 3.3, 0.32, lift.color);
    b.box(0, 3.5, 0.4, 4.5, 0.42, 0.5, lift.color, PAL.snow);
    if (!top) {
      b.box(-4.4, -3, 2.2, 2.6, 5.7, 2.6, PAL.wood, PAL.snow);
      w.box(-4.4, 1.5, 0.85, 1.3, 0.9, 0.14, 0xffffff);
    }
    return;
  }
  const detach = lift.has('detachable');
  const wide = g + (key === 'gondola' ? 10 : 7);
  const long = key === 'gondola' ? 22 : key === 'tbar' || key === 'rope' ? 8 : detach ? 23 : 16;
  b.box(0, -10, long * 0.18, wide + 1, 10.4, long + 2, PAL.concrete, PAL.snow);
  if (!top && lift.has('loader')) {
    // Loading conveyor under the uphill line.
    b.box(g / 2, 0.4, 2.5, 3.6, 0.2, 9, 0x2b3038);
    for (const sx of [-1, 1]) b.box(g / 2 + sx * 1.9, 0.4, 2.5, 0.2, 0.34, 9, 0xf2c94c);
    for (let i = 0; i < 6; i++) b.box(g / 2, 0.6, -1.2 + i * 1.5, 3.4, 0.03, 0.2, 0x59616e);
  }
  if (key === 'gondola') {
    for (const sx of [-1, 1]) {
      b.box(sx * (wide / 2 - 0.5), 0.4, long * 0.18, 1, h + 2, long, 0xdfe5ec);
      for (let i = 0; i < 4; i++) w.box(sx * (wide / 2 + 0.05), h * 0.45, long * 0.18 - long / 2 + 2.5 + i * 4.6, 0.14, h * 0.45, 2.6, 0xffffff);
    }
    b.box(0, 0.4, long * 0.68 - 0.4, wide, h + 2, 1, 0xdfe5ec);
    b.box(0, h + 2.3, long * 0.18, wide + 2, 1.6, long + 2.5, lift.color, PAL.snow);
    b.box(0, h + 1.9, long * 0.18, wide + 1, 0.5, long + 1.5, PAL.steelDark);
  } else if (key === 'tbar' || key === 'rope') {
    b.cyl(0, 0, 1.5, 0.45, h + 0.6, 6, PAL.steel);
    b.box(0, h + 0.5, 1.2, g + 2.4, 0.5, 4.6, lift.color, PAL.snow);
    b.box(-(g / 2 + 2.6), 0.4, 0.5, 2.8, 2.9, 2.8, PAL.wood, PAL.snow);
    w.box(-(g / 2 + 2.6), 1.9, -0.95, 1.4, 1, 0.14, 0xffffff);
  } else {
    // A portal frame carries the terminal: two heavy legs behind the bullwheel, a lighter pair in front.
    for (const sx of [-1, 1]) {
      b.cyl(sx * (g / 2 + 1.6), 0, long * 0.42, 0.7, h + 0.8, 6, PAL.steel);
      b.cyl(sx * (g / 2 + 1.6), 0, -long * 0.22, 0.45, h + 0.8, 6, PAL.steel);
      b.beam([sx * (g / 2 + 1.6), 1.2, long * 0.42], [sx * (g / 2 + 1.6), h - 0.4, -long * 0.22], 0.24, PAL.steelDark);
      // Service catwalk with a handrail down each flank of the terminal.
      b.box(sx * (g / 2 + 3), h + 0.2, 1.2, 1.1, 0.14, long - 2, PAL.steelDark);
      b.box(sx * (g / 2 + 3.5), h + 1.25, 1.2, 0.1, 0.1, long - 2, PAL.steel);
      for (let i = 0; i <= 5; i++) b.box(sx * (g / 2 + 3.5), h + 0.3, 1.2 - (long - 2) / 2 + (i * (long - 2)) / 5, 0.1, 1, 0.1, PAL.steel);
    }
    b.cyl(0, 0.4, 2.2, 0.55, h - 0.2, 8, PAL.steelDark);
    // Ladder up to the catwalk, and louvred vents over the drive.
    for (const sx of [-0.35, 0.35]) b.box(-(g / 2 + 2.4) + sx, 0.4, long * 0.42 + 0.9, 0.08, h, 0.08, PAL.steel);
    for (let y = 1; y < h; y += 0.8) b.box(-(g / 2 + 2.4), y, long * 0.42 + 0.9, 0.7, 0.07, 0.07, PAL.steel);
    for (let i = 0; i < 4; i++) b.box(0, h + (detach ? 3.3 : 2.2), 4.5 - i * 1.6, g + 1.5, 0.12, 0.9, PAL.steelDark);
    b.box(0, h + 0.7, -long / 2 + 1.4, g + 2.6, 0.9, 1.4, PAL.steelDark);
    b.box(0, h + 0.7, 1.2, g + 4.6, detach ? 2.6 : 1.5, long - 1, lift.color, PAL.snow);
    b.box(0, h + 0.35, 1.2, g + 3.8, 0.4, long - 2, PAL.steelDark);
    if (detach) {
      // A detachable terminal: a long glazed shed that swallows the chairs as they slow down.
      for (const sx of [-1, 1]) {
        b.box(sx * (g / 2 + 2.1), h - 1.4, 1.2, 0.3, 2.2, long - 2, PAL.glassDark);
        b.cyl(sx * (g / 2 + 2.1), 0, 7.5, 0.4, h + 0.8, 6, PAL.steel);
      }
      for (let i = 0; i < 4; i++) w.box(g / 2 + 2.3, h - 0.9, -5 + i * 4.2, 0.14, 1.1, 2.4, 0xffffff);
    }
    b.box(-(g / 2 + 3.4), 0.4, 1, 3.4, 3.3, 3.4, PAL.wood, PAL.snow);
    w.box(-(g / 2 + 3.4), 2.1, -0.75, 1.8, 1.2, 0.14, 0xffffff);
  }
  b.disc(0, h, 2.2, g / 2, 0.35, 12, PAL.steelDark);
  b.disc(0, h + 0.35, 2.2, g / 2 - 0.5, 0.2, 12, lift.color);
  if (top) unloadArea(m, lift, wide, long);
  else {
    scanGates(m, lift);
    loadArea(m, lift);
  }
}

/** Ticket-scan turnstiles between the queue maze and the loading point (base-station frame: +Z is back). */
function scanGates(m: Model, lift: Lift) {
  const { body: b, glow: w } = m;
  const g = lift.gauge;
  const z = QUEUE_START - 2.7;
  const right = g / 2 + QUEUE_LANE_GAP * 0.5, lanes = 4, pitch = (QUEUE_LANE_GAP * 2) / lanes;
  for (let i = 0; i <= lanes; i++) {
    const x = right - i * pitch;
    // Scanner pedestal with a reader light; a paddle swings across each lane.
    b.box(x, 0.4, z, 0.36, 1.35, 1.2, PAL.steelDark, lift.color);
    w.box(x, 1.5, z + 0.5, 0.2, 0.2, 0.14, 0x9dffc0);
    if (i < lanes) b.box(x - pitch * 0.5, 1.15, z - 0.2, pitch - 0.5, 0.12, 0.1, 0xf2c94c);
  }
  // Gantry over the gates carrying the lift's colours.
  for (const x of [right + 0.3, right - lanes * pitch - 0.3]) b.cyl(x, 0.4, z, 0.16, 3.7, 5, PAL.steelDark);
  b.box(right - (lanes * pitch) / 2, 3.6, z, lanes * pitch + 1.4, 0.9, 0.3, lift.color, PAL.snow);
  for (let i = 0; i < lanes; i++) w.box(right - (i + 0.5) * pitch, 3.9, z + 0.18, 0.5, 0.3, 0.08, 0xffffff);
}

/** The loading zone under the uphill line: mat, wait and load lines, side boards and a signal. */
function loadArea(m: Model, lift: Lift) {
  const { body: b, glow: w } = m;
  const x = lift.gauge / 2;
  if (lift.type.key === 'gondola') return;
  b.box(x, 0.4, 3.2, 4.4, 0.1, 5.4, 0x39414f);
  b.box(x, 0.5, 5.6, 4.4, 0.04, 0.4, 0xf2c94c);
  b.box(x, 0.5, 2, 4.4, 0.04, 0.4, 0xd94a3d);
  for (const sx of [-1, 1]) {
    for (const sz of [0.6, 3.2, 5.8]) b.box(x + sx * 2.5, 0.4, sz, 0.16, 1.1, 0.16, PAL.steelDark);
    b.beam([x + sx * 2.5, 1.3, 0.6], [x + sx * 2.5, 1.3, 5.8], 0.12, 0xf2a03d);
  }
  b.cyl(x + 3, 0.4, 5.8, 0.12, 3, 5, PAL.steelDark);
  b.box(x + 3, 3.2, 5.8, 0.5, 0.9, 0.3, PAL.steelDark);
  w.box(x + 3, 3.5, 5.62, 0.3, 0.3, 0.08, 0x9dffc0);
}

/** Where riders get off (top-station frame: +Z carries on past the top): a ramp down and away, nets and a sign. */
function unloadArea(m: Model, lift: Lift, wide: number, long: number) {
  const { body: b, glow: w } = m;
  const key = lift.type.key;
  const half = wide / 2 + 0.5;
  const z0 = long * 0.18 + long / 2 + 0.8, z1 = z0 + (lift.type.surface ? 6 : 11), drop = lift.type.surface ? 0.5 : 2.1;
  // Packed-snow ramp falling away from the platform.
  b.quad([-half, 0.4, z0], [half, 0.4, z0], [half + 1.5, 0.4 - drop, z1], [-half - 1.5, 0.4 - drop, z1], PAL.snow);
  b.quad([-half, 0.4, z0], [-half - 1.5, 0.4 - drop, z1], [-half - 1.5, -8, z1], [-half, -8, z0], 0xdfe6f0);
  b.quad([half + 1.5, 0.4 - drop, z1], [half, 0.4, z0], [half, -8, z0], [half + 1.5, -8, z1], 0xdfe6f0);
  b.quad([-half - 1.5, 0.4 - drop, z1], [half + 1.5, 0.4 - drop, z1], [half + 1.5, -8, z1], [-half - 1.5, -8, z1], 0xdfe6f0);
  if (key !== 'gondola') {
    // Catch nets either side of the unload line, and the "unload here" board over it.
    for (const sx of [-1, 1]) {
      for (const sz of [-2, 2, 6]) b.box(sx * half, 0.4, sz, 0.18, 1.6, 0.18, 0xf2a03d);
      b.beam([sx * half, 1.9, -2], [sx * half, 1.9, 6], 0.1, 0xf2a03d);
      b.beam([sx * half, 1.2, -2], [sx * half, 1.2, 6], 0.1, 0xf2a03d);
    }
    b.box(-lift.gauge / 2, 0.42, 4.5, 4, 0.06, 0.45, 0xd94a3d);
  }
  for (const sx of [-1, 1]) b.cyl(sx * (half + 0.4), 0.4, z0 - 0.6, 0.14, 4.2, 5, PAL.steelDark);
  b.box(0, 4.1, z0 - 0.6, half * 2 + 1.2, 0.9, 0.26, lift.color, PAL.snow);
  w.box(0, 4.4, z0 - 0.42, half * 1.2, 0.3, 0.08, 0xffffff);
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
  if (lift.type.key === 'carpet') {
    carpetBelt(m, lift);
    queueFences(b, lift, height);
    return m;
  }
  for (let i = 1; i < s.length - 1; i++) {
    const t = s[i];
    const h = t.top - t.ground;
    b.at(t.x, t.ground, t.z, yaw);
    const r = (heavy ? 0.85 : lift.type.surface ? 0.32 : 0.55) * (h > 24 ? 1.35 : 1);
    b.cyl(0, -6, 0, r * 1.25, h + 6.3, 6, PAL.steel, r * 0.8);
    b.box(0, h - 0.1, 0, g + 1.8, 0.5, 0.75, PAL.steelDark);
    for (const sx of [-1, 1]) {
      // Sheave train: a rocker beam with a row of wheels the cable rides over.
      const len = heavy ? 4.4 : lift.type.surface ? 1.6 : 3;
      b.box((sx * g) / 2, h - 0.5, 0, 0.3, 0.3, len, PAL.steelDark);
      const wheels = heavy ? 4 : lift.type.surface ? 2 : 3;
      for (let k = 0; k < wheels; k++) b.box((sx * g) / 2, h - 0.34, -len / 2 + ((k + 0.5) * len) / wheels, 0.5, 0.42, 0.42, 0x2a2e36);
      b.beam([(sx * g) / 2, h - 0.2, 0], [sx * 0.3, h + 0.9, 0], 0.14, PAL.steelDark);
    }
    b.box(0, h + 0.4, 0, 1, 0.9, 1, lift.color, PAL.snow);
    if (!lift.type.surface) {
      // Work platform, ladder and a number board.
      b.box(0, h - 1.5, 0.9, g * 0.5, 0.12, 1.1, PAL.steelDark);
      b.box(0, h - 0.7, 1.45, g * 0.5, 0.08, 0.08, PAL.steel);
      for (let y = 2.5; y < h - 1.6; y += 1.1) b.box(0, y, r * 1.25 + 0.2, 0.7, 0.08, 0.08, PAL.steel);
      b.box(0, 2.6, r * 1.3 + 0.1, 1.1, 1.1, 0.1, lift.color);
    }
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

/** The conveyor of a magic carpet: a belt that hugs the snow, with kerbs, and a glazed tunnel if fitted. */
function carpetBelt(m: Model, lift: Lift) {
  const { body: b, glow: w } = m;
  const s = lift.plan.supports;
  const sideX = -lift.dirZ, sideZ = lift.dirX;
  b.at(0, 0, 0);
  const tunnel = lift.has('tunnel');
  for (let i = 0; i < s.length - 1; i++) {
    const p = s[i], q = s[i + 1];
    const at = (t: typeof p, side: number, up: number): [number, number, number] => [t.x + sideX * side, t.top + up, t.z + sideZ * side];
    // Belt and kerbs.
    b.quad(at(p, -1.1, 0), at(p, 1.1, 0), at(q, 1.1, 0), at(q, -1.1, 0), i % 2 ? 0x3d434d : 0x4a515c);
    for (const sx of [-1, 1]) b.beam(at(p, sx * 1.3, 0.1), at(q, sx * 1.3, 0.1), 0.34, lift.color);
    if (!tunnel) continue;
    // Hoops every span, a band of glass at head height and a roof, leaving the riders in view.
    for (const sx of [-1, 1]) {
      b.beam(at(p, sx * 2, 0), at(p, sx * 2, 4.4), 0.24, PAL.steel);
      b.beam(at(p, sx * 2, 4.4), at(p, sx * 0.9, 5.5), 0.24, PAL.steel);
      b.quad(at(p, sx * 2, 2.9), at(q, sx * 2, 2.9), at(q, sx * 2, 4.4), at(p, sx * 2, 4.4), 0x8fc3e0);
      b.quad(at(q, sx * 2, 2.9), at(p, sx * 2, 2.9), at(p, sx * 2, 4.4), at(q, sx * 2, 4.4), 0x8fc3e0);
      b.beam(at(p, sx * 2, 1.1), at(q, sx * 2, 1.1), 0.14, PAL.steel);
      b.beam(at(p, sx * 0.9, 5.5), at(q, sx * 0.9, 5.5), 0.2, PAL.steel);
    }
    b.beam(at(p, -0.9, 5.5), at(p, 0.9, 5.5), 0.24, PAL.steel);
    if (i % 2 === 0) b.quad(at(p, -0.9, 5.55), at(p, 0.9, 5.55), at(q, 0.9, 5.55), at(q, -0.9, 5.55), PAL.snow);
    if (i % 3 === 1) w.box((p.x + q.x) / 2, (p.top + q.top) / 2 + 5.1, (p.z + q.z) / 2, 0.5, 0.2, 0.5, 0xffffff);
  }
}

/** One chair, cabin or T-bar. Origin is the grip on the cable; +Z is the direction of travel. */
export function carrierGeometry(lift: Lift): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const hang = lift.type.hang;
  const key = lift.type.key;
  if (key === 'gondola') {
    const big = lift.has('seats') ? 1.25 : 1;
    b.beam([0, 0, 0], [0, -hang + 2.9, 0], 0.3, PAL.steelDark);
    b.box(0, -hang - 0.9, 0, 3.3 * big, 3.6, 3.7 * big, lift.color);
    b.box(0, -hang + 0.5, 0, 3.4 * big, 1.5, 3.8 * big, PAL.glassDark);
    b.box(0, -hang + 2.7, 0, 2.9 * big, 0.3, 3.3 * big, PAL.snow);
  } else if (key === 'carpet') {
    // A tread plate riding the belt.
    b.box(0, 0.02, 0, 1.9, 0.06, 0.9, 0x2b3038);
  } else if (key === 'rope') {
    b.beam([0, 0, 0], [0, -hang, 0], 0.12, PAL.steelDark);
    b.box(0, -hang - 0.1, 0, 0.9, 0.16, 0.16, lift.color);
  } else if (key === 'tbar') {
    b.beam([0, 0, 0], [0, -hang + 1.5, 0], 0.16, PAL.steelDark);
    b.box(0, -hang + 1.35, 0, 2.7, 0.2, 0.2, lift.color);
  } else {
    const width = lift.seats * 1.15 + 0.4;
    if (lift.has('detachable')) b.box(0, -0.25, 0, 0.5, 0.5, 1.3, PAL.steelDark);
    if (lift.has('footrests')) {
      b.box(0, -hang + 1.25, 0.95, width, 0.12, 0.12, PAL.steelDark);
      for (let k = 0; k < lift.seats; k += 2) b.beam([(k + 1 - lift.seats / 2) * 1.15, -hang + 1.25, 0.95], [(k + 1 - lift.seats / 2) * 1.15, -hang - 0.7, 1.15], 0.1, PAL.steelDark);
      b.box(0, -hang - 0.8, 1.15, width - 0.4, 0.1, 0.3, PAL.steelDark);
    }
    if (lift.has('bubble')) {
      // Tinted hood, tipped up and back so riders can still be seen.
      b.box(0, -hang + 1.9, -0.35, width + 0.1, 1.15, 0.16, 0x7cc4ea);
      b.box(0, -hang + 2.95, 0.25, width + 0.1, 0.16, 1.4, 0x7cc4ea);
      for (const sx of [-1, 1]) b.box((sx * (width + 0.1)) / 2, -hang + 1.9, 0.2, 0.12, 1.15, 1.2, 0x7cc4ea);
    }
    b.beam([0, 0, 0], [0, -hang + 2.9, 0], 0.2, PAL.steelDark);
    b.box(0, -hang + 2.8, -0.2, width, 0.18, 0.18, PAL.steelDark);
    for (const sx of [-1, 1]) b.beam([(sx * width) / 2, -hang + 2.8, -0.2], [(sx * width) / 2, -hang + 0.4, -0.5], 0.16, PAL.steelDark);
    b.box(0, -hang + 0.3, 0, width, 0.22, 1.2, lift.color);
    b.box(0, -hang + 0.5, -0.6, width, 1.3, 0.2, lift.color);
    for (let k = 1; k < lift.seats; k++) b.box(-width / 2 + (k * width) / lift.seats, -hang + 0.56, -0.47, 0.06, 1.15, 0.06, PAL.steelDark);
    for (const sx of [-1, 1]) b.box((sx * width) / 2, -hang + 0.5, 0, 0.12, 0.5, 1.1, PAL.steelDark);
    b.box(0, -0.2, 0, 0.36, 0.4, 0.9, PAL.steelDark);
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

/**
 * A snowcat (piste groomer). Origin on the snow under its centre; +Z is forwards.
 * Tracks with grousers, a cab with a light bar and beacon, a wide front blade on push arms
 * and a tiller with a finishing flap at the back that lays the corduroy.
 */
export function snowcatModel(): Model {
  const m = newModel();
  const { body: b, glow: w } = m;
  const red = 0xd3382f, dark = PAL.steelDark, yellow = 0xf2c94c;
  // Tracks: rubber belt, drive wheels showing through, steel grousers across the top.
  for (const sx of [-1, 1]) {
    const x = sx * 2.35;
    b.box(x, 0, 0, 1.7, 1.35, 8.2, 0x2a2f3a);
    b.box(x, 0.35, 4.3, 1.7, 1.0, 0.7, 0x2a2f3a);
    b.box(x, 0.35, -4.3, 1.7, 1.0, 0.7, 0x2a2f3a);
    for (let i = 0; i < 5; i++) b.box(x + sx * 0.72, 0.25, -3.2 + i * 1.6, 0.3, 0.9, 0.9, PAL.steel);
    for (let i = 0; i < 12; i++) b.box(x, 1.35, -4.1 + i * 0.75, 1.9, 0.14, 0.22, 0xaab4c2);
    // Track guard with a dusting of snow.
    b.box(x, 1.55, -0.3, 1.9, 0.18, 6.2, red, PAL.snow);
  }
  // Chassis, engine deck and exhaust.
  b.box(0, 0.75, -0.2, 3.1, 1.2, 7.4, dark);
  b.box(0, 1.9, -2.2, 3.5, 1.3, 3.6, red, PAL.snow);
  b.box(0, 3.2, -2.9, 2.6, 0.5, 1.8, dark);
  b.cyl(1.3, 3.2, -1.2, 0.2, 1.7, 5, dark);
  // Cab: glass all round, white roof, light bar and beacon.
  b.box(0, 1.9, 1.5, 3.4, 0.9, 3.4, red);
  b.box(0, 2.8, 1.5, 3.5, 1.6, 3.5, PAL.glassDark);
  for (const [cx, cz] of [[-1.7, -0.2], [1.7, -0.2], [-1.7, 3.2], [1.7, 3.2]]) b.box(cx, 2.8, cz, 0.3, 1.6, 0.3, red);
  b.box(0, 4.4, 1.5, 3.8, 0.3, 3.9, 0xe9edf2, PAL.snow);
  b.box(0, 4.7, 3.1, 3.2, 0.3, 0.3, dark);
  for (const lx of [-1.3, -0.45, 0.45, 1.3]) w.box(lx, 4.62, 3.32, 0.5, 0.42, 0.2, 0xffffff);
  for (const lx of [-1.2, 1.2]) w.box(lx, 4.6, -0.42, 0.45, 0.4, 0.2, 0xffffff);
  w.cyl(0, 4.7, 1.3, 0.3, 0.55, 6, 0xffffff);
  for (const sx of [-1, 1]) b.box(sx * 2.05, 3.3, 3.1, 0.5, 0.7, 0.12, dark); // mirrors
  // Front blade on push arms, with side wings.
  for (const sx of [-1, 1]) b.beam([sx * 1.3, 1.1, 3.4], [sx * 1.6, 0.9, 5.6], 0.34, dark);
  b.box(0, 0.05, 5.9, 7.6, 1.9, 0.45, yellow);
  b.box(0, 1.95, 5.9, 7.6, 0.16, 0.6, dark);
  for (const sx of [-1, 1]) b.box(sx * 3.95, 0.05, 5.3, 0.3, 1.7, 1.5, yellow);
  // Rear tiller: cutting drum under a hood, then the comb that leaves the corduroy.
  for (const sx of [-1, 1]) b.beam([sx * 1.2, 1.2, -3.9], [sx * 1.6, 0.9, -5.4], 0.3, dark);
  b.box(0, 0.15, -5.9, 7.2, 1.0, 1.5, 0xc8ced8, red);
  b.box(0, 0.02, -7.2, 7.4, 0.16, 1.5, yellow);
  for (let i = 0; i < 9; i++) b.box(-3.2 + i * 0.8, 0.18, -7.2, 0.12, 0.05, 1.5, 0xb8891f);
  return m;
}

/** The snowcat shed in the village: wide doors, a fuel tank and a workshop light. */
export function shedModel(): Model {
  const m = newModel();
  const { body: b, glow: w } = m;
  b.box(0, -9, 0, 27, 9.9, 15, PAL.stone);
  b.box(0, 0.9, 0, 26, 8, 14, 0x74808f);
  b.gable(0, 8.8, 0, 28.6, 4.6, 16.2, PAL.snow, 0x5d6878);
  b.box(0, 8.45, 0, 28.2, 0.4, 15.8, PAL.steelDark);
  // Two roller doors on the front (+Z) and a strip light above them.
  for (const dx of [-6.4, 6.4]) {
    b.box(dx, 0.9, 7.06, 9.6, 6.2, 0.22, 0x3b4452);
    for (let i = 1; i < 6; i++) b.box(dx, 0.9 + i, 7.2, 9.6, 0.08, 0.06, 0x596273);
  }
  w.box(0, 7.6, 7.12, 20, 0.5, 0.2, 0xffffff);
  b.box(0, 7.45, 7.3, 6, 0.9, 0.2, 0xd3382f);
  // Fuel tank on a cradle.
  b.box(15.5, 0, -2, 3.4, 1.2, 6.4, PAL.steelDark);
  b.box(15.5, 1.2, -2, 3, 2.6, 6, 0xe9edf2, PAL.snow);
  return m;
}

/** Terrain-park features. Origin on the snow; +Z is the direction of travel. */
export function kickerGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const w = 3.6, back = -6, lip = 3.2, h = 3.4, snow = PAL.snow, side = 0xcbdcf2;
  b.quad([-w, 0, back], [w, 0, back], [w, h, lip], [-w, h, lip], snow); // the ramp
  b.quad([w, 0, lip], [-w, 0, lip], [-w, h, lip], [w, h, lip], side); // the lip face
  b.tri([-w, 0, back], [-w, h, lip], [-w, 0, lip], side);
  b.tri([w, 0, back], [w, 0, lip], [w, h, lip], side);
  b.box(0, h - 0.02, lip - 0.5, w * 2, 0.06, 0.5, 0x2d7dd2); // dye line on the take-off
  return b.build();
}
export function railGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  for (const z of [-3.2, 3.2]) b.box(0, -1, z, 0.3, 2.7, 0.3, PAL.steelDark);
  b.box(0, 1.7, 0, 0.36, 0.3, 8.6, 0xf2a03d);
  return b.build();
}
export function boxGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.box(0, -1, 0, 1.7, 2.5, 8.4, 0x3a3f8f, 0x30c5c0);
  return b.build();
}

/** A floodlight mast: the pole, and separately its lamp so the lamp can glow. */
export function floodlightGeometry(): { pole: THREE.BufferGeometry; lamp: THREE.BufferGeometry } {
  const pole = new MeshBuilder(), lamp = new MeshBuilder();
  pole.cyl(0, -2, 0, 0.3, 13, 5, PAL.steel, 0.2);
  pole.box(0, 10.8, 0.8, 0.3, 0.3, 2.2, PAL.steel);
  pole.box(0, 10.9, 1.9, 2.4, 0.5, 1.3, PAL.steelDark, PAL.snow);
  lamp.box(0, 10.72, 1.9, 2.1, 0.2, 1.0, 0xffffff);
  return { pole: pole.build(), lamp: lamp.build() };
}

/** A snow gun on a lance, and the plume it throws when running. +Z points across the run. */
export function snowGunGeometry(): { gun: THREE.BufferGeometry; plume: THREE.BufferGeometry } {
  const gun = new MeshBuilder(), plume = new MeshBuilder();
  gun.cyl(0, -2, 0, 0.5, 2.8, 5, 0x2d7dd2);
  gun.beam([0, 0.6, 0], [0, 6.4, 2.2], 0.3, PAL.steel);
  gun.box(0, 6.1, 2.4, 0.9, 0.9, 1.3, 0xf2c94c);
  // The plume: a wide, shallow cone of spray drifting down across the piste.
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2, a1 = ((i + 1) / 6) * Math.PI * 2;
    plume.tri([0, 6.6, 3], [Math.cos(a0) * 5, 1 + Math.sin(a0) * 2.2, 15], [Math.cos(a1) * 5, 1 + Math.sin(a1) * 2.2, 15], 0xffffff);
  }
  return { gun: gun.build(), plume: plume.build() };
}

/** Winch anchor at the top of a steep run: a stout post with a cable eye. */
export function anchorGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.cyl(0, -2, 0, 0.75, 5.2, 6, 0xd3382f, 0.6);
  b.box(0, 3.2, 0, 1.9, 0.5, 1.9, PAL.steelDark, PAL.snow);
  b.cyl(0, 3.7, 0, 0.3, 0.7, 5, PAL.steel);
  return b.build();
}

/** A ski patroller (red jacket, white cross), and the rescue sled they tow. */
export function patrolGeometry(): { patroller: THREE.BufferGeometry; sled: THREE.BufferGeometry } {
  const p = new MeshBuilder(), sled = new MeshBuilder();
  const red = 0xd3382f;
  p.box(-0.3, 0.12, 0, 0.45, 1.2, 0.55, 0x20242e);
  p.box(0.3, 0.12, 0, 0.45, 1.2, 0.55, 0x20242e);
  p.box(0, 1.3, 0, 1.25, 1.5, 0.85, red);
  p.box(-0.82, 1.5, 0.12, 0.38, 1.15, 0.45, red);
  p.box(0.82, 1.5, 0.12, 0.38, 1.15, 0.45, red);
  p.box(0, 1.75, -0.45, 0.24, 0.8, 0.06, 0xffffff);
  p.box(0, 2.03, -0.45, 0.8, 0.24, 0.06, 0xffffff);
  p.box(0, 2.8, 0, 0.72, 0.5, 0.7, PAL.skin);
  p.box(0, 3.25, 0, 0.82, 0.42, 0.82, 0x20242e);
  p.box(-0.32, 0, 0.25, 0.26, 0.1, 3.5, 0x39414f);
  p.box(0.32, 0, 0.25, 0.26, 0.1, 3.5, 0x39414f);
  // The sled rides behind on two rigid handles.
  for (const sx of [-1, 1]) sled.beam([sx * 0.5, 1.3, -0.6], [sx * 0.6, 0.6, -2.4], 0.1, PAL.steel);
  sled.box(0, 0.05, -4.3, 1.5, 0.5, 4.2, 0xf2a03d);
  sled.box(0, 0.55, -4.3, 1.2, 0.5, 3.6, 0xf7d046);
  return { patroller: p.build(), sled: sled.build() };
}

export function markerGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.cyl(0, -1, 0, 0.16, 3.6, 4, 0xffffff, 0.16, 0xffffff, false);
  b.disc(0, 2.8, 0, 0.55, 0.3, 6, 0xffffff);
  return b.build();
}
