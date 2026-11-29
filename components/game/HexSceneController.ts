import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  DEFAULT_ROTATION_DEG,
  HEX_COL_STEP,
  HEX_OUTER_RADIUS,
  HEX_WORLD_SCALE,
  axialToWorld,
  hasHexConstruction,
  hexKey,
  worldToAxial,
  type AxialCoord,
  type HexWorldState,
  type PlacedHex,
} from '@/lib/hex-engine';
import {
  detectDeviceQualityProfile,
  type RenderQualityProfile,
} from '@/lib/device-profile';
import { withBasePath } from '@/lib/base-path';
import {
  TOUCH_TAP_MAX_MOVEMENT_PX,
  computeTwoFingerGestureDelta,
  isCleanTap,
  pointDistance,
  screenPanToWorldDelta,
  type ScreenPoint,
} from '@/lib/touch-gestures';
import {
  AXIAL_DIRECTIONS,
  type HexOwner,
} from '@/lib/territory-engine';
import {
  getHexTerrainAndResource,
  getStrategicRegionInfo,
  resolveTownhallTerrainComposition,
} from '@/lib/terrain-engine';
import { isBuildingAllowedOnTerrain } from '@/lib/build-rules';
import type { UnitEntity } from '@/lib/military-engine';
import {
  AXIAL_STEPS,
  ROAD_CATALOG,
  ROAD_PIECE_ASSETS,
  computeRoadTerrainPenaltyPct,
  getRoadPavingVisualProfile,
  resolveBridgeOrientationFromMask,
  resolveRoadPieceForMask,
  type RoadConnectivitySummary,
  type RoadLevel,
  type RoadMap,
} from '@/lib/road-engine';
import type { CityEntity } from '@/lib/city-engine';
import type { SeasonId } from '@/lib/calendar-engine';
import {
  computeAtmosphereTarget,
  type AtmosphereTarget,
  type DayPhaseId,
} from '@/lib/day-night-engine';
import {
  computeFarmCropVisualState,
  computeHexSeasonalVisualProfile,
  type ClimateWeatherId,
} from '@/lib/season-engine';
import {
  getHexVisibility,
  type ExplorationState,
  type HexVisibility,
} from '@/lib/exploration-engine';
import {
  getBuildingLevel,
  getBuildingUpgradeTier,
} from '@/lib/building-upgrade-engine';
import {
  getBuildingBaseSurfaceY,
  getBuildingModuleVisualPlacement,
  getInstalledModules,
  isValidBuildingModuleId,
} from '@/lib/building-modules-engine';
import { HEX_ASSETS } from '@/lib/repo-data';
import {
  computeEnvDeltaSec,
  computeRiverFlowAndCoastMetadata,
  computeShouldAnimateAtRest,
  computeWindState,
  resolveEnvAnimationFlags,
  resolveEnvironmentalQualityBudget,
  selectPrioritizedAnchors,
  type EnvQualityBudget,
  type WaterTileMetadata,
} from '@/lib/env-animation-engine';
import type {
  BuildingOperationVisualInput,
  ConstructionProgressInput,
  ConstructionVisualState,
} from '@/lib/living-world-engine';
import {
  LivingWorldLayer,
  createConstructionStageMaterialVariant,
} from './LivingWorldLayer';

export type GameModeState = 'title' | 'playing' | 'paused';
export type BuilderToolMode = 'expand' | 'build' | 'road' | 'demolish' | 'command';

export interface HexSceneCallbacks {
  onHoverChange: (coord: AxialCoord | null, existingTile: PlacedHex | null) => void;
  onPlaceAt: (q: number, r: number) => void;
  onRoadAt: (q: number, r: number) => void;
  onDemolishAt: (q: number, r: number) => void;
  onTouchTapAt: (q: number, r: number) => void;
  onSelectHexAt: (q: number, r: number) => void;
  onRotate: () => void;
  onCycleStructure: (delta: number) => void;
  onLoadProgress: (loaded: number, total: number) => void;
}

interface PopAnimEntry {
  mesh: THREE.Object3D;
  progress: number;
}

interface ConquestWaveEntry {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  progress: number;
  baseY: number;
}

interface ParticleState {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
}

interface CachedSubMesh {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  localMatrix: THREE.Matrix4;
}

const CAMERA_MIN_DIST = 8.0;
const CAMERA_MAX_DIST = 72;
const CAMERA_PAN_BOUND_X = 31;
const CAMERA_PAN_BOUND_Z = 35;
const TILE_SURFACE_Y = 0.2 * HEX_WORLD_SCALE;

function getTileSurfaceYWorld(tile: PlacedHex | null | undefined): number {
  if (!tile) return TILE_SURFACE_Y;
  const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
  if (assetName === 'building-townhall') {
    return (
      resolveTownhallTerrainComposition(tile, HEX_ASSETS).terraceTopYLocal *
      HEX_WORLD_SCALE
    );
  }
  return TILE_SURFACE_Y;
}

// Pre-allocated scratch helpers (zero GC inside animation loop)
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _moveVec = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _tileMatrix = new THREE.Matrix4();
const _finalMatrix = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _posVec = new THREE.Vector3();
const _scaleVec = new THREE.Vector3(HEX_WORLD_SCALE, HEX_WORLD_SCALE, HEX_WORLD_SCALE);
const _colorTmp = new THREE.Color();
const _targetColorTmp = new THREE.Color();
const _windVecTmp = new THREE.Vector3();

const NIGHT_LANTERN_BUILDING_ASSETS = new Set([
  'building-castle',
  'building-townhall',
  'building-house',
  'building-cabin',
  'building-village',
  'unit-mansion',
  'building-market',
  'building-port',
  'building-dock',
  'building-farm',
  'building-sheep',
  'dirt-lumber',
  'building-wizard-tower',
  'building-archery',
  'unit-wall-tower',
  'building-tower',
  'building-smelter',
  'building-mill',
  'building-watermill',
  'building-mine',
]);

function createRadialGlowTexture(size = 64): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    grad.addColorStop(0.28, 'rgba(255, 232, 186, 0.52)');
    grad.addColorStop(0.62, 'rgba(255, 198, 115, 0.16)');
    grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  const probeCanvas = document.createElement('canvas');
  const gl = probeCanvas.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

function createWaterCanvasTexture(
  size: number,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#3f96be';
    ctx.fillRect(0, 0, size, size);

    // Soft organic ocean dappling (deterministic pseudo-random distribution)
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const scale = size / 512;
    const dappleCount = Math.round(140 * Math.max(0.55, scale));
    for (let i = 0; i < dappleCount; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = (18 + rand() * 44) * scale;
      const isHighlight = i % 2 === 0;
      const grad = ctx.createRadialGradient(x, y, Math.max(1, 2 * scale), x, y, r);
      grad.addColorStop(
        0,
        isHighlight ? 'rgba(130, 212, 240, 0.14)' : 'rgba(28, 96, 134, 0.14)'
      );
      grad.addColorStop(1, 'rgba(63, 150, 190, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const waveCount = Math.round(36 * Math.max(0.6, scale));
    for (let i = 0; i < waveCount; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = (14 + rand() * 22) * scale;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = Math.max(1, 1.5 * scale);
      ctx.beginPath();
      ctx.arc(x, y, w, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.anisotropy = Math.min(maxAnisotropy, 4);
  return tex;
}

function createHexRingGeometry(outerR: number, innerR: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const x = Math.cos(angle) * outerR;
    const y = Math.sin(angle) * outerR;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const hole = new THREE.Path();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const x = Math.cos(angle) * innerR;
    const y = Math.sin(angle) * innerR;
    if (i === 0) hole.moveTo(x, y);
    else hole.lineTo(x, y);
  }
  hole.closePath();
  shape.holes.push(hole);

  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildHexGridGeometryFromState(
  state: HexWorldState,
  fallbackRings: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const r = HEX_OUTER_RADIUS;
  const tiles = Object.values(state.hexes);

  if (tiles.length > 0) {
    for (const tile of tiles) {
      const center = axialToWorld(tile.q, tile.r);
      for (let side = 0; side < 6; side++) {
        const a0 = (Math.PI / 3) * side;
        const a1 = (Math.PI / 3) * ((side + 1) % 6);
        positions.push(
          center.x + Math.cos(a0) * r,
          0.02,
          center.z + Math.sin(a0) * r,
          center.x + Math.cos(a1) * r,
          0.02,
          center.z + Math.sin(a1) * r
        );
      }
    }
  } else {
    for (let q = -fallbackRings; q <= fallbackRings; q++) {
      const r1 = Math.max(-fallbackRings, -q - fallbackRings);
      const r2 = Math.min(fallbackRings, -q + fallbackRings);
      for (let row = r1; row <= r2; row++) {
        const center = axialToWorld(q, row);
        for (let side = 0; side < 6; side++) {
          const a0 = (Math.PI / 3) * side;
          const a1 = (Math.PI / 3) * ((side + 1) % 6);
          positions.push(
            center.x + Math.cos(a0) * r,
            0.02,
            center.z + Math.sin(a0) * r,
            center.x + Math.cos(a1) * r,
            0.02,
            center.z + Math.sin(a1) * r
          );
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

function appendHexEdgeQuad(
  positions: number[],
  cx: number,
  cz: number,
  y: number,
  edgeIndex: number,
  outerR: number,
  innerR: number
) {
  const a0 = (Math.PI / 3) * edgeIndex;
  const a1 = (Math.PI / 3) * ((edgeIndex + 1) % 6);
  const c0 = Math.cos(a0);
  const s0 = Math.sin(a0);
  const c1 = Math.cos(a1);
  const s1 = Math.sin(a1);

  const ox0 = cx + c0 * outerR;
  const oz0 = cz + s0 * outerR;
  const ox1 = cx + c1 * outerR;
  const oz1 = cz + s1 * outerR;
  const ix0 = cx + c0 * innerR;
  const iz0 = cz + s0 * innerR;
  const ix1 = cx + c1 * innerR;
  const iz1 = cz + s1 * innerR;

  positions.push(
    ox0, y, oz0,
    ox1, y, oz1,
    ix1, y, iz1,
    ox0, y, oz0,
    ix1, y, iz1,
    ix0, y, iz0
  );
}

function buildTerritoryPerimeterGeometry(
  state: HexWorldState,
  outerR: number,
  innerR: number,
  y: number,
  targetOwner: HexOwner = 'player',
  visibleFilter?: (q: number, r: number) => boolean
): THREE.BufferGeometry {
  const positions: number[] = [];

  for (const tile of Object.values(state.hexes)) {
    if (tile.owner !== targetOwner) continue;
    if (visibleFilter && !visibleFilter(tile.q, tile.r)) continue;
    const center = axialToWorld(tile.q, tile.r);
    for (let edge = 0; edge < 6; edge++) {
      const dir = AXIAL_DIRECTIONS[edge];
      const nKey = hexKey(tile.q + dir.q, tile.r + dir.r);
      const nTile = state.hexes[nKey];
      const neighborMatches =
        nTile?.owner === targetOwner &&
        (!visibleFilter || visibleFilter(nTile.q, nTile.r));
      if (!neighborMatches) {
        appendHexEdgeQuad(positions, center.x, center.z, y, edge, outerR, innerR);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

function buildCoordRingOverlayGeometry(
  state: HexWorldState,
  keys: Iterable<string>,
  outerR: number,
  innerR: number,
  tileYOffset: number,
  emptyY: number
): THREE.BufferGeometry {
  const positions: number[] = [];

  for (const key of keys) {
    const parts = key.split(',');
    if (parts.length !== 2) continue;
    const q = Number(parts[0]);
    const r = Number(parts[1]);
    if (!Number.isFinite(q) || !Number.isFinite(r)) continue;

    const center = axialToWorld(q, r);
    const tile = state.hexes[key];
    const y = tile ? getTileSurfaceYWorld(tile) + tileYOffset : emptyY;
    for (let edge = 0; edge < 6; edge++) {
      appendHexEdgeQuad(positions, center.x, center.z, y, edge, outerR, innerR);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

const BASE_FERTILE_VISUAL_ASSETS = new Set(['dirt', 'grass', 'grass-hill']);

/**
 * Single batched geometry drawing cultivated crop-furrow strips across
 * unbuilt Terra fértil hexes so players immediately distinguish fertile soil
 * from open plains or desert sand without extra draw calls.
 */
function buildFertileFurrowsGeometry(state: HexWorldState): THREE.BufferGeometry {
  const positions: number[] = [];
  const y = TILE_SURFACE_Y + 0.01;
  const halfLen = 0.28 * HEX_WORLD_SCALE;
  const halfWidth = 0.028 * HEX_WORLD_SCALE;
  const offsets = [
    -0.21 * HEX_WORLD_SCALE,
    -0.07 * HEX_WORLD_SCALE,
    0.07 * HEX_WORLD_SCALE,
    0.21 * HEX_WORLD_SCALE,
  ];

  for (const tile of Object.values(state.hexes)) {
    const terrainInfo = getHexTerrainAndResource(tile.q, tile.r, tile);
    if (terrainInfo.terrainType !== 'fertile') continue;
    const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
    if (!BASE_FERTILE_VISUAL_ASSETS.has(assetName)) continue;

    const center = axialToWorld(tile.q, tile.r);
    for (const dz of offsets) {
      const lenScale = Math.abs(dz) > 0.15 * HEX_WORLD_SCALE ? 0.72 : 1.0;
      const hx = halfLen * lenScale;
      const x0 = center.x - hx;
      const x1 = center.x + hx;
      const z0 = center.z + dz - halfWidth;
      const z1 = center.z + dz + halfWidth;

      positions.push(
        x0, y, z0,
        x1, y, z0,
        x1, y, z1,
        x0, y, z0,
        x1, y, z1,
        x0, y, z1
      );
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

function createTintedMaterialVariant(
  mat: THREE.Material | THREE.Material[],
  tintHex: number,
  extraRoughness = 0.04,
  opacity?: number
): THREE.Material | THREE.Material[] {
  const tint = new THREE.Color(tintHex);
  const cloneOne = (m: THREE.Material): THREE.Material => {
    const cloned = m.clone();
    if ('color' in cloned && cloned.color instanceof THREE.Color) {
      cloned.color.multiply(tint);
    }
    if (
      extraRoughness !== 0 &&
      'roughness' in cloned &&
      typeof (cloned as THREE.MeshStandardMaterial).roughness === 'number'
    ) {
      (cloned as THREE.MeshStandardMaterial).roughness = Math.min(
        1,
        (cloned as THREE.MeshStandardMaterial).roughness + extraRoughness
      );
    }
    if (typeof opacity === 'number' && opacity < 1) {
      cloned.transparent = true;
      cloned.opacity = opacity;
    }
    return cloned;
  };
  return Array.isArray(mat) ? mat.map(cloneOne) : cloneOne(mat);
}

const TERRAIN_WIND_UNIFORMS = {
  uWindTime: { value: 0 },
  uWaterTime: { value: 0 },
  uWindDir: { value: new THREE.Vector2(0.86, 0.5) },
  uWindAmp: { value: 0.9 },
  uWindGust: { value: 1.0 },
  uWaterDetail: { value: 2.0 },
  uWeatherStorm: { value: 0.0 },
};

interface TerrainMaterialVariantOptions {
  enableCanopyWind?: boolean;
  enableWaterShader?: boolean;
  isIslandTile?: boolean;
  isRocksTile?: boolean;
}

const GLSL_ROTATED_WIND_SNIPPET = `
          vec2 localWind = uWindDir;
          #ifdef USE_INSTANCING
            vec2 axisX = vec2(instanceMatrix[0].x, instanceMatrix[0].z);
            vec2 axisZ = vec2(instanceMatrix[2].x, instanceMatrix[2].z);
            float lenX = length(axisX);
            float lenZ = length(axisZ);
            if (lenX > 0.0001 && lenZ > 0.0001) {
              localWind = vec2(dot(uWindDir, axisX / lenX), dot(uWindDir, axisZ / lenZ));
            }
          #endif`;

function applyBackdropWaterShader(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'hex-backdrop-water-v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = TERRAIN_WIND_UNIFORMS.uWaterTime;
    shader.uniforms.uWindDir = TERRAIN_WIND_UNIFORMS.uWindDir;
    shader.uniforms.uWeatherStorm = TERRAIN_WIND_UNIFORMS.uWeatherStorm;
    shader.uniforms.uWaterDetail = TERRAIN_WIND_UNIFORMS.uWaterDetail;

    shader.vertexShader =
      `varying vec3 vBackdropWorld;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 bdWPos = modelMatrix * vec4(transformed, 1.0);
        vBackdropWorld = bdWPos.xyz;\n`
      );

    shader.fragmentShader =
      `uniform float uWaterTime;\nuniform vec2 uWindDir;\nuniform float uWeatherStorm;\nuniform float uWaterDetail;\nvarying vec3 vBackdropWorld;\n` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 wp = vBackdropWorld.xz;
          vec2 wDir = normalize(uWindDir + vec2(0.0001, 0.0));
          vec2 wPerp = vec2(-wDir.y, wDir.x);
          float uCoord = dot(wp, wDir);
          float vCoord = dot(wp, wPerp);
          float t = uWaterTime;
          float w1 = sin(uCoord * 0.72 - t * 1.15 + sin(vCoord * 0.45 + t * 0.55) * 0.9);
          float w2 = cos(vCoord * 1.1 - uCoord * 0.35 - t * 1.45);
          float wave = w1 * 0.58 + w2 * 0.42;
          if (uWaterDetail > 1.5) {
            float w3 = sin(wp.x * 2.4 - wp.y * 1.9 + t * 2.1);
            wave = wave * 0.8 + w3 * 0.2;
          }
          diffuseColor.rgb *= 1.0 + wave * (0.065 + uWeatherStorm * 0.05);
          float crest = smoothstep(0.56 - uWeatherStorm * 0.14, 0.96, wave);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.95, 1.0), crest * (0.18 + uWeatherStorm * 0.14));
        }`
      );
  };
  mat.needsUpdate = true;
}

function applyInstancedFoliageWindShader(
  mat: THREE.MeshStandardMaterial,
  opts: {
    cacheKey: string;
    baseLocalY: number;
    heightSpan: number;
    swayScale: number;
    flutterScale: number;
    useFullSway?: boolean;
  }
) {
  mat.customProgramCacheKey = () => opts.cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = TERRAIN_WIND_UNIFORMS.uWindTime;
    shader.uniforms.uWindDir = TERRAIN_WIND_UNIFORMS.uWindDir;
    shader.uniforms.uWindAmp = TERRAIN_WIND_UNIFORMS.uWindAmp;
    shader.uniforms.uWindGust = TERRAIN_WIND_UNIFORMS.uWindGust;

    shader.vertexShader =
      `uniform float uWindTime;\nuniform vec2 uWindDir;\nuniform float uWindAmp;\nuniform float uWindGust;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (uWindAmp > 0.001) {
          float swayMask = ${
            opts.useFullSway
              ? '1.0'
              : `clamp((position.y - (${opts.baseLocalY.toFixed(4)})) / ${Math.max(0.01, opts.heightSpan).toFixed(4)}, 0.0, 1.0)`
          };
          ${GLSL_ROTATED_WIND_SNIPPET}
          float phase = position.x * 2.2 + position.z * 1.9;
          #ifdef USE_INSTANCING
            phase += instanceMatrix[3][0] * 0.42 + instanceMatrix[3][2] * 0.37;
          #endif
          float wave = 0.65 * sin(uWindTime * 1.85 + phase) + 0.35 * sin(uWindTime * 3.4 + phase * 1.6);
          float lean = (0.45 * uWindGust + wave * 0.55) * ${opts.swayScale.toFixed(4)} * swayMask * uWindAmp;
          float crossWave = cos(uWindTime * 2.1 + phase * 1.3) * ${opts.flutterScale.toFixed(4)} * swayMask * uWindAmp;
          vec2 localPerp = vec2(-localWind.y, localWind.x);
          transformed.x += localWind.x * lean + localPerp.x * crossWave;
          transformed.z += localWind.y * lean + localPerp.y * crossWave;
        }\n`
      );
  };
  mat.needsUpdate = true;
}

function createBuildingWaterMaterialVariant(
  mat: THREE.Material | THREE.Material[],
  isWatermill = false
): THREE.Material | THREE.Material[] {
  const cloneOne = (m: THREE.Material): THREE.Material => {
    const cloned = m.clone();
    cloned.customProgramCacheKey = () =>
      isWatermill ? 'hex-bldg-watermill-v3' : 'hex-bldg-harbor-v3';
    cloned.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterTime = TERRAIN_WIND_UNIFORMS.uWaterTime;
      shader.uniforms.uWindDir = TERRAIN_WIND_UNIFORMS.uWindDir;
      shader.uniforms.uWeatherStorm = TERRAIN_WIND_UNIFORMS.uWeatherStorm;

      shader.vertexShader =
        `varying vec2 vBldgWaterUv;\nvarying vec3 vBldgLocalPos;\nvarying float vBldgNormY;\nvarying vec3 vBldgWorldPos;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vBldgLocalPos = position;
          vBldgNormY = normal.y;
          #ifdef USE_UV
            vBldgWaterUv = uv;
          #else
            vBldgWaterUv = vec2(0.0);
          #endif
          vBldgWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n`
        );

      shader.fragmentShader =
        `uniform float uWaterTime;\nuniform vec2 uWindDir;\nuniform float uWeatherStorm;\nvarying vec2 vBldgWaterUv;\nvarying vec3 vBldgLocalPos;\nvarying float vBldgNormY;\nvarying vec3 vBldgWorldPos;\n` +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          if (vBldgWaterUv.x > 0.11 && vBldgWaterUv.x < 0.20 && vBldgNormY > 0.65 && vBldgLocalPos.y > 0.08) {
            vec2 wp = vBldgWorldPos.xz;
            float t = uWaterTime;
            ${
              isWatermill
                ? `float s1 = sin(vBldgLocalPos.x * 9.0 - t * 3.8 + sin(vBldgLocalPos.z * 11.0) * 0.8);
                   float s2 = cos(vBldgLocalPos.x * 15.0 - t * 5.2 + vBldgLocalPos.z * 8.0);
                   float rw = s1 * 0.55 + s2 * 0.45;
                   diffuseColor.rgb *= 1.0 + rw * 0.09;
                   diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.96, 1.0), smoothstep(0.55, 0.95, rw) * 0.28);`
                : `float w1 = sin(wp.x * 2.2 + wp.y * 1.4 - t * 1.6);
                   float w2 = cos(wp.y * 2.6 - wp.x * 1.2 - t * 1.9);
                   float ww = w1 * 0.55 + w2 * 0.45;
                   diffuseColor.rgb *= 1.0 + ww * (0.07 + uWeatherStorm * 0.05);
                   diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.95, 1.0), smoothstep(0.52, 0.94, ww) * 0.22);`
            }
          }`
        );
    };
    cloned.needsUpdate = true;
    return cloned;
  };
  return Array.isArray(mat) ? mat.map(cloneOne) : cloneOne(mat);
}

function createSeasonalTerrainMaterialVariant(
  mat: THREE.Material | THREE.Material[],
  options: TerrainMaterialVariantOptions | boolean = true
): THREE.Material | THREE.Material[] {
  const opts: TerrainMaterialVariantOptions =
    typeof options === 'boolean' ? { enableCanopyWind: options } : options;
  const enableCanopyWind = Boolean(opts.enableCanopyWind);
  const enableWaterShader = Boolean(opts.enableWaterShader);
  const isIslandTile = Boolean(opts.isIslandTile);
  const isRocksTile = Boolean(opts.isRocksTile);

  const cloneOne = (m: THREE.Material): THREE.Material => {
    const cloned = m.clone();
    cloned.customProgramCacheKey = () =>
      `hex-seasonal-terrain-v3-${enableCanopyWind ? 'c' : 's'}-${
        enableWaterShader ? (isIslandTile ? 'wi' : isRocksTile ? 'wr' : 'wt') : 'nw'
      }`;
    cloned.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = TERRAIN_WIND_UNIFORMS.uWindTime;
      shader.uniforms.uWaterTime = TERRAIN_WIND_UNIFORMS.uWaterTime;
      shader.uniforms.uWindDir = TERRAIN_WIND_UNIFORMS.uWindDir;
      shader.uniforms.uWindAmp = TERRAIN_WIND_UNIFORMS.uWindAmp;
      shader.uniforms.uWindGust = TERRAIN_WIND_UNIFORMS.uWindGust;
      shader.uniforms.uWaterDetail = TERRAIN_WIND_UNIFORMS.uWaterDetail;
      shader.uniforms.uWeatherStorm = TERRAIN_WIND_UNIFORMS.uWeatherStorm;

      const windSnippet = enableCanopyWind
        ? `          #ifdef USE_UV
            bool isFoliageVertex = (abs(uv.x - 0.344) < 0.055 && position.y > 0.23);
          #else
            bool isFoliageVertex = (position.y > 0.24);
          #endif
          if (isFoliageVertex && uWindAmp > 0.001) {
            float swayMask = clamp((position.y - 0.23) * 2.15, 0.0, 1.0);
            ${GLSL_ROTATED_WIND_SNIPPET}
            float phase = position.x * 3.1 + position.z * 2.7;
            #ifdef USE_INSTANCING
              phase += instanceMatrix[3][0] * 0.45 + instanceMatrix[3][2] * 0.41;
            #endif
            float gustWave = 0.65 * sin(uWindTime * 1.65 + phase) + 0.35 * sin(uWindTime * 3.15 + phase * 1.7);
            float lean = (0.38 * uWindGust + gustWave * 0.62) * 0.016 * swayMask * uWindAmp;
            float crossFlutter = cos(uWindTime * 1.45 + phase * 1.2) * 0.008 * swayMask * uWindAmp;
            vec2 localPerp = vec2(-localWind.y, localWind.x);
            transformed.x += localWind.x * lean + localPerp.x * crossFlutter;
            transformed.z += localWind.y * lean + localPerp.y * crossFlutter;
          }\n`
        : '';

      const waterVertDecl = enableWaterShader
        ? `attribute vec4 aWaterData;\nvarying vec4 vWaterData;\nvarying vec2 vWaterUv;\nvarying float vLocalNormalY;\nvarying vec3 vWaterWorldPos;\n`
        : '';
      const waterVertBody = enableWaterShader
        ? `          vWaterData = aWaterData;
          vLocalNormalY = normal.y;
          #ifdef USE_UV
            vWaterUv = uv;
          #else
            vWaterUv = vec2(0.0);
          #endif
          vec4 wpWater = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wpWater = instanceMatrix * wpWater;
          #endif
          wpWater = modelMatrix * wpWater;
          vWaterWorldPos = wpWater.xyz;
          if (aWaterData.z < 0.5 && aWaterData.w < 0.5 && vWaterUv.x > 0.11 && vWaterUv.x < 0.20 && normal.y > 0.65 && position.y > 0.08 && uWindAmp > 0.001) {
            float openWave = sin(wpWater.x * 0.72 + wpWater.z * 0.45 + uWaterTime * 1.45) * 0.0045
                           + cos(wpWater.z * 0.88 - wpWater.x * 0.35 + uWaterTime * 1.1) * 0.0035;
            transformed.y += openWave * (0.7 + uWeatherStorm * 0.8);
          }\n`
        : '';

      const canopyTintSnippet = enableCanopyWind
        ? `            bool isCanopy = (py > 0.24 && py < 0.72);
            if (isCanopy && sShift > 0.95) {
              float autT = clamp((sShift - 0.95) / 1.05, 0.0, 1.0);
              if (sDecid > 0.5) {
                float hueVar = fract(sin(dot(vLocalSeasonPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
                vec3 autCol = mix(vec3(0.86, 0.56, 0.14), vec3(0.76, 0.25, 0.12), step(0.48, hueVar));
                diffuseColor.rgb = mix(diffuseColor.rgb, autCol, autT * 0.84);
              } else {
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.34, 0.20), autT * 0.35);
              }
            } else if (isCanopy && sShift > 0.3) {
              float sprT = clamp((sShift - 0.3) * 0.7, 0.0, 1.0);
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.72, 0.28), sprT * 0.34);
            } else if (isCanopy && sShift < -0.25) {
              float winT = clamp((-sShift - 0.25) / 0.7, 0.0, 1.0);
              if (sDecid > 0.5) {
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.47, 0.33, 0.22), winT * 0.76);
              } else {
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.31, 0.22), winT * 0.42);
              }
            }`
        : '';

      const waterFragDecl = enableWaterShader
        ? `uniform float uWaterTime;\nuniform vec2 uWindDir;\nuniform float uWaterDetail;\nuniform float uWeatherStorm;\nvarying vec4 vWaterData;\nvarying vec2 vWaterUv;\nvarying float vLocalNormalY;\nvarying vec3 vWaterWorldPos;\n`
        : '';
      const shoreExtraSnippet = isIslandTile
        ? `minShoreDist = min(minShoreDist, max(0.0, length(vLocalSeasonPos.xz) - 0.34));`
        : isRocksTile
          ? `minShoreDist = min(minShoreDist, max(0.0, length(vLocalSeasonPos.xz - vec2(0.04, 0.39)) - 0.095));`
          : '';
      const waterFragSnippet = enableWaterShader
        ? `            if (vWaterUv.x > 0.11 && vWaterUv.x < 0.20 && vLocalNormalY > 0.65 && py > 0.08) {
              float iceFreeze = clamp((sWetIce - 0.35) * 1.6, 0.0, 1.0);
              float animFactor = mix(1.0, 0.15, iceFreeze);
              vec2 wp = vWaterWorldPos.xz;
              float wt = uWaterTime;
              if (vWaterData.z > 0.5) {
                vec2 flowDir = normalize(vWaterData.xy + vec2(0.0001, 0.0));
                vec2 perpDir = vec2(-flowDir.y, flowDir.x);
                float along = dot(wp, flowDir);
                float across = dot(wp, perpDir);
                float streamSpeed = 1.65 + uWeatherStorm * 0.55;
                float streak1 = sin(along * 3.8 - wt * streamSpeed * 2.2 + sin(across * 4.4 + along * 1.1) * 0.9);
                float streak2 = cos(along * 6.5 - wt * streamSpeed * 3.1 + across * 7.4);
                float currentWave = (streak1 * 0.56 + streak2 * 0.44) * animFactor;
                diffuseColor.rgb *= 1.0 + currentWave * 0.09;
                float glint = smoothstep(0.64, 0.95, currentWave);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.97, 1.0), glint * 0.28 * animFactor);
                float edgeFoam = smoothstep(0.55, 0.92, sin(along * 8.2 - wt * 3.5 + across * 11.5)) * 0.14 * animFactor;
                float bankBand = smoothstep(0.16, 0.42, length(vLocalSeasonPos.xz));
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.98, 1.0), edgeFoam * (0.4 + 0.6 * bankBand));
              } else {
                vec2 wDir = normalize(uWindDir + vec2(0.0001, 0.0));
                vec2 wPerp = vec2(-wDir.y, wDir.x);
                float uCoord = dot(wp, wDir);
                float vCoord = dot(wp, wPerp);
                float w1 = sin(uCoord * 1.45 - wt * 1.55 + sin(vCoord * 0.95 + wt * 0.7) * 0.8);
                float w2 = cos(vCoord * 2.15 + uCoord * 0.85 - wt * 1.95);
                float waveCombo = w1 * 0.6 + w2 * 0.4;
                if (uWaterDetail > 1.5) {
                  float w3 = sin(wp.x * 3.9 - wp.y * 3.2 + wt * 2.6);
                  waveCombo = waveCombo * 0.78 + w3 * 0.22;
                }
                float choppy = (0.075 + uWeatherStorm * 0.055) * animFactor;
                diffuseColor.rgb *= 1.0 + waveCombo * choppy;
                float crest = smoothstep(0.52 - uWeatherStorm * 0.14, 0.95, waveCombo);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.96, 1.0), crest * (0.24 + uWeatherStorm * 0.14) * animFactor);

                float minShoreDist = 1.0;
                float mask = vWaterData.w;
                if (mask > 0.5) {
                  vec2 pLocal = vLocalSeasonPos.xz;
                  if (mod(floor(mask), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(1.0, 0.0)));
                  if (mod(floor(mask / 2.0), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(0.5, 0.8660254)));
                  if (mod(floor(mask / 4.0), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(-0.5, 0.8660254)));
                  if (mod(floor(mask / 8.0), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(-1.0, 0.0)));
                  if (mod(floor(mask / 16.0), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(-0.5, -0.8660254)));
                  if (mod(floor(mask / 32.0), 2.0) > 0.5) minShoreDist = min(minShoreDist, 0.5 - dot(pLocal, vec2(0.5, -0.8660254)));
                }
                ${shoreExtraSnippet}
                if (minShoreDist < 0.14) {
                  float shallowT = smoothstep(0.14, 0.0, minShoreDist);
                  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.38, 0.78, 0.88), shallowT * 0.24);
                  float lap = sin(minShoreDist * 46.0 + wt * 2.4 + sin(wp.x * 2.4 + wp.y * 2.4) * 1.4);
                  float foam = smoothstep(0.085, 0.012, minShoreDist) * (0.45 + 0.55 * smoothstep(-0.1, 0.72, lap));
                  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.98, 1.0), foam * 0.42 * animFactor);
                }
              }
            }`
        : '';

      shader.vertexShader =
        `attribute vec4 aSeasonData;\n${waterVertDecl}uniform float uWindTime;\nuniform float uWaterTime;\nuniform vec2 uWindDir;\nuniform float uWindAmp;\nuniform float uWindGust;\nuniform float uWeatherStorm;\nvarying vec3 vLocalSeasonPos;\nvarying vec4 vSeasonData;\n` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vLocalSeasonPos = position;
          vSeasonData = aSeasonData;
${waterVertBody}${windSnippet}`
        );
      shader.fragmentShader =
        `varying vec3 vLocalSeasonPos;\nvarying vec4 vSeasonData;\n${waterFragDecl}` +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float sShift = vSeasonData.x;
            float sSnow = vSeasonData.y;
            float sWetIce = vSeasonData.z;
            float sDecid = vSeasonData.w;
            float py = vLocalSeasonPos.y;
${canopyTintSnippet}
${waterFragSnippet}
            if (py <= 0.22 && sWetIce > 0.1) {
              diffuseColor.rgb *= mix(1.0, 0.85, clamp(sWetIce, 0.0, 0.8));
            }
            if (sSnow > 0.01) {
              float snowMask = 0.0;
              if (py > 0.40) {
                snowMask = smoothstep(0.38, 0.64, py) * sSnow;
              } else if (py <= 0.22 && sDecid < 0.5) {
                snowMask = sSnow * 0.52;
              }
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0), clamp(snowMask, 0.0, 0.92));
            }
          }`
        );
    };
    cloned.needsUpdate = true;
    return cloned;
  };
  return Array.isArray(mat) ? mat.map(cloneOne) : cloneOne(mat);
}

export class HexSceneController {
  private container: HTMLElement;
  private callbacks: HexSceneCallbacks;
  private isSoftwareGl: boolean;
  private quality: RenderQualityProfile;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private camera: THREE.PerspectiveCamera;
  private gltfLoader: GLTFLoader;
  private waterTexture: THREE.CanvasTexture;
  private waterMesh: THREE.Mesh;

  private modelCache = new Map<string, THREE.Group>();
  private terrainSubMeshes = new Map<string, CachedSubMesh[]>();
  private ownerMaterialPairs = new Map<
    string,
    {
      owned: THREE.Material | THREE.Material[];
      neutral: THREE.Material | THREE.Material[];
      ironClan: THREE.Material | THREE.Material[];
      azureLeague: THREE.Material | THREE.Material[];
      underConstruction: THREE.Material | THREE.Material[];
      constructionStages: [
        THREE.Material | THREE.Material[],
        THREE.Material | THREE.Material[],
        THREE.Material | THREE.Material[],
      ];
    }
  >();
  private loadingPromises = new Map<string, Promise<THREE.Group>>();
  private terrainInstancesGroup = new THREE.Group();
  private hexesGroup = new THREE.Group();
  private gridLinesMesh: THREE.LineSegments;
  private lastGridTileCount = -1;
  private placedMeshes = new Map<
    string,
    {
      group: THREE.Group;
      buildingGroup: THREE.Group;
      upgradeGroup: THREE.Group | null;
      constructionGroup: THREE.Group | null;
      mechanismGroup: THREE.Group | null;
      constructionSig: string;
      structureIndex: number;
      orientation: number;
      owner: HexOwner;
      underConstruction: boolean;
      level: number;
      modulesSig: string;
      baseTerrainAsset?: string;
    }
  >();
  private livingWorld!: LivingWorldLayer;
  private activeConstructions: ConstructionProgressInput[] = [];
  private buildingOperationsByKey: Record<string, BuildingOperationVisualInput> = {};
  private lastLivingWorldSig = '';
  private seasonalTerrainMats = new Map<string, THREE.Material | THREE.Material[]>();
  private terrainInstanceEntries: Array<{
    im: THREE.InstancedMesh;
    assetName: string;
    entries: Array<{ tile: PlacedHex; owner: HexOwner }>;
  }> = [];

  // Atmosphere, day/night & seasonal state
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private sceneFog: THREE.Fog;
  private waterMat: THREE.MeshStandardMaterial;
  private starsPoints: THREE.Points;
  private starsMat: THREE.PointsMaterial;
  private nightLanternGlowMat: THREE.MeshStandardMaterial;
  private windowWarmGlowMat: THREE.MeshStandardMaterial;
  private commerceGoldGlowMat: THREE.MeshStandardMaterial;
  private arcaneBeaconGlowMat: THREE.MeshStandardMaterial;
  private upgradeStoneMat: THREE.MeshStandardMaterial;
  private upgradeTimberMat: THREE.MeshStandardMaterial;
  private upgradeRoofMat: THREE.MeshStandardMaterial;
  private upgradeGoldMat: THREE.MeshStandardMaterial;
  private upgradeDarkMetalMat: THREE.MeshStandardMaterial;
  private upgradeFoliageMat: THREE.MeshStandardMaterial;
  private upgradeCanvasMat: THREE.MeshStandardMaterial;
  private upgradeEmberMat: THREE.MeshStandardMaterial;
  private upgradeGeoCache = new Map<string, THREE.BufferGeometry>();
  private roadLanternsMesh: THREE.InstancedMesh;
  private lightPoolTexture: THREE.CanvasTexture;
  private lightPoolsMat: THREE.MeshBasicMaterial;
  private lightPoolsMesh: THREE.InstancedMesh;
  private readonly lightPoolCapacity = 260;
  private roadLampPoolAnchors: Array<{ x: number; y: number; z: number; radius: number; colorHex: number }> = [];
  private cityLampPoolAnchors: Array<{ x: number; y: number; z: number; radius: number; colorHex: number }> = [];
  private buildingLightPoolAnchors: Array<{ x: number; y: number; z: number; radius: number; colorHex: number }> = [];
  private springFlowersMesh: THREE.InstancedMesh;
  private farmCropStalksMesh: THREE.InstancedMesh;
  private farmCropHeadsMesh: THREE.InstancedMesh;
  private winterIceMesh: THREE.InstancedMesh;
  private lastUnderConstructionKeys = new Set<string>();
  private lastSeasonalDetailsSig = '';
  private currentSeason: SeasonId = 'spring';
  private currentSeasonProgress = 0;
  private currentWeather: ClimateWeatherId = 'clear';
  private currentWorldSeed = 42026;
  private lastTerrainSeasonSig = '';
  private currentAtmosTarget: AtmosphereTarget = computeAtmosphereTarget({
    phase: 'morning',
    season: 'spring',
    weather: 'clear',
  });
  private curSunAzimuth = 0.72;
  private curSunElevation = 0.78;
  private curSunColor = new THREE.Color(0xfff3d8);
  private curSunIntensity = 1.56;
  private curHemiSky = new THREE.Color(0x98d2f7);
  private curHemiGround = new THREE.Color(0x5a6e47);
  private curHemiIntensity = 0.6;
  private curRimColor = new THREE.Color(0xc2e4ff);
  private curRimIntensity = 0.28;
  private curSkyColor = new THREE.Color(0xa6d8f2);
  private curFogColor = new THREE.Color(0xaad9f0);
  private curFogNear = 46;
  private curFogFar = 162;
  private curWaterTint = new THREE.Color(0xffffff);
  private curExposure = 0.93;
  private curEnvIntensity = 0.32;
  private curNightGlow = 0.05;
  private curStarOpacity = 0;
  private atmosDirty = false;

  // Territorial borders, influence aura & active/expandable frontier overlays
  private territoryTrimMesh: THREE.Mesh;
  private territoryBorderMesh: THREE.Mesh;
  private ironClanBorderMesh: THREE.Mesh;
  private azureLeagueBorderMesh: THREE.Mesh;
  private frontierOverlayMesh: THREE.Mesh;
  private frontierOverlayMat: THREE.MeshBasicMaterial;
  private expandingOverlayMesh: THREE.Mesh;
  private expandingOverlayMat: THREE.MeshBasicMaterial;
  private influenceOverlayMesh: THREE.Mesh;
  private influenceOverlayMat: THREE.MeshBasicMaterial;
  private expandableKeys = new Set<string>();
  private expandingKeys = new Set<string>();
  private influenceKeys = new Set<string>();
  private lastExpansionSignature = '';
  private fertileOverlayMesh: THREE.Mesh;
  private fertileOverlayMat: THREE.MeshBasicMaterial;
  private underConstructionOverlayMesh: THREE.Mesh;
  private attentionOverlayMesh: THREE.Mesh;
  private lastAttentionSignature = '';
  private selectedRegionOverlayMesh: THREE.Mesh;
  private selectedDistrictOverlayMesh: THREE.Mesh;
  private lastSelectedRegionSig = '';
  private positiveAdjacencyOverlayMesh: THREE.Mesh;
  private penaltyAdjacencyOverlayMesh: THREE.Mesh;
  private lastSelectedAdjacencySig = '';
  private rareMarkersGroup = new THREE.Group();
  private roadsMesh: THREE.Mesh;
  private roadPiecesGroup = new THREE.Group();
  private roadMaterialByLevel = new Map<RoadLevel, THREE.MeshStandardMaterial>();
  private roadPavingTexturesByLevel = new Map<
    RoadLevel,
    { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture }
  >();
  private roadModelLoadInFlight = false;
  private lastRoadsRenderParams: {
    roads: RoadMap;
    cities: CityEntity[];
    connectivity?: RoadConnectivitySummary;
    worldState: HexWorldState;
    underConstructionKeys?: Set<string>;
  } | null = null;
  private tradeCorridorsMesh: THREE.Mesh;
  private citiesGroup = new THREE.Group();
  private lastRoadCitySignature = '';
  private unitsGroup = new THREE.Group();
  private unitTargetOverlayMesh: THREE.Mesh;
  private lastUnitsSyncArgs: {
    units: UnitEntity[];
    commandSource: AxialCoord | null;
    validTargets: AxialCoord[];
  } | null = null;
  private conquestRingGeo: THREE.BufferGeometry;
  private conquestWaves: ConquestWaveEntry[] = [];
  private commandValidTargets = new Set<string>();

  // Exploration & Fog of War (single instanced shroud + revealed frontier & expedition target rings)
  private currentExploration: ExplorationState | null = null;
  private lastExplorationSignature = '';
  private fogOfWarCapacity = 2400;
  private fogOfWarMesh: THREE.InstancedMesh;
  private exploredOutlineMesh: THREE.Mesh;
  private explorerTargetOverlayMesh: THREE.Mesh;

  // Selector cursor (supports both desktop hover and explicit touch selection)
  private selectorGroup = new THREE.Group();
  private selectorRingMesh: THREE.Mesh;
  private selectorRingMat: THREE.MeshBasicMaterial;
  private selectorPreviewGroup = new THREE.Group();
  private currentPreviewIndex = -1;
  private currentRotationDeg = DEFAULT_ROTATION_DEG;
  private toolMode: BuilderToolMode = 'expand';
  private hoveredCoord: AxialCoord | null = null;
  private selectedCoord: AxialCoord | null = null;
  private currentWorldState: HexWorldState = { cash: 10000, hexes: {} };
  private homeCoord: AxialCoord = { q: 0, r: 0 };

  // Camera state
  private sunLight: THREE.DirectionalLight;
  private gameState: GameModeState = 'title';
  private titleOrbitAngle = 0.65;
  private camTarget = new THREE.Vector3(0, 0, 0);
  private camTargetGoal = new THREE.Vector3(0, 0, 0);
  private camYaw = Math.PI / 4; // 45° isometric view
  private camYawGoal = Math.PI / 4;
  private camDistance = 19.0;
  private camDistanceGoal = 19.0;
  private camPitch = 0.66; // ~38° down-angle

  // Desktop pointer + keyboard input state
  private keysHeld = new Set<string>();
  private isOrbitDragging = false;
  private lastDragX = 0;
  private pointerInside = false;
  private pointerClientX = 0;
  private pointerClientY = 0;
  private lastHoverRaycastTime = 0;

  // Touch multi-pointer gesture state (unified Pointer Events, zero duplicate touchstart/mousedown)
  private activeTouchPointers = new Map<number, ScreenPoint>();
  private touchStartPoint: ScreenPoint | null = null;
  private touchStartTime = 0;
  private touchHadMultiTouch = false;
  private touchIsPanning = false;
  private lastTouchActivityMs = 0;

  // Pop animations & pooled particles
  private popAnims: PopAnimEntry[] = [];
  private particlePoolSize: number;
  private particlesMesh: THREE.InstancedMesh;
  private particles: ParticleState[] = [];
  private particleCursor = 0;
  private activeParticleCount = 0;
  private reduceAnimations = false;
  private reduceEffects = false;

  // Living world ambient layers (ultra-lightweight InstancedMeshes, quality-budgeted)
  private envBudget: EnvQualityBudget = resolveEnvironmentalQualityBudget('desktop-high');
  private ambientMoteCount = 0;
  private ambientMotesMesh!: THREE.InstancedMesh;
  private ambientMotesMat!: THREE.MeshBasicMaterial;
  private ambientMotes: Array<{
    ox: number;
    oy: number;
    oz: number;
    speed: number;
    phase: number;
    scale: number;
  }> = [];

  private rainStreakCount = 0;
  private rainMesh!: THREE.InstancedMesh;
  private rainMat!: THREE.MeshBasicMaterial;
  private rainDrops: Array<{ ox: number; oz: number; phase: number; speedMult: number; len: number }> = [];

  private waterRippleCount = 0;
  private rainRipplesMesh!: THREE.InstancedMesh;
  private rainRipplesMat!: THREE.MeshBasicMaterial;
  private allWaterRippleAnchors: Array<{ x: number; y: number; z: number; phase: number }> = [];
  private activeWaterRippleAnchors: Array<{ x: number; y: number; z: number; phase: number }> = [];
  private waterTileMetadata = new Map<string, WaterTileMetadata>();

  private smokeMesh!: THREE.InstancedMesh;
  private smokeCapacity = 0;
  private allSmokeAnchors: Array<{ x: number; y: number; z: number; phase: number; isForge: boolean }> = [];
  private smokeAnchors: Array<{ x: number; y: number; z: number; phase: number; isForge: boolean }> = [];

  private forgeLightsMesh!: THREE.InstancedMesh;
  private forgeCapacity = 0;
  private allForgeAnchors: Array<{ x: number; y: number; z: number; phase: number; nightOnly: boolean }> = [];
  private forgeAnchors: Array<{ x: number; y: number; z: number; phase: number; nightOnly: boolean }> = [];

  private bannersMesh!: THREE.InstancedMesh;
  private bannerCapacity = 0;
  private allBannerAnchors: Array<{ x: number; y: number; z: number; phase: number; colorHex: number }> = [];
  private bannerAnchors: Array<{ x: number; y: number; z: number; phase: number; colorHex: number }> = [];
  private cityPennants: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number }> = [];
  private lastAnchorRefreshCamX = Number.NaN;
  private lastAnchorRefreshCamZ = Number.NaN;

  // Smooth unit movement interpolation (replaces teleporting between hexes)
  private unitLastWorldPos = new Map<string, { x: number; z: number }>();
  private unitMoveAnims: Array<{
    group: THREE.Group;
    fromX: number;
    fromZ: number;
    toX: number;
    toZ: number;
    baseY: number;
    progress: number;
  }> = [];

  // Loop management
  private disposed = false;
  private frameId = 0;
  private lastFrameMs = 0;
  private lastRenderMs = 0;
  private hasRenderedInitialFrame = false;
  private isIdleSleeping = false;
  private pendingSoftwareRender = true;
  private resizeObserver: ResizeObserver;
  private elapsedSec = 0;
  private waterElapsedSec = 0;

  constructor(container: HTMLElement, callbacks: HexSceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.quality = detectDeviceQualityProfile(this.isSoftwareGl);
    this.envBudget = resolveEnvironmentalQualityBudget(this.quality.tier);
    this.particlePoolSize = this.quality.particlePoolSize;
    TERRAIN_WIND_UNIFORMS.uWaterDetail.value = this.envBudget.waterShaderDetail;

    // Renderer (progressive quality per device tier, full crisp quality on desktop)
    this.renderer = new THREE.WebGLRenderer({
      antialias: this.quality.antialias,
      powerPreference:
        this.quality.tier === 'desktop-high' ? 'high-performance' : 'default',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.setPixelRatio(this.quality.pixelRatio);
    this.renderer.shadowMap.enabled = this.quality.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.renderer.setSize(width, height);
    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    container.appendChild(canvas);

    // Scene & Atmosphere (wide horizon fog supports regional zoom-out across 32x32 world)
    this.scene = new THREE.Scene();
    this.scene.background = this.curSkyColor.clone();
    this.sceneFog = new THREE.Fog(this.curFogColor.getHex(), this.curFogNear, this.curFogFar);
    this.scene.fog = this.sceneFog;

    // Studio RoomEnvironment for subtle PBR sheen without washing out pastel colormaps
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.32;
    roomEnv.dispose();
    pmrem.dispose();

    // Camera (close enough for readable hex details while framing regional context)
    const aspect = width / height;
    const defaultDist = this.getDefaultCameraDistance(aspect);
    this.camDistance = defaultDist;
    this.camDistanceGoal = defaultDist;
    this.camera = new THREE.PerspectiveCamera(aspect < 0.8 ? 36 : 32, aspect, 0.1, 360);

    // Warm/Cool 3-Point Outdoor Lighting Rig (1 shadow caster following camTarget)
    this.hemiLight = new THREE.HemisphereLight(0x98d2f7, 0x5a6e47, 0.6);
    this.hemiLight.position.set(0, 30, 0);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3d8, 1.56);
    this.sunLight.position.set(14, 24, 12);
    if (this.quality.shadowsEnabled) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(
        this.quality.shadowMapSize,
        this.quality.shadowMapSize
      );
      const d = 23;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.camera.near = 2;
      this.sunLight.shadow.camera.far = 95;
      this.sunLight.shadow.bias = -0.0005;
      this.sunLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0xc2e4ff, 0.28);
    this.rimLight.position.set(-14, 10, -14);
    this.scene.add(this.rimLight);

    // Night starfield dome (lightweight single Points draw call, visible only at dusk/night)
    const starPositions: number[] = [];
    let starSeed = 918273;
    const nextRand = () => {
      starSeed = (starSeed * 16807) % 2147483647;
      return (starSeed - 1) / 2147483646;
    };
    const starCount = 210;
    for (let i = 0; i < starCount; i++) {
      const theta = nextRand() * Math.PI * 2;
      const phi = 0.06 + nextRand() * 1.18;
      const radius = 84 + nextRand() * 16;
      starPositions.push(
        Math.cos(theta) * Math.cos(phi) * radius,
        Math.sin(phi) * radius + 6,
        Math.sin(theta) * Math.cos(phi) * radius
      );
    }
    const starsGeo = new THREE.BufferGeometry();
    starsGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    this.starsMat = new THREE.PointsMaterial({
      color: 0xe6f1ff,
      size: 1.35,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.starsPoints = new THREE.Points(starsGeo, this.starsMat);
    this.starsPoints.frustumCulled = false;
    this.starsPoints.visible = false;
    this.scene.add(this.starsPoints);

    // Shared materials for night lanterns, warm facade windows & multi-tier architectural upgrades
    this.nightLanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffd27d,
      emissive: 0xffa733,
      emissiveIntensity: 0.12,
      roughness: 0.35,
      metalness: 0.08,
    });
    this.windowWarmGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffdca0,
      emissive: 0xff9f2e,
      emissiveIntensity: 0.06,
      roughness: 0.3,
      metalness: 0.05,
    });
    this.commerceGoldGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffe8a6,
      emissive: 0xffc13b,
      emissiveIntensity: 0.08,
      roughness: 0.25,
      metalness: 0.12,
    });
    this.arcaneBeaconGlowMat = new THREE.MeshStandardMaterial({
      color: 0xbdeeff,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.1,
      roughness: 0.22,
      metalness: 0.1,
    });
    this.upgradeStoneMat = new THREE.MeshStandardMaterial({
      color: 0xd8cfc0,
      roughness: 0.85,
      metalness: 0.06,
      flatShading: true,
    });
    this.upgradeTimberMat = new THREE.MeshStandardMaterial({
      color: 0x7c4d2b,
      roughness: 0.78,
      metalness: 0.04,
      flatShading: true,
    });
    this.upgradeRoofMat = new THREE.MeshStandardMaterial({
      color: 0x913b2e,
      roughness: 0.68,
      metalness: 0.08,
      flatShading: true,
    });
    this.upgradeGoldMat = new THREE.MeshStandardMaterial({
      color: 0xe6b44c,
      roughness: 0.35,
      metalness: 0.6,
      flatShading: true,
    });
    this.upgradeDarkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      roughness: 0.45,
      metalness: 0.65,
      flatShading: true,
    });
    this.upgradeFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x3f7a38,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
    this.upgradeCanvasMat = new THREE.MeshStandardMaterial({
      color: 0xe9dec6,
      roughness: 0.78,
      metalness: 0.02,
      flatShading: true,
    });
    this.upgradeEmberMat = new THREE.MeshStandardMaterial({
      color: 0xd95326,
      emissive: 0xff5a1f,
      emissiveIntensity: 0.75,
      roughness: 0.4,
      metalness: 0.1,
      flatShading: true,
    });

    this.updateCameraTransform(1);

    // Expansive ocean surface extending to horizon fog
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.waterTexture = createWaterCanvasTexture(
      this.quality.waterTextureSize,
      maxAniso
    );
    this.waterTexture.repeat.set(48, 48);
    const waterGeo = new THREE.PlaneGeometry(540, 540);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.waterTexture,
      roughness: 0.4,
      metalness: 0.08,
    });
    applyBackdropWaterShader(this.waterMat);
    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    this.waterMesh.position.y = -0.025 * HEX_WORLD_SCALE;
    this.waterMesh.receiveShadow = this.quality.shadowsEnabled;
    this.scene.add(this.waterMesh);

    // Subtle hex grid guide lines aligned to generated world tiles
    this.gridLinesMesh = new THREE.LineSegments(
      buildHexGridGeometryFromState(this.currentWorldState, this.quality.gridGuideRings),
      new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      })
    );
    this.scene.add(this.gridLinesMesh);

    // Batched terrain instances & placed building meshes
    this.scene.add(this.terrainInstancesGroup);
    this.scene.add(this.hexesGroup);

    // Territorial overlays: crisp royal-gold kingdom perimeter with dark backing + adjacent frontier highlight
    const trimMat = new THREE.MeshBasicMaterial({
      color: 0x1e2d24,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.territoryTrimMesh = new THREE.Mesh(new THREE.BufferGeometry(), trimMat);
    this.territoryTrimMesh.frustumCulled = false;
    this.scene.add(this.territoryTrimMesh);

    const borderMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.territoryBorderMesh = new THREE.Mesh(new THREE.BufferGeometry(), borderMat);
    this.territoryBorderMesh.frustumCulled = false;
    this.scene.add(this.territoryBorderMesh);

    const ironBorderMat = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.ironClanBorderMesh = new THREE.Mesh(new THREE.BufferGeometry(), ironBorderMat);
    this.ironClanBorderMesh.frustumCulled = false;
    this.scene.add(this.ironClanBorderMesh);

    const azureBorderMat = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.azureLeagueBorderMesh = new THREE.Mesh(new THREE.BufferGeometry(), azureBorderMat);
    this.azureLeagueBorderMesh.frustumCulled = false;
    this.scene.add(this.azureLeagueBorderMesh);

    // Fog of War & Exploration overlays (1 instanced draw call for all unknown hexes + crisp rings)
    const fogGeo = new THREE.CylinderGeometry(
      HEX_OUTER_RADIUS * 1.022,
      HEX_OUTER_RADIUS * 1.032,
      0.34 * HEX_WORLD_SCALE,
      6
    );
    fogGeo.rotateY(Math.PI / 6);
    const fogMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: true,
    });
    this.fogOfWarMesh = new THREE.InstancedMesh(fogGeo, fogMat, this.fogOfWarCapacity);
    this.fogOfWarMesh.count = 0;
    this.fogOfWarMesh.frustumCulled = false;
    this.fogOfWarMesh.renderOrder = 4;
    this.scene.add(this.fogOfWarMesh);

    const exploredOutlineMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.exploredOutlineMesh = new THREE.Mesh(new THREE.BufferGeometry(), exploredOutlineMat);
    this.exploredOutlineMesh.frustumCulled = false;
    this.scene.add(this.exploredOutlineMesh);

    const explorerTargetMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.explorerTargetOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      explorerTargetMat
    );
    this.explorerTargetOverlayMesh.frustumCulled = false;
    this.explorerTargetOverlayMesh.renderOrder = 5;
    this.scene.add(this.explorerTargetOverlayMesh);

    this.influenceOverlayMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.influenceOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.influenceOverlayMat
    );
    this.influenceOverlayMesh.frustumCulled = false;
    this.scene.add(this.influenceOverlayMesh);

    this.frontierOverlayMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.frontierOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.frontierOverlayMat
    );
    this.frontierOverlayMesh.frustumCulled = false;
    this.scene.add(this.frontierOverlayMesh);

    this.expandingOverlayMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.expandingOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.expandingOverlayMat
    );
    this.expandingOverlayMesh.frustumCulled = false;
    this.scene.add(this.expandingOverlayMesh);

    this.fertileOverlayMat = new THREE.MeshBasicMaterial({
      color: 0x4d7c0f,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.fertileOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.fertileOverlayMat
    );
    this.fertileOverlayMesh.frustumCulled = false;
    this.scene.add(this.fertileOverlayMesh);

    const underConstructionMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.underConstructionOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      underConstructionMat
    );
    this.underConstructionOverlayMesh.frustumCulled = false;
    this.scene.add(this.underConstructionOverlayMesh);

    const attentionMat = new THREE.MeshBasicMaterial({
      color: 0xe11d48,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.attentionOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      attentionMat
    );
    this.attentionOverlayMesh.frustumCulled = false;
    this.scene.add(this.attentionOverlayMesh);

    // Selected city regional domain & active districts highlight (hidden until a city center is clicked)
    this.selectedRegionOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    this.selectedRegionOverlayMesh.frustumCulled = false;
    this.scene.add(this.selectedRegionOverlayMesh);

    this.selectedDistrictOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
    this.selectedDistrictOverlayMesh.frustumCulled = false;
    this.scene.add(this.selectedDistrictOverlayMesh);

    this.positiveAdjacencyOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    this.positiveAdjacencyOverlayMesh.frustumCulled = false;
    this.scene.add(this.positiveAdjacencyOverlayMesh);

    this.penaltyAdjacencyOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      })
    );
    this.penaltyAdjacencyOverlayMesh.frustumCulled = false;
    this.scene.add(this.penaltyAdjacencyOverlayMesh);
    // Batched seasonal detail InstancedMeshes (spring blossoms, 4-season farm crops, winter northern ice)
    const flowerGeo = new THREE.DodecahedronGeometry(0.026 * HEX_WORLD_SCALE, 0);
    const flowerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.0,
      flatShading: true,
    });
    applyInstancedFoliageWindShader(flowerMat, {
      cacheKey: 'hex-flower-wind-v1',
      baseLocalY: -0.022 * HEX_WORLD_SCALE,
      heightSpan: 0.048 * HEX_WORLD_SCALE,
      swayScale: 0.028 * HEX_WORLD_SCALE,
      flutterScale: 0.015 * HEX_WORLD_SCALE,
    });
    this.springFlowersMesh = new THREE.InstancedMesh(flowerGeo, flowerMat, 1);
    this.springFlowersMesh.count = 0;
    this.springFlowersMesh.frustumCulled = false;
    this.scene.add(this.springFlowersMesh);

    const cropStalkGeo = new THREE.BoxGeometry(
      0.32 * HEX_WORLD_SCALE,
      0.095 * HEX_WORLD_SCALE,
      0.042 * HEX_WORLD_SCALE
    );
    const cropStalkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
      flatShading: true,
    });
    applyInstancedFoliageWindShader(cropStalkMat, {
      cacheKey: 'hex-crop-stalk-wind-v1',
      baseLocalY: -0.0475 * HEX_WORLD_SCALE,
      heightSpan: 0.095 * HEX_WORLD_SCALE,
      swayScale: 0.036 * HEX_WORLD_SCALE,
      flutterScale: 0.016 * HEX_WORLD_SCALE,
    });
    this.farmCropStalksMesh = new THREE.InstancedMesh(cropStalkGeo, cropStalkMat, 1);
    this.farmCropStalksMesh.count = 0;
    this.farmCropStalksMesh.frustumCulled = false;
    this.scene.add(this.farmCropStalksMesh);

    const cropHeadGeo = new THREE.BoxGeometry(
      0.34 * HEX_WORLD_SCALE,
      0.046 * HEX_WORLD_SCALE,
      0.048 * HEX_WORLD_SCALE
    );
    const cropHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.04,
      flatShading: true,
    });
    applyInstancedFoliageWindShader(cropHeadMat, {
      cacheKey: 'hex-crop-head-wind-v1',
      baseLocalY: -0.023 * HEX_WORLD_SCALE,
      heightSpan: 0.046 * HEX_WORLD_SCALE,
      swayScale: 0.036 * HEX_WORLD_SCALE,
      flutterScale: 0.016 * HEX_WORLD_SCALE,
      useFullSway: true,
    });
    this.farmCropHeadsMesh = new THREE.InstancedMesh(cropHeadGeo, cropHeadMat, 1);
    this.farmCropHeadsMesh.count = 0;
    this.farmCropHeadsMesh.frustumCulled = false;
    this.scene.add(this.farmCropHeadsMesh);

    const iceGeo = new THREE.CylinderGeometry(
      HEX_OUTER_RADIUS * 0.72,
      HEX_OUTER_RADIUS * 0.78,
      0.015 * HEX_WORLD_SCALE,
      6
    );
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xdff2ff,
      roughness: 0.25,
      metalness: 0.08,
      transparent: true,
      opacity: 0.76,
      flatShading: true,
    });
    this.winterIceMesh = new THREE.InstancedMesh(iceGeo, iceMat, 1);
    this.winterIceMesh.count = 0;
    this.winterIceMesh.frustumCulled = false;
    this.scene.add(this.winterIceMesh);

    const unitTargetMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.unitTargetOverlayMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      unitTargetMat
    );
    this.unitTargetOverlayMesh.frustumCulled = false;
    this.scene.add(this.unitTargetOverlayMesh);

    this.scene.add(this.rareMarkersGroup);

    const roadsGeo = new THREE.BufferGeometry();
    roadsGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    roadsGeo.setAttribute('color', new THREE.Float32BufferAttribute([], 3));
    this.roadsMesh = new THREE.Mesh(
      roadsGeo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.04,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    this.roadsMesh.frustumCulled = false;
    this.roadsMesh.receiveShadow = this.quality.shadowsEnabled;
    this.scene.add(this.roadsMesh);
    this.scene.add(this.roadPiecesGroup);

    const corridorMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.tradeCorridorsMesh = new THREE.Mesh(new THREE.BufferGeometry(), corridorMat);
    this.tradeCorridorsMesh.frustumCulled = false;
    this.scene.add(this.tradeCorridorsMesh);

    const roadLampOrbGeo = new THREE.SphereGeometry(0.036 * HEX_WORLD_SCALE, 6, 5);
    this.roadLanternsMesh = new THREE.InstancedMesh(
      roadLampOrbGeo,
      this.nightLanternGlowMat,
      1
    );
    this.roadLanternsMesh.count = 0;
    this.roadLanternsMesh.frustumCulled = false;
    this.scene.add(this.roadLanternsMesh);

    // Single-draw-call radial ground illumination pools for night lanterns, facades, plazas & ports
    this.lightPoolTexture = createRadialGlowTexture(64);
    const lightPoolGeo = new THREE.PlaneGeometry(1, 1);
    lightPoolGeo.rotateX(-Math.PI / 2);
    this.lightPoolsMat = new THREE.MeshBasicMaterial({
      map: this.lightPoolTexture,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.lightPoolsMesh = new THREE.InstancedMesh(
      lightPoolGeo,
      this.lightPoolsMat,
      this.lightPoolCapacity
    );
    this.lightPoolsMesh.count = 0;
    this.lightPoolsMesh.visible = false;
    this.lightPoolsMesh.frustumCulled = false;
    this.scene.add(this.lightPoolsMesh);

    this.scene.add(this.citiesGroup);
    this.scene.add(this.unitsGroup);

    this.conquestRingGeo = createHexRingGeometry(
      HEX_OUTER_RADIUS * 1.03,
      HEX_OUTER_RADIUS * 0.8
    );

    // Selector cursor (hex ring elevated cleanly above scaled tile surface + preview container)
    const ringGeo = createHexRingGeometry(
      HEX_OUTER_RADIUS * 1.03,
      HEX_OUTER_RADIUS * 0.83
    );
    this.selectorRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.selectorRingMesh = new THREE.Mesh(ringGeo, this.selectorRingMat);
    this.selectorRingMesh.position.y = TILE_SURFACE_Y + 0.025;
    this.selectorGroup.add(this.selectorRingMesh);
    this.selectorPreviewGroup.position.y = TILE_SURFACE_Y + 0.06;
    this.selectorPreviewGroup.scale.setScalar(HEX_WORLD_SCALE);
    this.selectorPreviewGroup.visible = false;
    this.selectorGroup.add(this.selectorPreviewGroup);
    this.selectorGroup.visible = false;
    this.scene.add(this.selectorGroup);

    // Pooled instanced particles
    const particleGeo = new THREE.BoxGeometry(
      0.08 * HEX_WORLD_SCALE,
      0.08 * HEX_WORLD_SCALE,
      0.08 * HEX_WORLD_SCALE
    );
    const particleMat = new THREE.MeshStandardMaterial({
      color: 0xfff5d6,
      roughness: 0.65,
      metalness: 0.05,
    });
    this.particlesMesh = new THREE.InstancedMesh(
      particleGeo,
      particleMat,
      this.particlePoolSize
    );
    this.particlesMesh.frustumCulled = false;
    for (let i = 0; i < this.particlePoolSize; i++) {
      this.particles.push({
        active: false,
        age: 0,
        life: 0.5,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 0,
      });
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      this.particlesMesh.setColorAt(i, _colorTmp.setHex(0xfff5d6));
    }
    this.particlesMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.particlesMesh);

    // Living world Layer 1: Ambient seasonal snow / leaves / fireflies / petals around camera focus
    this.ambientMoteCount = this.envBudget.maxMotes;
    const moteGeo = new THREE.OctahedronGeometry(0.052 * HEX_WORLD_SCALE, 0);
    this.ambientMotesMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.ambientMotesMesh = new THREE.InstancedMesh(
      moteGeo,
      this.ambientMotesMat,
      this.ambientMoteCount
    );
    this.ambientMotesMesh.frustumCulled = false;
    for (let i = 0; i < this.ambientMoteCount; i++) {
      this.ambientMotes.push({
        ox: (Math.sin(i * 12.7 + 1.3) * 0.5) * 22,
        oy: 0.6 + ((i * 0.43) % 2.4),
        oz: (Math.cos(i * 9.1 + 0.7) * 0.5) * 22,
        speed: 0.35 + ((i * 0.17) % 0.45),
        phase: i * 1.37,
        scale: 0.65 + ((i * 0.23) % 0.6),
      });
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.ambientMotesMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.ambientMotesMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.ambientMotesMesh);

    // Living world Layer 1b: Dedicated directional wind-tilted rain streaks
    this.rainStreakCount = this.envBudget.maxRainStreaks;
    const rainGeo = new THREE.BoxGeometry(
      0.014 * HEX_WORLD_SCALE,
      0.34 * HEX_WORLD_SCALE,
      0.014 * HEX_WORLD_SCALE
    );
    this.rainMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, this.rainMat, this.rainStreakCount);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    for (let i = 0; i < this.rainStreakCount; i++) {
      this.rainDrops.push({
        ox: Math.sin(i * 17.3 + 0.4) * 13.5,
        oz: Math.cos(i * 13.7 + 1.1) * 13.5,
        phase: (i * 0.37) % 1,
        speedMult: 0.85 + ((i * 0.19) % 0.35),
        len: 0.8 + ((i * 0.29) % 0.45),
      });
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.rainMesh);

    // Living world Layer 1c: Expanding water rain-impact ripples on rivers & seas
    this.waterRippleCount = this.envBudget.maxWaterRipples;
    const rippleGeo = new THREE.RingGeometry(
      0.052 * HEX_WORLD_SCALE,
      0.072 * HEX_WORLD_SCALE,
      12
    );
    rippleGeo.rotateX(-Math.PI / 2);
    this.rainRipplesMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.rainRipplesMesh = new THREE.InstancedMesh(
      rippleGeo,
      this.rainRipplesMat,
      this.waterRippleCount
    );
    this.rainRipplesMesh.frustumCulled = false;
    this.rainRipplesMesh.visible = false;
    for (let i = 0; i < this.waterRippleCount; i++) {
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.rainRipplesMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.rainRipplesMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.rainRipplesMesh);

    // Living world Layer 2: Chimney smoke wisps (2 staggered puffs per prioritized building)
    this.smokeCapacity = this.envBudget.maxSmoke * 2;
    const smokeGeo = new THREE.IcosahedronGeometry(0.064 * HEX_WORLD_SCALE, 0);
    const smokeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, this.smokeCapacity);
    this.smokeMesh.frustumCulled = false;
    for (let i = 0; i < this.smokeCapacity; i++) {
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, _dummy.matrix);
      this.smokeMesh.setColorAt(i, _colorTmp.setHex(0xe2e8f0));
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.smokeMesh);

    // Living world Layer 3: Forge embers & dusk/night warm window lanterns
    this.forgeCapacity = this.envBudget.maxForgeLights;
    const lightOrbGeo = new THREE.BoxGeometry(
      0.075 * HEX_WORLD_SCALE,
      0.075 * HEX_WORLD_SCALE,
      0.075 * HEX_WORLD_SCALE
    );
    const lightOrbMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.forgeLightsMesh = new THREE.InstancedMesh(lightOrbGeo, lightOrbMat, this.forgeCapacity);
    this.forgeLightsMesh.frustumCulled = false;
    for (let i = 0; i < this.forgeCapacity; i++) {
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.forgeLightsMesh.setMatrixAt(i, _dummy.matrix);
      this.forgeLightsMesh.setColorAt(i, _colorTmp.setHex(0xfbbf24));
    }
    this.forgeLightsMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.forgeLightsMesh);

    // Living world Layer 4: Wind-oriented banners / pennants on castles, towers & barracks
    this.bannerCapacity = this.envBudget.maxBanners;
    const bannerGeo = new THREE.BoxGeometry(
      0.16 * HEX_WORLD_SCALE,
      0.08 * HEX_WORLD_SCALE,
      0.018 * HEX_WORLD_SCALE
    );
    bannerGeo.translate(0.08 * HEX_WORLD_SCALE, 0, 0);
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.05,
    });
    this.bannersMesh = new THREE.InstancedMesh(bannerGeo, bannerMat, this.bannerCapacity);
    this.bannersMesh.frustumCulled = false;
    for (let i = 0; i < this.bannerCapacity; i++) {
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.bannersMesh.setMatrixAt(i, _dummy.matrix);
      this.bannersMesh.setColorAt(i, _colorTmp.setHex(0x059669));
    }
    this.bannersMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.bannersMesh);

    // Living World 1.0: Progressive construction, animated mechanisms, pooled workers/urban life/boats
    this.livingWorld = new LivingWorldLayer(
      this.scene,
      this.envBudget,
      this.quality.shadowsEnabled
    );

    // Asset loader (shared cache across all placed tiles)
    THREE.Cache.enabled = true;
    this.gltfLoader = new GLTFLoader();

    // Events & ResizeObserver
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastFrameMs = performance.now();
    this.lastRenderMs = this.lastFrameMs;
    this.scheduleNextFrame();
  }

  private getDefaultCameraDistance(aspect: number): number {
    return aspect < 0.8 ? 26.5 : 19.0;
  }

  private getHomeWorldPos(): { x: number; z: number } {
    return axialToWorld(this.homeCoord.q, this.homeCoord.r);
  }

  public setHomeCoord(coord: AxialCoord, snap = false) {
    this.homeCoord = { q: coord.q, r: coord.r };
    if (snap || this.gameState === 'title') {
      const home = this.getHomeWorldPos();
      this.camTarget.set(home.x, 0, home.z);
      this.camTargetGoal.set(home.x, 0, home.z);
      if (snap) {
        this.updateCameraTransform(1);
      }
    }
    this.wakeRenderLoop();
  }

  public getQualityProfile(): RenderQualityProfile {
    return this.quality;
  }

  private bindEvents() {
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerleave', this.onPointerLeave);
    el.addEventListener('pointercancel', this.onPointerCancel);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('contextmenu', this.onContextMenu);
    el.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private unbindEvents() {
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    el.removeEventListener('pointercancel', this.onPointerCancel);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('contextmenu', this.onContextMenu);
    el.removeEventListener('webglcontextlost', this.onContextLost);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  private resetTransientInput() {
    this.keysHeld.clear();
    this.isOrbitDragging = false;
    this.activeTouchPointers.clear();
    this.touchStartPoint = null;
    this.touchIsPanning = false;
    this.touchHadMultiTouch = false;
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
  };

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private onWindowBlur = () => {
    this.resetTransientInput();
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.resetTransientInput();
    } else {
      this.lastFrameMs = performance.now();
      this.wakeRenderLoop();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.gameState !== 'playing') return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    this.keysHeld.add(e.code);

    if (e.code === 'KeyF') {
      const home = this.getHomeWorldPos();
      this.camTargetGoal.set(home.x, 0, home.z);
    } else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
      this.zoomBy(-2.5);
    } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
      this.zoomBy(2.5);
    }
    this.wakeRenderLoop();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keysHeld.delete(e.code);
  };

  private raycastGroundCoord(clientX: number, clientY: number): AxialCoord | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    _raycaster.setFromCamera(_ndc, this.camera);
    const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
    if (!hit) return null;

    return worldToAxial(_hitPoint.x, _hitPoint.z);
  }

  private applyPanScreenDelta(screenDx: number, screenDy: number) {
    const height = Math.max(this.container.clientHeight, 320);
    const { dx, dz } = screenPanToWorldDelta(
      screenDx,
      screenDy,
      height,
      this.camDistance,
      this.camYaw
    );
    this.camTargetGoal.x = THREE.MathUtils.clamp(
      this.camTargetGoal.x + dx,
      -CAMERA_PAN_BOUND_X,
      CAMERA_PAN_BOUND_X
    );
    this.camTargetGoal.z = THREE.MathUtils.clamp(
      this.camTargetGoal.z + dz,
      -CAMERA_PAN_BOUND_Z,
      CAMERA_PAN_BOUND_Z
    );
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.gameState !== 'playing') return;

    // Touch path: 1-finger pan / clean tap, 2-finger pinch + twist + midpoint pan
    if (e.pointerType === 'touch') {
      e.preventDefault();
      this.lastTouchActivityMs = performance.now();
      try {
        this.renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported in synthetic browser tests
      }

      const pt: ScreenPoint = { x: e.clientX, y: e.clientY };
      this.activeTouchPointers.set(e.pointerId, pt);

      if (this.activeTouchPointers.size === 1) {
        this.touchStartPoint = pt;
        this.touchStartTime = performance.now();
        this.touchHadMultiTouch = false;
        this.touchIsPanning = false;
      } else {
        this.touchHadMultiTouch = true;
        this.touchIsPanning = false;
      }
      return;
    }

    // Desktop mouse / pen path (100% preserved)
    if (e.button === 1 || (e.button === 0 && (e.shiftKey || e.altKey))) {
      e.preventDefault();
      this.isOrbitDragging = true;
      this.lastDragX = e.clientX;
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      this.callbacks.onRotate();
      return;
    }

    if (e.button === 0) {
      this.updateHoverFromPointer(e.clientX, e.clientY);
      if (!this.hoveredCoord) return;
      if (this.toolMode === 'expand' || this.toolMode === 'command') {
        this.callbacks.onSelectHexAt(this.hoveredCoord.q, this.hoveredCoord.r);
      } else if (this.toolMode === 'road') {
        this.callbacks.onRoadAt(this.hoveredCoord.q, this.hoveredCoord.r);
      } else if (this.toolMode === 'demolish') {
        this.callbacks.onDemolishAt(this.hoveredCoord.q, this.hoveredCoord.r);
      } else {
        this.callbacks.onPlaceAt(this.hoveredCoord.q, this.hoveredCoord.r);
      }
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (this.gameState !== 'playing') return;
      const prevPt = this.activeTouchPointers.get(e.pointerId);
      if (!prevPt) return;

      e.preventDefault();
      this.lastTouchActivityMs = performance.now();
      const currPt: ScreenPoint = { x: e.clientX, y: e.clientY };

      if (this.activeTouchPointers.size === 1) {
        if (!this.touchIsPanning && this.touchStartPoint) {
          if (pointDistance(this.touchStartPoint, currPt) > TOUCH_TAP_MAX_MOVEMENT_PX) {
            this.touchIsPanning = true;
          }
        }
        if (this.touchIsPanning) {
          this.applyPanScreenDelta(currPt.x - prevPt.x, currPt.y - prevPt.y);
        }
        this.activeTouchPointers.set(e.pointerId, currPt);
        return;
      }

      if (this.activeTouchPointers.size >= 2) {
        const entries = Array.from(this.activeTouchPointers.entries());
        const [idA, oldA] = entries[0];
        const [idB, oldB] = entries[1];

        const nextA = idA === e.pointerId ? currPt : oldA;
        const nextB = idB === e.pointerId ? currPt : oldB;

        const gesture = computeTwoFingerGestureDelta(
          oldA,
          oldB,
          nextA,
          nextB,
          this.camDistanceGoal
        );

        this.zoomBy(gesture.zoomDelta);
        if (gesture.yawDeltaRad !== 0) {
          this.camYawGoal += gesture.yawDeltaRad;
        }
        if (gesture.panScreenDx !== 0 || gesture.panScreenDy !== 0) {
          this.applyPanScreenDelta(gesture.panScreenDx, gesture.panScreenDy);
        }

        this.activeTouchPointers.set(e.pointerId, currPt);
      }
      return;
    }

    // Desktop mouse hover / orbit drag
    this.pointerInside = true;
    this.pointerClientX = e.clientX;
    this.pointerClientY = e.clientY;

    if (this.isOrbitDragging && this.gameState === 'playing') {
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      this.camYawGoal -= dx * 0.008;
      return;
    }

    if (this.gameState === 'playing') {
      const now = performance.now();
      if (now - this.lastHoverRaycastTime >= 16) {
        this.lastHoverRaycastTime = now;
        this.updateHoverFromPointer(e.clientX, e.clientY);
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (!this.activeTouchPointers.has(e.pointerId)) return;
      this.lastTouchActivityMs = performance.now();

      const wasLastFinger = this.activeTouchPointers.size === 1;
      const endPt: ScreenPoint = { x: e.clientX, y: e.clientY };

      if (
        wasLastFinger &&
        this.gameState === 'playing' &&
        this.touchStartPoint &&
        isCleanTap(
          this.touchStartPoint,
          endPt,
          performance.now() - this.touchStartTime,
          this.touchHadMultiTouch
        )
      ) {
        const coord = this.raycastGroundCoord(e.clientX, e.clientY);
        if (coord) {
          this.callbacks.onTouchTapAt(coord.q, coord.r);
        }
      }

      this.activeTouchPointers.delete(e.pointerId);
      if (this.activeTouchPointers.size === 0) {
        this.touchStartPoint = null;
        this.touchIsPanning = false;
        this.touchHadMultiTouch = false;
      }
      return;
    }

    this.isOrbitDragging = false;
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      this.activeTouchPointers.delete(e.pointerId);
      if (this.activeTouchPointers.size === 0) {
        this.touchStartPoint = null;
        this.touchIsPanning = false;
        this.touchHadMultiTouch = false;
      }
    }
  };

  private onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    this.pointerInside = false;
    this.hoveredCoord = null;
    this.refreshSelectorAnchor();
    this.callbacks.onHoverChange(null, null);
    this.wakeRenderLoop();
  };

  private onWheel = (e: WheelEvent) => {
    if (this.gameState !== 'playing') return;
    e.preventDefault();
    if (e.shiftKey) {
      this.callbacks.onCycleStructure(e.deltaY > 0 ? 1 : -1);
    } else {
      const zoomStep = e.ctrlKey || e.metaKey ? 1.8 : 3.0;
      this.zoomBy(e.deltaY > 0 ? zoomStep : -zoomStep);
    }
    this.wakeRenderLoop();
  };

  private updateHoverFromPointer(clientX: number, clientY: number) {
    const coord = this.raycastGroundCoord(clientX, clientY);
    if (!coord) {
      this.hoveredCoord = null;
      this.refreshSelectorAnchor();
      this.callbacks.onHoverChange(null, null);
      return;
    }

    const changed =
      !this.hoveredCoord ||
      this.hoveredCoord.q !== coord.q ||
      this.hoveredCoord.r !== coord.r;

    this.hoveredCoord = coord;
    this.refreshSelectorAnchor();
    if (changed) {
      const existing =
        this.currentWorldState.hexes[hexKey(coord.q, coord.r)] ?? null;
      this.callbacks.onHoverChange(coord, existing);
      this.wakeRenderLoop();
    }
  }

  private refreshSelectorAnchor() {
    if (this.gameState !== 'playing') {
      this.selectorGroup.visible = false;
      return;
    }

    const activeCoord = this.selectedCoord ?? this.hoveredCoord;
    if (!activeCoord) {
      this.selectorGroup.visible = false;
      return;
    }

    const worldPos = axialToWorld(activeCoord.q, activeCoord.r);
    const activeTile =
      this.currentWorldState.hexes[hexKey(activeCoord.q, activeCoord.r)];
    const surfaceY = activeTile ? getTileSurfaceYWorld(activeTile) : 0.02;
    this.selectorGroup.position.set(worldPos.x, 0, worldPos.z);
    this.selectorRingMesh.position.y = activeTile ? surfaceY + 0.025 : 0.045;
    this.selectorPreviewGroup.position.y = activeTile
      ? surfaceY + 0.055
      : TILE_SURFACE_Y + 0.06;
    this.selectorGroup.visible = true;

    if (this.toolMode === 'command') {
      const targetKey = hexKey(activeCoord.q, activeCoord.r);
      const existing = this.currentWorldState.hexes[targetKey];
      if (this.commandValidTargets.has(targetKey)) {
        const isEnemy =
          existing?.owner && existing.owner !== 'player' && existing.owner !== 'neutral';
        this.selectorRingMat.color.setHex(isEnemy ? 0xdc2626 : 0x10b981);
      } else {
        this.selectorRingMat.color.setHex(0x64748b);
      }
    } else if (this.toolMode === 'expand') {
      const targetKey = hexKey(activeCoord.q, activeCoord.r);
      const existing = this.currentWorldState.hexes[targetKey];
      const owner: HexOwner =
        typeof existing?.owner === 'string' && existing.owner.trim().length > 0
          ? existing.owner.trim()
          : 'neutral';
      if (owner === 'player') {
        this.selectorRingMat.color.setHex(0x10b981); // emerald: already owned
      } else if (owner !== 'neutral') {
        this.selectorRingMat.color.setHex(0xdc2626); // rival faction tile
      } else if (this.expandingKeys.has(targetKey)) {
        this.selectorRingMat.color.setHex(0x38bdf8); // sky blue: incorporation in progress
      } else if (this.expandableKeys.has(targetKey)) {
        this.selectorRingMat.color.setHex(0xf59e0b); // bright gold: ready to incorporate
      } else if (this.influenceKeys.has(targetKey)) {
        this.selectorRingMat.color.setHex(0xea580c); // warm amber: in influence sphere, needs requirement
      } else {
        this.selectorRingMat.color.setHex(0x64748b); // muted slate: outside frontier/reach
      }
    } else if (this.toolMode === 'road') {
      const targetKey = hexKey(activeCoord.q, activeCoord.r);
      const existing = this.currentWorldState.hexes[targetKey];
      const ownedByPlayer = existing?.owner === 'player';
      const terrainInfo = getHexTerrainAndResource(activeCoord.q, activeCoord.r, existing);
      const assetName = existing ? (HEX_ASSETS[existing.structureIndex]?.name ?? '') : '';
      const isBridge = assetName === 'bridge';
      const passable = terrainInfo.terrainType !== 'water' || isBridge;
      this.selectorRingMat.color.setHex(
        ownedByPlayer && passable ? 0x059669 : 0xdc2626
      );
    } else if (this.toolMode === 'demolish') {
      const existing = this.currentWorldState.hexes[hexKey(activeCoord.q, activeCoord.r)];
      const canDemolish =
        existing?.owner === 'player' && hasHexConstruction(existing, HEX_ASSETS);
      this.selectorRingMat.color.setHex(canDemolish ? 0xdc2626 : 0x64748b);
    } else {
      const existing = this.currentWorldState.hexes[hexKey(activeCoord.q, activeCoord.r)];
      const ownedByPlayer = existing?.owner === 'player';
      const occupied = hasHexConstruction(existing, HEX_ASSETS);
      const terrainInfo = getHexTerrainAndResource(activeCoord.q, activeCoord.r, existing);
      const activeAsset = HEX_ASSETS[this.currentPreviewIndex];
      const terrainAllowed =
        Boolean(activeAsset) &&
        isBuildingAllowedOnTerrain(activeAsset.name, terrainInfo.terrainType);
      this.selectorRingMat.color.setHex(
        ownedByPlayer && !occupied && terrainAllowed ? 0x059669 : 0xdc2626
      );
    }
  }

  public setSelectedHex(coord: AxialCoord | null) {
    this.selectedCoord = coord;
    this.refreshSelectorAnchor();
    this.wakeRenderLoop();
  }

  public setAccessibilityOptions(opts: {
    reduceAnimations?: boolean;
    reduceEffects?: boolean;
  }) {
    if (typeof opts.reduceAnimations === 'boolean') {
      this.reduceAnimations = opts.reduceAnimations;
      if (this.reduceAnimations) {
        for (const anim of this.popAnims) {
          anim.mesh.scale.setScalar(HEX_WORLD_SCALE);
        }
        this.popAnims = [];
      }
    }
    if (typeof opts.reduceEffects === 'boolean') {
      this.reduceEffects = opts.reduceEffects;
    }
    this.wakeRenderLoop();
  }

  public triggerEventEffect(
    kind:
      | 'build_complete'
      | 'upgrade'
      | 'module'
      | 'road'
      | 'city'
      | 'discovery'
      | 'conquest'
      | 'event'
      | 'research'
      | 'combat',
    coord: AxialCoord
  ) {
    const pos = axialToWorld(coord.q, coord.r);
    const key = hexKey(coord.q, coord.r);
    const colorByKind: Record<typeof kind, number> = {
      build_complete: 0x34d399,
      upgrade: 0xfbbf24,
      module: 0x38bdf8,
      road: 0xd6d3d1,
      city: 0xf59e0b,
      discovery: 0x22d3ee,
      conquest: 0xfbbf24,
      event: 0xa78bfa,
      research: 0x38bdf8,
      combat: 0xf87171,
    };
    const countByKind: Record<typeof kind, number> = {
      build_complete: 8,
      upgrade: 10,
      module: 6,
      road: 5,
      city: 12,
      discovery: 12,
      conquest: 12,
      event: 8,
      research: 12,
      combat: 10,
    };
    const color = colorByKind[kind];
    this.spawnConquestWave(pos.x, pos.z, color);
    this.spawnParticleBurst(pos.x, TILE_SURFACE_Y + 0.08, pos.z, color, countByKind[kind]);

    const placed = this.placedMeshes.get(key);
    if (placed && !this.reduceAnimations) {
      placed.group.scale.set(
        1.08 * HEX_WORLD_SCALE,
        0.78 * HEX_WORLD_SCALE,
        1.08 * HEX_WORLD_SCALE
      );
      this.popAnims.push({ mesh: placed.group, progress: 0 });
    }
    this.wakeRenderLoop();
  }

  public triggerCombatEffect(
    fromCoord: AxialCoord,
    toCoord: AxialCoord,
    captured: boolean
  ) {
    const fromPos = axialToWorld(fromCoord.q, fromCoord.r);
    const toPos = axialToWorld(toCoord.q, toCoord.r);
    const midX = (fromPos.x + toPos.x) * 0.5;
    const midZ = (fromPos.z + toPos.z) * 0.5;
    this.spawnParticleBurst(midX, TILE_SURFACE_Y + 0.16, midZ, 0xfef08a, 8);
    this.spawnParticleBurst(toPos.x, TILE_SURFACE_Y + 0.14, toPos.z, captured ? 0xfbbf24 : 0xef4444, 10);
    this.spawnConquestWave(toPos.x, toPos.z, captured ? 0xfbbf24 : 0xef4444);
    this.wakeRenderLoop();
  }

  public getHoveredCoord(): AxialCoord | null {
    return this.selectedCoord ?? this.hoveredCoord;
  }

  public setGameState(next: GameModeState) {
    const prev = this.gameState;
    this.gameState = next;
    this.resetTransientInput();

    if (next === 'playing' && prev === 'title') {
      const aspect =
        Math.max(this.container.clientWidth, 1) /
        Math.max(this.container.clientHeight, 1);
      const home = this.getHomeWorldPos();
      this.camTargetGoal.set(home.x, 0, home.z);
      this.camYawGoal = Math.PI / 4;
      this.camDistanceGoal = this.getDefaultCameraDistance(aspect);
      if (this.pointerInside) {
        this.updateHoverFromPointer(this.pointerClientX, this.pointerClientY);
      }
    }

    this.refreshSelectorAnchor();
    this.wakeRenderLoop();
  }

  public setToolMode(mode: BuilderToolMode) {
    this.toolMode = mode;
    this.selectorPreviewGroup.visible = mode === 'build';
    this.frontierOverlayMesh.visible = true;
    this.refreshSelectorAnchor();
    this.wakeRenderLoop();
  }

  public centerCamera() {
    const aspect =
      Math.max(this.container.clientWidth, 1) /
      Math.max(this.container.clientHeight, 1);
    const home = this.getHomeWorldPos();
    this.camTargetGoal.set(home.x, 0, home.z);
    this.camDistanceGoal = this.getDefaultCameraDistance(aspect);
    this.wakeRenderLoop();
  }

  public focusOnCoord(coord: AxialCoord) {
    const pos = axialToWorld(coord.q, coord.r);
    this.camTargetGoal.set(pos.x, 0, pos.z);
    this.wakeRenderLoop();
  }

  public zoomBy(delta: number) {
    this.camDistanceGoal = THREE.MathUtils.clamp(
      this.camDistanceGoal + delta,
      CAMERA_MIN_DIST,
      CAMERA_MAX_DIST
    );
    this.wakeRenderLoop();
  }

  public rotateCameraBy(radians: number) {
    this.camYawGoal += radians;
    this.wakeRenderLoop();
  }

  public setSelectedPiece(structureIndex: number, rotationDeg: number) {
    this.currentRotationDeg = rotationDeg;
    this.selectorPreviewGroup.rotation.y = THREE.MathUtils.degToRad(rotationDeg);

    if (structureIndex !== this.currentPreviewIndex) {
      this.currentPreviewIndex = structureIndex;
      this.refreshSelectorPreview(structureIndex);
      this.refreshSelectorAnchor();
    }
    this.wakeRenderLoop();
  }

  private async refreshSelectorPreview(structureIndex: number) {
    const asset = HEX_ASSETS[structureIndex];
    if (!asset) return;

    try {
      const template = await this.loadModel(asset.name);
      if (this.disposed || this.currentPreviewIndex !== structureIndex) return;

      while (this.selectorPreviewGroup.children.length > 0) {
        this.selectorPreviewGroup.remove(this.selectorPreviewGroup.children[0]);
      }

      const clone = template.clone(true);
      clone.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        }
      });
      this.selectorPreviewGroup.add(clone);
      this.wakeRenderLoop();
    } catch {
      // Ignore individual load errors gracefully
    }
  }

  private loadModel(assetName: string): Promise<THREE.Group> {
    const cached = this.modelCache.get(assetName);
    if (cached) return Promise.resolve(cached);

    const existingPromise = this.loadingPromises.get(assetName);
    if (existingPromise) return existingPromise;

    const assetEntry = HEX_ASSETS.find((a) => a.name === assetName);
    const glbFile = assetEntry?.modelPath
      ? (assetEntry.modelPath.split('/').pop() ?? `${assetName}.glb`)
      : `${assetName}.glb`;
    const url = withBasePath(`/godot-assets/models/${glbFile}`);
    const promise = new Promise<THREE.Group>((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => {
          const root = gltf.scene;
          root.updateMatrixWorld(true);
          const rootInv = root.matrixWorld.clone().invert();
          const subMeshes: CachedSubMesh[] = [];
          let meshOrdinal = 0;
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = this.quality.shadowsEnabled;
              mesh.receiveShadow = this.quality.shadowsEnabled;
              const mat = mesh.material;
              if (mat && 'envMapIntensity' in mat) {
                (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.28;
              }
              const localMatrix = rootInv.clone().multiply(mesh.matrixWorld);
              subMeshes.push({
                geometry: mesh.geometry,
                material: mat,
                localMatrix,
              });
              // Store only a plain string key in userData so Object3D.clone()
              // (which JSON-clones userData) never corrupts THREE.Material instances.
              const matKey = `${assetName}:${meshOrdinal++}`;
              mesh.userData.ownerMatKey = matKey;
              const isHarborOrWatermill =
                assetName === 'building-port' ||
                assetName === 'building-dock' ||
                assetName === 'building-watermill';
              const ownedMat = isHarborOrWatermill
                ? createBuildingWaterMaterialVariant(mat, assetName === 'building-watermill')
                : mat;
              const stageBaseYLocal = getBuildingBaseSurfaceY(assetName) + 0.005;
              this.ownerMaterialPairs.set(matKey, {
                owned: ownedMat,
                neutral: createTintedMaterialVariant(ownedMat, 0x8fa7be, 0.1),
                ironClan: createTintedMaterialVariant(ownedMat, 0xf2b5b5, 0.02),
                azureLeague: createTintedMaterialVariant(ownedMat, 0xb5d0f2, 0.02),
                underConstruction: createTintedMaterialVariant(mat, 0xfcd34d, 0.2, 0.58),
                constructionStages: [
                  createConstructionStageMaterialVariant(ownedMat, 0, stageBaseYLocal),
                  createConstructionStageMaterialVariant(ownedMat, 1, stageBaseYLocal),
                  createConstructionStageMaterialVariant(ownedMat, 2, stageBaseYLocal),
                ],
              });
            }
          });
          this.terrainSubMeshes.set(assetName, subMeshes);
          this.modelCache.set(assetName, root);
          this.loadingPromises.delete(assetName);
          resolve(root);
        },
        undefined,
        (err) => {
          this.loadingPromises.delete(assetName);
          reject(err);
        }
      );
    });

    this.loadingPromises.set(assetName, promise);
    return promise;
  }

  private applyOwnerMaterials(
    group: THREE.Object3D,
    owner: HexOwner,
    underConstruction = false,
    constructionStageIndex?: 0 | 1 | 2
  ) {
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const matKey = mesh.userData?.ownerMatKey as string | undefined;
        if (!matKey) return;
        const pair = this.ownerMaterialPairs.get(matKey);
        if (!pair) return;
        if (underConstruction) {
          mesh.material =
            constructionStageIndex !== undefined
              ? pair.constructionStages[constructionStageIndex]
              : pair.underConstruction;
        } else if (owner === 'player') mesh.material = pair.owned;
        else if (owner === 'iron_clan') mesh.material = pair.ironClan;
        else if (owner === 'azure_league') mesh.material = pair.azureLeague;
        else mesh.material = pair.neutral;
      }
    });
  }

  private rebuildUnderConstructionOverlay(
    state: HexWorldState,
    underConstructionKeys: Set<string>
  ) {
    const oldGeo = this.underConstructionOverlayMesh.geometry;
    const positions: number[] = [];
    const outerR = HEX_OUTER_RADIUS * 0.78;
    const innerR = HEX_OUTER_RADIUS * 0.67;

    for (const key of underConstructionKeys) {
      const tile = state.hexes[key];
      if (!tile) continue;
      const center = axialToWorld(tile.q, tile.r);
      const ringY = getTileSurfaceYWorld(tile) + 0.024;
      for (let edge = 0; edge < 6; edge++) {
        appendHexEdgeQuad(
          positions,
          center.x,
          center.z,
          ringY,
          edge,
          outerR,
          innerR
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.underConstructionOverlayMesh.geometry = geo;
    oldGeo.dispose();
  }

  public setAttentionKeys(keys: string[]) {
    const sig = keys.join('|');
    if (sig === this.lastAttentionSignature) return;
    this.lastAttentionSignature = sig;
    this.rebuildAttentionOverlay(this.currentWorldState, new Set(keys));
    if (!this.disposed) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private rebuildAttentionOverlay(
    state: HexWorldState,
    attentionKeys: Set<string>
  ) {
    const oldGeo = this.attentionOverlayMesh.geometry;
    const positions: number[] = [];
    const outerR = HEX_OUTER_RADIUS * 0.76;
    const innerR = HEX_OUTER_RADIUS * 0.66;

    for (const key of attentionKeys) {
      const tile = state.hexes[key];
      if (!tile) continue;
      const center = axialToWorld(tile.q, tile.r);
      const ringY = getTileSurfaceYWorld(tile) + 0.023;
      for (let edge = 0; edge < 6; edge++) {
        appendHexEdgeQuad(
          positions,
          center.x,
          center.z,
          ringY,
          edge,
          outerR,
          innerR
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.attentionOverlayMesh.geometry = geo;
    oldGeo.dispose();
  }

  public syncExpansionOverlay(params: {
    expandableKeys: Set<string>;
    expandingKeys: Set<string>;
    influenceKeys: Set<string>;
  }) {
    const expArr = Array.from(params.expandableKeys).sort();
    const actArr = Array.from(params.expandingKeys).sort();
    const infArr = Array.from(params.influenceKeys).sort();
    const sig = `${expArr.join(',')}|${actArr.join(',')}|${infArr.join(',')}`;
    if (sig === this.lastExpansionSignature) return;
    this.lastExpansionSignature = sig;

    this.expandableKeys = new Set(params.expandableKeys);
    this.expandingKeys = new Set(params.expandingKeys);
    this.influenceKeys = new Set(params.influenceKeys);
    this.rebuildExpansionOverlays(this.currentWorldState);
    this.refreshSelectorAnchor();
    if (!this.disposed) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private rebuildExpansionOverlays(state: HexWorldState) {
    const oldFrontier = this.frontierOverlayMesh.geometry;
    const oldExpanding = this.expandingOverlayMesh.geometry;
    const oldInfluence = this.influenceOverlayMesh.geometry;

    this.influenceOverlayMesh.geometry = buildCoordRingOverlayGeometry(
      state,
      this.influenceKeys,
      HEX_OUTER_RADIUS * 0.92,
      HEX_OUTER_RADIUS * 0.87,
      0.009,
      0.032
    );
    this.frontierOverlayMesh.geometry = buildCoordRingOverlayGeometry(
      state,
      this.expandableKeys,
      HEX_OUTER_RADIUS * 0.965,
      HEX_OUTER_RADIUS * 0.885,
      0.012,
      0.036
    );
    this.expandingOverlayMesh.geometry = buildCoordRingOverlayGeometry(
      state,
      this.expandingKeys,
      HEX_OUTER_RADIUS * 0.98,
      HEX_OUTER_RADIUS * 0.84,
      0.019,
      0.042
    );

    oldFrontier.dispose();
    oldExpanding.dispose();
    oldInfluence.dispose();
  }

  private getTileVisibilityForScene(
    state: HexWorldState,
    q: number,
    r: number
  ): HexVisibility {
    if (!this.currentExploration) {
      const tile = state.hexes[hexKey(q, r)];
      if (tile?.owner === 'player') return 'owned';
      if (tile?.owner && tile.owner !== 'neutral' && tile.owner !== 'none') return 'foreign';
      return 'explored';
    }
    return getHexVisibility(this.currentExploration, state, q, r, 'player');
  }

  private computeExplorationSignature(
    exploration: ExplorationState,
    state: HexWorldState
  ): string {
    let keyHash = 0;
    for (let i = 0; i < exploration.revealedKeys.length; i++) {
      const s = exploration.revealedKeys[i]!;
      for (let j = 0; j < s.length; j++) {
        keyHash = ((keyHash << 5) - keyHash + s.charCodeAt(j)) | 0;
      }
    }
    const expPart = exploration.activeExplorers
      .map((e) => `${e.id}:${e.targetCoord.q},${e.targetCoord.r}:${e.turnsRemaining}`)
      .join('|');
    return `${Object.keys(state.hexes).length}:${exploration.revealedKeys.length}:${keyHash}:${expPart}`;
  }

  public syncExplorationVisibility(exploration: ExplorationState) {
    this.currentExploration = exploration;
    const sig = this.computeExplorationSignature(exploration, this.currentWorldState);
    if (sig === this.lastExplorationSignature) return;
    this.lastExplorationSignature = sig;

    this.rebuildExplorationOverlays(this.currentWorldState);
    this.rebuildTerritoryOverlays(this.currentWorldState);
    if (this.lastUnitsSyncArgs) {
      this.syncUnits(
        this.lastUnitsSyncArgs.units,
        this.lastUnitsSyncArgs.commandSource,
        this.lastUnitsSyncArgs.validTargets
      );
    }
    this.wakeRenderLoop();
  }

  private rebuildExplorationOverlays(state: HexWorldState) {
    const exploration = this.currentExploration;
    if (!exploration) {
      this.fogOfWarMesh.count = 0;
      this.fogOfWarMesh.visible = false;
      this.fogOfWarMesh.instanceMatrix.needsUpdate = true;
      const oldExpOut = this.exploredOutlineMesh.geometry;
      this.exploredOutlineMesh.geometry = new THREE.BufferGeometry();
      oldExpOut.dispose();
      const oldExpTarget = this.explorerTargetOverlayMesh.geometry;
      this.explorerTargetOverlayMesh.geometry = new THREE.BufferGeometry();
      oldExpTarget.dispose();
      for (const entry of this.placedMeshes.values()) {
        entry.group.visible = true;
      }
      return;
    }

    const revealedSet = new Set(exploration.revealedKeys);
    const exploredNeutralKeys: string[] = [];
    let fogIdx = 0;

    for (const [key, tile] of Object.entries(state.hexes)) {
      const vis = this.getTileVisibilityForScene(state, tile.q, tile.r);
      const placed = this.placedMeshes.get(key);
      if (placed) {
        placed.group.visible = vis !== 'unknown';
      }

      if (vis === 'unknown') {
        if (fogIdx < this.fogOfWarCapacity) {
          const pos = axialToWorld(tile.q, tile.r);
          const surfaceY = getTileSurfaceYWorld(tile);
          const terrainBonusY =
            tile.terrainType === 'mountain'
              ? 0.24 * HEX_WORLD_SCALE
              : tile.terrainType === 'forest'
                ? 0.14 * HEX_WORLD_SCALE
                : 0.06 * HEX_WORLD_SCALE;
          const jitter = (((tile.q * 19 + tile.r * 31) % 7) + 7) % 7;
          const capY = surfaceY + terrainBonusY + (0.12 + jitter * 0.008) * HEX_WORLD_SCALE;
          _dummy.position.set(pos.x, capY, pos.z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.set(1, 1 + jitter * 0.04, 1);
          _dummy.updateMatrix();
          this.fogOfWarMesh.setMatrixAt(fogIdx, _dummy.matrix);
          const fogPalette = [0x26323b, 0x2a3741, 0x2f3d48, 0x243038];
          this.fogOfWarMesh.setColorAt(fogIdx, _colorTmp.setHex(fogPalette[jitter % fogPalette.length]!));
          fogIdx++;
        }
      } else if (vis === 'explored') {
        exploredNeutralKeys.push(key);
      }
    }

    // Ensure any placed mesh whose tile was checked stays synced
    for (const [key, entry] of this.placedMeshes.entries()) {
      const tile = state.hexes[key];
      if (!tile) continue;
      entry.group.visible = tile.owner === 'player' || revealedSet.has(key);
    }

    this.fogOfWarMesh.count = fogIdx;
    this.fogOfWarMesh.visible = fogIdx > 0;
    this.fogOfWarMesh.instanceMatrix.needsUpdate = true;
    if (this.fogOfWarMesh.instanceColor) {
      this.fogOfWarMesh.instanceColor.needsUpdate = true;
    }

    const oldExploredGeo = this.exploredOutlineMesh.geometry;
    this.exploredOutlineMesh.geometry = buildCoordRingOverlayGeometry(
      state,
      exploredNeutralKeys,
      HEX_OUTER_RADIUS * 0.99,
      HEX_OUTER_RADIUS * 0.945,
      0.012,
      0.024
    );
    oldExploredGeo.dispose();

    const targetKeys = exploration.activeExplorers.map((e) =>
      hexKey(e.targetCoord.q, e.targetCoord.r)
    );
    const oldTargetGeo = this.explorerTargetOverlayMesh.geometry;
    this.explorerTargetOverlayMesh.geometry = buildCoordRingOverlayGeometry(
      state,
      targetKeys,
      HEX_OUTER_RADIUS * 0.96,
      HEX_OUTER_RADIUS * 0.78,
      0.42 * HEX_WORLD_SCALE,
      0.42 * HEX_WORLD_SCALE
    );
    oldTargetGeo.dispose();
  }

  private rebuildTerritoryOverlays(state: HexWorldState) {
    const oldTrim = this.territoryTrimMesh.geometry;
    const oldBorder = this.territoryBorderMesh.geometry;
    const oldIronBorder = this.ironClanBorderMesh.geometry;
    const oldAzureBorder = this.azureLeagueBorderMesh.geometry;
    const oldFertile = this.fertileOverlayMesh.geometry;
    const isRevealedForForeign = this.currentExploration
      ? (q: number, r: number) => this.getTileVisibilityForScene(state, q, r) !== 'unknown'
      : undefined;

    this.territoryTrimMesh.geometry = buildTerritoryPerimeterGeometry(
      state,
      HEX_OUTER_RADIUS * 1.03,
      HEX_OUTER_RADIUS * 0.875,
      TILE_SURFACE_Y + 0.015,
      'player'
    );
    this.territoryBorderMesh.geometry = buildTerritoryPerimeterGeometry(
      state,
      HEX_OUTER_RADIUS * 1.005,
      HEX_OUTER_RADIUS * 0.9,
      TILE_SURFACE_Y + 0.02,
      'player'
    );
    this.ironClanBorderMesh.geometry = buildTerritoryPerimeterGeometry(
      state,
      HEX_OUTER_RADIUS * 1.005,
      HEX_OUTER_RADIUS * 0.89,
      TILE_SURFACE_Y + 0.018,
      'iron_clan',
      isRevealedForForeign
    );
    this.azureLeagueBorderMesh.geometry = buildTerritoryPerimeterGeometry(
      state,
      HEX_OUTER_RADIUS * 1.005,
      HEX_OUTER_RADIUS * 0.89,
      TILE_SURFACE_Y + 0.018,
      'azure_league',
      isRevealedForForeign
    );
    this.rebuildExpansionOverlays(state);
    this.fertileOverlayMesh.geometry = buildFertileFurrowsGeometry(state);

    oldTrim.dispose();
    oldBorder.dispose();
    oldIronBorder.dispose();
    oldAzureBorder.dispose();
    oldFertile.dispose();
    this.rebuildRareMarkers(state);

    const tileCount = Object.keys(state.hexes).length;
    if (tileCount !== this.lastGridTileCount) {
      this.lastGridTileCount = tileCount;
      const oldGrid = this.gridLinesMesh.geometry;
      this.gridLinesMesh.geometry = buildHexGridGeometryFromState(
        state,
        this.quality.gridGuideRings
      );
      oldGrid.dispose();
    }
  }

  private rebuildRareMarkers(state: HexWorldState) {
    while (this.rareMarkersGroup.children.length > 0) {
      const child = this.rareMarkersGroup.children[0] as THREE.Mesh;
      this.rareMarkersGroup.remove(child);
      child.geometry?.dispose();
      if (child.material && !Array.isArray(child.material)) {
        child.material.dispose();
      }
    }

    const gemGeo = new THREE.OctahedronGeometry(0.068 * HEX_WORLD_SCALE, 0);
    for (const tile of Object.values(state.hexes)) {
      if (this.getTileVisibilityForScene(state, tile.q, tile.r) === 'unknown') {
        continue;
      }
      const strategic = getStrategicRegionInfo(tile.q, tile.r, tile);
      if (strategic.rareFeature === 'none') continue;

      const colorHex =
        strategic.rareFeature === 'gold_vein'
          ? 0xfbbf24
          : strategic.rareFeature === 'pure_iron'
            ? 0x94a3b8
            : strategic.rareFeature === 'arcane_crystal'
              ? 0x38bdf8
              : strategic.rareFeature === 'rich_soil'
                ? 0x84cc16
                : 0x22d3ee;

      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.25,
        roughness: 0.35,
        metalness: 0.2,
        flatShading: true,
      });
      const marker = new THREE.Mesh(gemGeo.clone(), mat);
      const pos = axialToWorld(tile.q, tile.r);
      const baseY = TILE_SURFACE_Y + 0.16 * HEX_WORLD_SCALE;
      marker.position.set(
        pos.x + 0.28 * HEX_WORLD_SCALE,
        baseY,
        pos.z - 0.16 * HEX_WORLD_SCALE
      );
      marker.userData.baseY = baseY;
      marker.userData.phase = (tile.q * 3 + tile.r * 5) * 0.7;
      this.rareMarkersGroup.add(marker);
    }
    gemGeo.dispose();
  }

  private getSharedUpgradeGeo(
    key: string,
    factory: () => THREE.BufferGeometry
  ): THREE.BufferGeometry {
    let geo = this.upgradeGeoCache.get(key);
    if (!geo) {
      geo = factory();
      this.upgradeGeoCache.set(key, geo);
    }
    return geo;
  }

  private getTileModulesList(tile: PlacedHex | null | undefined): string[] {
    return getInstalledModules(tile);
  }

  private getModulesSig(tile: PlacedHex | null | undefined): string {
    const mods = this.getTileModulesList(tile);
    return mods.length > 0 ? mods.slice().sort().join(',') : '';
  }

  private buildUpgradeAttachmentGroup(
    assetName: string,
    level: number,
    isUnderConstruction: boolean,
    modules: readonly string[] = [],
    owner: HexOwner = 'player'
  ): THREE.Group | null {
    if (isUnderConstruction) return null;
    const hasLanternBaseline = NIGHT_LANTERN_BUILDING_ASSETS.has(assetName);
    const hasCustomTierEvolution =
      assetName === 'building-cabin' ||
      assetName === 'building-townhall' ||
      assetName === 'building-farm' ||
      assetName === 'building-mill' ||
      assetName === 'building-watermill' ||
      assetName === 'building-port' ||
      assetName === 'building-house' ||
      assetName === 'building-village' ||
      assetName === 'unit-mansion' ||
      assetName === 'building-wizard-tower' ||
      assetName === 'building-tower' ||
      assetName === 'building-wall' ||
      assetName === 'building-walls' ||
      assetName === 'unit-wall-tower' ||
      assetName === 'building-archery' ||
      assetName === 'building-castle';
    if (level <= 1 && !hasLanternBaseline && !hasCustomTierEvolution && modules.length === 0) {
      return null;
    }

    const group = new THREE.Group();
    const yBase = getBuildingBaseSurfaceY(assetName);
    const plinthY = yBase > 0.2 ? 0.2 : yBase;

    // Courtyard lantern post + subtle warm facade windows/doorway glow for completed buildings at Dusk/Night
    if (hasLanternBaseline) {
      const postGeo = this.getSharedUpgradeGeo(
        'lantern-post',
        () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
      );
      const orbGeo = this.getSharedUpgradeGeo(
        'lantern-orb',
        () => new THREE.SphereGeometry(0.028, 6, 5)
      );
      const isCivicOrTrade =
        assetName === 'building-market' ||
        assetName === 'building-port' ||
        assetName === 'building-dock' ||
        assetName === 'building-townhall' ||
        assetName === 'building-castle';
      const isArcane = assetName === 'building-wizard-tower';
      const lanternMat = isArcane
        ? this.arcaneBeaconGlowMat
        : isCivicOrTrade
          ? this.commerceGoldGlowMat
          : this.nightLanternGlowMat;
      const post = new THREE.Mesh(postGeo, this.upgradeTimberMat);
      post.position.set(-0.28, yBase + 0.07, 0.22);
      const orb = new THREE.Mesh(orbGeo, lanternMat);
      orb.position.set(-0.28, yBase + 0.15, 0.22);
      group.add(post, orb);

      const paneGeo = this.getSharedUpgradeGeo(
        'night-facade-win',
        () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
      );
      const slitGeo = this.getSharedUpgradeGeo(
        'night-facade-slit',
        () => new THREE.BoxGeometry(0.028, 0.06, 0.016)
      );

      if (
        assetName === 'building-house' ||
        assetName === 'building-village' ||
        assetName === 'unit-mansion' ||
        assetName === 'building-castle' ||
        assetName === 'building-townhall'
      ) {
        const fw1 = new THREE.Mesh(paneGeo, this.windowWarmGlowMat);
        fw1.position.set(-0.1, yBase + 0.125, 0.185);
        const fw2 = new THREE.Mesh(paneGeo, this.windowWarmGlowMat);
        fw2.position.set(0.1, yBase + 0.125, 0.185);
        const sw = new THREE.Mesh(paneGeo, this.windowWarmGlowMat);
        sw.position.set(0.185, yBase + 0.125, -0.02);
        sw.rotation.y = Math.PI / 2;
        group.add(fw1, fw2, sw);
      } else if (assetName === 'building-market') {
        const mw1 = new THREE.Mesh(paneGeo, this.commerceGoldGlowMat);
        mw1.position.set(-0.11, yBase + 0.11, 0.19);
        const mw2 = new THREE.Mesh(paneGeo, this.commerceGoldGlowMat);
        mw2.position.set(0.11, yBase + 0.11, 0.19);
        group.add(mw1, mw2);
      } else if (assetName === 'building-wizard-tower') {
        const aw1 = new THREE.Mesh(slitGeo, this.arcaneBeaconGlowMat);
        aw1.position.set(0, yBase + 0.24, 0.13);
        const aw2 = new THREE.Mesh(slitGeo, this.arcaneBeaconGlowMat);
        aw2.position.set(0.12, yBase + 0.31, 0);
        aw2.rotation.y = Math.PI / 2;
        group.add(aw1, aw2);
      } else if (
        assetName === 'building-mill' ||
        assetName === 'building-watermill' ||
        assetName === 'building-farm' ||
        assetName === 'building-sheep' ||
        assetName === 'dirt-lumber' ||
        assetName === 'building-mine'
      ) {
        const bw = new THREE.Mesh(paneGeo, this.windowWarmGlowMat);
        bw.position.set(0.06, yBase + 0.105, 0.165);
        group.add(bw);
      } else if (assetName === 'building-port' || assetName === 'building-dock') {
        const pw = new THREE.Mesh(paneGeo, this.commerceGoldGlowMat);
        pw.position.set(0.09, yBase + 0.115, 0.175);
        const quayOrb = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        quayOrb.position.set(0.24, yBase + 0.12, 0.22);
        group.add(pw, quayOrb);
      } else if (assetName === 'building-archery' || assetName === 'building-tower' || assetName === 'unit-wall-tower') {
        const tw = new THREE.Mesh(slitGeo, this.nightLanternGlowMat);
        tw.position.set(0, yBase + 0.22, 0.12);
        group.add(tw);
      }
    }

    // Modular building attachments (independent of structural Nv. I-IV)
    if (modules.length > 0) {
      this.appendModuleAttachments(group, assetName, level, modules);
    }

    // ==================== CABANA: EVOLUÇÃO VISUAL PROGRESSIVA ====================
    if (assetName === 'building-cabin') {
      // Nv. I+: pequena fogueira/acampamento de caçadores na entrada
      const hearthGeo = this.getSharedUpgradeGeo(
        'cabin-hearth',
        () => new THREE.CylinderGeometry(0.036, 0.044, 0.014, 6)
      );
      const emberGeo = this.getSharedUpgradeGeo(
        'cabin-ember',
        () => new THREE.SphereGeometry(0.02, 6, 5)
      );
      const hearth = new THREE.Mesh(hearthGeo, this.upgradeStoneMat);
      hearth.position.set(0.14, yBase + 0.006, 0.18);
      const ember = new THREE.Mesh(emberGeo, this.nightLanternGlowMat);
      ember.position.set(0.14, yBase + 0.018, 0.18);
      group.add(hearth, ember);

      if (level >= 2) {
        // Cabana II — Posto de Caça e Coleta: deck de madeira, cercado e toldo de coleta
        const deckGeo = this.getSharedUpgradeGeo(
          'cabin-deck',
          () => new THREE.CylinderGeometry(0.32, 0.34, 0.024, 6)
        );
        const deck = new THREE.Mesh(deckGeo, this.upgradeTimberMat);
        deck.position.set(0, yBase - 0.008, 0);
        group.add(deck);

        const rackPostGeo = this.getSharedUpgradeGeo(
          'cabin-rack-post',
          () => new THREE.BoxGeometry(0.016, 0.09, 0.016)
        );
        const canopyGeo = this.getSharedUpgradeGeo(
          'cabin-canopy',
          () => new THREE.BoxGeometry(0.16, 0.016, 0.11)
        );
        const p1 = new THREE.Mesh(rackPostGeo, this.upgradeTimberMat);
        p1.position.set(-0.18, yBase + 0.045, 0.12);
        const p2 = new THREE.Mesh(rackPostGeo, this.upgradeTimberMat);
        p2.position.set(-0.04, yBase + 0.045, 0.12);
        const canopy = new THREE.Mesh(canopyGeo, this.upgradeCanvasMat);
        canopy.position.set(-0.11, yBase + 0.092, 0.12);
        canopy.rotation.x = 0.22;
        group.add(p1, p2, canopy);

        const treeTemplate = this.modelCache.get('unit-tree');
        if (treeTemplate) {
          const treeClone = treeTemplate.clone(true);
          this.applyOwnerMaterials(treeClone, 'neutral', false);
          treeClone.scale.setScalar(0.34);
          treeClone.position.set(0.24, yBase - 0.02, -0.2);
          group.add(treeClone);
        }
      }

      if (level >= 3) {
        // Cabana III — Posto Permanente de Exploração: base em pedra, torre de vigia e depósito
        const baseGeo = this.getSharedUpgradeGeo(
          'cabin-stone-base',
          () => new THREE.CylinderGeometry(0.37, 0.4, 0.036, 6)
        );
        const base = new THREE.Mesh(baseGeo, this.upgradeStoneMat);
        base.position.set(0, plinthY + 0.016, 0);
        group.add(base);

        const towerTemplate = this.modelCache.get('unit-tower');
        if (towerTemplate) {
          const towerClone = towerTemplate.clone(true);
          this.applyOwnerMaterials(towerClone, owner, false);
          towerClone.scale.setScalar(0.38);
          towerClone.position.set(-0.22, yBase + 0.01, -0.18);
          group.add(towerClone);
        } else {
          const watchGeo = this.getSharedUpgradeGeo(
            'cabin-watch-body',
            () => new THREE.BoxGeometry(0.09, 0.22, 0.09)
          );
          const watchRoofGeo = this.getSharedUpgradeGeo(
            'cabin-watch-roof',
            () => new THREE.ConeGeometry(0.08, 0.08, 4)
          );
          const wBody = new THREE.Mesh(watchGeo, this.upgradeTimberMat);
          wBody.position.set(-0.22, yBase + 0.11, -0.18);
          const wRoof = new THREE.Mesh(watchRoofGeo, this.upgradeRoofMat);
          wRoof.position.set(-0.22, yBase + 0.25, -0.18);
          wRoof.rotation.y = Math.PI / 4;
          group.add(wBody, wRoof);
        }

        const bannerPoleGeo = this.getSharedUpgradeGeo(
          'cabin-banner-pole',
          () => new THREE.CylinderGeometry(0.01, 0.012, 0.24, 5)
        );
        const bannerClothGeo = this.getSharedUpgradeGeo(
          'cabin-banner-cloth',
          () => new THREE.BoxGeometry(0.08, 0.05, 0.012)
        );
        const bPole = new THREE.Mesh(bannerPoleGeo, this.upgradeTimberMat);
        bPole.position.set(0.22, yBase + 0.12, 0.14);
        const bCloth = new THREE.Mesh(bannerClothGeo, this.upgradeRoofMat);
        bCloth.position.set(0.26, yBase + 0.2, 0.14);
        group.add(bPole, bCloth);
      }

      return group;
    }

    // ==================== PREFEITURA: EVOLUÇÃO VISUAL PROGRESSIVA ====================
    if (assetName === 'building-townhall') {
      // Nv. I+: mastro cívico frontal
      const mastGeo = this.getSharedUpgradeGeo(
        'th-mast',
        () => new THREE.CylinderGeometry(0.012, 0.015, 0.26, 6)
      );
      const pennantGeo = this.getSharedUpgradeGeo(
        'th-pennant',
        () => new THREE.BoxGeometry(0.095, 0.048, 0.012)
      );
      const mast = new THREE.Mesh(mastGeo, this.upgradeTimberMat);
      mast.position.set(0.19, yBase + 0.13, 0.24);
      const pennant = new THREE.Mesh(pennantGeo, this.upgradeGoldMat);
      pennant.position.set(0.24, yBase + 0.22, 0.24);
      group.add(mast, pennant);

      if (level >= 2) {
        // Prefeitura II — Sede Municipal Estruturada: plinth de pedra, escadaria, ala lateral (unit-house) e lanternas
        const plinthGeo = this.getSharedUpgradeGeo(
          'th-plinth',
          () => new THREE.CylinderGeometry(0.34, 0.37, 0.024, 6)
        );
        const plinth = new THREE.Mesh(plinthGeo, this.upgradeStoneMat);
        plinth.position.set(0, plinthY + 0.012, 0);
        group.add(plinth);

        const stepGeo = this.getSharedUpgradeGeo(
          'th-steps',
          () => new THREE.BoxGeometry(0.15, 0.032, 0.085)
        );
        const steps = new THREE.Mesh(stepGeo, this.upgradeStoneMat);
        steps.position.set(0, yBase + 0.012, 0.255);
        group.add(steps);

        const wingTemplate = this.modelCache.get('unit-house');
        if (wingTemplate) {
          const wingClone = wingTemplate.clone(true);
          this.applyOwnerMaterials(wingClone, owner, false);
          wingClone.scale.setScalar(0.68);
          wingClone.position.set(0.24, yBase, -0.05);
          wingClone.rotation.y = Math.PI / 6;
          group.add(wingClone);
        } else {
          const annexGeo = this.getSharedUpgradeGeo(
            'tier-annex',
            () => new THREE.BoxGeometry(0.16, 0.14, 0.16)
          );
          const annexRoofGeo = this.getSharedUpgradeGeo(
            'tier-annex-roof',
            () => new THREE.ConeGeometry(0.135, 0.1, 4)
          );
          const annex = new THREE.Mesh(annexGeo, this.upgradeStoneMat);
          annex.position.set(0.24, yBase + 0.07, -0.06);
          const roof = new THREE.Mesh(annexRoofGeo, this.upgradeRoofMat);
          roof.position.set(0.24, yBase + 0.19, -0.06);
          roof.rotation.y = Math.PI / 4;
          group.add(annex, roof);
        }

        const orbGeo2 = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const postGeo2 = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const post2 = new THREE.Mesh(postGeo2, this.upgradeTimberMat);
        post2.position.set(0.28, yBase + 0.07, 0.22);
        const orb2 = new THREE.Mesh(orbGeo2, this.nightLanternGlowMat);
        orb2.position.set(0.28, yBase + 0.15, 0.22);
        group.add(post2, orb2);
      }

      if (level >= 3) {
        // Prefeitura III — Centro Administrativo Regional: torre cívica (unit-tower), pórtico dourado e luminárias
        const towerTemplate = this.modelCache.get('unit-tower');
        if (towerTemplate) {
          const towerClone = towerTemplate.clone(true);
          this.applyOwnerMaterials(towerClone, owner, false);
          towerClone.scale.setScalar(0.42);
          towerClone.position.set(-0.24, yBase + 0.01, -0.18);
          group.add(towerClone);
        } else {
          const turretGeo = this.getSharedUpgradeGeo(
            'tier3-turret',
            () => new THREE.CylinderGeometry(0.075, 0.09, 0.28, 6)
          );
          const spireGeo = this.getSharedUpgradeGeo(
            'tier3-spire',
            () => new THREE.ConeGeometry(0.105, 0.16, 6)
          );
          const turret = new THREE.Mesh(turretGeo, this.upgradeStoneMat);
          turret.position.set(-0.24, yBase + 0.16, -0.18);
          const spire = new THREE.Mesh(spireGeo, this.upgradeRoofMat);
          spire.position.set(-0.24, yBase + 0.38, -0.18);
          group.add(turret, spire);
        }

        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.34, 0.22);
        const orbGeo3 = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const clockGlow = new THREE.Mesh(orbGeo3, this.nightLanternGlowMat);
        clockGlow.position.set(-0.24, yBase + 0.44, -0.18);
        group.add(crest, clockGlow);
      }

      return group;
    }

    // ==================== FAZENDA: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-farm') {
      const fenceGeo = this.getSharedUpgradeGeo(
        'farm-fence-rail',
        () => new THREE.BoxGeometry(0.24, 0.022, 0.016)
      );
      const hayGeo = this.getSharedUpgradeGeo(
        'farm-hay-bale',
        () => new THREE.CylinderGeometry(0.026, 0.026, 0.046, 6)
      );
      const rail = new THREE.Mesh(fenceGeo, this.upgradeTimberMat);
      rail.position.set(0.14, yBase + 0.018, 0.24);
      const hay = new THREE.Mesh(hayGeo, this.upgradeGoldMat);
      hay.position.set(0.21, yBase + 0.024, 0.16);
      hay.rotation.z = Math.PI / 2;
      group.add(rail, hay);

      if (level >= 2) {
        // Fazenda II — Granja Irrigada: canaletas de pedra com água, telheiro de ferramentas
        const troughStoneGeo = this.getSharedUpgradeGeo(
          'farm-trough-stone',
          () => new THREE.BoxGeometry(0.068, 0.028, 0.24)
        );
        const troughWaterGeo = this.getSharedUpgradeGeo(
          'farm-trough-water',
          () => new THREE.BoxGeometry(0.044, 0.018, 0.225)
        );
        const trough = new THREE.Mesh(troughStoneGeo, this.upgradeStoneMat);
        trough.position.set(-0.22, yBase + 0.012, -0.02);
        const troughWater = new THREE.Mesh(troughWaterGeo, this.waterMat);
        troughWater.position.set(-0.22, yBase + 0.02, -0.02);

        const shedGeo = this.getSharedUpgradeGeo(
          'farm-shed-body',
          () => new THREE.BoxGeometry(0.13, 0.095, 0.11)
        );
        const shedRoofGeo = this.getSharedUpgradeGeo(
          'farm-shed-roof',
          () => new THREE.ConeGeometry(0.1, 0.072, 4)
        );
        const shed = new THREE.Mesh(shedGeo, this.upgradeTimberMat);
        shed.position.set(0.23, yBase + 0.048, -0.14);
        const shedRoof = new THREE.Mesh(shedRoofGeo, this.upgradeRoofMat);
        shedRoof.position.set(0.23, yBase + 0.13, -0.14);
        shedRoof.rotation.y = Math.PI / 4;
        group.add(trough, troughWater, shed, shedRoof);
      }

      if (level >= 3) {
        // Fazenda III — Latifúndio Agrícola: celeiro em pedra, silo com cúpula dourada e cata-vento
        const barnGeo = this.getSharedUpgradeGeo(
          'farm-granary-stone',
          () => new THREE.BoxGeometry(0.15, 0.13, 0.13)
        );
        const barnRoofGeo = this.getSharedUpgradeGeo(
          'farm-granary-roof',
          () => new THREE.ConeGeometry(0.118, 0.085, 4)
        );
        const barn = new THREE.Mesh(barnGeo, this.upgradeStoneMat);
        barn.position.set(-0.22, yBase + 0.065, -0.2);
        const barnRoof = new THREE.Mesh(barnRoofGeo, this.upgradeRoofMat);
        barnRoof.position.set(-0.22, yBase + 0.172, -0.2);
        barnRoof.rotation.y = Math.PI / 4;

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const barnWin = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        barnWin.position.set(-0.22, yBase + 0.075, -0.132);

        const vanePostGeo = this.getSharedUpgradeGeo(
          'farm-vane-post',
          () => new THREE.CylinderGeometry(0.012, 0.016, 0.24, 5)
        );
        const vaneCrossGeo = this.getSharedUpgradeGeo(
          'farm-vane-blade',
          () => new THREE.BoxGeometry(0.14, 0.016, 0.014)
        );
        const vanePost = new THREE.Mesh(vanePostGeo, this.upgradeDarkMetalMat);
        vanePost.position.set(0.25, yBase + 0.12, 0.12);
        const vaneHub = new THREE.Group();
        vaneHub.name = 'lw-aux-spinner';
        vaneHub.userData.spinAxis = 'z';
        vaneHub.position.set(0.25, yBase + 0.22, 0.138);
        const bladeA = new THREE.Mesh(vaneCrossGeo, this.upgradeCanvasMat);
        bladeA.rotation.z = Math.PI / 4;
        const bladeB = new THREE.Mesh(vaneCrossGeo, this.upgradeCanvasMat);
        bladeB.rotation.z = -Math.PI / 4;
        vaneHub.add(bladeA, bladeB);

        group.add(barn, barnRoof, barnWin, vanePost, vaneHub);
      }

      return group;
    }

    // ==================== MOINHO: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-mill') {
      const sackGeo = this.getSharedUpgradeGeo(
        'mill-flour-sack',
        () => new THREE.CylinderGeometry(0.022, 0.026, 0.038, 6)
      );
      const s1 = new THREE.Mesh(sackGeo, this.upgradeCanvasMat);
      s1.position.set(0.16, yBase + 0.019, 0.19);
      const s2 = new THREE.Mesh(sackGeo, this.upgradeCanvasMat);
      s2.position.set(0.21, yBase + 0.019, 0.16);
      group.add(s1, s2);

      if (level >= 2) {
        // Moinho II — Moagem Aprimorada: base de pedra, ala de ensacamento e moega
        const plinthGeo = this.getSharedUpgradeGeo(
          'tier-plinth',
          () => new THREE.CylinderGeometry(0.41, 0.44, 0.048, 6)
        );
        const plinth = new THREE.Mesh(plinthGeo, this.upgradeStoneMat);
        plinth.position.set(0, plinthY + 0.018, 0);

        const wingGeo = this.getSharedUpgradeGeo(
          'tier-annex',
          () => new THREE.BoxGeometry(0.16, 0.14, 0.16)
        );
        const wingRoofGeo = this.getSharedUpgradeGeo(
          'tier-annex-roof',
          () => new THREE.ConeGeometry(0.135, 0.1, 4)
        );
        const wing = new THREE.Mesh(wingGeo, this.upgradeStoneMat);
        wing.position.set(0.24, yBase + 0.075, -0.12);
        const wingRoof = new THREE.Mesh(wingRoofGeo, this.upgradeRoofMat);
        wingRoof.position.set(0.24, yBase + 0.195, -0.12);
        wingRoof.rotation.y = Math.PI / 4;

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const wingWin = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        wingWin.position.set(0.24, yBase + 0.085, -0.036);
        group.add(plinth, wing, wingRoof, wingWin);
      }

      if (level >= 3) {
        // Moinho III — Complexo Moageiro: torre auxiliar com velas cruzadas e galpão de farinha
        const towerGeo = this.getSharedUpgradeGeo(
          'mill-tower-aux',
          () => new THREE.CylinderGeometry(0.068, 0.082, 0.25, 6)
        );
        const capGeo = this.getSharedUpgradeGeo(
          'mill-tower-cap',
          () => new THREE.ConeGeometry(0.09, 0.11, 6)
        );
        const sailGeo = this.getSharedUpgradeGeo(
          'mill-sail-bar',
          () => new THREE.BoxGeometry(0.26, 0.03, 0.012)
        );
        const tower = new THREE.Mesh(towerGeo, this.upgradeStoneMat);
        tower.position.set(-0.22, yBase + 0.125, -0.17);
        const cap = new THREE.Mesh(capGeo, this.upgradeRoofMat);
        cap.position.set(-0.22, yBase + 0.305, -0.17);
        const auxSailHub = new THREE.Group();
        auxSailHub.name = 'lw-aux-spinner';
        auxSailHub.userData.spinAxis = 'z';
        auxSailHub.position.set(-0.22, yBase + 0.24, -0.085);
        const sail1 = new THREE.Mesh(sailGeo, this.upgradeCanvasMat);
        sail1.rotation.z = Math.PI / 4;
        const sail2 = new THREE.Mesh(sailGeo, this.upgradeCanvasMat);
        sail2.rotation.z = -Math.PI / 4;
        auxSailHub.add(sail1, sail2);
        const finialGeo = this.getSharedUpgradeGeo(
          'mod-finial-sm',
          () => new THREE.OctahedronGeometry(0.024, 0)
        );
        const crest = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
        crest.position.set(-0.22, yBase + 0.375, -0.17);
        group.add(tower, cap, auxSailHub, crest);
      }

      return group;
    }

    // ==================== MOINHO FLUVIAL: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-watermill') {
      const dockPostGeo = this.getSharedUpgradeGeo(
        'wm-dock-post',
        () => new THREE.CylinderGeometry(0.015, 0.018, 0.1, 5)
      );
      const dockBeamGeo = this.getSharedUpgradeGeo(
        'wm-dock-beam',
        () => new THREE.BoxGeometry(0.14, 0.018, 0.05)
      );
      const dPost = new THREE.Mesh(dockPostGeo, this.upgradeTimberMat);
      dPost.position.set(0.2, yBase + 0.05, 0.18);
      const dBeam = new THREE.Mesh(dockBeamGeo, this.upgradeTimberMat);
      dBeam.position.set(0.16, yBase + 0.024, 0.2);
      group.add(dPost, dBeam);

      if (level >= 2) {
        // Moinho Fluvial II — Roda Dupla: píer em pedra + roda d'água lateral dupla + passadiço
        const pierGeo = this.getSharedUpgradeGeo(
          'wm-stone-pier',
          () => new THREE.BoxGeometry(0.14, 0.08, 0.26)
        );
        const wheelRimGeo = this.getSharedUpgradeGeo(
          'wm-wheel-drum',
          () => new THREE.CylinderGeometry(0.095, 0.095, 0.036, 10)
        );
        const hubGeo = this.getSharedUpgradeGeo(
          'wm-wheel-hub',
          () => new THREE.CylinderGeometry(0.024, 0.024, 0.075, 6)
        );
        const pier = new THREE.Mesh(pierGeo, this.upgradeStoneMat);
        pier.position.set(0.24, yBase + 0.035, -0.04);
        const paddleGeo = this.getSharedUpgradeGeo(
          'wm-wheel-paddle',
          () => new THREE.BoxGeometry(0.044, 0.205, 0.016)
        );
        const dblWheelHub = new THREE.Group();
        dblWheelHub.name = 'lw-aux-spinner';
        dblWheelHub.userData.spinAxis = 'x';
        dblWheelHub.position.set(0.32, yBase + 0.095, -0.04);
        const wheelOuter = new THREE.Mesh(wheelRimGeo, this.upgradeTimberMat);
        wheelOuter.position.set(0, 0, 0.06);
        wheelOuter.rotation.z = Math.PI / 2;
        const wheelInner = new THREE.Mesh(wheelRimGeo, this.upgradeTimberMat);
        wheelInner.position.set(0, 0, -0.06);
        wheelInner.rotation.z = Math.PI / 2;
        const hub = new THREE.Mesh(hubGeo, this.upgradeDarkMetalMat);
        hub.rotation.z = Math.PI / 2;
        const paddleA = new THREE.Mesh(paddleGeo, this.upgradeDarkMetalMat);
        paddleA.position.set(0, 0, 0.06);
        const paddleB = new THREE.Mesh(paddleGeo, this.upgradeDarkMetalMat);
        paddleB.position.set(0, 0, 0.06);
        paddleB.rotation.x = Math.PI / 2;
        dblWheelHub.add(wheelOuter, wheelInner, hub, paddleA, paddleB);
        group.add(pier, dblWheelHub);
      }

      if (level >= 3) {
        // Moinho Fluvial III — Complexo Hidráulico: aqueduto com água + torre de turbina + farol de comportas
        const aqBaseGeo = this.getSharedUpgradeGeo(
          'wm-aq-base',
          () => new THREE.BoxGeometry(0.082, 0.11, 0.28)
        );
        const aqWaterGeo = this.getSharedUpgradeGeo(
          'wm-aq-water',
          () => new THREE.BoxGeometry(0.052, 0.022, 0.268)
        );
        const aqBase = new THREE.Mesh(aqBaseGeo, this.upgradeStoneMat);
        aqBase.position.set(-0.24, yBase + 0.055, -0.1);
        const aqWater = new THREE.Mesh(aqWaterGeo, this.waterMat);
        aqWater.position.set(-0.24, yBase + 0.115, -0.1);

        const turretGeo = this.getSharedUpgradeGeo(
          'wm-turret',
          () => new THREE.CylinderGeometry(0.068, 0.082, 0.22, 6)
        );
        const roofGeo = this.getSharedUpgradeGeo(
          'wm-turret-roof',
          () => new THREE.ConeGeometry(0.09, 0.1, 6)
        );
        const turret = new THREE.Mesh(turretGeo, this.upgradeStoneMat);
        turret.position.set(-0.22, yBase + 0.18, -0.2);
        const roof = new THREE.Mesh(roofGeo, this.upgradeRoofMat);
        roof.position.set(-0.22, yBase + 0.34, -0.2);

        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const sluiceBeacon = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        sluiceBeacon.position.set(-0.22, yBase + 0.405, -0.2);
        group.add(aqBase, aqWater, turret, roof, sluiceBeacon);
      }

      return group;
    }

    // ==================== PORTO: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-port') {
      const crateGeo = this.getSharedUpgradeGeo(
        'port-crate',
        () => new THREE.BoxGeometry(0.044, 0.038, 0.044)
      );
      const bollardGeo = this.getSharedUpgradeGeo(
        'port-bollard',
        () => new THREE.CylinderGeometry(0.015, 0.019, 0.05, 6)
      );
      const crate = new THREE.Mesh(crateGeo, this.upgradeTimberMat);
      crate.position.set(0.19, yBase + 0.02, 0.17);
      const bollard = new THREE.Mesh(bollardGeo, this.upgradeDarkMetalMat);
      bollard.position.set(-0.18, yBase + 0.025, 0.26);
      group.add(crate, bollard);

      if (level >= 2) {
        // Porto II — Cais Comercial: extensão de cais, galpão aduaneiro e guindaste portuário
        const pierDeckGeo = this.getSharedUpgradeGeo(
          'port-pier-deck',
          () => new THREE.BoxGeometry(0.24, 0.024, 0.13)
        );
        const shedGeo = this.getSharedUpgradeGeo(
          'port-shed-body',
          () => new THREE.BoxGeometry(0.15, 0.11, 0.12)
        );
        const shedRoofGeo = this.getSharedUpgradeGeo(
          'port-shed-roof',
          () => new THREE.ConeGeometry(0.115, 0.08, 4)
        );
        const craneMastGeo = this.getSharedUpgradeGeo(
          'port-crane-mast',
          () => new THREE.CylinderGeometry(0.015, 0.02, 0.21, 5)
        );
        const craneBoomGeo = this.getSharedUpgradeGeo(
          'port-crane-boom',
          () => new THREE.BoxGeometry(0.15, 0.018, 0.018)
        );

        const deck = new THREE.Mesh(pierDeckGeo, this.upgradeTimberMat);
        deck.position.set(0.16, yBase + 0.01, 0.23);
        const shed = new THREE.Mesh(shedGeo, this.upgradeStoneMat);
        shed.position.set(0.24, yBase + 0.055, -0.13);
        const shedRoof = new THREE.Mesh(shedRoofGeo, this.upgradeRoofMat);
        shedRoof.position.set(0.24, yBase + 0.15, -0.13);
        shedRoof.rotation.y = Math.PI / 4;
        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const shedWin = new THREE.Mesh(winGeo, this.commerceGoldGlowMat);
        shedWin.position.set(0.24, yBase + 0.068, -0.068);

        const cranePivot = new THREE.Group();
        cranePivot.name = 'lw-port-crane';
        cranePivot.position.set(0.22, yBase, 0.21);
        const mast = new THREE.Mesh(craneMastGeo, this.upgradeTimberMat);
        mast.position.set(0, 0.11, 0);
        const boom = new THREE.Mesh(craneBoomGeo, this.upgradeDarkMetalMat);
        boom.position.set(0.04, 0.2, 0.04);
        boom.rotation.z = 0.28;
        boom.rotation.y = -0.35;
        cranePivot.add(mast, boom);
        group.add(deck, shed, shedRoof, shedWin, cranePivot);
      }

      if (level >= 3) {
        // Porto III — Porto Franco: farol portuário em pedra com cúpula iluminada e molhe nobre
        const lhBodyGeo = this.getSharedUpgradeGeo(
          'port-lh-body',
          () => new THREE.CylinderGeometry(0.056, 0.076, 0.3, 8)
        );
        const lhLensGeo = this.getSharedUpgradeGeo(
          'port-lh-lens',
          () => new THREE.CylinderGeometry(0.044, 0.044, 0.055, 8)
        );
        const lhCapGeo = this.getSharedUpgradeGeo(
          'port-lh-cap',
          () => new THREE.ConeGeometry(0.068, 0.075, 8)
        );
        const lhBody = new THREE.Mesh(lhBodyGeo, this.upgradeStoneMat);
        lhBody.position.set(-0.24, yBase + 0.15, -0.18);
        const lhLens = new THREE.Mesh(lhLensGeo, this.commerceGoldGlowMat);
        lhLens.position.set(-0.24, yBase + 0.325, -0.18);
        const lhCap = new THREE.Mesh(lhCapGeo, this.upgradeRoofMat);
        lhCap.position.set(-0.24, yBase + 0.39, -0.18);
        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.28, 0.18);
        group.add(lhBody, lhLens, lhCap, crest);
      }

      return group;
    }

    // ==================== CASA: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-house') {
      // Nv. I+: alpendre de madeira e jardineira doméstica
      const stoopGeo = this.getSharedUpgradeGeo(
        'house-stoop',
        () => new THREE.BoxGeometry(0.11, 0.022, 0.065)
      );
      const boxPlanterGeo = this.getSharedUpgradeGeo(
        'house-planter',
        () => new THREE.BoxGeometry(0.082, 0.028, 0.036)
      );
      const shrubGeo = this.getSharedUpgradeGeo(
        'house-shrub',
        () => new THREE.SphereGeometry(0.024, 6, 5)
      );
      const stoop = new THREE.Mesh(stoopGeo, this.upgradeTimberMat);
      stoop.position.set(0, yBase + 0.011, 0.205);
      const planter = new THREE.Mesh(boxPlanterGeo, this.upgradeTimberMat);
      planter.position.set(0.145, yBase + 0.014, 0.165);
      const shrub = new THREE.Mesh(shrubGeo, this.upgradeFoliageMat);
      shrub.position.set(0.145, yBase + 0.034, 0.165);
      group.add(stoop, planter, shrub);

      if (level >= 2) {
        // Casa II — Casa Ampliada: base em pedra, chaminé de alvenaria e anexo familiar iluminado
        const plinthGeo = this.getSharedUpgradeGeo(
          'house-plinth',
          () => new THREE.CylinderGeometry(0.35, 0.38, 0.036, 6)
        );
        const plinth = new THREE.Mesh(plinthGeo, this.upgradeStoneMat);
        plinth.position.set(0, plinthY + 0.015, 0);

        const wingGeo = this.getSharedUpgradeGeo(
          'house-wing-body',
          () => new THREE.BoxGeometry(0.145, 0.125, 0.13)
        );
        const wingRoofGeo = this.getSharedUpgradeGeo(
          'house-wing-roof',
          () => new THREE.ConeGeometry(0.116, 0.088, 4)
        );
        const chimneyGeo = this.getSharedUpgradeGeo(
          'house-chimney',
          () => new THREE.BoxGeometry(0.042, 0.18, 0.042)
        );
        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const wing = new THREE.Mesh(wingGeo, this.upgradeCanvasMat);
        wing.position.set(0.22, yBase + 0.064, -0.09);
        const wingRoof = new THREE.Mesh(wingRoofGeo, this.upgradeRoofMat);
        wingRoof.position.set(0.22, yBase + 0.17, -0.09);
        wingRoof.rotation.y = Math.PI / 4;
        const chimney = new THREE.Mesh(chimneyGeo, this.upgradeStoneMat);
        chimney.position.set(-0.14, yBase + 0.14, -0.14);
        const wingWin = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        wingWin.position.set(0.22, yBase + 0.072, -0.022);
        group.add(plinth, wing, wingRoof, chimney, wingWin);
      }

      if (level >= 3) {
        // Casa III — Casa Urbana: sobrado em enxaimel, varanda com balaustrada e lampião de calçada
        const loftGeo = this.getSharedUpgradeGeo(
          'house-loft-body',
          () => new THREE.BoxGeometry(0.175, 0.115, 0.155)
        );
        const loftRoofGeo = this.getSharedUpgradeGeo(
          'house-loft-roof',
          () => new THREE.ConeGeometry(0.142, 0.105, 4)
        );
        const balconyGeo = this.getSharedUpgradeGeo(
          'house-balcony',
          () => new THREE.BoxGeometry(0.15, 0.024, 0.056)
        );
        const loft = new THREE.Mesh(loftGeo, this.upgradeTimberMat);
        loft.position.set(-0.08, yBase + 0.185, -0.06);
        const loftRoof = new THREE.Mesh(loftRoofGeo, this.upgradeRoofMat);
        loftRoof.position.set(-0.08, yBase + 0.295, -0.06);
        loftRoof.rotation.y = Math.PI / 4;
        const balcony = new THREE.Mesh(balconyGeo, this.upgradeTimberMat);
        balcony.position.set(-0.08, yBase + 0.15, 0.036);

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const upperWin = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        upperWin.position.set(-0.08, yBase + 0.2, 0.02);

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const streetPost = new THREE.Mesh(postGeo, this.upgradeDarkMetalMat);
        streetPost.position.set(0.24, yBase + 0.07, 0.22);
        const streetOrb = new THREE.Mesh(orbGeo, this.nightLanternGlowMat);
        streetOrb.position.set(0.24, yBase + 0.15, 0.22);

        const finialGeo = this.getSharedUpgradeGeo(
          'mod-finial-sm',
          () => new THREE.OctahedronGeometry(0.024, 0)
        );
        const vane = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
        vane.position.set(-0.08, yBase + 0.36, -0.06);
        group.add(loft, loftRoof, balcony, upperWin, streetPost, streetOrb, vane);
      }

      return group;
    }

    // ==================== VILA: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'building-village') {
      // Nv. I+: marco comunitário e barris de suprimentos
      const signPostGeo = this.getSharedUpgradeGeo(
        'village-sign-post',
        () => new THREE.CylinderGeometry(0.012, 0.015, 0.15, 5)
      );
      const signBoardGeo = this.getSharedUpgradeGeo(
        'village-sign-board',
        () => new THREE.BoxGeometry(0.075, 0.036, 0.014)
      );
      const crateGeo = this.getSharedUpgradeGeo(
        'port-crate',
        () => new THREE.BoxGeometry(0.044, 0.038, 0.044)
      );
      const signPost = new THREE.Mesh(signPostGeo, this.upgradeTimberMat);
      signPost.position.set(0.18, yBase + 0.075, 0.22);
      const signBoard = new THREE.Mesh(signBoardGeo, this.upgradeGoldMat);
      signBoard.position.set(0.18, yBase + 0.135, 0.22);
      const supplyCrate = new THREE.Mesh(crateGeo, this.upgradeTimberMat);
      supplyCrate.position.set(-0.18, yBase + 0.02, 0.22);
      group.add(signPost, signBoard, supplyCrate);

      if (level >= 2) {
        // Vila II — Vila Próspera: praça calçada em pedra, casa satélite e tenda comunitária
        const cobbleGeo = this.getSharedUpgradeGeo(
          'village-cobble-pad',
          () => new THREE.CylinderGeometry(0.4, 0.43, 0.034, 6)
        );
        const cobble = new THREE.Mesh(cobbleGeo, this.upgradeStoneMat);
        cobble.position.set(0, plinthY + 0.016, 0);
        group.add(cobble);

        const houseTemplate = this.modelCache.get('unit-house');
        if (houseTemplate) {
          const cottage = houseTemplate.clone(true);
          this.applyOwnerMaterials(cottage, owner, false);
          cottage.scale.setScalar(0.56);
          cottage.position.set(0.24, yBase, -0.14);
          cottage.rotation.y = -Math.PI / 5;
          group.add(cottage);
        } else {
          const cotGeo = this.getSharedUpgradeGeo(
            'village-cottage',
            () => new THREE.BoxGeometry(0.13, 0.105, 0.12)
          );
          const cotRoofGeo = this.getSharedUpgradeGeo(
            'village-cottage-roof',
            () => new THREE.ConeGeometry(0.105, 0.08, 4)
          );
          const cot = new THREE.Mesh(cotGeo, this.upgradeCanvasMat);
          cot.position.set(0.24, yBase + 0.054, -0.14);
          const cotRoof = new THREE.Mesh(cotRoofGeo, this.upgradeRoofMat);
          cotRoof.position.set(0.24, yBase + 0.142, -0.14);
          cotRoof.rotation.y = Math.PI / 4;
          group.add(cot, cotRoof);
        }

        const canopyGeo = this.getSharedUpgradeGeo(
          'village-stall-canopy',
          () => new THREE.BoxGeometry(0.13, 0.018, 0.09)
        );
        const rackPostGeo = this.getSharedUpgradeGeo(
          'cabin-rack-post',
          () => new THREE.BoxGeometry(0.016, 0.09, 0.016)
        );
        const p1 = new THREE.Mesh(rackPostGeo, this.upgradeTimberMat);
        p1.position.set(0.16, yBase + 0.045, 0.11);
        const p2 = new THREE.Mesh(rackPostGeo, this.upgradeTimberMat);
        p2.position.set(0.26, yBase + 0.045, 0.11);
        const canopy = new THREE.Mesh(canopyGeo, this.upgradeRoofMat);
        canopy.position.set(0.21, yBase + 0.094, 0.11);
        canopy.rotation.x = 0.2;

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const lampPost = new THREE.Mesh(postGeo, this.upgradeTimberMat);
        lampPost.position.set(0.28, yBase + 0.07, 0.2);
        const lampOrb = new THREE.Mesh(orbGeo, this.nightLanternGlowMat);
        lampOrb.position.set(0.28, yBase + 0.15, 0.2);
        group.add(p1, p2, canopy, lampPost, lampOrb);
      }

      if (level >= 3) {
        // Vila III — Vila Central: casa comunal com cumeeira dourada, segunda casa satélite e feiras iluminadas
        const guildGeo = this.getSharedUpgradeGeo(
          'village-guild-hall',
          () => new THREE.BoxGeometry(0.165, 0.155, 0.15)
        );
        const guildRoofGeo = this.getSharedUpgradeGeo(
          'village-guild-roof',
          () => new THREE.ConeGeometry(0.138, 0.115, 4)
        );
        const guild = new THREE.Mesh(guildGeo, this.upgradeStoneMat);
        guild.position.set(-0.23, yBase + 0.08, -0.17);
        const guildRoof = new THREE.Mesh(guildRoofGeo, this.upgradeRoofMat);
        guildRoof.position.set(-0.23, yBase + 0.212, -0.17);
        guildRoof.rotation.y = Math.PI / 4;

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const guildWin = new THREE.Mesh(winGeo, this.commerceGoldGlowMat);
        guildWin.position.set(-0.23, yBase + 0.095, -0.092);

        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.31, 0.18);

        const finialGeo = this.getSharedUpgradeGeo(
          'mod-finial-sm',
          () => new THREE.OctahedronGeometry(0.024, 0)
        );
        const spireFinial = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
        spireFinial.position.set(-0.23, yBase + 0.28, -0.17);

        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const guildOrb = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        guildOrb.position.set(0.24, yBase + 0.19, -0.14);
        group.add(guild, guildRoof, guildWin, crest, spireFinial, guildOrb);
      }

      return group;
    }

    // ==================== MANSÃO: EVOLUÇÃO VISUAL Nv I–III ====================
    if (assetName === 'unit-mansion') {
      // Nv. I+: pilares de entrada e sebes aparadas do solar
      const gateGeo = this.getSharedUpgradeGeo(
        'mansion-gatepost',
        () => new THREE.BoxGeometry(0.044, 0.11, 0.044)
      );
      const hedgeGeo = this.getSharedUpgradeGeo(
        'mansion-hedge',
        () => new THREE.BoxGeometry(0.095, 0.046, 0.044)
      );
      const gL = new THREE.Mesh(gateGeo, this.upgradeStoneMat);
      gL.position.set(-0.17, yBase + 0.055, 0.25);
      const gR = new THREE.Mesh(gateGeo, this.upgradeStoneMat);
      gR.position.set(0.17, yBase + 0.055, 0.25);
      const hFront = new THREE.Mesh(hedgeGeo, this.upgradeFoliageMat);
      hFront.position.set(0.19, yBase + 0.023, 0.18);
      group.add(gL, gR, hFront);

      if (level >= 2) {
        // Mansão II — Mansão Aristocrática: terraço em mármore, jardim formal e ala colunada
        const terraceGeo = this.getSharedUpgradeGeo(
          'mansion-terrace',
          () => new THREE.CylinderGeometry(0.41, 0.44, 0.036, 6)
        );
        const terrace = new THREE.Mesh(terraceGeo, this.upgradeStoneMat);
        terrace.position.set(0, plinthY + 0.016, 0);

        const wingGeo = this.getSharedUpgradeGeo(
          'mansion-portico-body',
          () => new THREE.BoxGeometry(0.165, 0.145, 0.145)
        );
        const wingRoofGeo = this.getSharedUpgradeGeo(
          'mansion-portico-roof',
          () => new THREE.ConeGeometry(0.132, 0.095, 4)
        );
        const wing = new THREE.Mesh(wingGeo, this.upgradeCanvasMat);
        wing.position.set(0.24, yBase + 0.08, -0.09);
        const wingRoof = new THREE.Mesh(wingRoofGeo, this.upgradeRoofMat);
        wingRoof.position.set(0.24, yBase + 0.198, -0.09);
        wingRoof.rotation.y = Math.PI / 4;

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const wingWin = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        wingWin.position.set(0.24, yBase + 0.09, -0.015);

        const parterre = new THREE.Mesh(hedgeGeo, this.upgradeFoliageMat);
        parterre.position.set(-0.22, yBase + 0.034, 0.14);

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const post2 = new THREE.Mesh(postGeo, this.upgradeDarkMetalMat);
        post2.position.set(0.28, yBase + 0.075, 0.21);
        const orb2 = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        orb2.position.set(0.28, yBase + 0.155, 0.21);
        group.add(terrace, wing, wingRoof, wingWin, parterre, post2, orb2);
      }

      if (level >= 3) {
        // Mansão III — Solar Nobre: belvedere senhorial com cúpula dourada, espelho d'água e alas nobres
        const belvBodyGeo = this.getSharedUpgradeGeo(
          'mansion-belv-body',
          () => new THREE.CylinderGeometry(0.09, 0.105, 0.23, 8)
        );
        const belvDomeGeo = this.getSharedUpgradeGeo(
          'mansion-belv-dome',
          () => new THREE.SphereGeometry(0.088, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.55)
        );
        const belvBody = new THREE.Mesh(belvBodyGeo, this.upgradeStoneMat);
        belvBody.position.set(-0.21, yBase + 0.135, -0.17);
        const belvDome = new THREE.Mesh(belvDomeGeo, this.upgradeGoldMat);
        belvDome.position.set(-0.21, yBase + 0.248, -0.17);

        const finialGeo = this.getSharedUpgradeGeo(
          'tier4-finial',
          () => new THREE.OctahedronGeometry(0.05, 0)
        );
        const crown = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
        crown.scale.setScalar(0.62);
        crown.position.set(-0.21, yBase + 0.36, -0.17);

        const poolRimGeo = this.getSharedUpgradeGeo(
          'mansion-pool-rim',
          () => new THREE.CylinderGeometry(0.088, 0.095, 0.032, 8)
        );
        const poolWaterGeo = this.getSharedUpgradeGeo(
          'mansion-pool-water',
          () => new THREE.CylinderGeometry(0.072, 0.072, 0.016, 8)
        );
        const poolRim = new THREE.Mesh(poolRimGeo, this.upgradeStoneMat);
        poolRim.position.set(0, yBase + 0.032, 0.25);
        const poolWater = new THREE.Mesh(poolWaterGeo, this.waterMat);
        poolWater.position.set(0, yBase + 0.044, 0.25);

        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.34, 0.17);

        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const belvLight = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        belvLight.position.set(-0.21, yBase + 0.27, -0.075);
        group.add(belvBody, belvDome, crown, poolRim, poolWater, crest, belvLight);
      }

      return group;
    }

    // Bespoke Nv I–III evolution for Mercado (building-market)
    if (assetName === 'building-market') {
      const crateGeo = this.getSharedUpgradeGeo(
        'market-crate',
        () => new THREE.BoxGeometry(0.068, 0.058, 0.068)
      );
      const crateA = new THREE.Mesh(crateGeo, this.upgradeTimberMat);
      crateA.position.set(0.24, yBase + 0.032, 0.16);
      const crateB = new THREE.Mesh(crateGeo, this.upgradeCanvasMat);
      crateB.scale.set(0.85, 0.85, 0.85);
      crateB.position.set(-0.23, yBase + 0.028, 0.18);
      group.add(crateA, crateB);

      if (level >= 2) {
        // Mercado II — Mercado Ampliado: praça calçada, bancas cobertas com toldos e lanterna dourada
        const plazaGeo = this.getSharedUpgradeGeo(
          'market-plaza',
          () => new THREE.CylinderGeometry(0.41, 0.44, 0.034, 6)
        );
        const plaza = new THREE.Mesh(plazaGeo, this.upgradeStoneMat);
        plaza.position.set(0, plinthY + 0.016, 0);

        const stallBaseGeo = this.getSharedUpgradeGeo(
          'market-stall-base',
          () => new THREE.BoxGeometry(0.145, 0.056, 0.095)
        );
        const awningGeo = this.getSharedUpgradeGeo(
          'market-stall-awning',
          () => new THREE.BoxGeometry(0.165, 0.022, 0.115)
        );
        const stallPostGeo = this.getSharedUpgradeGeo(
          'market-stall-post',
          () => new THREE.CylinderGeometry(0.009, 0.011, 0.11, 5)
        );

        const stallL = new THREE.Mesh(stallBaseGeo, this.upgradeTimberMat);
        stallL.position.set(-0.25, yBase + 0.044, -0.06);
        const awningL = new THREE.Mesh(awningGeo, this.upgradeRoofMat);
        awningL.position.set(-0.25, yBase + 0.125, -0.06);
        awningL.rotation.z = 0.14;
        const spL1 = new THREE.Mesh(stallPostGeo, this.upgradeTimberMat);
        spL1.position.set(-0.31, yBase + 0.072, -0.02);
        const spL2 = new THREE.Mesh(stallPostGeo, this.upgradeTimberMat);
        spL2.position.set(-0.19, yBase + 0.072, -0.02);

        const stallR = new THREE.Mesh(stallBaseGeo, this.upgradeTimberMat);
        stallR.position.set(0.25, yBase + 0.044, -0.06);
        const awningR = new THREE.Mesh(awningGeo, this.upgradeCanvasMat);
        awningR.position.set(0.25, yBase + 0.125, -0.06);
        awningR.rotation.z = -0.14;
        const spR1 = new THREE.Mesh(stallPostGeo, this.upgradeTimberMat);
        spR1.position.set(0.31, yBase + 0.072, -0.02);
        const spR2 = new THREE.Mesh(stallPostGeo, this.upgradeTimberMat);
        spR2.position.set(0.19, yBase + 0.072, -0.02);

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const lampPost = new THREE.Mesh(postGeo, this.upgradeDarkMetalMat);
        lampPost.position.set(0.26, yBase + 0.075, 0.22);
        const lampOrb = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        lampOrb.position.set(0.26, yBase + 0.158, 0.22);

        group.add(
          plaza,
          stallL,
          awningL,
          spL1,
          spL2,
          stallR,
          awningR,
          spR1,
          spR2,
          lampPost,
          lampOrb
        );
      }

      if (level >= 3) {
        // Mercado III — Grande Mercado / Casa da Guilda: galeria mercantil, cúpula dourada e fachada iluminada
        const guildBodyGeo = this.getSharedUpgradeGeo(
          'market-guild-body',
          () => new THREE.BoxGeometry(0.18, 0.165, 0.14)
        );
        const guildRoofGeo = this.getSharedUpgradeGeo(
          'market-guild-roof',
          () => new THREE.ConeGeometry(0.145, 0.105, 4)
        );
        const guildBody = new THREE.Mesh(guildBodyGeo, this.upgradeStoneMat);
        guildBody.position.set(0, yBase + 0.105, -0.24);
        const guildRoof = new THREE.Mesh(guildRoofGeo, this.upgradeRoofMat);
        guildRoof.position.set(0, yBase + 0.238, -0.24);
        guildRoof.rotation.y = Math.PI / 4;

        const cupolaGeo = this.getSharedUpgradeGeo(
          'market-cupola-body',
          () => new THREE.CylinderGeometry(0.052, 0.06, 0.095, 8)
        );
        const cupolaDomeGeo = this.getSharedUpgradeGeo(
          'market-cupola-dome',
          () => new THREE.SphereGeometry(0.056, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
        );
        const cupola = new THREE.Mesh(cupolaGeo, this.upgradeCanvasMat);
        cupola.position.set(0, yBase + 0.29, -0.24);
        const dome = new THREE.Mesh(cupolaDomeGeo, this.upgradeGoldMat);
        dome.position.set(0, yBase + 0.335, -0.24);

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const gWin1 = new THREE.Mesh(winGeo, this.commerceGoldGlowMat);
        gWin1.position.set(-0.045, yBase + 0.125, -0.165);
        const gWin2 = new THREE.Mesh(winGeo, this.commerceGoldGlowMat);
        gWin2.position.set(0.045, yBase + 0.125, -0.165);

        const trimGeo = this.getSharedUpgradeGeo(
          'market-gold-trim',
          () => new THREE.BoxGeometry(0.24, 0.024, 0.032)
        );
        const trim = new THREE.Mesh(trimGeo, this.upgradeGoldMat);
        trim.position.set(0, yBase + 0.195, -0.172);

        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const lampPostL = new THREE.Mesh(postGeo, this.upgradeDarkMetalMat);
        lampPostL.position.set(-0.26, yBase + 0.075, 0.22);
        const lampOrbL = new THREE.Mesh(orbGeo, this.commerceGoldGlowMat);
        lampOrbL.position.set(-0.26, yBase + 0.158, 0.22);

        group.add(guildBody, guildRoof, cupola, dome, gWin1, gWin2, trim, lampPostL, lampOrbL);
      }

      return group;
    }

    // Bespoke Nv I–III evolution for Mina (building-mine)
    if (assetName === 'building-mine') {
      const oreRockGeo = this.getSharedUpgradeGeo(
        'mine-ore-rock',
        () => new THREE.DodecahedronGeometry(0.052, 0)
      );
      const rockA = new THREE.Mesh(oreRockGeo, this.upgradeDarkMetalMat);
      rockA.position.set(-0.24, yBase + 0.036, 0.16);
      group.add(rockA);

      if (level >= 2) {
        // Mina II — Poço Escorado: muro de contenção, pórtico de madeira com roldana, trilho e vagonete
        const retainGeo = this.getSharedUpgradeGeo(
          'mine-retaining',
          () => new THREE.BoxGeometry(0.24, 0.068, 0.072)
        );
        const retain = new THREE.Mesh(retainGeo, this.upgradeStoneMat);
        retain.position.set(0, yBase + 0.034, -0.25);

        const legGeo = this.getSharedUpgradeGeo(
          'mine-shaft-leg',
          () => new THREE.BoxGeometry(0.024, 0.25, 0.024)
        );
        const beamGeo = this.getSharedUpgradeGeo(
          'mine-shaft-beam',
          () => new THREE.BoxGeometry(0.16, 0.024, 0.032)
        );
        const pulleyGeo = this.getSharedUpgradeGeo(
          'mine-pulley-wheel',
          () => new THREE.CylinderGeometry(0.044, 0.044, 0.02, 10)
        );
        const legL = new THREE.Mesh(legGeo, this.upgradeTimberMat);
        legL.position.set(0.2, yBase + 0.125, -0.14);
        legL.rotation.z = -0.14;
        const legR = new THREE.Mesh(legGeo, this.upgradeTimberMat);
        legR.position.set(0.3, yBase + 0.125, -0.14);
        legR.rotation.z = 0.14;
        const beam = new THREE.Mesh(beamGeo, this.upgradeTimberMat);
        beam.position.set(0.25, yBase + 0.242, -0.14);
        const pulley = new THREE.Mesh(pulleyGeo, this.upgradeDarkMetalMat);
        pulley.rotation.x = Math.PI / 2;
        pulley.position.set(0.25, yBase + 0.215, -0.14);

        const railGeo = this.getSharedUpgradeGeo(
          'mine-rail',
          () => new THREE.BoxGeometry(0.26, 0.014, 0.042)
        );
        const cartGeo = this.getSharedUpgradeGeo(
          'mine-cart',
          () => new THREE.BoxGeometry(0.085, 0.056, 0.062)
        );
        const rail = new THREE.Mesh(railGeo, this.upgradeDarkMetalMat);
        rail.position.set(0.12, yBase + 0.012, 0.2);
        const cart = new THREE.Mesh(cartGeo, this.upgradeDarkMetalMat);
        cart.position.set(0.19, yBase + 0.048, 0.2);

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const post = new THREE.Mesh(postGeo, this.upgradeTimberMat);
        post.position.set(-0.24, yBase + 0.072, 0.22);
        const orb = new THREE.Mesh(orbGeo, this.nightLanternGlowMat);
        orb.position.set(-0.24, yBase + 0.152, 0.22);

        group.add(retain, legL, legR, beam, pulley, rail, cart, post, orb);
      }

      if (level >= 3) {
        // Mina III — Complexo Minerador: torre metálica de extração, silo de minério, calha e faróis noturnos
        const derrickGeo = this.getSharedUpgradeGeo(
          'mine-iron-derrick',
          () => new THREE.CylinderGeometry(0.045, 0.095, 0.31, 4)
        );
        const derrick = new THREE.Mesh(derrickGeo, this.upgradeDarkMetalMat);
        derrick.position.set(0.25, yBase + 0.165, -0.14);
        derrick.rotation.y = Math.PI / 4;

        const hopperGeo = this.getSharedUpgradeGeo(
          'mine-hopper-body',
          () => new THREE.BoxGeometry(0.14, 0.15, 0.13)
        );
        const chuteGeo = this.getSharedUpgradeGeo(
          'mine-hopper-chute',
          () => new THREE.BoxGeometry(0.055, 0.12, 0.045)
        );
        const hopper = new THREE.Mesh(hopperGeo, this.upgradeStoneMat);
        hopper.position.set(-0.23, yBase + 0.095, -0.12);
        const chute = new THREE.Mesh(chuteGeo, this.upgradeDarkMetalMat);
        chute.position.set(-0.16, yBase + 0.075, -0.05);
        chute.rotation.z = -0.58;

        const stockpile = new THREE.Mesh(oreRockGeo, this.upgradeGoldMat);
        stockpile.scale.set(1.25, 0.9, 1.25);
        stockpile.position.set(-0.14, yBase + 0.042, 0.18);

        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const topBeacon = new THREE.Mesh(orbGeo, this.windowWarmGlowMat);
        topBeacon.position.set(0.25, yBase + 0.335, -0.14);
        const hopperLamp = new THREE.Mesh(orbGeo, this.nightLanternGlowMat);
        hopperLamp.position.set(-0.23, yBase + 0.19, -0.05);

        group.add(derrick, hopper, chute, stockpile, topBeacon, hopperLamp);
      }

      return group;
    }

    // Bespoke Nv I–III evolution for Fundição (building-smelter)
    if (assetName === 'building-smelter') {
      const emberGeo = this.getSharedUpgradeGeo(
        'smelter-ember-bed',
        () => new THREE.CylinderGeometry(0.058, 0.072, 0.028, 7)
      );
      const emberBed = new THREE.Mesh(emberGeo, this.upgradeEmberMat);
      emberBed.position.set(0.19, yBase + 0.018, 0.18);
      group.add(emberBed);

      if (level >= 2) {
        // Fundição II — Alto-Forno: chaminé em alvenaria com cintas de ferro, carvoeira e fornalha incandescente
        const plinthGeo = this.getSharedUpgradeGeo(
          'smelter-plinth',
          () => new THREE.CylinderGeometry(0.4, 0.43, 0.038, 6)
        );
        const plinth = new THREE.Mesh(plinthGeo, this.upgradeStoneMat);
        plinth.position.set(0, plinthY + 0.016, 0);

        const stackBaseGeo = this.getSharedUpgradeGeo(
          'smelter-stack-base',
          () => new THREE.BoxGeometry(0.135, 0.125, 0.135)
        );
        const stackFlueGeo = this.getSharedUpgradeGeo(
          'smelter-stack-flue',
          () => new THREE.CylinderGeometry(0.046, 0.064, 0.26, 8)
        );
        const bandGeo = this.getSharedUpgradeGeo(
          'smelter-iron-band',
          () => new THREE.CylinderGeometry(0.058, 0.058, 0.018, 8)
        );
        const hearthGeo = this.getSharedUpgradeGeo(
          'smelter-hearth-glow',
          () => new THREE.BoxGeometry(0.072, 0.062, 0.022)
        );
        const stackBase = new THREE.Mesh(stackBaseGeo, this.upgradeStoneMat);
        stackBase.position.set(0.24, yBase + 0.08, -0.14);
        const stackFlue = new THREE.Mesh(stackFlueGeo, this.upgradeStoneMat);
        stackFlue.position.set(0.24, yBase + 0.255, -0.14);
        const band1 = new THREE.Mesh(bandGeo, this.upgradeDarkMetalMat);
        band1.position.set(0.24, yBase + 0.21, -0.14);
        const band2 = new THREE.Mesh(bandGeo, this.upgradeDarkMetalMat);
        band2.scale.set(0.88, 1, 0.88);
        band2.position.set(0.24, yBase + 0.31, -0.14);
        const hearth = new THREE.Mesh(hearthGeo, this.upgradeEmberMat);
        hearth.position.set(0.24, yBase + 0.065, -0.068);

        const bunkerGeo = this.getSharedUpgradeGeo(
          'smelter-bunker',
          () => new THREE.BoxGeometry(0.13, 0.065, 0.1)
        );
        const bunker = new THREE.Mesh(bunkerGeo, this.upgradeDarkMetalMat);
        bunker.position.set(-0.24, yBase + 0.05, 0.14);

        group.add(plinth, stackBase, stackFlue, band1, band2, hearth, bunker);
      }

      if (level >= 3) {
        // Fundição III — Fundição Industrial: chaminés gêmeas, nave de forja metálica, pórtico de lingotes e brilho intenso
        const stackFlueGeo = this.getSharedUpgradeGeo(
          'smelter-stack-flue',
          () => new THREE.CylinderGeometry(0.046, 0.064, 0.26, 8)
        );
        const bandGeo = this.getSharedUpgradeGeo(
          'smelter-iron-band',
          () => new THREE.CylinderGeometry(0.058, 0.058, 0.018, 8)
        );
        const twinStack = new THREE.Mesh(stackFlueGeo, this.upgradeDarkMetalMat);
        twinStack.scale.set(1.05, 1.18, 1.05);
        twinStack.position.set(-0.22, yBase + 0.22, -0.16);
        const twinBand = new THREE.Mesh(bandGeo, this.upgradeGoldMat);
        twinBand.position.set(-0.22, yBase + 0.31, -0.16);

        const hallGeo = this.getSharedUpgradeGeo(
          'smelter-hall-body',
          () => new THREE.BoxGeometry(0.19, 0.135, 0.145)
        );
        const hallRoofGeo = this.getSharedUpgradeGeo(
          'smelter-hall-roof',
          () => new THREE.BoxGeometry(0.21, 0.032, 0.165)
        );
        const hall = new THREE.Mesh(hallGeo, this.upgradeStoneMat);
        hall.position.set(-0.22, yBase + 0.088, -0.04);
        const hallRoof = new THREE.Mesh(hallRoofGeo, this.upgradeDarkMetalMat);
        hallRoof.position.set(-0.22, yBase + 0.168, -0.04);

        const forgeWinGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const fWin1 = new THREE.Mesh(forgeWinGeo, this.upgradeEmberMat);
        fWin1.position.set(-0.26, yBase + 0.095, 0.036);
        const fWin2 = new THREE.Mesh(forgeWinGeo, this.commerceGoldGlowMat);
        fWin2.position.set(-0.18, yBase + 0.095, 0.036);

        const flueGlowGeo = this.getSharedUpgradeGeo(
          'smelter-flue-glow',
          () => new THREE.CylinderGeometry(0.038, 0.038, 0.018, 8)
        );
        const glowTop1 = new THREE.Mesh(flueGlowGeo, this.upgradeEmberMat);
        glowTop1.position.set(0.24, yBase + 0.388, -0.14);
        const glowTop2 = new THREE.Mesh(flueGlowGeo, this.upgradeEmberMat);
        glowTop2.position.set(-0.22, yBase + 0.375, -0.16);

        group.add(twinStack, twinBand, hall, hallRoof, fWin1, fWin2, glowTop1, glowTop2);
      }

      return group;
    }

    // Bespoke Nv I–III evolution for Serraria (dirt-lumber)
    if (assetName === 'dirt-lumber') {
      const logGeo = this.getSharedUpgradeGeo(
        'lumber-log',
        () => new THREE.CylinderGeometry(0.026, 0.028, 0.18, 7)
      );
      const log1 = new THREE.Mesh(logGeo, this.upgradeTimberMat);
      log1.rotation.z = Math.PI / 2;
      log1.position.set(0.21, yBase + 0.026, 0.18);
      const log2 = new THREE.Mesh(logGeo, this.upgradeTimberMat);
      log2.rotation.z = Math.PI / 2;
      log2.position.set(0.21, yBase + 0.026, 0.13);
      group.add(log1, log2);

      if (level >= 2) {
        // Serraria II — Serraria Coberta: telheiro de corte, pilhas de tábuas serradas e lanterna de oficina
        const shedBodyGeo = this.getSharedUpgradeGeo(
          'lumber-shed-body',
          () => new THREE.BoxGeometry(0.18, 0.115, 0.13)
        );
        const shedRoofGeo = this.getSharedUpgradeGeo(
          'lumber-shed-roof',
          () => new THREE.BoxGeometry(0.21, 0.026, 0.155)
        );
        const shed = new THREE.Mesh(shedBodyGeo, this.upgradeTimberMat);
        shed.position.set(-0.22, yBase + 0.068, -0.12);
        const shedRoof = new THREE.Mesh(shedRoofGeo, this.upgradeRoofMat);
        shedRoof.position.set(-0.22, yBase + 0.138, -0.12);
        shedRoof.rotation.x = 0.16;

        const plankStackGeo = this.getSharedUpgradeGeo(
          'lumber-planks',
          () => new THREE.BoxGeometry(0.145, 0.062, 0.095)
        );
        const planks = new THREE.Mesh(plankStackGeo, this.upgradeCanvasMat);
        planks.position.set(0.22, yBase + 0.036, -0.14);

        const postGeo = this.getSharedUpgradeGeo(
          'lantern-post',
          () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
        );
        const orbGeo = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        const post = new THREE.Mesh(postGeo, this.upgradeTimberMat);
        post.position.set(-0.24, yBase + 0.072, 0.2);
        const orb = new THREE.Mesh(orbGeo, this.nightLanternGlowMat);
        orb.position.set(-0.24, yBase + 0.152, 0.2);

        group.add(shed, shedRoof, planks, post, orb);
      }

      if (level >= 3) {
        // Serraria III — Serraria Mecânica: galpão duplo, roda de serra metálica, calha de toras e janelas acesas
        const wingGeo = this.getSharedUpgradeGeo(
          'lumber-mill-wing',
          () => new THREE.BoxGeometry(0.185, 0.15, 0.145)
        );
        const wingRoofGeo = this.getSharedUpgradeGeo(
          'lumber-mill-roof',
          () => new THREE.ConeGeometry(0.15, 0.105, 4)
        );
        const wing = new THREE.Mesh(wingGeo, this.upgradeTimberMat);
        wing.position.set(0.22, yBase + 0.09, -0.12);
        const wingRoof = new THREE.Mesh(wingRoofGeo, this.upgradeRoofMat);
        wingRoof.position.set(0.22, yBase + 0.215, -0.12);
        wingRoof.rotation.y = Math.PI / 4;

        const wheelGeo = this.getSharedUpgradeGeo(
          'lumber-saw-wheel',
          () => new THREE.CylinderGeometry(0.068, 0.068, 0.024, 12)
        );
        const sawWheel = new THREE.Mesh(wheelGeo, this.upgradeDarkMetalMat);
        sawWheel.rotation.z = Math.PI / 2;
        sawWheel.position.set(0.325, yBase + 0.092, -0.12);

        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const w1 = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        w1.position.set(0.22, yBase + 0.095, -0.044);
        const w2 = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        w2.position.set(-0.22, yBase + 0.082, -0.05);

        const logTop = new THREE.Mesh(logGeo, this.upgradeTimberMat);
        logTop.rotation.z = Math.PI / 2;
        logTop.position.set(0.21, yBase + 0.068, 0.155);

        group.add(wing, wingRoof, sawWheel, w1, w2, logTop);
      }

      return group;
    }

    // ==================== UNIVERSIDADE: EVOLUÇÃO VISUAL PROGRESSIVA (NV I–III) ====================
    if (assetName === 'building-wizard-tower') {
      const courtGeo = this.getSharedUpgradeGeo(
        'univ-court-pad',
        () => new THREE.CylinderGeometry(0.39, 0.42, 0.036, 6)
      );
      const court = new THREE.Mesh(courtGeo, this.upgradeStoneMat);
      court.position.set(0, plinthY + 0.015, 0);
      group.add(court);

      // Nv. I+: Marco acadêmico no pátio + pódio de estudos
      const podiumGeo = this.getSharedUpgradeGeo(
        'univ-podium',
        () => new THREE.CylinderGeometry(0.034, 0.044, 0.075, 6)
      );
      const crystalGeo = this.getSharedUpgradeGeo(
        'univ-crystal',
        () => new THREE.OctahedronGeometry(0.034, 0)
      );
      const podium = new THREE.Mesh(podiumGeo, this.upgradeStoneMat);
      podium.position.set(0.22, yBase + 0.038, 0.16);
      const crystal = new THREE.Mesh(crystalGeo, this.arcaneBeaconGlowMat);
      crystal.position.set(0.22, yBase + 0.098, 0.16);
      group.add(podium, crystal);

      // Nv. II+: Ala de leitura colegiada, claustro de pedra e janelas arcanas
      if (level >= 2) {
        const wingGeo = this.getSharedUpgradeGeo(
          'univ-wing-body',
          () => new THREE.BoxGeometry(0.19, 0.135, 0.145)
        );
        const wingRoofGeo = this.getSharedUpgradeGeo(
          'univ-wing-roof',
          () => new THREE.ConeGeometry(0.145, 0.095, 4)
        );
        const wing = new THREE.Mesh(wingGeo, this.upgradeStoneMat);
        wing.position.set(-0.23, yBase + 0.068, -0.08);
        const wingRoof = new THREE.Mesh(wingRoofGeo, this.upgradeRoofMat);
        wingRoof.position.set(-0.23, yBase + 0.182, -0.08);
        wingRoof.rotation.y = Math.PI / 4;

        const winGeo = this.getSharedUpgradeGeo(
          'univ-win',
          () => new THREE.BoxGeometry(0.036, 0.056, 0.016)
        );
        const w1 = new THREE.Mesh(winGeo, this.arcaneBeaconGlowMat);
        w1.position.set(-0.23, yBase + 0.075, -0.005);
        const w2 = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        w2.position.set(-0.132, yBase + 0.075, -0.08);
        w2.rotation.y = Math.PI / 2;

        const archGeo = this.getSharedUpgradeGeo(
          'univ-arch-pillar',
          () => new THREE.CylinderGeometry(0.018, 0.022, 0.11, 6)
        );
        const p1 = new THREE.Mesh(archGeo, this.upgradeStoneMat);
        p1.position.set(0.18, yBase + 0.055, -0.18);
        const p2 = new THREE.Mesh(archGeo, this.upgradeStoneMat);
        p2.position.set(0.28, yBase + 0.055, -0.1);
        group.add(wing, wingRoof, w1, w2, p1, p2);
      }

      // Nv. III: Grande Universidade — pavilhão com cúpula dourada, anel astral e pináculo luminoso
      if (level >= 3) {
        const hallGeo = this.getSharedUpgradeGeo(
          'univ-lv3-hall',
          () => new THREE.CylinderGeometry(0.095, 0.108, 0.175, 8)
        );
        const domeGeo = this.getSharedUpgradeGeo(
          'univ-lv3-dome',
          () => new THREE.SphereGeometry(0.095, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
        );
        const ringGeo = this.getSharedUpgradeGeo(
          'univ-lv3-ring',
          () => new THREE.TorusGeometry(0.072, 0.011, 6, 12)
        );
        const hall = new THREE.Mesh(hallGeo, this.upgradeStoneMat);
        hall.position.set(0.24, yBase + 0.088, -0.14);
        const dome = new THREE.Mesh(domeGeo, this.upgradeGoldMat);
        dome.position.set(0.24, yBase + 0.174, -0.14);
        const ring = new THREE.Mesh(ringGeo, this.upgradeGoldMat);
        ring.position.set(0, yBase + 0.48, 0);
        ring.rotation.x = Math.PI / 2;
        const spireOrb = new THREE.Mesh(crystalGeo, this.arcaneBeaconGlowMat);
        spireOrb.scale.setScalar(1.35);
        spireOrb.position.set(0, yBase + 0.55, 0);
        group.add(hall, dome, ring, spireOrb);
      }

      return group;
    }

    // ==================== TORRE DE GUARDA: VIGILÂNCIA NV I–III ====================
    if (assetName === 'building-tower') {
      // Nv. I+: colar de paliçada baixa + estaca de vigia
      const baseRingGeo = this.getSharedUpgradeGeo(
        'tower-base-ring',
        () => new THREE.CylinderGeometry(0.28, 0.31, 0.036, 6)
      );
      const baseRing = new THREE.Mesh(baseRingGeo, this.upgradeStoneMat);
      baseRing.position.set(0, plinthY + 0.014, 0);
      group.add(baseRing);

      const postGeo = this.getSharedUpgradeGeo(
        'tower-stake',
        () => new THREE.CylinderGeometry(0.016, 0.02, 0.11, 5)
      );
      for (const [sx, sz] of [
        [0.22, 0.14],
        [-0.22, 0.14],
        [0.22, -0.14],
        [-0.22, -0.14],
      ] as Array<[number, number]>) {
        const stake = new THREE.Mesh(postGeo, level >= 2 ? this.upgradeStoneMat : this.upgradeTimberMat);
        stake.position.set(sx, yBase + 0.055, sz);
        group.add(stake);
      }

      // Nv. II+: parapeito de pedra elevado + guarita lateral de observação
      if (level >= 2) {
        const collarGeo = this.getSharedUpgradeGeo(
          'tower-lv2-collar',
          () => new THREE.CylinderGeometry(0.165, 0.185, 0.068, 6)
        );
        const collar = new THREE.Mesh(collarGeo, this.upgradeStoneMat);
        collar.position.set(0, yBase + 0.25, 0);

        const bannerPoleGeo = this.getSharedUpgradeGeo(
          'def-banner-pole',
          () => new THREE.CylinderGeometry(0.008, 0.01, 0.22, 5)
        );
        const bannerClothGeo = this.getSharedUpgradeGeo(
          'def-banner-cloth',
          () => new THREE.BoxGeometry(0.075, 0.052, 0.01)
        );
        const pole = new THREE.Mesh(bannerPoleGeo, this.upgradeTimberMat);
        pole.position.set(0.14, yBase + 0.34, 0.06);
        const cloth = new THREE.Mesh(bannerClothGeo, this.upgradeRoofMat);
        cloth.position.set(0.175, yBase + 0.41, 0.06);
        group.add(collar, pole, cloth);
      }

      // Nv. III: Atalaia de pedra com braseiro de sinalização no topo
      if (level >= 3) {
        const crownGeo = this.getSharedUpgradeGeo(
          'tower-lv3-crown',
          () => new THREE.CylinderGeometry(0.145, 0.155, 0.085, 6)
        );
        const bowlGeo = this.getSharedUpgradeGeo(
          'def-brazier-bowl',
          () => new THREE.CylinderGeometry(0.052, 0.036, 0.032, 6)
        );
        const flameGeo = this.getSharedUpgradeGeo(
          'def-brazier-flame',
          () => new THREE.SphereGeometry(0.034, 6, 5)
        );
        const crown = new THREE.Mesh(crownGeo, this.upgradeStoneMat);
        crown.position.set(0, yBase + 0.37, 0);
        const bowl = new THREE.Mesh(bowlGeo, this.upgradeDarkMetalMat);
        bowl.position.set(0, yBase + 0.43, 0);
        const flame = new THREE.Mesh(flameGeo, this.upgradeEmberMat);
        flame.position.set(0, yBase + 0.46, 0);
        group.add(crown, bowl, flame);
      }

      return group;
    }

    // ==================== PALIÇADA: PERÍMETRO INICIAL NV I–III ====================
    if (assetName === 'building-wall') {
      const stakeGeo = this.getSharedUpgradeGeo(
        'palisade-stake',
        () => new THREE.ConeGeometry(0.022, 0.14, 5)
      );
      for (const sx of [-0.22, -0.11, 0.11, 0.22]) {
        const s = new THREE.Mesh(stakeGeo, this.upgradeTimberMat);
        s.position.set(sx, yBase + 0.07, 0.16);
        group.add(s);
      }

      if (level >= 2) {
        const postGeo = this.getSharedUpgradeGeo(
          'palisade-guard-post',
          () => new THREE.BoxGeometry(0.095, 0.175, 0.095)
        );
        const capGeo = this.getSharedUpgradeGeo(
          'palisade-guard-cap',
          () => new THREE.ConeGeometry(0.082, 0.068, 4)
        );
        for (const px of [-0.26, 0.26]) {
          const post = new THREE.Mesh(postGeo, this.upgradeTimberMat);
          post.position.set(px, yBase + 0.088, 0);
          const cap = new THREE.Mesh(capGeo, this.upgradeRoofMat);
          cap.position.set(px, yBase + 0.208, 0);
          cap.rotation.y = Math.PI / 4;
          group.add(post, cap);
        }
      }

      if (level >= 3) {
        const baseWallGeo = this.getSharedUpgradeGeo(
          'palisade-lv3-stone-base',
          () => new THREE.BoxGeometry(0.54, 0.075, 0.14)
        );
        const baseWall = new THREE.Mesh(baseWallGeo, this.upgradeStoneMat);
        baseWall.position.set(0, yBase + 0.038, 0);
        const torchGeo = this.getSharedUpgradeGeo(
          'def-brazier-flame',
          () => new THREE.SphereGeometry(0.034, 6, 5)
        );
        const t1 = new THREE.Mesh(torchGeo, this.nightLanternGlowMat);
        t1.scale.setScalar(0.75);
        t1.position.set(-0.26, yBase + 0.25, 0.04);
        const t2 = new THREE.Mesh(torchGeo, this.nightLanternGlowMat);
        t2.scale.setScalar(0.75);
        t2.position.set(0.26, yBase + 0.25, 0.04);
        group.add(baseWall, t1, t2);
      }

      return group;
    }

    // ==================== MURALHA: FORTIFICAÇÃO PESADA NV I–III ====================
    if (assetName === 'building-walls') {
      const curbGeo = this.getSharedUpgradeGeo(
        'walls-stone-plinth',
        () => new THREE.CylinderGeometry(0.39, 0.42, 0.04, 6)
      );
      const curb = new THREE.Mesh(curbGeo, this.upgradeStoneMat);
      curb.position.set(0, plinthY + 0.016, 0);
      group.add(curb);

      // Nv. II+: torres de flanco em pedra + parapeito ameado
      if (level >= 2) {
        const flankGeo = this.getSharedUpgradeGeo(
          'walls-flank-turret',
          () => new THREE.CylinderGeometry(0.078, 0.09, 0.25, 6)
        );
        const rimGeo = this.getSharedUpgradeGeo(
          'walls-flank-rim',
          () => new THREE.CylinderGeometry(0.092, 0.084, 0.036, 6)
        );
        for (const fx of [-0.27, 0.27]) {
          const flank = new THREE.Mesh(flankGeo, this.upgradeStoneMat);
          flank.position.set(fx, yBase + 0.125, -0.02);
          const rim = new THREE.Mesh(rimGeo, this.upgradeDarkMetalMat);
          rim.position.set(fx, yBase + 0.26, -0.02);
          group.add(flank, rim);
        }
      }

      // Nv. III: Muralha dupla com reforço de ferro, portão blindado e braseiros
      if (level >= 3) {
        const parapetGeo = this.getSharedUpgradeGeo(
          'walls-lv3-parapet',
          () => new THREE.BoxGeometry(0.56, 0.09, 0.15)
        );
        const parapet = new THREE.Mesh(parapetGeo, this.upgradeStoneMat);
        parapet.position.set(0, yBase + 0.21, -0.02);
        const ironBandGeo = this.getSharedUpgradeGeo(
          'walls-lv3-iron-band',
          () => new THREE.BoxGeometry(0.57, 0.026, 0.16)
        );
        const ironBand = new THREE.Mesh(ironBandGeo, this.upgradeDarkMetalMat);
        ironBand.position.set(0, yBase + 0.265, -0.02);

        const flameGeo = this.getSharedUpgradeGeo(
          'def-brazier-flame',
          () => new THREE.SphereGeometry(0.034, 6, 5)
        );
        const b1 = new THREE.Mesh(flameGeo, this.upgradeEmberMat);
        b1.position.set(-0.27, yBase + 0.295, -0.02);
        const b2 = new THREE.Mesh(flameGeo, this.upgradeEmberMat);
        b2.position.set(0.27, yBase + 0.295, -0.02);
        group.add(parapet, ironBand, b1, b2);
      }

      return group;
    }

    // ==================== BASTIÃO DE FERRO: GUARNICÃO AVANÇADA NV I–III ====================
    if (assetName === 'unit-wall-tower') {
      const ironPlinthGeo = this.getSharedUpgradeGeo(
        'bastion-plinth',
        () => new THREE.CylinderGeometry(0.39, 0.43, 0.048, 6)
      );
      const ironPlinth = new THREE.Mesh(ironPlinthGeo, this.upgradeStoneMat);
      ironPlinth.position.set(0, plinthY + 0.02, 0);
      const ironCollarGeo = this.getSharedUpgradeGeo(
        'bastion-iron-collar',
        () => new THREE.CylinderGeometry(0.23, 0.25, 0.032, 6)
      );
      const ironCollar = new THREE.Mesh(ironCollarGeo, this.upgradeDarkMetalMat);
      ironCollar.position.set(0, yBase + 0.055, 0);
      group.add(ironPlinth, ironCollar);

      // Nv. II+: torres gêmeas encouraçadas de flanco
      if (level >= 2) {
        const turretGeo = this.getSharedUpgradeGeo(
          'bastion-lv2-turret',
          () => new THREE.CylinderGeometry(0.072, 0.086, 0.24, 6)
        );
        const capGeo = this.getSharedUpgradeGeo(
          'bastion-lv2-cap',
          () => new THREE.ConeGeometry(0.088, 0.085, 6)
        );
        for (const [bx, bz] of [
          [-0.25, 0.08],
          [0.25, 0.08],
        ] as Array<[number, number]>) {
          const turret = new THREE.Mesh(turretGeo, this.upgradeStoneMat);
          turret.position.set(bx, yBase + 0.12, bz);
          const cap = new THREE.Mesh(capGeo, this.upgradeDarkMetalMat);
          cap.position.set(bx, yBase + 0.28, bz);
          group.add(turret, cap);
        }
      }

      // Nv. III: Cidadela de Ferro — anel blindado superior, estandarte e braseiros duplos
      if (level >= 3) {
        const keepRingGeo = this.getSharedUpgradeGeo(
          'bastion-lv3-keep',
          () => new THREE.CylinderGeometry(0.175, 0.195, 0.12, 6)
        );
        const keepRing = new THREE.Mesh(keepRingGeo, this.upgradeDarkMetalMat);
        keepRing.position.set(0, yBase + 0.34, 0);
        const crestGeo = this.getSharedUpgradeGeo(
          'bastion-lv3-crest',
          () => new THREE.BoxGeometry(0.18, 0.03, 0.04)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.41, 0.14);

        const flameGeo = this.getSharedUpgradeGeo(
          'def-brazier-flame',
          () => new THREE.SphereGeometry(0.034, 6, 5)
        );
        const f1 = new THREE.Mesh(flameGeo, this.upgradeEmberMat);
        f1.position.set(-0.25, yBase + 0.33, 0.08);
        const f2 = new THREE.Mesh(flameGeo, this.upgradeEmberMat);
        f2.position.set(0.25, yBase + 0.33, 0.08);
        group.add(keepRing, crest, f1, f2);
      }

      return group;
    }

    // ==================== QUARTEL: RECRUTAMENTO & ORGANIZAÇÃO NV I–III ====================
    if (assetName === 'building-archery') {
      // Nv. I+: pátio de instrução + alvo de tiro
      const yardGeo = this.getSharedUpgradeGeo(
        'barracks-yard-pad',
        () => new THREE.CylinderGeometry(0.38, 0.41, 0.032, 6)
      );
      const yard = new THREE.Mesh(yardGeo, this.upgradeStoneMat);
      yard.position.set(0, plinthY + 0.012, 0);

      const targetGeo = this.getSharedUpgradeGeo(
        'mod-target',
        () => new THREE.CylinderGeometry(0.024, 0.024, 0.016, 8)
      );
      const target = new THREE.Mesh(targetGeo, this.upgradeRoofMat);
      target.position.set(0.22, yBase + 0.045, 0.17);
      target.rotation.x = Math.PI / 2;
      group.add(yard, target);

      // Nv. II+: alojamento lateral de pedra + pavilhão de comando com estandarte
      if (level >= 2) {
        const hallGeo = this.getSharedUpgradeGeo(
          'barracks-lv2-hall',
          () => new THREE.BoxGeometry(0.18, 0.13, 0.14)
        );
        const roofGeo = this.getSharedUpgradeGeo(
          'barracks-lv2-roof',
          () => new THREE.ConeGeometry(0.14, 0.09, 4)
        );
        const hall = new THREE.Mesh(hallGeo, this.upgradeStoneMat);
        hall.position.set(-0.23, yBase + 0.065, -0.1);
        const roof = new THREE.Mesh(roofGeo, this.upgradeRoofMat);
        roof.position.set(-0.23, yBase + 0.175, -0.1);
        roof.rotation.y = Math.PI / 4;

        const poleGeo = this.getSharedUpgradeGeo(
          'def-banner-pole',
          () => new THREE.CylinderGeometry(0.008, 0.01, 0.22, 5)
        );
        const clothGeo = this.getSharedUpgradeGeo(
          'def-banner-cloth',
          () => new THREE.BoxGeometry(0.075, 0.052, 0.01)
        );
        const pole = new THREE.Mesh(poleGeo, this.upgradeTimberMat);
        pole.position.set(0.24, yBase + 0.11, -0.14);
        const cloth = new THREE.Mesh(clothGeo, this.upgradeRoofMat);
        cloth.position.set(0.275, yBase + 0.185, -0.14);
        group.add(hall, roof, pole, cloth);
      }

      // Nv. III: Academia Militar — torre de comando, brasão dourado e segundo alojamento
      if (level >= 3) {
        const towerGeo = this.getSharedUpgradeGeo(
          'barracks-lv3-tower',
          () => new THREE.CylinderGeometry(0.072, 0.084, 0.26, 6)
        );
        const spireGeo = this.getSharedUpgradeGeo(
          'barracks-lv3-spire',
          () => new THREE.ConeGeometry(0.095, 0.12, 6)
        );
        const cmdTower = new THREE.Mesh(towerGeo, this.upgradeStoneMat);
        cmdTower.position.set(0.24, yBase + 0.13, -0.14);
        const cmdSpire = new THREE.Mesh(spireGeo, this.upgradeDarkMetalMat);
        cmdSpire.position.set(0.24, yBase + 0.315, -0.14);
        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.25, 0.2);
        const winGeo = this.getSharedUpgradeGeo(
          'night-facade-win',
          () => new THREE.BoxGeometry(0.042, 0.048, 0.016)
        );
        const w = new THREE.Mesh(winGeo, this.windowWarmGlowMat);
        w.position.set(-0.23, yBase + 0.075, -0.025);
        group.add(cmdTower, cmdSpire, crest, w);
      }

      return group;
    }

    // ==================== CASTELO REAL: CIDADELA SOBERANA NV I–IV ====================
    if (assetName === 'building-castle') {
      const plazaGeo = this.getSharedUpgradeGeo(
        'castle-plaza',
        () => new THREE.CylinderGeometry(0.42, 0.45, 0.048, 6)
      );
      const plaza = new THREE.Mesh(plazaGeo, this.upgradeStoneMat);
      plaza.position.set(0, plinthY + 0.018, 0);
      group.add(plaza);

      // Nv. II+: torres de guarda laterais + janelas aquecidas
      if (level >= 2) {
        const flankGeo = this.getSharedUpgradeGeo(
          'castle-flank',
          () => new THREE.CylinderGeometry(0.072, 0.084, 0.26, 6)
        );
        const capGeo = this.getSharedUpgradeGeo(
          'castle-flank-cap',
          () => new THREE.ConeGeometry(0.092, 0.11, 6)
        );
        for (const [cx, cz] of [
          [-0.27, 0.1],
          [0.27, 0.1],
        ] as Array<[number, number]>) {
          const t = new THREE.Mesh(flankGeo, this.upgradeStoneMat);
          t.position.set(cx, yBase + 0.13, cz);
          const c = new THREE.Mesh(capGeo, this.upgradeRoofMat);
          c.position.set(cx, yBase + 0.31, cz);
          group.add(t, c);
        }
      }

      // Nv. III+: salão real traseiro + brasão dourado + braseiros soberanos
      if (level >= 3) {
        const hallGeo = this.getSharedUpgradeGeo(
          'castle-lv3-hall',
          () => new THREE.BoxGeometry(0.24, 0.17, 0.16)
        );
        const hall = new THREE.Mesh(hallGeo, this.upgradeStoneMat);
        hall.position.set(0, yBase + 0.085, -0.24);
        const crestGeo = this.getSharedUpgradeGeo(
          'tier3-crest',
          () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
        );
        const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
        crest.position.set(0, yBase + 0.36, 0.21);
        const flameGeo = this.getSharedUpgradeGeo(
          'def-brazier-flame',
          () => new THREE.SphereGeometry(0.034, 6, 5)
        );
        const b1 = new THREE.Mesh(flameGeo, this.commerceGoldGlowMat);
        b1.position.set(-0.27, yBase + 0.38, 0.1);
        const b2 = new THREE.Mesh(flameGeo, this.commerceGoldGlowMat);
        b2.position.set(0.27, yBase + 0.38, 0.1);
        group.add(hall, crest, b1, b2);
      }

      // Nv. IV: Bastilha Imperial — bastiões de canto + coroa imperial dourada
      if (level >= 4) {
        const bastionGeo = this.getSharedUpgradeGeo(
          'tier4-bastion',
          () => new THREE.CylinderGeometry(0.055, 0.068, 0.24, 6)
        );
        const finialGeo = this.getSharedUpgradeGeo(
          'tier4-finial',
          () => new THREE.OctahedronGeometry(0.05, 0)
        );
        const orbGeo4 = this.getSharedUpgradeGeo(
          'lantern-orb',
          () => new THREE.SphereGeometry(0.028, 6, 5)
        );
        for (const [cx, cz] of [
          [0.32, -0.1],
          [-0.32, -0.1],
          [0.0, -0.33],
        ] as Array<[number, number]>) {
          const bastion = new THREE.Mesh(bastionGeo, this.upgradeStoneMat);
          bastion.position.set(cx, yBase + 0.14, cz);
          const brazier = new THREE.Mesh(orbGeo4, this.nightLanternGlowMat);
          brazier.position.set(cx, yBase + 0.275, cz);
          group.add(bastion, brazier);
        }
        const crown = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
        crown.position.set(0, yBase + 0.66, 0);
        group.add(crown);
      }

      return group;
    }

    if (level < 2) {
      return group;
    }

    const tierInfo = getBuildingUpgradeTier(assetName, level);
    const hint = tierInfo?.visualHint ?? 'plinth';

    // Tier 2+: Elevated stone foundation plinth & glowing facade window panes
    const plinthGeo = this.getSharedUpgradeGeo(
      'tier-plinth',
      () => new THREE.CylinderGeometry(0.41, 0.44, 0.048, 6)
    );
    const plinth = new THREE.Mesh(plinthGeo, this.upgradeStoneMat);
    plinth.position.set(0, plinthY + 0.018, 0);
    group.add(plinth);

    const winGeo = this.getSharedUpgradeGeo(
      'tier-window',
      () => new THREE.BoxGeometry(0.045, 0.055, 0.02)
    );
    const w1 = new THREE.Mesh(winGeo, this.nightLanternGlowMat);
    w1.position.set(0.18, yBase + 0.15, 0.24);
    const w2 = new THREE.Mesh(winGeo, this.nightLanternGlowMat);
    w2.position.set(-0.18, yBase + 0.15, 0.24);
    group.add(w1, w2);

    // Side annex / wing / reinforced bastion for Tier 2+
    if (hint === 'wing' || hint === 'plinth' || level >= 2) {
      const annexGeo = this.getSharedUpgradeGeo(
        'tier-annex',
        () => new THREE.BoxGeometry(0.16, 0.14, 0.16)
      );
      const annexRoofGeo = this.getSharedUpgradeGeo(
        'tier-annex-roof',
        () => new THREE.ConeGeometry(0.135, 0.1, 4)
      );
      const annex = new THREE.Mesh(annexGeo, this.upgradeStoneMat);
      annex.position.set(0.26, yBase + 0.09, -0.14);
      const roof = new THREE.Mesh(annexRoofGeo, this.upgradeRoofMat);
      roof.position.set(0.26, yBase + 0.21, -0.14);
      roof.rotation.y = Math.PI / 4;
      group.add(annex, roof);
    }

    // Extra courtyard lantern at Tier 2+
    const orbGeo2 = this.getSharedUpgradeGeo(
      'lantern-orb',
      () => new THREE.SphereGeometry(0.028, 6, 5)
    );
    const postGeo2 = this.getSharedUpgradeGeo(
      'lantern-post',
      () => new THREE.CylinderGeometry(0.014, 0.02, 0.14, 5)
    );
    const post2 = new THREE.Mesh(postGeo2, this.upgradeTimberMat);
    post2.position.set(0.28, yBase + 0.07, 0.22);
    const orb2 = new THREE.Mesh(orbGeo2, this.nightLanternGlowMat);
    orb2.position.set(0.28, yBase + 0.15, 0.22);
    group.add(post2, orb2);

    // Tier 3+: Watchtower / spire turret & gilded trim
    if (level >= 3) {
      const turretGeo = this.getSharedUpgradeGeo(
        'tier3-turret',
        () => new THREE.CylinderGeometry(0.075, 0.09, 0.28, 6)
      );
      const spireGeo = this.getSharedUpgradeGeo(
        'tier3-spire',
        () => new THREE.ConeGeometry(0.105, 0.16, 6)
      );
      const turret = new THREE.Mesh(turretGeo, this.upgradeStoneMat);
      turret.position.set(-0.24, yBase + 0.16, -0.2);
      const spire = new THREE.Mesh(spireGeo, this.upgradeRoofMat);
      spire.position.set(-0.24, yBase + 0.38, -0.2);

      const beacon = new THREE.Mesh(orbGeo2, this.nightLanternGlowMat);
      beacon.position.set(-0.24, yBase + 0.47, -0.2);
      group.add(turret, spire, beacon);

      const crestGeo = this.getSharedUpgradeGeo(
        'tier3-crest',
        () => new THREE.BoxGeometry(0.22, 0.032, 0.05)
      );
      const crest = new THREE.Mesh(crestGeo, this.upgradeGoldMat);
      crest.position.set(0, yBase + 0.34, 0.21);
      group.add(crest);
    }

    // Tier 4 (Castelo Real IV — Bastilha Imperial): Corner bastions + imperial gold crown
    if (level >= 4) {
      const bastionGeo = this.getSharedUpgradeGeo(
        'tier4-bastion',
        () => new THREE.CylinderGeometry(0.055, 0.068, 0.24, 6)
      );
      const finialGeo = this.getSharedUpgradeGeo(
        'tier4-finial',
        () => new THREE.OctahedronGeometry(0.05, 0)
      );
      const corners: Array<[number, number]> = [
        [0.32, 0.0],
        [-0.32, 0.0],
        [0.0, -0.32],
      ];
      for (const [cx, cz] of corners) {
        const bastion = new THREE.Mesh(bastionGeo, this.upgradeStoneMat);
        bastion.position.set(cx, yBase + 0.14, cz);
        const brazier = new THREE.Mesh(orbGeo2, this.nightLanternGlowMat);
        brazier.position.set(cx, yBase + 0.275, cz);
        group.add(bastion, brazier);
      }
      const crown = new THREE.Mesh(finialGeo, this.upgradeGoldMat);
      crown.position.set(0, yBase + 0.66, 0);
      group.add(crown);
    }

    return group;
  }

  private appendModuleAttachments(
    group: THREE.Group,
    assetName: string,
    level: number,
    modules: readonly string[]
  ): void {
    const postSmGeo = this.getSharedUpgradeGeo(
      'mod-post-sm',
      () => new THREE.BoxGeometry(0.016, 0.095, 0.016)
    );
    const orbSmGeo = this.getSharedUpgradeGeo(
      'mod-globe-sm',
      () => new THREE.SphereGeometry(0.022, 6, 5)
    );
    const emberOrbGeo = this.getSharedUpgradeGeo(
      'mod-ember-orb',
      () => new THREE.SphereGeometry(0.032, 6, 5)
    );
    const crateSmGeo = this.getSharedUpgradeGeo(
      'mod-crate-sm',
      () => new THREE.BoxGeometry(0.034, 0.03, 0.034)
    );
    const shopBodyGeo = this.getSharedUpgradeGeo(
      'mod-shop-body',
      () => new THREE.BoxGeometry(0.1, 0.085, 0.095)
    );
    const shopRoofGeo = this.getSharedUpgradeGeo(
      'mod-shop-roof',
      () => new THREE.ConeGeometry(0.085, 0.068, 4)
    );
    const finialSmGeo = this.getSharedUpgradeGeo(
      'mod-finial-sm',
      () => new THREE.OctahedronGeometry(0.024, 0)
    );
    const winSmGeo = this.getSharedUpgradeGeo(
      'mod-win-sm',
      () => new THREE.BoxGeometry(0.048, 0.038, 0.016)
    );
    const logSmGeo = this.getSharedUpgradeGeo(
      'mod-log-sm',
      () => new THREE.CylinderGeometry(0.016, 0.016, 0.1, 6)
    );
    const oreBinGeo = this.getSharedUpgradeGeo(
      'mod-orebin-wall',
      () => new THREE.BoxGeometry(0.13, 0.055, 0.11)
    );
    const oreChunkGeo = this.getSharedUpgradeGeo(
      'mod-ore-chunk',
      () => new THREE.OctahedronGeometry(0.034, 0)
    );
    const whBaseGeo = this.getSharedUpgradeGeo(
      'mod-wh-base',
      () => new THREE.BoxGeometry(0.13, 0.058, 0.11)
    );
    const whLoftGeo = this.getSharedUpgradeGeo(
      'mod-wh-loft',
      () => new THREE.BoxGeometry(0.122, 0.05, 0.102)
    );
    const whRoofGeo = this.getSharedUpgradeGeo(
      'mod-wh-roof',
      () => new THREE.ConeGeometry(0.1, 0.068, 4)
    );
    const lhBaseGeo = this.getSharedUpgradeGeo(
      'mod-lh-base',
      () => new THREE.CylinderGeometry(0.065, 0.072, 0.05, 8)
    );
    const lhGalleryGeo = this.getSharedUpgradeGeo(
      'mod-lh-gal',
      () => new THREE.CylinderGeometry(0.05, 0.044, 0.024, 8)
    );
    const plazaPadGeo = this.getSharedUpgradeGeo(
      'mod-plaza-pad',
      () => new THREE.CylinderGeometry(0.088, 0.094, 0.024, 6)
    );
    const lampPoleGeo = this.getSharedUpgradeGeo(
      'mod-lamp-pole',
      () => new THREE.CylinderGeometry(0.01, 0.01, 0.08, 5)
    );

    const seen = new Set<string>();

    for (const rawId of modules) {
      if (seen.has(rawId) || !isValidBuildingModuleId(rawId)) continue;
      seen.add(rawId);

      const placement = getBuildingModuleVisualPlacement(assetName, rawId, level);
      const sub = new THREE.Group();
      sub.position.set(placement.offsetX, placement.groundY, placement.offsetZ);
      sub.rotation.y = placement.rotationY;

      const kind = placement.visualKind;
      switch (kind) {
        case 'silo': {
          const pad = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-silo-pad', () => new THREE.CylinderGeometry(0.064, 0.068, 0.02, 8)),
            this.upgradeStoneMat
          );
          pad.position.set(0, 0.004, 0);
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-silo-body', () => new THREE.CylinderGeometry(0.054, 0.058, 0.175, 8)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.095, 0);
          const band = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-silo-band', () => new THREE.CylinderGeometry(0.058, 0.058, 0.016, 8)),
            this.upgradeDarkMetalMat
          );
          band.position.set(0, 0.145, 0);
          const cap = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-silo-cap', () => new THREE.ConeGeometry(0.065, 0.065, 8)),
            this.upgradeRoofMat
          );
          cap.position.set(0, 0.215, 0);
          sub.add(pad, body, band, cap);
          break;
        }
        case 'irrigation_canal': {
          const bed = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-canal-bed', () => new THREE.BoxGeometry(0.062, 0.032, 0.15)),
            this.upgradeStoneMat
          );
          bed.position.set(0, 0.012, 0);
          const flow = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-canal-water', () => new THREE.BoxGeometry(0.042, 0.02, 0.142)),
            this.waterMat
          );
          flow.position.set(0, 0.024, 0);
          const sluice = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-canal-gate', () => new THREE.BoxGeometry(0.07, 0.065, 0.018)),
            this.upgradeTimberMat
          );
          sluice.position.set(0, 0.042, -0.055);
          sub.add(bed, flow, sluice);
          break;
        }
        case 'barn': {
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-barn-body', () => new THREE.BoxGeometry(0.125, 0.095, 0.105)),
            this.upgradeTimberMat
          );
          body.position.set(0, 0.043, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-barn-roof', () => new THREE.ConeGeometry(0.096, 0.075, 4)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.125, 0);
          roof.rotation.y = Math.PI / 4;
          const door = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-barn-door', () => new THREE.BoxGeometry(0.045, 0.058, 0.016)),
            this.upgradeDarkMetalMat
          );
          door.position.set(0, 0.03, 0.052);
          const bale = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hay-bale', () => new THREE.CylinderGeometry(0.022, 0.022, 0.036, 6)),
            this.upgradeGoldMat
          );
          bale.position.set(0.058, 0.018, 0.052);
          bale.rotation.z = Math.PI / 2;
          sub.add(body, roof, door, bale);
          break;
        }
        case 'seed_vault': {
          const base = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vault-base', () => new THREE.BoxGeometry(0.115, 0.075, 0.115)),
            this.upgradeStoneMat
          );
          base.position.set(0, 0.034, 0);
          const turf = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vault-turf', () => new THREE.BoxGeometry(0.122, 0.024, 0.122)),
            this.upgradeFoliageMat
          );
          turf.position.set(0, 0.08, 0);
          const portal = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vault-door', () => new THREE.CylinderGeometry(0.034, 0.034, 0.02, 6)),
            this.upgradeGoldMat
          );
          portal.position.set(0, 0.035, 0.056);
          portal.rotation.x = Math.PI / 2;
          sub.add(base, turf, portal);
          break;
        }
        case 'drying_yard': {
          const slab = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-dry-base', () => new THREE.BoxGeometry(0.125, 0.02, 0.1)),
            this.upgradeStoneMat
          );
          slab.position.set(0, 0.008, 0);
          sub.add(slab);
          const corners: Array<[number, number]> = [
            [-0.052, -0.038],
            [0.052, -0.038],
            [-0.052, 0.038],
            [0.052, 0.038],
          ];
          for (const [px, pz] of corners) {
            const post = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
            post.position.set(px, 0.046, pz);
            sub.add(post);
          }
          const canopy = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-dry-roof', () => new THREE.BoxGeometry(0.135, 0.016, 0.11)),
            this.upgradeRoofMat
          );
          canopy.position.set(0, 0.098, 0);
          canopy.rotation.x = 0.14;
          const log1 = new THREE.Mesh(logSmGeo, this.upgradeGoldMat);
          log1.position.set(0, 0.032, -0.015);
          log1.rotation.z = Math.PI / 2;
          const log2 = new THREE.Mesh(logSmGeo, this.upgradeTimberMat);
          log2.position.set(0, 0.032, 0.018);
          log2.rotation.z = Math.PI / 2;
          sub.add(canopy, log1, log2);
          break;
        }
        case 'wood_workshop': {
          const cabin = new THREE.Mesh(shopBodyGeo, this.upgradeTimberMat);
          cabin.position.set(0, 0.038, -0.008);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.112, -0.008);
          roof.rotation.y = Math.PI / 4;
          const bench = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-bench', () => new THREE.BoxGeometry(0.09, 0.028, 0.04)),
            this.upgradeGoldMat
          );
          bench.position.set(0, 0.025, 0.058);
          const vise = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vise', () => new THREE.BoxGeometry(0.025, 0.032, 0.02)),
            this.upgradeDarkMetalMat
          );
          vise.position.set(0.028, 0.05, 0.058);
          sub.add(cabin, roof, bench, vise);
          break;
        }
        case 'timber_carts': {
          const bed = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-cart-bed', () => new THREE.BoxGeometry(0.072, 0.026, 0.11)),
            this.upgradeTimberMat
          );
          bed.position.set(0, 0.036, 0);
          const wheelGeo = this.getSharedUpgradeGeo(
            'mod-cart-wheel',
            () => new THREE.CylinderGeometry(0.028, 0.028, 0.014, 8)
          );
          const wl = new THREE.Mesh(wheelGeo, this.upgradeDarkMetalMat);
          wl.position.set(-0.044, 0.026, 0);
          wl.rotation.z = Math.PI / 2;
          const wr = new THREE.Mesh(wheelGeo, this.upgradeDarkMetalMat);
          wr.position.set(0.044, 0.026, 0);
          wr.rotation.z = Math.PI / 2;
          const l1 = new THREE.Mesh(logSmGeo, this.upgradeGoldMat);
          l1.position.set(-0.016, 0.058, 0);
          l1.rotation.x = Math.PI / 2;
          const l2 = new THREE.Mesh(logSmGeo, this.upgradeGoldMat);
          l2.position.set(0.016, 0.058, 0);
          l2.rotation.x = Math.PI / 2;
          const l3 = new THREE.Mesh(logSmGeo, this.upgradeTimberMat);
          l3.position.set(0, 0.08, 0);
          l3.rotation.x = Math.PI / 2;
          sub.add(bed, wl, wr, l1, l2, l3);
          break;
        }
        case 'industrial_saw': {
          const trestle = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-saw-trestle', () => new THREE.BoxGeometry(0.13, 0.036, 0.08)),
            this.upgradeStoneMat
          );
          trestle.position.set(0, 0.014, 0);
          const gantry = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-saw-frame', () => new THREE.BoxGeometry(0.11, 0.085, 0.035)),
            this.upgradeTimberMat
          );
          gantry.position.set(0, 0.068, 0);
          const blade = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-saw-blade', () => new THREE.CylinderGeometry(0.048, 0.048, 0.012, 10)),
            this.upgradeDarkMetalMat
          );
          blade.position.set(0, 0.095, 0.026);
          blade.rotation.x = Math.PI / 2;
          const hub = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-saw-hub', () => new THREE.BoxGeometry(0.032, 0.034, 0.038)),
            this.upgradeGoldMat
          );
          hub.position.set(-0.035, 0.09, -0.01);
          sub.add(trestle, gantry, blade, hub);
          break;
        }
        case 'ore_depot': {
          const bin = new THREE.Mesh(oreBinGeo, this.upgradeStoneMat);
          bin.position.set(0, 0.022, 0);
          const rail = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-orebin-rail', () => new THREE.BoxGeometry(0.136, 0.016, 0.116)),
            this.upgradeTimberMat
          );
          rail.position.set(0, 0.054, 0);
          const ore1 = new THREE.Mesh(oreChunkGeo, this.upgradeDarkMetalMat);
          ore1.position.set(-0.022, 0.068, -0.005);
          const ore2 = new THREE.Mesh(oreChunkGeo, this.upgradeGoldMat);
          ore2.position.set(0.024, 0.062, 0.015);
          sub.add(bin, rail, ore1, ore2);
          break;
        }
        case 'toolshop': {
          const wall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-smith-body', () => new THREE.BoxGeometry(0.105, 0.08, 0.095)),
            this.upgradeStoneMat
          );
          wall.position.set(0, 0.036, -0.006);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.108, -0.006);
          roof.rotation.y = Math.PI / 4;
          const flue = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-flue', () => new THREE.CylinderGeometry(0.016, 0.022, 0.11, 6)),
            this.upgradeDarkMetalMat
          );
          flue.position.set(-0.032, 0.13, -0.022);
          const hearth = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hearth', () => new THREE.BoxGeometry(0.042, 0.036, 0.018)),
            this.upgradeEmberMat
          );
          hearth.position.set(0.006, 0.024, 0.045);
          const anvil = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-anvil', () => new THREE.BoxGeometry(0.036, 0.028, 0.022)),
            this.upgradeDarkMetalMat
          );
          anvil.position.set(0.038, 0.018, 0.058);
          sub.add(wall, roof, flue, hearth, anvil);
          break;
        }
        case 'mine_drainage': {
          const basin = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-drain-basin', () => new THREE.BoxGeometry(0.09, 0.032, 0.135)),
            this.upgradeStoneMat
          );
          basin.position.set(0, 0.012, 0);
          const pool = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-drain-water', () => new THREE.BoxGeometry(0.06, 0.018, 0.12)),
            this.waterMat
          );
          pool.position.set(0, 0.025, 0);
          const pL = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          pL.position.set(-0.026, 0.065, -0.035);
          const pR = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          pR.position.set(0.026, 0.065, -0.035);
          const beam = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-rocker-beam', () => new THREE.BoxGeometry(0.095, 0.018, 0.022)),
            this.upgradeDarkMetalMat
          );
          beam.position.set(0, 0.115, -0.035);
          beam.rotation.z = 0.22;
          sub.add(basin, pool, pL, pR, beam);
          break;
        }
        case 'deep_gallery': {
          const pillarGeo = this.getSharedUpgradeGeo(
            'mod-gal-pillar',
            () => new THREE.BoxGeometry(0.032, 0.11, 0.065)
          );
          const leftP = new THREE.Mesh(pillarGeo, this.upgradeStoneMat);
          leftP.position.set(-0.048, 0.05, -0.01);
          const rightP = new THREE.Mesh(pillarGeo, this.upgradeStoneMat);
          rightP.position.set(0.048, 0.05, -0.01);
          const lintel = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gal-lintel', () => new THREE.BoxGeometry(0.13, 0.032, 0.072)),
            this.upgradeStoneMat
          );
          lintel.position.set(0, 0.112, -0.01);
          const recess = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gal-tunnel', () => new THREE.BoxGeometry(0.064, 0.085, 0.055)),
            this.upgradeDarkMetalMat
          );
          recess.position.set(0, 0.042, -0.015);
          const shoring = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gal-beam', () => new THREE.BoxGeometry(0.095, 0.016, 0.018)),
            this.upgradeTimberMat
          );
          shoring.position.set(0, 0.092, 0.026);
          const track = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gal-rail', () => new THREE.BoxGeometry(0.045, 0.012, 0.065)),
            this.upgradeDarkMetalMat
          );
          track.position.set(0, 0.008, 0.045);
          sub.add(leftP, rightP, lintel, recess, shoring, track);
          break;
        }
        case 'market_warehouse': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeStoneMat);
          base.position.set(0, 0.024, 0);
          const loft = new THREE.Mesh(whLoftGeo, this.upgradeTimberMat);
          loft.position.set(0, 0.078, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.135, 0);
          roof.rotation.y = Math.PI / 4;
          const hoist = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-mkt-hoist', () => new THREE.BoxGeometry(0.016, 0.016, 0.05)),
            this.upgradeTimberMat
          );
          hoist.position.set(0, 0.118, 0.064);
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          crate.position.set(0.045, 0.016, 0.062);
          const crate2 = new THREE.Mesh(crateSmGeo, this.upgradeCanvasMat);
          crate2.position.set(-0.042, 0.016, 0.062);
          sub.add(base, loft, roof, hoist, crate, crate2);
          break;
        }
        case 'expanded_stalls': {
          const counterGeo = this.getSharedUpgradeGeo(
            'mod-stall-counter',
            () => new THREE.BoxGeometry(0.058, 0.036, 0.044)
          );
          const awningGeo = this.getSharedUpgradeGeo(
            'mod-stall-awning',
            () => new THREE.BoxGeometry(0.068, 0.014, 0.062)
          );
          const c1 = new THREE.Mesh(counterGeo, this.upgradeTimberMat);
          c1.position.set(-0.038, 0.016, 0);
          const c2 = new THREE.Mesh(counterGeo, this.upgradeTimberMat);
          c2.position.set(0.038, 0.016, 0.015);
          const a1 = new THREE.Mesh(awningGeo, this.upgradeRoofMat);
          a1.position.set(-0.038, 0.068, 0);
          a1.rotation.x = 0.25;
          const a2 = new THREE.Mesh(awningGeo, this.upgradeCanvasMat);
          a2.position.set(0.038, 0.068, 0.015);
          a2.rotation.x = 0.25;
          const a3 = new THREE.Mesh(awningGeo, this.upgradeGoldMat);
          a3.scale.set(0.75, 1, 0.75);
          a3.position.set(0, 0.064, -0.038);
          a3.rotation.x = 0.2;
          const pole1 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          pole1.position.set(-0.056, 0.038, -0.018);
          const pole2 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          pole2.position.set(0.056, 0.038, -0.002);
          const goods = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-basket', () => new THREE.CylinderGeometry(0.016, 0.012, 0.022, 6)),
            this.upgradeGoldMat
          );
          goods.position.set(-0.035, 0.038, 0.026);
          const goods2 = new THREE.Mesh(crateSmGeo, this.upgradeCanvasMat);
          goods2.position.set(0.034, 0.036, 0.034);
          sub.add(c1, c2, a1, a2, a3, pole1, pole2, goods, goods2);
          break;
        }
        case 'exchange_hall': {
          const plinth = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-exch-plinth', () => new THREE.BoxGeometry(0.145, 0.018, 0.135)),
            this.upgradeStoneMat
          );
          plinth.position.set(0, 0.009, 0);
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-exch-body', () => new THREE.BoxGeometry(0.12, 0.1, 0.11)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.054, 0);
          const dome = new THREE.Mesh(
            this.getSharedUpgradeGeo(
              'mod-exch-dome',
              () => new THREE.SphereGeometry(0.052, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
            ),
            this.upgradeGoldMat
          );
          dome.position.set(0, 0.104, 0);
          const finial = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          finial.position.set(0, 0.156, 0);
          const colL = new THREE.Mesh(lampPoleGeo, this.upgradeCanvasMat);
          colL.position.set(-0.048, 0.052, 0.06);
          const colR = new THREE.Mesh(lampPoleGeo, this.upgradeCanvasMat);
          colR.position.set(0.048, 0.052, 0.06);
          const windowPane = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          windowPane.position.set(0, 0.06, 0.054);
          sub.add(plinth, body, dome, finial, colL, colR, windowPane);
          break;
        }
        case 'trade_center': {
          const base = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tc-base', () => new THREE.BoxGeometry(0.142, 0.092, 0.122)),
            this.upgradeStoneMat
          );
          base.position.set(0, 0.042, 0);
          const belt = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tc-belt', () => new THREE.BoxGeometry(0.15, 0.016, 0.13)),
            this.upgradeGoldMat
          );
          belt.position.set(0, 0.088, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tc-roof', () => new THREE.ConeGeometry(0.108, 0.065, 4)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.122, 0);
          roof.rotation.y = Math.PI / 4;
          const cupola = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tc-spire', () => new THREE.CylinderGeometry(0.026, 0.032, 0.06, 6)),
            this.upgradeCanvasMat
          );
          cupola.position.set(0, 0.162, 0);
          const crown = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          crown.position.set(0, 0.202, 0);
          const bannerL = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          bannerL.position.set(-0.062, 0.095, 0.056);
          const bannerR = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          bannerR.position.set(0.062, 0.095, 0.056);
          sub.add(base, belt, roof, cupola, crown, bannerL, bannerR);
          break;
        }
        case 'smelter_depot': {
          const wall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hopper-side', () => new THREE.BoxGeometry(0.14, 0.048, 0.105)),
            this.upgradeStoneMat
          );
          wall.position.set(0, 0.02, 0);
          const hopper = new THREE.Mesh(oreBinGeo, this.upgradeDarkMetalMat);
          hopper.position.set(0, 0.046, -0.005);
          const ore = new THREE.Mesh(oreChunkGeo, this.upgradeDarkMetalMat);
          ore.position.set(0.015, 0.072, 0);
          const ramp = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ramp', () => new THREE.BoxGeometry(0.05, 0.016, 0.068)),
            this.upgradeTimberMat
          );
          ramp.position.set(-0.04, 0.036, 0.048);
          ramp.rotation.x = -0.35;
          sub.add(wall, hopper, ore, ramp);
          break;
        }
        case 'advanced_furnace': {
          const drum = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-furn-drum', () => new THREE.CylinderGeometry(0.062, 0.068, 0.125, 8)),
            this.upgradeStoneMat
          );
          drum.position.set(0, 0.058, 0);
          const stackGeo = this.getSharedUpgradeGeo(
            'mod-stack-sm',
            () => new THREE.CylinderGeometry(0.018, 0.022, 0.12, 6)
          );
          const s1 = new THREE.Mesh(stackGeo, this.upgradeDarkMetalMat);
          s1.position.set(-0.026, 0.155, -0.01);
          const s2 = new THREE.Mesh(stackGeo, this.upgradeDarkMetalMat);
          s2.position.set(0.026, 0.145, 0.01);
          const tap = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tap-glow', () => new THREE.BoxGeometry(0.036, 0.038, 0.022)),
            this.upgradeEmberMat
          );
          tap.position.set(0, 0.032, 0.058);
          sub.add(drum, s1, s2, tap);
          break;
        }
        case 'cooling_system': {
          const vat = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-cool-vat', () => new THREE.CylinderGeometry(0.065, 0.072, 0.055, 8)),
            this.upgradeStoneMat
          );
          vat.position.set(0, 0.024, 0);
          const pool = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-cool-water', () => new THREE.CylinderGeometry(0.054, 0.054, 0.015, 8)),
            this.waterMat
          );
          pool.position.set(0, 0.049, 0);
          const tower = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-cool-tower', () => new THREE.CylinderGeometry(0.036, 0.048, 0.11, 6)),
            this.upgradeTimberMat
          );
          tower.position.set(0, 0.105, -0.012);
          const copperCoil = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-silo-band', () => new THREE.CylinderGeometry(0.058, 0.058, 0.016, 8)),
            this.upgradeGoldMat
          );
          copperCoil.position.set(0, 0.06, 0);
          sub.add(vat, pool, tower, copperCoil);
          break;
        }
        case 'high_temp_furnace': {
          const crucible = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ht-base', () => new THREE.CylinderGeometry(0.068, 0.075, 0.055, 8)),
            this.upgradeStoneMat
          );
          crucible.position.set(0, 0.024, 0);
          const stack = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ht-stack', () => new THREE.CylinderGeometry(0.042, 0.056, 0.17, 8)),
            this.upgradeDarkMetalMat
          );
          stack.position.set(0, 0.13, 0);
          const crown = new THREE.Mesh(emberOrbGeo, this.upgradeEmberMat);
          crown.position.set(0, 0.225, 0);
          const vent = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tap-glow', () => new THREE.BoxGeometry(0.036, 0.038, 0.022)),
            this.upgradeEmberMat
          );
          vent.position.set(0, 0.042, 0.062);
          sub.add(crucible, stack, crown, vent);
          break;
        }
        case 'port_warehouse': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeStoneMat);
          base.position.set(0, 0.024, 0);
          const shed = new THREE.Mesh(whLoftGeo, this.upgradeTimberMat);
          shed.position.set(0, 0.074, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeCanvasMat);
          roof.position.set(0, 0.13, 0);
          roof.rotation.y = Math.PI / 4;
          const barrelGeo = this.getSharedUpgradeGeo(
            'mod-barrel',
            () => new THREE.CylinderGeometry(0.016, 0.016, 0.034, 6)
          );
          const b1 = new THREE.Mesh(barrelGeo, this.upgradeTimberMat);
          b1.position.set(-0.036, 0.016, 0.062);
          const b2 = new THREE.Mesh(barrelGeo, this.upgradeTimberMat);
          b2.position.set(0.036, 0.016, 0.062);
          sub.add(base, shed, roof, b1, b2);
          break;
        }
        case 'port_crane': {
          const ped = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-crane-ped', () => new THREE.BoxGeometry(0.065, 0.045, 0.065)),
            this.upgradeStoneMat
          );
          ped.position.set(0, 0.018, 0);
          const mast = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-crane-mast', () => new THREE.CylinderGeometry(0.016, 0.02, 0.175, 6)),
            this.upgradeTimberMat
          );
          mast.position.set(0, 0.115, 0);
          const boom = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-crane-boom', () => new THREE.BoxGeometry(0.135, 0.02, 0.022)),
            this.upgradeTimberMat
          );
          boom.position.set(0.036, 0.185, 0);
          boom.rotation.z = 0.35;
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          crate.position.set(0.068, 0.145, 0);
          sub.add(ped, mast, boom, crate);
          break;
        }
        case 'port_lighthouse': {
          const base = new THREE.Mesh(lhBaseGeo, this.upgradeStoneMat);
          base.position.set(0, 0.02, 0);
          const shaft = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lh-shaft', () => new THREE.CylinderGeometry(0.042, 0.058, 0.175, 8)),
            this.upgradeCanvasMat
          );
          shaft.position.set(0, 0.13, 0);
          const stripe = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lh-band', () => new THREE.CylinderGeometry(0.049, 0.052, 0.042, 8)),
            this.upgradeRoofMat
          );
          stripe.position.set(0, 0.12, 0);
          const gallery = new THREE.Mesh(lhGalleryGeo, this.upgradeDarkMetalMat);
          gallery.position.set(0, 0.222, 0);
          const lens = new THREE.Mesh(emberOrbGeo, this.nightLanternGlowMat);
          lens.position.set(0, 0.246, 0);
          const cap = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lh-cap', () => new THREE.ConeGeometry(0.048, 0.055, 8)),
            this.upgradeRoofMat
          );
          cap.position.set(0, 0.285, 0);
          sub.add(base, shaft, stripe, gallery, lens, cap);
          break;
        }
        case 'expanded_dock': {
          const deck = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-pier-deck', () => new THREE.BoxGeometry(0.14, 0.022, 0.15)),
            this.upgradeTimberMat
          );
          deck.position.set(0, 0.095, 0);
          sub.add(deck);
          const pileGeo = this.getSharedUpgradeGeo(
            'mod-pier-pile',
            () => new THREE.CylinderGeometry(0.014, 0.015, 0.15, 6)
          );
          const pileCoords: Array<[number, number]> = [
            [-0.054, -0.056],
            [0.054, -0.056],
            [-0.054, 0.056],
            [0.054, 0.056],
          ];
          for (const [px, pz] of pileCoords) {
            const pile = new THREE.Mesh(pileGeo, this.upgradeTimberMat);
            pile.position.set(px, 0.025, pz);
            sub.add(pile);
          }
          const bollard = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-anvil', () => new THREE.BoxGeometry(0.036, 0.028, 0.022)),
            this.upgradeDarkMetalMat
          );
          bollard.position.set(-0.044, 0.114, 0.05);
          const quayPost = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          quayPost.position.set(0.046, 0.145, 0.05);
          const quayGlow = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          quayGlow.position.set(0.046, 0.188, 0.05);
          sub.add(bollard, quayPost, quayGlow);
          break;
        }
        case 'residential_wing': {
          const base = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-res-base', () => new THREE.BoxGeometry(0.115, 0.032, 0.1)),
            this.upgradeStoneMat
          );
          base.position.set(0, 0.012, 0);
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeCanvasMat);
          body.position.set(0, 0.062, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.135, 0);
          roof.rotation.y = Math.PI / 4;
          const windowPane = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          windowPane.position.set(0, 0.068, 0.049);
          sub.add(base, body, roof, windowPane);
          break;
        }
        case 'stone_well': {
          const curb = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-well', () => new THREE.CylinderGeometry(0.052, 0.058, 0.068, 8)),
            this.upgradeStoneMat
          );
          curb.position.set(0, 0.03, 0);
          const water = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-well-water', () => new THREE.CylinderGeometry(0.038, 0.038, 0.012, 8)),
            this.waterMat
          );
          water.position.set(0, 0.06, 0);
          const u1 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          u1.position.set(-0.042, 0.075, 0);
          const u2 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          u2.position.set(0.042, 0.075, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-well-roof', () => new THREE.ConeGeometry(0.068, 0.058, 6)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.132, 0);
          sub.add(curb, water, u1, u2, roof);
          break;
        }
        case 'street_lighting': {
          const ped = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lamp-ped', () => new THREE.CylinderGeometry(0.028, 0.036, 0.03, 6)),
            this.upgradeStoneMat
          );
          ped.position.set(0, 0.012, 0);
          const tall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lamp-tall', () => new THREE.CylinderGeometry(0.011, 0.016, 0.155, 6)),
            this.upgradeDarkMetalMat
          );
          tall.position.set(0, 0.095, 0);
          const arm = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-crossarm', () => new THREE.BoxGeometry(0.082, 0.012, 0.014)),
            this.upgradeDarkMetalMat
          );
          arm.position.set(0, 0.165, 0);
          const gL = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          gL.position.set(-0.036, 0.184, 0);
          const gR = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          gR.position.set(0.036, 0.184, 0);
          const finial = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          finial.position.set(0, 0.19, 0);
          sub.add(ped, tall, arm, gL, gR, finial);
          break;
        }
        case 'garden_plaza': {
          const pad = new THREE.Mesh(plazaPadGeo, this.upgradeStoneMat);
          pad.position.set(0, 0.008, 0);
          sub.add(pad);
          const hedgeGeo = this.getSharedUpgradeGeo(
            'mod-hedge',
            () => new THREE.BoxGeometry(0.028, 0.028, 0.028)
          );
          const hedgeOffsets: Array<[number, number]> = [
            [-0.042, -0.042],
            [0.042, -0.042],
            [-0.042, 0.042],
            [0.042, 0.042],
          ];
          for (const [hx, hz] of hedgeOffsets) {
            const hedge = new THREE.Mesh(hedgeGeo, this.upgradeFoliageMat);
            hedge.position.set(hx, 0.032, hz);
            sub.add(hedge);
          }
          const obelisk = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-obelisk', () => new THREE.ConeGeometry(0.024, 0.105, 4)),
            this.upgradeGoldMat
          );
          obelisk.position.set(0, 0.07, 0);
          sub.add(obelisk);
          break;
        }
        case 'royal_archive': {
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-arch-body', () => new THREE.BoxGeometry(0.115, 0.095, 0.105)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.044, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.122, 0);
          roof.rotation.y = Math.PI / 4;
          const crest = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          crest.position.set(0, 0.165, 0);
          const windowPane = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          windowPane.position.set(0, 0.052, 0.052);
          sub.add(body, roof, crest, windowPane);
          break;
        }
        case 'library_wing': {
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lib-body', () => new THREE.BoxGeometry(0.125, 0.095, 0.095)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.044, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lib-roof', () => new THREE.ConeGeometry(0.094, 0.072, 4)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.125, 0);
          roof.rotation.y = Math.PI / 4;
          const windowPane = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-win-tall', () => new THREE.BoxGeometry(0.032, 0.056, 0.018)),
            this.nightLanternGlowMat
          );
          windowPane.position.set(0, 0.055, 0.046);
          sub.add(body, roof, windowPane);
          break;
        }
        case 'scriptorium': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeCanvasMat);
          body.position.set(0, 0.038, -0.005);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.112, -0.005);
          roof.rotation.y = Math.PI / 4;
          const skylight = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          skylight.position.set(0, 0.128, 0.018);
          const lectern = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-lectern', () => new THREE.CylinderGeometry(0.016, 0.022, 0.048, 6)),
            this.upgradeGoldMat
          );
          lectern.position.set(0.054, 0.02, 0.042);
          sub.add(body, roof, skylight, lectern);
          break;
        }
        case 'observatory': {
          const tower = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-obs-tower', () => new THREE.CylinderGeometry(0.056, 0.064, 0.145, 8)),
            this.upgradeStoneMat
          );
          tower.position.set(0, 0.068, 0);
          const dome = new THREE.Mesh(
            this.getSharedUpgradeGeo(
              'mod-exch-dome',
              () => new THREE.SphereGeometry(0.052, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
            ),
            this.upgradeGoldMat
          );
          dome.position.set(0, 0.138, 0);
          const telescope = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-tele-tube', () => new THREE.CylinderGeometry(0.014, 0.018, 0.095, 6)),
            this.upgradeDarkMetalMat
          );
          telescope.position.set(0.035, 0.168, 0.035);
          telescope.rotation.z = -0.75;
          telescope.rotation.y = -Math.PI / 4;
          sub.add(tower, dome, telescope);
          break;
        }
        case 'chancery_hall': {
          const hall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-chancery-body', () => new THREE.BoxGeometry(0.135, 0.095, 0.105)),
            this.upgradeStoneMat
          );
          hall.position.set(0, 0.048, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-chancery-roof', () => new THREE.ConeGeometry(0.105, 0.072, 4)),
            this.upgradeGoldMat
          );
          roof.position.set(0, 0.13, 0);
          roof.rotation.y = Math.PI / 4;
          const sealArch = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-win-tall', () => new THREE.BoxGeometry(0.032, 0.056, 0.018)),
            this.commerceGoldGlowMat
          );
          sealArch.position.set(0, 0.046, 0.052);
          sub.add(hall, roof, sealArch);
          break;
        }
        case 'gatehouse': {
          const towerGeo = this.getSharedUpgradeGeo(
            'mod-gate-tower',
            () => new THREE.CylinderGeometry(0.036, 0.042, 0.14, 6)
          );
          const leftT = new THREE.Mesh(towerGeo, this.upgradeStoneMat);
          leftT.position.set(-0.052, 0.07, 0);
          const rightT = new THREE.Mesh(towerGeo, this.upgradeStoneMat);
          rightT.position.set(0.052, 0.07, 0);
          const lintel = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gate-lintel', () => new THREE.BoxGeometry(0.135, 0.038, 0.068)),
            this.upgradeStoneMat
          );
          lintel.position.set(0, 0.115, 0);
          const portcullis = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gate-iron', () => new THREE.BoxGeometry(0.064, 0.088, 0.016)),
            this.upgradeDarkMetalMat
          );
          portcullis.position.set(0, 0.046, 0.02);
          const gateLantern = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          gateLantern.position.set(0, 0.145, 0.028);
          sub.add(leftT, rightT, lintel, portcullis, gateLantern);
          break;
        }
        case 'armory': {
          const bunker = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-arm-body', () => new THREE.BoxGeometry(0.12, 0.088, 0.105)),
            this.upgradeStoneMat
          );
          bunker.position.set(0, 0.04, 0);
          const parapet = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-arm-parapet', () => new THREE.BoxGeometry(0.128, 0.022, 0.112)),
            this.upgradeDarkMetalMat
          );
          parapet.position.set(0, 0.094, 0);
          const rack = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          rack.position.set(0, 0.046, 0.054);
          sub.add(bunker, parapet, rack);
          break;
        }
        case 'watch_beacon': {
          const base = new THREE.Mesh(lhBaseGeo, this.upgradeStoneMat);
          base.position.set(0, 0.02, 0);
          const shaft = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-beacon-shaft', () => new THREE.CylinderGeometry(0.036, 0.048, 0.145, 4)),
            this.upgradeTimberMat
          );
          shaft.position.set(0, 0.115, 0);
          const brazier = new THREE.Mesh(lhGalleryGeo, this.upgradeDarkMetalMat);
          brazier.position.set(0, 0.195, 0);
          const flame = new THREE.Mesh(emberOrbGeo, this.upgradeEmberMat);
          flame.position.set(0, 0.228, 0);
          const crownGlow = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          crownGlow.position.set(0, 0.242, 0);
          sub.add(base, shaft, brazier, flame, crownGlow);
          break;
        }
        case 'training_yard': {
          const pad = new THREE.Mesh(plazaPadGeo, this.upgradeStoneMat);
          pad.position.set(0, 0.008, 0);
          const rack = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-yard-rack', () => new THREE.BoxGeometry(0.11, 0.052, 0.018)),
            this.upgradeTimberMat
          );
          rack.position.set(0, 0.038, -0.045);
          const targetGeo = this.getSharedUpgradeGeo(
            'mod-target',
            () => new THREE.CylinderGeometry(0.024, 0.024, 0.016, 8)
          );
          const t1 = new THREE.Mesh(targetGeo, this.upgradeCanvasMat);
          t1.position.set(-0.036, 0.042, 0.025);
          t1.rotation.x = Math.PI / 2;
          const t2 = new THREE.Mesh(targetGeo, this.upgradeRoofMat);
          t2.position.set(0.036, 0.042, 0.025);
          t2.rotation.x = Math.PI / 2;
          const spear = new THREE.Mesh(lampPoleGeo, this.upgradeDarkMetalMat);
          spear.position.set(0.056, 0.055, -0.045);
          sub.add(pad, rack, t1, t2, spear);
          break;
        }
        case 'hunters_lodge': {
          const lodgeBody = new THREE.Mesh(shopBodyGeo, this.upgradeTimberMat);
          lodgeBody.scale.set(0.85, 0.85, 0.85);
          lodgeBody.position.set(0, 0.036, 0);
          const lodgeRoof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          lodgeRoof.scale.set(0.85, 0.85, 0.85);
          lodgeRoof.position.set(0, 0.095, 0);
          lodgeRoof.rotation.y = Math.PI / 4;
          const rack = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hunt-rack', () => new THREE.BoxGeometry(0.06, 0.048, 0.014)),
            this.upgradeCanvasMat
          );
          rack.position.set(0, 0.026, 0.054);
          sub.add(lodgeBody, lodgeRoof, rack);
          break;
        }
        case 'foraging_rack': {
          const table = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-forage-tbl', () => new THREE.BoxGeometry(0.095, 0.034, 0.065)),
            this.upgradeTimberMat
          );
          table.position.set(0, 0.017, 0);
          const canopy = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-forage-canopy', () => new THREE.BoxGeometry(0.105, 0.014, 0.075)),
            this.upgradeCanvasMat
          );
          canopy.position.set(0, 0.068, 0);
          canopy.rotation.x = 0.2;
          const p1 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          p1.position.set(-0.042, 0.035, -0.024);
          const p2 = new THREE.Mesh(lampPoleGeo, this.upgradeTimberMat);
          p2.position.set(0.042, 0.035, -0.024);
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          crate.position.set(0.028, 0.044, 0.01);
          sub.add(table, canopy, p1, p2, crate);
          break;
        }
        case 'lumber_camp': {
          const log1 = new THREE.Mesh(logSmGeo, this.upgradeTimberMat);
          log1.rotation.z = Math.PI / 2;
          log1.position.set(0, 0.016, 0.018);
          const log2 = new THREE.Mesh(logSmGeo, this.upgradeTimberMat);
          log2.rotation.z = Math.PI / 2;
          log2.position.set(0, 0.016, -0.018);
          const log3 = new THREE.Mesh(logSmGeo, this.upgradeTimberMat);
          log3.rotation.z = Math.PI / 2;
          log3.position.set(0, 0.042, 0);
          const stump = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-stump', () => new THREE.CylinderGeometry(0.026, 0.032, 0.032, 6)),
            this.upgradeTimberMat
          );
          stump.position.set(0.055, 0.016, 0.035);
          sub.add(log1, log2, log3, stump);
          break;
        }
        case 'tracking_post': {
          const post = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-track-post', () => new THREE.CylinderGeometry(0.02, 0.028, 0.14, 6)),
            this.upgradeTimberMat
          );
          post.position.set(0, 0.07, 0);
          const platform = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-track-plat', () => new THREE.BoxGeometry(0.075, 0.016, 0.075)),
            this.upgradeTimberMat
          );
          platform.position.set(0, 0.135, 0);
          const beacon = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          beacon.position.set(0, 0.165, 0);
          sub.add(post, platform, beacon);
          break;
        }
        case 'cabin_storehouse': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeTimberMat);
          base.scale.set(0.85, 0.85, 0.85);
          base.position.set(0, 0.026, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.scale.set(0.85, 0.85, 0.85);
          roof.position.set(0, 0.082, 0);
          roof.rotation.y = Math.PI / 4;
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeCanvasMat);
          crate.position.set(0.052, 0.015, 0.035);
          sub.add(base, roof, crate);
          break;
        }
        case 'council_house': {
          const hall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-council-hall', () => new THREE.BoxGeometry(0.125, 0.095, 0.105)),
            this.upgradeStoneMat
          );
          hall.position.set(0, 0.048, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.125, 0);
          roof.rotation.y = Math.PI / 4;
          const crest = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          crest.position.set(0, 0.168, 0);
          const win = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          win.position.set(0, 0.054, 0.054);
          sub.add(hall, roof, crest, win);
          break;
        }
        case 'municipal_warehouse': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeStoneMat);
          base.position.set(0, 0.029, 0);
          const loft = new THREE.Mesh(whLoftGeo, this.upgradeTimberMat);
          loft.position.set(0, 0.078, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.132, 0);
          roof.rotation.y = Math.PI / 4;
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          crate.position.set(0.056, 0.015, 0.045);
          sub.add(base, loft, roof, crate);
          break;
        }
        case 'tax_office': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeStoneMat);
          body.position.set(0, 0.042, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeGoldMat);
          roof.position.set(0, 0.115, 0);
          roof.rotation.y = Math.PI / 4;
          const win = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          win.position.set(0, 0.048, 0.048);
          sub.add(body, roof, win);
          break;
        }
        case 'works_office': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeTimberMat);
          body.position.set(0, 0.042, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.115, 0);
          roof.rotation.y = Math.PI / 4;
          const beam = new THREE.Mesh(logSmGeo, this.upgradeDarkMetalMat);
          beam.position.set(0.056, 0.05, 0);
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeStoneMat);
          crate.position.set(-0.056, 0.015, 0.036);
          sub.add(body, roof, beam, crate);
          break;
        }
        case 'civic_archive': {
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-arch-body', () => new THREE.BoxGeometry(0.115, 0.092, 0.105)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.046, 0);
          const dome = new THREE.Mesh(
            this.getSharedUpgradeGeo(
              'mod-arch-dome',
              () => new THREE.SphereGeometry(0.046, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
            ),
            this.upgradeRoofMat
          );
          dome.position.set(0, 0.092, 0);
          const win = new THREE.Mesh(winSmGeo, this.nightLanternGlowMat);
          win.position.set(0, 0.052, 0.054);
          sub.add(body, dome, win);
          break;
        }
        case 'admin_garrison': {
          const tower = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gar-tower', () => new THREE.CylinderGeometry(0.052, 0.06, 0.145, 6)),
            this.upgradeStoneMat
          );
          tower.position.set(0, 0.072, 0);
          const cap = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gar-cap', () => new THREE.ConeGeometry(0.065, 0.06, 6)),
            this.upgradeRoofMat
          );
          cap.position.set(0, 0.172, 0);
          const torch = new THREE.Mesh(emberOrbGeo, this.nightLanternGlowMat);
          torch.position.set(0, 0.15, 0.052);
          sub.add(tower, cap, torch);
          break;
        }
        case 'compost_yard': {
          const bin = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-compost-bin', () => new THREE.BoxGeometry(0.115, 0.044, 0.095)),
            this.upgradeTimberMat
          );
          bin.position.set(0, 0.022, 0);
          const mound = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-compost-mound', () => new THREE.SphereGeometry(0.042, 7, 5)),
            this.upgradeFoliageMat
          );
          mound.scale.set(1.15, 0.65, 0.95);
          mound.position.set(0, 0.036, 0);
          const fork = new THREE.Mesh(postSmGeo, this.upgradeDarkMetalMat);
          fork.position.set(0.052, 0.048, 0.038);
          fork.rotation.z = -0.18;
          sub.add(bin, mound, fork);
          break;
        }
        case 'greenhouse': {
          const sill = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gh-sill', () => new THREE.BoxGeometry(0.13, 0.026, 0.105)),
            this.upgradeStoneMat
          );
          sill.position.set(0, 0.013, 0);
          const glassBody = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gh-body', () => new THREE.BoxGeometry(0.118, 0.068, 0.092)),
            this.waterMat
          );
          glassBody.position.set(0, 0.058, 0);
          const glassRoof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-gh-roof', () => new THREE.ConeGeometry(0.088, 0.056, 4)),
            this.waterMat
          );
          glassRoof.position.set(0, 0.118, 0);
          glassRoof.rotation.y = Math.PI / 4;
          const growOrb = new THREE.Mesh(orbSmGeo, this.windowWarmGlowMat);
          growOrb.position.set(0, 0.058, 0);
          sub.add(sill, glassBody, glassRoof, growOrb);
          break;
        }
        case 'millstones': {
          const pad = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ms-pad', () => new THREE.CylinderGeometry(0.064, 0.07, 0.02, 8)),
            this.upgradeStoneMat
          );
          pad.position.set(0, 0.01, 0);
          const wheelGeo = this.getSharedUpgradeGeo(
            'mod-ms-wheel',
            () => new THREE.CylinderGeometry(0.044, 0.044, 0.022, 10)
          );
          const stoneA = new THREE.Mesh(wheelGeo, this.upgradeStoneMat);
          stoneA.position.set(-0.02, 0.055, 0);
          stoneA.rotation.z = Math.PI / 2;
          const stoneB = new THREE.Mesh(wheelGeo, this.upgradeStoneMat);
          stoneB.position.set(0.026, 0.055, 0.015);
          stoneB.rotation.z = Math.PI / 2;
          const frame = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          frame.position.set(0, 0.052, -0.042);
          sub.add(pad, stoneA, stoneB, frame);
          break;
        }
        case 'flour_granary': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeStoneMat);
          base.scale.set(0.88, 0.88, 0.88);
          base.position.set(0, 0.026, 0);
          const loft = new THREE.Mesh(whLoftGeo, this.upgradeTimberMat);
          loft.scale.set(0.88, 0.88, 0.88);
          loft.position.set(0, 0.072, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.scale.set(0.88, 0.88, 0.88);
          roof.position.set(0, 0.122, 0);
          roof.rotation.y = Math.PI / 4;
          const sack = new THREE.Mesh(crateSmGeo, this.upgradeCanvasMat);
          sack.position.set(0.052, 0.015, 0.044);
          sub.add(base, loft, roof, sack);
          break;
        }
        case 'bakery_annex': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeStoneMat);
          body.position.set(0, 0.04, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.112, 0);
          roof.rotation.y = Math.PI / 4;
          const ovenGlow = new THREE.Mesh(emberOrbGeo, this.upgradeEmberMat);
          ovenGlow.scale.setScalar(0.82);
          ovenGlow.position.set(0, 0.028, 0.048);
          const chimney = new THREE.Mesh(postSmGeo, this.upgradeStoneMat);
          chimney.position.set(-0.032, 0.11, -0.028);
          const win = new THREE.Mesh(winSmGeo, this.windowWarmGlowMat);
          win.position.set(0.046, 0.048, 0);
          win.rotation.y = Math.PI / 2;
          sub.add(body, roof, ovenGlow, chimney, win);
          break;
        }
        case 'hydraulic_wheel': {
          const trough = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hw-trough', () => new THREE.BoxGeometry(0.11, 0.022, 0.11)),
            this.waterMat
          );
          trough.position.set(0, 0.011, 0);
          const wheel = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hw-wheel', () => new THREE.CylinderGeometry(0.055, 0.055, 0.028, 10)),
            this.upgradeTimberMat
          );
          wheel.position.set(0, 0.062, 0);
          wheel.rotation.z = Math.PI / 2;
          const axle = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hw-axle', () => new THREE.CylinderGeometry(0.014, 0.014, 0.088, 6)),
            this.upgradeDarkMetalMat
          );
          axle.position.set(0, 0.062, 0);
          axle.rotation.z = Math.PI / 2;
          sub.add(trough, wheel, axle);
          break;
        }
        case 'sluice_gate': {
          const pierGeo = this.getSharedUpgradeGeo(
            'mod-sg-pier',
            () => new THREE.BoxGeometry(0.032, 0.095, 0.05)
          );
          const pL = new THREE.Mesh(pierGeo, this.upgradeStoneMat);
          pL.position.set(-0.042, 0.048, 0);
          const pR = new THREE.Mesh(pierGeo, this.upgradeStoneMat);
          pR.position.set(0.042, 0.048, 0);
          const gate = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-sg-gate', () => new THREE.BoxGeometry(0.072, 0.052, 0.018)),
            this.upgradeDarkMetalMat
          );
          gate.position.set(0, 0.042, 0);
          const water = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-sg-water', () => new THREE.BoxGeometry(0.055, 0.016, 0.12)),
            this.waterMat
          );
          water.position.set(0, 0.008, 0);
          sub.add(pL, pR, gate, water);
          break;
        }
        case 'customs_house': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeStoneMat);
          body.position.set(0, 0.042, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeGoldMat);
          roof.position.set(0, 0.115, 0);
          roof.rotation.y = Math.PI / 4;
          const scaleFinial = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          scaleFinial.position.set(0, 0.156, 0);
          const win = new THREE.Mesh(winSmGeo, this.commerceGoldGlowMat);
          win.position.set(0, 0.048, 0.048);
          sub.add(body, roof, scaleFinial, win);
          break;
        }
        case 'shipyard_slipway': {
          const ramp = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ss-ramp', () => new THREE.BoxGeometry(0.09, 0.018, 0.14)),
            this.upgradeTimberMat
          );
          ramp.position.set(0, 0.012, 0);
          ramp.rotation.x = 0.12;
          const hull = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ss-hull', () => new THREE.BoxGeometry(0.054, 0.042, 0.105)),
            this.upgradeTimberMat
          );
          hull.position.set(0, 0.036, 0);
          const derrick = new THREE.Mesh(postSmGeo, this.upgradeDarkMetalMat);
          derrick.position.set(0.054, 0.052, -0.036);
          const lantern = new THREE.Mesh(orbSmGeo, this.commerceGoldGlowMat);
          lantern.position.set(0.054, 0.102, -0.036);
          sub.add(ramp, hull, derrick, lantern);
          break;
        }
        case 'harbor_chains': {
          const capstanGeo = this.getSharedUpgradeGeo(
            'mod-hc-capstan',
            () => new THREE.CylinderGeometry(0.026, 0.032, 0.068, 6)
          );
          const cL = new THREE.Mesh(capstanGeo, this.upgradeStoneMat);
          cL.position.set(-0.048, 0.034, 0);
          const cR = new THREE.Mesh(capstanGeo, this.upgradeStoneMat);
          cR.position.set(0.048, 0.034, 0);
          const chainBar = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-hc-chain', () => new THREE.BoxGeometry(0.11, 0.016, 0.016)),
            this.upgradeDarkMetalMat
          );
          chainBar.position.set(0, 0.045, 0);
          const beacon = new THREE.Mesh(orbSmGeo, this.commerceGoldGlowMat);
          beacon.position.set(-0.048, 0.078, 0);
          sub.add(cL, cR, chainBar, beacon);
          break;
        }
        case 'kitchen_garden': {
          const bed = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-kg-bed', () => new THREE.BoxGeometry(0.115, 0.024, 0.095)),
            this.upgradeTimberMat
          );
          bed.position.set(0, 0.012, 0);
          const cropGeo = this.getSharedUpgradeGeo(
            'mod-kg-crop',
            () => new THREE.BoxGeometry(0.095, 0.024, 0.024)
          );
          const row1 = new THREE.Mesh(cropGeo, this.upgradeFoliageMat);
          row1.position.set(0, 0.03, -0.022);
          const row2 = new THREE.Mesh(cropGeo, this.upgradeFoliageMat);
          row2.position.set(0, 0.03, 0.022);
          const basket = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          basket.position.set(0.042, 0.02, 0.048);
          sub.add(bed, row1, row2, basket);
          break;
        }
        case 'domestic_workshop': {
          const bench = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-dw-bench', () => new THREE.BoxGeometry(0.105, 0.038, 0.072)),
            this.upgradeTimberMat
          );
          bench.position.set(0, 0.019, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-dw-roof', () => new THREE.BoxGeometry(0.115, 0.016, 0.084)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.086, 0);
          roof.rotation.x = 0.18;
          const p1 = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          p1.position.set(-0.046, 0.045, -0.028);
          const p2 = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          p2.position.set(0.046, 0.045, -0.028);
          const anvil = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-anvil', () => new THREE.BoxGeometry(0.036, 0.028, 0.022)),
            this.upgradeDarkMetalMat
          );
          anvil.position.set(-0.022, 0.048, 0.012);
          const lantern = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          lantern.position.set(0.046, 0.072, 0.032);
          sub.add(bench, roof, p1, p2, anvil, lantern);
          break;
        }
        case 'family_depot': {
          const base = new THREE.Mesh(whBaseGeo, this.upgradeStoneMat);
          base.scale.set(0.82, 0.82, 0.82);
          base.position.set(0, 0.024, 0);
          const loft = new THREE.Mesh(whLoftGeo, this.upgradeTimberMat);
          loft.scale.set(0.82, 0.82, 0.82);
          loft.position.set(0, 0.066, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeRoofMat);
          roof.scale.set(0.82, 0.82, 0.82);
          roof.position.set(0, 0.112, 0);
          roof.rotation.y = Math.PI / 4;
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          crate.position.set(0.048, 0.015, 0.042);
          sub.add(base, loft, roof, crate);
          break;
        }
        case 'village_market_stall': {
          const table = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vms-tbl', () => new THREE.BoxGeometry(0.118, 0.036, 0.075)),
            this.upgradeTimberMat
          );
          table.position.set(0, 0.018, 0);
          const awning = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vms-awning', () => new THREE.BoxGeometry(0.13, 0.016, 0.088)),
            this.upgradeCanvasMat
          );
          awning.position.set(0, 0.086, 0);
          awning.rotation.x = 0.22;
          const p1 = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          p1.position.set(-0.05, 0.044, -0.028);
          const p2 = new THREE.Mesh(postSmGeo, this.upgradeTimberMat);
          p2.position.set(0.05, 0.044, -0.028);
          const goods = new THREE.Mesh(crateSmGeo, this.upgradeGoldMat);
          goods.position.set(-0.024, 0.048, 0.008);
          const orb = new THREE.Mesh(orbSmGeo, this.commerceGoldGlowMat);
          orb.position.set(0.05, 0.075, 0.032);
          sub.add(table, awning, p1, p2, goods, orb);
          break;
        }
        case 'village_granary': {
          const pad = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vg-pad', () => new THREE.CylinderGeometry(0.068, 0.074, 0.022, 8)),
            this.upgradeStoneMat
          );
          pad.position.set(0, 0.011, 0);
          const drum = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vg-drum', () => new THREE.CylinderGeometry(0.056, 0.06, 0.115, 8)),
            this.upgradeTimberMat
          );
          drum.position.set(0, 0.078, 0);
          const cap = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vg-cap', () => new THREE.ConeGeometry(0.068, 0.068, 8)),
            this.upgradeRoofMat
          );
          cap.position.set(0, 0.168, 0);
          const sack = new THREE.Mesh(crateSmGeo, this.upgradeCanvasMat);
          sack.position.set(0.048, 0.015, 0.044);
          const lamp = new THREE.Mesh(orbSmGeo, this.nightLanternGlowMat);
          lamp.position.set(0, 0.105, 0.058);
          sub.add(pad, drum, cap, sack, lamp);
          break;
        }
        case 'village_workshop': {
          const body = new THREE.Mesh(shopBodyGeo, this.upgradeTimberMat);
          body.position.set(0, 0.042, 0);
          const roof = new THREE.Mesh(shopRoofGeo, this.upgradeRoofMat);
          roof.position.set(0, 0.115, 0);
          roof.rotation.y = Math.PI / 4;
          const chimney = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-vw-chim', () => new THREE.BoxGeometry(0.028, 0.135, 0.028)),
            this.upgradeStoneMat
          );
          chimney.position.set(-0.035, 0.095, -0.028);
          const kiln = new THREE.Mesh(winSmGeo, this.upgradeEmberMat);
          kiln.position.set(0, 0.045, 0.048);
          const crate = new THREE.Mesh(crateSmGeo, this.upgradeDarkMetalMat);
          crate.position.set(0.055, 0.015, 0.036);
          sub.add(body, roof, chimney, kiln, crate);
          break;
        }
        case 'noble_garden': {
          const pad = new THREE.Mesh(plazaPadGeo, this.upgradeStoneMat);
          pad.position.set(0, 0.008, 0);
          const basin = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-ng-basin', () => new THREE.CylinderGeometry(0.044, 0.05, 0.028, 8)),
            this.waterMat
          );
          basin.position.set(0, 0.024, 0);
          const finial = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          finial.position.set(0, 0.054, 0);
          const hedgeGeo = this.getSharedUpgradeGeo(
            'mod-hedge',
            () => new THREE.BoxGeometry(0.028, 0.028, 0.028)
          );
          const offsets: Array<[number, number]> = [
            [-0.048, -0.048],
            [0.048, -0.048],
            [-0.048, 0.048],
            [0.048, 0.048],
          ];
          sub.add(pad, basin, finial);
          for (const [hx, hz] of offsets) {
            const bush = new THREE.Mesh(hedgeGeo, this.upgradeFoliageMat);
            bush.position.set(hx, 0.032, hz);
            sub.add(bush);
          }
          break;
        }
        case 'banquet_hall': {
          const hall = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-bh-body', () => new THREE.BoxGeometry(0.135, 0.095, 0.115)),
            this.upgradeStoneMat
          );
          hall.position.set(0, 0.048, 0);
          const roof = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-bh-roof', () => new THREE.ConeGeometry(0.105, 0.078, 4)),
            this.upgradeRoofMat
          );
          roof.position.set(0, 0.132, 0);
          roof.rotation.y = Math.PI / 4;
          const crest = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          crest.position.set(0, 0.175, 0);
          const win = new THREE.Mesh(winSmGeo, this.windowWarmGlowMat);
          win.position.set(0, 0.055, 0.058);
          const colL = new THREE.Mesh(lampPoleGeo, this.upgradeGoldMat);
          colL.position.set(-0.048, 0.042, 0.062);
          const colR = new THREE.Mesh(lampPoleGeo, this.upgradeGoldMat);
          colR.position.set(0.048, 0.042, 0.062);
          sub.add(hall, roof, crest, win, colL, colR);
          break;
        }
        case 'seigneurial_office': {
          const body = new THREE.Mesh(
            this.getSharedUpgradeGeo('mod-so-body', () => new THREE.BoxGeometry(0.12, 0.098, 0.105)),
            this.upgradeStoneMat
          );
          body.position.set(0, 0.049, 0);
          const roof = new THREE.Mesh(whRoofGeo, this.upgradeGoldMat);
          roof.scale.set(0.9, 0.9, 0.9);
          roof.position.set(0, 0.128, 0);
          roof.rotation.y = Math.PI / 4;
          const crest = new THREE.Mesh(finialSmGeo, this.upgradeGoldMat);
          crest.position.set(0, 0.168, 0);
          const win = new THREE.Mesh(winSmGeo, this.commerceGoldGlowMat);
          win.position.set(0, 0.056, 0.054);
          const brazier = new THREE.Mesh(orbSmGeo, this.commerceGoldGlowMat);
          brazier.position.set(0.054, 0.052, 0.054);
          sub.add(body, roof, crest, win, brazier);
          break;
        }
        default: {
          const _exhaustive: never = kind;
          void _exhaustive;
          break;
        }
      }

      if (sub.children.length > 0) {
        group.add(sub);
      }
    }
  }

  public setAtmosphereState(params: {
    phase: DayPhaseId;
    season: SeasonId;
    seasonProgress: number;
    weather: ClimateWeatherId;
    worldSeed?: number;
    snap?: boolean;
  }) {
    const { phase, season, seasonProgress, weather, worldSeed, snap = false } = params;
    this.currentAtmosTarget = computeAtmosphereTarget({ phase, season, weather });

    const seed = worldSeed ?? this.currentWorldSeed;
    const progressBucket = Math.round(seasonProgress * 12);
    const terrainSig = `${season}:${progressBucket}:${weather}:${seed}`;
    const terrainChanged = terrainSig !== this.lastTerrainSeasonSig;

    const seasonChanged = season !== this.currentSeason;
    this.currentSeason = season;
    this.currentSeasonProgress = seasonProgress;
    this.currentWeather = weather;
    this.currentWorldSeed = seed;

    if (terrainChanged) {
      this.lastTerrainSeasonSig = terrainSig;
      this.applySeasonalTerrainColors();
    }
    if (seasonChanged) {
      this.refreshLivingWorldPlan();
    }

    if (snap) {
      this.applyAtmosphereImmediate(this.currentAtmosTarget);
      this.atmosDirty = false;
      this.wakeRenderLoop();
    } else {
      this.atmosDirty = true;
      this.wakeRenderLoop();
    }
  }

  private applyAtmosphereImmediate(t: AtmosphereTarget) {
    this.curSunAzimuth = t.sunAzimuthRad;
    this.curSunElevation = t.sunElevationRad;
    this.curSunColor.setHex(t.sunColorHex);
    this.curSunIntensity = t.sunIntensity;
    this.curHemiSky.setHex(t.hemiSkyHex);
    this.curHemiGround.setHex(t.hemiGroundHex);
    this.curHemiIntensity = t.hemiIntensity;
    this.curRimColor.setHex(t.rimColorHex);
    this.curRimIntensity = t.rimIntensity;
    this.curSkyColor.setHex(t.skyHex);
    this.curFogColor.setHex(t.fogHex);
    this.curFogNear = t.fogNear;
    this.curFogFar = t.fogFar;
    this.curWaterTint.setHex(t.waterTintHex);
    this.curExposure = t.exposure;
    this.curEnvIntensity = t.environmentIntensity;
    this.curNightGlow = Math.max(t.cityNightGlow, t.roadLampGlow);
    this.curStarOpacity = t.starVisibility;
    this.commitAtmosphereToScene();
  }

  private commitAtmosphereToScene() {
    this.sunLight.color.copy(this.curSunColor);
    this.sunLight.intensity = this.curSunIntensity;
    this.hemiLight.color.copy(this.curHemiSky);
    this.hemiLight.groundColor.copy(this.curHemiGround);
    this.hemiLight.intensity = this.curHemiIntensity;
    this.rimLight.color.copy(this.curRimColor);
    this.rimLight.intensity = this.curRimIntensity;

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.curSkyColor);
    }
    this.sceneFog.color.copy(this.curFogColor);
    this.sceneFog.near = this.curFogNear;
    this.sceneFog.far = this.curFogFar;
    this.waterMat.color.copy(this.curWaterTint);
    this.renderer.toneMappingExposure = this.curExposure;
    this.scene.environmentIntensity = this.curEnvIntensity;

    this.nightLanternGlowMat.emissiveIntensity = 0.08 + this.curNightGlow * 2.75;
    this.windowWarmGlowMat.emissiveIntensity = 0.04 + this.curNightGlow * 2.35;
    this.commerceGoldGlowMat.emissiveIntensity = 0.06 + this.curNightGlow * 2.55;
    this.arcaneBeaconGlowMat.emissiveIntensity = 0.08 + this.curNightGlow * 2.2;
    const poolOpacity = Math.max(0, (this.curNightGlow - 0.14) * 0.62);
    this.lightPoolsMat.opacity = poolOpacity;
    this.lightPoolsMesh.visible = poolOpacity > 0.015 && this.lightPoolsMesh.count > 0;
    this.starsMat.opacity = this.curStarOpacity;
    this.starsPoints.visible = this.curStarOpacity > 0.02;
    this.updateSunDirection();
  }

  private updateSunDirection() {
    const focusX = this.gameState === 'title' ? this.getHomeWorldPos().x : this.camTarget.x;
    const focusZ = this.gameState === 'title' ? this.getHomeWorldPos().z : this.camTarget.z;
    const dist = 30;
    const horiz = Math.cos(this.curSunElevation) * dist;
    const sy = Math.max(6, Math.sin(this.curSunElevation) * dist);
    this.sunLight.position.set(
      focusX + Math.cos(this.curSunAzimuth) * horiz,
      sy,
      focusZ + Math.sin(this.curSunAzimuth) * horiz
    );
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.starsPoints.position.set(focusX, 0, focusZ);
  }

  private updateAtmosphereStep(dt: number) {
    if (!this.atmosDirty) return;
    const t = this.currentAtmosTarget;
    const lambda = 5.4;
    const alpha = 1 - Math.exp(-lambda * dt);

    this.curSunAzimuth = THREE.MathUtils.damp(this.curSunAzimuth, t.sunAzimuthRad, lambda, dt);
    this.curSunElevation = THREE.MathUtils.damp(this.curSunElevation, t.sunElevationRad, lambda, dt);
    this.curSunIntensity = THREE.MathUtils.damp(this.curSunIntensity, t.sunIntensity, lambda, dt);
    this.curHemiIntensity = THREE.MathUtils.damp(this.curHemiIntensity, t.hemiIntensity, lambda, dt);
    this.curRimIntensity = THREE.MathUtils.damp(this.curRimIntensity, t.rimIntensity, lambda, dt);
    this.curFogNear = THREE.MathUtils.damp(this.curFogNear, t.fogNear, lambda, dt);
    this.curFogFar = THREE.MathUtils.damp(this.curFogFar, t.fogFar, lambda, dt);
    this.curExposure = THREE.MathUtils.damp(this.curExposure, t.exposure, lambda, dt);
    this.curEnvIntensity = THREE.MathUtils.damp(
      this.curEnvIntensity,
      t.environmentIntensity,
      lambda,
      dt
    );
    const targetGlow = Math.max(t.cityNightGlow, t.roadLampGlow);
    this.curNightGlow = THREE.MathUtils.damp(this.curNightGlow, targetGlow, lambda, dt);
    this.curStarOpacity = THREE.MathUtils.damp(this.curStarOpacity, t.starVisibility, lambda, dt);

    this.curSunColor.lerp(_targetColorTmp.setHex(t.sunColorHex), alpha);
    this.curHemiSky.lerp(_targetColorTmp.setHex(t.hemiSkyHex), alpha);
    this.curHemiGround.lerp(_targetColorTmp.setHex(t.hemiGroundHex), alpha);
    this.curRimColor.lerp(_targetColorTmp.setHex(t.rimColorHex), alpha);
    this.curSkyColor.lerp(_targetColorTmp.setHex(t.skyHex), alpha);
    this.curFogColor.lerp(_targetColorTmp.setHex(t.fogHex), alpha);
    this.curWaterTint.lerp(_targetColorTmp.setHex(t.waterTintHex), alpha);

    this.commitAtmosphereToScene();

    if (
      Math.abs(this.curSunIntensity - t.sunIntensity) < 0.005 &&
      Math.abs(this.curEnvIntensity - t.environmentIntensity) < 0.004 &&
      Math.abs(this.curExposure - t.exposure) < 0.004 &&
      Math.abs(this.curNightGlow - targetGlow) < 0.005 &&
      Math.abs(this.curStarOpacity - t.starVisibility) < 0.005 &&
      Math.abs(this.curSunElevation - t.sunElevationRad) < 0.005
    ) {
      this.applyAtmosphereImmediate(t);
      this.atmosDirty = false;
    }
  }

  private getSeasonalTerrainMaterial(
    assetName: string,
    subIdx: number,
    baseMat: THREE.Material | THREE.Material[]
  ): THREE.Material | THREE.Material[] {
    const cacheKey = `${assetName}:${subIdx}`;
    let cached = this.seasonalTerrainMats.get(cacheKey);
    if (!cached) {
      const enableCanopyWind =
        assetName === 'grass-forest' || assetName === 'dirt-lumber';
      const enableWaterShader =
        assetName === 'water' ||
        assetName === 'water-island' ||
        assetName === 'water-rocks' ||
        assetName.startsWith('river-');
      cached = createSeasonalTerrainMaterialVariant(baseMat, {
        enableCanopyWind,
        enableWaterShader,
        isIslandTile: assetName === 'water-island',
        isRocksTile: assetName === 'water-rocks',
      });
      this.seasonalTerrainMats.set(cacheKey, cached);
    }
    return cached;
  }

  private getTileSeasonalProfile(
    tile: PlacedHex,
    owner: HexOwner,
    assetName: string
  ) {
    const ownerTintHex =
      owner === 'player'
        ? 0xffffff
        : owner === 'iron_clan'
          ? 0xf2b5b5
          : owner === 'azure_league'
            ? 0xb5d0f2
            : 0x8fa7be;
    return computeHexSeasonalVisualProfile({
      q: tile.q,
      r: tile.r,
      tile,
      assetName,
      ownerTintHex,
      season: this.currentSeason,
      seasonProgress: this.currentSeasonProgress,
      weather: this.currentWeather,
      worldCols: this.currentWorldState.worldCols,
      worldRows: this.currentWorldState.worldRows,
      worldSeed: this.currentWorldSeed,
    });
  }

  private applySeasonalTerrainColors() {
    for (const bucket of this.terrainInstanceEntries) {
      const { im, assetName, entries } = bucket;
      const seasonAttr = im.geometry.getAttribute('aSeasonData') as
        | THREE.InstancedBufferAttribute
        | undefined;
      for (let i = 0; i < entries.length; i++) {
        const { tile, owner } = entries[i];
        const profile = this.getTileSeasonalProfile(tile, owner, assetName);
        im.setColorAt(i, _colorTmp.setHex(profile.instanceTintHex));
        if (seasonAttr) {
          seasonAttr.setXYZW(
            i,
            profile.foliageShift,
            profile.snowAmount,
            profile.wetnessOrIce,
            profile.isDeciduous ? 1.0 : 0.0
          );
        }
      }
      if (im.instanceColor) {
        im.instanceColor.needsUpdate = true;
      }
      if (seasonAttr) {
        seasonAttr.needsUpdate = true;
      }
    }
    this.rebuildSeasonalDetailLayers();
    this.wakeRenderLoop();
  }

  private rebuildSeasonalDetailLayers() {
    const baseCropState = computeFarmCropVisualState({
      season: this.currentSeason,
      seasonProgress: this.currentSeasonProgress,
      farmLevel: 1,
      weather: this.currentWeather,
    });
    this.fertileOverlayMat.color.setHex(baseCropState.furrowColorHex);

    const tileKeysSig = Object.keys(this.currentWorldState.hexes).length;
    const progressBucket = Math.round(this.currentSeasonProgress * 12);
    const farmSig = Object.values(this.currentWorldState.hexes)
      .filter((t) => HEX_ASSETS[t.structureIndex]?.name === 'building-farm')
      .map((t) => `${t.q},${t.r}:${t.level ?? 1}:${this.lastUnderConstructionKeys.has(hexKey(t.q, t.r)) ? 'u' : 'c'}`)
      .join('|');
    const detailSig = `${this.currentSeason}:${progressBucket}:${this.currentWeather}:${tileKeysSig}:${farmSig}`;
    if (detailSig === this.lastSeasonalDetailsSig) return;
    this.lastSeasonalDetailsSig = detailSig;

    const flowerTransforms: Array<{ x: number; z: number; scale: number; rot: number; color: number }> = [];
    const cropRows: Array<{
      x: number;
      z: number;
      rotY: number;
      stalkScale: number;
      headScale: number;
      stalkColor: number;
      headColor: number;
    }> = [];
    const iceHexes: Array<{ x: number; z: number; scale: number }> = [];

    const FLOWER_PALETTE = [0xfef08a, 0xf9a8d4, 0xffffff, 0xbae6fd];
    const FLOWER_OFFSETS: Array<[number, number]> = [
      [-0.22 * HEX_WORLD_SCALE, -0.14 * HEX_WORLD_SCALE],
      [0.19 * HEX_WORLD_SCALE, -0.18 * HEX_WORLD_SCALE],
      [0.06 * HEX_WORLD_SCALE, 0.21 * HEX_WORLD_SCALE],
    ];
    const FARM_ROW_OFFSETS = [
      -0.16 * HEX_WORLD_SCALE,
      0.0,
      0.16 * HEX_WORLD_SCALE,
    ];

    for (const tile of Object.values(this.currentWorldState.hexes)) {
      const key = hexKey(tile.q, tile.r);
      const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
      const center = axialToWorld(tile.q, tile.r);

      if (assetName === 'building-farm' && !this.lastUnderConstructionKeys.has(key)) {
        const crop = computeFarmCropVisualState({
          season: this.currentSeason,
          seasonProgress: this.currentSeasonProgress,
          farmLevel: getBuildingLevel(tile),
          weather: this.currentWeather,
        });
        const rotRad = THREE.MathUtils.degToRad(tile.orientation);
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        for (const dz of FARM_ROW_OFFSETS) {
          const ox = 0.08 * HEX_WORLD_SCALE;
          const rx = center.x + ox * cosR + dz * sinR;
          const rz = center.z - ox * sinR + dz * cosR;
          cropRows.push({
            x: rx,
            z: rz,
            rotY: rotRad,
            stalkScale: crop.stalkHeightScale,
            headScale: crop.headScale,
            stalkColor: crop.stalkColorHex,
            headColor: crop.headColorHex,
          });
        }
        continue;
      }

      if (hasHexConstruction(tile, HEX_ASSETS)) continue;

      const profile = this.getTileSeasonalProfile(tile, tile.owner ?? 'neutral', assetName);
      if (profile.flowerDensity > 0.14) {
        const countForTile = profile.flowerDensity > 0.65 ? 3 : 2;
        for (let fi = 0; fi < countForTile; fi++) {
          const [ox, oz] = FLOWER_OFFSETS[fi];
          const color =
            FLOWER_PALETTE[Math.abs(tile.q * 7 + tile.r * 13 + fi) % FLOWER_PALETTE.length];
          flowerTransforms.push({
            x: center.x + ox,
            z: center.z + oz,
            scale: 0.75 + profile.flowerDensity * 0.45,
            rot: ((tile.q + tile.r + fi) * 0.7) % Math.PI,
            color,
          });
        }
      }

      if (profile.iceAmount > 0.16) {
        iceHexes.push({
          x: center.x,
          z: center.z,
          scale: 0.65 + profile.iceAmount * 0.35,
        });
      }
    }

    // Helper to ensure capacity without shrinking needlessly or leaking GPU buffers
    const ensureInstancedCapacity = (
      current: THREE.InstancedMesh,
      needed: number,
      assignMesh: (next: THREE.InstancedMesh) => void
    ): THREE.InstancedMesh => {
      if (needed <= current.instanceMatrix.count) return current;
      const next = new THREE.InstancedMesh(
        current.geometry,
        current.material,
        Math.max(16, Math.ceil(needed * 1.25))
      );
      next.frustumCulled = false;
      this.scene.remove(current);
      current.dispose();
      this.scene.add(next);
      assignMesh(next);
      return next;
    };

    // 1. Spring blossoms
    if (flowerTransforms.length > 0) {
      const fm = ensureInstancedCapacity(
        this.springFlowersMesh,
        flowerTransforms.length,
        (next) => {
          this.springFlowersMesh = next;
        }
      );
      for (let i = 0; i < flowerTransforms.length; i++) {
        const f = flowerTransforms[i];
        _dummy.position.set(f.x, TILE_SURFACE_Y + 0.014 * HEX_WORLD_SCALE, f.z);
        _dummy.rotation.set(0, f.rot, 0);
        _dummy.scale.set(f.scale, f.scale * 0.58, f.scale);
        _dummy.updateMatrix();
        fm.setMatrixAt(i, _dummy.matrix);
        fm.setColorAt(i, _colorTmp.setHex(f.color));
      }
      fm.count = flowerTransforms.length;
      fm.instanceMatrix.needsUpdate = true;
      if (fm.instanceColor) fm.instanceColor.needsUpdate = true;
    } else {
      this.springFlowersMesh.count = 0;
    }

    // 2. 4-Season Farm Crops (stalks + heads)
    if (cropRows.length > 0) {
      const sm = ensureInstancedCapacity(
        this.farmCropStalksMesh,
        cropRows.length,
        (next) => {
          this.farmCropStalksMesh = next;
        }
      );
      const hm = ensureInstancedCapacity(
        this.farmCropHeadsMesh,
        cropRows.length,
        (next) => {
          this.farmCropHeadsMesh = next;
        }
      );
      for (let i = 0; i < cropRows.length; i++) {
        const c = cropRows[i];
        const stalkH = 0.095 * HEX_WORLD_SCALE * c.stalkScale;
        _dummy.position.set(c.x, TILE_SURFACE_Y + 0.02 * HEX_WORLD_SCALE + stalkH * 0.5, c.z);
        _dummy.rotation.set(0, c.rotY, 0);
        _dummy.scale.set(1, c.stalkScale, 1);
        _dummy.updateMatrix();
        sm.setMatrixAt(i, _dummy.matrix);
        sm.setColorAt(i, _colorTmp.setHex(c.stalkColor));

        _dummy.position.set(
          c.x,
          TILE_SURFACE_Y + 0.02 * HEX_WORLD_SCALE + stalkH + 0.015 * HEX_WORLD_SCALE,
          c.z
        );
        _dummy.scale.set(1, c.headScale, c.headScale > 0.5 ? 1.1 : 0.85);
        _dummy.updateMatrix();
        hm.setMatrixAt(i, _dummy.matrix);
        hm.setColorAt(i, _colorTmp.setHex(c.headColor));
      }
      sm.count = cropRows.length;
      hm.count = cropRows.length;
      sm.instanceMatrix.needsUpdate = true;
      hm.instanceMatrix.needsUpdate = true;
      if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
      if (hm.instanceColor) hm.instanceColor.needsUpdate = true;
    } else {
      this.farmCropStalksMesh.count = 0;
      this.farmCropHeadsMesh.count = 0;
    }

    // 3. Northern winter sea ice plates
    if (iceHexes.length > 0) {
      const im = ensureInstancedCapacity(
        this.winterIceMesh,
        iceHexes.length,
        (next) => {
          this.winterIceMesh = next;
        }
      );
      for (let i = 0; i < iceHexes.length; i++) {
        const ice = iceHexes[i];
        _dummy.position.set(ice.x, TILE_SURFACE_Y * 0.64, ice.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(ice.scale, 1, ice.scale);
        _dummy.updateMatrix();
        im.setMatrixAt(i, _dummy.matrix);
      }
      im.count = iceHexes.length;
      im.instanceMatrix.needsUpdate = true;
    } else {
      this.winterIceMesh.count = 0;
    }
  }

  public syncSelectedCityRegion(params: {
    regionKeys: string[];
    districtKeys: string[];
  }) {
    const regArr = [...params.regionKeys].sort();
    const distArr = [...params.districtKeys].sort();
    const sig = `${regArr.join(',')}|${distArr.join(',')}`;
    if (sig === this.lastSelectedRegionSig) return;
    this.lastSelectedRegionSig = sig;

    const oldRegGeo = this.selectedRegionOverlayMesh.geometry;
    const oldDistGeo = this.selectedDistrictOverlayMesh.geometry;

    if (regArr.length === 0) {
      this.selectedRegionOverlayMesh.geometry = new THREE.BufferGeometry();
      this.selectedDistrictOverlayMesh.geometry = new THREE.BufferGeometry();
    } else {
      // Render inset outer boundary of the selected city's regional domain + inner district borders
      const regionSet = new Set(regArr);
      const regPositions: number[] = [];
      const outerR = HEX_OUTER_RADIUS * 0.86;
      const innerR = HEX_OUTER_RADIUS * 0.74;
      for (const k of regArr) {
        const tile = this.currentWorldState.hexes[k];
        if (!tile) continue;
        const center = axialToWorld(tile.q, tile.r);
        for (let edge = 0; edge < 6; edge++) {
          const dir = AXIAL_DIRECTIONS[edge];
          const nKey = hexKey(tile.q + dir.q, tile.r + dir.r);
          if (!regionSet.has(nKey)) {
            appendHexEdgeQuad(
              regPositions,
              center.x,
              center.z,
              TILE_SURFACE_Y + 0.036,
              edge,
              outerR,
              innerR
            );
          }
        }
      }
      const nextRegGeo = new THREE.BufferGeometry();
      nextRegGeo.setAttribute('position', new THREE.Float32BufferAttribute(regPositions, 3));
      this.selectedRegionOverlayMesh.geometry = nextRegGeo;

      this.selectedDistrictOverlayMesh.geometry = buildCoordRingOverlayGeometry(
        this.currentWorldState,
        distArr,
        HEX_OUTER_RADIUS * 0.72,
        HEX_OUTER_RADIUS * 0.62,
        0.038,
        0.05
      );
    }

    oldRegGeo.dispose();
    oldDistGeo.dispose();
    this.wakeRenderLoop();
  }

  public syncSelectedAdjacency(params: {
    positiveKeys: string[];
    penaltyKeys: string[];
  }) {
    const posArr = [...params.positiveKeys].sort();
    const penArr = [...params.penaltyKeys].sort();
    const sig = `${posArr.join(',')}|${penArr.join(',')}`;
    if (sig === this.lastSelectedAdjacencySig) return;
    this.lastSelectedAdjacencySig = sig;

    const oldPosGeo = this.positiveAdjacencyOverlayMesh.geometry;
    const oldPenGeo = this.penaltyAdjacencyOverlayMesh.geometry;

    this.positiveAdjacencyOverlayMesh.geometry =
      posArr.length > 0
        ? buildCoordRingOverlayGeometry(
            this.currentWorldState,
            posArr,
            HEX_OUTER_RADIUS * 0.8,
            HEX_OUTER_RADIUS * 0.69,
            0.042,
            0.05
          )
        : new THREE.BufferGeometry();

    this.penaltyAdjacencyOverlayMesh.geometry =
      penArr.length > 0
        ? buildCoordRingOverlayGeometry(
            this.currentWorldState,
            penArr,
            HEX_OUTER_RADIUS * 0.84,
            HEX_OUTER_RADIUS * 0.72,
            0.044,
            0.05
          )
        : new THREE.BufferGeometry();

    oldPosGeo.dispose();
    oldPenGeo.dispose();
    this.wakeRenderLoop();
  }
  private getRoadPavingTextures(
    level: RoadLevel
  ): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null {
    if (typeof document === 'undefined') return null;
    const existing = this.roadPavingTexturesByLevel.get(level);
    if (existing) return existing;

    const profile = getRoadPavingVisualProfile(level);
    const size = 128;
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const cctx = colorCanvas.getContext('2d');

    const bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    const bctx = bumpCanvas.getContext('2d');

    if (!cctx || !bctx) return null;

    // Base fill
    cctx.fillStyle = profile.surfaceColorHex;
    cctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#888888';
    bctx.fillRect(0, 0, size, size);

    // Deterministic micro-grain helper
    let seed = level * 7919 + 131;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    if (profile.surfacePattern === 'ruts') {
      // Lv 1 Trilha: sandy earth, organic soft edges, scattered pebbles & faint ruts
      cctx.fillStyle = profile.edgeColorHex;
      cctx.globalAlpha = 0.28;
      cctx.fillRect(0, 0, 14, size);
      cctx.fillRect(size - 14, 0, 14, size);
      cctx.globalAlpha = 0.38;
      cctx.fillStyle = profile.accentColorHex;
      cctx.fillRect(30, 0, 12, size);
      cctx.fillRect(size - 42, 0, 12, size);
      bctx.fillStyle = '#5a5a5a';
      bctx.fillRect(30, 0, 12, size);
      bctx.fillRect(size - 42, 0, 12, size);
      cctx.globalAlpha = 1;
      for (let i = 0; i < 90; i++) {
        const px = Math.floor(rand() * size);
        const py = Math.floor(rand() * size);
        const pr = 1 + Math.floor(rand() * 2.5);
        cctx.fillStyle = i % 3 === 0 ? profile.accentColorHex : '#d7b992';
        cctx.globalAlpha = 0.35;
        cctx.fillRect(px, py, pr, pr);
        bctx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#6c6c6c';
        bctx.fillRect(px, py, pr, pr);
      }
      cctx.globalAlpha = 1;
    } else if (profile.surfacePattern === 'packed') {
      // Lv 2 Estrada de Terra: compacted ochre earth, crisp twin wagon tracks & packed gravel
      cctx.fillStyle = profile.edgeColorHex;
      cctx.fillRect(0, 0, 10, size);
      cctx.fillRect(size - 10, 0, 10, size);
      cctx.fillStyle = profile.accentColorHex;
      cctx.globalAlpha = 0.55;
      cctx.fillRect(26, 0, 14, size);
      cctx.fillRect(size - 40, 0, 14, size);
      bctx.fillStyle = '#505050';
      bctx.fillRect(26, 0, 14, size);
      bctx.fillRect(size - 40, 0, 14, size);
      cctx.globalAlpha = 1;
      for (let i = 0; i < 120; i++) {
        const px = Math.floor(rand() * size);
        const py = Math.floor(rand() * size);
        const pr = 1 + Math.floor(rand() * 2);
        cctx.fillStyle = i % 2 === 0 ? '#c0986d' : profile.accentColorHex;
        cctx.globalAlpha = 0.32;
        cctx.fillRect(px, py, pr + 1, pr);
        bctx.fillStyle = i % 2 === 0 ? '#b4b4b4' : '#666666';
        bctx.fillRect(px, py, pr + 1, pr);
      }
      cctx.globalAlpha = 1;
    } else if (profile.surfacePattern === 'cobble') {
      // Lv 3 Estrada Pavimentada: staggered interlocking cobblestone blocks with mortar seams
      cctx.fillStyle = profile.accentColorHex;
      cctx.fillRect(0, 0, size, size);
      bctx.fillStyle = '#363636';
      bctx.fillRect(0, 0, size, size);
      const rowH = 16;
      const colW = 21;
      for (let row = 0; row < size / rowH; row++) {
        const offset = (row % 2) * Math.floor(colW / 2);
        for (let col = -1; col <= Math.ceil(size / colW); col++) {
          const x = col * colW + offset + 2;
          const y = row * rowH + 2;
          const w = colW - 3;
          const h = rowH - 3;
          const shade = rand();
          cctx.fillStyle =
            shade > 0.66
              ? '#aebac9'
              : shade > 0.33
                ? profile.surfaceColorHex
                : '#8392a6';
          cctx.fillRect(x, y, w, h);
          bctx.fillStyle = shade > 0.5 ? '#d8d8d8' : '#b8b8b8';
          bctx.fillRect(x, y, w, h);
        }
      }
    } else if (profile.surfacePattern === 'flagstone') {
      // Lv 4 Grande Estrada: broad dressed ashlar stone slabs with center crown band
      cctx.fillStyle = profile.accentColorHex;
      cctx.fillRect(0, 0, size, size);
      bctx.fillStyle = '#484848';
      bctx.fillRect(0, 0, size, size);
      const rowH = 32;
      const colW = 32;
      for (let row = 0; row < size / rowH; row++) {
        const offset = (row % 2) * 16;
        for (let col = -1; col <= Math.ceil(size / colW); col++) {
          const x = col * colW + offset + 2;
          const y = row * rowH + 2;
          const shade = rand();
          cctx.fillStyle = shade > 0.5 ? '#dfe6ef' : profile.surfaceColorHex;
          cctx.fillRect(x, y, colW - 3, rowH - 3);
          bctx.fillStyle = shade > 0.5 ? '#d2d2d2' : '#c0c0c0';
          bctx.fillRect(x, y, colW - 3, rowH - 3);
        }
      }
      // Subtle bright centerline ashlar runner
      cctx.fillStyle = '#eef2f6';
      cctx.fillRect(56, 0, 16, size);
      bctx.fillStyle = '#e5e5e5';
      bctx.fillRect(56, 0, 16, size);
    } else {
      // Lv 5 Via Comercial: imperial travertine/marble mosaic with dark slate borders & gold inlay
      cctx.fillStyle = '#c8ba93';
      cctx.fillRect(0, 0, size, size);
      bctx.fillStyle = '#585858';
      bctx.fillRect(0, 0, size, size);
      const tileS = 32;
      for (let row = 0; row < size / tileS; row++) {
        for (let col = 0; col < size / tileS; col++) {
          const x = col * tileS + 2;
          const y = row * tileS + 2;
          cctx.fillStyle = (row + col) % 2 === 0 ? profile.surfaceColorHex : '#f5ebd0';
          cctx.fillRect(x, y, tileS - 3, tileS - 3);
          bctx.fillStyle = '#dcdcdc';
          bctx.fillRect(x, y, tileS - 3, tileS - 3);
        }
      }
      // Slate borders + imperial golden brass bands
      cctx.fillStyle = profile.edgeColorHex;
      cctx.fillRect(0, 0, 10, size);
      cctx.fillRect(size - 10, 0, 10, size);
      cctx.fillStyle = profile.accentColorHex;
      cctx.fillRect(12, 0, 6, size);
      cctx.fillRect(size - 18, 0, 6, size);
      cctx.fillRect(60, 0, 8, size);
      bctx.fillStyle = '#f2f2f2';
      bctx.fillRect(60, 0, 8, size);
    }

    const map = new THREE.CanvasTexture(colorCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(profile.textureRepeat, profile.textureRepeat);
    map.anisotropy = this.quality.shadowsEnabled
      ? Math.min(4, this.renderer.capabilities.getMaxAnisotropy())
      : 1;
    map.needsUpdate = true;

    const bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(profile.textureRepeat, profile.textureRepeat);
    bumpMap.needsUpdate = true;

    const pair = { map, bumpMap };
    this.roadPavingTexturesByLevel.set(level, pair);
    return pair;
  }

  private getRoadLevelMaterial(
    level: RoadLevel,
    templateMat: THREE.Material | THREE.Material[]
  ): THREE.MeshStandardMaterial {
    let cached = this.roadMaterialByLevel.get(level);
    if (!cached) {
      const profile = getRoadPavingVisualProfile(level);
      const base = Array.isArray(templateMat) ? templateMat[0] : templateMat;
      const cloned = (base ? base.clone() : new THREE.MeshStandardMaterial()) as THREE.MeshStandardMaterial;
      const textures = this.getRoadPavingTextures(level);
      if (textures) {
        cloned.map = textures.map;
        cloned.bumpMap = textures.bumpMap;
        cloned.bumpScale = profile.bumpScale;
        // Neutral white tint so bound paving texture renders at true calibrated albedo
        cloned.color = new THREE.Color(0xffffff);
      } else {
        cloned.color = new THREE.Color(profile.surfaceColorHex);
      }
      cloned.roughness = profile.roughness;
      cloned.metalness = profile.metalness;
      cloned.polygonOffset = true;
      cloned.polygonOffsetFactor = -2;
      cloned.polygonOffsetUnits = -2;
      if ('envMapIntensity' in cloned) {
        cloned.envMapIntensity = level >= 4 ? 0.35 : 0.25;
      }
      this.roadMaterialByLevel.set(level, cloned);
      cached = cloned;
    }
    return cached;
  }

  public syncRoadsAndCities(params: {
    roads: RoadMap;
    cities: CityEntity[];
    connectivity?: RoadConnectivitySummary;
    worldState: HexWorldState;
    underConstructionKeys?: Set<string>;
  }) {
    const { roads, cities, connectivity, worldState, underConstructionKeys } = params;
    this.lastRoadsRenderParams = params;

    const roadSig = Object.values(roads)
      .map((r) => `${r.q},${r.r}:${r.level}:${r.owner}`)
      .sort()
      .join('|');
    const citySig = cities
      .map((c) => `${c.id}:${c.level}:${c.connectedCityIds.length}`)
      .sort()
      .join('|');
    const bridgeSig = Object.values(worldState.hexes)
      .filter((t) => HEX_ASSETS[t.structureIndex]?.name === 'bridge')
      .map((t) => `${t.q},${t.r}:${underConstructionKeys?.has(hexKey(t.q, t.r)) ? 'u' : 'c'}`)
      .sort()
      .join('|');
    const hubSig = Object.values(worldState.hexes)
      .filter((t) => {
        if (t.owner !== 'player') return false;
        const n = HEX_ASSETS[t.structureIndex]?.name ?? '';
        return (
          n === 'building-market' ||
          n === 'building-port' ||
          n === 'building-townhall' ||
          n === 'building-village'
        );
      })
      .map((t) => `${t.q},${t.r}:${underConstructionKeys?.has(hexKey(t.q, t.r)) ? 'u' : 'c'}`)
      .sort()
      .join('|');
    const sig = `${roadSig}#${citySig}#${bridgeSig}#${hubSig}`;
    if (sig === this.lastRoadCitySignature) return;
    this.lastRoadCitySignature = sig;

    // Ensure all 13 Kenney path-*.glb templates are cached for 3D road rendering
    const missingRoadModels = ROAD_PIECE_ASSETS.filter(
      (name) => !this.terrainSubMeshes.has(name)
    );
    if (missingRoadModels.length > 0 && !this.roadModelLoadInFlight) {
      this.roadModelLoadInFlight = true;
      void Promise.all(
        missingRoadModels.map((name) => this.loadModel(name).catch(() => null))
      ).then(() => {
        this.roadModelLoadInFlight = false;
        if (!this.disposed && this.lastRoadsRenderParams) {
          this.lastRoadCitySignature = '';
          this.syncRoadsAndCities(this.lastRoadsRenderParams);
        }
      });
    }

    const cityByKey = new Map<string, CityEntity>();
    for (const c of cities) {
      cityByKey.set(hexKey(c.center.q, c.center.r), c);
    }

    // Collect road-capable nodes (explicit roads + completed bridges + cities + Markets/Ports/Villages)
    const roadNodes = new Map<
      string,
      {
        q: number;
        r: number;
        level: RoadLevel;
        isExplicitRoad: boolean;
        isBridge: boolean;
        isHub: boolean;
      }
    >();
    for (const [key, rTile] of Object.entries(roads)) {
      const worldTile = worldState.hexes[key];
      if (!worldTile || worldTile.owner !== rTile.owner) continue;
      roadNodes.set(key, {
        q: rTile.q,
        r: rTile.r,
        level: rTile.level,
        isExplicitRoad: true,
        isBridge: false,
        isHub: false,
      });
    }
    for (const tile of Object.values(worldState.hexes)) {
      if (tile.owner !== 'player') continue;
      const k = hexKey(tile.q, tile.r);
      const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
      const isComplete = !underConstructionKeys?.has(k);
      const isCompletedBridge = assetName === 'bridge' && isComplete;
      if (isCompletedBridge && !roadNodes.has(k)) {
        roadNodes.set(k, {
          q: tile.q,
          r: tile.r,
          level: 2,
          isExplicitRoad: false,
          isBridge: true,
          isHub: false,
        });
      }
      const cityHere = cityByKey.get(k);
      const isCommerceOrCivicHub =
        isComplete &&
        (assetName === 'building-market' ||
          assetName === 'building-port' ||
          assetName === 'building-village' ||
          assetName === 'building-townhall' ||
          assetName === 'building-castle');
      if ((cityHere || isCommerceOrCivicHub) && !roadNodes.has(k)) {
        roadNodes.set(k, {
          q: tile.q,
          r: tile.r,
          level: cityHere
            ? (Math.max(2, Math.min(5, cityHere.level)) as RoadLevel)
            : 2,
          isExplicitRoad: false,
          isBridge: false,
          isHub: true,
        });
      }
    }

    // Multi-city trade corridor node set
    const corridorKeys = new Set<string>();
    if (connectivity) {
      for (const net of connectivity.networks) {
        if (net.connectedCityIds.length >= 2) {
          for (const k of net.hexKeys) {
            corridorKeys.add(k);
          }
        }
      }
    }

    // Clear previous instanced 3D path-*.glb meshes (shared geometries/materials are NOT disposed)
    while (this.roadPiecesGroup.children.length > 0) {
      const child = this.roadPiecesGroup.children[0] as THREE.InstancedMesh;
      this.roadPiecesGroup.remove(child);
      child.dispose();
    }

    const roadPositions: number[] = [];
    const roadColors: number[] = [];
    const corridorPositions: number[] = [];

    const pushColorQuad = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      x3: number,
      z3: number,
      y: number,
      colorHex: string
    ) => {
      _colorTmp.set(colorHex);
      roadPositions.push(
        x0, y, z0,
        x1, y, z1,
        x2, y, z2,
        x0, y, z0,
        x2, y, z2,
        x3, y, z3
      );
      for (let i = 0; i < 6; i++) {
        roadColors.push(_colorTmp.r, _colorTmp.g, _colorTmp.b);
      }
    };

    const pushBoxPrism = (
      cx: number,
      cz: number,
      yMin: number,
      yMax: number,
      halfX: number,
      halfZ: number,
      rotCos: number,
      rotSin: number,
      colorHex: string
    ) => {
      _colorTmp.set(colorHex);
      const pts = [
        [-halfX, -halfZ],
        [halfX, -halfZ],
        [halfX, halfZ],
        [-halfX, halfZ],
      ].map(([lx, lz]) => [
        cx + lx * rotCos - lz * rotSin,
        cz + lx * rotSin + lz * rotCos,
      ]);
      const pushTri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cxp: number, cy: number, czp: number) => {
        roadPositions.push(ax, ay, az, bx, by, bz, cxp, cy, czp);
        for (let i = 0; i < 3; i++) {
          roadColors.push(_colorTmp.r, _colorTmp.g, _colorTmp.b);
        }
      };
      // Top cap
      pushTri(pts[0][0], yMax, pts[0][1], pts[1][0], yMax, pts[1][1], pts[2][0], yMax, pts[2][1]);
      pushTri(pts[0][0], yMax, pts[0][1], pts[2][0], yMax, pts[2][1], pts[3][0], yMax, pts[3][1]);
      // Sides
      for (let s = 0; s < 4; s++) {
        const p0 = pts[s];
        const p1 = pts[(s + 1) % 4];
        pushTri(p0[0], yMin, p0[1], p1[0], yMin, p1[1], p1[0], yMax, p1[1]);
        pushTri(p0[0], yMin, p0[1], p1[0], yMax, p1[1], p0[0], yMax, p0[1]);
      }
    };

    const pushSlopedRamp = (
      x0: number,
      z0: number,
      y0: number,
      x1: number,
      z1: number,
      y1: number,
      px: number,
      pz: number,
      halfW: number,
      baseY: number,
      topColorHex: string,
      sideColorHex: string
    ) => {
      // Sloped top deck
      _colorTmp.set(topColorHex);
      const ax = x0 - px * halfW;
      const az = z0 - pz * halfW;
      const bx = x1 - px * halfW;
      const bz = z1 - pz * halfW;
      const cx = x1 + px * halfW;
      const cz = z1 + pz * halfW;
      const dx = x0 + px * halfW;
      const dz = z0 + pz * halfW;
      roadPositions.push(
        ax, y0, az, bx, y1, bz, cx, y1, cz,
        ax, y0, az, cx, y1, cz, dx, y0, dz
      );
      for (let i = 0; i < 6; i++) {
        roadColors.push(_colorTmp.r, _colorTmp.g, _colorTmp.b);
      }
      // Side retaining cheeks grounded cleanly into terrain
      _colorTmp.set(sideColorHex);
      roadPositions.push(
        ax, baseY, az, bx, baseY, bz, bx, y1, bz,
        ax, baseY, az, bx, y1, bz, ax, y0, az,
        dx, baseY, dz, cx, y1, cz, cx, baseY, cz,
        dx, baseY, dz, dx, y0, dz, cx, y1, cz
      );
      for (let i = 0; i < 12; i++) {
        roadColors.push(_colorTmp.r, _colorTmp.g, _colorTmp.b);
      }
    };

    const resolveNodeRoadSurfaceY = (
      nodeKey: string,
      node: {
        isExplicitRoad: boolean;
        isBridge: boolean;
        isHub: boolean;
      }
    ): { surfaceY: number; isHillOrMountain: boolean } => {
      if (node.isBridge) {
        return {
          surfaceY: TILE_SURFACE_Y + 0.044 * HEX_WORLD_SCALE,
          isHillOrMountain: false,
        };
      }
      if (!node.isExplicitRoad) {
        return { surfaceY: TILE_SURFACE_Y, isHillOrMountain: false };
      }
      const wt = worldState.hexes[nodeKey];
      if (!wt) return { surfaceY: TILE_SURFACE_Y, isHillOrMountain: false };
      const assetName = HEX_ASSETS[wt.structureIndex]?.name ?? '';
      const terrainPenalty = computeRoadTerrainPenaltyPct(wt, HEX_ASSETS);
      if (
        assetName === 'stone-hill' ||
        assetName === 'building-mine' ||
        terrainPenalty >= 20
      ) {
        return {
          surfaceY: TILE_SURFACE_Y + 0.096 * HEX_WORLD_SCALE,
          isHillOrMountain: true,
        };
      }
      if (assetName === 'grass-hill' || terrainPenalty >= 14) {
        return {
          surfaceY: TILE_SURFACE_Y + 0.074 * HEX_WORLD_SCALE,
          isHillOrMountain: true,
        };
      }
      return { surfaceY: TILE_SURFACE_Y, isHillOrMountain: false };
    };

    const roadPieceBuckets = new Map<
      string,
      {
        assetName: string;
        level: RoadLevel;
        transforms: Array<{ x: number; y: number; z: number; rotDeg: number; scaleY: number }>;
      }
    >();

    const roadLampCoords: Array<{ x: number; y: number; z: number }> = [];
    this.roadLampPoolAnchors = [];
    this.cityLampPoolAnchors = [];

    for (const [k, node] of roadNodes.entries()) {
      const worldTile = worldState.hexes[k];
      if (!worldTile) continue;
      const center = axialToWorld(node.q, node.r);
      const def = ROAD_CATALOG[node.level];

      // Compute exact 6-bit connectivity mask using AXIAL_STEPS
      let mask6 = 0;
      const activeDirs: number[] = [];
      for (let dirIdx = 0; dirIdx < AXIAL_STEPS.length; dirIdx++) {
        const step = AXIAL_STEPS[dirIdx];
        const nk = hexKey(node.q + step.q, node.r + step.r);
        const neighbor = roadNodes.get(nk);
        if (!neighbor) continue;
        if (
          !node.isExplicitRoad &&
          !node.isBridge &&
          !neighbor.isExplicitRoad &&
          !neighbor.isBridge
        ) {
          continue;
        }
        mask6 |= 1 << dirIdx;
        activeDirs.push(dirIdx);
      }

      // Auto-orient bridge mesh so its span aligns with road approaches
      if (node.isBridge) {
        const placed = this.placedMeshes.get(k);
        if (placed) {
          const bridgeDeg = resolveBridgeOrientationFromMask(mask6, worldTile.orientation);
          if (placed.orientation !== bridgeDeg) {
            placed.orientation = bridgeDeg;
            placed.buildingGroup.rotation.y = THREE.MathUtils.degToRad(bridgeDeg);
          }
        }
        // Subtle golden inlay across Lv5/multi-city bridges
        if (corridorKeys.has(k)) {
          const bDeg = resolveBridgeOrientationFromMask(mask6, worldTile.orientation);
          const bRad = THREE.MathUtils.degToRad(bDeg);
          const ux = Math.cos(bRad);
          const uz = -Math.sin(bRad);
          const px = -uz;
          const pz = ux;
          const cw = 0.032 * HEX_WORLD_SCALE;
          const seg = HEX_COL_STEP * 0.48;
          const yBridgeInlay = TILE_SURFACE_Y + 0.058 * HEX_WORLD_SCALE;
          corridorPositions.push(
            center.x - ux * seg - px * cw, yBridgeInlay, center.z - uz * seg - pz * cw,
            center.x + ux * seg - px * cw, yBridgeInlay, center.z + uz * seg - pz * cw,
            center.x + ux * seg + px * cw, yBridgeInlay, center.z + uz * seg + pz * cw,
            center.x - ux * seg - px * cw, yBridgeInlay, center.z - uz * seg - pz * cw,
            center.x + ux * seg + px * cw, yBridgeInlay, center.z + uz * seg + pz * cw,
            center.x - ux * seg + px * cw, yBridgeInlay, center.z - uz * seg + pz * cw
          );
        }
        continue;
      }

      // Hub entry aprons: visually tie Markets, Ports, Villages, Cities into adjacent explicit roads
      if (!node.isExplicitRoad) {
        if (node.isHub && activeDirs.length > 0) {
          for (const dirIdx of activeDirs) {
            const step = AXIAL_STEPS[dirIdx];
            const nk = hexKey(node.q + step.q, node.r + step.r);
            const neighbor = roadNodes.get(nk);
            if (!neighbor || (!neighbor.isExplicitRoad && !neighbor.isBridge)) continue;
            const nCenter = axialToWorld(node.q + step.q, node.r + step.r);
            const dx = nCenter.x - center.x;
            const dz = nCenter.z - center.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= 0.0001) continue;
            const ux = dx / dist;
            const uz = dz / dist;
            const px = -uz;
            const pz = ux;
            const nDef = ROAD_CATALOG[neighbor.level];
            const apronHalfW = 0.125 * HEX_WORLD_SCALE * nDef.visual.widthScale;
            const startDist = dist * 0.24;
            const endDist = dist * 0.52;
            const yApron = TILE_SURFACE_Y + 0.022 * HEX_WORLD_SCALE;
            pushColorQuad(
              center.x + ux * startDist - px * apronHalfW,
              center.z + uz * startDist - pz * apronHalfW,
              center.x + ux * endDist - px * apronHalfW,
              center.z + uz * endDist - pz * apronHalfW,
              center.x + ux * endDist + px * apronHalfW,
              center.z + uz * endDist + pz * apronHalfW,
              center.x + ux * startDist + px * apronHalfW,
              center.z + uz * startDist + pz * apronHalfW,
              yApron,
              nDef.colorHex
            );
          }
        }
        continue;
      }

      const { surfaceY: roadSurfaceY, isHillOrMountain } = resolveNodeRoadSurfaceY(k, node);

      const piece = resolveRoadPieceForMask(mask6);
      const bucketKey = `${piece.assetName}:${node.level}`;
      let bucket = roadPieceBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          assetName: piece.assetName,
          level: node.level,
          transforms: [],
        };
        roadPieceBuckets.set(bucketKey, bucket);
      }

      const hasCachedPiece = this.terrainSubMeshes.has(piece.assetName);
      if (hasCachedPiece) {
        bucket.transforms.push({
          x: center.x,
          y: roadSurfaceY + 0.016 * HEX_WORLD_SCALE,
          z: center.z,
          rotDeg: piece.rotationDeg,
          scaleY: def.visual.reliefScaleY,
        });
      }

      const topSurfaceY =
        roadSurfaceY + (0.024 + 0.014 * def.visual.reliefScaleY) * HEX_WORLD_SCALE;

      // On isolated road hexes (mask6 === 0), draw a central paved/earth hub pad so it reads clearly
      if (piece.isIsolatedPad || !hasCachedPiece) {
        const padHalf = (0.145 + node.level * 0.016) * HEX_WORLD_SCALE;
        pushBoxPrism(
          center.x,
          center.z,
          TILE_SURFACE_Y - 0.03,
          topSurfaceY,
          padHalf,
          padHalf,
          1,
          0,
          def.colorHex
        );
      }

      // Grounded stone causeway foundation under roads crossing hills/mountains (seated below surface to eliminate floating gaps)
      if (isHillOrMountain) {
        pushBoxPrism(
          center.x,
          center.z,
          TILE_SURFACE_Y - 0.04,
          roadSurfaceY + 0.012 * HEX_WORLD_SCALE,
          0.18 * HEX_WORLD_SCALE,
          0.18 * HEX_WORLD_SCALE,
          1,
          0,
          '#5b626a'
        );
      }

      const laneHalfW = 0.135 * HEX_WORLD_SCALE * def.visual.widthScale;
      const curbOffset = laneHalfW + 0.022 * HEX_WORLD_SCALE;
      const curbHalfW = (node.level >= 4 ? 0.022 : 0.018) * HEX_WORLD_SCALE;

      for (const dirIdx of activeDirs) {
        const step = AXIAL_STEPS[dirIdx];
        const nk = hexKey(node.q + step.q, node.r + step.r);
        const neighbor = roadNodes.get(nk);
        const nCenter = axialToWorld(node.q + step.q, node.r + step.r);
        const dx = nCenter.x - center.x;
        const dz = nCenter.z - center.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.0001) continue;
        const ux = dx / dist;
        const uz = dz / dist;
        const px = -uz;
        const pz = ux;

        // Smooth sloped transition ramp & stone abutment when elevation changes or meeting a bridge
        const nSurface = neighbor
          ? resolveNodeRoadSurfaceY(nk, neighbor).surfaceY
          : TILE_SURFACE_Y;
        const nTopY = neighbor?.isBridge
          ? TILE_SURFACE_Y + 0.048 * HEX_WORLD_SCALE
          : nSurface + 0.032 * HEX_WORLD_SCALE;
        const heightDelta = Math.abs(roadSurfaceY - nSurface);
        if (heightDelta > 0.012 || neighbor?.isBridge) {
          const rStart = dist * 0.18;
          const rEnd = dist * 0.52;
          const midY = neighbor?.isBridge ? nTopY : (topSurfaceY + nTopY) * 0.5;
          pushSlopedRamp(
            center.x + ux * rStart,
            center.z + uz * rStart,
            topSurfaceY,
            center.x + ux * rEnd,
            center.z + uz * rEnd,
            midY,
            px,
            pz,
            laneHalfW * 0.96,
            TILE_SURFACE_Y - 0.04,
            def.colorHex,
            neighbor?.isBridge ? '#6b7280' : def.visual.curbColorHex
          );
        }

        // Fallback flat quad if path-*.glb not cached yet
        if (!hasCachedPiece) {
          const segLen = dist * 0.52;
          const ex = center.x + ux * segLen;
          const ez = center.z + uz * segLen;
          pushColorQuad(
            center.x - px * laneHalfW, center.z - pz * laneHalfW,
            ex - px * laneHalfW, ez - pz * laneHalfW,
            ex + px * laneHalfW, ez + pz * laneHalfW,
            center.x + px * laneHalfW, center.z + pz * laneHalfW,
            topSurfaceY,
            def.colorHex
          );
        }

        // Lv 1-2 unpaved wheel-rut tracks so Trilha & Estrada de Terra read clearly from strategy height
        if (def.visual.hasWheelRuts) {
          const rutOffset = laneHalfW * 0.44;
          const rutHalfW = (node.level === 2 ? 0.022 : 0.017) * HEX_WORLD_SCALE;
          const segLenRut = dist * 0.51;
          const exR = center.x + ux * segLenRut;
          const ezR = center.z + uz * segLenRut;
          const yRut = topSurfaceY + 0.004 * HEX_WORLD_SCALE;
          for (const side of [-1, 1]) {
            const ox = px * rutOffset * side;
            const oz = pz * rutOffset * side;
            pushColorQuad(
              center.x + ox - px * rutHalfW, center.z + oz - pz * rutHalfW,
              exR + ox - px * rutHalfW, ezR + oz - pz * rutHalfW,
              exR + ox + px * rutHalfW, ezR + oz + pz * rutHalfW,
              center.x + ox + px * rutHalfW, center.z + oz + pz * rutHalfW,
              yRut,
              def.visual.accentColorHex
            );
          }
        }

        // Lv 3-5 raised stone curbs along road flanks
        if (def.visual.hasCurb) {
          const midX = center.x + ux * (dist * 0.29);
          const midZ = center.z + uz * (dist * 0.29);
          const segHalfLen = dist * 0.21;
          pushBoxPrism(
            midX - px * curbOffset,
            midZ - pz * curbOffset,
            roadSurfaceY - 0.01,
            topSurfaceY + (node.level >= 4 ? 0.016 : 0.011) * HEX_WORLD_SCALE,
            segHalfLen,
            curbHalfW,
            ux,
            uz,
            def.visual.curbColorHex
          );
          pushBoxPrism(
            midX + px * curbOffset,
            midZ + pz * curbOffset,
            roadSurfaceY - 0.01,
            topSurfaceY + (node.level >= 4 ? 0.016 : 0.011) * HEX_WORLD_SCALE,
            segHalfLen,
            curbHalfW,
            ux,
            uz,
            def.visual.curbColorHex
          );
        }

        // Lv 4-5 dressed stone side walkways inset inside curbs
        if (def.visual.hasSideWalkways) {
          const walkOffset = laneHalfW * 0.86;
          const walkHalfW = 0.024 * HEX_WORLD_SCALE;
          const segLenW = dist * 0.51;
          const exW = center.x + ux * segLenW;
          const ezW = center.z + uz * segLenW;
          const yWalk = topSurfaceY + 0.004 * HEX_WORLD_SCALE;
          const walkColor = node.level === 5 ? '#e7dec3' : '#e2e8f0';
          for (const side of [-1, 1]) {
            const ox = px * walkOffset * side;
            const oz = pz * walkOffset * side;
            pushColorQuad(
              center.x + ox - px * walkHalfW, center.z + oz - pz * walkHalfW,
              exW + ox - px * walkHalfW, ezW + oz - pz * walkHalfW,
              exW + ox + px * walkHalfW, ezW + oz + pz * walkHalfW,
              center.x + ox + px * walkHalfW, center.z + oz + pz * walkHalfW,
              yWalk,
              walkColor
            );
          }
        }

        // Lv 4-5 center masonry crown strip driven by RoadVisualSpec.hasCenterCrown
        if (def.visual.hasCenterCrown) {
          const cw4 = (node.level === 5 ? 0.044 : 0.034) * HEX_WORLD_SCALE;
          const segLen4 = dist * 0.51;
          const ex4 = center.x + ux * segLen4;
          const ez4 = center.z + uz * segLen4;
          pushColorQuad(
            center.x - px * cw4, center.z - pz * cw4,
            ex4 - px * cw4, ez4 - pz * cw4,
            ex4 + px * cw4, ez4 + pz * cw4,
            center.x + px * cw4, center.z + pz * cw4,
            topSurfaceY + 0.005 * HEX_WORLD_SCALE,
            node.level === 5 ? '#f5ebd0' : '#e7e5e4'
          );
        }

        // Lv 2 timber edge bollards so dirt roads clearly step above Lv 1 Trilha
        if (node.level === 2 && !isHillOrMountain) {
          const bollardX = center.x + ux * (dist * 0.34) + px * (laneHalfW + 0.03 * HEX_WORLD_SCALE);
          const bollardZ = center.z + uz * (dist * 0.34) + pz * (laneHalfW + 0.03 * HEX_WORLD_SCALE);
          pushBoxPrism(
            bollardX,
            bollardZ,
            roadSurfaceY,
            topSurfaceY + 0.026 * HEX_WORLD_SCALE,
            0.019 * HEX_WORLD_SCALE,
            0.019 * HEX_WORLD_SCALE,
            1,
            0,
            def.visual.curbColorHex
          );
        }

        // Lv 5 golden trade inlay OR multi-city trade corridor gold thread
        if (def.visual.hasGoldInlay || (corridorKeys.has(k) && corridorKeys.has(nk))) {
          const cw = def.visual.hasGoldInlay
            ? 0.034 * HEX_WORLD_SCALE
            : 0.024 * HEX_WORLD_SCALE;
          const segLen = dist * 0.52;
          const ex = center.x + ux * segLen;
          const ez = center.z + uz * segLen;
          const yInlay = topSurfaceY + 0.008 * HEX_WORLD_SCALE;
          corridorPositions.push(
            center.x - px * cw, yInlay, center.z - pz * cw,
            ex - px * cw, yInlay, ez - pz * cw,
            ex + px * cw, yInlay, ez + pz * cw,
            center.x - px * cw, yInlay, center.z - pz * cw,
            ex + px * cw, yInlay, ez + pz * cw,
            center.x + px * cw, yInlay, center.z + pz * cw
          );
        }
      }

      // Lv 3-5 roadside stone milestones
      if (def.visual.hasMilestones && !hasHexConstruction(worldTile, HEX_ASSETS)) {
        const mx = center.x - 0.24 * HEX_WORLD_SCALE;
        const mz = center.z + 0.22 * HEX_WORLD_SCALE;
        pushBoxPrism(
          mx,
          mz,
          roadSurfaceY,
          topSurfaceY + (node.level >= 4 ? 0.068 : 0.048) * HEX_WORLD_SCALE,
          0.024 * HEX_WORLD_SCALE,
          0.024 * HEX_WORLD_SCALE,
          1,
          0,
          node.level === 5 ? '#f59e0b' : '#d6d3d1'
        );
      }

      // Lv 3-5 roadside lanterns (Lv 3 at connected roads, Lv 4-5 along road corridors)
      if (def.visual.hasLanterns || (node.level === 3 && activeDirs.length >= 2)) {
        const lx = center.x + 0.21 * HEX_WORLD_SCALE;
        const lz = center.z - 0.21 * HEX_WORLD_SCALE;
        pushBoxPrism(
          lx,
          lz,
          roadSurfaceY,
          topSurfaceY + (node.level >= 5 ? 0.115 : 0.095) * HEX_WORLD_SCALE,
          0.015 * HEX_WORLD_SCALE,
          0.015 * HEX_WORLD_SCALE,
          1,
          0,
          node.level === 5 ? '#92400e' : '#3c3426'
        );
        roadLampCoords.push({
          x: lx,
          y: topSurfaceY + (node.level >= 5 ? 0.135 : 0.115) * HEX_WORLD_SCALE,
          z: lz,
        });
        this.roadLampPoolAnchors.push({
          x: lx,
          y: topSurfaceY + 0.016 * HEX_WORLD_SCALE,
          z: lz,
          radius: (node.level >= 5 ? 0.86 : 0.68) * HEX_WORLD_SCALE,
          colorHex: node.level >= 5 ? 0xffcf5c : 0xffaa3d,
        });
        if (node.level === 5) {
          const lx2 = center.x - 0.21 * HEX_WORLD_SCALE;
          const lz2 = center.z + 0.21 * HEX_WORLD_SCALE;
          pushBoxPrism(
            lx2,
            lz2,
            roadSurfaceY,
            topSurfaceY + 0.115 * HEX_WORLD_SCALE,
            0.015 * HEX_WORLD_SCALE,
            0.015 * HEX_WORLD_SCALE,
            1,
            0,
            '#92400e'
          );
          roadLampCoords.push({
            x: lx2,
            y: topSurfaceY + 0.135 * HEX_WORLD_SCALE,
            z: lz2,
          });
          this.roadLampPoolAnchors.push({
            x: lx2,
            y: topSurfaceY + 0.016 * HEX_WORLD_SCALE,
            z: lz2,
            radius: 0.86 * HEX_WORLD_SCALE,
            colorHex: 0xffcf5c,
          });
        }
      }
    }

    // Build instanced 3D path-*.glb road meshes (1 draw call per active shape × level)
    for (const bucket of roadPieceBuckets.values()) {
      if (bucket.transforms.length === 0) continue;
      const subMeshes = this.terrainSubMeshes.get(bucket.assetName);
      if (!subMeshes || subMeshes.length === 0) continue;
      for (const sub of subMeshes) {
        const roadMat = this.getRoadLevelMaterial(bucket.level, sub.material);
        const im = new THREE.InstancedMesh(
          sub.geometry,
          roadMat,
          bucket.transforms.length
        );
        im.castShadow = false;
        im.receiveShadow = this.quality.shadowsEnabled;
        for (let i = 0; i < bucket.transforms.length; i++) {
          const tr = bucket.transforms[i];
          _posVec.set(tr.x, tr.y, tr.z);
          _quat.setFromAxisAngle(_yAxis, THREE.MathUtils.degToRad(tr.rotDeg));
          _moveVec.set(
            HEX_WORLD_SCALE,
            HEX_WORLD_SCALE * tr.scaleY,
            HEX_WORLD_SCALE
          );
          _tileMatrix.compose(_posVec, _quat, _moveVec);
          _finalMatrix.multiplyMatrices(_tileMatrix, sub.localMatrix);
          im.setMatrixAt(i, _finalMatrix);
        }
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        this.roadPiecesGroup.add(im);
      }
    }

    const oldRoadsGeo = this.roadsMesh.geometry;
    const nextRoadsGeo = new THREE.BufferGeometry();
    nextRoadsGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(roadPositions, 3)
    );
    nextRoadsGeo.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(roadColors, 3)
    );
    nextRoadsGeo.computeVertexNormals();
    this.roadsMesh.geometry = nextRoadsGeo;
    oldRoadsGeo.dispose();

    const oldCorridorGeo = this.tradeCorridorsMesh.geometry;
    const nextCorridorGeo = new THREE.BufferGeometry();
    nextCorridorGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(corridorPositions, 3)
    );
    this.tradeCorridorsMesh.geometry = nextCorridorGeo;
    oldCorridorGeo.dispose();

    if (roadLampCoords.length > 0) {
      if (this.roadLanternsMesh.instanceMatrix.count < roadLampCoords.length) {
        const oldGeo = this.roadLanternsMesh.geometry;
        this.scene.remove(this.roadLanternsMesh);
        this.roadLanternsMesh.dispose();
        this.roadLanternsMesh = new THREE.InstancedMesh(
          oldGeo,
          this.nightLanternGlowMat,
          Math.max(16, roadLampCoords.length)
        );
        this.roadLanternsMesh.frustumCulled = false;
        this.scene.add(this.roadLanternsMesh);
      }
      for (let i = 0; i < roadLampCoords.length; i++) {
        _dummy.position.set(
          roadLampCoords[i].x,
          roadLampCoords[i].y,
          roadLampCoords[i].z
        );
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.roadLanternsMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.roadLanternsMesh.count = roadLampCoords.length;
      this.roadLanternsMesh.instanceMatrix.needsUpdate = true;
    } else {
      this.roadLanternsMesh.count = 0;
    }

    // Rebuild organic city plazas + banner spires + warm night lanterns scaled by city stage (1..5)
    this.cityPennants = [];
    while (this.citiesGroup.children.length > 0) {
      const child = this.citiesGroup.children[0];
      this.citiesGroup.remove(child);
      child.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry && !m.userData?.sharedGeo) m.geometry.dispose();
        if (m.material && !m.userData?.sharedMat) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    }

    const cityLampPostGeo = this.getSharedUpgradeGeo(
      'city-lamp-post',
      () =>
        new THREE.CylinderGeometry(
          0.015 * HEX_WORLD_SCALE,
          0.02 * HEX_WORLD_SCALE,
          0.16 * HEX_WORLD_SCALE,
          5
        )
    );
    const cityLampOrbGeo = this.getSharedUpgradeGeo(
      'city-lamp-orb',
      () => new THREE.SphereGeometry(0.036 * HEX_WORLD_SCALE, 6, 5)
    );

    for (const city of cities) {
      const centerKey = hexKey(city.center.q, city.center.r);
      const centerTile = worldState.hexes[centerKey];
      const citySurfaceY = getTileSurfaceYWorld(centerTile);
      const pos = axialToWorld(city.center.q, city.center.r);
      const group = new THREE.Group();
      group.position.set(pos.x, 0, pos.z);

      const outerR = HEX_OUTER_RADIUS * Math.min(0.76, 0.56 + city.level * 0.04);
      const innerR = outerR - HEX_OUTER_RADIUS * 0.1;
      const ringColor =
        city.level >= 5
          ? 0xf59e0b
          : city.level >= 4
            ? 0xfbbf24
            : city.level >= 3
              ? 0xe2e8f0
              : 0xd6c7ad;

      const plazaRing = new THREE.Mesh(
        createHexRingGeometry(outerR, innerR),
        new THREE.MeshBasicMaterial({
          color: ringColor,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      );
      plazaRing.position.y = citySurfaceY + 0.012;
      group.add(plazaRing);

      // Offset heraldic banner spire on terrace edge corner so it frames the central building without clipping
      const poleHeight = (0.28 + city.level * 0.08) * HEX_WORLD_SCALE;
      const poleMat = new THREE.MeshStandardMaterial({
        color: 0x3c3426,
        roughness: 0.6,
        metalness: 0.2,
      });
      const bannerColor = city.connectedCityIds.length > 0 ? 0xf59e0b : 0x059669;
      const bannerMat = new THREE.MeshStandardMaterial({
        color: bannerColor,
        emissive: bannerColor,
        emissiveIntensity: 0.18,
        roughness: 0.45,
        metalness: 0.15,
        flatShading: true,
      });

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(
          0.018 * HEX_WORLD_SCALE,
          0.024 * HEX_WORLD_SCALE,
          poleHeight,
          6
        ),
        poleMat
      );
      const bx = 0.31 * HEX_WORLD_SCALE;
      const bz = 0.21 * HEX_WORLD_SCALE;
      pole.position.set(bx, citySurfaceY + poleHeight * 0.5, bz);
      pole.castShadow = this.quality.shadowsEnabled;

      const pennant = new THREE.Mesh(
        new THREE.ConeGeometry(0.065 * HEX_WORLD_SCALE, 0.14 * HEX_WORLD_SCALE, 4),
        bannerMat
      );
      pennant.position.set(bx, citySurfaceY + poleHeight + 0.04 * HEX_WORLD_SCALE, bz);
      this.cityPennants.push({
        mesh: pennant,
        baseX: bx,
        baseZ: bz,
        phase: (city.center.q * 1.41 + city.center.r * 2.27) % 6.28,
      });
      group.add(pole, pennant);

      // Warm city plaza night lanterns (shared geometry + shared nightLanternGlowMat)
      const lampOffsets: Array<[number, number]> =
        city.level >= 2
          ? [
              [-0.29 * HEX_WORLD_SCALE, -0.2 * HEX_WORLD_SCALE],
              [0.27 * HEX_WORLD_SCALE, -0.2 * HEX_WORLD_SCALE],
            ]
          : [[-0.29 * HEX_WORLD_SCALE, -0.2 * HEX_WORLD_SCALE]];
      for (const [lx, lz] of lampOffsets) {
        const lPost = new THREE.Mesh(cityLampPostGeo, this.upgradeTimberMat);
        lPost.userData.sharedGeo = true;
        lPost.userData.sharedMat = true;
        lPost.position.set(lx, citySurfaceY + 0.08 * HEX_WORLD_SCALE, lz);
        const lOrb = new THREE.Mesh(cityLampOrbGeo, this.nightLanternGlowMat);
        lOrb.userData.sharedGeo = true;
        lOrb.userData.sharedMat = true;
        lOrb.position.set(lx, citySurfaceY + 0.17 * HEX_WORLD_SCALE, lz);
        group.add(lPost, lOrb);
        this.cityLampPoolAnchors.push({
          x: pos.x + lx,
          y: citySurfaceY + 0.015 * HEX_WORLD_SCALE,
          z: pos.z + lz,
          radius: (city.level >= 3 ? 1.15 : 0.92) * HEX_WORLD_SCALE,
          colorHex: city.level >= 4 ? 0xffcf5c : 0xffb347,
        });
      }

      this.citiesGroup.add(group);
    }

    this.rebuildLightPools();
    this.refreshLivingWorldPlan();
    this.wakeRenderLoop();
  }

  public syncUnits(
    units: UnitEntity[],
    commandSource: AxialCoord | null = null,
    validTargets: AxialCoord[] = []
  ) {
    this.lastUnitsSyncArgs = { units, commandSource, validTargets };
    // Update command target rings
    this.commandValidTargets = new Set(validTargets.map((c) => hexKey(c.q, c.r)));
    const oldTargetGeo = this.unitTargetOverlayMesh.geometry;
    const targetPositions: number[] = [];
    const outerR = HEX_OUTER_RADIUS * 0.96;
    const innerR = HEX_OUTER_RADIUS * 0.84;
    for (const coord of validTargets) {
      const center = axialToWorld(coord.q, coord.r);
      const hasTile = Boolean(this.currentWorldState.hexes[hexKey(coord.q, coord.r)]);
      const y = hasTile ? TILE_SURFACE_Y + 0.028 : 0.048;
      for (let edge = 0; edge < 6; edge++) {
        appendHexEdgeQuad(targetPositions, center.x, center.z, y, edge, outerR, innerR);
      }
    }
    const nextTargetGeo = new THREE.BufferGeometry();
    nextTargetGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(targetPositions, 3)
    );
    this.unitTargetOverlayMesh.geometry = nextTargetGeo;
    oldTargetGeo.dispose();
    this.refreshSelectorAnchor();

    // Clear previous unit meshes safely
    while (this.unitsGroup.children.length > 0) {
      const child = this.unitsGroup.children[0];
      this.unitsGroup.remove(child);
      child.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    }

    this.unitMoveAnims = [];
    const seenUnitIds = new Set<string>();

    for (const unit of units) {
      if (unit.hp <= 0) continue;
      if (
        unit.owner !== 'player' &&
        this.getTileVisibilityForScene(this.currentWorldState, unit.q, unit.r) === 'unknown'
      ) {
        continue;
      }
      seenUnitIds.add(unit.id);
      const unitGroup = new THREE.Group();
      unitGroup.scale.setScalar(HEX_WORLD_SCALE);
      const pos = axialToWorld(unit.q, unit.r);
      const hasTile = Boolean(this.currentWorldState.hexes[hexKey(unit.q, unit.r)]);
      const baseY = hasTile ? TILE_SURFACE_Y + 0.03 * HEX_WORLD_SCALE : 0.045;
      const prevPos = this.unitLastWorldPos.get(unit.id);
      const movedDist = prevPos
        ? Math.hypot(pos.x - prevPos.x, pos.z - prevPos.z)
        : 0;

      if (prevPos && movedDist > 0.05 && !this.reduceAnimations) {
        unitGroup.position.set(prevPos.x, baseY, prevPos.z);
        unitGroup.rotation.y = Math.atan2(pos.x - prevPos.x, pos.z - prevPos.z);
        this.unitMoveAnims.push({
          group: unitGroup,
          fromX: prevPos.x,
          fromZ: prevPos.z,
          toX: pos.x,
          toZ: pos.z,
          baseY,
          progress: 0,
        });
      } else {
        unitGroup.position.set(pos.x, baseY, pos.z);
      }
      this.unitLastWorldPos.set(unit.id, { x: pos.x, z: pos.z });

      const primaryColor =
        unit.owner === 'player'
          ? 0x059669
          : unit.owner === 'iron_clan'
            ? 0xdc2626
            : 0x2563eb;
      const trimColor =
        unit.owner === 'player'
          ? 0xfbbf24
          : unit.owner === 'iron_clan'
            ? 0x334155
            : 0xe2e8f0;

      const baseMat = new THREE.MeshStandardMaterial({
        color: primaryColor,
        roughness: 0.55,
        metalness: 0.1,
        flatShading: true,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: trimColor,
        roughness: 0.45,
        metalness: 0.25,
        flatShading: true,
      });

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.145, 0.165, 0.05, 6),
        baseMat
      );
      pedestal.position.y = 0.025;
      pedestal.castShadow = this.quality.shadowsEnabled;
      unitGroup.add(pedestal);

      if (commandSource && commandSource.q === unit.q && commandSource.r === unit.r) {
        const ring = new THREE.Mesh(
          createHexRingGeometry(0.24, 0.19),
          new THREE.MeshBasicMaterial({
            color: 0xfbbf24,
            side: THREE.DoubleSide,
          })
        );
        ring.position.y = 0.01;
        unitGroup.add(ring);
      }

      if (unit.type === 'warship') {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.24), trimMat);
        hull.position.y = 0.09;
        const sail = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 4), baseMat);
        sail.position.y = 0.21;
        unitGroup.add(hull, sail);
      } else if (unit.type === 'knight') {
        const steed = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.2), trimMat);
        steed.position.y = 0.1;
        const rider = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.22, 6), baseMat);
        rider.position.y = 0.24;
        const lance = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 5), trimMat);
        lance.position.set(0.08, 0.22, 0.02);
        lance.rotation.x = 0.35;
        unitGroup.add(steed, rider, lance);
      } else if (unit.type === 'archer') {
        const body = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 6), baseMat);
        body.position.y = 0.16;
        const hood = new THREE.Mesh(new THREE.SphereGeometry(0.052, 6, 5), trimMat);
        hood.position.y = 0.27;
        const bow = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.012, 4, 8, Math.PI), trimMat);
        bow.position.set(0.08, 0.17, 0);
        bow.rotation.z = -Math.PI / 2;
        unitGroup.add(body, hood, bow);
      } else {
        // Infantry
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.18, 6), baseMat);
        body.position.y = 0.14;
        const helm = new THREE.Mesh(new THREE.SphereGeometry(0.052, 6, 5), trimMat);
        helm.position.y = 0.25;
        const shield = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.13, 0.1), trimMat);
        shield.position.set(0.08, 0.15, 0);
        unitGroup.add(body, helm, shield);
      }

      unitGroup.userData.baseY = baseY;
      unitGroup.userData.phase = (unit.q * 1.3 + unit.r * 0.9);
      unitGroup.userData.unitType = unit.type;
      unitGroup.userData.readyBob = unit.owner === 'player' && !unit.movedThisTurn;
      unitGroup.userData.isMoving = prevPos && movedDist > 0.05 && !this.reduceAnimations;

      this.unitsGroup.add(unitGroup);
    }

    for (const id of Array.from(this.unitLastWorldPos.keys())) {
      if (!seenUnitIds.has(id)) {
        this.unitLastWorldPos.delete(id);
      }
    }
    this.wakeRenderLoop();
  }

  private spawnConquestWave(x: number, z: number, colorHex = 0xfbbf24) {
    if (this.reduceEffects) return;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.conquestRingGeo, mat);
    mesh.position.set(x, TILE_SURFACE_Y + 0.03, z);
    mesh.scale.setScalar(0.95);
    this.scene.add(mesh);
    this.conquestWaves.push({
      mesh,
      material: mat,
      progress: 0,
      baseY: TILE_SURFACE_Y + 0.03,
    });
  }

  private rebuildTerrainInstances(
    terrainBuckets: Map<string, Array<{ tile: PlacedHex; owner: HexOwner }>>
  ) {
    while (this.terrainInstancesGroup.children.length > 0) {
      const child = this.terrainInstancesGroup.children[0] as THREE.InstancedMesh;
      this.terrainInstancesGroup.remove(child);
      child.geometry?.dispose();
      child.dispose();
    }
    this.terrainInstanceEntries = [];
    this.waterTileMetadata = computeRiverFlowAndCoastMetadata(
      this.currentWorldState,
      HEX_ASSETS
    );
    this.allWaterRippleAnchors = [];
    for (const [key, meta] of this.waterTileMetadata.entries()) {
      const tile = this.currentWorldState.hexes[key];
      if (!tile) continue;
      const pos = axialToWorld(tile.q, tile.r);
      const rippleY = meta.isRiver
        ? 0.165 * HEX_WORLD_SCALE
        : 0.103 * HEX_WORLD_SCALE;
      this.allWaterRippleAnchors.push({
        x: pos.x,
        y: rippleY,
        z: pos.z,
        phase: Math.abs(Math.sin(tile.q * 3.17 + tile.r * 5.41)),
      });
    }
    this.lastAnchorRefreshCamX = Number.NaN;
    this.lastAnchorRefreshCamZ = Number.NaN;

    for (const [assetName, entries] of terrainBuckets.entries()) {
      if (entries.length === 0) continue;
      const subMeshes = this.terrainSubMeshes.get(assetName);
      if (!subMeshes || subMeshes.length === 0) continue;
      const isWaterBucket =
        assetName === 'water' ||
        assetName === 'water-island' ||
        assetName === 'water-rocks' ||
        assetName.startsWith('river-');

      subMeshes.forEach((sub, subIdx) => {
        const instGeo = sub.geometry.clone();
        const seasonData = new Float32Array(entries.length * 4);
        const seasonAttr = new THREE.InstancedBufferAttribute(seasonData, 4);
        instGeo.setAttribute('aSeasonData', seasonAttr);

        let waterAttr: THREE.InstancedBufferAttribute | null = null;
        if (isWaterBucket) {
          const waterData = new Float32Array(entries.length * 4);
          waterAttr = new THREE.InstancedBufferAttribute(waterData, 4);
          instGeo.setAttribute('aWaterData', waterAttr);
        }

        const seasonalMat = this.getSeasonalTerrainMaterial(assetName, subIdx, sub.material);
        const im = new THREE.InstancedMesh(instGeo, seasonalMat, entries.length);
        im.castShadow = false;
        im.receiveShadow = this.quality.shadowsEnabled;

        for (let i = 0; i < entries.length; i++) {
          const { tile, owner } = entries[i];
          const pos = axialToWorld(tile.q, tile.r);
          _posVec.set(pos.x, 0, pos.z);
          _quat.setFromAxisAngle(_yAxis, THREE.MathUtils.degToRad(tile.orientation));
          _tileMatrix.compose(_posVec, _quat, _scaleVec);
          _finalMatrix.multiplyMatrices(_tileMatrix, sub.localMatrix);
          im.setMatrixAt(i, _finalMatrix);

          const profile = this.getTileSeasonalProfile(tile, owner, assetName);
          im.setColorAt(i, _colorTmp.setHex(profile.instanceTintHex));
          seasonAttr.setXYZW(
            i,
            profile.foliageShift,
            profile.snowAmount,
            profile.wetnessOrIce,
            profile.isDeciduous ? 1.0 : 0.0
          );
          if (waterAttr) {
            const wMeta = this.waterTileMetadata.get(hexKey(tile.q, tile.r));
            waterAttr.setXYZW(
              i,
              wMeta ? wMeta.flowX : 1.0,
              wMeta ? wMeta.flowZ : 0.0,
              wMeta && wMeta.isRiver ? 1.0 : 0.0,
              wMeta ? wMeta.coastMask : 0.0
            );
          }
        }

        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) {
          im.instanceColor.needsUpdate = true;
        }
        seasonAttr.needsUpdate = true;
        if (waterAttr) {
          waterAttr.needsUpdate = true;
        }
        im.computeBoundingSphere();
        this.terrainInstancesGroup.add(im);
        this.terrainInstanceEntries.push({ im, assetName, entries });
      });
    }
  }

  private refreshLivingWorldPlan() {
    this.livingWorld.rebuildPlan({
      worldState: this.currentWorldState,
      constructions: this.activeConstructions,
      operationsByKey: this.buildingOperationsByKey,
      roads: this.lastRoadsRenderParams?.roads,
      cities: this.lastRoadsRenderParams?.cities,
      season: this.currentSeason,
    });
  }

  private getConstructionVisualSig(cv: ConstructionVisualState | null): string {
    return cv ? `${cv.stage}:${cv.kind}:${cv.stageIndex}` : 'none';
  }

  private applyLivingVisualsToPlacedTile(
    key: string,
    tile: PlacedHex,
    assetName: string,
    entry: {
      group: THREE.Group;
      buildingGroup: THREE.Group;
      upgradeGroup: THREE.Group | null;
      constructionGroup: THREE.Group | null;
      mechanismGroup: THREE.Group | null;
      constructionSig: string;
      owner: HexOwner;
      underConstruction: boolean;
    },
    forceRebuildRig: boolean
  ) {
    const cv = this.livingWorld.getConstructionVisualState(key);
    const nextSig = this.getConstructionVisualSig(cv);
    const baseYLocal = getBuildingBaseSurfaceY(assetName);
    const isUnderBuild = entry.underConstruction || (cv?.kind === 'build' && cv.stage !== 'complete');

    if (nextSig !== entry.constructionSig) {
      if (entry.constructionGroup) {
        entry.buildingGroup.remove(entry.constructionGroup);
        entry.constructionGroup = null;
      }
      if (cv && cv.stage !== 'complete') {
        const siteGroup = this.livingWorld.buildConstructionSiteGroup(cv, baseYLocal);
        if (siteGroup) {
          entry.buildingGroup.add(siteGroup);
          entry.constructionGroup = siteGroup;
        }
      }
      entry.constructionSig = nextSig;

      // Update progressive construction-stage reveal shader when building is under initial construction
      if (entry.underConstruction) {
        const stageIdx: 0 | 1 | 2 =
          cv && cv.kind === 'build' && cv.stageIndex !== 3 ? cv.stageIndex : 0;
        this.applyOwnerMaterials(entry.buildingGroup, entry.owner, true, stageIdx);
      }
    }

    if (forceRebuildRig) {
      if (entry.mechanismGroup) {
        entry.buildingGroup.remove(entry.mechanismGroup);
        entry.mechanismGroup = null;
      }
      const pos = axialToWorld(tile.q, tile.r);
      const mechGroup = this.livingWorld.attachAndRegisterBuildingRig({
        tileKey: key,
        assetName,
        worldX: pos.x,
        worldZ: pos.z,
        baseYLocal,
        buildingGroup: entry.buildingGroup,
        upgradeGroup: entry.upgradeGroup,
        isUnderBuild,
      });
      if (mechGroup && mechGroup.children.length > 0) {
        entry.buildingGroup.add(mechGroup);
        entry.mechanismGroup = mechGroup;
      }
    }
  }

  public syncLivingWorldState(params: {
    constructions: ConstructionProgressInput[];
    operationsByKey: Record<string, BuildingOperationVisualInput>;
  }) {
    const cSig = params.constructions
      .map((c) => `${c.q},${c.r}:${c.kind ?? 'build'}:${c.turnsRemaining}/${c.totalTurns}`)
      .sort()
      .join('|');
    const oSig = Object.entries(params.operationsByKey)
      .map(([k, v]) => `${k}:${v.status}:${Math.round(v.effectiveEfficiencyPct ?? 100)}`)
      .sort()
      .join('|');
    const sig = `${cSig}#${oSig}`;
    if (sig === this.lastLivingWorldSig) return;
    this.lastLivingWorldSig = sig;

    this.activeConstructions = params.constructions;
    this.buildingOperationsByKey = params.operationsByKey;
    this.refreshLivingWorldPlan();

    // Refresh progressive construction props & stage materials on already-placed building meshes
    for (const [key, entry] of this.placedMeshes.entries()) {
      const tile = this.currentWorldState.hexes[key];
      if (!tile) continue;
      const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
      if (!assetName) continue;
      this.applyLivingVisualsToPlacedTile(key, tile, assetName, entry, false);
    }

    this.rebuildLivingBuildingAnchors(this.currentWorldState, this.lastUnderConstructionKeys);
    this.wakeRenderLoop();
  }

  public async syncWorldState(
    nextState: HexWorldState,
    animateNewKeys?: string[],
    conqueredKeys?: string[],
    underConstructionKeys?: Set<string>,
    attentionKeys?: string[],
    upgradingKeys?: Set<string>
  ) {
    this.currentWorldState = nextState;
    const animSet = new Set(animateNewKeys ?? []);
    const conquestSet = new Set(conqueredKeys ?? []);
    const underSet = underConstructionKeys ?? new Set<string>();
    this.lastUnderConstructionKeys = new Set(underSet);
    const upgradeSet = upgradingKeys ?? new Set<string>();
    const overlayActiveSet = new Set<string>([...underSet, ...upgradeSet]);
    this.refreshLivingWorldPlan();

    // Update territory border ribbon, construction/upgrade overlay, and conquerable frontier immediately
    this.rebuildTerritoryOverlays(nextState);
    this.rebuildUnderConstructionOverlay(nextState, overlayActiveSet);
    if (attentionKeys) {
      this.lastAttentionSignature = attentionKeys.join('|');
      this.rebuildAttentionOverlay(nextState, new Set(attentionKeys));
    }
    this.refreshSelectorAnchor();

    // Classify tiles into batched natural terrain vs. individual construction meshes
    const uniqueNames = new Set<string>(ROAD_PIECE_ASSETS);
    const terrainBuckets = new Map<
      string,
      Array<{ tile: PlacedHex; owner: HexOwner }>
    >();
    const individualTiles: Array<[string, PlacedHex, HexOwner, boolean]> = [];

    for (const [key, tile] of Object.entries(nextState.hexes)) {
      const asset = HEX_ASSETS[tile.structureIndex];
      if (!asset) continue;
      uniqueNames.add(asset.name);
      if (asset.name === 'building-townhall') {
        const comp = resolveTownhallTerrainComposition(tile, HEX_ASSETS);
        uniqueNames.add(comp.baseAssetName);
        uniqueNames.add('unit-house');
        uniqueNames.add('unit-mansion');
        uniqueNames.add('unit-tower');
      } else if (asset.name === 'building-cabin') {
        uniqueNames.add('unit-tree');
        uniqueNames.add('unit-tower');
      }

      const owner: HexOwner =
        typeof tile.owner === 'string' && tile.owner.trim().length > 0
          ? tile.owner.trim()
          : 'neutral';
      const isUnder = underSet.has(key);
      const needsIndividualMesh = hasHexConstruction(tile, HEX_ASSETS) || isUnder;

      if (needsIndividualMesh) {
        individualTiles.push([key, tile, owner, isUnder]);
      } else {
        let bucket = terrainBuckets.get(asset.name);
        if (!bucket) {
          bucket = [];
          terrainBuckets.set(asset.name, bucket);
        }
        bucket.push({ tile, owner });
      }
    }

    const individualKeys = new Set(individualTiles.map(([k]) => k));

    // Remove individual building meshes that were demolished, replaced, or swapped base model on tier 3 Town Hall
    for (const [key, entry] of this.placedMeshes.entries()) {
      const target = nextState.hexes[key];
      const targetAssetName = target ? (HEX_ASSETS[target.structureIndex]?.name ?? '') : '';
      const townhallBaseSwapped =
        Boolean(target) &&
        targetAssetName === 'building-townhall' &&
        (getBuildingLevel(target) >= 3) !== (entry.level >= 3);
      const townhallTerrainChanged =
        Boolean(target) &&
        targetAssetName === 'building-townhall' &&
        resolveTownhallTerrainComposition(target, HEX_ASSETS).baseAssetName !==
          entry.baseTerrainAsset;
      if (
        !target ||
        !individualKeys.has(key) ||
        target.structureIndex !== entry.structureIndex ||
        townhallBaseSwapped ||
        townhallTerrainChanged
      ) {
        const hadConstruction = hasHexConstruction(
          { structureIndex: entry.structureIndex },
          HEX_ASSETS
        );
        const nowRestoredTerrain =
          Boolean(target) && !hasHexConstruction(target, HEX_ASSETS);
        this.hexesGroup.remove(entry.group);
        entry.group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.userData?.ownedGeo && m.geometry) m.geometry.dispose();
          if (m.userData?.ownedMat && m.material) {
            if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
            else m.material.dispose();
          }
        });
        this.livingWorld.unregisterBuildingRig(key);
        this.placedMeshes.delete(key);
        if (animSet.has(key) && (!target || (hadConstruction && nowRestoredTerrain))) {
          const pos = entry.group.position;
          this.spawnParticleBurst(
            pos.x,
            TILE_SURFACE_Y + 0.08,
            pos.z,
            0xdc2626,
            8
          );
        }
      } else {
        if (target.orientation !== entry.orientation) {
          entry.buildingGroup.rotation.y = THREE.MathUtils.degToRad(target.orientation);
          entry.orientation = target.orientation;
          if (animSet.has(key)) {
            this.popAnims.push({ mesh: entry.group, progress: 0 });
          }
        }
        const nextOwner: HexOwner =
          typeof target.owner === 'string' && target.owner.trim().length > 0
            ? target.owner.trim()
            : 'neutral';
        const nextUnder = underSet.has(key);
        const nextLevel = getBuildingLevel(target);
        const nextModules = this.getTileModulesList(target);
        const nextModulesSig = this.getModulesSig(target);
        const levelChanged = nextLevel !== entry.level;
        const modulesChanged = nextModulesSig !== entry.modulesSig;
        const ownerOrUnderChanged =
          nextOwner !== entry.owner || nextUnder !== entry.underConstruction;

        if (ownerOrUnderChanged || levelChanged || modulesChanged) {
          const justCompleted = entry.underConstruction && !nextUnder;
          const justUpgraded = nextLevel > entry.level;
          const justInstalledModule =
            modulesChanged && nextModulesSig.length > entry.modulesSig.length;
          entry.owner = nextOwner;
          entry.underConstruction = nextUnder;
          entry.level = nextLevel;
          entry.modulesSig = nextModulesSig;

          if (ownerOrUnderChanged) {
            const cv = this.livingWorld.getConstructionVisualState(key);
            const stageIdx: 0 | 1 | 2 | undefined =
              nextUnder && cv && cv.kind === 'build' && cv.stageIndex !== 3
                ? cv.stageIndex
                : nextUnder
                  ? 0
                  : undefined;
            this.applyOwnerMaterials(entry.buildingGroup, nextOwner, nextUnder, stageIdx);
          }

          if (levelChanged || ownerOrUnderChanged || modulesChanged) {
            if (entry.upgradeGroup) {
              entry.buildingGroup.remove(entry.upgradeGroup);
              entry.upgradeGroup = null;
            }
            const assetName = HEX_ASSETS[target.structureIndex]?.name ?? '';
            const nextUpgradeGroup = this.buildUpgradeAttachmentGroup(
              assetName,
              nextLevel,
              nextUnder,
              nextModules,
              nextOwner
            );
            if (nextUpgradeGroup) {
              entry.buildingGroup.add(nextUpgradeGroup);
              entry.upgradeGroup = nextUpgradeGroup;
            }
            this.applyLivingVisualsToPlacedTile(key, target, assetName, entry, true);
          }

          if (conquestSet.has(key)) {
            const pos = entry.group.position;
            entry.group.scale.set(
              1.12 * HEX_WORLD_SCALE,
              0.65 * HEX_WORLD_SCALE,
              1.12 * HEX_WORLD_SCALE
            );
            this.popAnims.push({ mesh: entry.group, progress: 0 });
            this.spawnConquestWave(pos.x, pos.z);
            this.spawnParticleBurst(
              pos.x,
              TILE_SURFACE_Y + 0.08,
              pos.z,
              0xfbbf24,
              12
            );
          } else if (justUpgraded) {
            const pos = entry.group.position;
            entry.group.scale.set(
              1.12 * HEX_WORLD_SCALE,
              0.7 * HEX_WORLD_SCALE,
              1.12 * HEX_WORLD_SCALE
            );
            this.popAnims.push({ mesh: entry.group, progress: 0 });
            this.spawnParticleBurst(
              pos.x,
              TILE_SURFACE_Y + 0.14,
              pos.z,
              0xfbbf24,
              12
            );
          } else if (justInstalledModule) {
            const pos = entry.group.position;
            entry.group.scale.set(
              1.08 * HEX_WORLD_SCALE,
              0.82 * HEX_WORLD_SCALE,
              1.08 * HEX_WORLD_SCALE
            );
            this.popAnims.push({ mesh: entry.group, progress: 0 });
            this.spawnParticleBurst(
              pos.x,
              TILE_SURFACE_Y + 0.12,
              pos.z,
              0x34d399,
              10
            );
          } else if (justCompleted) {
            const pos = entry.group.position;
            entry.group.scale.set(
              1.1 * HEX_WORLD_SCALE,
              0.72 * HEX_WORLD_SCALE,
              1.1 * HEX_WORLD_SCALE
            );
            this.popAnims.push({ mesh: entry.group, progress: 0 });
            this.spawnParticleBurst(
              pos.x,
              TILE_SURFACE_Y + 0.1,
              pos.z,
              0x34d399,
              10
            );
          }
        } else {
          const assetName = HEX_ASSETS[target.structureIndex]?.name ?? '';
          if (assetName) {
            this.applyLivingVisualsToPlacedTile(key, target, assetName, entry, false);
          }
        }
      }
    }

    // Load any uncached .glb assets required by this world
    const uncachedNames = Array.from(uniqueNames).filter(
      (name) => !this.modelCache.has(name)
    );
    if (uncachedNames.length > 0) {
      let loadedCount = 0;
      const totalCount = uncachedNames.length;
      await Promise.all(
        uncachedNames.map(async (name) => {
          try {
            await this.loadModel(name);
          } finally {
            loadedCount++;
            this.callbacks.onLoadProgress(loadedCount, totalCount);
          }
        })
      );
    }

    if (this.disposed) return;

    // Rebuild batched terrain InstancedMeshes (~10-20 draw calls for 1,000+ hexes!) + seasonal detail layers
    this.rebuildTerrainInstances(terrainBuckets);
    this.lastSeasonalDetailsSig = '';
    this.rebuildSeasonalDetailLayers();

    // Spawn burst feedback on newly conquered natural terrain tiles
    for (const key of conquestSet) {
      if (individualKeys.has(key)) continue;
      const tile = nextState.hexes[key];
      if (!tile) continue;
      const pos = axialToWorld(tile.q, tile.r);
      this.spawnConquestWave(pos.x, pos.z);
      this.spawnParticleBurst(pos.x, TILE_SURFACE_Y + 0.08, pos.z, 0xfbbf24, 12);
    }

    // Add missing individual building meshes
    for (const [key, tile, owner, isUnder] of individualTiles) {
      const liveTile = this.currentWorldState.hexes[key];
      if (!liveTile || liveTile.structureIndex !== tile.structureIndex) continue;
      if (this.placedMeshes.has(key)) continue;

      const asset = HEX_ASSETS[tile.structureIndex];
      if (!asset) continue;
      const level = getBuildingLevel(tile);
      const effectiveModelName =
        asset.name === 'building-townhall' && level >= 3 && this.modelCache.has('unit-mansion')
          ? 'unit-mansion'
          : asset.name;
      const template = this.modelCache.get(effectiveModelName);
      if (!template) continue;

      const pos = axialToWorld(tile.q, tile.r);
      const group = new THREE.Group();
      group.position.set(pos.x, 0, pos.z);
      group.scale.setScalar(HEX_WORLD_SCALE);

      let buildingGroup: THREE.Group = group;
      let baseTerrainAsset: string | undefined;

      if (asset.name === 'building-townhall') {
        const comp = resolveTownhallTerrainComposition(tile, HEX_ASSETS);
        baseTerrainAsset = comp.baseAssetName;

        // 1. World-aligned base terrain tile (grass/dirt/hill) + natural beveled terrain terrace
        const terrainSubGroup = new THREE.Group();
        terrainSubGroup.rotation.y = THREE.MathUtils.degToRad(DEFAULT_ROTATION_DEG);

        const baseTemplate = this.modelCache.get(comp.baseAssetName);
        if (baseTemplate) {
          const baseClone = baseTemplate.clone(true);
          this.applyOwnerMaterials(baseClone, owner, false);
          if (comp.isHill) {
            baseClone.traverse((obj) => {
              const m = obj as THREE.Mesh;
              if (m.isMesh && m.geometry) {
                const clonedGeo = m.geometry.clone();
                const posAttr = clonedGeo.getAttribute('position');
                if (posAttr) {
                  for (let vi = 0; vi < posAttr.count; vi++) {
                    const vy = posAttr.getY(vi);
                    if (vy > comp.plateauClampYLocal) {
                      posAttr.setY(vi, comp.plateauClampYLocal);
                    }
                  }
                  posAttr.needsUpdate = true;
                  clonedGeo.computeVertexNormals();
                }
                m.geometry = clonedGeo;
                m.userData.ownedGeo = true;
              }
            });
          }
          terrainSubGroup.add(baseClone);
        }

        // Beveled hexagonal terrain terrace (embedded cleanly into base tile, topped with flat courtyard)
        const terraceH = Math.max(0.05, comp.terraceTopYLocal - comp.terraceBottomYLocal);
        const slopeGeo = new THREE.CylinderGeometry(
          comp.terraceRadiusTopLocal,
          comp.terraceRadiusBottomLocal,
          terraceH,
          6
        );
        const slopeMat = new THREE.MeshStandardMaterial({
          color: comp.terraceSideColorHex,
          roughness: 0.88,
          metalness: 0.02,
          flatShading: true,
        });
        const slopeMesh = new THREE.Mesh(slopeGeo, slopeMat);
        slopeMesh.position.y = comp.terraceBottomYLocal + terraceH * 0.5;
        slopeMesh.castShadow = this.quality.shadowsEnabled;
        slopeMesh.receiveShadow = this.quality.shadowsEnabled;
        slopeMesh.userData.ownedGeo = true;
        slopeMesh.userData.ownedMat = true;
        terrainSubGroup.add(slopeMesh);

        const capGeo = new THREE.CylinderGeometry(
          comp.terraceRadiusTopLocal * 0.992,
          comp.terraceRadiusTopLocal,
          0.016,
          6
        );
        const capMat = new THREE.MeshStandardMaterial({
          color: comp.terraceTopColorHex,
          roughness: 0.84,
          metalness: 0.02,
          flatShading: true,
        });
        const capMesh = new THREE.Mesh(capGeo, capMat);
        capMesh.position.y = comp.terraceTopYLocal - 0.005;
        capMesh.receiveShadow = this.quality.shadowsEnabled;
        capMesh.userData.ownedGeo = true;
        capMesh.userData.ownedMat = true;
        terrainSubGroup.add(capMesh);

        const courtyardGeo = new THREE.CylinderGeometry(
          comp.terraceRadiusTopLocal * 0.82,
          comp.terraceRadiusTopLocal * 0.86,
          0.012,
          6
        );
        const courtyardMat = new THREE.MeshStandardMaterial({
          color: comp.terraceRimColorHex,
          roughness: 0.78,
          metalness: 0.04,
          flatShading: true,
        });
        const courtyardMesh = new THREE.Mesh(courtyardGeo, courtyardMat);
        courtyardMesh.position.y = comp.terraceTopYLocal - 0.001;
        courtyardMesh.receiveShadow = this.quality.shadowsEnabled;
        courtyardMesh.userData.ownedGeo = true;
        courtyardMesh.userData.ownedMat = true;
        terrainSubGroup.add(courtyardMesh);

        group.add(terrainSubGroup);

        // 2. Elevated building container sitting flush atop terraceTopYLocal
        buildingGroup = new THREE.Group();
        buildingGroup.position.set(0, comp.terraceTopYLocal, 0);
        buildingGroup.rotation.y = THREE.MathUtils.degToRad(tile.orientation);
        group.add(buildingGroup);
      } else {
        group.rotation.y = THREE.MathUtils.degToRad(tile.orientation);
      }

      const cv = this.livingWorld.getConstructionVisualState(key);
      const stageIdx: 0 | 1 | 2 | undefined =
        isUnder && cv && cv.kind === 'build' && cv.stageIndex !== 3
          ? cv.stageIndex
          : isUnder
            ? 0
            : undefined;
      const clone = template.clone(true);
      this.applyOwnerMaterials(clone, owner, isUnder, stageIdx);
      buildingGroup.add(clone);

      const tileModules = this.getTileModulesList(tile);
      const upgradeGroup = this.buildUpgradeAttachmentGroup(
        asset.name,
        level,
        isUnder,
        tileModules,
        owner
      );
      if (upgradeGroup) {
        buildingGroup.add(upgradeGroup);
      }

      this.hexesGroup.add(group);

      const placedEntry = {
        group,
        buildingGroup,
        upgradeGroup,
        constructionGroup: null as THREE.Group | null,
        mechanismGroup: null as THREE.Group | null,
        constructionSig: '',
        structureIndex: tile.structureIndex,
        orientation: tile.orientation,
        owner,
        underConstruction: isUnder,
        level,
        modulesSig: this.getModulesSig(tile),
        baseTerrainAsset,
      };
      this.applyLivingVisualsToPlacedTile(key, tile, asset.name, placedEntry, true);
      this.placedMeshes.set(key, placedEntry);

      const burstY = getTileSurfaceYWorld(tile);
      if (conquestSet.has(key)) {
        group.scale.set(
          1.12 * HEX_WORLD_SCALE,
          0.55 * HEX_WORLD_SCALE,
          1.12 * HEX_WORLD_SCALE
        );
        this.popAnims.push({ mesh: group, progress: 0 });
        this.spawnConquestWave(pos.x, pos.z);
        this.spawnParticleBurst(pos.x, burstY + 0.08, pos.z, 0xfbbf24, 12);
      } else if (animSet.has(key)) {
        group.scale.set(
          1.12 * HEX_WORLD_SCALE,
          0.55 * HEX_WORLD_SCALE,
          1.12 * HEX_WORLD_SCALE
        );
        this.popAnims.push({ mesh: group, progress: 0 });
        this.spawnParticleBurst(pos.x, burstY + 0.04, pos.z, 0xfef3c7, 10);
      }
    }

    // Re-run bridge auto-orientation sync cleanly once new bridge meshes are placed
    if (this.lastRoadsRenderParams) {
      this.lastRoadCitySignature = '';
      this.syncRoadsAndCities(this.lastRoadsRenderParams);
    }

    if (this.currentExploration) {
      this.lastExplorationSignature = this.computeExplorationSignature(
        this.currentExploration,
        this.currentWorldState
      );
      this.rebuildExplorationOverlays(this.currentWorldState);
    }
    this.rebuildLivingBuildingAnchors(this.currentWorldState, underSet);
    this.wakeRenderLoop();
  }

  private refreshPrioritizedLivingAnchors(force = false) {
    const focusX = this.gameState === 'title' ? this.getHomeWorldPos().x : this.camTarget.x;
    const focusZ = this.gameState === 'title' ? this.getHomeWorldPos().z : this.camTarget.z;
    if (
      !force &&
      Number.isFinite(this.lastAnchorRefreshCamX) &&
      Math.hypot(focusX - this.lastAnchorRefreshCamX, focusZ - this.lastAnchorRefreshCamZ) < 1.2
    ) {
      return;
    }
    this.lastAnchorRefreshCamX = focusX;
    this.lastAnchorRefreshCamZ = focusZ;

    // Camera view forward direction projected onto XZ plane
    const forwardX = -Math.sin(this.camYaw);
    const forwardZ = -Math.cos(this.camYaw);

    selectPrioritizedAnchors(
      this.allSmokeAnchors,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.envBudget.maxSmoke,
      this.smokeAnchors
    );
    selectPrioritizedAnchors(
      this.allForgeAnchors,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.forgeCapacity,
      this.forgeAnchors
    );
    selectPrioritizedAnchors(
      this.allBannerAnchors,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.bannerCapacity,
      this.bannerAnchors
    );
    selectPrioritizedAnchors(
      this.allWaterRippleAnchors,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.waterRippleCount,
      this.activeWaterRippleAnchors
    );
  }

  private rebuildLightPools() {
    const combined = [
      ...this.cityLampPoolAnchors,
      ...this.buildingLightPoolAnchors,
      ...this.roadLampPoolAnchors,
    ];
    const count = Math.min(this.lightPoolCapacity, combined.length);
    for (let i = 0; i < count; i++) {
      const p = combined[i]!;
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(p.radius, 1, p.radius);
      _dummy.updateMatrix();
      this.lightPoolsMesh.setMatrixAt(i, _dummy.matrix);
      this.lightPoolsMesh.setColorAt(i, _colorTmp.setHex(p.colorHex));
    }
    this.lightPoolsMesh.count = count;
    this.lightPoolsMesh.instanceMatrix.needsUpdate = true;
    if (this.lightPoolsMesh.instanceColor) {
      this.lightPoolsMesh.instanceColor.needsUpdate = true;
    }
    const poolOpacity = Math.max(0, (this.curNightGlow - 0.14) * 0.62);
    this.lightPoolsMesh.visible = poolOpacity > 0.015 && count > 0;
  }

  private rebuildLivingBuildingAnchors(
    worldState: HexWorldState,
    underSet: Set<string>
  ) {
    this.allSmokeAnchors = [];
    this.allForgeAnchors = [];
    this.allBannerAnchors = [];
    this.buildingLightPoolAnchors = [];

    const smokeAssets = new Set([
      'building-house',
      'building-village',
      'building-townhall',
      'unit-mansion',
      'building-castle',
      'building-smelter',
      'building-mill',
    ]);
    const forgeAssets = new Set(['building-smelter', 'building-mine']);
    const lanternAssets = new Set([
      'building-house',
      'building-village',
      'building-townhall',
      'unit-mansion',
      'building-castle',
      'building-market',
      'building-wizard-tower',
      'building-port',
      'building-tower',
    ]);
    const bannerAssets = new Set([
      'building-castle',
      'building-townhall',
      'building-tower',
      'building-archery',
      'unit-wall-tower',
      'building-port',
    ]);

    for (const [key, tile] of Object.entries(worldState.hexes)) {
      if (underSet.has(key)) continue;
      const assetName = HEX_ASSETS[tile.structureIndex]?.name ?? '';
      if (!assetName) continue;
      const pos = axialToWorld(tile.q, tile.r);
      const surfaceY = getTileSurfaceYWorld(tile);
      const rotRad = THREE.MathUtils.degToRad(tile.orientation);
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const phase = ((tile.q * 1.73 + tile.r * 2.11) % 6.28 + 6.28) % 6.28;

      const opStatus = this.buildingOperationsByKey[key]?.status;
      const isIdleProductive = opStatus === 'idle';

      if (smokeAssets.has(assetName) && !isIdleProductive) {
        const yOff =
          assetName === 'building-castle'
            ? 0.62
            : assetName === 'building-smelter'
              ? 0.48
              : 0.38;
        const ox = 0.08 * HEX_WORLD_SCALE;
        const oz = -0.06 * HEX_WORLD_SCALE;
        this.allSmokeAnchors.push({
          x: pos.x + ox * cosR + oz * sinR,
          y: surfaceY + yOff * HEX_WORLD_SCALE,
          z: pos.z - ox * sinR + oz * cosR,
          phase,
          isForge: assetName === 'building-smelter',
        });
      }

      if (forgeAssets.has(assetName)) {
        if (!isIdleProductive) {
          const ox = -0.08 * HEX_WORLD_SCALE;
          const oz = 0.1 * HEX_WORLD_SCALE;
          this.allForgeAnchors.push({
            x: pos.x + ox * cosR + oz * sinR,
            y: surfaceY + 0.16 * HEX_WORLD_SCALE,
            z: pos.z - ox * sinR + oz * cosR,
            phase,
            nightOnly: false,
          });
        }
      } else if (lanternAssets.has(assetName)) {
        const yOff =
          assetName === 'building-castle' || assetName === 'building-wizard-tower'
            ? 0.34
            : 0.18;
        const ox = 0.06 * HEX_WORLD_SCALE;
        const oz = 0.14 * HEX_WORLD_SCALE;
        this.allForgeAnchors.push({
          x: pos.x + ox * cosR + oz * sinR,
          y: surfaceY + yOff * HEX_WORLD_SCALE,
          z: pos.z - ox * sinR + oz * cosR,
          phase,
          nightOnly: true,
        });
      }

      if (bannerAssets.has(assetName)) {
        const yOff =
          assetName === 'building-castle'
            ? 0.68
            : assetName === 'building-tower' || assetName === 'unit-wall-tower'
              ? 0.56
              : 0.44;
        const ownerColor =
          tile.owner === 'player'
            ? 0x10b981
            : tile.owner === 'iron_clan'
              ? 0xdc2626
              : tile.owner === 'azure_league'
                ? 0x2563eb
                : 0xf59e0b;
        this.allBannerAnchors.push({
          x: pos.x,
          y: surfaceY + yOff * HEX_WORLD_SCALE,
          z: pos.z,
          phase,
          colorHex: ownerColor,
        });
      }

      if (NIGHT_LANTERN_BUILDING_ASSETS.has(assetName)) {
        const poolColor =
          assetName === 'building-wizard-tower'
            ? 0x67d4ff
            : assetName === 'building-market' ||
                assetName === 'building-port' ||
                assetName === 'building-dock'
              ? 0xffcf5c
              : assetName === 'building-smelter'
                ? 0xff8a3d
                : 0xffb347;
        const poolRadius =
          assetName === 'building-castle' ||
          assetName === 'building-townhall' ||
          assetName === 'building-port' ||
          assetName === 'building-market'
            ? 1.32 * HEX_WORLD_SCALE
            : assetName === 'building-village' ||
                assetName === 'unit-mansion' ||
                assetName === 'building-mill' ||
                assetName === 'building-watermill'
              ? 1.08 * HEX_WORLD_SCALE
              : 0.85 * HEX_WORLD_SCALE;
        this.buildingLightPoolAnchors.push({
          x: pos.x,
          y: surfaceY + 0.012 * HEX_WORLD_SCALE,
          z: pos.z,
          radius: poolRadius,
          colorHex: poolColor,
        });
      }
    }

    this.rebuildLightPools();
    this.refreshPrioritizedLivingAnchors(true);
  }

  private spawnParticleBurst(
    x: number,
    y: number,
    z: number,
    hexColor: number,
    count: number
  ) {
    if (this.reduceEffects) return;
    const cappedCount = Math.min(count, this.particlePoolSize);
    for (let i = 0; i < cappedCount; i++) {
      const idx = this.particleCursor;
      const p = this.particles[idx];
      this.particleCursor = (this.particleCursor + 1) % this.particlePoolSize;
      if (!p.active) this.activeParticleCount++;
      const angle = (Math.PI * 2 * i) / cappedCount + (Math.random() - 0.5) * 0.4;
      const speed = 1.1 + Math.random() * 1.4;
      p.active = true;
      p.age = 0;
      p.life = 0.32 + Math.random() * 0.18;
      p.x = x + Math.cos(angle) * 0.25;
      p.y = y;
      p.z = z + Math.sin(angle) * 0.25;
      p.vx = Math.cos(angle) * speed;
      p.vy = 1.6 + Math.random() * 1.2;
      p.vz = Math.sin(angle) * speed;
      p.scale = 0.7 + Math.random() * 0.6;
      this.particlesMesh.setColorAt(idx, _colorTmp.setHex(hexColor));
    }
    if (this.particlesMesh.instanceColor) {
      this.particlesMesh.instanceColor.needsUpdate = true;
    }
  }

  private handleResize() {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 0.8 ? 36 : 32;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.wakeRenderLoop();
  }

  private isCameraSettling(): boolean {
    return (
      Math.abs(this.camTarget.x - this.camTargetGoal.x) > 0.003 ||
      Math.abs(this.camTarget.z - this.camTargetGoal.z) > 0.003 ||
      Math.abs(this.camYaw - this.camYawGoal) > 0.002 ||
      Math.abs(this.camDistance - this.camDistanceGoal) > 0.008
    );
  }

  private updateCameraTransform(dt: number) {
    const aspect =
      Math.max(this.container.clientWidth, 1) /
      Math.max(this.container.clientHeight, 1);

    if (this.gameState === 'title') {
      this.titleOrbitAngle += dt * 0.16;
      const isPortrait = aspect < 0.85;
      const dist = isPortrait ? 25.0 : 18.5;
      const pitch = isPortrait ? 0.62 : 0.56;
      const horiz = Math.cos(pitch) * dist;
      const y = Math.sin(pitch) * dist;
      const home = this.getHomeWorldPos();
      const focusX = home.x + (isPortrait ? 0 : -1.68);
      const focusZ = home.z + (isPortrait ? 1.18 : -0.37);
      this.camera.position.set(
        focusX + Math.sin(this.titleOrbitAngle) * horiz,
        y,
        focusZ + Math.cos(this.titleOrbitAngle) * horiz
      );
      this.camera.lookAt(focusX, 0.45, focusZ);
      this.updateSunDirection();
      return;
    }

    // Gameplay WASD / Arrow camera pan relative to camera yaw
    if (this.gameState === 'playing') {
      const moveX =
        (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
        (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);
      const moveZ =
        (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0) -
        (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0);

      if (moveX !== 0 || moveZ !== 0) {
        _moveVec.set(moveX, 0, moveZ).normalize();
        const cosY = Math.cos(this.camYaw);
        const sinY = Math.sin(this.camYaw);
        const worldDx = _moveVec.x * cosY + _moveVec.z * sinY;
        const worldDz = -_moveVec.x * sinY + _moveVec.z * cosY;
        const panSpeed = Math.max(10, this.camDistance * 0.65) * dt;
        this.camTargetGoal.x = THREE.MathUtils.clamp(
          this.camTargetGoal.x + worldDx * panSpeed,
          -CAMERA_PAN_BOUND_X,
          CAMERA_PAN_BOUND_X
        );
        this.camTargetGoal.z = THREE.MathUtils.clamp(
          this.camTargetGoal.z + worldDz * panSpeed,
          -CAMERA_PAN_BOUND_Z,
          CAMERA_PAN_BOUND_Z
        );
      }
    }

    // Tighter damping during active/recent touch gestures so camera never feels slippery
    const touchRecent = performance.now() - this.lastTouchActivityMs < 450;
    const targetDamp = touchRecent ? 18 : 10;
    const rotDamp = touchRecent ? 16 : 9;

    this.camTarget.x = THREE.MathUtils.damp(
      this.camTarget.x,
      this.camTargetGoal.x,
      targetDamp,
      dt
    );
    this.camTarget.z = THREE.MathUtils.damp(
      this.camTarget.z,
      this.camTargetGoal.z,
      targetDamp,
      dt
    );
    this.camYaw = THREE.MathUtils.damp(this.camYaw, this.camYawGoal, rotDamp, dt);
    this.camDistance = THREE.MathUtils.damp(
      this.camDistance,
      this.camDistanceGoal,
      rotDamp,
      dt
    );

    const horiz = Math.cos(this.camPitch) * this.camDistance;
    const height = Math.sin(this.camPitch) * this.camDistance;

    this.camera.position.set(
      this.camTarget.x + Math.sin(this.camYaw) * horiz,
      height,
      this.camTarget.z + Math.cos(this.camYaw) * horiz
    );
    this.camera.lookAt(this.camTarget.x, 0.22, this.camTarget.z);
    this.updateSunDirection();
  }

  private updateEffects(dt: number, atmosDt: number = dt, envDt: number = dt) {
    this.updateAtmosphereStep(atmosDt);

    const weatherId = this.currentWeather;
    const seasonId = this.currentSeason;
    const nightFactor = this.currentAtmosTarget.cityNightGlow;
    const isNightish = nightFactor >= 0.35;
    const flags = resolveEnvAnimationFlags({
      reduceAnimations: this.reduceAnimations,
      reduceEffects: this.reduceEffects,
    });

    const wind = computeWindState(this.elapsedSec, seasonId, weatherId);
    if (
      flags.animateFoliage ||
      flags.animateBanners ||
      flags.animateWeatherMotion ||
      flags.animateBuildingMechanisms ||
      flags.animateLivingAgents
    ) {
      this.elapsedSec += envDt * wind.speed;
    }
    if (flags.animateWater) {
      this.waterElapsedSec += envDt * (0.85 + 0.25 * wind.speed);
    }

    // 1. Coherent GPU Foliage, Flower, Crop & Water uniforms
    TERRAIN_WIND_UNIFORMS.uWindTime.value = this.elapsedSec;
    TERRAIN_WIND_UNIFORMS.uWaterTime.value = this.waterElapsedSec;
    TERRAIN_WIND_UNIFORMS.uWindDir.value.set(wind.dirX, wind.dirZ);
    TERRAIN_WIND_UNIFORMS.uWindAmp.value = flags.animateFoliage ? wind.amplitude : 0;
    TERRAIN_WIND_UNIFORMS.uWindGust.value = flags.animateFoliage ? wind.gust : 0;
    TERRAIN_WIND_UNIFORMS.uWeatherStorm.value = wind.stormFactor;

    // 2. Backdrop ocean drift & directional swell heave
    if (flags.animateWater) {
      this.waterTexture.offset.x = (this.waterElapsedSec * 0.022 * wind.dirX) % 1;
      this.waterTexture.offset.y = (this.waterElapsedSec * 0.022 * wind.dirZ) % 1;
      this.waterMesh.position.y =
        -0.025 * HEX_WORLD_SCALE + Math.sin(this.waterElapsedSec * 1.15) * 0.014;
    }

    // Refresh camera-prioritized anchors only when camera focus moved noticeably
    this.refreshPrioritizedLivingAnchors(false);

    const cx = this.gameState === 'title' ? this.getHomeWorldPos().x : this.camTarget.x;
    const cz = this.gameState === 'title' ? this.getHomeWorldPos().z : this.camTarget.z;
    const isRainOrStorm = weatherId === 'rain' || weatherId === 'storm';
    const isWinter = seasonId === 'winter' || weatherId === 'frost';

    // 3a. Dedicated directional wind-tilted rain streaks (rain & storm)
    if (!flags.showWeatherParticles || !isRainOrStorm) {
      if (this.rainMesh.visible) this.rainMesh.visible = false;
    } else {
      if (!this.rainMesh.visible) this.rainMesh.visible = true;
      const rainSpeed = weatherId === 'storm' ? 6.4 : 4.6;
      const slant = weatherId === 'storm' ? 0.55 : 0.3;
      _windVecTmp.set(-wind.dirX * slant, 1.0, -wind.dirZ * slant).normalize();
      _quat.setFromUnitVectors(_yAxis, _windVecTmp);
      const activeCount =
        weatherId === 'storm'
          ? this.rainStreakCount
          : Math.max(8, Math.round(this.rainStreakCount * 0.68));
      const rainTime = flags.animateWeatherMotion ? this.elapsedSec : 0.35;

      for (let i = 0; i < this.rainStreakCount; i++) {
        if (i >= activeCount) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.rainMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const drop = this.rainDrops[i]!;
        const cycle = (rainTime * rainSpeed * drop.speedMult * 0.28 + drop.phase) % 1;
        const dropY = 3.8 * (1 - cycle) + 0.05;
        const driftAlong = (cycle - 0.5) * slant * 3.8;
        const wx = cx + drop.ox + wind.dirX * driftAlong;
        const wz = cz + drop.oz + wind.dirZ * driftAlong;
        _dummy.position.set(wx, dropY, wz);
        _dummy.quaternion.copy(_quat);
        _dummy.scale.set(1, drop.len * (weatherId === 'storm' ? 1.25 : 1.0), 1);
        _dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    }

    // 3b. Expanding rain-impact ripples on water & river surfaces
    if (!flags.showWaterRainRipples || !isRainOrStorm) {
      if (this.rainRipplesMesh.visible) this.rainRipplesMesh.visible = false;
    } else {
      if (!this.rainRipplesMesh.visible) this.rainRipplesMesh.visible = true;
      const rippleRate = weatherId === 'storm' ? 1.85 : 1.35;
      const anchors = this.activeWaterRippleAnchors;
      for (let i = 0; i < this.waterRippleCount; i++) {
        let rx: number;
        let ry: number;
        let rz: number;
        let rPhase: number;
        if (i < anchors.length) {
          const a = anchors[i]!;
          rPhase = a.phase + i * 0.27;
          const jitterAngle = i * 2.39996;
          const jitterRad = 0.18 + ((i * 0.13) % 0.42);
          rx = a.x + Math.cos(jitterAngle) * jitterRad;
          ry = a.y;
          rz = a.z + Math.sin(jitterAngle) * jitterRad;
        } else {
          // Outer ocean fallback ripples when zoomed near coast
          rPhase = (i * 0.31) % 1;
          rx = cx + Math.sin(i * 7.3) * 10;
          ry = 0.03;
          rz = cz + Math.cos(i * 5.9) * 10;
        }
        const cycle = (this.waterElapsedSec * rippleRate + rPhase) % 1;
        const radius = 0.25 + cycle * 1.45;
        const thicknessScale = Math.sin(cycle * Math.PI);
        _dummy.position.set(rx, ry, rz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(radius, 1, radius * Math.max(0.05, thicknessScale));
        _dummy.updateMatrix();
        this.rainRipplesMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.rainRipplesMesh.instanceMatrix.needsUpdate = true;
    }

    // 3c. Seasonal ambient motes (snow, autumn leaves, fireflies, spring/summer pollen, storm spray)
    if (!flags.showWeatherParticles) {
      if (this.ambientMotesMesh.visible) this.ambientMotesMesh.visible = false;
    } else {
      if (!this.ambientMotesMesh.visible) this.ambientMotesMesh.visible = true;
      if (isWinter) {
        this.ambientMotesMat.color.setHex(0xf8fafc);
        this.ambientMotesMat.opacity = 0.76;
      } else if (isRainOrStorm) {
        this.ambientMotesMat.color.setHex(0xdbeafe);
        this.ambientMotesMat.opacity = weatherId === 'storm' ? 0.36 : 0.18;
      } else if (isNightish) {
        this.ambientMotesMat.color.setHex(0xfde047); // Warm night fireflies
        this.ambientMotesMat.opacity = 0.72;
      } else if (seasonId === 'autumn') {
        this.ambientMotesMat.color.setHex(0xea580c); // Drifting autumn leaves riding wind
        this.ambientMotesMat.opacity = 0.7;
      } else if (seasonId === 'spring') {
        this.ambientMotesMat.color.setHex(0xfbcfe8); // Spring blossom petals
        this.ambientMotesMat.opacity = 0.62;
      } else {
        this.ambientMotesMat.color.setHex(0xfef3c7); // Warm summer pollen motes
        this.ambientMotesMat.opacity = 0.52;
      }

      const moteTime = flags.animateWeatherMotion ? this.elapsedSec : 0.4;
      const activeMotes =
        isRainOrStorm && weatherId !== 'storm'
          ? Math.max(4, Math.floor(this.ambientMoteCount * 0.35))
          : this.ambientMoteCount;

      for (let i = 0; i < this.ambientMoteCount; i++) {
        if (i >= activeMotes) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.ambientMotesMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const m = this.ambientMotes[i]!;
        if (isWinter) {
          const snowY = 3.3 - ((moteTime * 0.62 + m.phase) % 3.15);
          const travel = (moteTime * 1.35 * m.speed + m.phase * 4.0) % 22;
          const wrapX = ((m.ox + wind.dirX * travel + 11) % 22 + 22) % 22 - 11;
          const wrapZ = ((m.oz + wind.dirZ * travel + 11) % 22 + 22) % 22 - 11;
          const swirlX = Math.sin(moteTime * 1.1 + m.phase) * 0.55;
          const swirlZ = Math.cos(moteTime * 0.9 + m.phase) * 0.55;
          _dummy.position.set(cx + wrapX + swirlX, Math.max(0.14, snowY), cz + wrapZ + swirlZ);
          _dummy.rotation.set(moteTime * 0.9, moteTime * 0.7, 0);
          _dummy.scale.setScalar(m.scale * 0.85);
        } else if (seasonId === 'autumn' && !isNightish && !isRainOrStorm) {
          const leafFall = 3.0 - ((moteTime * 0.48 + m.phase) % 2.8);
          const travel = moteTime * (1.55 * m.speed) + m.phase * 3.0;
          const wrapX = ((m.ox + wind.dirX * travel + 12) % 24 + 24) % 24 - 12;
          const wrapZ = ((m.oz + wind.dirZ * travel + 12) % 24 + 24) % 24 - 12;
          const flutter = Math.sin(moteTime * 2.3 + m.phase) * 0.6;
          _dummy.position.set(
            cx + wrapX - wind.dirZ * flutter,
            Math.max(0.18, leafFall),
            cz + wrapZ + wind.dirX * flutter
          );
          _dummy.rotation.set(moteTime * 1.6, moteTime * 2.1 + m.phase, moteTime * 0.9);
          _dummy.scale.set(m.scale * 1.05, m.scale * 0.42, m.scale * 0.85);
        } else if (isNightish && !isRainOrStorm) {
          const bobX = m.ox + Math.sin(moteTime * 0.55 + m.phase) * 1.8;
          const bobZ = m.oz + Math.cos(moteTime * 0.48 + m.phase * 1.3) * 1.8;
          const bobY = 0.55 + (m.oy % 1.4) + Math.sin(moteTime * 1.6 + m.phase) * 0.28;
          const pulse = flags.animateWeatherMotion
            ? 0.45 + 0.55 * Math.max(0, Math.sin(moteTime * 3.2 + m.phase))
            : 0.85;
          _dummy.position.set(cx + bobX, bobY, cz + bobZ);
          _dummy.rotation.set(0, moteTime, 0);
          _dummy.scale.setScalar(m.scale * 0.68 * pulse);
        } else {
          // Spring petals / summer pollen / light storm spray riding coherent wind
          const travel = moteTime * (1.25 * m.speed) + m.phase * 2.5;
          const wrapX = ((m.ox + wind.dirX * travel + 12) % 24 + 24) % 24 - 12;
          const wrapZ = ((m.oz + wind.dirZ * travel + 12) % 24 + 24) % 24 - 12;
          const bobY = m.oy + Math.sin(moteTime * 1.4 + m.phase) * 0.35;
          _dummy.position.set(cx + wrapX, bobY, cz + wrapZ);
          _dummy.rotation.set(moteTime * 1.0, moteTime * 1.3 + m.phase, 0);
          _dummy.scale.set(m.scale * 0.72, m.scale * 0.48, m.scale * 0.72);
        }
        _dummy.updateMatrix();
        this.ambientMotesMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.ambientMotesMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Living buildings: Camera-prioritized chimney smoke wisps drifting with wind
    if (!flags.showSmoke || this.smokeAnchors.length === 0) {
      if (this.smokeMesh.visible) this.smokeMesh.visible = false;
    } else {
      if (!this.smokeMesh.visible) this.smokeMesh.visible = true;
      let anySmokeColor = false;
      for (let i = 0; i < this.smokeCapacity; i++) {
        const anchorIdx = i >> 1;
        const puffIdx = i & 1;
        if (anchorIdx >= this.smokeAnchors.length) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.smokeMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const anc = this.smokeAnchors[anchorIdx]!;
        const rate = anc.isForge ? 0.46 : 0.32;
        const cycle = (this.elapsedSec * rate + anc.phase + puffIdx * 0.5) % 1;
        const riseY = anc.y + cycle * 0.68 * HEX_WORLD_SCALE;
        const driftDist = cycle * (0.24 + 0.14 * wind.gust) * HEX_WORLD_SCALE;
        const swirl = Math.sin(cycle * 5.0 + anc.phase + puffIdx) * 0.055 * HEX_WORLD_SCALE;
        const driftX = anc.x + wind.dirX * driftDist - wind.dirZ * swirl;
        const driftZ = anc.z + wind.dirZ * driftDist + wind.dirX * swirl;
        const sizeCurve = Math.sin(cycle * Math.PI) * (0.65 + cycle * 0.65);
        const s = sizeCurve * (anc.isForge ? 1.15 : 0.88);
        _dummy.position.set(driftX, riseY, driftZ);
        _dummy.rotation.set(cycle * 2.2, anc.phase + cycle, 0);
        _dummy.scale.setScalar(Math.max(0.001, s));
        _dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, _dummy.matrix);
        this.smokeMesh.setColorAt(
          i,
          _colorTmp.setHex(anc.isForge ? 0x94a3b8 : 0xe2e8f0)
        );
        anySmokeColor = true;
      }
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (anySmokeColor && this.smokeMesh.instanceColor) {
        this.smokeMesh.instanceColor.needsUpdate = true;
      }
    }

    // 5. Living buildings: Camera-prioritized forge embers & warm dusk/night lanterns
    if (!flags.showLightOrbs || this.forgeAnchors.length === 0) {
      if (this.forgeLightsMesh.visible) this.forgeLightsMesh.visible = false;
    } else {
      if (!this.forgeLightsMesh.visible) this.forgeLightsMesh.visible = true;
      let anyColorUpdated = false;
      for (let i = 0; i < this.forgeCapacity; i++) {
        if (i >= this.forgeAnchors.length) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.forgeLightsMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const anc = this.forgeAnchors[i]!;
        if (anc.nightOnly && !isNightish) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.forgeLightsMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const flicker = flags.animateLightFlicker
          ? 0.8 + 0.26 * Math.sin(this.elapsedSec * (anc.nightOnly ? 2.4 : 6.0) + anc.phase)
          : 1.0;
        const nightScale = anc.nightOnly ? 0.65 + nightFactor * 0.45 : 1.15;
        _dummy.position.set(anc.x, anc.y, anc.z);
        _dummy.rotation.set(0, anc.phase, 0);
        _dummy.scale.setScalar(flicker * nightScale);
        _dummy.updateMatrix();
        this.forgeLightsMesh.setMatrixAt(i, _dummy.matrix);
        this.forgeLightsMesh.setColorAt(
          i,
          _colorTmp.setHex(anc.nightOnly ? 0xfde68a : 0xf97316)
        );
        anyColorUpdated = true;
      }
      this.forgeLightsMesh.instanceMatrix.needsUpdate = true;
      if (anyColorUpdated && this.forgeLightsMesh.instanceColor) {
        this.forgeLightsMesh.instanceColor.needsUpdate = true;
      }
    }

    // 6. Living buildings & city plazas: Coherent wind-aligned banners & pennants
    if (this.bannerAnchors.length === 0) {
      if (this.bannersMesh.visible) this.bannersMesh.visible = false;
    } else {
      if (!this.bannersMesh.visible) this.bannersMesh.visible = true;
      const windYawBase = Math.atan2(-wind.dirZ, wind.dirX);
      for (let i = 0; i < this.bannerCapacity; i++) {
        if (i >= this.bannerAnchors.length) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.setScalar(0);
          _dummy.updateMatrix();
          this.bannersMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const anc = this.bannerAnchors[i]!;
        const waveYaw = flags.animateBanners
          ? windYawBase + Math.sin(this.elapsedSec * 3.6 + anc.phase) * (0.24 * wind.gust)
          : windYawBase;
        const waveRoll = flags.animateBanners
          ? Math.cos(this.elapsedSec * 2.8 + anc.phase) * (0.1 * wind.gust)
          : 0;
        _dummy.position.set(anc.x, anc.y, anc.z);
        _dummy.rotation.set(waveRoll, waveYaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.bannersMesh.setMatrixAt(i, _dummy.matrix);
        this.bannersMesh.setColorAt(i, _colorTmp.setHex(anc.colorHex));
      }
      this.bannersMesh.instanceMatrix.needsUpdate = true;
      if (this.bannersMesh.instanceColor) {
        this.bannersMesh.instanceColor.needsUpdate = true;
      }
    }

    for (let i = 0; i < this.cityPennants.length; i++) {
      const cp = this.cityPennants[i]!;
      if (flags.animateBanners) {
        const lean = 0.14 * wind.gust + Math.sin(this.elapsedSec * 3.2 + cp.phase) * 0.08 * wind.gust;
        cp.mesh.rotation.set(wind.dirZ * lean, 0, -wind.dirX * lean);
      } else {
        cp.mesh.rotation.set(0, 0, 0);
      }
    }

    // Gentle preview float & frontier pulse
    if (this.selectorGroup.visible && this.selectorPreviewGroup.visible) {
      this.selectorPreviewGroup.position.y = this.reduceAnimations
        ? TILE_SURFACE_Y + 0.04
        : TILE_SURFACE_Y + 0.04 + Math.sin(this.elapsedSec * 4) * 0.035;
    }

    this.expandingOverlayMat.opacity = this.reduceAnimations
      ? 0.62
      : 0.56 + Math.sin(this.elapsedSec * 4.2) * 0.24;

    if (this.toolMode === 'expand') {
      this.frontierOverlayMat.opacity = this.reduceAnimations
        ? 0.4
        : 0.36 + Math.sin(this.elapsedSec * 2.6) * 0.12;
      this.influenceOverlayMat.opacity = 0.24;
    } else {
      this.frontierOverlayMat.opacity = 0.2;
      this.influenceOverlayMat.opacity = 0.12;
    }

    // 7. Smooth unit glide interpolation (hex-to-hex walking/sailing)
    for (let i = this.unitMoveAnims.length - 1; i >= 0; i--) {
      const anim = this.unitMoveAnims[i]!;
      anim.progress += dt * 2.8;
      if (anim.progress >= 1 || !flags.animateUnitsAndMarkers) {
        anim.group.position.set(anim.toX, anim.baseY, anim.toZ);
        anim.group.userData.isMoving = false;
        this.unitMoveAnims.splice(i, 1);
      } else {
        const t = anim.progress;
        const ease = 1 - Math.pow(1 - t, 3);
        const hop = Math.sin(t * Math.PI) * 0.14 * HEX_WORLD_SCALE;
        anim.group.position.set(
          THREE.MathUtils.lerp(anim.fromX, anim.toX, ease),
          anim.baseY + hop,
          THREE.MathUtils.lerp(anim.fromZ, anim.toZ, ease)
        );
      }
    }

    if (flags.animateUnitsAndMarkers) {
      for (const child of this.rareMarkersGroup.children) {
        const baseY =
          (child.userData.baseY as number | undefined) ?? TILE_SURFACE_Y + 0.24;
        const phase = (child.userData.phase as number | undefined) ?? 0;
        child.position.y = baseY + Math.sin(this.elapsedSec * 2.5 + phase) * 0.04;
        child.rotation.y = this.elapsedSec * 1.1 + phase;
      }

      for (const unitGroup of this.unitsGroup.children) {
        if (unitGroup.userData.isMoving) continue;
        const baseY =
          (unitGroup.userData.baseY as number | undefined) ?? TILE_SURFACE_Y + 0.05;
        const phase = (unitGroup.userData.phase as number | undefined) ?? 0;
        const isShip = unitGroup.userData.unitType === 'warship';
        if (isShip) {
          unitGroup.position.y = baseY + Math.sin(this.waterElapsedSec * 2.1 + phase) * 0.025;
          unitGroup.rotation.z = Math.sin(this.waterElapsedSec * 1.7 + phase) * 0.06;
        } else if (unitGroup.userData.readyBob) {
          unitGroup.position.y = baseY + Math.sin(this.elapsedSec * 3.1 + phase) * 0.026;
          unitGroup.rotation.y = Math.sin(this.elapsedSec * 1.1 + phase) * 0.12;
        } else {
          // Subtle living idle breathing for all stationed/exhausted units
          unitGroup.position.y = baseY + Math.sin(this.elapsedSec * 1.8 + phase) * 0.01;
          unitGroup.rotation.y = Math.sin(this.elapsedSec * 0.7 + phase) * 0.06;
        }
      }
    }

    // 7b. Living World 1.0: Productive mechanisms, pooled workers, urban citizens, carts, harbor boats & work dust
    this.livingWorld.update({
      envDt,
      elapsedSec: this.elapsedSec,
      waterElapsedSec: this.waterElapsedSec,
      wind,
      flags,
      season: seasonId,
      focusX: cx,
      focusZ: cz,
      forwardX: -Math.sin(this.camYaw),
      forwardZ: -Math.cos(this.camYaw),
    });

    // Conquest wave rings
    for (let i = this.conquestWaves.length - 1; i >= 0; i--) {
      const wave = this.conquestWaves[i];
      wave.progress += dt * 2.2;
      if (wave.progress >= 1 || !flags.showBurstEffects) {
        this.scene.remove(wave.mesh);
        wave.material.dispose();
        this.conquestWaves.splice(i, 1);
      } else {
        const t = wave.progress;
        const easeOut = 1 - Math.pow(1 - t, 3);
        wave.mesh.scale.setScalar(0.95 + easeOut * 0.62);
        wave.mesh.position.y = wave.baseY + easeOut * 0.55;
        wave.material.opacity = (1 - t) * 0.92;
      }
    }

    // Pop-in spring animations (preserving HEX_WORLD_SCALE)
    for (let i = this.popAnims.length - 1; i >= 0; i--) {
      const anim = this.popAnims[i];
      anim.progress += dt * 5.8;
      if (anim.progress >= 1 || this.reduceAnimations) {
        anim.mesh.scale.setScalar(HEX_WORLD_SCALE);
        this.popAnims.splice(i, 1);
      } else {
        const t = anim.progress;
        const overshoot = Math.sin(t * Math.PI) * 0.14 * (1 - t);
        const sy = THREE.MathUtils.lerp(0.6, 1.0, Math.min(1, t * 1.4)) + overshoot;
        const sxz = 1 + (1 - sy) * 0.25;
        anim.mesh.scale.set(
          sxz * HEX_WORLD_SCALE,
          sy * HEX_WORLD_SCALE,
          sxz * HEX_WORLD_SCALE
        );
      }
    }

    // Pooled particles (early-out when pool is completely idle)
    if (this.activeParticleCount <= 0) return;

    let anyParticleUpdated = false;
    for (let i = 0; i < this.particlePoolSize; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyParticleUpdated = true;
      p.age += dt;
      if (p.age >= p.life || !flags.showBurstEffects) {
        p.active = false;
        this.activeParticleCount = Math.max(0, this.activeParticleCount - 1);
        _dummy.position.set(0, -10, 0);
        _dummy.scale.setScalar(0);
        _dummy.updateMatrix();
        this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      } else {
        p.vy -= 5.8 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const lifeFrac = 1 - p.age / p.life;
        _dummy.position.set(p.x, Math.max(0.02, p.y), p.z);
        _dummy.rotation.set(p.age * 4, p.age * 3, 0);
        _dummy.scale.setScalar(p.scale * lifeFrac);
        _dummy.updateMatrix();
        this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      }
    }
    if (anyParticleUpdated) {
      this.particlesMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private afterDraw(cb: () => void) {
    const restDelayMs = this.isSceneActive() ? 55 : 85;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync
          ? gl.getSyncParameter(sync, gl.SYNC_STATUS)
          : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, restDelayMs);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, restDelayMs);
    }
  }

  private wakeRenderLoop() {
    if (this.disposed) return;
    this.lastRenderMs = 0;
    this.pendingSoftwareRender = true;
    if (this.isSoftwareGl && this.isIdleSleeping) {
      this.isIdleSleeping = false;
      this.lastFrameMs = performance.now();
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const shouldRun = computeShouldAnimateAtRest({
        isHidden: document.hidden,
        gameState: this.gameState,
        reduceAnimations: this.reduceAnimations,
        reduceEffects: this.reduceEffects,
        isSceneActive: this.isSceneActive(),
      });
      if (this.hasRenderedInitialFrame && !shouldRun && !this.pendingSoftwareRender) {
        this.isIdleSleeping = true;
        return;
      }
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private isSceneActive(): boolean {
    return (
      this.gameState === 'title' ||
      this.atmosDirty ||
      this.activeTouchPointers.size > 0 ||
      this.keysHeld.size > 0 ||
      this.isOrbitDragging ||
      this.popAnims.length > 0 ||
      this.unitMoveAnims.length > 0 ||
      this.conquestWaves.length > 0 ||
      this.activeParticleCount > 0 ||
      this.isCameraSettling()
    );
  }

  private tick = () => {
    if (this.disposed) return;

    if (document.hidden) {
      if (this.isSoftwareGl) {
        this.isIdleSleeping = true;
        return;
      }
      this.scheduleNextFrame();
      return;
    }

    const shouldRun = computeShouldAnimateAtRest({
      isHidden: false,
      gameState: this.gameState,
      reduceAnimations: this.reduceAnimations,
      reduceEffects: this.reduceEffects,
      isSceneActive: this.isSceneActive(),
    });

    if (
      this.isSoftwareGl &&
      this.hasRenderedInitialFrame &&
      !shouldRun &&
      !this.pendingSoftwareRender
    ) {
      this.isIdleSleeping = true;
      return;
    }

    const now = performance.now();

    // Battery-friendly idle frame throttling on real mobile devices (zero impact when interacting or on desktop)
    if (
      !this.isSoftwareGl &&
      this.quality.idleFrameIntervalMs > 0 &&
      !this.isSceneActive() &&
      now - this.lastRenderMs < this.quality.idleFrameIntervalMs
    ) {
      this.scheduleNextFrame();
      return;
    }

    this.pendingSoftwareRender = false;
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    this.lastRenderMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    const camDt = this.isSoftwareGl
      ? Math.min(Math.max(rawDt, 0.001), 0.18)
      : dt;
    const atmosDt = this.isSoftwareGl
      ? Math.min(Math.max(rawDt, 0.001), 0.25)
      : dt;
    const envDt = computeEnvDeltaSec(
      rawDt,
      this.isSoftwareGl,
      this.quality.idleFrameIntervalMs
    );

    this.updateCameraTransform(camDt);
    if (this.gameState !== 'paused') {
      this.updateEffects(dt, atmosDt, envDt);
    }
    this.renderer.render(this.scene, this.camera);
    this.hasRenderedInitialFrame = true;
    this.scheduleNextFrame();
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.unbindEvents();

    // Deduplicate shared geometries/materials before disposal (safe with cloned GLB templates)
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();

    const addMat = (mat: THREE.Material | THREE.Material[] | undefined) => {
      if (!mat) return;
      if (Array.isArray(mat)) mat.forEach((m) => materials.add(m));
      else materials.add(mat);
    };

    const collectResources = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) {
          geometries.add(mesh.geometry);
        }
        addMat(mesh.material as THREE.Material | THREE.Material[] | undefined);
      });
    };

    collectResources(this.scene);
    for (const template of this.modelCache.values()) {
      collectResources(template);
    }
    for (const pair of this.ownerMaterialPairs.values()) {
      addMat(pair.owned);
      addMat(pair.neutral);
      addMat(pair.ironClan);
      addMat(pair.azureLeague);
      addMat(pair.underConstruction);
      pair.constructionStages.forEach(addMat);
    }
    for (const geo of this.upgradeGeoCache.values()) {
      geometries.add(geo);
    }
    for (const sm of this.seasonalTerrainMats.values()) {
      addMat(sm);
    }
    for (const rm of this.roadMaterialByLevel.values()) {
      materials.add(rm);
    }
    materials.add(this.nightLanternGlowMat);
    materials.add(this.windowWarmGlowMat);
    materials.add(this.commerceGoldGlowMat);
    materials.add(this.arcaneBeaconGlowMat);
    materials.add(this.lightPoolsMat);
    materials.add(this.upgradeStoneMat);
    materials.add(this.upgradeTimberMat);
    materials.add(this.upgradeRoofMat);
    materials.add(this.upgradeGoldMat);
    materials.add(this.upgradeDarkMetalMat);
    materials.add(this.upgradeFoliageMat);
    materials.add(this.upgradeCanvasMat);
    materials.add(this.upgradeEmberMat);
    materials.add(this.fertileOverlayMat);

    const textures = new Set<THREE.Texture>();
    const envTex = this.envRenderTarget?.texture;
    const textureKeys = [
      'map',
      'alphaMap',
      'aoMap',
      'bumpMap',
      'displacementMap',
      'emissiveMap',
      'envMap',
      'lightMap',
      'metalnessMap',
      'normalMap',
      'roughnessMap',
      'specularMap',
    ] as const;

    geometries.add(this.conquestRingGeo);
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => {
      const matRec = m as unknown as Record<string, unknown>;
      for (const key of textureKeys) {
        const val = matRec[key];
        if (val instanceof THREE.Texture && val !== envTex && val !== this.waterTexture) {
          textures.add(val);
        }
      }
      m.dispose();
    });
    textures.forEach((t) => t.dispose());

    while (this.terrainInstancesGroup.children.length > 0) {
      const child = this.terrainInstancesGroup.children[0] as THREE.InstancedMesh;
      this.terrainInstancesGroup.remove(child);
      child.geometry?.dispose();
      child.dispose();
    }
    while (this.roadPiecesGroup.children.length > 0) {
      const child = this.roadPiecesGroup.children[0] as THREE.InstancedMesh;
      this.roadPiecesGroup.remove(child);
      child.dispose();
    }
    this.springFlowersMesh.dispose();
    this.farmCropStalksMesh.dispose();
    this.farmCropHeadsMesh.dispose();
    this.winterIceMesh.dispose();
    this.ambientMotesMesh.dispose();
    this.rainMesh.dispose();
    this.rainRipplesMesh.dispose();
    this.smokeMesh.dispose();
    this.forgeLightsMesh.dispose();
    this.bannersMesh.dispose();
    this.roadLanternsMesh.dispose();
    this.lightPoolsMesh.dispose();
    this.lightPoolTexture.dispose();
    this.particlesMesh.dispose();
    this.fogOfWarMesh.dispose();
    this.livingWorld.dispose();
    this.roadLampPoolAnchors = [];
    this.cityLampPoolAnchors = [];
    this.buildingLightPoolAnchors = [];

    this.conquestWaves = [];
    this.unitMoveAnims = [];
    this.unitLastWorldPos.clear();
    this.allSmokeAnchors = [];
    this.smokeAnchors = [];
    this.allForgeAnchors = [];
    this.forgeAnchors = [];
    this.allBannerAnchors = [];
    this.bannerAnchors = [];
    this.allWaterRippleAnchors = [];
    this.activeWaterRippleAnchors = [];
    this.waterTileMetadata.clear();
    this.cityPennants = [];
    this.rainDrops = [];
    this.terrainInstanceEntries = [];
    this.seasonalTerrainMats.clear();
    for (const pair of this.roadPavingTexturesByLevel.values()) {
      pair.map.dispose();
      pair.bumpMap.dispose();
    }
    this.roadPavingTexturesByLevel.clear();
    this.roadMaterialByLevel.clear();
    this.lastRoadsRenderParams = null;
    this.upgradeGeoCache.clear();
    this.ownerMaterialPairs.clear();
    this.terrainSubMeshes.clear();
    this.modelCache.clear();
    this.placedMeshes.clear();
    this.envRenderTarget?.dispose();
    this.waterTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
