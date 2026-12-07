import { describe, expect, it } from 'vitest';
import { kickerGeometry } from '../src/render/models';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { KICKER_HALF, KICKER_HEIGHT, KICKER_RUN_IN, kickerProfile } from '../src/sim/runs';
import { St } from '../src/sim/skiers';

describe('a kicker', () => {
  it('curves up to its lip and is nothing either side of the take-off', () => {
    expect(kickerProfile(-KICKER_RUN_IN - 1)).toBe(0);
    expect(kickerProfile(-KICKER_RUN_IN)).toBe(0);
    expect(kickerProfile(0)).toBeCloseTo(KICKER_HEIGHT, 6);
    expect(kickerProfile(0.5)).toBe(0);
    // It only ever climbs, and faster the nearer the lip.
    let last = 0, step = 0;
    for (let d = -KICKER_RUN_IN + 1; d <= 0; d += 1) {
      const h = kickerProfile(d);
      expect(h - last).toBeGreaterThan(step);
      step = h - last;
      last = h;
    }
  });

  it('is modelled as a closed pile of snow with every face looking outwards', () => {
    const pos = kickerGeometry().getAttribute('position');
    expect(pos.count % 3).toBe(0);
    const key = (i: number) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    // Each edge of a closed, consistently wound solid is walked exactly once in each direction.
    const edges = new Map<string, number>();
    let volume = 0, top = -Infinity, lipZ = 0;
    for (let t = 0; t < pos.count; t += 3) {
      for (let k = 0; k < 3; k++) {
        const e = `${key(t + k)}>${key(t + ((k + 1) % 3))}`;
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
      const [a, b, c] = [0, 1, 2].map((k) => [pos.getX(t + k), pos.getY(t + k), pos.getZ(t + k)]);
      // Signed volume under each face: positive in total only when they face away from the inside.
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      for (const p of [a, b, c]) {
        if (p[1] > top) {
          top = p[1];
          lipZ = p[2];
        }
      }
    }
    for (const [e, n] of edges) {
      expect(n).toBe(1);
      const [from, to] = e.split('>');
      expect(edges.get(`${to}>${from}`)).toBe(1);
    }
    expect(volume).toBeGreaterThan(20);
    // The lip is its highest point, at the origin, which is where guests leave it.
    expect(top).toBeCloseTo(KICKER_HEIGHT, 5);
    expect(lipZ).toBeCloseTo(0, 5);
  });

  it('is ridden up by the guests who hit it, who leave the lip at its height', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const run = game.runs.find((r) => r.parkable)!;
    expect(game.setRunUpgrade(run.id, 'park', true)).toBe(true);
    const kickers = run.features.filter((f) => f.kind === 'kicker');
    expect(kickers.length).toBeGreaterThan(0);
    let rode = 0, flew = 0, highest = 0;
    for (let i = 0; i < 80000 && (rode < 20 || flew < 20); i++) {
      game.tick(0.1);
      for (const sk of game.skiers.pool) {
        if (!sk.alive || sk.state !== St.Ski || sk.runId !== run.id) continue;
        const ground = game.terrain.heightAt(sk.x, sk.z);
        if (sk.rise > 0) {
          rode++;
          highest = Math.max(highest, sk.rise);
          // On the ramp, not in the air yet, and standing on it rather than in it.
          expect(sk.air).toBeLessThan(0);
          const f = kickers.find((k) => sk.s - k.s <= 0 && sk.s - k.s > -KICKER_RUN_IN)!;
          expect(f).toBeTruthy();
          expect(Math.abs(sk.off - f.off)).toBeLessThan(KICKER_HALF);
          expect(sk.rise).toBeCloseTo(kickerProfile(sk.s - f.s), 6);
          expect(sk.y).toBeGreaterThanOrEqual(ground + sk.rise - 1e-6);
        } else if (sk.air >= 0 && sk.airKind === 'kicker') {
          flew++;
          // Off the lip at its height, and above the snow until they land.
          if (sk.air < 0.05) expect(sk.y - ground).toBeGreaterThan(KICKER_HEIGHT * 0.9);
          expect(sk.y).toBeGreaterThanOrEqual(ground - 1e-6);
        }
      }
    }
    expect(rode).toBeGreaterThanOrEqual(20);
    expect(flew).toBeGreaterThanOrEqual(20);
    expect(highest).toBeGreaterThan(KICKER_HEIGHT * 0.7);
    // Nobody is left hovering once they are off the run.
    for (const sk of game.skiers.pool) if (sk.alive && sk.state !== St.Ski) expect(sk.air).toBeLessThan(0);
  }, 60000);
});
