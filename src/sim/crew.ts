import { VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';
import { DEPOT } from './groomers';

/** Somewhere that needs a member of staff before it can open. */
export interface Post {
  kind: 'lift' | 'building' | 'desk';
  id: number;
  name: string;
  /** Where the snowmobile pulls up. */
  x: number;
  z: number;
}

/** One operator and their snowmobile. */
export interface Sled {
  id: number;
  /** Staff base building it lives at, or -1 for the village yard. */
  baseId: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  state: 'home' | 'out' | 'post' | 'back';
  post: Post | null;
  path: Vec2[];
}

/** Operators the village yard can house before a staff base is needed. */
export const YARD_BEDS = 8;
export const BASE_BEDS = 8;
/** Game hours before first chair that the crew sets off. */
export const CREW_LEAD = 1.2;
const SLED_SPEED = 26;
const key = (kind: string, id: number) => `${kind}:${id}`;

/**
 * Lift operators, ticket sellers and hut staff. They live at the village yard or a staff base,
 * ride out by snowmobile before opening, and nothing opens until its operator has arrived.
 */
export class Crew {
  sleds: Sled[] = [];
  private staffedKeys = new Set<string>();
  private nextId = 1;
  private timer = 0;
  /** Out on the mountain (between the morning dispatch and the evening ride home). */
  working = false;

  constructor(private game: Game) {}

  /** How many operators there is housing for. */
  get beds(): number {
    return YARD_BEDS + this.bases().length * BASE_BEDS;
  }

  private bases() {
    return this.game.buildings.filter((b) => b.type.key === 'staffbase' && b.open);
  }

  /** Every job that wants an operator, most important first. */
  posts(): Post[] {
    const g = this.game;
    const out: Post[] = [{ kind: 'desk', id: -1, name: 'the village ticket office', x: VILLAGE.x + 46, z: VILLAGE.z + 44 }];
    for (const l of g.lifts) {
      if (!l.open) continue;
      const side = l.gauge * 0.5 + 8;
      out.push({ kind: 'lift', id: l.id, name: l.name, x: l.a.x + l.dirZ * side - l.dirX * 4, z: l.a.z - l.dirX * side - l.dirZ * 4 });
    }
    for (const b of g.buildings) {
      if (!b.open || !b.type.staffed) continue;
      const r = b.type.radius + 3;
      out.push({ kind: b.type.tickets ? 'desk' : 'building', id: b.id, name: b.name, x: b.x + Math.cos(b.rot) * r, z: b.z - Math.sin(b.rot) * r });
    }
    return out;
  }

  isStaffed(kind: Post['kind'], id: number): boolean {
    return this.staffedKeys.has(key(kind, id));
  }

  /** Posts that will stay shut today because there are not enough operators. */
  unfilled(): Post[] {
    const posts = this.posts();
    return posts.slice(Math.min(posts.length, this.sleds.length));
  }

  /** Where sled number i of a base parks overnight. */
  private homeSlot(sled: Sled, i: number): Vec2 {
    const base = this.game.buildingById(sled.baseId);
    if (base) {
      const c = Math.cos(base.rot), s = Math.sin(base.rot);
      const lx = -7.5 + (i % 6) * 3, lz = base.type.radius * 0.8 + 3 + Math.floor(i / 6) * 4;
      return { x: base.x + lx * c + lz * s, z: base.z - lx * s + lz * c };
    }
    return { x: DEPOT.x + 25 + (i % 3) * 3.4, z: DEPOT.z - 8 + Math.floor(i / 3) * 5 };
  }

  /** Match the fleet to the payroll and to the housing that exists. */
  sync() {
    const game = this.game;
    const want = Math.min(game.staff.operators, this.beds);
    while (this.sleds.length > want) this.sleds.pop();
    while (this.sleds.length < want) {
      this.sleds.push({ id: this.nextId++, baseId: -1, x: 0, y: 0, z: 0, heading: Math.PI, state: 'home', post: null, path: [] });
    }
    // Fill the village yard first, then each staff base in turn.
    const bases = this.bases();
    const counts = new Map<number, number>();
    this.sleds.forEach((sled, i) => {
      const wantBase = i < YARD_BEDS ? -1 : bases[Math.min(bases.length - 1, Math.floor((i - YARD_BEDS) / BASE_BEDS))]?.id ?? -1;
      const moved = sled.baseId !== wantBase || (sled.x === 0 && sled.z === 0);
      sled.baseId = wantBase;
      const n = counts.get(wantBase) ?? 0;
      counts.set(wantBase, n + 1);
      if (sled.state === 'home' && moved) this.park(sled, n);
    });
    this.refresh();
  }

  private park(sled: Sled, slot = this.sleds.filter((s) => s.baseId === sled.baseId).indexOf(sled)) {
    const p = this.homeSlot(sled, Math.max(0, slot));
    sled.x = p.x;
    sled.z = p.z;
    sled.y = this.game.terrain.heightAt(p.x, p.z);
    sled.heading = Math.PI;
    sled.state = 'home';
    sled.post = null;
    sled.path = [];
  }

  private refresh() {
    const posts = new Set(this.posts().map((p) => key(p.kind, p.id)));
    this.staffedKeys.clear();
    for (const s of this.sleds) {
      if (s.post && !posts.has(key(s.post.kind, s.post.id))) {
        // The job has gone (demolished or switched off): head back.
        if (s.state !== 'home') this.sendHome(s);
        continue;
      }
      if (s.state === 'post' && s.post) this.staffedKeys.add(key(s.post.kind, s.post.id));
    }
    for (const b of this.game.buildings) b.staffed = !b.type.staffed || this.isStaffed(b.type.tickets ? 'desk' : 'building', b.id);
  }

  /** Send idle operators to whichever posts nobody has yet taken. */
  private assign() {
    const taken = new Set(this.sleds.filter((s) => s.post && s.state !== 'back').map((s) => key(s.post!.kind, s.post!.id)));
    for (const post of this.posts()) {
      if (taken.has(key(post.kind, post.id))) continue;
      let best: Sled | null = null, bd = Infinity;
      for (const s of this.sleds) {
        if (s.state !== 'home') continue;
        const d = Math.hypot(s.x - post.x, s.z - post.z);
        if (d < bd) {
          bd = d;
          best = s;
        }
      }
      if (!best) break;
      best.post = post;
      best.state = 'out';
      best.path = this.routeTo(best, post);
    }
  }

  private routeTo(sled: Sled, post: Post): Vec2[] {
    const g = this.game.dayGraph;
    const goal = post.kind === 'lift' ? g.baseOf(post.id) ?? g.village : g.nearestUsable(post.x, post.z);
    const direct = Math.hypot(sled.x - post.x, sled.z - post.z);
    // Close by, or nothing built on the way: just ride straight there.
    if (direct < 140) return [{ x: post.x, z: post.z }];
    return this.game.groomers.route(sled, goal, { x: post.x, z: post.z });
  }

  private sendHome(sled: Sled) {
    const slot = this.homeSlot(sled, Math.max(0, this.sleds.filter((s) => s.baseId === sled.baseId).indexOf(sled)));
    const g = this.game.dayGraph;
    const direct = Math.hypot(sled.x - slot.x, sled.z - slot.z);
    sled.path = direct < 140 ? [slot] : this.game.groomers.route(sled, g.nearestUsable(slot.x, slot.z), slot);
    sled.state = 'back';
    sled.post = null;
  }

  /** Morning: everyone to their posts. */
  startDay() {
    this.working = true;
    this.assign();
  }

  /** Evening: lock up and ride home. */
  endDay() {
    this.working = false;
    for (const s of this.sleds) if (s.state === 'out' || s.state === 'post') this.sendHome(s);
    this.refresh();
    this.game.staffingChanged();
  }

  /** Put everyone where they would be at this time of day (after loading, or setting up a resort). */
  settle() {
    this.sync();
    const h = this.game.hour;
    this.working = h >= this.game.openHour - CREW_LEAD && h < this.game.closeHour + 1;
    for (const s of this.sleds) this.park(s);
    if (this.working) {
      this.assign();
      for (const s of this.sleds) {
        if (s.state !== 'out' || !s.post) continue;
        s.x = s.post.x;
        s.z = s.post.z;
        s.y = this.game.terrain.heightAt(s.x, s.z);
        s.state = 'post';
        s.path = [];
      }
    }
    this.refresh();
  }

  update(dt: number) {
    let arrived = false;
    for (const s of this.sleds) {
      if (s.state !== 'out' && s.state !== 'back') continue;
      let budget = SLED_SPEED * dt;
      while (s.path.length && budget > 0) {
        const wp = s.path[0];
        const dx = wp.x - s.x, dz = wp.z - s.z;
        const d = Math.hypot(dx, dz);
        if (d <= budget) {
          s.x = wp.x;
          s.z = wp.z;
          budget -= d;
          s.path.shift();
        } else {
          const want = Math.atan2(dx, dz);
          let diff = want - s.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          s.heading += Math.max(-6 * dt, Math.min(6 * dt, diff));
          s.x += (dx / d) * budget;
          s.z += (dz / d) * budget;
          budget = 0;
        }
      }
      s.y = this.game.terrain.heightAt(s.x, s.z);
      if (!s.path.length) {
        if (s.state === 'out') {
          s.state = 'post';
          arrived = true;
        } else this.park(s);
      }
    }
    // New lifts, new hires and reopened buildings get picked up through the day.
    this.timer += dt;
    if (this.timer > 1.5) {
      this.timer = 0;
      if (this.working) this.assign();
    }
    if (arrived) {
      this.refresh();
      this.game.staffingChanged();
    }
  }
}
