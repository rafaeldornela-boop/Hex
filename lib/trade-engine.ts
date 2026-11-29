import type { HexAssetEntry } from './godot-docs';
import type { KingdomResources, TurnProductionBreakdown } from './economy-engine';
import type { ActiveWorldEffect } from './events-engine';
import type { FactionState } from './faction-engine';
import { hexKey, type HexWorldState } from './hex-engine';
import type { RegionalWorldSummary } from './regional-engine';
import type { RoadConnectivitySummary } from './road-engine';
import { getTechModifiers, type TechId } from './tech-engine';

export type TradableResource = 'wood' | 'stone' | 'food' | 'ore' | 'metal';
export type MarketSupplyState = 'excedente' | 'equilibrado' | 'escassez';

export interface ResourceMarketQuote {
  resource: TradableResource;
  labelPt: string;
  stock: number;
  cap: number;
  netPerTurn: number;
  condition: MarketSupplyState;
  conditionLabelPt: string;
  buyPricePerUnit: number;
  sellPricePerUnit: number;
}

export interface MarketSummary {
  quotes: ResourceMarketQuote[];
  marketCount: number;
  tradeBonusPercent: number;
  connectedCitiesCount: number;
  corridorCount: number;
}

const BASE_PRICES: Record<TradableResource, { labelPt: string; base: number }> = {
  wood: { labelPt: 'Madeira', base: 8 },
  stone: { labelPt: 'Pedra', base: 10 },
  food: { labelPt: 'Alimento', base: 7 },
  ore: { labelPt: 'Minério', base: 14 },
  metal: { labelPt: 'Metal', base: 22 },
};

export function countTradeStructures(
  worldState: HexWorldState,
  assets: HexAssetEntry[],
  underConstructionKeys?: Set<string>
): number {
  let count = 0;
  for (const tile of Object.values(worldState.hexes)) {
    if (tile.owner !== 'player') continue;
    if (underConstructionKeys?.has(hexKey(tile.q, tile.r))) continue;
    const name = assets[tile.structureIndex]?.name ?? '';
    if (name === 'building-market' || name === 'building-port') {
      count += 1;
    }
  }
  return count;
}

export function computeMarketSummary(params: {
  worldState: HexWorldState;
  resources: KingdomResources;
  economy: TurnProductionBreakdown;
  unlockedTechs: TechId[];
  factions: FactionState[];
  activeEffects: ActiveWorldEffect[];
  assets: HexAssetEntry[];
  underConstructionKeys?: Set<string>;
  roadConnectivity?: RoadConnectivitySummary;
  regionalSummary?: RegionalWorldSummary;
}): MarketSummary {
  const {
    worldState,
    resources,
    economy,
    unlockedTechs,
    factions,
    activeEffects,
    assets,
    underConstructionKeys,
    roadConnectivity = economy.roadConnectivity,
    regionalSummary = economy.regionalSummary,
  } = params;

  const marketCount = countTradeStructures(worldState, assets, underConstructionKeys);
  const hasTradeTech = unlockedTechs.includes('trade');
  const techTradeMods = getTechModifiers(unlockedTechs);
  const activePacts = factions.filter((f) => f.relation === 'trade_pact').length;
  const connectedCityPairs =
    roadConnectivity?.networks.reduce(
      (sum, net) => sum + Math.max(0, net.connectedCityIds.length - 1),
      0
    ) ?? 0;
  const connectedCitiesCount = connectedCityPairs > 0 ? connectedCityPairs + 1 : 0;
  const corridorCount = regionalSummary?.tradeCorridors.length ?? 0;
  const roadNetworkBonusPct = Math.min(10, connectedCityPairs * 4 + corridorCount * 3);
  const averageVarietyCount = economy.commerceChain?.averageVarietyCount ?? 0;
  const localVarietyBonusPct = Math.min(
    6,
    Math.round(Math.max(0, averageVarietyCount - 1) * 2)
  );
  const marketReports = Object.values(economy.commerceChain?.marketsByKey ?? {});
  const roadLinkedMarketsCount = marketReports.filter(
    (m) => (m.connectedViaRoadKeys?.length ?? 0) > 0
  ).length;
  const portSyncedMarketsCount = marketReports.filter((m) => m.portConnected).length;
  const commerceFlowBonusPct = Math.min(
    8,
    roadLinkedMarketsCount * 2 + portSyncedMarketsCount * 3
  );

  let portUpgradeTradePct = 0;
  for (const tile of Object.values(worldState.hexes)) {
    if (tile.owner !== 'player') continue;
    if (underConstructionKeys?.has(hexKey(tile.q, tile.r))) continue;
    const name = assets[tile.structureIndex]?.name ?? '';
    if (name === 'building-port') {
      const lv =
        typeof tile.level === 'number'
          ? tile.level
          : typeof tile.meta?.level === 'number'
            ? tile.meta.level
            : 1;
      portUpgradeTradePct += Math.max(0, lv - 1) * 3;
      const mods = Array.isArray(tile.modules)
        ? tile.modules
        : Array.isArray(tile.meta?.modules)
          ? tile.meta.modules
          : [];
      if (mods.includes('port_customs_house')) {
        portUpgradeTradePct += 4;
      }
    }
  }

  // Trade bonus lowers buy prices and raises sell prices cleanly (up to +56%)
  const bonusPct = Math.min(
    56,
    marketCount * 6 +
      portUpgradeTradePct +
      (hasTradeTech ? 10 : 0) +
      Math.round(techTradeMods.tradeFeeReduction * 40) +
      activePacts * 5 +
      roadNetworkBonusPct +
      localVarietyBonusPct +
      commerceFlowBonusPct
  );
  const buyDiscount = 1 - bonusPct / 150;
  const sellBonus = 1 + bonusPct / 100;

  const droughtActive = activeEffects.some((e) => (e.foodMultiplierMod ?? 1) < 0.9);
  const crisisActive = activeEffects.some((e) => (e.goldMultiplierMod ?? 1) < 0.9);

  const resourceOrder: TradableResource[] = ['wood', 'stone', 'food', 'ore', 'metal'];
  const quotes: ResourceMarketQuote[] = resourceOrder.map((res) => {
    const meta = BASE_PRICES[res];
    const stock = resources[res];
    const cap = economy.storageCaps[res];
    const netPerTurn =
      res === 'wood'
        ? economy.woodNet
        : res === 'stone'
          ? economy.stoneNet
          : res === 'food'
            ? economy.foodNet
            : res === 'ore'
              ? economy.oreNet
              : economy.metalNet;

    const ratio = cap > 0 ? stock / cap : 0;

    let condition: MarketSupplyState = 'equilibrado';
    if (
      (res === 'food' && droughtActive) ||
      netPerTurn < 0 ||
      stock < (res === 'metal' ? 8 : 25)
    ) {
      condition = 'escassez';
    } else if (ratio >= 0.55 || netPerTurn >= 8 || stock >= 140) {
      condition = 'excedente';
    }

    const conditionFactor =
      condition === 'escassez' ? 1.35 : condition === 'excedente' ? 0.78 : 1.0;
    const crisisFactor = crisisActive ? 1.1 : 1.0;

    const midPrice = meta.base * conditionFactor * crisisFactor;
    const buyPricePerUnit = Math.max(4, Math.round(midPrice * 1.2 * buyDiscount));
    const sellPricePerUnit = Math.max(
      3,
      Math.min(buyPricePerUnit - 1, Math.round(midPrice * 0.72 * sellBonus))
    );

    const conditionLabelPt =
      condition === 'escassez'
        ? 'Escassez'
        : condition === 'excedente'
          ? 'Excedente'
          : 'Equilibrado';

    return {
      resource: res,
      labelPt: meta.labelPt,
      stock,
      cap,
      netPerTurn,
      condition,
      conditionLabelPt,
      buyPricePerUnit,
      sellPricePerUnit,
    };
  });

  return {
    quotes,
    marketCount,
    tradeBonusPercent: bonusPct,
    connectedCitiesCount,
    corridorCount,
  };
}
