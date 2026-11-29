import type { SeasonId } from './calendar-engine';
import type { DeviceQualityTier } from './device-profile';
import type { HexAssetEntry } from './godot-docs';
import {
  axialToWorld,
  hexKey,
  type HexWorldState,
} from './hex-engine';
import {
  RIVER_PIECE_DEFINITIONS,
  isRiverPieceName,
  localEdgeToWorldDirection,
  worldDirectionToLocalEdge,
} from './river-pieces';
import type { ClimateWeatherId } from './season-engine';
import { getHexTerrainAndResource } from './terrain-engine';
import { AXIAL_DIRECTIONS } from './territory-engine';

export interface WindState {
  angleRad: number;
  dirX: number;
  dirZ: number;
  speed: number;
  amplitude: number;
  gust: number;
  stormFactor: number;
}

export interface EnvQualityBudget {
  maxRainStreaks: number;
  maxWaterRipples: number;
  maxMotes: number;
  maxSmoke: number;
  maxForgeLights: number;
  maxBanners: number;
  waterShaderDetail: 1 | 2;
  // Living World 1.0 budgets (workers, urban life, maritime & productive mechanisms)
  maxWorkers: number;
  maxCitizens: number;
  maxCarts: number;
  maxBoats: number;
  maxWorkDust: number;
  maxAnimatedBuildings: number;
  livingNearDistance: number;
  livingCullDistance: number;
}

export interface EnvAnimationFlags {
  animateWater: boolean;
  animateFoliage: boolean;
  animateBanners: boolean;
  animateUnitsAndMarkers: boolean;
  animateWeatherMotion: boolean;
  showWeatherParticles: boolean;
  showWaterRainRipples: boolean;
  showSmoke: boolean;
  showLightOrbs: boolean;
  animateLightFlicker: boolean;
  showBurstEffects: boolean;
  // Living World 1.0 flags (strictly separating motion from particles/FX)
  animateBuildingMechanisms: boolean;
  animateLivingAgents: boolean;
  animateBoats: boolean;
  showWorkEffects: boolean;
  showForgeGlow: boolean;
}

export interface WaterTileMetadata {
  flowX: number;
  flowZ: number;
  isRiver: boolean;
  coastMask: number;
}

const SEASON_WIND_BASE_ANGLE: Record<SeasonId, number> = {
  spring: 0.42, // Gentle ENE spring breeze
  summer: 0.78, // Warm SE trade wind
  autumn: 2.35, // Brisk WNW autumn gusts
  winter: 2.72, // Crisp NW winter wind
};

const SEASON_WIND_SPEED_MULT: Record<SeasonId, number> = {
  spring: 1.0,
  summer: 0.92,
  autumn: 1.15,
  winter: 1.18,
};

/**
 * Computes coherent directional wind + multi-frequency gusts integrated with season and weather.
 */
export function computeWindState(
  elapsedSec: number,
  season: SeasonId,
  weather: ClimateWeatherId
): WindState {
  const baseAngle = SEASON_WIND_BASE_ANGLE[season] ?? 0.45;
  const weatherAngleShift =
    weather === 'storm'
      ? 0.24 * Math.sin(elapsedSec * 0.22)
      : weather === 'rain'
        ? 0.14 * Math.sin(elapsedSec * 0.16)
        : 0.1 * Math.sin(elapsedSec * 0.08);
  const angleRad = baseAngle + weatherAngleShift;
  const dirX = Math.cos(angleRad);
  const dirZ = Math.sin(angleRad);

  const seasonMult = SEASON_WIND_SPEED_MULT[season] ?? 1.0;
  let weatherSpeed = 1.0;
  let baseAmp = 0.92;
  let gustStrength = 0.22;
  let stormFactor = 0.0;

  switch (weather) {
    case 'storm':
      weatherSpeed = 2.35;
      baseAmp = 1.72;
      gustStrength = 0.48;
      stormFactor = 1.0;
      break;
    case 'rain':
      weatherSpeed = 1.55;
      baseAmp = 1.28;
      gustStrength = 0.34;
      stormFactor = 0.55;
      break;
    case 'frost':
      weatherSpeed = 1.18;
      baseAmp = 0.95;
      gustStrength = 0.24;
      stormFactor = 0.12;
      break;
    case 'drought_weather':
      weatherSpeed = 0.78;
      baseAmp = 0.62;
      gustStrength = 0.14;
      stormFactor = 0.0;
      break;
    case 'clear':
    default:
      break;
  }

  const gustWave =
    0.65 * Math.sin(elapsedSec * 0.52) +
    0.35 * Math.sin(elapsedSec * 1.17 + 1.4);
  const gust = Math.max(0.55, 1.0 + gustWave * gustStrength);

  return {
    angleRad,
    dirX,
    dirZ,
    speed: weatherSpeed * seasonMult,
    amplitude: baseAmp * gust,
    gust,
    stormFactor,
  };
}

/**
 * Scales particle, ripple, and living-building budgets cleanly by device capability tier.
 */
export function resolveEnvironmentalQualityBudget(
  tier: DeviceQualityTier
): EnvQualityBudget {
  switch (tier) {
    case 'desktop-high':
      return {
        maxRainStreaks: 72,
        maxWaterRipples: 36,
        maxMotes: 32,
        maxSmoke: 36,
        maxForgeLights: 56,
        maxBanners: 36,
        waterShaderDetail: 2,
        maxWorkers: 56,
        maxCitizens: 40,
        maxCarts: 16,
        maxBoats: 14,
        maxWorkDust: 36,
        maxAnimatedBuildings: 48,
        livingNearDistance: 15,
        livingCullDistance: 30,
      };
    case 'mobile-balanced':
      return {
        maxRainStreaks: 36,
        maxWaterRipples: 18,
        maxMotes: 16,
        maxSmoke: 20,
        maxForgeLights: 32,
        maxBanners: 22,
        waterShaderDetail: 2,
        maxWorkers: 28,
        maxCitizens: 18,
        maxCarts: 8,
        maxBoats: 8,
        maxWorkDust: 18,
        maxAnimatedBuildings: 28,
        livingNearDistance: 12,
        livingCullDistance: 24,
      };
    case 'mobile-low':
      return {
        maxRainStreaks: 18,
        maxWaterRipples: 10,
        maxMotes: 8,
        maxSmoke: 12,
        maxForgeLights: 18,
        maxBanners: 12,
        waterShaderDetail: 1,
        maxWorkers: 14,
        maxCitizens: 8,
        maxCarts: 4,
        maxBoats: 4,
        maxWorkDust: 8,
        maxAnimatedBuildings: 16,
        livingNearDistance: 10,
        livingCullDistance: 19,
      };
    case 'software':
    default:
      return {
        maxRainStreaks: 24,
        maxWaterRipples: 14,
        maxMotes: 12,
        maxSmoke: 14,
        maxForgeLights: 24,
        maxBanners: 16,
        waterShaderDetail: 1,
        maxWorkers: 24,
        maxCitizens: 16,
        maxCarts: 8,
        maxBoats: 8,
        maxWorkDust: 14,
        maxAnimatedBuildings: 26,
        livingNearDistance: 13,
        livingCullDistance: 26,
      };
  }
}

/**
 * Independently resolves "Reduzir Animações" (motion) and "Reduzir Efeitos" (particles/FX).
 */
export function resolveEnvAnimationFlags(opts: {
  reduceAnimations: boolean;
  reduceEffects: boolean;
}): EnvAnimationFlags {
  const { reduceAnimations, reduceEffects } = opts;
  return {
    animateWater: !reduceAnimations,
    animateFoliage: !reduceAnimations,
    animateBanners: !reduceAnimations,
    animateUnitsAndMarkers: !reduceAnimations,
    animateWeatherMotion: !reduceAnimations,
    showWeatherParticles: !reduceEffects,
    showWaterRainRipples: !reduceEffects && !reduceAnimations,
    showSmoke: !reduceEffects && !reduceAnimations,
    showLightOrbs: !reduceEffects,
    animateLightFlicker: !reduceAnimations && !reduceEffects,
    showBurstEffects: !reduceEffects,
    animateBuildingMechanisms: !reduceAnimations,
    animateLivingAgents: !reduceAnimations,
    animateBoats: !reduceAnimations,
    showWorkEffects: !reduceEffects && !reduceAnimations,
    showForgeGlow: !reduceEffects,
  };
}

/**
 * Determines whether the render loop must stay alive at rest (so environmental life never freezes).
 */
export function computeShouldAnimateAtRest(opts: {
  isHidden: boolean;
  gameState: 'title' | 'playing' | 'paused';
  reduceAnimations: boolean;
  reduceEffects: boolean;
  isSceneActive: boolean;
}): boolean {
  if (opts.isHidden) return false;
  if (opts.isSceneActive) return true;
  if (opts.gameState === 'paused') return false;
  return !opts.reduceAnimations || !opts.reduceEffects;
}

/**
 * Computes real-time-faithful delta time for environmental animations even when idle frames are throttled.
 */
export function computeEnvDeltaSec(
  rawDtSec: number,
  isSoftwareGl: boolean,
  idleFrameIntervalMs: number
): number {
  const safeRaw = Number.isFinite(rawDtSec) ? Math.max(rawDtSec, 0.001) : 0.016;
  const maxStep = isSoftwareGl || idleFrameIntervalMs > 0 ? 0.25 : 0.06;
  return Math.min(safeRaw, maxStep);
}

const _scoreScratch: Array<{ index: number; score: number }> = [];

/**
 * Selects up to `maxCount` anchors prioritized by proximity to camera view focus + forward alignment.
 * Reuses `out` array to avoid per-frame allocations in render loops.
 */
export function selectPrioritizedAnchors<T extends { x: number; z: number }>(
  candidates: readonly T[],
  focusX: number,
  focusZ: number,
  forwardX: number,
  forwardZ: number,
  maxCount: number,
  out: T[]
): T[] {
  out.length = 0;
  if (maxCount <= 0 || candidates.length === 0) return out;
  if (candidates.length <= maxCount) {
    for (let i = 0; i < candidates.length; i++) {
      out.push(candidates[i]!);
    }
    return out;
  }

  // Slight bias ahead of focus point toward the center of the camera frustum
  const viewCenterX = focusX + forwardX * 2.2;
  const viewCenterZ = focusZ + forwardZ * 2.2;

  _scoreScratch.length = candidates.length;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!;
    const dx = c.x - viewCenterX;
    const dz = c.z - viewCenterZ;
    const distSq = dx * dx + dz * dz;
    // Penalize objects strictly behind camera focus slightly less than distance
    const dotForward = (c.x - focusX) * forwardX + (c.z - focusZ) * forwardZ;
    const behindPenalty = dotForward < -8 ? 36 : 0;
    const existing = _scoreScratch[i];
    if (existing) {
      existing.index = i;
      existing.score = distSq + behindPenalty;
    } else {
      _scoreScratch[i] = { index: i, score: distSq + behindPenalty };
    }
  }

  _scoreScratch.sort((a, b) => a.score - b.score);
  for (let i = 0; i < maxCount; i++) {
    out.push(candidates[_scoreScratch[i]!.index]!);
  }
  return out;
}

/**
 * Computes downstream world flow direction for every river hex and local-edge coast mask for water hexes.
 */
export function computeRiverFlowAndCoastMetadata(
  worldState: HexWorldState,
  assets: readonly HexAssetEntry[]
): Map<string, WaterTileMetadata> {
  const result = new Map<string, WaterTileMetadata>();
  const riverKeys: string[] = [];
  const riverTileMap = new Map<
    string,
    { q: number; r: number; orientation: number; assetName: string }
  >();
  const distToMouth = new Map<string, number>();
  const bfsQueue: string[] = [];

  for (const [key, tile] of Object.entries(worldState.hexes)) {
    const assetName = assets[tile.structureIndex]?.name ?? '';
    const isRiver = isRiverPieceName(assetName) || assetName === 'building-watermill';
    const isWaterTile =
      isRiver ||
      assetName === 'water' ||
      assetName === 'water-island' ||
      assetName === 'water-rocks' ||
      assetName === 'building-port' ||
      assetName === 'building-dock';

    if (!isWaterTile) continue;

    let coastMask = 0;
    if (!isRiver) {
      for (let dir = 0; dir < AXIAL_DIRECTIONS.length; dir++) {
        const offset = AXIAL_DIRECTIONS[dir]!;
        const nq = tile.q + offset.q;
        const nr = tile.r + offset.r;
        const nTile = worldState.hexes[hexKey(nq, nr)];
        if (!nTile) continue;
        const nAsset = assets[nTile.structureIndex]?.name ?? '';
        const nIsWater =
          isRiverPieceName(nAsset) ||
          nAsset === 'water' ||
          nAsset === 'water-island' ||
          nAsset === 'water-rocks' ||
          nAsset === 'building-port' ||
          nAsset === 'building-dock' ||
          nAsset === 'building-watermill' ||
          getHexTerrainAndResource(nq, nr, nTile).terrainType === 'water';
        if (!nIsWater) {
          const localEdge = worldDirectionToLocalEdge(dir, tile.orientation);
          coastMask |= 1 << localEdge;
        }
      }
    }

    result.set(key, {
      flowX: 1,
      flowZ: 0,
      isRiver,
      coastMask,
    });

    if (isRiver) {
      riverKeys.push(key);
      riverTileMap.set(key, {
        q: tile.q,
        r: tile.r,
        orientation: tile.orientation,
        assetName,
      });

      // River mouths and sea-adjacent river tiles act as downstream sinks for BFS
      let touchesSea = assetName === 'river-end';
      if (!touchesSea) {
        for (let dir = 0; dir < AXIAL_DIRECTIONS.length; dir++) {
          const offset = AXIAL_DIRECTIONS[dir]!;
          const nTile = worldState.hexes[hexKey(tile.q + offset.q, tile.r + offset.r)];
          if (!nTile) continue;
          const nAsset = assets[nTile.structureIndex]?.name ?? '';
          if (
            nAsset === 'water' ||
            nAsset === 'water-island' ||
            nAsset === 'water-rocks'
          ) {
            touchesSea = true;
            break;
          }
        }
      }
      if (touchesSea) {
        distToMouth.set(key, 0);
        bfsQueue.push(key);
      }
    }
  }

  // BFS upstream along connected river tiles to compute true downhill distance to sea/mouth
  let head = 0;
  while (head < bfsQueue.length) {
    const currKey = bfsQueue[head++]!;
    const currDist = distToMouth.get(currKey)!;
    const curr = riverTileMap.get(currKey);
    if (!curr) continue;

    for (let dir = 0; dir < AXIAL_DIRECTIONS.length; dir++) {
      const offset = AXIAL_DIRECTIONS[dir]!;
      const nk = hexKey(curr.q + offset.q, curr.r + offset.r);
      if (!riverTileMap.has(nk) || distToMouth.has(nk)) continue;
      distToMouth.set(nk, currDist + 1);
      bfsQueue.push(nk);
    }
  }

  // Resolve unit downstream vector (flowX, flowZ) in world space for each river hex
  for (const key of riverKeys) {
    const curr = riverTileMap.get(key)!;
    const meta = result.get(key)!;
    const currPos = axialToWorld(curr.q, curr.r);
    const currDist = distToMouth.get(key) ?? Number.POSITIVE_INFINITY;

    let sumX = 0;
    let sumZ = 0;

    // 1. Prefer direction toward river neighbor with strictly smaller distance to mouth, or direct sea
    for (let dir = 0; dir < AXIAL_DIRECTIONS.length; dir++) {
      const offset = AXIAL_DIRECTIONS[dir]!;
      const nq = curr.q + offset.q;
      const nr = curr.r + offset.r;
      const nk = hexKey(nq, nr);
      const nTile = worldState.hexes[nk];
      if (!nTile) continue;
      const nAsset = assets[nTile.structureIndex]?.name ?? '';

      const isOpenSea =
        nAsset === 'water' || nAsset === 'water-island' || nAsset === 'water-rocks';
      const nDist = distToMouth.get(nk);
      const isDownstreamRiver =
        typeof nDist === 'number' && nDist < currDist;

      if (isOpenSea || isDownstreamRiver) {
        const nPos = axialToWorld(nq, nr);
        const dx = nPos.x - currPos.x;
        const dz = nPos.z - currPos.z;
        const len = Math.hypot(dx, dz);
        if (len > 0.0001) {
          const weight = isOpenSea ? 1.4 : 1.0;
          sumX += (dx / len) * weight;
          sumZ += (dz / len) * weight;
        }
      }
    }

    // 2. Fallback to geometric channel axis of the river piece oriented in world space
    if (Math.hypot(sumX, sumZ) < 0.05) {
      if (isRiverPieceName(curr.assetName)) {
        const def = RIVER_PIECE_DEFINITIONS[curr.assetName];
        const primaryLocalEdge = def.localEdges[0] ?? 3;
        const worldDir = localEdgeToWorldDirection(primaryLocalEdge, curr.orientation);
        const dirOffset = AXIAL_DIRECTIONS[worldDir]!;
        const targetPos = axialToWorld(curr.q + dirOffset.q, curr.r + dirOffset.r);
        const dx = targetPos.x - currPos.x;
        const dz = targetPos.z - currPos.z;
        const sign = curr.assetName === 'river-end' ? -1 : 1;
        sumX = dx * sign;
        sumZ = dz * sign;
      } else {
        // building-watermill: flow along local +X axis rotated by orientation
        const rad = (curr.orientation * Math.PI) / 180;
        sumX = Math.cos(rad);
        sumZ = -Math.sin(rad);
      }
    }

    const mag = Math.hypot(sumX, sumZ);
    if (mag > 0.0001) {
      meta.flowX = sumX / mag;
      meta.flowZ = sumZ / mag;
    }
  }

  return result;
}
