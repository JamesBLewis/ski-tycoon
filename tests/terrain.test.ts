import { describe, expect, it } from 'vitest';
import { Terrain } from '../src/world/terrain';
import { slopeClass, VILLAGE } from '../src/config';

describe('terrain', () => {
  const t = new Terrain(7);

  it('is deterministic for a seed', () => {
    const t2 = new Terrain(7);
    expect(t2.heightAt(123, -200)).toBe(t.heightAt(123, -200));
    expect(new Terrain(8).heightAt(123, -200)).not.toBe(t.heightAt(123, -200));
  });

  it('matches its vertices and stays continuous', () => {
    const k = 40 * 97 + 33;
    expect(t.heightAt(t.vx[k], t.vz[k])).toBeCloseTo(t.vy[k], 2);
    let maxJump = 0;
    for (let x = -500; x < 500; x += 1.7) {
      maxJump = Math.max(maxJump, Math.abs(t.heightAt(x, -100) - t.heightAt(x + 1.7, -100)));
    }
    expect(maxJump).toBeLessThan(6);
  });

  it('has a flat village and a mix of slope classes', () => {
    expect(t.slopeAt(VILLAGE.x, VILLAGE.z)).toBeLessThan(4);
    const counts = [0, 0, 0, 0];
    let total = 0;
    for (let x = -560; x <= 560; x += 16) {
      for (let z = -560; z <= 560; z += 16) {
        counts[slopeClass(t.slopeAt(x, z))]++;
        total++;
      }
    }
    const pct = counts.map((c) => Math.round((c / total) * 100));
    console.log('slope mix % (green, blue, black, double):', pct, 'max height', t.maxHeight.toFixed(0));
    for (const p of pct) expect(p).toBeGreaterThan(5);
  });

  it('raycasts onto the surface', () => {
    const out = { x: 0, y: 0, z: 0 };
    const hit = t.raycast(0, 800, 600, 0, -0.8, -0.6, out);
    expect(hit).not.toBeNull();
    expect(Math.abs(out.y - t.heightAt(out.x, out.z))).toBeLessThan(0.01);
  });
});
