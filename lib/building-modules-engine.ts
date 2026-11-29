import type { HexAssetEntry } from './godot-docs';
import type { ResourceCost } from './buildings-catalog';
import { getBuildingLevel, getBuildingMaxLevel } from './building-upgrade-engine';
import { hexKey, hasHexConstruction, type HexWorldState, type PlacedHex } from './hex-engine';
import type { RegionalSpecializationId } from './regional-engine';
import { TECH_BY_ID, getTechModifiers, type TechId } from './tech-engine';

export type BuildingModuleCategory =
  | 'agro'
  | 'forestry'
  | 'mining'
  | 'commerce'
  | 'industry'
  | 'maritime'
  | 'residential'
  | 'academic'
  | 'military'
  | 'frontier'
  | 'civic';

export type BuildingModuleId =
  | 'farm_silo'
  | 'farm_irrigation'
  | 'farm_barn'
  | 'farm_seed_vault'
  | 'farm_fertilizer_compost'
  | 'farm_greenhouse'
  | 'mill_stone_grinders'
  | 'mill_flour_granary'
  | 'mill_bakery_annex'
  | 'watermill_hydraulic_wheel'
  | 'watermill_sluice_channel'
  | 'lumber_drying_yard'
  | 'lumber_workshop'
  | 'lumber_carts'
  | 'lumber_industrial_saw'
  | 'mine_ore_depot'
  | 'mine_toolshop'
  | 'mine_drainage'
  | 'mine_deep_gallery'
  | 'market_warehouse'
  | 'market_expanded_stalls'
  | 'market_exchange'
  | 'market_trade_center'
  | 'smelter_ore_depot'
  | 'smelter_advanced_furnace'
  | 'smelter_cooling'
  | 'smelter_high_temp_furnace'
  | 'port_warehouse'
  | 'port_crane'
  | 'port_lighthouse'
  | 'port_expanded_dock'
  | 'port_customs_house'
  | 'port_shipyard_slipway'
  | 'port_harbor_chains'
  | 'res_extension'
  | 'res_well'
  | 'res_lighting'
  | 'res_plaza'
  | 'castle_royal_archive'
  | 'house_garden'
  | 'house_workshop'
  | 'house_depot'
  | 'village_market_stall'
  | 'village_granary'
  | 'village_workshop'
  | 'mansion_garden'
  | 'mansion_banquet_hall'
  | 'mansion_seigneurial_office'
  | 'acad_library'
  | 'acad_scriptorium'
  | 'acad_observatory'
  | 'acad_chancery'
  | 'mil_armory'
  | 'mil_beacon'
  | 'mil_training_yard'
  | 'mil_gatehouse'
  | 'cabin_hunters'
  | 'cabin_foraging'
  | 'cabin_lumber_camp'
  | 'cabin_tracking_post'
  | 'cabin_storehouse'
  | 'townhall_council_house'
  | 'townhall_municipal_warehouse'
  | 'townhall_tax_office'
  | 'townhall_works_office'
  | 'townhall_archive'
  | 'townhall_admin_garrison';

export type BuildingModuleStatus = 'built' | 'building' | 'available' | 'blocked';

export type BuildingModuleVisualKind =
  | 'silo'
  | 'irrigation_canal'
  | 'barn'
  | 'seed_vault'
  | 'compost_yard'
  | 'greenhouse'
  | 'millstones'
  | 'flour_granary'
  | 'bakery_annex'
  | 'hydraulic_wheel'
  | 'sluice_gate'
  | 'drying_yard'
  | 'wood_workshop'
  | 'timber_carts'
  | 'industrial_saw'
  | 'ore_depot'
  | 'toolshop'
  | 'mine_drainage'
  | 'deep_gallery'
  | 'market_warehouse'
  | 'expanded_stalls'
  | 'exchange_hall'
  | 'trade_center'
  | 'smelter_depot'
  | 'advanced_furnace'
  | 'cooling_system'
  | 'high_temp_furnace'
  | 'port_warehouse'
  | 'port_crane'
  | 'port_lighthouse'
  | 'expanded_dock'
  | 'customs_house'
  | 'shipyard_slipway'
  | 'harbor_chains'
  | 'residential_wing'
  | 'stone_well'
  | 'street_lighting'
  | 'garden_plaza'
  | 'royal_archive'
  | 'kitchen_garden'
  | 'domestic_workshop'
  | 'family_depot'
  | 'village_market_stall'
  | 'village_granary'
  | 'village_workshop'
  | 'noble_garden'
  | 'banquet_hall'
  | 'seigneurial_office'
  | 'library_wing'
  | 'scriptorium'
  | 'observatory'
  | 'chancery_hall'
  | 'armory'
  | 'watch_beacon'
  | 'training_yard'
  | 'gatehouse'
  | 'hunters_lodge'
  | 'foraging_rack'
  | 'lumber_camp'
  | 'tracking_post'
  | 'cabin_storehouse'
  | 'council_house'
  | 'municipal_warehouse'
  | 'tax_office'
  | 'works_office'
  | 'civic_archive'
  | 'admin_garrison';

export interface BuildingModuleVisualSpec {
  kind: BuildingModuleVisualKind;
  footprintRadius: number;
  defaultOffset: readonly [number, number];
}

export interface BuildingModuleVisualPlacement {
  moduleId: BuildingModuleId;
  visualKind: BuildingModuleVisualKind;
  offsetX: number;
  offsetZ: number;
  groundY: number;
  footprintRadius: number;
  rotationY: number;
  isOverWater: boolean;
}

export interface BuildingModuleEffect {
  prodPct?: Partial<
    Record<'gold' | 'wood' | 'stone' | 'food' | 'ore' | 'metal' | 'science', number>
  >;
  springSummerFoodPct?: number;
  flatFood?: number;
  flatGold?: number;
  flatScience?: number;
  housingBonus?: number;
  storageGeneralBonus?: number;
  storageFoodBonus?: number;
  defenseBonus?: number;
  maintenanceDelta?: number;
  urbanQualityBonus?: number;
  logisticsBonusPct?: number;
  adminCapacityBonus?: number;
  influenceBonus?: number;
  forestPressureDelta?: number;
  seasonalResilience?: number;
  winterResilience?: number;
  droughtResilience?: number;
  rainStormResilience?: number;
  millingCapacityPct?: number;
  riverIrrigationBonusPct?: number;
  tradeBonusPct?: number;
  regionalWeights?: Partial<Record<RegionalSpecializationId, number>>;
}

export interface BuildingModuleDefinition {
  id: BuildingModuleId;
  category: BuildingModuleCategory;
  labelPt: string;
  summaryPt: string;
  compatibleAssets: string[];
  baseCost: ResourceCost;
  buildTimeTurns: number;
  requiredTech: TechId | null;
  effects: BuildingModuleEffect;
  visual: BuildingModuleVisualSpec;
}

export interface BuildingModuleOptionState {
  definition: BuildingModuleDefinition;
  status: BuildingModuleStatus;
  statusLabelPt: string;
  reasonPt: string | null;
  scaledCost: ResourceCost;
  affordable: boolean;
  turnsRemaining?: number;
  totalTurns?: number;
}

export interface BuildingModulesEvaluation {
  q: number;
  r: number;
  assetName: string;
  level: number;
  maxLevel: number;
  slotsUsed: number;
  slotsMax: number;
  installedModuleIds: BuildingModuleId[];
  activeModuleConstruction: {
    moduleId: BuildingModuleId;
    labelPt: string;
    turnsRemaining: number;
    totalTurns: number;
  } | null;
  options: BuildingModuleOptionState[];
}

export interface AggregatedTileModuleEffects {
  prodPct: Record<'gold' | 'wood' | 'stone' | 'food' | 'ore' | 'metal' | 'science', number>;
  springSummerFoodPct: number;
  flatFood: number;
  flatGold: number;
  flatScience: number;
  housingBonus: number;
  storageGeneralBonus: number;
  storageFoodBonus: number;
  defenseBonus: number;
  maintenanceDelta: number;
  urbanQualityBonus: number;
  logisticsBonusPct: number;
  adminCapacityBonus: number;
  influenceBonus: number;
  forestPressureDelta: number;
  seasonalResilience: number;
  winterResilience: number;
  droughtResilience: number;
  rainStormResilience: number;
  millingCapacityPct: number;
  riverIrrigationBonusPct: number;
  tradeBonusPct: number;
  regionalWeights: Partial<Record<RegionalSpecializationId, number>>;
}

const ZERO_COST: ResourceCost = {
  gold: 0,
  wood: 0,
  stone: 0,
  food: 0,
  ore: 0,
  metal: 0,
};

function makeCost(partial: Partial<ResourceCost>): ResourceCost {
  return { ...ZERO_COST, ...partial };
}

const AGRO_ASSETS = ['building-farm', 'building-mill', 'building-sheep', 'building-watermill'];
const RESIDENTIAL_ASSETS = [
  'building-house',
  'building-village',
  'unit-mansion',
  'building-castle',
];
const MILITARY_ASSETS = [
  'building-archery',
  'building-tower',
  'unit-wall-tower',
  'building-wall',
  'building-walls',
];

export const BUILDING_MODULES: Record<BuildingModuleId, BuildingModuleDefinition> = {
  // ======================== AGRO ========================
  farm_silo: {
    id: 'farm_silo',
    category: 'agro',
    labelPt: 'Silo',
    summaryPt: '+35 Armazém de Alimento · +20% proteção no inverno',
    compatibleAssets: AGRO_ASSETS,
    baseCost: makeCost({ gold: 100, wood: 20, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageFoodBonus: 35,
      winterResilience: 0.2,
    },
    visual: { kind: 'silo', footprintRadius: 0.08, defaultOffset: [0.31, 0.0] },
  },
  farm_irrigation: {
    id: 'farm_irrigation',
    category: 'agro',
    labelPt: 'Irrigação',
    summaryPt: '+15% Alimento · +35% resistência à seca',
    compatibleAssets: AGRO_ASSETS,
    baseCost: makeCost({ gold: 120, wood: 16, stone: 14 }),
    buildTimeTurns: 2,
    requiredTech: 'agriculture',
    effects: {
      prodPct: { food: 0.15 },
      droughtResilience: 0.35,
    },
    visual: { kind: 'irrigation_canal', footprintRadius: 0.095, defaultOffset: [0.0, 0.32] },
  },
  farm_barn: {
    id: 'farm_barn',
    category: 'agro',
    labelPt: 'Celeiro',
    summaryPt: '+25 Armazém Alimento · +10 Armazém Geral · +15% proteção climática',
    compatibleAssets: AGRO_ASSETS,
    baseCost: makeCost({ gold: 110, wood: 22, stone: 8 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageFoodBonus: 25,
      storageGeneralBonus: 10,
      seasonalResilience: 0.15,
    },
    visual: { kind: 'barn', footprintRadius: 0.085, defaultOffset: [-0.26, 0.2] },
  },
  farm_seed_vault: {
    id: 'farm_seed_vault',
    category: 'agro',
    labelPt: 'Armazém de Sementes',
    summaryPt: '+18% Alimento na Primavera/Verão · +1 Ciência · +3 Vocação Agrícola',
    compatibleAssets: AGRO_ASSETS,
    baseCost: makeCost({ gold: 135, wood: 15, stone: 12 }),
    buildTimeTurns: 3,
    requiredTech: 'agriculture',
    effects: {
      springSummerFoodPct: 0.18,
      flatScience: 1,
      regionalWeights: { agricultural: 3 },
    },
    visual: { kind: 'seed_vault', footprintRadius: 0.08, defaultOffset: [0.25, -0.2] },
  },
  farm_fertilizer_compost: {
    id: 'farm_fertilizer_compost',
    category: 'agro',
    labelPt: 'Composteira / Adubo',
    summaryPt: '+18% Alimento (grãos) · +15% proteção contra seca · +2 Vocação Agrícola',
    compatibleAssets: ['building-farm'],
    baseCost: makeCost({ gold: 105, wood: 14, stone: 10 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      prodPct: { food: 0.18 },
      droughtResilience: 0.15,
      regionalWeights: { agricultural: 2 },
    },
    visual: { kind: 'compost_yard', footprintRadius: 0.08, defaultOffset: [0.24, 0.23] },
  },
  farm_greenhouse: {
    id: 'farm_greenhouse',
    category: 'agro',
    labelPt: 'Estufa Agrícola',
    summaryPt: '+20% Alimento · +35% proteção no inverno · +1 Ciência',
    compatibleAssets: ['building-farm'],
    baseCost: makeCost({ gold: 165, wood: 20, stone: 16, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      prodPct: { food: 0.2 },
      winterResilience: 0.35,
      flatScience: 1,
      seasonalResilience: 0.15,
    },
    visual: { kind: 'greenhouse', footprintRadius: 0.085, defaultOffset: [-0.24, -0.22] },
  },
  mill_stone_grinders: {
    id: 'mill_stone_grinders',
    category: 'agro',
    labelPt: 'Mós de Pedra Reforçadas',
    summaryPt: '+22% Capacidade de moagem · +12% Alimento/Farinha',
    compatibleAssets: ['building-mill', 'building-watermill'],
    baseCost: makeCost({ gold: 125, wood: 14, stone: 22 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      prodPct: { food: 0.12 },
      millingCapacityPct: 0.22,
    },
    visual: { kind: 'millstones', footprintRadius: 0.08, defaultOffset: [-0.31, -0.02] },
  },
  mill_flour_granary: {
    id: 'mill_flour_granary',
    category: 'agro',
    labelPt: 'Celeiro de Farinha',
    summaryPt: '+40 Armazém de Alimento · +12% Ouro na moagem · +15% proteção no inverno',
    compatibleAssets: ['building-mill'],
    baseCost: makeCost({ gold: 135, wood: 22, stone: 14 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageFoodBonus: 40,
      prodPct: { gold: 0.12 },
      winterResilience: 0.15,
    },
    visual: { kind: 'flour_granary', footprintRadius: 0.085, defaultOffset: [0.0, 0.32] },
  },
  mill_bakery_annex: {
    id: 'mill_bakery_annex',
    category: 'agro',
    labelPt: 'Padaria Anexa',
    summaryPt: '+4 Ouro fixo · +15% Ouro na moagem · +2 Qualidade Urbana',
    compatibleAssets: ['building-mill', 'building-watermill'],
    baseCost: makeCost({ gold: 155, wood: 18, stone: 18, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: 'trade',
    effects: {
      flatGold: 4,
      prodPct: { gold: 0.15 },
      urbanQualityBonus: 2,
    },
    visual: { kind: 'bakery_annex', footprintRadius: 0.085, defaultOffset: [0.23, 0.22] },
  },
  watermill_hydraulic_wheel: {
    id: 'watermill_hydraulic_wheel',
    category: 'agro',
    labelPt: 'Roda Hidráulica Dupla',
    summaryPt: '+30% Capacidade de moagem · +18% Alimento/Ouro · +10% Logística',
    compatibleAssets: ['building-watermill'],
    baseCost: makeCost({ gold: 165, wood: 24, stone: 14, metal: 4 }),
    buildTimeTurns: 3,
    requiredTech: 'engineering',
    effects: {
      millingCapacityPct: 0.3,
      prodPct: { food: 0.18, gold: 0.18 },
      logisticsBonusPct: 0.1,
    },
    visual: { kind: 'hydraulic_wheel', footprintRadius: 0.085, defaultOffset: [0.31, 0.0] },
  },
  watermill_sluice_channel: {
    id: 'watermill_sluice_channel',
    category: 'agro',
    labelPt: 'Canal de Comporta',
    summaryPt: '+25% proteção chuva/seca · +15% Irrigação p/ Fazendas vizinhas · +10% Alimento',
    compatibleAssets: ['building-watermill'],
    baseCost: makeCost({ gold: 140, wood: 16, stone: 20 }),
    buildTimeTurns: 2,
    requiredTech: 'agriculture',
    effects: {
      prodPct: { food: 0.1 },
      rainStormResilience: 0.25,
      droughtResilience: 0.25,
      riverIrrigationBonusPct: 0.15,
    },
    visual: { kind: 'sluice_gate', footprintRadius: 0.085, defaultOffset: [-0.28, 0.12] },
  },

  // ======================== SERRARIA ========================
  lumber_drying_yard: {
    id: 'lumber_drying_yard',
    category: 'forestry',
    labelPt: 'Pátio de Secagem',
    summaryPt: '+25 Armazém Geral · +10% Madeira',
    compatibleAssets: ['dirt-lumber'],
    baseCost: makeCost({ gold: 95, wood: 14, stone: 8 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 25,
      prodPct: { wood: 0.1 },
    },
    visual: { kind: 'drying_yard', footprintRadius: 0.09, defaultOffset: [0.0, 0.32] },
  },
  lumber_workshop: {
    id: 'lumber_workshop',
    category: 'forestry',
    labelPt: 'Oficina',
    summaryPt: '+12% Madeira · +2 Ouro por turno',
    compatibleAssets: ['dirt-lumber'],
    baseCost: makeCost({ gold: 120, wood: 18, stone: 10 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      prodPct: { wood: 0.12 },
      flatGold: 2,
    },
    visual: { kind: 'wood_workshop', footprintRadius: 0.085, defaultOffset: [-0.32, 0.0] },
  },
  lumber_carts: {
    id: 'lumber_carts',
    category: 'forestry',
    labelPt: 'Carroças',
    summaryPt: '+12% Logística · +10% Madeira',
    compatibleAssets: ['dirt-lumber'],
    baseCost: makeCost({ gold: 130, wood: 20, stone: 6, metal: 2 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      logisticsBonusPct: 0.12,
      prodPct: { wood: 0.1 },
    },
    visual: { kind: 'timber_carts', footprintRadius: 0.08, defaultOffset: [0.32, -0.1] },
  },
  lumber_industrial_saw: {
    id: 'lumber_industrial_saw',
    category: 'forestry',
    labelPt: 'Serra Industrial',
    summaryPt: '+22% Madeira · +3 Vocação Madeireira',
    compatibleAssets: ['dirt-lumber'],
    baseCost: makeCost({ gold: 190, wood: 16, stone: 14, metal: 6 }),
    buildTimeTurns: 4,
    requiredTech: 'engineering',
    effects: {
      prodPct: { wood: 0.22 },
      regionalWeights: { forestry: 3 },
    },
    visual: { kind: 'industrial_saw', footprintRadius: 0.09, defaultOffset: [-0.22, 0.23] },
  },

  // ======================== MINA ========================
  mine_ore_depot: {
    id: 'mine_ore_depot',
    category: 'mining',
    labelPt: 'Depósito Mineral',
    summaryPt: '+30 Armazém Geral · +10% Pedra',
    compatibleAssets: ['building-mine'],
    baseCost: makeCost({ gold: 110, wood: 16, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 30,
      prodPct: { stone: 0.1 },
    },
    visual: { kind: 'ore_depot', footprintRadius: 0.085, defaultOffset: [-0.32, -0.02] },
  },
  mine_toolshop: {
    id: 'mine_toolshop',
    category: 'mining',
    labelPt: 'Oficina de Ferramentas',
    summaryPt: '+15% Minério · +15% Pedra · -1 Manutenção',
    compatibleAssets: ['building-mine'],
    baseCost: makeCost({ gold: 145, wood: 14, stone: 10, metal: 3 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      prodPct: { ore: 0.15, stone: 0.15 },
      maintenanceDelta: -1,
    },
    visual: { kind: 'toolshop', footprintRadius: 0.085, defaultOffset: [-0.24, 0.22] },
  },
  mine_drainage: {
    id: 'mine_drainage',
    category: 'mining',
    labelPt: 'Sistema de Drenagem',
    summaryPt: '+10% Minério · +45% proteção contra chuva/tempestade',
    compatibleAssets: ['building-mine'],
    baseCost: makeCost({ gold: 135, wood: 18, stone: 14, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      prodPct: { ore: 0.1 },
      rainStormResilience: 0.45,
    },
    visual: { kind: 'mine_drainage', footprintRadius: 0.09, defaultOffset: [-0.31, 0.12] },
  },
  mine_deep_gallery: {
    id: 'mine_deep_gallery',
    category: 'mining',
    labelPt: 'Galeria Profunda',
    summaryPt: '+25% Minério · +20% Pedra · +3 Vocação Mineradora',
    compatibleAssets: ['building-mine'],
    baseCost: makeCost({ gold: 200, wood: 22, stone: 18, metal: 5 }),
    buildTimeTurns: 4,
    requiredTech: 'mining',
    effects: {
      prodPct: { ore: 0.25, stone: 0.2 },
      regionalWeights: { mining: 3 },
    },
    visual: { kind: 'deep_gallery', footprintRadius: 0.095, defaultOffset: [-0.28, -0.17] },
  },

  // ======================== MERCADO ========================
  market_warehouse: {
    id: 'market_warehouse',
    category: 'commerce',
    labelPt: 'Armazém',
    summaryPt: '+35 Armazém Geral',
    compatibleAssets: ['building-market'],
    baseCost: makeCost({ gold: 115, wood: 18, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 35,
    },
    visual: { kind: 'market_warehouse', footprintRadius: 0.085, defaultOffset: [-0.32, -0.02] },
  },
  market_expanded_stalls: {
    id: 'market_expanded_stalls',
    category: 'commerce',
    labelPt: 'Bancas Ampliadas',
    summaryPt: '+15% Ouro',
    compatibleAssets: ['building-market'],
    baseCost: makeCost({ gold: 125, wood: 20, stone: 8 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      prodPct: { gold: 0.15 },
    },
    visual: { kind: 'expanded_stalls', footprintRadius: 0.09, defaultOffset: [0.0, 0.32] },
  },
  market_exchange: {
    id: 'market_exchange',
    category: 'commerce',
    labelPt: 'Casa de Câmbio',
    summaryPt: '+12% Ouro · +1 Ciência · +8% Logística',
    compatibleAssets: ['building-market'],
    baseCost: makeCost({ gold: 165, wood: 14, stone: 14, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: null,
    effects: {
      prodPct: { gold: 0.12 },
      flatScience: 1,
      logisticsBonusPct: 0.08,
    },
    visual: { kind: 'exchange_hall', footprintRadius: 0.085, defaultOffset: [-0.24, 0.21] },
  },
  market_trade_center: {
    id: 'market_trade_center',
    category: 'commerce',
    labelPt: 'Centro Comercial',
    summaryPt: '+24% Ouro · +4 Vocação Comercial',
    compatibleAssets: ['building-market'],
    baseCost: makeCost({ gold: 230, wood: 22, stone: 20, metal: 4 }),
    buildTimeTurns: 4,
    requiredTech: 'trade',
    effects: {
      prodPct: { gold: 0.24 },
      regionalWeights: { commercial: 4 },
    },
    visual: { kind: 'trade_center', footprintRadius: 0.09, defaultOffset: [0.0, -0.32] },
  },

  // ======================== FUNDIÇÃO ========================
  smelter_ore_depot: {
    id: 'smelter_ore_depot',
    category: 'industry',
    labelPt: 'Depósito de Minério',
    summaryPt: '+30 Armazém Geral · +10% Metal',
    compatibleAssets: ['building-smelter'],
    baseCost: makeCost({ gold: 120, wood: 16, stone: 14 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 30,
      prodPct: { metal: 0.1 },
    },
    visual: { kind: 'smelter_depot', footprintRadius: 0.085, defaultOffset: [-0.31, -0.04] },
  },
  smelter_advanced_furnace: {
    id: 'smelter_advanced_furnace',
    category: 'industry',
    labelPt: 'Forno Avançado',
    summaryPt: '+18% Metal',
    compatibleAssets: ['building-smelter'],
    baseCost: makeCost({ gold: 175, wood: 14, stone: 18, metal: 4 }),
    buildTimeTurns: 3,
    requiredTech: null,
    effects: {
      prodPct: { metal: 0.18 },
    },
    visual: { kind: 'advanced_furnace', footprintRadius: 0.085, defaultOffset: [0.32, -0.02] },
  },
  smelter_cooling: {
    id: 'smelter_cooling',
    category: 'industry',
    labelPt: 'Sistema de Refrigeração',
    summaryPt: '+10% Metal · +25% proteção climática · -1 Manutenção',
    compatibleAssets: ['building-smelter'],
    baseCost: makeCost({ gold: 155, wood: 12, stone: 16, metal: 4 }),
    buildTimeTurns: 3,
    requiredTech: 'engineering',
    effects: {
      prodPct: { metal: 0.1 },
      seasonalResilience: 0.25,
      maintenanceDelta: -1,
    },
    visual: { kind: 'cooling_system', footprintRadius: 0.085, defaultOffset: [-0.23, 0.22] },
  },
  smelter_high_temp_furnace: {
    id: 'smelter_high_temp_furnace',
    category: 'industry',
    labelPt: 'Forno de Alta Temperatura',
    summaryPt: '+28% Metal · +3 Vocação Mineradora',
    compatibleAssets: ['building-smelter'],
    baseCost: makeCost({ gold: 245, wood: 16, stone: 24, ore: 8, metal: 6 }),
    buildTimeTurns: 5,
    requiredTech: 'metallurgy',
    effects: {
      prodPct: { metal: 0.28 },
      regionalWeights: { mining: 3 },
    },
    visual: { kind: 'high_temp_furnace', footprintRadius: 0.09, defaultOffset: [-0.24, -0.2] },
  },

  // ======================== PORTO & DOCA ========================
  port_warehouse: {
    id: 'port_warehouse',
    category: 'maritime',
    labelPt: 'Armazém Portuário',
    summaryPt: '+40 Armazém Geral · +20 Armazém de Alimento',
    compatibleAssets: ['building-port', 'building-dock'],
    baseCost: makeCost({ gold: 130, wood: 24, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 40,
      storageFoodBonus: 20,
    },
    visual: { kind: 'port_warehouse', footprintRadius: 0.09, defaultOffset: [-0.3, -0.04] },
  },
  port_crane: {
    id: 'port_crane',
    category: 'maritime',
    labelPt: 'Guindaste',
    summaryPt: '+15% Logística · +12% Ouro · +10% Alimento',
    compatibleAssets: ['building-port', 'building-dock', 'bridge'],
    baseCost: makeCost({ gold: 170, wood: 22, stone: 14, metal: 4 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      logisticsBonusPct: 0.15,
      prodPct: { gold: 0.12, food: 0.1 },
    },
    visual: { kind: 'port_crane', footprintRadius: 0.085, defaultOffset: [0.32, 0.0] },
  },
  port_lighthouse: {
    id: 'port_lighthouse',
    category: 'maritime',
    labelPt: 'Farol',
    summaryPt: '+30% proteção chuva/tempestade · +20% proteção inverno · +10% Ouro · +2 Defesa',
    compatibleAssets: ['building-port', 'building-dock', 'bridge'],
    baseCost: makeCost({ gold: 160, wood: 16, stone: 20, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: null,
    effects: {
      rainStormResilience: 0.3,
      winterResilience: 0.2,
      prodPct: { gold: 0.1 },
      defenseBonus: 2,
    },
    visual: { kind: 'port_lighthouse', footprintRadius: 0.075, defaultOffset: [0.24, -0.2] },
  },
  port_expanded_dock: {
    id: 'port_expanded_dock',
    category: 'maritime',
    labelPt: 'Doca Ampliada',
    summaryPt: '+22% Ouro · +18% Alimento · +4 Vocação Portuária',
    compatibleAssets: ['building-port', 'building-dock'],
    baseCost: makeCost({ gold: 240, wood: 30, stone: 18, metal: 5 }),
    buildTimeTurns: 4,
    requiredTech: 'trade',
    effects: {
      prodPct: { gold: 0.22, food: 0.18 },
      regionalWeights: { port: 4 },
    },
    visual: { kind: 'expanded_dock', footprintRadius: 0.095, defaultOffset: [-0.22, 0.22] },
  },
  port_customs_house: {
    id: 'port_customs_house',
    category: 'maritime',
    labelPt: 'Alfândega Marítima',
    summaryPt: '+20% Ouro · +4% Bônus Comercial · +3 Ouro fixo · +3 Vocação Portuária',
    compatibleAssets: ['building-port'],
    baseCost: makeCost({ gold: 185, wood: 20, stone: 22, metal: 3 }),
    buildTimeTurns: 3,
    requiredTech: 'trade',
    effects: {
      prodPct: { gold: 0.2 },
      flatGold: 3,
      tradeBonusPct: 4,
      regionalWeights: { port: 3 },
    },
    visual: { kind: 'customs_house', footprintRadius: 0.085, defaultOffset: [0.0, 0.31] },
  },
  port_shipyard_slipway: {
    id: 'port_shipyard_slipway',
    category: 'maritime',
    labelPt: 'Estaleiro Naval',
    summaryPt: '+15% Ouro · +15% Logística · +3 Defesa portuária · +3 Vocação Portuária',
    compatibleAssets: ['building-port'],
    baseCost: makeCost({ gold: 220, wood: 32, stone: 16, metal: 5 }),
    buildTimeTurns: 4,
    requiredTech: 'engineering',
    effects: {
      prodPct: { gold: 0.15 },
      logisticsBonusPct: 0.15,
      defenseBonus: 3,
      regionalWeights: { port: 3 },
    },
    visual: { kind: 'shipyard_slipway', footprintRadius: 0.09, defaultOffset: [0.24, 0.2] },
  },
  port_harbor_chains: {
    id: 'port_harbor_chains',
    category: 'maritime',
    labelPt: 'Corrente de Proteção Portuária',
    summaryPt: '+5 Defesa · +25% proteção em tempestades',
    compatibleAssets: ['building-port'],
    baseCost: makeCost({ gold: 150, wood: 12, stone: 18, metal: 6 }),
    buildTimeTurns: 2,
    requiredTech: 'military',
    effects: {
      defenseBonus: 5,
      rainStormResilience: 0.25,
    },
    visual: { kind: 'harbor_chains', footprintRadius: 0.08, defaultOffset: [-0.26, -0.18] },
  },

  // ======================== RESIDÊNCIAS & CASTELO ========================
  res_extension: {
    id: 'res_extension',
    category: 'residential',
    labelPt: 'Extensão',
    summaryPt: '+2 Capacidade Habitacional',
    compatibleAssets: RESIDENTIAL_ASSETS,
    baseCost: makeCost({ gold: 85, wood: 16, stone: 10 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      housingBonus: 2,
    },
    visual: { kind: 'residential_wing', footprintRadius: 0.085, defaultOffset: [-0.31, -0.12] },
  },
  res_well: {
    id: 'res_well',
    category: 'residential',
    labelPt: 'Poço',
    summaryPt: '+2 Qualidade Urbana · +20% proteção contra seca',
    compatibleAssets: RESIDENTIAL_ASSETS,
    baseCost: makeCost({ gold: 75, wood: 8, stone: 14 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      urbanQualityBonus: 2,
      droughtResilience: 0.2,
    },
    visual: { kind: 'stone_well', footprintRadius: 0.07, defaultOffset: [0.32, -0.06] },
  },
  res_lighting: {
    id: 'res_lighting',
    category: 'residential',
    labelPt: 'Iluminação',
    summaryPt: '+2 Qualidade Urbana · +1 Defesa · +1 Ouro',
    compatibleAssets: [...RESIDENTIAL_ASSETS, 'building-wizard-tower', ...MILITARY_ASSETS, 'bridge'],
    baseCost: makeCost({ gold: 90, wood: 10, stone: 8, metal: 2 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      urbanQualityBonus: 2,
      defenseBonus: 1,
      flatGold: 1,
    },
    visual: { kind: 'street_lighting', footprintRadius: 0.055, defaultOffset: [-0.27, 0.2] },
  },
  res_plaza: {
    id: 'res_plaza',
    category: 'residential',
    labelPt: 'Jardim / Praça',
    summaryPt: '+3 Qualidade Urbana · +1 Ouro · +3 Vocação Urbana',
    compatibleAssets: RESIDENTIAL_ASSETS,
    baseCost: makeCost({ gold: 125, wood: 14, stone: 18 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      urbanQualityBonus: 3,
      flatGold: 1,
      regionalWeights: { urban: 3 },
    },
    visual: { kind: 'garden_plaza', footprintRadius: 0.095, defaultOffset: [-0.12, 0.32] },
  },
  castle_royal_archive: {
    id: 'castle_royal_archive',
    category: 'residential',
    labelPt: 'Arquivo Real',
    summaryPt: '+2 Ciência · +25 Armazém Geral · +2 Qualidade Urbana · +2 Vocação Acadêmica',
    compatibleAssets: ['building-castle', 'unit-mansion'],
    baseCost: makeCost({ gold: 210, wood: 20, stone: 24, metal: 4 }),
    buildTimeTurns: 4,
    requiredTech: 'construction',
    effects: {
      flatScience: 2,
      storageGeneralBonus: 25,
      urbanQualityBonus: 2,
      regionalWeights: { academic: 2 },
    },
    visual: { kind: 'royal_archive', footprintRadius: 0.085, defaultOffset: [0.32, -0.14] },
  },
  house_garden: {
    id: 'house_garden',
    category: 'residential',
    labelPt: 'Horta Familiar',
    summaryPt: '+2 Alimento · +10 Armazém de Alimento · +1 Qualidade Urbana',
    compatibleAssets: ['building-house'],
    baseCost: makeCost({ gold: 55, wood: 10, stone: 4 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      flatFood: 2,
      storageFoodBonus: 10,
      urbanQualityBonus: 1,
      regionalWeights: { agricultural: 1, urban: 1 },
    },
    visual: { kind: 'kitchen_garden', footprintRadius: 0.08, defaultOffset: [0.24, 0.21] },
  },
  house_workshop: {
    id: 'house_workshop',
    category: 'residential',
    labelPt: 'Oficina Doméstica',
    summaryPt: '+2 Ouro · +10% Logística · +1 Vocação Comercial',
    compatibleAssets: ['building-house'],
    baseCost: makeCost({ gold: 70, wood: 14, stone: 6 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      flatGold: 2,
      logisticsBonusPct: 0.1,
      regionalWeights: { commercial: 1, urban: 1 },
    },
    visual: { kind: 'domestic_workshop', footprintRadius: 0.08, defaultOffset: [-0.18, -0.26] },
  },
  house_depot: {
    id: 'house_depot',
    category: 'residential',
    labelPt: 'Depósito Familiar',
    summaryPt: '+25 Armazém Geral · +15 Armazém de Alimento · +15% proteção no inverno',
    compatibleAssets: ['building-house'],
    baseCost: makeCost({ gold: 65, wood: 14, stone: 8 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 25,
      storageFoodBonus: 15,
      winterResilience: 0.15,
    },
    visual: { kind: 'family_depot', footprintRadius: 0.08, defaultOffset: [0.18, -0.25] },
  },
  village_market_stall: {
    id: 'village_market_stall',
    category: 'residential',
    labelPt: 'Mercado Local',
    summaryPt: '+4 Ouro · +10% Logística · +1 Cap. Território · +2 Vocação Comercial',
    compatibleAssets: ['building-village'],
    baseCost: makeCost({ gold: 135, wood: 20, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: 'trade',
    effects: {
      flatGold: 4,
      logisticsBonusPct: 0.1,
      adminCapacityBonus: 1,
      regionalWeights: { commercial: 2, urban: 1 },
    },
    visual: { kind: 'village_market_stall', footprintRadius: 0.085, defaultOffset: [0.24, 0.21] },
  },
  village_granary: {
    id: 'village_granary',
    category: 'residential',
    labelPt: 'Celeiro Comunitário',
    summaryPt: '+45 Arm. Alimento · +15 Arm. Geral · +25% Inverno · +20% Seca',
    compatibleAssets: ['building-village'],
    baseCost: makeCost({ gold: 120, wood: 22, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageFoodBonus: 45,
      storageGeneralBonus: 15,
      winterResilience: 0.25,
      droughtResilience: 0.2,
      regionalWeights: { agricultural: 2 },
    },
    visual: { kind: 'village_granary', footprintRadius: 0.085, defaultOffset: [-0.24, -0.22] },
  },
  village_workshop: {
    id: 'village_workshop',
    category: 'residential',
    labelPt: 'Oficina Coletiva',
    summaryPt: '+3 Ouro · +15% Logística · +20 Armazém Geral · +2 Vocação Urbana',
    compatibleAssets: ['building-village'],
    baseCost: makeCost({ gold: 145, wood: 20, stone: 16, metal: 2 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      flatGold: 3,
      logisticsBonusPct: 0.15,
      storageGeneralBonus: 20,
      regionalWeights: { urban: 2, commercial: 1 },
    },
    visual: { kind: 'village_workshop', footprintRadius: 0.085, defaultOffset: [0.22, -0.22] },
  },
  mansion_garden: {
    id: 'mansion_garden',
    category: 'residential',
    labelPt: 'Jardim Nobre',
    summaryPt: '+4 Qualidade Urbana · +1.5 Influência · +2 Ouro · +3 Vocação Urbana',
    compatibleAssets: ['unit-mansion'],
    baseCost: makeCost({ gold: 165, wood: 16, stone: 22 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      urbanQualityBonus: 4,
      influenceBonus: 1.5,
      flatGold: 2,
      regionalWeights: { urban: 3 },
    },
    visual: { kind: 'noble_garden', footprintRadius: 0.085, defaultOffset: [0.0, -0.32] },
  },
  mansion_banquet_hall: {
    id: 'mansion_banquet_hall',
    category: 'residential',
    labelPt: 'Salão Nobre',
    summaryPt: '+5 Ouro · +3 Qualidade Urbana · +2.0 Influência · +2 Vocação Comercial',
    compatibleAssets: ['unit-mansion'],
    baseCost: makeCost({ gold: 220, wood: 24, stone: 26, metal: 4 }),
    buildTimeTurns: 3,
    requiredTech: 'engineering',
    effects: {
      flatGold: 5,
      urbanQualityBonus: 3,
      influenceBonus: 2.0,
      maintenanceDelta: 1,
      regionalWeights: { commercial: 2, urban: 2 },
    },
    visual: { kind: 'banquet_hall', footprintRadius: 0.085, defaultOffset: [0.24, -0.2] },
  },
  mansion_seigneurial_office: {
    id: 'mansion_seigneurial_office',
    category: 'residential',
    labelPt: 'Escritório Senhorial',
    summaryPt: '+2 Cap. Território · +2.5 Influência · +15% Logística · +3 Ouro',
    compatibleAssets: ['unit-mansion'],
    baseCost: makeCost({ gold: 205, wood: 20, stone: 24, metal: 3 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      adminCapacityBonus: 2,
      influenceBonus: 2.5,
      logisticsBonusPct: 0.15,
      flatGold: 3,
      regionalWeights: { urban: 2 },
    },
    visual: { kind: 'seigneurial_office', footprintRadius: 0.085, defaultOffset: [0.0, 0.31] },
  },

  // ======================== ACADÊMICO & MILITAR ========================
  acad_library: {
    id: 'acad_library',
    category: 'academic',
    labelPt: 'Biblioteca Real',
    summaryPt: '+20% Ciência · +15 Armazém · +1 Qualidade Urbana · +2 Vocação Acadêmica',
    compatibleAssets: ['building-wizard-tower'],
    baseCost: makeCost({ gold: 130, wood: 18, stone: 14 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      prodPct: { science: 0.2 },
      storageGeneralBonus: 15,
      urbanQualityBonus: 1,
      regionalWeights: { academic: 2 },
    },
    visual: { kind: 'library_wing', footprintRadius: 0.085, defaultOffset: [-0.34, 0.0] },
  },
  acad_scriptorium: {
    id: 'acad_scriptorium',
    category: 'academic',
    labelPt: 'Scriptorium',
    summaryPt: '+2 Ciência · +1 Ouro · +1.5 Influência cultural',
    compatibleAssets: ['building-wizard-tower'],
    baseCost: makeCost({ gold: 145, wood: 16, stone: 12 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      flatScience: 2,
      flatGold: 1,
      influenceBonus: 1.5,
      regionalWeights: { academic: 2 },
    },
    visual: { kind: 'scriptorium', footprintRadius: 0.085, defaultOffset: [-0.24, -0.21] },
  },
  acad_observatory: {
    id: 'acad_observatory',
    category: 'academic',
    labelPt: 'Observatório Astral',
    summaryPt: '+28% Ciência · +1 Alcance de vigília · +3 Vocação Acadêmica',
    compatibleAssets: ['building-wizard-tower'],
    baseCost: makeCost({ gold: 210, wood: 14, stone: 22, metal: 4 }),
    buildTimeTurns: 4,
    requiredTech: 'engineering',
    effects: {
      prodPct: { science: 0.28 },
      regionalWeights: { academic: 3 },
    },
    visual: { kind: 'observatory', footprintRadius: 0.08, defaultOffset: [0.34, 0.0] },
  },
  acad_chancery: {
    id: 'acad_chancery',
    category: 'academic',
    labelPt: 'Chancelaria Técnica',
    summaryPt: '+2 Cap. Território · +1 Ciência · +2 Influência · -1 manutenção',
    compatibleAssets: ['building-wizard-tower'],
    baseCost: makeCost({ gold: 175, wood: 16, stone: 20, metal: 2 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      adminCapacityBonus: 2,
      flatScience: 1,
      influenceBonus: 2,
      maintenanceDelta: -1,
      regionalWeights: { academic: 2, urban: 1.5 },
    },
    visual: { kind: 'chancery_hall', footprintRadius: 0.085, defaultOffset: [0.24, 0.22] },
  },
  mil_armory: {
    id: 'mil_armory',
    category: 'military',
    labelPt: 'Armaria',
    summaryPt: '+4 Defesa · +20 Armazém · +1 alcance suprimento · -6% manut. tropas',
    compatibleAssets: [...MILITARY_ASSETS, 'building-castle'],
    baseCost: makeCost({ gold: 140, wood: 16, stone: 16, metal: 4 }),
    buildTimeTurns: 2,
    requiredTech: 'military',
    effects: {
      defenseBonus: 4,
      storageGeneralBonus: 20,
    },
    visual: { kind: 'armory', footprintRadius: 0.085, defaultOffset: [-0.32, 0.06] },
  },
  mil_beacon: {
    id: 'mil_beacon',
    category: 'military',
    labelPt: 'Farol de Vigia',
    summaryPt: '+3 Defesa · +1 alcance de observação · +25% proteção climática',
    compatibleAssets: MILITARY_ASSETS,
    baseCost: makeCost({ gold: 120, wood: 14, stone: 14, metal: 2 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      defenseBonus: 3,
      winterResilience: 0.25,
      rainStormResilience: 0.25,
    },
    visual: { kind: 'watch_beacon', footprintRadius: 0.07, defaultOffset: [0.32, 0.0] },
  },
  mil_training_yard: {
    id: 'mil_training_yard',
    category: 'military',
    labelPt: 'Campo de Treino',
    summaryPt: '+3 Defesa · +2 Qualidade Urbana · disciplina de guarnição',
    compatibleAssets: MILITARY_ASSETS,
    baseCost: makeCost({ gold: 150, wood: 20, stone: 12, metal: 3 }),
    buildTimeTurns: 3,
    requiredTech: 'construction',
    effects: {
      defenseBonus: 3,
      urbanQualityBonus: 2,
    },
    visual: { kind: 'training_yard', footprintRadius: 0.09, defaultOffset: [-0.22, 0.22] },
  },
  mil_gatehouse: {
    id: 'mil_gatehouse',
    category: 'military',
    labelPt: 'Portão Fortificado',
    summaryPt: '+5 Defesa · +10% Logística viária · reforço contra cerco',
    compatibleAssets: ['building-wall', 'building-walls', 'unit-wall-tower', 'building-castle'],
    baseCost: makeCost({ gold: 145, wood: 14, stone: 24, metal: 4 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      defenseBonus: 5,
      logisticsBonusPct: 0.1,
    },
    visual: { kind: 'gatehouse', footprintRadius: 0.085, defaultOffset: [0.0, 0.29] },
  },

  // ======================== CABANA (FRONTIER) ========================
  cabin_hunters: {
    id: 'cabin_hunters',
    category: 'frontier',
    labelPt: 'Cabana de Caçadores',
    summaryPt: '+35% Alimento (caça) · +1 Ouro · +1 Defesa',
    compatibleAssets: ['building-cabin'],
    baseCost: makeCost({ gold: 55, wood: 10, stone: 2 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      prodPct: { food: 0.35 },
      flatGold: 1,
      defenseBonus: 1,
    },
    visual: { kind: 'hunters_lodge', footprintRadius: 0.08, defaultOffset: [0.27, -0.14] },
  },
  cabin_foraging: {
    id: 'cabin_foraging',
    category: 'frontier',
    labelPt: 'Posto de Coleta',
    summaryPt: '+25% Alimento · +25% Madeira · +15% proteção sazonal',
    compatibleAssets: ['building-cabin'],
    baseCost: makeCost({ gold: 50, wood: 10 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      prodPct: { food: 0.25, wood: 0.25 },
      seasonalResilience: 0.15,
    },
    visual: { kind: 'foraging_rack', footprintRadius: 0.075, defaultOffset: [-0.25, 0.18] },
  },
  cabin_lumber_camp: {
    id: 'cabin_lumber_camp',
    category: 'frontier',
    labelPt: 'Acampamento de Lenhadores',
    summaryPt: '+60% Madeira · aumenta pressão sobre a floresta',
    compatibleAssets: ['building-cabin'],
    baseCost: makeCost({ gold: 65, wood: 12, stone: 4 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      prodPct: { wood: 0.6 },
      forestPressureDelta: 2,
      regionalWeights: { forestry: 2 },
    },
    visual: { kind: 'lumber_camp', footprintRadius: 0.085, defaultOffset: [-0.26, -0.18] },
  },
  cabin_tracking_post: {
    id: 'cabin_tracking_post',
    category: 'frontier',
    labelPt: 'Posto de Rastreamento',
    summaryPt: '+1 Ciência · +15% Ouro · +1.5 Influência territorial',
    compatibleAssets: ['building-cabin'],
    baseCost: makeCost({ gold: 75, wood: 12, stone: 6 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      flatScience: 1,
      prodPct: { gold: 0.15 },
      influenceBonus: 1.5,
    },
    visual: { kind: 'tracking_post', footprintRadius: 0.075, defaultOffset: [0.28, 0.14] },
  },
  cabin_storehouse: {
    id: 'cabin_storehouse',
    category: 'frontier',
    labelPt: 'Armazém da Cabana',
    summaryPt: '+25 Armazém Geral · +20 Armazém de Alimento · +20% proteção no inverno',
    compatibleAssets: ['building-cabin'],
    baseCost: makeCost({ gold: 70, wood: 14, stone: 6 }),
    buildTimeTurns: 1,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 25,
      storageFoodBonus: 20,
      winterResilience: 0.2,
    },
    visual: { kind: 'cabin_storehouse', footprintRadius: 0.085, defaultOffset: [0.0, 0.31] },
  },

  // ======================== PREFEITURA (CIVIC) ========================
  townhall_council_house: {
    id: 'townhall_council_house',
    category: 'civic',
    labelPt: 'Casa do Conselho',
    summaryPt: '+2 Cap. Território · +2 Influência · +15% Ouro · +2 Qualidade Urbana',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 145, wood: 18, stone: 18 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      adminCapacityBonus: 2,
      influenceBonus: 2,
      prodPct: { gold: 0.15 },
      urbanQualityBonus: 2,
    },
    visual: { kind: 'council_house', footprintRadius: 0.09, defaultOffset: [0.3, -0.06] },
  },
  townhall_municipal_warehouse: {
    id: 'townhall_municipal_warehouse',
    category: 'civic',
    labelPt: 'Armazém Municipal',
    summaryPt: '+60 Armazém Geral · +30 Armazém de Alimento · +10% Logística',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 135, wood: 22, stone: 16 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      storageGeneralBonus: 60,
      storageFoodBonus: 30,
      logisticsBonusPct: 0.1,
    },
    visual: { kind: 'municipal_warehouse', footprintRadius: 0.09, defaultOffset: [-0.3, 0.06] },
  },
  townhall_tax_office: {
    id: 'townhall_tax_office',
    category: 'civic',
    labelPt: 'Casa Fiscal',
    summaryPt: '+35% Ouro · +4 Ouro fixo por turno',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 150, wood: 14, stone: 16 }),
    buildTimeTurns: 2,
    requiredTech: 'trade',
    effects: {
      prodPct: { gold: 0.35 },
      flatGold: 4,
      maintenanceDelta: 1,
      regionalWeights: { commercial: 2 },
    },
    visual: { kind: 'tax_office', footprintRadius: 0.085, defaultOffset: [0.22, 0.23] },
  },
  townhall_works_office: {
    id: 'townhall_works_office',
    category: 'civic',
    labelPt: 'Escritório de Obras',
    summaryPt: '+15% Logística · +1 Cap. Território · +20% resistência sazonal',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 155, wood: 20, stone: 20 }),
    buildTimeTurns: 2,
    requiredTech: 'construction',
    effects: {
      logisticsBonusPct: 0.15,
      adminCapacityBonus: 1,
      seasonalResilience: 0.2,
    },
    visual: { kind: 'works_office', footprintRadius: 0.085, defaultOffset: [-0.22, -0.23] },
  },
  townhall_archive: {
    id: 'townhall_archive',
    category: 'civic',
    labelPt: 'Arquivo Municipal',
    summaryPt: '+2 Ciência · +35% Ciência · +1 Qualidade Urbana',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 160, wood: 16, stone: 18 }),
    buildTimeTurns: 2,
    requiredTech: null,
    effects: {
      flatScience: 2,
      prodPct: { science: 0.35 },
      urbanQualityBonus: 1,
      regionalWeights: { academic: 2 },
    },
    visual: { kind: 'civic_archive', footprintRadius: 0.085, defaultOffset: [0.22, -0.23] },
  },
  townhall_admin_garrison: {
    id: 'townhall_admin_garrison',
    category: 'civic',
    labelPt: 'Guarnição Administrativa',
    summaryPt: '+6 Defesa · +1.5 Influência local',
    compatibleAssets: ['building-townhall'],
    baseCost: makeCost({ gold: 145, wood: 14, stone: 20, metal: 2 }),
    buildTimeTurns: 2,
    requiredTech: 'military',
    effects: {
      defenseBonus: 6,
      influenceBonus: 1.5,
      maintenanceDelta: 1,
    },
    visual: { kind: 'admin_garrison', footprintRadius: 0.085, defaultOffset: [-0.23, 0.22] },
  },
};

const ASSET_MODULE_SLOT_OVERRIDES: Partial<
  Record<string, Partial<Record<BuildingModuleId, readonly [number, number]>>>
> = {
  'building-mill': {
    farm_silo: [0.29, -0.1],
    farm_irrigation: [-0.28, 0.14],
    farm_barn: [-0.26, -0.18],
    farm_seed_vault: [0.33, 0.06],
    mill_stone_grinders: [-0.31, -0.02],
    mill_flour_granary: [0.0, 0.32],
    mill_bakery_annex: [0.23, 0.22],
  },
  'building-sheep': {
    farm_silo: [0.32, 0.04],
    farm_irrigation: [0.02, 0.33],
    farm_barn: [-0.27, 0.19],
    farm_seed_vault: [-0.25, -0.21],
  },
  'building-watermill': {
    farm_silo: [0.24, -0.22],
    farm_irrigation: [-0.24, 0.22],
    farm_barn: [-0.25, -0.2],
    farm_seed_vault: [0.0, -0.32],
    mill_stone_grinders: [-0.31, -0.02],
    mill_bakery_annex: [0.24, 0.22],
    watermill_hydraulic_wheel: [0.31, 0.0],
    watermill_sluice_channel: [0.0, 0.31],
  },
  'building-dock': {
    port_warehouse: [0.0, 0.3],
    port_crane: [0.22, -0.22],
    port_lighthouse: [0.0, -0.32],
    port_expanded_dock: [-0.25, 0.2],
  },
  bridge: {
    port_crane: [0.0, -0.32],
    port_lighthouse: [-0.24, 0.22],
    res_lighting: [0.0, 0.32],
  },
  'building-cabin': {
    cabin_hunters: [0.27, -0.14],
    cabin_foraging: [-0.25, 0.18],
    cabin_lumber_camp: [-0.26, -0.18],
    cabin_tracking_post: [0.28, 0.14],
    cabin_storehouse: [0.0, 0.31],
  },
  'building-house': {
    res_extension: [-0.32, 0.0],
    res_well: [0.32, -0.02],
    res_lighting: [-0.25, 0.21],
    res_plaza: [0.0, 0.32],
    house_garden: [0.24, 0.21],
    house_workshop: [-0.18, -0.26],
    house_depot: [0.18, -0.25],
  },
  'building-village': {
    res_extension: [-0.33, 0.02],
    res_well: [0.33, 0.06],
    res_lighting: [-0.23, 0.22],
    res_plaza: [0.0, 0.32],
    village_market_stall: [0.24, 0.21],
    village_granary: [-0.24, -0.22],
    village_workshop: [0.22, -0.22],
  },
  'unit-mansion': {
    res_extension: [0.31, 0.0],
    res_well: [-0.31, 0.0],
    res_lighting: [0.24, 0.2],
    res_plaza: [-0.24, 0.2],
    castle_royal_archive: [-0.24, -0.2],
    mansion_garden: [0.0, -0.32],
    mansion_banquet_hall: [0.24, -0.2],
    mansion_seigneurial_office: [0.0, 0.31],
  },
  'building-castle': {
    res_extension: [0.32, 0.12],
    res_well: [0.0, 0.32],
    res_lighting: [-0.36, 0.08],
    res_plaza: [0.0, -0.32],
    castle_royal_archive: [0.32, -0.14],
    mil_armory: [-0.36, -0.14],
  },
  'building-townhall': {
    townhall_council_house: [0.3, -0.06],
    townhall_municipal_warehouse: [-0.3, 0.06],
    townhall_tax_office: [0.22, 0.23],
    townhall_works_office: [-0.22, -0.23],
    townhall_archive: [0.22, -0.23],
    townhall_admin_garrison: [-0.23, 0.22],
  },
  'building-wizard-tower': {
    acad_library: [-0.34, 0.0],
    acad_scriptorium: [-0.24, -0.21],
    acad_observatory: [0.34, 0.0],
    res_lighting: [-0.14, 0.3],
  },
  'building-archery': {
    mil_armory: [-0.32, 0.06],
    mil_beacon: [-0.24, 0.21],
    mil_training_yard: [-0.12, 0.31],
    res_lighting: [-0.33, -0.1],
  },
  'building-tower': {
    mil_armory: [-0.32, -0.02],
    mil_beacon: [0.32, 0.0],
    mil_training_yard: [-0.22, 0.22],
    res_lighting: [0.16, 0.3],
  },
  'unit-wall-tower': {
    mil_armory: [0.28, 0.0],
    mil_beacon: [-0.28, 0.0],
    mil_training_yard: [0.0, 0.3],
    res_lighting: [0.0, -0.3],
  },
  'building-wall': {
    mil_armory: [-0.33, 0.0],
    mil_beacon: [0.33, 0.0],
    mil_training_yard: [-0.25, 0.21],
    res_lighting: [0.32, -0.1],
  },
  'building-walls': {
    mil_armory: [-0.18, 0.18],
    mil_beacon: [0.18, -0.18],
    mil_training_yard: [0.18, 0.18],
    res_lighting: [-0.24, 0.0],
  },
};

const HEX_SQRT3_OVER_2 = Math.sqrt(3) / 2;

export function isPointInsideLocalHex(
  x: number,
  z: number,
  radius = 0,
  edgeMargin = 0.015
): boolean {
  const limit = 0.5 - edgeMargin;
  const ax = Math.abs(x);
  const az = Math.abs(z);
  return ax + radius <= limit && 0.5 * ax + HEX_SQRT3_OVER_2 * az + radius <= limit;
}

export function getBuildingBaseSurfaceY(assetName: string): number {
  if (assetName === 'dirt-lumber') return 0.1;
  if (
    assetName === 'building-townhall' ||
    assetName === 'unit-mansion' ||
    assetName === 'unit-wall-tower'
  ) {
    return 0.0;
  }
  if (assetName === 'building-cabin' || assetName === 'building-wizard-tower') return 0.27;
  return 0.2;
}

export function getBuildingModuleVisualPlacement(
  assetName: string,
  moduleId: BuildingModuleId,
  buildingLevel = 1
): BuildingModuleVisualPlacement {
  const def = BUILDING_MODULES[moduleId];
  const override = ASSET_MODULE_SLOT_OVERRIDES[assetName]?.[moduleId];
  const [offsetX, offsetZ] = override ?? def.visual.defaultOffset;
  const baseSurface = getBuildingBaseSurfaceY(assetName);
  const isOverWater = moduleId === 'port_expanded_dock';
  const hasStandardPlinthLift =
    buildingLevel >= 2 &&
    !isOverWater &&
    Math.abs(baseSurface - 0.2) < 0.01 &&
    Math.hypot(offsetX, offsetZ) <= 0.4;
  const groundY = isOverWater ? 0.1 : baseSurface + (hasStandardPlinthLift ? 0.036 : 0);
  const rotationY =
    moduleId === 'farm_irrigation' || moduleId === 'mine_drainage'
      ? Math.atan2(offsetX, offsetZ)
      : Math.atan2(-offsetX, -offsetZ) * 0.25;

  return {
    moduleId,
    visualKind: def.visual.kind,
    offsetX,
    offsetZ,
    groundY,
    footprintRadius: def.visual.footprintRadius,
    rotationY,
    isOverWater,
  };
}

export function isValidBuildingModuleId(id: string): id is BuildingModuleId {
  return Object.prototype.hasOwnProperty.call(BUILDING_MODULES, id);
}

export function getCompatibleModulesForBuilding(
  assetName: string
): BuildingModuleDefinition[] {
  return Object.values(BUILDING_MODULES).filter((mod) =>
    mod.compatibleAssets.includes(assetName)
  );
}

/**
 * Slots scale strictly with structural building level (Nv. I = 1, Nv. II = 2, Nv. III = 3, Nv. IV = 4),
 * always capped below compatible.length so players must make meaningful strategic choices.
 */
export function getModuleSlotsForBuilding(assetName: string, rawLevel = 1): number {
  const compatible = getCompatibleModulesForBuilding(assetName);
  if (compatible.length === 0) return 0;
  const maxLevel = getBuildingMaxLevel(assetName);
  const clampedLevel = Math.max(1, Math.min(4, Math.min(maxLevel, Math.round(rawLevel))));
  if (compatible.length === 1) return 1;
  return Math.max(1, Math.min(clampedLevel, compatible.length - 1));
}

export function getInstalledModules(
  tile: Pick<PlacedHex, 'modules' | 'meta'> | null | undefined
): BuildingModuleId[] {
  if (!tile) return [];
  const rawList = Array.isArray(tile.modules)
    ? tile.modules
    : Array.isArray(tile.meta?.modules)
      ? tile.meta.modules
      : null;
  if (!rawList) return [];
  const seen = new Set<BuildingModuleId>();
  const valid: BuildingModuleId[] = [];
  for (const raw of rawList) {
    if (typeof raw === 'string' && isValidBuildingModuleId(raw) && !seen.has(raw)) {
      seen.add(raw);
      valid.push(raw);
    }
  }
  return valid;
}

export function computeModuleScaledCost(
  def: BuildingModuleDefinition,
  buildingLevel: number,
  unlockedTechs: TechId[]
): ResourceCost {
  const safeLv = Math.max(1, Math.min(4, Math.round(buildingLevel)));
  const levelScale = 1 + (safeLv - 1) * 0.35;
  const techMult = getTechModifiers(unlockedTechs).buildCostMultiplier;
  const totalMult = levelScale * techMult;
  return {
    gold: Math.round(def.baseCost.gold * totalMult),
    wood: Math.round(def.baseCost.wood * totalMult),
    stone: Math.round(def.baseCost.stone * totalMult),
    food: Math.round(def.baseCost.food * totalMult),
    ore: Math.round(def.baseCost.ore * totalMult),
    metal: Math.round(def.baseCost.metal * totalMult),
  };
}

export function aggregateTileModuleEffects(
  assetName: string,
  moduleIds: readonly string[] | undefined
): AggregatedTileModuleEffects {
  const result: AggregatedTileModuleEffects = {
    prodPct: { gold: 0, wood: 0, stone: 0, food: 0, ore: 0, metal: 0, science: 0 },
    springSummerFoodPct: 0,
    flatFood: 0,
    flatGold: 0,
    flatScience: 0,
    housingBonus: 0,
    storageGeneralBonus: 0,
    storageFoodBonus: 0,
    defenseBonus: 0,
    maintenanceDelta: 0,
    urbanQualityBonus: 0,
    logisticsBonusPct: 0,
    adminCapacityBonus: 0,
    influenceBonus: 0,
    forestPressureDelta: 0,
    seasonalResilience: 0,
    winterResilience: 0,
    droughtResilience: 0,
    rainStormResilience: 0,
    millingCapacityPct: 0,
    riverIrrigationBonusPct: 0,
    tradeBonusPct: 0,
    regionalWeights: {},
  };

  if (!moduleIds || moduleIds.length === 0) return result;
  const seen = new Set<string>();

  for (const rawId of moduleIds) {
    if (seen.has(rawId) || !isValidBuildingModuleId(rawId)) continue;
    const def = BUILDING_MODULES[rawId];
    if (!def.compatibleAssets.includes(assetName)) continue;
    seen.add(rawId);

    const eff = def.effects;
    if (eff.prodPct) {
      for (const key of Object.keys(eff.prodPct) as Array<keyof typeof result.prodPct>) {
        result.prodPct[key] += eff.prodPct[key] ?? 0;
      }
    }
    result.springSummerFoodPct += eff.springSummerFoodPct ?? 0;
    result.flatFood += eff.flatFood ?? 0;
    result.flatGold += eff.flatGold ?? 0;
    result.flatScience += eff.flatScience ?? 0;
    result.housingBonus += eff.housingBonus ?? 0;
    result.storageGeneralBonus += eff.storageGeneralBonus ?? 0;
    result.storageFoodBonus += eff.storageFoodBonus ?? 0;
    result.defenseBonus += eff.defenseBonus ?? 0;
    result.maintenanceDelta += eff.maintenanceDelta ?? 0;
    result.urbanQualityBonus += eff.urbanQualityBonus ?? 0;
    result.logisticsBonusPct += eff.logisticsBonusPct ?? 0;
    result.adminCapacityBonus += eff.adminCapacityBonus ?? 0;
    result.influenceBonus += eff.influenceBonus ?? 0;
    result.forestPressureDelta += eff.forestPressureDelta ?? 0;
    result.seasonalResilience += eff.seasonalResilience ?? 0;
    result.winterResilience += eff.winterResilience ?? 0;
    result.droughtResilience += eff.droughtResilience ?? 0;
    result.rainStormResilience += eff.rainStormResilience ?? 0;
    result.millingCapacityPct += eff.millingCapacityPct ?? 0;
    result.riverIrrigationBonusPct += eff.riverIrrigationBonusPct ?? 0;
    result.tradeBonusPct += eff.tradeBonusPct ?? 0;

    if (eff.regionalWeights) {
      for (const specKey of Object.keys(eff.regionalWeights) as RegionalSpecializationId[]) {
        result.regionalWeights[specKey] =
          (result.regionalWeights[specKey] ?? 0) + (eff.regionalWeights[specKey] ?? 0);
      }
    }
  }

  return result;
}

function canAffordModule(
  gold: number,
  resources: { wood: number; stone: number; food: number; ore: number; metal: number },
  cost: ResourceCost
): { affordable: boolean; missingLabelPt: string | null } {
  if (gold < cost.gold) return { affordable: false, missingLabelPt: `Falta ouro ($${cost.gold})` };
  if (resources.wood < cost.wood) return { affordable: false, missingLabelPt: `Falta madeira (${cost.wood})` };
  if (resources.stone < cost.stone) return { affordable: false, missingLabelPt: `Falta pedra (${cost.stone})` };
  if (resources.food < cost.food) return { affordable: false, missingLabelPt: `Falta alimento (${cost.food})` };
  if (resources.ore < cost.ore) return { affordable: false, missingLabelPt: `Falta minério (${cost.ore})` };
  if (resources.metal < cost.metal) return { affordable: false, missingLabelPt: `Falta metal (${cost.metal})` };
  return { affordable: true, missingLabelPt: null };
}

export function evaluateBuildingModules(params: {
  worldState: HexWorldState;
  q: number;
  r: number;
  assets: HexAssetEntry[];
  resources: { wood: number; stone: number; food: number; ore: number; metal: number };
  unlockedTechs: TechId[];
  constructions: Array<{
    q: number;
    r: number;
    kind?: 'build' | 'upgrade' | 'module';
    moduleId?: BuildingModuleId;
    turnsRemaining: number;
    totalTurns: number;
  }>;
  underConstructionKeys: Set<string>;
}): BuildingModulesEvaluation | null {
  const {
    worldState,
    q,
    r,
    assets,
    resources,
    unlockedTechs,
    constructions,
    underConstructionKeys,
  } = params;

  const key = hexKey(q, r);
  const tile = worldState.hexes[key];
  if (!tile || tile.owner !== 'player' || !hasHexConstruction(tile, assets)) {
    return null;
  }

  const assetName = assets[tile.structureIndex]?.name ?? '';
  const level = getBuildingLevel(tile);
  const maxLevel = getBuildingMaxLevel(assetName);
  const compatible = getCompatibleModulesForBuilding(assetName);
  if (compatible.length === 0) return null;

  const slotsMax = getModuleSlotsForBuilding(assetName, level);
  const installedModuleIds = getInstalledModules(tile).filter((id) =>
    BUILDING_MODULES[id].compatibleAssets.includes(assetName)
  );
  const slotsUsed = installedModuleIds.length;

  const activeOnHex = constructions.find((c) => c.q === q && c.r === r) ?? null;
  const activeModuleConstruction =
    activeOnHex && activeOnHex.kind === 'module' && activeOnHex.moduleId && isValidBuildingModuleId(activeOnHex.moduleId)
      ? {
          moduleId: activeOnHex.moduleId,
          labelPt: BUILDING_MODULES[activeOnHex.moduleId].labelPt,
          turnsRemaining: activeOnHex.turnsRemaining,
          totalTurns: activeOnHex.totalTurns,
        }
      : null;

  const isHexUnderConstruction = underConstructionKeys.has(key);
  const hasAnyActiveQueue = Boolean(activeOnHex);

  const options: BuildingModuleOptionState[] = compatible.map((def) => {
    const scaledCost = computeModuleScaledCost(def, level, unlockedTechs);
    const afford = canAffordModule(worldState.cash, resources, scaledCost);

    if (installedModuleIds.includes(def.id)) {
      return {
        definition: def,
        status: 'built',
        statusLabelPt: 'Construído',
        reasonPt: null,
        scaledCost,
        affordable: true,
      };
    }

    if (activeModuleConstruction && activeModuleConstruction.moduleId === def.id) {
      return {
        definition: def,
        status: 'building',
        statusLabelPt: `Em construção (${activeModuleConstruction.turnsRemaining}t)`,
        reasonPt: null,
        scaledCost,
        affordable: true,
        turnsRemaining: activeModuleConstruction.turnsRemaining,
        totalTurns: activeModuleConstruction.totalTurns,
      };
    }

    let reasonPt: string | null = null;
    if (isHexUnderConstruction) {
      reasonPt = 'Aguarde a conclusão da construção principal.';
    } else if (hasAnyActiveQueue) {
      reasonPt =
        activeOnHex?.kind === 'upgrade'
          ? 'Evolução estrutural em andamento neste hexágono.'
          : 'Outra melhoria já está em construção neste hexágono.';
    } else if (slotsUsed >= slotsMax) {
      reasonPt =
        level < maxLevel
          ? `Slots cheios (${slotsUsed}/${slotsMax}): evolua para Nv. ${level + 1} para abrir mais.`
          : `Limite máximo de módulos atingido (${slotsUsed}/${slotsMax}).`;
    } else if (def.requiredTech && !unlockedTechs.includes(def.requiredTech)) {
      reasonPt = `Requer pesquisa: ${TECH_BY_ID[def.requiredTech]?.namePt ?? def.requiredTech}.`;
    } else if (!afford.affordable) {
      reasonPt = afford.missingLabelPt ?? 'Recursos insuficientes.';
    }

    return {
      definition: def,
      status: reasonPt ? 'blocked' : 'available',
      statusLabelPt: reasonPt ? 'Bloqueado' : 'Disponível',
      reasonPt,
      scaledCost,
      affordable: afford.affordable,
    };
  });

  return {
    q,
    r,
    assetName,
    level,
    maxLevel,
    slotsUsed,
    slotsMax,
    installedModuleIds,
    activeModuleConstruction,
    options,
  };
}
