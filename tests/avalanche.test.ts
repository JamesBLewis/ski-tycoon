import { describe, expect, it } from 'vitest';
import { controlRelease, DEBRIS_TIME, FINE_BURIED, LOADING_SNOW, loading, skierTrigger, SLIDE_SPEED, START_PITCH, tumbleInjury, tumbleRate } from '../src/sim/avalanche';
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
/** The avalanche dice, loaded: every roll comes up (or none does). */
const rig = (game: Game, always: boolean) => {
  (game.avalanches as unknown as { rng: { chance(p: number): boolean } }).rng.chance = () => always;
};
const steep = (game: Game) => game.runs.filter((r) => r.kind !== 'track' && r.plan.maxSlope >= START_PITCH);
const skiing = (game: Game, run: Run) => game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId === run.id);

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

  it('load a slope only when it is steep and the new snow is deep, and worse the more of either', () => {
    // A gentle run never slides however much falls on it, and a steep one is safe under an ordinary fall.
    expect(loading(START_PITCH - 1, 60)).toBe(0);
    expect(loading(40, LOADING_SNOW - 1)).toBe(0);
    expect(loading(START_PITCH, LOADING_SNOW)).toBeGreaterThan(0);
    expect(loading(36, 24)).toBeGreaterThan(loading(30, 24));
    expect(loading(30, 30)).toBeGreaterThan(loading(30, 18));
    expect(loading(60, 90)).toBeLessThanOrEqual(1);
    // One skier is unlikely to set it off; patrol, trying to, usually can.
    expect(skierTrigger(0)).toBe(0);
    expect(controlRelease(0)).toBe(0);
    for (const d of [0.3, 0.6, 1]) {
      expect(skierTrigger(d)).toBeGreaterThan(0);
      expect(skierTrigger(d)).toBeLessThan(0.05);
      expect(controlRelease(d)).toBeGreaterThan(skierTrigger(d) * 5);
      expect(controlRelease(d)).toBeLessThanOrEqual(0.7);
    }
    expect(skierTrigger(1)).toBeGreaterThan(skierTrigger(0.3));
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
    // It is a short lift half way down a black run, so not many try it: count five days of them.
    let riders = 0, tumbles = 0, hurt = 0;
    for (let d = 1; d <= 5; d++) {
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
    until(game, 7, 6);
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
    expect(slide.cause).toBe('skier');
    expect(slide.from).toBeLessThan(skiers[0].s);
    expect(slide.to).toBeGreaterThan(slide.from + 50);
    expect(slide.to).toBeLessThanOrEqual(run.length);
    expect(game.avalanches.running(run.id)).toBe(true);
    // What was lying up there has come down: it cannot go twice.
    expect(run.load).toBe(0);
    expect(game.avalanches.danger(run)).toBe(0);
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
      expect(game.patrol.calls.some((c) => c.skierId === sk.id)).toBe(true);
    }
    expect(game.patrol.calls.length).toBeGreaterThanOrEqual(calls + slide.buried);
    // Anyone above the crown was never in it.
    for (const sk of above) expect(sk.buried).toBe(false);
    // A fine for every guest buried, and debris all over the piste.
    expect(game.ledger.fines).toBe(fines - FINE_BURIED * slide.buried);
    expect(game.avalanches.buriedToday).toBe(slide.buried);
    expect(game.injuries.avalanche).toBe(slide.buried);
    expect(game.ratingEma).toBeLessThan(rating);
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

  it('are not something a rescue can set off, even on a loaded slope', () => {
    const game = demo();
    // Somebody is hurt part of the way down one of the steep runs.
    let sk: Skier | undefined, run: Run | undefined;
    for (let i = 0; i < 60000 && !sk; i++) {
      game.tick(0.1);
      if (game.hour < 10) continue;
      for (const r of steep(game)) {
        sk = skiing(game, r).find((s) => s.s > r.crown + 20 && s.s < r.length - 30);
        if (sk) {
          run = r;
          break;
        }
      }
    }
    expect(sk).toBeTruthy();
    (game.skiers as unknown as Falls).fall(sk!, run!, 1, 'terrain');
    expect(sk!.state).toBe(St.Hurt);
    // Then it snows hard, and every roll of the avalanche dice comes up.
    game.avalanches.snow(30, 0);
    expect(game.avalanches.danger(run!)).toBeGreaterThan(0);
    rig(game, true);
    const rescued = game.patrol.rescuedToday;
    for (let i = 0; i < 12000 && sk!.alive && sk!.state === St.Hurt; i++) {
      game.tick(0.1);
      // Nothing comes down on the casualty: not from the rescue, and not from control work above them.
      expect(game.avalanches.slides.some((s) => s.runId === run!.id)).toBe(false);
      expect(sk!.buried).toBe(false);
    }
    expect(game.patrol.rescuedToday).toBeGreaterThan(rescued);
    expect(game.avalanches.buriedToday).toBe(0);
  }, 60000);
});

describe('new snow on a steep run', () => {
  it('loads only the steep runs, and the load settles by itself in time', () => {
    const game = demo();
    const runs = steep(game);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.length).toBeLessThan(game.runs.length);
    for (const r of game.runs) expect(game.avalanches.danger(r)).toBe(0);
    // An ordinary fall loads nothing.
    game.avalanches.snow(LOADING_SNOW - 8, 0);
    for (const r of game.runs) expect(game.avalanches.danger(r)).toBe(0);
    game.avalanches.snow(10, 0);
    for (const r of game.runs) expect(game.avalanches.danger(r) > 0).toBe(runs.includes(r));
    expect(game.avalanches.loaded.map((r) => r.id).sort()).toEqual(runs.map((r) => r.id).sort());
    // The steepest is the most dangerous, and is first on the list.
    const worst = [...runs].sort((a, b) => b.plan.maxSlope - a.plan.maxSlope)[0];
    expect(game.avalanches.loaded[0].id).toBe(worst.id);
    // The start zone is on the run, with room to stand above it.
    for (const r of runs) {
      expect(r.crown).toBeGreaterThanOrEqual(10);
      expect(r.slab).toBeGreaterThan(r.crown);
      expect(r.slab).toBeLessThan(r.length);
    }
    // It is saved with the run.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    for (const r of runs) expect(again.runById(r.id)!.load).toBeCloseTo(r.load, 0);
    // A day and a night without more snow and it has bonded.
    for (let h = 0; h < 30; h++) game.avalanches.snow(0, 1);
    for (const r of game.runs) expect(game.avalanches.danger(r)).toBe(0);
    // A new winter starts with none.
    game.avalanches.snow(40, 0);
    (game as unknown as { openSeason(): void }).openSeason();
    for (const r of game.runs) expect(r.load).toBe(0);
  });

  it('keeps them shut until ski patrol has skied them, and what patrol brings down buries nobody', () => {
    const game = demo();
    expect(game.staff.patrol).toBeGreaterThan(0);
    until(game, 5.5, 2);
    const told: string[] = [];
    game.on('toast', (text: string) => told.push(text));
    game.avalanches.snow(30, 0);
    expect(told.some((t) => /New snow has loaded/.test(t) && /before/.test(t))).toBe(true);
    const runs = steep(game);
    rig(game, true);
    const fines = game.ledger.fines;
    const shutAt = new Map<number, number>();
    let cutting = false;
    while (game.hour < 14) {
      game.tick(0.1);
      for (const r of runs) {
        if (game.avalanches.closedForControl(r)) {
          // No guest is let on to it while it is loaded, or while anything is coming down it.
          expect(r.closed).toBe('shut');
          if (game.isOpen) shutAt.set(r.id, game.hour);
          if (game.avalanches.danger(r) > 0 || game.avalanches.running(r.id)) expect(skiing(game, r).length).toBe(0);
        }
        if (game.patrol.controlling(r.id)) cutting = true;
      }
    }
    // Patrol went up and dealt with them, and with the dice loaded each one slid: on to an empty run.
    expect(cutting).toBe(true);
    expect(game.avalanches.controlledToday).toBe(runs.length);
    expect(game.avalanches.today).toBe(runs.length);
    expect(game.avalanches.buriedToday).toBe(0);
    expect(game.injuries.avalanche).toBe(0);
    expect(game.ledger.fines).toBe(fines);
    expect(told.filter((t) => /brought down/.test(t)).length).toBe(runs.length);
    expect(told.filter((t) => /safe: it is open/.test(t)).length).toBe(runs.length);
    expect(told.some((t) => /Avalanche on/.test(t))).toBe(false);
    // Then they open, in the morning rather than the afternoon.
    for (const r of runs) {
      expect(r.load).toBe(0);
      expect(game.avalanches.closedForControl(r)).toBe(false);
      expect(r.closed).toBe('');
      expect(shutAt.get(r.id) ?? 0).toBeLessThan(13);
    }
    expect(game.patrol.team.every((p) => p.job?.kind !== 'control')).toBe(true);
  }, 60000);

  it('is often just packed down: a ski cut that does not release still makes the run safe', () => {
    const game = demo();
    game.avalanches.snow(30, 0);
    rig(game, false);
    const run = steep(game)[0];
    expect(game.avalanches.skiCut(run)).toBeNull();
    expect(run.load).toBe(0);
    expect(game.avalanches.danger(run)).toBe(0);
    expect(game.avalanches.today).toBe(0);
  });

  it('with no ski patrol leaves them open, says so, and lets a skier set one off', () => {
    const game = demo();
    game.setStaff('patrol', 0);
    until(game, 10.5);
    const told: { text: string; kind: string }[] = [];
    game.on('toast', (text: string, kind: string) => told.push({ text, kind }));
    game.avalanches.snow(30, 0);
    const runs = steep(game);
    expect(told.some((t) => /no ski patrol/.test(t.text) && t.kind === 'bad')).toBe(true);
    for (const r of runs) {
      expect(game.avalanches.closedForControl(r)).toBe(false);
      expect(r.closed).toBe('');
      expect(game.issues.some((i) => i.kind === 'run' && i.id === r.id && /loaded with new snow/.test(i.text))).toBe(true);
    }
    // The player can still rope one off, which takes it out of harm's way and off the list.
    const roped = runs[runs.length - 1];
    game.setRunShut(roped.id, true);
    expect(game.issues.some((i) => i.id === roped.id && /loaded with new snow/.test(i.text))).toBe(false);
    rig(game, true);
    for (let i = 0; i < 30000 && !game.avalanches.today; i++) game.tick(0.1);
    expect(game.avalanches.today).toBe(1);
    const slide = game.avalanches.slides[0];
    expect(slide.cause).toBe('skier');
    expect(slide.runId).not.toBe(roped.id);
    const run = game.runById(slide.runId)!;
    expect(runs.includes(run)).toBe(true);
    expect(told.some((t) => new RegExp(`Avalanche on ${run.name}`).test(t.text) && t.kind === 'bad')).toBe(true);
    // It let go above whoever set it off, and takes them with it.
    for (let i = 0; i < 400 && !slide.done; i++) game.tick(0.1);
    expect(slide.done).toBe(true);
    expect(slide.buried).toBeGreaterThanOrEqual(1);
    expect(game.ledger.fines).toBeLessThanOrEqual(-FINE_BURIED);
    // That run has nothing left to come down, so its warning goes; the others keep theirs.
    game.tick(0.1);
    expect(game.issues.some((i) => i.id === run.id && /loaded with new snow/.test(i.text))).toBe(false);
  }, 60000);
});
