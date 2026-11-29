import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEX_ASSETS } from './repo-data';
import { hexKey, DEFAULT_ROTATION_DEG, type PlacedHex } from './hex-engine';
import { getBuildingDefinition } from './buildings-catalog';
import { resolveTerrainTypeFromAssetName } from './terrain-engine';
import {
  getBuildingMaxLevel,
  getBuildingUpgradeTier,
} from './building-upgrade-engine';
import { computeBuildingChainAdjacency } from './adjacency-engine';
import {
  advanceKingdomTurn,
  buildInKingdom,
  createSandboxKingdomState,
  deserializeKingdomState,
  getConstructionAt,
  getExpansionAt,
  getKingdomEconomy,
  getKingdomMarket,
  installBuildingModuleInKingdom,
  serializeKingdomState,
  startExpansionInKingdom,
  upgradeBuildingInKingdom,
  type KingdomState,
} from './kingdom-engine';

function findAssetIndex(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `Asset ${name} missing`);
  return idx;
}

function makeTile(
  q: number,
  r: number,
  assetName: string,
  owner: PlacedHex['owner'] = 'player',
  level = 1,
  modules?: string[]
): PlacedHex {
  return {
    q,
    r,
    structureIndex: findAssetIndex(assetName),
    orientation: DEFAULT_ROTATION_DEG,
    owner,
    level,
    modules,
    terrainType: resolveTerrainTypeFromAssetName(assetName) ?? undefined,
  };
}

function makeSandbox(
  tiles: PlacedHex[],
  overrides: Partial<KingdomState> = {}
): KingdomState {
  const base = createSandboxKingdomState();
  const hexes: Record<string, PlacedHex> = {};
  for (const t of tiles) {
    hexes[hexKey(t.q, t.r)] = t;
  }
  return {
    ...base,
    worldState: {
      ...base.worldState,
      worldCols: undefined,
      worldRows: undefined,
      cash: 5000,
      hexes,
    },
    playerCapital: { q: 0, r: 0 },
    population: 20,
    resources: {
      wood: 800,
      stone: 800,
      food: 800,
      ore: 300,
      metal: 200,
      science: 100,
    },
    ...overrides,
    research: {
      unlocked: [
        'agriculture',
        'construction',
        'trade',
        'engineering',
        'mining',
      ],
      activeTechId: null,
      progressScience: 0,
      ...(overrides.research ?? {}),
    },
  };
}

test('calibrated buildTimeTurns match Simples (1-2t), Intermediárias (3t), and Grandes (4-5t)', () => {
  assert.equal(getBuildingDefinition('building-house').buildTimeTurns, 1);
  assert.equal(getBuildingDefinition('building-cabin').buildTimeTurns, 1);
  assert.equal(getBuildingDefinition('building-farm').buildTimeTurns, 2);
  assert.equal(getBuildingDefinition('building-dock').buildTimeTurns, 2);

  assert.equal(getBuildingDefinition('building-mill').buildTimeTurns, 3);
  assert.equal(getBuildingDefinition('building-watermill').buildTimeTurns, 3);
  assert.equal(getBuildingDefinition('building-market').buildTimeTurns, 3);
  assert.equal(getBuildingDefinition('building-wizard-tower').buildTimeTurns, 3);
  assert.equal(getBuildingDefinition('building-archery').buildTimeTurns, 3);

  assert.equal(getBuildingDefinition('building-village').buildTimeTurns, 4);
  assert.equal(getBuildingDefinition('building-port').buildTimeTurns, 4);
  assert.equal(getBuildingDefinition('building-castle').buildTimeTurns, 5);
});

test('construction, upgrade, module, and terrain-calibrated expansion timers count down turn-by-turn and persist across save/load', () => {
  let state = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'grass', 'player'),
    makeTile(0, 1, 'dirt', 'player'),
    makeTile(-1, 0, 'building-mill', 'player', 1),
    makeTile(1, -1, 'grass-forest', 'neutral'), // forest -> 3 turns expansion
    makeTile(0, -1, 'stone-mountain', 'neutral'), // mountain -> 4 turns expansion
  ]);
  // Give a farm at (0,1) first, already built, to test module build countdown
  state.worldState.hexes['0,1'] = makeTile(0, 1, 'building-farm', 'player', 2);

  // 1. Start Fazenda construction (2 turns)
  const buildRes = buildInKingdom(
    state,
    1,
    0,
    findAssetIndex('building-farm'),
    DEFAULT_ROTATION_DEG,
    HEX_ASSETS
  );
  assert.equal(buildRes.built, true);
  state = buildRes.nextState;
  const cBuild = getConstructionAt(state, 1, 0);
  assert.equal(cBuild?.turnsRemaining, 2);
  assert.equal(cBuild?.totalTurns, 2);

  // While under construction, new farm produces 0 food
  const econMid = getKingdomEconomy(state, HEX_ASSETS);
  const pendingFarmReport = econMid.buildingsByKey['1,0'];
  assert.equal(pendingFarmReport?.actualProduction.food ?? 0, 0);

  // 2. Start Moinho upgrade Lv I -> II (2 turns)
  const upgRes = upgradeBuildingInKingdom(state, -1, 0, HEX_ASSETS);
  assert.equal(upgRes.started, true);
  state = upgRes.nextState;
  const cUpg = getConstructionAt(state, -1, 0);
  assert.equal(cUpg?.kind, 'upgrade');
  assert.equal(cUpg?.turnsRemaining, 2);
  assert.equal(cUpg?.totalTurns, 2);

  // 3. Install module on farm at (0,1) (farm_fertilizer_compost = 2 turns)
  const modRes = installBuildingModuleInKingdom(state, 0, 1, 'farm_fertilizer_compost', HEX_ASSETS);
  assert.equal(modRes.started, true);
  state = modRes.nextState;
  const cMod = getConstructionAt(state, 0, 1);
  assert.equal(cMod?.kind, 'module');
  assert.equal(cMod?.moduleId, 'farm_fertilizer_compost');
  assert.equal(cMod?.turnsRemaining, 2);

  // 4. Start territorial expansions ((1,-1) = 2t, mountain (0,-1) = 4t)
  const expForest = startExpansionInKingdom(state, 1, -1, HEX_ASSETS);
  assert.equal(expForest.started, true);
  state = expForest.nextState;
  assert.equal(getExpansionAt(state, 1, -1)?.turnsRemaining, 2);

  const expMtn = startExpansionInKingdom(state, 0, -1, HEX_ASSETS);
  assert.equal(expMtn.started, true);
  state = expMtn.nextState;
  const mtnInitialTurns = getExpansionAt(state, 0, -1)?.turnsRemaining ?? 0;
  assert.ok(mtnInitialTurns >= 3, `Expected mountain expansion >= 3t, got ${mtnInitialTurns}`);

  // Advance 1 turn (clear any active event so turn 2 advances cleanly)
  const t1 = advanceKingdomTurn({ ...state, activeEvent: null }, HEX_ASSETS);
  state = { ...t1.nextState, activeEvent: null };
  assert.equal(getConstructionAt(state, 1, 0)?.turnsRemaining, 1);
  assert.equal(getConstructionAt(state, -1, 0)?.turnsRemaining, 1);
  assert.equal(getConstructionAt(state, 0, 1)?.turnsRemaining, 1);
  assert.equal(getExpansionAt(state, 1, -1)?.turnsRemaining, 1);
  assert.equal(getExpansionAt(state, 0, -1)?.turnsRemaining, mtnInitialTurns - 1);

  // Save & Load mid-progress: exact timers must be preserved
  const saved = serializeKingdomState(state);
  const loaded = deserializeKingdomState(saved, HEX_ASSETS.length);
  assert.ok(loaded !== null);
  assert.equal(getConstructionAt(loaded, 1, 0)?.turnsRemaining, 1);
  assert.equal(getConstructionAt(loaded, 1, 0)?.totalTurns, 2);
  assert.equal(getConstructionAt(loaded, -1, 0)?.turnsRemaining, 1);
  assert.equal(getConstructionAt(loaded, 0, 1)?.turnsRemaining, 1);
  assert.equal(getExpansionAt(loaded, 1, -1)?.turnsRemaining, 1);
  assert.equal(getExpansionAt(loaded, 0, -1)?.turnsRemaining, mtnInitialTurns - 1);

  // Advance 2nd turn: farm build, upgrade, module install, and (1,-1) expansion finish; mountain continues
  const t2 = advanceKingdomTurn({ ...loaded, activeEvent: null }, HEX_ASSETS);
  state = { ...t2.nextState, activeEvent: null };
  assert.equal(getConstructionAt(state, 1, 0), null);
  assert.equal(getConstructionAt(state, 0, 1), null);
  assert.equal(getConstructionAt(state, -1, 0), null);
  assert.equal(state.worldState.hexes['-1,0']?.level, 2);
  assert.deepEqual(state.worldState.hexes['0,1']?.modules, ['farm_fertilizer_compost']);
  assert.equal(state.worldState.hexes['1,-1']?.owner, 'player');
  assert.equal(getExpansionAt(state, 1, -1), null);
  assert.equal(getExpansionAt(state, 0, -1)?.turnsRemaining, mtnInitialTurns - 2);
});

test('Moinho Fluvial Lv III, new modules, watermill irrigation boost, milling capacity, and port trade bonus integrate end-to-end', () => {
  assert.equal(getBuildingMaxLevel('building-watermill'), 3);
  const wm3 = getBuildingUpgradeTier('building-watermill', 3);
  assert.ok(wm3 !== null);
  assert.equal(wm3.upgradeTimeTurns, 3);

  // Adjacent Moinho Fluvial Lv III + Sluice Gate boosts adjacent Farm
  const baseState = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-farm', 'player', 1),
    makeTile(1, -1, 'water', 'player', 1),
  ]);
  const adjBase = computeBuildingChainAdjacency({
    worldState: baseState.worldState,
    tile: baseState.worldState.hexes['1,0']!,
    assetName: 'building-farm',
    assets: HEX_ASSETS,
  });

  const boostedState = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-farm', 'player', 1),
    makeTile(1, -1, 'building-watermill', 'player', 3, ['watermill_sluice_channel']),
  ]);
  const adjBoosted = computeBuildingChainAdjacency({
    worldState: boostedState.worldState,
    tile: boostedState.worldState.hexes['1,0']!,
    assetName: 'building-farm',
    assets: HEX_ASSETS,
  });
  assert.ok(
    adjBoosted.netMultiplier > adjBase.netMultiplier,
    `Expected watermill irrigation boost (${adjBoosted.netMultiplier} > ${adjBase.netMultiplier})`
  );
  assert.ok(
    adjBoosted.notesPt.some((r) => /Irrigação do Moinho Fluvial/i.test(r)),
    'Expected Irrigação do Moinho Fluvial synergy note'
  );

  // Port Lv III + port_customs_house increases trade bonus percentage
  const portBase = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-port', 'player', 1),
  ]);
  const portUpgraded = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-port', 'player', 3, ['port_customs_house']),
  ]);
  const tradeBase = getKingdomMarket(portBase, HEX_ASSETS);
  const tradeUpgraded = getKingdomMarket(portUpgraded, HEX_ASSETS);
  assert.ok(tradeUpgraded.tradeBonusPercent > tradeBase.tradeBonusPercent);
});

test('HexSceneController exposes bespoke Fazenda/Moinho/Moinho Fluvial/Porto evolutions and multi-tone night illumination', () => {
  const sceneSource = readFileSync(
    join(process.cwd(), 'components/game/HexSceneController.ts'),
    'utf8'
  );
  for (const symbol of [
    'windowWarmGlowMat',
    'commerceGoldGlowMat',
    'arcaneBeaconGlowMat',
    'lightPoolsMesh',
    'createRadialGlowTexture',
    'focusOnCoord',
    "assetName === 'building-farm'",
    "assetName === 'building-mill'",
    "assetName === 'building-watermill'",
    "assetName === 'building-port'",
  ]) {
    assert.ok(
      sceneSource.includes(symbol),
      `HexSceneController.ts missing expected symbol: ${symbol}`
    );
  }
});
