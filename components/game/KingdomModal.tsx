'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CloudRain,
  Coins,
  Compass,
  Eye,
  Flag,
  FlaskConical,
  Hammer,
  Handshake,
  Lock,
  MapPin,
  Moon,
  Route,
  Scale,
  Shield,
  Snowflake,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Swords,
  Thermometer,
  Users,
  Wind,
  X,
} from 'lucide-react';
import { getBuildingDefinition } from '@/lib/buildings-catalog';
import type { TurnProductionBreakdown, KingdomStageInfo } from '@/lib/economy-engine';
import { countFactionTerritory } from '@/lib/faction-engine';
import {
  getKingdomExplorationState,
  getKingdomHexVisibility,
  isAutonomousAiEnabled,
  type KingdomState,
} from '@/lib/kingdom-engine';
import {
  evaluateExploration,
  type DiscoveryKind,
  type ExplorationEvaluation,
  type HexVisibility,
} from '@/lib/exploration-engine';
import type { AxialCoord } from '@/lib/hex-engine';
import { getAxialNeighbors } from '@/lib/territory-engine';
import { hexKey } from '@/lib/hex-engine';
import { UNIT_CATALOG, type UnitEntity } from '@/lib/military-engine';
import {
  TECH_BY_ID,
  TECH_DOCTRINE_GROUPS,
  TECH_PATHS,
  TECH_PATH_LABELS_PT,
  TECH_TREE,
  canChooseDoctrine,
  canStartResearch,
  estimateTechTurns,
  type TechDoctrineGroupId,
  type TechDoctrineOptionId,
  type TechId,
  type TechPathId,
} from '@/lib/tech-engine';
import { TERRAIN_METADATA, getHexTerrainAndResource } from '@/lib/terrain-engine';
import type { TerritorialCapacitySummary } from '@/lib/territory-engine';
import type { MarketSummary, TradableResource } from '@/lib/trade-engine';
import { computeCalendarSnapshot } from '@/lib/calendar-engine';
import { DAY_PHASE_META, getDayPhaseForTurn } from '@/lib/day-night-engine';
import { SEASON_PROFILES, createInitialClimateWeather } from '@/lib/season-engine';
import { toRomanLevel } from '@/lib/building-upgrade-engine';
import { BUILDING_MODULES } from '@/lib/building-modules-engine';

export type KingdomModalTab =
  | 'economy'
  | 'trade'
  | 'research'
  | 'exploration'
  | 'military'
  | 'diplomacy';

export interface KingdomModalProps {
  open: boolean;
  initialTab?: KingdomModalTab;
  kingdomState: KingdomState;
  economy: TurnProductionBreakdown;
  territorySummary: TerritorialCapacitySummary;
  market: MarketSummary;
  stage: KingdomStageInfo;
  militaryPower: {
    attackPower: number;
    defensePower: number;
    unitCount: number;
    unitMaintenanceGold: number;
    upkeepDiscountPct?: number;
  };
  selectedHex?: AxialCoord | null;
  selectedExplorationEval?: ExplorationEvaluation | null;
  explorationRangeSummary?: {
    baseRange: number;
    techAndDoctrineBonus: number;
    observationBonus: number;
    temporaryBonus: number;
    temporaryTurnsRemaining: number;
    effectiveRange: number;
  };
  lastExplorationOutcomePt?: string | null;
  onClose: () => void;
  onSelectTech: (techId: TechId) => void;
  onSelectDoctrine?: (
    groupId: TechDoctrineGroupId,
    optionId: TechDoctrineOptionId
  ) => void;
  onResolveEvent: (choiceId: string) => void;
  onDiplomacy: (factionId: string, action: 'truce' | 'trade_pact' | 'war') => void;
  onTrade: (resource: TradableResource, action: 'buy' | 'sell', quantity: number) => void;
  onFocusUnit: (unit: UnitEntity) => void;
  onStartExploration?: (q: number, r: number) => void;
  onFocusCoord?: (coord: AxialCoord) => void;
}

const DISCOVERY_KIND_LABEL_PT: Record<DiscoveryKind, string> = {
  rare_resource: 'Recurso Raro',
  ruin: 'Ruína',
  strategic_site: 'Ponto Estratégico',
  special_area: 'Área Especial',
  cache: 'Depósito',
};

const VISIBILITY_LABEL_PT: Record<HexVisibility, string> = {
  unknown: 'Inexplorado (Névoa)',
  explored: 'Explorado (Neutro)',
  owned: 'Seu Território',
  foreign: 'Território Rival',
};

function formatCash(value: number): string {
  return `$${Math.round(value).toLocaleString('pt-BR')}`;
}

function formatSigned(value: number): string {
  return `${value >= 0 ? '+' : ''}${value}`;
}

export default function KingdomModal({
  open,
  initialTab = 'economy',
  kingdomState,
  economy,
  territorySummary,
  market,
  stage,
  militaryPower,
  selectedHex,
  selectedExplorationEval,
  explorationRangeSummary,
  lastExplorationOutcomePt,
  onClose,
  onSelectTech,
  onSelectDoctrine,
  onResolveEvent,
  onDiplomacy,
  onTrade,
  onFocusUnit,
  onStartExploration,
  onFocusCoord,
}: KingdomModalProps) {
  const [activeTab, setActiveTab] = useState<KingdomModalTab>(initialTab);
  const [selectedTechPath, setSelectedTechPath] = useState<TechPathId | 'all'>('agricultura');
  const [prevOpen, setPrevOpen] = useState(open);
  const [prevInitialTab, setPrevInitialTab] = useState(initialTab);

  if (open !== prevOpen || initialTab !== prevInitialTab) {
    setPrevOpen(open);
    setPrevInitialTab(initialTab);
    if (open) {
      setActiveTab(initialTab);
      const currentActiveTech = kingdomState.research.activeTechId
        ? TECH_BY_ID[kingdomState.research.activeTechId]
        : null;
      if (currentActiveTech) {
        setSelectedTechPath(currentActiveTech.path);
      }
    }
  }

  if (!open) return null;

  const playerUnits = kingdomState.units.filter(
    (u) => u.owner === 'player' && u.hp > 0
  );
  const activeTech = kingdomState.research.activeTechId
    ? TECH_BY_ID[kingdomState.research.activeTechId]
    : null;
  const calendar =
    kingdomState.calendar ?? computeCalendarSnapshot(kingdomState.turn);
  const dayPhase =
    kingdomState.dayPhase ?? getDayPhaseForTurn(kingdomState.turn);
  const climateWeather =
    kingdomState.climateWeather ?? createInitialClimateWeather();
  const seasonProfile = SEASON_PROFILES[calendar.season];

  const renderPhaseIcon = () => {
    if (dayPhase === 'dawn') {
      return <Sunrise className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />;
    }
    if (dayPhase === 'dusk') {
      return <Sunset className="w-4 h-4 text-orange-600 shrink-0" aria-hidden="true" />;
    }
    if (dayPhase === 'night') {
      return <Moon className="w-4 h-4 text-indigo-700 shrink-0" aria-hidden="true" />;
    }
    return <Sun className="w-4 h-4 text-amber-500 shrink-0" aria-hidden="true" />;
  };

  const renderWeatherIcon = () => {
    if (climateWeather.id === 'rain') {
      return <CloudRain className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />;
    }
    if (climateWeather.id === 'frost') {
      return <Snowflake className="w-4 h-4 text-sky-600 shrink-0" aria-hidden="true" />;
    }
    if (climateWeather.id === 'storm') {
      return <Wind className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />;
    }
    if (climateWeather.id === 'drought_weather') {
      return <Thermometer className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />;
    }
    return <Sun className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />;
  };

  const exploration = getKingdomExplorationState(kingdomState);
  const totalWorldHexes = Object.keys(kingdomState.worldState.hexes).length;
  const effectiveRangeSummary = explorationRangeSummary ?? {
    baseRange: 2,
    techAndDoctrineBonus: 0,
    observationBonus: 0,
    temporaryBonus: exploration.rangeBonusTurnsRemaining > 0 ? exploration.rangeBonus : 0,
    temporaryTurnsRemaining: exploration.rangeBonusTurnsRemaining,
    effectiveRange:
      2 + (exploration.rangeBonusTurnsRemaining > 0 ? exploration.rangeBonus : 0),
  };

  // Suggest up to 3 reachable unknown frontier hexes when user hasn't clicked an unknown target yet
  const suggestedFrontierTargets: Array<{
    coord: AxialCoord;
    evalRes: ExplorationEvaluation;
  }> = [];
  if (activeTab === 'exploration') {
    const seen = new Set<string>();
    const revealedSet = new Set(exploration.revealedKeys);
    for (const revKey of exploration.revealedKeys) {
      const revTile = kingdomState.worldState.hexes[revKey];
      if (!revTile) continue;
      for (const n of getAxialNeighbors(revTile.q, revTile.r)) {
        const nKey = hexKey(n.q, n.r);
        if (seen.has(nKey) || revealedSet.has(nKey)) continue;
        seen.add(nKey);
        const targetTile = kingdomState.worldState.hexes[nKey];
        if (!targetTile || targetTile.owner === 'player') continue;
        const evalRes = evaluateExploration({
          exploration,
          worldState: kingdomState.worldState,
          q: n.q,
          r: n.r,
          unlockedTechs: kingdomState.research.unlocked,
          chosenDoctrines: kingdomState.research.chosenDoctrines,
          watchtowerRangeBonus: effectiveRangeSummary.observationBonus,
          availableGold: kingdomState.worldState.cash,
          availableFood: kingdomState.resources.food,
        });
        if (evalRes.distance > 0 && evalRes.distance <= effectiveRangeSummary.effectiveRange) {
          suggestedFrontierTargets.push({ coord: n, evalRes });
          if (suggestedFrontierTargets.length >= 3) break;
        }
      }
      if (suggestedFrontierTargets.length >= 3) break;
    }
  }

  const tabs: Array<{ id: KingdomModalTab; label: string; alert?: boolean }> = [
    { id: 'economy', label: 'Economia' },
    { id: 'trade', label: 'Comércio' },
    { id: 'research', label: 'Pesquisa' },
    { id: 'exploration', label: 'Exploração' },
    { id: 'military', label: 'Exército' },
    {
      id: 'diplomacy',
      label: 'Facções',
      alert: Boolean(kingdomState.activeEvent),
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kingdom-modal-title"
      data-testid="kingdom-modal"
      className="fixed inset-0 z-40 bg-[#1a221d]/55 flex items-end sm:items-center justify-center sm:p-4 pointer-events-auto"
    >
      <button
        type="button"
        aria-label="Fechar painel do reino"
        onClick={onClose}
        className="fixed inset-0 cursor-default"
      />

      <div
        className="relative z-10 w-full max-w-2xl max-h-[86dvh] flex flex-col hex-panel-enter bg-[#fcf9f2] border-t-2 sm:border-2 border-[#3c3426] rounded-t-3xl sm:rounded-2xl shadow-[0_8px_0_#3c3426] overflow-hidden"
        style={{
          paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-[#e0d6c3] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              Turno {kingdomState.turn} · Estágio {stage.stageIndex}/5
            </p>
            <h2
              id="kingdom-modal-title"
              className="font-display text-xl sm:text-2xl font-bold text-[#1f1a12] truncate"
            >
              {stage.labelPt}
            </h2>
            <p className="text-xs text-[#5c5140] mt-0.5 truncate">
              Meta: {stage.nextMilestonePt}
            </p>
          </div>

          <button
            type="button"
            data-testid="kingdom-modal-close"
            onClick={onClose}
            aria-label="Fechar painel do reino"
            className="w-11 h-11 rounded-xl bg-[#efe8d8] border border-[#c8ba9f] text-[#2a2319] hover:bg-[#e5dcc7] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 py-2.5 border-b border-[#e0d6c3] flex items-center gap-1.5 overflow-x-auto hex-touch-scroll-x shrink-0 bg-[#f6f0e3]">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`kingdom-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#2a2319] text-[#fcf9f2]'
                    : 'bg-white border border-[#d9ceb8] text-[#3c3426] hover:bg-[#efe8d8]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.alert && (
                  <span className="inline-block px-1.5 py-0.5 rounded bg-amber-500 text-[#1f1a12] text-[10px] leading-none font-bold">
                    1
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto hex-touch-scroll p-4 sm:p-5 space-y-4">
          {activeTab === 'economy' && (
            <div className="space-y-4">
              {/* Calendar, Season & Climate */}
              <section
                data-testid="season-climate-card"
                className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    Calendário, Estação e Clima
                  </h3>
                  <span className="text-xs font-bold text-[#3c3426] tabular-nums">
                    {calendar.formattedDatePt}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Estação</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {calendar.seasonLabelPt}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Ciclo Visual</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12] flex items-center gap-1.5">
                      {renderPhaseIcon()}
                      <span>{DAY_PHASE_META[dayPhase].labelPt}</span>
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Tempo</p>
                    <p className="mt-0.5 font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                      {renderWeatherIcon()}
                      <span className="truncate">{climateWeather.labelPt}</span>
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Inverno</p>
                    <p
                      className={`mt-0.5 font-display text-base font-bold ${
                        calendar.season === 'winter' || calendar.isWinterWarning
                          ? 'text-sky-800'
                          : 'text-[#1f1a12]'
                      }`}
                    >
                      {calendar.season === 'winter'
                        ? `Ativo (${calendar.turnsUntilNextSeason}t)`
                        : `Em ${calendar.turnsUntilWinter}t`}
                    </p>
                  </div>
                </div>

                <p className="text-xs font-medium text-[#3c3426]">
                  {seasonProfile.descriptionPt}
                  {climateWeather.id !== 'clear'
                    ? ` Clima (${climateWeather.turnsRemaining}t): ${climateWeather.descriptionPt}`
                    : ''}
                </p>

                <p className="text-[11px] font-semibold text-[#5c5140] tabular-nums">
                  Reserva de alimento: {kingdomState.resources.food} ({formatSigned(economy.foodNet)}/turno)
                  {economy.seasonalSummaryPt ? ` · ${economy.seasonalSummaryPt}` : ''}
                </p>
              </section>

              {/* Population & Workers */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    População e Mão de Obra
                  </h3>
                  <span className="text-xs font-bold text-[#3c3426] tabular-nums">
                    Eficiência {Math.round(economy.population.efficiency * 100)}%
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Moradores</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {economy.population.current} / {economy.population.capacity}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Livres</p>
                    <p className="mt-0.5 font-display text-base font-bold text-emerald-800">
                      {economy.population.availableWorkers}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Obras / Tropas</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {economy.population.buildingWorkersAssigned}/{economy.population.buildingWorkersRequired}
                      {economy.population.unitWorkersUsed > 0
                        ? ` + ${economy.population.unitWorkersUsed}t`
                        : ''}
                      {economy.population.expansionWorkersUsed > 0
                        ? ` + ${economy.population.expansionWorkersUsed}exp`
                        : ''}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Crescimento</p>
                    <p
                      className={`mt-0.5 font-display text-base font-bold ${
                        economy.population.projectedGrowth < 0
                          ? 'text-rose-700'
                          : 'text-[#1f1a12]'
                      }`}
                    >
                      {formatSigned(economy.population.projectedGrowth)} / turno
                    </p>
                  </div>
                </div>

                {economy.population.efficiencyReasonPt && (
                  <p
                    className={`text-xs font-semibold ${
                      economy.population.hasFoodDeficit || economy.population.efficiency < 0.99
                        ? 'text-rose-700'
                        : 'text-[#5c5140]'
                    }`}
                  >
                    {economy.population.efficiencyReasonPt}
                  </p>
                )}

                <div className="pt-2 border-t border-[#ece4d3] flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                    Operando: {economy.operationCounts.operating}
                  </span>
                  {economy.operationCounts.partial > 0 && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                      Parcial: {economy.operationCounts.partial}
                    </span>
                  )}
                  {economy.operationCounts.idle > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900">
                      Parado: {economy.operationCounts.idle}
                    </span>
                  )}
                  {economy.operationCounts.underConstruction > 0 && (
                    <span className="px-2 py-0.5 rounded bg-[#f7f2e6] text-[#5c5140]">
                      Em obra: {economy.operationCounts.underConstruction}
                    </span>
                  )}
                </div>

                {economy.attentionHexKeys.length > 0 && (
                  <div className="space-y-1 text-xs">
                    {economy.attentionHexKeys.slice(0, 4).map((bKey) => {
                      const rep = economy.buildingsByKey[bKey];
                      if (!rep) return null;
                      return (
                        <div
                          key={bKey}
                          className="flex items-center justify-between gap-2 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="font-bold text-[#1f1a12]">
                            {rep.labelPt} ({rep.statusLabelPt})
                          </span>
                          <span className="text-[11px] text-rose-800 truncate">
                            {rep.reasonPt}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Territorial Capacity & Organic Expansion */}
              <section
                data-testid="territory-capacity-card"
                className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Flag className="w-4 h-4 text-amber-600" aria-hidden="true" />
                    Capacidade Territorial e Expansão
                  </h3>
                  <span className="text-xs font-bold text-[#3c3426] tabular-nums">
                    Restam {territorySummary.remaining} {territorySummary.remaining === 1 ? 'vaga' : 'vagas'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Controlados</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {territorySummary.controlled}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Em Curso</p>
                    <p className="mt-0.5 font-display text-base font-bold text-sky-700">
                      {territorySummary.inProgress}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Capacidade</p>
                    <p className="mt-0.5 font-display text-base font-bold text-emerald-800">
                      {territorySummary.used} / {territorySummary.capacity}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Alcance Adm.</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {territorySummary.maxAnchorReach} hexes
                    </p>
                  </div>
                </div>

                <p className="text-[11px] font-semibold text-[#5c5140] tabular-nums">
                  Base +{territorySummary.baseCapacity} · População +{territorySummary.populationBonus} · Infraestrutura +{territorySummary.infrastructureBonus}
                  {territorySummary.cityBonus > 0 ? ` · Cidades +${territorySummary.cityBonus}` : ''}
                  {territorySummary.roadBonus > 0 ? ` · Estradas +${territorySummary.roadBonus}` : ''}
                  {` · Tecnologia +${territorySummary.techBonus}`}
                </p>

                {(kingdomState.expansions ?? []).length > 0 && (
                  <div className="pt-2 border-t border-[#ece4d3] space-y-1.5 text-xs">
                    {(kingdomState.expansions ?? []).map((exp) => {
                      const tile = kingdomState.worldState.hexes[`${exp.q},${exp.r}`];
                      const info = getHexTerrainAndResource(exp.q, exp.r, tile);
                      return (
                        <div
                          key={`${exp.q},${exp.r}`}
                          className="flex items-center justify-between gap-2 bg-sky-50 border border-sky-200 rounded-lg px-3 py-1.5"
                        >
                          <span className="font-bold text-[#1f1a12]">
                            Incorporando {TERRAIN_METADATA[info.terrainType].labelPt}
                          </span>
                          <span className="text-[11px] font-bold text-sky-800 tabular-nums">
                            {exp.turnsRemaining}/{exp.totalTurns}t · {exp.workersCommitted} trab.
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Organic Cities, Regional Districts & Road Network */}
              <section
                data-testid="cities-network-card"
                className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Cidades, Distritos e Rede Viária
                  </h3>
                  <span className="text-xs font-bold text-[#3c3426] tabular-nums">
                    {(kingdomState.cities ?? []).length}{' '}
                    {(kingdomState.cities ?? []).length === 1 ? 'cidade' : 'cidades'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Estradas</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      {economy.roadConnectivity?.totalRoadTiles ?? 0}
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Rede / Corredores</p>
                    <p className="mt-0.5 font-display text-base font-bold text-emerald-800">
                      +{formatCash(economy.networkTradeGold + economy.corridorTradeGold)}/t
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Manut. Viária</p>
                    <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                      -{formatCash(economy.roadMaintenanceGold)}/t
                    </p>
                  </div>
                  <div className="bg-[#f7f2e6] rounded-lg p-2.5">
                    <p className="text-[10px] font-bold uppercase text-[#6e604a]">Distritos</p>
                    <p className="mt-0.5 font-display text-base font-bold text-sky-800">
                      {economy.regionalSummary?.allDistricts.length ?? 0}
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  {(kingdomState.cities ?? []).map((city) => (
                    <div
                      key={city.id}
                      className="bg-[#f7f2e6] border border-[#e0d6c3] rounded-lg p-2.5 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-display text-xs font-bold text-[#1f1a12]">
                          {city.name} · {city.stageLabelPt} (Estágio {city.level}/5)
                        </span>
                        <span className="text-[11px] font-semibold text-[#5c5140] tabular-nums">
                          População: {city.population}/{city.housingCapacity} · Cresc.{' '}
                          {city.growthPerTurn >= 0 ? '+' : ''}
                          {city.growthPerTurn}/t · Livres: {city.availableWorkers}
                          {(city.regionHexKeys?.length ?? 0) > 0
                            ? ` · ${city.regionHexKeys?.length} hexes`
                            : ''}
                          {city.nextLevelScore !== null
                            ? ` · Evol. ${city.developmentScore}/${city.nextLevelScore}`
                            : ' · Máx.'}
                        </span>
                      </div>
                      {(economy.population.hasFoodDeficit ||
                        city.population >= city.housingCapacity) && (
                        <p className="text-[11px] font-bold text-rose-700">
                          {economy.population.hasFoodDeficit
                            ? 'Escassez de Alimento — crescimento pausado'
                            : 'Habitação lotada — construa Casas ou Vilas para crescer'}
                        </p>
                      )}

                      {city.specializations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {city.specializations.map((spec, idx) => (
                            <span
                              key={spec.id}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                idx === 0
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              {spec.labelPt} · {spec.stageLabelPt}
                            </span>
                          ))}
                          {city.connectedCityIds.length > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                              Conectada a {city.connectedCityIds.length}{' '}
                              {city.connectedCityIds.length === 1 ? 'cidade' : 'cidades'}
                            </span>
                          )}
                        </div>
                      )}

                      {city.primarySpecialization && (
                        <p className="text-[11px] font-semibold text-emerald-900">
                          Bônus Regional: {city.primarySpecialization.bonusSummaryPt}
                        </p>
                      )}

                      {city.districts.length > 0 && (
                        <p className="text-[11px] text-[#3c3426]">
                          Distritos:{' '}
                          {city.districts.map((d) => `${d.labelPt} (${d.summaryPt})`).join(' · ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {/* Active Multi-Turn Effects */}
              {kingdomState.activeEffects.length > 0 && (
                <section
                  data-testid="active-effects-card"
                  className="bg-amber-50 border border-amber-400 rounded-xl p-3.5 space-y-2"
                >
                  <h3 className="font-display text-sm font-bold text-amber-950 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Efeitos Mundiais Ativos
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {kingdomState.activeEffects.map((eff) => (
                      <div
                        key={eff.id}
                        className="flex items-center justify-between gap-2 bg-white/80 border border-amber-200 rounded-lg px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#1f1a12]">{eff.titlePt}</p>
                          <p className="text-[11px] text-[#5c5140]">{eff.descriptionPt}</p>
                        </div>
                        <span className="px-2 py-1 rounded-md bg-amber-200/80 text-amber-950 text-[11px] font-bold whitespace-nowrap tabular-nums">
                          {eff.turnsRemaining} {eff.turnsRemaining === 1 ? 'turno' : 'turnos'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Active Multi-Turn Constructions Queue */}
              {kingdomState.constructions.length > 0 && (
                <section
                  data-testid="active-constructions-card"
                  className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2"
                >
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Hammer className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Obras em Andamento ({kingdomState.constructions.length})
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {kingdomState.constructions.map((c) => {
                      const def = getBuildingDefinition(c.assetName);
                      const modLabel =
                        c.kind === 'module' && c.moduleId && c.moduleId in BUILDING_MODULES
                          ? BUILDING_MODULES[c.moduleId].labelPt
                          : null;
                      const title =
                        c.kind === 'upgrade'
                          ? `${def.labelPt} → Nv. ${toRomanLevel(c.targetLevel ?? 2)}`
                          : modLabel
                            ? `${def.labelPt} · Módulo: ${modLabel}`
                            : def.labelPt;
                      return (
                        <div
                          key={`${c.q},${c.r}`}
                          className="flex items-center justify-between gap-2 bg-[#f7f2e6] rounded-lg px-3 py-2"
                        >
                          <span className="font-bold text-[#1f1a12]">{title}</span>
                          <span className="text-[11px] font-bold text-amber-800 tabular-nums">
                            Faltam {c.turnsRemaining}/{c.totalTurns} turnos
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Treasury & Resources Table */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                  <Coins className="w-4 h-4 text-amber-600" aria-hidden="true" />
                  Balanço de Recursos por Turno
                </h3>

                <div className="divide-y divide-[#ece4d3] text-xs tabular-nums">
                  <div className="py-2 flex items-center justify-between gap-2">
                    <span className="font-bold text-[#1f1a12]">Ouro (Tesouro)</span>
                    <div className="text-right">
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {formatCash(kingdomState.worldState.cash)}
                      </span>
                      <span
                        className={`font-bold ${
                          economy.goldNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {economy.goldNet >= 0 ? '+' : ''}
                        {formatCash(economy.goldNet)}/turno
                      </span>
                      <p className="text-[11px] text-[#6e604a]">
                        Bruto {formatCash(economy.goldGross)} · Manutenção -{formatCash(economy.goldMaintenance)}
                        {economy.goldTradePactBonus > 0
                          ? ` · Acordos +${formatCash(economy.goldTradePactBonus)}`
                          : ''}
                        {economy.networkTradeGold + economy.corridorTradeGold > 0
                          ? ` · Rede Viária +${formatCash(economy.networkTradeGold + economy.corridorTradeGold)}`
                          : ''}
                        {economy.regionalBonusGold > 0
                          ? ` · Regiões +${formatCash(economy.regionalBonusGold)}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2a2319]">Madeira</span>
                    <div>
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {kingdomState.resources.wood} / {economy.storageCaps.wood}
                      </span>
                      <span className="font-bold text-emerald-700">
                        {formatSigned(economy.woodNet)}/turno
                      </span>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2a2319]">Pedra</span>
                    <div>
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {kingdomState.resources.stone} / {economy.storageCaps.stone}
                      </span>
                      <span className="font-bold text-emerald-700">
                        {formatSigned(economy.stoneNet)}/turno
                      </span>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#2a2319]">Alimento</span>
                      <span className="ml-2 text-[11px] text-[#6e604a]">
                        (Consumo -{economy.foodConsumed}/turno)
                      </span>
                    </div>
                    <div>
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {kingdomState.resources.food} / {economy.storageCaps.food}
                      </span>
                      <span
                        className={`font-bold ${
                          economy.foodNet >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatSigned(economy.foodNet)}/turno
                      </span>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#2a2319]">Minério</span>
                      {economy.oreConsumed > 0 && (
                        <span className="ml-2 text-[11px] text-[#6e604a]">
                          (Fundição -{economy.oreConsumed}/turno)
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {kingdomState.resources.ore} / {economy.storageCaps.ore}
                      </span>
                      <span
                        className={`font-bold ${
                          economy.oreNet >= 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {formatSigned(economy.oreNet)}/turno
                      </span>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2a2319]">Metal</span>
                    <div>
                      <span className="font-bold text-[#1f1a12] mr-3">
                        {kingdomState.resources.metal} / {economy.storageCaps.metal}
                      </span>
                      <span className="font-bold text-emerald-700">
                        {formatSigned(economy.metalNet)}/turno
                      </span>
                    </div>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2a2319]">Ciência</span>
                    <span className="font-bold text-sky-700">
                      {formatSigned(economy.scienceNet)}/turno
                    </span>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'trade' && (
            <div className="space-y-4">
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Scale className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Mercado Real de Recursos
                  </h3>
                  <p className="text-xs text-[#5c5140] mt-0.5">
                    Preços variam conforme excedente, escassez, mercados, portos e acordos.
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p className="text-[11px] font-bold text-emerald-800">
                    Bônus Comercial: +{market.tradeBonusPercent}%
                  </p>
                  <p className="text-[11px] text-[#5c5140]">
                    Mercados/Portos: {market.marketCount} · Cidades na rede: {market.connectedCitiesCount}
                  </p>
                </div>
              </section>

              <section
                data-testid="trade-corridors-card"
                className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Route className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Corredores Comerciais entre Cidades
                  </h3>
                  <span className="text-xs font-bold text-emerald-800 tabular-nums">
                    {market.corridorCount} {market.corridorCount === 1 ? 'corredor' : 'corredores'}
                  </span>
                </div>
                {(economy.regionalSummary?.tradeCorridors ?? []).length > 0 ? (
                  <div className="space-y-1.5 text-xs">
                    {(economy.regionalSummary?.tradeCorridors ?? []).map((corr) => (
                      <div
                        key={corr.id}
                        className="flex items-center justify-between gap-2 bg-[#f7f2e6] rounded-lg px-3 py-1.5"
                      >
                        <span className="font-semibold text-[#1f1a12]">
                          {corr.cityAName} ↔ {corr.cityBName} ({corr.labelPt})
                        </span>
                        <span className="font-bold text-emerald-800 tabular-nums">
                          +{formatCash(corr.goldBonus)}/t
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#5c5140]">
                    Funde uma segunda cidade (Vila, Mansão ou Castelo) e ligue as cidades por estradas para abrir corredores comerciais de alto valor.
                  </p>
                )}
              </section>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {market.quotes.map((quote) => {
                  const statusClass =
                    quote.condition === 'excedente'
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : quote.condition === 'escassez'
                        ? 'bg-rose-100 text-rose-900 border-rose-300'
                        : 'bg-[#f4efe4] text-[#3c3426] border-[#d9ceb8]';
                  const buyLot = Math.max(1, Math.min(10, quote.cap - quote.stock));
                  const sellLot = Math.max(1, Math.min(10, quote.stock));
                  const canBuy =
                    quote.stock < quote.cap &&
                    kingdomState.worldState.cash >= buyLot * quote.buyPricePerUnit;
                  const canSell = quote.stock > 0;

                  return (
                    <div
                      key={quote.resource}
                      data-testid={`trade-card-${quote.resource}`}
                      className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5 tabular-nums"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-sm font-bold text-[#1f1a12]">
                            {quote.labelPt}
                          </p>
                          <p className="text-[11px] text-[#5c5140]">
                            Estoque: {quote.stock}/{quote.cap} ({formatSigned(quote.netPerTurn)}/t)
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusClass}`}
                        >
                          {quote.conditionLabelPt}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#f7f2e6] rounded-lg px-2.5 py-1.5">
                        <span className="text-[#5c5140]">
                          Compra: <strong className="text-[#1f1a12]">${quote.buyPricePerUnit}/un</strong>
                        </span>
                        <span className="text-[#5c5140]">
                          Venda: <strong className="text-emerald-800">${quote.sellPricePerUnit}/un</strong>
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          data-testid={`trade-buy-${quote.resource}`}
                          onClick={() => onTrade(quote.resource, 'buy', 10)}
                          className={`min-h-[42px] px-2.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            canBuy
                              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                              : 'bg-[#efe8d8] text-[#6e604a] border border-[#c8ba9f]'
                          }`}
                        >
                          +{buyLot} (${buyLot * quote.buyPricePerUnit})
                        </button>
                        <button
                          type="button"
                          data-testid={`trade-sell-${quote.resource}`}
                          onClick={() => onTrade(quote.resource, 'sell', 10)}
                          className={`min-h-[42px] px-2.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            canSell
                              ? 'bg-[#2a2319] text-[#fcf9f2] hover:bg-[#1f1a12]'
                              : 'bg-[#efe8d8] text-[#6e604a] border border-[#c8ba9f]'
                          }`}
                        >
                          -{sellLot} (+${sellLot * quote.sellPricePerUnit})
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'research' && (
            <div className="space-y-4">
              {/* Active Research Banner */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <FlaskConical className="w-4 h-4 text-sky-700" aria-hidden="true" />
                    Pesquisa Ativa · {kingdomState.research.unlocked.length}/{TECH_TREE.length}
                  </h3>
                  <span className="text-xs font-bold text-sky-700 tabular-nums">
                    +{economy.scienceNet} Ciência / turno
                  </span>
                </div>

                {activeTech ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#1f1a12] tabular-nums">
                      <span>
                        {activeTech.namePt}{' '}
                        <span className="font-normal text-[#6e604a]">
                          ({TECH_PATH_LABELS_PT[activeTech.path]} · Nível {activeTech.tier})
                        </span>
                      </span>
                      <span data-testid="active-tech-eta">
                        {(() => {
                          const eta = estimateTechTurns(
                            activeTech.costScience,
                            economy.scienceNet,
                            kingdomState.research.progressScience
                          );
                          return `${kingdomState.research.progressScience}/${activeTech.costScience} · ${
                            eta === null ? 'Sem ciência' : `~${eta}t`
                          }`;
                        })()}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[#e8dfd0] overflow-hidden">
                      <div
                        className="h-full bg-sky-600 transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (kingdomState.research.progressScience / activeTech.costScience) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-[#5c5140]">{activeTech.effectsSummaryPt}</p>
                  </div>
                ) : (
                  <p className="text-xs text-emerald-700 font-semibold">
                    Todas as {TECH_TREE.length} tecnologias foram pesquisadas!
                  </p>
                )}
              </section>

              {/* Strategic Doctrinal Choices (Mutually Exclusive Trade-offs) */}
              <section
                data-testid="tech-doctrines-section"
                className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Scale className="w-4 h-4 text-amber-700" aria-hidden="true" />
                    Doutrinas Estratégicas (Escolhas Permanentes)
                  </h3>
                  <span className="text-[11px] font-semibold text-[#5c5140] tabular-nums">
                    {Object.keys(kingdomState.research.chosenDoctrines ?? {}).length}/
                    {TECH_DOCTRINE_GROUPS.length} definidas
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  {TECH_DOCTRINE_GROUPS.map((group) => {
                    const chosenId = kingdomState.research.chosenDoctrines?.[group.id] ?? null;
                    const reqTech = TECH_BY_ID[group.requiredTech];
                    const unlockedGroup = kingdomState.research.unlocked.includes(group.requiredTech);
                    return (
                      <div
                        key={group.id}
                        data-testid={`doctrine-group-${group.id}`}
                        className="bg-[#f7f2e6] border border-[#e0d6c3] rounded-xl p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <p className="font-display text-xs font-bold text-[#1f1a12]">
                            {group.titlePt}
                          </p>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              chosenId
                                ? 'bg-emerald-700 text-white'
                                : unlockedGroup
                                  ? 'bg-amber-200 text-amber-950'
                                  : 'bg-[#e5dcc7] text-[#5c5140]'
                            }`}
                          >
                            {chosenId
                              ? 'Definida'
                              : unlockedGroup
                                ? 'Escolha 1 opção'
                                : `Requer ${reqTech?.namePt ?? group.requiredTech}`}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {group.options.map((opt) => {
                            const isChosen = chosenId === opt.id;
                            const isLockedOut = Boolean(chosenId && chosenId !== opt.id);
                            const check = canChooseDoctrine(
                              kingdomState.research,
                              group.id,
                              opt.id
                            );
                            return (
                              <div
                                key={opt.id}
                                data-testid={`doctrine-option-${opt.id}`}
                                className={`rounded-lg border p-2.5 flex flex-col justify-between gap-2 ${
                                  isChosen
                                    ? 'bg-emerald-50 border-emerald-500'
                                    : isLockedOut
                                      ? 'bg-[#f1eadc] border-[#ddd2be] opacity-60'
                                      : 'bg-white border-[#d9ceb8]'
                                }`}
                              >
                                <div className="space-y-0.5">
                                  <p className="text-xs font-bold text-[#1f1a12]">
                                    {opt.namePt}
                                  </p>
                                  <p className="text-[11px] font-semibold text-emerald-800">
                                    Ganho: {opt.gainSummaryPt}
                                  </p>
                                  <p className="text-[11px] font-medium text-amber-900">
                                    Contrapartida: {opt.tradeoffSummaryPt}
                                  </p>
                                </div>
                                {isChosen ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-800">
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    Doutrina ativa
                                  </span>
                                ) : !isLockedOut && check.ok && onSelectDoctrine ? (
                                  <button
                                    type="button"
                                    data-testid={`doctrine-select-${opt.id}`}
                                    onClick={() => onSelectDoctrine(group.id, opt.id)}
                                    className="min-h-[36px] px-2.5 rounded-lg bg-[#2a2319] text-white text-[11px] font-bold hover:bg-[#1f1a12] cursor-pointer"
                                  >
                                    Adotar Doutrina
                                  </button>
                                ) : (
                                  <span className="text-[10px] font-semibold text-[#6e604a]">
                                    {isLockedOut
                                      ? 'Descartada pela escolha oposta'
                                      : check.reasonPt ?? 'Bloqueada'}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 6-Path Selector Bar (compact & touch-friendly for mobile) */}
              <div
                data-testid="tech-path-selector"
                className="flex gap-1.5 overflow-x-auto pb-1 hex-touch-scroll-x"
              >
                {(Object.keys(TECH_PATHS) as TechPathId[]).map((pathId) => {
                  const ids = TECH_PATHS[pathId];
                  const doneCount = ids.filter((id) =>
                    kingdomState.research.unlocked.includes(id)
                  ).length;
                  const hasActive = ids.some(
                    (id) => kingdomState.research.activeTechId === id
                  );
                  const hasAvail = ids.some((id) =>
                    canStartResearch(kingdomState.research, id)
                  );
                  const isSelected = selectedTechPath === pathId;
                  const shortLabel: Record<TechPathId, string> = {
                    agricultura: 'Agricultura',
                    engenharia: 'Engenharia',
                    metalurgia: 'Metalurgia',
                    comercio: 'Comércio',
                    militar: 'Militar',
                    conhecimento: 'Conhecimento',
                  };

                  return (
                    <button
                      key={pathId}
                      type="button"
                      data-testid={`tech-path-tab-${pathId}`}
                      onClick={() => setSelectedTechPath(pathId)}
                      className={`min-h-[42px] px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#2a2319] text-white border-[#1f1a12]'
                          : 'bg-white text-[#2a2319] border-[#d9ceb8] hover:bg-[#f5efe1]'
                      }`}
                    >
                      <span>{shortLabel[pathId]}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-md text-[10px] tabular-nums ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : doneCount === ids.length
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-[#efe8d8] text-[#5c5140]'
                        }`}
                      >
                        {doneCount}/{ids.length}
                      </span>
                      {hasActive ? (
                        <span
                          className="w-2 h-2 rounded-full bg-sky-400"
                          title="Pesquisa ativa neste caminho"
                        />
                      ) : hasAvail ? (
                        <span
                          className="w-2 h-2 rounded-full bg-amber-400"
                          title="Tecnologia disponível"
                        />
                      ) : null}
                    </button>
                  );
                })}
                <button
                  type="button"
                  data-testid="tech-path-tab-all"
                  onClick={() => setSelectedTechPath('all')}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    selectedTechPath === 'all'
                      ? 'bg-[#2a2319] text-white border-[#1f1a12]'
                      : 'bg-[#efe8d8] text-[#2a2319] border-[#c8ba9f] hover:bg-[#e5dcc7]'
                  }`}
                >
                  Visão Geral ({TECH_TREE.length})
                </button>
              </div>

              {/* Structured 4-Tier Tree per Selected Path (or All 6 Paths) */}
              <div className="space-y-4">
                {(selectedTechPath === 'all'
                  ? (Object.keys(TECH_PATHS) as TechPathId[])
                  : [selectedTechPath]
                ).map((pathId) => {
                  const pathTechIds = TECH_PATHS[pathId];
                  const unlockedInPath = pathTechIds.filter((id) =>
                    kingdomState.research.unlocked.includes(id)
                  ).length;

                  return (
                    <section
                      key={pathId}
                      data-testid={`tech-path-section-${pathId}`}
                      className="bg-white/80 border border-[#d9ceb8] rounded-2xl p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#e8dfd0]">
                        <h4 className="font-display text-xs sm:text-sm font-bold text-[#1f1a12]">
                          {TECH_PATH_LABELS_PT[pathId]}
                        </h4>
                        <span className="text-[11px] font-bold text-[#5c5140] tabular-nums">
                          {unlockedInPath}/{pathTechIds.length} níveis concluídos
                        </span>
                      </div>

                      <div className="space-y-0">
                        {pathTechIds.map((techId, tierIdx) => {
                          const tech = TECH_BY_ID[techId];
                          const unlocked = kingdomState.research.unlocked.includes(tech.id);
                          const isActive = kingdomState.research.activeTechId === tech.id;
                          const available = canStartResearch(kingdomState.research, tech.id);
                          const tierRoman = ['I', 'II', 'III', 'IV'][tech.tier - 1] ?? String(tech.tier);

                          return (
                            <div key={tech.id}>
                              {/* Visual Prerequisite Connector Between Tiers */}
                              {tierIdx > 0 && (
                                <div className="flex justify-center py-0.5" aria-hidden="true">
                                  <div
                                    className={`w-0.5 h-3.5 ${
                                      unlocked || isActive || available
                                        ? 'bg-emerald-500'
                                        : 'bg-[#d4c8b0]'
                                    }`}
                                  />
                                </div>
                              )}

                              <div
                                data-testid={`tech-card-${tech.id}`}
                                className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                                  unlocked
                                    ? 'bg-emerald-50/85 border-emerald-300'
                                    : isActive
                                      ? 'bg-sky-50/90 border-sky-400 shadow-xs'
                                      : available
                                        ? 'bg-amber-50/40 border-amber-300'
                                        : 'bg-[#faf6ee] border-[#e2d8c5] opacity-90'
                                }`}
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                        unlocked
                                          ? 'bg-emerald-700 text-white'
                                          : isActive
                                            ? 'bg-sky-700 text-white'
                                            : available
                                              ? 'bg-amber-500 text-[#1f1a12]'
                                              : 'bg-[#e5dcc7] text-[#5c5140]'
                                      }`}
                                    >
                                      Nível {tierRoman}
                                    </span>
                                    <span className="font-display text-sm font-bold text-[#1f1a12]">
                                      {tech.namePt}
                                    </span>
                                    <span className="text-[11px] font-bold text-[#5c5140] tabular-nums">
                                      {tech.costScience} Ciência
                                      {!unlocked
                                        ? (() => {
                                            const eta = estimateTechTurns(
                                              tech.costScience,
                                              economy.scienceNet,
                                              isActive ? kingdomState.research.progressScience : 0
                                            );
                                            return eta === null ? '' : ` · ~${eta}t`;
                                          })()
                                        : ''}
                                    </span>
                                  </div>

                                  <p className="text-xs text-[#2a2319] font-medium">
                                    {tech.effectsSummaryPt}
                                  </p>

                                  {tech.prerequisites.length > 0 && (
                                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                      <span className="text-[10px] font-bold uppercase text-[#6e604a]">
                                        Requisitos:
                                      </span>
                                      {tech.prerequisites.map((preId) => {
                                        const preDef = TECH_BY_ID[preId];
                                        const preDone =
                                          kingdomState.research.unlocked.includes(preId);
                                        return (
                                          <span
                                            key={preId}
                                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                              preDone
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : 'bg-rose-100 text-rose-800'
                                            }`}
                                          >
                                            {preDone ? '✓' : '•'} {preDef?.namePt ?? preId}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}

                                  {tech.descriptionPt && (
                                    <details className="pt-0.5 text-[11px] text-[#5c5140]">
                                      <summary className="cursor-pointer font-semibold text-emerald-800 hover:text-emerald-950">
                                        Detalhes da tecnologia
                                      </summary>
                                      <p className="mt-1 leading-snug">{tech.descriptionPt}</p>
                                    </details>
                                  )}
                                </div>

                                <div className="shrink-0">
                                  {unlocked ? (
                                    <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold whitespace-nowrap">
                                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                      Concluída
                                    </span>
                                  ) : isActive ? (
                                    <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-sky-700 text-white text-xs font-bold whitespace-nowrap">
                                      Em Pesquisa
                                    </span>
                                  ) : available ? (
                                    <button
                                      type="button"
                                      data-testid={`tech-select-${tech.id}`}
                                      onClick={() => onSelectTech(tech.id)}
                                      className="min-h-[44px] px-4 rounded-xl bg-[#2a2319] text-white text-xs font-bold hover:bg-[#1f1a12] whitespace-nowrap cursor-pointer"
                                    >
                                      Pesquisar
                                    </button>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#efe8d8] text-[#6e604a] text-xs font-semibold whitespace-nowrap">
                                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                      Bloqueada
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'military' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                <div className="bg-white border border-[#d9ceb8] rounded-xl p-2.5">
                  <p className="text-[10px] font-bold uppercase text-[#6e604a]">Ataque</p>
                  <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                    {militaryPower.attackPower}
                  </p>
                </div>
                <div className="bg-white border border-[#d9ceb8] rounded-xl p-2.5">
                  <p className="text-[10px] font-bold uppercase text-[#6e604a]">Defesa Total</p>
                  <p className="mt-0.5 font-display text-base font-bold text-emerald-800">
                    {militaryPower.defensePower}
                  </p>
                </div>
                <div className="bg-white border border-[#d9ceb8] rounded-xl p-2.5">
                  <p className="text-[10px] font-bold uppercase text-[#6e604a]">Tropas</p>
                  <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                    {militaryPower.unitCount}
                  </p>
                </div>
                <div className="bg-white border border-[#d9ceb8] rounded-xl p-2.5">
                  <p className="text-[10px] font-bold uppercase text-[#6e604a]">Manutenção</p>
                  <p className="mt-0.5 font-display text-base font-bold text-[#1f1a12]">
                    {formatCash(militaryPower.unitMaintenanceGold)}/t
                  </p>
                  {(militaryPower.upkeepDiscountPct ?? 0) > 0 && (
                    <p className="text-[10px] font-bold text-emerald-800">
                      -{militaryPower.upkeepDiscountPct}% por Quartel/Arsenal
                    </p>
                  )}
                </div>
              </div>

              {/* Active Player Units */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                  <Swords className="w-4 h-4 text-rose-700" aria-hidden="true" />
                  Suas Unidades ({playerUnits.length})
                </h3>

                {playerUnits.length === 0 ? (
                  <p className="text-xs text-[#5c5140]">
                    Nenhuma tropa ativa. Pesquise Militar e construa um Quartel ou selecione o Castelo Real no mapa para recrutar tropas.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {playerUnits.map((unit) => {
                      const def = UNIT_CATALOG[unit.type];
                      return (
                        <div
                          key={unit.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[#f7f2e6] border border-[#e0d6c3]"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#1f1a12]">
                              {def.namePt} · HP {unit.hp}/{unit.maxHp}
                            </p>
                            <p className="text-[11px] text-[#5c5140]">
                              ATQ {def.attack} · DEF {def.defense} ·{' '}
                              {unit.movedThisTurn ? 'Agiu neste turno' : 'Pronta para mover'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onFocusUnit(unit)}
                            className="min-h-[40px] px-3 rounded-lg bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                          >
                            Selecionar
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Unit Roster Reference */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2">
                <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-[#3c3426]" aria-hidden="true" />
                  Recrutamento (Toque no Castelo, Quartel ou Porto)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {Object.values(UNIT_CATALOG).map((u) => {
                    const locked =
                      u.requiredTech !== null &&
                      !kingdomState.research.unlocked.includes(u.requiredTech);
                    return (
                      <div
                        key={u.type}
                        className="p-2.5 rounded-lg bg-[#f7f2e6] border border-[#e0d6c3] space-y-0.5 tabular-nums"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#1f1a12]">{u.namePt}</span>
                          <span className="text-[11px] font-bold text-[#5c5140]">
                            ATQ {u.attack} · DEF {u.defense}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#5c5140]">
                          {formatCash(u.cost.gold)} · {u.cost.wood} Mad · {u.cost.food} Alim · {u.cost.ore} Min
                          {u.cost.metal > 0 ? ` · ${u.cost.metal} Met` : ''}
                        </p>
                        {locked && u.requiredTech && (
                          <p className="text-[11px] font-semibold text-rose-700">
                            Requer {TECH_BY_ID[u.requiredTech].namePt}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {activeTab === 'diplomacy' && (
            <div className="space-y-4">
              {/* Active Event */}
              {kingdomState.activeEvent && (
                <section
                  data-testid="active-event-card"
                  className="bg-gradient-to-br from-amber-50 to-[#fcf9f2] border-2 border-amber-500 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border-2 border-amber-500 flex items-center justify-center shrink-0">
                      <Sparkles className="w-6 h-6 text-amber-800" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-amber-200/80 text-[10px] font-bold uppercase tracking-wide text-amber-950">
                          Decisão · Turno {kingdomState.activeEvent.turn}
                        </span>
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#1f1a12] mt-1 leading-snug">
                        {kingdomState.activeEvent.titlePt}
                      </h3>
                      <p className="text-xs sm:text-sm text-[#3c3426] mt-1 leading-relaxed">
                        {kingdomState.activeEvent.descriptionPt}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    {kingdomState.activeEvent.choices.map((choice, idx) => (
                      <button
                        key={choice.id}
                        type="button"
                        data-testid={`event-choice-${choice.id}`}
                        onClick={() => onResolveEvent(choice.id)}
                        className={`min-h-[58px] p-3.5 rounded-xl border-2 text-left transition-colors cursor-pointer ${
                          idx === 0
                            ? 'bg-white border-[#3c3426] hover:bg-amber-50/70 shadow-[0_2px_0_#3c3426]'
                            : 'bg-[#f7f1e3] border-[#a89b82] hover:bg-white'
                        }`}
                      >
                        <span className="block text-sm font-bold text-[#1f1a12]">
                          {choice.labelPt}
                        </span>
                        <span className="block text-xs text-[#5c5140] mt-0.5 leading-snug">
                          Consequência: {choice.descriptionPt}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Rival Factions */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <Handshake className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    Facções Vizinhas
                  </h3>
                  {!isAutonomousAiEnabled() && (
                    <span
                      data-testid="ai-suspended-note"
                      className="text-[11px] font-semibold text-[#5c5140]"
                    >
                      Ações autônomas das IAs pausadas para testes
                    </span>
                  )}
                </div>

                {kingdomState.factions.map((faction) => {
                  const tiles = countFactionTerritory(
                    kingdomState.worldState,
                    faction.id
                  );
                  const factionUnits = kingdomState.units.filter(
                    (u) => u.owner === faction.id && u.hp > 0
                  ).length;
                  const relationLabel =
                    faction.relation === 'hostile'
                      ? 'Hostil'
                      : faction.relation === 'trade_pact'
                        ? 'Acordo Comercial (+$20/t)'
                        : faction.relation === 'truce'
                          ? `Trégua (${faction.truceTurnsRemaining}t)`
                          : 'Neutra';

                  return (
                    <div
                      key={faction.id}
                      data-testid={`faction-card-${faction.id}`}
                      className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3.5 h-3.5 rounded-sm shrink-0 border border-black/20"
                            style={{ backgroundColor: faction.colorHex }}
                          />
                          <div className="min-w-0">
                            <p className="font-display text-sm font-bold text-[#1f1a12] truncate">
                              {faction.namePt}
                            </p>
                            <p className="text-[11px] text-[#5c5140] tabular-nums">
                              {tiles} territórios · {faction.population} hab · {factionUnits}{' '}
                              {factionUnits === 1 ? 'tropa' : 'tropas'} · {faction.unlockedTechs.length} techs
                            </p>
                            <p className="text-[11px] font-semibold text-[#3c3426] tabular-nums">
                              Tesouro {formatCash(faction.cash)} · Relação: {relationLabel}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {faction.relation !== 'truce' &&
                          faction.relation !== 'trade_pact' && (
                            <button
                              type="button"
                              data-testid={`diplomacy-truce-${faction.id}`}
                              onClick={() => onDiplomacy(faction.id, 'truce')}
                              className="min-h-[42px] px-3 rounded-lg bg-[#efe8d8] border border-[#c8ba9f] text-xs font-bold text-[#1f1a12] hover:bg-[#e5dcc7] whitespace-nowrap cursor-pointer"
                            >
                              Trégua ($220)
                            </button>
                          )}

                        {faction.relation !== 'trade_pact' && (
                          <button
                            type="button"
                            data-testid={`diplomacy-trade-${faction.id}`}
                            onClick={() => onDiplomacy(faction.id, 'trade_pact')}
                            className={`min-h-[42px] px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer ${
                              faction.relation === 'hostile'
                                ? 'bg-[#efe8d8] border border-[#c8ba9f] text-[#6e604a]'
                                : 'bg-emerald-700 text-white hover:bg-emerald-800'
                            }`}
                          >
                            {faction.relation === 'hostile'
                              ? 'Comércio (requer Trégua)'
                              : 'Acordo Comercial ($300)'}
                          </button>
                        )}

                        {faction.relation !== 'hostile' && (
                          <button
                            type="button"
                            data-testid={`diplomacy-war-${faction.id}`}
                            onClick={() => onDiplomacy(faction.id, 'war')}
                            className="min-h-[42px] px-3 rounded-lg bg-rose-700 text-white text-xs font-bold hover:bg-rose-800 whitespace-nowrap cursor-pointer"
                          >
                            Declarar Guerra
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </section>

              {/* Recent Events History */}
              {kingdomState.eventHistory.length > 0 && (
                <section className="bg-white border border-[#d9ceb8] rounded-xl p-3.5 space-y-2">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12]">
                    Histórico do Reino
                  </h3>
                  <div className="divide-y divide-[#ece4d3] text-xs">
                    {kingdomState.eventHistory.slice(0, 5).map((item, idx) => (
                      <div key={`${item.turn}-${idx}`} className="py-1.5">
                        <span className="font-bold text-[#1f1a12]">
                          T{item.turn} · {item.titlePt}:
                        </span>{' '}
                        <span className="text-[#5c5140]">{item.outcomePt}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {activeTab === 'exploration' && (
            <div className="space-y-4" data-testid="kingdom-exploration-panel">
              {/* KPI Overview */}
              <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-white border border-[#d9ceb8] rounded-xl p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e604a] flex items-center gap-1">
                    <Compass className="w-3.5 h-3.5 text-sky-700" aria-hidden="true" />
                    <span>Alcance Atual</span>
                  </p>
                  <p
                    className="font-display text-xl font-bold text-[#1f1a12] mt-1"
                    data-testid="exploration-effective-range"
                  >
                    {effectiveRangeSummary.effectiveRange} hexes
                  </p>
                  <p className="text-[11px] text-[#5c5140] mt-0.5 leading-snug">
                    Base {effectiveRangeSummary.baseRange}
                    {effectiveRangeSummary.techAndDoctrineBonus > 0
                      ? ` · +${effectiveRangeSummary.techAndDoctrineBonus} pesq.`
                      : ''}
                    {effectiveRangeSummary.observationBonus > 0
                      ? ` · +${effectiveRangeSummary.observationBonus} obs.`
                      : ''}
                    {effectiveRangeSummary.temporaryBonus > 0
                      ? ` · +${effectiveRangeSummary.temporaryBonus} mapa (${effectiveRangeSummary.temporaryTurnsRemaining}t)`
                      : ''}
                  </p>
                </div>

                <div className="bg-white border border-[#d9ceb8] rounded-xl p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e604a] flex items-center gap-1">
                    <Eye className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Mapa Revelado</span>
                  </p>
                  <p
                    className="font-display text-xl font-bold text-[#1f1a12] mt-1"
                    data-testid="exploration-revealed-count"
                  >
                    {exploration.revealedKeys.length}
                    {totalWorldHexes > 0 ? `/${totalWorldHexes}` : ''}
                  </p>
                  <p className="text-[11px] text-[#5c5140] mt-0.5">
                    {totalWorldHexes > 0
                      ? `${Math.min(100, Math.round((exploration.revealedKeys.length / totalWorldHexes) * 100))}% conhecido`
                      : 'Sem hexes no mapa'}
                  </p>
                </div>

                <div className="bg-white border border-[#d9ceb8] rounded-xl p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e604a]">
                    Explorações
                  </p>
                  <p
                    className="font-display text-xl font-bold text-[#1f1a12] mt-1"
                    data-testid="exploration-count"
                  >
                    {exploration.explorationCount}
                  </p>
                  <p className="text-[11px] text-[#5c5140] mt-0.5">
                    {exploration.activeExplorers.length} em andamento
                  </p>
                </div>

                <div className="bg-white border border-[#d9ceb8] rounded-xl p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e604a] flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                    <span>Descobertas</span>
                  </p>
                  <p
                    className="font-display text-xl font-bold text-[#1f1a12] mt-1"
                    data-testid="exploration-discoveries-count"
                  >
                    {exploration.claimedDiscoveries.length}
                  </p>
                  <p className="text-[11px] text-[#5c5140] mt-0.5">
                    Ouro: {formatCash(kingdomState.worldState.cash)} · Comida:{' '}
                    {Math.round(kingdomState.resources.food)}
                  </p>
                </div>
              </section>

              {/* Latest Expedition Outcome */}
              {lastExplorationOutcomePt && (
                <section
                  data-testid="exploration-last-outcome"
                  className="bg-sky-50 border border-sky-300 rounded-xl p-3.5 flex items-start gap-2.5"
                >
                  <Compass className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-xs text-[#1f1a12]">
                    <p className="font-bold text-sky-900">Último resultado de exploração</p>
                    <p className="mt-0.5 text-[#3c3426]">{lastExplorationOutcomePt}</p>
                  </div>
                </section>
              )}

              {/* Selected Destination & Launch Panel */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="font-display text-sm font-bold text-[#1f1a12] flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                    <span>Destino Selecionado</span>
                  </h3>
                  {selectedHex && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#efe8d8] text-[#3c3426]">
                      Hex ({selectedHex.q}, {selectedHex.r}) ·{' '}
                      {VISIBILITY_LABEL_PT[
                        getKingdomHexVisibility(kingdomState, selectedHex.q, selectedHex.r)
                      ]}
                    </span>
                  )}
                </div>

                {selectedHex && selectedExplorationEval ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div className="rounded-lg bg-[#f6f0e3] border border-[#e0d6c3] p-2.5">
                        <p className="text-[10px] font-bold uppercase text-[#6e604a]">Custo Ouro</p>
                        <p className="font-bold text-[#1f1a12] mt-0.5">
                          {selectedExplorationEval.goldCost > 0
                            ? formatCash(selectedExplorationEval.goldCost)
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-[#f6f0e3] border border-[#e0d6c3] p-2.5">
                        <p className="text-[10px] font-bold uppercase text-[#6e604a]">Custo Comida</p>
                        <p className="font-bold text-[#1f1a12] mt-0.5">
                          {selectedExplorationEval.foodCost > 0
                            ? `${selectedExplorationEval.foodCost} comida`
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-[#f6f0e3] border border-[#e0d6c3] p-2.5">
                        <p className="text-[10px] font-bold uppercase text-[#6e604a]">Duração</p>
                        <p className="font-bold text-[#1f1a12] mt-0.5">
                          {selectedExplorationEval.turnsRequired > 0
                            ? `${selectedExplorationEval.turnsRequired} ${
                                selectedExplorationEval.turnsRequired === 1 ? 'turno' : 'turnos'
                              }`
                            : '—'}
                        </p>
                      </div>
                    </div>

                    {!selectedExplorationEval.canExplore && selectedExplorationEval.reason && (
                      <div
                        data-testid="exploration-blocked-reason"
                        className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 flex items-center gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                        <span>{selectedExplorationEval.reason}</span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="exploration-start-btn"
                        disabled={!selectedExplorationEval.canExplore || !onStartExploration}
                        onClick={() => {
                          if (selectedExplorationEval.canExplore && onStartExploration) {
                            onStartExploration(selectedHex.q, selectedHex.r);
                          }
                        }}
                        className={`min-h-[42px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors ${
                          selectedExplorationEval.canExplore
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer'
                            : 'bg-[#e6decb] text-[#7a6d57] cursor-not-allowed'
                        }`}
                      >
                        <Compass className="w-4 h-4" aria-hidden="true" />
                        <span>Enviar Expedição</span>
                      </button>

                      {onFocusCoord && (
                        <button
                          type="button"
                          onClick={() => {
                            onFocusCoord(selectedHex);
                            onClose();
                          }}
                          className="min-h-[42px] px-3.5 rounded-xl bg-[#efe8d8] border border-[#c8ba9f] text-[#2a2319] hover:bg-[#e5dcc7] text-xs font-bold cursor-pointer"
                        >
                          Focar no mapa
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#5c5140]">
                    Selecione um hexágono coberto por névoa no mapa para avaliar custo, distância e
                    enviar batedores.
                  </p>
                )}

                {/* Quick Frontier Suggestions */}
                {suggestedFrontierTargets.length > 0 && (
                  <div className="pt-2 border-t border-[#ece4d3] space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#6e604a]">
                      Fronteira inexplorada ao alcance
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {suggestedFrontierTargets.map(({ coord, evalRes }) => (
                        <div
                          key={`frontier-${coord.q}-${coord.r}`}
                          className="rounded-lg bg-[#f9f5eb] border border-[#dfd5bf] p-2.5 flex flex-col justify-between gap-2"
                        >
                          <div className="text-xs">
                            <p className="font-bold text-[#1f1a12]">
                              Hex ({coord.q}, {coord.r})
                            </p>
                            <p className="text-[11px] text-[#5c5140]">
                              Dist. {evalRes.distance} · {formatCash(evalRes.goldCost)} ·{' '}
                              {evalRes.foodCost} comida · {evalRes.turnsRequired}t
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              data-testid={`exploration-quick-${coord.q}-${coord.r}`}
                              disabled={!evalRes.canExplore || !onStartExploration}
                              onClick={() => {
                                if (evalRes.canExplore && onStartExploration) {
                                  onStartExploration(coord.q, coord.r);
                                }
                              }}
                              title={evalRes.reason}
                              className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold ${
                                evalRes.canExplore
                                  ? 'bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer'
                                  : 'bg-[#e6decb] text-[#7a6d57] cursor-not-allowed'
                              }`}
                            >
                              Explorar
                            </button>
                            {onFocusCoord && (
                              <button
                                type="button"
                                onClick={() => {
                                  onFocusCoord(coord);
                                  onClose();
                                }}
                                className="min-h-[36px] px-2.5 rounded-lg bg-white border border-[#c8ba9f] text-[#2a2319] text-[11px] font-bold hover:bg-[#efe8d8] cursor-pointer"
                              >
                                Ver
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Active Expeditions */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#1f1a12]">
                  Expedições Ativas ({exploration.activeExplorers.length})
                </h3>
                {exploration.activeExplorers.length === 0 ? (
                  <p className="text-xs text-[#5c5140]">
                    Nenhuma expedição em campo no momento. Expedições avançam automaticamente ao
                    passar o turno.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {exploration.activeExplorers.map((exp) => (
                      <div
                        key={exp.id}
                        data-testid={`active-explorer-${exp.id}`}
                        className="rounded-xl bg-[#f6f0e3] border border-[#dcd1ba] p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 text-xs">
                          <p className="font-bold text-[#1f1a12]">
                            Expedição #{exp.id} → Hex ({exp.targetCoord.q}, {exp.targetCoord.r})
                          </p>
                          <p className="text-[#5c5140] mt-0.5">
                            Origem ({exp.originCoord.q}, {exp.originCoord.r}) · Faltam{' '}
                            <span className="font-bold text-sky-800">
                              {exp.turnsRemaining} {exp.turnsRemaining === 1 ? 'turno' : 'turnos'}
                            </span>{' '}
                            (de {exp.totalTurns})
                          </p>
                        </div>
                        {onFocusCoord && (
                          <button
                            type="button"
                            onClick={() => {
                              onFocusCoord(exp.targetCoord);
                              onClose();
                            }}
                            className="min-h-[38px] px-3 rounded-lg bg-white border border-[#c8ba9f] text-[#2a2319] text-xs font-bold hover:bg-[#efe8d8] shrink-0 cursor-pointer"
                          >
                            Focar
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Claimed Discoveries */}
              <section className="bg-white border border-[#d9ceb8] rounded-xl p-4 space-y-2.5">
                <h3 className="font-display text-sm font-bold text-[#1f1a12]">
                  Descobertas Registradas ({exploration.claimedDiscoveries.length})
                </h3>
                {exploration.claimedDiscoveries.length === 0 ? (
                  <p className="text-xs text-[#5c5140]">
                    Nenhuma descoberta registrada ainda. Explore regiões inexploradas para encontrar
                    ruínas, recursos raros e depósitos antigos.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {[...exploration.claimedDiscoveries].reverse().map((disc) => (
                      <div
                        key={disc.id}
                        className="rounded-xl bg-[#faf6ec] border border-[#dfd5bf] p-3 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 text-xs space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[#1f1a12]">{disc.namePt}</span>
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                              {DISCOVERY_KIND_LABEL_PT[disc.kind]}
                            </span>
                            <span className="text-[11px] text-[#6e604a]">
                              ({disc.coord.q}, {disc.coord.r})
                            </span>
                          </div>
                          <p className="text-[#5c5140]">{disc.descriptionPt}</p>
                          {disc.reward && (
                            <p className="text-[11px] font-bold text-emerald-800">
                              Recompensa:{' '}
                              {[
                                disc.reward.gold ? `+$${disc.reward.gold}` : null,
                                disc.reward.food ? `+${disc.reward.food} comida` : null,
                                disc.reward.wood ? `+${disc.reward.wood} madeira` : null,
                                disc.reward.ore ? `+${disc.reward.ore} minério` : null,
                                disc.reward.science ? `+${disc.reward.science} ciência` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                        {onFocusCoord && (
                          <button
                            type="button"
                            onClick={() => {
                              onFocusCoord(disc.coord);
                              onClose();
                            }}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white border border-[#c8ba9f] text-[#2a2319] text-[11px] font-bold hover:bg-[#efe8d8] shrink-0 cursor-pointer"
                          >
                            Ver
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
