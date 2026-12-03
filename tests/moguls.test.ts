import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { MOGUL_ACROSS, MogulField, mogulProfile, mogulSpacing } from '../src/sim/moguls';
import { mogulSpots } from '../src/sim/runs';
import { St } from '../src/sim/skiers';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 400000) game.tick(0.1);
};

const flatRun = (slope = 20) => ({ length: 300, width: 30, slopeAt: () => slope });

describe('moguls', () => {
  it('have a long gentle uphill face and a short steep downhill one', () => {
    // +a is downhill. Find the top: everywhere within 5% of the highest point.
    let first = 2, last = -2;
    for (let a = -1; a <= 1; a += 0.005) {
      if (mogulProfile(a, 0) >= 0.95) {
        first = Math.min(first, a);
        last = Math.max(last, a);
      }
    }
    // The top sits past the middle; the uphill face climbs to it over a long way, and the
    // downhill face drops from it to the trough in a much shorter, steeper one.
    expect((first + last) / 2).toBeGreaterThan(0.1);
    const uphillFace = first + 1, downhillFace = 1 - last;
    expect(downhillFace).toBeLessThan(uphillFace * 0.7);
    // Nothing outside the footprint.
    expect(mogulProfile(1, 0)).toBe(0);
    expect(mogulProfile(0, 1)).toBe(0);
  });

  it('are spaced by how fast skiers go and laid out in a checkerboard', () => {
    expect(mogulSpacing(30)).toBeGreaterThan(mogulSpacing(10));
    // About 6 to 7.5 m apart (one world unit is two metres), as measured on real fields.
    expect(mogulSpacing(20) * 2).toBeGreaterThan(5.5);
    expect(mogulSpacing(20) * 2).toBeLessThan(8);
    const f = new MogulField(flatRun(), 1);
    expect(f.rows).toBeGreaterThan(50);
    expect(f.offOf(1, 0) - f.offOf(0, 0)).toBeCloseTo(MOGUL_ACROSS / 2);
    // The gaps in one row are where the bumps are in the next, so the trough line weaves
    // between bumps and the tops line rides over them.
    f.settle(10);
    let trough = 0, tops = 0, n = 0;
    for (let s = 20; s < 280; s += 0.25) {
      trough += f.heightAt(s, f.lineAt(s, 3, false));
      tops += f.heightAt(s, f.lineAt(s, 3, true));
      n++;
    }
    expect(tops / n).toBeGreaterThan((trough / n) * 1.5);
  });

  it('grow from random piles into a field where skiers turn, then creep uphill', () => {
    const f = new MogulField(flatRun(), 2);
    // Early on, each site's luck decides where snow piles up.
    for (let k = 0; k < 400; k++) f.deposit(100 + (k % 20), ((k * 7) % 15) - 7, 0.05);
    const young = Array.from(f.h).filter((v) => v > 0);
    expect(Math.max(...young)).toBeGreaterThan(Math.min(...young) * 1.5);
    // Skiing the whole run builds a field whose height follows how skied-off it is.
    for (let k = 0; k < 20000; k++) f.deposit((k * 13.7) % 300, ((k * 3.3) % 20) - 10, 0.004);
    expect(f.mean).toBeGreaterThan(0.25);
    expect(f.mean).toBeLessThan(1);
    expect(f.drift).toBeGreaterThan(0);
    // Steeper ground builds bumps faster than a gentle one.
    const gentle = new MogulField(flatRun(6), 2), steep = new MogulField(flatRun(30), 2);
    for (let k = 0; k < 4000; k++) {
      gentle.deposit((k * 13.7) % 300, ((k * 3.3) % 20) - 10, 0.004);
      steep.deposit((k * 13.7) % 300, ((k * 3.3) % 20) - 10, 0.004);
    }
    expect(steep.mean).toBeGreaterThan(gentle.mean * 1.5);
  });

  it('build up on a busy ungroomed run and are flattened by the snowcats overnight', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const runs = game.runs.filter((r) => r.groom && !r.needsWinch);
    for (const r of runs) expect(r.bumpiness).toBe(0);
    for (const r of game.runs) r.groom = false;
    until(game, 16);
    const busy = [...game.runs].sort((a, b) => a.condition - b.condition)[0];
    expect(busy.bumpiness).toBeGreaterThan(0.15);
    expect(mogulSpots(busy).length).toBeGreaterThan(50);
    // Guests riding the bumps stay on the snow surface (no NaNs, never below the piste).
    for (const sk of game.skiers.pool) {
      if (!sk.alive || sk.state !== St.Ski) continue;
      expect(Number.isFinite(sk.x + sk.y + sk.z)).toBe(true);
      expect(sk.y).toBeGreaterThanOrEqual(game.terrain.heightAt(sk.x, sk.z) - 0.01);
    }
    busy.groom = true;
    until(game, 7.5, 2);
    expect(busy.bumpiness).toBeLessThan(0.02);
    expect(busy.moguls.drift).toBe(0);
  }, 30000);

  it('slow beginners far more than experts, who come looking for them', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const run = game.runs.find((r) => r.difficulty === 2) ?? game.runs[0];
    const speeds = (bumpy: boolean) => {
      run.moguls.clear();
      if (bumpy) run.moguls.settle(5);
      const out: number[] = [];
      for (const skill of [0, 3]) {
        const sk = game.skiers.pool[0];
        Object.assign(sk, { alive: true, state: St.Ski, runId: run.id, s: 40, v: 0, skill, targetS: run.length, energy: 100, air: -1 });
        let dist = 0;
        for (let i = 0; i < 40; i++) {
          const before = sk.s;
          (game.skiers as unknown as { updateSki(sk: unknown, dt: number): void }).updateSki(sk, 0.1);
          if (sk.state !== St.Ski) break;
          dist += sk.s - before;
        }
        out.push(dist);
        sk.alive = false;
      }
      return out;
    };
    const [beginnerSmooth, expertSmooth] = speeds(false);
    const [beginnerBumps, expertBumps] = speeds(true);
    expect(beginnerBumps / beginnerSmooth).toBeLessThan(0.7);
    expect(expertBumps / expertSmooth).toBeGreaterThan(0.85);
  });

  it('are flattened on any run a snowcat drives over while grooming another', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    // Two runs that share snow: somewhere along A, B's piste is underneath.
    let pair: [import('../src/sim/runs').Run, import('../src/sim/runs').Run] | null = null;
    for (const a of game.runs) {
      for (const b of game.runs) {
        if (a === b || a.needsWinch || pair) continue;
        const p = a.plan;
        for (let i = 0; i < p.n && !pair; i += 3) if (b.nearest(p.x[i], p.z[i]).dist < b.width * 0.25) pair = [a, b];
      }
    }
    expect(pair).not.toBeNull();
    const [a, b] = pair!;
    for (const r of game.runs) r.groom = r === a;
    until(game, 17);
    a.condition = 40;
    b.condition = 10;
    b.moguls.settle(10);
    // Which of B's bumps lie under A's piste, and which are well clear of it.
    const f = b.moguls, under: number[] = [], clear: number[] = [];
    const sample = { x: 0, z: 0, tx: 0, tz: 1, slope: 0 };
    for (let r = 0; r < f.rows; r++) {
      for (let c = 0; c < f.cols; c++) {
        const i = r * f.cols + c;
        if (!f.valid[i]) continue;
        b.at(f.sOf(r), sample);
        const off = f.offOf(r, c);
        const x = sample.x - sample.tz * off, z = sample.z + sample.tx * off;
        const near = a.nearest(x, z);
        // Under A means beside its centreline, not off either end where no cat drives.
        const inside = near.s > 6 && near.s < a.length - 6;
        if (inside && near.dist < a.width * 0.5 - 3) under.push(i);
        else if (near.dist > a.width * 0.5 + 15) clear.push(i);
      }
    }
    expect(under.length).toBeGreaterThan(3);
    expect(clear.length).toBeGreaterThan(20);
    until(game, 7.5, 2);
    expect(a.groomed).toBe(a.groomLanes);
    const flat = under.filter((i) => f.h[i] === 0).length;
    expect(flat / under.length).toBeGreaterThan(0.8);
    expect(clear.every((i) => f.h[i] > 0)).toBe(true);
  });

  it('keep their migration in a save, and regrow to the run condition on load', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const run = game.runs[0];
    run.condition = 30;
    run.moguls.settle(30);
    run.moguls.drift = 0.4;
    const loaded = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    const again = loaded.runById(run.id)!;
    expect(again.moguls.drift).toBeCloseTo(0.4, 2);
    expect(again.bumpiness).toBeGreaterThan(0.3);
  });
});
