import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceExplorationTurn,
  bootstrapExplorationFromWorld,
  createInitialExplorationState,
  evaluateExploration,
  getHexVisibility,
  startExploration,
  type ExplorationState,
} from './exploration-engine';
import {
  advanceKingdomTurn,
  createSandboxKingdomState,
  createStarterKingdomState,
  deserializeKingdomState,
  evaluateExplorationInKingdom,
  getKingdomEconomy,
  getKingdomExplorationRangeSummary,
  getKingdomObservationRangeBonus,
  serializeKingdomState,
  startExplorationInKingdom,
  type KingdomState,
} from './kingdom-engine';
import { hexKey, type AxialCoord, type HexWorldState } from './hex-engine';
import { axialDistance, getAxialNeighbors } from './territory-engine';
import { getStructureObservationRange } from './military-engine';
import { MIN_KINGDOM_POPULATION } from './population-engine';
import { openInternationalRoute, createInitialInterfactionTradeState } from './interfaction-trade-engine';
import { HEX_ASSETS } from './repo-data';
import { setAutonomousAiEnabled, isAutonomousAiEnabled } from './game-config';

function assetIndex(name: string): number {
  const idx = HEX_ASSETS.findIndex((a) => a.name === name);
  assert.ok(idx >= 0, `asset ${name} must exist`);
  return idx;
}

function findUnrevealedCoordAtDistance(
  state: KingdomState,
  targetDistance: number
): AxialCoord | null {
  const revealed = state.exploration.revealedKeys;
  const revealedSet = new Set(revealed);
  const revealedTiles = revealed
    .map((k) => state.worldState.hexes[k])
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  for (const tile of Object.values(state.worldState.hexes)) {
    const key = hexKey(tile.q, tile.r);
    if (revealedSet.has(key) || tile.owner === 'player') continue;
    let minD = Infinity;
    for (const rev of revealedTiles) {
      const d = axialDistance({ q: rev.q, r: rev.r }, { q: tile.q, r: tile.r });
      if (d < minD) minD = d;
    }
    if (minD === targetDistance) {
      return { q: tile.q, r: tile.r };
    }
  }
  return null;
}

test('createStarterKingdomState and createSandboxKingdomState initialize valid exploration state with zero ghost hexes', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  assert.ok(starter.exploration, 'starter must include exploration');
  assert.ok(starter.exploration.revealedKeys.length > 0, 'starter must bootstrap revealedKeys');
  assert.equal(starter.exploration.nextExplorerId, 1);
  assert.equal(starter.exploration.explorationCount, 0);
  assert.deepEqual(starter.exploration.claimedDiscoveries, []);
  assert.deepEqual(starter.exploration.activeExplorers, []);

  // Every revealed key must exist in the world map (no off-map ghost hexes)
  for (const key of starter.exploration.revealedKeys) {
    assert.ok(
      Boolean(starter.worldState.hexes[key]),
      `revealedKey ${key} must exist in worldState.hexes`
    );
  }

  // Sandbox initializes empty exploration cleanly
  const sandbox = createSandboxKingdomState();
  assert.ok(sandbox.exploration);
  assert.deepEqual(sandbox.exploration.revealedKeys, []);
  assert.equal(sandbox.exploration.nextExplorerId, 1);
});

test('bootstrapExplorationFromWorld never adds off-map neighbor keys for edge tiles', () => {
  const miniWorld: HexWorldState = {
    cash: 500,
    hexes: {
      '0,0': { q: 0, r: 0, structureIndex: assetIndex('grass'), orientation: 0, owner: 'player' },
      '1,0': { q: 1, r: 0, structureIndex: assetIndex('grass'), orientation: 0, owner: 'neutral' },
    },
  };
  const exp = bootstrapExplorationFromWorld(miniWorld, 'player');
  assert.deepEqual(exp.revealedKeys.sort(), ['0,0', '1,0']);
  assert.equal(exp.revealedKeys.length, 2, 'must not include nonexistent neighbors like -1,0 or 0,1');
});

test('evaluateExploration rejects nonexistent / off-map ghost coordinates and enforces costs & duration', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);

  // Off-map coordinates must always be rejected
  const ghost1 = evaluateExplorationInKingdom(starter, 999, 999, HEX_ASSETS);
  assert.equal(ghost1.canExplore, false);
  assert.match(ghost1.reason ?? '', /fora dos limites/i);

  const ghost2 = evaluateExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: -40,
    r: 12,
    availableGold: 9999,
    availableFood: 9999,
  });
  assert.equal(ghost2.canExplore, false);
  assert.match(ghost2.reason ?? '', /fora dos limites/i);

  // Distance 1 unrevealed hex: gold 18, food 4, turns 1
  const d1 = findUnrevealedCoordAtDistance(starter, 1);
  assert.ok(d1, 'should find distance-1 unrevealed hex');
  const evalD1 = evaluateExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: d1.q,
    r: d1.r,
    availableGold: 500,
    availableFood: 500,
  });
  assert.equal(evalD1.canExplore, true);
  assert.equal(evalD1.distance, 1);
  assert.equal(evalD1.goldCost, 18);
  assert.equal(evalD1.foodCost, 4);
  assert.equal(evalD1.turnsRequired, 1);

  // Insufficient gold/food checks
  const lowGold = evaluateExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: d1.q,
    r: d1.r,
    availableGold: 10,
    availableFood: 100,
  });
  assert.equal(lowGold.canExplore, false);
  assert.match(lowGold.reason ?? '', /Ouro insuficiente/i);

  const lowFood = evaluateExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: d1.q,
    r: d1.r,
    availableGold: 100,
    availableFood: 2,
  });
  assert.equal(lowFood.canExplore, false);
  assert.match(lowFood.reason ?? '', /Alimento insuficiente/i);

  // Distance 2 unrevealed hex: gold 36, food 8, turns 1 (within base range 2)
  const d2 = findUnrevealedCoordAtDistance(starter, 2);
  assert.ok(d2, 'should find distance-2 unrevealed hex');
  const evalD2 = evaluateExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: d2.q,
    r: d2.r,
    availableGold: 500,
    availableFood: 500,
  });
  assert.equal(evalD2.canExplore, true);
  assert.equal(evalD2.distance, 2);
  assert.equal(evalD2.goldCost, 36);
  assert.equal(evalD2.foodCost, 8);
  assert.equal(evalD2.turnsRequired, 1);
});

test('startExploration forwards chosenDoctrines and watchtowerRangeBonus and reuses getStructureObservationRange', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  // Strip any pre-placed observation structures on starter to isolate baseline
  const grassIdx = assetIndex('grass');
  const towerIdx = assetIndex('building-tower');
  const cleanedHexes = { ...starter.worldState.hexes };
  let playerTileKey: string | null = null;
  for (const [k, t] of Object.entries(cleanedHexes)) {
    if (t.owner === 'player') {
      if (!playerTileKey) playerTileKey = k;
      cleanedHexes[k] = { ...t, structureIndex: grassIdx, modules: undefined };
    }
  }
  assert.ok(playerTileKey);

  const baseState: KingdomState = {
    ...starter,
    worldState: { ...starter.worldState, hexes: cleanedHexes, cash: 500 },
    resources: { ...starter.resources, food: 200 },
    research: { ...starter.research, unlocked: [], chosenDoctrines: {} },
  };
  assert.equal(getKingdomObservationRangeBonus(baseState, HEX_ASSETS), 0);

  const d3 = findUnrevealedCoordAtDistance(baseState, 3);
  assert.ok(d3, 'should find distance-3 unrevealed hex');

  // Without watchtower or doctrine, distance 3 exceeds base range 2
  const blocked = startExploration({
    exploration: baseState.exploration,
    worldState: baseState.worldState,
    q: d3.q,
    r: d3.r,
    availableGold: 500,
    availableFood: 200,
  });
  assert.equal(blocked.started, false);
  assert.equal(blocked.check.effectiveRange, 2);

  // Forwarding watchtowerRangeBonus=1 raises effectiveRange to 3 and allows distance 3 (2 turns, $54, 12 food)
  const withWatchtowerParam = startExploration({
    exploration: baseState.exploration,
    worldState: baseState.worldState,
    q: d3.q,
    r: d3.r,
    watchtowerRangeBonus: 1,
    availableGold: 500,
    availableFood: 200,
  });
  assert.equal(withWatchtowerParam.started, true);
  assert.equal(withWatchtowerParam.check.effectiveRange, 3);
  assert.equal(withWatchtowerParam.check.turnsRequired, 2);
  assert.equal(withWatchtowerParam.check.goldCost, 54);
  assert.equal(withWatchtowerParam.check.foodCost, 12);

  // Forwarding chosenDoctrines: defense_doctrine -> frontier_fortresses grants +1 watchtowerRangeBonus via getTechModifiers
  const withDoctrine = startExploration({
    exploration: baseState.exploration,
    worldState: baseState.worldState,
    q: d3.q,
    r: d3.r,
    unlockedTechs: ['military'],
    chosenDoctrines: { defense_doctrine: 'frontier_fortresses' },
    availableGold: 500,
    availableFood: 200,
  });
  assert.equal(withDoctrine.started, true);
  assert.ok(withDoctrine.check.effectiveRange >= 3);

  // Building a real completed building-tower on player tile reuses getStructureObservationRange()
  const towerTile = {
    ...cleanedHexes[playerTileKey]!,
    structureIndex: towerIdx,
    level: 2,
  };
  const militaryRange = getStructureObservationRange({
    tile: towerTile,
    assetName: 'building-tower',
    unlockedTechs: [],
    chosenDoctrines: {},
  });
  assert.ok(militaryRange >= 3, 'Lv2 tower observation range should be >= 3');

  const withTowerState: KingdomState = {
    ...baseState,
    worldState: {
      ...baseState.worldState,
      hexes: {
        ...cleanedHexes,
        [playerTileKey]: towerTile,
      },
    },
  };
  const obsBonus = getKingdomObservationRangeBonus(withTowerState, HEX_ASSETS);
  assert.ok(obsBonus >= 2, `expected structural observation bonus >= 2, got ${obsBonus}`);
  const summary = getKingdomExplorationRangeSummary(withTowerState, HEX_ASSETS);
  assert.equal(summary.observationBonus, obsBonus);
  assert.equal(summary.effectiveRange, 2 + obsBonus);

  // Starting exploration through kingdom helper uses structural observation bonus seamlessly
  const startedInKingdom = startExplorationInKingdom(withTowerState, d3.q, d3.r, HEX_ASSETS);
  assert.equal(startedInKingdom.started, true);
  assert.equal(startedInKingdom.nextState.worldState.cash, 500 - 54);
  assert.equal(startedInKingdom.nextState.resources.food, 200 - 12);
});

test('advanceKingdomTurn automatically advances expeditions, reveals target + valid neighbors, applies rewards within storageCaps & avoids duplication', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  state = {
    ...state,
    worldState: { ...state.worldState, cash: 500 },
    resources: { ...state.resources, food: 200 },
    research: { ...state.research, activeTechId: 'masonry', progressScience: 0 },
  };

  // Pick a distance-1 unrevealed hex and mark it with a rare arcane_crystal feature (science +40, gold +30)
  const target = findUnrevealedCoordAtDistance(state, 1);
  assert.ok(target);
  const targetKey = hexKey(target.q, target.r);
  state = {
    ...state,
    worldState: {
      ...state.worldState,
      hexes: {
        ...state.worldState.hexes,
        [targetKey]: {
          ...state.worldState.hexes[targetKey]!,
          rareFeature: 'arcane_crystal',
        },
      },
    },
  };

  const launch = startExplorationInKingdom(state, target.q, target.r, HEX_ASSETS);
  assert.equal(launch.started, true);
  assert.equal(launch.nextState.exploration.activeExplorers.length, 1);
  assert.equal(launch.nextState.exploration.explorationCount, 1);

  // Fill food/wood/ore close to storage caps to prove exploration rewards never exceed storageCaps
  const caps = getKingdomEconomy(launch.nextState, HEX_ASSETS).storageCaps;
  const nearCapState: KingdomState = {
    ...launch.nextState,
    resources: {
      ...launch.nextState.resources,
      food: caps.food,
      wood: caps.wood,
      ore: caps.ore,
    },
  };

  const turnRes = advanceKingdomTurn(nearCapState, HEX_ASSETS, {
    autonomousAiEnabled: false,
  });
  const after = turnRes.nextState;

  // Expedition completed and removed
  assert.equal(after.exploration.activeExplorers.length, 0);
  // Target & valid in-map neighbors revealed, zero ghost keys
  assert.ok(after.exploration.revealedKeys.includes(targetKey));
  for (const n of getAxialNeighbors(target.q, target.r)) {
    const nKey = hexKey(n.q, n.r);
    if (after.worldState.hexes[nKey]) {
      assert.ok(after.exploration.revealedKeys.includes(nKey), `neighbor ${nKey} must be revealed`);
    } else {
      assert.equal(after.exploration.revealedKeys.includes(nKey), false, `off-map ${nKey} must never be revealed`);
    }
  }
  assert.ok((turnRes.newlyRevealedKeys?.length ?? 0) > 0);
  // Discovery claimed & reported
  assert.ok(turnRes.explorationDiscoveries && turnRes.explorationDiscoveries.length >= 1);
  assert.equal(turnRes.explorationDiscoveries[0]!.namePt, 'Geodo de Cristais Arcanos');
  assert.ok(turnRes.explorationOutcomePt && turnRes.explorationOutcomePt.length > 0);
  // Science reward applied into research progress
  assert.ok(after.research.progressScience > 0 || after.research.unlocked.includes('masonry'));
  // Storage caps respected
  const afterCaps = getKingdomEconomy(after, HEX_ASSETS).storageCaps;
  assert.ok(after.resources.food <= afterCaps.food, 'food must not exceed storage cap');
  assert.ok(after.resources.wood <= afterCaps.wood, 'wood must not exceed storage cap');
  assert.ok(after.resources.ore <= afterCaps.ore, 'ore must not exceed storage cap');
  assert.ok(after.worldState.cash >= 0);

  // Advancing another turn does NOT re-trigger or duplicate the completed expedition
  const countBefore = after.exploration.claimedDiscoveries.length;
  const nextTurnRes = advanceKingdomTurn({ ...after, activeEvent: null }, HEX_ASSETS, {
    autonomousAiEnabled: false,
  });
  assert.equal(nextTurnRes.nextState.exploration.claimedDiscoveries.length, countBefore);
  assert.equal(nextTurnRes.explorationDiscoveries?.length ?? 0, 0);
  assert.equal(nextTurnRes.explorationEvent, null);
});

test('ambush and lost_party exploration events respect cash >= 0 and MIN_KINGDOM_POPULATION floor', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const target = findUnrevealedCoordAtDistance(state, 1);
  assert.ok(target);

  // Find a deterministic turn where advanceExplorationTurn rolls an ambush (eventRoll >= 90)
  // Formula: Math.abs(explorationCount * 41 + target.q * 19 + target.r * 23 + turn) % 100 >= 90
  let ambushTurn = 0;
  for (let t = 2; t <= 400; t++) {
    const roll = Math.abs(1 * 41 + target.q * 19 + target.r * 23 + t) % 100;
    if (roll >= 90) {
      ambushTurn = t;
      break;
    }
  }
  assert.ok(ambushTurn >= 2, 'must find a turn that rolls ambush');

  const launched = startExplorationInKingdom(
    {
      ...state,
      turn: ambushTurn - 1,
      worldState: { ...state.worldState, cash: 500 },
      resources: { ...state.resources, food: 100 },
    },
    target.q,
    target.r,
    HEX_ASSETS
  );
  assert.equal(launched.started, true);

  // Force low cash & population at MIN_KINGDOM_POPULATION right before resolving ambush
  const fragileState: KingdomState = {
    ...launched.nextState,
    population: MIN_KINGDOM_POPULATION,
    worldState: { ...launched.nextState.worldState, cash: 0 },
  };
  const res = advanceKingdomTurn(fragileState, HEX_ASSETS, { autonomousAiEnabled: false });
  assert.equal(res.explorationEvent?.kind, 'ambush');
  assert.ok(res.nextState.worldState.cash >= 0, 'cash must never go negative after ambush');
  assert.ok(
    res.nextState.population >= MIN_KINGDOM_POPULATION,
    `population (${res.nextState.population}) must not drop below MIN_KINGDOM_POPULATION (${MIN_KINGDOM_POPULATION})`
  );
});

test('ancient_map event grants temporary range bonus that expires after 3 turns', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  const target = findUnrevealedCoordAtDistance(starter, 1);
  assert.ok(target);

  // Find a deterministic turn where eventRoll is in [60, 75) -> ancient_map
  let mapTurn = 2;
  for (let t = 2; t <= 120; t++) {
    const roll = Math.abs(1 * 41 + target.q * 19 + target.r * 23 + t) % 100;
    if (roll >= 60 && roll < 75) {
      mapTurn = t;
      break;
    }
  }

  const startRes = startExploration({
    exploration: starter.exploration,
    worldState: starter.worldState,
    q: target.q,
    r: target.r,
    availableGold: 500,
    availableFood: 500,
  });
  assert.equal(startRes.started, true);

  const step1 = advanceExplorationTurn({
    exploration: startRes.nextExploration,
    worldState: starter.worldState,
    turn: mapTurn,
  });
  assert.equal(step1.event?.kind, 'ancient_map');
  assert.equal(step1.nextState.rangeBonus, 1);
  assert.equal(step1.nextState.rangeBonusTurnsRemaining, 3);

  // Tick 3 more turns -> temporary bonus decays to 0
  let cur: ExplorationState = step1.nextState;
  for (let i = 1; i <= 3; i++) {
    cur = advanceExplorationTurn({
      exploration: cur,
      worldState: starter.worldState,
      turn: mapTurn + i,
    }).nextState;
  }
  assert.equal(cur.rangeBonusTurnsRemaining, 0);
  assert.equal(cur.rangeBonus, 0);
});

test('serializeKingdomState & deserializeKingdomState persist exploration and stay compatible with legacy saves lacking exploration', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const target = findUnrevealedCoordAtDistance(state, 1);
  assert.ok(target);

  const launched = startExplorationInKingdom(
    {
      ...state,
      worldState: { ...state.worldState, cash: 500 },
      resources: { ...state.resources, food: 100 },
    },
    target.q,
    target.r,
    HEX_ASSETS
  );
  assert.equal(launched.started, true);
  state = {
    ...launched.nextState,
    exploration: {
      ...launched.nextState.exploration,
      rangeBonus: 1,
      rangeBonusTurnsRemaining: 2,
      claimedDiscoveries: [
        {
          id: 'ruin_ancient_citadel_test',
          namePt: 'Cidadela Esquecida',
          kind: 'ruin',
          coord: { q: target.q, r: target.r },
          descriptionPt: 'Teste de persistência.',
          reward: { science: 25, gold: 30 },
        },
      ],
    },
  };

  // Full round-trip
  const json = serializeKingdomState(state);
  const loaded = deserializeKingdomState(json, HEX_ASSETS.length);
  assert.ok(loaded);
  assert.equal(loaded.exploration.explorationCount, 1);
  assert.equal(loaded.exploration.activeExplorers.length, 1);
  assert.equal(loaded.exploration.claimedDiscoveries.length, 1);
  assert.equal(loaded.exploration.rangeBonus, 1);
  assert.equal(loaded.exploration.rangeBonusTurnsRemaining, 2);
  assert.equal(loaded.exploration.nextExplorerId, state.exploration.nextExplorerId);

  // Corrupted off-map keys in a saved payload must be stripped safely on load
  const corruptedPayload = JSON.parse(json);
  corruptedPayload.exploration.revealedKeys.push('999,999');
  const sanitized = deserializeKingdomState(JSON.stringify(corruptedPayload), HEX_ASSETS.length);
  assert.ok(sanitized);
  assert.equal(sanitized.exploration.revealedKeys.includes('999,999'), false);

  // Legacy save compatibility (v10 without exploration property at all)
  const legacyPayload = JSON.parse(json);
  delete legacyPayload.exploration;
  const migrated = deserializeKingdomState(JSON.stringify(legacyPayload), HEX_ASSETS.length);
  assert.ok(migrated, 'legacy save without exploration must still load');
  assert.ok(migrated.exploration.revealedKeys.length > 0, 'legacy save must bootstrap valid exploration');
  assert.equal(migrated.turn, state.turn);
  assert.equal(migrated.worldState.cash, state.worldState.cash);
  for (const key of migrated.exploration.revealedKeys) {
    assert.ok(Boolean(migrated.worldState.hexes[key]), 'bootstrapped legacy key must exist in world');
  }
});

test('autonomousAiEnabled=false suspends ONLY autonomous AI decisions while continuing player trade, treaties, reparations & economy', () => {
  const prevFlag = isAutonomousAiEnabled();
  try {
    setAutonomousAiEnabled(false);
    let state = createStarterKingdomState(HEX_ASSETS, 42026);
    const rival = state.factions[0]!;
    assert.ok(rival, 'starter must have at least one rival faction');

    // Give player a market & port so international trade route can settle cleanly
    const playerTiles = Object.values(state.worldState.hexes).filter((t) => t.owner === 'player');
    assert.ok(playerTiles.length >= 2);
    const marketTile = playerTiles[1]!;
    const worldWithMarket: HexWorldState = {
      ...state.worldState,
      cash: 800,
      hexes: {
        ...state.worldState.hexes,
        [hexKey(marketTile.q, marketTile.r)]: {
          ...marketTile,
          structureIndex: assetIndex('building-market'),
        },
      },
    };

    // Configure an active peace treaty, non-aggression pact, war reparations (player receives $30/turn), and an international trade route
    const existingDip = state.diplomacyByFactionId![rival.id]!;
    const nextDipMap = {
      ...state.diplomacyByFactionId!,
      [rival.id]: {
        ...existingDip,
        atWar: false,
        stance: 'friendly' as const,
        trustScore: 30,
        treaties: {
          ...existingDip.treaties,
          tradePact: true,
          peaceTreatyTurns: 4,
          nonAggressionTurns: 3,
          truceTurnsRemaining: 2,
          warReparationsPerTurn: 30,
          reparationsTurnsRemaining: 3,
          reparationsDirection: 'player_receives' as const,
          embargoActive: false,
        },
      },
    };

    const routeOpen = openInternationalRoute({
      tradeState: createInitialInterfactionTradeState(),
      worldState: worldWithMarket,
      assets: HEX_ASSETS,
      units: state.units,
      factions: state.factions.map((f) =>
        f.id === rival.id ? { ...f, cash: 500, relation: 'trade_pact' } : f
      ),
      partnerFactionId: rival.id,
      mode: 'land',
      exportResource: 'wood',
      exportAmount: 8,
      importResource: null,
      playerCapital: state.playerCapital ?? { q: 0, r: 0 },
      unlockedTechs: ['trade'],
      currentTurn: 1,
      diplomacy: {
        stance: 'friendly',
        atWar: false,
        hasTradePact: true,
        embargoed: false,
        trustScore: 30,
      },
    });
    assert.equal(routeOpen.success, true, `expected trade route to open: ${routeOpen.messagePt}`);

    state = {
      ...state,
      worldState: worldWithMarket,
      resources: { ...state.resources, wood: 120, food: 120 },
      research: { ...state.research, unlocked: ['trade'], activeTechId: 'masonry', progressScience: 0 },
      factions: state.factions.map((f) =>
        f.id === rival.id ? { ...f, cash: 500, relation: 'trade_pact' } : f
      ),
      diplomacyByFactionId: nextDipMap,
      interfactionTrade: routeOpen.nextTradeState,
    };

    const rivalTilesBefore = Object.values(state.worldState.hexes).filter(
      (t) => t.owner !== 'player' && t.owner !== 'neutral'
    ).length;
    const rivalUnitsBefore = state.units.filter((u) => u.owner !== 'player').map((u) => ({
      id: u.id,
      q: u.q,
      r: u.r,
      hp: u.hp,
    }));

    const turnRes = advanceKingdomTurn(state, HEX_ASSETS, { autonomousAiEnabled: false });
    const after = turnRes.nextState;

    // 1. Autonomous rival AI stayed completely inactive (no tile grabs, no unit movement, no spontaneous hostilities)
    const rivalTilesAfter = Object.values(after.worldState.hexes).filter(
      (t) => t.owner !== 'player' && t.owner !== 'neutral'
    ).length;
    assert.equal(rivalTilesAfter, rivalTilesBefore, 'AI must not expand when autonomousAiEnabled=false');
    assert.equal(turnRes.conqueredByAiKeys.length, 0);
    const rivalUnitsAfter = after.units.filter((u) => u.owner !== 'player').map((u) => ({
      id: u.id,
      q: u.q,
      r: u.r,
      hp: u.hp,
    }));
    assert.deepEqual(rivalUnitsAfter, rivalUnitsBefore, 'AI units must not move or recruit when AI is off');

    // 2. Treaties & reparations STILL progressed & settled
    const afterDip = after.diplomacyByFactionId![rival.id]!;
    assert.equal(afterDip.treaties.peaceTreatyTurns, 3, 'peace treaty timer must tick down');
    assert.equal(afterDip.treaties.nonAggressionTurns, 2, 'non-aggression timer must tick down');
    assert.equal(afterDip.treaties.truceTurnsRemaining, 1, 'truce timer must tick down');
    assert.equal(afterDip.treaties.reparationsTurnsRemaining, 2, 'reparations timer must tick down');
    assert.equal(afterDip.atWar, false, 'AI must not spontaneously declare war');

    // 3. Player international trade STILL processed and settled volume
    const activeRouteAfter = after.interfactionTrade!.routes.find(
      (r) => r.partnerFactionId === rival.id
    )!;
    assert.ok(activeRouteAfter, 'international trade route must remain active');
    assert.ok(
      activeRouteAfter.totalValueTradedGold > 0 && activeRouteAfter.successfulTurns >= 1,
      'player international trade route must settle gold even when autonomousAiEnabled=false'
    );

    // 4. Player research & turn counter progressed normally
    assert.equal(after.turn, 2);
    assert.ok(after.research.progressScience > 0 || after.research.unlocked.includes('masonry'));
  } finally {
    setAutonomousAiEnabled(prevFlag);
  }
});

test('autonomousAiEnabled=true preserves full autonomous AI decision-making and diplomatic reactions', () => {
  let state = createStarterKingdomState(HEX_ASSETS, 42026);
  const rival = state.factions[0]!;
  // Give rival plenty of cash/resources and set an alliance with collapsing trust (< 25) to verify AI diplomatic reaction triggers when AI=true
  const existingDip = state.diplomacyByFactionId![rival.id]!;
  state = {
    ...state,
    factions: state.factions.map((f) => ({
      ...f,
      cash: 1500,
      resources: { ...f.resources, wood: 200, stone: 200, food: 200, ore: 100, metal: 100 },
    })),
    diplomacyByFactionId: {
      ...state.diplomacyByFactionId!,
      [rival.id]: {
        ...existingDip,
        trustScore: 10,
        treaties: {
          ...existingDip.treaties,
          alliance: true,
        },
      },
    },
  };

  // Run with autonomousAiEnabled: false first -> alliance is NOT autonomously abandoned by AI
  const offRes = advanceKingdomTurn(state, HEX_ASSETS, { autonomousAiEnabled: false });
  assert.equal(
    offRes.nextState.diplomacyByFactionId![rival.id]!.treaties.alliance,
    true,
    'autonomous AI alliance dissolution should stay suspended when AI is false'
  );

  // Run with autonomousAiEnabled: true -> autonomous AI dissolves alliance & processes rival factions
  const onRes = advanceKingdomTurn(state, HEX_ASSETS, { autonomousAiEnabled: true });
  assert.equal(
    onRes.nextState.diplomacyByFactionId![rival.id]!.treaties.alliance,
    false,
    'autonomous AI must still dissolve alliance on collapsed trust when AI is true'
  );

  // Advance several turns with AI=true and confirm rival factions actively grow/act
  let cur = onRes.nextState;
  const initialRivalCash = cur.factions.map((f) => f.cash);
  for (let i = 0; i < 4; i++) {
    cur = advanceKingdomTurn({ ...cur, activeEvent: null }, HEX_ASSETS, {
      autonomousAiEnabled: true,
    }).nextState;
  }
  const finalRivalCash = cur.factions.map((f) => f.cash);
  const anyFactionActed = finalRivalCash.some((c, idx) => c !== initialRivalCash[idx]);
  assert.ok(anyFactionActed, 'autonomous rival factions must actively process economy/actions when AI is enabled');
});

test('getHexVisibility distinguishes unknown, explored, owned, and foreign cleanly', () => {
  const starter = createStarterKingdomState(HEX_ASSETS, 42026);
  const playerTile = Object.values(starter.worldState.hexes).find((t) => t.owner === 'player')!;
  const rivalTile = Object.values(starter.worldState.hexes).find(
    (t) => t.owner !== 'player' && t.owner !== 'neutral'
  )!;
  const neutralRevealedKey = starter.exploration.revealedKeys.find(
    (k) => starter.worldState.hexes[k]?.owner === 'neutral'
  )!;
  const neutralRevealed = starter.worldState.hexes[neutralRevealedKey]!;
  const unknownCoord = findUnrevealedCoordAtDistance(starter, 2)!;

  assert.equal(getHexVisibility(starter.exploration, starter.worldState, playerTile.q, playerTile.r), 'owned');
  assert.equal(getHexVisibility(starter.exploration, starter.worldState, neutralRevealed.q, neutralRevealed.r), 'explored');
  assert.equal(getHexVisibility(starter.exploration, starter.worldState, unknownCoord.q, unknownCoord.r), 'unknown');

  // Once rival hex is added to revealedKeys, visibility becomes 'foreign'
  const revealedRivalExp: ExplorationState = {
    ...starter.exploration,
    revealedKeys: [...starter.exploration.revealedKeys, hexKey(rivalTile.q, rivalTile.r)],
  };
  assert.equal(getHexVisibility(revealedRivalExp, starter.worldState, rivalTile.q, rivalTile.r), 'foreign');
});
