import { Noise } from '../core/noise';
import { Rng, smoothstep } from '../core/rng';
import { VILLAGE } from '../config';
import type { Terrain } from './terrain';

const HASH = 30;
/** How many rock shapes there are; the renderer has one mesh for each. */
export const ROCK_SHAPES = 3;

/**
 * Boulders and outcrops: crags on the steep faces, tors along the bare tops, and the odd lone
 * boulder in the bush. Purely scenery, laid out from the map seed with their own random
 * numbers, and cleared along with the trees wherever something is built.
 */
export class Rocks {
  count = 0;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Half-extents: across, up and along before the yaw `rot`, in world units. */
  sx: Float32Array;
  sy: Float32Array;
  sz: Float32Array;
  rot: Float32Array;
  shape: Uint8Array;
  alive: Uint8Array;
  /** Indices cleared since the view last synced. */
  dirty: number[] = [];
  /** Set when the ground has moved under the rocks and every one needs redrawing. */
  moved = false;
  private buckets = new Map<number, number[]>();

  constructor(terrain: Terrain, seed: number, treeNear: (x: number, z: number, r: number) => boolean) {
    const rng = new Rng(seed * 53 + 11);
    const noise = new Noise(seed + 2027);
    const xs: number[] = [], zs: number[] = [], sx: number[] = [], sy: number[] = [], sz: number[] = [], ro: number[] = [], sh: number[] = [];
    const step = 9;
    const treeline = terrain.maxHeight * 0.74;
    const place = (x: number, z: number, size: number) => {
      if (!terrain.inBounds(x, z, 6) || treeNear(x, z, size + 1.5)) return;
      xs.push(x);
      zs.push(z);
      // Flattened and stretched a little, so no two read the same.
      sx.push(size * rng.range(0.8, 1.25));
      sy.push(size * rng.range(0.45, 0.85));
      sz.push(size * rng.range(0.8, 1.25));
      ro.push(rng.next() * Math.PI * 2);
      sh.push(rng.int(0, ROCK_SHAPES - 1));
    };
    for (let gz = -terrain.half + 8; gz < terrain.half - 8; gz += step) {
      for (let gx = -terrain.half + 8; gx < terrain.half - 8; gx += step) {
        const x = gx + (rng.next() - 0.5) * step;
        const z = gz + (rng.next() - 0.5) * step;
        const roll = rng.next(), cRoll = rng.next();
        const y = terrain.heightAt(x, z);
        const slope = terrain.slopeAt(x, z);
        // Rock breaks out in bands and patches rather than evenly.
        const patch = smoothstep(0.12, 0.42, noise.fbm(x * 0.011, z * 0.011, 3));
        // Crags where the face is too steep to hold much snow, tors on the open tops, and a
        // scatter of boulders lower down.
        let p = smoothstep(22, 36, slope) * 0.9 * (0.08 + 0.92 * patch);
        p += smoothstep(treeline * 0.85, treeline * 1.1, y) * 0.2 * patch;
        p += 0.012;
        const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
        p *= smoothstep(110, 160, dv);
        if (roll > p) continue;
        // A crag or tor is a cluster: one big stone with smaller ones tumbled round it.
        const big = slope > 28 || y > treeline * 0.9;
        const main = big ? rng.range(3, 7) : rng.range(1.6, 3.6);
        place(x, z, main);
        const extra = big ? Math.floor(cRoll * 4) : cRoll < 0.3 ? 1 : 0;
        for (let k = 0; k < extra; k++) {
          const a = rng.next() * Math.PI * 2, d = main * rng.range(1.1, 2.2);
          place(x + Math.cos(a) * d, z + Math.sin(a) * d, main * rng.range(0.3, 0.65));
        }
      }
    }
    this.count = xs.length;
    this.x = Float32Array.from(xs);
    this.z = Float32Array.from(zs);
    this.y = new Float32Array(this.count);
    this.sx = Float32Array.from(sx);
    this.sy = Float32Array.from(sy);
    this.sz = Float32Array.from(sz);
    this.rot = Float32Array.from(ro);
    this.shape = Uint8Array.from(sh);
    this.alive = new Uint8Array(this.count).fill(1);
    for (let i = 0; i < this.count; i++) {
      const k = this.key(this.x[i], this.z[i]);
      let b = this.buckets.get(k);
      if (!b) this.buckets.set(k, (b = []));
      b.push(i);
    }
    this.seat(terrain);
  }

  private key(x: number, z: number): number {
    return Math.floor(x / HASH + 512) * 1024 + Math.floor(z / HASH + 512);
  }

  /** Bed every rock into the ground: down to the lowest point under it, so none floats on a slope. */
  private seat(terrain: Terrain) {
    for (let i = 0; i < this.count; i++) {
      const x = this.x[i], z = this.z[i], r = Math.max(this.sx[i], this.sz[i]) * 0.8;
      let low = terrain.heightAt(x, z);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        low = Math.min(low, terrain.heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r));
      }
      this.y[i] = low - this.sy[i] * 0.25;
    }
  }

  /** The terrain has been reshaped. */
  reseat(terrain: Terrain) {
    this.seat(terrain);
    this.moved = true;
  }

  /** Every standing rock whose centre is within r of (x, z), plus its own size. */
  private each(x: number, z: number, r: number, fn: (i: number) => void) {
    const reach = r + 5;
    const x0 = Math.floor((x - reach) / HASH + 512), x1 = Math.floor((x + reach) / HASH + 512);
    const z0 = Math.floor((z - reach) / HASH + 512), z1 = Math.floor((z + reach) / HASH + 512);
    for (let bx = x0; bx <= x1; bx++) {
      for (let bz = z0; bz <= z1; bz++) {
        const b = this.buckets.get(bx * 1024 + bz);
        if (!b) continue;
        for (const i of b) {
          if (!this.alive[i]) continue;
          const rr = r + Math.max(this.sx[i], this.sz[i]) * 0.7;
          const dx = this.x[i] - x, dz = this.z[i] - z;
          if (dx * dx + dz * dz <= rr * rr) fn(i);
        }
      }
    }
  }

  private remove(i: number) {
    this.alive[i] = 0;
    this.dirty.push(i);
  }

  clearCircle(x: number, z: number, r: number) {
    this.each(x, z, r, (i) => this.remove(i));
  }

  /** Clear every rock touching a rotated rectangle (centre, yaw, width, depth), grown by `pad`. */
  clearBox(b: { x: number; z: number; rot: number; w: number; d: number }, pad: number) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    this.each(b.x, b.z, Math.hypot(b.w / 2 + pad, b.d / 2 + pad), (i) => {
      const grow = Math.max(this.sx[i], this.sz[i]) * 0.7;
      const dx = this.x[i] - b.x, dz = this.z[i] - b.z;
      if (Math.abs(dx * c - dz * s) <= b.w / 2 + pad + grow && Math.abs(dx * s + dz * c) <= b.d / 2 + pad + grow) this.remove(i);
    });
  }
}
