import * as THREE from 'three';
import { DEG } from '../core/rng';
import { LINK_RADIUS, slopeClass, VILLAGE, VILLAGE_RADIUS, WORLD_SIZE } from '../config';
import type { Game } from '../sim/game';
import type { Run } from '../sim/runs';
import { BUS_STOP } from '../sim/skiers';

export const SLOPE_OVERLAY = ['#58c878', '#5aa4ec', '#4a5263', '#c2475a'];
const EDGE = ['#2fa84f', '#2d7dd2', '#1f2633', '#1f2633'];

/** Snow wear is drawn in a few steps so the texture is only repainted when a run visibly changes. */
export const WEAR_LEVELS = 6;
export const wearLevel = (run: Run) => Math.round((run.condition / 100) * WEAR_LEVELS);

export interface ZoneRing {
  x: number;
  z: number;
  r: number;
  color: string;
}

/**
 * One big canvas texture draped over the whole mountain. Runs, the village plaza, the slope
 * overlay and build-zone rings are painted here, so nothing ever z-fights with the snow.
 */
export class GroundTexture {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private slopeCanvas: HTMLCanvasElement | null = null;
  private k: number;
  showSlope = false;
  /** Wear level each run was last painted at. */
  private drawnWear = new Map<number, number>();
  selectedRun = -1;
  zones: ZoneRing[] = [];

  constructor(private game: Game, readonly size: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = size;
    this.ctx = this.canvas.getContext('2d')!;
    this.k = size / WORLD_SIZE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.redraw();
  }

  private px(v: number): number { return (v + WORLD_SIZE / 2) * this.k; }

  private buildSlope(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 768;
    const ctx = c.getContext('2d')!;
    const t = this.game.terrain;
    const k = c.width / WORLD_SIZE, half = WORLD_SIZE / 2;
    const n1 = t.n + 1;
    const tri = (a: number, b: number, d: number) => {
      // Slope of the facet from its normal.
      const ux = t.vx[b] - t.vx[a], uy = t.vy[b] - t.vy[a], uz = t.vz[b] - t.vz[a];
      const vx = t.vx[d] - t.vx[a], vy = t.vy[d] - t.vy[a], vz = t.vz[d] - t.vz[a];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const deg = Math.acos(Math.abs(ny) / Math.hypot(nx, ny, nz)) * DEG;
      ctx.fillStyle = ctx.strokeStyle = SLOPE_OVERLAY[slopeClass(deg)];
      ctx.beginPath();
      ctx.moveTo((t.vx[a] + half) * k, (t.vz[a] + half) * k);
      ctx.lineTo((t.vx[b] + half) * k, (t.vz[b] + half) * k);
      ctx.lineTo((t.vx[d] + half) * k, (t.vz[d] + half) * k);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };
    for (let j = 0; j < t.n; j++) {
      for (let i = 0; i < t.n; i++) {
        const a = j * n1 + i, b = a + 1, c2 = a + n1 + 1, d = a + n1;
        if (t.diag[j * t.n + i] === 0) {
          tri(a, d, c2);
          tri(a, c2, b);
        } else {
          tri(a, d, b);
          tri(b, d, c2);
        }
      }
    }
    return c;
  }

  redraw() {
    const ctx = this.ctx, S = this.size, k = this.k;
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, S, S);

    // Village: packed-snow plaza, a road in from the south and a parking strip.
    const vx = this.px(VILLAGE.x), vz = this.px(VILLAGE.z);
    const grad = ctx.createRadialGradient(vx, vz + 30 * k, 10 * k, vx, vz + 30 * k, 105 * k);
    grad.addColorStop(0, 'rgba(206,217,232,0.95)');
    grad.addColorStop(0.7, 'rgba(218,227,240,0.7)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(vx, vz + 30 * k, 105 * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const road = (pts: [number, number][], w: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w * k;
      ctx.beginPath();
      pts.forEach(([x, z], i) => (i ? ctx.lineTo(this.px(x), this.px(z)) : ctx.moveTo(this.px(x), this.px(z))));
      ctx.stroke();
    };
    const roadPts: [number, number][] = [[-600, 566], [-300, 556], [-80, 546], [60, 546], [300, 560], [600, 572]];
    road(roadPts, 17, '#e3e9f2');
    road(roadPts, 12, '#5d6573');
    road([[-58, 536], [10, 536]], 20, '#5d6573');
    road([[BUS_STOP.x, BUS_STOP.z + 4], [BUS_STOP.x, 546]], 9, '#5d6573');
    road([[BUS_STOP.x, BUS_STOP.z - 6], [VILLAGE.x, VILLAGE.z + 20]], 7, 'rgba(196,208,225,0.9)');

    if (this.showSlope) {
      if (!this.slopeCanvas) this.slopeCanvas = this.buildSlope();
      ctx.globalAlpha = 0.72;
      ctx.drawImage(this.slopeCanvas, 0, 0, S, S);
      ctx.globalAlpha = 1;
    }

    // Pistes are painted in passes so that runs which meet or cross merge into one surface:
    // every outline first, then every fill on top, so no edge line cuts across another run.
    const runs = this.game.runs;
    const trace = (run: Run) => {
      const p = run.plan;
      ctx.beginPath();
      ctx.moveTo(this.px(p.x[0]), this.px(p.z[0]));
      for (let i = 1; i < p.n; i++) ctx.lineTo(this.px(p.x[i]), this.px(p.z[i]));
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const run of runs) {
      if (run.id !== this.selectedRun) continue;
      ctx.strokeStyle = '#ffcf3f';
      ctx.lineWidth = (run.width + 9) * k;
      trace(run);
      ctx.stroke();
    }
    for (const run of runs) {
      ctx.strokeStyle = EDGE[run.difficulty];
      ctx.lineWidth = (run.width + 3.2) * k;
      trace(run);
      ctx.stroke();
      if (run.difficulty === 3) {
        ctx.strokeStyle = '#d6404f';
        ctx.lineWidth = (run.width + 1.2) * k;
        trace(run);
        ctx.stroke();
      }
    }
    for (const run of runs) {
      const p = run.plan;
      const wear = 1 - wearLevel(run) / WEAR_LEVELS; // 0 = fresh corduroy, 1 = skied out
      this.drawnWear.set(run.id, wearLevel(run));
      // Fresh snow is bright; skied-off snow goes grey-blue and icy.
      const tone = (fresh: number, worn: number) => Math.round(fresh + (worn - fresh) * wear);
      ctx.strokeStyle = this.showSlope ? 'rgba(236,242,250,0.82)' : `rgb(${tone(233, 205)},${tone(240, 216)},${tone(249, 232)})`;
      ctx.lineWidth = run.width * k;
      trace(run);
      ctx.stroke();

      // Corduroy: grooming lines along the run, fading as skiers carve them away.
      if (wear < 0.85) {
        ctx.strokeStyle = `rgba(150,172,205,${(0.32 * (1 - wear)).toFixed(3)})`;
        ctx.lineWidth = Math.max(1, 0.5 * k);
        ctx.lineCap = 'butt';
        const lanes = Math.floor(run.width / 3.2);
        for (let lane = 1; lane < lanes; lane++) {
          const off = (lane / lanes - 0.5) * run.width;
          ctx.beginPath();
          for (let i = 0; i < p.n; i++) {
            const x = this.px(p.x[i] - p.tz[i] * off), z = this.px(p.z[i] + p.tx[i] * off);
            if (i) ctx.lineTo(x, z);
            else ctx.moveTo(x, z);
          }
          ctx.stroke();
        }
        ctx.lineCap = 'round';
      }

      // Moguls: bumps appear in a staggered pattern and multiply as the run wears.
      if (wear > 0.25) {
        const density = (wear - 0.25) / 0.75;
        ctx.fillStyle = `rgba(110,134,176,${(0.2 + 0.4 * density).toFixed(3)})`;
        const stepS = 5.2, stepW = 5.4;
        const rows = Math.floor(run.length / stepS);
        const cols = Math.max(1, Math.floor((run.width - 5) / stepW));
        let seed = run.id * 7919 + 17;
        for (let r = 1; r < rows; r++) {
          const f = ((r * stepS) / run.length) * (p.n - 1);
          const i = Math.min(p.n - 1, Math.floor(f));
          for (let c = 0; c < cols; c++) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            if (seed / 4294967296 > density) continue;
            const off = ((c + (r % 2 ? 0.75 : 0.25)) / cols - 0.5) * (run.width - 5);
            const x = this.px(p.x[i] - p.tz[i] * off), z = this.px(p.z[i] + p.tx[i] * off);
            ctx.beginPath();
            ctx.ellipse(x, z, 1.5 * k, 1.05 * k, Math.atan2(p.tz[i], p.tx[i]) + Math.PI / 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Build-zone rings (shown while a build tool is active).
    for (const zr of this.zones) {
      ctx.strokeStyle = zr.color;
      ctx.lineWidth = 2.2 * k;
      ctx.setLineDash([7 * k, 5 * k]);
      ctx.beginPath();
      ctx.arc(this.px(zr.x), this.px(zr.z), zr.r * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = zr.color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.setLineDash([]);
    this.texture.needsUpdate = true;
  }

  /** True if any run's snow has visibly changed since the last repaint. */
  get wearChanged(): boolean {
    for (const run of this.game.runs) if (this.drawnWear.get(run.id) !== wearLevel(run)) return true;
    return false;
  }

  /** Rings marking everywhere a new lift or run could connect. */
  setBuildZones(on: boolean) {
    const zones: ZoneRing[] = [];
    if (on) {
      zones.push({ x: VILLAGE.x, z: VILLAGE.z, r: VILLAGE_RADIUS, color: '#f2a03d' });
      for (const l of this.game.lifts) {
        zones.push({ x: l.b.x, z: l.b.z, r: LINK_RADIUS, color: '#e5484d' });
        if (!this.game.inVillage(l.a)) zones.push({ x: l.a.x, z: l.a.z, r: LINK_RADIUS, color: '#2fa3d9' });
      }
    }
    this.zones = zones;
    this.redraw();
  }
}
