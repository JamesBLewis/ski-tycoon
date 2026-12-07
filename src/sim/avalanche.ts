import { clamp, Rng } from '../core/rng';
import type { Game } from './game';
import type { Run } from './runs';
import { newRunSample } from './runs';
import { St, type Skier } from './skiers';

/**
 * Two hazards of steep ground.
 *
 * A surface lift built steeper than it is meant for throws its riders off (`tumbleRate`), on to
 * the run beside it, and some are hurt.
 *
 * Avalanches come from the weather, not from anything the resort builds: a heavy fall of new snow
 * loads the steepest runs (`loading`), and a loaded slope can be set off by a skier crossing its
 * start zone. Ski patrol makes a loaded run safe before anyone is let on to it, by skiing it; that
 * sometimes brings the snow down while the run is empty, which is the point. A slide on an open
 * run therefore means nobody did that work: a resort with no patrol, on the morning after a storm.
 *
 * Avalanches roll their own dice, so a winter with no slides plays out exactly as it would have.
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

/** A run needs a pitch at least this steep somewhere on it (degrees) to slide at all. */
export const START_PITCH = 28;
/** This much unsettled new snow on a start zone (cm) is enough to load it. */
export const LOADING_SNOW = 16;
/** New snow bonds to the pack over about this many hours. */
export const SETTLE_HOURS = 10;

/**
 * How dangerous a slope is, from 0 (it will not slide) to 1: `pitch` is the steepest stretch of the
 * run in degrees and `snow` the new snow lying on it that has neither settled nor been dealt with.
 */
export function loading(pitch: number, snow: number): number {
  if (pitch < START_PITCH || snow < LOADING_SNOW) return 0;
  return clamp(0.3 + (pitch - START_PITCH) * 0.04 + (snow - LOADING_SNOW) * 0.04, 0, 1);
}

/** Chance that one skier crossing the start zone of a slope that dangerous sets it off. */
export function skierTrigger(danger: number): number {
  return danger <= 0 ? 0 : 0.008 + 0.03 * danger;
}

/** Chance that ski patrol's control work brings the snow down (with the run shut) rather than just packing it. */
export function controlRelease(danger: number): number {
  return danger <= 0 ? 0 : clamp(0.2 + 0.5 * danger, 0, 0.7);
}

/** Fine per guest an avalanche buries on an open run. */
export const FINE_BURIED = 500;
/** How fast the front of a slide travels, in units a second: faster than anybody can ski away from it. */
export const SLIDE_SPEED = 34;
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
  /** Set off by a guest on an open run, or brought down on purpose by ski patrol. */
  cause: SlideCause;
}

const tmp = newRunSample();
const run0 = newRunSample();

export type SlideCause = 'skier' | 'control';

export class Avalanches {
  slides: Slide[] = [];
  /** Slides today, guests buried, and runs ski patrol has made safe. */
  today = 0;
  buriedToday = 0;
  controlledToday = 0;
  private nextId = 1;
  private rng: Rng;
  /** Runs the player has already been told are loaded, so a storm does not repeat itself all day. */
  private warned = new Set<number>();

  constructor(private game: Game) {
    this.rng = new Rng(game.seed * 7907 + 13);
  }

  newDay() {
    this.today = this.buriedToday = this.controlledToday = 0;
  }

  /** How close this run is to sliding right now, 0 to 1. */
  danger(run: Run): number {
    return run.kind === 'track' ? 0 : loading(run.plan.maxSlope, run.load);
  }

  /**
   * A loaded run is kept shut until ski patrol has skied it, and while a slide is still coming down
   * it. With no patrol on the payroll there is nobody to do either: it opens as it is.
   */
  closedForControl(run: Run): boolean {
    if (this.running(run.id)) return true;
    return this.game.staff.patrol > 0 && (this.danger(run) > 0 || this.game.patrol.controlling(run.id));
  }

  /** Runs that still need making safe, most dangerous first. */
  get loaded(): Run[] {
    return this.game.runs.filter((r) => r.closed !== 'snow' && this.danger(r) > 0).sort((a, b) => this.danger(b) - this.danger(a));
  }

  /** New snow has fallen (`cm`, over `hours`): it lands on every start zone, and what was there settles. */
  snow(cm: number, hours: number) {
    const game = this.game;
    let fresh: Run[] | null = null, cleared = false;
    for (const r of game.runs) {
      if (cm > 0 || r.load > 0) {
        r.load = Math.max(0, r.load + cm - (r.load * hours) / SETTLE_HOURS);
        if (r.load < 0.05) r.load = 0;
      }
      const d = this.danger(r);
      if (d <= 0) cleared = this.warned.delete(r.id) || cleared;
      else if (!this.warned.has(r.id) && r.closed !== 'snow') {
        this.warned.add(r.id);
        (fresh ??= []).push(r);
      }
    }
    // (With no patrol a loaded run is a standing warning, which comes and goes with the snow.)
    if ((fresh || cleared) && !game.staff.patrol) game.checkIssues();
    if (!fresh) return;
    const names = fresh.map((r) => r.name).join(' and '), it = fresh.length > 1 ? 'them' : 'it';
    fresh[0].at(fresh[0].crown, run0);
    const at = { x: run0.x, z: run0.z };
    const open = game.hour >= game.openHour && game.hour < game.closeHour;
    if (game.staff.patrol > 0) game.toast(open ? `New snow has loaded ${names}. Ski patrol has shut ${it} until ${it === 'it' ? 'it is' : 'they are'} safe.` : `New snow has loaded ${names}. Ski patrol will make ${it} safe before ${it === 'it' ? 'it opens' : 'they open'}.`, 'info', at);
    else game.toast(`New snow has loaded ${names}, and there is no ski patrol to make ${it} safe. Shut ${it}, or a skier may set off an avalanche.`, 'bad', at);
  }

  /** A guest has skied from `before` to `sk.s` on a run: crossing a loaded start zone can set it off. */
  skierOn(run: Run, sk: Skier, before: number) {
    // (The middle of the steep pitch, not its top: plenty of people join a run a little way down.)
    const at = run.slab;
    if (before >= at || sk.s < at) return;
    const d = this.danger(run);
    // (Somebody still finishing a run that patrol has just shut is given the benefit of the doubt.)
    if (d <= 0 || this.closedForControl(run)) return;
    if (this.rng.chance(skierTrigger(d))) this.trigger(run, sk.s, 'skier');
  }

  /**
   * A patroller doing control work has reached the start zone. The slope is dealt with either way;
   * returns the slide if their weight brought it down.
   */
  skiCut(run: Run): Slide | null {
    const d = this.danger(run);
    // Nobody cuts a slope with people below it: then it is packed down on skis instead, which takes
    // longer in life and no longer here.
    const slide = d > 0 && !this.running(run.id) && !this.below(run, run.crown) && this.rng.chance(controlRelease(d)) ? this.trigger(run, run.crown, 'control') : null;
    run.load = 0;
    return slide;
  }

  /** Is anybody on this run below `s`, or on a surface lift beside that stretch of it? */
  private below(run: Run, s: number): boolean {
    const game = this.game, half = run.width * 0.5 + 6;
    for (const sk of game.skiers.pool) {
      if (!sk.alive) continue;
      if (sk.state === St.Ski || sk.state === St.Fallen || sk.state === St.Hurt || sk.state === St.Stuck) {
        if (sk.runId === run.id && sk.s > s - 2) return true;
      } else if (sk.state === St.Ride && game.liftById(sk.liftId)?.type.surface) {
        const near = run.nearest(sk.x, sk.z);
        if (near.dist <= half && near.s > s - 2) return true;
      }
    }
    return false;
  }

  /** The patroller has skied the rest of it: the run can open. */
  controlled(run: Run) {
    run.load = 0;
    this.controlledToday++;
    run.at(run.crown, run0);
    this.game.toast(`Ski patrol has made ${run.name} safe: it is open.`, 'good', { x: run0.x, z: run0.z });
  }

  /** A slide still coming down this run. */
  running(runId: number): boolean {
    return this.slides.some((s) => s.runId === runId && !s.done);
  }

  /** How long a slide released now would take to stop, in seconds. */
  duration(slide: Slide): number {
    return (slide.to - slide.from) / SLIDE_SPEED;
  }

  /** Release a slide at `s` down `run`. It runs out where the ground flattens. */
  trigger(run: Run, s: number, cause: SlideCause = 'skier'): Slide {
    const game = this.game;
    // Under a skier it lets go a little way above them; under a patroller's skis, just below.
    const from = clamp(cause === 'control' ? s + 4 : s - 25, 0, run.length);
    let to = from, y = this.height(run, from);
    while (to < run.length && to - from < MAX_REACH) {
      const next = Math.min(run.length, to + 8);
      const ny = this.height(run, next);
      const pitch = (Math.atan2(y - ny, Math.max(0.01, next - to)) * 180) / Math.PI;
      if (pitch < RUNOUT_PITCH && to - from >= MIN_REACH) break;
      to = next;
      y = ny;
    }
    const slide: Slide = { id: this.nextId++, runId: run.id, from, to, front: from, half: run.width * 0.5 + 6, buried: 0, done: false, age: 0, settled: 0, cause };
    this.slides.push(slide);
    this.today++;
    // What was up there has come down.
    run.load = 0;
    run.at(s, tmp);
    if (cause === 'control') game.toast(`Ski patrol has brought down the new snow on ${run.name} while it is shut.`, 'info', { x: tmp.x, z: tmp.z });
    else game.toast(`Avalanche on ${run.name}! A skier set off the new snow: nobody had made the slope safe.`, 'bad', { x: tmp.x, z: tmp.z });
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
      // (What patrol brings down, it brings down on to an empty slope.)
      for (const sk of sl.cause === 'control' ? [] : skiers.pool) {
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
        // Debris all over the piste: it will want a snowcat before it skis well again. (Less of it
        // when patrol brought it down early, before it had built up.)
        if (run.debris(sl.from, sl.to, sl.cause === 'control' ? 12 : 30)) game.runWentRough(run);
        if (sl.buried) {
          game.ratingEma = Math.max(0, game.ratingEma - 1.5);
          game.fine(FINE_BURIED * sl.buried, `The avalanche on ${run.name} buried ${sl.buried} guest${sl.buried === 1 ? '' : 's'}. Ski patrol has to dig them out.`);
        } else if (sl.cause !== 'control') game.toast(`The avalanche on ${run.name} has stopped. Nobody was caught in it.`, 'info');
      }
    }
  }
}
