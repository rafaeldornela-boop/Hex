import type { SeasonId } from './calendar-engine';
import type { CityEntity } from './city-engine';
import type { BuildingOperationStatus } from './economy-engine';
import type { HexAssetEntry } from './godot-docs';
import {
  HEX_WORLD_SCALE,
  axialToWorld,
  hexKey,
  type HexWorldState,
  type PlacedHex,
} from './hex-engine';
import { isRiverPieceName } from './river-pieces';
import type { RoadMap } from './road-engine';
import { getHexTerrainAndResource, resolveTownhallTerrainComposition } from './terrain-engine';
import { AXIAL_DIRECTIONS } from './territory-engine';

export type ConstructionVisualStage =
  | 'foundation' // 0–25%
  | 'framing'    // 25–60%
  | 'finishing'  // 60–90%
  | 'complete';  // 90–100%

export interface ConstructionProgressInput {
  key: string;
  q: number;
  r: number;
  assetName: string;
  turnsRemaining: number;
  totalTurns: number;
  kind: 'build' | 'upgrade' | 'module';
}

export interface ConstructionVisualState {
  key: string;
  progress: number; // 0..1
  stage: ConstructionVisualStage;
  stageIndex: 0 | 1 | 2 | 3;
  kind: 'build' | 'upgrade' | 'module';
  /** Vertical reveal ratio applied above the hex terrain base slab (0.18..1.0) */
  revealRatio: number;
  showFoundationPad: boolean;
  showScaffolding: boolean;
  showRoofTrusses: boolean;
  workerCount: number;
}

export interface BuildingOperationVisualInput {
  status: BuildingOperationStatus;
  effectiveEfficiencyPct?: number;
  workersAssigned?: number;
  workersRequired?: number;
}

export type ProductiveMechanismKind =
  | 'windmill'
  | 'watermill'
  | 'sawmill'
  | 'smelter'
  | 'mine'
  | 'farm'
  | 'pasture'
  | 'port'
  | 'dock'
  | 'market'
  | 'wizard'
  | 'none';

export interface BuildingActivityState {
  key: string;
  assetName: string;
  mechanism: ProductiveMechanismKind;
  isActive: boolean;
  /** Normalized speed / vigor factor: 0 (stopped), ~0.55 (partial), 0.85..1.15 (operating) */
  activityFactor: number;
  status: BuildingOperationStatus;
}

export type WorkerVisualRole =
  | 'builder'
  | 'farmer'
  | 'miner'
  | 'lumberjack'
  | 'smith'
  | 'miller'
  | 'porter'
  | 'shepherd';

export interface WorkerLoopAnchor {
  id: string;
  tileKey: string;
  role: WorkerVisualRole;
  /** Center anchor for distance prioritization */
  x: number;
  z: number;
  baseY: number;
  /** Waypoints in world XZ space defining a closed or shuttle loop */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  cx: number;
  cz: number;
  speed: number;
  phase: number;
  tunicColorHex: number;
  accentColorHex: number;
  carriesLoad: boolean;
  workAction: 'hammer' | 'harvest' | 'mine' | 'carry' | 'tend';
}

export type UrbanAgentKind = 'citizen' | 'merchant';

export interface UrbanWalkerAnchor {
  id: string;
  kind: UrbanAgentKind;
  x: number;
  z: number;
  baseY: number;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  speed: number;
  phase: number;
  cloakColorHex: number;
  packColorHex: number;
}

export interface CartRouteAnchor {
  id: string;
  x: number;
  z: number;
  baseY: number;
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  speed: number;
  phase: number;
  cargoColorHex: number;
  isCoveredMerchant: boolean;
}

export interface HarborBoatAnchor {
  id: string;
  tileKey: string;
  x: number;
  z: number;
  dockX: number;
  dockZ: number;
  seaX: number;
  seaZ: number;
  waterY: number;
  phase: number;
  speed: number;
  hullColorHex: number;
  sailColorHex: number;
  isMerchantCog: boolean;
  canSailLoop: boolean;
}

export interface WorkDustAnchor {
  id: string;
  tileKey: string;
  kind: 'mine_dust' | 'sawdust' | 'water_spray' | 'forge_spark' | 'harvest_chaff' | 'build_dust';
  x: number;
  y: number;
  z: number;
  phase: number;
  colorHex: number;
  intensity: number;
}

export interface LivingWorldPlan {
  constructionsByKey: Map<string, ConstructionVisualState>;
  activitiesByKey: Map<string, BuildingActivityState>;
  workers: WorkerLoopAnchor[];
  citizens: UrbanWalkerAnchor[];
  carts: CartRouteAnchor[];
  boats: HarborBoatAnchor[];
  workDust: WorkDustAnchor[];
}

export type LivingLodTier = 'full' | 'throttled' | 'culled';

export interface AgentPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  bobY: number;
  actionSwing: number;
  isWorkingPause: boolean;
}

export interface BoatPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  sailScale: number;
}

const TILE_SURFACE_Y_WORLD = 0.2 * HEX_WORLD_SCALE;

function deterministicHash(seedStr: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function tileSurfaceYWorld(tile: PlacedHex, assets: readonly HexAssetEntry[]): number {
  const assetName = assets[tile.structureIndex]?.name ?? '';
  if (assetName === 'building-townhall') {
    return (
      resolveTownhallTerrainComposition(tile, assets as HexAssetEntry[]).terraceTopYLocal *
      HEX_WORLD_SCALE
    );
  }
  return TILE_SURFACE_Y_WORLD;
}

/**
 * Maps existing game construction progress (turnsRemaining / totalTurns) into
 * the 4 visual stages specified by Living World 1.0:
 *  - 0–25%: foundation
 *  - 25–60%: framing
 *  - 60–90%: finishing
 *  - 90–100%: complete
 */
export function computeConstructionVisualState(
  input: ConstructionProgressInput
): ConstructionVisualState {
  const safeTotal = Math.max(1, input.totalTurns);
  const safeRemaining = Math.max(0, Math.min(safeTotal, input.turnsRemaining));
  const rawProgress = (safeTotal - safeRemaining) / safeTotal;
  const progress = Math.max(0, Math.min(1, rawProgress));

  let stage: ConstructionVisualStage;
  let stageIndex: 0 | 1 | 2 | 3;
  let revealRatio: number;
  let showFoundationPad = false;
  let showScaffolding = false;
  let showRoofTrusses = false;
  let workerCount = 0;

  if (progress >= 0.9 || safeRemaining === 0) {
    stage = 'complete';
    stageIndex = 3;
    revealRatio = 1.0;
    workerCount = 0;
  } else if (progress >= 0.6) {
    stage = 'finishing';
    stageIndex = 2;
    revealRatio = 0.86;
    showFoundationPad = true;
    showScaffolding = true;
    showRoofTrusses = true;
    workerCount = 2;
  } else if (progress >= 0.25) {
    stage = 'framing';
    stageIndex = 1;
    revealRatio = 0.56;
    showFoundationPad = true;
    showScaffolding = true;
    showRoofTrusses = false;
    workerCount = 2;
  } else {
    stage = 'foundation';
    stageIndex = 0;
    revealRatio = 0.22;
    showFoundationPad = true;
    showScaffolding = false;
    showRoofTrusses = false;
    workerCount = 2;
  }

  // Upgrades and modules keep the base building intact while showing active site work around it
  if (input.kind !== 'build' && stage !== 'complete') {
    revealRatio = 1.0;
    showFoundationPad = false;
    showScaffolding = true;
    showRoofTrusses = stage === 'finishing';
    workerCount = 1;
  }

  return {
    key: input.key,
    progress,
    stage,
    stageIndex,
    kind: input.kind,
    revealRatio,
    showFoundationPad,
    showScaffolding,
    showRoofTrusses,
    workerCount,
  };
}

export function classifyProductiveMechanism(assetName: string): ProductiveMechanismKind {
  switch (assetName) {
    case 'building-mill':
      return 'windmill';
    case 'building-watermill':
      return 'watermill';
    case 'dirt-lumber':
      return 'sawmill';
    case 'building-smelter':
      return 'smelter';
    case 'building-mine':
      return 'mine';
    case 'building-farm':
      return 'farm';
    case 'building-sheep':
      return 'pasture';
    case 'building-port':
      return 'port';
    case 'building-dock':
      return 'dock';
    case 'building-market':
      return 'market';
    case 'building-wizard-tower':
      return 'wizard';
    default:
      return 'none';
  }
}

/**
 * Resolves visual animation vigor directly from existing economy operation state.
 * Does NOT invent any separate economic simulation.
 */
export function resolveBuildingActivityState(params: {
  key: string;
  assetName: string;
  isUnderConstruction: boolean;
  owner: string;
  operationReport?: BuildingOperationVisualInput | null;
}): BuildingActivityState {
  const { key, assetName, isUnderConstruction, owner, operationReport } = params;
  const mechanism = classifyProductiveMechanism(assetName);

  if (isUnderConstruction) {
    return {
      key,
      assetName,
      mechanism,
      isActive: false,
      activityFactor: 0,
      status: 'under_construction',
    };
  }

  if (operationReport) {
    if (operationReport.status === 'under_construction') {
      return {
        key,
        assetName,
        mechanism,
        isActive: false,
        activityFactor: 0,
        status: 'under_construction',
      };
    }
    if (operationReport.status === 'idle') {
      return {
        key,
        assetName,
        mechanism,
        isActive: false,
        activityFactor: 0,
        status: 'idle',
      };
    }
    const eff =
      typeof operationReport.effectiveEfficiencyPct === 'number' &&
      Number.isFinite(operationReport.effectiveEfficiencyPct)
        ? operationReport.effectiveEfficiencyPct / 100
        : operationReport.status === 'partial'
          ? 0.55
          : 1.0;
    const clamped =
      operationReport.status === 'partial'
        ? Math.max(0.4, Math.min(0.75, eff))
        : Math.max(0.72, Math.min(1.2, eff));
    return {
      key,
      assetName,
      mechanism,
      isActive: clamped > 0.05,
      activityFactor: clamped,
      status: operationReport.status,
    };
  }

  // Non-player completed settlements stay gently alive without needing player economy reports
  const defaultFactor = owner === 'player' ? 0.9 : 0.72;
  return {
    key,
    assetName,
    mechanism,
    isActive: mechanism !== 'none',
    activityFactor: mechanism !== 'none' ? defaultFactor : 0,
    status: 'operating',
  };
}

/**
 * Distance-based LOD + culling check for Living World entities.
 */
export function resolveLivingLodTier(
  distSq: number,
  nearDistance: number,
  cullDistance: number
): LivingLodTier {
  const cullSq = cullDistance * cullDistance;
  if (distSq > cullSq) return 'culled';
  const nearSq = nearDistance * nearDistance;
  if (distSq <= nearSq) return 'full';
  return 'throttled';
}

export function shouldUpdateThrottledEntity(
  frameCount: number,
  entityIndex: number,
  lod: LivingLodTier
): boolean {
  if (lod === 'culled') return false;
  if (lod === 'full') return true;
  return (frameCount + entityIndex) % 3 === 0;
}

const WORKER_PALETTE: Record<WorkerVisualRole, { tunic: number; accent: number }> = {
  builder: { tunic: 0xc28538, accent: 0x78350f },
  farmer: { tunic: 0x6b8e4e, accent: 0xe6c87a },
  miner: { tunic: 0x57534e, accent: 0x94a3b8 },
  lumberjack: { tunic: 0x7c4a2d, accent: 0xa16207 },
  smith: { tunic: 0x7f1d1d, accent: 0xf97316 },
  miller: { tunic: 0xd6d3c9, accent: 0x92400e },
  porter: { tunic: 0x9a5b32, accent: 0xd97706 },
  shepherd: { tunic: 0x4d7c5b, accent: 0xf5f5f4 },
};

const CITIZEN_CLOAKS = [0x3b6e8c, 0x7c5338, 0x4b7454, 0x8b4a52, 0x6b6080, 0x9e7442];
const MERCHANT_PACKS = [0xd97706, 0xb45309, 0xca8a04, 0x92400e];

function rotateLocalXZ(
  ox: number,
  oz: number,
  cosR: number,
  sinR: number
): { dx: number; dz: number } {
  return {
    dx: (ox * cosR + oz * sinR) * HEX_WORLD_SCALE,
    dz: (-ox * sinR + oz * cosR) * HEX_WORLD_SCALE,
  };
}

function isOpenWaterAsset(assetName: string): boolean {
  return (
    assetName === 'water' ||
    assetName === 'water-island' ||
    assetName === 'water-rocks'
  );
}

const URBAN_HUB_ASSETS = new Set([
  'building-townhall',
  'building-castle',
  'building-village',
  'building-house',
  'unit-mansion',
  'building-market',
  'building-port',
  'building-dock',
  'building-wizard-tower',
  'building-archery',
]);

const CARGO_SOURCE_ASSETS = new Set([
  'building-farm',
  'building-mill',
  'building-watermill',
  'dirt-lumber',
  'building-mine',
  'building-smelter',
  'building-sheep',
  'building-market',
  'building-port',
  'building-townhall',
  'building-village',
  'building-castle',
]);

/**
 * Deterministically derives all Living World 1.0 anchors (construction sites,
 * active mechanisms, workers, urban walkers, road carts, harbor boats, work effects)
 * purely from existing game state.
 */
export function buildLivingWorldPlan(params: {
  worldState: HexWorldState;
  assets: readonly HexAssetEntry[];
  constructions: readonly ConstructionProgressInput[];
  operationsByKey?: Readonly<Record<string, BuildingOperationVisualInput>>;
  roads?: RoadMap;
  cities?: readonly CityEntity[];
  season?: SeasonId;
}): LivingWorldPlan {
  const {
    worldState,
    assets,
    constructions,
    operationsByKey = {},
    roads = {},
    cities = [],
    season = 'spring',
  } = params;

  const constructionsByKey = new Map<string, ConstructionVisualState>();
  const underBuildKeys = new Set<string>();
  for (const c of constructions) {
    const cv = computeConstructionVisualState(c);
    constructionsByKey.set(c.key, cv);
    if (c.kind === 'build' && cv.stage !== 'complete') {
      underBuildKeys.add(c.key);
    }
  }

  const activitiesByKey = new Map<string, BuildingActivityState>();
  const workers: WorkerLoopAnchor[] = [];
  const citizens: UrbanWalkerAnchor[] = [];
  const carts: CartRouteAnchor[] = [];
  const boats: HarborBoatAnchor[] = [];
  const workDust: WorkDustAnchor[] = [];

  const urbanKeys: string[] = [];
  const roadAndHubKeys = new Set<string>();
  const cityCenterKeys = new Set(cities.map((c) => hexKey(c.center.q, c.center.r)));

  // Index explicit roads & completed bridges
  for (const [key, rTile] of Object.entries(roads)) {
    const tile = worldState.hexes[key];
    if (tile && tile.owner === rTile.owner) {
      roadAndHubKeys.add(key);
    }
  }

  for (const [key, tile] of Object.entries(worldState.hexes)) {
    const assetName = assets[tile.structureIndex]?.name ?? '';
    if (!assetName) continue;

    const owner = tile.owner ?? 'neutral';
    const isUnderBuild = underBuildKeys.has(key);
    const constructionState = constructionsByKey.get(key) ?? null;
    const opReport = owner === 'player' ? operationsByKey[key] ?? null : null;

    const activity = resolveBuildingActivityState({
      key,
      assetName,
      isUnderConstruction: isUnderBuild,
      owner,
      operationReport: opReport,
    });
    if (activity.mechanism !== 'none') {
      activitiesByKey.set(key, activity);
    }

    const pos = axialToWorld(tile.q, tile.r);
    const surfaceY = tileSurfaceYWorld(tile, assets);
    const rotRad = (tile.orientation * Math.PI) / 180;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const h = deterministicHash(key);

    if (
      !isUnderBuild &&
      (assetName === 'bridge' ||
        URBAN_HUB_ASSETS.has(assetName) ||
        CARGO_SOURCE_ASSETS.has(assetName))
    ) {
      roadAndHubKeys.add(key);
    }
    if (!isUnderBuild && (URBAN_HUB_ASSETS.has(assetName) || cityCenterKeys.has(key))) {
      urbanKeys.push(key);
    }

    // 1. Construction / upgrade / module workers + light construction dust
    if (constructionState && constructionState.stage !== 'complete') {
      const count = constructionState.workerCount;
      const palette = WORKER_PALETTE.builder;
      for (let wi = 0; wi < count; wi++) {
        const sign = wi === 0 ? 1 : -1;
        const pA = rotateLocalXZ(0.24 * sign, 0.24, cosR, sinR);
        const pB = rotateLocalXZ(0.26 * sign, -0.18, cosR, sinR);
        const pC = rotateLocalXZ(-0.18 * sign, 0.26, cosR, sinR);
        workers.push({
          id: `build:${key}:${wi}`,
          tileKey: key,
          role: 'builder',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.22 + wi * 0.04,
          phase: h * 6.28 + wi * 3.14,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: wi === 1,
          workAction: 'hammer',
        });
      }
      workDust.push({
        id: `dust:build:${key}`,
        tileKey: key,
        kind: 'build_dust',
        x: pos.x,
        y: surfaceY + 0.08 * HEX_WORLD_SCALE,
        z: pos.z,
        phase: h * 6.28,
        colorHex: 0xd6c7b2,
        intensity: 0.75,
      });
      continue;
    }

    // 2. Productive building workers & micro-activity effects
    if (activity.isActive) {
      const f = activity.activityFactor;
      if (activity.mechanism === 'farm') {
        const farmerCount = season === 'winter' ? 1 : f >= 0.7 ? 2 : 1;
        const palette = WORKER_PALETTE.farmer;
        for (let fi = 0; fi < farmerCount; fi++) {
          const rowZ = fi === 0 ? -0.14 : 0.14;
          const pA = rotateLocalXZ(-0.1, rowZ, cosR, sinR);
          const pB = rotateLocalXZ(0.22, rowZ, cosR, sinR);
          const pC = rotateLocalXZ(0.18, rowZ + (fi === 0 ? 0.12 : -0.12), cosR, sinR);
          workers.push({
            id: `farm:${key}:${fi}`,
            tileKey: key,
            role: 'farmer',
            x: pos.x,
            z: pos.z,
            baseY: surfaceY,
            ax: pos.x + pA.dx,
            az: pos.z + pA.dz,
            bx: pos.x + pB.dx,
            bz: pos.z + pB.dz,
            cx: pos.x + pC.dx,
            cz: pos.z + pC.dz,
            speed: (season === 'autumn' ? 0.2 : 0.15) * Math.max(0.65, f),
            phase: h * 6.28 + fi * 2.7,
            tunicColorHex: palette.tunic,
            accentColorHex: palette.accent,
            carriesLoad: season === 'autumn',
            workAction: 'harvest',
          });
        }
        if (season === 'autumn' || season === 'summer') {
          workDust.push({
            id: `dust:farm:${key}`,
            tileKey: key,
            kind: 'harvest_chaff',
            x: pos.x,
            y: surfaceY + 0.09 * HEX_WORLD_SCALE,
            z: pos.z,
            phase: h * 6.28,
            colorHex: season === 'autumn' ? 0xeab308 : 0xd9f99d,
            intensity: season === 'autumn' ? 0.85 * f : 0.45 * f,
          });
        }
      } else if (activity.mechanism === 'pasture') {
        const palette = WORKER_PALETTE.shepherd;
        const pA = rotateLocalXZ(-0.18, 0.18, cosR, sinR);
        const pB = rotateLocalXZ(0.2, 0.14, cosR, sinR);
        const pC = rotateLocalXZ(0.14, -0.16, cosR, sinR);
        workers.push({
          id: `shepherd:${key}`,
          tileKey: key,
          role: 'shepherd',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.12 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: false,
          workAction: 'tend',
        });
      } else if (activity.mechanism === 'mine') {
        const palette = WORKER_PALETTE.miner;
        const minerCount = f >= 0.7 ? 2 : 1;
        for (let mi = 0; mi < minerCount; mi++) {
          const pA = rotateLocalXZ(-0.14 + mi * 0.12, 0.22, cosR, sinR);
          const pB = rotateLocalXZ(0.06, 0.08, cosR, sinR);
          const pC = rotateLocalXZ(0.22, 0.2, cosR, sinR);
          workers.push({
            id: `mine:${key}:${mi}`,
            tileKey: key,
            role: 'miner',
            x: pos.x,
            z: pos.z,
            baseY: surfaceY,
            ax: pos.x + pA.dx,
            az: pos.z + pA.dz,
            bx: pos.x + pB.dx,
            bz: pos.z + pB.dz,
            cx: pos.x + pC.dx,
            cz: pos.z + pC.dz,
            speed: 0.19 * Math.max(0.65, f),
            phase: h * 6.28 + mi * 3.0,
            tunicColorHex: palette.tunic,
            accentColorHex: palette.accent,
            carriesLoad: mi === 1,
            workAction: 'mine',
          });
        }
        const dustOff = rotateLocalXZ(0.05, 0.14, cosR, sinR);
        workDust.push({
          id: `dust:mine:${key}`,
          tileKey: key,
          kind: 'mine_dust',
          x: pos.x + dustOff.dx,
          y: surfaceY + 0.11 * HEX_WORLD_SCALE,
          z: pos.z + dustOff.dz,
          phase: h * 6.28,
          colorHex: 0xa8a29e,
          intensity: 0.8 * f,
        });
      } else if (activity.mechanism === 'sawmill') {
        const palette = WORKER_PALETTE.lumberjack;
        const pA = rotateLocalXZ(-0.2, 0.18, cosR, sinR);
        const pB = rotateLocalXZ(0.12, 0.12, cosR, sinR);
        const pC = rotateLocalXZ(0.22, -0.14, cosR, sinR);
        workers.push({
          id: `lumber:${key}:0`,
          tileKey: key,
          role: 'lumberjack',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.17 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: true,
          workAction: 'hammer',
        });
        const dustOff = rotateLocalXZ(0.08, 0.08, cosR, sinR);
        workDust.push({
          id: `dust:saw:${key}`,
          tileKey: key,
          kind: 'sawdust',
          x: pos.x + dustOff.dx,
          y: surfaceY + 0.09 * HEX_WORLD_SCALE,
          z: pos.z + dustOff.dz,
          phase: h * 6.28,
          colorHex: 0xd6b07c,
          intensity: 0.72 * f,
        });
      } else if (activity.mechanism === 'smelter') {
        const palette = WORKER_PALETTE.smith;
        const pA = rotateLocalXZ(-0.18, 0.2, cosR, sinR);
        const pB = rotateLocalXZ(0.02, 0.18, cosR, sinR);
        const pC = rotateLocalXZ(0.2, 0.14, cosR, sinR);
        workers.push({
          id: `smith:${key}`,
          tileKey: key,
          role: 'smith',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.18 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: false,
          workAction: 'hammer',
        });
        const sparkOff = rotateLocalXZ(0.06, -0.04, cosR, sinR);
        workDust.push({
          id: `dust:forge:${key}`,
          tileKey: key,
          kind: 'forge_spark',
          x: pos.x + sparkOff.dx,
          y: surfaceY + 0.34 * HEX_WORLD_SCALE,
          z: pos.z + sparkOff.dz,
          phase: h * 6.28,
          colorHex: 0xfb923c,
          intensity: 0.9 * f,
        });
      } else if (activity.mechanism === 'windmill' || activity.mechanism === 'watermill') {
        const palette = WORKER_PALETTE.miller;
        const pA = rotateLocalXZ(0.18, 0.22, cosR, sinR);
        const pB = rotateLocalXZ(-0.08, 0.24, cosR, sinR);
        const pC = rotateLocalXZ(0.24, 0.04, cosR, sinR);
        workers.push({
          id: `miller:${key}`,
          tileKey: key,
          role: 'miller',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.16 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: true,
          workAction: 'carry',
        });
        if (activity.mechanism === 'watermill') {
          const sprayOff = rotateLocalXZ(0.12, 0.0, cosR, sinR);
          workDust.push({
            id: `dust:wm:${key}`,
            tileKey: key,
            kind: 'water_spray',
            x: pos.x + sprayOff.dx,
            y: surfaceY + 0.04 * HEX_WORLD_SCALE,
            z: pos.z + sprayOff.dz,
            phase: h * 6.28,
            colorHex: 0xe0f2fe,
            intensity: 0.85 * f,
          });
        }
      } else if (activity.mechanism === 'port' || activity.mechanism === 'dock') {
        const palette = WORKER_PALETTE.porter;
        const pA = rotateLocalXZ(-0.18, 0.2, cosR, sinR);
        const pB = rotateLocalXZ(0.2, 0.2, cosR, sinR);
        const pC = rotateLocalXZ(0.16, 0.04, cosR, sinR);
        workers.push({
          id: `porter:${key}`,
          tileKey: key,
          role: 'porter',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.17 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: true,
          workAction: 'carry',
        });

        // Harbor boats: find adjacent open water neighbor for coastal arrival/departure loop
        let seaTarget: { x: number; z: number } | null = null;
        for (const dir of AXIAL_DIRECTIONS) {
          const nq = tile.q + dir.q;
          const nr = tile.r + dir.r;
          const nTile = worldState.hexes[hexKey(nq, nr)];
          if (!nTile) continue;
          const nAsset = assets[nTile.structureIndex]?.name ?? '';
          const nTerrain = getHexTerrainAndResource(nq, nr, nTile).terrainType;
          if (isOpenWaterAsset(nAsset) || (nTerrain === 'water' && !isRiverPieceName(nAsset))) {
            seaTarget = axialToWorld(nq, nr);
            break;
          }
        }

        const isPort = activity.mechanism === 'port';
        const dockOffset = rotateLocalXZ(isPort ? -0.26 : 0.22, isPort ? 0.3 : 0.26, cosR, sinR);
        const dockX = pos.x + dockOffset.dx;
        const dockZ = pos.z + dockOffset.dz;
        const seaX = seaTarget ? seaTarget.x : dockX + dockOffset.dx * 1.1;
        const seaZ = seaTarget ? seaTarget.z : dockZ + dockOffset.dz * 1.1;

        boats.push({
          id: `boat:${key}:0`,
          tileKey: key,
          x: (dockX + seaX) * 0.5,
          z: (dockZ + seaZ) * 0.5,
          dockX,
          dockZ,
          seaX,
          seaZ,
          waterY: 0.145 * HEX_WORLD_SCALE,
          phase: h * 6.28,
          speed: isPort ? 0.065 : 0.085,
          hullColorHex: isPort ? 0x6b4423 : 0x8a5a36,
          sailColorHex: isPort ? 0xf8f0dc : 0xe7dfd1,
          isMerchantCog: isPort,
          canSailLoop: Boolean(seaTarget),
        });

        // Ports get a second moored fishing/tender skiff gently bobbing at the quay
        if (isPort) {
          const moorOff = rotateLocalXZ(0.28, 0.28, cosR, sinR);
          boats.push({
            id: `boat:${key}:1`,
            tileKey: key,
            x: pos.x + moorOff.dx,
            z: pos.z + moorOff.dz,
            dockX: pos.x + moorOff.dx,
            dockZ: pos.z + moorOff.dz,
            seaX: pos.x + moorOff.dx,
            seaZ: pos.z + moorOff.dz,
            waterY: 0.145 * HEX_WORLD_SCALE,
            phase: h * 6.28 + 2.1,
            speed: 0.05,
            hullColorHex: 0x7c4f2b,
            sailColorHex: 0xf1e5cc,
            isMerchantCog: false,
            canSailLoop: false,
          });
        }
      } else if (activity.mechanism === 'market') {
        const palette = WORKER_PALETTE.porter;
        const pA = rotateLocalXZ(-0.22, 0.18, cosR, sinR);
        const pB = rotateLocalXZ(0.22, 0.16, cosR, sinR);
        const pC = rotateLocalXZ(0.0, 0.28, cosR, sinR);
        workers.push({
          id: `market:${key}`,
          tileKey: key,
          role: 'porter',
          x: pos.x,
          z: pos.z,
          baseY: surfaceY,
          ax: pos.x + pA.dx,
          az: pos.z + pA.dz,
          bx: pos.x + pB.dx,
          bz: pos.z + pB.dz,
          cx: pos.x + pC.dx,
          cz: pos.z + pC.dz,
          speed: 0.18 * Math.max(0.65, f),
          phase: h * 6.28,
          tunicColorHex: palette.tunic,
          accentColorHex: palette.accent,
          carriesLoad: true,
          workAction: 'carry',
        });
      }
    }
  }

  // 3. Urban life: citizens & merchants walking between adjacent urban/road tiles
  const seenCitizenEdges = new Set<string>();
  for (const key of urbanKeys) {
    const tile = worldState.hexes[key];
    if (!tile) continue;
    const fromPos = axialToWorld(tile.q, tile.r);
    const fromY = tileSurfaceYWorld(tile, assets);
    let spawnedForHub = 0;

    for (const dir of AXIAL_DIRECTIONS) {
      if (spawnedForHub >= 2) break;
      const nKey = hexKey(tile.q + dir.q, tile.r + dir.r);
      if (!roadAndHubKeys.has(nKey)) continue;
      const nTile = worldState.hexes[nKey];
      if (!nTile || nTile.owner !== tile.owner) continue;

      const edgeKey = key < nKey ? `${key}|${nKey}` : `${nKey}|${key}`;
      if (seenCitizenEdges.has(edgeKey)) continue;
      seenCitizenEdges.add(edgeKey);

      const toPos = axialToWorld(nTile.q, nTile.r);
      const h = deterministicHash(edgeKey);
      const isMerchant =
        HEX_ASSETS_NAME(tile, assets) === 'building-market' ||
        HEX_ASSETS_NAME(nTile, assets) === 'building-market' ||
        HEX_ASSETS_NAME(tile, assets) === 'building-port' ||
        h > 0.72;

      // Slight lateral lane offset so walkers stay neatly on the roadside
      const dx = toPos.x - fromPos.x;
      const dz = toPos.z - fromPos.z;
      const len = Math.hypot(dx, dz) || 1;
      const laneOff = ((h > 0.5 ? 1 : -1) * 0.08) * HEX_WORLD_SCALE;
      const perpX = (-dz / len) * laneOff;
      const perpZ = (dx / len) * laneOff;

      citizens.push({
        id: `cit:${edgeKey}`,
        kind: isMerchant ? 'merchant' : 'citizen',
        x: (fromPos.x + toPos.x) * 0.5,
        z: (fromPos.z + toPos.z) * 0.5,
        baseY: Math.min(fromY, tileSurfaceYWorld(nTile, assets)),
        fromX: fromPos.x + perpX,
        fromZ: fromPos.z + perpZ,
        toX: toPos.x + perpX,
        toZ: toPos.z + perpZ,
        speed: isMerchant ? 0.14 : 0.17 + (h % 0.05),
        phase: h * 6.28,
        cloakColorHex: CITIZEN_CLOAKS[Math.floor(h * CITIZEN_CLOAKS.length) % CITIZEN_CLOAKS.length]!,
        packColorHex: MERCHANT_PACKS[Math.floor(h * 17) % MERCHANT_PACKS.length]!,
      });
      spawnedForHub++;
    }
  }

  // 4. Trade & supply carts rolling along connected road / hub links
  const seenCartEdges = new Set<string>();
  for (const key of roadAndHubKeys) {
    const tile = worldState.hexes[key];
    if (!tile) continue;
    const isExplicitRoad = Boolean(roads[key]);
    const assetName = assets[tile.structureIndex]?.name ?? '';
    const isMajorHub =
      assetName === 'building-market' ||
      assetName === 'building-port' ||
      assetName === 'building-townhall' ||
      assetName === 'building-castle' ||
      assetName === 'building-village' ||
      assetName === 'building-mill' ||
      assetName === 'building-farm' ||
      assetName === 'building-mine' ||
      assetName === 'building-smelter';

    if (!isExplicitRoad && !isMajorHub) continue;

    for (const dir of AXIAL_DIRECTIONS) {
      const nKey = hexKey(tile.q + dir.q, tile.r + dir.r);
      if (!roadAndHubKeys.has(nKey)) continue;
      const nTile = worldState.hexes[nKey];
      if (!nTile || nTile.owner !== tile.owner) continue;

      const edgeKey = key < nKey ? `${key}|${nKey}` : `${nKey}|${key}`;
      if (seenCartEdges.has(edgeKey)) continue;

      const nIsRoad = Boolean(roads[nKey]);
      const nAsset = assets[nTile.structureIndex]?.name ?? '';
      // Prefer road edges or direct market/port/townhall trade links
      const validCartEdge =
        isExplicitRoad ||
        nIsRoad ||
        assetName === 'building-market' ||
        nAsset === 'building-market' ||
        assetName === 'building-townhall' ||
        nAsset === 'building-townhall';
      if (!validCartEdge) continue;

      seenCartEdges.add(edgeKey);
      const fromPos = axialToWorld(tile.q, tile.r);
      const toPos = axialToWorld(nTile.q, nTile.r);
      const h = deterministicHash(`cart:${edgeKey}`);
      const isCoveredMerchant =
        assetName === 'building-market' ||
        nAsset === 'building-market' ||
        assetName === 'building-port' ||
        nAsset === 'building-port' ||
        h > 0.55;

      const cargoColorHex =
        assetName === 'building-mine' || nAsset === 'building-mine'
          ? 0x78716c
          : assetName === 'dirt-lumber' || nAsset === 'dirt-lumber'
            ? 0x8b5a2b
            : assetName === 'building-farm' || nAsset === 'building-farm'
              ? 0xd4a74a
              : isCoveredMerchant
                ? 0xe7dfd1
                : 0xb45309;

      carts.push({
        id: `cart:${edgeKey}`,
        x: (fromPos.x + toPos.x) * 0.5,
        z: (fromPos.z + toPos.z) * 0.5,
        baseY: TILE_SURFACE_Y_WORLD,
        fromX: fromPos.x,
        fromZ: fromPos.z,
        toX: toPos.x,
        toZ: toPos.z,
        speed: 0.085 + (h % 0.03),
        phase: h * 6.28,
        cargoColorHex,
        isCoveredMerchant,
      });
    }
  }

  return {
    constructionsByKey,
    activitiesByKey,
    workers,
    citizens,
    carts,
    boats,
    workDust,
  };
}

function HEX_ASSETS_NAME(tile: PlacedHex, assets: readonly HexAssetEntry[]): string {
  return assets[tile.structureIndex]?.name ?? '';
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates a calm 3-waypoint worker loop with natural brief work pauses at each station.
 * Writes directly into `out` to avoid any GC allocation in the render loop.
 */
export function evaluateWorkerLoopPose(
  anchor: WorkerLoopAnchor,
  timeSec: number,
  out: AgentPose
): AgentPose {
  const cycle = (((timeSec * anchor.speed + anchor.phase * 0.15915) % 1) + 1) % 1;
  const segFloat = cycle * 3;
  const seg = Math.floor(segFloat) % 3;
  const localT = segFloat - Math.floor(segFloat);

  const sx = seg === 0 ? anchor.ax : seg === 1 ? anchor.bx : anchor.cx;
  const sz = seg === 0 ? anchor.az : seg === 1 ? anchor.bz : anchor.cz;
  const ex = seg === 0 ? anchor.bx : seg === 1 ? anchor.cx : anchor.ax;
  const ez = seg === 0 ? anchor.bz : seg === 1 ? anchor.cz : anchor.az;

  // 0..0.62: walk smoothly between stations; 0.62..1.0: pause & perform work gesture
  if (localT < 0.62) {
    const moveT = smoothstep01(localT / 0.62);
    out.x = sx + (ex - sx) * moveT;
    out.z = sz + (ez - sz) * moveT;
    out.y = anchor.baseY;
    out.yaw = Math.atan2(ex - sx, ez - sz);
    out.bobY = Math.abs(Math.sin(moveT * Math.PI * 4)) * 0.014 * HEX_WORLD_SCALE;
    out.actionSwing = Math.sin(moveT * Math.PI * 4) * 0.16;
    out.isWorkingPause = false;
  } else {
    const workT = (localT - 0.62) / 0.38;
    out.x = ex;
    out.z = ez;
    out.y = anchor.baseY;
    // Face slightly inward toward tile center while working
    out.yaw = Math.atan2(anchor.x - ex, anchor.z - ez);
    out.bobY = Math.abs(Math.sin(workT * Math.PI * 3)) * 0.008 * HEX_WORLD_SCALE;
    out.actionSwing = Math.sin(workT * Math.PI * 6) * 0.45;
    out.isWorkingPause = true;
  }
  return out;
}

/**
 * Evaluates a calm shuttle route between two road/urban points with gentle station pauses.
 */
export function evaluateRouteAgentPose(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  baseY: number,
  speed: number,
  phase: number,
  timeSec: number,
  out: AgentPose
): AgentPose {
  const cycle = (((timeSec * speed + phase * 0.15915) % 1) + 1) % 1;
  // 0..0.42: A->B, 0.42..0.50: pause at B, 0.50..0.92: B->A, 0.92..1.0: pause at A
  let x = fromX;
  let z = fromZ;
  let dirX = toX - fromX;
  let dirZ = toZ - fromZ;
  let moving = false;
  let stepPhase = 0;

  if (cycle < 0.42) {
    const t = smoothstep01(cycle / 0.42);
    x = fromX + dirX * t;
    z = fromZ + dirZ * t;
    moving = true;
    stepPhase = t * Math.PI * 8;
  } else if (cycle < 0.5) {
    x = toX;
    z = toZ;
  } else if (cycle < 0.92) {
    const t = smoothstep01((cycle - 0.5) / 0.42);
    x = toX - dirX * t;
    z = toZ - dirZ * t;
    dirX = -dirX;
    dirZ = -dirZ;
    moving = true;
    stepPhase = t * Math.PI * 8;
  } else {
    x = fromX;
    z = fromZ;
    dirX = -dirX;
    dirZ = -dirZ;
  }

  out.x = x;
  out.y = baseY;
  out.z = z;
  out.yaw = Math.atan2(dirX, dirZ);
  out.bobY = moving ? Math.abs(Math.sin(stepPhase)) * 0.012 * HEX_WORLD_SCALE : 0;
  out.actionSwing = moving ? Math.sin(stepPhase) * 0.14 : 0;
  out.isWorkingPause = !moving;
  return out;
}

/**
 * Evaluates a coastal boat moored or sailing a calm depart -> cruise -> approach -> dock loop.
 */
export function evaluateHarborBoatPose(
  boat: HarborBoatAnchor,
  waterTimeSec: number,
  stormFactor: number,
  out: BoatPose
): BoatPose {
  const waveAmp = 0.012 * HEX_WORLD_SCALE * (1 + stormFactor * 0.85);
  const bob = Math.sin(waterTimeSec * 1.85 + boat.phase) * waveAmp;
  const roll = Math.sin(waterTimeSec * 1.45 + boat.phase * 1.3) * (0.065 + stormFactor * 0.05);
  const pitch = Math.cos(waterTimeSec * 1.15 + boat.phase) * (0.04 + stormFactor * 0.035);

  if (!boat.canSailLoop) {
    out.x = boat.dockX;
    out.y = boat.waterY + bob;
    out.z = boat.dockZ;
    out.yaw = boat.phase + Math.sin(waterTimeSec * 0.45 + boat.phase) * 0.08;
    out.pitch = pitch;
    out.roll = roll;
    out.sailScale = 0.72; // Partly furled while moored
    return out;
  }

  const cycle = (((waterTimeSec * boat.speed + boat.phase * 0.15915) % 1) + 1) % 1;
  const dx = boat.seaX - boat.dockX;
  const dz = boat.seaZ - boat.dockZ;
  const perpX = -dz * 0.22;
  const perpZ = dx * 0.22;

  if (cycle < 0.22) {
    // Moored at quay loading/unloading
    out.x = boat.dockX;
    out.z = boat.dockZ;
    out.yaw = Math.atan2(dx, dz);
    out.sailScale = 0.62;
  } else if (cycle < 0.56) {
    // Sailing outward in a gentle arc
    const t = smoothstep01((cycle - 0.22) / 0.34);
    const arc = Math.sin(t * Math.PI);
    out.x = boat.dockX + dx * t + perpX * arc;
    out.z = boat.dockZ + dz * t + perpZ * arc;
    const tx = dx + perpX * Math.cos(t * Math.PI) * Math.PI;
    const tz = dz + perpZ * Math.cos(t * Math.PI) * Math.PI;
    out.yaw = Math.atan2(tx, tz);
    out.sailScale = 1.0;
  } else if (cycle < 0.68) {
    // Turning smoothly offshore
    const t = (cycle - 0.56) / 0.12;
    out.x = boat.seaX + Math.sin(t * Math.PI) * perpX * 0.35;
    out.z = boat.seaZ + Math.sin(t * Math.PI) * perpZ * 0.35;
    out.yaw = Math.atan2(dx, dz) + t * Math.PI;
    out.sailScale = 0.92;
  } else {
    // Returning smoothly to the harbor quay
    const t = smoothstep01((cycle - 0.68) / 0.32);
    const arc = Math.sin(t * Math.PI);
    out.x = boat.seaX - dx * t - perpX * arc * 0.75;
    out.z = boat.seaZ - dz * t - perpZ * arc * 0.75;
    const tx = -dx - perpX * Math.cos(t * Math.PI) * Math.PI * 0.75;
    const tz = -dz - perpZ * Math.cos(t * Math.PI) * Math.PI * 0.75;
    out.yaw = Math.atan2(tx, tz);
    out.sailScale = 1.0 - t * 0.32;
  }

  out.y = boat.waterY + bob;
  out.pitch = pitch;
  out.roll = roll;
  return out;
}
