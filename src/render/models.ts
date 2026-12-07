import { lotToWorld, type Lot } from '../sim/lots';
import * as THREE from 'three';
import { BASE_LEVELS, BASE_SPOT } from '../sim/buildings';
import { LINE_BACK, TICKET_COL_GAP, TICKET_COLS, TICKET_ROW_GAP, VILLAGE_DESK, WINDOW_GAP, WINDOW_STAND } from '../sim/tickets';
import { QUEUE_FENCED_LANES, QUEUE_LANE_GAP, QUEUE_ROW_GAP, QUEUE_ROWS, type Lift, LOAD_AT, UNLOAD_AT, RAMP_GRADE } from '../sim/lifts';
import { MeshBuilder } from './meshkit';
import { KICKER_HALF, KICKER_HEIGHT, KICKER_RUN_IN, kickerProfile } from '../sim/runs';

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

/** How many rows of the ticket line the base lodge's ropes run beside (a longer line spills out of the back). */
const TICKET_ROPED_ROWS = 7;

function fence(b: MeshBuilder, x0: number, z0: number, x1: number, z1: number) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 3.5));
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n;
    b.box(x, -1, z, 0.3, 2.4, 0.3, PAL.woodDark, PAL.snow);
  }
  b.beam([x0, 1, z0], [x1, 1, z1], 0.22, PAL.wood);
  b.beam([x0, 0.45, z0], [x1, 0.45, z1], 0.2, PAL.wood);
}

export function buildingModel(type: string, accent = 0xd94a3d, level = 1): Model {
  const m = newModel();
  const { body: b, glow: w } = m;
  if (type === 'base') {
    // The resort's own lodge. Front (+Z) faces the slopes; the ticket windows are round the back,
    // facing the bus stop. Each upgrade adds a wing.
    const red = 0xd94a3d;
    chalet(m, { sx: 22, sz: 12, wallH: 8, roofH: 6, storeys: 2 });
    b.box(0, 4.4, 6.3, 7, 1.4, 0.25, red);
    b.cyl(9.5, 0.9, 0, 0.2, 17, 5, PAL.steelDark);
    b.box(8, 15.6, 0, 3, 1.8, 0.12, red);
    // Ticket windows under a striped awning: one for every seller, where the guests being served stand.
    const n = BASE_LEVELS[Math.min(BASE_LEVELS.length, Math.max(1, level)) - 1].windows;
    const cx = BASE_SPOT.x - VILLAGE_DESK.x, wall = -6.1;
    for (let i = 0; i < n; i++) w.box(cx + (i - (n - 1) / 2) * WINDOW_GAP, 2.1, wall, 1.4, 1.5, 0.16, 0xffffff);
    const span = n * WINDOW_GAP + 0.6;
    const stripes = Math.ceil(span / 1.4);
    for (let i = 0; i < stripes; i++) b.box(cx - span / 2 + (i + 0.5) * (span / stripes), 4, wall - 1.1, span / stripes, 0.22, 2.2, i % 2 ? PAL.snow : red);
    b.box(cx, 1.2, wall - 0.3, span, 0.25, 0.7, PAL.woodLight);
    // The line is roped off down both sides, from the windows out past where it forms up: wide
    // enough at the wall for every window, narrowing to the four-abreast line behind.
    const desk = BASE_SPOT.z - VILLAGE_DESK.z;
    const front = desk - WINDOW_STAND + 1.1, neck = desk - LINE_BACK + 0.9, back = desk - LINE_BACK - TICKET_ROPED_ROWS * TICKET_ROW_GAP;
    const lane = (TICKET_COLS * TICKET_COL_GAP) / 2 + 0.6, wide = Math.max(lane, (n * WINDOW_GAP) / 2 + 0.5);
    for (const side of [-1, 1]) {
      const pts: [number, number][] = [[cx + side * wide, front], [cx + side * wide, desk - WINDOW_STAND - 1], [cx + side * lane, neck]];
      for (let z = neck - 3; z > back + 1; z -= 3) pts.push([cx + side * lane, z]);
      pts.push([cx + side * lane, back]);
      pts.forEach(([px, pz], i) => {
        b.box(px, -1, pz, 0.2, 2.3, 0.2, PAL.steelDark, red);
        if (i > 0) b.beam([pts[i - 1][0], 1.15, pts[i - 1][1]], [px, 1.15, pz], 0.1, red);
      });
    }
    // Toilets round the side.
    for (const [sz, col] of [[-2.2, 0x3d7dd9], [2.2, 0xe06c9f]] as [number, number][]) {
      b.box(-11.1, 0.9, sz, 0.16, 2.7, 1.6, PAL.woodDark);
      b.box(-11.15, 3.75, sz, 0.12, 0.9, 1.1, col);
    }
    if (level >= 2) {
      // A canteen wing with a sun deck out front.
      b.at(-15.5, 0, 2.5, Math.PI / 2);
      w.at(-15.5, 0, 2.5, Math.PI / 2);
      chalet(m, { sx: 13, sz: 10, wallH: 5.4, roofH: 4.2, chimney: true });
      b.at(0, 0, 0);
      w.at(0, 0, 0);
      b.box(-2, -8, 10, 18, 9, 7, PAL.woodLight);
      fence(b, -11, 13.4, 7, 13.4);
      fence(b, 7, 13.4, 7, 6.6);
      for (const tx of [-7, -1, 4]) {
        b.box(tx, 1, 10, 2.4, 1.1, 1.3, PAL.wood, PAL.snow);
        b.box(tx, 1, 8.7, 2.4, 0.6, 0.5, PAL.woodDark);
        b.box(tx, 1, 11.3, 2.4, 0.6, 0.5, PAL.woodDark);
      }
    }
    if (level >= 3) {
      // A second wing and a clock tower.
      b.at(15.5, 0, 3, -Math.PI / 2);
      w.at(15.5, 0, 3, -Math.PI / 2);
      chalet(m, { sx: 14, sz: 10, wallH: 8, roofH: 5, storeys: 2, chimney: false });
      b.at(0, 0, 0);
      w.at(0, 0, 0);
      b.box(-5, 0.9, 0, 4, 19, 4, PAL.wood);
      b.gable(-5, 19.8, 0, 5.4, 3.6, 5.4, PAL.snow, PAL.woodDark);
      for (const [dx, dz, sx, sz] of [[0, 2.06, 2.2, 0.1], [0, -2.06, 2.2, 0.1], [2.06, 0, 0.1, 2.2], [-2.06, 0, 0.1, 2.2]]) w.box(-5 + dx, 16, dz, sx, 2.2, sz, 0xffffff);
      for (const tx of [-9, 9]) lamp(m, tx, 15);
      firePit(m, 11.5, 11);
    }
  } else if (type === 'lodge') {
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
  } else if (type === 'hire') {
    // A rental shop: a glazed front, racks of skis and boards leaning outside, a big sign on the roof.
    chalet(m, { sx: 10, sz: 7, wallH: 4, roofH: 2.8, chimney: false, wall: PAL.woodLight });
    w.box(-2.6, 1.4, 3.6, 3.4, 2.2, 0.16, 0xffffff);
    w.box(2.6, 1.4, 3.6, 3.4, 2.2, 0.16, 0xffffff);
    b.box(0, 4.2, 3.75, 9, 1.1, 0.25, accent);
    b.box(0, -6, 5.6, 11.5, 6.4, 4, PAL.concrete, PAL.snow);
    const gear = [0xe5484d, 0xf7d046, 0x2fa3d9, 0x3fb68b, 0xa35bd6, 0xff7f50, 0xffffff, 0x30c5c0];
    for (const side of [-1, 1]) {
      // A rail to lean them on, then skis in pairs and a couple of boards.
      b.beam([side * 1.6, 2.6, 5.6], [side * 5.2, 2.6, 5.6], 0.14, PAL.steelDark);
      for (const px of [1.6, 5.2]) b.box(side * px, 0.4, 5.6, 0.16, 2.3, 0.16, PAL.steelDark);
      for (let i = 0; i < 6; i++) {
        const x = side * (2 + i * 0.58);
        if (i < 4) b.beam([x, 0.45, 6.3], [x, 3.7, 5.55], 0.13, gear[(i + (side > 0 ? 4 : 0)) % gear.length]);
        else b.box(x, 0.45, 5.9, 0.5, 2.6, 0.12, gear[(i + 3) % gear.length]);
      }
    }
  } else if (type === 'school') {
    // The ski school: a meeting-point flag, a bell, and a line of little cones for the snake of beginners.
    chalet(m, { sx: 11, sz: 8, wallH: 4.2, roofH: 3, chimney: true, wall: 0xc6533f });
    b.box(0, 4.3, 4.25, 7, 1, 0.25, PAL.snow);
    b.box(0, 4.45, 4.3, 5.4, 0.3, 0.25, accent);
    w.box(-3.4, 1.5, 4.1, 2.4, 1.8, 0.16, 0xffffff);
    w.box(3.4, 1.5, 4.1, 2.4, 1.8, 0.16, 0xffffff);
    b.cyl(-7, -2, 4.5, 0.18, 11, 5, PAL.steelDark);
    b.box(-5.7, 7.2, 4.5, 2.4, 1.5, 0.12, accent);
    b.box(-5.7, 7.65, 4.56, 2.4, 0.5, 0.06, PAL.snow);
    b.box(7, -2, 5, 0.3, 4.6, 0.3, PAL.woodDark);
    b.beam([7, 2.6, 5], [7, 2.6, 6.2], 0.16, PAL.woodDark);
    b.cyl(7, 1.7, 6.2, 0.36, 0.7, 6, 0xf2c94c, 0.16);
    for (let i = 0; i < 5; i++) b.cyl(-4 + i * 2, 0, 8.5 + (i % 2) * 1.6, 0.42, 1, 6, i % 2 ? accent : 0xf2a03d, 0.08);
  } else if (type === 'chalet') {
    // A two-storey ski lodge: balcony across the front, shutters, a woodpile and skis by the door.
    chalet(m, { sx: 12, sz: 9.5, wallH: 7.4, roofH: 6, storeys: 2, chimney: true });
    b.box(0, 4.3, 5.7, 12.6, 0.35, 2, PAL.woodLight, PAL.snow);
    fence(b.at(0, 4.65, 0), -6.1, 6.5, 6.1, 6.5);
    b.at(0, 0, 0);
    for (const px of [-5.9, 5.9]) b.box(px, -3, 6.5, 0.4, 7.4, 0.4, PAL.woodDark);
    for (const sx of [-4.2, 4.2]) for (const side of [-1, 1]) b.box(sx + side * 1.05, 5.3, 4.86, 0.5, 1.7, 0.1, accent);
    b.box(-7.2, -2, -1, 1.6, 4, 4.5, PAL.wood, PAL.snow);
    for (let i = 0; i < 3; i++) b.beam([2.2 + i * 0.4, 0.9, 5.2], [2.2 + i * 0.4, 3.6, 4.95], 0.12, [0xe5484d, 0x2fa3d9, 0xf7d046][i]);
    lamp(m, 5.2, 7.6);
  } else if (type === 'hotel') {
    // The big one: four floors of lit windows, a wing, a porte-cochère and its name up in lights.
    const cream = 0xe6dccb;
    b.at(0, 0, -2);
    w.at(0, 0, -2);
    chalet(m, { sx: 26, sz: 11, wallH: 14, roofH: 6.5, storeys: 4, chimney: true, wall: cream });
    // Balcony rails under each upper floor.
    for (let f = 1; f < 4; f++) b.box(0, 0.9 + f * 3.5 - 0.3, 5.9, 25, 0.3, 1, PAL.woodDark, PAL.snow);
    b.at(11, 0, 4.5, Math.PI / 2);
    w.at(11, 0, 4.5, Math.PI / 2);
    chalet(m, { sx: 9, sz: 9, wallH: 9, roofH: 4.5, storeys: 2, chimney: false, wall: cream });
    b.at(0, 0, 0);
    w.at(0, 0, 0);
    // Entrance canopy on posts, with steps and a doormat of red carpet.
    b.box(-3, 4.2, 6.6, 9, 0.5, 6, accent, PAL.snow);
    for (const [px, pz] of [[-7, 9.2], [1, 9.2]]) b.box(px, -3, pz, 0.5, 7.4, 0.5, PAL.woodDark);
    b.box(-3, -8, 6.6, 9.6, 8.6, 6.4, PAL.concrete);
    b.box(-3, 0.6, 6.4, 3, 0.1, 5.4, 0xb23a3a);
    w.box(-3, 1.2, 3.62, 3.4, 2.6, 0.16, 0xffffff);
    // Sign on the ridge.
    b.box(-4, 20.6, -2, 11, 2, 0.4, PAL.steelDark);
    w.box(-4, 20.9, -1.76, 9.6, 1.3, 0.1, 0xffffff);
    lamp(m, -9, 10.5);
    lamp(m, 3, 10.5);
    firePit(m, 8.5, 11);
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
  // (The base lodge at the heart of the village is a building in its own right: see `buildingModel`.)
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

/** A snowmobile. Origin on the snow under the seat; +Z is forward. Its rider is drawn separately, so it can stand empty. */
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
  return b.build();
}

/** Someone riding a snowmobile, in staff blue. Same origin as the snowmobile. */
export function riderGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const dark = 0x20242e;
  b.box(0, 1.5, -0.45, 1.15, 1.4, 0.8, 0x2f6fb5);
  b.box(-0.7, 1.9, 0.15, 0.3, 0.3, 1.1, 0x2f6fb5);
  b.box(0.7, 1.9, 0.15, 0.3, 0.3, 1.1, 0x2f6fb5);
  b.box(0, 2.9, -0.45, 0.7, 0.6, 0.7, 0x20242e);
  b.box(-0.45, 0.7, -0.2, 0.4, 0.9, 0.9, dark);
  b.box(0.45, 0.7, -0.2, 0.4, 0.9, 0.9, dark);
  return b.build();
}

/** An operator on their feet: staff-blue jacket with a hi-vis band, dark trousers, a beanie and a radio. */
export function operatorGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const blue = 0x2f6fb5, dark = 0x20242e;
  b.box(-0.3, 0, 0, 0.45, 1.3, 0.55, dark);
  b.box(0.3, 0, 0, 0.45, 1.3, 0.55, dark);
  b.box(0, 1.3, 0, 1.25, 1.5, 0.85, blue);
  b.box(0, 1.75, 0, 1.3, 0.28, 0.9, 0xd8f24a);
  b.box(-0.82, 1.5, 0.05, 0.38, 1.2, 0.45, blue);
  b.box(0.82, 1.5, 0.05, 0.38, 1.2, 0.45, blue);
  b.box(0, 2.8, 0, 0.72, 0.5, 0.7, PAL.skin);
  b.box(0, 3.25, 0, 0.82, 0.42, 0.82, dark);
  b.box(0.5, 2.3, 0.45, 0.22, 0.4, 0.14, dark);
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

/** Width a carrier needs to swing past a station leg. */
const sweep = (lift: Lift) => Math.max(2.7, (lift.seats * 1.15) / 2 + 1);

/** A sheave train: a rocker beam with a row of wheels the rope runs over (or under). */
function sheaves(b: MeshBuilder, x: number, y: number, z: number, len: number, wheels: number) {
  b.box(x, y, z, 0.3, 0.3, len, PAL.steelDark);
  for (let k = 0; k < wheels; k++) b.box(x, y - 0.32, z - len / 2 + ((k + 0.5) * len) / wheels, 0.5, 0.46, 0.46, 0x2a2e36);
}

/**
 * One end of a lift. The local frame has +Z pointing away from the line, so the line arrives from -Z;
 * `up` is the side (+1 or -1 in X) that the uphill rope runs on.
 *
 * Aerial lifts bring the rope down to a low terminal: carriers come in, swing half a turn around the
 * bullwheel and leave. At the bottom riders wait behind the wheel, then slide forward to the load
 * board and sit as the next chair comes round behind them. At the top they stand up short of the
 * wheel and slide straight off down a ramp while the empty chair goes round.
 */
function station(m: Model, lift: Lift, top: boolean) {
  const { body: b, glow: w } = m;
  const s = lift.plan.supports;
  const sup = top ? s[s.length - 1] : s[0];
  const h = sup.top - sup.ground;
  const g = lift.gauge;
  const key = lift.type.key;
  const rot = yawOf(lift) + (top ? 0 : Math.PI);
  const up = top ? -1 : 1;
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
  if (lift.type.surface) {
    // T-bars and rope tows: a mast and return wheel, a hut, and a board to stand on.
    b.box(0, -8, 1, g + 7, 8.4, 9, PAL.concrete, PAL.snow);
    b.cyl(0, 0, 2.4, 0.45, h + 0.6, 6, PAL.steel);
    b.box(0, h + 0.5, 1.2, 0.5, 0.4, 2.8, PAL.steelDark);
    b.disc(0, h, 0, g / 2, 0.3, 10, PAL.steelDark);
    b.box(0, h + 0.3, 0, 1.2, 0.6, 1.2, lift.color, PAL.snow);
    b.box(-up * (g / 2 + 3), 0.4, 0, 2.8, 2.9, 2.8, PAL.wood, PAL.snow);
    w.box(-up * (g / 2 + 3), 1.9, -1.45, 1.4, 1, 0.14, 0xffffff);
    if (!top) {
      b.box((up * g) / 2, 0.4, -LOAD_AT, 3, 0.1, 2.4, 0x39414f);
      b.box((up * g) / 2, 0.5, -LOAD_AT + 1.3, 3, 0.04, 0.3, 0xd94a3d);
    }
    return;
  }

  const clear = sweep(lift);
  const leg = g / 2 + clear;
  const detach = lift.detaches;
  const cabin = lift.type.family === 'cabin';
  const wide = leg * 2 + 1.6;
  // Hard-standing: under the terminal, the loading or unloading area, and out to the queue.
  const term = lift.plan.terminal;
  const padBack = top ? g / 2 + 2 : g / 2 + 1.2;
  const padFront = Math.max(8, term + 2);
  b.box(0, -10, (padBack - padFront) / 2, wide + 3, 10.4, padBack + padFront, PAL.concrete, PAL.snow);

  // Bullwheel, spoked, with its hub in the lift's colour.
  b.disc(0, h, 0, g / 2, 0.3, 14, PAL.steelDark);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI;
    b.beam([Math.cos(a) * (g / 2 - 0.2), h + 0.36, Math.sin(a) * (g / 2 - 0.2)], [-Math.cos(a) * (g / 2 - 0.2), h + 0.36, -Math.sin(a) * (g / 2 - 0.2)], 0.2, PAL.steel);
  }
  b.cyl(0, h + 0.3, 0, 0.7, 1, 8, lift.color);

  if (!detach) {
    // Fixed grip: the wheel hangs from a portal frame that the chairs swing through.
    for (const sx of [-1, 1]) {
      b.cyl(sx * leg, 0.4, 1.4, 0.55, h + 1.4, 6, PAL.steel);
      b.beam([sx * leg, 0.6, 3.6], [sx * leg, h + 0.6, 1.4], 0.26, PAL.steelDark);
      b.box(sx * leg, 0.4, 3.6, 0.9, 0.5, 0.9, PAL.concrete);
    }
    b.box(0, h + 1.5, 1.4, leg * 2 + 1.2, 0.8, 1, PAL.steelDark);
    b.box(0, h + 1.3, 0.3, 0.8, 0.5, 2.6, PAL.steelDark);
    // Drive (or, at the top, the tensioning carriage) on the crossbeam.
    b.box(0, h + 2.3, 1.4, top ? 2.2 : 3.4, top ? 1.1 : 1.9, top ? 2 : 2.8, lift.color, PAL.snow);
    if (!top) for (let k = 0; k < 3; k++) b.box(1.72, h + 2.7 + k * 0.4, 1.4, 0.06, 0.16, 2.2, PAL.steelDark);
    // The nose: an arm out over the line with the sheaves that feed the rope on and off the wheel.
    b.box(0, h + 1.3, -2.4, 0.6, 0.5, 3.4, PAL.steelDark);
    b.box(0, h + 1.1, -4, g + 1.4, 0.4, 0.6, PAL.steelDark);
    for (const sx of [-1, 1]) sheaves(b, (sx * g) / 2, h + 0.45, -4, 2.6, 3);
  } else {
    // Detachable: a long terminal over the line. Grips let go on the way in, banks of tyres slow the
    // carriers to a crawl, carry them round the end and fling them back up to line speed on the way out.
    const z0 = g / 2 + 2.4, z1 = -term;
    const zc = (z0 + z1) / 2, len = z0 - z1;
    const roofY = h + (cabin ? 3.4 : 1.7);
    for (const z of [1.2, z1 + 3]) {
      for (const sx of [-1, 1]) b.cyl(sx * (leg + 0.3), 0.4, z, 0.6, roofY - 0.4, 6, PAL.steel);
      b.box(0, roofY - 0.5, z, (leg + 0.3) * 2 + 1, 0.6, 0.9, PAL.steelDark);
    }
    b.box(0, roofY, zc, wide + 1.2, 2.2, len, lift.color, PAL.snow);
    b.box(0, roofY - 0.35, zc, wide, 0.4, len - 1, PAL.steelDark);
    // Rounded nose at the back and an open mouth facing the line.
    b.cyl(0, roofY, z0 - 0.6, (wide + 1.2) / 2, 2.2, 10, lift.color, (wide + 1.2) / 2, PAL.snow);
    b.box(0, roofY + 0.5, z1 - 0.2, wide + 1.6, 1.2, 0.5, PAL.steelDark);
    for (const sx of [-1, 1]) {
      // Glazing down each flank, and the tyre banks underneath it.
      b.box(sx * (wide / 2 + 0.62), roofY + 0.5, zc, 0.1, 1.2, len - 4, PAL.glassDark);
      for (let i = 0; i < 6; i++) w.box(sx * (wide / 2 + 0.7), roofY + 0.75, z1 + 3 + (i * (len - 6)) / 5, 0.08, 0.5, 1.4, 0xffffff);
      b.box((sx * g) / 2, roofY - 0.75, (z1 + 0.6) / 2, 0.34, 0.3, -z1 + 0.6, PAL.steelDark);
      for (let z = z1 + 0.7; z < 0.5; z += 1.15) b.box((sx * g) / 2, roofY - 1.15, z, 0.62, 0.62, 0.62, 0x22262d);
    }
    for (let k = 1; k < 6; k++) {
      const a = (k / 6) * Math.PI;
      b.box(Math.cos(a) * (g / 2), roofY - 1.15, Math.sin(a) * (g / 2), 0.62, 0.62, 0.62, 0x22262d);
    }
    b.cyl(0, h + 1.2, 0, 0.3, roofY - h - 1.5, 6, PAL.steelDark);
    // At the mouth, hold-down sheaves bend the rope from level to its climb up the hill.
    b.box(0, h + 1, z1 + 0.6, g + 1.4, 0.4, 0.6, PAL.steelDark);
    for (const sx of [-1, 1]) sheaves(b, (sx * g) / 2, h + 0.45, z1 + 0.6, 3.2, 4);
  }

  // Operator's hut, beside the loading or unloading point with a window on to it.
  // (On a lift with singles and ski school lanes it stands further out, clear of where they come through.)
  const hx = up * (leg + 3.4 + (!top && lift.sideLanes ? QUEUE_LANE_GAP * 2 : 0));
  b.box(hx, 0.4, -1.5, 3.6, 3.4, 3.6, PAL.wood, PAL.snow);
  b.box(hx, 3.8, -1.5, 4.2, 0.3, 4.2, lift.color, PAL.snow);
  w.box(hx - up * 1.85, 2, -1.5, 0.14, 1.2, 2.2, 0xffffff);
  w.box(hx, 2, -3.35, 1.8, 1.2, 0.14, 0xffffff);

  if (!top && lift.has('bubble')) {
    // Chair barn: a siding off the terminal where the bubble chairs spend the night.
    const bx = -up * (leg + 7.5);
    b.box(bx, 0.4, -7, 9, 5.6, 18, 0xcfd6e0, PAL.snow);
    b.gable(bx, 6, -7, 9.6, 2, 18.6, lift.color, 0xcfd6e0);
    b.box(bx + up * 4.56, 0.4, -7, 0.12, 4.2, 6, 0x8a93a0);
    for (let k = 0; k < 5; k++) b.box(bx + up * 4.64, 0.9 + k * 0.8, -7, 0.06, 0.08, 6, 0x59616e);
    b.beam([bx + up * 4.5, h + 0.4, -7], [(-up * g) / 2, h + 0.4, -7], 0.22, PAL.steelDark);
  }
  if (!top) {
    // Where the deck stands above the snow, a ramp carries the queue up to it. On level ground it lies buried.
    const x0 = g / 2 + 3.4 + (lift.sideLanes ? QUEUE_LANE_GAP * 2 : 0), x1 = g / 2 - QUEUE_LANE_GAP * (QUEUE_FENCED_LANES + 1) - 1.5;
    const rz0 = g / 2 + 1.2, rz1 = rz0 + 50, y1 = 0.4 - 50 * RAMP_GRADE;
    b.quad([x0, 0.4, rz0], [x1, 0.4, rz0], [x1, y1, rz1], [x0, y1, rz1], PAL.snow);
    b.quad([x1, 0.4, rz0], [x1, -12, rz0], [x1, -12, rz1], [x1, y1, rz1], 0xdfe6f0);
    b.quad([x0, 0.4, rz0], [x0, y1, rz1], [x0, -12, rz1], [x0, -12, rz0], 0xdfe6f0);
  }
  if (top) unloadArea(m, lift, leg);
  else loadArea(m, lift);
}

/**
 * The bottom station's working area: the "wait here" gates at the front of the queue, the load
 * board the chair scoops riders off, and the ticket readers at the mouth of the maze.
 */
function loadArea(m: Model, lift: Lift) {
  const { body: b, glow: w } = m;
  const g = lift.gauge;
  const x = g / 2;
  const cabin = lift.type.family === 'cabin';
  const width = Math.max(3.4, lift.seats * 1.15 + 0.8);
  const wait = lift.queueStart - 1.5;
  if (lift.has('loader') && !lift.detaches) {
    // Loading carpet: a belt from the gates to past the board, running at about a third of chair speed.
    const len = wait + LOAD_AT + 3;
    b.box(x, 0.4, (wait - LOAD_AT - 3) / 2, width, 0.2, len, 0x2b3038);
    for (const sx of [-1, 1]) b.box(x + (sx * width) / 2, 0.4, (wait - LOAD_AT - 3) / 2, 0.22, 0.36, len, 0xf2c94c);
    for (let z = -LOAD_AT - 2.5; z < wait; z += 1.3) b.box(x, 0.61, z, width - 0.3, 0.03, 0.18, 0x59616e);
  } else {
    b.box(x, 0.4, -LOAD_AT, width + 0.6, 0.1, cabin ? 6 : 3.2, 0x39414f);
  }
  // "Load here": the red board riders stop on. "Wait here": yellow, behind where the chairs swing round.
  b.box(x, 0.52, -LOAD_AT + 0.9, width + 0.6, 0.05, 0.42, 0xd94a3d);
  b.box(x, 0.45, wait + 0.5, width, 0.05, 0.36, 0xf2c94c);
  // Timing gates: a paddle per rider that drops open as each chair goes by.
  const gates = Math.min(lift.seats, Math.max(2, Math.round(width / 1.5)));
  for (let i = 0; i <= gates; i++) {
    const gx = x - width / 2 + (i * width) / gates;
    b.box(gx, 0.4, wait, 0.28, 1.5, 0.5, PAL.steelDark, lift.color);
    if (i < gates) w.box(gx + 0.02, 1.75, wait - 0.28, 0.2, 0.2, 0.1, 0x9dffc0);
  }
  // Side boards funnel riders from the gates to the board.
  for (const sx of [-1, 1]) {
    const fx = x + sx * (width / 2 + 0.6);
    if (sx > 0 && lift.sideLanes) {
      // Singles and ski school come in from this side: the board swings wide to let them through,
      // and each lane has its own "wait here" line.
      const wide = x + QUEUE_LANE_GAP * 2.5;
      b.box(wide, 0.4, wait + 1.1, 0.16, 1.1, 0.16, PAL.steelDark);
      b.box(fx, 0.4, -LOAD_AT - 0.8, 0.16, 1.1, 0.16, PAL.steelDark);
      b.beam([wide, 1.3, wait + 1.1], [fx, 1.3, -LOAD_AT - 0.8], 0.11, 0xf2a03d);
      b.box(x + QUEUE_LANE_GAP, 0.45, wait + 1.9, QUEUE_LANE_GAP - 0.8, 0.05, 0.36, 0xf2c94c);
      b.box(x + QUEUE_LANE_GAP * 2, 0.45, wait + 1.9, QUEUE_LANE_GAP - 0.8, 0.05, 0.36, 0x3d7dd9);
      continue;
    }
    for (const fz of [wait - 0.4, (wait - LOAD_AT) / 2, -LOAD_AT - 0.8]) b.box(fx, 0.4, fz, 0.16, 1.1, 0.16, PAL.steelDark);
    b.beam([fx, 1.3, wait - 0.4], [fx, 1.3, -LOAD_AT - 0.8], 0.11, 0xf2a03d);
  }
  // Stop/go light the operator watches.
  b.cyl(x + width / 2 + 1.3, 0.4, -LOAD_AT - 1.2, 0.12, 3.1, 5, PAL.steelDark);
  b.box(x + width / 2 + 1.3, 3.3, -LOAD_AT - 1.2, 0.5, 0.9, 0.3, PAL.steelDark);
  w.box(x + width / 2 + 1.3, 3.6, -LOAD_AT - 1.02, 0.3, 0.3, 0.08, 0x9dffc0);

  // Ticket readers where the maze begins: the far end of the last fenced lane.
  const lane = QUEUE_FENCED_LANES - 1;
  const ex = g / 2 - lane * QUEUE_LANE_GAP;
  const ez = lift.queueStart + (QUEUE_ROWS - 1) * QUEUE_ROW_GAP + 2.6;
  const span = QUEUE_LANE_GAP;
  for (let i = 0; i <= 2; i++) {
    const tx = ex - span / 2 + (i * span) / 2;
    b.box(tx, -1.6, ez, 0.34, 3.4, 1.1, PAL.steelDark, lift.color);
    w.box(tx, 1.9, ez + 0.5, 0.2, 0.2, 0.12, 0x9dffc0);
  }
  for (const tx of [ex - span / 2 - 0.4, ex + span / 2 + 0.4]) b.cyl(tx, -1.6, ez, 0.15, 5.6, 5, PAL.steelDark);
  b.box(ex, 3.5, ez, span + 1.6, 0.9, 0.28, lift.color, PAL.snow);
  w.box(ex, 3.8, ez + 0.17, span * 0.7, 0.3, 0.08, 0xffffff);
}

/** One gate paddle: where its hinge is in the world, which way it lies when shut, and what opens it. */
export interface GatePaddle {
  x: number;
  y: number;
  z: number;
  /** Heading of the closed paddle, from hinge to tip. */
  rot: number;
  len: number;
  /** A timing gate at the wait line, or ticket turnstile 0 or 1 at the mouth of the maze. */
  kind: 'time' | 'scan';
  index: number;
}

/**
 * The moving parts of a lift's gates, matching the posts `loadArea` builds: a paddle per rider at
 * the wait line and two ticket turnstiles where the queue maze begins.
 */
export function gatePaddles(lift: Lift): GatePaddle[] {
  if (lift.type.surface) return [];
  const sup = lift.plan.supports[0];
  const rot = yawOf(lift) + Math.PI;
  const c = Math.cos(rot), sn = Math.sin(rot);
  const place = (lx: number, ly: number, lz: number, len: number, kind: GatePaddle['kind'], index: number): GatePaddle =>
    ({ x: sup.x + lx * c + lz * sn, y: sup.ground + ly, z: sup.z - lx * sn + lz * c, rot, len, kind, index });
  const out: GatePaddle[] = [];
  const x = lift.gauge / 2;
  const width = Math.max(3.4, lift.seats * 1.15 + 0.8);
  const wait = lift.queueStart - 1.5;
  const gates = Math.min(lift.seats, Math.max(2, Math.round(width / 1.5)));
  for (let i = 0; i < gates; i++) out.push(place(x - width / 2 + (i * width) / gates + 0.16, 1.25, wait, width / gates - 0.4, 'time', i));
  const ex = lift.gauge / 2 - (QUEUE_FENCED_LANES - 1) * QUEUE_LANE_GAP;
  const ez = lift.queueStart + (QUEUE_ROWS - 1) * QUEUE_ROW_GAP + 2.6;
  for (let i = 0; i < 2; i++) out.push(place(ex - QUEUE_LANE_GAP / 2 + (i * QUEUE_LANE_GAP) / 2 + 0.2, 1.1, ez, QUEUE_LANE_GAP / 2 - 0.45, 'scan', i));
  return out;
}

/** A gate paddle one unit long, hinged at the origin and lying along +X. */
export function paddleGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.box(0.5, -0.07, 0, 1, 0.14, 0.1, 0xf2c94c);
  b.box(0.92, -0.1, 0, 0.16, 0.2, 0.14, 0xd94a3d);
  return b.build();
}

/**
 * Prints in the snow, lying flat with the animal's direction of travel along +Z. They are drawn
 * white and multiplied on to the snow, so the renderer fades them by tinting towards white.
 */
export function trackGeometry(kind: 'wombat' | 'kangaroo' | 'emu'): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const w = 0xffffff;
  if (kind === 'wombat') {
    // A waddle: fore and hind paws close together on each side, the sides staggered.
    for (const [sx, sz] of [[-0.42, 0.28], [0.42, -0.28]]) {
      b.cyl(sx, 0, sz, 0.24, 0.02, 6, w);
      b.cyl(sx * 1.1, 0, sz - 0.5, 0.2, 0.02, 6, w);
    }
  } else if (kind === 'kangaroo') {
    // Two long hind feet landing together, and the mark of the tail behind them.
    for (const sx of [-0.42, 0.42]) {
      b.box(sx, 0, 0.2, 0.3, 0.02, 1.25, w);
      b.box(sx, 0, 0.95, 0.2, 0.02, 0.3, w);
    }
    b.box(0, 0, -1.1, 0.16, 0.02, 0.9, w);
  } else {
    // Three toes.
    b.beam([0, 0.01, -0.1], [0, 0.01, 0.85], 0.15, w);
    b.beam([0, 0.01, -0.05], [-0.45, 0.01, 0.6], 0.13, w);
    b.beam([0, 0.01, -0.05], [0.45, 0.01, 0.6], 0.13, w);
  }
  return b.build();
}

/**
 * The top station's unloading area: the line riders stand up on, short of the bullwheel, and a
 * ramp that carries them straight ahead and down, away from the chairs going round behind them.
 */
function unloadArea(m: Model, lift: Lift, leg: number) {
  const { body: b, glow: w } = m;
  const g = lift.gauge;
  const x = -g / 2;
  const width = Math.max(3.4, lift.seats * 1.15 + 0.8);
  b.box(x, 0.42, -UNLOAD_AT, width + 0.4, 0.06, 0.45, 0xd94a3d);
  b.box(x, 0.4, -UNLOAD_AT + 1.6, width + 0.4, 0.08, 2.8, 0x39414f);
  // The ramp begins at the unload line, where the rope breaks over: riders stand and it falls away under them.
  const z0 = -UNLOAD_AT + 1.2, z1 = g / 2 + 13, half = leg + 0.6, drop = 2.4;
  b.quad([half, 0.42, z0], [-half, 0.42, z0], [-half - 2, 0.42 - drop, z1], [half + 2, 0.42 - drop, z1], PAL.snow);
  b.quad([-half, 0.42, z0], [-half - 2, 0.42 - drop, z1], [-half - 2, -9, z1], [-half, -9, z0], 0xdfe6f0);
  b.quad([half + 2, 0.42 - drop, z1], [half, 0.42, z0], [half, -9, z0], [half + 2, -9, z1], 0xdfe6f0);
  b.quad([-half - 2, 0.42 - drop, z1], [half + 2, 0.42 - drop, z1], [half + 2, -9, z1], [-half - 2, -9, z1], 0xdfe6f0);
  // Stop gate: a wand hanging just past the unload line that halts the lift if anyone rides on into it.
  b.cyl(x - width / 2 - 0.5, 0.4, -UNLOAD_AT + 2.6, 0.1, 2.6, 5, PAL.steelDark);
  b.box(x, 2.85, -UNLOAD_AT + 2.6, width + 1, 0.1, 0.1, PAL.steelDark);
  for (let k = 0; k < 3; k++) b.box(x - width / 3 + (k * width) / 3, 1.9, -UNLOAD_AT + 2.6, 0.08, 0.95, 0.08, 0xd94a3d);
  // Catch net beyond the unload line on the side the empty chairs swing away to.
  for (const fz of [-4, 0, 4]) b.box(half, 0.4, fz, 0.18, 1.8, 0.18, 0xf2a03d);
  for (const y of [1.3, 2]) b.beam([half, y, -4], [half, y, 4], 0.1, 0xf2a03d);
  // "Unload here" board on a gantry riders pass under on the way in.
  for (const sx of [-1, 1]) b.cyl(x + sx * (width / 2 + 0.8), 0.4, -UNLOAD_AT - 4, 0.13, 3.9, 5, PAL.steelDark);
  b.box(x, 3.7, -UNLOAD_AT - 4, width + 2, 0.8, 0.24, lift.color, PAL.snow);
  w.box(x, 3.95, -UNLOAD_AT - 4.14, width * 0.6, 0.28, 0.08, 0xffffff);
}

/** Rope-and-post fences marking the switchback lanes of the lift queue. */
function queueFences(b: MeshBuilder, lift: Lift, height: (x: number, z: number) => number) {
  b.at(0, 0, 0);
  const sideX = -lift.dirZ, sideZ = lift.dirX;
  const near = lift.queueStart - 0.6, far = lift.queueStart + (QUEUE_ROWS - 1) * QUEUE_ROW_GAP + 1.6;
  const at = (back: number, side: number): [number, number, number] => {
    const x = lift.a.x - lift.dirX * back + sideX * side, z = lift.a.z - lift.dirZ * back + sideZ * side;
    return [x, height(x, z), z];
  };
  const run = (back0: number, side0: number, back1: number, side1: number, rope = 0xf2a03d) => {
    const posts = Math.max(1, Math.round(Math.hypot(back1 - back0, side1 - side0) / 4.2));
    let prev: [number, number, number] | null = null;
    for (let i = 0; i <= posts; i++) {
      const p = at(back0 + ((back1 - back0) * i) / posts, side0 + ((side1 - side0) * i) / posts);
      b.box(p[0], p[1] - 1, p[2], 0.26, 2.5, 0.26, PAL.woodDark, rope);
      if (prev) b.beam([prev[0], prev[1] + 1.25, prev[2]], [p[0], p[1] + 1.25, p[2]], 0.12, rope);
      prev = p;
    }
  };
  const fenceAt = (k: number) => lift.gauge * 0.5 + QUEUE_LANE_GAP * 0.5 - k * QUEUE_LANE_GAP;
  // One fence either side of each lane. An inner fence stops short at the end the line turns round.
  for (let k = 0; k <= QUEUE_FENCED_LANES; k++) {
    const inner = k > 0 && k < QUEUE_FENCED_LANES;
    run(inner && k % 2 === 0 ? near + 3.4 : near, fenceAt(k), inner && k % 2 === 1 ? far - 3.4 : far, fenceAt(k));
  }
  // Each turn is closed off across its end, so the maze is one fenced path from the turnstiles to
  // the wait line: lanes 0 and 1 at the far end, 1 and 2 at the station end, and so on.
  for (let k = 0; k + 2 <= QUEUE_FENCED_LANES; k++) {
    const end = k % 2 === 0 ? far : near;
    run(end, fenceAt(k), end, fenceAt(k + 2));
  }
  if (!lift.sideLanes) return;
  // The singles lane and the ski school lane: straight, on the operator's side of the maze, each
  // with its own colour of rope and a board over the way in.
  const lanes: [number, number, number][] = [[-1, 0xf2c94c, 0x1d2433], [-2, 0x3d7dd9, 0xffffff]];
  for (const [k, colour, ink] of lanes) {
    run(near, fenceAt(k), far, fenceAt(k), colour);
    const mid = (fenceAt(k) + fenceAt(k + 1)) / 2;
    const l = at(far + 1.2, fenceAt(k + 1) - 0.3), r = at(far + 1.2, fenceAt(k) + 0.3), c = at(far + 1.2, mid);
    for (const p of [l, r]) b.box(p[0], p[1] - 1, p[2], 0.3, 5.2, 0.3, PAL.steelDark);
    b.beam([l[0], l[1] + 3.8, l[2]], [r[0], r[1] + 3.8, r[2]], 0.9, colour);
    // (A stripe for the lettering: one bar for singles, two for a class.)
    const bars = k === -1 ? 1 : 2;
    for (let i = 0; i < bars; i++) {
      const o = (i - (bars - 1) / 2) * 0.9;
      b.box(c[0] + sideX * o - lift.dirX * 0.47, Math.max(l[1], r[1]) + 3.5, c[2] + sideZ * o - lift.dirZ * 0.47, 0.34, 0.6, 0.34, ink);
    }
  }
}

/**
 * Where a piste runs past a terminal: bamboo poles and a rope down both sides and round the mouth,
 * with a pennant on every other pole, so skiers go round the machinery rather than through it.
 */
function terminalRope(b: MeshBuilder, lift: Lift, top: boolean, height: (x: number, z: number) => number) {
  b.at(0, 0, 0);
  const sideX = -lift.dirZ, sideZ = lift.dirX;
  const o = top ? lift.b : lift.a, sgn = top ? -1 : 1;
  const half = lift.gauge * 0.5 + 3.4, reach = Math.max(8, lift.plan.terminal) + 2.5;
  const at = (along: number, side: number): [number, number, number] => {
    const x = o.x + lift.dirX * sgn * along + sideX * side, z = o.z + lift.dirZ * sgn * along + sideZ * side;
    return [x, height(x, z), z];
  };
  // Down one side, across the mouth, and back up the other.
  const line: [number, number, number][] = [];
  const n = Math.max(2, Math.round((reach + 3) / 4));
  for (let i = 0; i <= n; i++) line.push(at(-3 + ((reach + 3) * i) / n, half));
  line.push(at(reach + 1.6, half * 0.45), at(reach + 1.6, -half * 0.45));
  for (let i = n; i >= 0; i--) line.push(at(-3 + ((reach + 3) * i) / n, -half));
  line.forEach((p, i) => {
    b.box(p[0], p[1] - 0.6, p[2], 0.16, 2.5, 0.16, 0xd9b36a, 0xe5484d);
    if (i % 2 === 0) b.box(p[0], p[1] + 1.35, p[2], 0.5, 0.42, 0.06, 0xe5484d);
    if (i > 0) {
      const q = line[i - 1];
      b.beam([q[0], q[1] + 1.25, q[2]], [p[0], p[1] + 1.25, p[2]], 0.09, 0xe5484d);
    }
  });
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
    if (t.role !== 'tower') continue;
    const h = t.top - t.ground;
    b.at(t.x, t.ground, t.z, yaw);
    const r = (heavy ? 0.85 : lift.type.surface ? 0.32 : 0.55) * (h > 24 ? 1.35 : 1);
    b.cyl(0, -6, 0, r * 1.25, h + 6.3, 6, PAL.steel, r * 0.8);
    if (lift.pads.has(i)) {
      // Standing in a run: wrapped in a yellow foam pad to above head height, strapped on.
      const pad = r * 1.25 + 0.85;
      b.cyl(0, 0, 0, pad, 4.6, 8, 0xf5c518, pad, 0xf5c518);
      for (const y of [1.1, 3.4]) b.cyl(0, y, 0, pad + 0.05, 0.2, 8, 0x2a2e36, pad + 0.05);
    }
    b.box(0, h - 0.1, 0, g + 1.8, 0.5, 0.75, PAL.steelDark);
    // The first tower out of each terminal holds the rope down as much as up, so it carries longer trains.
    const end = s[i - 1].role === 'mouth' || s[i + 1].role === 'mouth';
    for (const sx of [-1, 1]) {
      const len = (heavy ? 4.4 : lift.type.surface ? 1.6 : 3) * (end ? 1.5 : 1);
      sheaves(b, (sx * g) / 2, h - 0.2, 0, len, (heavy ? 4 : lift.type.surface ? 2 : 3) + (end ? 2 : 0));
      b.beam([(sx * g) / 2, h, 0], [sx * 0.3, h + 0.9, 0], 0.14, PAL.steelDark);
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
  if (lift.fencedBase) terminalRope(b, lift, false, height);
  if (lift.fencedTop) terminalRope(b, lift, true, height);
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
    // A rounded cabin: narrower at the sill and the roof, glazed all round, doors down one side.
    const big = lift.has('seats') ? 1.25 : 1;
    const wx = 3.3 * big, wz = 3.7 * big, y0 = -hang - 0.9;
    b.box(0, -0.3, 0, 0.6, 0.6, 1.4, PAL.steelDark);
    b.beam([0, 0, 0], [0.5, -1.2, 0], 0.26, PAL.steelDark);
    b.beam([0.5, -1.2, 0], [0, -hang + 2.85, 0], 0.26, PAL.steelDark);
    b.box(0, y0, 0, wx - 0.5, 0.5, wz - 0.5, lift.color);
    b.box(0, y0 + 0.5, 0, wx, 1.1, wz, lift.color);
    b.box(0, y0 + 1.6, 0, wx + 0.06, 1.5, wz + 0.06, PAL.glassDark);
    b.box(0, y0 + 3.1, 0, wx, 0.4, wz, lift.color);
    b.box(0, y0 + 3.5, 0, wx - 0.6, 0.3, wz - 0.6, PAL.snow);
    for (const sx of [-1, 1]) {
      for (const sz of [-wz / 2 + 0.3, wz / 2 - 0.3]) b.box(sx * (wx / 2 + 0.05), y0 + 0.5, sz, 0.08, 2.9, 0.1, lift.color);
    }
    // The doorway, on the platform side: dark inside until the doors (drawn separately) slide over it.
    b.box(wx / 2 + 0.04, y0 + 0.45, 0, 0.06, 2.7, DOOR_LEAF * 2, 0x14171c);
    b.box(wx / 2 + 0.08, y0 + 0.3, 0, 0.3, 0.12, DOOR_LEAF * 2 + 0.3, PAL.steelDark);
    // Skis standing in the rack on the other side.
    for (let k = 0; k < 3; k++) b.box(-(wx / 2 + 0.2), y0 + 0.7, -0.9 + k * 0.3, 0.1, 2.5, 0.12, [0xe5484d, 0xf7d046, 0x2fa3d9][k]);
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
    // Grip: a small clamp on a fixed chair, a wheeled carriage on a detachable one.
    if (lift.has('detachable')) {
      b.box(0, -0.3, 0, 0.6, 0.6, 1.5, PAL.steelDark);
      for (const sz of [-0.5, 0.5]) b.box(0.42, -0.1, sz, 0.22, 0.4, 0.4, 0x2a2e36);
    } else b.box(0, -0.2, 0, 0.36, 0.4, 0.9, PAL.steelDark);
    // Hanger: down from the grip, cranked back to clear the riders' heads, then out to a bail over the seat.
    b.beam([0, 0, 0], [0, -hang + 3.3, -0.35], 0.2, PAL.steelDark);
    b.box(0, -hang + 3.2, -0.35, width, 0.18, 0.18, PAL.steelDark);
    for (const sx of [-1, 1]) b.beam([(sx * width) / 2, -hang + 3.2, -0.35], [(sx * width) / 2, -hang + 0.45, -0.55], 0.16, PAL.steelDark);
    // Seat pan and backrest, with dividers between riders and an armrest at each end.
    b.box(0, -hang + 0.3, 0, width, 0.22, 1.2, lift.color);
    b.box(0, -hang + 0.5, -0.6, width, 1.35, 0.2, lift.color);
    for (let k = 1; k < lift.seats; k++) b.box(-width / 2 + (k * width) / lift.seats, -hang + 0.56, -0.47, 0.06, 1.2, 0.06, PAL.steelDark);
    if (lift.has('heated')) b.box(0, -hang + 0.52, 0.02, width - 0.3, 0.06, 0.9, 0x3a2f2b);
    for (const sx of [-1, 1]) b.box((sx * width) / 2, -hang + 0.5, 0, 0.12, 0.5, 1.1, PAL.steelDark);
    // (The restraint bar is `barGeometry`: it swings up in the stations.)
  }
  return b.build();
}

/** Half the width of a gondola doorway: each of the two leaves is this wide. */
const DOOR_LEAF = 0.95;
/** Where a chair's restraint bar pivots, relative to the seat: above and behind the riders' shoulders. */
export const BAR_HINGE = { y: 1.9, z: -0.5 };

/**
 * A chair's restraint bar, modelled down across the riders' laps with its origin on the hinge.
 * Footrests hang from it if fitted. The renderer swings it up and back over their heads.
 */
export function barGeometry(lift: Lift): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const width = lift.seats * 1.15 + 0.4;
  const y = -0.6, z = 1.22;
  b.box(0, y, z, width, 0.12, 0.12, PAL.steelDark);
  for (const sx of [-1, 1]) b.beam([(sx * width) / 2, y, z], [(sx * width) / 2, 0, 0], 0.1, PAL.steelDark);
  if (lift.has('footrests')) {
    for (let k = 0; k < lift.seats; k += 2) b.beam([(k + 1 - lift.seats / 2) * 1.15, y, z], [(k + 1 - lift.seats / 2) * 1.15, y - 2, z + 0.38], 0.1, PAL.steelDark);
    b.box(0, y - 2.1, z + 0.38, width - 0.4, 0.1, 0.3, PAL.steelDark);
  }
  return b.build();
}

/** How far each gondola door leaf slides to open. */
export const DOOR_TRAVEL = DOOR_LEAF * 0.92;

/**
 * One leaf of a gondola's sliding doors, centred on its own middle: the renderer places two per
 * cabin, shut edge to edge over the doorway or slid apart along the cabin's side.
 */
export function doorGeometry(lift: Lift): { leaf: THREE.BufferGeometry; half: number } {
  const b = new MeshBuilder();
  const big = lift.has('seats') ? 1.25 : 1;
  const wx = 3.3 * big, y0 = -lift.type.hang - 0.9;
  const x = wx / 2 + 0.13;
  b.box(x, y0 + 0.5, 0, 0.09, 1.1, DOOR_LEAF - 0.04, lift.color);
  b.box(x, y0 + 1.6, 0, 0.09, 1.5, DOOR_LEAF - 0.04, 0x33415a);
  b.box(x + 0.02, y0 + 0.5, 0, 0.1, 2.6, 0.08, PAL.steelDark);
  return { leaf: b.build(), half: DOOR_LEAF / 2 };
}

/** Height of a bubble's hinge below the grip, and how far behind it. */
export const HOOD_HINGE = { y: 3.25, z: -0.5 };

/**
 * A weather bubble, modelled closed with its origin on the hinge above the riders' heads. The
 * renderer swings it up and back as the chair comes into a station, and down again as it leaves.
 */
export function hoodGeometry(lift: Lift): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const width = lift.seats * 1.15 + 0.5;
  const tint = 0x86c8ec, frame = 0x5d6b7a;
  b.box(0, -0.1, 0.85, width, 0.14, 1.7, tint);
  b.box(0, -1.0, 1.75, width, 0.95, 0.14, tint);
  b.box(0, -2.3, 1.95, width, 1.35, 0.14, tint);
  b.box(0, -2.4, 1.86, width + 0.1, 0.14, 0.24, frame);
  for (const sx of [-1, 1]) {
    b.box((sx * width) / 2, -1.5, 0.9, 0.12, 1.5, 1.8, tint);
    b.beam([(sx * width) / 2, 0, 0], [(sx * width) / 2, -0.05, 1.7], 0.12, frame);
  }
  return b.build();
}

// ---------------------------------------------------------------- nature and people

/**
 * A snow gum: a short bole that splits low into leaning, twisting stems with smooth streaky bark,
 * each carrying an open, flat-topped clump of grey-green leaves that holds the snow. `old` gives the
 * second form: a single leaning trunk that forks higher up, with redder bark and olive leaves.
 * Kept to around a hundred triangles because there are thousands of them.
 */
export function treeGeometry(old: boolean): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const cream = old ? 0xdcc8b2 : 0xded6c2, streak = old ? 0xc4856a : 0x8a9b7c, grey = 0x8f8b7f;
  const dark = old ? 0x4c5f36 : 0x35584c, leaf = old ? 0x76894f : 0x55806d, cap = old ? 0xdfe6d8 : PAL.snow;
  // A clump of foliage: a dark underside, a broad shoulder of leaves, and snow lying on top.
  const clump = (x: number, y: number, z: number, r: number) => {
    b.cyl(x, y - 0.9, z, r * 0.8, 1.1, 5, dark, r, leaf, false);
    b.cyl(x, y + 0.2, z, r, 1.5, 5, leaf, r * 0.5, leaf, false);
    b.cyl(x, y + 1.7, z, r * 0.5, 0.8, 5, leaf, 0, cap, false);
  };
  if (!old) {
    b.cyl(0, -2, 0, 0.85, 3.6, 5, grey, 0.6, cream, false);
    b.beam([0, 1.4, 0], [-2.7, 6, 0.6], 0.6, cream);
    b.beam([0, 1.4, 0], [2.1, 7, -1], 0.55, streak);
    b.beam([0, 1.2, 0], [0.5, 5.2, 2.6], 0.42, cream);
    clump(-2.9, 6.6, 0.6, 3.1);
    clump(2.3, 7.7, -1.1, 3.3);
    clump(0.6, 5.8, 2.8, 2.5);
  } else {
    b.beam([0, -2, 0], [1.1, 4, 0.4], 0.92, grey);
    b.beam([1.1, 3.8, 0.4], [3.5, 8, -0.5], 0.52, streak);
    b.beam([1.1, 3.8, 0.4], [-1, 8.8, 1.1], 0.52, cream);
    b.beam([0.4, 1.3, 0.1], [-2.8, 4.7, -1.5], 0.4, cream);
    clump(3.7, 8.6, -0.5, 3);
    clump(-1.1, 9.4, 1.1, 3.2);
    clump(-3, 5.3, -1.6, 2.4);
  }
  return b.build();
}

/** Guests are drawn as four instanced parts so jackets and hats can be tinted per person. */
export function skierParts(): Record<'jacket' | 'hat' | 'skis' | 'board' | 'skisCarried' | 'boardCarried' | 'bare' | 'oneSki', THREE.BufferGeometry> {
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
  // After a crash: both skis gone, or one ski and one pole still attached.
  const bare = new MeshBuilder();
  body(bare);
  const oneSki = new MeshBuilder();
  body(oneSki);
  oneSki.box(-0.32, 0, 0.25, 0.26, 0.1, 3.5, 0x39414f);
  oneSki.beam([-0.95, 1.9, 0.3], [-1.05, 0.1, -0.5], 0.08, PAL.steelDark);
  return {
    jacket: jacket.build(), hat: hat.build(), skis: skis.build(), board: board.build(), skisCarried: skisCarried.build(), boardCarried: boardCarried.build(),
    bare: bare.build(), oneSki: oneSki.build(),
  };
}

/**
 * A "SLOW" banner: yellow cloth between two red poles, a warning triangle above the word. It faces
 * +Z (up the hill, once placed) and reads the same from behind.
 */
export function slowBanner(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const red = 0xd9342b, yellow = 0xf7d21e, ink = 0x2a2f3a;
  for (const x of [-1.25, 1.25]) b.box(x, 0, 0, 0.12, 3.3, 0.12, red);
  b.box(0, 0.9, 0, 2.4, 2.1, 0.06, yellow);
  // Guy ropes to the snow.
  b.beam([-1.25, 2.9, 0], [-2.1, 0, 0.5], 0.04, ink);
  b.beam([1.25, 2.9, 0], [2.1, 0, 0.5], 0.04, ink);
  // Five-row dot letters, and a triangle with an exclamation mark, on both faces.
  const letters: Record<string, string[]> = {
    S: ['111', '100', '111', '001', '111'],
    L: ['100', '100', '100', '100', '111'],
    O: ['111', '101', '101', '101', '111'],
    W: ['10001', '10001', '10101', '10101', '01010'],
  };
  const px = 0.11;
  for (const face of [1, -1]) {
    const z = face * 0.04;
    let x = -((3 + 3 + 3 + 5) * px + 3 * px * 1.2) / 2;
    for (const ch of 'SLOW') {
      const rows = letters[ch];
      rows.forEach((row, r) => {
        for (let c = 0; c < row.length; c++) {
          if (row[c] === '1') b.box(face * (x + (c + 0.5) * px), 1.05 + (4 - r) * px, z, px, px, 0.03, ink);
        }
      });
      x += (rows[0].length + 1.2) * px;
    }
    // The triangle, in three red bars, with its mark.
    b.beam([-0.62, 1.82, z], [0.62, 1.82, z], 0.12, red);
    b.beam([-0.62, 1.82, z], [0, 2.82, z], 0.12, red);
    b.beam([0.62, 1.82, z], [0, 2.82, z], 0.12, red);
    b.box(0, 2.12, z, 0.1, 0.36, 0.03, ink);
    b.box(0, 1.94, z, 0.1, 0.1, 0.03, ink);
  }
  return b.build();
}

/**
 * A snowman, for a guest nobody came for: three lumps of snow with coal eyes, a carrot and stick
 * arms, their skis planted behind. The hat and the scarf are separate so that they can be tinted
 * with what the guest was wearing.
 */
export function snowmanParts(): { body: THREE.BufferGeometry; hat: THREE.BufferGeometry; scarf: THREE.BufferGeometry } {
  const snow = 0xf4f7fc, shade = 0xdfe6f0, coal = 0x1d2433;
  const body = new MeshBuilder();
  body.cyl(0, 0, 0, 1.15, 1.5, 7, shade, 0.9, snow);
  body.cyl(0, 1.35, 0, 0.88, 1.15, 7, shade, 0.66, snow);
  body.cyl(0, 2.35, 0, 0.6, 0.9, 7, shade, 0.46, snow);
  // Face (looking down +Z), buttons and arms.
  body.box(-0.22, 2.9, 0.56, 0.14, 0.14, 0.1, coal);
  body.box(0.22, 2.9, 0.56, 0.14, 0.14, 0.1, coal);
  body.beam([0, 2.72, 0.55], [0, 2.66, 1.15], 0.13, 0xf2893d);
  for (const y of [1.65, 2.0]) body.box(0, y, 0.86, 0.14, 0.14, 0.1, coal);
  body.beam([-0.8, 2.0, 0], [-1.9, 2.6, 0.2], 0.09, 0x6b4a2f);
  body.beam([0.8, 2.0, 0], [1.9, 2.5, -0.1], 0.09, 0x6b4a2f);
  // Their skis, stuck upright in the snow behind them, crossed.
  body.beam([-0.5, 0, -1.1], [0.35, 3.6, -1.25], 0.22, 0x39414f);
  body.beam([0.5, 0, -1.1], [-0.35, 3.6, -1.25], 0.22, 0x39414f);
  const hat = new MeshBuilder();
  hat.box(0, 3.2, 0, 0.9, 0.42, 0.9, 0xffffff);
  hat.box(0, 3.62, 0, 0.32, 0.28, 0.32, 0xffffff);
  const scarf = new MeshBuilder();
  scarf.cyl(0, 2.22, 0, 0.74, 0.26, 7, 0xffffff);
  scarf.box(0.45, 1.5, 0.62, 0.3, 0.8, 0.12, 0xffffff);
  return { body: body.build(), hat: hat.build(), scarf: scarf.build() };
}

/** A ski and a pole on their own, lying flat with their length along +Z: what a crash leaves on the snow. */
export function looseGear(): { ski: THREE.BufferGeometry; pole: THREE.BufferGeometry } {
  const ski = new MeshBuilder();
  ski.box(0, 0, 0, 0.26, 0.1, 3.5, 0x39414f);
  ski.box(0, 0.1, -0.2, 0.22, 0.14, 0.5, 0x8a93a0);
  const pole = new MeshBuilder();
  pole.box(0, 0, 0, 0.09, 0.09, 2.3, PAL.steelDark);
  pole.box(0, 0, 1.05, 0.3, 0.06, 0.3, 0x2b3038);
  return { ski: ski.build(), pole: pole.build() };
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

/**
 * Terrain-park features. Origin on the snow; +Z is the direction of travel, and the renderer tips
 * each one forward to lie along the slope.
 *
 * A kicker is a pile of snow shaped into a take-off: the lip is at the origin, where guests leave
 * it, and the ramp follows `kickerProfile` up to it. The skirt below its foot hides whatever the
 * facets of the ground do underneath.
 */
export function kickerGeometry(): THREE.BufferGeometry {
  type V3 = [number, number, number];
  const b = new MeshBuilder();
  const top = KICKER_HALF, skirt = 1.6, snow = PAL.snow, side = 0xcbdcf2, dye = 0x2d7dd2;
  // Every face is turned to look away from the middle of the pile, whichever way it was listed.
  const mid: V3 = [0, -skirt * 0.5, -KICKER_RUN_IN * 0.4];
  const face = (color: number, ...p: V3[]) => {
    const [a, q, c] = p;
    const nx = (q[1] - a[1]) * (c[2] - a[2]) - (q[2] - a[2]) * (c[1] - a[1]);
    const ny = (q[2] - a[2]) * (c[0] - a[0]) - (q[0] - a[0]) * (c[2] - a[2]);
    const nz = (q[0] - a[0]) * (c[1] - a[1]) - (q[1] - a[1]) * (c[0] - a[0]);
    const out = nx * (a[0] - mid[0]) + ny * (a[1] - mid[1]) + nz * (a[2] - mid[2]) >= 0;
    const v = out ? p : [...p].reverse();
    if (v.length === 3) b.tri(v[0], v[1], v[2], color);
    else b.quad(v[0], v[1], v[2], v[3], color);
  };
  // Cross-sections up the take-off (closer together where it curves), the last one the lip.
  const zs = [-KICKER_RUN_IN, -7, -5.2, -3.6, -2.2, -1, -0.45, 0];
  const at = (z: number, x: number): V3 => [x * top, kickerProfile(z), z];
  // (Piled snow stands at a slope, so the taller the pile the wider its foot.)
  const foot = (z: number, x: number, h = kickerProfile(z)): V3 => [x * (top + 0.45 * (h + skirt)), -skirt, z];
  for (let i = 0; i + 1 < zs.length; i++) {
    const z0 = zs[i], z1 = zs[i + 1];
    // The riding surface, with a line of dye across the lip so it can be seen in flat light.
    face(z0 >= -0.5 ? dye : snow, at(z0, -1), at(z0, 1), at(z1, 1), at(z1, -1));
    for (const x of [-1, 1]) face(side, at(z0, x), at(z1, x), foot(z1, x), foot(z0, x));
    face(side, foot(z0, -1), foot(z0, 1), foot(z1, 1), foot(z1, -1)); // underneath, so it is a solid
  }
  // The front, falling away from the lip, and the buried top end.
  const toe = 2.4;
  face(side, at(0, -1), at(0, 1), foot(toe, 1, KICKER_HEIGHT), foot(toe, -1, KICKER_HEIGHT));
  for (const x of [-1, 1]) face(side, at(0, x), foot(toe, x, KICKER_HEIGHT), foot(0, x, KICKER_HEIGHT));
  face(side, foot(0, -1), foot(0, 1), foot(toe, 1, KICKER_HEIGHT), foot(toe, -1, KICKER_HEIGHT));
  face(side, at(-KICKER_RUN_IN, -1), at(-KICKER_RUN_IN, 1), foot(-KICKER_RUN_IN, 1), foot(-KICKER_RUN_IN, -1));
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
  // The rescue toboggan rides behind on two long rigid handles: a red fibreglass shell with a
  // lashed-down pack, its nose turned up, and orange grips at the patroller's hands.
  for (const sx of [-1, 1]) {
    sled.beam([sx * 0.55, 1.35, -0.3], [sx * 0.6, 0.55, -2.5], 0.09, 0xb9c0c9);
    sled.box(sx * 0.55, 1.3, -0.15, 0.14, 0.14, 0.4, 0xf2a03d);
  }
  sled.box(0, 0.05, -4.5, 1.5, 0.42, 4.2, 0xc22f2a);
  sled.box(0, 0.2, -2.25, 1.3, 0.5, 0.5, 0xc22f2a);
  sled.box(0, 0.47, -4.7, 1.15, 0.46, 3.0, 0xd8433b);
  for (const z of [-3.6, -4.7, -5.8]) sled.box(0, 0.94, z, 1.2, 0.05, 0.1, 0xf2a03d);
  return { patroller: p.build(), sled: sled.build() };
}

/**
 * An avalanche dog: black and tan, in a red patrol vest with a white cross. Origin under its
 * belly on the snow; +Z is forward. It runs ahead of its handler and rides the chair beside them.
 */
export function dogGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const coat = 0x23201d, tan = 0xb07a45, red = 0xd3382f;
  b.box(0, 0.75, 0, 0.75, 0.75, 1.9, coat);
  b.box(0, 0.86, 0.05, 0.82, 0.68, 1.0, red);
  b.box(0, 1.56, 0.05, 0.3, 0.02, 0.6, 0xffffff);
  b.box(0, 1.56, 0.05, 0.6, 0.02, 0.24, 0xffffff);
  b.box(0, 1.25, 1.05, 0.6, 0.62, 0.62, coat);
  b.box(0, 1.2, 1.5, 0.36, 0.3, 0.5, tan);
  b.box(0, 1.32, 1.76, 0.16, 0.14, 0.1, 0x111111);
  for (const sx of [-1, 1]) {
    b.box(sx * 0.24, 1.82, 0.92, 0.16, 0.34, 0.14, coat);
    b.box(sx * 0.26, 0, 0.7, 0.2, 0.8, 0.22, tan);
    b.box(sx * 0.26, 0, -0.7, 0.2, 0.8, 0.22, tan);
  }
  b.beam([0, 1.35, -0.9], [0, 1.95, -1.55], 0.16, coat);
  return b.build();
}

export function markerGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.cyl(0, -1, 0, 0.16, 3.6, 4, 0xffffff, 0.16, 0xffffff, false);
  b.disc(0, 2.8, 0, 0.55, 0.3, 6, 0xffffff);
  return b.build();
}

/**
 * A granite boulder for shape `shape` (0..2): a lumpy, faceted stone with a flat bed, standing on
 * y = 0 and about a unit across and up before scaling. Snow lies on the faces that look up.
 */
export function rockGeometry(shape: number): THREE.BufferGeometry {
  const base = shape === 1 ? new THREE.DodecahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, shape === 2 ? 1 : 0);
  const geo = base.toNonIndexed();
  base.dispose();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  // Push each corner in or out by an amount fixed by where it is, so shared corners stay joined.
  const lump = (x: number, y: number, z: number) => {
    let h = Math.imul(Math.round(x * 1000) + shape * 7919, 73856093) ^ Math.imul(Math.round(y * 1000), 19349663) ^ Math.imul(Math.round(z * 1000), 83492791);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h >>> 0) / 4294967296) * 0.45 + 0.78;
  };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = lump(x, y, z);
    // A flat bed underneath, sitting on the ground.
    pos.setXYZ(i, x * k, Math.max(-0.35, y * k) + 0.35, z * k);
  }
  geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const col: number[] = [];
  const snow = new THREE.Color(PAL.snow), c = new THREE.Color();
  const greys = [0x6c727d, 0x5d636e, 0x7a736a, 0x666058];
  for (let f = 0; f < pos.count; f += 3) {
    // Faces are flat-shaded, so the first corner's normal is the face's.
    const up = nrm.getY(f);
    c.setHex(greys[(f / 3 + shape) % greys.length]);
    if (up > 0.62) c.lerp(snow, Math.min(1, (up - 0.62) / 0.18));
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}
