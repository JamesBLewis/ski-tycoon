import { SIDE_LANE } from '../sim/lots';
import { ROAD_WIDTH } from '../sim/roads';
import * as THREE from 'three';
import { DEG } from '../core/rng';
import { LINK_RADIUS, slopeClass, VILLAGE, VILLAGE_RADIUS, WORLD_SIZE } from '../config';
import type { Game } from '../sim/game';
import { LANE_WIDTH, mogulSpots, type Run } from '../sim/runs';
import { THIN_COVER } from '../sim/weather';
import { BUS_STOP } from '../sim/skiers';

export const SLOPE_OVERLAY = ['#58c878', '#5aa4ec', '#4a5263', '#c2475a'];
const EDGE = ['#2fa84f', '#2d7dd2', '#1f2633', '#1f2633'];
/** Spacing of the ribs a snowcat's comb leaves, in world units (four to a pass). */
const CORD_RIB = 2.25;

/** Snow wear is drawn in a few steps so the texture is only repainted when a run visibly changes. */
export const WEAR_LEVELS = 12;
export const wearLevel = (run: Run) => Math.round((run.surface / 100) * WEAR_LEVELS);
/** Everything about a run that changes how its snow is painted. */
const surfaceKey = (run: Run) => `${wearLevel(run)}|${run.depth < THIN_COVER ? 1 : 0}|${run.out ? 1 : 0}|${run.lit ? 1 : 0}|${run.grooming ? 1 : 0}|${run.groomed.toFixed(2)}|${Math.round(run.buried * 6)}`;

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
  /** Surface state each run was last painted in. */
  private drawnWear = new Map<number, string>();
  /** Where the floodlights and village lamps fall: used as the terrain's glow map at night. */
  readonly lightCanvas: HTMLCanvasElement;
  readonly lightTexture: THREE.CanvasTexture;
  private lightCtx: CanvasRenderingContext2D;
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
    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = this.lightCanvas.height = 1024;
    this.lightCtx = this.lightCanvas.getContext('2d')!;
    this.lightTexture = new THREE.CanvasTexture(this.lightCanvas);
    this.lightTexture.flipY = false;
    this.lightTexture.colorSpace = THREE.SRGBColorSpace;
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
    // Built roads: ploughed banks either side of grey tarmac, with a dashed centre line.
    for (const r of this.game.roads) {
      const line = r.samples.map((p) => [p.x, p.z] as [number, number]);
      road(line, ROAD_WIDTH + 5, '#e3e9f2');
      road(line, ROAD_WIDTH, '#5d6573');
    }
    ctx.setLineDash([5 * k, 7 * k]);
    for (const r of this.game.roads) road(r.samples.map((p) => [p.x, p.z] as [number, number]), 0.7, '#cfd6e0');
    ctx.setLineDash([]);
    // Car parks: a ploughed apron round each one, and the two driveways out to its road.
    for (const l of this.game.lots) {
      ctx.save();
      ctx.translate(this.px(l.x), this.px(l.z));
      ctx.rotate(-l.rot);
      ctx.fillStyle = '#e3e9f2';
      ctx.fillRect((-l.w / 2 - 3) * k, (-l.d / 2 - 3) * k, (l.w + 6) * k, (l.d + 6) * k);
      ctx.restore();
      if (!l.connected) continue;
      const e = l.entry(), x = l.exit();
      road([[l.inAccess.x, l.inAccess.z], [e.x, e.z]], SIDE_LANE, '#5d6573');
      road([[l.outAccess.x, l.outAccess.z], [x.x, x.z]], SIDE_LANE, '#5d6573');
    }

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
    // Both edges of a run as two lines `out` beyond its half-width (for glades, which have no fill).
    const edges = (run: Run, out: number) => {
      const p = run.plan;
      for (const side of [-1, 1]) {
        const off = side * (run.width * 0.5 + out);
        ctx.beginPath();
        for (let i = 0; i < p.n; i++) {
          const x = this.px(p.x[i] - p.tz[i] * off), z = this.px(p.z[i] + p.tx[i] * off);
          if (i) ctx.lineTo(x, z);
          else ctx.moveTo(x, z);
        }
        ctx.stroke();
      }
    };
    const groomed = runs.filter((r) => r.kind !== 'glade');
    const glades = runs.filter((r) => r.kind === 'glade');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const run of runs) {
      if (run.id !== this.selectedRun) continue;
      ctx.strokeStyle = '#ffcf3f';
      if (run.kind === 'glade') {
        ctx.lineWidth = 3 * k;
        ctx.setLineDash([6 * k, 4 * k]);
        edges(run, 2);
        ctx.setLineDash([]);
      } else {
        ctx.lineWidth = (run.width + 9) * k;
        trace(run);
        ctx.stroke();
      }
    }
    // Once built, a piste is just smoother, slightly bluer snow with a soft shoulder where the
    // groomed edge meets the untouched snow. The grade colour only outlines it while building or
    // looking at the slope overlay, when telling runs apart matters most; otherwise the piste
    // markers and labels say what it is.
    const bold = this.zones.length > 0 || this.showSlope;
    if (bold) {
      for (const run of groomed) {
        ctx.strokeStyle = 'rgba(120,146,188,0.55)';
        ctx.lineWidth = (run.width + 2.6) * k;
        trace(run);
        ctx.stroke();
      }
      for (const run of groomed) {
        ctx.strokeStyle = EDGE[run.difficulty];
        ctx.lineWidth = (run.width + 3.4) * k;
        trace(run);
        ctx.stroke();
        if (run.difficulty === 3) {
          ctx.strokeStyle = '#d6404f';
          ctx.lineWidth = (run.width + 1.4) * k;
          trace(run);
          ctx.stroke();
        }
      }
    } else {
      for (const [extra, alpha] of [[7, 0.05], [4, 0.07], [1.6, 0.09]] as const) {
        for (const run of groomed) {
          ctx.strokeStyle = `rgba(126,150,190,${alpha})`;
          ctx.lineWidth = (run.width + extra) * k;
          trace(run);
          ctx.stroke();
        }
      }
    }
    for (const run of groomed) {
      const wear = 1 - wearLevel(run) / WEAR_LEVELS; // 0 = fresh corduroy, 1 = skied out
      this.drawnWear.set(run.id, surfaceKey(run));
      // Fresh snow is bright; skied-off snow goes grey-blue and icy. Cat tracks are packed a shade greyer.
      const track = run.kind === 'track' ? 5 : 0;
      const tone = (fresh: number, worn: number) => Math.round(fresh - track + (worn - fresh) * wear);
      ctx.strokeStyle = this.showSlope ? 'rgba(240,245,252,0.85)' : `rgb(${tone(245, 214)},${tone(248, 224)},${tone(253, 237)})`;
      ctx.lineWidth = run.width * k;
      trace(run);
      ctx.stroke();
    }
    // Where a piste runs past a lift terminal, the snow is packed wide round it: room to ski round
    // the rope fence rather than through the station.
    for (const lift of this.game.lifts) {
      for (const top of [false, true]) {
        if (!(top ? lift.fencedTop : lift.fencedBase)) continue;
        const o = top ? lift.b : lift.a, sgn = top ? -1 : 1;
        const reach = Math.max(8, lift.plan.terminal);
        const ax = o.x + lift.dirX * sgn * -4, az = o.z + lift.dirZ * sgn * -4;
        const bx = o.x + lift.dirX * sgn * (reach + 3), bz = o.z + lift.dirZ * sgn * (reach + 3);
        for (const [extra, style] of [[9, 'rgba(126,150,190,0.07)'], [5, 'rgba(126,150,190,0.09)'], [0, 'rgb(243,246,252)']] as const) {
          ctx.strokeStyle = style;
          ctx.lineWidth = (lift.gauge + 26 + extra) * k;
          ctx.beginPath();
          ctx.moveTo(this.px(ax), this.px(az));
          ctx.lineTo(this.px(bx), this.px(bz));
          ctx.stroke();
        }
      }
    }
    // A glade is not cut: only skiers' tracks show it, a faint wash that deepens as it gets skied
    // out and fades towards the trees. While building, a dashed grade-coloured edge marks it.
    for (const run of glades) {
      const wear = 1 - wearLevel(run) / WEAR_LEVELS;
      this.drawnWear.set(run.id, surfaceKey(run));
      const tracked = (0.25 + 0.75 * wear) * (1 - 0.8 * run.buried);
      for (const [frac, alpha] of [[1, 0.05], [0.75, 0.06], [0.45, 0.07]] as const) {
        ctx.strokeStyle = `rgba(132,154,196,${(alpha * tracked).toFixed(3)})`;
        ctx.lineWidth = run.width * frac * k;
        trace(run);
        ctx.stroke();
      }
      if (bold) {
        ctx.strokeStyle = EDGE[run.difficulty];
        ctx.lineWidth = 1.8 * k;
        ctx.setLineDash([5 * k, 5 * k]);
        edges(run, 0.5);
        ctx.setLineDash([]);
      }
    }
    // Everything a snowcat or a skier has done to the snow goes on after every run's base fill,
    // so where runs meet or cross, one run's snow never paints over the other's lines.
    for (const run of runs) {
      const wear = 1 - wearLevel(run) / WEAR_LEVELS;
      // Corduroy wherever a snowcat has been, laid down pass by pass the way it drove,
      // fading as skiers carve it away. A run no cat has touched has none.
      // New snow lies over it: the ribs soften and then vanish until the cat comes back.
      const ribs = (1 - wear / 0.8) * (1 - run.buried);
      if (ribs > 0.04 && run.groomed > 0) this.corduroy(run, run.groomed, ribs, false);

      // The scraped, icy trough just below each mogul's crest, where everyone turns. In the
      // checkerboard these line up into the zig-zag troughs (the bumps themselves are 3D).
      for (const m of mogulSpots(run)) {
        const down = 0.85 * m.halfL;
        ctx.fillStyle = `rgba(104,130,176,${((0.2 + 0.35 * m.h) * (1 - 0.7 * run.buried)).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(this.px(m.x + Math.sin(m.angle) * down), this.px(m.z + Math.cos(m.angle) * down), 0.9 * m.halfW * k, 0.34 * m.halfL * k, -m.angle, 0, Math.PI * 2);
        ctx.fill();
      }

    }
    // Fresh corduroy behind a working snowcat (finished passes, then the one it is on) goes
    // over everything, including the old snow of any run it crosses.
    for (const run of runs) if (run.grooming) this.corduroy(run, run.groomDone, 1, true);
    for (const run of runs) {
      const p = run.plan;

      // Thin cover: earth and rock starting to show through.
      if (run.depth < THIN_COVER) {
        const bare = Math.min(1, (THIN_COVER - run.depth) / (THIN_COVER - 6));
        let seed = (run.id * 2654435761) >>> 0;
        const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
        const patches = Math.floor((run.length * run.width * bare) / 55);
        for (let n = 0; n < patches; n++) {
          const i = Math.floor(next() * (p.n - 1));
          const off = (next() - 0.5) * (run.width - 4);
          ctx.fillStyle = next() < 0.5 ? 'rgba(104,88,72,0.75)' : 'rgba(128,132,128,0.7)';
          ctx.beginPath();
          ctx.ellipse(this.px(p.x[i] - p.tz[i] * off), this.px(p.z[i] + p.tx[i] * off), (0.8 + next() * 1.4) * k, (0.5 + next() * 0.8) * k, next() * 3.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Closed, for lack of snow or by the resort: a red wash so it reads as shut.
      if (run.out) {
        ctx.strokeStyle = 'rgba(214,64,79,0.22)';
        ctx.lineWidth = run.width * k;
        trace(run);
        ctx.stroke();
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
    this.paintLights();
  }

  /** Pools of light on the snow: floodlit runs, the village plaza, buildings and lift stations. */
  private paintLights() {
    const ctx = this.lightCtx, S = this.lightCanvas.width, k = S / WORLD_SIZE;
    const px = (v: number) => (v + WORLD_SIZE / 2) * k;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, S, S);
    ctx.globalCompositeOperation = 'lighter';
    const pool = (x: number, z: number, r: number, strength: number) => {
      const g = ctx.createRadialGradient(px(x), px(z), 0, px(x), px(z), r * k);
      g.addColorStop(0, `rgba(255,214,150,${strength})`);
      g.addColorStop(1, 'rgba(255,214,150,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px(x), px(z), r * k, 0, Math.PI * 2);
      ctx.fill();
    };
    pool(VILLAGE.x, VILLAGE.z + 34, 78, 0.5);
    pool(VILLAGE.x + 34, VILLAGE.z + 52, 34, 0.45);
    for (const b of this.game.buildings) pool(b.x, b.z, b.type.radius + 20, 0.55);
    for (const l of this.game.lifts) {
      pool(l.a.x, l.a.z, 22, 0.4);
      pool(l.b.x, l.b.z, 18, 0.3);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const run of this.game.runs) {
      if (!run.lit) continue;
      const p = run.plan;
      for (const [extra, alpha] of [[14, 0.2], [4, 0.45], [-4, 0.5]] as const) {
        ctx.strokeStyle = `rgba(255,236,196,${alpha})`;
        ctx.lineWidth = (run.width + extra) * k;
        ctx.beginPath();
        ctx.moveTo(px(p.x[0]), px(p.z[0]));
        for (let i = 1; i < p.n; i++) ctx.lineTo(px(p.x[i]), px(p.z[i]));
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    this.lightTexture.needsUpdate = true;
  }

  /**
   * Paint the corduroy a snowcat leaves on the first `done` passes of a run (see `Run.groomed`).
   * Each pass is one tiller-width strip along the line the cat drove, ribbed lengthways, with
   * alternate passes a shade apart because the cat drove them in opposite directions.
   * `fresh` also repaints the snow underneath, covering bumps and wear the cat has flattened.
   */
  private corduroy(run: Run, done: number, strength: number, fresh: boolean) {
    const ctx = this.ctx, k = this.k, p = run.plan;
    const half = run.width * 0.5;
    const line = (off: number, i0: number, i1: number) => {
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = this.px(p.x[i] - p.tz[i] * off), z = this.px(p.z[i] + p.tx[i] * off);
        if (i === i0) ctx.moveTo(x, z);
        else ctx.lineTo(x, z);
      }
      ctx.stroke();
    };
    ctx.lineCap = 'butt';
    for (let lane = 0; lane < run.groomLanes; lane++) {
      const span = run.groomedSpan(lane, done);
      if (!span) continue;
      const i0 = Math.max(0, Math.floor((span[0] / run.length) * (p.n - 1)));
      const i1 = Math.min(p.n - 1, Math.ceil((span[1] / run.length) * (p.n - 1)));
      if (i1 <= i0) continue;
      // The strip this pass covered, trimmed to the piste.
      const mid = run.laneOffset(lane);
      const lo = Math.max(-half, mid - LANE_WIDTH * 0.5), hi = Math.min(half, mid + LANE_WIDTH * 0.5);
      if (hi <= lo) continue;
      if (fresh) {
        ctx.strokeStyle = 'rgb(244,248,253)';
        ctx.lineWidth = (hi - lo + 0.4) * k;
        line((lo + hi) * 0.5, i0, i1);
      }
      if (lane % 2) {
        ctx.strokeStyle = `rgba(150,172,208,${(0.07 * strength).toFixed(3)})`;
        ctx.lineWidth = (hi - lo) * k;
        line((lo + hi) * 0.5, i0, i1);
      }
      ctx.strokeStyle = `rgba(140,165,204,${(0.3 * strength).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 0.55 * k);
      for (let rib = -1.5; rib <= 1.5; rib++) {
        const off = mid + rib * CORD_RIB;
        if (off > lo + 0.4 && off < hi - 0.4) line(off, i0, i1);
      }
    }
    ctx.lineCap = 'round';
  }

  /** True if any run's snow has visibly changed since the last repaint. */
  get wearChanged(): boolean {
    for (const run of this.game.runs) if (run.grooming || this.drawnWear.get(run.id) !== surfaceKey(run)) return true;
    return false;
  }

  /** The mountain has been reshaped: the slope map is stale. */
  terrainChanged() {
    this.slopeCanvas = null;
    this.redraw();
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
