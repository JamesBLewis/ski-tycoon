import { Noise } from '../core/noise';
import { Rng, DEG, lerp, smoothstep } from '../core/rng';
import { GRID, VILLAGE, WORLD_SIZE } from '../config';

/**
 * The mountain. A coarse jittered grid of vertices (big low-poly facets) plus the queries
 * everything else is built on: height, slope angle and downhill direction at any point.
 * Pure data, no rendering, so it can be used from tests.
 */
export class Terrain {
  readonly size = WORLD_SIZE;
  readonly half = WORLD_SIZE / 2;
  readonly n = GRID;
  readonly cell = WORLD_SIZE / GRID;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  /** Per cell: 0 = split along the (i,j)-(i+1,j+1) diagonal, 1 = the other one. */
  readonly diag: Uint8Array;
  readonly maxHeight: number;
  readonly villageY: number;
  private noise: Noise;
  private peaks: { x: number; z: number; h: number; r: number }[];

  constructor(readonly seed: number) {
    this.noise = new Noise(seed);
    const rng = new Rng(seed * 7919 + 13);
    // Three summits; positions wobble with the seed but stay north of the village.
    this.peaks = [
      { x: -120 + rng.range(-45, 45), z: -235 + rng.range(-35, 35), h: 285 + rng.range(-18, 18), r: 640 },
      { x: 335 + rng.range(-45, 45), z: -95 + rng.range(-45, 45), h: 205 + rng.range(-18, 22), r: 520 },
      { x: -425 + rng.range(-35, 35), z: 0 + rng.range(-50, 50), h: 170 + rng.range(-18, 22), r: 460 },
    ];


    const n1 = this.n + 1;
    this.vx = new Float32Array(n1 * n1);
    this.vy = new Float32Array(n1 * n1);
    this.vz = new Float32Array(n1 * n1);
    this.diag = new Uint8Array(this.n * this.n);
    let maxH = 0;
    for (let j = 0; j < n1; j++) {
      for (let i = 0; i < n1; i++) {
        const k = j * n1 + i;
        let x = -this.half + i * this.cell;
        let z = -this.half + j * this.cell;
        const edge = i === 0 || j === 0 || i === this.n || j === this.n;
        if (!edge) {
          x += (rng.next() - 0.5) * this.cell * 0.62;
          z += (rng.next() - 0.5) * this.cell * 0.62;
        }
        this.vx[k] = x;
        this.vz[k] = z;
        this.vy[k] = this.rawHeight(x, z);
        if (this.vy[k] > maxH) maxH = this.vy[k];
      }
    }
    for (let k = 0; k < this.diag.length; k++) this.diag[k] = rng.next() < 0.5 ? 0 : 1;
    this.maxHeight = maxH;
    this.villageY = this.heightAt(VILLAGE.x, VILLAGE.z);
  }

  /** The continuous height function the mesh is sampled from. */
  rawHeight(x: number, z: number): number {
    const nz = this.noise;
    // Domain warp so the summits are not perfect cones.
    const wx = x + 70 * nz.noise(x * 0.0021 + 11.3, z * 0.0021 - 4.1);
    const wz = z + 70 * nz.noise(x * 0.0021 - 7.7, z * 0.0021 + 19.4);

    // Soft maximum of the summit cones. Exponent > 1 makes summits steep and aprons gentle.
    let acc = 0;
    for (const p of this.peaks) {
      const d = Math.hypot(wx - p.x, wz - p.z) / p.r;
      const v = d < 1 ? p.h * Math.pow(1 - d, 1.6) : 0;
      acc += Math.exp(v / 26);
    }
    let h = 26 * Math.log(acc) - 26 * Math.log(this.peaks.length);

    // Ridges and gullies, stronger with altitude.
    const ridge = nz.ridged(wx * 0.0034 + 3.1, wz * 0.0034 + 8.2, 3);
    h *= 0.8 + 0.34 * ridge;

    // Rolling ground and small bumps so even flat areas show facets.
    h += 13 * nz.fbm(x * 0.0042 + 40, z * 0.0042 - 21, 3) + 9;
    // The whole valley tilts gently up to the north, so there are easy slopes above the village.
    h += Math.max(0, 400 - z) * 0.085;
    h += 1.8 * nz.noise(x * 0.024 + 2.2, z * 0.024 + 9.9);

    // A flat shelf for the village at the south end of the map.
    const dv = Math.hypot(x - VILLAGE.x, (z - VILLAGE.z) * 1.25);
    const w = smoothstep(105, 290, dv);
    h = lerp(6, h, w);
    return Math.max(h, 0);
  }

  private idx(i: number, j: number): number {
    return j * (this.n + 1) + i;
  }

  /** Height on the rendered facets (exactly matches the mesh). */
  heightAt(x: number, z: number): number {
    const fi = (x + this.half) / this.cell;
    const fj = (z + this.half) / this.cell;
    const ci = Math.min(this.n - 1, Math.max(0, Math.floor(fi)));
    const cj = Math.min(this.n - 1, Math.max(0, Math.floor(fj)));
    // The containing triangle is in this cell or (because of jitter) a neighbour.
    for (let ring = 0; ring < 9; ring++) {
      const di = RING[ring][0], dj = RING[ring][1];
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= this.n || j >= this.n) continue;
      const a = this.idx(i, j), b = this.idx(i + 1, j), c = this.idx(i + 1, j + 1), d = this.idx(i, j + 1);
      let y: number;
      if (this.diag[j * this.n + i] === 0) {
        y = this.triHeight(x, z, a, d, c);
        if (y === y) return y;
        y = this.triHeight(x, z, a, c, b);
        if (y === y) return y;
      } else {
        y = this.triHeight(x, z, a, d, b);
        if (y === y) return y;
        y = this.triHeight(x, z, b, d, c);
        if (y === y) return y;
      }
    }
    return this.rawHeight(x, z);
  }

  /** Interpolated height if (x,z) lies in triangle (a,b,c), otherwise NaN. */
  private triHeight(x: number, z: number, a: number, b: number, c: number): number {
    const ax = this.vx[a], az = this.vz[a];
    const v0x = this.vx[b] - ax, v0z = this.vz[b] - az;
    const v1x = this.vx[c] - ax, v1z = this.vz[c] - az;
    const px = x - ax, pz = z - az;
    const den = v0x * v1z - v1x * v0z;
    if (den === 0) return NaN;
    const u = (px * v1z - v1x * pz) / den;
    const v = (v0x * pz - px * v0z) / den;
    const e = -1e-4;
    if (u < e || v < e || u + v > 1 - e) return NaN;
    return this.vy[a] + u * (this.vy[b] - this.vy[a]) + v * (this.vy[c] - this.vy[a]);
  }

  /** Uphill gradient (dh/dx, dh/dz), smoothed over a few units so facets don't make it jumpy. */
  gradient(x: number, z: number, out: { gx: number; gz: number }, e = 5): { gx: number; gz: number } {
    out.gx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    out.gz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return out;
  }

  /** Steepness in degrees. */
  slopeAt(x: number, z: number): number {
    const g = this.gradient(x, z, TMP);
    return Math.atan(Math.hypot(g.gx, g.gz)) * DEG;
  }

  inBounds(x: number, z: number, margin = 0): boolean {
    const m = this.half - margin;
    return x > -m && x < m && z > -m && z < m;
  }

  /** March a ray against the heightfield. Returns the hit point or null. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, out: { x: number; y: number; z: number }) {
    let t = 0;
    const maxT = 6000;
    let prevT = 0;
    let prevAbove = true;
    let step = 6;
    for (let i = 0; i < 2000 && t < maxT; i++) {
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      const inside = Math.abs(x) <= this.half && Math.abs(z) <= this.half;
      if (inside) {
        const h = this.heightAt(x, z);
        if (y <= h) {
          if (!prevAbove && i === 0) return null;
          // Bisect between the last point above ground and this one.
          let lo = prevT, hi = t;
          for (let k = 0; k < 14; k++) {
            const m = (lo + hi) / 2;
            const mx = ox + dx * m, my = oy + dy * m, mz = oz + dz * m;
            if (my <= this.heightAt(mx, mz)) hi = m;
            else lo = m;
          }
          out.x = ox + dx * hi;
          out.z = oz + dz * hi;
          out.y = this.heightAt(out.x, out.z);
          return out;
        }
        step = Math.max(2, Math.min(14, (y - h) * 0.5));
      } else {
        if (y < -80 && dy <= 0) return null;
        step = 14;
      }
      prevT = t;
      prevAbove = true;
      t += step;
    }
    return null;
  }
}

const TMP = { gx: 0, gz: 0 };
const RING: [number, number][] = [
  [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1],
];
