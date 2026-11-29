import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { clamp, DEG } from '../core/rng';
import { DIFF_HEX, MAX_GUESTS, VILLAGE, WORLD_SIZE, type Vec2 } from '../config';
import { BUILDING_TYPES } from '../sim/buildings';
import type { Game } from '../sim/game';
import type { Lift, LiftPlan } from '../sim/lifts';
import { mogulSpots, newRunSample, type RunPlan } from '../sim/runs';
import { St } from '../sim/skiers';
import type { Terrain } from '../world/terrain';
import { GroundTexture } from './ground';
import { MeshBuilder } from './meshkit';
import { buildingModel, carrierGeometry, liftStructure, markerGeometry, PAL, skierParts, snowcatModel, treeGeometry, villageModel, type Model } from './models';

interface LightKey {
  h: number;
  sun: number; sunI: number;
  sky: number; gnd: number; hemiI: number;
  top: number; bot: number;
  glow: number;
}
const NIGHT: Omit<LightKey, 'h'> = { sun: 0x9db4ff, sunI: 0.7, sky: 0x5f7fd6, gnd: 0x2b3660, hemiI: 0.95, top: 0x0d1736, bot: 0x2c3f73, glow: 1 };
const KEYS: LightKey[] = [
  { h: 0, ...NIGHT },
  { h: 5.6, ...NIGHT },
  { h: 7, sun: 0xffb98a, sunI: 2.6, sky: 0xa2bbf2, gnd: 0xdfe6f7, hemiI: 1.1, top: 0x5b86cc, bot: 0xf6cfb4, glow: 0.5 },
  { h: 8.2, sun: 0xfff0d8, sunI: 4.0, sky: 0x9fc0ff, gnd: 0xe6efff, hemiI: 1.15, top: 0x5b9ce0, bot: 0xd0e6f7, glow: 0 },
  { h: 13, sun: 0xfff6e6, sunI: 4.3, sky: 0xa2c4ff, gnd: 0xe9f1ff, hemiI: 1.15, top: 0x4f95df, bot: 0xd6ebfa, glow: 0 },
  { h: 16, sun: 0xffdca6, sunI: 3.9, sky: 0x9ab6f2, gnd: 0xe6ecfa, hemiI: 1.1, top: 0x5a90d2, bot: 0xf3ddc2, glow: 0.12 },
  { h: 18, sun: 0xff9a68, sunI: 1.9, sky: 0x8f9fe2, gnd: 0xc8cfee, hemiI: 1.05, top: 0x3a4d92, bot: 0xf3a684, glow: 0.8 },
  { h: 19.6, ...NIGHT },
  { h: 24, ...NIGHT },
];

/** One direction of a tilt-shift blur: sharp across the middle of the screen, soft at top and bottom. */
const TiltShiftShader = {
  uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2(1, 0) }, strength: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 dir; uniform float strength; varying vec2 vUv;
    void main() {
      float amount = smoothstep(0.24, 0.5, abs(vUv.y - 0.52)) * strength;
      vec2 o = dir * amount;
      vec4 c = texture2D(tDiffuse, vUv) * 0.2270270270;
      c += (texture2D(tDiffuse, vUv + o * 1.3846153846) + texture2D(tDiffuse, vUv - o * 1.3846153846)) * 0.3162162162;
      c += (texture2D(tDiffuse, vUv + o * 3.2307692308) + texture2D(tDiffuse, vUv - o * 3.2307692308)) * 0.0702702703;
      gl_FragColor = c;
    }`,
};

export interface Ring {
  x: number;
  z: number;
  r: number;
  color: number;
}

/** Everything drawn in 3D: the mountain, structures, guests, lighting and build previews. */
export class World {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 4, 14000);
  readonly ground: GroundTexture;
  /** 0 by day, 1 at night: drives window glow. */
  glow = 0;
  private terrain: Terrain;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xa6c6ff, 0xe6efff, 1.3);
  private skyCanvas = document.createElement('canvas');
  private skyTex: THREE.CanvasTexture;
  private structMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
  private glowMat = new THREE.MeshBasicMaterial({ color: 0x33415a });
  private liftViews = new Map<number, { lift: Lift; group: THREE.Group; carriers: THREE.InstancedMesh }>();
  private structures = new THREE.Group();
  private treeMeshes: THREE.InstancedMesh[] = [];
  private treeSlot!: Int32Array;
  private markers: THREE.InstancedMesh | null = null;
  private jacketMesh!: THREE.InstancedMesh;
  private hatMesh!: THREE.InstancedMesh;
  /** Lower-body and gear variants: skis on, board on, skis carried, board carried. */
  private gearMeshes: THREE.InstancedMesh[] = [];
  private cats: THREE.Group[] = [];
  private moguls: THREE.InstancedMesh | null = null;
  private mogulGeo = mogulGeometry();
  private snowMat = new THREE.MeshLambertMaterial({ color: 0xf6f9ff, flatShading: true });
  private frame = 0;
  private shownColor = new Int32Array(MAX_GUESTS).fill(-1);
  private previewMesh: THREE.Mesh;
  private previewMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false });
  private ghost: THREE.Mesh;
  private ghostMat = new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.6, depthWrite: false });
  private ghostCache = new Map<string, THREE.BufferGeometry>();
  private ringPool: THREE.Mesh[] = [];
  private ringGeo = new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2);
  private selectRing: THREE.Mesh;
  private dummy = new THREE.Object3D();
  private catSample = newRunSample();
  private tmpC = new THREE.Color();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private shadowR = 0;
  private lastHour = -1;
  private mobile: boolean;
  private composer: EffectComposer | null = null;
  private tilt: ShaderPass[] = [];
  /** Miniature (tilt-shift) blur. Off by default on phones to keep the frame rate up. */
  blur: boolean;
  /** Camera look-at point, kept in sync by the camera rig (used to fit shadows). */
  focus = new THREE.Vector3();
  focusDist = 800;

  /** The renderer is created once by the app and shared: a new resort only rebuilds the scene. */
  constructor(readonly renderer: THREE.WebGLRenderer, private game: Game) {
    this.terrain = game.terrain;
    this.mobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.mobile ? 1.75 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.skyCanvas.width = 4;
    this.skyCanvas.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.skyTex;
    this.scene.fog = new THREE.Fog(0xd0e6f7, 1500, 5200);

    this.sun.castShadow = true;
    const sm = this.mobile ? 2048 : 4096;
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 1.2;
    this.sun.shadow.camera.near = 100;
    this.sun.shadow.camera.far = 4200;
    this.scene.add(this.sun, this.sun.target, this.hemi);

    this.ground = new GroundTexture(game, this.mobile ? 1536 : 2048);
    this.buildTerrain();
    this.buildForest();
    this.buildVillage();
    this.buildSkiers();
    this.scene.add(this.structures);

    this.previewMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.previewMat);
    this.previewMesh.visible = false;
    this.previewMesh.renderOrder = 5;
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), this.ghostMat);
    this.ghost.visible = false;
    this.ghost.renderOrder = 5;
    this.selectRing = new THREE.Mesh(new THREE.RingGeometry(1.5, 2.1, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffcf3f, transparent: true, opacity: 0.95, depthTest: false }));
    this.selectRing.visible = false;
    this.selectRing.renderOrder = 6;
    this.scene.add(this.previewMesh, this.ghost, this.selectRing);

    this.blur = !this.mobile;
    this.syncStructures();
    this.setDaylight(game.hour);
  }

  /** Build the post-processing chain the first time the blur is switched on. */
  private ensureComposer(): EffectComposer {
    if (this.composer) return this.composer;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.camera));
    this.tilt = [new ShaderPass(TiltShiftShader), new ShaderPass(TiltShiftShader)];
    for (const p of this.tilt) composer.addPass(p);
    composer.addPass(new OutputPass());
    this.composer = composer;
    return composer;
  }

  // ---------------------------------------------------------------- static scenery

  private buildTerrain() {
    const t = this.terrain;
    const n = t.n, n1 = n + 1;
    const pos: number[] = [], col: number[] = [], uv: number[] = [];
    const snow = new THREE.Color(PAL.snow), rock = new THREE.Color(0x7d8696), c = new THREE.Color();
    let seed = 1234567;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const tri = (a: number, b: number, d: number) => {
      const ux = t.vx[b] - t.vx[a], uy = t.vy[b] - t.vy[a], uz = t.vz[b] - t.vz[a];
      const vx = t.vx[d] - t.vx[a], vy = t.vy[d] - t.vy[a], vz = t.vz[d] - t.vz[a];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const deg = Math.acos(Math.abs(ny) / Math.hypot(nx, ny, nz)) * DEG;
      // Bare rock shows through where it is too steep to hold snow.
      const rocky = clamp((deg - 39 + rnd() * 7) / 8, 0, 1);
      c.copy(snow).lerp(rock, rocky * 0.9).multiplyScalar(0.955 + rnd() * 0.045);
      for (const k of [a, b, d]) {
        pos.push(t.vx[k], t.vy[k], t.vz[k]);
        col.push(c.r, c.g, c.b);
        uv.push((t.vx[k] + t.half) / t.size, (t.vz[k] + t.half) / t.size);
      }
    };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * n1 + i, b = a + 1, cc = a + n1 + 1, d = a + n1;
        if (t.diag[j * n + i] === 0) {
          tri(a, d, cc);
          tri(a, cc, b);
        } else {
          tri(a, d, b);
          tri(b, d, cc);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: this.ground.texture }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // Diorama skirt: the cut sides of the block of mountain.
    const sb = new MeshBuilder();
    const floor = -70;
    const wall = (k0: number, k1: number) => {
      const p: [number, number, number] = [t.vx[k0], t.vy[k0], t.vz[k0]], q: [number, number, number] = [t.vx[k1], t.vy[k1], t.vz[k1]];
      const mid = (v: [number, number, number]): [number, number, number] => [v[0], Math.max(floor, v[1] - 9), v[2]];
      sb.quad(p, q, mid(q), mid(p), 0xdfe7f2);
      sb.quad(mid(p), mid(q), [q[0], floor, q[2]], [p[0], floor, p[2]], 0x596273);
    };
    for (let i = 0; i < n; i++) {
      wall(i, i + 1);
      wall(n * n1 + i, n * n1 + i + 1);
      wall(i * n1, (i + 1) * n1);
      wall(i * n1 + n, (i + 1) * n1 + n);
    }
    const skirt = new THREE.Mesh(sb.build(), this.structMat);
    this.scene.add(skirt);
  }

  private buildForest() {
    const f = this.game.forest;
    const counts = [0, 0];
    for (let i = 0; i < f.count; i++) counts[f.kind[i]]++;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.treeMeshes = [0, 1].map((kind) => {
      const m = new THREE.InstancedMesh(treeGeometry(kind === 1), mat, Math.max(1, counts[kind]));
      m.castShadow = true;
      this.scene.add(m);
      return m;
    });
    this.treeSlot = new Int32Array(f.count);
    const next = [0, 0];
    const d = this.dummy;
    for (let i = 0; i < f.count; i++) {
      const kind = f.kind[i];
      const slot = next[kind]++;
      this.treeSlot[i] = slot;
      d.position.set(f.x[i], f.y[i], f.z[i]);
      d.rotation.set(0, f.rot[i], 0);
      const s = f.scale[i];
      d.scale.set(s, s * (0.9 + ((i * 37) % 10) / 40), s);
      d.updateMatrix();
      this.treeMeshes[kind].setMatrixAt(slot, f.alive[i] ? d.matrix : this.zero);
    }
    for (const m of this.treeMeshes) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    }
    f.dirty.length = 0;
  }

  private addModel(parent: THREE.Object3D, model: Model): THREE.Group {
    const group = new THREE.Group();
    const body = new THREE.Mesh(model.body.build(), this.structMat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    if (!model.glow.empty) group.add(new THREE.Mesh(model.glow.build(), this.glowMat));
    parent.add(group);
    return group;
  }

  private buildVillage() {
    this.addModel(this.scene, villageModel((x, z) => this.terrain.heightAt(x, z), VILLAGE.x, VILLAGE.z));
  }

  private buildSkiers() {
    const parts = skierParts();
    const tint = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const mk = (geo: THREE.BufferGeometry) => {
      const m = new THREE.InstancedMesh(geo, tint, MAX_GUESTS);
      m.frustumCulled = false;
      m.castShadow = true;
      for (let i = 0; i < MAX_GUESTS; i++) {
        m.setMatrixAt(i, this.zero);
        m.setColorAt(i, this.tmpC.setHex(0xffffff));
      }
      this.scene.add(m);
      return m;
    };
    this.jacketMesh = mk(parts.jacket);
    this.hatMesh = mk(parts.hat);
    this.gearMeshes = [mk(parts.skis), mk(parts.board), mk(parts.skisCarried), mk(parts.boardCarried)];
  }

  // ---------------------------------------------------------------- structures

  /** Rebuild lift, building and marker meshes after the resort changes. */
  syncStructures() {
    const game = this.game;
    // Lifts: only rebuild the ones that are new or gone.
    for (const [id, view] of this.liftViews) {
      if (!game.lifts.includes(view.lift)) {
        this.disposeGroup(view.group);
        this.liftViews.delete(id);
      }
    }
    for (const lift of game.lifts) {
      if (this.liftViews.has(lift.id)) continue;
      const group = this.addModel(this.scene, liftStructure(lift, (x, z) => this.terrain.heightAt(x, z)));
      const carriers = new THREE.InstancedMesh(carrierGeometry(lift), this.structMat, lift.carriers.length);
      carriers.frustumCulled = false;
      carriers.castShadow = true;
      group.add(carriers);
      this.liftViews.set(lift.id, { lift, group, carriers });
    }

    // Buildings are few and cheap: rebuild them all.
    while (this.structures.children.length) this.disposeGroup(this.structures.children[0] as THREE.Group);
    for (const b of game.buildings) {
      const lift = Math.abs(b.id * 2654435761) % 6;
      const g = this.addModel(this.structures, buildingModel(b.type.key, [0xd94a3d, 0xf2a03d, 0x2f9c95, 0x3d7dd9, 0xe06c9f, 0x6aa84f][lift]));
      g.position.set(b.x, b.y, b.z);
      g.rotation.y = b.rot;
    }

    // Piste markers down both edges of every run.
    if (this.markers) {
      this.scene.remove(this.markers);
      this.markers.dispose();
      this.markers = null;
    }
    const spots: { x: number; z: number; c: number }[] = [];
    for (const run of game.runs) {
      const p = run.plan;
      const every = Math.max(4, Math.round(26 / (p.length / (p.n - 1))));
      for (let i = 2; i < p.n - 1; i += every) {
        for (const side of [-1, 1]) {
          const off = side * (run.width * 0.5 + 1.2);
          const x = p.x[i] - p.tz[i] * off, z = p.z[i] + p.tx[i] * off;
          // No pole where this edge opens onto another run: the pistes merge there.
          if (game.runs.some((o) => o !== run && o.nearest(x, z).dist < o.width * 0.5 + 1)) continue;
          spots.push({ x, z, c: DIFF_HEX[run.difficulty] });
        }
      }
    }
    if (spots.length) {
      const m = new THREE.InstancedMesh(markerGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), spots.length);
      spots.forEach((s, i) => {
        this.dummy.position.set(s.x, this.terrain.heightAt(s.x, s.z), s.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        m.setMatrixAt(i, this.dummy.matrix);
        m.setColorAt(i, this.tmpC.setHex(s.c));
      });
      m.computeBoundingSphere();
      this.markers = m;
      this.scene.add(m);
    }
    this.ground.redraw();
    this.syncMoguls();
  }

  /** Rebuild the 3D mogul bumps to match how worn each run is. */
  private syncMoguls() {
    if (this.moguls) {
      this.scene.remove(this.moguls);
      this.moguls.dispose();
      this.moguls = null;
    }
    const spots = this.game.runs.flatMap((r) => mogulSpots(r));
    if (!spots.length) return;
    const m = new THREE.InstancedMesh(this.mogulGeo, this.snowMat, spots.length);
    m.receiveShadow = true;
    const d = this.dummy;
    spots.forEach((s, i) => {
      d.position.set(s.x, this.terrain.heightAt(s.x, s.z) - 0.15, s.z);
      d.rotation.set(0, s.angle, 0);
      d.scale.set(2.5 * s.size, 1.25 * s.size, 2.0 * s.size);
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
    });
    m.computeBoundingSphere();
    this.moguls = m;
    this.scene.add(m);
  }

  private disposeGroup(group: THREE.Object3D) {
    group.parent?.remove(group);
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  }

  // ---------------------------------------------------------------- per-frame

  update() {
    const game = this.game;
    // Felled trees.
    const f = game.forest;
    if (f.dirty.length) {
      for (const i of f.dirty) this.treeMeshes[f.kind[i]].setMatrixAt(this.treeSlot[i], this.zero);
      for (const m of this.treeMeshes) m.instanceMatrix.needsUpdate = true;
      f.dirty.length = 0;
    }

    // Chairs and cabins.
    const d = this.dummy;
    const p = { x: 0, y: 0, z: 0 };
    for (const { lift, carriers } of this.liftViews.values()) {
      const yaw = Math.atan2(lift.dirX, lift.dirZ);
      for (let i = 0; i < lift.carriers.length; i++) {
        const u = lift.carriers[i].u;
        lift.cablePoint(u, p);
        d.position.set(p.x, p.y, p.z);
        d.rotation.set(0, u <= lift.L ? yaw : yaw + Math.PI, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        carriers.setMatrixAt(i, d.matrix);
      }
      carriers.instanceMatrix.needsUpdate = true;
    }

    // Guests.
    let colorDirty = false;
    const pool = game.skiers.pool;
    for (let i = 0; i < pool.length; i++) {
      const sk = pool[i];
      if (!sk.alive || sk.hidden) {
        if (this.shownColor[i] !== -2) {
          this.jacketMesh.setMatrixAt(i, this.zero);
          this.hatMesh.setMatrixAt(i, this.zero);
          for (const m of this.gearMeshes) m.setMatrixAt(i, this.zero);
          this.shownColor[i] = -2;
        }
        continue;
      }
      const key = sk.jacket * 31 + sk.hat;
      if (this.shownColor[i] !== key) {
        this.shownColor[i] = key;
        this.jacketMesh.setColorAt(i, this.tmpC.setHex(sk.jacket));
        this.hatMesh.setColorAt(i, this.tmpC.setHex(sk.hat));
        colorDirty = true;
      }
      const fallen = sk.state === St.Fallen;
      // On foot guests carry their gear and bob along; otherwise they are on their skis or board.
      const walking = sk.state === St.Walk && sk.onFoot;
      const step = walking ? sk.stride * 1.45 : 0;
      d.position.set(sk.x, sk.y + (fallen ? 0.5 : walking ? Math.abs(Math.sin(step)) * 0.26 : 0), sk.z);
      if (walking) d.rotation.set(0, sk.heading, Math.sin(step) * 0.07, 'YXZ');
      else if (sk.boarder) d.rotation.set(sk.state === St.Ski ? sk.lean : 0, sk.heading - Math.PI / 2 + (sk.state === St.Ski ? 0 : Math.PI / 2), fallen ? 1.35 : 0, 'YXZ');
      else d.rotation.set(fallen ? -1.35 : 0, sk.heading, sk.lean, 'YXZ');
      d.scale.setScalar(1.22);
      d.updateMatrix();
      this.jacketMesh.setMatrixAt(i, d.matrix);
      this.hatMesh.setMatrixAt(i, d.matrix);
      const gear = (walking ? 2 : 0) + (sk.boarder ? 1 : 0);
      for (let g = 0; g < 4; g++) this.gearMeshes[g].setMatrixAt(i, g === gear ? d.matrix : this.zero);
    }
    for (const m of [this.jacketMesh, this.hatMesh, ...this.gearMeshes]) m.instanceMatrix.needsUpdate = true;
    if (colorDirty) {
      this.jacketMesh.instanceColor!.needsUpdate = true;
      this.hatMesh.instanceColor!.needsUpdate = true;
    }

    // Snowcats working their way up the runs.
    let cat = 0;
    for (const run of game.runs) {
      if (run.catAt < 0) continue;
      if (!this.cats[cat]) this.cats[cat] = this.addModel(this.scene, snowcatModel());
      const g = this.cats[cat++];
      run.at(run.catAt, this.catSample);
      g.visible = true;
      g.position.set(this.catSample.x, this.terrain.heightAt(this.catSample.x, this.catSample.z), this.catSample.z);
      g.rotation.y = Math.atan2(-this.catSample.tx, -this.catSample.tz);
    }
    for (let i = cat; i < this.cats.length; i++) this.cats[i].visible = false;

    // Repaint the snow when a run has visibly worn or been groomed (checked a couple of times a second).
    if (++this.frame % 30 === 0 && this.ground.wearChanged) {
      this.ground.redraw();
      this.syncMoguls();
    }

    if (Math.abs(game.hour - this.lastHour) > 0.02) this.setDaylight(game.hour);
    // Haze starts behind whatever the camera is looking at, however far out it is zoomed.
    const fog = this.scene.fog as THREE.Fog;
    fog.near = this.focusDist * 1.15 + 500;
    fog.far = this.focusDist * 3 + 3200;
    this.fitShadows();
  }

  render() {
    if (!this.blur) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const composer = this.ensureComposer();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    // The closer the camera, the more it looks like a model on a table.
    const px = 2.6 * this.renderer.getPixelRatio() * clamp(1.25 - this.focusDist / 2400, 0.35, 1);
    this.tilt[0].uniforms.dir.value.set(px / size.x, 0);
    this.tilt[1].uniforms.dir.value.set(0, px / size.y);
    composer.render();
  }

  /** Free everything this resort put on the GPU. The shared renderer itself lives on. */
  dispose() {
    this.composer?.dispose();
    this.composer = null;
    const materials = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material;
      if (Array.isArray(m)) m.forEach((x) => materials.add(x));
      else if (m) materials.add(m);
    });
    for (const m of materials) m.dispose();
    for (const geo of this.ghostCache.values()) geo.dispose();
    this.sun.shadow.dispose();
    this.ground.texture.dispose();
    this.skyTex.dispose();
    this.renderer.renderLists.dispose();
  }

  resize(w: number, h: number) {
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- light

  private sunDir = new THREE.Vector3(0.5, 0.6, 0.6);

  setDaylight(hour: number) {
    this.lastHour = hour;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].h <= hour) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = clamp((hour - a.h) / (b.h - a.h), 0, 1);
    const mix = (x: number, y: number) => this.tmpC.setHex(x).lerp(new THREE.Color(y), t);
    this.sun.color.copy(mix(a.sun, b.sun));
    this.sun.intensity = a.sunI + (b.sunI - a.sunI) * t;
    this.hemi.color.copy(mix(a.sky, b.sky));
    this.hemi.groundColor.copy(mix(a.gnd, b.gnd));
    this.hemi.intensity = a.hemiI + (b.hemiI - a.hemiI) * t;
    this.glow = a.glow + (b.glow - a.glow) * t;

    const top = mix(a.top, b.top).getStyle();
    const botC = mix(a.bot, b.bot).clone();
    const ctx = this.skyCanvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, top);
    g.addColorStop(0.75, botC.getStyle());
    g.addColorStop(1, botC.getStyle());
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
    this.skyTex.needsUpdate = true;
    (this.scene.fog as THREE.Fog).color.copy(botC);

    // Windows: dull glass by day, warm light at night.
    this.glowMat.color.setHex(0x3b4a63).lerp(this.tmpC.setRGB(2.4, 1.55, 0.6), clamp(this.glow * 1.3, 0, 1));

    // Sun swings from east to west through the south; the moon sits high in the north-west.
    const day = clamp((hour - 6) / 13.2, 0, 1);
    const night = hour < 6 || hour > 19.2;
    const az = night ? -0.9 : (0.5 - day) * 3.3;
    const el = night ? 0.85 : 0.24 + 0.44 * Math.sin(Math.PI * day);
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    this.shadowR = 0;
  }

  /** Keep the shadow map tight around what the camera is looking at. */
  private fitShadows() {
    const steps = [300, 480, 700, 920];
    let r = steps[steps.length - 1];
    for (const s of steps) {
      if (this.focusDist * 0.62 < s) {
        r = s;
        break;
      }
    }
    const cam = this.sun.shadow.camera;
    const texel = (2 * r) / this.sun.shadow.mapSize.x;
    const fx = Math.round(this.focus.x / (texel * 8)) * texel * 8;
    const fz = Math.round(this.focus.z / (texel * 8)) * texel * 8;
    const cx = r > 900 ? 0 : clamp(fx, -WORLD_SIZE / 2, WORLD_SIZE / 2);
    const cz = r > 900 ? 0 : clamp(fz, -WORLD_SIZE / 2, WORLD_SIZE / 2);
    if (r !== this.shadowR) {
      this.shadowR = r;
      cam.left = -r;
      cam.right = r;
      cam.top = r;
      cam.bottom = -r;
      cam.updateProjectionMatrix();
    }
    this.sun.target.position.set(cx, 80, cz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 1900);
    this.sun.target.updateMatrixWorld();
  }

  // ---------------------------------------------------------------- previews and highlights

  /** Translucent towers and cable for a lift that is being placed. */
  showLiftPreview(plan: LiftPlan | null, a?: Vec2, gauge = 4) {
    if (!plan || !a || plan.supports.length < 2) {
      this.previewMesh.visible = false;
      return;
    }
    const color = plan.valid ? 0x3ddc84 : 0xff5d5d;
    const b = new MeshBuilder();
    const s = plan.supports;
    for (let i = 0; i < s.length; i++) {
      const end = i === 0 || i === s.length - 1;
      b.cyl(s[i].x, s[i].ground - 1, s[i].z, end ? 2.6 : 0.8, s[i].top - s[i].ground + 1, 6, color);
      if (end) b.box(s[i].x, s[i].top, s[i].z, gauge + 5, 1.5, gauge + 5, color);
    }
    for (let i = 0; i < s.length - 1; i++) b.beam([s[i].x, s[i].top, s[i].z], [s[i + 1].x, s[i + 1].top, s[i + 1].z], 0.9, color);
    this.setPreview(b);
  }

  /** Translucent ribbon for a run that is being drawn; red from the first uphill section on. */
  showRunPreview(plan: RunPlan | null, width = 20, pts: Vec2[] = []) {
    if (!plan || plan.n < 2) {
      this.previewMesh.visible = false;
      return;
    }
    const b = new MeshBuilder();
    const t = this.terrain;
    const good = DIFF_HEX[plan.difficulty] === 0x1c2230 ? 0x39404f : DIFF_HEX[plan.difficulty];
    const at = (i: number, f: number): [number, number, number] => {
      const off = f * width * 0.5;
      const x = plan.x[i] - plan.tz[i] * off, z = plan.z[i] + plan.tx[i] * off;
      return [x, t.heightAt(x, z) + 1.1, z];
    };
    for (let i = 0; i < plan.n - 1; i++) {
      const bad = plan.badFrom >= 0 && i >= plan.badFrom - 1;
      const edge = bad ? 0xff5d5d : good;
      const fill = bad ? 0xff9d9d : 0xf2f7ff;
      b.quad(at(i, -1), at(i, -0.82), at(i + 1, -0.82), at(i + 1, -1), edge);
      b.quad(at(i, 0.82), at(i, 1), at(i + 1, 1), at(i + 1, 0.82), edge);
      b.quad(at(i, -0.82), at(i, 0), at(i + 1, 0), at(i + 1, -0.82), fill);
      b.quad(at(i, 0), at(i, 0.82), at(i + 1, 0.82), at(i + 1, 0), fill);
    }
    for (const p of pts) b.cyl(p.x, t.heightAt(p.x, p.z), p.z, 2.2, 5, 6, 0xffcf3f, 0);
    this.setPreview(b);
  }

  private setPreview(b: MeshBuilder) {
    this.previewMesh.geometry.dispose();
    this.previewMesh.geometry = b.build();
    this.previewMesh.visible = true;
  }

  showBuildingGhost(type: string | null, x = 0, y = 0, z = 0, rot = 0, valid = true) {
    if (!type) {
      this.ghost.visible = false;
      return;
    }
    let geo = this.ghostCache.get(type);
    if (!geo) {
      geo = buildingModel(type).body.build();
      this.ghostCache.set(type, geo);
    }
    this.ghost.geometry = geo;
    this.ghost.position.set(x, y, z);
    this.ghost.rotation.y = rot;
    this.ghostMat.color.setHex(valid ? 0x3ddc84 : 0xff5d5d);
    this.ghost.visible = true;
  }

  clearPreviews() {
    this.previewMesh.visible = false;
    this.ghost.visible = false;
  }

  /** Flat rings on the snow, used to highlight selections and snap targets. */
  setRings(rings: Ring[]) {
    while (this.ringPool.length < rings.length) {
      const m = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false }));
      m.renderOrder = 4;
      this.scene.add(m);
      this.ringPool.push(m);
    }
    this.ringPool.forEach((m, i) => {
      const r = rings[i];
      m.visible = !!r;
      if (!r) return;
      m.position.set(r.x, this.terrain.heightAt(r.x, r.z) + 1.2, r.z);
      m.scale.set(r.r, 1, r.r);
      (m.material as THREE.MeshBasicMaterial).color.setHex(r.color);
    });
  }

  /** Marker under the selected guest. Pass null to hide. */
  trackSkier(sk: { x: number; y: number; z: number } | null) {
    this.selectRing.visible = !!sk;
    if (sk) this.selectRing.position.set(sk.x, sk.y + 0.4, sk.z);
  }

  /** World position to CSS pixel coordinates (null if behind the camera). */
  project(x: number, y: number, z: number, w: number, h: number): { x: number; y: number } | null {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }
}

/** A low, faceted dome: one mogul. Unit size, scaled per bump. */
function mogulGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
  g.computeVertexNormals();
  return g;
}

export const BUILDING_KEYS = Object.keys(BUILDING_TYPES);
