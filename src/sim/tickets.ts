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
  /** Everyone here for a ticket, in order of arrival: the ones at the windows and the line behind them. */
  queue: number[];
  /** Who is at each window (a guest id, or -1 while it is free) and how long their sale has taken so far. */
  serving: number[];
  progress: number[];
  staffed: boolean;
  /** How many guests have ever joined this line: each takes the next file across, in turn. */
  joined: number;
  soldToday: number;
  /** Sellers working at once. */
  windows: number;
}

/**
 * Seconds one seller takes over one guest, once that guest is standing at the window (about four
 * minutes on the game's clock: a pass to print, a card to tap, a question about the weather).
 * A busload at two windows is a long queue: that is what a second kiosk, or a bigger base lodge, is for.
 */
export const SERVICE = 2;
/**
 * The shape of the line, shared with the model that ropes it off: people across the line and how far
 * apart they stand, how far apart the sellers are, how far out from the wall a guest at a window
 * stands, and how far back the line forms.
 */
export const TICKET_COLS = 4;
export const TICKET_COL_GAP = 1.5;
export const TICKET_ROW_GAP = 1.6;
export const WINDOW_GAP = 1.9;
export const WINDOW_STAND = 1.3;
export const LINE_BACK = 4;
const COLS = TICKET_COLS;
/** Roughly how long it takes to step up from the head of the line to a window. */
const WALK_UP = 0.6;

/**
 * Where the base lodge hands out passes: the middle of its row of windows on the south wall, facing
 * the bus stop (far enough along the wall that six windows fit on it).
 */
export const VILLAGE_DESK = { x: VILLAGE.x + 29, z: VILLAGE.z + 60 };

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
      const d: Desk = old.get(id) ?? { id, name, x, z, qx, qz, queue: [], serving: [], progress: [], staffed: false, joined: 0, soldToday: 0, windows };
      old.delete(id);
      Object.assign(d, { name, x, z, qx, qz, windows });
      // A window for every seller (the lodge may just have been extended).
      d.serving.length = d.progress.length = windows;
      for (let w = 0; w < windows; w++) {
        d.serving[w] ??= -1;
        d.progress[w] ??= 0;
      }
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
      const cost = Math.hypot(d.x - x, d.z - z) + (d.queue.length * (SERVICE + WALK_UP) * 5.5) / d.windows + (d.staffed ? 0 : 500);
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

  /** Where a guest stands: at their window if they have been called to one, otherwise in the line behind. */
  slot(d: Desk, id: number, out: Vec2): Vec2 {
    const w = d.serving.indexOf(id);
    if (w >= 0) {
      const col = w - (d.windows - 1) / 2;
      out.x = d.x + d.qx * WINDOW_STAND - d.qz * col * WINDOW_GAP;
      out.z = d.z + d.qz * WINDOW_STAND + d.qx * col * WINDOW_GAP;
      return out;
    }
    // Their place in their own file: behind everyone ahead of them in it who is still waiting.
    const file = this.game.skiers.get(id).file;
    return this.lineSlot(d, this.fileLength(d, file, id), file, out);
  }

  /**
   * How many people are waiting in one file of the line (ahead of guest `before`, if given). The
   * line is four files side by side: a guest joins the next one across and stays in it, stepping
   * forward as the people in front are called to a window, so nobody shuffles sideways.
   */
  fileLength(d: Desk, file: number, before = -1): number {
    const skiers = this.game.skiers;
    let n = 0;
    for (const q of d.queue) {
      if (q === before) break;
      if (!d.serving.includes(q) && skiers.get(q).file === file) n++;
    }
    return n;
  }

  /** Where the next guest to join this line will stand, and (returned) which file that is. */
  joinSlot(d: Desk, out: Vec2): number {
    const file = d.joined % COLS;
    this.lineSlot(d, this.fileLength(d, file), file, out);
    return file;
  }

  /** A place in the line behind the windows: `row` back, in file `file` (0 to TICKET_COLS - 1). */
  lineSlot(d: Desk, row: number, file: number, out: Vec2): Vec2 {
    const col = file - (COLS - 1) / 2;
    out.x = d.x + d.qx * (LINE_BACK + row * TICKET_ROW_GAP) - d.qz * col * TICKET_COL_GAP;
    out.z = d.z + d.qz * (LINE_BACK + row * TICKET_ROW_GAP) + d.qx * col * TICKET_COL_GAP;
    return out;
  }

  /** People waiting behind the windows at this desk. */
  waiting(d: Desk): number {
    let n = 0;
    for (const q of d.queue) if (!d.serving.includes(q)) n++;
    return n;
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
      for (let w = 0; w < d.windows; w++) {
        // Whoever was at this window has gone (served, or given up): it is free again.
        if (d.serving[w] >= 0 && !d.queue.includes(d.serving[w])) d.serving[w] = -1;
        if (d.serving[w] < 0) {
          // "Next, please."
          const next = d.queue.find((q) => !d.serving.includes(q));
          if (next === undefined) continue;
          d.serving[w] = next;
          d.progress[w] = 0;
        }
        // The sale starts when they are standing at the window, and takes as long as it takes.
        const sk = skiers.get(d.serving[w]);
        if (!skiers.atDesk(sk)) continue;
        d.progress[w] += dt;
        if (d.progress[w] < SERVICE) continue;
        d.queue.splice(d.queue.indexOf(sk.id), 1);
        d.serving[w] = -1;
        d.soldToday++;
        this.waitAvg += (sk.waited - this.waitAvg) * 0.06;
        skiers.sellTicket(sk);
      }
      if (!d.queue.length) this.waitAvg *= 1 - Math.min(1, dt * 0.02);
    }
  }
}
