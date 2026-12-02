import { GAME_MIN_PER_SEC, VILLAGE, VILLAGE_RADIUS, type Vec2 } from '../config';
import { Rng } from '../core/rng';
import type { Game } from './game';
import { St } from './skiers';

export type Species = 'wombat' | 'kangaroo' | 'emu';
export type BirdKind = 'cockatoo' | 'rosella';

/** A wombat, kangaroo or emu going about its day. */
export interface Animal {
  kind: Species;
  /** Kangaroos keep to a mob and emus to a pair; wombats are loners (-1). */
  group: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  state: 'graze' | 'move' | 'flee';
  tx: number;
  tz: number;
  timer: number;
  /** Distance covered, for the hop, stride or waddle. */
  gait: number;
  /** Distance since it last left a print, and which foot is next. */
  stride: number;
  left: boolean;
}

/** One set of prints in the snow. */
export interface Track {
  x: number;
  z: number;
  heading: number;
  /** 1 when fresh, fading to 0 as it weathers and fills with new snow. */
  strength: number;
  /** Prints on a piste are skied over and go quickly. */
  piste: boolean;
}

/** How far apart each animal leaves its prints, and how many are remembered. */
export const TRACK_STEP: Record<Species, number> = { wombat: 1.7, kangaroo: 6.5, emu: 2.7 };
export const TRACK_CAP: Record<Species, number> = { wombat: 1000, kangaroo: 700, emu: 900 };
/** Seconds for a print to weather away in still weather, and how much of one each centimetre of snowfall fills in. */
const TRACK_LIFE = 260;
const TRACK_SNOW = 0.16;

export interface Bird {
  kind: BirdKind;
  flock: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Where in the wing beat, 0 to 1. */
  flap: number;
}

interface Flock {
  kind: BirdKind;
  x: number;
  z: number;
  tx: number;
  tz: number;
  angle: number;
  radius: number;
  height: number;
}

interface Group {
  x: number;
  z: number;
  home: Vec2;
  timer: number;
}

const TRAITS: Record<Species, { speed: number; flee: number; shy: number; spread: number; bit: number; said: string[] }> = {
  // Wombats take no notice of anybody.
  wombat: { speed: 2.2, flee: 0, shy: 0, spread: 60, bit: 1, said: ['A wombat just trundled across the run!', 'I had to ski around a wombat'] },
  kangaroo: { speed: 5, flee: 19, shy: 30, spread: 20, bit: 2, said: ['There is a mob of roos beside the run!', 'A kangaroo bounded right past me'] },
  emu: { speed: 5.5, flee: 15, shy: 22, spread: 26, bit: 4, said: ['An emu gave me a filthy look', 'There are emus on the mountain!'] },
};
/** How close a guest has to pass to notice an animal. */
const SPOT = 26;
const TAU = Math.PI * 2;

/**
 * The locals. Wombats potter about wherever they please, mobs of kangaroos and pairs of emus
 * graze the lower slopes and bolt when skiers come too close, and flocks of cockatoos and
 * rosellas wheel over the trees by day. Guests who pass one are delighted. Pure simulation,
 * seeded separately from the rest of the game so the wildlife never changes how a resort plays out.
 */
export class Wildlife {
  animals: Animal[] = [];
  birds: Bird[] = [];
  private groups: Group[] = [];
  private flocks: Flock[] = [];
  private rng: Rng;
  private lookTimer = 0;
  /** Prints in the snow, oldest first, by species. */
  tracks: Record<Species, Track[]> = { wombat: [], kangaroo: [], emu: [] };
  /** Bumped whenever the tracks change, so the renderer knows to redraw them. */
  trackStamp = 0;
  sightingsToday = 0;

  constructor(private game: Game) {
    this.rng = new Rng(game.seed * 53 + 911);
    this.populate();
  }

  /** Ground an animal would choose to stand on: not the village, a cliff, the summit or somebody's building. */
  habitable(x: number, z: number, lowOnly = false): boolean {
    const t = this.game.terrain;
    if (!t.inBounds(x, z, 40)) return false;
    if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE_RADIUS + 20) return false;
    if (t.slopeAt(x, z) > 30) return false;
    const y = t.heightAt(x, z);
    if (y > t.maxHeight * (lowOnly ? 0.42 : 0.68)) return false;
    for (const b of this.game.buildings) if (Math.hypot(b.x - x, b.z - z) < b.type.radius + 8) return false;
    return true;
  }

  private somewhere(lowOnly: boolean): Vec2 {
    const half = this.game.terrain.half;
    for (let i = 0; i < 400; i++) {
      const x = this.rng.range(-half + 60, half - 60), z = this.rng.range(-half + 60, half - 60);
      if (this.habitable(x, z, lowOnly)) return { x, z };
    }
    return { x: VILLAGE.x - 260, z: VILLAGE.z - 40 };
  }

  private populate() {
    const rng = this.rng, t = this.game.terrain;
    const add = (kind: Species, x: number, z: number, group: number) => {
      this.animals.push({ kind, group, x, y: t.heightAt(x, z), z, heading: rng.range(0, TAU), state: 'graze', tx: x, tz: z, timer: rng.range(1, 12), gait: rng.range(0, 10), stride: 0, left: false });
    };
    for (let i = 0; i < 7; i++) {
      const p = this.somewhere(false);
      add('wombat', p.x, p.z, -1);
    }
    const herd = (kind: Species, groups: number, lo: number, hi: number) => {
      for (let g = 0; g < groups; g++) {
        const home = this.somewhere(true);
        const id = this.groups.length;
        this.groups.push({ x: home.x, z: home.z, home, timer: rng.range(8, 30) });
        const n = rng.int(lo, hi);
        for (let k = 0; k < n; k++) {
          const a = rng.range(0, TAU), r = rng.range(2, TRAITS[kind].spread * 0.6);
          add(kind, home.x + Math.cos(a) * r, home.z + Math.sin(a) * r, id);
        }
      }
    };
    herd('kangaroo', 3, 3, 5);
    herd('emu', 2, 2, 3);
    const flock = (kind: BirdKind, n: number) => {
      const p = this.somewhere(false), q = this.somewhere(false);
      const id = this.flocks.length;
      this.flocks.push({ kind, x: p.x, z: p.z, tx: q.x, tz: q.z, angle: rng.range(0, TAU), radius: rng.range(22, 34), height: rng.range(20, 30) });
      for (let k = 0; k < n; k++) this.birds.push({ kind, flock: id, x: p.x, y: 0, z: p.z, heading: 0, flap: rng.next() });
    };
    flock('cockatoo', 8);
    flock('cockatoo', 6);
    flock('rosella', 5);
    this.placeBirds(0);
  }

  /** Birds roost after dark. */
  get birdsOut(): boolean {
    const h = this.game.hour;
    return h > 6.3 && h < 18.6;
  }

  newDay() {
    this.sightingsToday = 0;
  }

  private placeBirds(dt: number) {
    const t = this.game.terrain;
    const counts = new Map<number, number>();
    for (const b of this.birds) {
      const f = this.flocks[b.flock];
      const i = counts.get(b.flock) ?? 0;
      counts.set(b.flock, i + 1);
      // Each bird trails the one in front around a loose, wobbling ring.
      const a = f.angle - i * 0.42;
      const r = f.radius * (0.75 + 0.25 * Math.sin(a * 1.7 + i));
      const x = f.x + Math.cos(a) * r, z = f.z + Math.sin(a) * r;
      b.heading = Math.atan2(x - b.x, z - b.z);
      b.x = x;
      b.z = z;
      b.y = t.heightAt(x, z) + f.height + Math.sin(a * 2.3 + i * 1.3) * 4;
      b.flap = (b.flap + dt * (b.kind === 'rosella' ? 5 : 3.2)) % 1;
    }
  }

  update(dt: number) {
    const rng = this.rng, t = this.game.terrain;

    // Mobs drift to a new patch of grazing every so often.
    for (const g of this.groups) {
      g.timer -= dt;
      if (g.timer > 0) continue;
      g.timer = rng.range(25, 60);
      for (let i = 0; i < 12; i++) {
        const a = rng.range(0, TAU), r = rng.range(40, 130);
        const x = g.home.x + Math.cos(a) * r, z = g.home.z + Math.sin(a) * r;
        if (this.habitable(x, z, true)) {
          g.x = x;
          g.z = z;
          break;
        }
      }
    }

    for (const a of this.animals) {
      const trait = TRAITS[a.kind];
      if (a.state === 'graze') {
        a.timer -= dt;
        if (a.timer <= 0) {
          // Pick somewhere new: near the mob for herd animals, anywhere handy for a wombat.
          const cx = a.group >= 0 ? this.groups[a.group].x : a.x, cz = a.group >= 0 ? this.groups[a.group].z : a.z;
          for (let i = 0; i < 8; i++) {
            const ang = rng.range(0, TAU), r = rng.range(4, trait.spread);
            const x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r;
            if (!this.habitable(x, z)) continue;
            a.tx = x;
            a.tz = z;
            a.state = 'move';
            break;
          }
          if (a.state === 'graze') a.timer = rng.range(2, 6);
        }
        continue;
      }
      const dx = a.tx - a.x, dz = a.tz - a.z;
      const d = Math.hypot(dx, dz);
      const speed = a.state === 'flee' ? trait.flee : trait.speed;
      const step = speed * dt;
      if (d <= step + 0.05) {
        a.x = a.tx;
        a.z = a.tz;
        a.state = 'graze';
        a.timer = rng.range(a.kind === 'wombat' ? 4 : 6, a.kind === 'wombat' ? 14 : 22);
      } else {
        const want = Math.atan2(dx, dz);
        let diff = want - a.heading;
        while (diff > Math.PI) diff -= TAU;
        while (diff < -Math.PI) diff += TAU;
        a.heading += Math.max(-5 * dt, Math.min(5 * dt, diff));
        a.x += (dx / d) * step;
        a.z += (dz / d) * step;
        // However hard it is running, it goes round the village, never through the edge of it.
        const vx = a.x - VILLAGE.x, vz = a.z - VILLAGE.z, vd = Math.hypot(vx, vz);
        if (vd < VILLAGE_RADIUS - 8 && vd > 0.01) {
          a.x = VILLAGE.x + (vx / vd) * (VILLAGE_RADIUS - 8);
          a.z = VILLAGE.z + (vz / vd) * (VILLAGE_RADIUS - 8);
        }
        a.gait += step;
        a.stride += step;
        if (a.stride >= TRACK_STEP[a.kind]) {
          a.stride = 0;
          a.left = !a.left;
          this.print(a);
        }
      }
      a.y = t.heightAt(a.x, a.z);
    }

    // Birds wheel over the trees and move on to another stand now and then.
    for (const f of this.flocks) {
      f.angle += dt * (f.kind === 'rosella' ? 0.75 : 0.5);
      const dx = f.tx - f.x, dz = f.tz - f.z;
      const d = Math.hypot(dx, dz);
      if (d < 4) {
        const p = this.somewhere(false);
        f.tx = p.x;
        f.tz = p.z;
      } else {
        f.x += (dx / d) * 4.5 * dt;
        f.z += (dz / d) * 4.5 * dt;
      }
    }
    this.placeBirds(dt);

    this.lookTimer += dt;
    if (this.lookTimer >= 0.5) {
      this.weather(this.lookTimer);
      this.lookTimer = 0;
      this.look();
    }
  }

  /** Leave a print where the animal is standing. */
  private print(a: Animal) {
    const list = this.tracks[a.kind];
    // An emu puts one foot down at a time, either side of its line; the others leave a pair.
    const off = a.kind === 'emu' ? (a.left ? -0.42 : 0.42) : 0;
    const x = a.x + Math.cos(a.heading) * off, z = a.z - Math.sin(a.heading) * off;
    const piste = this.game.runs.some((r) => r.nearest(x, z).dist < r.width * 0.5);
    list.push({ x, z, heading: a.heading, strength: 1, piste });
    if (list.length > TRACK_CAP[a.kind]) list.shift();
    this.trackStamp++;
  }

  /** Prints weather away slowly, are skied flat on a piste, and fill in fast when it snows. */
  private weather(dt: number) {
    const game = this.game;
    const snow = (game.weather.rate(game.hour) * dt * GAME_MIN_PER_SEC) / 60;
    let changed = false;
    for (const list of Object.values(this.tracks)) {
      if (!list.length) continue;
      changed = true;
      for (const t of list) t.strength -= (dt / TRACK_LIFE) * (t.piste ? 4 : 1) + snow * TRACK_SNOW;
      let gone = 0;
      for (let i = 0; i < list.length; i++) {
        if (list[i].strength > 0) list[i - gone] = list[i];
        else gone++;
      }
      list.length -= gone;
    }
    if (changed) this.trackStamp++;
  }

  /** Who is near what: guests notice animals, and the shy ones bolt. */
  private look() {
    const game = this.game, rng = this.rng;
    for (const a of this.animals) {
      const trait = TRAITS[a.kind];
      let nearest = Infinity, nx = 0, nz = 0;
      for (const sk of game.skiers.pool) {
        if (!sk.alive || sk.hidden || sk.state === St.Inside) continue;
        const dx = sk.x - a.x, dz = sk.z - a.z;
        const d = dx * dx + dz * dz;
        if (d > SPOT * SPOT) continue;
        if (d < nearest) {
          nearest = d;
          nx = dx;
          nz = dz;
        }
        if (sk.spotted & trait.bit) continue;
        sk.spotted |= trait.bit;
        this.sightingsToday++;
        game.skiers.cheer(sk, 2.5, trait.said[(sk.id + a.group + 1) % trait.said.length]);
      }
      if (!trait.shy || a.state === 'flee' || nearest > trait.shy * trait.shy) continue;
      // Bolt directly away, as far as there is decent ground to bolt over.
      const d = Math.sqrt(nearest) || 1;
      for (const far of [70, 45, 25]) {
        const jitter = rng.range(-0.5, 0.5);
        const ux = -nx / d, uz = -nz / d;
        const x = a.x + (ux * Math.cos(jitter) - uz * Math.sin(jitter)) * far, z = a.z + (ux * Math.sin(jitter) + uz * Math.cos(jitter)) * far;
        if (!this.habitable(x, z)) continue;
        a.tx = x;
        a.tz = z;
        a.state = 'flee';
        break;
      }
    }
  }
}
