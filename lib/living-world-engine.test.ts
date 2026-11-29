import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLivingWorldPlan,
  classifyProductiveMechanism,
  computeConstructionVisualState,
  evaluateHarborBoatPose,
  evaluateRouteAgentPose,
  evaluateWorkerLoopPose,
  resolveBuildingActivityState,
  resolveLivingLodTier,
  shouldUpdateThrottledEntity,
  type AgentPose,
  type BoatPose,
} from './living-world-engine';
import { HEX_ASSETS } from './repo-data';
import { DEFAULT_ROTATION_DEG, hexKey, type HexWorldState } from './hex-engine';
import type { RoadMap } from './road-engine';

function assetIndex(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `Expected asset ${name} in HEX_ASSETS`);
  return idx;
}

test('computeConstructionVisualState maps 0-25%, 25-60%, 60-90%, and 90-100% cleanly', () => {
  const stage0 = computeConstructionVisualState({
    key: '0,0',
    q: 0,
    r: 0,
    assetName: 'building-mill',
    turnsRemaining: 4,
    totalTurns: 4,
    kind: 'build',
  });
  assert.equal(stage0.stage, 'foundation');
  assert.equal(stage0.stageIndex, 0);
  assert.equal(stage0.showFoundationPad, true);
  assert.equal(stage0.showScaffolding, false);
  assert.equal(stage0.showRoofTrusses, false);
  assert.ok(stage0.workerCount >= 1);

  const stage1 = computeConstructionVisualState({
    key: '0,0',
    q: 0,
    r: 0,
    assetName: 'building-mill',
    turnsRemaining: 2,
    totalTurns: 4,
    kind: 'build',
  });
  assert.equal(stage1.stage, 'framing');
  assert.equal(stage1.stageIndex, 1);
  assert.equal(stage1.showScaffolding, true);
  assert.equal(stage1.showRoofTrusses, false);
  assert.ok(stage1.revealRatio > stage0.revealRatio);

  const stage2 = computeConstructionVisualState({
    key: '0,0',
    q: 0,
    r: 0,
    assetName: 'building-mill',
    turnsRemaining: 1,
    totalTurns: 4,
    kind: 'build',
  });
  assert.equal(stage2.stage, 'finishing');
  assert.equal(stage2.stageIndex, 2);
  assert.equal(stage2.showScaffolding, true);
  assert.equal(stage2.showRoofTrusses, true);
  assert.ok(stage2.revealRatio > stage1.revealRatio);

  const stage3 = computeConstructionVisualState({
    key: '0,0',
    q: 0,
    r: 0,
    assetName: 'building-mill',
    turnsRemaining: 0,
    totalTurns: 4,
    kind: 'build',
  });
  assert.equal(stage3.stage, 'complete');
  assert.equal(stage3.stageIndex, 3);
  assert.equal(stage3.revealRatio, 1.0);
  assert.equal(stage3.workerCount, 0);

  // Upgrades keep full building revealRatio=1.0 while showing scaffolding and builder worker
  const upgrade = computeConstructionVisualState({
    key: '1,0',
    q: 1,
    r: 0,
    assetName: 'building-house',
    turnsRemaining: 2,
    totalTurns: 3,
    kind: 'upgrade',
  });
  assert.equal(upgrade.revealRatio, 1.0);
  assert.equal(upgrade.showScaffolding, true);
  assert.equal(upgrade.workerCount, 1);
});

test('resolveBuildingActivityState obeys existing operation status (operating, partial, idle, under_construction)', () => {
  assert.equal(classifyProductiveMechanism('building-mill'), 'windmill');
  assert.equal(classifyProductiveMechanism('building-watermill'), 'watermill');
  assert.equal(classifyProductiveMechanism('dirt-lumber'), 'sawmill');
  assert.equal(classifyProductiveMechanism('building-smelter'), 'smelter');
  assert.equal(classifyProductiveMechanism('building-mine'), 'mine');
  assert.equal(classifyProductiveMechanism('building-port'), 'port');

  const operating = resolveBuildingActivityState({
    key: '0,0',
    assetName: 'building-mill',
    isUnderConstruction: false,
    owner: 'player',
    operationReport: { status: 'operating', effectiveEfficiencyPct: 105 },
  });
  assert.equal(operating.isActive, true);
  assert.ok(operating.activityFactor >= 1.0);

  const partial = resolveBuildingActivityState({
    key: '0,0',
    assetName: 'building-mill',
    isUnderConstruction: false,
    owner: 'player',
    operationReport: { status: 'partial', effectiveEfficiencyPct: 55 },
  });
  assert.equal(partial.isActive, true);
  assert.ok(partial.activityFactor > 0 && partial.activityFactor < operating.activityFactor);

  const idle = resolveBuildingActivityState({
    key: '0,0',
    assetName: 'building-smelter',
    isUnderConstruction: false,
    owner: 'player',
    operationReport: { status: 'idle', effectiveEfficiencyPct: 0 },
  });
  assert.equal(idle.isActive, false);
  assert.equal(idle.activityFactor, 0);

  const under = resolveBuildingActivityState({
    key: '0,0',
    assetName: 'building-mill',
    isUnderConstruction: true,
    owner: 'player',
    operationReport: { status: 'operating', effectiveEfficiencyPct: 100 },
  });
  assert.equal(under.isActive, false);
  assert.equal(under.status, 'under_construction');
});

test('buildLivingWorldPlan creates workers, urban citizens, carts, harbor boats, and work effects from existing state', () => {
  const worldState: HexWorldState = {
    cash: 1000,
    hexes: {
      [hexKey(0, 0)]: { q: 0, r: 0, structureIndex: assetIndex('building-townhall'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(1, 0)]: { q: 1, r: 0, structureIndex: assetIndex('building-market'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(-1, 0)]: { q: -1, r: 0, structureIndex: assetIndex('building-farm'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(0, 1)]: { q: 0, r: 1, structureIndex: assetIndex('building-mine'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(1, -1)]: { q: 1, r: -1, structureIndex: assetIndex('building-mill'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(-1, 1)]: { q: -1, r: 1, structureIndex: assetIndex('building-smelter'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(0, -1)]: { q: 0, r: -1, structureIndex: assetIndex('building-port'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
      [hexKey(0, -2)]: { q: 0, r: -2, structureIndex: assetIndex('water'), orientation: DEFAULT_ROTATION_DEG, owner: 'neutral' },
      [hexKey(2, 0)]: { q: 2, r: 0, structureIndex: assetIndex('building-village'), orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
    },
  };

  const roads: RoadMap = {
    [hexKey(0, 0)]: { q: 0, r: 0, level: 2, owner: 'player' },
    [hexKey(1, 0)]: { q: 1, r: 0, level: 2, owner: 'player' },
  };

  const plan = buildLivingWorldPlan({
    worldState,
    assets: HEX_ASSETS,
    constructions: [
      {
        key: hexKey(2, 0),
        q: 2,
        r: 0,
        assetName: 'building-village',
        turnsRemaining: 3,
        totalTurns: 4,
        kind: 'build',
      },
    ],
    operationsByKey: {
      [hexKey(1, 0)]: { status: 'operating', effectiveEfficiencyPct: 100 },
      [hexKey(-1, 0)]: { status: 'operating', effectiveEfficiencyPct: 100 },
      [hexKey(0, 1)]: { status: 'operating', effectiveEfficiencyPct: 95 },
      [hexKey(1, -1)]: { status: 'operating', effectiveEfficiencyPct: 100 },
      // Idle smelter must NOT spawn smith worker or forge sparks
      [hexKey(-1, 1)]: { status: 'idle', effectiveEfficiencyPct: 0 },
      [hexKey(0, -1)]: { status: 'operating', effectiveEfficiencyPct: 100 },
    },
    roads,
    season: 'autumn',
  });

  // Village under construction has stage 1 (25%) and builder workers
  assert.equal(plan.constructionsByKey.get(hexKey(2, 0))?.stage, 'framing');
  assert.ok(plan.workers.some((w) => w.role === 'builder' && w.tileKey === hexKey(2, 0)));

  // Active productive sites have matching roles; idle smelter does not
  assert.ok(plan.workers.some((w) => w.role === 'farmer'));
  assert.ok(plan.workers.some((w) => w.role === 'miner'));
  assert.ok(plan.workers.some((w) => w.role === 'miller'));
  assert.ok(plan.workers.some((w) => w.role === 'porter'));
  assert.equal(plan.workers.some((w) => w.role === 'smith' && w.tileKey === hexKey(-1, 1)), false);
  assert.equal(plan.activitiesByKey.get(hexKey(-1, 1))?.isActive, false);

  // Urban citizens, road carts, and coastal port boats with open sea loop
  assert.ok(plan.citizens.length > 0);
  assert.ok(plan.carts.length > 0);
  assert.ok(plan.boats.length >= 2);
  assert.equal(plan.boats.some((b) => b.canSailLoop), true);
  assert.ok(plan.workDust.some((d) => d.kind === 'mine_dust'));
  assert.ok(plan.workDust.some((d) => d.kind === 'harvest_chaff'));
});

test('trajectory evaluators and LOD culling produce finite, bounded poses without allocations', () => {
  assert.equal(resolveLivingLodTier(10 * 10, 15, 30), 'full');
  assert.equal(resolveLivingLodTier(20 * 20, 15, 30), 'throttled');
  assert.equal(resolveLivingLodTier(35 * 35, 15, 30), 'culled');

  assert.equal(shouldUpdateThrottledEntity(1, 0, 'full'), true);
  assert.equal(shouldUpdateThrottledEntity(1, 0, 'culled'), false);
  const throttledUpdates = [0, 1, 2, 3, 4, 5].filter((f) =>
    shouldUpdateThrottledEntity(f, 0, 'throttled')
  );
  assert.equal(throttledUpdates.length, 2);

  const pose: AgentPose = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    bobY: 0,
    actionSwing: 0,
    isWorkingPause: false,
  };
  const sameRef = evaluateRouteAgentPose(0, 0, 2, 0, 0.4, 0.2, 0, 1.5, pose);
  assert.strictEqual(sameRef, pose);
  assert.ok(Number.isFinite(pose.x) && pose.x >= 0 && pose.x <= 2);

  const workerAnchor = {
    id: 'w1',
    tileKey: '0,0',
    role: 'farmer' as const,
    x: 0,
    z: 0,
    baseY: 0.41,
    ax: -0.3,
    az: 0.2,
    bx: 0.3,
    bz: 0.2,
    cx: 0.1,
    cz: -0.2,
    speed: 0.2,
    phase: 0,
    tunicColorHex: 0x6b8e4e,
    accentColorHex: 0xe6c87a,
    carriesLoad: false,
    workAction: 'harvest' as const,
  };
  evaluateWorkerLoopPose(workerAnchor, 2.5, pose);
  assert.ok(Number.isFinite(pose.x) && Number.isFinite(pose.z) && Number.isFinite(pose.yaw));

  const boatPose: BoatPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, sailScale: 1 };
  evaluateHarborBoatPose(
    {
      id: 'b1',
      tileKey: '0,-1',
      x: 0,
      z: -1,
      dockX: 0,
      dockZ: -1,
      seaX: 0,
      seaZ: -3,
      waterY: 0.3,
      phase: 0,
      speed: 0.1,
      hullColorHex: 0x6b4423,
      sailColorHex: 0xf8f0dc,
      isMerchantCog: true,
      canSailLoop: true,
    },
    4.0,
    0.5,
    boatPose
  );
  assert.ok(Number.isFinite(boatPose.x) && Number.isFinite(boatPose.y) && Number.isFinite(boatPose.yaw));
  assert.ok(boatPose.sailScale >= 0.5 && boatPose.sailScale <= 1.0);
});
