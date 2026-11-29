import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEX_ASSETS } from './repo-data';
import { hexKey, DEFAULT_ROTATION_DEG, type PlacedHex } from './hex-engine';
import { resolveTerrainTypeFromAssetName } from './terrain-engine';
import { getBuildingDefinition } from './buildings-catalog';
import {
  evaluateBuildingUpgrade,
  getBuildingLevel,
  getBuildingMaxLevel,
  getBuildingUpgradeTier,
  getEffectiveBuildingStats,
} from './building-upgrade-engine';
import {
  BUILDING_MODULES,
  aggregateTileModuleEffects,
  evaluateBuildingModules,
  getModuleSlotsForBuilding,
  type BuildingModuleId,
} from './building-modules-engine';
import { computeTerritorialCapacity, computeHexInfluence } from './territory-engine';
import { syncAndEvolveCities } from './city-engine';
import { computeTurnEconomyBreakdown } from './economy-engine';
import {
  advanceKingdomTurn,
  buildInKingdom,
  createSandboxKingdomState,
  deserializeKingdomState,
  getConstructionAt,
  getKingdomEconomy,
  installBuildingModuleInKingdom,
  serializeKingdomState,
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
  overrides: Partial<KingdomState> & { unlockedTechs?: KingdomState['research']['unlocked'] } = {}
): KingdomState {
  const { unlockedTechs, ...restOverrides } = overrides;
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
      cash: 1500,
      hexes,
    },
    playerCapital: { q: 0, r: 0 },
    cities: [
      {
        id: 'city-0',
        name: 'Auróra',
        center: { q: 0, r: 0 },
        owner: 'player',
        foundedTurn: 1,
        level: 4,
        stageLabelPt: 'Cidade',
        developmentScore: 72,
        nextLevelScore: 96,
        localPopulation: 24,
        population: 24,
        housingCapacity: 32,
        growthPerTurn: 1,
        availableWorkers: 12,
        workersRequired: 8,
        workersAssigned: 8,
        urbanQualityScore: 6,
        primarySpecialization: null,
        specializations: [],
        districts: [],
        connectedCityIds: [],
        networkId: null,
        stabilityLabelPt: 'Estável',
        growthBonusPct: 0,
      },
    ],
    resources: {
      ...base.resources,
      wood: 500,
      stone: 400,
      food: 400,
      ore: 200,
      metal: 200,
      science: 200,
    },
    research: {
      ...base.research,
      unlocked: unlockedTechs ?? [
        'agriculture',
        'masonry',
        'mining',
        'construction',
        'trade',
        'engineering',
      ],
    },
    population: 12,
    ...restOverrides,
  };
}

test('Casa, Vila and Mansão expose coherent Nv I–III tiers, build times, requirements, and storage/quality progression', () => {
  assert.equal(getBuildingMaxLevel('building-house'), 3);
  assert.equal(getBuildingMaxLevel('building-village'), 3);
  assert.equal(getBuildingMaxLevel('unit-mansion'), 3);

  // Casa I -> II -> III
  assert.equal(getBuildingDefinition('building-house').buildTimeTurns, 1);
  const houseLv1 = getEffectiveBuildingStats('building-house', 1);
  const houseLv2 = getEffectiveBuildingStats('building-house', 2);
  const houseLv3 = getEffectiveBuildingStats('building-house', 3);
  assert.equal(houseLv1.housingCapacity, 6);
  assert.equal(houseLv2.housingCapacity, 10);
  assert.equal(houseLv3.housingCapacity, 14);
  assert.equal(houseLv1.storageBonus, 10);
  assert.equal(houseLv2.storageBonus, 25);
  assert.equal(houseLv3.storageBonus, 45);
  assert.equal(houseLv1.urbanQualityBonus, 0);
  assert.equal(houseLv2.urbanQualityBonus, 1);
  assert.equal(houseLv3.urbanQualityBonus, 3);
  assert.equal(houseLv2.influenceBonus, 0.5);
  assert.equal(houseLv3.influenceBonus, 1.0);
  assert.equal(getBuildingUpgradeTier('building-house', 2)?.upgradeTimeTurns, 2);
  assert.equal(getBuildingUpgradeTier('building-house', 3)?.upgradeTimeTurns, 3);
  assert.equal(getBuildingUpgradeTier('building-house', 2)?.requiredTech, 'construction');
  assert.equal(getBuildingUpgradeTier('building-house', 3)?.requiredTech, 'engineering');

  // Vila I -> II -> III
  assert.equal(getBuildingDefinition('building-village').buildTimeTurns, 4);
  const vilLv1 = getEffectiveBuildingStats('building-village', 1);
  const vilLv2 = getEffectiveBuildingStats('building-village', 2);
  const vilLv3 = getEffectiveBuildingStats('building-village', 3);
  assert.equal(vilLv1.housingCapacity, 10);
  assert.equal(vilLv2.housingCapacity, 16);
  assert.equal(vilLv3.housingCapacity, 22);
  assert.equal(vilLv1.production.gold, 4);
  assert.equal(vilLv2.production.gold, 6);
  assert.equal(vilLv3.production.gold, 9);
  assert.equal(vilLv2.adminCapacityBonus, 1);
  assert.equal(vilLv3.adminCapacityBonus, 2);
  assert.equal(vilLv2.influenceBonus, 1.5);
  assert.equal(vilLv3.influenceBonus, 3.0);
  assert.equal(getBuildingUpgradeTier('building-village', 2)?.upgradeTimeTurns, 3);
  assert.equal(getBuildingUpgradeTier('building-village', 3)?.upgradeTimeTurns, 4);
  assert.equal(getBuildingUpgradeTier('building-village', 3)?.requiredTech, 'engineering');

  // Mansão I -> II -> III
  assert.equal(getBuildingDefinition('unit-mansion').buildTimeTurns, 4);
  const manLv1 = getEffectiveBuildingStats('unit-mansion', 1);
  const manLv2 = getEffectiveBuildingStats('unit-mansion', 2);
  const manLv3 = getEffectiveBuildingStats('unit-mansion', 3);
  assert.equal(manLv1.housingCapacity, 12);
  assert.equal(manLv2.housingCapacity, 18);
  assert.equal(manLv3.housingCapacity, 24);
  assert.equal(manLv1.production.gold, 12);
  assert.equal(manLv2.production.gold, 20);
  assert.equal(manLv3.production.gold, 27);
  assert.equal(manLv2.urbanQualityBonus, 3);
  assert.equal(manLv3.urbanQualityBonus, 6);
  assert.equal(manLv2.adminCapacityBonus, 1);
  assert.equal(manLv3.adminCapacityBonus, 2);
  assert.equal(manLv2.influenceBonus, 2.5);
  assert.equal(manLv3.influenceBonus, 5.0);
  assert.equal(getBuildingUpgradeTier('unit-mansion', 2)?.upgradeTimeTurns, 3);
  assert.equal(getBuildingUpgradeTier('unit-mansion', 3)?.upgradeTimeTurns, 4);
  assert.equal(getBuildingUpgradeTier('unit-mansion', 2)?.requiredTech, 'engineering');
  assert.equal(getBuildingUpgradeTier('unit-mansion', 3)?.requiredTech, 'engineering');

  // Upgrade gate checks when tech or city level is missing
  const lowState = makeSandbox([makeTile(0, 0, 'building-castle'), makeTile(1, 0, 'unit-mansion')], {
    unlockedTechs: ['construction'],
  });
  lowState.cities = lowState.cities.map((c) => ({ ...c, level: 1 }));
  const blockedMan = evaluateBuildingUpgrade({
    worldState: lowState.worldState,
    q: 1,
    r: 0,
    resources: lowState.resources,
    population: lowState.population,
    unlockedTechs: lowState.research.unlocked,
    availableWorkers: 10,
    hasActiveConstructionAtCoord: false,
    assets: HEX_ASSETS,
    cities: lowState.cities,
    roads: lowState.roads,
  });
  assert.equal(blockedMan.canUpgrade, false);
  assert.match(blockedMan.reasonPt ?? '', /Engenharia|Cidade Nv\.2|Estrada/);

  const unlockedState = makeSandbox([makeTile(0, 0, 'building-castle'), makeTile(1, 0, 'unit-mansion')], {
    population: 30,
    roads: { '1,0': { q: 1, r: 0, owner: 'player', level: 1 } },
  });
  const unlockedDelta = evaluateBuildingUpgrade({
    worldState: unlockedState.worldState,
    q: 1,
    r: 0,
    resources: unlockedState.resources,
    population: unlockedState.population,
    unlockedTechs: ['masonry', 'trade', 'construction', 'engineering'],
    availableWorkers: 10,
    hasActiveConstructionAtCoord: false,
    assets: HEX_ASSETS,
    cities: unlockedState.cities,
    roads: unlockedState.roads,
  });
  assert.equal(unlockedDelta.canUpgrade, true, unlockedDelta.reasonPt ?? undefined);
  assert.ok(unlockedDelta.deltaSummaryPt.some((s) => s.includes('Qual. Urbana')));
  assert.ok(unlockedDelta.deltaSummaryPt.some((s) => s.includes('Cap. Território')));
  assert.ok(unlockedDelta.deltaSummaryPt.some((s) => s.includes('Influência')));
});

test('all 9 new Casa, Vila, and Mansão modular upgrades stay bounded, integrate with economy & save/load, and respect slots', () => {
  const newMods: Array<{ asset: string; id: BuildingModuleId }> = [
    { asset: 'building-house', id: 'house_garden' },
    { asset: 'building-house', id: 'house_workshop' },
    { asset: 'building-house', id: 'house_depot' },
    { asset: 'building-village', id: 'village_market_stall' },
    { asset: 'building-village', id: 'village_granary' },
    { asset: 'building-village', id: 'village_workshop' },
    { asset: 'unit-mansion', id: 'mansion_garden' },
    { asset: 'unit-mansion', id: 'mansion_banquet_hall' },
    { asset: 'unit-mansion', id: 'mansion_seigneurial_office' },
  ];

  for (const { asset, id } of newMods) {
    const mod = BUILDING_MODULES[id];
    assert.ok(mod, `Missing module ${id}`);
    assert.ok(mod.compatibleAssets.includes(asset), `${id} should support ${asset}`);
    const sb = makeSandbox([makeTile(0, 0, 'building-castle'), makeTile(1, 0, asset, 'player', 2)]);
    const evalRes = evaluateBuildingModules({
      worldState: sb.worldState,
      q: 1,
      r: 0,
      assets: HEX_ASSETS,
      resources: { wood: 999, stone: 999, food: 999, ore: 999, metal: 999 },
      unlockedTechs: ['agriculture', 'construction', 'masonry', 'trade', 'engineering'],
      constructions: [],
      underConstructionKeys: new Set<string>(),
    });
    const opt = evalRes?.options.find((o) => o.definition.id === id);
    assert.ok(opt, `${id} missing from evaluateBuildingModules for ${asset}`);
    assert.equal(opt.status, 'available', `${id} should be available on Lv.2 ${asset}: ${opt.reasonPt}`);
  }

  // Slot capacity still applies: Nv.1 has 1 slot, Nv.2 has 2 slots, Nv.3 has 3 slots
  assert.equal(getModuleSlotsForBuilding('building-house', 1), 1);
  assert.equal(getModuleSlotsForBuilding('building-house', 2), 2);
  assert.equal(getModuleSlotsForBuilding('building-house', 3), 3);
  assert.equal(getModuleSlotsForBuilding('unit-mansion', 3), 3);

  // Verify flatFood from house_garden & flatGold from house_workshop actually materialize in economy breakdown
  const baseHouseTile = makeTile(1, 0, 'building-house', 'player', 1);
  const gardenHouseTile = makeTile(1, 0, 'building-house', 'player', 1, ['house_garden']);
  const workshopHouseTile = makeTile(1, 0, 'building-house', 'player', 1, ['house_workshop']);

  const baseState = makeSandbox([makeTile(0, 0, 'building-castle'), baseHouseTile]);
  const gardenState = makeSandbox([makeTile(0, 0, 'building-castle'), gardenHouseTile]);
  const workshopState = makeSandbox([makeTile(0, 0, 'building-castle'), workshopHouseTile]);

  const baseEco = getKingdomEconomy(baseState, HEX_ASSETS);
  const gardenEco = getKingdomEconomy(gardenState, HEX_ASSETS);
  const workshopEco = getKingdomEconomy(workshopState, HEX_ASSETS);

  assert.equal(gardenEco.buildingsByKey['1,0']?.actualProduction.food, 2);
  assert.ok(gardenEco.foodNet >= baseEco.foodNet + 2);
  assert.equal(workshopEco.buildingsByKey['1,0']?.actualProduction.gold, 2);
  assert.ok(workshopEco.goldNet >= baseEco.goldNet + 2);
  assert.equal(aggregateTileModuleEffects('building-house', ['house_garden']).flatFood, 2);

  // Build Casa -> Advance 1t -> Upgrade Casa to Nv.2 -> Install house_garden -> Save/Load roundtrip
  let state = makeSandbox([makeTile(0, 0, 'building-castle'), makeTile(1, 0, 'grass')], {
    population: 20,
  });
  const built = buildInKingdom(
    state,
    1,
    0,
    findAssetIndex('building-house'),
    DEFAULT_ROTATION_DEG,
    HEX_ASSETS
  );
  assert.equal(built.built, true);
  state = built.nextState;
  assert.equal(getConstructionAt(state, 1, 0)?.turnsRemaining, 1);

  state = advanceKingdomTurn(state, HEX_ASSETS).nextState;
  assert.equal(getConstructionAt(state, 1, 0), null);
  assert.equal(getBuildingLevel(state.worldState.hexes['1,0']), 1);

  const upg = upgradeBuildingInKingdom(state, 1, 0, HEX_ASSETS);
  assert.equal(upg.started, true, upg.messagePt);
  state = upg.nextState;
  assert.equal(getConstructionAt(state, 1, 0)?.turnsRemaining, 2);

  state = advanceKingdomTurn(state, HEX_ASSETS).nextState;
  state = advanceKingdomTurn(state, HEX_ASSETS).nextState;
  assert.equal(state.worldState.hexes['1,0']?.level, 2);

  const modInstall = installBuildingModuleInKingdom(state, 1, 0, 'house_garden', HEX_ASSETS);
  assert.equal(modInstall.started, true, modInstall.messagePt);
  state = modInstall.nextState;
  const modDur = BUILDING_MODULES.house_garden.buildTimeTurns;
  for (let i = 0; i < modDur; i++) {
    state = advanceKingdomTurn(state, HEX_ASSETS).nextState;
  }
  assert.deepEqual(state.worldState.hexes['1,0']?.modules, ['house_garden']);

  const saved = serializeKingdomState(state);
  const loaded = deserializeKingdomState(saved, HEX_ASSETS.length);
  assert.ok(loaded);
  assert.equal(loaded.worldState.hexes['1,0']?.level, 2);
  assert.deepEqual(loaded.worldState.hexes['1,0']?.modules, ['house_garden']);
});

test('housing evolution drives worker supply, market demand, food demand, urban quality, specialization, and territory influence/capacity', () => {
  // Compare Vila Nv.1 vs Vila Nv.3 + village_market_stall beside Market, Farm, and Mine
  const makeTown = (villageLv: number, villageMods: BuildingModuleId[], pop: number) =>
    makeSandbox(
      [
        makeTile(0, 0, 'building-castle'),
        makeTile(1, 0, 'building-village', 'player', villageLv, villageMods),
        makeTile(2, -1, 'building-market', 'player', 1),
        makeTile(2, 0, 'building-mine', 'player', 1),
        makeTile(1, -1, 'building-farm', 'player', 1),
        makeTile(0, 1, 'unit-mansion', 'player', villageLv),
        makeTile(-1, 1, 'building-house', 'player', villageLv),
        makeTile(3, -1, 'grass', 'neutral'),
      ],
      { population: pop }
    );

  const s1 = makeTown(1, [], 18);
  const s3 = makeTown(3, ['village_market_stall'], 38);

  const eco1 = computeTurnEconomyBreakdown({
    worldState: s1.worldState,
    resources: s1.resources,
    population: s1.population,
    unlockedTechs: s1.research.unlocked,
    units: s1.units,
    assets: HEX_ASSETS,
    cities: s1.cities,
    playerCapital: s1.playerCapital,
  });
  const eco3 = computeTurnEconomyBreakdown({
    worldState: s3.worldState,
    resources: s3.resources,
    population: s3.population,
    unlockedTechs: s3.research.unlocked,
    units: s3.units,
    assets: HEX_ASSETS,
    cities: s3.cities,
    playerCapital: s3.playerCapital,
  });

  // 1. Housing capacity & food demand scale with evolution
  assert.ok(eco3.population.capacity > eco1.population.capacity + 20);
  assert.ok(eco3.population.foodConsumption > eco1.population.foodConsumption);

  // 2. Vila Nv.3 supplies more local workers to adjacent producers than Vila Nv.1
  const vPool1 = eco1.adjacencyPools.villagesByKey['1,0']?.workerSupply ?? 0;
  const vPool3 = eco3.adjacencyPools.villagesByKey['1,0']?.workerSupply ?? 0;
  assert.ok(vPool3 > vPool1, `Expected Vila Nv.3 workerSupply (${vPool3}) > Vila Nv.1 (${vPool1})`);

  // 3. Market gold benefits from stronger residential demand (Vila III + village_market_stall)
  const mktGold1 = eco1.buildingsByKey['2,-1']?.actualProduction.gold ?? 0;
  const mktGold3 = eco3.buildingsByKey['2,-1']?.actualProduction.gold ?? 0;
  assert.ok(mktGold3 > mktGold1, `Expected Market gold (${mktGold3}) > (${mktGold1})`);

  // 4. Urban quality, city evaluation growth, and regional urban score increase cleanly
  const citiesLow = syncAndEvolveCities({
    worldState: s1.worldState,
    roads: s1.roads,
    existingCities: s1.cities,
    playerCapital: s1.playerCapital,
    population: s1.population,
    unlockedTechs: s1.research.unlocked,
    assets: HEX_ASSETS,
    turn: 5,
  });
  const citiesHigh = syncAndEvolveCities({
    worldState: s3.worldState,
    roads: s3.roads,
    existingCities: s3.cities,
    playerCapital: s3.playerCapital,
    population: 18, // keep population fixed so growth boost comes from housing & urban quality
    unlockedTechs: s3.research.unlocked,
    assets: HEX_ASSETS,
    turn: 5,
  });
  assert.ok(
    citiesHigh.cities[0]!.growthPerTurn > citiesLow.cities[0]!.growthPerTurn ||
      citiesHigh.cities[0]!.urbanQualityScore > citiesLow.cities[0]!.urbanQualityScore
  );

  assert.ok(
    eco3.regionalSummary.cityProfilesById['city-0']!.primarySpecialization.score >
      eco1.regionalSummary.cityProfilesById['city-0']!.primarySpecialization.score
  );

  // 5. Territorial capacity & influence on adjacent neutral hex (2,-1) increase cleanly
  const cap1 = computeTerritorialCapacity({
    worldState: s1.worldState,
    population: 18,
    unlockedTechs: s1.research.unlocked,
    assets: HEX_ASSETS,
    cities: s1.cities,
    playerCapital: s1.playerCapital,
  });
  const cap3 = computeTerritorialCapacity({
    worldState: s3.worldState,
    population: 18,
    unlockedTechs: s3.research.unlocked,
    assets: HEX_ASSETS,
    cities: s3.cities,
    playerCapital: s3.playerCapital,
  });
  // Vila Lv3 (+1 + +2 = +3) + Mansão Lv3 (+1 + +2 = +3) + village_market_stall (+1) = +7 infra capacity
  assert.equal(cap3.infrastructureBonus - cap1.infrastructureBonus, 7);

  const inf1 = computeHexInfluence({
    worldState: s1.worldState,
    q: 2,
    r: -1,
    population: 18,
    unlockedTechs: s1.research.unlocked,
    assets: HEX_ASSETS,
    playerCapital: s1.playerCapital,
  });
  const inf3 = computeHexInfluence({
    worldState: s3.worldState,
    q: 2,
    r: -1,
    population: 18,
    unlockedTechs: s3.research.unlocked,
    assets: HEX_ASSETS,
    playerCapital: s3.playerCapital,
  });
  assert.ok(inf3.score > inf1.score, `Expected evolved settlement influence (${inf3.score}) > (${inf1.score})`);
});

test('HexSceneController implements distinct evolutionary geometry for Casa, Vila, Mansão and all 9 residential modules', () => {
  const sceneSource = readFileSync(
    join(process.cwd(), 'components/game/HexSceneController.ts'),
    'utf8'
  );
  assert.ok(sceneSource.includes("assetName === 'building-house'"));
  assert.ok(sceneSource.includes("assetName === 'building-village'"));
  assert.ok(sceneSource.includes("assetName === 'unit-mansion'"));

  const expectedKinds = [
    'kitchen_garden',
    'domestic_workshop',
    'family_depot',
    'village_market_stall',
    'village_granary',
    'village_workshop',
    'noble_garden',
    'banquet_hall',
    'seigneurial_office',
  ];
  for (const kind of expectedKinds) {
    assert.ok(
      sceneSource.includes(`case '${kind}':`),
      `HexSceneController missing 3D visual case '${kind}'`
    );
  }
});
