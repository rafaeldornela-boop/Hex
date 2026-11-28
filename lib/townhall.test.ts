import test from 'node:test';
import assert from 'node:assert/strict';
import { HEX_ASSETS } from './repo-data';
import {
  BUILDING_CATALOG,
  STRATEGY_PALETTE_ORDER,
  getBuildingDefinition,
} from './buildings-catalog';
import { evaluateHexBuildOptions } from './build-rules';
import { hexKey } from './hex-engine';
import {
  advanceKingdomTurn,
  buildInKingdom,
  createStarterKingdomState,
  demolishInKingdom,
  deserializeKingdomState,
  getKingdomEconomy,
  serializeKingdomState,
} from './kingdom-engine';
import { computeTerritorialCapacity } from './territory-engine';

function idxOf(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `Expected asset ${name} in HEX_ASSETS`);
  return idx;
}

test('Prefeitura (building-townhall) is registered distinctly from Castelo Real and Vila', () => {
  const townhallIdx = idxOf('building-townhall');
  const townhallAsset = HEX_ASSETS[townhallIdx];
  assert.equal(townhallAsset.category, 'building');
  assert.equal(townhallAsset.modelPath, 'res://models/Hexagons/unit-house.glb');

  const def = getBuildingDefinition('building-townhall');
  assert.equal(def.labelPt, 'Prefeitura');
  assert.equal(def.role, 'capital');
  assert.equal(def.requiredTech, null);
  assert.equal(def.canRecruitUnits, false);
  assert.ok(STRATEGY_PALETTE_ORDER.includes('building-townhall'));

  assert.equal(BUILDING_CATALOG['building-castle'].labelPt, 'Castelo Real');
  assert.equal(BUILDING_CATALOG['building-castle'].canRecruitUnits, true);
  assert.equal(BUILDING_CATALOG['building-village'].labelPt, 'Vila');
  assert.equal(BUILDING_CATALOG['building-village'].role, 'housing');
});

test('Prefeitura can be built without Castelo, enforces single administrative seat, and persists on save/load', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const capital = state.playerCapital ?? { q: 0, r: 0 };

  // Find a free owned plains/fertile hex around player capital
  const freeTile = Object.values(state.worldState.hexes).find(
    (t) =>
      t.owner === 'player' &&
      (t.terrainType === 'plains' || t.terrainType === 'fertile') &&
      HEX_ASSETS[t.structureIndex]?.name === 'grass'
  );
  assert.ok(freeTile, 'Starter kingdom should have a free owned plains/fertile hex');

  // Remove Castelo Real to verify Prefeitura does NOT depend on Castelo to exist or function
  const demCastle = demolishInKingdom(state, capital.q, capital.r, HEX_ASSETS);
  assert.equal(demCastle.removed, true);
  state = demCastle.nextState;

  // Contextual build options should include Prefeitura
  const econBefore = getKingdomEconomy(state, HEX_ASSETS);
  const evalBefore = evaluateHexBuildOptions({
    worldState: state.worldState,
    resources: state.resources,
    unlockedTechs: state.research.unlocked,
    economy: econBefore,
    hasActiveConstructionAtCoord: false,
    q: freeTile.q,
    r: freeTile.r,
    assets: HEX_ASSETS,
  });
  assert.ok(
    evalBefore.options.some((o) => o.assetName === 'building-townhall'),
    'building-townhall should be offered on free owned plains/fertile hex'
  );

  // Build Prefeitura
  const townhallIdx = idxOf('building-townhall');
  const built = buildInKingdom(state, freeTile.q, freeTile.r, townhallIdx, 90, HEX_ASSETS);
  assert.equal(built.built, true, built.messagePt ?? undefined);
  state = built.nextState;

  // Cannot overlap another building on the same hex
  const overlap = buildInKingdom(
    state,
    freeTile.q,
    freeTile.r,
    idxOf('building-house'),
    90,
    HEX_ASSETS
  );
  assert.equal(overlap.built, false);

  // Cannot build a second Prefeitura on another free hex (even while first is under construction)
  const secondFree = Object.values(state.worldState.hexes).find(
    (t) =>
      t.owner === 'player' &&
      (t.q !== freeTile.q || t.r !== freeTile.r) &&
      (t.terrainType === 'plains' || t.terrainType === 'fertile') &&
      HEX_ASSETS[t.structureIndex]?.name === 'grass'
  );
  assert.ok(secondFree, 'Should have another free owned hex after demolishing castle');

  const secondAttempt = buildInKingdom(
    state,
    secondFree.q,
    secondFree.r,
    townhallIdx,
    90,
    HEX_ASSETS
  );
  assert.equal(secondAttempt.built, false);
  assert.match(secondAttempt.messagePt ?? '', /já possui uma Prefeitura/i);

  const evalSecond = evaluateHexBuildOptions({
    worldState: state.worldState,
    resources: state.resources,
    unlockedTechs: state.research.unlocked,
    economy: getKingdomEconomy(state, HEX_ASSETS),
    hasActiveConstructionAtCoord: false,
    q: secondFree.q,
    r: secondFree.r,
    assets: HEX_ASSETS,
  });
  assert.equal(
    evalSecond.options.some((o) => o.assetName === 'building-townhall'),
    false,
    'Second Prefeitura should not be offered when one already exists'
  );

  // Advance 2 turns to complete Prefeitura
  state = advanceKingdomTurn(state, HEX_ASSETS).nextState;
  state = advanceKingdomTurn(state, HEX_ASSETS).nextState;

  const completedEcon = getKingdomEconomy(state, HEX_ASSETS);
  const report = completedEcon.buildingsByKey[hexKey(freeTile.q, freeTile.r)];
  assert.ok(report, 'Prefeitura should have an inspection report');
  assert.equal(report.labelPt, 'Prefeitura');
  assert.equal(report.status, 'operating');
  assert.ok(report.effectiveHousingCapacity >= 6);

  // Territorial capacity includes +3 infrastructure bonus from Prefeitura
  const territory = computeTerritorialCapacity({
    worldState: state.worldState,
    population: completedEcon.population.current,
    unlockedTechs: state.research.unlocked,
    assets: HEX_ASSETS,
    playerCapital: state.playerCapital,
  });
  assert.ok(
    territory.anchorCoords.some((c) => c.q === freeTile.q && c.r === freeTile.r),
    'Prefeitura should act as a territorial anchor'
  );

  // Persistence round-trip
  const saved = serializeKingdomState(state);
  const loaded = deserializeKingdomState(saved, HEX_ASSETS.length);
  assert.ok(loaded, 'Saved state with Prefeitura should deserialize cleanly');
  const loadedTile = loaded.worldState.hexes[hexKey(freeTile.q, freeTile.r)];
  assert.equal(HEX_ASSETS[loadedTile.structureIndex]?.name, 'building-townhall');

  // Demolishing Prefeitura allows building a new one
  const dem = demolishInKingdom(loaded, freeTile.q, freeTile.r, HEX_ASSETS);
  assert.equal(dem.removed, true);
  const stateWithRes = {
    ...dem.nextState,
    resources: { ...dem.nextState.resources, wood: 100, stone: 100 },
  };
  const rebuilt = buildInKingdom(
    stateWithRes,
    secondFree.q,
    secondFree.r,
    townhallIdx,
    90,
    HEX_ASSETS
  );
  assert.equal(rebuilt.built, true, rebuilt.messagePt ?? undefined);
});
