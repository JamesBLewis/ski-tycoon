import { VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';

/** A ticket window and the queue in front of it. */
export interface Desk {
  /** Kiosk building id, or -1 for the ticket office in the village welcome centre. */
  id: number;
  name: string;
  x: number;
  z: number;
  /** Direction the queue stretches away from the window. */
  qx: number;
  qz: number;
  queue: number[];
  timer: number;
  staffed: boolean;
  soldToday: number;
  /** Sellers working at once. */
  windows: number;
}

/**
 * Seconds one seller takes over one guest. Slow enough that a busload at two windows is a real
 * queue: that is what a second kiosk, or a bigger base lodge, is for.
 */
export const SERVICE = 1.5;
const COLS = 4;

/** Where the village ticket office hands out passes: the south wall of the welcome centre, facing the bus stop. */
export const VILLAGE_DESK = { x: VILLAGE.x + 23, z: VILLAGE.z + 60 };

/**
 * Lift tickets. Every guest has to buy one at a ticket window before they can ride anything,
 * so one small office at the bottom of a big resort means a long, grumpy line each morning.
 */
export class Tickets {
  desks: Desk[] = [];
  /** Smoothed queueing time in seconds across all desks. */
  waitAvg = 0;

  constructor(private game: Game) {
    this.sync();
  }

  /** Rebuild the list of desks from what is standing, keeping the queues at ones that are still there. */
  sync() {
    const old = new Map(this.desks.map((d) => [d.id, d]));
    const make = (id: number, name: string, x: number, z: number, qx: number, qz: number, windows: number): Desk => {
      const d = old.get(id) ?? { id, name, x, z, qx, qz, queue: [], timer: 0, staffed: false, soldToday: 0, windows };
      old.delete(id);
      Object.assign(d, { name, x, z, qx, qz, windows });
      return d;
    };
    const desks: Desk[] = [];
    for (const b of this.game.buildings) {
      if (!b.type.tickets || !b.open) continue;
      // The base lodge sells from its south wall, facing the bus stop; a kiosk from its front.
      if (b.type.fixed) desks.push(make(b.id, `${b.name} ticket windows`, VILLAGE_DESK.x, VILLAGE_DESK.z, 0, 1, b.windows));
      else {
        const fx = Math.sin(b.rot), fz = Math.cos(b.rot);
        desks.push(make(b.id, b.name, b.x + fx * b.type.radius * 0.6, b.z + fz * b.type.radius * 0.6, fx, fz, b.windows));
      }
    }
    this.desks = desks;
    for (const d of desks) d.staffed = this.game.crew.isStaffed('desk', d.id);
    // Anyone left queueing at a desk that has gone finds another.
    for (const gone of old.values()) for (const id of gone.queue) this.game.skiers.buyTicket(this.game.skiers.get(id));
  }

  /** The best desk for someone standing at (x, z): near, open, and not swamped. */
  pick(x: number, z: number): Desk | null {
    let best: Desk | null = null, bc = Infinity;
    for (const d of this.desks) {
      // A place in the queue is worth the ground a guest covers in the time it takes to serve it.
      const cost = Math.hypot(d.x - x, d.z - z) + (d.queue.length * SERVICE * 5.5) / d.windows + (d.staffed ? 0 : 500);
      if (cost < bc) {
        bc = cost;
        best = d;
      }
    }
    return best;
  }

  desk(id: number): Desk | undefined {
    return this.desks.find((d) => d.id === id);
  }

  /** Where the i-th person in line stands. */
  slot(d: Desk, i: number, out: Vec2): Vec2 {
    const row = Math.floor(i / COLS), col = (i % COLS) - (COLS - 1) / 2;
    out.x = d.x + d.qx * (2.2 + row * 1.6) - d.qz * col * 1.5;
    out.z = d.z + d.qz * (2.2 + row * 1.6) + d.qx * col * 1.5;
    return out;
  }

  get queued(): number {
    return this.desks.reduce((n, d) => n + d.queue.length, 0);
  }

  newDay() {
    for (const d of this.desks) d.soldToday = 0;
  }

  update(dt: number) {
    const skiers = this.game.skiers;
    for (const d of this.desks) {
      d.staffed = this.game.crew.isStaffed('desk', d.id);
      if (!d.staffed) continue;
      d.timer = Math.min(d.timer + dt * d.windows, SERVICE * d.windows);
      while (d.timer >= SERVICE && d.queue.length) {
        // Only people who have actually reached the front get served.
        const sk = skiers.get(d.queue[0]);
        if (!skiers.atDesk(sk)) break;
        d.timer -= SERVICE;
        d.queue.shift();
        d.soldToday++;
        this.waitAvg += (sk.waited - this.waitAvg) * 0.06;
        skiers.sellTicket(sk);
      }
      if (!d.queue.length) this.waitAvg *= 1 - Math.min(1, dt * 0.02);
    }
  }
}
