import * as THREE from 'three';
import {
  HEX_WORLD_SCALE,
  type HexWorldState,
} from '@/lib/hex-engine';
import type { SeasonId } from '@/lib/calendar-engine';
import type { CityEntity } from '@/lib/city-engine';
import type { RoadMap } from '@/lib/road-engine';
import { HEX_ASSETS } from '@/lib/repo-data';
import {
  selectPrioritizedAnchors,
  type EnvAnimationFlags,
  type EnvQualityBudget,
  type WindState,
} from '@/lib/env-animation-engine';
import {
  buildLivingWorldPlan,
  evaluateHarborBoatPose,
  evaluateRouteAgentPose,
  evaluateWorkerLoopPose,
  resolveLivingLodTier,
  shouldUpdateThrottledEntity,
  type AgentPose,
  type BoatPose,
  type BuildingActivityState,
  type BuildingOperationVisualInput,
  type CartRouteAnchor,
  type ConstructionProgressInput,
  type ConstructionVisualState,
  type HarborBoatAnchor,
  type LivingWorldPlan,
  type UrbanWalkerAnchor,
  type WorkDustAnchor,
  type WorkerLoopAnchor,
} from '@/lib/living-world-engine';

export interface AnimatedBuildingRig {
  tileKey: string;
  assetName: string;
  x: number;
  z: number;
  phase: number;
  /** Real GLB child node `rotate-x` on building-mill / unit-mill */
  windmillSailNode: THREE.Object3D | null;
  /** Real GLB child node `rotate-z` on building-watermill */
  waterwheelNode: THREE.Object3D | null;
  /** Auxiliary Lv.3 mill sail hub or Lv.2 double waterwheel hub or Lv.3 farm vane */
  auxSpinnerNode: THREE.Object3D | null;
  auxSpinnerAxis: 'x' | 'y' | 'z';
  /** Custom Living World procedural mechanisms */
  sawBladeNode: THREE.Object3D | null;
  sawLogNode: THREE.Object3D | null;
  sawWheelNode: THREE.Object3D | null;
  forgeHammerNode: THREE.Object3D | null;
  forgeGlowNode: THREE.Mesh | null;
  mineWheelNode: THREE.Object3D | null;
  mineCartNode: THREE.Object3D | null;
  cranePivotNode: THREE.Object3D | null;
  astrolabeNode: THREE.Object3D | null;
  sheepNodes: THREE.Object3D[];
  harvestSheafNode: THREE.Object3D | null;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _agentPose: AgentPose = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  bobY: 0,
  actionSwing: 0,
  isWorkingPause: false,
};
const _boatPose: BoatPose = {
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  sailScale: 1,
};

/**
 * Creates a shared non-destructive construction-stage material variant.
 * Keeps vertices on or below the hex base slab (`baseYLocal`) untouched so the hex tile
 * stays flush with neighbors, while compressing/raising only the structure vertices above it.
 */
export function createConstructionStageMaterialVariant(
  mat: THREE.Material | THREE.Material[],
  stageIndex: 0 | 1 | 2,
  baseYLocal = 0.205
): THREE.Material | THREE.Material[] {
  const revealRatio = stageIndex === 0 ? 0.22 : stageIndex === 1 ? 0.56 : 0.86;
  const maxRise = stageIndex === 0 ? 0.055 : stageIndex === 1 ? 0.34 : 0.95;
  const tintHex = stageIndex === 0 ? 0xcbb79c : stageIndex === 1 ? 0xe5d3b3 : 0xf4ead7;
  const tint = new THREE.Color(tintHex);
  const extraRoughness = stageIndex === 0 ? 0.24 : stageIndex === 1 ? 0.16 : 0.08;

  const cloneOne = (m: THREE.Material): THREE.Material => {
    const cloned = m.clone();
    if ('color' in cloned && cloned.color instanceof THREE.Color) {
      cloned.color.multiply(tint);
    }
    if (
      'roughness' in cloned &&
      typeof (cloned as THREE.MeshStandardMaterial).roughness === 'number'
    ) {
      (cloned as THREE.MeshStandardMaterial).roughness = Math.min(
        1,
        (cloned as THREE.MeshStandardMaterial).roughness + extraRoughness
      );
    }
    cloned.customProgramCacheKey = () =>
      `hex-construction-stage-${stageIndex}-${baseYLocal.toFixed(3)}`;
    cloned.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        if (transformed.y > ${baseYLocal.toFixed(4)}) {
          float lwAbove = transformed.y - ${baseYLocal.toFixed(4)};
          transformed.y = ${baseYLocal.toFixed(4)} + min(lwAbove * ${revealRatio.toFixed(4)}, ${maxRise.toFixed(4)});
        }\n`
      );
    };
    cloned.needsUpdate = true;
    return cloned;
  };
  return Array.isArray(mat) ? mat.map(cloneOne) : cloneOne(mat);
}

/**
 * Modular, pooled Three.js Living World 1.0 renderer attached to HexSceneController.
 * Handles:
 *  - Progressive 4-stage construction site props (foundation, scaffolding, roof trusses)
 *  - Mechanical building animations (windmills, waterwheels, sawmills, mines, smelters, cranes, sheep)
 *  - Pooled InstancedMesh workers, urban citizens/merchants, road carts, harbor boats, and work effects
 *  - Distance culling, staggered mid-range updates, and strict reduceAnimations / reduceEffects separation
 */
export class LivingWorldLayer {
  private scene: THREE.Scene;
  private budget: EnvQualityBudget;
  private shadowsEnabled: boolean;

  private sharedGeos = new Map<string, THREE.BufferGeometry>();
  private timberMat: THREE.MeshStandardMaterial;
  private darkTimberMat: THREE.MeshStandardMaterial;
  private stonePadMat: THREE.MeshStandardMaterial;
  private earthPadMat: THREE.MeshStandardMaterial;
  private ropeMat: THREE.MeshStandardMaterial;
  private ironMat: THREE.MeshStandardMaterial;
  private woolMat: THREE.MeshStandardMaterial;
  private sheafMat: THREE.MeshStandardMaterial;
  private brassMat: THREE.MeshStandardMaterial;
  private furnaceGlowMat: THREE.MeshStandardMaterial;

  // Pooled InstancedMeshes for all living agents & effects
  private workerBodyMesh: THREE.InstancedMesh;
  private workerHeadMesh: THREE.InstancedMesh;
  private workerToolMesh: THREE.InstancedMesh;

  private citizenBodyMesh: THREE.InstancedMesh;
  private citizenHeadMesh: THREE.InstancedMesh;
  private citizenPackMesh: THREE.InstancedMesh;

  private cartChassisMesh: THREE.InstancedMesh;
  private cartCargoMesh: THREE.InstancedMesh;
  private cartWheelsMesh: THREE.InstancedMesh;

  private boatHullMesh: THREE.InstancedMesh;
  private boatMastMesh: THREE.InstancedMesh;
  private boatSailMesh: THREE.InstancedMesh;

  private workDustMesh: THREE.InstancedMesh;
  private workDustCapacity: number;

  // Active plan & prioritized camera-focused subsets (pre-allocated arrays)
  private plan: LivingWorldPlan = {
    constructionsByKey: new Map(),
    activitiesByKey: new Map(),
    workers: [],
    citizens: [],
    carts: [],
    boats: [],
    workDust: [],
  };

  private activeWorkers: WorkerLoopAnchor[] = [];
  private activeCitizens: UrbanWalkerAnchor[] = [];
  private activeCarts: CartRouteAnchor[] = [];
  private activeBoats: HarborBoatAnchor[] = [];
  private activeWorkDust: WorkDustAnchor[] = [];

  private buildingRigs = new Map<string, AnimatedBuildingRig>();
  private allRigList: AnimatedBuildingRig[] = [];
  private activeRigs: AnimatedBuildingRig[] = [];

  private lastPrioritizeX = Number.NaN;
  private lastPrioritizeZ = Number.NaN;
  private frameCounter = 0;
  private frozenPhaseSec = 1.25;

  constructor(scene: THREE.Scene, budget: EnvQualityBudget, shadowsEnabled: boolean) {
    this.scene = scene;
    this.budget = budget;
    this.shadowsEnabled = shadowsEnabled;

    // Shared earthy diorama materials (varied roughness for crisp PBR lighting)
    this.timberMat = new THREE.MeshStandardMaterial({
      color: 0x9c6b3e,
      roughness: 0.86,
      metalness: 0.02,
      flatShading: true,
    });
    this.darkTimberMat = new THREE.MeshStandardMaterial({
      color: 0x6b4423,
      roughness: 0.88,
      metalness: 0.03,
      flatShading: true,
    });
    this.stonePadMat = new THREE.MeshStandardMaterial({
      color: 0x9b958b,
      roughness: 0.9,
      metalness: 0.03,
      flatShading: true,
    });
    this.earthPadMat = new THREE.MeshStandardMaterial({
      color: 0x8b6f4e,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });
    this.ropeMat = new THREE.MeshStandardMaterial({
      color: 0xd6c39c,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.ironMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.36,
      metalness: 0.62,
      flatShading: true,
    });
    this.woolMat = new THREE.MeshStandardMaterial({
      color: 0xf4f1ea,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });
    this.sheafMat = new THREE.MeshStandardMaterial({
      color: 0xd9a73e,
      roughness: 0.84,
      metalness: 0.02,
      flatShading: true,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: 0xc99c38,
      roughness: 0.32,
      metalness: 0.58,
      flatShading: true,
    });
    this.furnaceGlowMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 1.4,
      roughness: 0.35,
      metalness: 0.05,
    });

    // ---- Pooled Workers (3 shared draw calls) ----
    const workerCap = Math.max(1, budget.maxWorkers);
    const workerBodyGeo = new THREE.CylinderGeometry(
      0.026 * HEX_WORLD_SCALE,
      0.036 * HEX_WORLD_SCALE,
      0.088 * HEX_WORLD_SCALE,
      6
    );
    const workerHeadGeo = new THREE.SphereGeometry(0.026 * HEX_WORLD_SCALE, 6, 5);
    const workerToolGeo = new THREE.BoxGeometry(
      0.017 * HEX_WORLD_SCALE,
      0.058 * HEX_WORLD_SCALE,
      0.017 * HEX_WORLD_SCALE
    );
    const actorBodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.04,
      flatShading: true,
    });
    const actorHeadMat = new THREE.MeshStandardMaterial({
      color: 0xf1d2b6,
      roughness: 0.72,
      metalness: 0.02,
      flatShading: true,
    });
    const actorToolMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.14,
      flatShading: true,
    });

    this.workerBodyMesh = this.createHiddenInstancedMesh(workerBodyGeo, actorBodyMat, workerCap, true);
    this.workerHeadMesh = this.createHiddenInstancedMesh(workerHeadGeo, actorHeadMat, workerCap, false);
    this.workerToolMesh = this.createHiddenInstancedMesh(workerToolGeo, actorToolMat, workerCap, false);

    // ---- Pooled Citizens & Merchants (3 shared draw calls) ----
    const citizenCap = Math.max(1, budget.maxCitizens);
    const citizenBodyGeo = new THREE.ConeGeometry(
      0.034 * HEX_WORLD_SCALE,
      0.092 * HEX_WORLD_SCALE,
      6
    );
    const citizenHeadGeo = new THREE.SphereGeometry(0.024 * HEX_WORLD_SCALE, 6, 5);
    const citizenPackGeo = new THREE.BoxGeometry(
      0.038 * HEX_WORLD_SCALE,
      0.04 * HEX_WORLD_SCALE,
      0.028 * HEX_WORLD_SCALE
    );
    this.citizenBodyMesh = this.createHiddenInstancedMesh(citizenBodyGeo, actorBodyMat, citizenCap, true);
    this.citizenHeadMesh = this.createHiddenInstancedMesh(citizenHeadGeo, actorHeadMat, citizenCap, false);
    this.citizenPackMesh = this.createHiddenInstancedMesh(citizenPackGeo, actorToolMat, citizenCap, false);

    // ---- Pooled Road Carts / Carroças (3 shared draw calls) ----
    const cartCap = Math.max(1, budget.maxCarts);
    const cartChassisGeo = new THREE.BoxGeometry(
      0.068 * HEX_WORLD_SCALE,
      0.028 * HEX_WORLD_SCALE,
      0.115 * HEX_WORLD_SCALE
    );
    const cartCargoGeo = new THREE.CylinderGeometry(
      0.034 * HEX_WORLD_SCALE,
      0.036 * HEX_WORLD_SCALE,
      0.095 * HEX_WORLD_SCALE,
      6
    );
    cartCargoGeo.rotateX(Math.PI / 2);
    const cartWheelGeo = new THREE.CylinderGeometry(
      0.022 * HEX_WORLD_SCALE,
      0.022 * HEX_WORLD_SCALE,
      0.088 * HEX_WORLD_SCALE,
      6
    );
    cartWheelGeo.rotateZ(Math.PI / 2);

    this.cartChassisMesh = this.createHiddenInstancedMesh(cartChassisGeo, this.darkTimberMat, cartCap, true);
    this.cartCargoMesh = this.createHiddenInstancedMesh(cartCargoGeo, actorBodyMat, cartCap, false);
    this.cartWheelsMesh = this.createHiddenInstancedMesh(cartWheelGeo, this.ironMat, cartCap, false);

    // ---- Pooled Harbor Boats (3 shared draw calls) ----
    const boatCap = Math.max(1, budget.maxBoats);
    const boatHullGeo = new THREE.BoxGeometry(
      0.09 * HEX_WORLD_SCALE,
      0.038 * HEX_WORLD_SCALE,
      0.2 * HEX_WORLD_SCALE
    );
    const boatMastGeo = new THREE.CylinderGeometry(
      0.008 * HEX_WORLD_SCALE,
      0.011 * HEX_WORLD_SCALE,
      0.19 * HEX_WORLD_SCALE,
      5
    );
    const boatSailGeo = new THREE.BoxGeometry(
      0.125 * HEX_WORLD_SCALE,
      0.115 * HEX_WORLD_SCALE,
      0.012 * HEX_WORLD_SCALE
    );
    const boatHullMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0.04,
      flatShading: true,
    });
    const boatSailMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.02,
      flatShading: true,
    });
    this.boatHullMesh = this.createHiddenInstancedMesh(boatHullGeo, boatHullMat, boatCap, true);
    this.boatMastMesh = this.createHiddenInstancedMesh(boatMastGeo, this.darkTimberMat, boatCap, false);
    this.boatSailMesh = this.createHiddenInstancedMesh(boatSailGeo, boatSailMat, boatCap, false);

    // ---- Pooled Work Micro-Effects (mining dust, sawdust, waterwheel spray, forge sparks, harvest chaff) ----
    this.workDustCapacity = Math.max(2, budget.maxWorkDust * 2);
    const dustGeo = new THREE.IcosahedronGeometry(0.034 * HEX_WORLD_SCALE, 0);
    const dustMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0.0,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.workDustMesh = this.createHiddenInstancedMesh(dustGeo, dustMat, this.workDustCapacity, false);
  }

  private createHiddenInstancedMesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
    castShadow: boolean
  ): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(geo, mat, capacity);
    im.frustumCulled = false;
    im.castShadow = castShadow && this.shadowsEnabled;
    im.receiveShadow = false;
    for (let i = 0; i < capacity; i++) {
      _dummy.position.set(0, -20, 0);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      im.setMatrixAt(i, _dummy.matrix);
      im.setColorAt(i, _color.setHex(0xffffff));
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.visible = false;
    this.scene.add(im);
    return im;
  }

  private getGeo(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let geo = this.sharedGeos.get(key);
    if (!geo) {
      geo = factory();
      this.sharedGeos.set(key, geo);
    }
    return geo;
  }

  public getPlan(): LivingWorldPlan {
    return this.plan;
  }

  public getConstructionVisualState(key: string): ConstructionVisualState | null {
    return this.plan.constructionsByKey.get(key) ?? null;
  }

  public getBuildingActivityState(key: string): BuildingActivityState | null {
    return this.plan.activitiesByKey.get(key) ?? null;
  }

  public rebuildPlan(params: {
    worldState: HexWorldState;
    constructions: readonly ConstructionProgressInput[];
    operationsByKey?: Readonly<Record<string, BuildingOperationVisualInput>>;
    roads?: RoadMap;
    cities?: readonly CityEntity[];
    season?: SeasonId;
  }) {
    this.plan = buildLivingWorldPlan({
      worldState: params.worldState,
      assets: HEX_ASSETS,
      constructions: params.constructions,
      operationsByKey: params.operationsByKey,
      roads: params.roads,
      cities: params.cities,
      season: params.season,
    });
    this.lastPrioritizeX = Number.NaN;
    this.lastPrioritizeZ = Number.NaN;
  }

  /**
   * Builds reusable progressive construction site attachments (0–25%, 25–60%, 60–90%)
   * using only shared geometries and materials.
   */
  public buildConstructionSiteGroup(
    cv: ConstructionVisualState,
    baseYLocal: number
  ): THREE.Group | null {
    if (cv.stage === 'complete') return null;

    const group = new THREE.Group();
    group.name = `lw-construction-${cv.stage}`;
    const y = baseYLocal;

    // 1. Foundation pad & corner guide stakes (Stage 0..2 for new builds)
    if (cv.showFoundationPad) {
      const padGeo = this.getGeo(
        'cs-earth-pad',
        () => new THREE.CylinderGeometry(0.35, 0.39, 0.022, 6)
      );
      const pad = new THREE.Mesh(
        padGeo,
        cv.stageIndex === 0 ? this.earthPadMat : this.stonePadMat
      );
      pad.position.set(0, y + 0.008, 0);
      group.add(pad);

      const stakeGeo = this.getGeo(
        'cs-stake',
        () => new THREE.CylinderGeometry(0.011, 0.013, 0.09, 5)
      );
      const corners: Array<[number, number]> = [
        [-0.24, -0.22],
        [0.24, -0.22],
        [0.24, 0.22],
        [-0.24, 0.22],
      ];
      for (const [cx, cz] of corners) {
        const stake = new THREE.Mesh(stakeGeo, this.darkTimberMat);
        stake.position.set(cx, y + 0.045, cz);
        group.add(stake);
      }

      // Guide ropes around foundation perimeter at Stage 0
      if (cv.stageIndex === 0) {
        const ropeHGeo = this.getGeo('cs-rope-h', () => new THREE.BoxGeometry(0.48, 0.008, 0.008));
        const ropeVGeo = this.getGeo('cs-rope-v', () => new THREE.BoxGeometry(0.008, 0.008, 0.44));
        const r1 = new THREE.Mesh(ropeHGeo, this.ropeMat);
        r1.position.set(0, y + 0.072, 0.22);
        const r2 = new THREE.Mesh(ropeHGeo, this.ropeMat);
        r2.position.set(0, y + 0.072, -0.22);
        const r3 = new THREE.Mesh(ropeVGeo, this.ropeMat);
        r3.position.set(0.24, y + 0.072, 0);
        const r4 = new THREE.Mesh(ropeVGeo, this.ropeMat);
        r4.position.set(-0.24, y + 0.072, 0);
        group.add(r1, r2, r3, r4);
      }
    }

    // Timber planks & cut stone material pile on site corner
    const plankGeo = this.getGeo('cs-plank', () => new THREE.BoxGeometry(0.14, 0.022, 0.048));
    const stoneBlockGeo = this.getGeo('cs-stone', () => new THREE.BoxGeometry(0.068, 0.045, 0.052));
    const p1 = new THREE.Mesh(plankGeo, this.timberMat);
    p1.position.set(0.21, y + 0.02, 0.24);
    p1.rotation.y = 0.22;
    const p2 = new THREE.Mesh(plankGeo, this.darkTimberMat);
    p2.position.set(0.21, y + 0.042, 0.235);
    p2.rotation.y = 0.12;
    const sb = new THREE.Mesh(stoneBlockGeo, this.stonePadMat);
    sb.position.set(-0.22, y + 0.026, 0.24);
    group.add(p1, p2, sb);

    // 2. Timber scaffolding poles, ledgers & work deck (Stage 1: 25–60% & Stage 2: 60–90%, plus upgrades)
    if (cv.showScaffolding) {
      const scaffoldH = cv.showRoofTrusses ? 0.34 : 0.24;
      const poleGeo = this.getGeo(
        cv.showRoofTrusses ? 'cs-pole-tall' : 'cs-pole-mid',
        () => new THREE.CylinderGeometry(0.011, 0.013, scaffoldH, 5)
      );
      const ledgerGeo = this.getGeo(
        'cs-ledger',
        () => new THREE.BoxGeometry(0.46, 0.014, 0.016)
      );
      const catwalkGeo = this.getGeo(
        'cs-catwalk',
        () => new THREE.BoxGeometry(0.46, 0.014, 0.065)
      );

      const frontPosts: Array<[number, number]> = [
        [-0.23, 0.25],
        [0.23, 0.25],
        [-0.23, -0.25],
        [0.23, -0.25],
      ];
      for (const [px, pz] of frontPosts) {
        const pole = new THREE.Mesh(poleGeo, this.timberMat);
        pole.position.set(px, y + scaffoldH * 0.5, pz);
        group.add(pole);
      }

      const midRail1 = new THREE.Mesh(ledgerGeo, this.darkTimberMat);
      midRail1.position.set(0, y + 0.14, 0.25);
      const midRail2 = new THREE.Mesh(ledgerGeo, this.darkTimberMat);
      midRail2.position.set(0, y + 0.14, -0.25);
      const deck1 = new THREE.Mesh(catwalkGeo, this.timberMat);
      deck1.position.set(0, y + 0.152, 0.25);
      group.add(midRail1, midRail2, deck1);

      if (cv.showRoofTrusses) {
        // Upper finishing platform + wooden hoist jib crane for roof/trim completion (60–90%)
        const upperDeck = new THREE.Mesh(catwalkGeo, this.timberMat);
        upperDeck.position.set(0, y + 0.28, 0.25);
        const upperRailBack = new THREE.Mesh(ledgerGeo, this.darkTimberMat);
        upperRailBack.position.set(0, y + 0.27, -0.25);

        const jibGeo = this.getGeo('cs-hoist-jib', () => new THREE.BoxGeometry(0.16, 0.018, 0.018));
        const ropeDropGeo = this.getGeo(
          'cs-hoist-rope',
          () => new THREE.CylinderGeometry(0.005, 0.005, 0.15, 4)
        );
        const jib = new THREE.Mesh(jibGeo, this.darkTimberMat);
        jib.position.set(0.27, y + 0.34, 0.25);
        jib.rotation.z = 0.24;
        const drop = new THREE.Mesh(ropeDropGeo, this.ropeMat);
        drop.position.set(0.32, y + 0.275, 0.25);
        group.add(upperDeck, upperRailBack, jib, drop);
      }
    }

    return group;
  }

  /**
   * Builds lightweight, grounded mechanical props for productive buildings that don't already
   * carry a dedicated animated sub-node in their .glb, and indexes real GLB sub-nodes
   * (`rotate-x` on mills, `rotate-z` on watermills) plus upgrade meshes.
   */
  public attachAndRegisterBuildingRig(params: {
    tileKey: string;
    assetName: string;
    worldX: number;
    worldZ: number;
    baseYLocal: number;
    buildingGroup: THREE.Group;
    upgradeGroup: THREE.Group | null;
    isUnderBuild: boolean;
  }): THREE.Group | null {
    const {
      tileKey,
      assetName,
      worldX,
      worldZ,
      baseYLocal,
      buildingGroup,
      upgradeGroup,
      isUnderBuild,
    } = params;

    this.unregisterBuildingRig(tileKey);
    if (isUnderBuild) return null;

    let windmillSailNode: THREE.Object3D | null = null;
    let waterwheelNode: THREE.Object3D | null = null;
    let auxSpinnerNode: THREE.Object3D | null = null;
    let auxSpinnerAxis: 'x' | 'y' | 'z' = 'z';
    let cranePivotNode: THREE.Object3D | null = null;

    // 1. Discover real Kenney GLB animated sub-nodes (rotate-x on mills, rotate-z on watermills)
    buildingGroup.traverse((obj) => {
      if (obj.name === 'rotate-x' && !windmillSailNode) {
        windmillSailNode = obj;
      } else if (obj.name === 'rotate-z' && !waterwheelNode) {
        waterwheelNode = obj;
      }
    });

    // Also pick up named animated upgrade elements when present
    if (upgradeGroup) {
      upgradeGroup.traverse((obj) => {
        if (obj.name === 'lw-aux-spinner' && !auxSpinnerNode) {
          auxSpinnerNode = obj;
          auxSpinnerAxis = (obj.userData.spinAxis as 'x' | 'y' | 'z' | undefined) ?? 'z';
        } else if (obj.name === 'lw-port-crane' && !cranePivotNode) {
          cranePivotNode = obj;
        }
      });
    }

    let mechGroup: THREE.Group | null = null;
    let sawBladeNode: THREE.Object3D | null = null;
    let sawLogNode: THREE.Object3D | null = null;
    let sawWheelNode: THREE.Object3D | null = null;
    let forgeHammerNode: THREE.Object3D | null = null;
    let forgeGlowNode: THREE.Mesh | null = null;
    let mineWheelNode: THREE.Object3D | null = null;
    let mineCartNode: THREE.Object3D | null = null;
    let astrolabeNode: THREE.Object3D | null = null;
    const sheepNodes: THREE.Object3D[] = [];
    let harvestSheafNode: THREE.Object3D | null = null;

    const y = baseYLocal;

    if (assetName === 'dirt-lumber') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-sawmill';

      // Timber saw-bench trestle + reciprocating blade + side flywheel
      const benchGeo = this.getGeo('saw-bench', () => new THREE.BoxGeometry(0.18, 0.045, 0.075));
      const bench = new THREE.Mesh(benchGeo, this.darkTimberMat);
      bench.position.set(0.12, y + 0.025, 0.14);

      const logGeo = this.getGeo(
        'saw-log',
        () => new THREE.CylinderGeometry(0.024, 0.024, 0.16, 6)
      );
      const log = new THREE.Mesh(logGeo, this.timberMat);
      log.rotation.z = Math.PI / 2;
      log.position.set(0.12, y + 0.062, 0.14);
      log.userData.baseX = 0.12;
      sawLogNode = log;

      const bladeGeo = this.getGeo('saw-blade', () => new THREE.BoxGeometry(0.012, 0.095, 0.062));
      const blade = new THREE.Mesh(bladeGeo, this.ironMat);
      blade.position.set(0.12, y + 0.095, 0.14);
      blade.userData.baseY = y + 0.095;
      sawBladeNode = blade;

      const wheelHub = new THREE.Group();
      wheelHub.position.set(0.12, y + 0.06, 0.195);
      const wheelRimGeo = this.getGeo('saw-wheel', () => new THREE.TorusGeometry(0.036, 0.008, 5, 10));
      const spokeGeo = this.getGeo('saw-spoke', () => new THREE.BoxGeometry(0.068, 0.008, 0.008));
      wheelHub.add(
        new THREE.Mesh(wheelRimGeo, this.ironMat),
        new THREE.Mesh(spokeGeo, this.darkTimberMat)
      );
      sawWheelNode = wheelHub;

      mechGroup.add(bench, log, blade, wheelHub);
    } else if (assetName === 'building-smelter') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-smelter';

      // Glowing furnace hearth opening + rhythmic trip-hammer / bellows lever
      const glowGeo = this.getGeo('forge-mouth', () => new THREE.BoxGeometry(0.075, 0.062, 0.028));
      const glow = new THREE.Mesh(glowGeo, this.furnaceGlowMat);
      glow.position.set(-0.08, y + 0.075, 0.17);
      forgeGlowNode = glow;

      const anvilGeo = this.getGeo('forge-anvil', () => new THREE.BoxGeometry(0.056, 0.036, 0.038));
      const anvil = new THREE.Mesh(anvilGeo, this.ironMat);
      anvil.position.set(0.16, y + 0.02, 0.17);

      const pivot = new THREE.Group();
      pivot.position.set(0.08, y + 0.055, 0.17);
      const armGeo = this.getGeo('forge-arm', () => new THREE.BoxGeometry(0.1, 0.016, 0.016));
      const headGeo = this.getGeo('forge-head', () => new THREE.BoxGeometry(0.028, 0.04, 0.028));
      const arm = new THREE.Mesh(armGeo, this.darkTimberMat);
      arm.position.set(0.045, 0, 0);
      const head = new THREE.Mesh(headGeo, this.ironMat);
      head.position.set(0.085, -0.012, 0);
      pivot.add(arm, head);
      forgeHammerNode = pivot;

      mechGroup.add(glow, anvil, pivot);
    } else if (assetName === 'building-mine') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-mine';

      // Timber pithead frame + rotating hoist pulley wheel + shuttling ore-cart on rails
      const postGeo = this.getGeo('mine-post', () => new THREE.CylinderGeometry(0.011, 0.014, 0.18, 5));
      const pL = new THREE.Mesh(postGeo, this.darkTimberMat);
      pL.position.set(-0.18, y + 0.09, 0.18);
      const pR = new THREE.Mesh(postGeo, this.darkTimberMat);
      pR.position.set(-0.08, y + 0.09, 0.18);

      const wheelHub = new THREE.Group();
      wheelHub.position.set(-0.13, y + 0.17, 0.18);
      const rimGeo = this.getGeo('mine-wheel-rim', () => new THREE.TorusGeometry(0.045, 0.008, 5, 10));
      const spokeGeo = this.getGeo('mine-spoke', () => new THREE.BoxGeometry(0.084, 0.01, 0.01));
      const spoke2 = new THREE.Mesh(spokeGeo, this.timberMat);
      spoke2.rotation.z = Math.PI / 2;
      wheelHub.add(
        new THREE.Mesh(rimGeo, this.ironMat),
        new THREE.Mesh(spokeGeo, this.timberMat),
        spoke2
      );
      mineWheelNode = wheelHub;

      // Short timber rail & shuttling ore cart
      const railGeo = this.getGeo('mine-rail', () => new THREE.BoxGeometry(0.009, 0.008, 0.22));
      const r1 = new THREE.Mesh(railGeo, this.ironMat);
      r1.position.set(0.11, y + 0.006, 0.16);
      const r2 = new THREE.Mesh(railGeo, this.ironMat);
      r2.position.set(0.16, y + 0.006, 0.16);

      const cart = new THREE.Group();
      cart.position.set(0.135, y + 0.028, 0.16);
      cart.userData.baseZ = 0.16;
      const tubGeo = this.getGeo('mine-cart-tub', () => new THREE.BoxGeometry(0.056, 0.036, 0.072));
      const oreGeo = this.getGeo('mine-cart-ore', () => new THREE.DodecahedronGeometry(0.024, 0));
      const tub = new THREE.Mesh(tubGeo, this.darkTimberMat);
      const ore = new THREE.Mesh(oreGeo, this.stonePadMat);
      ore.position.set(0, 0.024, 0);
      cart.add(tub, ore);
      mineCartNode = cart;

      mechGroup.add(pL, pR, wheelHub, r1, r2, cart);
    } else if (assetName === 'building-sheep') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-pasture';
      const bodyGeo = this.getGeo('sheep-body', () => new THREE.BoxGeometry(0.048, 0.036, 0.062));
      const headGeo = this.getGeo('sheep-head', () => new THREE.BoxGeometry(0.024, 0.024, 0.026));
      const spots: Array<[number, number, number]> = [
        [-0.14, 0.14, 0.0],
        [0.14, 0.12, 2.1],
        [0.02, -0.14, 4.2],
      ];
      for (let i = 0; i < spots.length; i++) {
        const [sx, sz, ph] = spots[i]!;
        const sheep = new THREE.Group();
        sheep.position.set(sx, y + 0.02, sz);
        sheep.userData.baseX = sx;
        sheep.userData.baseZ = sz;
        sheep.userData.phase = ph;
        const body = new THREE.Mesh(bodyGeo, this.woolMat);
        const head = new THREE.Mesh(headGeo, this.darkTimberMat);
        head.position.set(0, 0.008, 0.036);
        sheep.add(body, head);
        mechGroup.add(sheep);
        sheepNodes.push(sheep);
      }
    } else if (assetName === 'building-farm') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-farm';
      // Harvest sheaves group (visible during summer/autumn operating seasons)
      const sheafGroup = new THREE.Group();
      const sheafGeo = this.getGeo('farm-sheaf', () => new THREE.CylinderGeometry(0.018, 0.03, 0.068, 6));
      const s1 = new THREE.Mesh(sheafGeo, this.sheafMat);
      s1.position.set(-0.18, y + 0.034, 0.22);
      const s2 = new THREE.Mesh(sheafGeo, this.sheafMat);
      s2.position.set(-0.12, y + 0.034, 0.25);
      sheafGroup.add(s1, s2);
      harvestSheafNode = sheafGroup;
      mechGroup.add(sheafGroup);
    } else if (assetName === 'building-wizard-tower') {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-astrolabe';
      const ringHub = new THREE.Group();
      ringHub.position.set(0, y + 0.52, 0);
      const ringGeo = this.getGeo('astro-ring', () => new THREE.TorusGeometry(0.095, 0.007, 5, 14));
      const r1 = new THREE.Mesh(ringGeo, this.brassMat);
      r1.rotation.x = Math.PI / 3;
      const r2 = new THREE.Mesh(ringGeo, this.brassMat);
      r2.rotation.y = Math.PI / 3;
      ringHub.add(r1, r2);
      astrolabeNode = ringHub;
      mechGroup.add(ringHub);
    } else if ((assetName === 'building-port' || assetName === 'building-dock') && !cranePivotNode) {
      mechGroup = new THREE.Group();
      mechGroup.name = 'lw-mech-quay-crane';
      const pivot = new THREE.Group();
      pivot.position.set(0.18, y + 0.02, 0.2);
      const mastGeo = this.getGeo('quay-mast', () => new THREE.CylinderGeometry(0.012, 0.016, 0.16, 5));
      const boomGeo = this.getGeo('quay-boom', () => new THREE.BoxGeometry(0.12, 0.014, 0.014));
      const crateGeo = this.getGeo('quay-crate', () => new THREE.BoxGeometry(0.032, 0.03, 0.032));
      const mast = new THREE.Mesh(mastGeo, this.darkTimberMat);
      mast.position.set(0, 0.08, 0);
      const boom = new THREE.Mesh(boomGeo, this.timberMat);
      boom.position.set(0.045, 0.145, 0);
      boom.rotation.z = 0.24;
      const crate = new THREE.Mesh(crateGeo, this.timberMat);
      crate.position.set(0.09, 0.085, 0);
      pivot.add(mast, boom, crate);
      cranePivotNode = pivot;
      mechGroup.add(pivot);
    }

    const hasAnything = Boolean(
      windmillSailNode ||
        waterwheelNode ||
        auxSpinnerNode ||
        sawBladeNode ||
        forgeHammerNode ||
        forgeGlowNode ||
        mineWheelNode ||
        mineCartNode ||
        cranePivotNode ||
        astrolabeNode ||
        sheepNodes.length > 0 ||
        harvestSheafNode
    );

    if (hasAnything) {
      const phase = ((worldX * 0.71 + worldZ * 1.13) % 6.28 + 6.28) % 6.28;
      const rig: AnimatedBuildingRig = {
        tileKey,
        assetName,
        x: worldX,
        z: worldZ,
        phase,
        windmillSailNode,
        waterwheelNode,
        auxSpinnerNode,
        auxSpinnerAxis,
        sawBladeNode,
        sawLogNode,
        sawWheelNode,
        forgeHammerNode,
        forgeGlowNode,
        mineWheelNode,
        mineCartNode,
        cranePivotNode,
        astrolabeNode,
        sheepNodes,
        harvestSheafNode,
      };
      this.buildingRigs.set(tileKey, rig);
      this.syncRigList();
    }

    return mechGroup;
  }

  public unregisterBuildingRig(tileKey: string) {
    if (this.buildingRigs.delete(tileKey)) {
      this.syncRigList();
    }
  }

  private syncRigList() {
    this.allRigList = Array.from(this.buildingRigs.values());
    this.lastPrioritizeX = Number.NaN;
    this.lastPrioritizeZ = Number.NaN;
  }

  private refreshPrioritizedEntities(
    focusX: number,
    focusZ: number,
    forwardX: number,
    forwardZ: number,
    force = false
  ) {
    if (
      !force &&
      Number.isFinite(this.lastPrioritizeX) &&
      Math.hypot(focusX - this.lastPrioritizeX, focusZ - this.lastPrioritizeZ) < 1.25
    ) {
      return;
    }
    this.lastPrioritizeX = focusX;
    this.lastPrioritizeZ = focusZ;

    selectPrioritizedAnchors(
      this.plan.workers,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxWorkers,
      this.activeWorkers
    );
    selectPrioritizedAnchors(
      this.plan.citizens,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxCitizens,
      this.activeCitizens
    );
    selectPrioritizedAnchors(
      this.plan.carts,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxCarts,
      this.activeCarts
    );
    selectPrioritizedAnchors(
      this.plan.boats,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxBoats,
      this.activeBoats
    );
    selectPrioritizedAnchors(
      this.plan.workDust,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxWorkDust,
      this.activeWorkDust
    );
    selectPrioritizedAnchors(
      this.allRigList,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
      this.budget.maxAnimatedBuildings,
      this.activeRigs
    );
  }

  public update(params: {
    envDt: number;
    elapsedSec: number;
    waterElapsedSec: number;
    wind: WindState;
    flags: EnvAnimationFlags;
    season: SeasonId;
    focusX: number;
    focusZ: number;
    forwardX: number;
    forwardZ: number;
  }) {
    const {
      envDt,
      elapsedSec,
      waterElapsedSec,
      wind,
      flags,
      season,
      focusX,
      focusZ,
      forwardX,
      forwardZ,
    } = params;

    this.frameCounter++;
    this.refreshPrioritizedEntities(focusX, focusZ, forwardX, forwardZ, false);

    const nearDist = this.budget.livingNearDistance;
    const cullDist = this.budget.livingCullDistance;
    const agentTime = flags.animateLivingAgents ? elapsedSec : this.frozenPhaseSec;
    const boatTime = flags.animateBoats ? waterElapsedSec : this.frozenPhaseSec;

    // 1. Productive building mechanisms (windmills, waterwheels, sawmills, mines, smelters, cranes, sheep)
    for (let i = 0; i < this.activeRigs.length; i++) {
      const rig = this.activeRigs[i]!;
      const dx = rig.x - focusX;
      const dz = rig.z - focusZ;
      const lod = resolveLivingLodTier(dx * dx + dz * dz, nearDist, cullDist);
      if (lod === 'culled') continue;
      if (!shouldUpdateThrottledEntity(this.frameCounter, i, lod)) continue;

      const activity = this.plan.activitiesByKey.get(rig.tileKey);
      const isActive = activity ? activity.isActive : true;
      const vigor = isActive ? (activity?.activityFactor ?? 0.85) : 0;
      const dtScaled = lod === 'throttled' ? envDt * 3 : envDt;

      if (rig.forgeGlowNode) {
        const showGlow = flags.showForgeGlow && isActive;
        rig.forgeGlowNode.visible = showGlow;
        if (showGlow && flags.animateLightFlicker) {
          const pulse = 0.88 + Math.sin(elapsedSec * 5.2 + rig.phase) * 0.14;
          rig.forgeGlowNode.scale.setScalar(pulse);
        } else if (showGlow) {
          rig.forgeGlowNode.scale.setScalar(1.0);
        }
      }

      if (rig.harvestSheafNode) {
        rig.harvestSheafNode.visible =
          isActive && (season === 'autumn' || season === 'summer');
      }

      if (!flags.animateBuildingMechanisms || !isActive) continue;

      // Windmill main sails (Kenney GLB `rotate-x`)
      if (rig.windmillSailNode) {
        const windBoost = 0.65 + Math.min(1.4, wind.speed * 0.45);
        rig.windmillSailNode.rotation.x += dtScaled * 1.45 * vigor * windBoost;
      }

      // Watermill main wheel (Kenney GLB `rotate-z`)
      if (rig.waterwheelNode) {
        rig.waterwheelNode.rotation.z -= dtScaled * 1.9 * vigor;
      }

      // Auxiliary tier spinners (Lv.3 mill sails, Lv.2 double waterwheel, Lv.3 farm vane)
      if (rig.auxSpinnerNode) {
        const spinSpeed = dtScaled * 1.65 * vigor;
        if (rig.auxSpinnerAxis === 'x') rig.auxSpinnerNode.rotation.x += spinSpeed;
        else if (rig.auxSpinnerAxis === 'y') rig.auxSpinnerNode.rotation.y += spinSpeed;
        else rig.auxSpinnerNode.rotation.z -= spinSpeed;
      }

      // Sawmill reciprocating blade, log feed & pulley
      if (rig.sawBladeNode) {
        const baseY = (rig.sawBladeNode.userData.baseY as number | undefined) ?? 0.295;
        rig.sawBladeNode.position.y = baseY + Math.sin(elapsedSec * 7.5 * vigor + rig.phase) * 0.022;
      }
      if (rig.sawLogNode) {
        const baseX = (rig.sawLogNode.userData.baseX as number | undefined) ?? 0.12;
        rig.sawLogNode.position.x = baseX + Math.sin(elapsedSec * 1.2 * vigor + rig.phase) * 0.028;
      }
      if (rig.sawWheelNode) {
        rig.sawWheelNode.rotation.z -= dtScaled * 3.1 * vigor;
      }

      // Smelter trip-hammer / bellows cadence
      if (rig.forgeHammerNode) {
        const beat = Math.max(0, Math.sin(elapsedSec * 3.6 * vigor + rig.phase));
        rig.forgeHammerNode.rotation.z = beat * beat * 0.42;
      }

      // Mine winding wheel + shuttling ore-cart
      if (rig.mineWheelNode) {
        rig.mineWheelNode.rotation.z += dtScaled * 1.55 * vigor;
      }
      if (rig.mineCartNode) {
        const baseZ = (rig.mineCartNode.userData.baseZ as number | undefined) ?? 0.16;
        rig.mineCartNode.position.z =
          baseZ + Math.sin(elapsedSec * 0.85 * vigor + rig.phase) * 0.075;
      }

      // Port / Dock quay crane gentle loading swivel
      if (rig.cranePivotNode) {
        rig.cranePivotNode.rotation.y =
          Math.sin(elapsedSec * 0.55 * vigor + rig.phase) * 0.58;
      }

      // Wizard tower calm armillary rotation
      if (rig.astrolabeNode) {
        rig.astrolabeNode.rotation.y += dtScaled * 0.52 * vigor;
        rig.astrolabeNode.rotation.z = Math.sin(elapsedSec * 0.4 + rig.phase) * 0.16;
      }

      // Grazing sheep gently wandering in pasture
      for (let si = 0; si < rig.sheepNodes.length; si++) {
        const sheep = rig.sheepNodes[si]!;
        const bx = (sheep.userData.baseX as number | undefined) ?? 0;
        const bz = (sheep.userData.baseZ as number | undefined) ?? 0;
        const ph = (sheep.userData.phase as number | undefined) ?? 0;
        const t = elapsedSec * 0.35 * vigor + ph + rig.phase;
        const nx = bx + Math.cos(t) * 0.045;
        const nz = bz + Math.sin(t * 0.8) * 0.045;
        sheep.position.x = nx;
        sheep.position.z = nz;
        sheep.rotation.y = Math.atan2(-Math.sin(t) * 0.045, Math.cos(t * 0.8) * 0.036);
      }
    }

    // 2. Pooled Workers (construction, farms, mines, sawmills, smelters, mills, ports)
    const workerCap = this.workerBodyMesh.instanceMatrix.count;
    if (this.activeWorkers.length === 0) {
      if (this.workerBodyMesh.visible) {
        this.workerBodyMesh.visible = false;
        this.workerHeadMesh.visible = false;
        this.workerToolMesh.visible = false;
      }
    } else {
      this.workerBodyMesh.visible = true;
      this.workerHeadMesh.visible = true;
      this.workerToolMesh.visible = true;
      let updatedWorkers = false;

      for (let i = 0; i < workerCap; i++) {
        if (i >= this.activeWorkers.length) {
          this.hideInstance(this.workerBodyMesh, i);
          this.hideInstance(this.workerHeadMesh, i);
          this.hideInstance(this.workerToolMesh, i);
          updatedWorkers = true;
          continue;
        }
        const w = this.activeWorkers[i]!;
        const dx = w.x - focusX;
        const dz = w.z - focusZ;
        const lod = resolveLivingLodTier(dx * dx + dz * dz, nearDist, cullDist);
        if (lod === 'culled') {
          this.hideInstance(this.workerBodyMesh, i);
          this.hideInstance(this.workerHeadMesh, i);
          this.hideInstance(this.workerToolMesh, i);
          updatedWorkers = true;
          continue;
        }
        if (
          flags.animateLivingAgents &&
          !shouldUpdateThrottledEntity(this.frameCounter, i, lod)
        ) {
          continue;
        }

        evaluateWorkerLoopPose(w, agentTime, _agentPose);
        const bodyY = _agentPose.y + 0.046 * HEX_WORLD_SCALE + _agentPose.bobY;

        _dummy.position.set(_agentPose.x, bodyY, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.workerBodyMesh.setMatrixAt(i, _dummy.matrix);
        this.workerBodyMesh.setColorAt(i, _color.setHex(w.tunicColorHex));

        _dummy.position.set(
          _agentPose.x,
          bodyY + 0.064 * HEX_WORLD_SCALE,
          _agentPose.z
        );
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.workerHeadMesh.setMatrixAt(i, _dummy.matrix);

        // Tool / carried load offset to worker's right hand
        const sinY = Math.sin(_agentPose.yaw);
        const cosY = Math.cos(_agentPose.yaw);
        const side = 0.036 * HEX_WORLD_SCALE;
        const fwd = 0.026 * HEX_WORLD_SCALE;
        _dummy.position.set(
          _agentPose.x + cosY * side + sinY * fwd,
          bodyY + 0.018 * HEX_WORLD_SCALE,
          _agentPose.z - sinY * side + cosY * fwd
        );
        _dummy.rotation.set(_agentPose.actionSwing, _agentPose.yaw, w.carriesLoad ? 0.5 : 0.2);
        _dummy.scale.set(
          w.carriesLoad ? 1.65 : 1.0,
          w.carriesLoad ? 0.72 : 1.0,
          w.carriesLoad ? 1.65 : 1.0
        );
        _dummy.updateMatrix();
        this.workerToolMesh.setMatrixAt(i, _dummy.matrix);
        this.workerToolMesh.setColorAt(i, _color.setHex(w.accentColorHex));
        updatedWorkers = true;
      }

      if (updatedWorkers) {
        this.workerBodyMesh.instanceMatrix.needsUpdate = true;
        this.workerHeadMesh.instanceMatrix.needsUpdate = true;
        this.workerToolMesh.instanceMatrix.needsUpdate = true;
        if (this.workerBodyMesh.instanceColor) this.workerBodyMesh.instanceColor.needsUpdate = true;
        if (this.workerToolMesh.instanceColor) this.workerToolMesh.instanceColor.needsUpdate = true;
      }
    }

    // 3. Pooled Urban Citizens & Merchants
    const citizenCap = this.citizenBodyMesh.instanceMatrix.count;
    if (this.activeCitizens.length === 0) {
      if (this.citizenBodyMesh.visible) {
        this.citizenBodyMesh.visible = false;
        this.citizenHeadMesh.visible = false;
        this.citizenPackMesh.visible = false;
      }
    } else {
      this.citizenBodyMesh.visible = true;
      this.citizenHeadMesh.visible = true;
      this.citizenPackMesh.visible = true;
      let updatedCitizens = false;

      for (let i = 0; i < citizenCap; i++) {
        if (i >= this.activeCitizens.length) {
          this.hideInstance(this.citizenBodyMesh, i);
          this.hideInstance(this.citizenHeadMesh, i);
          this.hideInstance(this.citizenPackMesh, i);
          updatedCitizens = true;
          continue;
        }
        const c = this.activeCitizens[i]!;
        const dx = c.x - focusX;
        const dz = c.z - focusZ;
        const lod = resolveLivingLodTier(dx * dx + dz * dz, nearDist, cullDist);
        if (lod === 'culled') {
          this.hideInstance(this.citizenBodyMesh, i);
          this.hideInstance(this.citizenHeadMesh, i);
          this.hideInstance(this.citizenPackMesh, i);
          updatedCitizens = true;
          continue;
        }
        if (
          flags.animateLivingAgents &&
          !shouldUpdateThrottledEntity(this.frameCounter, i, lod)
        ) {
          continue;
        }

        evaluateRouteAgentPose(
          c.fromX,
          c.fromZ,
          c.toX,
          c.toZ,
          c.baseY,
          c.speed,
          c.phase,
          agentTime,
          _agentPose
        );
        const bodyY = _agentPose.y + 0.046 * HEX_WORLD_SCALE + _agentPose.bobY;

        _dummy.position.set(_agentPose.x, bodyY, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.citizenBodyMesh.setMatrixAt(i, _dummy.matrix);
        this.citizenBodyMesh.setColorAt(i, _color.setHex(c.cloakColorHex));

        _dummy.position.set(_agentPose.x, bodyY + 0.062 * HEX_WORLD_SCALE, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.citizenHeadMesh.setMatrixAt(i, _dummy.matrix);

        if (c.kind === 'merchant') {
          const back = -0.03 * HEX_WORLD_SCALE;
          _dummy.position.set(
            _agentPose.x + Math.sin(_agentPose.yaw) * back,
            bodyY + 0.015 * HEX_WORLD_SCALE,
            _agentPose.z + Math.cos(_agentPose.yaw) * back
          );
          _dummy.rotation.set(0, _agentPose.yaw, 0);
          _dummy.scale.setScalar(1);
          _dummy.updateMatrix();
          this.citizenPackMesh.setMatrixAt(i, _dummy.matrix);
          this.citizenPackMesh.setColorAt(i, _color.setHex(c.packColorHex));
        } else {
          this.hideInstance(this.citizenPackMesh, i);
        }
        updatedCitizens = true;
      }

      if (updatedCitizens) {
        this.citizenBodyMesh.instanceMatrix.needsUpdate = true;
        this.citizenHeadMesh.instanceMatrix.needsUpdate = true;
        this.citizenPackMesh.instanceMatrix.needsUpdate = true;
        if (this.citizenBodyMesh.instanceColor) this.citizenBodyMesh.instanceColor.needsUpdate = true;
        if (this.citizenPackMesh.instanceColor) this.citizenPackMesh.instanceColor.needsUpdate = true;
      }
    }

    // 4. Pooled Road Carts (Carroças)
    const cartCap = this.cartChassisMesh.instanceMatrix.count;
    if (this.activeCarts.length === 0) {
      if (this.cartChassisMesh.visible) {
        this.cartChassisMesh.visible = false;
        this.cartCargoMesh.visible = false;
        this.cartWheelsMesh.visible = false;
      }
    } else {
      this.cartChassisMesh.visible = true;
      this.cartCargoMesh.visible = true;
      this.cartWheelsMesh.visible = true;
      let updatedCarts = false;

      for (let i = 0; i < cartCap; i++) {
        if (i >= this.activeCarts.length) {
          this.hideInstance(this.cartChassisMesh, i);
          this.hideInstance(this.cartCargoMesh, i);
          this.hideInstance(this.cartWheelsMesh, i);
          updatedCarts = true;
          continue;
        }
        const cart = this.activeCarts[i]!;
        const dx = cart.x - focusX;
        const dz = cart.z - focusZ;
        const lod = resolveLivingLodTier(dx * dx + dz * dz, nearDist, cullDist);
        if (lod === 'culled') {
          this.hideInstance(this.cartChassisMesh, i);
          this.hideInstance(this.cartCargoMesh, i);
          this.hideInstance(this.cartWheelsMesh, i);
          updatedCarts = true;
          continue;
        }
        if (
          flags.animateLivingAgents &&
          !shouldUpdateThrottledEntity(this.frameCounter, i, lod)
        ) {
          continue;
        }

        evaluateRouteAgentPose(
          cart.fromX,
          cart.fromZ,
          cart.toX,
          cart.toZ,
          cart.baseY,
          cart.speed,
          cart.phase,
          agentTime,
          _agentPose
        );
        const roadLift = 0.032 * HEX_WORLD_SCALE + _agentPose.bobY * 0.25;
        const cy = _agentPose.y + roadLift;

        _dummy.position.set(_agentPose.x, cy, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.cartChassisMesh.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(_agentPose.x, cy + 0.026 * HEX_WORLD_SCALE, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.set(
          cart.isCoveredMerchant ? 1.05 : 0.88,
          cart.isCoveredMerchant ? 1.1 : 0.72,
          cart.isCoveredMerchant ? 1.05 : 0.85
        );
        _dummy.updateMatrix();
        this.cartCargoMesh.setMatrixAt(i, _dummy.matrix);
        this.cartCargoMesh.setColorAt(i, _color.setHex(cart.cargoColorHex));

        _dummy.position.set(_agentPose.x, _agentPose.y + 0.022 * HEX_WORLD_SCALE, _agentPose.z);
        _dummy.rotation.set(0, _agentPose.yaw, 0);
        _dummy.scale.setScalar(1);
        _dummy.updateMatrix();
        this.cartWheelsMesh.setMatrixAt(i, _dummy.matrix);
        updatedCarts = true;
      }

      if (updatedCarts) {
        this.cartChassisMesh.instanceMatrix.needsUpdate = true;
        this.cartCargoMesh.instanceMatrix.needsUpdate = true;
        this.cartWheelsMesh.instanceMatrix.needsUpdate = true;
        if (this.cartCargoMesh.instanceColor) this.cartCargoMesh.instanceColor.needsUpdate = true;
      }
    }

    // 5. Pooled Harbor Boats (bobbing moored skiffs + coastal sailing cogs)
    const boatCap = this.boatHullMesh.instanceMatrix.count;
    if (this.activeBoats.length === 0) {
      if (this.boatHullMesh.visible) {
        this.boatHullMesh.visible = false;
        this.boatMastMesh.visible = false;
        this.boatSailMesh.visible = false;
      }
    } else {
      this.boatHullMesh.visible = true;
      this.boatMastMesh.visible = true;
      this.boatSailMesh.visible = true;
      let updatedBoats = false;

      for (let i = 0; i < boatCap; i++) {
        if (i >= this.activeBoats.length) {
          this.hideInstance(this.boatHullMesh, i);
          this.hideInstance(this.boatMastMesh, i);
          this.hideInstance(this.boatSailMesh, i);
          updatedBoats = true;
          continue;
        }
        const b = this.activeBoats[i]!;
        const dx = b.x - focusX;
        const dz = b.z - focusZ;
        const lod = resolveLivingLodTier(dx * dx + dz * dz, nearDist, cullDist);
        if (lod === 'culled') {
          this.hideInstance(this.boatHullMesh, i);
          this.hideInstance(this.boatMastMesh, i);
          this.hideInstance(this.boatSailMesh, i);
          updatedBoats = true;
          continue;
        }
        if (flags.animateBoats && !shouldUpdateThrottledEntity(this.frameCounter, i, lod)) {
          continue;
        }

        evaluateHarborBoatPose(b, boatTime, wind.stormFactor, _boatPose);
        const sizeMult = b.isMerchantCog ? 1.12 : 0.82;

        _dummy.position.set(_boatPose.x, _boatPose.y, _boatPose.z);
        _dummy.rotation.set(_boatPose.pitch, _boatPose.yaw, _boatPose.roll);
        _dummy.scale.setScalar(sizeMult);
        _dummy.updateMatrix();
        this.boatHullMesh.setMatrixAt(i, _dummy.matrix);
        this.boatHullMesh.setColorAt(i, _color.setHex(b.hullColorHex));

        _dummy.position.set(
          _boatPose.x,
          _boatPose.y + 0.1 * HEX_WORLD_SCALE * sizeMult,
          _boatPose.z
        );
        _dummy.rotation.set(_boatPose.pitch, _boatPose.yaw, _boatPose.roll);
        _dummy.scale.setScalar(sizeMult);
        _dummy.updateMatrix();
        this.boatMastMesh.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(
          _boatPose.x,
          _boatPose.y + 0.125 * HEX_WORLD_SCALE * sizeMult,
          _boatPose.z
        );
        const windBillow = flags.animateBoats
          ? Math.sin(boatTime * 2.2 + b.phase) * 0.08 * wind.gust
          : 0;
        _dummy.rotation.set(
          _boatPose.pitch + windBillow,
          _boatPose.yaw,
          _boatPose.roll
        );
        _dummy.scale.set(
          sizeMult,
          sizeMult * _boatPose.sailScale,
          sizeMult
        );
        _dummy.updateMatrix();
        this.boatSailMesh.setMatrixAt(i, _dummy.matrix);
        this.boatSailMesh.setColorAt(i, _color.setHex(b.sailColorHex));
        updatedBoats = true;
      }

      if (updatedBoats) {
        this.boatHullMesh.instanceMatrix.needsUpdate = true;
        this.boatMastMesh.instanceMatrix.needsUpdate = true;
        this.boatSailMesh.instanceMatrix.needsUpdate = true;
        if (this.boatHullMesh.instanceColor) this.boatHullMesh.instanceColor.needsUpdate = true;
        if (this.boatSailMesh.instanceColor) this.boatSailMesh.instanceColor.needsUpdate = true;
      }
    }

    // 6. Pooled Work Micro-Effects (mining dust, sawdust, waterwheel splash, forge sparks, harvest chaff)
    if (!flags.showWorkEffects || this.activeWorkDust.length === 0) {
      if (this.workDustMesh.visible) this.workDustMesh.visible = false;
    } else {
      if (!this.workDustMesh.visible) this.workDustMesh.visible = true;
      for (let i = 0; i < this.workDustCapacity; i++) {
        const anchorIdx = i >> 1;
        const puffIdx = i & 1;
        if (anchorIdx >= this.activeWorkDust.length) {
          this.hideInstance(this.workDustMesh, i);
          continue;
        }
        const d = this.activeWorkDust[anchorIdx]!;
        const dx = d.x - focusX;
        const dz = d.z - focusZ;
        if (dx * dx + dz * dz > cullDist * cullDist) {
          this.hideInstance(this.workDustMesh, i);
          continue;
        }

        const rate = d.kind === 'forge_spark' ? 0.95 : d.kind === 'water_spray' ? 0.85 : 0.52;
        const cycle = (elapsedSec * rate + d.phase + puffIdx * 0.5) % 1;
        const spread = (puffIdx === 0 ? 1 : -1) * 0.05 * HEX_WORLD_SCALE;
        const rise =
          d.kind === 'water_spray'
            ? Math.sin(cycle * Math.PI) * 0.09 * HEX_WORLD_SCALE
            : cycle * (d.kind === 'forge_spark' ? 0.34 : 0.22) * HEX_WORLD_SCALE;
        const driftX =
          d.x + spread + wind.dirX * cycle * 0.1 * HEX_WORLD_SCALE;
        const driftZ =
          d.z - spread * 0.6 + wind.dirZ * cycle * 0.1 * HEX_WORLD_SCALE;
        const s =
          Math.sin(cycle * Math.PI) *
          (d.kind === 'forge_spark' ? 0.58 : 0.85) *
          d.intensity;

        _dummy.position.set(driftX, d.y + rise, driftZ);
        _dummy.rotation.set(cycle * 3.0, d.phase + cycle * 2.0, 0);
        _dummy.scale.setScalar(Math.max(0.001, s));
        _dummy.updateMatrix();
        this.workDustMesh.setMatrixAt(i, _dummy.matrix);
        this.workDustMesh.setColorAt(i, _color.setHex(d.colorHex));
      }
      this.workDustMesh.instanceMatrix.needsUpdate = true;
      if (this.workDustMesh.instanceColor) {
        this.workDustMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private hideInstance(mesh: THREE.InstancedMesh, idx: number) {
    _dummy.position.set(0, -20, 0);
    _dummy.scale.setScalar(0);
    _dummy.updateMatrix();
    mesh.setMatrixAt(idx, _dummy.matrix);
  }

  public dispose() {
    const meshes = [
      this.workerBodyMesh,
      this.workerHeadMesh,
      this.workerToolMesh,
      this.citizenBodyMesh,
      this.citizenHeadMesh,
      this.citizenPackMesh,
      this.cartChassisMesh,
      this.cartCargoMesh,
      this.cartWheelsMesh,
      this.boatHullMesh,
      this.boatMastMesh,
      this.boatSailMesh,
      this.workDustMesh,
    ];
    const mats = new Set<THREE.Material>([
      this.timberMat,
      this.darkTimberMat,
      this.stonePadMat,
      this.earthPadMat,
      this.ropeMat,
      this.ironMat,
      this.woolMat,
      this.sheafMat,
      this.brassMat,
      this.furnaceGlowMat,
    ]);
    for (const m of meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mm) => mats.add(mm));
      else mats.add(m.material);
      m.dispose();
    }
    for (const geo of this.sharedGeos.values()) {
      geo.dispose();
    }
    this.sharedGeos.clear();
    for (const mat of mats) {
      mat.dispose();
    }
    this.buildingRigs.clear();
    this.allRigList = [];
    this.activeRigs = [];
  }
}
