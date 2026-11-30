import { Noise } from '../core/noise';
import { Rng, smoothstep } from '../core/rng';
import { VILLAGE } from '../config';
import { Rocks } from './rocks';
import type { Terrain } from './terrain';

const HASH = 30;

/** Tree positions and which ones are still standing. Rendering reads this; building clears it. */
export class Forest {
  count = 0;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  scale: Float32Array;
  rot: Float32Array;
  /** 0 = a young, many-stemmed snow gum; 1 = an old leaning one with redder bark. Old trees stand in their own groves. */
  kind: Uint8Array;
  alive: Uint8Array;
  /** Indices changed since the view last synced. */
  dirty: number[] = [];
  /** Set when the ground has moved under the trees and every one needs redrawing. */
  moved = false;
  private buckets = new Map<number, number[]>();
  private stamp: Uint32Array;
  private stampGen = 1;
  /** Boulders and crags. They come down with the trees wherever something is built. */
  readonly rocks: Rocks;

  constructor(terrain: Terrain, seed: number) {
    const rng = new Rng(seed * 31 + 5);
    const noise = new Noise(seed + 1001);
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], sc: number[] = [], ro: number[] = [], ki: number[] = [];
    const step = 9.5;
    const treeline = terrain.maxHeight * 0.74;
    for (let gz = -terrain.half + 8; gz < terrain.half - 8; gz += step) {
      for (let gx = -terrain.half + 8; gx < terrain.half - 8; gx += step) {
        const x = gx + (rng.next() - 0.5) * step * 0.9;
        const z = gz + (rng.next() - 0.5) * step * 0.9;
        const roll = rng.next(), sRoll = rng.next(), rRoll = rng.next(), kRoll = rng.next();
        const y = terrain.heightAt(x, z);
        const clump = noise.fbm(x * 0.0052, z * 0.0052, 3) * 0.5 + 0.5;
        let density = smoothstep(0.46, 0.58, clump);
        density *= 1 - smoothstep(treeline * 0.78, treeline, y);
        const slope = terrain.slopeAt(x, z);
        density *= 1 - smoothstep(30, 40, slope);
        // Keep the village plaza and its approach clear, with a ring of trees framing it.
        const dv = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
        density *= smoothstep(70, 125, dv);
        // Scattered loners above and between the forests.
        density = Math.max(density * 0.82, y < treeline && slope < 34 && dv > 100 ? 0.012 : 0);
        if (roll > density) continue;
        xs.push(x);
        ys.push(y);
        zs.push(z);
        sc.push(0.95 + sRoll * 0.85);
        ro.push(rRoll * Math.PI * 2);
        const grove = noise.noise(x * 0.008 + 50, z * 0.008 - 50) > 0.33 && y < treeline * 0.7;
        ki.push(grove && kRoll < 0.75 ? 1 : 0);
      }
    }
    this.count = xs.length;
    this.x = Float32Array.from(xs);
    this.y = Float32Array.from(ys);
    this.z = Float32Array.from(zs);
    this.scale = Float32Array.from(sc);
    this.rot = Float32Array.from(ro);
    this.kind = Uint8Array.from(ki);
    this.alive = new Uint8Array(this.count).fill(1);
    this.stamp = new Uint32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const k = this.key(this.x[i], this.z[i]);
      let b = this.buckets.get(k);
      if (!b) this.buckets.set(k, (b = []));
      b.push(i);
    }
    this.rocks = new Rocks(terrain, seed, (x, z, r) => {
      let near = false;
      this.each(x, z, r, () => (near = true));
      return near;
    });
  }

  private key(x: number, z: number): number {
    return Math.floor(x / HASH + 512) * 1024 + Math.floor(z / HASH + 512);
  }

  private each(x: number, z: number, r: number, fn: (i: number) => void) {
    const x0 = Math.floor((x - r) / HASH + 512), x1 = Math.floor((x + r) / HASH + 512);
    const z0 = Math.floor((z - r) / HASH + 512), z1 = Math.floor((z + r) / HASH + 512);
    const r2 = r * r;
    for (let bx = x0; bx <= x1; bx++) {
      for (let bz = z0; bz <= z1; bz++) {
        const b = this.buckets.get(bx * 1024 + bz);
        if (!b) continue;
        for (const i of b) {
          if (!this.alive[i]) continue;
          const dx = this.x[i] - x, dz = this.z[i] - z;
          if (dx * dx + dz * dz <= r2) fn(i);
        }
      }
    }
  }

  /** Fell every tree within r of (x,z). Returns how many came down. */
  clearCircle(x: number, z: number, r: number): number {
    this.rocks.clearCircle(x, z, r);
    let n = 0;
    this.each(x, z, r, (i) => {
      this.alive[i] = 0;
      this.dirty.push(i);
      n++;
    });
    return n;
  }

  /** Sit every tree back on the ground after the terrain has been reshaped. */
  reseat(terrain: Terrain) {
    for (let i = 0; i < this.count; i++) this.y[i] = terrain.heightAt(this.x[i], this.z[i]);
    this.moved = true;
    this.rocks.reseat(terrain);
  }

  /** Count standing trees along a set of circles, without double counting or felling. */
  countAlong(points: { x: number; z: number }[], r: number): number {
    const gen = ++this.stampGen;
    let n = 0;
    for (const p of points) {
      this.each(p.x, p.z, r, (i) => {
        if (this.stamp[i] !== gen) {
          this.stamp[i] = gen;
          n++;
        }
      });
    }
    return n;
  }

  /** Every standing tree along a set of circles, each once. */
  private standingAlong(points: { x: number; z: number }[], r: number): number[] {
    const gen = ++this.stampGen;
    const out: number[] = [];
    for (const p of points) {
      this.each(p.x, p.z, r, (i) => {
        if (this.stamp[i] !== gen) {
          this.stamp[i] = gen;
          out.push(i);
        }
      });
    }
    return out.sort((a, b) => a - b);
  }

  /**
   * Thin the trees along a glade rather than clearing them: about `keep` of them stay, never
   * closer together than `gap`, so there is always a line between them. Without `fell`, only
   * counts what would come down. Returns how many trees are (or would be) felled.
   */
  thinAlong(points: { x: number; z: number }[], r: number, keep: number, gap: number, fell = true): number {
    // Boulders go, though: guests only weave round trees.
    if (fell) for (const p of points) this.rocks.clearCircle(p.x, p.z, r);
    const kept: number[] = [];
    let n = 0;
    for (const i of this.standingAlong(points, r)) {
      // A fixed roll per tree, so the same glade always keeps the same trees.
      const roll = (((i + 1) * 2654435761) >>> 0) / 4294967296;
      const crowded = kept.some((j) => (this.x[j] - this.x[i]) ** 2 + (this.z[j] - this.z[i]) ** 2 < gap * gap);
      if (roll < keep && !crowded) {
        kept.push(i);
        continue;
      }
      n++;
      if (!fell) continue;
      this.alive[i] = 0;
      this.dirty.push(i);
    }
    return n;
  }

  /** Where the standing trees along a set of circles are. */
  treesAlong(points: { x: number; z: number }[], r: number): { x: number; z: number }[] {
    return this.standingAlong(points, r).map((i) => ({ x: this.x[i], z: this.z[i] }));
  }

  clearAlong(points: { x: number; z: number }[], r: number): number {
    let n = 0;
    for (const p of points) n += this.clearCircle(p.x, p.z, r);
    return n;
  }

  /** Trees standing on a rotated rectangle (centre, yaw, width, depth), grown by `pad`. */
  private eachInBox(b: { x: number; z: number; rot: number; w: number; d: number }, pad: number, fn: (i: number) => void) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    const hw = b.w / 2 + pad, hd = b.d / 2 + pad;
    this.each(b.x, b.z, Math.hypot(hw, hd), (i) => {
      const dx = this.x[i] - b.x, dz = this.z[i] - b.z;
      if (Math.abs(dx * c - dz * s) <= hw && Math.abs(dx * s + dz * c) <= hd) fn(i);
    });
  }

  countInBox(b: { x: number; z: number; rot: number; w: number; d: number }, pad: number): number {
    let n = 0;
    this.eachInBox(b, pad, () => n++);
    return n;
  }

  clearBox(b: { x: number; z: number; rot: number; w: number; d: number }, pad: number): number {
    this.rocks.clearBox(b, pad);
    let n = 0;
    this.eachInBox(b, pad, (i) => {
      this.alive[i] = 0;
      this.dirty.push(i);
      n++;
    });
    return n;
  }
}
