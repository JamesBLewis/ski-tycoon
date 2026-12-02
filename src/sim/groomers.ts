import { St, type Skier } from './skiers';
import { VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';
import type { GNode, ResortGraph } from './graph';
import { LANE_WIDTH, newRunSample, type Run } from './runs';

/** Where the snowcats live: a shed on the east side of the village. */
export const DEPOT: Vec2 = { x: VILLAGE.x + 92, z: VILLAGE.z + 86 };

const TRAVEL_SPEED = 15;
const GROOM_SPEED = 13;
const TURN_RATE = 2.2;
/** Room a snowcat leaves round a lift tower or a terminal fence, beyond what a skier needs; and a snowmobile. */
export const CAT_CLEAR = 4;
/** A cat arriving within this distance of a waypoint is as good as on it, and swings on to the next. */
const CAPTURE = 3.5;
/** How fast it takes the half-circle from one grooming lane into the next, as a share of grooming speed. */
const UTURN_SPEED = 0.7;
/** Half the width of a cat, for working out who is in front of it; and of a snowmobile. */
export const CAT_HALF = 2.2;
export const SLED_HALF = 0.9;
/** Chance that a vehicle which gets as far as touching somebody actually knocks them down. */
export const HIT_CHANCE = 0.07;
const way = { slow: 1, swing: 0, touching: [] as Skier[] };
export const SLED_CLEAR = 1.2;

export type CatState = 'parked' | 'travel' | 'groom';

export interface Cat {
  id: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  state: CatState;
  /** Waypoints still to drive through. */
  path: Vec2[];
  /** The run being groomed (or driven to), or -1 when heading home. */
  runId: number;
  /** Which pass across the run this is, and which way it is going. */
  lane: number;
  up: boolean;
  /** Distance from the top of the run. */
  s: number;
  /** Attached to a winch cable (steep runs only). */
  winched: boolean;
  /** Which side it is passing a tower or terminal on at the moment (-1, 1, or 0 when clear of them all). */
  side: number;
  /** Guests it is touching right now, so that each brush with somebody is judged once. */
  contact: Set<number>;
  /** Turning round at the end of a lane: how far round the half-circle into the next one, in radians (-1 when not). */
  uturn: number;
}

const tmp = newRunSample();

/**
 * The grooming fleet. Each cat is a real vehicle: after the lifts close it drives out of the
 * shed, follows the pistes to its next run, then works up and down it one tiller-width at a
 * time before moving on. Whatever is not finished by morning stays ungroomed.
 */
export class Groomers {
  cats: Cat[] = [];
  /** Runs waiting for a cat, in priority order. */
  queue: number[] = [];
  /** Cats are allowed out (from after closing until just before opening, or on a call-out). */
  working = false;
  private nextId = 1;

  constructor(private game: Game) {}

  /** Match the fleet to the number of groomers on the payroll. */
  syncFleet(count: number) {
    while (this.cats.length < count) {
      const slot = this.slot(this.cats.length);
      this.cats.push({
        id: this.nextId++, x: slot.x, z: slot.z, y: this.game.terrain.heightAt(slot.x, slot.z), heading: Math.PI,
        state: 'parked', path: [], runId: -1, lane: 0, up: true, s: 0, winched: false, uturn: -1, side: 0, contact: new Set<number>(),
      });
    }
    while (this.cats.length > count) {
      const cat = this.cats.pop()!;
      this.release(cat);
    }
  }

  /** Parking spot outside the shed for the n-th cat. */
  private slot(n: number): Vec2 {
    return { x: DEPOT.x - 14 + (n % 4) * 9, z: DEPOT.z - 14 - Math.floor(n / 4) * 12 };
  }

  get active(): boolean {
    return this.cats.some((c) => c.state !== 'parked');
  }

  /** The night shift begins: queue up every run that is booked for grooming. */
  startNight(): { queued: number; tooSteep: Run[] } {
    const tooSteep: Run[] = [];
    this.queue = [];
    for (const r of this.game.groomList()) {
      if (r.needsWinch && !r.winch) tooSteep.push(r);
      else this.queue.push(r.id);
    }
    this.working = true;
    return { queued: this.queue.length, tooSteep };
  }

  /** Send a cat out for one run straight away, ahead of anything else. */
  callOut(run: Run) {
    run.awaitingCat = true;
    this.queue = [run.id, ...this.queue.filter((id) => id !== run.id)];
    this.working = true;
  }

  /** Morning: everyone back to the shed. Returns the runs that never got done. */
  endNight(): Run[] {
    const missed: Run[] = [];
    for (const id of this.queue) {
      const r = this.game.runById(id);
      if (r) missed.push(r);
    }
    this.queue = [];
    this.working = false;
    for (const cat of this.cats) {
      if (cat.state === 'parked' || cat.runId < 0) continue;
      const run = this.game.runById(cat.runId);
      if (run && cat.state === 'groom') missed.push(run);
      this.release(cat);
      this.sendHome(cat);
    }
    return missed;
  }

  /** Stop work on a cat's current run, keeping whatever it has already groomed. */
  private release(cat: Cat) {
    const run = this.game.runById(cat.runId);
    if (run && run.grooming) {
      run.settleGrooming();
      this.game.surfaceChanged();
    }
    cat.runId = -1;
    cat.winched = false;
  }

  private sendHome(cat: Cat) {
    const slot = this.slot(this.cats.indexOf(cat));
    cat.path = this.route(cat, this.game.dayGraph.village, slot);
    cat.runId = -1;
    cat.state = 'travel';
  }

  update(dt: number) {
    const game = this.game;
    for (const cat of this.cats) {
      if (cat.state === 'parked') {
        if (this.working && this.queue.length) this.dispatch(cat);
        continue;
      }
      if (cat.state === 'travel') {
        if (this.drive(cat, TRAVEL_SPEED, dt)) {
          const run = game.runById(cat.runId);
          if (cat.runId >= 0 && run) this.beginRun(cat, run);
          else if (cat.runId >= 0) this.next(cat);
          else {
            cat.state = 'parked';
            cat.heading = Math.PI;
          }
        }
        continue;
      }
      // Grooming: one pass up or down the run.
      const run = game.runById(cat.runId);
      if (!run) {
        this.next(cat);
        continue;
      }
      const lanes = run.groomLanes;
      if (cat.uturn >= 0) {
        this.uturn(cat, run, dt);
        continue;
      }
      // Up and down its lane, swinging out round any lift tower or terminal standing on the piste.
      const lane = run.laneOffset(cat.lane);
      // People on the piste: slow for them and swing round, like anything else in the way.
      game.skiers.inTheWay(cat.x, cat.z, cat.heading, CAT_HALF, way);
      this.brush(cat, 'snowcat', CAT_HALF);
      const off = this.around(run, cat.s, lane, CAT_CLEAR, cat) + (cat.up ? -1 : 1) * way.swing;
      cat.s += (cat.up ? -1 : 1) * GROOM_SPEED * way.slow * dt;
      const done = cat.up ? cat.s <= 0 : cat.s >= run.length;
      cat.s = Math.min(run.length, Math.max(0, cat.s));
      run.at(cat.s, tmp);
      const tx = cat.up ? -tmp.tx : tmp.tx, tz = cat.up ? -tmp.tz : tmp.tz;
      this.steer(cat, tmp.x - tmp.tz * off, tmp.z + tmp.tx * off, Math.atan2(tx, tz), dt);
      run.groomProgress(cat.lane, cat.up, cat.s);
      this.flattenCrossing(run, cat);
      if (done) {
        if (cat.lane + 1 >= lanes) {
          if (run.finishGrooming()) game.networkChanged();
          game.surfaceChanged();
          this.next(cat);
        } else cat.uturn = 0;
      }
    }
  }

  /**
   * At the end of a lane the cat swings round in a half-circle off the end of the run and comes
   * back down the next lane, rather than spinning on the spot.
   */
  private uturn(cat: Cat, run: Run, dt: number) {
    const from = run.laneOffset(cat.lane), to = run.laneOffset(cat.lane + 1);
    const mid = (from + to) / 2, r = Math.max(1.5, Math.abs(to - from) / 2);
    cat.uturn += (GROOM_SPEED * UTURN_SPEED * dt) / r;
    const a = Math.min(Math.PI, cat.uturn);
    run.at(cat.s, tmp);
    // Out past the end of the run in the direction it was travelling, and across to the next lane.
    const fx = cat.up ? -tmp.tx : tmp.tx, fz = cat.up ? -tmp.tz : tmp.tz;
    const side = mid + (from - mid) * Math.cos(a), out = r * Math.sin(a);
    const x = tmp.x - tmp.tz * side + fx * out, z = tmp.z + tmp.tx * side + fz * out;
    // Eased on to the arc (it may have been swinging round something as it reached the end of the
    // lane), with its nose along the curve.
    const k = Math.min(1, dt * 6);
    let mx = (x - cat.x) * k, mz = (z - cat.z) * k;
    const m = Math.hypot(mx, mz), most = GROOM_SPEED * 1.5 * dt;
    if (m > most) {
      mx *= most / m;
      mz *= most / m;
    }
    cat.x += mx;
    cat.z += mz;
    cat.y = this.game.terrain.heightAt(cat.x, cat.z);
    const ds = -(from - mid) * Math.sin(a), dout = r * Math.cos(a);
    this.turn(cat, Math.atan2(-tmp.tz * ds + fx * dout, tmp.tx * ds + fz * dout), dt);
    if (cat.uturn >= Math.PI) {
      cat.uturn = -1;
      cat.side = 0;
      cat.lane++;
      cat.up = !cat.up;
    }
  }

  /**
   * Where the run being groomed meets or crosses another, the tiller flattens that run's
   * moguls too: the snow under the cat is groomed whichever run it belongs to.
   */
  private flattenCrossing(run: Run, cat: Cat) {
    for (const other of this.game.runs) {
      if (other === run || other.bumpiness <= 0) continue;
      const near = other.nearest(cat.x, cat.z);
      if (near.dist > other.width * 0.5 + LANE_WIDTH * 0.5) continue;
      other.at(near.s, tmp);
      const off = (cat.x - tmp.x) * -tmp.tz + (cat.z - tmp.z) * tmp.tx;
      other.moguls.flattenNear(near.s, off, LANE_WIDTH * 0.5);
    }
  }

  /** Give a parked or finished cat its next job, or send it home. */
  private next(cat: Cat) {
    cat.winched = false;
    cat.runId = -1;
    if (this.working && this.queue.length) this.dispatch(cat);
    else if (cat.state !== 'parked') this.sendHome(cat);
  }

  /** Take the queued run whose bottom is closest to this cat and drive there. */
  private dispatch(cat: Cat) {
    const game = this.game;
    let best = -1, bd = Infinity, waiting = false;
    this.queue.forEach((id, i) => {
      const r = game.runById(id);
      if (!r) return;
      // Not until ski patrol has swept it (or run out of time): there may still be guests on it.
      if (!r.swept && !r.awaitingCat && !game.patrol.sweepOver) {
        waiting = true;
        return;
      }
      const p = r.plan;
      // A called-out run at the head of the queue jumps the line.
      const d = Math.hypot(p.x[p.n - 1] - cat.x, p.z[p.n - 1] - cat.z) + i * 40;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    if (best < 0) {
      if (!waiting) this.queue = [];
      return;
    }
    const run = game.runById(this.queue.splice(best, 1)[0])!;
    const nodes = game.dayGraph.nodesOfRun(run.id);
    const p = run.plan;
    const bottom = { x: p.x[p.n - 1], z: p.z[p.n - 1] };
    cat.path = nodes ? this.route(cat, nodes[nodes.length - 1], bottom) : this.avoid(cat, [bottom], CAT_CLEAR);
    cat.runId = run.id;
    cat.state = 'travel';
  }

  private beginRun(cat: Cat, run: Run) {
    cat.state = 'groom';
    cat.lane = 0;
    cat.up = true;
    cat.s = run.length;
    cat.winched = run.winch && run.needsWinch;
    cat.uturn = -1;
    run.startGrooming();
  }

  /** Follow the waypoints. Returns true once the last one is reached. */
  private drive(cat: Cat, speed: number, dt: number): boolean {
    for (let guard = 0; cat.path.length && guard < 6; guard++) {
      const wp = cat.path[0], last = cat.path.length === 1;
      const dx = wp.x - cat.x, dz = wp.z - cat.z;
      const d = Math.hypot(dx, dz);
      if (!last && d < CAPTURE) {
        // Near enough: start swinging towards the next point, so corners are driven round, not pivoted on.
        cat.path.shift();
        continue;
      }
      // Anyone in the way: ease off and steer round them.
      this.game.skiers.inTheWay(cat.x, cat.z, cat.heading, CAT_HALF, way);
      this.brush(cat, 'snowcat', CAT_HALF);
      speed *= way.slow;
      const want = Math.atan2(dx, dz) - Math.max(-0.7, Math.min(0.7, way.swing * 0.14));
      let err = want - cat.heading;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      this.turn(cat, want, dt);
      if (last && d < CAPTURE) {
        // The last few metres: straight on to the spot.
        const step = Math.min(d, speed * 0.5 * dt);
        if (d <= step + 1e-6) {
          cat.x = wp.x;
          cat.z = wp.z;
          cat.path.shift();
        } else {
          cat.x += (dx / d) * step;
          cat.z += (dz / d) * step;
        }
        break;
      }
      // It goes where its nose points, and slows right down while the nose is pointing the wrong way.
      const step = Math.min(d, speed * Math.min(1, Math.max(0.15, Math.cos(err))) * dt);
      cat.x += Math.sin(cat.heading) * step;
      cat.z += Math.cos(cat.heading) * step;
      break;
    }
    cat.y = this.game.terrain.heightAt(cat.x, cat.z);
    return cat.path.length === 0;
  }

  /**
   * Whoever the vehicle is touching (after `inTheWay`): each new brush is either a near miss or,
   * now and then, a hit. Shared with the crew's snowmobiles.
   */
  brush(v: { contact: Set<number> }, what: string, _half: number) {
    this.brushWith(v, what, way.touching);
  }

  brushWith(v: { contact: Set<number> }, what: string, touching: Skier[]) {
    const skiers = this.game.skiers;
    for (const id of v.contact) if (!touching.some((sk) => sk.id === id)) v.contact.delete(id);
    for (const sk of touching) {
      if (v.contact.has(sk.id)) continue;
      v.contact.add(sk.id);
      if (sk.state === St.Hurt) continue; // already down: it stops for them
      if (this.game.rng.chance(HIT_CHANCE)) skiers.hitBy(sk, what);
      else skiers.nearMiss(sk, what);
    }
  }

  /** Ease towards a target position and heading (keeps lane changes from snapping sideways). */
  private steer(cat: Cat, x: number, z: number, heading: number, dt: number) {
    const k = Math.min(1, dt * 3);
    let mx = (x - cat.x) * k, mz = (z - cat.z) * k;
    // However far away its line has just moved (round the other side of a terminal, say), it
    // drives there: no faster than a snowcat goes.
    const m = Math.hypot(mx, mz), most = GROOM_SPEED * 1.5 * dt;
    if (m > most) {
      mx *= most / m;
      mz *= most / m;
    }
    cat.x += mx;
    cat.z += mz;
    cat.y = this.game.terrain.heightAt(cat.x, cat.z);
    // The nose follows the way it is actually going (swinging out round a tower, say), as long
    // as that is roughly the way it is meant to be facing.
    const going = Math.atan2(mx, mz);
    let off = going - heading;
    while (off > Math.PI) off -= Math.PI * 2;
    while (off < -Math.PI) off += Math.PI * 2;
    this.turn(cat, mx * mx + mz * mz > 1e-8 && Math.abs(off) < 1.2 ? going : heading, dt);
  }

  private turn(cat: Cat, heading: number, dt: number) {
    let dh = heading - cat.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    cat.heading += Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, dh));
  }

  /**
   * Waypoints from where the cat is to a node of the resort, following the pistes wherever it
   * can (in either direction: a cat can climb what guests ski down), then on to `end`.
   */
  /**
   * A drivable way across the mountain, following the pistes, from wherever `cat` is to `end`.
   * `clear` is the room the vehicle wants round a lift tower: a snowcat by default.
   */
  route(cat: { x: number; z: number }, goal: GNode, end: Vec2, clear = CAT_CLEAR): Vec2[] {
    const g: ResortGraph = this.game.dayGraph;
    const N = g.nodes.length;
    const adj: { to: number; runId: number; cost: number }[][] = Array.from({ length: N }, () => []);
    for (const n of g.nodes) {
      for (const e of n.out) {
        if (e.kind === 'lift') continue;
        const o = g.nodes[e.to];
        const cost = Math.hypot(n.x - o.x, n.z - o.z) + (e.kind === 'walk' ? 30 : 0);
        adj[n.id].push({ to: o.id, runId: e.kind === 'ski' ? e.runId : -1, cost });
        adj[o.id].push({ to: n.id, runId: e.kind === 'ski' ? e.runId : -1, cost });
      }
    }
    // Start from the nearest node; driving cross-country to it is priced in.
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const via = new Int32Array(N).fill(-1);
    const done = new Uint8Array(N);
    let start = -1, sd = Infinity;
    for (const n of g.nodes) {
      const d = Math.hypot(n.x - cat.x, n.z - cat.z);
      if (d < sd) {
        sd = d;
        start = n.id;
      }
    }
    if (start < 0) return this.avoid(cat, [end], clear);
    dist[start] = 0;
    for (let it = 0; it < N; it++) {
      let u = -1, best = Infinity;
      for (let i = 0; i < N; i++) {
        if (!done[i] && dist[i] < best) {
          best = dist[i];
          u = i;
        }
      }
      if (u < 0 || u === goal.id) break;
      done[u] = 1;
      for (const e of adj[u]) {
        if (dist[u] + e.cost < dist[e.to]) {
          dist[e.to] = dist[u] + e.cost;
          prev[e.to] = u;
          via[e.to] = e.runId;
        }
      }
    }
    if (dist[goal.id] === Infinity) return this.avoid(cat, [end], clear);
    const chain: number[] = [];
    for (let n = goal.id; n >= 0; n = prev[n]) chain.push(n);
    chain.reverse();
    const pts: Vec2[] = [];
    for (let i = 0; i < chain.length; i++) {
      const node = g.nodes[chain[i]];
      const run = i > 0 && via[chain[i]] >= 0 ? this.game.runById(via[chain[i]]) : undefined;
      if (run) {
        // Follow the piste between the two junctions rather than cutting the corner.
        const from = g.nodes[chain[i - 1]].s, to = node.s;
        const steps = Math.max(1, Math.round(Math.abs(to - from) / 14));
        const at: number[] = [];
        for (let k = 1; k < steps; k++) at.push(from + ((to - from) * k) / steps);
        // Where a tower or a terminal stands on the piste, enough extra points to drive round it.
        const lo = Math.min(from, to), hi = Math.max(from, to);
        for (const o of run.obstacles) {
          const reach = o.r + 6 + clear * 2;
          for (const s of [o.s - reach, o.s - reach * 0.5, o.s, o.s + reach * 0.5, o.s + reach]) if (s > lo + 1 && s < hi - 1) at.push(s);
        }
        at.sort((p, q) => (to >= from ? p - q : q - p));
        const mem = { side: 0 };
        for (const s of at) {
          run.at(s, tmp);
          const off = this.around(run, s, 0, clear, mem);
          pts.push({ x: tmp.x - tmp.tz * off, z: tmp.z + tmp.tx * off });
        }
      }
      pts.push({ x: node.x, z: node.z });
    }
    pts.push(end);
    return this.avoid(cat, pts, clear);
  }

  /**
   * The line to drive at `s` down a run for a vehicle that would otherwise be at `off`: round any
   * tower or terminal in the way, on whichever side keeps it on the piste (or strays least).
   */
  around(run: Run, s: number, off: number, clear: number, mem?: { side: number }): number {
    if (!run.obstacles.length) return off;
    // Once it has started round one side of something it keeps to that side until it is past
    // (`mem.side`): a terminal with a tower beside it is one thing to go round, not two.
    const keep = mem?.side ?? 0;
    let near = run.dodge(s, off, keep ? keep * 1e6 : off, clear);
    if (near === off) {
      if (mem) mem.side = 0;
      return off;
    }
    // A few metres over the edge of the piste is nothing to a snowcat; a long way off it is.
    const edge = run.width * 0.5 + 2;
    const stray = Math.abs(near) - edge;
    if (stray > 0) {
      // That way round leaves the piste. The other way is better if it stays on it (or, before
      // it has committed to a side, if it at least strays less).
      const other = run.dodge(s, off, near > off ? -1e6 : 1e6, clear);
      const otherStray = Math.abs(other) - edge;
      if (otherStray <= 0 || (!keep && otherStray < stray)) near = other;
    }
    if (mem) mem.side = near > off ? 1 : -1;
    return near;
  }

  /**
   * Bend a string of waypoints round any lift tower it would otherwise pass through: wherever a
   * leg comes within `clear` of a tower, a point is added out to the side the leg already leans.
   * (On a piste the route has already been steered round; this is for the ground in between.)
   */
  avoid(from: { x: number; z: number }, pts: Vec2[], clear: number): Vec2[] {
    const towers: { x: number; z: number; r: number }[] = [];
    for (const l of this.game.lifts) {
      if (l.type.key === 'carpet') continue;
      for (const s of l.plan.supports) if (s.role === 'tower') towers.push({ x: s.x, z: s.z, r: (l.type.surface ? 0.9 : 1.5) + clear });
    }
    if (!towers.length) return pts;
    const out: Vec2[] = [];
    let ax = from.x, az = from.z;
    for (const b of pts) {
      const dx = b.x - ax, dz = b.z - az, len2 = dx * dx + dz * dz;
      if (len2 > 1e-6) {
        const hits: { u: number; x: number; z: number }[] = [];
        for (const t of towers) {
          const u = ((t.x - ax) * dx + (t.z - az) * dz) / len2;
          // Only towers beside the leg itself: one at either end is where the vehicle is going, or has been.
          if (u <= 0.02 || u >= 0.98) continue;
          const px = ax + dx * u, pz = az + dz * u;
          let nx = px - t.x, nz = pz - t.z;
          const d = Math.hypot(nx, nz);
          if (d >= t.r) continue;
          if (d < 0.05) {
            // Dead centre: go round on the left.
            const len = Math.sqrt(len2);
            nx = -dz / len;
            nz = dx / len;
          } else {
            nx /= d;
            nz /= d;
          }
          hits.push({ u, x: t.x + nx * (t.r + 0.6), z: t.z + nz * (t.r + 0.6) });
        }
        hits.sort((p, q) => p.u - q.u);
        for (const h of hits) out.push({ x: h.x, z: h.z });
      }
      out.push(b);
      ax = b.x;
      az = b.z;
    }
    return out;
  }
}
