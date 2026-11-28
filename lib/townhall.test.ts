import test from 'node:test';
import assert from 'node:assert/strict';
import { HEX_ASSETS } from './repo-data';
import {
  BUILDING_CATALOG,
  STRATEGY_PALETTE_ORDER,
  getBuildingDefinition,
} from './buildings-catalog';
import { evaluateHexBuildOptions } from './build-rules';
import { hexKey, createStarterWorldState } from './hex-engine';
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

test('new game starts with Prefeitura + Vila and not with Castelo or legacy Casa', () => {
  const starterWorld = createStarterWorldState(HEX_ASSETS);
  assert.equal(HEX_ASSETS[starterWorld.hexes[hexKey(0, 0)].structureIndex]?.name, 'building-townhall');
  assert.equal(HEX_ASSETS[starterWorld.hexes[hexKey(-1, 0)].structureIndex]?.name, 'building-village');
  assert.equal(HEX_ASSETS[starterWorld.hexes[hexKey(0, 1)].structureIndex]?.name, 'building-village');
  const starterWorldAssets = Object.values(starterWorld.hexes).map(
    (t) => HEX_ASSETS[t.structureIndex]?.name
  );
  assert.equal(starterWorldAssets.includes('building-house'), false);
  assert.equal(starterWorldAssets.includes('building-castle'), false);

  const starterKingdom = createStarterKingdomState(HEX_ASSETS, 42026);
  const capital = starterKingdom.playerCapital ?? { q: 0, r: 0 };
  const playerTiles = Object.values(starterKingdom.worldState.hexes).filter(
    (t) => t.owner === 'player'
  );
  const playerAssets = playerTiles.map((t) => HEX_ASSETS[t.structureIndex]?.name);
  assert.equal(
    HEX_ASSETS[starterKingdom.worldState.hexes[hexKey(capital.q, capital.r)].structureIndex]?.name,
    'building-townhall'
  );
  assert.ok(playerAssets.includes('building-village'));
  assert.equal(playerAssets.includes('building-house'), false);
  assert.equal(playerAssets.includes('building-castle'), false);
});

test('Prefeitura can be built without Castelo, enforces single administrative seat, and persists on save/load', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const capital = state.playerCapital ?? { q: 0, r: 0 };

  // Demolish starter Prefeitura so we can test building it fresh without any Castelo in the kingdom
  const demStarter = demolishInKingdom(state, capital.q, capital.r, HEX_ASSETS);
  assert.equal(demStarter.removed, true);
  state = demStarter.nextState;

  // Find a free owned plains/fertile hex around player capital
  const freeTile = Object.values(state.worldState.hexes).find(
    (t) =>
      t.owner === 'player' &&
      (t.q !== capital.q || t.r !== capital.r) &&
      (t.terrainType === 'plains' || t.terrainType === 'fertile') &&
      HEX_ASSETS[t.structureIndex]?.name === 'grass'
  );
  assert.ok(freeTile, 'Starter kingdom should have a free owned plains/fertile hex');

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
  const secondFree = capital;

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
