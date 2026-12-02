import { describe, expect, it } from 'vitest';
import { avalancheChance, DEBRIS_TIME, FINE_BURIED, SLIDE_SPEED, tumbleInjury, tumbleRate } from '../src/sim/avalanche';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { LIFT_TYPES, planLift } from '../src/sim/lifts';
import { newRunSample, type Run } from '../src/sim/runs';
import { St, type Skier } from '../src/sim/skiers';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 2000000) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  return game;
};
type Falls = { fall(sk: Skier, run: Run, chance: number, cause: string): void };

/** The steepest line a surface lift of this kind can be built on, running up beside one of the demo's pistes. */
function steepLine(game: Game, key: string) {
  const type = LIFT_TYPES[key], tmp = newRunSample();
  let best: { run: Run; a: { x: number; z: number }; b: { x: number; z: number }; steep: number } | null = null;
  for (const run of game.runs) {
    if (run.kind !== 'piste') continue;
    for (const len of [60, 80, 100]) {
      for (let s = 20; s + len < run.length - 20; s += 10) {
        run.at(s, tmp);
        const b = { x: tmp.x + 6, z: tmp.z };
        run.at(s + len, tmp);
        const a = { x: tmp.x + 6, z: tmp.z };
        const plan = planLift(type, a, b, game.terrain);
        if (plan.valid && plan.steep >= 5 && (!best || plan.steep > best.steep)) best = { run, a, b, steep: plan.steep };
      }
    }
  }
  return best!;
}

describe('the odds', () => {
  it('leave a lift within its limits alone, and get worse the steeper it is built', () => {
    expect(tumbleRate(0, 0.5)).toBe(0);
    expect(tumbleInjury(0)).toBe(0);
    expect(tumbleRate(10, 1)).toBeGreaterThan(tumbleRate(4, 1));
    // A good skier hangs on better than a beginner, but not well.
    expect(tumbleRate(10, 3.5)).toBeLessThan(tumbleRate(10, 0.5));
    expect(tumbleRate(10, 3.5)).toBeGreaterThan(0);
    // Very likely to come off: most of a 150 m ride on a carpet ten degrees too steep ends early.
    expect(1 - Math.exp(-tumbleRate(10, 1) * 75)).toBeGreaterThan(0.8);
    expect(tumbleInjury(15)).toBeGreaterThan(tumbleInjury(3));
    expect(tumbleInjury(40)).toBeLessThanOrEqual(0.6);
  });

  it('make a rescue likelier to set the slope off when it is steep or freshly loaded, and less after each slide', () => {
    expect(avalancheChance(30, 0)).toBeGreaterThan(avalancheChance(14, 0));
    expect(avalancheChance(20, 20)).toBeGreaterThan(avalancheChance(20, 0));
    expect(avalancheChance(25, 10, 2)).toBeLessThan(avalancheChance(25, 10, 1));
    expect(avalancheChance(25, 10, 1)).toBeLessThan(avalancheChance(25, 10));
    for (const slope of [0, 20, 45]) {
      expect(avalancheChance(slope, 50)).toBeLessThanOrEqual(0.75);
      expect(avalancheChance(slope, 0)).toBeGreaterThan(0);
    }
  });
});

describe('a surface lift built too steep', () => {
  it('throws most of its riders off, and some of them are hurt', () => {
    const game = demo();
    game.money = 1e6;
    const line = steepLine(game, 'carpet');
    expect(line).toBeTruthy();
    const lift = game.addLift('carpet', line.a, line.b).item!;
    expect(lift.steep).toBeGreaterThan(5);
    game.setStaff('operators', game.staff.operators + 1);
    // It is a short lift half way down a black run, so not many try it: count three days of them.
    let riders = 0, tumbles = 0, hurt = 0;
    for (let d = 1; d <= 3; d++) {
      until(game, 16.4, d);
      expect(lift.tumblesToday).toBeLessThanOrEqual(lift.ridersToday);
      expect(game.injuries.lift).toBeLessThanOrEqual(lift.tumblesToday);
      // The lifts that are within their limits never drop anybody.
      for (const l of game.lifts) if (l !== lift) expect(l.tumblesToday).toBe(0);
      riders += lift.ridersToday;
      tumbles += lift.tumblesToday;
      hurt += game.injuries.lift;
    }
    expect(riders).toBeGreaterThan(8);
    expect(tumbles).toBeGreaterThan(riders * 0.5);
    expect(hurt).toBeGreaterThan(0);
    // They say so, and nobody is left attached to a carrier they fell off.
    expect(game.skiers.pool.some((s) => s.alive && s.thoughts.some((t) => /fell off|came off the lift/.test(t.text)))).toBe(true);
    for (const c of lift.carriers) for (const id of c.riders) expect(game.skiers.pool[id].state).toBe(St.Ride);
    // The count starts again each morning.
    until(game, 7, 4);
    expect(lift.tumblesToday).toBe(0);
  }, 60000);

  it('never happens on the demo as built', () => {
    const game = demo();
    until(game, 16.4);
    expect(game.lifts.every((l) => l.tumblesToday === 0)).toBe(true);
    expect(game.injuries.lift + game.injuries.avalanche).toBe(0);
    expect(game.avalanches.today).toBe(0);
  }, 60000);
});

describe('avalanches', () => {
  /** A busy moment on the demo's most-skied run, with a slide released above the highest skier. */
  const release = () => {
    const game = demo();
    until(game, 11.5);
    const onRun = (r: Run) => game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId === r.id && s.s > 40);
    const run = [...game.runs].sort((a, b) => onRun(b).length - onRun(a).length)[0];
    const skiers = onRun(run).sort((a, b) => a.s - b.s);
    expect(skiers.length).toBeGreaterThan(1);
    const rating = game.ratingEma;
    const slide = game.avalanches.trigger(run, skiers[0].s + 20);
    return { game, run, slide, skiers, rating };
  };

  it('run down the piste from where they release, burying whoever the front reaches', () => {
    const { game, run, slide, skiers, rating } = release();
    expect(game.ratingEma).toBeLessThan(rating);
    expect(slide.from).toBeLessThan(skiers[0].s);
    expect(slide.to).toBeGreaterThan(slide.from + 50);
    expect(slide.to).toBeLessThanOrEqual(run.length);
    expect(game.avalanches.running(run.id)).toBe(true);
    expect(run.slidesToday).toBe(1);
    const above = game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId === run.id && s.s < slide.from - 5);
    const fines = game.ledger.fines, calls = game.patrol.calls.length, condition = run.condition;
    // It takes its time: the front travels, it does not teleport.
    game.tick(0.1);
    expect(slide.front).toBeGreaterThan(slide.from);
    expect(slide.front).toBeLessThan(slide.from + SLIDE_SPEED);
    for (let i = 0; i < 400 && !slide.done; i++) game.tick(0.1);
    expect(slide.done).toBe(true);
    expect(slide.front).toBe(slide.to);
    expect(game.avalanches.running(run.id)).toBe(false);
    expect(slide.buried).toBeGreaterThanOrEqual(1);
    const buried = game.skiers.pool.filter((s) => s.alive && s.buried);
    expect(buried.length).toBe(slide.buried);
    for (const sk of buried) {
      expect(sk.state).toBe(St.Hurt);
      expect(sk.runId).toBe(run.id);
      expect(sk.s).toBeGreaterThanOrEqual(slide.from - 2);
      expect(sk.s).toBeLessThanOrEqual(slide.to + 2);
      expect(game.patrol.calls.some((c) => c.skierId === sk.id && c.risky)).toBe(true);
    }
    expect(game.patrol.calls.length).toBeGreaterThanOrEqual(calls + slide.buried);
    // Anyone above the crown was never in it.
    for (const sk of above) expect(sk.buried).toBe(false);
    // A fine for every guest buried, and debris all over the piste.
    expect(game.ledger.fines).toBe(fines - FINE_BURIED * slide.buried);
    expect(game.avalanches.buriedToday).toBe(slide.buried);
    expect(game.injuries.avalanche).toBe(slide.buried);
    expect(run.condition).toBeLessThan(condition - 20);
    // The debris is cleared away in time.
    for (let i = 0; i < (DEBRIS_TIME + 2) * 10; i++) game.tick(0.1);
    expect(game.avalanches.slides.includes(slide)).toBe(false);
  }, 60000);

  it('leave the buried to be dug out by ski patrol, or fined for if nobody comes', () => {
    const { game, slide } = release();
    for (let i = 0; i < 400 && !slide.done; i++) game.tick(0.1);
    const buried = game.skiers.pool.filter((s) => s.alive && s.buried);
    const rescued = game.patrol.rescuedToday, abandoned = game.patrol.abandonedToday;
    until(game, 16);
    // Every one of them was either brought down or gave up waiting: nobody lies there for ever.
    for (const sk of buried) expect(sk.alive && sk.buried).toBe(false);
    expect(game.patrol.rescuedToday - rescued + game.patrol.abandonedToday - abandoned).toBeGreaterThanOrEqual(buried.length);
    expect(game.patrol.rescuedToday).toBeGreaterThan(rescued);
  }, 60000);

  it('can be set off by rescuing somebody who fell off a steep lift, but not by an ordinary rescue', () => {
    for (const cause of ['lift', 'terrain']) {
      const game = demo();
      until(game, 11.5);
      const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.s > 60)!;
      const run = game.runById(sk.runId)!;
      (game.skiers as unknown as Falls).fall(sk, run, 1, cause);
      expect(sk.state).toBe(St.Hurt);
      expect(game.patrol.calls.find((c) => c.skierId === sk.id)!.risky).toBe(cause === 'lift');
      // Loaded dice: every roll from here on comes up.
      game.rng.chance = () => true;
      const rescued = game.patrol.rescuedToday;
      for (let i = 0; i < 8000 && game.patrol.rescuedToday === rescued && !game.avalanches.today; i++) game.tick(0.1);
      if (cause === 'lift') {
        expect(game.avalanches.today).toBe(1);
        const slide = game.avalanches.slides[0];
        expect(slide.runId).toBe(run.id);
        // It lets go above the casualty, who goes under with everyone else in the way.
        expect(slide.from).toBeLessThan(sk.s);
        for (let i = 0; i < 400 && !slide.done; i++) game.tick(0.1);
        expect(sk.buried).toBe(true);
        expect(slide.buried).toBeGreaterThanOrEqual(1);
      } else {
        expect(game.patrol.rescuedToday).toBe(rescued + 1);
        expect(game.avalanches.today).toBe(0);
      }
    }
  }, 60000);
});
