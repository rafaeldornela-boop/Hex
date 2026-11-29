/**
 * Centralized runtime configuration for HEX.
 *
 * Single source of truth for testing-phase switches such as suspending
 * autonomous AI faction behavior without deleting or dismantling AI engines,
 * faction records, diplomacy, or combat calculations.
 */
export interface GameRuntimeConfig {
  /**
   * When `false`, rival AI factions are suspended during turn processing:
   * - no autonomous AI turns, expansion, construction, or upgrades;
   * - no autonomous AI unit movement, recruitment, or attacks;
   * - no autonomous AI diplomacy shifts, war declarations, or interfaction trade mutations.
   *
   * Set to `true` (or pass `{ autonomousAiEnabled: true }` in turn options) to re-enable
   * full rival AI behavior at any time.
   */
  autonomousAiEnabled: boolean;
}

export const GAME_RUNTIME_CONFIG: GameRuntimeConfig = {
  autonomousAiEnabled: false,
};

export function isAutonomousAiEnabled(override?: boolean): boolean {
  return typeof override === 'boolean' ? override : GAME_RUNTIME_CONFIG.autonomousAiEnabled;
}

export function setAutonomousAiEnabled(enabled: boolean): void {
  GAME_RUNTIME_CONFIG.autonomousAiEnabled = enabled;
}
