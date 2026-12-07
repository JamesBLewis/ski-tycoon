import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED, sweep } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { planRun, runCost, RUN_KINDS, WINCH_ABOVE } from '../src/sim/runs';
import { St } from '../src/sim/skiers';

/** A fresh demo resort with its glade and cat track. */
function demo() {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  const glade = game.runs.find((r) => r.kind === 'glade')!;
  const track = game.runs.find((r) => r.kind === 'track')!;
  return { game, glade, track };
}

describe('run kinds', () => {
  it('lays out a glade and a cat track in the demo', () => {
    const { glade, track } = demo();
    expect(glade).toBeTruthy();
    expect(track).toBeTruthy();
    expect(track.difficulty).toBe(0);
    expect(track.width).toBeLessThanOrEqual(RUN_KINDS.track.maxWidth);
    // Thinned, not cleared: there are still trees to ski between.
    expect(glade.trees.length).toBeGreaterThan(15);
  });

  it('grades a glade one harder than the same line as a piste, and prices it lower', () => {
    const { game, glade } = demo();
    const piste = planRun(glade.pts, glade.width, game.terrain, 'piste');
    expect(piste.valid).toBe(true);
    expect(glade.difficulty).toBe(Math.min(3, piste.difficulty + 1));
    expect(runCost(glade.plan, glade.width, 'glade')).toBeLessThan(runCost(piste, glade.width, 'piste') * 0.5);
  });

  it('only lets a cat track run across the slope, never down the fall line', () => {
    const game = new Game(DEMO_SEED);
    // Straight down the face from the top of the mountain.
    const down = sweep([{ x: 0, z: -300 }, { x: 0, z: 100 }], 0, 1);
    const steep = planRun(down, 10, game.terrain, 'track');
    expect(steep.valid).toBe(false);
    expect(steep.reason).toMatch(/Too steep for a cat track/);
    // Too wide to be a cat track.
    expect(game.addRun(down, 30, { free: true, kind: 'track' }).ok).toBe(false);
  });

  it('lets the snowcats groom a cat track however steep one step of it is', () => {
    const game = new Game(DEMO_SEED);
    game.money = 1e6;
    // Mostly gentle, so it passes as a cat track, with one step far steeper than a cat can hold on a piste.
    const line = [{ x: -160, z: -380 }, { x: -40, z: -360 }];
    const plan = planRun(line, 10, game.terrain, 'track');
    expect(plan.valid).toBe(true);
    expect(plan.maxSlope).toBeGreaterThan(WINCH_ABOVE);
    const track = game.addRun(line, 10, { kind: 'track' }).item!;
    // No winch anchor is on offer for a cat track, so it must not need one.
    expect(track.needsWinch).toBe(false);
    expect(track.groom).toBe(true);
    track.condition = 40;
    expect(game.groomList()).toContain(track);
    expect(game.groomingLoad().tooSteep).toBe(0);
    expect(game.groomers.startNight().tooSteep).not.toContain(track);
    // The same line cut as a piste does need one.
    const piste = game.addRun(line.map((p) => ({ x: p.x, z: p.z + 40 })), 24, { kind: 'piste' });
    if (piste.ok && piste.item!.plan.maxSlope > WINCH_ABOVE) expect(piste.item!.needsWinch).toBe(true);
    // A save from when such a track was switched off for want of a winch gets its grooming back;
    // a gentle one the player chose to leave alone stays as it was.
    track.groom = false;
    const save = JSON.parse(JSON.stringify(game.toSave()));
    expect(Game.fromSave(save).runById(track.id)!.groom).toBe(true);
    const { game: resort, track: gentle } = demo();
    expect(gentle.plan.maxSlope).toBeLessThanOrEqual(WINCH_ABOVE);
    resort.setRunGroom(gentle.id, false);
    expect(Game.fromSave(JSON.parse(JSON.stringify(resort.toSave()))).runById(gentle.id)!.groom).toBe(false);
  });

  it('never grooms a glade', () => {
    const { game, glade } = demo();
    expect(glade.groom).toBe(false);
    game.setRunGroom(glade.id, true);
    expect(glade.groom).toBe(false);
    glade.condition = 40;
    expect(game.groomList()).not.toContain(glade);
    expect(game.groomNow(glade.id)).toBe(false);
    expect(glade.parkable).toBe(false);
    expect(glade.needsWinch).toBe(false);
  });

  it('keeps its kind and its trees through a save', () => {
    const { game, glade, track } = demo();
    const loaded = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    const g2 = loaded.runById(glade.id)!;
    expect(g2.kind).toBe('glade');
    expect(loaded.runById(track.id)!.kind).toBe('track');
    // The same trees (a save rounds the control points, so the run's own frame shifts a touch).
    expect(g2.trees.length).toBe(glade.trees.length);
    g2.trees.forEach((t, i) => {
      expect(Math.abs(t.s - glade.trees[i].s)).toBeLessThan(1.5);
      expect(Math.abs(t.off - glade.trees[i].off)).toBeLessThan(1.5);
    });
  });

  it('sends guests weaving round the trees in a glade, not through them', () => {
    const { game, glade } = demo();
    const f = game.forest;
    let samples = 0, closest = Infinity;
    for (let i = 0; i < 40000 && game.hour < 15; i++) {
      game.tick(0.1);
      for (const sk of game.skiers.pool) {
        if (!sk.alive || sk.state !== St.Ski || sk.runId !== glade.id) continue;
        samples++;
        for (let t = 0; t < f.count; t++) {
          if (!f.alive[t]) continue;
          const d = Math.hypot(f.x[t] - sk.x, f.z[t] - sk.z);
          if (d < closest) closest = d;
        }
      }
    }
    expect(samples).toBeGreaterThan(40);
    // Nobody skis through a trunk.
    expect(closest).toBeGreaterThan(1.2);
  });
});
