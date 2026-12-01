import { VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';
import type { GNode, ResortGraph } from './graph';
import { LANE_WIDTH, newRunSample, type Run } from './runs';

/** Where the snowcats live: a shed on the east side of the village. */
export const DEPOT: Vec2 = { x: VILLAGE.x + 92, z: VILLAGE.z + 86 };

const TRAVEL_SPEED = 15;
const GROOM_SPEED = 13;
const TURN_RATE = 2.2;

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
        state: 'parked', path: [], runId: -1, lane: 0, up: true, s: 0, winched: false,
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
      const off = run.laneOffset(cat.lane);
      cat.s += (cat.up ? -1 : 1) * GROOM_SPEED * dt;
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
        } else {
          cat.lane++;
          cat.up = !cat.up;
        }
      }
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
    cat.path = nodes ? this.route(cat, nodes[nodes.length - 1], bottom) : [bottom];
    cat.runId = run.id;
    cat.state = 'travel';
  }

  private beginRun(cat: Cat, run: Run) {
    cat.state = 'groom';
    cat.lane = 0;
    cat.up = true;
    cat.s = run.length;
    cat.winched = run.winch && run.needsWinch;
    run.startGrooming();
  }

  /** Follow the waypoints. Returns true once the last one is reached. */
  private drive(cat: Cat, speed: number, dt: number): boolean {
    let budget = speed * dt;
    while (cat.path.length && budget > 0) {
      const wp = cat.path[0];
      const dx = wp.x - cat.x, dz = wp.z - cat.z;
      const d = Math.hypot(dx, dz);
      if (d <= budget) {
        cat.x = wp.x;
        cat.z = wp.z;
        budget -= d;
        cat.path.shift();
      } else {
        this.turn(cat, Math.atan2(dx, dz), dt);
        cat.x += (dx / d) * budget;
        cat.z += (dz / d) * budget;
        budget = 0;
      }
    }
    cat.y = this.game.terrain.heightAt(cat.x, cat.z);
    return cat.path.length === 0;
  }

  /** Ease towards a target position and heading (keeps lane changes from snapping sideways). */
  private steer(cat: Cat, x: number, z: number, heading: number, dt: number) {
    const k = Math.min(1, dt * 3);
    cat.x += (x - cat.x) * k;
    cat.z += (z - cat.z) * k;
    cat.y = this.game.terrain.heightAt(cat.x, cat.z);
    this.turn(cat, heading, dt);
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
  /** A drivable way across the mountain, following the pistes, from wherever `cat` is to `end`. */
  route(cat: { x: number; z: number }, goal: GNode, end: Vec2): Vec2[] {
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
    if (start < 0) return [end];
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
    if (dist[goal.id] === Infinity) return [end];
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
        for (let k = 1; k < steps; k++) {
          run.at(from + ((to - from) * k) / steps, tmp);
          pts.push({ x: tmp.x, z: tmp.z });
        }
      }
      pts.push({ x: node.x, z: node.z });
    }
    pts.push(end);
    return pts;
  }
}
