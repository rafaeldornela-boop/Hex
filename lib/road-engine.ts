import type { HexAssetEntry } from './godot-docs';
import type { ResourceCost } from './buildings-catalog';
import { hexKey, type AxialCoord, type HexOwner, type HexWorldState } from './hex-engine';
import { TECH_BY_ID, type TechId } from './tech-engine';
import { getHexTerrainAndResource } from './terrain-engine';

export type RoadLevel = 1 | 2 | 3 | 4 | 5;

export type RoadPavingStyle =
  | 'dirt_trail'
  | 'compacted_earth'
  | 'cobblestone'
  | 'ashlar_stone'
  | 'imperial_tradeway';

export type RoadSurfacePattern =
  | 'ruts'
  | 'packed'
  | 'cobble'
  | 'flagstone'
  | 'mosaic';

export interface RoadVisualSpec {
  pavingStyle: RoadPavingStyle;
  pavingLabelPt: string;
  surfacePattern: RoadSurfacePattern;
  widthScale: number;
  reliefScaleY: number;
  surfaceColorHex: string;
  accentColorHex: string;
  edgeColorHex: string;
  curbColorHex: string;
  roughness: number;
  metalness: number;
  bumpScale: number;
  textureRepeat: number;
  hasWheelRuts: boolean;
  hasCurb: boolean;
  hasCenterCrown: boolean;
  hasSideWalkways: boolean;
  hasMilestones: boolean;
  hasLanterns: boolean;
  hasGoldInlay: boolean;
  badgeBgHex: string;
  badgeTextHex: string;
  badgeBorderHex: string;
}

export interface RoadPavingVisualProfile extends RoadVisualSpec {
  level: RoadLevel;
  namePt: string;
  shortNamePt: string;
  colorHex: string;
  trafficCostMultiplier: number;
}

export interface RoadLevelDefinition {
  level: RoadLevel;
  namePt: string;
  shortNamePt: string;
  descriptionPt: string;
  cost: ResourceCost;
  requiredTech: TechId | null;
  maintenanceGold: number;
  logisticsBonusPct: number;
  influenceBonus: number;
  commerceRangeHops: number;
  cargoCapacityMult: number;
  terrainPenaltyReduction: number;
  marketFlowBonusPct: number;
  trafficCostMultiplier: number;
  colorHex: string;
  visual: RoadVisualSpec;
}

export interface RoadTile {
  q: number;
  r: number;
  level: RoadLevel;
  owner: HexOwner;
}

export type RoadMap = Record<string, RoadTile>;

export interface RoadNetwork {
  id: string;
  hexKeys: string[];
  connectedCityIds: string[];
  avgLevel: number;
  maxLevel: RoadLevel;
  length: number;
  tradeGoldBonus: number;
  efficiencyBonusPct: number;
}

export interface RoadTileConnectivity {
  key: string;
  hasRoad: boolean;
  isBridge: boolean;
  level: number;
  connectedToCity: boolean;
  networkId: string | null;
  connectedCityIds: string[];
  connectedCityCount: number;
  nearestCityId: string | null;
  roadDistanceToNearestCity: number;
}

export interface RoadConnectivitySummary {
  networks: RoadNetwork[];
  tileMetricsByKey: Record<string, RoadTileConnectivity>;
  totalRoadTiles: number;
  roadMaintenanceGold: number;
  networkTradeGold: number;
  maxConnectedRoadLevel: number;
  roadTerritoryReachBonus: number;
}

export const AXIAL_STEPS: readonly AxialCoord[] = [
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
  { q: 1, r: 0 },
];

export const ROAD_CATALOG: Record<RoadLevel, RoadLevelDefinition> = {
  1: {
    level: 1,
    namePt: 'Trilha',
    shortNamePt: 'Trilha',
    descriptionPt: 'Caminho batido para ligações locais curtas e redução inicial de isolamento.',
    cost: { gold: 15, wood: 4, stone: 0, food: 0, ore: 0, metal: 0 },
    requiredTech: null,
    maintenanceGold: 0,
    logisticsBonusPct: 4,
    influenceBonus: 1,
    commerceRangeHops: 2,
    cargoCapacityMult: 0.85,
    terrainPenaltyReduction: 0.25,
    marketFlowBonusPct: 5,
    trafficCostMultiplier: 0.85,
    colorHex: '#c49a6c',
    visual: {
      pavingStyle: 'dirt_trail',
      pavingLabelPt: 'Solo Batido',
      surfacePattern: 'ruts',
      widthScale: 0.78,
      reliefScaleY: 0.9,
      surfaceColorHex: '#c49a6c',
      accentColorHex: '#9c7349',
      edgeColorHex: '#8d794b',
      curbColorHex: '#7c5d3b',
      roughness: 0.94,
      metalness: 0.0,
      bumpScale: 0.022,
      textureRepeat: 2.0,
      hasWheelRuts: true,
      hasCurb: false,
      hasCenterCrown: false,
      hasSideWalkways: false,
      hasMilestones: false,
      hasLanterns: false,
      hasGoldInlay: false,
      badgeBgHex: '#f5ead6',
      badgeTextHex: '#5c3f1d',
      badgeBorderHex: '#c8a675',
    },
  },
  2: {
    level: 2,
    namePt: 'Estrada de Terra',
    shortNamePt: 'Terra',
    descriptionPt: 'Via compactada para carroças, madeira e escoamento rural.',
    cost: { gold: 30, wood: 6, stone: 6, food: 0, ore: 0, metal: 0 },
    requiredTech: null,
    maintenanceGold: 1,
    logisticsBonusPct: 8,
    influenceBonus: 2,
    commerceRangeHops: 3,
    cargoCapacityMult: 1.0,
    terrainPenaltyReduction: 0.5,
    marketFlowBonusPct: 12,
    trafficCostMultiplier: 0.72,
    colorHex: '#a17449',
    visual: {
      pavingStyle: 'compacted_earth',
      pavingLabelPt: 'Terra Compactada',
      surfacePattern: 'packed',
      widthScale: 0.92,
      reliefScaleY: 1.05,
      surfaceColorHex: '#a5784c',
      accentColorHex: '#785230',
      edgeColorHex: '#6c4d2d',
      curbColorHex: '#634628',
      roughness: 0.86,
      metalness: 0.02,
      bumpScale: 0.032,
      textureRepeat: 2.5,
      hasWheelRuts: true,
      hasCurb: false,
      hasCenterCrown: false,
      hasSideWalkways: false,
      hasMilestones: false,
      hasLanterns: false,
      hasGoldInlay: false,
      badgeBgHex: '#efe0cc',
      badgeTextHex: '#523418',
      badgeBorderHex: '#b38356',
    },
  },
  3: {
    level: 3,
    namePt: 'Estrada Pavimentada',
    shortNamePt: 'Pavimentada',
    descriptionPt: 'Calçamento de pedra com meio-fio que vence terrenos difíceis e amplia rotas comerciais.',
    cost: { gold: 55, wood: 0, stone: 14, food: 0, ore: 0, metal: 0 },
    requiredTech: 'construction',
    maintenanceGold: 1,
    logisticsBonusPct: 12,
    influenceBonus: 3,
    commerceRangeHops: 5,
    cargoCapacityMult: 1.2,
    terrainPenaltyReduction: 0.75,
    marketFlowBonusPct: 22,
    trafficCostMultiplier: 0.58,
    colorHex: '#94a3b8',
    visual: {
      pavingStyle: 'cobblestone',
      pavingLabelPt: 'Paralelepípedo',
      surfacePattern: 'cobble',
      widthScale: 1.0,
      reliefScaleY: 1.25,
      surfaceColorHex: '#98a6b8',
      accentColorHex: '#64748b',
      edgeColorHex: '#526072',
      curbColorHex: '#475569',
      roughness: 0.72,
      metalness: 0.06,
      bumpScale: 0.055,
      textureRepeat: 3.5,
      hasWheelRuts: false,
      hasCurb: true,
      hasCenterCrown: false,
      hasSideWalkways: false,
      hasMilestones: true,
      hasLanterns: false,
      hasGoldInlay: false,
      badgeBgHex: '#e2e8f0',
      badgeTextHex: '#1e293b',
      badgeBorderHex: '#94a3b8',
    },
  },
  4: {
    level: 4,
    namePt: 'Grande Estrada',
    shortNamePt: 'Grande Estrada',
    descriptionPt: 'Corredor largo de cantaria para comboios pesados entre mercados e vilas.',
    cost: { gold: 85, wood: 0, stone: 18, food: 0, ore: 0, metal: 2 },
    requiredTech: 'trade',
    maintenanceGold: 2,
    logisticsBonusPct: 16,
    influenceBonus: 4,
    commerceRangeHops: 7,
    cargoCapacityMult: 1.45,
    terrainPenaltyReduction: 0.92,
    marketFlowBonusPct: 34,
    trafficCostMultiplier: 0.45,
    colorHex: '#d5dde7',
    visual: {
      pavingStyle: 'ashlar_stone',
      pavingLabelPt: 'Cantaria Larga',
      surfacePattern: 'flagstone',
      widthScale: 1.08,
      reliefScaleY: 1.45,
      surfaceColorHex: '#d5dde7',
      accentColorHex: '#9aa7b8',
      edgeColorHex: '#7c8b9e',
      curbColorHex: '#64748b',
      roughness: 0.58,
      metalness: 0.1,
      bumpScale: 0.042,
      textureRepeat: 3.0,
      hasWheelRuts: false,
      hasCurb: true,
      hasCenterCrown: true,
      hasSideWalkways: true,
      hasMilestones: true,
      hasLanterns: true,
      hasGoldInlay: false,
      badgeBgHex: '#e8eef5',
      badgeTextHex: '#0f172a',
      badgeBorderHex: '#64748b',
    },
  },
  5: {
    level: 5,
    namePt: 'Via Comercial',
    shortNamePt: 'Via Comercial',
    descriptionPt: 'Artéria imperial pavimentada com guias douradas, lanternas e vazão comercial máxima.',
    cost: { gold: 125, wood: 0, stone: 22, food: 0, ore: 0, metal: 4 },
    requiredTech: 'engineering',
    maintenanceGold: 2,
    logisticsBonusPct: 22,
    influenceBonus: 5,
    commerceRangeHops: 10,
    cargoCapacityMult: 1.75,
    terrainPenaltyReduction: 1.0,
    marketFlowBonusPct: 50,
    trafficCostMultiplier: 0.34,
    colorHex: '#efe2bc',
    visual: {
      pavingStyle: 'imperial_tradeway',
      pavingLabelPt: 'Calçamento Imperial',
      surfacePattern: 'mosaic',
      widthScale: 1.14,
      reliefScaleY: 1.65,
      surfaceColorHex: '#efe2bc',
      accentColorHex: '#d4a137',
      edgeColorHex: '#475569',
      curbColorHex: '#334155',
      roughness: 0.42,
      metalness: 0.2,
      bumpScale: 0.03,
      textureRepeat: 3.0,
      hasWheelRuts: false,
      hasCurb: true,
      hasCenterCrown: true,
      hasSideWalkways: true,
      hasMilestones: true,
      hasLanterns: true,
      hasGoldInlay: true,
      badgeBgHex: '#fef3c7',
      badgeTextHex: '#78350f',
      badgeBorderHex: '#d97706',
    },
  },
};

export function getRoadDefinition(level: RoadLevel): RoadLevelDefinition {
  return ROAD_CATALOG[level];
}

export function getRoadPavingVisualProfile(level: RoadLevel): RoadPavingVisualProfile {
  const def = ROAD_CATALOG[level];
  return {
    level: def.level,
    namePt: def.namePt,
    shortNamePt: def.shortNamePt,
    colorHex: def.colorHex,
    trafficCostMultiplier: def.trafficCostMultiplier,
    ...def.visual,
  };
}

export function getRoadAt(
  roads: RoadMap | undefined,
  q: number,
  r: number
): RoadTile | null {
  if (!roads) return null;
  return roads[hexKey(q, r)] ?? null;
}

export function getNextRoadLevel(currentLevel: number): RoadLevel | null {
  if (currentLevel < 1) return 1;
  if (currentLevel >= 5) return null;
  return (currentLevel + 1) as RoadLevel;
}

/**
 * Exact local exit angles (degrees in XZ plane where 0=+X, 90=+Z) verified from
 * `/public/godot-assets/models/path-*.glb`.
 */
const ROAD_PIECE_TEMPLATES: ReadonlyArray<{
  assetName: string;
  localExitsDeg: readonly number[];
}> = [
  { assetName: 'path-end', localExitsDeg: [180] },
  { assetName: 'path-corner-sharp', localExitsDeg: [180, 240] },
  { assetName: 'path-corner', localExitsDeg: [180, 300] },
  { assetName: 'path-straight', localExitsDeg: [0, 180] },
  { assetName: 'path-intersectionA', localExitsDeg: [180, 240, 300] },
  { assetName: 'path-intersectionB', localExitsDeg: [0, 180, 300] },
  { assetName: 'path-intersectionC', localExitsDeg: [0, 60, 180] },
  { assetName: 'path-intersectionF', localExitsDeg: [60, 180, 300] },
  { assetName: 'path-intersectionD', localExitsDeg: [0, 60, 180, 300] },
  { assetName: 'path-intersectionE', localExitsDeg: [0, 60, 180, 240] },
  { assetName: 'path-intersectionH', localExitsDeg: [0, 180, 240, 300] },
  { assetName: 'path-intersectionG', localExitsDeg: [0, 60, 180, 240, 300] },
  { assetName: 'path-crossing', localExitsDeg: [0, 60, 120, 180, 240, 300] },
];

export const ROAD_PIECE_ASSETS: readonly string[] = ROAD_PIECE_TEMPLATES.map(
  (t) => t.assetName
);

const SNAP_ROTATIONS_DEG = [90, 150, 210, 270, 330, 30] as const;

export interface ResolvedRoadPiece {
  assetName: string;
  rotationDeg: number;
  isIsolatedPad: boolean;
}

const ROAD_MASK_LOOKUP: ResolvedRoadPiece[] = (() => {
  const table: ResolvedRoadPiece[] = new Array(64);
  table[0] = { assetName: 'path-end', rotationDeg: 90, isIsolatedPad: true };

  for (const tpl of ROAD_PIECE_TEMPLATES) {
    for (const rotDeg of SNAP_ROTATIONS_DEG) {
      let mask = 0;
      for (const localDeg of tpl.localExitsDeg) {
        const worldDeg = (((localDeg - rotDeg) % 360) + 360) % 360;
        const dirIdx = Math.round((worldDeg - 30) / 60) % 6;
        mask |= 1 << dirIdx;
      }
      if (!table[mask]) {
        table[mask] = {
          assetName: tpl.assetName,
          rotationDeg: rotDeg,
          isIsolatedPad: false,
        };
      }
    }
  }
  return table;
})();

/**
 * Matches any 6-bit neighbor mask (bits 0..5 matching AXIAL_STEPS) to the exact
 * existing `path-*.glb` piece and 60°-snapped Three.js Y rotation.
 */
export function resolveRoadPieceForMask(mask6: number): ResolvedRoadPiece {
  const normalized = ((mask6 | 0) & 0x3f);
  return ROAD_MASK_LOOKUP[normalized] ?? {
    assetName: 'path-crossing',
    rotationDeg: 90,
    isIsolatedPad: false,
  };
}

export function resolveBridgeOrientationFromMask(
  mask6: number,
  fallbackDeg = 90
): number {
  const oppositePairs: Array<[number, number, number]> = [
    [1, 4, 90],  // S <-> N
    [0, 3, 150], // SE <-> NW
    [2, 5, 30],  // SW <-> NE
  ];
  for (const [d0, d1, rot] of oppositePairs) {
    if ((mask6 & (1 << d0)) !== 0 && (mask6 & (1 << d1)) !== 0) {
      return rot;
    }
  }
  for (const [d0, d1, rot] of oppositePairs) {
    if ((mask6 & (1 << d0)) !== 0 || (mask6 & (1 << d1)) !== 0) {
      return rot;
    }
  }
  return fallbackDeg;
}

export function computeRoadTerrainPenaltyPct(
  tile: Pick<HexWorldState['hexes'][string], 'q' | 'r' | 'terrainType' | 'structureIndex' | 'meta' | 'forestDepleted'> | null | undefined,
  assets?: HexAssetEntry[]
): number {
  if (!tile) return 0;
  const terrain = getHexTerrainAndResource(tile.q, tile.r, tile).terrainType;
  const assetName =
    assets && typeof tile.structureIndex === 'number'
      ? (assets[tile.structureIndex]?.name ?? '')
      : '';
  const baseName = tile.meta?.baseTerrainAsset ?? assetName;

  if (terrain === 'mountain' || baseName === 'stone-mountain' || baseName === 'stone-hill' || baseName === 'stone-rocks') {
    return 16;
  }
  if (terrain === 'forest' && !tile.forestDepleted) {
    return 10;
  }
  if (baseName === 'grass-hill') {
    return 6;
  }
  return 0;
}

export interface HexStepTrafficCost {
  fromKey: string;
  toKey: string;
  passable: boolean;
  cost: number;
  baseTerrainCost: number;
  elevationSurcharge: number;
  roadLevel: RoadLevel | 0;
  effectiveRoadLevel: RoadLevel | 0;
  pavingStyle: RoadPavingStyle | 'offroad';
  isBridge: boolean;
  isPaved: boolean;
  congestionFactor: number;
  reasonPt: string | null;
}

export interface HexTrafficPathStep {
  fromKey: string;
  toKey: string;
  cost: number;
  roadLevel: RoadLevel | 0;
  effectiveRoadLevel: RoadLevel | 0;
  pavingStyle: RoadPavingStyle | 'offroad';
  isBridge: boolean;
}

export interface HexTrafficPathResult {
  fromKey: string;
  toKey: string;
  reachable: boolean;
  totalCost: number;
  hops: number;
  pathKeys: string[];
  steps: HexTrafficPathStep[];
  minRoadLevel: RoadLevel | 0;
  avgRoadLevel: number;
  usesOffRoad: boolean;
  hasBridge: boolean;
  speedMultiplier: number;
  summaryPt: string;
}

function getTileElevationTier(
  tile: Pick<HexWorldState['hexes'][string], 'q' | 'r' | 'terrainType' | 'structureIndex' | 'meta'> | null | undefined,
  assets?: HexAssetEntry[]
): number {
  if (!tile) return 0;
  const terrain = getHexTerrainAndResource(tile.q, tile.r, tile).terrainType;
  const assetName =
    assets && typeof tile.structureIndex === 'number'
      ? (assets[tile.structureIndex]?.name ?? '')
      : '';
  const baseName = tile.meta?.baseTerrainAsset ?? assetName;
  if (terrain === 'mountain' || baseName === 'stone-mountain') return 2;
  if (
    baseName === 'stone-hill' ||
    baseName === 'grass-hill' ||
    baseName === 'stone-rocks' ||
    assetName === 'building-mine'
  ) {
    return 1;
  }
  return 0;
}

function resolveBaseTerrainTrafficCost(
  tile: Pick<HexWorldState['hexes'][string], 'q' | 'r' | 'terrainType' | 'structureIndex' | 'meta' | 'forestDepleted'>,
  assets?: HexAssetEntry[],
  isCompletedBridge = false
): number {
  const terrain = getHexTerrainAndResource(tile.q, tile.r, tile).terrainType;
  if (terrain === 'water') {
    return isCompletedBridge ? 1.1 : Number.POSITIVE_INFINITY;
  }
  const assetName =
    assets && typeof tile.structureIndex === 'number'
      ? (assets[tile.structureIndex]?.name ?? '')
      : '';
  const baseName = tile.meta?.baseTerrainAsset ?? assetName;

  if (terrain === 'mountain' || baseName === 'stone-mountain' || baseName === 'stone-rocks') {
    return 2.25;
  }
  if (baseName === 'stone-hill') {
    return 1.85;
  }
  if (terrain === 'forest' && !tile.forestDepleted) {
    return 1.65;
  }
  if (baseName === 'grass-hill') {
    return 1.35;
  }
  return 1.0;
}

/**
 * Calculates the real traffic traversal cost between two adjacent hexes,
 * incorporating terrain roughness, elevation climbs, bridges, road paving tiers
 * (Lv 1 Trilha -> Lv 5 Via Comercial), surface continuity, and optional congestion.
 */
export function computeHexStepTrafficCost(params: {
  worldState: HexWorldState;
  roads: RoadMap | undefined;
  from: AxialCoord;
  to: AxialCoord;
  assets?: HexAssetEntry[];
  owner?: HexOwner;
  allowNeutral?: boolean;
  allowOffRoad?: boolean;
  cityCenters?: Array<{ center: AxialCoord; level: number }>;
  underConstructionKeys?: Set<string>;
  trafficVolumeByKey?: Record<string, number>;
}): HexStepTrafficCost {
  const {
    worldState,
    roads = {},
    from,
    to,
    assets = [],
    owner,
    allowNeutral = true,
    allowOffRoad = true,
    cityCenters = [],
    underConstructionKeys,
    trafficVolumeByKey,
  } = params;

  const fromKey = hexKey(from.q, from.r);
  const toKey = hexKey(to.q, to.r);
  const dq = to.q - from.q;
  const dr = to.r - from.r;
  const isAdjacent = AXIAL_STEPS.some((s) => s.q === dq && s.r === dr);

  if (!isAdjacent) {
    return {
      fromKey,
      toKey,
      passable: false,
      cost: Number.POSITIVE_INFINITY,
      baseTerrainCost: Number.POSITIVE_INFINITY,
      elevationSurcharge: 0,
      roadLevel: 0,
      effectiveRoadLevel: 0,
      pavingStyle: 'offroad',
      isBridge: false,
      isPaved: false,
      congestionFactor: 1,
      reasonPt: 'Hexágonos não são adjacentes.',
    };
  }

  const fromTile = worldState.hexes[fromKey];
  const toTile = worldState.hexes[toKey];
  if (!toTile) {
    return {
      fromKey,
      toKey,
      passable: false,
      cost: Number.POSITIVE_INFINITY,
      baseTerrainCost: Number.POSITIVE_INFINITY,
      elevationSurcharge: 0,
      roadLevel: 0,
      effectiveRoadLevel: 0,
      pavingStyle: 'offroad',
      isBridge: false,
      isPaved: false,
      congestionFactor: 1,
      reasonPt: 'Hexágono de destino inexistente.',
    };
  }

  if (owner) {
    const destOwner = toTile.owner ?? 'neutral';
    const ownerPermitted =
      destOwner === owner || (allowNeutral && destOwner === 'neutral');
    if (!ownerPermitted) {
      return {
        fromKey,
        toKey,
        passable: false,
        cost: Number.POSITIVE_INFINITY,
        baseTerrainCost: Number.POSITIVE_INFINITY,
        elevationSurcharge: 0,
        roadLevel: 0,
        effectiveRoadLevel: 0,
        pavingStyle: 'offroad',
        isBridge: false,
        isPaved: false,
        congestionFactor: 1,
        reasonPt: 'Território bloqueado por outra facção.',
      };
    }
  }

  const toAssetName = assets[toTile.structureIndex]?.name ?? '';
  const isBridge = toAssetName === 'bridge' && !underConstructionKeys?.has(toKey);
  const baseTerrainCost = resolveBaseTerrainTrafficCost(toTile, assets, isBridge);

  if (!Number.isFinite(baseTerrainCost)) {
    return {
      fromKey,
      toKey,
      passable: false,
      cost: Number.POSITIVE_INFINITY,
      baseTerrainCost,
      elevationSurcharge: 0,
      roadLevel: 0,
      effectiveRoadLevel: 0,
      pavingStyle: 'offroad',
      isBridge: false,
      isPaved: false,
      congestionFactor: 1,
      reasonPt: 'Água intransponível sem ponte concluída.',
    };
  }

  const toRoad = roads[toKey];
  const fromRoad = roads[fromKey];
  const toRoadValid = Boolean(toRoad && (!owner || toRoad.owner === owner));
  const fromRoadValid = Boolean(fromRoad && (!owner || fromRoad.owner === owner));
  const roadLevel: RoadLevel | 0 = toRoadValid && toRoad ? toRoad.level : 0;

  let cityLevel = 0;
  for (const c of cityCenters) {
    if (c.center.q === to.q && c.center.r === to.r) {
      cityLevel = Math.max(2, Math.min(5, c.level));
      break;
    }
  }

  const effectiveRoadLevel = Math.max(
    roadLevel,
    isBridge ? 2 : 0,
    cityLevel
  ) as RoadLevel | 0;

  if (!allowOffRoad && effectiveRoadLevel === 0) {
    return {
      fromKey,
      toKey,
      passable: false,
      cost: Number.POSITIVE_INFINITY,
      baseTerrainCost,
      elevationSurcharge: 0,
      roadLevel: 0,
      effectiveRoadLevel: 0,
      pavingStyle: 'offroad',
      isBridge,
      isPaved: false,
      congestionFactor: 1,
      reasonPt: 'Sem estrada neste hexágono.',
    };
  }

  const fromElev = getTileElevationTier(fromTile, assets);
  const toElev = getTileElevationTier(toTile, assets);
  const rawElevationSurcharge = toElev > fromElev ? (toElev - fromElev) * 0.25 : 0;

  let cost: number;
  let elevationSurcharge = rawElevationSurcharge;
  let pavingStyle: RoadPavingStyle | 'offroad' = 'offroad';
  let isPaved = false;

  if (effectiveRoadLevel > 0) {
    const def = ROAD_CATALOG[effectiveRoadLevel as RoadLevel];
    pavingStyle = def.visual.pavingStyle;
    isPaved = effectiveRoadLevel >= 3;
    const terrainExtra = Math.max(0, baseTerrainCost - 1.0);
    const mitigatedTerrainCost = 1.0 + terrainExtra * (1 - def.terrainPenaltyReduction);
    elevationSurcharge = Number(
      (rawElevationSurcharge * (1 - def.terrainPenaltyReduction * 0.85)).toFixed(3)
    );
    cost = (mitigatedTerrainCost + elevationSurcharge) * def.trafficCostMultiplier;

    // Seamless paved/road continuity bonus when both adjacent hexes carry roads
    if (fromRoadValid && fromRoad && toRoadValid) {
      const linkMinLevel = Math.min(fromRoad.level, effectiveRoadLevel);
      const continuityDiscount = linkMinLevel >= 3 ? 0.92 : 0.96;
      cost *= continuityDiscount;
    }
  } else {
    cost = baseTerrainCost + elevationSurcharge;
  }

  // Optional congestion drag when traffic volume exceeds road cargo capacity
  const volume = trafficVolumeByKey?.[toKey] ?? 0;
  let congestionFactor = 1.0;
  if (volume > 0) {
    const capacityThreshold =
      effectiveRoadLevel > 0
        ? ROAD_CATALOG[effectiveRoadLevel as RoadLevel].cargoCapacityMult * 4
        : 2;
    if (volume > capacityThreshold) {
      const overloadRatio = (volume - capacityThreshold) / Math.max(1, capacityThreshold);
      congestionFactor = Number(Math.min(1.65, 1 + overloadRatio * 0.25).toFixed(3));
      cost *= congestionFactor;
    }
  }

  return {
    fromKey,
    toKey,
    passable: true,
    cost: Number(Math.max(0.25, cost).toFixed(3)),
    baseTerrainCost: Number(baseTerrainCost.toFixed(2)),
    elevationSurcharge: Number(elevationSurcharge.toFixed(3)),
    roadLevel,
    effectiveRoadLevel,
    pavingStyle,
    isBridge,
    isPaved,
    congestionFactor,
    reasonPt: null,
  };
}

/**
 * Computes the lowest-traffic-cost path between any two hexes via Dijkstra,
 * balancing distance, terrain roughness, elevation climbs, bridges, and paving levels.
 */
export function computeHexTrafficPath(params: {
  worldState: HexWorldState;
  roads: RoadMap | undefined;
  from: AxialCoord;
  to: AxialCoord;
  assets?: HexAssetEntry[];
  owner?: HexOwner;
  allowNeutral?: boolean;
  allowOffRoad?: boolean;
  maxCost?: number;
  cityCenters?: Array<{ center: AxialCoord; level: number }>;
  underConstructionKeys?: Set<string>;
  trafficVolumeByKey?: Record<string, number>;
}): HexTrafficPathResult {
  const {
    worldState,
    roads = {},
    from,
    to,
    assets = [],
    owner,
    allowNeutral = true,
    allowOffRoad = true,
    maxCost = 40,
    cityCenters = [],
    underConstructionKeys,
    trafficVolumeByKey,
  } = params;

  const fromKey = hexKey(from.q, from.r);
  const toKey = hexKey(to.q, to.r);

  if (fromKey === toKey) {
    const startRoadTile: RoadTile | undefined = roads[fromKey];
    const startRoad: RoadLevel | 0 = startRoadTile ? startRoadTile.level : 0;
    return {
      fromKey,
      toKey,
      reachable: Boolean(worldState.hexes[fromKey]),
      totalCost: 0,
      hops: 0,
      pathKeys: worldState.hexes[fromKey] ? [fromKey] : [],
      steps: [],
      minRoadLevel: startRoad,
      avgRoadLevel: startRoad,
      usesOffRoad: !startRoadTile,
      hasBridge: false,
      speedMultiplier: 1,
      summaryPt: 'Origem e destino idênticos (custo 0).',
    };
  }

  if (!worldState.hexes[fromKey] || !worldState.hexes[toKey]) {
    return {
      fromKey,
      toKey,
      reachable: false,
      totalCost: Number.POSITIVE_INFINITY,
      hops: 0,
      pathKeys: [],
      steps: [],
      minRoadLevel: 0,
      avgRoadLevel: 0,
      usesOffRoad: false,
      hasBridge: false,
      speedMultiplier: 0,
      summaryPt: 'Rota indisponível fora do mapa.',
    };
  }

  const dist = new Map<string, number>([[fromKey, 0]]);
  const prevStep = new Map<string, HexTrafficPathStep>();
  const coordByKey = new Map<string, AxialCoord>([[fromKey, from]]);
  const open: Array<{ key: string; cost: number }> = [{ key: fromKey, cost: 0 }];
  const settled = new Set<string>();

  while (open.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].cost < open[bestIdx].cost) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    if (settled.has(cur.key)) continue;
    settled.add(cur.key);

    if (cur.key === toKey) break;
    if (cur.cost > maxCost) continue;

    const curCoord = coordByKey.get(cur.key)!;
    for (const step of AXIAL_STEPS) {
      const nCoord: AxialCoord = { q: curCoord.q + step.q, r: curCoord.r + step.r };
      const nk = hexKey(nCoord.q, nCoord.r);
      if (settled.has(nk) || !worldState.hexes[nk]) continue;

      const edge = computeHexStepTrafficCost({
        worldState,
        roads,
        from: curCoord,
        to: nCoord,
        assets,
        owner,
        allowNeutral,
        allowOffRoad,
        cityCenters,
        underConstructionKeys,
        trafficVolumeByKey,
      });
      if (!edge.passable) continue;

      const nextCost = cur.cost + edge.cost;
      if (nextCost > maxCost) continue;

      const prevBest = dist.get(nk);
      if (prevBest === undefined || nextCost < prevBest - 1e-6) {
        dist.set(nk, nextCost);
        coordByKey.set(nk, nCoord);
        prevStep.set(nk, {
          fromKey: cur.key,
          toKey: nk,
          cost: edge.cost,
          roadLevel: edge.roadLevel,
          effectiveRoadLevel: edge.effectiveRoadLevel,
          pavingStyle: edge.pavingStyle,
          isBridge: edge.isBridge,
        });
        open.push({ key: nk, cost: nextCost });
      }
    }
  }

  const finalCost = dist.get(toKey);
  if (finalCost === undefined) {
    return {
      fromKey,
      toKey,
      reachable: false,
      totalCost: Number.POSITIVE_INFINITY,
      hops: 0,
      pathKeys: [],
      steps: [],
      minRoadLevel: 0,
      avgRoadLevel: 0,
      usesOffRoad: false,
      hasBridge: false,
      speedMultiplier: 0,
      summaryPt: 'Sem rota transitável dentro do limite de custo.',
    };
  }

  const steps: HexTrafficPathStep[] = [];
  const pathKeys: string[] = [toKey];
  let cursor = toKey;
  while (cursor !== fromKey) {
    const st = prevStep.get(cursor);
    if (!st) break;
    steps.push(st);
    pathKeys.push(st.fromKey);
    cursor = st.fromKey;
  }
  steps.reverse();
  pathKeys.reverse();

  let minRoadLevel: RoadLevel | 0 = 5;
  let levelSum = 0;
  let usesOffRoad = false;
  let hasBridge = false;
  for (const st of steps) {
    if (st.effectiveRoadLevel === 0) {
      usesOffRoad = true;
      minRoadLevel = 0;
    } else if (minRoadLevel > 0 && st.effectiveRoadLevel < minRoadLevel) {
      minRoadLevel = st.effectiveRoadLevel;
    }
    levelSum += st.effectiveRoadLevel;
    if (st.isBridge) hasBridge = true;
  }

  const hops = steps.length;
  const totalCost = Number(finalCost.toFixed(2));
  const avgRoadLevel = hops > 0 ? Number((levelSum / hops).toFixed(2)) : 0;
  const speedMultiplier = totalCost > 0 ? Number((hops / totalCost).toFixed(2)) : 1;
  const surfaceLabel =
    usesOffRoad
      ? 'Mista/Sem Estrada'
      : ROAD_CATALOG[(Math.max(1, minRoadLevel) as RoadLevel)].namePt;

  return {
    fromKey,
    toKey,
    reachable: true,
    totalCost,
    hops,
    pathKeys,
    steps,
    minRoadLevel: hops > 0 ? minRoadLevel : 0,
    avgRoadLevel,
    usesOffRoad,
    hasBridge,
    speedMultiplier,
    summaryPt: `Custo ${totalCost.toFixed(2)} · ${hops} hex${hops === 1 ? '' : 'es'} · ${surfaceLabel} (${speedMultiplier.toFixed(2)}x)`,
  };
}

export interface RoadCommerceRoute {
  fromKey: string;
  toKey: string;
  hops: number;
  trafficCost: number;
  minRoadLevel: number;
  avgRoadLevel: number;
  hasBridge: boolean;
  traversesRoughTerrain: boolean;
  routeEfficiencyFactor: number;
  roadPathKeys: string[];
}

/**
 * Finds shortest valid commercial road routes from an origin hex (such as a Market)
 * to destination hexes (Producers, Ports, Housing/Cities) across player-owned roads,
 * completed bridges, and city centers.
 * Requires at least one explicit road or completed bridge on the path so purely adjacent
 * unroaded pairs stay governed by direct adjacency rather than synthetic road routing.
 */
export function findRoadCommerceRoutes(params: {
  worldState: HexWorldState;
  roads: RoadMap | undefined;
  originCoord: AxialCoord;
  targetKeys: Set<string>;
  cityCenters?: Array<{ center: AxialCoord; level: number }>;
  assets: HexAssetEntry[];
  owner?: HexOwner;
  underConstructionKeys?: Set<string>;
}): Record<string, RoadCommerceRoute> {
  const {
    worldState,
    roads = {},
    originCoord,
    targetKeys,
    cityCenters = [],
    assets,
    owner = 'player',
    underConstructionKeys,
  } = params;

  const originKey = hexKey(originCoord.q, originCoord.r);
  const originTile = worldState.hexes[originKey];
  if (!originTile || originTile.owner !== owner) return {};

  const cityByKey = new Map<string, number>();
  for (const c of cityCenters) {
    const cKey = hexKey(c.center.q, c.center.r);
    if (worldState.hexes[cKey]?.owner === owner) {
      cityByKey.set(cKey, Math.max(2, Math.min(5, c.level)));
    }
  }

  interface TraversableNode {
    key: string;
    q: number;
    r: number;
    level: number;
    isExplicitRoad: boolean;
    isBridge: boolean;
    terrainPenaltyPct: number;
  }

  const traversable = new Map<string, TraversableNode>();
  for (const tile of Object.values(worldState.hexes)) {
    if (tile.owner !== owner) continue;
    const k = hexKey(tile.q, tile.r);
    const road = roads[k];
    const hasOwnedRoad = Boolean(road && road.owner === owner);
    const assetName = assets[tile.structureIndex]?.name ?? '';
    const isBridge = assetName === 'bridge' && !underConstructionKeys?.has(k);
    const cityLvl = cityByKey.get(k);
    if (hasOwnedRoad || isBridge || cityLvl !== undefined) {
      const level = hasOwnedRoad && road ? road.level : isBridge ? 2 : (cityLvl ?? 2);
      traversable.set(k, {
        key: k,
        q: tile.q,
        r: tile.r,
        level,
        isExplicitRoad: hasOwnedRoad,
        isBridge,
        terrainPenaltyPct: computeRoadTerrainPenaltyPct(tile, assets),
      });
    }
  }

  if (traversable.size === 0) return {};

  // Entry nodes: origin itself if traversable, or adjacent road/bridge nodes if origin is on the roadside
  const startEntries: Array<{ key: string; viaOffRoadEntry: boolean }> = [];
  if (traversable.has(originKey)) {
    startEntries.push({ key: originKey, viaOffRoadEntry: false });
  } else {
    for (const step of AXIAL_STEPS) {
      const nKey = hexKey(originCoord.q + step.q, originCoord.r + step.r);
      const node = traversable.get(nKey);
      if (node && (node.isExplicitRoad || node.isBridge)) {
        startEntries.push({ key: nKey, viaOffRoadEntry: true });
      }
    }
  }

  if (startEntries.length === 0) return {};

  interface SearchState {
    key: string;
    hops: number;
    trafficCost: number;
    minRoadLevel: number;
    levelSum: number;
    explicitSteps: number;
    hasExplicitRoad: boolean;
    hasBridge: boolean;
    roughPenaltySum: number;
    hasRoughTerrain: boolean;
    path: string[];
  }

  const bestNodeScore = new Map<string, number>();
  const queue: SearchState[] = [];

  for (const entry of startEntries) {
    const node = traversable.get(entry.key)!;
    const initExplicit = node.isExplicitRoad || node.isBridge ? 1 : 0;
    const initHasExplicitRoad = node.isExplicitRoad;
    const initMinLvl = node.isExplicitRoad ? node.level : 5;
    const initRough = node.terrainPenaltyPct > 0;
    const initHops = entry.viaOffRoadEntry ? 1 : 0;
    const initTrafficCost = entry.viaOffRoadEntry
      ? computeHexStepTrafficCost({
          worldState,
          roads,
          from: originCoord,
          to: { q: node.q, r: node.r },
          assets,
          owner,
          allowNeutral: false,
          allowOffRoad: true,
          cityCenters,
          underConstructionKeys,
        }).cost
      : 0;
    const state: SearchState = {
      key: entry.key,
      hops: initHops,
      trafficCost: Number.isFinite(initTrafficCost) ? initTrafficCost : initHops,
      minRoadLevel: initMinLvl,
      levelSum: node.level,
      explicitSteps: initExplicit,
      hasExplicitRoad: initHasExplicitRoad,
      hasBridge: node.isBridge,
      roughPenaltySum: node.terrainPenaltyPct,
      hasRoughTerrain: initRough,
      path: [entry.key],
    };
    const score = state.trafficCost;
    bestNodeScore.set(entry.key, score);
    queue.push(state);
  }

  const bestRoutes: Record<string, RoadCommerceRoute> = {};

  const considerDestination = (
    destKey: string,
    state: SearchState,
    extraExitHop: number,
    extraExitCost = 0
  ) => {
    if (destKey === originKey || !targetKeys.has(destKey)) return;
    if (state.explicitSteps <= 0) return;

    const totalHops = Math.max(1, state.hops + extraExitHop);
    const totalTrafficCost = Number(
      Math.max(0.25, state.trafficCost + extraExitCost).toFixed(2)
    );
    const effectiveMinLvl = state.hasExplicitRoad
      ? state.minRoadLevel
      : Math.min(state.minRoadLevel, 2);
    const bottleneckLvl = Math.max(1, Math.min(5, effectiveMinLvl)) as RoadLevel;
    const maxAllowedHops = ROAD_CATALOG[bottleneckLvl].commerceRangeHops;
    if (totalHops > maxAllowedHops) return;

    const avgRoadLevel = state.path.length > 0 ? state.levelSum / state.path.length : bottleneckLvl;
    const roadDef = ROAD_CATALOG[bottleneckLvl];
    const distAttenuation = Math.max(0.55, 1 - Math.max(0, totalHops - 1) * 0.055);
    const avgTerrainPenaltyPct =
      state.path.length > 0 ? state.roughPenaltySum / state.path.length : 0;
    const mitigatedTerrainDrag =
      (avgTerrainPenaltyPct / 100) * (1 - roadDef.terrainPenaltyReduction);
    const bridgeContinuityBonus = state.hasBridge ? 1.05 : 1.0;

    const routeEfficiencyFactor = Number(
      Math.max(
        0.55,
        Math.min(
          1.85,
          roadDef.cargoCapacityMult *
            distAttenuation *
            (1 - mitigatedTerrainDrag) *
            bridgeContinuityBonus
        )
      ).toFixed(3)
    );

    const existing = bestRoutes[destKey];
    if (
      !existing ||
      routeEfficiencyFactor > existing.routeEfficiencyFactor + 0.01 ||
      (Math.abs(routeEfficiencyFactor - existing.routeEfficiencyFactor) <= 0.01 &&
        (totalTrafficCost < existing.trafficCost - 0.01 ||
          (Math.abs(totalTrafficCost - existing.trafficCost) <= 0.01 &&
            totalHops < existing.hops)))
    ) {
      bestRoutes[destKey] = {
        fromKey: originKey,
        toKey: destKey,
        hops: totalHops,
        trafficCost: totalTrafficCost,
        minRoadLevel: bottleneckLvl,
        avgRoadLevel: Number(avgRoadLevel.toFixed(2)),
        hasBridge: state.hasBridge,
        traversesRoughTerrain: state.hasRoughTerrain,
        routeEfficiencyFactor,
        roadPathKeys: state.path,
      };
    }
  };

  while (queue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i].trafficCost < queue[bestIdx].trafficCost) bestIdx = i;
    }
    const cur = queue.splice(bestIdx, 1)[0];
    const curNode = traversable.get(cur.key)!;

    // Check if current traversable node itself is a target
    considerDestination(cur.key, cur, 0, 0);

    // Check adjacent non-road target hexes served by this road/bridge node
    if (curNode.isExplicitRoad || curNode.isBridge) {
      for (const step of AXIAL_STEPS) {
        const adjCoord = { q: curNode.q + step.q, r: curNode.r + step.r };
        const adjKey = hexKey(adjCoord.q, adjCoord.r);
        if (!traversable.has(adjKey) && targetKeys.has(adjKey)) {
          const exitStep = computeHexStepTrafficCost({
            worldState,
            roads,
            from: { q: curNode.q, r: curNode.r },
            to: adjCoord,
            assets,
            owner,
            allowNeutral: false,
            allowOffRoad: true,
            cityCenters,
            underConstructionKeys,
          });
          considerDestination(
            adjKey,
            cur,
            1,
            exitStep.passable ? exitStep.cost : 1
          );
        }
      }
    }

    if (cur.hops >= ROAD_CATALOG[5].commerceRangeHops) continue;

    for (const step of AXIAL_STEPS) {
      const nextCoord = { q: curNode.q + step.q, r: curNode.r + step.r };
      const nk = hexKey(nextCoord.q, nextCoord.r);
      const nextNode = traversable.get(nk);
      if (!nextNode) continue;
      if (cur.path.includes(nk)) continue;

      const nextHops = cur.hops + 1;
      const nextExplicit = cur.explicitSteps + (nextNode.isExplicitRoad || nextNode.isBridge ? 1 : 0);
      const nextHasExplicitRoad = cur.hasExplicitRoad || nextNode.isExplicitRoad;
      const nextMinLvl = nextNode.isExplicitRoad
        ? Math.min(cur.minRoadLevel, nextNode.level)
        : cur.minRoadLevel;
      const effectiveRangeLvl = nextHasExplicitRoad ? nextMinLvl : Math.min(nextMinLvl, 2);
      const clampedMin = Math.max(1, Math.min(5, effectiveRangeLvl)) as RoadLevel;
      if (nextHops > ROAD_CATALOG[clampedMin].commerceRangeHops) continue;

      const stepEdge = computeHexStepTrafficCost({
        worldState,
        roads,
        from: { q: curNode.q, r: curNode.r },
        to: nextCoord,
        assets,
        owner,
        allowNeutral: false,
        allowOffRoad: false,
        cityCenters,
        underConstructionKeys,
      });
      if (!stepEdge.passable) continue;

      const nextTrafficCost = Number((cur.trafficCost + stepEdge.cost).toFixed(3));
      const prevBest = bestNodeScore.get(nk);
      if (prevBest !== undefined && prevBest <= nextTrafficCost) continue;
      bestNodeScore.set(nk, nextTrafficCost);

      queue.push({
        key: nk,
        hops: nextHops,
        trafficCost: nextTrafficCost,
        minRoadLevel: nextMinLvl,
        levelSum: cur.levelSum + nextNode.level,
        explicitSteps: nextExplicit,
        hasExplicitRoad: nextHasExplicitRoad,
        hasBridge: cur.hasBridge || nextNode.isBridge,
        roughPenaltySum: cur.roughPenaltySum + nextNode.terrainPenaltyPct,
        hasRoughTerrain: cur.hasRoughTerrain || nextNode.terrainPenaltyPct > 0,
        path: [...cur.path, nk],
      });
    }
  }

  return bestRoutes;
}

export function canBuildOrUpgradeRoad(params: {
  worldState: HexWorldState;
  roads: RoadMap | undefined;
  q: number;
  r: number;
  cash: number;
  resources: { wood: number; stone: number; food: number; ore: number; metal: number };
  unlockedTechs: TechId[];
  assets: HexAssetEntry[];
  underConstructionKeys?: Set<string>;
  actorId?: HexOwner;
}): {
  allowed: boolean;
  targetLevel: RoadLevel | null;
  definition: RoadLevelDefinition | null;
  isUpgrade: boolean;
  reasonPt: string | null;
} {
  const {
    worldState,
    roads,
    q,
    r,
    cash,
    resources,
    unlockedTechs,
    assets,
    underConstructionKeys,
    actorId = 'player',
  } = params;

  const key = hexKey(q, r);
  const tile = worldState.hexes[key];

  if (!tile || tile.owner !== actorId) {
    return {
      allowed: false,
      targetLevel: null,
      definition: null,
      isUpgrade: false,
      reasonPt: 'Conquiste este território antes de construir estradas.',
    };
  }

  const terrainInfo = getHexTerrainAndResource(q, r, tile);
  const assetName = assets[tile.structureIndex]?.name ?? '';
  const isCompletedBridge =
    assetName === 'bridge' && !underConstructionKeys?.has(key);

  if (terrainInfo.terrainType === 'water' && !isCompletedBridge) {
    return {
      allowed: false,
      targetLevel: null,
      definition: null,
      isUpgrade: false,
      reasonPt: 'Construa uma Ponte concluída antes de estender estradas sobre a água.',
    };
  }

  const existingRoad = roads?.[key];
  const currentLevel = existingRoad?.owner === actorId ? existingRoad.level : 0;
  const targetLevel = getNextRoadLevel(currentLevel);

  if (!targetLevel) {
    return {
      allowed: false,
      targetLevel: null,
      definition: ROAD_CATALOG[5],
      isUpgrade: true,
      reasonPt: 'Esta via já atingiu o nível máximo (Via Comercial).',
    };
  }

  const def = ROAD_CATALOG[targetLevel];
  const isUpgrade = currentLevel > 0;

  if (def.requiredTech && !unlockedTechs.includes(def.requiredTech)) {
    return {
      allowed: false,
      targetLevel,
      definition: def,
      isUpgrade,
      reasonPt: `Requer pesquisa em ${TECH_BY_ID[def.requiredTech].namePt} para ${def.namePt}.`,
    };
  }

  if (cash < def.cost.gold) {
    return {
      allowed: false,
      targetLevel,
      definition: def,
      isUpgrade,
      reasonPt: `Ouro insuficiente ($${def.cost.gold}) para ${def.namePt}.`,
    };
  }
  if (resources.wood < def.cost.wood) {
    return {
      allowed: false,
      targetLevel,
      definition: def,
      isUpgrade,
      reasonPt: `Madeira insuficiente (${def.cost.wood}) para ${def.namePt}.`,
    };
  }
  if (resources.stone < def.cost.stone) {
    return {
      allowed: false,
      targetLevel,
      definition: def,
      isUpgrade,
      reasonPt: `Pedra insuficiente (${def.cost.stone}) para ${def.namePt}.`,
    };
  }
  if (resources.metal < def.cost.metal) {
    return {
      allowed: false,
      targetLevel,
      definition: def,
      isUpgrade,
      reasonPt: `Metal insuficiente (${def.cost.metal}) para ${def.namePt}.`,
    };
  }

  return {
    allowed: true,
    targetLevel,
    definition: def,
    isUpgrade,
    reasonPt: null,
  };
}

export function computeRoadConnectivity(params: {
  worldState: HexWorldState;
  roads: RoadMap | undefined;
  cityCenters: Array<{ id: string; center: AxialCoord; level: number }>;
  assets: HexAssetEntry[];
  owner?: HexOwner;
  underConstructionKeys?: Set<string>;
}): RoadConnectivitySummary {
  const {
    worldState,
    roads = {},
    cityCenters,
    assets,
    owner = 'player',
    underConstructionKeys,
  } = params;

  const cityByKey = new Map<string, { id: string; center: AxialCoord; level: number }>();
  for (const city of cityCenters) {
    const cKey = hexKey(city.center.q, city.center.r);
    if (worldState.hexes[cKey]?.owner === owner) {
      cityByKey.set(cKey, city);
    }
  }

  const traversable = new Map<
    string,
    {
      q: number;
      r: number;
      level: number;
      hasRoad: boolean;
      isBridge: boolean;
    }
  >();

  let totalRoadTiles = 0;
  let roadMaintenanceGold = 0;

  for (const tile of Object.values(worldState.hexes)) {
    if (tile.owner !== owner) continue;
    const key = hexKey(tile.q, tile.r);
    const road = roads[key];
    const hasOwnedRoad = Boolean(road && road.owner === owner);
    const assetName = assets[tile.structureIndex]?.name ?? '';
    const isCompletedBridge =
      assetName === 'bridge' && !underConstructionKeys?.has(key);
    const isCity = cityByKey.has(key);

    if (hasOwnedRoad && road) {
      totalRoadTiles += 1;
      roadMaintenanceGold += ROAD_CATALOG[road.level].maintenanceGold;
    }

    if (hasOwnedRoad || isCompletedBridge || isCity) {
      const effectiveLevel = hasOwnedRoad && road
        ? road.level
        : isCompletedBridge
          ? 2
          : isCity
            ? Math.max(2, Math.min(5, cityByKey.get(key)?.level ?? 2))
            : 1;
      traversable.set(key, {
        q: tile.q,
        r: tile.r,
        level: effectiveLevel,
        hasRoad: hasOwnedRoad,
        isBridge: isCompletedBridge,
      });
    }
  }

  // Build connected components via BFS
  const visited = new Set<string>();
  const networks: RoadNetwork[] = [];
  const tileMetricsByKey: Record<string, RoadTileConnectivity> = {};
  let networkTradeGold = 0;
  let maxConnectedRoadLevel = 0;

  // Multi-source BFS from city centers to get exact road-hop distance to nearest city
  const distToNearestCity = new Map<string, { cityId: string; dist: number }>();
  const cityDistQueue: Array<{ key: string; cityId: string; dist: number }> = [];
  for (const [cKey, city] of cityByKey.entries()) {
    distToNearestCity.set(cKey, { cityId: city.id, dist: 0 });
    cityDistQueue.push({ key: cKey, cityId: city.id, dist: 0 });
  }
  let cdHead = 0;
  while (cdHead < cityDistQueue.length) {
    const cur = cityDistQueue[cdHead++];
    const curNode = traversable.get(cur.key);
    if (!curNode) continue;
    for (const step of AXIAL_STEPS) {
      const nKey = hexKey(curNode.q + step.q, curNode.r + step.r);
      if (!traversable.has(nKey) || distToNearestCity.has(nKey)) continue;
      distToNearestCity.set(nKey, { cityId: cur.cityId, dist: cur.dist + 1 });
      cityDistQueue.push({ key: nKey, cityId: cur.cityId, dist: cur.dist + 1 });
    }
  }

  let netCounter = 0;
  for (const [startKey, startNode] of traversable.entries()) {
    if (visited.has(startKey)) continue;

    const compKeys: string[] = [];
    const compCityIds: string[] = [];
    const queue = [startKey];
    visited.add(startKey);
    let head = 0;
    let levelSum = 0;
    let roadCountInComp = 0;
    let maxLvl: RoadLevel = 1;

    while (head < queue.length) {
      const k = queue[head++];
      const node = traversable.get(k)!;
      compKeys.push(k);
      const cityHere = cityByKey.get(k);
      if (cityHere) {
        compCityIds.push(cityHere.id);
      }
      if (node.hasRoad || node.isBridge) {
        roadCountInComp += 1;
        levelSum += node.level;
        if (node.level > maxLvl) {
          maxLvl = Math.min(5, Math.max(1, node.level)) as RoadLevel;
        }
      }
      for (const step of AXIAL_STEPS) {
        const nk = hexKey(node.q + step.q, node.r + step.r);
        if (!visited.has(nk) && traversable.has(nk)) {
          visited.add(nk);
          queue.push(nk);
        }
      }
    }

    const connectedToCity = compCityIds.length > 0;
    const isRealNetwork = roadCountInComp >= 1 || compCityIds.length >= 2;
    const avgLevel =
      roadCountInComp > 0 ? Number((levelSum / roadCountInComp).toFixed(2)) : 1;

    let netId: string | null = null;
    if (isRealNetwork) {
      netCounter += 1;
      netId = `net-${netCounter}`;

      const cityPairsBonus =
        compCityIds.length >= 2
          ? Math.round((compCityIds.length - 1) * (8 + avgLevel * 3) + Math.min(8, roadCountInComp))
          : connectedToCity && roadCountInComp >= 2
            ? Math.min(6, Math.floor(roadCountInComp / 2) + (avgLevel >= 3 ? 2 : 0))
            : 0;

      const efficiencyBonusPct = connectedToCity
        ? Math.round(avgLevel * 2 + (compCityIds.length >= 2 ? 4 : 0))
        : 0;

      networkTradeGold += cityPairsBonus;
      if (connectedToCity && maxLvl > maxConnectedRoadLevel) {
        maxConnectedRoadLevel = maxLvl;
      }

      networks.push({
        id: netId,
        hexKeys: compKeys,
        connectedCityIds: compCityIds,
        avgLevel,
        maxLevel: maxLvl,
        length: roadCountInComp,
        tradeGoldBonus: cityPairsBonus,
        efficiencyBonusPct,
      });
    }

    for (const k of compKeys) {
      const node = traversable.get(k)!;
      const nearest = distToNearestCity.get(k);
      tileMetricsByKey[k] = {
        key: k,
        hasRoad: node.hasRoad,
        isBridge: node.isBridge,
        level: node.level,
        connectedToCity,
        networkId: netId,
        connectedCityIds: compCityIds,
        connectedCityCount: compCityIds.length,
        nearestCityId: nearest?.cityId ?? null,
        roadDistanceToNearestCity: nearest?.dist ?? Infinity,
      };
    }
  }

  const roadTerritoryReachBonus = maxConnectedRoadLevel >= 3 ? 1 : 0;

  return {
    networks,
    tileMetricsByKey,
    totalRoadTiles,
    roadMaintenanceGold,
    networkTradeGold,
    maxConnectedRoadLevel,
    roadTerritoryReachBonus,
  };
}

export function normalizeRoadMap(
  raw: unknown,
  worldState: HexWorldState
): RoadMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: RoadMap = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const candidate = val as Partial<RoadTile>;
    if (
      typeof candidate.q !== 'number' ||
      typeof candidate.r !== 'number' ||
      typeof candidate.level !== 'number'
    ) {
      continue;
    }
    const q = Math.round(candidate.q);
    const r = Math.round(candidate.r);
    const k = hexKey(q, r);
    const tile = worldState.hexes[k];
    if (!tile) continue;
    const level = Math.max(1, Math.min(5, Math.round(candidate.level))) as RoadLevel;
    const owner: HexOwner =
      typeof candidate.owner === 'string' && candidate.owner.trim()
        ? candidate.owner.trim()
        : tile.owner ?? 'player';
    if (tile.owner !== owner) continue;
    result[key === k ? key : k] = { q, r, level, owner };
  }
  return result;
}
