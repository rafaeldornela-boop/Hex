import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEX_ASSETS } from './repo-data';
import { DEFAULT_ROTATION_DEG, hexKey, type HexWorldState, type PlacedHex } from './hex-engine';
import { resolveTerrainTypeFromAssetName } from './terrain-engine';
import {
  ROAD_CATALOG,
  computeHexStepTrafficCost,
  computeHexTrafficPath,
  findRoadCommerceRoutes,
  getRoadPavingVisualProfile,
  type RoadLevel,
  type RoadMap,
} from './road-engine';

function assetIdx(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `Asset ${name} missing`);
  return idx;
}

function tile(
  q: number,
  r: number,
  assetName: string,
  owner: PlacedHex['owner'] = 'player',
  extra: Partial<PlacedHex> = {}
): PlacedHex {
  return {
    q,
    r,
    structureIndex: assetIdx(assetName),
    orientation: DEFAULT_ROTATION_DEG,
    owner,
    level: 1,
    terrainType: resolveTerrainTypeFromAssetName(assetName) ?? undefined,
    ...extra,
  };
}

function makeWorld(tiles: PlacedHex[]): HexWorldState {
  const hexes: Record<string, PlacedHex> = {};
  for (const t of tiles) {
    hexes[hexKey(t.q, t.r)] = t;
  }
  return {
    hexes,
    cash: 1000,
    totalBuilds: tiles.length,
    selectedHexKey: null,
  };
}

test('getRoadPavingVisualProfile defines distinct visual and PBR progression from Lv 1 Trilha to Lv 5 Via Comercial', () => {
  const levels: RoadLevel[] = [1, 2, 3, 4, 5];
  const profiles = levels.map((lv) => getRoadPavingVisualProfile(lv));

  const styles = new Set(profiles.map((p) => p.pavingStyle));
  const patterns = new Set(profiles.map((p) => p.surfacePattern));
  const labels = new Set(profiles.map((p) => p.pavingLabelPt));
  assert.equal(styles.size, 5, 'All 5 road levels must have unique pavingStyle');
  assert.equal(patterns.size, 5, 'All 5 road levels must have unique surfacePattern');
  assert.equal(labels.size, 5, 'All 5 road levels must have unique pavingLabelPt');

  const hexColorRe = /^#[0-9a-fA-F]{6}$/;
  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i];
    assert.match(p.surfaceColorHex, hexColorRe);
    assert.match(p.accentColorHex, hexColorRe);
    assert.match(p.edgeColorHex, hexColorRe);
    assert.match(p.curbColorHex, hexColorRe);
    assert.match(p.badgeBgHex, hexColorRe);
    assert.match(p.badgeTextHex, hexColorRe);
    assert.match(p.badgeBorderHex, hexColorRe);

    if (i > 0) {
      const prev = profiles[i - 1];
      assert.ok(p.widthScale > prev.widthScale, `Lv ${p.level} widthScale must exceed Lv ${prev.level}`);
      assert.ok(p.reliefScaleY > prev.reliefScaleY, `Lv ${p.level} reliefScaleY must exceed Lv ${prev.level}`);
      assert.ok(p.roughness < prev.roughness, `Lv ${p.level} roughness must decrease vs Lv ${prev.level}`);
      assert.ok(
        p.trafficCostMultiplier < prev.trafficCostMultiplier,
        `Lv ${p.level} trafficCostMultiplier must decrease vs Lv ${prev.level}`
      );
    }
  }

  assert.equal(profiles[0].hasWheelRuts, true);
  assert.equal(profiles[0].hasCurb, false);
  assert.equal(profiles[2].hasCurb, true);
  assert.equal(profiles[2].hasMilestones, true);
  assert.equal(profiles[3].hasCenterCrown, true);
  assert.equal(profiles[3].hasSideWalkways, true);
  assert.equal(profiles[4].hasGoldInlay, true);
  assert.equal(profiles[4].hasLanterns, true);
});

test('computeHexStepTrafficCost scales monotonically across paving tiers, terrain, elevation, bridges, and congestion', () => {
  const world = makeWorld([
    tile(0, 0, 'grass'),
    tile(1, 0, 'grass'),
    tile(0, 1, 'stone-mountain', 'player', { terrainType: 'mountain' }),
    tile(-1, 0, 'water', 'player', { terrainType: 'water' }),
    tile(-1, 1, 'bridge', 'player', { terrainType: 'water' }),
    tile(2, 0, 'grass'),
  ]);

  // Non-adjacent fails cleanly
  const nonAdj = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: 2, r: 0 },
    assets: HEX_ASSETS,
  });
  assert.equal(nonAdj.passable, false);
  assert.equal(nonAdj.cost, Number.POSITIVE_INFINITY);

  // Water without bridge is impassable; completed bridge is passable; unfinished bridge is impassable
  const waterStep = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: -1, r: 0 },
    assets: HEX_ASSETS,
  });
  assert.equal(waterStep.passable, false);

  const bridgeStep = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: -1, r: 1 },
    assets: HEX_ASSETS,
  });
  assert.equal(bridgeStep.passable, true);
  assert.equal(bridgeStep.isBridge, true);
  assert.ok(bridgeStep.cost < 1.0, `Completed bridge step (${bridgeStep.cost}) should be faster than off-road`);

  const unfinishedBridge = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: -1, r: 1 },
    assets: HEX_ASSETS,
    underConstructionKeys: new Set(['-1,1']),
  });
  assert.equal(unfinishedBridge.passable, false);

  // Monotonic cost drop across offroad -> Lv 1..5 on both flat grass and mountain climb
  const offroadFlat = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: 1, r: 0 },
    assets: HEX_ASSETS,
  });
  const offroadMountain = computeHexStepTrafficCost({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: 0, r: 1 },
    assets: HEX_ASSETS,
  });
  assert.ok(offroadMountain.cost > offroadFlat.cost * 2, 'Mountain climb off-road must cost >2x flat plains');
  assert.ok(offroadMountain.elevationSurcharge > 0, 'Climbing from flat to mountain adds elevation surcharge');

  let prevFlat = offroadFlat.cost;
  let prevMtn = offroadMountain.cost;
  for (const lv of [1, 2, 3, 4, 5] as RoadLevel[]) {
    const roads: RoadMap = {
      '1,0': { q: 1, r: 0, level: lv, owner: 'player' },
      '0,1': { q: 0, r: 1, level: lv, owner: 'player' },
    };
    const flatStep = computeHexStepTrafficCost({
      worldState: world,
      roads,
      from: { q: 0, r: 0 },
      to: { q: 1, r: 0 },
      assets: HEX_ASSETS,
    });
    const mtnStep = computeHexStepTrafficCost({
      worldState: world,
      roads,
      from: { q: 0, r: 0 },
      to: { q: 0, r: 1 },
      assets: HEX_ASSETS,
    });
    assert.ok(flatStep.cost < prevFlat, `Flat step Lv ${lv} (${flatStep.cost}) must beat previous (${prevFlat})`);
    assert.ok(mtnStep.cost < prevMtn, `Mountain step Lv ${lv} (${mtnStep.cost}) must beat previous (${prevMtn})`);
    assert.equal(flatStep.pavingStyle, ROAD_CATALOG[lv].visual.pavingStyle);
    assert.equal(flatStep.isPaved, lv >= 3);
    prevFlat = flatStep.cost;
    prevMtn = mtnStep.cost;
  }

  // Continuity bonus between two paved hexes
  const singlePaved = computeHexStepTrafficCost({
    worldState: world,
    roads: { '1,0': { q: 1, r: 0, level: 3, owner: 'player' } },
    from: { q: 0, r: 0 },
    to: { q: 1, r: 0 },
    assets: HEX_ASSETS,
  });
  const linkedPaved = computeHexStepTrafficCost({
    worldState: world,
    roads: {
      '0,0': { q: 0, r: 0, level: 3, owner: 'player' },
      '1,0': { q: 1, r: 0, level: 3, owner: 'player' },
    },
    from: { q: 0, r: 0 },
    to: { q: 1, r: 0 },
    assets: HEX_ASSETS,
  });
  assert.ok(linkedPaved.cost < singlePaved.cost, 'Continuous paved-to-paved link earns continuity discount');

  // Congestion slows overloaded Lv 1 Trilha while Lv 5 Via Comercial absorbs heavy volume
  const congestedTrilha = computeHexStepTrafficCost({
    worldState: world,
    roads: { '1,0': { q: 1, r: 0, level: 1, owner: 'player' } },
    from: { q: 0, r: 0 },
    to: { q: 1, r: 0 },
    assets: HEX_ASSETS,
    trafficVolumeByKey: { '1,0': 6 },
  });
  const sameVolTradeway = computeHexStepTrafficCost({
    worldState: world,
    roads: { '1,0': { q: 1, r: 0, level: 5, owner: 'player' } },
    from: { q: 0, r: 0 },
    to: { q: 1, r: 0 },
    assets: HEX_ASSETS,
    trafficVolumeByKey: { '1,0': 6 },
  });
  assert.ok(congestedTrilha.congestionFactor > 1.0, 'Overloaded Trilha should incur congestion');
  assert.equal(sameVolTradeway.congestionFactor, 1.0, 'Via Comercial absorbs volume 6 without congestion');
});

test('computeHexTrafficPath prefers paved Via Comercial bypass over shorter rough mountain shortcut', () => {
  // Direct path: (0,0) -> (1,0 mountain) -> (2,0) = 2 hops across unroaded mountain
  // Paved bypass: (0,0) -> (0,1) -> (1,1) -> (2,0) = 3 hops on Lv 5 Via Comercial
  const world = makeWorld([
    tile(0, 0, 'grass'),
    tile(1, 0, 'stone-mountain', 'player', { terrainType: 'mountain' }),
    tile(2, 0, 'grass'),
    tile(0, 1, 'grass'),
    tile(1, 1, 'grass'),
  ]);
  const roads: RoadMap = {
    '0,0': { q: 0, r: 0, level: 5, owner: 'player' },
    '0,1': { q: 0, r: 1, level: 5, owner: 'player' },
    '1,1': { q: 1, r: 1, level: 5, owner: 'player' },
    '2,0': { q: 2, r: 0, level: 5, owner: 'player' },
  };

  const path = computeHexTrafficPath({
    worldState: world,
    roads,
    from: { q: 0, r: 0 },
    to: { q: 2, r: 0 },
    assets: HEX_ASSETS,
  });

  assert.equal(path.reachable, true);
  assert.deepEqual(path.pathKeys, ['0,0', '0,1', '1,1', '2,0']);
  assert.equal(path.usesOffRoad, false);
  assert.equal(path.minRoadLevel, 5);
  assert.ok(path.speedMultiplier > 2.5, `Expected high speed multiplier on Via Comercial, got ${path.speedMultiplier}`);
  assert.ok(path.summaryPt.includes('Via Comercial'));

  // Without roads, Dijkstra takes the 2-hop shortcut or lower-cost grass bypass
  const offroadPath = computeHexTrafficPath({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: 2, r: 0 },
    assets: HEX_ASSETS,
  });
  assert.equal(offroadPath.reachable, true);
  assert.ok(offroadPath.totalCost > path.totalCost * 2.5, 'Unroaded path must cost far more than Via Comercial');

  // Strict maxCost blocks unreachable destinations cleanly
  const capped = computeHexTrafficPath({
    worldState: world,
    roads: {},
    from: { q: 0, r: 0 },
    to: { q: 2, r: 0 },
    assets: HEX_ASSETS,
    maxCost: 0.8,
  });
  assert.equal(capped.reachable, false);
});

test('findRoadCommerceRoutes exposes trafficCost and favors paved corridors over rough mountain trails', () => {
  const world = makeWorld([
    tile(0, 0, 'building-market'),
    tile(1, 0, 'stone-mountain', 'player', { terrainType: 'mountain' }),
    tile(2, 0, 'building-farm', 'player', { terrainType: 'fertile' }),
    tile(0, 1, 'grass'),
    tile(1, 1, 'grass'),
  ]);
  const roads: RoadMap = {
    '0,0': { q: 0, r: 0, level: 4, owner: 'player' },
    '1,0': { q: 1, r: 0, level: 1, owner: 'player' },
    '0,1': { q: 0, r: 1, level: 4, owner: 'player' },
    '1,1': { q: 1, r: 1, level: 4, owner: 'player' },
    '2,0': { q: 2, r: 0, level: 4, owner: 'player' },
  };

  const routes = findRoadCommerceRoutes({
    worldState: world,
    roads,
    originCoord: { q: 0, r: 0 },
    targetKeys: new Set(['2,0']),
    assets: HEX_ASSETS,
  });

  const route = routes['2,0'];
  assert.ok(route, 'Commerce route to farm must exist');
  assert.ok(route.trafficCost > 0 && Number.isFinite(route.trafficCost));
  assert.deepEqual(route.roadPathKeys, ['0,0', '0,1', '1,1', '2,0']);
  assert.equal(route.minRoadLevel, 4);
});

test('HexSceneController wires procedural paving textures and visual profiles cleanly', () => {
  const src = readFileSync(
    join(process.cwd(), 'components/game/HexSceneController.ts'),
    'utf8'
  );
  assert.ok(src.includes('getRoadPavingVisualProfile'));
  assert.ok(src.includes('getRoadPavingTextures'));
  assert.ok(src.includes('roadPavingTexturesByLevel'));
  assert.ok(src.includes('hasWheelRuts'));
  assert.ok(src.includes('hasSideWalkways'));
  assert.ok(src.includes('hasCenterCrown'));
});
