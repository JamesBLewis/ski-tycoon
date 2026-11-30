import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';

describe('rocks', () => {
  it('scatters crags on the steep ground, the same every time for a seed', () => {
    const a = new Game(DEMO_SEED).forest.rocks, b = new Game(DEMO_SEED).forest.rocks;
    expect(a.count).toBeGreaterThan(500);
    expect(Array.from(b.x)).toEqual(Array.from(a.x));
    const t = new Game(DEMO_SEED).terrain;
    let steep = 0;
    for (let i = 0; i < a.count; i++) if (t.slopeAt(a.x[i], a.z[i]) > 24) steep++;
    // Most of them break out of the steep faces rather than lying about on the flats.
    expect(steep / a.count).toBeGreaterThan(0.5);
  });

  it('clears them off anything that gets built', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const r = game.forest.rocks;
    for (let i = 0; i < r.count; i++) {
      if (!r.alive[i]) continue;
      for (const run of game.runs) expect(run.nearest(r.x[i], r.z[i]).dist).toBeGreaterThan(run.width * 0.5);
      for (const b of game.buildings) expect(Math.hypot(b.x - r.x[i], b.z - r.z[i])).toBeGreaterThan(b.type.radius);
    }
  });

  it('sits them back on the ground after the terrain is reshaped', () => {
    const game = new Game(DEMO_SEED);
    const r = game.forest.rocks;
    let i = 0;
    while (Math.abs(r.x[i]) > 300 || Math.abs(r.z[i]) > 300) i++;
    const before = r.y[i];
    expect(game.sculpt(r.x[i], r.z[i], 'raise').ok).toBe(true);
    expect(r.y[i]).not.toBe(before);
    expect(r.y[i]).toBeLessThanOrEqual(game.terrain.heightAt(r.x[i], r.z[i]));
  });
});
