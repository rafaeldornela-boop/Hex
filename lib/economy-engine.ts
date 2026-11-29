import type { HexAssetEntry } from './godot-docs';
import {
  getBuildingDefinition,
  type BuildingProduction,
  type InputResourceKey,
  type ResourceCost,
} from './buildings-catalog';
import { hexKey, type AxialCoord, type HexOwner, type HexWorldState, type PlacedHex } from './hex-engine';
import {
  BASE_HOUSING_CAPACITY,
  allocateWorkersToBuildings,
  computeWorkerProductionScale,
  evaluatePopulationDynamics,
  type BuildingWorkOrder,
} from './population-engine';
import {
  DEPLETED_FOREST_ASSET_NAME,
  getHexTerrainAndResource,
  getStrategicRegionInfo,
} from './terrain-engine';
import {
  DEFAULT_ADJACENCY_CONFIG,
  PRODUCER_COMMERCE_CATEGORY,
  computeAdjacencyScaledEffect,
  computeBuildingChainAdjacency,
  evaluatePortCommerceFlow,
  evaluateWorldAdjacencyPools,
  getForestWoodStock,
  getHexNeighbors,
  isForestDepleted,
  resolveForestTimberChain,
  solveGrainProcessingChain,
  solveLocalCommerceChain,
  type ChainAdjacencyEffectReport,
  type GrainProcessingChainResult,
  type LocalCommerceChainResult,
  type LocalCommerceProductCategory,
  type PortCommerceFlowReport,
  type WorldAdjacencySummary,
} from './adjacency-engine';
import {
  getTechModifiers,
  type TechDoctrineGroupId,
  type TechDoctrineOptionId,
  type TechId,
} from './tech-engine';
import {
  computeFactionMilitaryPower,
  computeMilitaryUpkeepDiscountPct,
  getDefensiveStructureRoleLabel,
  getStructureObservationRange,
  type UnitEntity,
} from './military-engine';
import type { ActiveWorldEffect } from './events-engine';
import {
  computeRoadConnectivity,
  type RoadConnectivitySummary,
  type RoadMap,
} from './road-engine';
import { computeBuildingLogistics } from './logistics-engine';
import {
  evaluateRegionalWorld,
  SPECIALIZATION_STAGE_META,
  type RegionalHexBonus,
  type RegionalSpecializationId,
  type RegionalWorldSummary,
} from './regional-engine';
import { ensureStarterCapitalCity, type CityEntity } from './city-engine';
import type { SeasonId } from './calendar-engine';
import {
  getBuildingLevel,
  getEffectiveBuildingStats,
  type EffectiveBuildingStats,
} from './building-upgrade-engine';
import {
  BUILDING_MODULES,
  aggregateTileModuleEffects,
  getInstalledModules,
  type AggregatedTileModuleEffects,
  type BuildingModuleId,
} from './building-modules-engine';
import {
  createInitialClimateWeather,
  getFarmSeasonalCycleProfile,
  getSeasonEconomicProfile,
  type ActiveClimateWeather,
} from './season-engine';

export interface KingdomResources {
  wood: number;
  stone: number;
  food: number;
  ore: number;
  metal: number;
  science: number;
}

export interface ResourceStorageCaps {
  wood: number;
  stone: number;
  food: number;
  ore: number;
  metal: number;
}

export type BuildingOperationStatus =
  | 'operating'
  | 'partial'
  | 'idle'
  | 'under_construction';

export interface MarketInspectionDetails {
  producers: Array<{
    key: string;
    labelPt: string;
    categoryPt: string;
    viaRoad?: boolean;
    hops?: number;
  }>;
  distinctProductsPt: string[];
  varietyMultiplierPct: number;
  varietyBonusPt: string;
  sharedWithMarketsCount: number;
  sharedDemandNotePt: string | null;
  roadConnectedProducersCount?: number;
  portConnected?: boolean;
  roadFlowBonusPct?: number;
  surplusBonusPct?: number;
  routeSummaryPt?: string | null;
  moduleCommerceNotePt?: string | null;
}

export interface BuildingOperationReport {
  key: string;
  assetName: string;
  labelPt: string;
  level: number;
  maxLevel: number;
  status: BuildingOperationStatus;
  statusLabelPt: string;
  reasonPt: string | null;
  seasonalNotePt: string | null;
  upgradeInProgress: {
    targetLevel: number;
    turnsRemaining: number;
    totalTurns: number;
  } | null;
  installedModules: BuildingModuleId[];
  moduleConstructionInProgress: {
    moduleId: BuildingModuleId;
    labelPt: string;
    turnsRemaining: number;
    totalTurns: number;
  } | null;
  workersAssigned: number;
  workersRequired: number;
  localWorkersFromVillages?: number;
  locationEfficiencyPct: number;
  effectiveEfficiencyPct: number;
  locationBonusNotesPt: string[];
  logisticsEfficiencyPct: number;
  logisticsStatusPt: string;
  districtLabelPt: string | null;
  hasRoad: boolean;
  roadLevel: number;
  roadBonusNotesPt: string[];
  potentialProduction: BuildingProduction;
  actualProduction: BuildingProduction;
  effectiveHousingCapacity: number;
  effectiveStorageGeneral: number;
  effectiveStorageFood: number;
  effectiveDefenseBonus: number;
  effectiveMaintenanceGold: number;
  inputConsumed: Partial<Record<InputResourceKey, number>>;
  positiveNeighborKeys: string[];
  penaltyNeighborKeys: string[];
  capacitySummaryPt: string | null;
  resourceOriginPt: string | null;
  workerOriginPt: string | null;
  bonusSummaryPt: string[];
  penaltySummaryPt: string[];
  marketDetails?: MarketInspectionDetails;
}

export interface PopulationSummary {
  current: number;
  capacity: number;
  usedWorkers: number;
  buildingWorkersAssigned: number;
  buildingWorkersRequired: number;
  unitWorkersUsed: number;
  expansionWorkersUsed: number;
  availableWorkers: number;
  foodConsumption: number;
  hasFoodDeficit: boolean;
  nextFoodDeficitTurns: number;
  projectedGrowth: number;
  efficiency: number; // 0.25..1.0
  efficiencyReasonPt: string | null;
}

export interface TurnProductionBreakdown {
  goldGross: number;
  goldMaintenance: number;
  goldTradePactBonus: number;
  roadMaintenanceGold: number;
  networkTradeGold: number;
  corridorTradeGold: number;
  regionalBonusGold: number;
  regionalBonusScience: number;
  regionalStorageBonus: number;
  regionalFoodStorageBonus: number;
  regionalHousingBonus: number;
  regionalRoadUpkeepSaved: number;
  goldNet: number;
  woodNet: number;
  stoneNet: number;
  foodProduced: number;
  foodConsumed: number;
  foodNet: number;
  oreProduced: number;
  oreConsumed: number;
  oreNet: number;
  metalProduced: number;
  metalNet: number;
  scienceNet: number;
  foodDeficitTurnsNext: number;
  storageCaps: ResourceStorageCaps;
  population: PopulationSummary;
  underConstructionCount: number;
  citySummaryCount: number;
  roadConnectivity: RoadConnectivitySummary;
  regionalSummary: RegionalWorldSummary;
  adjacencyPools: WorldAdjacencySummary;
  grainChain: GrainProcessingChainResult;
  commerceChain: LocalCommerceChainResult;
  portFlowByKey: Record<string, PortCommerceFlowReport>;
  forestWoodConsumptionsByKey: Record<string, number>;
  kingdomWoodFuelConsumed: number;
  buildingsByKey: Record<string, BuildingOperationReport>;
  attentionHexKeys: string[];
  season: SeasonId | null;
  weather: ActiveClimateWeather;
  foodDemandMult: number;
  seasonalSummaryPt: string | null;
  operationCounts: {
    operating: number;
    partial: number;
    idle: number;
    underConstruction: number;
  };
}

export interface KingdomStageInfo {
  stageIndex: 1 | 2 | 3 | 4 | 5;
  labelPt: string;
  nextMilestonePt: string;
}

const ZERO_PROD: BuildingProduction = {
  gold: 0,
  wood: 0,
  stone: 0,
  food: 0,
  ore: 0,
  metal: 0,
  science: 0,
};

export function createInitialResources(): KingdomResources {
  return {
    wood: 60,
    stone: 45,
    food: 65,
    ore: 25,
    metal: 10,
    science: 0,
  };
}

export function computeEffectiveBuildCost(
  assetName: string,
  unlockedTechs: TechId[]
): ResourceCost {
  const def = getBuildingDefinition(assetName);
  const mods = getTechModifiers(unlockedTechs);
  const mult = mods.buildCostMultiplier;
  return {
    gold: Math.round(def.buildCost.gold * mult),
    wood: Math.round(def.buildCost.wood * mult),
    stone: Math.round(def.buildCost.stone * mult),
    food: Math.round(def.buildCost.food * mult),
    ore: Math.round(def.buildCost.ore * mult),
    metal: Math.round(def.buildCost.metal * mult),
  };
}

export function canAffordCost(
  gold: number,
  resources: KingdomResources,
  cost: ResourceCost
): { affordable: boolean; missingLabelPt: string | null } {
  if (gold < cost.gold) {
    return { affordable: false, missingLabelPt: `Ouro insuficiente ($${cost.gold})` };
  }
  if (resources.wood < cost.wood) {
    return { affordable: false, missingLabelPt: `Madeira insuficiente (${cost.wood})` };
  }
  if (resources.stone < cost.stone) {
    return { affordable: false, missingLabelPt: `Pedra insuficiente (${cost.stone})` };
  }
  if (resources.food < cost.food) {
    return { affordable: false, missingLabelPt: `Alimento insuficiente (${cost.food})` };
  }
  if (resources.ore < cost.ore) {
    return { affordable: false, missingLabelPt: `Minério insuficiente (${cost.ore})` };
  }
  if (resources.metal < cost.metal) {
    return { affordable: false, missingLabelPt: `Metal insuficiente (${cost.metal})` };
  }
  return { affordable: true, missingLabelPt: null };
}

export function computeBuildingLocationEfficiency(
  worldState: HexWorldState,
  tile: PlacedHex,
  assetName: string,
  assets: HexAssetEntry[],
  underConstructionKeys?: Set<string>,
  roads?: RoadMap,
  roadConnectivity?: RoadConnectivitySummary,
  cityCenters?: AxialCoord[],
  regionalBonuses?: Record<string, RegionalHexBonus>
): { factor: number; notesPt: string[] } {
  let factor = 1.0;
  const notesPt: string[] = [];

  const neighborTiles = getHexNeighbors(
    worldState,
    tile.q,
    tile.r,
    assets,
    underConstructionKeys
  );

  const countTerrain = (t: string) =>
    neighborTiles.filter((n) => n.exists && n.terrainType === t).length;
  const hasCompleteNeighborAsset = (names: string[]) =>
    neighborTiles.some(
      (n) => n.exists && n.isCompleteBuilding && names.includes(n.assetName)
    );

  const strategic = getStrategicRegionInfo(tile.q, tile.r, tile);

  switch (assetName) {
    case 'building-farm': {
      if (countTerrain('water') > 0 || hasCompleteNeighborAsset(['building-watermill'])) {
        factor += 0.15;
        notesPt.push('Água próxima (+15%)');
      }
      if (hasCompleteNeighborAsset(['building-mill'])) {
        factor += 0.15;
        notesPt.push('Moinho vizinho (+15%)');
      }
      if (strategic.rareFeature === 'rich_soil') {
        factor += 0.1;
        notesPt.push('Solo fértil raro (+10%)');
      }
      break;
    }
    case 'building-mill':
    case 'building-sheep': {
      if (hasCompleteNeighborAsset(['building-farm']) || countTerrain('fertile') > 0) {
        factor += 0.2;
        notesPt.push('Campos férteis vizinhos (+20%)');
      }
      break;
    }
    case 'building-watermill':
    case 'building-dock': {
      const landCount = neighborTiles.filter(
        (n) => n.exists && n.terrainType !== 'water'
      ).length;
      if (landCount > 0) {
        factor += 0.15;
        notesPt.push('Margem acessível (+15%)');
      }
      if (assetName === 'building-dock' && strategic.rareFeature === 'natural_harbor') {
        factor += 0.15;
        notesPt.push('Porto natural (+15%)');
      }
      break;
    }
    case 'dirt-lumber': {
      const forestScaled = computeAdjacencyScaledEffect(
        neighborTiles,
        (n) => n.exists && n.terrainType === 'forest' && !n.isForestDepleted,
        { baseValue: 0, perNeighborBonus: 1, maxBonus: 6 }
      );
      const forestNeighbors = forestScaled.matchingNeighborCount;
      if (forestNeighbors >= 3) {
        factor += 0.25;
        notesPt.push('Mata densa vizinha (+25%)');
      } else if (forestNeighbors >= 1) {
        factor += 0.15;
        notesPt.push('Bosque adjacente (+15%)');
      } else {
        factor -= 0.1;
        notesPt.push('Floresta isolada (-10%)');
      }
      break;
    }
    case 'building-mine': {
      const mountainScaled = computeAdjacencyScaledEffect(
        neighborTiles,
        (n) => n.exists && n.terrainType === 'mountain',
        { baseValue: 0, perNeighborBonus: 1, maxBonus: 6 }
      );
      const mountainNeighbors = mountainScaled.matchingNeighborCount;
      if (mountainNeighbors >= 2) {
        factor += 0.25;
        notesPt.push('Cordilheira vizinha (+25%)');
      } else if (mountainNeighbors >= 1) {
        factor += 0.15;
        notesPt.push('Encosta rochosa (+15%)');
      }
      if (hasCompleteNeighborAsset(['building-smelter'])) {
        factor += 0.15;
        notesPt.push('Fundição vizinha (+15%)');
      }
      if (strategic.rareFeature === 'pure_iron' || strategic.rareFeature === 'gold_vein') {
        factor += 0.15;
        notesPt.push('Veio mineral (+15%)');
      }
      break;
    }
    case 'building-smelter': {
      if (hasCompleteNeighborAsset(['building-mine'])) {
        factor += 0.25;
        notesPt.push('Mina adjacente (+25%)');
      } else if (countTerrain('mountain') > 0) {
        factor += 0.1;
        notesPt.push('Próxima à montanha (+10%)');
      }
      break;
    }
    case 'building-market':
    case 'building-port': {
      const housingAssets = new Set([
        'building-townhall',
        'building-house',
        'building-cabin',
        'building-village',
        'unit-mansion',
        'building-castle',
      ]);
      const housingScaled = computeAdjacencyScaledEffect(
        neighborTiles,
        (n) => n.exists && n.isCompleteBuilding && housingAssets.has(n.assetName),
        { baseValue: 0, perNeighborBonus: 0.1, maxBonus: 0.25 }
      );
      if (housingScaled.cappedBonus > 0) {
        factor += housingScaled.cappedBonus;
        notesPt.push(`Moradias próximas (+${Math.round(housingScaled.cappedBonus * 100)}%)`);
      }
      if (
        assetName === 'building-market' &&
        (countTerrain('water') > 0 || hasCompleteNeighborAsset(['building-port']))
      ) {
        factor += 0.15;
        notesPt.push('Rota fluvial/portuária (+15%)');
      }
      if (assetName === 'building-port' && hasCompleteNeighborAsset(['building-market'])) {
        factor += 0.15;
        notesPt.push('Mercado ligado (+15%)');
      }
      break;
    }
    case 'building-wizard-tower': {
      if (hasCompleteNeighborAsset(['building-castle', 'unit-mansion'])) {
        factor += 0.15;
        notesPt.push('Patrocínio nobre (+15%)');
      }
      const crystalNear =
        strategic.rareFeature === 'arcane_crystal' ||
        neighborTiles.some(
          (n) =>
            n.exists &&
            n.tile &&
            getStrategicRegionInfo(n.tile.q, n.tile.r, n.tile).rareFeature === 'arcane_crystal'
        );
      if (crystalNear) {
        factor += 0.2;
        notesPt.push('Cristal arcano (+20%)');
      }
      break;
    }
    case 'building-cabin': {
      const ownTerrain = getHexTerrainAndResource(tile.q, tile.r, tile).terrainType;
      const ownActiveForest = ownTerrain === 'forest' && !isForestDepleted(tile);
      const adjActiveForest = neighborTiles.some(
        (n) => n.exists && n.terrainType === 'forest' && !n.isForestDepleted
      );
      const anyDepletedForest =
        (ownTerrain === 'forest' && isForestDepleted(tile)) ||
        neighborTiles.some(
          (n) => n.exists && n.terrainType === 'forest' && n.isForestDepleted
        );
      if (ownActiveForest || adjActiveForest) {
        factor += 0.15;
        notesPt.push('Floresta ativa para caça/coleta (+15%)');
      } else if (anyDepletedForest) {
        factor -= 0.15;
        notesPt.push('Área florestal degradada (-15%)');
      }
      if (countTerrain('water') > 0) {
        factor += 0.1;
        notesPt.push('Coleta ribeirinha (+10%)');
      }
      break;
    }
    case 'building-townhall': {
      const urbanNeighbors = neighborTiles.filter(
        (n) =>
          n.exists &&
          n.isCompleteBuilding &&
          (n.assetName === 'building-village' ||
            n.assetName === 'building-house' ||
            n.assetName === 'building-market')
      ).length;
      if (urbanNeighbors > 0) {
        const bonus = Math.min(0.15, urbanNeighbors * 0.05);
        factor += bonus;
        notesPt.push(`Sede integrada ao assentamento (+${Math.round(bonus * 100)}%)`);
      }
      break;
    }
    case 'building-house': {
      if (hasCompleteNeighborAsset(['building-village', 'building-market', 'building-farm'])) {
        factor += 0.05;
        notesPt.push('Bairro integrado (+5%)');
      }
      if (hasCompleteNeighborAsset(['building-smelter'])) {
        factor -= 0.05;
        notesPt.push('Vizinhança industrial (-5%)');
      }
      break;
    }
    case 'building-village': {
      if (hasCompleteNeighborAsset(['building-market'])) {
        factor += 0.1;
        notesPt.push('Comércio comunitário (+10%)');
      }
      if (
        hasCompleteNeighborAsset([
          'building-farm',
          'building-mill',
          'building-watermill',
        ])
      ) {
        factor += 0.05;
        notesPt.push('Abastecimento agrário (+5%)');
      }
      if (hasCompleteNeighborAsset(['building-smelter'])) {
        factor -= 0.1;
        notesPt.push('Poluição industrial (-10%)');
      }
      break;
    }
    case 'unit-mansion': {
      if (
        hasCompleteNeighborAsset([
          'building-castle',
          'building-townhall',
          'building-wizard-tower',
        ])
      ) {
        factor += 0.1;
        notesPt.push('Distrito nobre (+10%)');
      }
      if (hasCompleteNeighborAsset(['building-market', 'building-village'])) {
        factor += 0.05;
        notesPt.push('Patronato urbano (+5%)');
      }
      if (hasCompleteNeighborAsset(['building-smelter', 'building-mine'])) {
        factor -= 0.1;
        notesPt.push('Ruído industrial (-10%)');
      }
      break;
    }
    default:
      break;
  }

  // Adjacency 2.0: Road & city-network synergy
  const tileKey = hexKey(tile.q, tile.r);
  const road = roads?.[tileKey];
  if (road && road.owner === (tile.owner ?? 'player')) {
    const roadMetric = roadConnectivity?.tileMetricsByKey[tileKey];
    const roadSynergy =
      assetName === 'building-market' ||
      assetName === 'building-port' ||
      assetName === 'building-mine' ||
      assetName === 'building-smelter' ||
      assetName === 'dirt-lumber'
        ? Math.min(0.12, road.level * 0.03)
        : Math.min(0.08, road.level * 0.02);
    factor += roadSynergy;
    notesPt.push(
      roadMetric?.connectedToCity
        ? `Acesso viário à cidade (+${Math.round(roadSynergy * 100)}%)`
        : `Estrada local (+${Math.round(roadSynergy * 100)}%)`
    );
  }

  if (cityCenters && cityCenters.length > 0) {
    const nearCity = cityCenters.some(
      (c) => Math.max(Math.abs(tile.q - c.q), Math.abs(tile.r - c.r), Math.abs(tile.q + tile.r - c.q - c.r)) <= 1
    );
    if (
      nearCity &&
      (assetName === 'building-market' ||
        assetName === 'building-house' ||
        assetName === 'building-village' ||
        assetName === 'building-wizard-tower')
    ) {
      factor += 0.05;
      notesPt.push('Núcleo urbano (+5%)');
    }
  }

  const regBonus = regionalBonuses?.[tileKey];
  if (regBonus) {
    notesPt.push(
      `${regBonus.districtLabelPt} (+${Math.round((regBonus.multiplier - 1) * 100)}%)`
    );
  }

  return {
    factor: Math.max(0.75, Math.min(1.55, Number(factor.toFixed(2)))),
    notesPt,
  };
}

function hasAnyPositiveOutput(prod: BuildingProduction): boolean {
  return (
    prod.gold > 0 ||
    prod.wood > 0 ||
    prod.stone > 0 ||
    prod.food > 0 ||
    prod.ore > 0 ||
    prod.metal > 0 ||
    prod.science > 0
  );
}

/**
 * Smooth diminishing-returns soft-cap for stacked positive multipliers.
 * Leaves penalties (< 1) and normal early/mid-game multipliers (<= softKnee) completely untouched
 * while preventing late-game multiplicative snowballing.
 */
function softCapMultiplier(rawMult: number, softKnee = 1.85, hardCap = 2.45): number {
  if (!Number.isFinite(rawMult) || rawMult <= softKnee) return rawMult;
  const headroom = Math.max(0.05, hardCap - softKnee);
  const excess = rawMult - softKnee;
  return Number((softKnee + (headroom * excess) / (excess + headroom)).toFixed(4));
}

export function computeTurnEconomyBreakdown(params: {
  worldState: HexWorldState;
  resources: KingdomResources;
  population: number;
  unlockedTechs: TechId[];
  chosenDoctrines?: Partial<Record<TechDoctrineGroupId, TechDoctrineOptionId>>;
  units: UnitEntity[];
  assets: HexAssetEntry[];
  owner?: HexOwner;
  underConstructionKeys?: Set<string>;
  expansionWorkersUsed?: number;
  activeEffects?: ActiveWorldEffect[];
  tradePactGoldBonus?: number;
  eventGoldMultiplier?: number;
  eventFoodMultiplier?: number;
  foodDeficitTurns?: number;
  roads?: RoadMap;
  cities?: CityEntity[];
  playerCapital?: AxialCoord;
  worldSeed?: number;
  season?: SeasonId;
  weather?: ActiveClimateWeather;
  upgradingConstructionsByKey?: Record<
    string,
    { targetLevel: number; turnsRemaining: number; totalTurns: number }
  >;
  moduleConstructionsByKey?: Record<
    string,
    { moduleId: BuildingModuleId; turnsRemaining: number; totalTurns: number }
  >;
  damagedHexPenaltiesByKey?: Record<string, number>;
}): TurnProductionBreakdown {
  const {
    worldState,
    resources,
    population,
    unlockedTechs,
    chosenDoctrines,
    units,
    assets,
    owner = 'player',
    underConstructionKeys,
    expansionWorkersUsed = 0,
    activeEffects = [],
    tradePactGoldBonus = 0,
    eventGoldMultiplier = 1,
    eventFoodMultiplier = 1,
    foodDeficitTurns = 0,
    roads = {},
    cities,
    playerCapital,
    worldSeed,
    season,
    weather = createInitialClimateWeather(),
    upgradingConstructionsByKey = {},
    moduleConstructionsByKey = {},
    damagedHexPenaltiesByKey = {},
  } = params;

  const mods = getTechModifiers(unlockedTechs, chosenDoctrines);
  const seasonProfile = season ? getSeasonEconomicProfile(season) : null;
  const seasonFoodMult = seasonProfile ? seasonProfile.foodProductionMult : 1;
  const seasonWoodMult = seasonProfile ? seasonProfile.woodProductionMult : 1;
  const seasonTradeMult = seasonProfile ? seasonProfile.tradeBonusMod : 1;
  const seasonUpkeepMult = seasonProfile ? seasonProfile.upkeepMult : 1;
  const seasonFoodDemandMult = seasonProfile ? seasonProfile.foodDemandMult : 1;
  const seasonPopGrowthMod = seasonProfile ? seasonProfile.popGrowthBonusMod : 0;

  const weatherFoodMult = weather?.foodProductionMult ?? 1;
  const weatherWoodMult = weather?.woodProductionMult ?? 1;
  const weatherGoldMult = weather?.goldProductionMult ?? 1;

  const activeCities =
    owner === 'player'
      ? cities && cities.length > 0
        ? cities
        : ensureStarterCapitalCity({
            playerCapital,
            worldState,
            worldSeed,
            existingCities: [],
          })
      : [];

  const cityCenters = activeCities.map((c) => c.center);

  const roadConnectivity = computeRoadConnectivity({
    worldState,
    roads,
    cityCenters: activeCities.map((c) => ({
      id: c.id,
      center: c.center,
      level: c.level,
    })),
    assets,
    owner,
    underConstructionKeys,
  });

  const previousPrimaryByCityId: Record<string, RegionalSpecializationId> = {};
  for (const c of activeCities) {
    const prevId = c.primarySpecialization?.id ?? c.specializations?.[0]?.id;
    if (prevId) {
      previousPrimaryByCityId[c.id] = prevId;
    }
  }

  const regionalSummary = evaluateRegionalWorld({
    worldState,
    cities: activeCities.map((c) => ({
      id: c.id,
      name: c.name,
      center: c.center,
      owner: c.owner,
      level: c.level,
    })),
    roads,
    connectivity: roadConnectivity,
    assets,
    underConstructionKeys,
    previousPrimaryByCityId,
    owner,
  });

  // City-level regional specialization flat & capacity bonuses (computed once per city, never duplicated in tile efficiency)
  let regionalBonusGold = 0;
  let regionalBonusScience = 0;
  let regionalStorageBonus = 0;
  let regionalFoodStorageBonus = 0;
  let regionalHousingBonus = 0;
  let regionalRoadUpkeepSaved = 0;

  if (owner === 'player') {
    for (const profile of Object.values(regionalSummary.cityProfilesById)) {
      const spec = profile.primarySpecialization;
      const tier = SPECIALIZATION_STAGE_META[spec.stage].tier;
      if (spec.id === 'agricultural') {
        regionalFoodStorageBonus += tier === 3 ? 40 : tier === 2 ? 24 : 12;
      } else if (spec.id === 'port') {
        regionalStorageBonus += tier === 3 ? 40 : tier === 2 ? 25 : 12;
        regionalBonusGold += tier === 3 ? 15 : tier === 2 ? 9 : 4;
      } else if (spec.id === 'commercial') {
        regionalBonusGold += tier === 3 ? 15 : tier === 2 ? 9 : 4;
      } else if (spec.id === 'urban') {
        regionalHousingBonus += tier === 3 ? 4 : tier === 2 ? 2 : 0;
        regionalBonusGold += tier === 3 ? 12 : tier === 2 ? 6 : 2;
      } else if (spec.id === 'academic') {
        regionalBonusScience += tier === 3 ? 6 : tier === 2 ? 3 : 1;
      } else if (spec.id === 'forestry') {
        regionalRoadUpkeepSaved += tier === 3 ? 3 : tier === 2 ? 2 : 1;
      }
    }
  }

  let effectGoldMult = eventGoldMultiplier;
  let effectFoodMult = eventFoodMultiplier;
  let effectScienceBonus = 0;
  let effectEffPenalty = 0;
  for (const eff of activeEffects) {
    if (typeof eff.goldMultiplierMod === 'number') {
      effectGoldMult *= eff.goldMultiplierMod;
    }
    if (typeof eff.foodMultiplierMod === 'number') {
      effectFoodMult *= eff.foodMultiplierMod;
    }
    if (typeof eff.scienceBonusPerTurn === 'number') {
      effectScienceBonus += eff.scienceBonusPerTurn;
    }
    if (typeof eff.efficiencyPenalty === 'number') {
      effectEffPenalty += eff.efficiencyPenalty;
    }
  }
  const effectFactor = Math.max(0.5, 1 - effectEffPenalty);

  let capacity = BASE_HOUSING_CAPACITY + regionalHousingBonus + mods.housingBonus;
  let storageBonus = mods.bonusStorage + regionalStorageBonus;
  let moduleFoodStorageBonus = 0;
  let urbanQualityScore = mods.urbanQualityBonus;

  let baseGoldGross = 8; // royal base tax
  let buildingMaint = 0;
  let baseWoodProd = 2; // basic gathering
  let baseStoneProd = 1;
  let baseFoodProd = 4;
  let baseOreProd = 0;
  let baseScienceProd = 1;
  let underConstructionCount = 0;

  const workOrders: BuildingWorkOrder[] = [];
  const completedBuildings: Array<{
    key: string;
    tile: PlacedHex;
    assetName: string;
    level: number;
    maxLevel: number;
    stats: EffectiveBuildingStats;
    installedModules: BuildingModuleId[];
    modEff: AggregatedTileModuleEffects;
    moduleConstructionInProgress: {
      moduleId: BuildingModuleId;
      labelPt: string;
      turnsRemaining: number;
      totalTurns: number;
    } | null;
    bDef: ReturnType<typeof getBuildingDefinition>;
    hasWaterNeighbor: boolean;
    upgradeInProgress: {
      targetLevel: number;
      turnsRemaining: number;
      totalTurns: number;
    } | null;
    locationFactor: number;
    locationNotesPt: string[];
    chainAdj: ChainAdjacencyEffectReport;
    logisticsFactor: number;
    logisticsEfficiencyPct: number;
    logisticsStatusPt: string;
    districtLabelPt: string | null;
    districtMultiplier: number;
    districtGoldFlat: number;
    hasRoad: boolean;
    roadLevel: number;
    roadBonusNotesPt: string[];
  }> = [];
  const buildingsByKey: Record<string, BuildingOperationReport> = {};

  const villagePopulationsByKey: Record<string, number> = {};
  const structureWorkerDemandsByKey: Record<string, number> = {};

  for (const tile of Object.values(worldState.hexes)) {
    if (tile.owner !== owner) continue;
    const key = hexKey(tile.q, tile.r);
    const assetName = assets[tile.structureIndex]?.name ?? '';
    const isDepletedNaturalForest = Boolean(
      tile.forestDepleted && assetName === DEPLETED_FOREST_ASSET_NAME
    );
    const isUnderConstruction = Boolean(underConstructionKeys?.has(key));
    const level = getBuildingLevel(tile);
    const stats = getEffectiveBuildingStats(assetName, level);
    const installedModules = getInstalledModules(tile);
    const modEff = aggregateTileModuleEffects(assetName, installedModules);
    const upgradeInfo = upgradingConstructionsByKey[key] ?? null;
    const rawModProgress = moduleConstructionsByKey[key] ?? null;
    const moduleConstructionInProgress = rawModProgress
      ? {
          moduleId: rawModProgress.moduleId,
          labelPt: BUILDING_MODULES[rawModProgress.moduleId]?.labelPt ?? rawModProgress.moduleId,
          turnsRemaining: rawModProgress.turnsRemaining,
          totalTurns: rawModProgress.totalTurns,
        }
      : null;

    const terrainInfo = getHexTerrainAndResource(tile.q, tile.r, tile);
    const strategic = getStrategicRegionInfo(tile.q, tile.r, tile);

    // Natural tile baseline yield + strategic rare node bonus
    if (terrainInfo.resourceType === 'wood' && !tile.forestDepleted) baseWoodProd += 1;
    if (terrainInfo.resourceType === 'food') baseFoodProd += 1;
    if (terrainInfo.resourceType === 'water') baseFoodProd += 1;
    if (terrainInfo.resourceType === 'ore') baseStoneProd += 2;

    baseGoldGross += strategic.bonusGoldPerTurn;
    baseFoodProd += strategic.bonusFoodPerTurn;
    baseOreProd += strategic.bonusOrePerTurn;
    baseScienceProd += strategic.bonusSciencePerTurn;

    const roadHere = roads[key];
    const hasRoadHere = Boolean(roadHere && roadHere.owner === owner);
    const roadLevelHere = hasRoadHere && roadHere ? roadHere.level : 0;

    if (isUnderConstruction) {
      underConstructionCount += 1;
      buildingsByKey[key] = {
        key,
        assetName,
        labelPt: stats.labelPt,
        level,
        maxLevel: stats.maxLevel,
        status: 'under_construction',
        statusLabelPt: 'Em construção',
        reasonPt: 'Aguardando conclusão da obra',
        seasonalNotePt: null,
        upgradeInProgress: upgradeInfo,
        installedModules,
        moduleConstructionInProgress,
        workersAssigned: 0,
        workersRequired: stats.workersRequired,
        localWorkersFromVillages: 0,
        locationEfficiencyPct: 100,
        effectiveEfficiencyPct: 0,
        locationBonusNotesPt: [],
        logisticsEfficiencyPct: 100,
        logisticsStatusPt: 'Em construção',
        districtLabelPt: null,
        hasRoad: hasRoadHere,
        roadLevel: roadLevelHere,
        roadBonusNotesPt: [],
        potentialProduction: { ...stats.production },
        actualProduction: { ...ZERO_PROD },
        effectiveHousingCapacity: 0,
        effectiveStorageGeneral: 0,
        effectiveStorageFood: 0,
        effectiveDefenseBonus: 0,
        effectiveMaintenanceGold: 0,
        inputConsumed: {},
        positiveNeighborKeys: [],
        penaltyNeighborKeys: [],
        capacitySummaryPt: null,
        resourceOriginPt: null,
        workerOriginPt: null,
        bonusSummaryPt: [],
        penaltySummaryPt: [],
      };
      continue;
    }

    const bDef = stats.baseDef;
    const isConstructedAsset =
      !isDepletedNaturalForest &&
      (stats.housingCapacity > 0 ||
        stats.workersRequired > 0 ||
        stats.storageBonus > 0 ||
        stats.defenseBonus > 0 ||
        stats.maintenanceGold > 0 ||
        hasAnyPositiveOutput(stats.production));

    if (!isConstructedAsset) continue;

    if (assetName === 'building-village') {
      villagePopulationsByKey[key] =
        typeof tile.meta?.localPopulation === 'number' && Number.isFinite(tile.meta.localPopulation)
          ? Math.max(1, tile.meta.localPopulation)
          : stats.housingCapacity + modEff.housingBonus;
    }
    if (stats.workersRequired > 0) {
      structureWorkerDemandsByKey[key] = stats.workersRequired;
    }

    capacity += stats.housingCapacity + modEff.housingBonus;
    storageBonus += stats.storageBonus + modEff.storageGeneralBonus;
    moduleFoodStorageBonus += modEff.storageFoodBonus;
    buildingMaint += Math.max(0, stats.maintenanceGold + modEff.maintenanceDelta);
    urbanQualityScore += stats.urbanQualityBonus;
    urbanQualityScore += modEff.urbanQualityBonus;

    const loc = computeBuildingLocationEfficiency(
      worldState,
      tile,
      assetName,
      assets,
      underConstructionKeys,
      roads,
      roadConnectivity,
      cityCenters,
      regionalSummary.hexBonusesByKey
    );

    const chainAdj = computeBuildingChainAdjacency({
      worldState,
      tile,
      assetName,
      assets,
      underConstructionKeys,
    });

    // Avoid double-counting locationFactor water note on Farm since Stage 2 chainAdj handles irrigation and water-neighbor bonus
    let adjustedLocFactor = loc.factor;
    if (
      assetName === 'building-farm' &&
      (chainAdj.isIrrigated ||
        chainAdj.hasWaterAccess ||
        loc.notesPt.includes('Água próxima (+15%)'))
    ) {
      adjustedLocFactor = Math.max(0.75, Number((loc.factor - 0.15).toFixed(2)));
    }
    const mergedNotes = Array.from(
      new Set([
        ...(assetName === 'building-farm'
          ? loc.notesPt.filter((n) => n !== 'Água próxima (+15%)')
          : loc.notesPt),
        ...chainAdj.notesPt,
      ])
    );

    const logistics = computeBuildingLogistics({
      q: tile.q,
      r: tile.r,
      cityCenters,
      roads,
      connectivity: roadConnectivity,
      worldState,
      assets,
    });

    const regBonus = regionalSummary.hexBonusesByKey[key];

    const hasWaterNeighbor = chainAdj.hasWaterAccess;

    workOrders.push({
      key,
      assetName,
      labelPt: stats.labelPt,
      role: bDef.role,
      workersRequired: stats.workersRequired,
    });

    completedBuildings.push({
      key,
      tile,
      assetName,
      level,
      maxLevel: stats.maxLevel,
      stats,
      installedModules,
      modEff,
      moduleConstructionInProgress,
      bDef,
      hasWaterNeighbor,
      upgradeInProgress: upgradeInfo,
      locationFactor: adjustedLocFactor,
      locationNotesPt: mergedNotes,
      chainAdj,
      logisticsFactor: Number(
        Math.min(1.45, logistics.factor + modEff.logisticsBonusPct).toFixed(2)
      ),
      logisticsEfficiencyPct: Math.round(
        Math.min(1.45, logistics.factor + modEff.logisticsBonusPct) * 100
      ),
      logisticsStatusPt: logistics.labelPt,
      districtLabelPt: regBonus?.districtLabelPt ?? null,
      districtMultiplier: regBonus?.multiplier ?? 1,
      districtGoldFlat: regBonus?.bonusGoldFlat ?? 0,
      hasRoad: logistics.hasRoad,
      roadLevel: logistics.roadLevel,
      roadBonusNotesPt: logistics.notesPt,
    });
  }

  const adjacencyPools = evaluateWorldAdjacencyPools({
    worldState,
    assets,
    owner,
    underConstructionKeys,
    villagePopulationsByKey,
    structureWorkerDemandsByKey,
  });

  // Military unit maintenance & population slot usage
  const milPower = computeFactionMilitaryPower(
    worldState,
    units,
    assets,
    owner,
    unlockedTechs,
    underConstructionKeys,
    undefined,
    chosenDoctrines
  );
  const unitPopUsed = units
    .filter((u) => u.owner === owner && u.hp > 0)
    .reduce((sum, u) => sum + (u.type === 'knight' || u.type === 'warship' ? 2 : 1), 0);

  // 1. Allocate workers deterministically per building
  const workerAlloc = allocateWorkersToBuildings({
    population,
    unitWorkersUsed: unitPopUsed,
    expansionWorkersUsed,
    workOrders,
  });

  // Level-scaled input helpers for Serraria and Fundição (upgrades improve efficiency per unit input while respecting real resource demand)
  const getLumberTimberDemandPerTurn = (item: (typeof completedBuildings)[number]): number => {
    const levelExtra = Math.max(0, item.level - 1) * 1.0;
    const dryingDiscount = item.installedModules.includes('lumber_drying_yard') ? 1.0 : 0;
    return Math.max(2.5, DEFAULT_ADJACENCY_CONFIG.lumber.timberInputPerTurn + levelExtra - dryingDiscount);
  };

  const getSmelterOreDemandPerTurn = (item: (typeof completedBuildings)[number]): number => {
    const baseOre = item.bDef.inputConsumption?.ore ?? 0;
    if (baseOre <= 0) return 0;
    return baseOre + Math.max(0, item.level - 1);
  };

  const getSmelterFuelDemandPerTurn = (item: (typeof completedBuildings)[number]): number => {
    const levelExtra = Math.max(0, item.level - 1) * 0.5;
    const coolingDiscount = item.installedModules.includes('smelter_cooling') ? 0.4 : 0;
    return Math.max(1.2, DEFAULT_ADJACENCY_CONFIG.smelter.woodFuelPerTurn + levelExtra - coolingDiscount);
  };

  const getMillConversionBonus = (item: (typeof completedBuildings)[number]): number => {
    if (item.assetName === 'building-watermill') {
      return item.level >= 3 ? 0.22 : item.level === 2 ? 0.12 : 0.04;
    }
    return item.level >= 3 ? 0.16 : item.level === 2 ? 0.08 : 0;
  };

  // Precompute hydraulic irrigation aura from operating Moinhos Fluviais (wires watermill_sluice_channel.riverIrrigationBonusPct)
  const watermillIrrigationAuraByFarmKey: Record<
    string,
    { bonus: number; providerKeys: string[] }
  > = {};
  const watermillIrrigatedFarmsCountByKey: Record<string, { count: number; auraPct: number }> = {};
  for (const wm of completedBuildings) {
    if (wm.assetName !== 'building-watermill' || !wm.chainAdj.hasWaterAccess) continue;
    const wmAssign = workerAlloc.assignmentsByKey[wm.key];
    const wmWorkerRatio = wmAssign
      ? computeWorkerProductionScale(wmAssign.assigned, wmAssign.required)
      : 1;
    if (wmWorkerRatio <= 0) continue;
    const baseAura = wm.level >= 3 ? 0.16 : wm.level === 2 ? 0.12 : 0.08;
    const modAura = wm.modEff.riverIrrigationBonusPct ?? 0;
    const auraStrength = Math.min(0.28, (baseAura + modAura) * wmWorkerRatio);
    let irrigatedCount = 0;
    for (const n of getHexNeighbors(worldState, wm.tile.q, wm.tile.r, assets, underConstructionKeys)) {
      if (!n.exists || !n.isCompleteBuilding || n.assetName !== 'building-farm' || n.owner !== owner) {
        continue;
      }
      irrigatedCount += 1;
      const existing = watermillIrrigationAuraByFarmKey[n.key];
      if (!existing) {
        watermillIrrigationAuraByFarmKey[n.key] = {
          bonus: Number(auraStrength.toFixed(3)),
          providerKeys: [wm.key],
        };
      } else {
        const combined = Math.min(0.3, Math.max(existing.bonus, auraStrength) + Math.min(existing.bonus, auraStrength) * 0.35);
        existing.bonus = Number(combined.toFixed(3));
        existing.providerKeys.push(wm.key);
      }
    }
    if (irrigatedCount > 0) {
      watermillIrrigatedFarmsCountByKey[wm.key] = {
        count: irrigatedCount,
        auraPct: Math.round(auraStrength * 100),
      };
    }
  }

  const farmCycle = season ? getFarmSeasonalCycleProfile(season, weather.id) : null;

  // 1b. Resolve finite Forest timber & fuel extraction for Serrarias and Fundições
  const timberConsumers: Array<{
    key: string;
    q: number;
    r: number;
    assetName: 'dirt-lumber' | 'building-smelter' | 'building-cabin';
    woodDemand: number;
    allowOwnTile: boolean;
  }> = [];

  for (const item of completedBuildings) {
    const assign = workerAlloc.assignmentsByKey[item.key];
    const workerRatio = assign
      ? computeWorkerProductionScale(assign.assigned, assign.required)
      : 1;
    if (workerRatio <= 0) continue;
    if (item.assetName === 'dirt-lumber') {
      timberConsumers.push({
        key: item.key,
        q: item.tile.q,
        r: item.tile.r,
        assetName: 'dirt-lumber',
        woodDemand: getLumberTimberDemandPerTurn(item) * workerRatio,
        allowOwnTile: true,
      });
    } else if (item.assetName === 'building-smelter') {
      timberConsumers.push({
        key: item.key,
        q: item.tile.q,
        r: item.tile.r,
        assetName: 'building-smelter',
        woodDemand: getSmelterFuelDemandPerTurn(item) * workerRatio,
        allowOwnTile: false,
      });
    } else if (item.assetName === 'building-cabin') {
      const cabinWoodDemand = Math.max(
        0,
        (item.stats.production.wood * (1 + item.modEff.prodPct.wood) +
          item.modEff.forestPressureDelta) *
          workerRatio
      );
      if (cabinWoodDemand > 0) {
        timberConsumers.push({
          key: item.key,
          q: item.tile.q,
          r: item.tile.r,
          assetName: 'building-cabin',
          woodDemand: cabinWoodDemand,
          allowOwnTile: true,
        });
      }
    }
  }

  const forestTimber = resolveForestTimberChain({
    worldState,
    assets,
    consumers: timberConsumers,
    owner,
  });

  // Compute Smelter fuel ratios (prefer adjacent active Forest woodStock; fallback to kingdom wood stock)
  let remainingKingdomWoodFuel = Math.max(0, resources.wood || 0);
  const smelterFuelByKey: Record<
    string,
    { fuelRatio: number; usedForestFuel: boolean; kingdomFuelUsed: number; forestFuelUsed: number }
  > = {};
  let totalKingdomWoodFuelConsumed = 0;

  for (const item of completedBuildings) {
    if (item.assetName !== 'building-smelter') continue;
    const assign = workerAlloc.assignmentsByKey[item.key];
    const workerRatio = assign
      ? computeWorkerProductionScale(assign.assigned, assign.required)
      : 1;
    const neededFuel = getSmelterFuelDemandPerTurn(item) * workerRatio;
    const forestFuelUsed = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
    let kingdomFuelUsed = 0;
    if (forestFuelUsed < neededFuel && remainingKingdomWoodFuel > 0) {
      const deficit = neededFuel - forestFuelUsed;
      kingdomFuelUsed = Math.min(remainingKingdomWoodFuel, deficit);
      remainingKingdomWoodFuel -= kingdomFuelUsed;
      totalKingdomWoodFuelConsumed += kingdomFuelUsed;
    }
    const totalSupplied = forestFuelUsed + kingdomFuelUsed;
    const fuelRatio = neededFuel > 0 ? Math.min(1, totalSupplied / neededFuel) : 1;
    smelterFuelByKey[item.key] = {
      fuelRatio,
      usedForestFuel: forestFuelUsed > 0,
      kingdomFuelUsed,
      forestFuelUsed,
    };
  }

  const computeResilientMultiplier = (
    rawMult: number,
    resilience: number,
    extraMitigation = 0
  ): number => {
    if (rawMult >= 1) return rawMult;
    const totalResilience = Math.min(0.75, resilience + extraMitigation);
    return 1 - (1 - rawMult) * (1 - totalResilience);
  };

  const getRegionalSpecForHex = (key: string) => {
    const cityId = regionalSummary.controllingCityIdByHexKey[key];
    return cityId ? regionalSummary.cityProfilesById[cityId]?.primarySpecialization ?? null : null;
  };

  // Helper to resolve base ore/stone for Mountain deposits without creating extra TerrainTypes
  const getEffectiveMineDepositProduction = (item: (typeof completedBuildings)[number]) => {
    const baseMineDef = item.stats.baseDef.production;
    const levelScaleOre = baseMineDef.ore > 0 ? item.stats.production.ore / baseMineDef.ore : 1;
    const levelScaleStone =
      baseMineDef.stone > 0 ? item.stats.production.stone / baseMineDef.stone : 1;
    const dep = item.chainAdj.mountainDeposit;
    const template =
      dep === 'stone'
        ? DEFAULT_ADJACENCY_CONFIG.mine.stoneDepositOutput
        : dep === 'ore'
          ? DEFAULT_ADJACENCY_CONFIG.mine.oreDepositOutput
          : DEFAULT_ADJACENCY_CONFIG.mine.mixedDepositOutput;
    return {
      stone: template.stone * levelScaleStone,
      ore: template.ore * levelScaleOre,
    };
  };

  // 2. First pass: calculate ore extraction and pre-starvation food (including Farm -> Mill + Curral + Doca chains)
  const pass1MineOres: number[] = [];
  let preStarveFoodProd = baseFoodProd * seasonFoodMult * weatherFoodMult;
  const pass1Farms: Array<{ key: string; q: number; r: number; rawGrainProduced: number }> = [];
  const pass1Mills: Array<{
    key: string;
    q: number;
    r: number;
    assetName: 'building-mill' | 'building-watermill';
    processingCapacity: number;
    efficiencyMultiplier: number;
    conversionBonus?: number;
  }> = [];

  for (const item of completedBuildings) {
    const assign = workerAlloc.assignmentsByKey[item.key];
    const workerRatio = assign
      ? computeWorkerProductionScale(assign.assigned, assign.required)
      : 1;
    const damagePct = Math.max(0, Math.min(65, damagedHexPenaltiesByKey[item.key] ?? 0));
    const damageMult = damagePct > 0 ? Math.max(0.35, (100 - damagePct) / 100) : 1;
    const rawScale =
      item.locationFactor *
      item.logisticsFactor *
      item.districtMultiplier *
      workerRatio *
      damageMult *
      effectFactor;
    const citySpec = getRegionalSpecForHex(item.key);
    const citySpecTier = citySpec ? SPECIALIZATION_STAGE_META[citySpec.stage].tier : 0;

    if (item.assetName === 'building-mine' || item.stats.production.ore > 0) {
      const regMiningMult =
        citySpec?.id === 'mining' ? (citySpecTier === 3 ? 1.15 : citySpecTier === 2 ? 1.1 : 1.06) : 1;
      const effRainOrePass1 =
        weather.id === 'rain' || weather.id === 'storm'
          ? 1 - 0.15 * (1 - Math.min(0.75, item.modEff.rainStormResilience))
          : 1;
      const baseOre =
        item.assetName === 'building-mine'
          ? getEffectiveMineDepositProduction(item).ore
          : item.stats.production.ore;
      const chainMult = item.assetName === 'building-mine' ? item.chainAdj.netMultiplier : 1;
      pass1MineOres.push(
        baseOre *
          (1 + item.modEff.prodPct.ore) *
          rawScale *
          chainMult *
          mods.stoneOreMultiplier *
          mods.oreBonusMultiplier *
          regMiningMult *
          effRainOrePass1
      );
    }

    if (item.stats.production.food > 0 || item.modEff.flatFood > 0) {
      const waterMitigation =
        weather.id === 'drought_weather' && item.hasWaterNeighbor ? 0.35 : 0;
      const techMitigation = unlockedTechs.includes('agriculture') ? 0.1 : 0;
      const regionalFoodMitigation =
        citySpec?.id === 'agricultural'
          ? citySpecTier === 3
            ? 0.15
            : citySpecTier === 2
              ? 0.1
              : 0.05
          : 0;
      const seasonModResilience =
        item.modEff.seasonalResilience +
        (season === 'winter' ? item.modEff.winterResilience : 0);
      const weatherModResilience =
        item.modEff.seasonalResilience +
        (weather.id === 'frost' ? item.modEff.winterResilience : 0) +
        (weather.id === 'drought_weather' ? item.modEff.droughtResilience : 0) +
        (weather.id === 'rain' || weather.id === 'storm'
          ? item.modEff.rainStormResilience
          : 0);
      const springSummerBonus =
        season === 'spring' || season === 'summer'
          ? item.modEff.springSummerFoodPct
          : 0;
      const effSeasonFood = computeResilientMultiplier(
        seasonFoodMult,
        item.stats.seasonalResilience + seasonModResilience,
        techMitigation + regionalFoodMitigation
      );
      const effWeatherFood = computeResilientMultiplier(
        weatherFoodMult,
        item.stats.seasonalResilience + weatherModResilience,
        waterMitigation
      );
      const climateFactor =
        (1 + item.modEff.prodPct.food + springSummerBonus) *
        mods.foodMultiplier *
        effectFoodMult *
        effSeasonFood *
        effWeatherFood;

      if (item.assetName === 'building-farm') {
        const wmAura = watermillIrrigationAuraByFarmKey[item.key]?.bonus ?? 0;
        const winterReserveMitigation =
          season === 'winter' && item.modEff.storageFoodBonus > 0 ? 0.18 : 0;
        const effFarmSeason = farmCycle
          ? computeResilientMultiplier(
              farmCycle.grainYieldMult,
              item.stats.seasonalResilience + seasonModResilience + winterReserveMitigation,
              techMitigation + regionalFoodMitigation + wmAura * 0.5
            )
          : effSeasonFood;
        const hasAdjMill = item.chainAdj.positiveNeighborKeys.some((k) => {
          const nt = worldState.hexes[k];
          const nAsset = nt ? assets[nt.structureIndex]?.name : '';
          return nAsset === 'building-mill' || nAsset === 'building-watermill';
        });
        const cropLossMitigation = Math.min(
          0.85,
          item.stats.seasonalResilience +
            Math.max(seasonModResilience, weatherModResilience) +
            winterReserveMitigation +
            (item.chainAdj.isIrrigated ? 0.2 : 0) +
            wmAura * 0.75 +
            techMitigation +
            regionalFoodMitigation +
            (hasAdjMill ? 0.12 : 0)
        );
        const cropLossFactor =
          farmCycle && farmCycle.cropLossRisk > 0
            ? 1 - farmCycle.cropLossRisk * (1 - cropLossMitigation)
            : 1;
        const effFarmWeather = computeResilientMultiplier(
          weatherFoodMult,
          item.stats.seasonalResilience + weatherModResilience,
          waterMitigation + wmAura * 0.65
        );
        const farmClimateFactor =
          (1 + item.modEff.prodPct.food + springSummerBonus) *
          mods.foodMultiplier *
          effectFoodMult *
          effFarmSeason *
          effFarmWeather *
          cropLossFactor;
        const farmPositiveScale = softCapMultiplier(
          item.locationFactor *
            item.logisticsFactor *
            item.districtMultiplier *
            item.chainAdj.netMultiplier *
            (1 + wmAura),
          1.85,
          2.45
        );
        const rawGrain =
          item.stats.production.food *
          farmClimateFactor *
          farmPositiveScale *
          workerRatio *
          damageMult *
          effectFactor *
          item.chainAdj.terrainMultiplier;
        pass1Farms.push({
          key: item.key,
          q: item.tile.q,
          r: item.tile.r,
          rawGrainProduced: Math.max(0, rawGrain),
        });
      } else if (
        item.assetName === 'building-mill' ||
        item.assetName === 'building-watermill'
      ) {
        const isWaterMill = item.assetName === 'building-watermill';
        const hasWater = !isWaterMill || item.chainAdj.hasWaterAccess;
        const baseCap = isWaterMill
          ? DEFAULT_ADJACENCY_CONFIG.mill.watermillGrainCapacity
          : DEFAULT_ADJACENCY_CONFIG.mill.millGrainCapacity;
        const capScale = item.stats.production.food / Math.max(1, item.stats.baseDef.production.food);
        const cap = hasWater
          ? baseCap *
            capScale *
            (1 + item.modEff.millingCapacityPct) *
            workerRatio *
            damageMult *
            item.chainAdj.netMultiplier
          : 0;
        pass1Mills.push({
          key: item.key,
          q: item.tile.q,
          r: item.tile.r,
          assetName: item.assetName,
          processingCapacity: Math.max(0, cap),
          efficiencyMultiplier:
            item.locationFactor *
            item.logisticsFactor *
            item.districtMultiplier *
            (1 + item.modEff.prodPct.food),
          conversionBonus: getMillConversionBonus(item),
        });
      } else if (item.assetName === 'building-sheep') {
        const pastureRatio =
          adjacencyPools.pasture.consumersByKey[item.key]?.fulfillmentRatio ?? 0;
        preStarveFoodProd +=
          item.stats.production.food *
          climateFactor *
          rawScale *
          pastureRatio *
          item.chainAdj.netMultiplier;
      } else if (item.assetName === 'building-dock') {
        const fishingRatio =
          adjacencyPools.fishing.consumersByKey[item.key]?.fulfillmentRatio ?? 0;
        preStarveFoodProd += item.stats.production.food * climateFactor * rawScale * fishingRatio;
      } else {
        preStarveFoodProd += item.stats.production.food * climateFactor * rawScale;
      }
      if (item.modEff.flatFood > 0 && workerRatio > 0) {
        preStarveFoodProd += item.modEff.flatFood * workerRatio * damageMult * effectFactor;
      }
    }
  }

  const pass1GrainChain = solveGrainProcessingChain({
    worldState,
    farms: pass1Farms,
    mills: pass1Mills,
  });
  for (const excess of Object.values(pass1GrainChain.excessGrainByFarmKey)) {
    preStarveFoodProd += excess;
  }
  for (const procFood of Object.values(pass1GrainChain.processedFoodByMillKey)) {
    preStarveFoodProd += procFood;
  }

  // 3. Evaluate food balance & starvation factor (includes 1-turn safety margin grace period)
  const popDynamicsPreview = evaluatePopulationDynamics({
    population,
    housingCapacity: capacity,
    workerAllocation: workerAlloc,
    foodStock: resources.food,
    foodProduced: Math.round(preStarveFoodProd),
    foodDeficitTurns,
    activeEffects,
    foodDemandMult: seasonFoodDemandMult,
    seasonalPopGrowthBonusMod: seasonPopGrowthMod,
    urbanQualityScore,
    roadConnectivityScore: roadConnectivity.networks.filter((n) => n.connectedCityIds.length >= 2).length,
    stabilityBonus: activeCities.some((c) => c.connectedCityIds.length > 0) ? 1 : 0,
  });
  const starvationFactor = popDynamicsPreview.starvationFactor;

  // 4. Compute input availability ratio (e.g. Ore -> Metal for Fundições, scaled with building level)
  let totalOreDemand = 0;
  for (const item of completedBuildings) {
    const reqOre = getSmelterOreDemandPerTurn(item);
    if (reqOre <= 0) continue;
    const assign = workerAlloc.assignmentsByKey[item.key];
    const workerRatio = assign ? assign.ratio : 1;
    if (workerRatio <= 0) continue;
    const fuelInfo = smelterFuelByKey[item.key];
    if (fuelInfo && fuelInfo.fuelRatio <= 0.01) continue;
    totalOreDemand += reqOre * workerRatio * (fuelInfo ? fuelInfo.fuelRatio : 1);
  }

  const actualMineOre = pass1MineOres.reduce(
    (sum, ore) => sum + Math.round(ore * starvationFactor),
    0
  );
  const availableOrePool = Math.max(0, (resources.ore || 0) + Math.floor(baseOreProd + actualMineOre));
  const oreInputRatio =
    totalOreDemand > 0 ? Math.min(1, availableOrePool / totalOreDemand) : 1;

  // 5. Final per-building production & status aggregation (pre-Market so Markets observe active producers)
  const finalFarms: Array<{ key: string; q: number; r: number; rawGrainProduced: number }> = [];
  const finalMills: Array<{
    key: string;
    q: number;
    r: number;
    assetName: 'building-mill' | 'building-watermill';
    processingCapacity: number;
    efficiencyMultiplier: number;
    conversionBonus?: number;
  }> = [];

  interface PendingBuildingOutput {
    item: (typeof completedBuildings)[number];
    workersAssigned: number;
    workersRequired: number;
    workerRatio: number;
    inputRatio: number;
    fuelRatio: number;
    timberRatio: number;
    pastureRatio: number;
    fishingRatio: number;
    combinedFactor: number;
    effSeasonFood: number;
    effWeatherFood: number;
    effSeasonWood: number;
    effWeatherWood: number;
    effSeasonGold: number;
    effWeatherGold: number;
    effRainStoneOre: number;
    seasonModRes: number;
    weatherModRes: number;
    regCommerceMult: number;
    actualProduction: BuildingProduction;
    inputConsumed: Partial<Record<InputResourceKey, number>>;
    oreUsed: number;
  }

  const pendingOutputs: PendingBuildingOutput[] = [];

  for (const item of completedBuildings) {
    const assign = workerAlloc.assignmentsByKey[item.key];
    const workersAssigned = assign ? assign.assigned : 0;
    const workersRequired = assign ? assign.required : item.stats.workersRequired;
    const workerRatio = assign
      ? computeWorkerProductionScale(assign.assigned, assign.required)
      : 1;

    const reqOreInput = getSmelterOreDemandPerTurn(item);
    const inputRatio = reqOreInput > 0 ? oreInputRatio : 1;
    const fuelInfo = smelterFuelByKey[item.key];
    const fuelRatio = item.assetName === 'building-smelter' ? (fuelInfo?.fuelRatio ?? 0) : 1;

    let timberRatio = 1;
    if (item.assetName === 'dirt-lumber') {
      const neededTimber = getLumberTimberDemandPerTurn(item) * workerRatio;
      const suppliedTimber = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
      timberRatio = neededTimber > 0 ? Math.min(1, suppliedTimber / neededTimber) : 0;
    }

    let cabinTimberFactor = 1;
    let cabinHuntingFactor = 1;
    if (item.assetName === 'building-cabin') {
      const cabinWoodDemand = Math.max(
        0,
        (item.stats.production.wood * (1 + item.modEff.prodPct.wood) +
          item.modEff.forestPressureDelta) *
          workerRatio
      );
      const suppliedCabinTimber = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
      cabinTimberFactor =
        cabinWoodDemand > 0 ? Math.min(1, suppliedCabinTimber / cabinWoodDemand) : 0;

      const huntAllocRatio =
        adjacencyPools.hunting.consumersByKey[item.key]?.fulfillmentRatio ?? 0;
      cabinHuntingFactor =
        huntAllocRatio > 0 ? 0.65 + 0.5 * Math.min(1, huntAllocRatio) : 0.45;
    }

    const pastureRatio =
      item.assetName === 'building-sheep'
        ? (adjacencyPools.pasture.consumersByKey[item.key]?.fulfillmentRatio ?? 0)
        : 1;
    const fishingRatio =
      item.assetName === 'building-dock'
        ? (adjacencyPools.fishing.consumersByKey[item.key]?.fulfillmentRatio ?? 0)
        : 1;

    const damagePct = Math.max(0, Math.min(65, damagedHexPenaltiesByKey[item.key] ?? 0));
    const damageMult = damagePct > 0 ? Math.max(0.35, (100 - damagePct) / 100) : 1;

    const positiveStackedScale = softCapMultiplier(
      item.locationFactor * item.logisticsFactor * item.districtMultiplier,
      1.75,
      2.3
    );
    const combinedFactor =
      positiveStackedScale *
      workerRatio *
      inputRatio *
      fuelRatio *
      timberRatio *
      pastureRatio *
      fishingRatio *
      starvationFactor *
      damageMult *
      effectFactor;

    const citySpec = getRegionalSpecForHex(item.key);
    const citySpecTier = citySpec ? SPECIALIZATION_STAGE_META[citySpec.stage].tier : 0;
    const regMiningMult =
      citySpec?.id === 'mining' ? (citySpecTier === 3 ? 1.15 : citySpecTier === 2 ? 1.1 : 1.06) : 1;
    const regForestryMult =
      citySpec?.id === 'forestry' ? (citySpecTier === 3 ? 1.15 : citySpecTier === 2 ? 1.1 : 1.06) : 1;
    const regCommerceMult =
      citySpec?.id === 'commercial' && item.bDef.role === 'commerce'
        ? citySpecTier === 3
          ? 1.08
          : citySpecTier === 2
            ? 1.05
            : 1.03
        : 1;
    const regFoodMitigation =
      citySpec?.id === 'agricultural'
        ? citySpecTier === 3
          ? 0.15
          : citySpecTier === 2
            ? 0.1
            : 0.05
        : 0;

    const waterMitigation =
      weather.id === 'drought_weather' && item.hasWaterNeighbor ? 0.35 : 0;
    const techAgriMitigation =
      (unlockedTechs.includes('agriculture') ? 0.1 : 0) + mods.climateResilienceBonus;
    const seasonModRes =
      item.modEff.seasonalResilience +
      (season === 'winter' ? item.modEff.winterResilience : 0);
    const weatherModRes =
      item.modEff.seasonalResilience +
      (weather.id === 'frost' ? item.modEff.winterResilience : 0) +
      (weather.id === 'drought_weather' ? item.modEff.droughtResilience : 0) +
      (weather.id === 'rain' || weather.id === 'storm'
        ? item.modEff.rainStormResilience
        : 0);
    const springSummerFoodMod =
      season === 'spring' || season === 'summer' ? item.modEff.springSummerFoodPct : 0;

    const effSeasonFood = computeResilientMultiplier(
      seasonFoodMult,
      item.stats.seasonalResilience + seasonModRes,
      techAgriMitigation + regFoodMitigation
    );
    const effWeatherFood = computeResilientMultiplier(
      weatherFoodMult,
      item.stats.seasonalResilience + weatherModRes,
      waterMitigation + mods.climateResilienceBonus
    );
    const effSeasonWood = computeResilientMultiplier(
      seasonWoodMult,
      item.stats.seasonalResilience + seasonModRes
    );
    const effWeatherWood = computeResilientMultiplier(
      weatherWoodMult,
      item.stats.seasonalResilience + weatherModRes
    );
    const effSeasonGold =
      item.bDef.role === 'commerce'
        ? computeResilientMultiplier(
            seasonTradeMult,
            item.stats.seasonalResilience + seasonModRes
          )
        : 1;
    const effWeatherGold = computeResilientMultiplier(
      weatherGoldMult,
      item.stats.seasonalResilience + weatherModRes
    );

    const effRainStoneOre =
      weather.id === 'rain' || weather.id === 'storm'
        ? 1 - 0.15 * (1 - Math.min(0.75, item.modEff.rainStormResilience))
        : 1;

    const mineBase =
      item.assetName === 'building-mine'
        ? getEffectiveMineDepositProduction(item)
        : { stone: item.stats.production.stone, ore: item.stats.production.ore };

    const smelterFuelBonus =
      item.assetName === 'building-smelter' && fuelInfo?.usedForestFuel
        ? 1 + DEFAULT_ADJACENCY_CONFIG.smelter.forestFuelBonus
        : 1;

    const chainNetMult =
      item.assetName === 'building-farm' ||
      item.assetName === 'building-sheep' ||
      item.assetName === 'building-mine'
        ? item.chainAdj.netMultiplier
        : 1;
    const terrainMult =
      item.assetName === 'building-farm' ? item.chainAdj.terrainMultiplier : 1;

    const actualProduction: BuildingProduction = {
      gold:
        item.assetName === 'building-market'
          ? 0 // Resolved after producers via solveLocalCommerceChain
          : item.assetName === 'building-mill' || item.assetName === 'building-watermill'
            ? 0 // Resolved via solveGrainProcessingChain
            : Math.round(
                item.stats.production.gold *
                  (1 + item.modEff.prodPct.gold) *
                  mods.goldMultiplier *
                  effectGoldMult *
                  effSeasonGold *
                  effWeatherGold *
                  regCommerceMult *
                  combinedFactor *
                  chainNetMult
              ) + (workerRatio > 0 ? item.districtGoldFlat + item.modEff.flatGold : 0),
      wood: Math.round(
        item.stats.production.wood *
          (1 + item.modEff.prodPct.wood) *
          effSeasonWood *
          effWeatherWood *
          regForestryMult *
          combinedFactor *
          cabinTimberFactor
      ),
      stone: Math.round(
        mineBase.stone *
          (1 + item.modEff.prodPct.stone) *
          mods.stoneOreMultiplier *
          regMiningMult *
          effRainStoneOre *
          combinedFactor *
          chainNetMult
      ),
      food:
        item.assetName === 'building-farm' ||
        item.assetName === 'building-mill' ||
        item.assetName === 'building-watermill'
          ? 0 // Resolved via solveGrainProcessingChain
          : Math.round(
              item.stats.production.food *
                (1 + item.modEff.prodPct.food + springSummerFoodMod) *
                mods.foodMultiplier *
                effectFoodMult *
                effSeasonFood *
                effWeatherFood *
                combinedFactor *
                chainNetMult *
                terrainMult *
                cabinHuntingFactor
            ) +
            (workerRatio > 0
              ? Math.round(item.modEff.flatFood * starvationFactor * damageMult * effectFactor)
              : 0),
      ore: Math.round(
        mineBase.ore *
          (1 + item.modEff.prodPct.ore) *
          mods.stoneOreMultiplier *
          mods.oreBonusMultiplier *
          regMiningMult *
          effRainStoneOre *
          combinedFactor *
          chainNetMult
      ),
      metal: Math.round(
        item.stats.production.metal *
          (1 + item.modEff.prodPct.metal) *
          regMiningMult *
          combinedFactor *
          smelterFuelBonus
      ),
      science:
        Math.round(
          item.stats.production.science *
            (1 + item.modEff.prodPct.science) *
            combinedFactor
        ) + (workerRatio > 0 ? item.modEff.flatScience : 0),
    };

    if (item.assetName === 'building-farm') {
      const wmAura = watermillIrrigationAuraByFarmKey[item.key]?.bonus ?? 0;
      const winterReserveMitigation =
        season === 'winter' && item.modEff.storageFoodBonus > 0 ? 0.18 : 0;
      const effFarmSeason = farmCycle
        ? computeResilientMultiplier(
            farmCycle.grainYieldMult,
            item.stats.seasonalResilience + seasonModRes + winterReserveMitigation,
            techAgriMitigation + regFoodMitigation + wmAura * 0.5
          )
        : effSeasonFood;
      const hasAdjMill = item.chainAdj.positiveNeighborKeys.some((k) => {
        const nt = worldState.hexes[k];
        const nAsset = nt ? assets[nt.structureIndex]?.name : '';
        return nAsset === 'building-mill' || nAsset === 'building-watermill';
      });
      const cropLossMitigation = Math.min(
        0.85,
        item.stats.seasonalResilience +
          Math.max(seasonModRes, weatherModRes) +
          winterReserveMitigation +
          (item.chainAdj.isIrrigated ? 0.2 : 0) +
          wmAura * 0.75 +
          techAgriMitigation +
          regFoodMitigation +
          (hasAdjMill ? 0.12 : 0)
      );
      const cropLossFactor =
        farmCycle && farmCycle.cropLossRisk > 0
          ? 1 - farmCycle.cropLossRisk * (1 - cropLossMitigation)
          : 1;
      const effFarmWeather = computeResilientMultiplier(
        weatherFoodMult,
        item.stats.seasonalResilience + weatherModRes,
        waterMitigation + wmAura * 0.65
      );
      const farmPositiveScale = softCapMultiplier(
        item.locationFactor *
          item.logisticsFactor *
          item.districtMultiplier *
          chainNetMult *
          (1 + wmAura),
        1.85,
        2.45
      );
      const rawGrain =
        item.stats.production.food *
        (1 + item.modEff.prodPct.food + springSummerFoodMod) *
        mods.foodMultiplier *
        effectFoodMult *
        effFarmSeason *
        effFarmWeather *
        cropLossFactor *
        farmPositiveScale *
        workerRatio *
        starvationFactor *
        damageMult *
        effectFactor *
        terrainMult;
      finalFarms.push({
        key: item.key,
        q: item.tile.q,
        r: item.tile.r,
        rawGrainProduced: Math.max(0, rawGrain),
      });
    } else if (
      item.assetName === 'building-mill' ||
      item.assetName === 'building-watermill'
    ) {
      const isWaterMill = item.assetName === 'building-watermill';
      const hasWater = !isWaterMill || item.chainAdj.hasWaterAccess;
      const baseCap = isWaterMill
        ? DEFAULT_ADJACENCY_CONFIG.mill.watermillGrainCapacity
        : DEFAULT_ADJACENCY_CONFIG.mill.millGrainCapacity;
      const capScale = item.stats.production.food / Math.max(1, item.stats.baseDef.production.food);
      const cap = hasWater
        ? baseCap *
          capScale *
          (1 + item.modEff.millingCapacityPct) *
          workerRatio *
          starvationFactor *
          damageMult *
          item.chainAdj.netMultiplier
        : 0;
      finalMills.push({
        key: item.key,
        q: item.tile.q,
        r: item.tile.r,
        assetName: item.assetName,
        processingCapacity: Math.max(0, cap),
        efficiencyMultiplier:
          item.locationFactor *
          item.logisticsFactor *
          item.districtMultiplier *
          (1 + item.modEff.prodPct.food),
        conversionBonus: getMillConversionBonus(item),
      });
    }

    const oreUsed =
      reqOreInput > 0
        ? Math.round(reqOreInput * workerRatio * inputRatio * fuelRatio * 10) / 10
        : 0;
    const inputConsumed: Partial<Record<InputResourceKey, number>> = {};
    if (reqOreInput > 0) inputConsumed.ore = Math.round(oreUsed);
    if (item.assetName === 'dirt-lumber') {
      const consumedTimber = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
      if (consumedTimber > 0) inputConsumed.wood = Math.round(consumedTimber);
    } else if (item.assetName === 'building-smelter' && fuelInfo) {
      const totalFuelUsed = fuelInfo.forestFuelUsed + fuelInfo.kingdomFuelUsed;
      if (totalFuelUsed > 0) inputConsumed.wood = Math.round(totalFuelUsed);
    }

    pendingOutputs.push({
      item,
      workersAssigned,
      workersRequired,
      workerRatio,
      inputRatio,
      fuelRatio,
      timberRatio,
      pastureRatio,
      fishingRatio,
      combinedFactor,
      effSeasonFood,
      effWeatherFood,
      effSeasonWood,
      effWeatherWood,
      effSeasonGold,
      effWeatherGold,
      effRainStoneOre,
      seasonModRes,
      weatherModRes,
      regCommerceMult,
      actualProduction,
      inputConsumed,
      oreUsed,
    });
  }

  // 5b. Resolve final Grain -> Mill transformation
  const grainChain = solveGrainProcessingChain({
    worldState,
    farms: finalFarms,
    mills: finalMills,
  });

  for (const po of pendingOutputs) {
    if (po.item.assetName === 'building-farm') {
      po.actualProduction.food = Math.round(
        grainChain.excessGrainByFarmKey[po.item.key] ?? 0
      );
    } else if (
      po.item.assetName === 'building-mill' ||
      po.item.assetName === 'building-watermill'
    ) {
      const processedGrain = grainChain.grainProcessedByMillKey[po.item.key] ?? 0;
      po.actualProduction.food = grainChain.processedFoodByMillKey[po.item.key] ?? 0;
      po.actualProduction.gold =
        Math.round(
          (grainChain.processedGoldByMillKey[po.item.key] ?? 0) *
            (1 + po.item.modEff.prodPct.gold)
        ) +
        (processedGrain > 0 && po.workerRatio > 0
          ? po.item.districtGoldFlat + po.item.modEff.flatGold
          : 0);
      if (processedGrain > 0) {
        po.inputConsumed.food = Math.round(processedGrain);
      }
    }
  }

  // 5c. Resolve local Commerce chain for Markets (adjacent + road-linked producers, surplus, Ports & Modules)
  const marketInputs: Array<{
    key: string;
    q: number;
    r: number;
    capacityWeight: number;
    workerRatio: number;
    roadLevel?: number;
    installedModules?: string[];
  }> = [];
  const activeProducersByKey: Record<
    string,
    {
      assetName: string;
      q: number;
      r: number;
      isActive: boolean;
      outputUnits?: number;
      surplusBonusPct?: number;
    }
  > = {};
  const housingDemandByKey: Record<
    string,
    { assetName: string; q: number; r: number; weight: number }
  > = {};

  const computeProducerSurplusPct = (actualProduction: BuildingProduction): number => {
    let bestPct = 0;
    const checks: Array<{ prod: number; stock: number; threshold: number }> = [
      { prod: actualProduction.food, stock: resources.food ?? 0, threshold: 45 },
      { prod: actualProduction.wood, stock: resources.wood ?? 0, threshold: 45 },
      { prod: actualProduction.stone, stock: resources.stone ?? 0, threshold: 40 },
      { prod: actualProduction.ore, stock: resources.ore ?? 0, threshold: 25 },
      { prod: actualProduction.metal, stock: resources.metal ?? 0, threshold: 12 },
    ];
    for (const c of checks) {
      if (c.prod <= 0) continue;
      if (c.stock >= c.threshold * 2) bestPct = Math.max(bestPct, 24);
      else if (c.stock >= c.threshold) bestPct = Math.max(bestPct, 12);
      else if (c.prod >= 6) bestPct = Math.max(bestPct, 6);
    }
    return bestPct;
  };

  for (const po of pendingOutputs) {
    const { item, actualProduction } = po;
    if (item.assetName === 'building-market') {
      marketInputs.push({
        key: item.key,
        q: item.tile.q,
        r: item.tile.r,
        capacityWeight: item.level,
        workerRatio: po.workerRatio,
        roadLevel: item.roadLevel,
        installedModules: item.installedModules,
      });
    } else {
      const physicalOutput =
        actualProduction.food +
        actualProduction.wood +
        actualProduction.stone +
        actualProduction.ore +
        actualProduction.metal;
      const millGrain =
        item.assetName === 'building-farm'
          ? grainChain.grainConsumedByFarmKey[item.key] ?? 0
          : 0;
      const totalOutputUnits = physicalOutput + actualProduction.gold * 0.4 + millGrain;
      const hasOutput =
        physicalOutput > 0 ||
        actualProduction.gold > 0 ||
        millGrain > 0;
      activeProducersByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        isActive: hasOutput,
        outputUnits: totalOutputUnits,
        surplusBonusPct: computeProducerSurplusPct(actualProduction),
      };
    }

    if (item.assetName === 'building-village') {
      const modDemand =
        (item.installedModules.includes('village_market_stall') ? 0.35 : 0) +
        (item.installedModules.includes('res_plaza') ? 0.15 : 0);
      housingDemandByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        weight:
          DEFAULT_ADJACENCY_CONFIG.commerce.villageDemandWeight *
            (1 + (item.level - 1) * 0.35) +
          modDemand,
      };
    } else if (item.assetName === 'unit-mansion') {
      const modDemand =
        (item.installedModules.includes('mansion_banquet_hall') ? 0.35 : 0) +
        (item.installedModules.includes('mansion_garden') ? 0.15 : 0);
      housingDemandByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        weight: 0.75 + (item.level - 1) * 0.35 + modDemand,
      };
    } else if (
      item.assetName === 'building-castle' ||
      item.assetName === 'building-townhall'
    ) {
      housingDemandByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        weight: 0.75 + (item.level - 1) * 0.2,
      };
    } else if (item.assetName === 'building-house') {
      housingDemandByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        weight:
          DEFAULT_ADJACENCY_CONFIG.commerce.housingDemandWeight *
            (1 + (item.level - 1) * 0.25) +
          (item.installedModules.includes('house_workshop') ? 0.15 : 0),
      };
    } else if (item.assetName === 'building-cabin') {
      housingDemandByKey[item.key] = {
        assetName: item.assetName,
        q: item.tile.q,
        r: item.tile.r,
        weight: DEFAULT_ADJACENCY_CONFIG.commerce.housingDemandWeight,
      };
    }
  }

  const commerceChain = solveLocalCommerceChain({
    worldState,
    markets: marketInputs,
    activeProducersByKey,
    housingDemandByKey,
    roads,
    cityCenters: activeCities.map((c) => ({ center: c.center, level: c.level })),
    assets,
    underConstructionKeys,
    owner,
  });

  const portInputs: Array<{
    key: string;
    q: number;
    r: number;
    level: number;
    roadLevel: number;
    installedModules: string[];
  }> = [];
  for (const po of pendingOutputs) {
    if (po.item.assetName === 'building-port') {
      portInputs.push({
        key: po.item.key,
        q: po.item.tile.q,
        r: po.item.tile.r,
        level: po.item.level,
        roadLevel: po.item.roadLevel,
        installedModules: po.item.installedModules,
      });
    }
  }
  const portFlowByKey = evaluatePortCommerceFlow({
    worldState,
    ports: portInputs,
    activeProducersByKey,
    marketKeys: new Set(marketInputs.map((m) => m.key)),
    roads,
    cityCenters: activeCities.map((c) => ({ center: c.center, level: c.level })),
    assets,
    underConstructionKeys,
    owner,
  });

  for (const po of pendingOutputs) {
    if (po.item.assetName === 'building-market') {
      const marketRep = commerceChain.marketsByKey[po.item.key];
      const baseCommerceGold = marketRep?.commercialGold ?? 0;
      const isIsolated = Boolean(marketRep?.isIsolated);
      // Avoid double-counting Market module bonuses already modeled in solveLocalCommerceChain
      const marketModuleRemainderPct = po.item.modEff.prodPct.gold * 0.5;
      const externalMarketMult = isIsolated
        ? 1.0
        : softCapMultiplier(
            (1 + marketModuleRemainderPct) *
              mods.goldMultiplier *
              effectGoldMult *
              po.effSeasonGold *
              po.effWeatherGold *
              po.regCommerceMult *
              po.item.logisticsFactor *
              po.item.districtMultiplier,
            1.55,
            1.95
          );
      const flatBonus = isIsolated ? 0 : po.item.districtGoldFlat + po.item.modEff.flatGold;
      po.actualProduction = {
        gold:
          po.workerRatio > 0
            ? Math.round(baseCommerceGold * externalMarketMult * starvationFactor * effectFactor) +
              flatBonus
            : 0,
        wood: 0,
        stone: 0,
        food: 0,
        ore: 0,
        metal: 0,
        science: 0,
      };
    } else if (po.item.assetName === 'building-port') {
      const portFlow = portFlowByKey[po.item.key];
      if (portFlow) {
        const portExternalMult = softCapMultiplier(
          (1 + po.item.modEff.prodPct.gold) *
            mods.goldMultiplier *
            effectGoldMult *
            po.effSeasonGold *
            po.effWeatherGold *
            po.regCommerceMult *
            portFlow.throughputFactor,
          1.75,
          2.25
        );
        const portFlat = portFlow.isIsolated
          ? 0
          : po.item.districtGoldFlat + po.item.modEff.flatGold;
        po.actualProduction.gold =
          po.workerRatio > 0
            ? Math.round(po.item.stats.production.gold * portExternalMult * po.combinedFactor) +
              portFlat
            : 0;
      }
    }
  }

  // 5d. Aggregate final building production, statuses & reports
  let buildingGoldGross = 0;
  let buildingWoodProd = 0;
  let buildingStoneProd = 0;
  let buildingFoodProd = 0;
  let buildingOreProd = 0;
  let buildingMetalProd = 0;
  let buildingScienceProd = 0;
  let totalOreConsumed = 0;

  const attentionHexKeys: string[] = [];
  const operationCounts = {
    operating: 0,
    partial: 0,
    idle: 0,
    underConstruction: underConstructionCount,
  };

  for (const po of pendingOutputs) {
    const {
      item,
      workersAssigned,
      workersRequired,
      workerRatio,
      inputRatio,
      fuelRatio,
      timberRatio,
      pastureRatio,
      fishingRatio,
      combinedFactor,
      effSeasonFood,
      effWeatherFood,
      effSeasonWood,
      effWeatherWood,
      effSeasonGold,
      effWeatherGold,
      effRainStoneOre,
      seasonModRes,
      weatherModRes,
      actualProduction,
      inputConsumed,
      oreUsed,
    } = po;
    const reqOreInput = getSmelterOreDemandPerTurn(item);

    totalOreConsumed += oreUsed;
    buildingGoldGross += actualProduction.gold;
    buildingWoodProd += actualProduction.wood;
    buildingStoneProd += actualProduction.stone;
    buildingFoodProd += actualProduction.food;
    buildingOreProd += actualProduction.ore;
    buildingMetalProd += actualProduction.metal;
    buildingScienceProd += actualProduction.science;

    // Seasonal note for contextual UI
    let seasonalNotePt: string | null = null;
    if (seasonProfile) {
      if (item.assetName === 'building-farm' && farmCycle) {
        const wmAura = watermillIrrigationAuraByFarmKey[item.key]?.bonus ?? 0;
        const effFarmSeasonNote = computeResilientMultiplier(
          farmCycle.grainYieldMult,
          item.stats.seasonalResilience + seasonModRes,
          (unlockedTechs.includes('agriculture') ? 0.1 : 0) + wmAura * 0.5
        );
        const netFarmFactor = effFarmSeasonNote * effWeatherFood;
        const pct = Math.round((netFarmFactor - 1) * 100);
        const totalProtPct = Math.min(
          85,
          Math.round(
            (item.stats.seasonalResilience +
              Math.max(seasonModRes, weatherModRes) +
              (item.chainAdj.isIrrigated ? 0.2 : 0) +
              wmAura * 0.75) *
              100
          )
        );
        seasonalNotePt =
          pct >= 0
            ? `${farmCycle.phaseLabelPt}: +${pct}% Grão`
            : `${farmCycle.phaseLabelPt}: ${pct}% Grão${
                totalProtPct > 0 ? ` (protege ${totalProtPct}%)` : ''
              }`;
      } else if (item.stats.production.food > 0) {
        const netFoodFactor = effSeasonFood * effWeatherFood;
        if (Math.abs(netFoodFactor - 1) >= 0.04) {
          const pct = Math.round((netFoodFactor - 1) * 100);
          const totalProtPct = Math.min(
            75,
            Math.round(
              (item.stats.seasonalResilience + Math.max(seasonModRes, weatherModRes)) * 100
            )
          );
          seasonalNotePt =
            pct >= 0
              ? `${seasonProfile.labelPt}: +${pct}% Alimento`
              : `${seasonProfile.labelPt}: ${pct}% Alimento${
                  totalProtPct > 0 ? ` (protege ${totalProtPct}%)` : ''
                }`;
        }
      } else if (item.stats.production.wood > 0 && Math.abs(effSeasonWood * effWeatherWood - 1) >= 0.04) {
        const pct = Math.round((effSeasonWood * effWeatherWood - 1) * 100);
        seasonalNotePt = `${seasonProfile.labelPt}: ${pct >= 0 ? '+' : ''}${pct}% Madeira`;
      } else if (item.bDef.role === 'commerce' && Math.abs(effSeasonGold * effWeatherGold - 1) >= 0.04) {
        const pct = Math.round((effSeasonGold * effWeatherGold - 1) * 100);
        seasonalNotePt = `${seasonProfile.labelPt}: ${pct >= 0 ? '+' : ''}${pct}% Comércio`;
      } else if ((item.stats.production.ore > 0 || item.stats.production.stone > 0) && effRainStoneOre < 0.99) {
        const pct = Math.round((effRainStoneOre - 1) * 100);
        const prot = Math.min(75, Math.round(item.modEff.rainStormResilience * 100));
        seasonalNotePt = `${weather.labelPt}: ${pct}% Mineração${
          prot > 0 ? ` (protege ${prot}%)` : ''
        }`;
      }
    }

    const damagePct = Math.max(0, Math.min(65, damagedHexPenaltiesByKey[item.key] ?? 0));

    // Determine clear status & causal reason
    let status: BuildingOperationStatus = 'operating';
    let statusLabelPt = 'Operando';
    let reasonPt: string | null = null;

    if (workersRequired > 0 && workersAssigned === 0) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = `Sem trabalhadores (0/${workersRequired}): construa Vilas`;
    } else if (reqOreInput > 0 && inputRatio <= 0.01) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Falta de minério para fundir metal';
    } else if (item.assetName === 'building-smelter' && fuelRatio <= 0.01) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Falta de combustível (madeira) para fundição';
    } else if (item.assetName === 'dirt-lumber' && timberRatio <= 0.01) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Floresta esgotada: sem madeira disponível';
    } else if (item.assetName === 'building-sheep' && pastureRatio <= 0.01) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Sem pasto em Planície adjacente';
    } else if (item.assetName === 'building-dock' && fishingRatio <= 0.01) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Sem capacidade de pesca disponível';
    } else if (
      item.assetName === 'building-watermill' &&
      !item.chainAdj.hasWaterAccess
    ) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Sem Água adjacente para mover a roda';
    } else if (
      (item.assetName === 'building-mill' || item.assetName === 'building-watermill') &&
      (grainChain.grainProcessedByMillKey[item.key] ?? 0) <= 0.01
    ) {
      status = 'idle';
      statusLabelPt = 'Parado';
      reasonPt = 'Sem Fazenda adjacente para fornecer grão';
    } else if (workersRequired > 0 && workerRatio < 1) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = `Equipe incompleta (${workersAssigned}/${workersRequired} trabalhadores)`;
    } else if (reqOreInput > 0 && inputRatio < 0.99) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Suprimento de minério insuficiente';
    } else if (item.assetName === 'building-smelter' && fuelRatio < 0.99) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Combustível de madeira insuficiente';
    } else if (item.assetName === 'dirt-lumber' && timberRatio < 0.99) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Estoque de madeira da floresta quase esgotado';
    } else if (item.assetName === 'building-sheep' && pastureRatio < 0.99) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Pasto compartilhado insuficiente';
    } else if (item.assetName === 'building-dock' && fishingRatio < 0.99) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Pesca compartilhada ou poluída';
    } else if (
      item.assetName === 'building-market' &&
      commerceChain.marketsByKey[item.key]?.isIsolated
    ) {
      status = 'partial';
      statusLabelPt = 'Isolado';
      reasonPt = 'Sem produtores conectados por adjacência ou estrada (renda mínima)';
    } else if (
      item.assetName === 'building-port' &&
      portFlowByKey[item.key]?.isIsolated
    ) {
      status = 'partial';
      statusLabelPt = 'Isolado';
      reasonPt = 'Porto sem estradas, Mercados ou produtores conectados (apenas taxas costeiras)';
    } else if (damagePct > 0) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = `Setor danificado por conflito (-${damagePct}% produção; repare para restaurar).`;
    } else if (starvationFactor < 1) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Escassez de alimento reduz o ritmo';
    } else if (effectFactor < 1) {
      status = 'partial';
      statusLabelPt = 'Parcial';
      reasonPt = 'Evento ativo reduz produtividade';
    }

    if (item.upgradeInProgress && status === 'operating') {
      statusLabelPt = `Melhorando p/ Nv.${item.upgradeInProgress.targetLevel}`;
      reasonPt = `Obra de evolução (${item.upgradeInProgress.turnsRemaining}/${item.upgradeInProgress.totalTurns}t)`;
    } else if (item.moduleConstructionInProgress && status === 'operating') {
      statusLabelPt = `Instalando ${item.moduleConstructionInProgress.labelPt}`;
      reasonPt = `Módulo (${item.moduleConstructionInProgress.turnsRemaining}/${item.moduleConstructionInProgress.totalTurns}t)`;
    }

    if (status === 'operating') operationCounts.operating += 1;
    else if (status === 'partial') operationCounts.partial += 1;
    else if (status === 'idle') operationCounts.idle += 1;

    if (status === 'idle' || status === 'partial') {
      attentionHexKeys.push(item.key);
    }

    const COMMERCE_CATEGORY_LABELS_PT: Record<LocalCommerceProductCategory, string> = {
      grain: 'Grãos',
      flour: 'Farinha',
      livestock: 'Pecuária',
      lumber: 'Madeira',
      minerals: 'Minerais',
      metal: 'Metal',
      fish: 'Pescado',
      maritime: 'Comércio Marítimo',
    };

    const localWorkers = adjacencyPools.workers.consumersByKey[item.key]?.allocated ?? 0;
    const positiveSet = new Set<string>(item.chainAdj.positiveNeighborKeys);
    const penaltySet = new Set<string>(item.chainAdj.penaltyNeighborKeys);

    // Worker origin summary
    let workerOriginPt: string | null = null;
    if (workersRequired > 0) {
      if (workersAssigned === 0) {
        workerOriginPt = `Sem trabalhadores (0/${workersRequired})`;
      } else if (localWorkers >= workersAssigned) {
        workerOriginPt = `Vila adjacente (${workersAssigned}/${workersRequired})`;
      } else if (localWorkers > 0) {
        workerOriginPt = `Vila adj. (${Math.round(localWorkers * 10) / 10}) + Reino (${workersAssigned}/${workersRequired})`;
      } else {
        workerOriginPt = `População do reino (${workersAssigned}/${workersRequired})`;
      }
    }

    // Chain-specific capacity, resource origin & neighbor highlights
    let capacitySummaryPt: string | null = null;
    let resourceOriginPt: string | null = null;
    const bonusSummaryPt: string[] = [...item.chainAdj.bonusNotesPt];
    const penaltySummaryPt: string[] = [...item.chainAdj.penaltyNotesPt];
    let marketDetails: MarketInspectionDetails | undefined;

    if (item.assetName === 'building-farm') {
      const consumedGrain = grainChain.grainConsumedByFarmKey[item.key] ?? 0;
      const excessGrain = grainChain.excessGrainByFarmKey[item.key] ?? 0;
      const irr = adjacencyPools.irrigationByKey[item.key];
      const wmAuraInfo = watermillIrrigationAuraByFarmKey[item.key];
      if (wmAuraInfo && wmAuraInfo.bonus > 0) {
        bonusSummaryPt.push(
          `Irrigação hidráulica do Moinho Fluvial (+${Math.round(wmAuraInfo.bonus * 100)}%)`
        );
        for (const pk of wmAuraInfo.providerKeys) {
          positiveSet.add(pk);
        }
      }
      resourceOriginPt =
        getHexTerrainAndResource(item.tile.q, item.tile.r, item.tile).terrainType === 'fertile'
          ? 'Solo Fértil (100%)'
          : 'Planície (68%)';
      capacitySummaryPt =
        consumedGrain > 0
          ? `Grão: ${Math.round(consumedGrain)} moído · ${Math.round(excessGrain)} bruto`
          : irr?.isIrrigated
            ? `Irrigação: ${irr.irrigationCapacity}/${irr.maxCap}`
            : null;
    } else if (
      item.assetName === 'building-mill' ||
      item.assetName === 'building-watermill'
    ) {
      const millSpec = finalMills.find((m) => m.key === item.key);
      const procGrain = grainChain.grainProcessedByMillKey[item.key] ?? 0;
      const maxCap = Math.round(millSpec?.processingCapacity ?? 0);
      const convBonusPct = Math.round((millSpec?.conversionBonus ?? 0) * 100);
      capacitySummaryPt = `Capacidade: ${Math.round(procGrain)}/${maxCap} grão/t${
        convBonusPct > 0 ? ` · Refino +${convBonusPct}%` : ''
      }`;
      resourceOriginPt =
        procGrain > 0
          ? 'Grão: Fazenda adjacente'
          : item.assetName === 'building-watermill' && !item.chainAdj.hasWaterAccess
            ? 'Grão/Água: exige Água adjacente'
            : 'Grão: sem Fazenda adjacente';
      const wmIrrInfo = watermillIrrigatedFarmsCountByKey[item.key];
      if (item.assetName === 'building-watermill' && wmIrrInfo) {
        bonusSummaryPt.push(
          `Irriga ${wmIrrInfo.count} Fazenda(s) adjacente(s) (+${wmIrrInfo.auraPct}%)`
        );
      }
    } else if (item.assetName === 'building-sheep') {
      const pAlloc = adjacencyPools.pasture.consumersByKey[item.key];
      const alloc = pAlloc?.allocated ?? 0;
      const dem = pAlloc?.demand ?? DEFAULT_ADJACENCY_CONFIG.sheep.pastureDemand;
      capacitySummaryPt = `Pasto: ${Math.round(alloc * 10) / 10}/${dem}`;
      resourceOriginPt =
        alloc > 0 ? 'Pasto: Planície adjacente' : 'Pasto: sem Planície aberta';
      if ((pAlloc?.sharedWithConsumerKeys.length ?? 0) > 0) {
        penaltySummaryPt.push(
          `Pasto dividido com ${pAlloc!.sharedWithConsumerKeys.length} estrutura(s)`
        );
      }
    } else if (item.assetName === 'dirt-lumber') {
      const timberSupplied = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
      const activeForestStocks = item.chainAdj.activeForestNeighborKeys
        .map((fk) => getForestWoodStock(worldState.hexes[fk]))
        .reduce((a, b) => a + b, 0);
      const ownStock = getForestWoodStock(item.tile);
      const availableTotal = activeForestStocks > 0 ? activeForestStocks : ownStock;
      capacitySummaryPt = `Estoque florestal: ${Math.round(availableTotal)} mad. (${Math.round(timberSupplied)}/t)`;
      resourceOriginPt =
        item.chainAdj.activeForestNeighborKeys.length > 0
          ? 'Madeira: Floresta adjacente'
          : ownStock > 0
            ? 'Madeira: Floresta local'
            : 'Madeira: Floresta esgotada';
    } else if (item.assetName === 'building-mine') {
      const depLabel =
        item.chainAdj.mountainDeposit === 'stone'
          ? 'Depósito de Pedra (Pedreira)'
          : item.chainAdj.mountainDeposit === 'ore'
            ? 'Veio de Minério'
            : 'Veio Misto (Pedra & Minério)';
      resourceOriginPt = `${depLabel} · Montanha`;
    } else if (item.assetName === 'building-smelter') {
      const fuelInfo = smelterFuelByKey[item.key];
      const hasAdjMine = positiveSet.size > 0 && item.chainAdj.positiveNeighborKeys.some((k) => {
        const nt = worldState.hexes[k];
        return nt && assets[nt.structureIndex]?.name === 'building-mine';
      });
      const oreSrc = hasAdjMine ? 'Mina adjacente' : 'Estoque de minério';
      const fuelSrc = fuelInfo?.usedForestFuel
        ? 'Floresta adjacente'
        : (fuelInfo?.kingdomFuelUsed ?? 0) > 0
          ? 'Reserva de madeira do reino'
          : 'Sem combustível';
      resourceOriginPt = `Minério: ${oreSrc} · Combustível: ${fuelSrc}`;
      capacitySummaryPt = `Consumo/t: ${inputConsumed.ore ?? 0} Min · ${inputConsumed.wood ?? 0} Mad`;
    } else if (item.assetName === 'building-dock') {
      const fAlloc = adjacencyPools.fishing.consumersByKey[item.key];
      const alloc = fAlloc?.allocated ?? 0;
      const dem = fAlloc?.demand ?? DEFAULT_ADJACENCY_CONFIG.dock.fishingDemand;
      capacitySummaryPt = `Pesca: ${Math.round(alloc * 10) / 10}/${dem}`;
      resourceOriginPt = alloc > 0 ? 'Pesca: Água adjacente' : 'Pesca: sem Água produtiva';
      if ((fAlloc?.sharedWithConsumerKeys.length ?? 0) > 0) {
        penaltySummaryPt.push(
          `Pesca dividida com ${fAlloc!.sharedWithConsumerKeys.length} estrutura(s)`
        );
      }
      for (const nKey of item.chainAdj.positiveNeighborKeys) {
        const wRep = adjacencyPools.waterByKey[nKey];
        if (wRep && wRep.pollutionPenaltyPct > 0) {
          penaltySummaryPt.push(`Água poluída (-${wRep.pollutionPenaltyPct}%)`);
          break;
        }
      }
    } else if (item.assetName === 'building-house') {
      const totalHousing = item.stats.housingCapacity + item.modEff.housingBonus;
      const totalStorage = item.stats.storageBonus + item.modEff.storageGeneralBonus;
      const totalFoodStorage = item.modEff.storageFoodBonus;
      resourceOriginPt = 'Residência individual · Base populacional local';
      capacitySummaryPt = `+${totalHousing} Moradia · +${totalStorage} Armazém${
        totalFoodStorage > 0 ? ` (+${totalFoodStorage} Alim)` : ''
      } · Nv.${item.level}`;
    } else if (item.assetName === 'building-village') {
      const vRep = adjacencyPools.villagesByKey[item.key];
      const totalHousing = item.stats.housingCapacity + item.modEff.housingBonus;
      const villageCap =
        2 +
        (item.level >= 2 ? 1 : 0) +
        (item.level >= 3 ? 2 : 0) +
        (item.installedModules.includes('village_market_stall') ? 1 : 0);
      if (vRep) {
        const huntAlloc = Math.round((vRep.hunting?.allocated ?? 0) * 10) / 10;
        const fishAlloc = Math.round((vRep.fishing?.allocated ?? 0) * 10) / 10;
        const pastAlloc = Math.round((vRep.pasture?.allocated ?? 0) * 10) / 10;
        capacitySummaryPt = `+${totalHousing} Moradia · +${villageCap} Cap. Território · Oferta trab.: ${Math.round(vRep.workerSupply * 10) / 10} (aloc. ${Math.round(vRep.workersSuppliedTotal * 10) / 10})`;
        resourceOriginPt = `Pools: Caça ${huntAlloc} · Pesca ${fishAlloc} · Pasto ${pastAlloc}`;
        if (vRep.pollutionPenaltyPct > 0) {
          penaltySummaryPt.push(`Poluição da Fundição (-${vRep.pollutionPenaltyPct}% trab.)`);
        }
        for (const consumerKey of Object.keys(vRep.workerConsumersByKey)) {
          if ((vRep.workerConsumersByKey[consumerKey] ?? 0) > 0) {
            positiveSet.add(consumerKey);
          }
        }
      } else {
        capacitySummaryPt = `+${totalHousing} Moradia · +${villageCap} Cap. Território · Nv.${item.level}`;
        resourceOriginPt = 'Núcleo comunitário · Mão de obra e demanda';
      }
    } else if (item.assetName === 'unit-mansion') {
      const totalHousing = item.stats.housingCapacity + item.modEff.housingBonus;
      const mansionCap =
        2 +
        (item.level >= 2 ? 1 : 0) +
        (item.level >= 3 ? 2 : 0) +
        (item.installedModules.includes('mansion_seigneurial_office') ? 2 : 0);
      const mansionInf =
        (item.level >= 3 ? 5 : item.level >= 2 ? 2.5 : 0) +
        (item.installedModules.includes('mansion_garden') ? 1.5 : 0) +
        (item.installedModules.includes('mansion_banquet_hall') ? 2 : 0) +
        (item.installedModules.includes('mansion_seigneurial_office') ? 2.5 : 0);
      resourceOriginPt = 'Solar nobre · Prestígio, renda e influência';
      capacitySummaryPt = `+${totalHousing} Moradia · +${mansionCap} Cap. Território${
        mansionInf > 0 ? ` · +${mansionInf} Influência` : ''
      } · Nv.${item.level}`;
    } else if (item.assetName === 'building-cabin') {
      const hAlloc = adjacencyPools.hunting.consumersByKey[item.key];
      const huntAlloc = Math.round((hAlloc?.allocated ?? 0) * 10) / 10;
      const timberSupplied = forestTimber.timberSuppliedByConsumerKey[item.key] ?? 0;
      const ownStock = getForestWoodStock(item.tile);
      const activeForestStocks = item.chainAdj.activeForestNeighborKeys
        .map((fk) => getForestWoodStock(worldState.hexes[fk]))
        .reduce((a, b) => a + b, 0);
      const availableWood = activeForestStocks > 0 ? activeForestStocks : ownStock;
      resourceOriginPt =
        huntAlloc > 0
          ? 'Caça & coleta em floresta ativa'
          : 'Coleta básica (sem floresta ativa)';
      capacitySummaryPt = `Caça: ${huntAlloc}/${hAlloc?.demand ?? 3} · Estoque mad.: ${Math.round(availableWood)} (${Math.round(timberSupplied)}/t)`;
      if (item.modEff.forestPressureDelta > 0) {
        penaltySummaryPt.push(
          `Acampamento de Lenhadores (+${item.modEff.forestPressureDelta} pressão/t na floresta)`
        );
      }
      if (availableWood <= 0 && (isForestDepleted(item.tile) || item.chainAdj.activeForestNeighborKeys.length === 0)) {
        penaltySummaryPt.push('Área sem floresta produtiva: coleta reduzida.');
      }
    } else if (item.assetName === 'building-townhall') {
      const adminCap =
        3 +
        (item.level >= 2 ? 2 : 0) +
        (item.level >= 3 ? 2 : 0) +
        item.modEff.adminCapacityBonus;
      const totalStorage = item.stats.storageBonus + item.modEff.storageGeneralBonus;
      const reachNote = item.level >= 3 ? ' · +1 Alcance Admin' : '';
      resourceOriginPt = 'Administração territorial · Sede municipal & centro cívico';
      capacitySummaryPt = `+${adminCap} Cap. Território${reachNote} · +${totalStorage} Armazém · Nv.${item.level}`;
      if (item.level >= 2) {
        bonusSummaryPt.push('Coesão regional (+eficiência distrital da cidade)');
      }
      if (item.level >= 3) {
        bonusSummaryPt.push('Alcance administrativo estendido (+1 hex para expansão)');
      }
    } else if (item.assetName === 'building-wizard-tower') {
      const acadCap =
        (item.level >= 3 ? 3 : item.level >= 2 ? 2 : 0) +
        (item.installedModules.includes('acad_chancery') ? 2 : 0);
      const urbanQual = item.stats.urbanQualityBonus + item.modEff.urbanQualityBonus;
      resourceOriginPt = 'Centro de Conhecimento · Pesquisa & formação acadêmica';
      capacitySummaryPt = `+${actualProduction.science} Ciência/t${
        acadCap > 0 ? ` · +${acadCap} Cap. Território` : ''
      }${urbanQual > 0 ? ` · +${urbanQual} Qualidade Urbana` : ''} · Nv.${item.level}`;
      if (item.installedModules.includes('acad_chancery')) {
        bonusSummaryPt.push('Chancelaria Real (+2 Cap. Território e influência)');
      }
      if (item.installedModules.includes('acad_scriptorium')) {
        bonusSummaryPt.push('Scriptorium (+1 Ciência e influência cultural)');
      }
    } else if (item.assetName === 'building-market') {
      const mRep = commerceChain.marketsByKey[item.key];
      if (mRep) {
        const roadConnectedSet = new Set(mRep.connectedViaRoadKeys ?? []);
        const producersList: Array<{
          key: string;
          labelPt: string;
          categoryPt: string;
          viaRoad?: boolean;
          hops?: number;
        }> = [];
        for (const pKey of mRep.suppliedProducerKeys) {
          positiveSet.add(pKey);
          const pItem = completedBuildings.find((cb) => cb.key === pKey);
          if (pItem) {
            const cat = PRODUCER_COMMERCE_CATEGORY[pItem.assetName];
            const catPt = cat ? COMMERCE_CATEGORY_LABELS_PT[cat] : 'Produto';
            const route = mRep.roadRoutesByProducerKey?.[pKey];
            producersList.push({
              key: pKey,
              labelPt: pItem.stats.labelPt,
              categoryPt: catPt,
              viaRoad: roadConnectedSet.has(pKey),
              hops: route?.hops,
            });
          }
        }
        for (const dKey of mRep.demandProviderKeys) {
          positiveSet.add(dKey);
        }
        for (const peerKey of mRep.sharedWithMarketKeys) {
          const peerTile = worldState.hexes[peerKey];
          if (
            peerTile &&
            Math.max(
              Math.abs(peerTile.q - item.tile.q),
              Math.abs(peerTile.r - item.tile.r),
              Math.abs(peerTile.q + peerTile.r - (item.tile.q + item.tile.r))
            ) <= 2
          ) {
            penaltySet.add(peerKey);
          }
        }
        const distinctProductsPt = mRep.distinctProductTypes.map(
          (c) => COMMERCE_CATEGORY_LABELS_PT[c]
        );
        const varietyMultiplierPct = Math.round((mRep.varietyMultiplier - 1) * 100);
        const varietyBonusPt =
          distinctProductsPt.length > 1
            ? `${distinctProductsPt.length} produtos distintos (+${varietyMultiplierPct}% eficiência)`
            : distinctProductsPt.length === 1
              ? '1 produto (adicione produtores diferentes para bônus)'
              : 'Sem produtores próximos ou em rota';
        const sharedWithMarketsCount = mRep.sharedWithMarketKeys.length;
        const sharedDemandNotePt =
          sharedWithMarketsCount > 0
            ? `Demanda/oferta dividida com ${sharedWithMarketsCount} Mercado(s) vizinho(s)`
            : null;
        if (varietyMultiplierPct > 0) {
          bonusSummaryPt.push(`Variedade local (+${varietyMultiplierPct}%)`);
        }
        const roadConnectedProducersCount = producersList.filter((p) => p.viaRoad).length;
        const roadFlowBonusPct = mRep.roadFlowBonusPct ?? 0;
        if (roadConnectedProducersCount > 0) {
          bonusSummaryPt.push(
            `${roadConnectedProducersCount} rota(s) por estrada${
              roadFlowBonusPct > 0 ? ` (+${roadFlowBonusPct}%)` : ''
            }`
          );
        } else if (roadFlowBonusPct > 0) {
          bonusSummaryPt.push(`Escoamento viário (+${roadFlowBonusPct}%)`);
        }
        if (mRep.portConnected) {
          bonusSummaryPt.push('Integração Portuária (+20% comércio)');
        }
        if ((mRep.surplusBonusPct ?? 0) > 0) {
          bonusSummaryPt.push(`Fluxo de excedentes (+${mRep.surplusBonusPct}%)`);
        }
        if (sharedDemandNotePt) {
          penaltySummaryPt.push(sharedDemandNotePt);
        }

        const routeParts: string[] = [];
        if (roadConnectedProducersCount > 0) {
          routeParts.push(`${roadConnectedProducersCount} por estrada`);
        }
        if (mRep.portConnected) {
          routeParts.push('ligado ao Porto');
        }
        if ((mRep.bestRoadLevel ?? 0) > 0) {
          routeParts.push(`Via Nv.${mRep.bestRoadLevel}`);
        }
        const routeSummaryPt =
          routeParts.length > 0 ? routeParts.join(' · ') : null;

        capacitySummaryPt = `Volume local: ${mRep.allocatedSupplyUnits} · Demanda: ${mRep.allocatedDemandUnits}`;
        resourceOriginPt =
          producersList.length > 0
            ? `Abastecido por: ${producersList
                .map((p) => (p.viaRoad ? `${p.labelPt} (rota)` : p.labelPt))
                .join(', ')}`
            : 'Comércio local sem produtores conectados';
        marketDetails = {
          producers: producersList,
          distinctProductsPt,
          varietyMultiplierPct,
          varietyBonusPt,
          sharedWithMarketsCount,
          sharedDemandNotePt,
          roadConnectedProducersCount,
          portConnected: Boolean(mRep.portConnected),
          roadFlowBonusPct,
          surplusBonusPct: mRep.surplusBonusPct ?? 0,
          routeSummaryPt,
          moduleCommerceNotePt: mRep.moduleCommerceNotePt ?? null,
        };
      }
    } else if (item.assetName === 'building-port') {
      const totalPortStorage = item.stats.storageBonus + item.modEff.storageGeneralBonus;
      const portTradePct = 6 + (item.level - 1) * 3 + item.modEff.tradeBonusPct;
      const portFlow = portFlowByKey[item.key];
      resourceOriginPt = portFlow?.summaryPt ?? 'Comércio marítimo & rota costeira';
      capacitySummaryPt = `Armazém: +${totalPortStorage} · Bônus comercial: +${portTradePct}% · Nv.${item.level}`;
      if (portFlow) {
        for (const mk of portFlow.connectedMarketKeys) positiveSet.add(mk);
        for (const pk of portFlow.connectedProducerKeys) positiveSet.add(pk);
        if (portFlow.isIsolated) {
          penaltySummaryPt.push('Porto isolado: conecte estradas, Mercados ou produtores');
        } else if (portFlow.throughputFactor >= 1.05) {
          bonusSummaryPt.push(
            `Escoamento portuário (${Math.round(portFlow.throughputFactor * 100)}%)`
          );
        }
      }
      if (item.modEff.tradeBonusPct > 0) {
        bonusSummaryPt.push(`Alfândega Marítima (+${item.modEff.tradeBonusPct}% câmbio comercial)`);
      }
      if (item.installedModules.includes('port_shipyard_slipway')) {
        bonusSummaryPt.push('Estaleiro Naval (+logística e defesa)');
      }
    } else if (
      item.assetName === 'building-archery' ||
      item.assetName === 'building-tower' ||
      item.assetName === 'building-wall' ||
      item.assetName === 'building-walls' ||
      item.assetName === 'unit-wall-tower' ||
      item.assetName === 'building-castle'
    ) {
      const neighbors = getHexNeighbors(worldState, item.tile.q, item.tile.r, assets, underConstructionKeys);
      let protectedCount = 0;
      for (const n of neighbors) {
        if (n.exists && n.isCompleteBuilding && n.owner === owner) {
          positiveSet.add(n.key);
          protectedCount += 1;
        }
      }
      const roleLabel = getDefensiveStructureRoleLabel(item.assetName);
      if (roleLabel) {
        resourceOriginPt = roleLabel;
      }
      const obsRange = getStructureObservationRange({
        tile: item.tile,
        assetName: item.assetName,
        unlockedTechs,
        chosenDoctrines,
      });
      const totalDef = item.stats.defenseBonus + item.modEff.defenseBonus;
      const isMountain =
        getHexTerrainAndResource(item.tile.q, item.tile.r, item.tile).terrainType === 'mountain';

      if (item.assetName === 'building-tower') {
        capacitySummaryPt = `Vigilância: raio ${obsRange} hexes · +${totalDef} Def local · Nv.${item.level}`;
        if (isMountain) {
          bonusSummaryPt.push('Altitude de Montanha (+3 Def / +1 Alcance visual)');
        }
        if (item.installedModules.includes('mil_beacon')) {
          bonusSummaryPt.push('Torre de Alarme (+1 raio de vigilância)');
        }
      } else if (item.assetName === 'building-wall') {
        capacitySummaryPt = `Perímetro leve · +${totalDef} Def · Cobertura de povoado · Nv.${item.level}`;
        bonusSummaryPt.push('Proteção inicial de Casas, Vilas e Prefeitura adjacentes');
      } else if (item.assetName === 'building-walls') {
        const siegePct = item.level >= 3 ? 40 : item.level === 2 ? 30 : 20;
        capacitySummaryPt = `Fortificação pesada · +${totalDef} Def · -${siegePct}% dano de cerco · Nv.${item.level}`;
        bonusSummaryPt.push('Bônus estrutural em passagens, estradas e pontes');
      } else if (item.assetName === 'unit-wall-tower') {
        const bastionCap = item.level >= 3 ? 2 : 0;
        const supplyHubReach = item.level >= 3 ? 2 : item.level === 2 ? 1 : 0;
        capacitySummaryPt = `Bastião · +${totalDef} Def · Raio ${obsRange}h${
          supplyHubReach > 0 ? ` · +${supplyHubReach} Suprimento` : ''
        }${bastionCap > 0 ? ` · +${bastionCap} Cap. Território` : ''} · Nv.${item.level}`;
        if (isMountain) {
          bonusSummaryPt.push('Altitude de Montanha (+3 Def / +1 Alcance)');
        }
        bonusSummaryPt.push('Guarnição avançada e recrutamento de Cavaleiros');
      } else if (item.assetName === 'building-archery') {
        const upkeepDisc = computeMilitaryUpkeepDiscountPct({
          worldState,
          assets,
          owner,
          underConstructionKeys,
        });
        const supplyHubReach = item.level >= 3 ? 2 : item.level === 2 ? 1 : 0;
        capacitySummaryPt = `Quartel · -${upkeepDisc}% custo tropas · +${supplyHubReach} Suprimento · Nv.${item.level}`;
        bonusSummaryPt.push('Recrutamento de Infantaria/Arqueiros e organização militar');
      } else if (item.assetName === 'building-castle') {
        capacitySummaryPt = `Cidadela Real · +${totalDef} Def · Centro soberano & suprimento · Nv.${item.level}`;
        bonusSummaryPt.push('Entrincheiramento superior (+4) e redução de danos de cerco');
      }

      if (protectedCount > 0) {
        bonusSummaryPt.push(`Cobertura para ${protectedCount} prédio(s) adjacente(s)`);
      }
    }

    // Add district/road/upgrade notes to bonusSummaryPt cleanly without duplicates
    if (item.locationNotesPt.length > 0) {
      for (const note of item.locationNotesPt) {
        if (!bonusSummaryPt.includes(note) && !penaltySummaryPt.includes(note)) {
          if (note.includes('(-')) {
            penaltySummaryPt.push(note);
          } else {
            bonusSummaryPt.push(note);
          }
        }
      }
    }

    buildingsByKey[item.key] = {
      key: item.key,
      assetName: item.assetName,
      labelPt: item.stats.labelPt,
      level: item.level,
      maxLevel: item.maxLevel,
      status,
      statusLabelPt,
      reasonPt,
      seasonalNotePt,
      upgradeInProgress: item.upgradeInProgress,
      installedModules: item.installedModules,
      moduleConstructionInProgress: item.moduleConstructionInProgress,
      workersAssigned,
      workersRequired,
      localWorkersFromVillages: localWorkers,
      locationEfficiencyPct: Math.round(item.locationFactor * 100),
      effectiveEfficiencyPct: Math.round(combinedFactor * 100),
      locationBonusNotesPt: item.locationNotesPt,
      logisticsEfficiencyPct: item.logisticsEfficiencyPct,
      logisticsStatusPt: item.logisticsStatusPt,
      districtLabelPt: item.districtLabelPt,
      hasRoad: item.hasRoad,
      roadLevel: item.roadLevel,
      roadBonusNotesPt: item.roadBonusNotesPt,
      potentialProduction: { ...item.stats.production },
      actualProduction,
      effectiveHousingCapacity: item.stats.housingCapacity + item.modEff.housingBonus,
      effectiveStorageGeneral: item.stats.storageBonus + item.modEff.storageGeneralBonus,
      effectiveStorageFood: item.modEff.storageFoodBonus,
      effectiveDefenseBonus: item.stats.defenseBonus + item.modEff.defenseBonus,
      effectiveMaintenanceGold: Math.max(0, item.stats.maintenanceGold + item.modEff.maintenanceDelta),
      inputConsumed,
      positiveNeighborKeys: Array.from(positiveSet).sort(),
      penaltyNeighborKeys: Array.from(penaltySet).sort(),
      capacitySummaryPt,
      resourceOriginPt,
      workerOriginPt,
      bonusSummaryPt,
      penaltySummaryPt,
      ...(marketDetails ? { marketDetails } : {}),
    };
  }

  const rawRoadMaint = owner === 'player' ? roadConnectivity.roadMaintenanceGold : 0;
  const effectiveRoadUpkeepSaved = Math.min(rawRoadMaint, regionalRoadUpkeepSaved);
  const roadMaint = Math.max(0, rawRoadMaint - effectiveRoadUpkeepSaved);
  const networkTradeGold = owner === 'player' ? roadConnectivity.networkTradeGold : 0;
  const corridorTradeGold = owner === 'player' ? regionalSummary.corridorTradeGold : 0;

  const tradeRouteMult = seasonTradeMult * (1 + mods.tradeRouteBonus);
  const finalGoldGross =
    Math.round(
      (baseGoldGross * mods.goldMultiplier +
        tradePactGoldBonus * (1 + mods.tradeRouteBonus) +
        regionalBonusGold +
        (networkTradeGold + corridorTradeGold) * tradeRouteMult) *
        effectGoldMult *
        weatherGoldMult
    ) + buildingGoldGross;
  const totalMaint = Math.round(
    (buildingMaint * mods.maintenanceMultiplier +
      milPower.unitMaintenanceGold +
      roadMaint) *
      seasonUpkeepMult
  );

  const roundedKingdomWoodFuel = Math.round(totalKingdomWoodFuelConsumed);
  const finalWood =
    Math.round((baseWoodProd * seasonWoodMult * weatherWoodMult + buildingWoodProd) * mods.woodMultiplier) -
    roundedKingdomWoodFuel;
  const finalStone =
    Math.round(baseStoneProd * mods.stoneOreMultiplier) + buildingStoneProd;
  const finalFoodProd =
    Math.round(
      baseFoodProd *
        mods.foodMultiplier *
        effectFoodMult *
        seasonFoodMult *
        weatherFoodMult
    ) + buildingFoodProd;
  const finalOreProd =
    Math.round(baseOreProd * mods.stoneOreMultiplier * mods.oreBonusMultiplier) +
    buildingOreProd;
  const roundedOreConsumed = Math.round(totalOreConsumed);
  const finalOreNet = finalOreProd - roundedOreConsumed;
  const finalMetalProd = Math.round(buildingMetalProd * mods.metalMultiplier);
  const finalScience = Math.max(
    1,
    Math.round(
      (Math.round(baseScienceProd) + buildingScienceProd + effectScienceBonus + regionalBonusScience + mods.flatScienceBonus) *
        mods.scienceMultiplier
    )
  );

  // Final population dynamics check using exact foodProduced
  const popDynamics = evaluatePopulationDynamics({
    population,
    housingCapacity: capacity,
    workerAllocation: workerAlloc,
    foodStock: resources.food,
    foodProduced: finalFoodProd,
    foodDeficitTurns,
    activeEffects,
    foodDemandMult: seasonFoodDemandMult * mods.foodDemandMultiplier,
    seasonalPopGrowthBonusMod: seasonPopGrowthMod + mods.popGrowthBonus,
    urbanQualityScore,
    roadConnectivityScore: roadConnectivity.networks.filter((n) => n.connectedCityIds.length >= 2).length,
    stabilityBonus: activeCities.some((c) => c.connectedCityIds.length > 0) ? 1 : 0,
  });

  const foodNet = finalFoodProd - popDynamics.foodConsumption;

  const seasonalSummaryPt = seasonProfile
    ? `${seasonProfile.labelPt}: ${seasonProfile.descriptionPt}${
        weather.id !== 'clear' ? ` Clima: ${weather.labelPt}.` : ''
      }`
    : null;

  return {
    goldGross: finalGoldGross,
    goldMaintenance: totalMaint,
    goldTradePactBonus: tradePactGoldBonus,
    roadMaintenanceGold: roadMaint,
    networkTradeGold,
    corridorTradeGold,
    regionalBonusGold,
    regionalBonusScience,
    regionalStorageBonus,
    regionalFoodStorageBonus,
    regionalHousingBonus,
    regionalRoadUpkeepSaved: effectiveRoadUpkeepSaved,
    goldNet: finalGoldGross - totalMaint,
    woodNet: finalWood,
    stoneNet: finalStone,
    foodProduced: finalFoodProd,
    foodConsumed: popDynamics.foodConsumption,
    foodNet,
    oreProduced: finalOreProd,
    oreConsumed: roundedOreConsumed,
    oreNet: finalOreNet,
    metalProduced: finalMetalProd,
    metalNet: finalMetalProd,
    scienceNet: finalScience,
    foodDeficitTurnsNext: popDynamics.nextFoodDeficitTurns,
    storageCaps: {
      wood: 100 + storageBonus,
      stone: 100 + storageBonus,
      food: Math.round(
        (120 + storageBonus + regionalFoodStorageBonus + moduleFoodStorageBonus) *
          mods.foodStorageMultiplier
      ),
      ore: 80 + storageBonus,
      metal: 60 + storageBonus,
    },
    population: {
      current: popDynamics.current,
      capacity: popDynamics.capacity,
      usedWorkers: popDynamics.usedWorkers,
      buildingWorkersAssigned: popDynamics.buildingWorkersAssigned,
      buildingWorkersRequired: popDynamics.buildingWorkersRequired,
      unitWorkersUsed: popDynamics.unitWorkersUsed,
      expansionWorkersUsed: popDynamics.expansionWorkersUsed,
      availableWorkers: popDynamics.availableWorkers,
      foodConsumption: popDynamics.foodConsumption,
      hasFoodDeficit: popDynamics.hasFoodDeficit,
      nextFoodDeficitTurns: popDynamics.nextFoodDeficitTurns,
      projectedGrowth: popDynamics.projectedGrowth,
      efficiency: popDynamics.efficiency,
      efficiencyReasonPt: popDynamics.efficiencyReasonPt,
    },
    underConstructionCount,
    citySummaryCount: activeCities.length,
    roadConnectivity,
    regionalSummary,
    adjacencyPools,
    grainChain,
    commerceChain,
    portFlowByKey,
    forestWoodConsumptionsByKey: forestTimber.forestWoodConsumedByKey,
    kingdomWoodFuelConsumed: roundedKingdomWoodFuel,
    buildingsByKey,
    attentionHexKeys,
    season: season ?? null,
    weather,
    foodDemandMult: seasonFoodDemandMult,
    seasonalSummaryPt,
    operationCounts,
  };
}

export function getKingdomStage(params: {
  territoryCount: number;
  population: number;
  unlockedTechCount: number;
  militaryUnitCount: number;
}): KingdomStageInfo {
  const { territoryCount, population, unlockedTechCount, militaryUnitCount } = params;

  if (territoryCount >= 22 && unlockedTechCount >= 5 && militaryUnitCount >= 3) {
    return {
      stageIndex: 5,
      labelPt: 'Reino Soberano',
      nextMilestonePt: 'Domínio completo alcançado!',
    };
  }
  if (territoryCount >= 16 && unlockedTechCount >= 4) {
    return {
      stageIndex: 4,
      labelPt: 'Principado Industrial',
      nextMilestonePt: '22 territórios, 5 pesquisas e 3 tropas para Reino Soberano',
    };
  }
  if (territoryCount >= 12 && unlockedTechCount >= 2) {
    return {
      stageIndex: 3,
      labelPt: 'Cidade Mercante',
      nextMilestonePt: '16 territórios e 4 pesquisas para Principado Industrial',
    };
  }
  if (territoryCount >= 9 || population >= 20) {
    return {
      stageIndex: 2,
      labelPt: 'Vila em Expansão',
      nextMilestonePt: '12 territórios e 2 pesquisas para Cidade Mercante',
    };
  }
  return {
    stageIndex: 1,
    labelPt: 'Acampamento Real',
    nextMilestonePt: '9 territórios ou 20 moradores para Vila em Expansão',
  };
}
