import { describe, expect, it } from 'vitest';
import { DIFF_NAMES } from '../src/config';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';

describe('demo resort', () => {
  it('builds a connected resort and survives two busy days', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    for (const l of game.lifts) console.log('lift', l.name, l.type.key, 'len', l.L.toFixed(0), 'rise', l.plan.rise.toFixed(0), 'towers', l.plan.supports.length - 2, 'cap/hr', l.capacityPerHour);
    for (const r of game.runs) console.log('run', r.name, DIFF_NAMES[r.difficulty], 'len', r.length.toFixed(0), 'drop', r.plan.drop.toFixed(0), 'avg', r.plan.avgSlope.toFixed(1), 'max', r.plan.maxSlope.toFixed(1));
    console.log('buildings', game.buildings.map((b) => b.name), 'issues', game.issues, 'fair', game.fairPrice);
    expect(game.lifts.length).toBe(4);
    expect(game.runs.length).toBeGreaterThanOrEqual(8);
    expect(game.issues).toEqual([]);
    // Lifts start turning at 8:00; before that nobody can ski anything.
    while (game.hour < 8.1) game.tick(0.1);
    expect(game.skiers.viableSkills()).toEqual([true, true, true, true]);
    let peak = 0;
    for (let i = 0; i < 20000 && game.day < 3; i++) {
      game.tick(0.1);
      peak = Math.max(peak, game.skiers.count);
      if (i % 600 === 0 && game.isOpen) console.log(`h=${game.hour.toFixed(1)} guests=${game.skiers.count}/${game.targetGuests} rating=${game.rating.toFixed(0)} money=${Math.round(game.money)} queues=${game.lifts.map((l) => l.queue.length)}`);
    }
    console.log('history', JSON.stringify(game.history), 'peak', peak);
    console.log([...game.thoughts.values()].sort((a, b) => b.count - a.count).slice(0, 10));
    expect(peak).toBeGreaterThan(60);
  }, 60000);
});
