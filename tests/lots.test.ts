import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game, type SaveData } from '../src/sim/game';
import { BUILDING_TYPES } from '../src/sim/buildings';
import { BAY_D, BAY_W, boxesOverlap, fitDepth, fitWidth, Lot, lotLayout, lotToLocal } from '../src/sim/lots';
import { MAIN_ROAD, nearestOnNetwork, ROAD_WIDTH } from '../src/sim/roads';
import { footBox, lotFromRoad, nearestRoad, resizeLot, snapStructure } from '../src/sim/snap';

describe('car park layout', () => {
  it('paints whole bays and rows into any size, and more of them into a bigger lot', () => {
    let last = 0;
    for (const [w, d] of [[30, 16], [42, 21], [60, 38], [90, 60]]) {
      const fw = fitWidth(w), fd = fitDepth(d);
      const L = lotLayout(fw, fd);
      expect(L.bays.length).toBe(L.perRow * L.rows);
      expect(L.bays.length).toBeGreaterThan(last);
      last = L.bays.length;
      for (const b of L.bays) {
        // Every bay sits inside the kerb and off the in and out lanes.
        expect(Math.abs(b.x) + BAY_W / 2).toBeLessThanOrEqual(L.outX - 3 + 1e-6);
        expect(Math.abs(b.z) + BAY_D / 2).toBeLessThanOrEqual(fd / 2 + 1e-6);
      }
      // No two bays overlap.
      for (let i = 0; i < L.bays.length; i++) {
        for (let j = i + 1; j < L.bays.length; j++) {
          const a = L.bays[i], b = L.bays[j];
          expect(Math.abs(a.x - b.x) >= BAY_W - 1e-6 || Math.abs(a.z - b.z) >= BAY_D - 1e-6).toBe(true);
        }
      }
    }
  });

  it('drives in one side and out the other', () => {
    const lot = new Lot({ id: 1, name: 'Test', open: true, x: 100, z: 50, rot: 0.7, w: fitWidth(50), d: fitDepth(40) });
    for (const i of [0, lot.bays >> 1, lot.bays - 1]) {
      const inPath = lot.pathIn(i), outPath = lot.pathOut(i);
      expect(Math.hypot(inPath[0].x - lot.entry().x, inPath[0].z - lot.entry().z)).toBeLessThan(1e-6);
      expect(Math.hypot(outPath[outPath.length - 1].x - lot.exit().x, outPath[outPath.length - 1].z - lot.exit().z)).toBeLessThan(1e-6);
      const bay = lot.bayPos(i);
      expect(Math.hypot(inPath[inPath.length - 1].x - bay.x, inPath[inPath.length - 1].z - bay.z)).toBeLessThan(1e-6);
    }
    expect(Math.hypot(lot.entry().x - lot.exit().x, lot.entry().z - lot.exit().z)).toBeGreaterThan(20);
  });
});

describe('laying out car parks', () => {
  it('only starts beside a road, faces it, and pays only for new ground when it grows', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    expect(lotFromRoad(game.roadNetwork, { x: -330, z: 430 }, { x: -300, z: 400 })).toBeNull();
    const spec = lotFromRoad(game.roadNetwork, { x: -300, z: 540 }, { x: -340, z: 520 })!;
    expect(spec).toBeTruthy();
    // The front edge runs along the road, just clear of it.
    const front = lotToLocal(spec, MAIN_ROAD[1].x, MAIN_ROAD[1].z);
    expect(front.z).toBeGreaterThan(0);
    const lot = game.addLot(spec);
    expect(lot.ok).toBe(true);
    const l = lot.item!;
    expect(nearestOnNetwork(game.roadNetwork, l.entry().x, l.entry().z).dist).toBeLessThan(ROAD_WIDTH);
    expect(l.connected).toBe(true);
    const bays = l.bays, cap = game.parkingCapacity;

    // Drag the far corner further out: more bays, and only the extra is charged.
    const bigger = resizeLot(l, { x: -360, z: 495 });
    const before = game.money;
    const res = game.resizeLot(l.id, bigger);
    expect(res.ok).toBe(true);
    expect(l.bays).toBeGreaterThan(bays);
    expect(game.parkingCapacity).toBeGreaterThan(cap);
    expect(before - game.money).toBeLessThan(l.cost);

    // Nothing else can be built on it.
    expect(game.addBuilding('hut', l.x, l.z, 0).ok).toBe(false);
    expect(game.addLot({ ...spec }).ok).toBe(false);
    // And a building cannot sit on the road.
    expect(game.addBuilding('toilet', -300, 551, 0).ok).toBe(false);
  });

  it('keeps parked cars when a car park shrinks, as far as they fit', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const lot = game.lots[0];
    const bays = game.traffic.bays.get(lot.id)!;
    for (let i = 0; i < 6; i++) bays[bays.length - 1 - i] = 2;
    game.money = 1e6;
    const smaller = resizeLot(lot, lotFromCornerFar(lot));
    expect(game.resizeLot(lot.id, smaller).ok).toBe(true);
    expect(lot.bays).toBeLessThan(bays.length);
    expect(lot.bays).toBeGreaterThanOrEqual(5);
    expect(game.traffic.parkedIn(lot.id)).toBe(Math.min(6, lot.bays));
  });

  it('loads saves from before car parks were laid out', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const save = JSON.parse(JSON.stringify(game.toSave())) as SaveData;
    const old = save.lots!.map((l) => ({ id: l.id, type: 'carpark', name: l.name, x: l.x, z: l.z, rot: 0, price: 0, open: true }));
    delete save.lots;
    save.buildings.push(...old);
    const again = Game.fromSave(save);
    expect(again.lots.length).toBe(2);
    expect(again.buildings.some((b) => (b.type as { key: string }).key === 'carpark')).toBe(false);
    expect(again.carParks.length).toBe(2);
    expect(again.parkingCapacity).toBeGreaterThan(100);
  });
});

/** A point that pulls the lot's far corner in to the smallest size. */
function lotFromCornerFar(lot: Lot) {
  const c = Math.cos(lot.rot), s = Math.sin(lot.rot);
  // Just inside the back-right corner: the front-left corner stays and the lot shrinks to it.
  const lx = -lot.w / 2 + 30, lz = -lot.d / 2 + 4;
  return { x: lot.x + lx * c + lz * s, z: lot.z - lx * s + lz * c };
}

describe('snapping', () => {
  it('turns a building to face a nearby road and lines it up on the road', () => {
    const game = new Game(DEMO_SEED);
    const fp = BUILDING_TYPES.cafe.foot;
    const s = snapStructure(fp, -300, 530, 0.3, game.roadNetwork, []);
    expect(s.to).toBe('road');
    // Its front (+z) points at the road.
    const road = nearestRoad(game.roadNetwork, s.x, s.z)!;
    const toRoad = { x: road.x - s.x, z: road.z - s.z };
    const len = Math.hypot(toRoad.x, toRoad.z);
    expect((Math.sin(s.rot) * toRoad.x + Math.cos(s.rot) * toRoad.z) / len).toBeGreaterThan(0.95);
    // Clear of the kerb, and buildable there.
    const box = footBox(fp, s.x, s.z, s.rot);
    expect(nearestOnNetwork(game.roadNetwork, box.x, box.z).dist).toBeGreaterThan(ROAD_WIDTH / 2 + fp.d / 2);
    expect(game.addBuilding('cafe', s.x, s.z, s.rot, { free: true }).ok).toBe(true);
    // Away from everything, nothing changes.
    expect(snapStructure(fp, -330, 300, 0.3, game.roadNetwork, [])).toEqual({ x: -330, z: 300, rot: 0.3, to: null });
  });

  it('squares a building up flush against its neighbour, in quarter turns', () => {
    const fp = BUILDING_TYPES.hut.foot;
    for (const turn of [0, 1, 2]) {
      const game = new Game(DEMO_SEED);
      const lodge = game.addBuilding('lodge', -330, 300, 0.4, { free: true }).item!;
      const s = snapStructure(fp, -330 + 26, 300 - 8, 0.1 + turn * Math.PI / 2, game.roadNetwork, game.footprints());
      expect(s.to).toBe('structure');
      const d = ((s.rot - lodge.rot) / (Math.PI / 2));
      expect(Math.abs(d - Math.round(d))).toBeLessThan(1e-9);
      expect(Math.round(d)).toBe(turn === 2 ? 2 : turn);
      const mine = footBox(fp, s.x, s.z, s.rot);
      expect(boxesOverlap(mine, lodge.box)).toBe(false);
      expect(boxesOverlap(mine, lodge.box, 5)).toBe(true);
      expect(game.addBuilding('hut', s.x, s.z, s.rot, { free: true }).ok).toBe(true);
      // A second hut dropped on the same spot snaps to the first one instead, never on top of it.
      const t = snapStructure(fp, s.x, s.z, s.rot, game.roadNetwork, game.footprints());
      expect(game.addBuilding('hut', t.x, t.z, t.rot, { free: true }).ok).toBe(true);
    }
  });
});
