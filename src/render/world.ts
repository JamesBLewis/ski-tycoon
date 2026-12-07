import { Lot, type LotSpec } from '../sim/lots';
import { disposeLotMesh, lotMesh } from './lots';
import { TRACK_CAP, type BirdKind, type Species } from '../sim/wildlife';
import { GATE_OPEN, SCAN_OPEN } from '../sim/lifts';
import { DOG_SEAT } from '../sim/patrol';
import { ROAD_WIDTH, type RoadPlan } from '../sim/roads';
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
import { ROCK_SHAPES } from '../world/rocks';
import { KICKER_RUN_IN, MADE_SNOW_MAX, mogulSpots, newRunSample, type RunPlan } from '../sim/runs';
import { DEBRIS_TIME } from '../sim/avalanche';
import { SNOWMEN_KEPT } from '../sim/game';
import { MOGUL_MAX_H, mogulProfile } from '../sim/moguls';
import { St } from '../sim/skiers';
import type { Terrain } from '../world/terrain';
import { GroundTexture } from './ground';
import { MeshBuilder } from './meshkit';
import {
  anchorGeometry, BAR_HINGE, barGeometry, birdGeometry, dogGeometry, DOOR_TRAVEL, doorGeometry, operatorGeometry, riderGeometry, gatePaddles, paddleGeometry, trackGeometry, type GatePaddle, HOOD_HINGE, hoodGeometry, lotProps, boxGeometry, buildingModel, busGeometry, emuGeometry, kangarooGeometry, wombatGeometry, carGeometry, carrierGeometry, snowmobileGeometry, floodlightGeometry, kickerGeometry, liftStructure, markerGeometry, PAL, rockGeometry,
  looseGear, patrolGeometry, railGeometry, skierParts, slowBanner, snowmanParts, snowcatModel, snowGunGeometry, treeGeometry, villageModel, type Model,
} from './models';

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
/** A chair's seat pan above its riders' boots (see `carrierGeometry`), and where a dog across their knees is drawn from. */
const SEAT_HEIGHT = 1.32, LAP_HEIGHT = 0.85;
/** How far forward of the sled's middle a casualty's feet are drawn, so they lie within the tub. */
const SLED_LIE = 2.3;
const LOOSE_GEAR = 48;
const BANNERS = 64;
const DEBRIS_LUMPS = 260;
const CLOUD_PUFFS = 66;
/** A steady pseudo-random number in 0..1 for a whole-number key (the same lump lands in the same place every frame). */
const hash01 = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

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
  private structMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.FrontSide });
  private glowMat = new THREE.MeshBasicMaterial({ color: 0x33415a });
  private cars: THREE.InstancedMesh | null = null;
  private lotViews = new Map<number, THREE.Mesh>();
  private lotPreview: THREE.Mesh | null = null;
  private roadCars!: THREE.InstancedMesh;
  private roadBuses!: THREE.InstancedMesh;
  private sleds!: THREE.InstancedMesh;
  private tmpN = new THREE.Vector3();
  private tmpF = new THREE.Vector3();
  private tmpR = new THREE.Vector3();
  private tmpM = new THREE.Matrix4();
  private fauna!: Record<Species | BirdKind, THREE.InstancedMesh>;
  private trackMeshes!: Record<Species, THREE.InstancedMesh>;
  private trackStamp = -1;
  private paddles!: THREE.InstancedMesh;
  private riders!: THREE.InstancedMesh;
  private operators!: THREE.InstancedMesh;
  private paddleList: { lift: Lift; p: GatePaddle }[] = [];
  private terrainMesh!: THREE.Mesh;
  private liftViews = new Map<number, { lift: Lift; group: THREE.Group; carriers: THREE.InstancedMesh; hoods: THREE.InstancedMesh | null; bars: THREE.InstancedMesh | null; doors: THREE.InstancedMesh | null; doorHalf: number; version: number }>();
  private dogMesh!: THREE.InstancedMesh;
  /** Avalanches: lumps of debris left down the slide path, and the powder cloud boiling at the front. */
  private debrisMesh!: THREE.InstancedMesh;
  private cloudMesh!: THREE.InstancedMesh;
  private cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
  private slideSample = newRunSample();
  private structures = new THREE.Group();
  private treeMeshes: THREE.InstancedMesh[] = [];
  private rockMeshes: THREE.InstancedMesh[] = [];
  private rockSlot = new Int32Array(0);
  private treeSlot!: Int32Array;
  private markers: THREE.InstancedMesh | null = null;
  private jacketMesh!: THREE.InstancedMesh;
  private hatMesh!: THREE.InstancedMesh;
  /** "SLOW" banners where a faster run comes down on to a green one. */
  private bannerMesh!: THREE.InstancedMesh;
  private bannersShown = '';
  /** Snowmen where guests were left out: body, and the hat and scarf in that guest's colours. */
  private snowmanMeshes: THREE.InstancedMesh[] = [];
  private snowmenShown = '';
  /** Skis and poles knocked off in a crash, lying where they landed. */
  private looseSkis!: THREE.InstancedMesh;
  private loosePoles!: THREE.InstancedMesh;
  /** Lower-body and gear variants: skis on, board on, skis carried, board carried, no skis, one ski. */
  private gearMeshes: THREE.InstancedMesh[] = [];
  private cats: THREE.Group[] = [];
  /** Each snowcat's headlamps, the pool they throw on the snow, and the beam at night. */
  private catLights: { lamps: THREE.Mesh; pool: THREE.Mesh; beam: THREE.Mesh }[] = [];
  private lampOn = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private lampOff = new THREE.MeshBasicMaterial({ color: 0x8d97a6 });
  private poolMat = new THREE.MeshBasicMaterial({
    map: headlightTexture(), color: 0xfff3d6, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  private beamMat = new THREE.MeshBasicMaterial({ color: 0xfff1cf, alphaMap: beamFade(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  private cables: THREE.Line[] = [];
  /** Things standing on the runs: park features, floodlights, snow guns, winch anchors. */
  private runProps = new THREE.Group();
  private plumes: THREE.InstancedMesh | null = null;
  private plumeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
  private patrolMesh!: THREE.InstancedMesh;
  private sledMesh!: THREE.InstancedMesh;
  private terrainMat!: THREE.MeshLambertMaterial;
  private guestMat!: THREE.MeshLambertMaterial;
  private snowfall!: THREE.Points;
  private snowUniforms = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uSize: { value: 2 }, uOpacity: { value: 0 }, uFall: { value: 1 }, uTint: { value: new THREE.Color(0xffffff) } };
  private surfaceSeen = -1;
  private moguls: THREE.InstancedMesh | null = null;
  private mogulGeo = mogulGeometry();
  /** Moguls carry their own colours: loose snow on the uphill face, scraped ice on the downhill one. */
  private mogulMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, flatShading: true });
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
    this.buildSnowfall();
    this.scene.add(this.runProps);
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

  private terrainGeometry(): THREE.BufferGeometry {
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
    return geo;
  }

  /** The ground has been reshaped: rebuild its facets and sit the trees back on it. */
  refreshTerrain() {
    this.terrainMesh.geometry.dispose();
    this.terrainMesh.geometry = this.terrainGeometry();
    this.ground.terrainChanged();
    this.placeTrees();
  }

  private buildTerrain() {
    const t = this.terrain;
    const n = t.n, n1 = n + 1;
    const geo = this.terrainGeometry();
    this.terrainMat = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true, map: this.ground.texture,
      emissive: 0xffffff, emissiveMap: this.ground.lightTexture, emissiveIntensity: 0,
    });
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh = mesh;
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
    // Each wall is wound so that it faces outwards: walking the north and east edges forwards,
    // and the south and west edges backwards. (The material only draws front faces.)
    for (let i = 0; i < n; i++) {
      wall(i, i + 1);
      wall(n * n1 + i + 1, n * n1 + i);
      wall((i + 1) * n1, i * n1);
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
    for (let i = 0; i < f.count; i++) this.treeSlot[i] = next[f.kind[i]]++;
    // Boulders: one instanced mesh per shape.
    const rocks = f.rocks;
    const rockCounts = new Array(ROCK_SHAPES).fill(0);
    for (let i = 0; i < rocks.count; i++) rockCounts[rocks.shape[i]]++;
    this.rockMeshes = rockCounts.map((n, shape) => {
      const m = new THREE.InstancedMesh(rockGeometry(shape), mat, Math.max(1, n));
      m.castShadow = true;
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    });
    this.rockSlot = new Int32Array(rocks.count);
    const nextRock = new Array(ROCK_SHAPES).fill(0);
    for (let i = 0; i < rocks.count; i++) this.rockSlot[i] = nextRock[rocks.shape[i]]++;
    this.placeTrees();
  }

  private placeTrees() {
    const f = this.game.forest;
    const d = this.dummy;
    for (let i = 0; i < f.count; i++) {
      const kind = f.kind[i];
      const slot = this.treeSlot[i];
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
    f.moved = false;
    this.placeRocks();
  }

  private placeRocks() {
    const r = this.game.forest.rocks;
    const d = this.dummy;
    for (let i = 0; i < r.count; i++) {
      d.position.set(r.x[i], r.y[i], r.z[i]);
      d.rotation.set(0, r.rot[i], 0);
      d.scale.set(r.sx[i], r.sy[i], r.sz[i]);
      d.updateMatrix();
      this.rockMeshes[r.shape[i]].setMatrixAt(this.rockSlot[i], r.alive[i] ? d.matrix : this.zero);
    }
    for (const m of this.rockMeshes) {
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
    }
    r.dirty.length = 0;
    r.moved = false;
  }

  /** Two headlamps on the cab nose, a pool of light on the snow ahead and a faint beam. */
  private addHeadlights(cat: THREE.Group) {
    const lampGeo = new THREE.BufferGeometry();
    const boxes = [-1.15, 1.15].map((x) => new THREE.BoxGeometry(0.7, 0.4, 0.15).translate(x, 2.25, 3.28));
    lampGeo.copy(mergeBoxes(boxes));
    const lamps = new THREE.Mesh(lampGeo, this.lampOff);
    // The pool lies on the snow in front of the blade; the cat tilts with the slope, so it does too.
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(15, 24).rotateX(-Math.PI / 2).translate(0, 0.45, 17), this.poolMat);
    pool.renderOrder = 2;
    // An open cone from the lamps down to the pool, seen in the dark.
    const beam = new THREE.Mesh(new THREE.ConeGeometry(6.5, 20, 12, 1, true).rotateX(-Math.PI / 2 + 0.12).translate(0, 1.4, 13), this.beamMat);
    beam.renderOrder = 3;
    pool.visible = beam.visible = false;
    cat.add(lamps, pool, beam);
    return { lamps, pool, beam };
  }

  private addModel(parent: THREE.Object3D, model: Model): THREE.Group {
    const group = new THREE.Group();
    const body = new THREE.Mesh(model.body.build(), this.structMat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
    if (!model.glow.empty) group.add(new THREE.Mesh(model.glow.build(), this.glowMat));
    if (model.extra) this.addModel(group, model.extra);
    parent.add(group);
    return group;
  }

  private buildVillage() {
    this.addModel(this.scene, villageModel((x, z) => this.terrain.heightAt(x, z), VILLAGE.x, VILLAGE.z));
  }

  private buildSkiers() {
    const parts = skierParts();
    // After dark guests carry a little light of their own so they can be seen, in the colour of
    // what they are wearing: a flat grey glow washed every jacket out to the same ghostly blue.
    const tint = (this.guestMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0xffffff, emissiveIntensity: 0 }));
    tint.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= vColor.rgb;');
    };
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
    this.gearMeshes = [mk(parts.skis), mk(parts.board), mk(parts.skisCarried), mk(parts.boardCarried), mk(parts.bare), mk(parts.oneSki)];
    this.bannerMesh = new THREE.InstancedMesh(slowBanner(), this.structMat, BANNERS);
    this.bannerMesh.frustumCulled = false;
    this.bannerMesh.castShadow = true;
    this.bannerMesh.count = 0;
    this.scene.add(this.bannerMesh);
    const sm = snowmanParts();
    const tinted = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.snowmanMeshes = [sm.body, sm.hat, sm.scarf].map((geo, k) => {
      const m = new THREE.InstancedMesh(geo, k === 0 ? this.structMat : tinted, SNOWMEN_KEPT);
      m.frustumCulled = false;
      m.castShadow = true;
      m.count = 0;
      this.scene.add(m);
      return m;
    });
    const loose = looseGear();
    this.looseSkis = new THREE.InstancedMesh(loose.ski, this.structMat, LOOSE_GEAR);
    this.loosePoles = new THREE.InstancedMesh(loose.pole, this.structMat, LOOSE_GEAR);
    for (const m of [this.looseSkis, this.loosePoles]) {
      m.frustumCulled = false;
      m.count = 0;
      this.scene.add(m);
    }
    const pg = patrolGeometry();
    const mkPatrol = (geo: THREE.BufferGeometry) => {
      const m = new THREE.InstancedMesh(geo, this.structMat, 12);
      m.frustumCulled = false;
      m.castShadow = true;
      m.count = 0;
      this.scene.add(m);
      return m;
    };
    this.patrolMesh = mkPatrol(pg.patroller);
    this.sledMesh = mkPatrol(pg.sled);
    this.dogMesh = mkPatrol(dogGeometry());
    this.debrisMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), this.snowMat, DEBRIS_LUMPS);
    this.cloudMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), this.cloudMat, CLOUD_PUFFS);
    for (const m of [this.debrisMesh, this.cloudMesh]) {
      m.frustumCulled = false;
      m.count = 0;
      this.scene.add(m);
    }
    this.debrisMesh.castShadow = true;
    // Traffic on the roads and the crew's snowmobiles.
    const fleet = (geo: THREE.BufferGeometry, n: number, tinted: boolean) => {
      const m = new THREE.InstancedMesh(geo, tinted ? new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }) : this.structMat, n);
      m.frustumCulled = false;
      m.castShadow = true;
      m.count = 0;
      if (tinted) for (let i = 0; i < n; i++) m.setColorAt(i, this.tmpC.setHex(0xffffff));
      this.scene.add(m);
      return m;
    };
    this.roadCars = fleet(carGeometry(), 120, true);
    this.roadBuses = fleet(busGeometry(), 24, false);
    this.sleds = fleet(snowmobileGeometry(), 80, false);
    this.fauna = {
      wombat: fleet(wombatGeometry(), 16, false), kangaroo: fleet(kangarooGeometry(), 24, false), emu: fleet(emuGeometry(), 12, false),
      cockatoo: fleet(birdGeometry('cockatoo'), 24, false), rosella: fleet(birdGeometry('rosella'), 12, false),
    };
    // Animal tracks are multiplied on to the snow, so a print is a faint blue shadow that can fade to nothing.
    const printMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, fog: false, toneMapped: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const prints = (kind: Species) => {
      const m = new THREE.InstancedMesh(trackGeometry(kind), printMat, TRACK_CAP[kind]);
      m.frustumCulled = false;
      m.count = 0;
      m.renderOrder = 1;
      this.scene.add(m);
      return m;
    };
    this.trackMeshes = { wombat: prints('wombat'), kangaroo: prints('kangaroo'), emu: prints('emu') };
    this.paddles = fleet(paddleGeometry(), 240, false);
    this.riders = fleet(riderGeometry(), 80, false);
    this.operators = fleet(operatorGeometry(), 80, false);
  }

  /**
   * Falling snow: a box of flakes that follows the camera and wraps around, driven in the shader.
   * Rain is the same box falling several times faster, as small grey streaks of drops.
   */
  private buildSnowfall() {
    const count = this.mobile ? 2200 : 4500;
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.snowUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        uniform float uTime; uniform vec3 uCenter; uniform float uSize; uniform float uFall;
        void main() {
          vec3 box = vec3(760.0, 420.0, 760.0);
          vec3 p = position * box;
          p.y = mod(p.y - uTime * (24.0 + position.x * 16.0) * uFall, box.y);
          p.x = mod(p.x + uTime * 11.0 + sin(uTime * 0.6 + position.z * 6.28) * 7.0, box.x);
          p += uCenter - box * 0.5;
          p.y += box.y * 0.3;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * (0.6 + position.y * 0.8) * (420.0 / -mv.z);
        }`,
      fragmentShader: `
        uniform float uOpacity; uniform vec3 uTint; uniform float uFall;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (uFall > 1.5) {
            // Rain: a thin vertical streak rather than a round flake.
            if (abs(gl_PointCoord.x - 0.5) > 0.16) discard;
            gl_FragColor = vec4(uTint, uOpacity * (1.0 - gl_PointCoord.y * 0.6));
            return;
          }
          if (d > 0.5) discard;
          gl_FragColor = vec4(uTint, uOpacity * smoothstep(0.5, 0.15, d));
        }`,
    });
    this.snowfall = new THREE.Points(geo, mat);
    this.snowfall.frustumCulled = false;
    this.snowfall.renderOrder = 3;
    this.snowfall.visible = false;
    this.scene.add(this.snowfall);
  }

  // ---------------------------------------------------------------- structures

  /** Rebuild lift, building and marker meshes after the resort changes. */
  syncStructures() {
    const game = this.game;
    // Lifts: only rebuild the ones that are new or gone.
    for (const [id, view] of this.liftViews) {
      if (!game.lifts.includes(view.lift) || view.version !== view.lift.version) {
        this.disposeGroup(view.group);
        this.liftViews.delete(id);
      }
    }
    for (const lift of game.lifts) {
      if (this.liftViews.has(lift.id)) continue;
      const group = this.addModel(this.scene, liftStructure(lift, (x, z) => Math.max(this.terrain.heightAt(x, z), lift.deckAt(x, z))));
      const carriers = new THREE.InstancedMesh(carrierGeometry(lift), this.structMat, lift.carriers.length);
      carriers.frustumCulled = false;
      carriers.castShadow = true;
      group.add(carriers);
      let hoods: THREE.InstancedMesh | null = null;
      if (lift.has('bubble')) {
        hoods = new THREE.InstancedMesh(hoodGeometry(lift), this.structMat, lift.carriers.length);
        hoods.frustumCulled = false;
        group.add(hoods);
      }
      // Chairs have a restraint bar that swings; gondola cabins have a pair of sliding doors.
      let bars: THREE.InstancedMesh | null = null, doors: THREE.InstancedMesh | null = null, doorHalf = 0;
      if (lift.type.family === 'chair') {
        bars = new THREE.InstancedMesh(barGeometry(lift), this.structMat, lift.carriers.length);
        bars.frustumCulled = false;
        group.add(bars);
      } else if (lift.type.family === 'cabin') {
        const door = doorGeometry(lift);
        doorHalf = door.half;
        doors = new THREE.InstancedMesh(door.leaf, this.structMat, lift.carriers.length * 2);
        doors.frustumCulled = false;
        group.add(doors);
      }
      this.liftViews.set(lift.id, { lift, group, carriers, hoods, bars, doors, doorHalf, version: lift.version });
    }

    this.paddleList = game.lifts.flatMap((lift) => gatePaddles(lift).map((p) => ({ lift, p })));

    // Buildings are few and cheap: rebuild them all.
    while (this.structures.children.length) this.disposeGroup(this.structures.children[0] as THREE.Group);
    for (const b of game.buildings) {
      const lift = Math.abs(b.id * 2654435761) % 6;
      const g = this.addModel(this.structures, buildingModel(b.type.key, [0xd94a3d, 0xf2a03d, 0x2f9c95, 0x3d7dd9, 0xe06c9f, 0x6aa84f][lift], b.level));
      g.position.set(b.x, b.y, b.z);
      g.rotation.y = b.rot;
    }

    // Car parks: each one painted to fit its size (and draped over the ground as it now lies).
    for (const mesh of this.lotViews.values()) disposeLotMesh(mesh);
    this.lotViews.clear();
    for (const lot of game.lots) {
      const mesh = lotMesh(lot, (x, z) => this.terrain.heightAt(x, z));
      this.scene.add(mesh);
      this.lotViews.set(lot.id, mesh);
      this.addModel(this.structures, lotProps(lot, (x, z) => this.terrain.heightAt(x, z)));
    }

    // Parked cars: one instance per bay, drawn only where traffic says a car is standing.
    if (this.cars) {
      this.scene.remove(this.cars);
      this.cars.dispose();
      this.cars = null;
    }
    const bayCount = game.lots.reduce((n, l) => n + l.bays, 0);
    if (bayCount) {
      const m = new THREE.InstancedMesh(carGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), bayCount);
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      this.cars = m;
      this.scene.add(m);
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
      // A glade has no edges to mark, just a pair of poles at the way in; a cat track has poles
      // down one side, further apart.
      const step = p.length / (p.n - 1);
      const every = run.kind === 'glade' ? p.n : Math.max(4, Math.round((run.kind === 'track' ? 40 : 26) / step));
      for (let i = 2; i < p.n - 1; i += every) {
        for (const side of run.kind === 'track' ? [1] : [-1, 1]) {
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
    this.syncRunProps();
    this.ground.redraw();
    this.syncMoguls();
  }

  /** Park features, floodlights, snow guns and winch anchors along the runs. */
  private syncRunProps() {
    for (const child of [...this.runProps.children]) {
      this.runProps.remove(child);
      (child as THREE.InstancedMesh).dispose?.();
    }
    this.plumes = null;
    type Spot = { x: number; z: number; rot: number; y?: number; tilt?: number };
    const kickers: Spot[] = [], rails: Spot[] = [], boxes: Spot[] = [], lights: Spot[] = [], guns: Spot[] = [], anchors: Spot[] = [];
    const smp = newRunSample();
    for (const run of this.game.runs) {
      for (const f of run.features) {
        run.at(f.s, smp);
        const spot: Spot = { x: smp.x - smp.tz * f.off, z: smp.z + smp.tx * f.off, rot: Math.atan2(smp.tx, smp.tz) };
        // A feature is shaped on the slope, not level: lay it along the snow between its two ends
        // (a kicker from the foot of its take-off to the lip, a rail or box from end to end).
        const from = f.kind === 'kicker' ? -KICKER_RUN_IN : -4.2, to = f.kind === 'kicker' ? 0 : 4.2;
        const ha = this.terrain.heightAt(spot.x + smp.tx * from, spot.z + smp.tz * from), hb = this.terrain.heightAt(spot.x + smp.tx * to, spot.z + smp.tz * to);
        spot.tilt = Math.atan2(ha - hb, to - from);
        spot.y = ha + ((hb - ha) * -from) / (to - from);
        (f.kind === 'kicker' ? kickers : f.kind === 'rail' ? rails : boxes).push(spot);
      }
      const edge = run.width * 0.5 + 2.5;
      if (run.lit) {
        for (let d = 14, n = 0; d < run.length - 6; d += 44, n++) {
          run.at(d, smp);
          const side = n % 2 ? 1 : -1;
          // Lamp arm points back across the piste.
          lights.push({ x: smp.x - smp.tz * edge * side, z: smp.z + smp.tx * edge * side, rot: Math.atan2(smp.tz * side, -smp.tx * side) });
        }
      }
      if (run.snowmaking) {
        for (let d = 30; d < run.length - 10; d += 68) {
          run.at(d, smp);
          guns.push({ x: smp.x + smp.tz * edge, z: smp.z - smp.tx * edge, rot: Math.atan2(-smp.tz, smp.tx) });
        }
      }
      if (run.winch) {
        run.at(0, smp);
        anchors.push({ x: smp.x - smp.tx * 5, z: smp.z - smp.tz * 5, rot: 0 });
      }
    }
    const place = (geo: THREE.BufferGeometry, spots: Spot[], mat: THREE.Material = this.structMat, shadow = true) => {
      if (!spots.length) return null;
      const m = new THREE.InstancedMesh(geo, mat, spots.length);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      spots.forEach((sp, i) => {
        this.dummy.position.set(sp.x, sp.y ?? this.terrain.heightAt(sp.x, sp.z), sp.z);
        // (Turned to face down the run first, then tipped forward with the slope.)
        this.dummy.rotation.set(sp.tilt ?? 0, sp.rot, 0, 'YXZ');
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        m.setMatrixAt(i, this.dummy.matrix);
      });
      this.dummy.rotation.set(0, 0, 0, 'XYZ');
      m.computeBoundingSphere();
      this.runProps.add(m);
      return m;
    };
    place(kickerGeometry(), kickers);
    place(railGeometry(), rails);
    place(boxGeometry(), boxes);
    place(anchorGeometry(), anchors);
    const fl = floodlightGeometry();
    place(fl.pole, lights);
    place(fl.lamp, lights, this.glowMat, false);
    const sg = snowGunGeometry();
    place(sg.gun, guns);
    this.plumes = place(sg.plume, guns, this.plumeMat, false);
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
    const m = new THREE.InstancedMesh(this.mogulGeo, this.mogulMat, spots.length);
    m.receiveShadow = true;
    m.castShadow = true;
    const d = this.dummy;
    d.rotation.order = 'YXZ';
    const t = this.terrain;
    spots.forEach((s, i) => {
      // Lie each bump on the ground it is actually on: the terrain is faceted, so the slope under a
      // bump is rarely the run's average pitch, and a bump tilted to that digs one edge in and
      // leaves the other hanging. Fit it to the heights at its own four edges instead.
      const fx = Math.sin(s.angle), fz = Math.cos(s.angle);
      const front = t.heightAt(s.x + fx * s.halfL, s.z + fz * s.halfL), back = t.heightAt(s.x - fx * s.halfL, s.z - fz * s.halfL);
      const right = t.heightAt(s.x + fz * s.halfW, s.z - fx * s.halfW), left = t.heightAt(s.x - fz * s.halfW, s.z + fx * s.halfW);
      const y = Math.min(t.heightAt(s.x, s.z), (front + back + left + right) / 4);
      d.position.set(s.x, y - 0.04, s.z);
      d.rotation.set(Math.atan2(back - front, 2 * s.halfL), s.angle, Math.atan2(right - left, 2 * s.halfW));
      d.scale.set(s.halfW, s.h * MOGUL_MAX_H + 0.05, s.halfL);
      d.updateMatrix();
      m.setMatrixAt(i, d.matrix);
    });
    d.rotation.order = 'XYZ';
    d.rotation.set(0, 0, 0);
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
    if (f.moved) this.placeTrees();
    else if (f.dirty.length) {
      for (const i of f.dirty) this.treeMeshes[f.kind[i]].setMatrixAt(this.treeSlot[i], this.zero);
      for (const m of this.treeMeshes) m.instanceMatrix.needsUpdate = true;
      f.dirty.length = 0;
    }
    // Cleared rocks.
    const rocks = f.rocks;
    if (rocks.moved) this.placeRocks();
    else if (rocks.dirty.length) {
      for (const i of rocks.dirty) this.rockMeshes[rocks.shape[i]].setMatrixAt(this.rockSlot[i], this.zero);
      for (const m of this.rockMeshes) m.instanceMatrix.needsUpdate = true;
      rocks.dirty.length = 0;
    }

    if (this.cars) {
      const paint = [0xd94a3d, 0xf4f6f8, 0x2f3a4a, 0x3d7dd9, 0xb8c2cc, 0xf2c94c, 0x2f9c95, 0x8a93a0, 0xf4f6f8, 0x4a5261];
      const p = { x: 0, z: 0 };
      let n = 0;
      for (const lot of this.game.lots) {
        const bays = this.game.traffic.bays.get(lot.id);
        if (!bays) continue;
        for (let i = 0; i < bays.length && n < this.cars.instanceMatrix.count; i++) {
          if (bays[i] !== 2) continue;
          lot.bayPos(i, p);
          this.dummy.position.set(p.x, this.terrain.heightAt(p.x, p.z) + 0.2, p.z);
          this.dummy.rotation.set(0, lot.rot + lot.layout.bays[i].rot, 0);
          this.dummy.scale.set(1, 1, 1);
          this.dummy.updateMatrix();
          this.cars.setMatrixAt(n, this.dummy.matrix);
          this.cars.setColorAt(n, this.tmpC.setHex(paint[(lot.id * 7 + i * 13) % paint.length]));
          n++;
        }
      }
      this.cars.count = n;
      this.cars.instanceMatrix.needsUpdate = true;
      if (this.cars.instanceColor) this.cars.instanceColor.needsUpdate = true;
    }

    // Chairs and cabins.
    const d = this.dummy;
    const p: { x: number; y: number; z: number; heading?: number } = { x: 0, y: 0, z: 0 };
    for (const { lift, carriers, hoods, bars, doors, doorHalf } of this.liftViews.values()) {
      for (let i = 0; i < lift.carriers.length; i++) {
        const c = lift.carriers[i];
        if (c.parked) {
          // In the barn for the night.
          carriers.setMatrixAt(i, this.zero);
          hoods?.setMatrixAt(i, this.zero);
          bars?.setMatrixAt(i, this.zero);
          doors?.setMatrixAt(i * 2, this.zero);
          doors?.setMatrixAt(i * 2 + 1, this.zero);
          continue;
        }
        const u = c.u;
        lift.cablePoint(u, p);
        const yaw = p.heading ?? 0;
        d.position.set(p.x, p.y, p.z);
        d.rotation.set(0, yaw, 0);
        // A magic carpet's belt returns underneath, out of sight.
        d.scale.setScalar(lift.type.key === 'carpet' && u > lift.L ? 0 : 1);
        d.updateMatrix();
        carriers.setMatrixAt(i, d.matrix);
        d.scale.setScalar(1);
        const open = bars || hoods ? lift.barOpen(c) : 0;
        if (hoods) {
          // Bubbles lift as the chair comes into a terminal and close again on the way out.
          d.position.set(p.x + Math.sin(yaw) * HOOD_HINGE.z, p.y - lift.type.hang + HOOD_HINGE.y, p.z + Math.cos(yaw) * HOOD_HINGE.z);
          d.rotation.set(-open * 1.7, yaw, 0, 'YXZ');
          d.updateMatrix();
          hoods.setMatrixAt(i, d.matrix);
        }
        if (bars) {
          // The restraint bar comes down over the riders once they are away, and goes up before the top.
          d.position.set(p.x + Math.sin(yaw) * BAR_HINGE.z, p.y - lift.type.hang + BAR_HINGE.y, p.z + Math.cos(yaw) * BAR_HINGE.z);
          d.rotation.set(-open * 1.75, yaw, 0, 'YXZ');
          d.updateMatrix();
          bars.setMatrixAt(i, d.matrix);
        }
        if (doors) {
          // Two leaves, shut edge to edge out on the line and slid apart in the stations.
          const slide = doorHalf + lift.doorOpen(c) * DOOR_TRAVEL;
          d.rotation.set(0, yaw, 0);
          for (const sgn of [-1, 1]) {
            d.position.set(p.x + Math.sin(yaw) * slide * sgn, p.y, p.z + Math.cos(yaw) * slide * sgn);
            d.updateMatrix();
            doors.setMatrixAt(i * 2 + (sgn > 0 ? 1 : 0), d.matrix);
          }
        }
      }
      for (const mesh of [carriers, hoods, bars, doors]) if (mesh) mesh.instanceMatrix.needsUpdate = true;
    }

    // Guests.
    let colorDirty = false;
    const pool = game.skiers.pool;
    let loose = 0;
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
      const fallen = sk.state === St.Fallen || sk.state === St.Hurt || sk.state === St.Stuck;
      // On foot guests carry their gear and bob along; otherwise they are on their skis or board.
      const walking = (sk.state === St.Walk && sk.onFoot) || sk.state === St.Ticket;
      const step = walking ? sk.stride * 1.45 : 0;
      // (Somebody under an avalanche shows as an arm and a ski tip, if that.)
      d.position.set(sk.x, sk.y + (sk.inSled ? 1.45 : sk.buried ? -0.2 : fallen ? 0.5 : walking ? Math.abs(Math.sin(step)) * 0.26 : 0), sk.z);
      if (walking) d.rotation.set(0, sk.heading, Math.sin(step) * 0.07, 'YXZ');
      else if (sk.boarder) {
        // A boarder stands side-on to the way the board is going: riding, and skating along the
        // flat with one foot out too. Only on a chair (or flat on their back) do they face front.
        const skating = sk.state === St.Queue || sk.state === St.Load || sk.state === St.Walk;
        const push = skating ? Math.sin((sk.x + sk.z) * 1.7) : 0;
        d.rotation.set(sk.state === St.Ski ? sk.lean : push * 0.09, sk.heading - (sk.state === St.Ski || skating ? Math.PI / 2 : 0), fallen ? 1.35 : 0, 'YXZ');
        if (skating) d.position.y += Math.abs(push) * 0.1;
      }
      else d.rotation.set(fallen ? -1.35 : 0, sk.heading, sk.lean, 'YXZ');
      if (sk.inSled) {
        // Strapped into the rescue sled: flat on their back, feet first, lying along the tub.
        d.position.x += Math.sin(sk.heading) * SLED_LIE;
        d.position.z += Math.cos(sk.heading) * SLED_LIE;
        d.rotation.set(-1.5, sk.heading, 0, 'YXZ');
      }
      if (sk.air >= 0 && sk.state === St.Ski && sk.airKind === 'kicker') {
        // Airborne off a kicker: boarders spin a 360, skiers tuck back into a grab.
        if (sk.boarder) d.rotation.y += sk.air * Math.PI * 2;
        else d.rotation.x = -0.55 * Math.sin(sk.air * Math.PI);
      }
      d.scale.setScalar(1.22);
      d.updateMatrix();
      this.jacketMesh.setMatrixAt(i, d.matrix);
      this.hatMesh.setMatrixAt(i, d.matrix);
      // (Their skis or board go down with the patroller, not on their feet.)
      const gear = sk.inSled ? 4 : !sk.boarder && sk.lostSkis && !walking ? (sk.lostSkis >= 2 ? 4 : 5) : (walking ? 2 : 0) + (sk.boarder ? 1 : 0);
      for (let g = 0; g < this.gearMeshes.length; g++) this.gearMeshes[g].setMatrixAt(i, g === gear ? d.matrix : this.zero);
      // What came off is scattered a few metres round them, wherever it happened to stop.
      for (let k = 0; k < sk.lostSkis && loose < LOOSE_GEAR; k++, loose++) {
        for (const [mesh, salt] of [[this.looseSkis, 3], [this.loosePoles, 11]] as const) {
          const a = hash01(sk.id * 13 + k * 5 + salt) * Math.PI * 2, r = 2 + hash01(sk.id * 7 + k * 3 + salt) * 3.2;
          const gx = sk.x + Math.cos(a) * r, gz = sk.z + Math.sin(a) * r;
          d.position.set(gx, game.terrain.heightAt(gx, gz) + 0.08, gz);
          d.rotation.set(0, hash01(sk.id * 3 + k + salt) * Math.PI * 2, 0);
          d.scale.setScalar(1.22);
          d.updateMatrix();
          mesh.setMatrixAt(loose, d.matrix);
        }
      }
    }
    this.looseSkis.count = this.loosePoles.count = loose;
    if (loose) this.looseSkis.instanceMatrix.needsUpdate = this.loosePoles.instanceMatrix.needsUpdate = true;
    for (const m of [this.jacketMesh, this.hatMesh, ...this.gearMeshes]) m.instanceMatrix.needsUpdate = true;
    if (colorDirty) {
      this.jacketMesh.instanceColor!.needsUpdate = true;
      this.hatMesh.instanceColor!.needsUpdate = true;
    }

    // The snowcat fleet: parked at the shed, driving to a run, or grooming it.
    const fleet = game.groomers.cats;
    let cable = 0;
    for (let i = 0; i < Math.max(fleet.length, this.cats.length); i++) {
      const cat = fleet[i];
      if (cat && !this.cats[i]) {
        this.cats[i] = this.addModel(this.scene, snowcatModel());
        this.cats[i].scale.setScalar(1.1);
        this.catLights[i] = this.addHeadlights(this.cats[i]);
      }
      const g = this.cats[i];
      if (!g) continue;
      g.visible = !!cat;
      if (!cat) continue;
      g.position.set(cat.x, cat.y, cat.z);
      // Tilt with the slope so it sits on the snow rather than floating level.
      const fx = Math.sin(cat.heading), fz = Math.cos(cat.heading);
      const pitch = Math.atan2(this.terrain.heightAt(cat.x - fx * 4, cat.z - fz * 4) - this.terrain.heightAt(cat.x + fx * 4, cat.z + fz * 4), 8);
      g.rotation.set(pitch, cat.heading, 0, 'YXZ');
      // Headlights on whenever the cat is out of the shed; the pool and beam show up as it gets dark.
      const lights = this.catLights[i], out = cat.state !== 'parked';
      lights.lamps.material = out ? this.lampOn : this.lampOff;
      lights.pool.visible = out && this.glow > 0.02;
      lights.beam.visible = out && this.glow > 0.3;
      const run = cat.winched ? game.runById(cat.runId) : undefined;
      if (run) {
        // Winch cable from the anchor at the top of the run down to the cat.
        if (!this.cables[cable]) {
          const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
          this.cables[cable] = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x1c2230 }));
          this.cables[cable].frustumCulled = false;
          this.scene.add(this.cables[cable]);
        }
        const line = this.cables[cable++];
        const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const p = run.plan;
        const ax = p.x[0] - p.tx[0] * 5, az = p.z[0] - p.tz[0] * 5;
        pos.setXYZ(0, ax, this.terrain.heightAt(ax, az) + 4.2, az);
        pos.setXYZ(1, cat.x, cat.y + 3.4, cat.z);
        pos.needsUpdate = true;
        line.visible = true;
      }
    }
    for (let i = cable; i < this.cables.length; i++) this.cables[i].visible = false;

    // Buses and cars on the road.
    let nCars = 0, nBuses = 0;
    for (const v of game.traffic.vehicles) {
      const mesh = v.kind === 'bus' ? this.roadBuses : this.roadCars;
      const i = v.kind === 'bus' ? nBuses : nCars;
      if (i >= mesh.instanceMatrix.count) continue;
      d.position.set(v.x, v.y + 0.25, v.z);
      d.rotation.set(0, v.heading, 0);
      d.scale.setScalar(v.kind === 'bus' ? 1 : 1.25);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      if (v.kind === 'car') {
        mesh.setColorAt(i, this.tmpC.setHex(v.color));
        nCars++;
      } else nBuses++;
    }
    this.roadCars.count = nCars;
    this.roadBuses.count = nBuses;
    this.roadCars.instanceMatrix.needsUpdate = true;
    this.roadBuses.instanceMatrix.needsUpdate = true;
    if (this.roadCars.instanceColor) this.roadCars.instanceColor.needsUpdate = true;

    // The crew: snowmobiles parked at base or left at a post, with a rider only while they are being
    // ridden, and operators on foot walking to the job, working at a lift, or walking back.
    const crew = game.crew.sleds;
    let nRiders = 0, nOps = 0;
    for (let i = 0; i < Math.min(80, crew.length); i++) {
      const s = crew[i];
      d.position.set(s.x, s.y, s.z);
      d.rotation.set(0, s.heading, 0);
      d.scale.setScalar(1.15);
      d.updateMatrix();
      this.sleds.setMatrixAt(i, d.matrix);
      if (s.duty === 'riding') this.riders.setMatrixAt(nRiders++, d.matrix);
      else if (s.duty === 'toWork' || s.duty === 'toSled' || (s.duty === 'working' && !s.inside)) {
        const walking = s.duty !== 'working';
        const stride = walking ? (s.ox + s.oz) * 1.5 : 0;
        d.position.set(s.ox, game.surfaceAt(s.ox, s.oz) + (walking ? Math.abs(Math.sin(stride)) * 0.24 : 0), s.oz);
        d.rotation.set(0, s.oHeading, walking ? Math.sin(stride) * 0.07 : 0, 'YXZ');
        d.scale.setScalar(1.18);
        d.updateMatrix();
        this.operators.setMatrixAt(nOps++, d.matrix);
      }
    }
    this.sleds.count = Math.min(80, crew.length);
    this.riders.count = nRiders;
    this.operators.count = nOps;
    this.riders.instanceMatrix.needsUpdate = true;
    this.operators.instanceMatrix.needsUpdate = true;
    this.sleds.instanceMatrix.needsUpdate = true;

    // Gate paddles: turnstiles swing aside for each pass, timing gates drop open as a chair goes by.
    let nPaddles = 0;
    for (const { lift, p } of this.paddleList) {
      if (nPaddles >= 240) break;
      const left = p.kind === 'time' ? lift.gate : lift.scan[p.index];
      const span = p.kind === 'time' ? GATE_OPEN : SCAN_OPEN;
      // Snap open, hold, then ease shut over the last third.
      const open = left <= 0 ? 0 : Math.min(1, (left / span) * 3);
      d.position.set(p.x, p.y, p.z);
      d.rotation.set(0, p.rot - open * 1.45, 0);
      d.scale.set(p.len, 1, 1);
      d.updateMatrix();
      this.paddles.setMatrixAt(nPaddles++, d.matrix);
    }
    this.paddles.count = nPaddles;
    this.paddles.instanceMatrix.needsUpdate = true;

    // Animal tracks: redrawn only when a print is added or they have weathered a little.
    if (game.wildlife.trackStamp !== this.trackStamp) {
      this.trackStamp = game.wildlife.trackStamp;
      const grad = { gx: 0, gz: 0 };
      for (const kind of ['wombat', 'kangaroo', 'emu'] as Species[]) {
        const mesh = this.trackMeshes[kind];
        const list = game.wildlife.tracks[kind];
        const n = Math.min(list.length, mesh.instanceMatrix.count);
        for (let i = 0; i < n; i++) {
          const t = list[i];
          // Lie the print on the slope: tilt it to the ground's normal, then turn it to the heading.
          this.terrain.gradient(t.x, t.z, grad, 1.5);
          this.tmpN.set(-grad.gx, 1, -grad.gz).normalize();
          this.tmpF.set(Math.sin(t.heading), 0, Math.cos(t.heading));
          this.tmpF.addScaledVector(this.tmpN, -this.tmpF.dot(this.tmpN)).normalize();
          this.tmpR.crossVectors(this.tmpN, this.tmpF);
          this.tmpM.makeBasis(this.tmpR, this.tmpN, this.tmpF);
          this.tmpM.setPosition(t.x, this.terrain.heightAt(t.x, t.z) + 0.07, t.z);
          mesh.setMatrixAt(i, this.tmpM);
          const s = Math.max(0, Math.min(1, t.strength * 1.6));
          mesh.setColorAt(i, this.tmpC.setRGB(1 - 0.3 * s, 1 - 0.24 * s, 1 - 0.1 * s));
        }
        mesh.count = n;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    // Wildlife: wombats waddle, kangaroos hop, emus stride; birds wheel overhead until dusk.
    const seenFauna: Record<string, number> = { wombat: 0, kangaroo: 0, emu: 0, cockatoo: 0, rosella: 0 };
    for (const a of game.wildlife.animals) {
      const mesh = this.fauna[a.kind];
      const i = seenFauna[a.kind];
      if (i >= mesh.instanceMatrix.count) continue;
      const moving = a.state !== 'graze';
      const hop = a.kind === 'kangaroo' && moving ? Math.abs(Math.sin(a.gait * (a.state === 'flee' ? 0.3 : 0.45))) * (a.state === 'flee' ? 2.4 : 1.3)
        : a.kind === 'emu' && moving ? Math.abs(Math.sin(a.gait * 0.9)) * 0.25 : 0;
      d.position.set(a.x, a.y + hop, a.z);
      // Grazing roos lean down to the grass; a wombat rolls from side to side as it walks.
      d.rotation.set(a.kind === 'kangaroo' ? (moving ? -0.12 : 0.34) : 0, a.heading, a.kind === 'wombat' && moving ? Math.sin(a.gait * 2.4) * 0.09 : 0, 'YXZ');
      d.scale.setScalar(a.kind === 'wombat' ? 1.3 : 1.2);
      d.updateMatrix();
      mesh.setMatrixAt(i, d.matrix);
      seenFauna[a.kind] = i + 1;
    }
    if (game.wildlife.birdsOut) {
      for (const b of game.wildlife.birds) {
        const mesh = this.fauna[b.kind];
        const i = seenFauna[b.kind];
        if (i >= mesh.instanceMatrix.count) continue;
        const beat = Math.sin(b.flap * Math.PI * 2);
        d.position.set(b.x, b.y + beat * 0.3, b.z);
        d.rotation.set(0, b.heading, beat * 0.32, 'YXZ');
        d.scale.set(1.7 * (0.72 + 0.28 * Math.abs(Math.cos(b.flap * Math.PI * 2))), 1.7, 1.7);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        seenFauna[b.kind] = i + 1;
      }
    }
    for (const k of Object.keys(this.fauna) as (Species | BirdKind)[]) {
      this.fauna[k].count = seenFauna[k];
      this.fauna[k].instanceMatrix.needsUpdate = true;
    }

    // Ski patrol: each patroller with the rescue sled they tow, or the dog that works with them.
    let pats = 0, sleds = 0, dogs = 0;
    const now = performance.now() / 1000;
    for (const pt of game.patrol.team) {
      if (pt.state === 'off' || pats >= 12) continue;
      const riding = pt.state === 'ride';
      d.position.set(pt.x, pt.y, pt.z);
      d.rotation.set(0, pt.heading, 0);
      d.scale.setScalar(1.22);
      d.updateMatrix();
      this.patrolMesh.setMatrixAt(pats++, d.matrix);
      const fx = Math.sin(pt.heading), fz = Math.cos(pt.heading);
      // A patroller with a sled always has it in tow (it hangs on the back of the chair for the
      // ride up); a dog handler gets theirs out when there is somebody to bring down.
      if (pt.kit === 'sled' ? !riding : pt.state === 'tow') this.sledMesh.setMatrixAt(sleds++, d.matrix);
      if (pt.kit === 'dog') {
        // The dog runs a few lengths ahead, sits at heel when they stop, and rides the chair beside them.
        // On a chair it has the seat beside them if there is one going spare, and otherwise rides
        // on their lap; beside a T-bar or a carpet it runs up the hill.
        const spot = game.patrol.dogSpot(pt);
        const moving = spot === 'lead' || spot === 'alongside';
        const lap = spot === 'lap';
        const lead = spot === 'lead' ? 5.5 : lap ? 0.95 : 0, side = spot === 'lead' || lap ? 0 : spot === 'seat' ? DOG_SEAT : 2.1;
        const dx = pt.x + fx * lead + fz * side, dz = pt.z + fz * lead - fx * side;
        const bound = moving ? Math.abs(Math.sin(now * 11 + pt.id)) : 0;
        d.position.set(dx, (lap ? pt.y + LAP_HEIGHT : spot === 'seat' ? pt.y + SEAT_HEIGHT : game.surfaceAt(dx, dz)) + bound * 0.45, dz);
        // (Across their knees it lies side-on, head over one arm.)
        d.rotation.set(moving ? -0.25 + bound * 0.35 : spot === 'seat' || pt.state === "post" ? -0.28 : 0, pt.heading + (lap ? Math.PI / 2 : 0), 0, "YXZ");
        d.scale.setScalar(lap ? 1.05 : spot === 'seat' ? 1.1 : 1.25);
        d.updateMatrix();
        this.dogMesh.setMatrixAt(dogs++, d.matrix);
      }
    }
    this.patrolMesh.count = pats;
    this.sledMesh.count = sleds;
    this.dogMesh.count = dogs;
    for (const mesh of [this.patrolMesh, this.sledMesh, this.dogMesh]) mesh.instanceMatrix.needsUpdate = true;

    // "SLOW" banners: rebuilt when the runs change.
    let bkey = '';
    for (const r of game.runs) if (r.banners.length) bkey += `${r.id}:${r.banners.map((b) => Math.round(b.s)).join(',')};`;
    if (bkey !== this.bannersShown) {
      this.bannersShown = bkey;
      let n = 0;
      const bs = this.slideSample;
      for (const r of game.runs) {
        for (const b of r.banners) {
          if (n >= BANNERS) break;
          r.at(b.s, bs);
          const x = bs.x - bs.tz * b.off, z = bs.z + bs.tx * b.off;
          d.position.set(x, game.terrain.heightAt(x, z), z);
          // Square across the run, facing the skiers coming down.
          d.rotation.set(0, Math.atan2(-bs.tx, -bs.tz), 0);
          d.scale.setScalar(1.15);
          d.updateMatrix();
          this.bannerMesh.setMatrixAt(n++, d.matrix);
        }
      }
      this.bannerMesh.count = n;
      this.bannerMesh.instanceMatrix.needsUpdate = true;
    }

    // Snowmen: they only change when somebody new is left out, or the season turns.
    const key = `${game.snowmen.length}:${game.snowmen[0]?.name ?? ''}:${game.snowmen[game.snowmen.length - 1]?.name ?? ''}`;
    if (key !== this.snowmenShown) {
      this.snowmenShown = key;
      const [body, hat, scarf] = this.snowmanMeshes;
      game.snowmen.forEach((s, i) => {
        d.position.set(s.x, game.terrain.heightAt(s.x, s.z), s.z);
        // Each one faces its own way, looking down towards the village.
        d.rotation.set(0, hash01(i * 5 + Math.round(s.x)) * 1.6 - 0.8, 0);
        d.scale.setScalar(1.25);
        d.updateMatrix();
        for (const m of this.snowmanMeshes) m.setMatrixAt(i, d.matrix);
        hat.setColorAt(i, this.tmpC.setHex(s.hat));
        scarf.setColorAt(i, this.tmpC.setHex(s.jacket));
      });
      for (const m of this.snowmanMeshes) {
        m.count = game.snowmen.length;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
      void body;
    }

    // Avalanches: a boiling front coming down the run, and the lumps it leaves behind.
    let lumps = 0, puffs = 0;
    const smp = this.slideSample;
    for (const sl of game.avalanches.slides) {
      const run = game.runById(sl.runId);
      if (!run) continue;
      const span = Math.max(1, sl.to - sl.from);
      // The debris melts back into the piste once the slide has stopped.
      const left = sl.done ? Math.max(0, 1 - sl.settled / DEBRIS_TIME) : 1;
      const n = Math.min(90, Math.round(span / 1.6));
      for (let i = 0; i < n && lumps < DEBRIS_LUMPS; i++) {
        const s = sl.from + ((i + 0.5) / n) * span;
        if (s > sl.front) break;
        const a = hash01(i * 3 + sl.id * 17), b = hash01(i * 7 + sl.id * 31 + 5);
        run.at(s, smp);
        const off = (a * 2 - 1) * sl.half * 0.92;
        const x = smp.x - smp.tz * off, z = smp.z + smp.tx * off;
        const size = (0.7 + b * 1.5) * (0.35 + 0.65 * left);
        d.position.set(x, game.terrain.heightAt(x, z) + size * 0.25, z);
        d.rotation.set(a * 6, b * 6, a * b * 6);
        d.scale.set(size * 1.3, size * 0.8, size * 1.1);
        d.updateMatrix();
        this.debrisMesh.setMatrixAt(lumps++, d.matrix);
      }
      // The cloud rides the front, and hangs for a few seconds after it stops.
      const cloud = sl.done ? Math.max(0, 1 - sl.settled / 4) : Math.min(1, sl.age * 1.5);
      if (cloud <= 0) continue;
      for (let j = 0; j < 22 && puffs < CLOUD_PUFFS; j++) {
        const a = hash01(j * 13 + sl.id * 7), b = hash01(j * 29 + sl.id * 3 + 1);
        const back = b * b * 26;
        const s = Math.max(sl.from, sl.front - back);
        run.at(s, smp);
        const off = (a * 2 - 1) * sl.half;
        const x = smp.x - smp.tz * off, z = smp.z + smp.tx * off;
        const billow = Math.sin(now * (2.2 + a * 2) + j) * 0.5 + 0.5;
        const size = (3.2 + b * 3.2 + billow * 1.4) * cloud * (1 - back / 60);
        d.position.set(x, game.terrain.heightAt(x, z) + 1.2 + size * 0.55 + billow * 0.9, z);
        d.rotation.set(now * 0.7 + j, now * 0.5 + a * 6, 0);
        d.scale.set(size, size * 0.8, size);
        d.updateMatrix();
        this.cloudMesh.setMatrixAt(puffs++, d.matrix);
      }
    }
    this.debrisMesh.count = lumps;
    this.cloudMesh.count = puffs;
    if (lumps) this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (puffs) this.cloudMesh.instanceMatrix.needsUpdate = true;

    // Snow guns throw a plume while they are making snow.
    if (this.plumes) this.plumes.visible = game.snowmakingOn && game.runs.some((r) => r.snowmaking && r.madeSnow < MADE_SNOW_MAX);

    // Repaint the snow when a run has visibly worn, been groomed, or a cat is working on it.
    if (++this.frame % 30 === 0 && (this.ground.wearChanged || game.surfaceVersion !== this.surfaceSeen)) {
      this.surfaceSeen = game.surfaceVersion;
      this.ground.redraw();
      this.syncMoguls();
    }

    // Weather: falling snow around the camera, and lit pistes and guests glowing after dark.
    const fallRate = game.weather.rate(game.hour);
    const rain = game.weather.raining;
    this.snowfall.visible = fallRate > 0 || rain;
    if (fallRate > 0 || rain) {
      this.snowUniforms.uTime.value = performance.now() / 1000;
      this.snowUniforms.uCenter.value.copy(this.focus);
      this.snowUniforms.uSize.value = this.renderer.getPixelRatio() * (rain ? 6.5 : fallRate > 1.5 ? 2.6 : 2.0);
      this.snowUniforms.uOpacity.value = rain ? 0.7 : fallRate > 1.5 ? 0.95 : 0.75;
      this.snowUniforms.uFall.value = rain ? 6 : 1;
      this.snowUniforms.uTint.value.setHex(rain ? 0x5f7aa6 : 0xffffff);
    }
    this.terrainMat.emissiveIntensity = this.glow * 0.95;
    this.guestMat.emissiveIntensity = this.glow * 0.32;
    this.poolMat.opacity = 0.2 + this.glow * 0.65;
    this.beamMat.opacity = this.glow * 0.16;

    if (Math.abs(game.hour - this.lastHour) > 0.02) this.setDaylight(game.hour);
    // Haze starts behind whatever the camera is looking at, however far out it is zoomed.
    const fog = this.scene.fog as THREE.Fog;
    fog.near = (this.focusDist * 1.15 + 500) * (1 - 0.45 * game.weather.cloud(game.hour));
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

    // Cloud cover greys the sky, dims the sun and flattens the light.
    const cloud = this.game.weather.cloud(hour);
    this.sun.intensity *= 1 - 0.62 * cloud;
    this.hemi.intensity *= 1 + 0.14 * cloud;
    const grey = new THREE.Color(0xaab4c2).multiplyScalar(0.35 + 0.65 * (1 - this.glow));
    const top = mix(a.top, b.top).clone().lerp(grey, cloud * 0.85).getStyle();
    const botC = mix(a.bot, b.bot).clone().lerp(grey.clone().multiplyScalar(1.18), cloud * 0.8);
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
      // The mouth of a terminal is part of the station, not a tower of its own.
      if (s[i].role === 'mouth') continue;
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

  /** A ribbon along a road being drawn: grey where it works, red from where it gets too steep. */
  showRoadPreview(plan: RoadPlan | null, pts: Vec2[] = []) {
    if (!plan) {
      this.previewMesh.visible = false;
      return;
    }
    const b = new MeshBuilder();
    const t = this.terrain, s = plan.samples;
    const at = (i: number, side: number): [number, number, number] => {
      const a = s[Math.max(0, i - 1)], c = s[Math.min(s.length - 1, i + 1)];
      const len = Math.hypot(c.x - a.x, c.z - a.z) || 1;
      const x = s[i].x - ((c.z - a.z) / len) * side, z = s[i].z + ((c.x - a.x) / len) * side;
      return [x, t.heightAt(x, z) + 1.1, z];
    };
    for (let i = 0; i < s.length - 1; i++) {
      const bad = plan.badFrom >= 0 && i >= plan.badFrom;
      b.quad(at(i, -ROAD_WIDTH / 2), at(i, ROAD_WIDTH / 2), at(i + 1, ROAD_WIDTH / 2), at(i + 1, -ROAD_WIDTH / 2), bad ? 0xff7d7d : 0x6d7686);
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
    this.showLotPreview(null);
  }

  /** A car park being laid out: painted as it would be, washed green or red. `replaces` hides the one being resized. */
  showLotPreview(spec: LotSpec | null, valid = true, replaces = -1) {
    for (const [id, mesh] of this.lotViews) mesh.visible = !spec || id !== replaces;
    if (this.lotPreview) {
      disposeLotMesh(this.lotPreview);
      this.lotPreview = null;
    }
    if (!spec) return;
    const lot = new Lot({ id: -1, name: '', open: true, ...spec });
    this.lotPreview = lotMesh(lot, (x, z) => this.terrain.heightAt(x, z), valid ? 'rgba(61,220,132,0.28)' : 'rgba(255,93,93,0.45)', 0.4);
    this.lotPreview.renderOrder = 3;
    this.scene.add(this.lotPreview);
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
  // A low-poly heightfield of the mogul profile over its unit footprint: +Z is downhill.
  const NA = 12, NB = 8;
  const pos: number[] = [], col: number[] = [];
  const loose = new THREE.Color(0xf7faff), ice = new THREE.Color(0xc4d2e8), c = new THREE.Color();
  const vert = (i: number, j: number) => {
    const a = -1 + (2 * i) / NA, b = -1 + (2 * j) / NB;
    return [b, mogulProfile(a, b), a] as const;
  };
  for (let i = 0; i < NA; i++) {
    for (let j = 0; j < NB; j++) {
      const p00 = vert(i, j), p10 = vert(i + 1, j), p01 = vert(i, j + 1), p11 = vert(i + 1, j + 1);
      for (const tri of [[p00, p11, p01], [p00, p10, p11]]) {
        // Past the crest the face drops away downhill: that is the scraped, icy side.
        const a = (tri[0][2] + tri[1][2] + tri[2][2]) / 3, y = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
        c.copy(loose).lerp(ice, a > 0.45 ? 0.8 : y < 0.12 ? 0.3 : 0);
        for (const v of tri) {
          pos.push(v[0], v[1], v[2]);
          col.push(c.r, c.g, c.b);
        }
      }
    }
  }
  // A skirt round the rim, dropping below the base: where a crease in the ground runs under a
  // bump, the low side is filled with snow rather than showing daylight.
  const rim: (readonly [number, number, number])[] = [];
  for (let i = 0; i <= NA; i++) rim.push(vert(i, 0));
  for (let j = 1; j <= NB; j++) rim.push(vert(NA, j));
  for (let i = NA - 1; i >= 0; i--) rim.push(vert(i, NB));
  for (let j = NB - 1; j >= 0; j--) rim.push(vert(0, j));
  for (let k = 0; k < rim.length - 1; k++) {
    const a = rim[k], b = rim[k + 1];
    const lo = (v: readonly [number, number, number]) => [v[0] * 1.04, -0.9, v[2] * 1.04] as const;
    for (const tri of [[a, b, lo(b)], [a, lo(b), lo(a)]]) {
      for (const v of tri) {
        pos.push(v[0], v[1], v[2]);
        col.push(loose.r, loose.g, loose.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export const BUILDING_KEYS = Object.keys(BUILDING_TYPES);

/** Two boxes as one geometry (non-indexed, so they can share a draw call). */
function mergeBoxes(boxes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = boxes.map((b) => b.toNonIndexed());
  const n = parts.reduce((sum, b) => sum + b.getAttribute('position').count, 0);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const b of parts) {
    pos.set(b.getAttribute('position').array as Float32Array, o);
    nor.set(b.getAttribute('normal').array as Float32Array, o);
    o += b.getAttribute('position').count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

/** A soft oval of light, brightest just ahead of the cat and fading out to nothing at every edge. */
function headlightTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  // Drawn as a circle in a squashed frame so it fades to nothing at the sides and both ends.
  // Canvas top is the end nearest the cat.
  ctx.scale(1, 2);
  const g = ctx.createRadialGradient(32, 22, 2, 32, 28, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Alpha along a light beam: strong at the lamp (the cone's apex), gone by the far end. */
function beamFade(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, '#fff');
  g.addColorStop(1, '#000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(c);
}
