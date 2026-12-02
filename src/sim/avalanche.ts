import { clamp } from '../core/rng';
import type { Game } from './game';
import type { Run } from './runs';
import { newRunSample } from './runs';
import { St } from './skiers';

/**
 * What happens when a surface lift is built steeper than it is meant for.
 *
 * Riders fall off it (`tumbleRate`), on to the run beside it, and some are hurt. Ski patrol comes
 * for them, and working on a loaded slope under a lift line can set the whole thing off
 * (`avalancheChance`). A slide runs down the run burying whoever is on it; they need digging out
 * too, which can set off the next one. Every guest buried is a fine.
 *
 * None of this draws from the game's `rng` unless such a lift exists.
 */

/** Chance of a rider coming off, per unit of the line travelled. */
export function tumbleRate(steep: number, ability: number): number {
  if (steep <= 0) return 0;
  // A good skier hangs on better, but nobody is safe on a 30 degree carpet.
  return 0.003 * steep * clamp(1.5 - 0.3 * ability, 0.55, 1.5);
}

/** Chance that coming off a lift that steep hurts. */
export function tumbleInjury(steep: number): number {
  return steep <= 0 ? 0 : Math.min(0.6, 0.25 + 0.02 * steep);
}

/**
 * Chance that a rescue sets the slope off. `slope` is the pitch at the casualty in degrees, `fresh`
 * the new snow in centimetres, and `earlier` how many slides the run has already had today (each one
 * leaves less snow up there to come down).
 */
export function avalancheChance(slope: number, fresh: number, earlier = 0): number {
  const base = 0.22 + clamp((slope - 12) * 0.015, 0, 0.3) + clamp(fresh * 0.012, 0, 0.2);
  return clamp(base * Math.pow(0.65, earlier), 0, 0.75);
}

/** Fine per guest an avalanche buries on an open run. */
export const FINE_BURIED = 500;
/** How fast the front of a slide travels, in units a second: about as fast as a good skier. */
export const SLIDE_SPEED = 25;
/** A slide runs on until the pitch eases below this, in degrees. */
const RUNOUT_PITCH = 9;
const MIN_REACH = 60;
const MAX_REACH = 260;
/** How long the debris is drawn for after a slide stops, in seconds. */
export const DEBRIS_TIME = 45;

export interface Slide {
  id: number;
  runId: number;
  /** Where on the run it released, and where it will stop. */
  from: number;
  to: number;
  /** How far down the run the front has got. */
  front: number;
  /** Half its width, measured from the run's centreline. */
  half: number;
  /** Guests it has buried. */
  buried: number;
  done: boolean;
  /** Seconds since it released, and since it stopped. */
  age: number;
  settled: number;
}

const tmp = newRunSample();

export class Avalanches {
  slides: Slide[] = [];
  /** Slides and guests buried today. */
  today = 0;
  buriedToday = 0;
  private nextId = 1;

  constructor(private game: Game) {}

  newDay() {
    this.today = this.buriedToday = 0;
  }

  /** A slide still coming down this run. */
  running(runId: number): boolean {
    return this.slides.some((s) => s.runId === runId && !s.done);
  }

  /** Release a slide `s` down `run`. It runs out where the ground flattens. */
  trigger(run: Run, s: number): Slide {
    const game = this.game;
    // It lets go a little way above whoever set it off.
    const from = clamp(s - 25, 0, run.length);
    let to = from, y = this.height(run, from);
    while (to < run.length && to - from < MAX_REACH) {
      const next = Math.min(run.length, to + 8);
      const ny = this.height(run, next);
      const pitch = (Math.atan2(y - ny, Math.max(0.01, next - to)) * 180) / Math.PI;
      if (pitch < RUNOUT_PITCH && to - from >= MIN_REACH) break;
      to = next;
      y = ny;
    }
    const slide: Slide = { id: this.nextId++, runId: run.id, from, to, front: from, half: run.width * 0.5 + 6, buried: 0, done: false, age: 0, settled: 0 };
    this.slides.push(slide);
    this.today++;
    run.slidesToday++;
    game.ratingEma = Math.max(0, game.ratingEma - 1.5);
    run.at(s, tmp);
    game.toast(`Avalanche on ${run.name}! Ski patrol set it off digging out a casualty.`, 'bad', { x: tmp.x, z: tmp.z });
    game.emit('avalanche', slide);
    return slide;
  }

  private height(run: Run, s: number): number {
    run.at(s, tmp);
    return this.game.terrain.heightAt(tmp.x, tmp.z);
  }

  update(dt: number) {
    if (!this.slides.length) return;
    const game = this.game, skiers = game.skiers;
    for (let i = this.slides.length - 1; i >= 0; i--) {
      const sl = this.slides[i];
      sl.age += dt;
      if (sl.done) {
        sl.settled += dt;
        if (sl.settled > DEBRIS_TIME) this.slides.splice(i, 1);
        continue;
      }
      const run = game.runById(sl.runId);
      if (!run) {
        this.slides.splice(i, 1);
        continue;
      }
      const prev = sl.front;
      sl.front = Math.min(sl.to, sl.front + SLIDE_SPEED * dt);
      // Everyone the front has just reached goes under: skiers, the fallen, and whoever is on a
      // surface lift that crosses the slide path.
      for (const sk of skiers.pool) {
        if (!sk.alive || sk.buried) continue;
        if (sk.state === St.Ski || sk.state === St.Fallen || sk.state === St.Hurt || sk.state === St.Stuck) {
          if (sk.runId !== run.id || sk.s < prev - 1.5 || sk.s > sl.front + 1.5 || Math.abs(sk.off) > sl.half) continue;
          skiers.bury(sk, run, sk.s, sk.off);
          sl.buried++;
        } else if (sk.state === St.Ride) {
          const lift = game.liftById(sk.liftId);
          if (!lift || !lift.type.surface) continue;
          const near = run.nearest(sk.x, sk.z);
          if (near.dist > sl.half || near.s < prev - 1.5 || near.s > sl.front + 1.5) continue;
          run.at(near.s, tmp);
          const off = (sk.x - tmp.x) * -tmp.tz + (sk.z - tmp.z) * tmp.tx;
          skiers.bury(sk, run, near.s, off);
          sl.buried++;
        }
      }
      if (sl.front >= sl.to) {
        sl.done = true;
        this.buriedToday += sl.buried;
        // Debris all over the piste: it will want a snowcat before it skis well again.
        if (run.debris(sl.from, sl.to, 30)) game.runWentRough(run);
        if (sl.buried) {
          game.fine(FINE_BURIED * sl.buried, `The avalanche on ${run.name} buried ${sl.buried} guest${sl.buried === 1 ? '' : 's'}: they need digging out, and every rescue up there risks another slide.`);
        } else game.toast(`The avalanche on ${run.name} has stopped. Nobody was caught in it.`, 'info');
      }
    }
  }
}
