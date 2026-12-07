import { VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';
import type { GNode } from './graph';
import { LOAD_AT, SEAT_GAP, UNLOAD_AT, type Lift } from './lifts';
import { newRunSample, type Run } from './runs';
import { St, type Skier } from './skiers';

/** What a patroller works with: a rescue toboggan, or a search dog that runs ahead of them. */
export type Kit = 'sled' | 'dog';

/** One stretch of the way somewhere: glide across to a point, ski down a run, or ride a lift up. */
type Leg =
  | { kind: 'walk'; x: number; z: number; climb?: boolean }
  | { kind: 'ski'; runId: number; to: number }
  | { kind: 'ride'; liftId: number };

type Job =
  | { kind: 'rescue'; skierId: number; runId: number }
  | { kind: 'sweep'; runId: number }
  | { kind: 'control'; runId: number; cut: boolean }
  | { kind: 'post' }
  | { kind: 'home' };

export interface Patroller {
  id: number;
  kit: Kit;
  x: number;
  y: number;
  z: number;
  heading: number;
  /**
   * `off`: gone home for the night. `post`: waiting at the top of their lift. `walk`, `ski`: on the
   * move. `wait`: at a lift's load board. `ride`: on the lift. `attend`: with a guest. `tow`: bringing
   * a casualty down.
   */
  state: 'off' | 'post' | 'walk' | 'ski' | 'wait' | 'ride' | 'attend' | 'tow';
  job: Job | null;
  legs: Leg[];
  /** The run they are on and how far down it, while skiing or towing. */
  runId: number;
  s: number;
  /** The lift they are on and how far round its loop, while riding. */
  liftId: number;
  u: number;
  timer: number;
}

/**
 * Where a handler's dog is. `lead`: running ahead of them. `heel`: sitting beside them. On a lift:
 * `seat` on the chair next to them when there is a spare one, `lap` when there is not (a narrow
 * chair, one shared with guests, a gondola cabin), `alongside` on foot beside a surface lift.
 */
export type DogSpot = 'lead' | 'heel' | 'seat' | 'lap' | 'alongside';
/** A seated dog is this far along the chair from its handler, who sits in the middle. */
export const DOG_SEAT = SEAT_GAP * 1.5;

/** A guest lying hurt on a run, waiting for help. */
interface Call {
  skierId: number;
  runId: number;
  at: number;
  waited: number;
  /** The patroller on their way, or -1 while everybody is busy. */
  patId: number;
}

/** How long an injured guest lies there with nobody even on the way before they give up. */
export const GIVE_UP_AFTER = 70;
/** Fines: a casualty nobody came for, and a guest left out on the mountain overnight. */
export const FINE_ABANDONED = 600;
export const FINE_NIGHT = 1500;
const GLIDE = 11;
/** Skinning straight up the hill, when no lift will take them: slow, but a stopped lift does not strand the patrol. */
const CLIMB = 4.5;
/** How far behind the patroller the casualty lies while being towed: the middle of the sled's tub. */
export const SLED_BACK = 5.6;
/** Extra seconds to dig a buried guest out, or to dig yourself out. */
const DIG_TIME = 4;
/** Avalanche control starts this many hours before opening, as soon as the crew has a lift turning. */
const CONTROL_LEAD = 1.1;
/** A sweep may start this far below the top of a run. */
const SWEEP_FROM = 40;
const SKI = 27;
/** Sweeping is a careful descent: a dog covers the ground faster than a pair of eyes. */
const SWEEP_SPEED: Record<Kit, number> = { sled: 23, dog: 31 };
const TOW_SPEED: Record<Kit, number> = { sled: 16, dog: 12 };
const LOAD_TIME: Record<Kit, number> = { sled: 2.6, dog: 5 };
/** How close a sweep has to pass to find somebody: a dog finds them from further off. */
const FIND_WITHIN: Record<Kit, number> = { sled: 7, dog: 12 };
const tmp = newRunSample();
const tmpV: Vec2 = { x: 0, z: 0 };
const tmpP = { x: 0, y: 0, z: 0, heading: 0 };

/**
 * Ski patrol. Each patroller is a person on the mountain: they wait at the top of a lift, ski to
 * whoever is hurt (riding lifts up if they have to), and tow them down on a rescue sled. When the
 * lifts close they sweep the runs top to bottom for anyone left behind; a run is only known to be
 * clear once somebody has skied it. With too few patrollers some runs are never swept, and a guest
 * left out overnight costs the resort a fine.
 */
export class Patrol {
  team: Patroller[] = [];
  calls: Call[] = [];
  rescuedToday = 0;
  abandonedToday = 0;
  /** Guests found on the evening sweep, and guests nobody found. */
  foundToday = 0;
  missedToday = 0;
  finesToday = 0;
  /** The evening sweep is under way (from last chair until the deadline). */
  sweeping = false;
  /** Tonight's sweep is finished, or out of time: the snowcats can go anywhere. */
  sweepOver = true;
  private nextId = 1;
  private think = 0;

  constructor(private game: Game) {}

  /** Match the team to the payroll. Odd hires bring a sled, even ones a dog. */
  sync() {
    const want = this.game.staff.patrol;
    while (this.team.length > want) {
      const p = this.team.pop()!;
      for (const c of this.calls) if (c.patId === p.id) c.patId = -1;
    }
    while (this.team.length < want) {
      const p: Patroller = {
        id: this.nextId++, kit: this.team.length % 2 ? 'dog' : 'sled', x: 0, y: 0, z: 0, heading: Math.PI,
        state: 'off', job: null, legs: [], runId: -1, s: 0, liftId: -1, u: 0, timer: 0,
      };
      this.place(p, this.onDuty);
      this.team.push(p);
    }
  }

  /** Put everybody where they would be at this time of day (a new game, or a loaded one). */
  settle() {
    this.team = [];
    this.calls = [];
    this.sweeping = false;
    this.sweepOver = true;
    this.sync();
  }

  /** Patrol is out on the hill from when the crew opens up until the sweep is done. */
  get onDuty(): boolean {
    const h = this.game.hour;
    return h >= this.game.openHour - 0.6 && h < this.game.closeHour;
  }

  /** Somebody is on the move: worth watching, so the night should not race past. */
  get active(): boolean {
    return this.team.some((p) => p.state !== 'off' && p.state !== 'post');
  }

  /** A patroller still has a lift to ride, so the operators cannot lock up yet. */
  get needsLifts(): boolean {
    return this.team.some((p) => p.state === 'wait' || p.state === 'ride' || p.legs.some((l) => l.kind === 'ride'));
  }

  /** Runs that count for the sweep: everything that was open to ski today. */
  private sweepable(): Run[] {
    return this.game.runs.filter((r) => !r.out);
  }

  get sweptCount(): number { return this.sweepable().filter((r) => r.swept).length; }
  get sweepTotal(): number { return this.sweepable().length; }

  /** A guest has been injured on a run. */
  report(sk: Skier, runId: number) {
    this.calls.push({ skierId: sk.id, runId, at: sk.s, waited: 0, patId: -1 });
  }

  /** Somebody is on this run doing avalanche control: it stays shut until they reach the bottom. */
  controlling(runId: number): boolean {
    return this.team.some((p) => p.job?.kind === 'control' && p.job.runId === runId);
  }

  // ---------------------------------------------------------------- the evening sweep

  /** Last chair: every run needs skiing top to bottom before the snowcats go out. */
  lastChair() {
    this.foundToday = this.missedToday = 0;
    for (const r of this.game.runs) r.swept = false;
    this.sweepOver = false;
  }

  /** The hill has had a while to empty. Whoever is still out there is stuck; patrol sets off to find them. */
  startSweep() {
    this.catchOut();
    this.sweeping = true;
    this.sweepOver = false;
  }

  /**
   * One or two guests a day are still out there after the lifts close: lost, exhausted, or sitting
   * beside a broken binding. They stay put until a patroller sweeps their run.
   */
  catchOut() {
    const game = this.game, rng = game.rng;
    const out = game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.nights <= 0
      && s.s > 30 && s.s < (game.runById(s.runId)?.length ?? 0) - 40);
    if (!out.length) return;
    const n = Math.min(out.length, game.guestsToday < 40 ? (rng.chance(0.5) ? 1 : 0) : 1 + (rng.chance(0.5) ? 1 : 0));
    for (let i = 0; i < n; i++) {
      const sk = out.splice(Math.floor(rng.next() * out.length), 1)[0];
      game.skiers.strandOut(sk);
    }
  }

  /** Out of time. Anyone still sitting on an unswept run has been left out for the night. */
  endSweep() {
    const game = this.game;
    this.sweeping = false;
    this.sweepOver = true;
    const where = new Set<string>();
    let left = 0, spot: Vec2 | undefined;
    for (const sk of game.skiers.pool) {
      if (!sk.alive || sk.state !== St.Stuck) continue;
      left++;
      const run = game.runById(sk.runId);
      if (run) where.add(run.name);
      // Found in the end, by a search party in the small hours. The snowman stays.
      spot ??= { x: sk.x, z: sk.z };
      game.skiers.freeze(sk);
    }
    if (left) {
      this.missedToday += left;
      const fine = FINE_NIGHT * left;
      this.finesToday += fine;
      game.fine(fine, `${left === 1 ? 'A guest was' : `${left} guests were`} left out on ${[...where].join(' and ') || 'the mountain'} after dark: nobody swept the run. ${game.staff.patrol ? 'Hire more ski patrol to cover every run.' : 'Hire ski patrol to sweep the runs at closing.'}`, spot);
      game.ratingEma = Math.max(0, game.ratingEma - 1.5 * left);
    }
    // Whoever is still working packs it in.
    for (const p of this.team) if (p.job?.kind === 'sweep') this.release(p);
  }

  newDay() {
    this.rescuedToday = this.abandonedToday = this.finesToday = 0;
  }

  // ---------------------------------------------------------------- the day's work

  update(dt: number) {
    const game = this.game, skiers = game.skiers;
    if (this.team.length !== game.staff.patrol) this.sync();
    for (const l of game.lifts) l.reserved = 0;

    // Casualties: drop the ones that are no longer waiting, and give up on the ones nobody can reach.
    for (let i = this.calls.length - 1; i >= 0; i--) {
      const c = this.calls[i];
      const sk = skiers.get(c.skierId);
      const run = game.runById(c.runId);
      if (!sk.alive || sk.state !== St.Hurt) {
        this.drop(c);
        this.calls.splice(i, 1);
        continue;
      }
      if (!run) {
        skiers.limpAway(sk, null);
        this.drop(c);
        this.calls.splice(i, 1);
        continue;
      }
      c.waited += dt;
      if (c.patId < 0 && c.waited > GIVE_UP_AFTER) {
        this.abandonedToday++;
        this.finesToday += FINE_ABANDONED;
        game.fine(FINE_ABANDONED, `${sk.name} ${sk.buried ? 'was left buried' : 'lay hurt'} on ${run.name} and nobody came. ${game.staff.patrol ? 'Ski patrol is stretched: hire another patroller.' : 'Hire ski patrol.'}`, { x: sk.x, z: sk.z });
        skiers.freeze(sk);
        this.calls.splice(i, 1);
      }
    }

    // Decide who does what a couple of times a second: route finding is not free.
    this.think -= dt;
    if (this.think <= 0) {
      this.think = 0.4;
      this.dispatch();
    }

    for (const p of this.team) {
      this.move(p, dt);
      for (const leg of p.legs) if (leg.kind === 'ride') this.reserve(leg.liftId);
      if (p.state === 'wait' || p.state === 'ride') this.reserve(p.liftId);
    }
    if (this.sweeping && this.team.length && this.sweepable().every((r) => r.swept)) {
      // Every run is clear with time to spare.
      this.sweeping = false;
      this.sweepOver = true;
    }
    // With no patrol there is no sweep to wait for: the cats go out once the hill has emptied by itself.
    if (this.sweeping && !this.team.length && !this.sweepOver && game.skiers.awake === 0) this.sweepOver = true;
  }

  private reserve(liftId: number) {
    const lift = this.game.liftById(liftId);
    if (lift) lift.reserved++;
  }

  /** A call's patroller is no longer coming (the casualty got up, or was removed). */
  private drop(c: Call) {
    const p = this.team.find((t) => t.id === c.patId);
    if (p && p.job?.kind === 'rescue' && p.job.skierId === c.skierId) this.release(p);
  }

  /** Stop what they are doing, where they are. They will be given something else on the next pass. */
  private release(p: Patroller) {
    p.job = null;
    // Finish the lift ride or the stretch of run they are on, then take stock.
    if (p.state === 'ride') p.legs = [];
    else if (p.state === 'ski' || p.state === 'tow' || p.state === 'attend') {
      p.legs = [];
      p.state = 'ski';
      const node = p.runId >= 0 ? this.game.dayGraph.runNodeAt(p.runId, p.s) : undefined;
      if (node && node.s > p.s) p.legs = [{ kind: 'ski', runId: p.runId, to: node.s }];
      else p.state = 'walk';
    } else if (p.state !== 'off' && p.state !== 'post') {
      p.legs = [];
      p.state = 'walk';
    }
  }

  private free(p: Patroller): boolean {
    // Somebody riding up with nothing to do can be given their next job over the radio.
    if (p.state === 'ride') return !p.job && !p.legs.length;
    return (!p.job || p.job.kind === 'post' || p.job.kind === 'home') && p.state !== 'wait';
  }

  private dispatch() {
    const game = this.game;
    // One casualty per patroller, and nobody counted as "on the way" who is not: a call whose
    // patroller has been pulled off it (a stopped lift, the end of the sweep) goes back in the queue.
    for (const c of this.calls) {
      if (c.patId < 0) continue;
      const p = this.team.find((t) => t.id === c.patId);
      if (!p || p.job?.kind !== 'rescue' || p.job.skierId !== c.skierId) c.patId = -1;
    }
    // Casualties first: the nearest free patroller, with a sled for preference.
    for (const c of this.calls) {
      if (c.patId >= 0) continue;
      const run = game.runById(c.runId);
      if (!run) continue;
      let best: Patroller | null = null, plan: Leg[] | null = null, bc = Infinity;
      for (const p of this.team) {
        if (!this.free(p)) continue;
        const route = this.routeToRun(p, run, c.at - 2.5);
        if (!route) continue;
        const cost = route.cost * (p.kit === 'sled' ? 0.8 : 1);
        if (cost < bc) {
          bc = cost;
          best = p;
          plan = route.legs;
        }
      }
      if (best && plan) {
        c.patId = best.id;
        this.setOff(best, { kind: 'rescue', skierId: c.skierId, runId: c.runId }, plan);
      }
    }
    // Then avalanche control, while the mountain is open or about to be: a run loaded with new snow
    // stays shut until somebody has skied it. The most dangerous first, for the least travel.
    if (game.hour >= game.openHour - CONTROL_LEAD && game.hour < game.closeHour && !this.sweeping) {
      const loaded = game.avalanches.loaded;
      if (loaded.length) {
        const taken = new Set(this.team.filter((p) => p.job?.kind === 'control').map((p) => (p.job as { runId: number }).runId));
        for (const p of this.team) {
          if (!this.free(p)) continue;
          let pick: Run | null = null, plan: Leg[] | null = null, bs = Infinity;
          for (const r of loaded) {
            if (taken.has(r.id)) continue;
            const route = this.routeToRun(p, r, r.length, true);
            if (!route) continue;
            // Before the lifts are turning the only way up is on foot: wait for a chair unless it is already late.
            if (game.hour < game.openHour && route.legs.some((l) => l.kind === 'walk' && l.climb)) continue;
            const score = (route.cost + 4) / (0.5 + game.avalanches.danger(r));
            if (score < bs) {
              bs = score;
              pick = r;
              plan = route.legs;
            }
          }
          if (pick && plan) {
            taken.add(pick.id);
            this.setOff(p, { kind: 'control', runId: pick.id, cut: false }, plan);
          }
        }
      }
    }
    // Then the sweep: each free patroller takes the run that is busiest for the least travel.
    if (this.sweeping) {
      const taken = new Set(this.team.filter((p) => p.job?.kind === 'sweep').map((p) => (p.job as { runId: number }).runId));
      for (const p of this.team) {
        if (!this.free(p)) continue;
        let pick: Run | null = null, plan: Leg[] | null = null, bs = Infinity;
        for (const r of this.sweepable()) {
          if (r.swept || taken.has(r.id)) continue;
          const route = this.routeToRun(p, r, r.length, true);
          if (!route) continue;
          const score = (route.cost + 4) / (1 + r.visitsToday / 12) / (p.kit === 'dog' ? 1.2 : 1);
          if (score < bs) {
            bs = score;
            pick = r;
            plan = route.legs;
          }
        }
        if (pick && plan) {
          taken.add(pick.id);
          this.setOff(p, { kind: 'sweep', runId: pick.id }, plan);
        }
      }
    }
    // Otherwise up to their post for the day, or home once the mountain is shut and swept.
    for (const p of this.team) {
      if (p.job || p.state === 'ride' || p.state === 'wait') continue;
      // (Between last chair and the sweep they stay where they are, at the top.)
      const duty = this.onDuty || this.sweeping || !this.sweepOver || this.calls.length > 0;
      if (duty && p.state !== 'post') {
        const post = this.postOf(p);
        const route = this.routeTo(p, post.node);
        if (route) this.setOff(p, { kind: 'post' }, [...route.legs, { kind: 'walk', x: post.x, z: post.z }]);
        else if (p.state === 'off') continue;
      } else if (!duty && p.state !== 'off') {
        const route = this.routeTo(p, game.dayGraph.village);
        const yard = this.yard(p);
        this.setOff(p, { kind: 'home' }, [...(route?.legs ?? []), { kind: 'walk', x: yard.x, z: yard.z }]);
      }
    }
  }

  private setOff(p: Patroller, job: Job, legs: Leg[]) {
    p.job = job;
    p.legs = legs;
    // Still on the chair: the plan starts when they get off at the top.
    if (p.state === 'ride') return;
    if (p.state === 'ski' && p.runId >= 0 && legs[0]?.kind === 'ski' && legs[0].runId === p.runId) return;
    this.begin(p);
  }

  // ---------------------------------------------------------------- where they stand

  /** Where a patroller waits through the day: the top of a lift, highest lifts first. */
  private postOf(p: Patroller): { node: GNode; x: number; z: number } {
    const game = this.game, g = game.dayGraph;
    const lifts = game.lifts.filter((l) => l.open && !l.type.surface).sort((a, b) => b.topAltitude - a.topAltitude);
    const i = this.team.indexOf(p);
    const lift = lifts.length ? lifts[i % lifts.length] : undefined;
    const node = lift ? g.topOf(lift.id) : undefined;
    if (!lift || !node) {
      const yard = this.yard(p);
      return { node: g.village, x: yard.x, z: yard.z };
    }
    lift.exitPoint(tmpV);
    const side = (lift.gauge * 0.5 + 7 + Math.floor(i / lifts.length) * 2.5) * (i % 2 ? -1 : 1);
    return { node, x: tmpV.x - lift.dirZ * side - lift.dirX * 3, z: tmpV.z + lift.dirX * side - lift.dirZ * 3 };
  }

  /** Where they clock off: outside the patrol room at the base lodge. */
  private yard(p: Patroller): Vec2 {
    const i = Math.max(0, this.team.indexOf(p));
    return { x: VILLAGE.x + 52 + (i % 4) * 2.6, z: VILLAGE.z + 40 - Math.floor(i / 4) * 2.6 };
  }

  private place(p: Patroller, duty: boolean) {
    const game = this.game;
    const spot = duty ? this.postOf(p) : this.yard(p);
    p.x = spot.x;
    p.z = spot.z;
    p.y = game.surfaceAt(p.x, p.z);
    p.state = duty ? 'post' : 'off';
    p.job = null;
    p.legs = [];
    p.runId = p.liftId = -1;
  }

  // ---------------------------------------------------------------- finding the way

  /** Can a patroller ride this lift right now? */
  private rideable(l: Lift | undefined): l is Lift {
    return !!l && l.open && !l.broken && !l.windHold && !l.unstaffed;
  }

  /**
   * The quickest way over the mountain from where a patroller is to a junction: down runs, across
   * the flat, and up any lift that is staffed and turning (or can be started for them).
   */
  private routeTo(p: Patroller, goal: GNode): { legs: Leg[]; cost: number } | null {
    const game = this.game, g = game.dayGraph;
    const N = g.nodes.length;
    const legs: Leg[] = [];
    let start: GNode | undefined;
    let lead = 0;
    if (p.state === 'ride') {
      // On a chair: they can go nowhere until the top.
      const lift = game.liftById(p.liftId);
      start = lift ? g.topOf(lift.id) : undefined;
      if (!lift || !start) return null;
      lead = Math.max(0, lift.L - UNLOAD_AT - p.u) / Math.max(0.5, lift.speedAt(lift.L * 0.5));
    } else if ((p.state === 'ski' || p.state === 'attend' || p.state === 'tow') && p.runId >= 0) {
      // Part-way down a run: carry on to the next junction.
      start = g.runNodeAt(p.runId, p.s);
      if (start && start.runId === p.runId && start.s > p.s) {
        legs.push({ kind: 'ski', runId: p.runId, to: start.s });
        lead = (start.s - p.s) / SKI;
      }
    }
    if (!start) {
      let sd = Infinity;
      for (const n of g.nodes) {
        const d = Math.hypot(n.x - p.x, n.z - p.z);
        if (d < sd) {
          sd = d;
          start = n;
        }
      }
      if (!start) return null;
      if (sd > 1) legs.push({ kind: 'walk', x: start.x, z: start.z });
      lead = sd / GLIDE;
    }
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const via = new Int32Array(N).fill(-1);
    const done = new Uint8Array(N);
    dist[start.id] = 0;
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
      const out = g.nodes[u].out;
      for (let k = 0; k < out.length; k++) {
        const e = out[k];
        if (e.kind === 'lift' && !this.rideable(game.liftById(e.liftId))) continue;
        const nd = dist[u] + e.cost;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          via[e.to] = k;
        }
      }
    }
    if (dist[goal.id] === Infinity) {
      // No lift goes there just now (broken down, on wind hold, shut): climb.
      const d = Math.hypot(goal.x - p.x, goal.z - p.z);
      return { legs: [{ kind: 'walk', x: goal.x, z: goal.z, climb: true }], cost: d / CLIMB + 20 };
    }
    const chain: number[] = [];
    for (let n = goal.id; n !== start.id; n = prev[n]) chain.push(n);
    chain.reverse();
    for (const id of chain) {
      const e = g.nodes[prev[id]].out[via[id]];
      const to = g.nodes[id];
      const last = legs[legs.length - 1];
      if (e.kind === 'ski') {
        if (last && last.kind === 'ski' && last.runId === e.runId) last.to = to.s;
        else legs.push({ kind: 'ski', runId: e.runId, to: to.s });
      } else if (e.kind === 'lift') legs.push({ kind: 'ride', liftId: e.liftId });
      else legs.push({ kind: 'walk', x: to.x, z: to.z });
    }
    return { legs, cost: dist[goal.id] + lead };
  }

  /**
   * The way to a point `s` down a run: to the junction above it, then down the run itself. For a
   * sweep (`whole`), from the very top to the very bottom.
   */
  private routeToRun(p: Patroller, run: Run, s: number, whole = false): { legs: Leg[]; cost: number } | null {
    const g = this.game.dayGraph;
    // Already on this run and above the spot: just keep skiing.
    if (!whole && (p.state === 'ski' || p.state === 'post') && p.runId === run.id && p.s <= s) {
      return { legs: [{ kind: 'ski', runId: run.id, to: s }], cost: (s - p.s) / SKI };
    }
    const nodes = g.nodesOfRun(run.id);
    if (!nodes) return null;
    // Join at whichever junction above the spot is quickest to reach. (A lift often lets off a few
    // metres below the very top of a run: that still counts as sweeping all of it.)
    let route: { legs: Leg[]; cost: number } | null = null;
    for (const n of nodes) {
      if (n !== nodes[0] && n.s > (whole ? SWEEP_FROM : s)) break;
      const r = this.routeTo(p, n);
      if (!r) continue;
      r.cost += (s - n.s) / SKI;
      if (!route || r.cost < route.cost) route = r;
    }
    if (!route) return null;
    const last = route.legs[route.legs.length - 1];
    if (last && last.kind === 'ski' && last.runId === run.id) last.to = s;
    else route.legs.push({ kind: 'ski', runId: run.id, to: s });
    return route;
  }

  // ---------------------------------------------------------------- moving

  /** Start on the next leg, or finish the job if there is none. */
  private begin(p: Patroller) {
    const game = this.game;
    const leg = p.legs[0];
    if (!leg) {
      this.arrive(p);
      return;
    }
    if (leg.kind === 'walk') {
      p.state = 'walk';
      p.runId = -1;
    } else if (leg.kind === 'ski') {
      const run = game.runById(leg.runId);
      if (!run) {
        this.release(p);
        return;
      }
      if (p.runId !== run.id || p.state !== 'ski') {
        // Join the run at the nearest point, never below where they are going.
        p.s = Math.min(run.nearest(p.x, p.z).s, leg.to);
      }
      p.runId = run.id;
      p.state = 'ski';
    } else {
      const lift = game.liftById(leg.liftId);
      if (!lift) {
        this.release(p);
        return;
      }
      p.liftId = lift.id;
      p.runId = -1;
      p.state = 'wait';
      p.timer = 0;
    }
  }

  private next(p: Patroller) {
    p.legs.shift();
    this.begin(p);
  }

  /** The end of the last leg: do what they came for. */
  private arrive(p: Patroller) {
    const game = this.game;
    const job = p.job;
    if (!job) {
      if (p.state !== 'off' && p.state !== 'post') p.state = 'walk';
      return;
    }
    if (job.kind === 'post') {
      p.state = 'post';
      p.job = null;
      p.runId = -1;
    } else if (job.kind === 'home') {
      p.state = 'off';
      p.job = null;
      p.runId = -1;
    } else if (job.kind === 'sweep') {
      const run = game.runById(job.runId);
      if (run) run.swept = true;
      p.job = null;
      p.state = 'walk';
    } else if (job.kind === 'control') {
      const run = game.runById(job.runId);
      p.job = null;
      p.state = 'walk';
      if (run) {
        if (!job.cut) game.avalanches.skiCut(run);
        game.avalanches.controlled(run);
      }
    } else {
      // With the casualty: strap them in, then down to the bottom of the run.
      p.state = 'attend';
      p.timer = LOAD_TIME[p.kit];
      const sk = game.skiers.get(job.skierId);
      // Digging somebody out of debris takes longer than strapping them to a sled.
      if (sk.buried) p.timer += DIG_TIME;
    }
  }

  private move(p: Patroller, dt: number) {
    const game = this.game;
    switch (p.state) {
      case 'off':
      case 'post':
        return;
      case 'walk': {
        const leg = p.legs[0];
        if (!leg || leg.kind !== 'walk') {
          if (leg) this.begin(p);
          return;
        }
        const dx = leg.x - p.x, dz = leg.z - p.z;
        const d = Math.hypot(dx, dz), step = (leg.climb ? CLIMB : GLIDE) * dt;
        if (d <= step) {
          p.x = leg.x;
          p.z = leg.z;
          p.y = game.surfaceAt(p.x, p.z);
          this.next(p);
          return;
        }
        p.x += (dx / d) * step;
        p.z += (dz / d) * step;
        p.y = game.surfaceAt(p.x, p.z);
        p.heading = Math.atan2(dx, dz);
        return;
      }
      case 'ski': {
        const leg = p.legs[0];
        const run = game.runById(p.runId);
        if (!leg || leg.kind !== 'ski' || !run) {
          if (leg && run) this.begin(p);
          else this.release(p);
          return;
        }
        const sweep = p.job?.kind === 'sweep' && p.job.runId === run.id;
        // (Only the last leg is the control work: on the way up they may well ski the bottom of the same run.)
        const control = p.job?.kind === 'control' && p.job.runId === run.id && p.legs.length === 1 ? p.job : null;
        p.s = Math.min(leg.to, p.s + (sweep || control ? SWEEP_SPEED[p.kit] : SKI) * dt);
        this.onRun(p, run, sweep || control ? 0.32 : 0.16);
        if (control && !control.cut && p.s >= run.crown) {
          // Across the top of the steep pitch, hard, to see whether it will go. If it does they
          // stand and watch it run before following it down.
          control.cut = true;
          const slide = game.avalanches.skiCut(run);
          if (slide) {
            p.state = 'attend';
            p.timer = game.avalanches.duration(slide) + 1.5;
            return;
          }
        }
        if (sweep) {
          // Anyone sitting in the snow near the line gets picked up.
          for (const sk of game.skiers.pool) {
            if (!sk.alive || sk.state !== St.Stuck || sk.runId !== run.id || Math.abs(sk.s - p.s) > FIND_WITHIN[p.kit]) continue;
            game.skiers.sweptUp(sk);
            this.foundToday++;
            p.state = 'attend';
            p.timer = 2.4;
            return;
          }
        }
        if (p.s >= leg.to - 1e-6) this.next(p);
        return;
      }
      case 'wait': {
        const lift = game.liftById(p.liftId);
        p.timer += dt;
        if (!this.rideable(lift)) {
          // The lift has stopped for some reason: think again.
          if (p.timer > 4) this.release(p);
          return;
        }
        lift.loadSlot(0, 1, tmpV);
        const dx = tmpV.x - p.x, dz = tmpV.z - p.z, d = Math.hypot(dx, dz);
        if (d > 0.6) {
          const step = Math.min(d, GLIDE * dt);
          p.x += (dx / d) * step;
          p.z += (dz / d) * step;
          p.y = game.surfaceAt(p.x, p.z);
          p.heading = Math.atan2(dx, dz);
          return;
        }
        p.heading = Math.atan2(lift.dirX, lift.dirZ);
        // On to the next carrier to come past the load board (or straight on, if there are none out yet).
        const reach = lift.speedAt(LOAD_AT) * dt * 1.5 + 0.4;
        const chair = lift.carriers.find((c) => !c.parked && c.u >= LOAD_AT && c.u < LOAD_AT + reach);
        if (chair || (p.timer > 12 && !lift.carriers.some((c) => !c.parked))) {
          p.u = chair ? chair.u : LOAD_AT;
          p.state = 'ride';
        }
        return;
      }
      case 'ride': {
        const lift = game.liftById(p.liftId);
        if (!lift) {
          p.state = 'walk';
          this.release(p);
          return;
        }
        if (lift.running) p.u += lift.speedAt(p.u) * dt;
        lift.cablePoint(p.u, tmpP);
        p.x = tmpP.x;
        p.z = tmpP.z;
        p.y = lift.type.surface ? game.terrain.heightAt(p.x, p.z) : tmpP.y - lift.type.hang - 0.8;
        p.heading = Math.atan2(lift.dirX, lift.dirZ);
        if (p.u >= lift.L - UNLOAD_AT) {
          lift.exitPoint(tmpV);
          p.x = tmpV.x;
          p.z = tmpV.z;
          p.y = game.surfaceAt(p.x, p.z);
          const done = p.legs[0];
          const planned = done?.kind === 'ride' && done.liftId === p.liftId;
          p.liftId = -1;
          if (planned) this.next(p);
          else {
            p.state = 'walk';
            this.begin(p);
          }
        }
        return;
      }
      case 'attend': {
        p.timer -= dt;
        if (p.timer > 0) return;
        if (p.job?.kind === 'rescue') {
          p.state = 'tow';
          const sk = game.skiers.get(p.job.skierId);
          if (sk?.alive && sk.state === St.Hurt) this.strapIn(p, sk);
          return;
        }
        // Back to the sweep, or on down the run they are making safe.
        p.state = 'ski';
        return;
      }
      case 'tow': {
        const job = p.job;
        const run = game.runById(p.runId);
        const sk = job?.kind === 'rescue' ? game.skiers.get(job.skierId) : undefined;
        if (!run || !sk || !sk.alive || sk.state !== St.Hurt) {
          if (sk) sk.inSled = false;
          this.release(p);
          return;
        }
        p.s += TOW_SPEED[p.kit] * dt;
        this.onRun(p, run, 0.05);
        this.strapIn(p, sk);
        if (p.s >= run.length) {
          const call = this.calls.find((c) => c.skierId === sk.id);
          this.rescuedToday++;
          game.skiers.rescued(sk, run, call?.waited ?? 0);
          if (call) this.calls.splice(this.calls.indexOf(call), 1);
          p.job = null;
          p.state = 'walk';
        }
        return;
      }
    }
  }

  /**
   * The casualty rides in the sled, strapped in behind whoever is towing it (a dog handler unfolds
   * theirs for the trip down), with whatever they dropped collected.
   */
  private strapIn(p: Patroller, sk: Skier) {
    sk.inSled = true;
    sk.lostSkis = 0;
    sk.buried = false;
    sk.x = p.x - Math.sin(p.heading) * SLED_BACK;
    sk.z = p.z - Math.cos(p.heading) * SLED_BACK;
    sk.y = this.game.terrain.heightAt(sk.x, sk.z);
    sk.heading = p.heading;
    sk.s = Math.max(0, p.s - SLED_BACK);
  }

  /** Where this handler's dog is right now: see `DogSpot`. */
  dogSpot(p: Patroller): DogSpot {
    if (p.state !== 'ride') return p.state === 'ski' || p.state === 'walk' || p.state === 'tow' ? 'lead' : 'heel';
    const lift = this.game.liftById(p.liftId);
    if (!lift) return 'heel';
    if (lift.type.surface) return 'alongside';
    // The handler sits in the middle of the chair: the dog gets a seat only if the chair is wide
    // enough to have one clear of them, and nobody else got on.
    if (lift.type.family !== 'chair' || lift.seats * SEAT_GAP * 0.5 < DOG_SEAT + 0.5) return 'lap';
    const shared = lift.carriers.some((c) => !c.parked && c.riders.length > 0 && Math.abs(c.u - p.u) < 1.5);
    return shared ? 'lap' : 'seat';
  }

  /** Stand a patroller on a run at their `s`, swinging gently from side to side as they ski. */
  private onRun(p: Patroller, run: Run, swing: number) {
    run.at(Math.min(p.s, run.length), tmp);
    const off = Math.sin(p.s / 11 + p.id) * run.width * swing;
    const x = tmp.x - tmp.tz * off, z = tmp.z + tmp.tx * off;
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz > 1e-6) p.heading = Math.atan2(dx, dz);
    p.x = x;
    p.z = z;
    p.y = this.game.terrain.heightAt(x, z);
  }
}
