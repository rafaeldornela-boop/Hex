import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEX_ASSETS } from './repo-data';
import { DEFAULT_ROTATION_DEG, hexKey, type PlacedHex } from './hex-engine';
import { resolveTerrainTypeFromAssetName } from './terrain-engine';
import { computeTurnEconomyBreakdown } from './economy-engine';
import { evaluateTradeInfrastructure } from './interfaction-trade-engine';
import { evaluateRegionalWorld } from './regional-engine';
import { getFarmSeasonalCycleProfile, type ActiveClimateWeather } from './season-engine';
import { createSandboxKingdomState, type KingdomState } from './kingdom-engine';
import { runKingdomSimulation } from './balance-simulation';
import { computeRoadConnectivity, type RoadLevel, type RoadMap } from './road-engine';
import type { TechId } from './tech-engine';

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
  modules?: string[],
  extra: Partial<PlacedHex> = {}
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
    ...extra,
  };
}

const DEFAULT_TECHS: TechId[] = [
  'agriculture',
  'masonry',
  'mining',
  'construction',
  'trade',
  'engineering',
];

function makeSandbox(
  tiles: PlacedHex[],
  overrides: Partial<KingdomState> & { unlockedTechs?: TechId[] } = {}
): KingdomState {
  const { unlockedTechs = DEFAULT_TECHS, ...restOverrides } = overrides;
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
        housingCapacity: 36,
        growthPerTurn: 1,
        availableWorkers: 18,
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
      wood: 300,
      stone: 250,
      food: 300,
      ore: 120,
      metal: 80,
      science: 100,
    },
    research: {
      ...base.research,
      unlocked: unlockedTechs,
    },
    population: 28,
    ...restOverrides,
  };
}

function makeRoad(q: number, r: number, level: RoadLevel): RoadMap[string] {
  return { q, r, level, owner: 'player' };
}

test('seasonal farm cycle peaks in autumn, drops in winter, and watermill sluice aura boosts & protects adjacent farms', () => {
  const springProfile = getFarmSeasonalCycleProfile('spring', 'clear');
  const summerProfile = getFarmSeasonalCycleProfile('summer', 'clear');
  const autumnProfile = getFarmSeasonalCycleProfile('autumn', 'clear');
  const winterProfile = getFarmSeasonalCycleProfile('winter', 'clear');

  assert.ok(autumnProfile.grainYieldMult > summerProfile.grainYieldMult);
  assert.ok(summerProfile.grainYieldMult > springProfile.grainYieldMult);
  assert.ok(springProfile.grainYieldMult > winterProfile.grainYieldMult);

  const tiles = [
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
    makeTile(2, 0, 'building-village', 'player', 2),
  ];
  const sb = makeSandbox(tiles, { unlockedTechs: [] });

  const autumnEco = computeTurnEconomyBreakdown({
    worldState: sb.worldState,
    resources: sb.resources,
    population: sb.population,
    unlockedTechs: sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: sb.cities,
    playerCapital: sb.playerCapital,
    season: 'autumn',
  });
  const winterEco = computeTurnEconomyBreakdown({
    worldState: sb.worldState,
    resources: sb.resources,
    population: sb.population,
    unlockedTechs: sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: sb.cities,
    playerCapital: sb.playerCapital,
    season: 'winter',
  });

  const autumnFarmFood = autumnEco.buildingsByKey['1,0']?.actualProduction.food ?? 0;
  const winterFarmFood = winterEco.buildingsByKey['1,0']?.actualProduction.food ?? 0;
  assert.ok(
    autumnFarmFood > winterFarmFood,
    `Expected Autumn farm food (${autumnFarmFood}) > Winter (${winterFarmFood})`
  );
  assert.match(autumnEco.buildingsByKey['1,0']?.seasonalNotePt ?? '', /Colheita de Outono/);
  assert.match(winterEco.buildingsByKey['1,0']?.seasonalNotePt ?? '', /Entressafra de Inverno/);

  // Compare unirrigated summer drought farm vs. farm adjacent to operating Moinho Fluvial + watermill_sluice_channel
  const droughtWeather: ActiveClimateWeather = {
    id: 'drought_weather',
    labelPt: 'Estiagem',
    descriptionPt: 'Seca reduz colheitas.',
    foodProductionMult: 0.8,
    woodProductionMult: 0.92,
    goldProductionMult: 0.96,
    turnsRemaining: 2,
  };

  const dryFarmSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
    makeTile(2, 0, 'building-village', 'player', 2),
  ]);
  const irrigatedByWmSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
    makeTile(1, -1, 'building-watermill', 'player', 2, ['watermill_sluice_channel']),
    makeTile(2, -1, 'water', 'neutral'),
    makeTile(2, 0, 'building-village', 'player', 2),
  ]);

  const dryEco = computeTurnEconomyBreakdown({
    worldState: dryFarmSb.worldState,
    resources: dryFarmSb.resources,
    population: dryFarmSb.population,
    unlockedTechs: dryFarmSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: dryFarmSb.cities,
    playerCapital: dryFarmSb.playerCapital,
    season: 'summer',
    weather: droughtWeather,
  });
  const wmEco = computeTurnEconomyBreakdown({
    worldState: irrigatedByWmSb.worldState,
    resources: irrigatedByWmSb.resources,
    population: irrigatedByWmSb.population,
    unlockedTechs: irrigatedByWmSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: irrigatedByWmSb.cities,
    playerCapital: irrigatedByWmSb.playerCapital,
    season: 'summer',
    weather: droughtWeather,
  });

  const dryGrain =
    (dryEco.grainChain.grainConsumedByFarmKey['1,0'] ?? 0) +
    (dryEco.grainChain.excessGrainByFarmKey['1,0'] ?? 0);
  const wmGrain =
    (wmEco.grainChain.grainConsumedByFarmKey['1,0'] ?? 0) +
    (wmEco.grainChain.excessGrainByFarmKey['1,0'] ?? 0);
  assert.ok(
    wmGrain > dryGrain,
    `Expected Moinho Fluvial sluice aura grain (${wmGrain}) > dry farm grain (${dryGrain})`
  );
  assert.ok(
    wmEco.buildingsByKey['1,0']?.bonusSummaryPt.some((b) => b.includes('Moinho Fluvial')),
    'Farm report should surface hydraulic irrigation bonus from Moinho Fluvial'
  );
  assert.ok(
    wmEco.buildingsByKey['1,-1']?.bonusSummaryPt.some((b) => b.includes('Irriga 1 Fazenda')),
    'Watermill report should surface irrigated Farms count'
  );
  assert.match(wmEco.buildingsByKey['1,-1']?.capacitySummaryPt ?? '', /Refino \+12%/);
});

test('isolated Market yields minimal toll while connected, diverse, processed, and road-linked Markets scale smoothly without double-counting', () => {
  const isoSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(4, 0, 'building-market', 'player', 1),
    ],
    { unlockedTechs: [] }
  );
  const isoEco = computeTurnEconomyBreakdown({
    worldState: isoSb.worldState,
    resources: isoSb.resources,
    population: isoSb.population,
    unlockedTechs: isoSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: isoSb.cities,
    playerCapital: isoSb.playerCapital,
  });
  const isoMkt = isoEco.buildingsByKey['4,0'];
  assert.ok(isoMkt);
  assert.equal(isoMkt.status, 'partial');
  assert.equal(isoMkt.statusLabelPt, 'Isolado');
  assert.ok(
    isoMkt.actualProduction.gold <= 4,
    `Isolated Market must not generate artificial gold, got ${isoMkt.actualProduction.gold}`
  );

  const rawSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(2, 0, 'building-market', 'player', 1),
    makeTile(3, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
    makeTile(2, -1, 'building-village', 'player', 1),
  ]);
  const processedSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(2, 0, 'building-market', 'player', 1),
    makeTile(3, 0, 'building-smelter', 'player', 1),
    makeTile(4, 0, 'building-mine', 'player', 1, [], { terrainType: 'mountain' }),
    makeTile(2, -1, 'building-village', 'player', 1),
  ]);
  const diverseSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(2, 0, 'building-market', 'player', 1),
    makeTile(3, 0, 'building-smelter', 'player', 1),
    makeTile(4, 0, 'building-mine', 'player', 1, [], { terrainType: 'mountain' }),
    makeTile(2, 1, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
    makeTile(1, 1, 'building-mill', 'player', 1),
    makeTile(2, -1, 'building-village', 'player', 1),
  ]);

  const rawEco = computeTurnEconomyBreakdown({
    worldState: rawSb.worldState,
    resources: rawSb.resources,
    population: rawSb.population,
    unlockedTechs: rawSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: rawSb.cities,
    playerCapital: rawSb.playerCapital,
  });
  const procEco = computeTurnEconomyBreakdown({
    worldState: processedSb.worldState,
    resources: processedSb.resources,
    population: processedSb.population,
    unlockedTechs: processedSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: processedSb.cities,
    playerCapital: processedSb.playerCapital,
  });
  const divEco = computeTurnEconomyBreakdown({
    worldState: diverseSb.worldState,
    resources: diverseSb.resources,
    population: diverseSb.population,
    unlockedTechs: diverseSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: diverseSb.cities,
    playerCapital: diverseSb.playerCapital,
  });

  const rawGold = rawEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;
  const procGold = procEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;
  const divGold = divEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;
  assert.ok(rawGold > isoMkt.actualProduction.gold, 'Connected Market must beat isolated Market');
  assert.ok(
    procGold >= rawGold,
    `Processed metal commerce (${procGold}) should match/exceed raw grain commerce (${rawGold})`
  );
  assert.ok(
    divGold > rawGold,
    `Diverse Market (${divGold}) should beat single-product Market (${rawGold})`
  );

  // Adjacency still beats distant Trilha (Lv 1 road) route, while Via Comercial (Lv 5) extends reach cleanly
  const distTrilhaSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(2, 0, 'building-market', 'player', 1),
      makeTile(3, 0, 'grass', 'player'),
      makeTile(4, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
      makeTile(2, -1, 'building-village', 'player', 1),
    ],
    {
      roads: {
        '2,0': makeRoad(2, 0, 1),
        '3,0': makeRoad(3, 0, 1),
        '4,0': makeRoad(4, 0, 1),
      },
    }
  );
  const distViaSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(2, 0, 'building-market', 'player', 1),
      makeTile(3, 0, 'grass', 'player'),
      makeTile(4, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
      makeTile(2, -1, 'building-village', 'player', 1),
    ],
    {
      roads: {
        '2,0': makeRoad(2, 0, 5),
        '3,0': makeRoad(3, 0, 5),
        '4,0': makeRoad(4, 0, 5),
      },
    }
  );
  const trilhaEco = computeTurnEconomyBreakdown({
    worldState: distTrilhaSb.worldState,
    resources: distTrilhaSb.resources,
    population: distTrilhaSb.population,
    unlockedTechs: distTrilhaSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    roads: distTrilhaSb.roads,
    cities: distTrilhaSb.cities,
    playerCapital: distTrilhaSb.playerCapital,
  });
  const viaEco = computeTurnEconomyBreakdown({
    worldState: distViaSb.worldState,
    resources: distViaSb.resources,
    population: distViaSb.population,
    unlockedTechs: distViaSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    roads: distViaSb.roads,
    cities: distViaSb.cities,
    playerCapital: distViaSb.playerCapital,
  });

  // Apples-to-apples check: direct adjacent Farm on same Lv 1 road beats 2-hop Trilha (Lv 1), while Via Comercial (Lv 5) beats Trilha
  const adjWithRoadSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(2, 0, 'building-market', 'player', 1),
      makeTile(3, 0, 'building-farm', 'player', 1, [], { terrainType: 'fertile' }),
      makeTile(2, -1, 'building-village', 'player', 1),
    ],
    {
      roads: {
        '2,0': makeRoad(2, 0, 1),
        '3,0': makeRoad(3, 0, 1),
      },
    }
  );
  const adjRoadEco = computeTurnEconomyBreakdown({
    worldState: adjWithRoadSb.worldState,
    resources: adjWithRoadSb.resources,
    population: adjWithRoadSb.population,
    unlockedTechs: adjWithRoadSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    roads: adjWithRoadSb.roads,
    cities: adjWithRoadSb.cities,
    playerCapital: adjWithRoadSb.playerCapital,
  });
  const adjRoadGold = adjRoadEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;

  const trilhaGold = trilhaEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;
  const viaGold = viaEco.buildingsByKey['2,0']?.actualProduction.gold ?? 0;
  assert.ok(trilhaGold > isoMkt.actualProduction.gold, 'Trilha should connect distant farm');
  assert.ok(viaGold > trilhaGold, `Via Comercial (${viaGold}) should outperform Trilha (${trilhaGold})`);
  assert.ok(
    adjRoadGold >= trilhaGold,
    `Direct adjacency (${adjRoadGold}) must remain superior/competitive against 2-hop Trilha (${trilhaGold})`
  );
});

test('Port scales with road, Market, and producer connectivity and feeds Lv II–III + modules into interfaction trade infrastructure', () => {
  const isoPortSb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(4, 0, 'building-port', 'player', 1),
    makeTile(5, 0, 'water', 'neutral'),
  ]);
  const connPortSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(4, 0, 'building-port', 'player', 2, [
        'port_customs_house',
        'port_warehouse',
        'port_shipyard_slipway',
      ]),
      makeTile(5, 0, 'water', 'neutral'),
      makeTile(3, 0, 'building-market', 'player', 2),
      makeTile(2, 0, 'building-smelter', 'player', 1),
      makeTile(1, 0, 'building-mine', 'player', 1, [], { terrainType: 'mountain' }),
      makeTile(3, -1, 'building-village', 'player', 2),
    ],
    {
      roads: {
        '1,0': makeRoad(1, 0, 3),
        '2,0': makeRoad(2, 0, 3),
        '3,0': makeRoad(3, 0, 3),
        '4,0': makeRoad(4, 0, 3),
      },
    }
  );

  const isoEco = computeTurnEconomyBreakdown({
    worldState: isoPortSb.worldState,
    resources: isoPortSb.resources,
    population: isoPortSb.population,
    unlockedTechs: isoPortSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: isoPortSb.cities,
    playerCapital: isoPortSb.playerCapital,
  });
  const connEco = computeTurnEconomyBreakdown({
    worldState: connPortSb.worldState,
    resources: connPortSb.resources,
    population: connPortSb.population,
    unlockedTechs: connPortSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    roads: connPortSb.roads,
    cities: connPortSb.cities,
    playerCapital: connPortSb.playerCapital,
  });

  const isoFlow = isoEco.portFlowByKey['4,0'];
  const connFlow = connEco.portFlowByKey['4,0'];
  assert.ok(isoFlow && connFlow);
  assert.equal(isoFlow.isIsolated, true);
  assert.equal(isoEco.buildingsByKey['4,0']?.statusLabelPt, 'Isolado');
  assert.equal(connFlow.isIsolated, false);
  assert.ok(
    connFlow.throughputFactor > isoFlow.throughputFactor + 0.4,
    `Connected Port throughput (${connFlow.throughputFactor}) should greatly exceed isolated Port (${isoFlow.throughputFactor})`
  );
  assert.ok(
    (connEco.buildingsByKey['4,0']?.actualProduction.gold ?? 0) >
      (isoEco.buildingsByKey['4,0']?.actualProduction.gold ?? 0) * 2
  );

  const isoInfra = evaluateTradeInfrastructure({
    worldState: isoPortSb.worldState,
    roads: isoPortSb.roads,
    assets: HEX_ASSETS,
    unlockedTechs: isoPortSb.research.unlocked,
  });
  const connInfra = evaluateTradeInfrastructure({
    worldState: connPortSb.worldState,
    roads: connPortSb.roads,
    assets: HEX_ASSETS,
    unlockedTechs: connPortSb.research.unlocked,
  });
  assert.ok(
    connInfra.totalRouteCapacity > isoInfra.totalRouteCapacity,
    'Upgraded Port + Market + modules must expand trade route capacity'
  );
  assert.ok(
    connInfra.maritimeRouteCapacity > isoInfra.maritimeRouteCapacity,
    'Upgraded Port + shipyard slipway must expand maritime route capacity'
  );
  assert.ok(connInfra.efficiencyBonusPct > isoInfra.efficiencyBonusPct);
  assert.ok(
    connInfra.tariffDiscountPct > isoInfra.tariffDiscountPct,
    'port_customs_house must increase tariff discount'
  );
});

test('Smelter and Serraria scale real input consumption with structural level and never fabricate output from zero inputs', () => {
  const smLv1Sb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-smelter', 'player', 1),
    makeTile(2, 0, 'building-mine', 'player', 2, [], { terrainType: 'mountain' }),
  ]);
  const smLv3Sb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'building-smelter', 'player', 3),
    makeTile(2, 0, 'building-mine', 'player', 2, [], { terrainType: 'mountain' }),
  ]);
  const starvedSmSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(1, 0, 'building-smelter', 'player', 2),
    ],
    {
      resources: { wood: 200, stone: 100, food: 200, ore: 0, metal: 0, science: 0 },
    }
  );

  const sm1Eco = computeTurnEconomyBreakdown({
    worldState: smLv1Sb.worldState,
    resources: smLv1Sb.resources,
    population: smLv1Sb.population,
    unlockedTechs: smLv1Sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: smLv1Sb.cities,
    playerCapital: smLv1Sb.playerCapital,
  });
  const sm3Eco = computeTurnEconomyBreakdown({
    worldState: smLv3Sb.worldState,
    resources: smLv3Sb.resources,
    population: smLv3Sb.population,
    unlockedTechs: smLv3Sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: smLv3Sb.cities,
    playerCapital: smLv3Sb.playerCapital,
  });
  const starvedEco = computeTurnEconomyBreakdown({
    worldState: starvedSmSb.worldState,
    resources: starvedSmSb.resources,
    population: starvedSmSb.population,
    unlockedTechs: starvedSmSb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: starvedSmSb.cities,
    playerCapital: starvedSmSb.playerCapital,
  });

  assert.equal(sm1Eco.buildingsByKey['1,0']?.inputConsumed.ore, 2);
  assert.equal(sm3Eco.buildingsByKey['1,0']?.inputConsumed.ore, 4);
  assert.ok(
    (sm3Eco.buildingsByKey['1,0']?.inputConsumed.wood ?? 0) >
      (sm1Eco.buildingsByKey['1,0']?.inputConsumed.wood ?? 0),
    'Smelter Lv 3 must consume more wood fuel than Lv 1'
  );
  assert.equal(starvedEco.buildingsByKey['1,0']?.actualProduction.metal, 0);
  assert.equal(starvedEco.buildingsByKey['1,0']?.status, 'idle');

  const lum1Sb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'dirt-lumber', 'player', 1, [], { terrainType: 'forest', woodStock: 40 }),
    makeTile(2, 0, 'grass-forest', 'player', 1, [], { terrainType: 'forest', woodStock: 40 }),
  ]);
  const lum3Sb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'dirt-lumber', 'player', 3, [], { terrainType: 'forest', woodStock: 40 }),
    makeTile(2, 0, 'grass-forest', 'player', 1, [], { terrainType: 'forest', woodStock: 40 }),
  ]);
  const lum3DrySb = makeSandbox([
    makeTile(0, 0, 'building-castle'),
    makeTile(1, 0, 'dirt-lumber', 'player', 3, ['lumber_drying_yard'], {
      terrainType: 'forest',
      woodStock: 40,
    }),
    makeTile(2, 0, 'grass-forest', 'player', 1, [], { terrainType: 'forest', woodStock: 40 }),
  ]);

  const l1Eco = computeTurnEconomyBreakdown({
    worldState: lum1Sb.worldState,
    resources: lum1Sb.resources,
    population: lum1Sb.population,
    unlockedTechs: lum1Sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: lum1Sb.cities,
    playerCapital: lum1Sb.playerCapital,
  });
  const l3Eco = computeTurnEconomyBreakdown({
    worldState: lum3Sb.worldState,
    resources: lum3Sb.resources,
    population: lum3Sb.population,
    unlockedTechs: lum3Sb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: lum3Sb.cities,
    playerCapital: lum3Sb.playerCapital,
  });
  const l3DryEco = computeTurnEconomyBreakdown({
    worldState: lum3DrySb.worldState,
    resources: lum3DrySb.resources,
    population: lum3DrySb.population,
    unlockedTechs: lum3DrySb.research.unlocked,
    units: [],
    assets: HEX_ASSETS,
    cities: lum3DrySb.cities,
    playerCapital: lum3DrySb.playerCapital,
  });

  const l1Used = Object.values(l1Eco.forestWoodConsumptionsByKey).reduce((a, b) => a + b, 0);
  const l3Used = Object.values(l3Eco.forestWoodConsumptionsByKey).reduce((a, b) => a + b, 0);
  const l3DryUsed = Object.values(l3DryEco.forestWoodConsumptionsByKey).reduce((a, b) => a + b, 0);
  assert.ok(l3Used > l1Used, `Serraria Lv 3 wood draw (${l3Used}) should exceed Lv 1 (${l1Used})`);
  assert.ok(
    l3DryUsed < l3Used,
    `lumber_drying_yard wood draw (${l3DryUsed}) should reduce waste vs Lv 3 (${l3Used})`
  );
});

test('regional specialization scales cleanly with building structural level and road tier', () => {
  const lowSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(1, 0, 'building-mine', 'player', 1, [], { terrainType: 'mountain' }),
      makeTile(1, -1, 'building-smelter', 'player', 1),
    ],
    { roads: { '1,0': makeRoad(1, 0, 1) } }
  );
  const highSb = makeSandbox(
    [
      makeTile(0, 0, 'building-castle'),
      makeTile(1, 0, 'building-mine', 'player', 3, [], { terrainType: 'mountain' }),
      makeTile(1, -1, 'building-smelter', 'player', 3),
    ],
    { roads: { '1,0': makeRoad(1, 0, 5), '1,-1': makeRoad(1, -1, 5) } }
  );

  const lowConn = computeRoadConnectivity({
    worldState: lowSb.worldState,
    roads: lowSb.roads,
    cityCenters: lowSb.cities.map((c) => ({ id: c.id, center: c.center, level: c.level })),
    assets: HEX_ASSETS,
    owner: 'player',
  });
  const highConn = computeRoadConnectivity({
    worldState: highSb.worldState,
    roads: highSb.roads,
    cityCenters: highSb.cities.map((c) => ({ id: c.id, center: c.center, level: c.level })),
    assets: HEX_ASSETS,
    owner: 'player',
  });

  const lowReg = evaluateRegionalWorld({
    worldState: lowSb.worldState,
    cities: lowSb.cities.map((c) => ({
      id: c.id,
      name: c.name,
      center: c.center,
      owner: c.owner,
      level: c.level,
    })),
    roads: lowSb.roads,
    connectivity: lowConn,
    assets: HEX_ASSETS,
    owner: 'player',
  });
  const highReg = evaluateRegionalWorld({
    worldState: highSb.worldState,
    cities: highSb.cities.map((c) => ({
      id: c.id,
      name: c.name,
      center: c.center,
      owner: c.owner,
      level: c.level,
    })),
    roads: highSb.roads,
    connectivity: highConn,
    assets: HEX_ASSETS,
    owner: 'player',
  });

  const lowScore = lowReg.cityProfilesById['city-0']?.primarySpecialization.score ?? 0;
  const highScore = highReg.cityProfilesById['city-0']?.primarySpecialization.score ?? 0;
  assert.ok(
    highScore > lowScore,
    `Upgraded industrial region score (${highScore}) must exceed Lv 1 score (${lowScore})`
  );
});

test('comparative 4-profile balance simulation (Agrícola vs Mineradora vs Comercial vs Urbana) stays bounded with no runaway exploit', () => {
  const strategies = ['agricola', 'minerador', 'comercial', 'urbano'] as const;
  const results = strategies.map((strategy) =>
    runKingdomSimulation({
      strategy,
      seed: 42026,
      maxTurns: 48,
      assets: HEX_ASSETS,
    })
  );

  for (const res of results) {
    assert.ok(res.checkpoints.length >= 3, `${res.strategy} should record checkpoints up to turn 48`);
    const t24 = res.checkpoints.find((c) => c.turn === 24)!;
    const last = res.checkpoints[res.checkpoints.length - 1]!;
    assert.ok(t24 && t24.territoryCount >= 6, `${res.strategy} T24 territory >= 6 (got ${t24?.territoryCount})`);
    assert.ok(
      Number.isFinite(last.gold) && Number.isFinite(last.goldNet),
      `${res.strategy} gold must be finite`
    );
    assert.ok(
      Number.isFinite(last.food) && Number.isFinite(last.foodNet),
      `${res.strategy} food must be finite`
    );
    assert.ok(
      last.victoryStatus === 'defeat' || last.population >= 6,
      `${res.strategy} should sustain population while ongoing (got ${last.population})`
    );
    assert.ok(
      last.victoryStatus === 'defeat' || last.territoryCount >= 7,
      `${res.strategy} should sustain/expand territory while ongoing (got ${last.territoryCount})`
    );
    assert.ok(
      last.goldNet < 450,
      `${res.strategy} goldNet (${last.goldNet}) should stay bounded without exponential explosion`
    );
    assert.ok(
      last.foodNet < 350,
      `${res.strategy} foodNet (${last.foodNet}) should stay bounded without exponential explosion`
    );
  }

  const byStrategyT24 = Object.fromEntries(
    results.map((r) => [r.strategy, r.checkpoints.find((c) => c.turn === 24)!])
  );
  const uniqueGoldValues = new Set(Object.values(byStrategyT24).map((s) => s.gold));
  assert.ok(uniqueGoldValues.size >= 2, 'Strategies should diverge across economic runs');
});

test('HexSceneController implements bespoke Nv I–III 3D evolutions for Market, Mine, Smelter, Lumbermill and non-z-fighting sloped road/bridge geometry', () => {
  const sceneSource = readFileSync(
    join(process.cwd(), 'components/game/HexSceneController.ts'),
    'utf8'
  );
  assert.ok(sceneSource.includes("assetName === 'building-market'"));
  assert.ok(sceneSource.includes("assetName === 'building-mine'"));
  assert.ok(sceneSource.includes("assetName === 'building-smelter'"));
  assert.ok(sceneSource.includes("assetName === 'dirt-lumber'"));
  assert.ok(sceneSource.includes('roadSurfaceY + 0.016 * HEX_WORLD_SCALE'));
  assert.ok(!sceneSource.includes('roadSurfaceY - 0.002'));
  assert.ok(sceneSource.includes('pushSlopedRamp'));
  assert.ok(sceneSource.includes('resolveNodeRoadSurfaceY'));
});
