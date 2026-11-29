import * as THREE from 'three';
import { clamp } from '../core/rng';
import { VILLAGE } from '../config';
import type { Terrain } from '../world/terrain';

const TAP_SLOP = 9;
const MIN_DIST = 70;

/**
 * Orbit camera for a diorama: drag to pan, right-drag or two-finger twist to rotate,
 * wheel or pinch to zoom. Also turns short presses into "tap" callbacks for the tools.
 */
export class CameraRig {
  target = new THREE.Vector3(VILLAGE.x, 0, VILLAGE.z - 330);
  yaw = 0.3;
  pitch = 0.6;
  dist = 1500;
  private goal = { x: VILLAGE.x, z: VILLAGE.z - 330, yaw: 0.3, pitch: 0.6, dist: 1500 };
  onTap: (x: number, y: number) => void = () => {};
  onHover: (x: number, y: number) => void = () => {};
  /** When set, the camera glides along with this point. */
  follow: { x: number; z: number } | null = null;
  private pointers = new Map<number, { x: number; y: number; sx: number; sy: number; t: number; button: number; moved: boolean }>();
  private pinch = { dist: 0, angle: 0, cy: 0 };
  private keys = new Set<string>();
  private cleanup: (() => void)[] = [];

  constructor(private camera: THREE.PerspectiveCamera, private dom: HTMLElement, private terrain: Terrain) {
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: K | string, fn: (e: any) => void, opts?: AddEventListenerOptions) => {
      el.addEventListener(ev, fn as EventListener, opts);
      this.cleanup.push(() => el.removeEventListener(ev, fn as EventListener, opts));
    };
    on(dom, 'pointerdown', (e: PointerEvent) => this.down(e));
    on(dom, 'pointermove', (e: PointerEvent) => this.move(e));
    on(dom, 'pointerup', (e: PointerEvent) => this.up(e));
    on(dom, 'pointercancel', (e: PointerEvent) => this.pointers.delete(e.pointerId));
    on(dom, 'wheel', (e: WheelEvent) => {
      e.preventDefault();
      this.goal.dist = clamp(this.goal.dist * Math.exp(e.deltaY * 0.0011), MIN_DIST, this.maxDist);
    }, { passive: false });
    on(dom, 'contextmenu', (e: Event) => e.preventDefault());
    on(window, 'keydown', (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
    });
    on(window, 'keyup', (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase()));
    on(window, 'blur', () => this.keys.clear());
    this.target.y = terrain.heightAt(this.target.x, this.target.z);
    this.apply();
  }

  dispose() {
    for (const fn of this.cleanup) fn();
  }

  /** How much further back a tall, narrow screen has to sit to see the same width of mountain. */
  get portrait(): number {
    const aspect = (this.dom.clientWidth || innerWidth) / (this.dom.clientHeight || innerHeight);
    return clamp(1 / (aspect * 1.1), 1, 2.1);
  }
  get maxDist(): number { return 1900 * this.portrait; }

  /** Frame a spot from a given distance, pulling back on portrait screens. */
  frame(x: number, z: number, dist: number, yaw: number, pitch: number) {
    this.setView(x, z, Math.min(this.maxDist, dist * this.portrait), yaw, pitch);
  }

  /** Slow turntable drift, used behind the title card. */
  drift(dyaw: number) {
    this.goal.yaw += dyaw;
  }

  private down(e: PointerEvent) {
    this.dom.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), button: e.button, moved: false });
    if (this.pointers.size === 2) this.startPinch();
  }

  private startPinch() {
    const [a, b] = [...this.pointers.values()];
    this.pinch.dist = Math.hypot(a.x - b.x, a.y - b.y);
    this.pinch.angle = Math.atan2(b.y - a.y, b.x - a.x);
    this.pinch.cy = (a.y + b.y) / 2;
    a.moved = b.moved = true;
  }

  private move(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') this.onHover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.moved && Math.hypot(p.x - p.sx, p.y - p.sy) > TAP_SLOP) p.moved = true;
    if (this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const cy = (a.y + b.y) / 2;
      if (this.pinch.dist > 0) {
        this.goal.dist = clamp((this.goal.dist * this.pinch.dist) / Math.max(20, dist), MIN_DIST, this.maxDist);
        let da = angle - this.pinch.angle;
        if (da > Math.PI) da -= Math.PI * 2;
        if (da < -Math.PI) da += Math.PI * 2;
        this.goal.yaw -= da;
        this.goal.pitch = clamp(this.goal.pitch + (cy - this.pinch.cy) * 0.004, 0.3, 1.35);
      }
      this.pinch.dist = dist;
      this.pinch.angle = angle;
      this.pinch.cy = cy;
      return;
    }
    if (!p.moved) return;
    if (p.button === 0) {
      this.pan(dx, dy);
    } else {
      this.goal.yaw -= dx * 0.006;
      this.goal.pitch = clamp(this.goal.pitch + dy * 0.005, 0.3, 1.35);
    }
    if (e.pointerType === 'mouse') this.onHover(e.clientX, e.clientY);
  }

  private up(e: PointerEvent) {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinch.dist = 0;
    if (p && !p.moved && p.button === 0 && performance.now() - p.t < 600) this.onTap(e.clientX, e.clientY);
  }

  /** Drag the ground under the cursor. */
  private pan(dx: number, dy: number) {
    this.follow = null;
    const h = this.dom.clientHeight || 1;
    const k = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.dist) / h;
    const rx = Math.cos(this.goal.yaw), rz = -Math.sin(this.goal.yaw);
    const fx = -Math.sin(this.goal.yaw), fz = -Math.cos(this.goal.yaw);
    const fScale = k / Math.max(0.35, Math.sin(this.pitch));
    this.goal.x += -dx * k * rx + dy * fScale * fx;
    this.goal.z += -dx * k * rz + dy * fScale * fz;
    this.clampGoal();
  }

  private clampGoal() {
    const m = this.terrain.half - 20;
    this.goal.x = clamp(this.goal.x, -m, m);
    this.goal.z = clamp(this.goal.z, -m, m);
  }

  focusOn(x: number, z: number, dist?: number) {
    this.goal.x = x;
    this.goal.z = z;
    if (dist) this.goal.dist = dist;
    this.clampGoal();
  }

  /** Jump straight to a view (used for the opening shot and for screenshots). */
  setView(x: number, z: number, dist: number, yaw: number, pitch: number) {
    this.goal = { x, z, dist, yaw, pitch };
    this.target.set(x, this.terrain.heightAt(x, z), z);
    this.yaw = yaw;
    this.pitch = pitch;
    this.dist = dist;
    this.apply();
  }

  update(dt: number) {
    const k = this.keys;
    const speed = this.dist * 0.9 * dt;
    let mx = 0, mz = 0;
    if (k.has('w') || k.has('arrowup')) mz -= 1;
    if (k.has('s') || k.has('arrowdown')) mz += 1;
    if (k.has('a') || k.has('arrowleft')) mx -= 1;
    if (k.has('d') || k.has('arrowright')) mx += 1;
    if (mx || mz) {
      this.follow = null;
      const c = Math.cos(this.goal.yaw), s = Math.sin(this.goal.yaw);
      this.goal.x += (mx * c + mz * s) * speed;
      this.goal.z += (-mx * s + mz * c) * speed;
      this.clampGoal();
    }
    if (k.has('q')) this.goal.yaw += dt * 1.4;
    if (k.has('e')) this.goal.yaw -= dt * 1.4;
    if (k.has('=') || k.has('+')) this.goal.dist = clamp(this.goal.dist * (1 - dt * 1.5), MIN_DIST, this.maxDist);
    if (k.has('-')) this.goal.dist = clamp(this.goal.dist * (1 + dt * 1.5), MIN_DIST, this.maxDist);
    if (this.follow) {
      this.goal.x = this.follow.x;
      this.goal.z = this.follow.z;
    }
    const a = 1 - Math.exp(-dt * 12);
    this.target.x += (this.goal.x - this.target.x) * a;
    this.target.z += (this.goal.z - this.target.z) * a;
    this.yaw += (this.goal.yaw - this.yaw) * a;
    this.pitch += (this.goal.pitch - this.pitch) * a;
    this.dist += (this.goal.dist - this.dist) * a;
    const ty = this.terrain.heightAt(this.target.x, this.target.z);
    this.target.y += (ty - this.target.y) * Math.min(1, dt * 6);
    this.apply();
  }

  private apply() {
    const cp = Math.cos(this.pitch);
    const cam = this.camera;
    cam.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * cp * this.dist,
    );
    // Never let the camera sink into a ridge.
    if (Math.abs(cam.position.x) < this.terrain.half && Math.abs(cam.position.z) < this.terrain.half) {
      const floor = this.terrain.heightAt(cam.position.x, cam.position.z) + 14;
      if (cam.position.y < floor) cam.position.y = floor;
    }
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
  }

  /** Ground point under a screen position, or null if the ray misses the mountain. */
  pick(clientX: number, clientY: number): { x: number; y: number; z: number } | null {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector3(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1, 0.5);
    ndc.unproject(this.camera);
    const o = this.camera.position;
    const d = ndc.sub(o).normalize();
    return this.terrain.raycast(o.x, o.y, o.z, d.x, d.y, d.z, { x: 0, y: 0, z: 0 });
  }
}
