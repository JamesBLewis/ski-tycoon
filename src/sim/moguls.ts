/**
 * Moguls, built the way skiers really build them.
 *
 * Every turn scrapes snow off one spot and drops it a little further down. On a fresh slope
 * those piles start out random, but once one is big enough skiers turn on its downhill side to
 * check their speed, and that feedback lines the piles up into a field: a checkerboard of bumps
 * one turn apart, with troughs zig-zagging down between them. Each bump has a long uphill face
 * where the scraped snow lands and a short, steep, icy downhill face where everyone turns, and
 * because snow moves off the downhill face onto the uphill face of the next bump, the whole
 * field creeps slowly uphill. A snowcat flattens it.
 *
 * (After "The surprising motion of ski moguls", Physics Today, 2009: spacing scales with skier
 * speed, measured fields are about 5.7 m apart, and bumps migrate about 8 cm a day.)
 */

/** Height of a full-grown mogul, in world units (about 1.2 m). */
export const MOGUL_MAX_H = 0.6;
/** Spacing across the run between bumps in the same row. */
export const MOGUL_ACROSS = 3.6;
/** Where the crest sits along a bump: past the middle, so the downhill face is short and steep. */
const CREST = 0.3;
/** Bump footprint as a share of the row and column spacing (rows overlap a little). */
const FOOT_ALONG = 1.55;
const FOOT_ACROSS = 1.08;
/** Moguls migrate uphill: world units per unit of run condition skied off (about 8 cm a busy day). */
const MIGRATE = 0.0005;
/** Field height at which the random early piles have locked into a regular pattern. */
const LOCK_IN = 0.3;
/** Bumps smaller than this are just texture: not drawn as 3D moguls. */
export const MOGUL_VISIBLE = 0.12;

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Height of a mogul (0..1) at a point in its own frame: `a` runs along the fall line from -1
 * (uphill end) to +1 (downhill end), `b` across from -1 to +1. Long gentle uphill face, a broad
 * flattish top just past the middle, then a short steep downhill face. The renderer builds the
 * bump mesh from this, and skiers ride over it, so the picture and the simulation agree.
 */
export function mogulProfile(a: number, b: number): number {
  if (a <= -1 || a >= 1 || b <= -1 || b >= 1) return 0;
  const along = a < CREST ? smooth((a + 1) / (1 + CREST)) : smooth((1 - a) / (1 - CREST));
  const across = Math.cos((b * Math.PI) / 2);
  return Math.min(1, 1.06 * along) * across;
}

/** Row spacing down the fall line: skiers go faster on steeper ground and turn wider (l ∝ v²). */
export function mogulSpacing(slopeDeg: number): number {
  return 2.4 + 0.9 * Math.min(1.5, Math.max(0.42, 0.55 + slopeDeg / 24));
}

export interface MogulRunShape {
  readonly length: number;
  readonly width: number;
  /** Fall-line slope in degrees at distance `s` from the top. */
  slopeAt(s: number): number;
}

/** One visible bump, in run coordinates. */
export interface MogulBump {
  s: number;
  off: number;
  /** 0..1 */
  h: number;
  /** Half-length along the run and half-width across it, in world units. */
  halfL: number;
  halfW: number;
}

/**
 * A run's mogul field: a fixed checkerboard of bump sites, each with a height that grows where
 * skiers turn and is wiped flat by a snowcat.
 */
export class MogulField {
  /** Distance from the top of each row of bumps (before migration). */
  readonly rowS: Float32Array;
  /** Half the row spacing at each row, so a bump spans about one turn. */
  readonly rowHalf: Float32Array;
  readonly cols: number;
  /** Bump heights, 0..1, row by row. */
  readonly h: Float32Array;
  /** Each site's own luck: how readily snow piles there before the pattern takes over. */
  readonly seed: Float32Array;
  /** Sites that fall outside the piste (odd rows are shifted half a column). */
  readonly valid: Uint8Array;
  /** How far the whole field has crept uphill, in world units. */
  drift = 0;
  private sum = 0;
  private readonly count: number;
  private readonly centre: number;

  constructor(private run: MogulRunShape, id: number) {
    const rows: number[] = [];
    let s = mogulSpacing(run.slopeAt(0)) * 0.8;
    while (s < run.length - 2) {
      rows.push(s);
      s += mogulSpacing(run.slopeAt(s));
    }
    this.rowS = Float32Array.from(rows);
    this.rowHalf = this.rowS.map((v) => mogulSpacing(run.slopeAt(v)) * 0.5);
    this.cols = Math.max(1, Math.floor((run.width - 3) / MOGUL_ACROSS) + 1);
    this.centre = (this.cols - 1) / 2 + 0.25;
    const n = rows.length * this.cols;
    this.h = new Float32Array(n);
    this.seed = new Float32Array(n);
    this.valid = new Uint8Array(n);
    let rnd = (id * 2654435761 + 97) >>> 0;
    // Bumps only form where people ski: the outer couple of metres of the piste stay smooth.
    const edge = run.width * 0.5 - 2.4;
    let count = 0;
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        rnd = (rnd * 1664525 + 1013904223) >>> 0;
        this.seed[i] = rnd / 4294967296;
        if (Math.abs(this.offOf(r, c)) <= edge) {
          this.valid[i] = 1;
          count++;
        }
      }
    }
    this.count = Math.max(1, count);
  }

  get rows(): number { return this.rowS.length; }

  /** Sideways offset of a bump site: a checkerboard, odd rows half a column across. */
  offOf(r: number, c: number): number {
    return (c + 0.5 * (r & 1) - this.centre) * MOGUL_ACROSS;
  }

  /** Where row `r` sits now, after migrating uphill. */
  sOf(r: number): number { return this.rowS[r] - this.drift; }

  /** Mean bump height over the field, 0..1. */
  get mean(): number { return Math.max(0, this.sum / this.count); }

  /** Fractional row index at distance `s` (0 at the first row, 1 at the next, ...). */
  rowPhase(s: number): number {
    const rs = this.rowS, n = rs.length;
    if (!n) return 0;
    const x = s + this.drift;
    if (x <= rs[0]) return (x - rs[0]) / (this.rowHalf[0] * 2);
    let lo = 0, hi = n - 1;
    if (x >= rs[hi]) return hi + (x - rs[hi]) / (this.rowHalf[hi] * 2);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rs[mid] <= x) lo = mid;
      else hi = mid;
    }
    return lo + (x - rs[lo]) / (rs[hi] - rs[lo]);
  }

  private set(i: number, v: number) {
    this.sum += v - this.h[i];
    this.h[i] = v;
  }

  /** Footprint of a bump: it spreads a little as it grows. */
  halfL(r: number, h: number) { return this.rowHalf[r] * FOOT_ALONG * (0.6 + 0.4 * h); }
  halfW(h: number) { return MOGUL_ACROSS * 0.5 * FOOT_ACROSS * (0.6 + 0.4 * h); }

  /**
   * A skier at (s, off) has scraped `amount` of condition off the run. Half the snow lands on the
   * nearest bump site and the rest spills onto the two below it, more on steep pitches and in
   * soft snow. While the field is young each site's luck decides where piles grow (a random
   * walk, like the first few hundred skiers on fresh snow); once the bumps are big enough that
   * skiers turn around them, the pattern locks in and every bump in the field grows alike. On
   * average the field's height tracks how skied-off the run is.
   */
  deposit(s: number, off: number, amount: number, soft = 1) {
    const n = this.rows;
    if (!n) return;
    const r = Math.min(n - 1, Math.max(0, Math.round(this.rowPhase(s))));
    const c = Math.round(off / MOGUL_ACROSS + this.centre - 0.5 * (r & 1));
    const steep = Math.min(1.5, Math.max(0.3, this.run.slopeAt(this.rowS[r]) / 18));
    const lock = Math.min(1, this.mean / LOCK_IN);
    const total = (amount / 100) * this.count * steep * soft;
    this.grow(r, c, total * 0.5, lock);
    if (r + 1 < n) {
      // Checkerboard neighbours one row down: the same column and the next one across or back.
      const c2 = c + ((r & 1) ? 1 : -1);
      this.grow(r + 1, c, total * 0.25, lock);
      this.grow(r + 1, c2, total * 0.25, lock);
    }
    this.drift = Math.min(this.rowHalf[0], this.drift + amount * MIGRATE);
  }

  private grow(r: number, c: number, dh: number, lock: number) {
    if (c < 0 || c >= this.cols) return;
    const i = r * this.cols + c;
    if (!this.valid[i]) return;
    const luck = 0.3 + this.seed[i] * 1.4;
    // Once locked in, a small bump in the pattern catches up with its neighbours.
    const even = 1 + lock * (0.6 - this.h[i]);
    this.set(i, Math.min(1, this.h[i] + dh * (luck + (1 - luck) * lock) * even));
  }

  /** Fresh snow or a partial resurface: every bump shrinks by the same share. */
  soften(keep: number) {
    if (keep >= 1) return;
    for (let i = 0; i < this.h.length; i++) if (this.h[i]) this.set(i, this.h[i] * Math.max(0, keep));
  }

  /** Flatten every bump site for which `groomed(s, off)` is true. */
  flatten(groomed: (s: number, off: number) => boolean) {
    const cols = this.cols;
    for (let r = 0; r < this.rows; r++) {
      const s = this.sOf(r);
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (this.h[i] && groomed(s, this.offOf(r, c))) this.set(i, 0);
      }
    }
  }

  /**
   * Flatten the bumps within `radius` of (s, off): a snowcat's tiller passing over this run.
   * A round brush, because the cat may be crossing the run at any angle; swept along its path
   * it clears a strip one tiller wide.
   */
  flattenNear(s: number, off: number, radius: number) {
    const n = this.rows;
    if (!n || this.sum <= 0) return;
    const r0 = Math.max(0, Math.floor(this.rowPhase(s - radius)));
    const r1 = Math.min(n - 1, Math.ceil(this.rowPhase(s + radius)));
    for (let r = r0; r <= r1; r++) {
      const ds = this.sOf(r) - s;
      if (Math.abs(ds) > radius) continue;
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        const dw = this.offOf(r, c) - off;
        if (this.h[i] && ds * ds + dw * dw <= radius * radius) this.set(i, 0);
      }
    }
  }

  /** Wipe the whole field (a snowcat has done every pass). */
  clear() {
    this.h.fill(0);
    this.sum = 0;
    this.drift = 0;
  }

  /** Grow a field to match a run's condition without simulating the skiers (loading a save). */
  settle(condition: number) {
    const level = Math.max(0, (100 - condition) / 100);
    for (let i = 0; i < this.h.length; i++) {
      if (this.valid[i]) this.set(i, Math.min(1, level * (0.45 + this.seed[i] * 1.1)));
    }
  }

  /** Height of the snow surface above the piste at (s, off), in world units. */
  heightAt(s: number, off: number): number {
    const n = this.rows;
    if (!n || this.sum <= 0) return 0;
    const r0 = Math.round(this.rowPhase(s));
    let best = 0;
    for (let r = Math.max(0, r0 - 1); r <= Math.min(n - 1, r0 + 1); r++) {
      const c0 = Math.round(off / MOGUL_ACROSS + this.centre - 0.5 * (r & 1));
      for (let c = Math.max(0, c0 - 1); c <= Math.min(this.cols - 1, c0 + 1); c++) {
        const i = r * this.cols + c;
        const h = this.h[i];
        if (h < MOGUL_VISIBLE) continue;
        const v = h * mogulProfile((s - this.sOf(r)) / this.halfL(r, h), (off - this.offOf(r, c)) / this.halfW(h));
        if (v > best) best = v;
      }
    }
    return best * MOGUL_MAX_H;
  }

  /** Every bump big enough to draw. */
  bumps(): MogulBump[] {
    const out: MogulBump[] = [];
    const cols = this.cols;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < cols; c++) {
        const h = this.h[r * cols + c];
        if (h < MOGUL_VISIBLE) continue;
        out.push({ s: this.sOf(r), off: this.offOf(r, c), h, halfL: this.halfL(r, h), halfW: this.halfW(h) });
      }
    }
    return out;
  }

  /**
   * The line a skier takes through the field, as a sideways offset at distance `s`. `lane` picks
   * which column to follow. In the checkerboard, the gaps in one row are where the bumps are in
   * the next, so a line that swings a quarter column each way once per row stays in the troughs
   * (the zipper line), and the same swing shifted half a column rides over the tops.
   */
  lineAt(s: number, lane: number, tops: boolean): number {
    const u = this.rowPhase(s);
    return (lane + (tops ? 0.25 : 0.75) - this.centre) * MOGUL_ACROSS - (MOGUL_ACROSS / 4) * Math.cos(Math.PI * u);
  }

  /** The column whose line runs nearest a sideways offset. */
  laneNear(off: number, tops: boolean): number {
    const lane = Math.round(off / MOGUL_ACROSS + this.centre - (tops ? 0.25 : 0.75));
    return Math.min(this.cols - (tops ? 1 : 2), Math.max(0, lane));
  }
}
