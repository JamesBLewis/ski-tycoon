import * as THREE from 'three';
import { BAY_D, BAY_W, LOT_KERB, SIDE_LANE, lotToWorld, type Lot } from '../sim/lots';

/** Pixels of paint per world unit. */
const PX = 8;
const ASPHALT = '#525a67';
const KERB = '#dfe6ef';
const PAINT = '#f2f5f9';
const ARROW = 'rgba(242,245,249,0.85)';

/**
 * The painted surface of a car park, in its own frame: canvas x runs along the front, canvas y
 * from the back (top) to the front (bottom). Everything here follows from the lot's size, so a
 * resized car park simply repaints with more or fewer bays.
 */
export function paintLot(lot: Lot, tint: string | null = null): HTMLCanvasElement {
  const scale = Math.min(PX, 2048 / Math.max(lot.w, lot.d));
  const c = document.createElement('canvas');
  c.width = Math.max(8, Math.round(lot.w * scale));
  c.height = Math.max(8, Math.round(lot.d * scale));
  const ctx = c.getContext('2d')!;
  const X = (lx: number) => (lx + lot.w / 2) * scale;
  const Y = (lz: number) => (lz + lot.d / 2) * scale;
  const L = lot.layout;

  // Snowbank kerb all round, sealed ground inside, gaps at the two driveways.
  ctx.fillStyle = KERB;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = ASPHALT;
  ctx.fillRect(LOT_KERB * scale, LOT_KERB * scale, c.width - 2 * LOT_KERB * scale, c.height - 2 * LOT_KERB * scale);
  for (const x of [L.inX, L.outX]) ctx.fillRect(X(x - SIDE_LANE / 2), Y(lot.d / 2 - LOT_KERB) - 1, SIDE_LANE * scale, LOT_KERB * scale + 2);

  // Bays: a line either side of each, and a stop line at the head.
  ctx.strokeStyle = PAINT;
  ctx.lineWidth = Math.max(1, 0.16 * scale);
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (const b of L.bays) {
    const az = L.aisles[b.aisle];
    const back = b.z > az ? b.z + BAY_D / 2 : b.z - BAY_D / 2;
    const mouth = b.z > az ? b.z - BAY_D / 2 : b.z + BAY_D / 2;
    for (const sx of [-1, 1]) {
      ctx.moveTo(X(b.x + (sx * BAY_W) / 2), Y(mouth));
      ctx.lineTo(X(b.x + (sx * BAY_W) / 2), Y(back));
    }
    ctx.moveTo(X(b.x - BAY_W / 2), Y(back));
    ctx.lineTo(X(b.x + BAY_W / 2), Y(back));
  }
  ctx.stroke();

  // Edge lines along the in and out lanes, so the circulation reads at a glance.
  ctx.setLineDash([1.2 * scale, 1.2 * scale]);
  ctx.beginPath();
  for (const x of [L.inX + SIDE_LANE / 2, L.outX - SIDE_LANE / 2]) {
    ctx.moveTo(X(x), Y(-lot.d / 2 + LOT_KERB));
    ctx.lineTo(X(x), Y(lot.d / 2 - LOT_KERB));
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // One-way arrows: in up the left, across each aisle, out down the right.
  const arrow = (x: number, z: number, dx: number, dz: number) => {
    const len = 2.6, head = 1.1, w = 0.35;
    ctx.save();
    ctx.translate(X(x), Y(z));
    ctx.rotate(Math.atan2(dz, dx));
    ctx.fillStyle = ARROW;
    ctx.beginPath();
    ctx.moveTo((-len / 2) * scale, -w * scale);
    ctx.lineTo((len / 2 - head) * scale, -w * scale);
    ctx.lineTo((len / 2 - head) * scale, -head * scale);
    ctx.lineTo((len / 2) * scale, 0);
    ctx.lineTo((len / 2 - head) * scale, head * scale);
    ctx.lineTo((len / 2 - head) * scale, w * scale);
    ctx.lineTo((-len / 2) * scale, w * scale);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  const front = lot.d / 2 - LOT_KERB - 3;
  arrow(L.inX, front, 0, -1);
  arrow(L.outX, front - 5, 0, 1);
  for (const az of L.aisles) {
    const span = L.outX - L.inX - SIDE_LANE;
    const n = Math.max(1, Math.floor(span / 16));
    for (let i = 0; i < n; i++) arrow(L.inX + SIDE_LANE / 2 + (span * (i + 0.5)) / n, az, 1, 0);
  }

  // IN and OUT painted in the driveways.
  ctx.fillStyle = PAINT;
  ctx.font = `bold ${Math.round(1.7 * scale)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IN', X(L.inX), Y(lot.d / 2 - LOT_KERB - 7));
  ctx.fillText('OUT', X(L.outX), Y(lot.d / 2 - LOT_KERB - 1.6));

  if (tint) {
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

/** The car park as a mesh draped over the ground, painted with its bays. */
export function lotMesh(lot: Lot, heightAt: (x: number, z: number) => number, tint: string | null = null, lift = 0.16): THREE.Mesh {
  const step = 3;
  const nx = Math.max(1, Math.ceil(lot.w / step)), nz = Math.max(1, Math.ceil(lot.d / step));
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const p = { x: 0, z: 0 };
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const lx = -lot.w / 2 + (lot.w * i) / nx, lz = -lot.d / 2 + (lot.d * j) / nz;
      lotToWorld(lot, lx, lz, p);
      pos.push(p.x, heightAt(p.x, p.z) + lift, p.z);
      uv.push(i / nx, j / nz);
    }
  }
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const tex = new THREE.CanvasTexture(paintLot(lot, tint));
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

export function disposeLotMesh(mesh: THREE.Mesh) {
  mesh.parent?.remove(mesh);
  mesh.geometry.dispose();
  const mat = mesh.material as THREE.MeshLambertMaterial;
  mat.map?.dispose();
  mat.dispose();
}
