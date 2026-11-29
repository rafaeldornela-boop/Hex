import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEnvDeltaSec,
  computeRiverFlowAndCoastMetadata,
  computeShouldAnimateAtRest,
  computeWindState,
  resolveEnvAnimationFlags,
  resolveEnvironmentalQualityBudget,
  selectPrioritizedAnchors,
} from './env-animation-engine';
import { HEX_ASSETS } from './repo-data';
import { DEFAULT_ROTATION_DEG, axialToWorld, hexKey, type HexWorldState } from './hex-engine';
import { AXIAL_DIRECTIONS } from './territory-engine';
import { localEdgeToWorldDirection } from './river-pieces';

function assetIndex(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `Expected asset ${name} in HEX_ASSETS`);
  return idx;
}

test('computeWindState yields normalized coherent wind that intensifies during rain and storm', () => {
  const clearSpring = computeWindState(10, 'spring', 'clear');
  const rainSpring = computeWindState(10, 'spring', 'rain');
  const stormSpring = computeWindState(10, 'spring', 'storm');
  const droughtSummer = computeWindState(10, 'summer', 'drought_weather');

  assert.ok(Math.abs(Math.hypot(clearSpring.dirX, clearSpring.dirZ) - 1) < 1e-6);
  assert.ok(Math.abs(Math.hypot(stormSpring.dirX, stormSpring.dirZ) - 1) < 1e-6);
  assert.ok(rainSpring.speed > clearSpring.speed);
  assert.ok(stormSpring.speed > rainSpring.speed);
  assert.ok(stormSpring.amplitude > rainSpring.amplitude);
  assert.ok(rainSpring.amplitude > clearSpring.amplitude);
  assert.ok(droughtSummer.amplitude < clearSpring.amplitude);
});

test('resolveEnvironmentalQualityBudget scales smoothly across desktop, mobile, and software tiers', () => {
  const desktop = resolveEnvironmentalQualityBudget('desktop-high');
  const mobileBal = resolveEnvironmentalQualityBudget('mobile-balanced');
  const mobileLow = resolveEnvironmentalQualityBudget('mobile-low');
  const software = resolveEnvironmentalQualityBudget('software');

  assert.ok(desktop.maxRainStreaks > mobileBal.maxRainStreaks);
  assert.ok(mobileBal.maxRainStreaks > mobileLow.maxRainStreaks);
  assert.ok(desktop.maxWaterRipples > mobileBal.maxWaterRipples);
  assert.ok(mobileBal.maxSmoke > mobileLow.maxSmoke);
  assert.ok(desktop.maxWorkers > mobileBal.maxWorkers);
  assert.ok(mobileBal.maxWorkers > mobileLow.maxWorkers);
  assert.ok(desktop.maxCitizens > mobileLow.maxCitizens);
  assert.ok(desktop.maxCarts > mobileLow.maxCarts);
  assert.ok(desktop.maxBoats > mobileLow.maxBoats);
  assert.ok(desktop.livingCullDistance > mobileLow.livingCullDistance);
  assert.equal(desktop.waterShaderDetail, 2);
  assert.equal(mobileLow.waterShaderDetail, 1);
  assert.equal(software.waterShaderDetail, 1);
});

test('resolveEnvAnimationFlags separates reduceAnimations and reduceEffects cleanly', () => {
  const normal = resolveEnvAnimationFlags({ reduceAnimations: false, reduceEffects: false });
  assert.equal(normal.animateWater, true);
  assert.equal(normal.animateFoliage, true);
  assert.equal(normal.showWeatherParticles, true);
  assert.equal(normal.showSmoke, true);
  assert.equal(normal.animateBuildingMechanisms, true);
  assert.equal(normal.animateLivingAgents, true);
  assert.equal(normal.animateBoats, true);
  assert.equal(normal.showWorkEffects, true);
  assert.equal(normal.showForgeGlow, true);

  const noAnim = resolveEnvAnimationFlags({ reduceAnimations: true, reduceEffects: false });
  assert.equal(noAnim.animateWater, false);
  assert.equal(noAnim.animateFoliage, false);
  assert.equal(noAnim.animateBanners, false);
  assert.equal(noAnim.animateUnitsAndMarkers, false);
  assert.equal(noAnim.animateWeatherMotion, false);
  assert.equal(noAnim.showLightOrbs, true);
  assert.equal(noAnim.animateLightFlicker, false);
  assert.equal(noAnim.showBurstEffects, true);
  assert.equal(noAnim.animateBuildingMechanisms, false);
  assert.equal(noAnim.animateLivingAgents, false);
  assert.equal(noAnim.animateBoats, false);
  assert.equal(noAnim.showWorkEffects, false);
  assert.equal(noAnim.showForgeGlow, true);

  const noFx = resolveEnvAnimationFlags({ reduceAnimations: false, reduceEffects: true });
  assert.equal(noFx.animateWater, true);
  assert.equal(noFx.animateFoliage, true);
  assert.equal(noFx.animateBanners, true);
  assert.equal(noFx.animateUnitsAndMarkers, true);
  assert.equal(noFx.showWeatherParticles, false);
  assert.equal(noFx.showWaterRainRipples, false);
  assert.equal(noFx.showSmoke, false);
  assert.equal(noFx.showLightOrbs, false);
  assert.equal(noFx.showBurstEffects, false);
  assert.equal(noFx.animateBuildingMechanisms, true);
  assert.equal(noFx.animateLivingAgents, true);
  assert.equal(noFx.animateBoats, true);
  assert.equal(noFx.showWorkEffects, false);
  assert.equal(noFx.showForgeGlow, false);
});

test('computeShouldAnimateAtRest keeps idle loop running on playing/title unless hidden or both reduced', () => {
  assert.equal(
    computeShouldAnimateAtRest({
      isHidden: false,
      gameState: 'playing',
      reduceAnimations: false,
      reduceEffects: false,
      isSceneActive: false,
    }),
    true
  );
  assert.equal(
    computeShouldAnimateAtRest({
      isHidden: false,
      gameState: 'playing',
      reduceAnimations: true,
      reduceEffects: false,
      isSceneActive: false,
    }),
    true
  );
  assert.equal(
    computeShouldAnimateAtRest({
      isHidden: false,
      gameState: 'playing',
      reduceAnimations: true,
      reduceEffects: true,
      isSceneActive: false,
    }),
    false
  );
  assert.equal(
    computeShouldAnimateAtRest({
      isHidden: true,
      gameState: 'playing',
      reduceAnimations: false,
      reduceEffects: false,
      isSceneActive: true,
    }),
    false
  );
  assert.equal(
    computeShouldAnimateAtRest({
      isHidden: false,
      gameState: 'paused',
      reduceAnimations: false,
      reduceEffects: false,
      isSceneActive: false,
    }),
    false
  );
});

test('computeEnvDeltaSec preserves real-time animation cadence under throttled mobile/software frames', () => {
  assert.ok(Math.abs(computeEnvDeltaSec(0.085, true, 80) - 0.085) < 1e-6);
  assert.ok(Math.abs(computeEnvDeltaSec(0.055, false, 55) - 0.055) < 1e-6);
  assert.equal(computeEnvDeltaSec(1.2, true, 80), 0.25);
  assert.equal(computeEnvDeltaSec(0.2, false, 0), 0.06);
});

test('selectPrioritizedAnchors selects nearest anchors in camera focus without allocating new output array', () => {
  const candidates = [
    { id: 'far-west', x: -30, z: 0 },
    { id: 'near-center', x: 1, z: 1 },
    { id: 'mid-east', x: 8, z: 0 },
    { id: 'near-front', x: 0, z: -2 },
    { id: 'far-south', x: 0, z: 28 },
  ];
  const out: typeof candidates = [];
  const res = selectPrioritizedAnchors(candidates, 0, 0, 0, -1, 2, out);
  assert.strictEqual(res, out);
  assert.equal(res.length, 2);
  const ids = res.map((a) => a.id).sort();
  assert.deepEqual(ids, ['near-center', 'near-front']);
});

test('computeRiverFlowAndCoastMetadata computes downhill flow toward mouth and exact local coast edge bits', () => {
  const grassIdx = assetIndex('grass');
  const waterIdx = assetIndex('water');
  const riverStartIdx = assetIndex('river-start');
  const riverStraightIdx = assetIndex('river-straight');
  const riverEndIdx = assetIndex('river-end');

  // Chain along axial dir 0 (q+1, r-1): source (0,0) -> straight (1,-1) -> mouth (2,-2) -> open sea (3,-3)
  const worldState: HexWorldState = {
    cash: 1000,
    hexes: {
      [hexKey(0, 0)]: { q: 0, r: 0, structureIndex: riverStartIdx, orientation: DEFAULT_ROTATION_DEG, owner: 'neutral' },
      [hexKey(1, -1)]: { q: 1, r: -1, structureIndex: riverStraightIdx, orientation: DEFAULT_ROTATION_DEG, owner: 'neutral' },
      [hexKey(2, -2)]: { q: 2, r: -2, structureIndex: riverEndIdx, orientation: DEFAULT_ROTATION_DEG, owner: 'neutral' },
      [hexKey(3, -3)]: { q: 3, r: -3, structureIndex: waterIdx, orientation: 150, owner: 'neutral' },
      // Land tile at dir 2 from (3,-3) -> (2,-3), and dir 3 -> (2,-2 is river, so use dir 5 -> (4,-3))
      [hexKey(4, -3)]: { q: 4, r: -3, structureIndex: grassIdx, orientation: DEFAULT_ROTATION_DEG, owner: 'player' },
    },
  };

  const meta = computeRiverFlowAndCoastMetadata(worldState, HEX_ASSETS);
  const p0 = axialToWorld(0, 0);
  const p3 = axialToWorld(3, -3);
  const expectedDx = p3.x - p0.x;
  const expectedDz = p3.z - p0.z;

  const m0 = meta.get(hexKey(0, 0))!;
  const m1 = meta.get(hexKey(1, -1))!;
  const m2 = meta.get(hexKey(2, -2))!;
  const mSea = meta.get(hexKey(3, -3))!;

  assert.equal(m0.isRiver, true);
  assert.equal(m1.isRiver, true);
  assert.equal(m2.isRiver, true);
  assert.equal(mSea.isRiver, false);

  // Downstream dot product should align with source->sea vector
  assert.ok(m0.flowX * expectedDx + m0.flowZ * expectedDz > 0.5);
  assert.ok(m1.flowX * expectedDx + m1.flowZ * expectedDz > 0.5);
  assert.ok(m2.flowX * expectedDx + m2.flowZ * expectedDz > 0.5);

  // Sea tile (3,-3) has grass neighbor at world dir 5 (4,-3) -> verify its local edge bit matches
  let expectedSeaMask = 0;
  for (let localEdge = 0; localEdge < 6; localEdge++) {
    if (localEdgeToWorldDirection(localEdge, 150) === 5) {
      expectedSeaMask |= 1 << localEdge;
    }
  }
  assert.equal(mSea.coastMask, expectedSeaMask);
  assert.ok(AXIAL_DIRECTIONS.length === 6);
});
