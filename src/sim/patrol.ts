import type { Game } from './game';
import { newRunSample } from './runs';
import { St, type Skier } from './skiers';

interface Rescue {
  skierId: number;
  runId: number;
  /** Where on the run the casualty is lying. */
  at: number;
  /** Seconds the casualty has been waiting for help. */
  waited: number;
  /** The patroller on this job, once one is free. */
  pat: { s: number; phase: 'descend' | 'load' | 'tow'; timer: number } | null;
}

export interface PatrolSprite {
  x: number;
  y: number;
  z: number;
  heading: number;
  towing: boolean;
}

/** How long an injured guest lies there before giving up on being rescued. */
const GIVE_UP_AFTER = 55;
const tmp = newRunSample();

/**
 * Ski patrol. When a guest is hurt, a free patroller skis down from the top of that run,
 * loads them onto a sled and tows them to the bottom. With nobody on staff, the guest waits,
 * then limps away furious, and the resort's reputation takes the hit.
 */
export class Patrol {
  jobs: Rescue[] = [];
  rescuedToday = 0;
  abandonedToday = 0;

  constructor(private game: Game) {}

  /** A guest has been injured on a run. (`_cause` is for the books; the rescue is the same.) */
  report(sk: Skier, runId: number, _cause?: string) {
    this.jobs.push({ skierId: sk.id, runId, at: sk.s, waited: 0, pat: null });
  }

  get busy(): number {
    return this.jobs.filter((j) => j.pat).length;
  }

  update(dt: number) {
    const game = this.game, skiers = game.skiers;
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      const job = this.jobs[i];
      const sk = skiers.get(job.skierId);
      const run = game.runById(job.runId);
      if (!sk.alive || sk.state !== St.Hurt) {
        this.jobs.splice(i, 1);
        continue;
      }
      if (!run) {
        skiers.limpAway(sk, null);
        this.jobs.splice(i, 1);
        continue;
      }
      if (!job.pat) {
        job.waited += dt;
        if (this.busy < game.staff.patrol) job.pat = { s: Math.max(0, job.at - 420), phase: 'descend', timer: 0 };
        else if (job.waited > GIVE_UP_AFTER) {
          this.abandonedToday++;
          skiers.limpAway(sk, run);
          this.jobs.splice(i, 1);
        }
        continue;
      }
      const pat = job.pat;
      if (pat.phase === 'descend') {
        job.waited += dt;
        pat.s += 26 * dt;
        if (pat.s >= job.at - 2.5) {
          pat.s = job.at - 2.5;
          pat.phase = 'load';
          pat.timer = 2.6;
        }
      } else if (pat.phase === 'load') {
        pat.timer -= dt;
        if (pat.timer <= 0) pat.phase = 'tow';
      } else {
        pat.s += 15 * dt;
        // The casualty rides the sled just behind the patroller.
        const s = Math.max(0, pat.s - 3.2);
        run.at(s, tmp);
        sk.x = tmp.x;
        sk.z = tmp.z;
        sk.y = game.terrain.heightAt(sk.x, sk.z) + 0.5;
        sk.heading = Math.atan2(tmp.tx, tmp.tz);
        sk.s = s;
        if (pat.s >= run.length) {
          this.rescuedToday++;
          skiers.rescued(sk, run, job.waited);
          this.jobs.splice(i, 1);
        }
      }
    }
  }

  /** Where to draw each working patroller. */
  sprites(out: PatrolSprite[]): PatrolSprite[] {
    out.length = 0;
    for (const job of this.jobs) {
      if (!job.pat) continue;
      const run = this.game.runById(job.runId);
      if (!run) continue;
      run.at(Math.min(job.pat.s, run.length), tmp);
      out.push({
        x: tmp.x, z: tmp.z, y: this.game.terrain.heightAt(tmp.x, tmp.z),
        heading: Math.atan2(tmp.tx, tmp.tz), towing: job.pat.phase === 'tow',
      });
    }
    return out;
  }
}
