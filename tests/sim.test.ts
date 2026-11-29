import { describe, expect, it } from 'vitest';
import { Game } from '../src/sim/game';
import { LIFT_TYPES, planLift } from '../src/sim/lifts';
import { planRun } from '../src/sim/runs';
import { sweep } from '../src/sim/demo';
import { St } from '../src/sim/skiers';

function bestTop(game: Game, base: { x: number; z: number }, type: string, dist: number) {
  let best = null as null | { x: number; z: number }, bh = -Infinity;
  for (let a = -1.2; a <= 1.2; a += 0.1) {
    const p = { x: base.x + Math.sin(a) * dist, z: base.z - Math.cos(a) * dist };
    const plan = planLift(LIFT_TYPES[type], base, p, game.terrain);
    const h = game.terrain.heightAt(p.x, p.z);
    if (plan.valid && h > bh) {
      bh = h;
      best = p;
    }
  }
  return best!;
}

describe('simulation', () => {
  it('runs a day with a lift and a run', () => {
    const game = new Game(7);
    const base = { x: -30, z: 345 };
    const top = bestTop(game, base, 'double', 300);
    expect(top).toBeTruthy();
    const lift = game.addLift('double', base, top);
    expect(lift.ok).toBe(true);
    const exit = { x: 0, z: 0 };
    lift.item!.exitPoint(exit);
    const pts = sweep([exit, { x: 10, z: 370 }], 12, 2);
    const plan = planRun(pts, 26, game.terrain);
    console.log('run', plan.valid, plan.reason, 'len', plan.length.toFixed(0), 'drop', plan.drop.toFixed(0), 'diff', plan.difficulty, 'avg', plan.avgSlope.toFixed(1), 'max', plan.maxSlope.toFixed(1));
    const run = game.addRun(pts, 26);
    expect(run.ok).toBe(true);
    expect(game.issues).toEqual([]);

    let maxGuests = 0, maxQueue = 0;
    const states = new Map<number, number>();
    for (let i = 0; i < 10 * 60 * 10 && game.day === 1; i++) {
      game.tick(0.1);
      maxGuests = Math.max(maxGuests, game.skiers.count);
      maxQueue = Math.max(maxQueue, lift.item!.queue.length);
      if (i % 900 === 0) {
        states.clear();
        for (const s of game.skiers.pool) if (s.alive) states.set(s.state, (states.get(s.state) ?? 0) + 1);
        console.log(`t=${(i / 10).toFixed(0)}s hour=${game.hour.toFixed(1)} guests=${game.skiers.count} target=${game.targetGuests} money=${Math.round(game.money)} rating=${game.rating.toFixed(0)} queue=${lift.item!.queue.length} states=${JSON.stringify([...states])}`);
      }
    }
    console.log('maxGuests', maxGuests, 'maxQueue', maxQueue, 'visits', run.item!.visitsTotal, 'riders', lift.item!.ridersTotal, 'history', JSON.stringify(game.history));
    console.log([...game.thoughts.values()].sort((a, b) => b.count - a.count).slice(0, 8));
    expect(maxGuests).toBeGreaterThan(10);
    expect(run.item!.visitsTotal).toBeGreaterThan(20);
    expect(game.skiers.pool.filter((s) => s.alive && s.state === St.Ski).length).toBe(0);
  });

  it('round-trips a save', () => {
    const game = new Game(7);
    const base = { x: -30, z: 345 };
    const top = bestTop(game, base, 'double', 300);
    game.addLift('double', base, top);
    const save = JSON.parse(JSON.stringify(game.toSave()));
    const loaded = Game.fromSave(save);
    expect(loaded.lifts.length).toBe(1);
    expect(loaded.lifts[0].name).toBe(game.lifts[0].name);
    expect(loaded.money).toBe(Math.round(game.money));
  });
});

describe('network', () => {
  it('joins runs that cross mid-way', () => {
    const game = new Game(7);
    // Two long diagonal runs that cross on the open slope above the village.
    const a = game.addRun([{ x: -150, z: 120 }, { x: 60, z: 330 }], 26, { free: true });
    const b = game.addRun([{ x: 110, z: 120 }, { x: -100, z: 330 }], 26, { free: true });
    expect(a.ok && b.ok).toBe(true);
    const nodesA = game.graph.nodesOfRun(a.item!.id)!;
    const nodesB = game.graph.nodesOfRun(b.item!.id)!;
    expect(nodesA.length).toBe(3);
    expect(nodesB.length).toBe(3);
    expect(nodesA[1].out.some((e) => e.kind === 'walk' && e.to === nodesB[1].id)).toBe(true);
    expect(nodesB[1].out.some((e) => e.kind === 'walk' && e.to === nodesA[1].id)).toBe(true);
  });

  it('makes playable mountains from other seeds', () => {
    for (const seed of [1, 2, 3, 99, 4242, 77777]) {
      const game = new Game(seed);
      expect(game.terrain.slopeAt(0, 430)).toBeLessThan(5);
      expect(game.forest.count).toBeGreaterThan(1500);
      // A gentle lift line exists somewhere near the village.
      let found = false;
      for (let a = -1.4; a <= 1.4 && !found; a += 0.2) {
        const top = { x: Math.sin(a) * 260, z: 430 - 80 - Math.cos(a) * 260 };
        found = planLift(LIFT_TYPES.double, { x: Math.sin(a) * 80, z: 430 - Math.cos(a) * 80 }, top, game.terrain).valid;
      }
      expect(found).toBe(true);
    }
  });
});
