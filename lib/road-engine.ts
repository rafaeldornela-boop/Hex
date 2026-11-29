import type { HexAssetEntry } from './godot-docs';
import type { ResourceCost } from './buildings-catalog';
import { hexKey, type AxialCoord, type HexOwner, type HexWorldState } from './hex-engine';
import { TECH_BY_ID, type TechId } from './tech-engine';
import { getHexTerrainAndResource } from './terrain-engine';

export type RoadLevel = 1 | 2 | 3 | 4 | 5;

export interface RoadVisualSpec {
  widthScale: number;
  reliefScaleY: number;
  curbColorHex: string;
  hasCurb: boolean;
  hasMilestones: boolean;
  hasLanterns: boolean;
  hasGoldInlay: boolean;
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
    colorHex: '#c49a6c',
    visual: {
      widthScale: 0.78,
      reliefScaleY: 0.9,
      curbColorHex: '#7c5d3b',
      hasCurb: false,
      hasMilestones: false,
      hasLanterns: false,
      hasGoldInlay: false,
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
    colorHex: '#a17449',
    visual: {
      widthScale: 0.92,
      reliefScaleY: 1.05,
      curbColorHex: '#634628',
      hasCurb: false,
      hasMilestones: false,
      hasLanterns: false,
      hasGoldInlay: false,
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
    colorHex: '#94a3b8',
    visual: {
      widthScale: 1.0,
      reliefScaleY: 1.25,
      curbColorHex: '#475569',
      hasCurb: true,
      hasMilestones: true,
      hasLanterns: false,
      hasGoldInlay: false,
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
    colorHex: '#d5dde7',
    visual: {
      widthScale: 1.08,
      reliefScaleY: 1.45,
      curbColorHex: '#64748b',
      hasCurb: true,
      hasMilestones: true,
      hasLanterns: true,
      hasGoldInlay: false,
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
    colorHex: '#efe2bc',
    visual: {
      widthScale: 1.14,
      reliefScaleY: 1.65,
      curbColorHex: '#334155',
      hasCurb: true,
      hasMilestones: true,
      hasLanterns: true,
      hasGoldInlay: true,
    },
  },
};

export function getRoadDefinition(level: RoadLevel): RoadLevelDefinition {
  return ROAD_CATALOG[level];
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

export interface RoadCommerceRoute {
  fromKey: string;
  toKey: string;
  hops: number;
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
    const state: SearchState = {
      key: entry.key,
      hops: initHops,
      minRoadLevel: initMinLvl,
      levelSum: node.level,
      explicitSteps: initExplicit,
      hasExplicitRoad: initHasExplicitRoad,
      hasBridge: node.isBridge,
      roughPenaltySum: node.terrainPenaltyPct,
      hasRoughTerrain: initRough,
      path: [entry.key],
    };
    const effectiveInitLvl = initHasExplicitRoad ? initMinLvl : Math.min(initMinLvl, 2);
    const score = initHops * 10 - effectiveInitLvl * 0.5;
    bestNodeScore.set(entry.key, score);
    queue.push(state);
  }

  const bestRoutes: Record<string, RoadCommerceRoute> = {};

  const considerDestination = (destKey: string, state: SearchState, extraExitHop: number) => {
    if (destKey === originKey || !targetKeys.has(destKey)) return;
    if (state.explicitSteps <= 0) return;

    const totalHops = Math.max(1, state.hops + extraExitHop);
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
        totalHops < existing.hops)
    ) {
      bestRoutes[destKey] = {
        fromKey: originKey,
        toKey: destKey,
        hops: totalHops,
        minRoadLevel: bottleneckLvl,
        avgRoadLevel: Number(avgRoadLevel.toFixed(2)),
        hasBridge: state.hasBridge,
        traversesRoughTerrain: state.hasRoughTerrain,
        routeEfficiencyFactor,
        roadPathKeys: state.path,
      };
    }
  };

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curNode = traversable.get(cur.key)!;

    // Check if current traversable node itself is a target
    considerDestination(cur.key, cur, 0);

    // Check adjacent non-road target hexes served by this road/bridge node
    if (curNode.isExplicitRoad || curNode.isBridge) {
      for (const step of AXIAL_STEPS) {
        const adjKey = hexKey(curNode.q + step.q, curNode.r + step.r);
        if (!traversable.has(adjKey) && targetKeys.has(adjKey)) {
          considerDestination(adjKey, cur, 1);
        }
      }
    }

    if (cur.hops >= ROAD_CATALOG[5].commerceRangeHops) continue;

    for (const step of AXIAL_STEPS) {
      const nk = hexKey(curNode.q + step.q, curNode.r + step.r);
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

      const nextScore = nextHops * 10 - clampedMin * 0.5;
      const prevBest = bestNodeScore.get(nk);
      if (prevBest !== undefined && prevBest <= nextScore) continue;
      bestNodeScore.set(nk, nextScore);

      queue.push({
        key: nk,
        hops: nextHops,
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
