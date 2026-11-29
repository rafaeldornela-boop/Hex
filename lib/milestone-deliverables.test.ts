import test from 'node:test';
import assert from 'node:assert/strict';

import { HEX_ASSETS } from './repo-data';
import { hexKey, type HexWorldState, type PlacedHex } from './hex-engine';
import {
  GAME_RUNTIME_CONFIG,
  isAutonomousAiEnabled,
  setAutonomousAiEnabled,
} from './game-config';
import {
  advanceKingdomTurn,
  createStarterKingdomState,
  deserializeKingdomState,
  getKingdomEconomy,
  getKingdomHexFortification,
  getKingdomMilitaryLogistics,
  getKingdomTerritoryCapacity,
  selectResearchDoctrineInKingdom,
  serializeKingdomState,
} from './kingdom-engine';
import {
  TECH_DOCTRINE_GROUPS,
  canChooseDoctrine,
  chooseResearchDoctrine,
  createInitialResearchState,
  estimateTechTurns,
  getTechModifiers,
} from './tech-engine';
import { BUILDING_UPGRADE_TREES } from './building-upgrade-engine';
import { BUILDING_MODULES } from './building-modules-engine';
import { createInitialExplorationState, evaluateExploration } from './exploration-engine';
import {
  computeFactionMilitaryPower,
  computeMilitaryUpkeepDiscountPct,
  evaluateFactionLogistics,
  evaluateHexFortification,
  getDefensiveStructureRoleLabel,
  getStructureObservationRange,
  type UnitEntity,
} from './military-engine';

function idxOf(assetName: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === assetName);
  assert.ok(idx >= 0, `Asset not found: ${assetName}`);
  return idx;
}

function makeTile(
  q: number,
  r: number,
  assetName: string,
  owner: string,
  extra: Partial<PlacedHex> = {}
): PlacedHex {
  return {
    q,
    r,
    orientation: 90,
    structureIndex: idxOf(assetName),
    owner,
    terrainType: extra.terrainType ?? 'plains',
    level: extra.level ?? 1,
    modules: extra.modules,
    ...extra,
  };
}

function makeWorld(hexes: PlacedHex[]): HexWorldState {
  const map: Record<string, PlacedHex> = {};
  for (const h of hexes) {
    map[hexKey(h.q, h.r)] = h;
  }
  return {
    seed: 1,
    worldCols: 16,
    worldRows: 16,
    cash: 1200,
    hexes: map,
  };
}

// ============================================================================
// ENTREGA 1 — SUSPENSÃO TEMPORÁRIA DAS IAS + INTEGRIDADE DOS SISTEMAS
// ============================================================================

test('Entrega 1: autonomous AI is disabled by default via centralized config and freezes all AI state across turns', () => {
  assert.equal(GAME_RUNTIME_CONFIG.autonomousAiEnabled, false);
  assert.equal(isAutonomousAiEnabled(), false);
  assert.equal(isAutonomousAiEnabled(true), true);

  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const aiOwnerIds = new Set(state.factions.map((f) => f.id));

  const snapshotAiFactions = () =>
    state.factions.map((f) => ({
      id: f.id,
      cash: f.cash,
      relation: f.relation,
      stance: f.stance,
      resources: { ...f.resources },
      unlockedTechs: [...(f.unlockedTechs ?? [])],
    }));

  const snapshotAiTiles = () =>
    Object.values(state.worldState.hexes)
      .filter((h) => h.owner && aiOwnerIds.has(h.owner))
      .map((h) => `${h.q},${h.r}:${h.owner}:${h.structureIndex}:L${h.level ?? 1}`)
      .sort();

  const snapshotAiUnits = () =>
    state.units
      .filter((u) => aiOwnerIds.has(u.owner))
      .map((u) => `${u.id}:${u.owner}:${u.q},${u.r}:hp${u.hp}:m${u.movedThisTurn}`)
      .sort();

  const initialFactions = snapshotAiFactions();
  const initialAiTiles = snapshotAiTiles();
  const initialAiUnits = snapshotAiUnits();
  const initialDiplomacy = JSON.stringify(state.diplomacyByFactionId);
  const initialTrade = JSON.stringify(state.interfactionTrade);

  assert.ok(initialFactions.length >= 2, 'AI faction data must remain intact');
  assert.ok(initialAiTiles.length > 0, 'AI territory tiles must remain on the map');

  const initialTurn = state.turn;
  const initialResearchProgress = state.research.progressScience;
  const initialPlayerCash = state.worldState.cash;

  for (let i = 0; i < 6; i++) {
    const cleanState = { ...state, activeEvent: null };
    const res = advanceKingdomTurn(cleanState, HEX_ASSETS);
    state = res.nextState;
  }

  // AI state must be 100% immutable while autonomous AI is paused
  assert.deepEqual(snapshotAiFactions(), initialFactions);
  assert.deepEqual(snapshotAiTiles(), initialAiTiles);
  assert.deepEqual(snapshotAiUnits(), initialAiUnits);
  assert.equal(JSON.stringify(state.diplomacyByFactionId), initialDiplomacy);
  assert.equal(JSON.stringify(state.interfactionTrade), initialTrade);

  // Player systems MUST keep advancing normally
  assert.equal(state.turn, initialTurn + 6);
  assert.notEqual(state.worldState.cash, initialPlayerCash);
  assert.ok(
    state.research.progressScience > initialResearchProgress ||
      state.research.unlocked.length > 0,
    'Player research must keep progressing while AI is paused'
  );
});

test('Entrega 1: autonomous AI can be re-enabled cleanly via centralized toggle or per-turn override', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  const initialAiCashTotal = starter.factions.reduce((sum, f) => sum + f.cash, 0);

  let enabledState = starter;
  for (let i = 0; i < 3; i++) {
    enabledState = advanceKingdomTurn(
      { ...enabledState, activeEvent: null },
      HEX_ASSETS,
      { autonomousAiEnabled: true }
    ).nextState;
  }
  const laterAiCashTotal = enabledState.factions.reduce((sum, f) => sum + f.cash, 0);
  assert.notEqual(
    laterAiCashTotal,
    initialAiCashTotal,
    'When re-enabled, AI factions resume normal turn simulation'
  );

  setAutonomousAiEnabled(true);
  assert.equal(isAutonomousAiEnabled(), true);
  setAutonomousAiEnabled(false);
  assert.equal(isAutonomousAiEnabled(), false);
});

// ============================================================================
// ENTREGA 2 — CONHECIMENTO, DOUTRINAS, UNIVERSIDADE E PREFEITURA
// ============================================================================

test('Entrega 2: University Lv I-III, academic modules, and Townhall Lv III reach & regional cohesion', () => {
  const uniTree = BUILDING_UPGRADE_TREES['building-wizard-tower'];
  assert.ok(uniTree);
  assert.equal(uniTree.maxLevel, 3);
  assert.ok(uniTree.tiers[3].productionMultiplier > uniTree.tiers[2].productionMultiplier);
  assert.ok((uniTree.tiers[3].urbanQualityBonus ?? 0) >= 3);

  const uniModules = Object.values(BUILDING_MODULES)
    .filter((m) => m.compatibleAssets.includes('building-wizard-tower'))
    .map((m) => m.id);
  assert.ok(uniModules.includes('acad_library'));
  assert.ok(uniModules.includes('acad_scriptorium'));
  assert.ok(uniModules.includes('acad_observatory'));
  assert.ok(uniModules.includes('acad_chancery'));

  const baseState = createStarterKingdomState(HEX_ASSETS, 42026);
  const worldLv1 = makeWorld([
    makeTile(0, 0, 'building-castle', 'player', { level: 1 }),
    makeTile(1, 0, 'building-townhall', 'player', { level: 1 }),
    makeTile(0, 1, 'building-wizard-tower', 'player', { level: 1 }),
    makeTile(-1, 1, 'building-village', 'player', { level: 1 }),
  ]);
  const worldLv3 = makeWorld([
    makeTile(0, 0, 'building-castle', 'player', { level: 1 }),
    makeTile(1, 0, 'building-townhall', 'player', { level: 3 }),
    makeTile(0, 1, 'building-wizard-tower', 'player', {
      level: 3,
      modules: ['acad_library', 'acad_chancery'],
    }),
    makeTile(-1, 1, 'building-village', 'player', { level: 1 }),
  ]);

  const stateLv1 = {
    ...baseState,
    worldState: worldLv1,
    playerCapital: { q: 0, r: 0 },
    population: 60,
  };
  const stateLv3 = {
    ...baseState,
    worldState: worldLv3,
    playerCapital: { q: 0, r: 0 },
    population: 60,
  };

  const capLv1 = getKingdomTerritoryCapacity(stateLv1, HEX_ASSETS);
  const capLv3 = getKingdomTerritoryCapacity(stateLv3, HEX_ASSETS);
  assert.ok(
    capLv3.capacity > capLv1.capacity,
    'Lv III Townhall + University Chancery expands territory capacity'
  );
  assert.ok(
    capLv3.maxAnchorReach >= capLv1.maxAnchorReach + 1,
    'Townhall Lv III grants +1 administrative reach'
  );

  const econLv1 = getKingdomEconomy(stateLv1, HEX_ASSETS);
  const econLv3 = getKingdomEconomy(stateLv3, HEX_ASSETS);
  assert.ok(
    econLv3.scienceNet > econLv1.scienceNet,
    'Lv III University + Library boosts science production'
  );

  assert.ok(econLv3.regionalSummary, 'Regional specialization summary is computed on economy breakdown');
  const profiles = Object.values(econLv3.regionalSummary.cityProfilesById);
  assert.ok(profiles.length > 0);
  assert.ok(
    econLv3.regionalBonusGold > 0 ||
      econLv3.regionalBonusScience > 0 ||
      profiles.some((p) => p.localProductionBonusPct > 0 || p.badges.length > 0),
    'Townhall + University produce meaningful regional cohesion / academic aura'
  );
});

test('Entrega 2: mutually exclusive Tech Doctrines enforce prerequisites, lock-in, ETA calculation, and save compatibility', () => {
  assert.equal(TECH_DOCTRINE_GROUPS.length, 4);

  // Cannot pick agrarian doctrine before unlocking agriculture
  let research = createInitialResearchState();
  const lockedCheck = canChooseDoctrine(research, 'agrarian_doctrine', 'agrarian_granaries');
  assert.equal(lockedCheck.ok, false);

  // Unlock agriculture, construction, and military; pick agrarian_granaries
  research = { ...research, unlocked: ['agriculture', 'construction', 'military'] };
  const pick1 = chooseResearchDoctrine(research, 'agrarian_doctrine', 'agrarian_granaries');
  assert.equal(pick1.chosen, true);
  research = pick1.nextResearch;
  assert.equal(research.chosenDoctrines?.agrarian_doctrine, 'agrarian_granaries');

  // Cannot switch to opposing option in the same group
  const opposePick = chooseResearchDoctrine(research, 'agrarian_doctrine', 'rural_colonization');
  assert.equal(opposePick.chosen, false);

  // Check bounded modifiers applied
  const modsGranaries = getTechModifiers(research.unlocked, research.chosenDoctrines);
  assert.ok(modsGranaries.foodStorageMultiplier > 1);
  assert.ok(modsGranaries.climateResilienceBonus > 0);

  // Compare civic_charters vs guild_mastery
  const pickCivic = chooseResearchDoctrine(research, 'civic_doctrine', 'civic_charters').nextResearch;
  const pickGuild = chooseResearchDoctrine(research, 'civic_doctrine', 'guild_mastery').nextResearch;
  const modsCivic = getTechModifiers(pickCivic.unlocked, pickCivic.chosenDoctrines);
  const modsGuild = getTechModifiers(pickGuild.unlocked, pickGuild.chosenDoctrines);
  assert.ok(modsCivic.territorialCapacityBonus > modsGuild.territorialCapacityBonus);
  assert.ok(modsCivic.anchorReachBonus >= 1);
  assert.ok(modsGuild.maintenanceMultiplier < modsCivic.maintenanceMultiplier);

  // Verify estimateTechTurns helper (cost, scienceNetPerTurn, currentProgress)
  assert.equal(estimateTechTurns(20, 4, 4), 4);
  assert.equal(estimateTechTurns(20, 4, 20), 0);
  assert.equal(estimateTechTurns(20, 0, 0), null);

  // Full kingdom wrapper + serialize/deserialize round-trip
  let kingdom = createStarterKingdomState(HEX_ASSETS, 42026);
  kingdom = {
    ...kingdom,
    research: {
      ...kingdom.research,
      unlocked: ['agriculture', 'military'],
      progressScience: 9,
    },
  };
  const kingdomChoice = selectResearchDoctrineInKingdom(
    kingdom,
    'defense_doctrine',
    'frontier_fortresses'
  );
  assert.equal(kingdomChoice.selected, true);
  assert.equal(
    kingdomChoice.nextState.research.chosenDoctrines?.defense_doctrine,
    'frontier_fortresses'
  );

  const rawSave = serializeKingdomState(kingdomChoice.nextState);
  const loaded = deserializeKingdomState(rawSave, HEX_ASSETS.length);
  assert.ok(loaded);
  assert.equal(loaded.research.chosenDoctrines?.defense_doctrine, 'frontier_fortresses');
  assert.equal(loaded.research.progressScience, 9);

  // Backward compatibility: legacy save without chosenDoctrines loads cleanly
  const legacyObj = JSON.parse(rawSave);
  delete legacyObj.research.chosenDoctrines;
  const loadedLegacy = deserializeKingdomState(JSON.stringify(legacyObj), HEX_ASSETS.length);
  assert.ok(loadedLegacy);
  assert.deepEqual(loadedLegacy.research.chosenDoctrines, {});
});

// ============================================================================
// ENTREGA 3 — DEFESA E PODER TERRITORIAL (PAPÉIS DISTINTOS)
// ============================================================================

test('Entrega 3: all 7 defensive/civic structures have distinct strategic roles, observation ranges, and upkeep logistics', () => {
  const expectedRoleAssets = [
    'building-tower',
    'building-wall',
    'building-walls',
    'unit-wall-tower',
    'building-archery',
    'building-castle',
    'building-townhall',
  ];
  const labels = new Set<string>();
  for (const asset of expectedRoleAssets) {
    const label = getDefensiveStructureRoleLabel(asset);
    assert.ok(label && label.length > 0, `Missing tactical role label for ${asset}`);
    labels.add(label);
  }
  assert.equal(
    labels.size,
    expectedRoleAssets.length,
    'Every defensive structure must have a distinct role label'
  );

  // 1. Torre de Guarda: observation range scales with level, mountain terrain, beacon module, and frontier_fortresses doctrine
  const rangeLv1Grass = getStructureObservationRange({
    tile: makeTile(0, 0, 'building-tower', 'player', { level: 1, terrainType: 'plains' }),
    assetName: 'building-tower',
  });
  const rangeLv3MountainBeacon = getStructureObservationRange({
    tile: makeTile(0, 0, 'building-tower', 'player', {
      level: 3,
      terrainType: 'mountain',
      modules: ['mil_beacon'],
    }),
    assetName: 'building-tower',
    unlockedTechs: ['military'],
    chosenDoctrines: { defense_doctrine: 'frontier_fortresses' },
  });
  assert.equal(rangeLv1Grass, 2);
  assert.ok(rangeLv3MountainBeacon >= 6, `Expected >= 6 observation range, got ${rangeLv3MountainBeacon}`);

  // Confirm exploration-engine uses chosenDoctrines watchtowerRangeBonus
  const watchWorld = makeWorld([
    makeTile(0, 0, 'building-castle', 'player', { level: 1 }),
    makeTile(3, 0, 'building-tower', 'player', { level: 2 }),
    makeTile(6, 0, 'grass', 'neutral'),
  ]);
  const initialExplore = createInitialExplorationState([
    { q: 0, r: 0 },
    { q: 3, r: 0 },
  ]);
  const exploreBase = evaluateExploration({
    exploration: initialExplore,
    worldState: watchWorld,
    q: 6,
    r: 0,
    unlockedTechs: ['military'],
  });
  const exploreDoctrine = evaluateExploration({
    exploration: initialExplore,
    worldState: watchWorld,
    q: 6,
    r: 0,
    unlockedTechs: ['military'],
    chosenDoctrines: { defense_doctrine: 'frontier_fortresses' },
  });
  assert.ok(
    exploreDoctrine.effectiveRange > exploreBase.effectiveRange,
    'Frontier Fortresses doctrine extends watchtower exploration radius'
  );

  // 2. Paliçada (perimeter cover for adjacent housing/village) vs Muralha (heavy siege mitigation + chokepoint)
  const palisadeWorld = makeWorld([
    makeTile(0, 0, 'building-village', 'player', { level: 1 }),
    makeTile(1, 0, 'building-wall', 'player', { level: 2 }),
    makeTile(3, 0, 'building-walls', 'player', { level: 3, modules: ['mil_gatehouse'] }),
  ]);
  const villageFort = evaluateHexFortification({
    worldState: palisadeWorld,
    assets: HEX_ASSETS,
    units: [],
    q: 0,
    r: 0,
  });
  const wallsFort = evaluateHexFortification({
    worldState: palisadeWorld,
    assets: HEX_ASSETS,
    units: [],
    q: 3,
    r: 0,
    roads: { [hexKey(3, 0)]: 2 },
  });
  assert.ok(
    villageFort.neighborBastionAura >= 2,
    'Palisade gives perimeter cover to adjacent settlement'
  );
  assert.ok(
    (wallsFort.siegeMitigationPct ?? 0) >= 40,
    'Lv III Muralha with Gatehouse provides strong siege mitigation'
  );
  assert.ok(wallsFort.totalDefenseScore > villageFort.totalDefenseScore);

  // 3. Bastião de Ferro Lv I-III: forward supply hub + border bonus + Lv III territorial capacity
  const bastionTree = BUILDING_UPGRADE_TREES['unit-wall-tower'];
  assert.ok(bastionTree && bastionTree.maxLevel === 3);

  const frontierWorld = makeWorld([
    makeTile(0, 0, 'building-castle', 'player', { level: 1 }),
    makeTile(4, 0, 'unit-wall-tower', 'player', { level: 3 }),
    makeTile(5, 0, 'building-castle', 'iron_clan', { level: 1 }),
  ]);
  const bastionFort = evaluateHexFortification({
    worldState: frontierWorld,
    assets: HEX_ASSETS,
    units: [],
    q: 4,
    r: 0,
  });
  assert.ok((bastionFort.supplyHubReach ?? 0) >= 2);
  assert.equal(bastionFort.isBorderFrontier, true);
  assert.ok(
    bastionFort.notesPt.some((n) => n.toLowerCase().includes('fronteira')),
    'Bastion on enemy frontier receives frontier bonus note'
  );

  // 4. Quartel Lv I-III + Armaria: military upkeep discount + Standing Army doctrine
  const barracksWorld = makeWorld([
    makeTile(0, 0, 'building-castle', 'player', { level: 1 }),
    makeTile(1, 0, 'building-archery', 'player', { level: 3, modules: ['mil_armory'] }),
    makeTile(2, 0, 'building-archery', 'player', { level: 2, modules: ['mil_armory'] }),
  ]);
  const discountBase = computeMilitaryUpkeepDiscountPct({
    worldState: barracksWorld,
    assets: HEX_ASSETS,
    owner: 'player',
  });
  assert.ok(discountBase >= 20 && discountBase <= 35, `Expected 20..35% upkeep discount, got ${discountBase}`);

  const testUnits: UnitEntity[] = [
    {
      id: 'u1',
      type: 'knight',
      owner: 'player',
      q: 1,
      r: 0,
      hp: 24,
      maxHp: 24,
      movedThisTurn: false,
    },
    {
      id: 'u2',
      type: 'infantry',
      owner: 'player',
      q: 2,
      r: 0,
      hp: 18,
      maxHp: 18,
      movedThisTurn: false,
    },
  ];
  const powerNoBarracks = computeFactionMilitaryPower(
    makeWorld([makeTile(0, 0, 'building-castle', 'player')]),
    testUnits,
    HEX_ASSETS,
    'player',
    ['military']
  );
  const powerWithBarracks = computeFactionMilitaryPower(
    barracksWorld,
    testUnits,
    HEX_ASSETS,
    'player',
    ['military'],
    undefined,
    undefined,
    { defense_doctrine: 'standing_army' }
  );
  assert.ok(
    powerWithBarracks.unitMaintenanceGold < powerNoBarracks.unitMaintenanceGold,
    'Barracks + Armory + Standing Army reduce real military gold upkeep'
  );
  assert.ok(
    powerWithBarracks.upkeepDiscountPct > 0,
    'Military power report exposes active upkeepDiscountPct'
  );

  // 5. Prefeitura acts as a civic supply hub
  const townhallWorld = makeWorld([
    makeTile(0, 0, 'building-townhall', 'player', { level: 2 }),
  ]);
  const townhallFort = evaluateHexFortification({
    worldState: townhallWorld,
    assets: HEX_ASSETS,
    units: [],
    q: 0,
    r: 0,
  });
  assert.ok((townhallFort.supplyHubReach ?? 0) >= 3);

  const logistics = evaluateFactionLogistics({
    worldState: townhallWorld,
    assets: HEX_ASSETS,
    owner: 'player',
    units: [
      {
        id: 'u-th',
        type: 'infantry',
        owner: 'player',
        q: 1,
        r: 0,
        hp: 18,
        maxHp: 18,
        movedThisTurn: false,
      },
    ],
    roads: {},
  });
  assert.equal(logistics.suppliedCount, 1);

  // 6. Kingdom wrapper returns valid FortificationReport for starter seat
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  const capitalCoord = starter.playerCapital ?? { q: 0, r: 0 };
  const capFort = getKingdomHexFortification(
    starter,
    capitalCoord.q,
    capitalCoord.r,
    HEX_ASSETS
  );
  assert.ok(capFort.totalDefenseScore >= 0);
  assert.ok(capFort.roleLabelPt);
  assert.ok(getKingdomMilitaryLogistics(starter, HEX_ASSETS).totalUnits >= 0);
});
