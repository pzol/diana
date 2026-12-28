import type { LeaderboardMutationResult } from "@/lib/leaderboardClient";

export type CanAutoSyncLeaderboardInput = {
  optIn: boolean;
  alias?: string;
  storedOwnerId?: string;
  currentOwnerId?: string | null;
  weekOffset: number;
};

/**
 * Guard preventing unintended leaderboard uploads:
 * - Only auto-syncs for the latest completed week (`weekOffset === 0`) so browsing historical
 *   weeks never overwrites live leaderboard metrics.
 * - Requires local opt-in, a non-empty alias, a signed-in `currentOwnerId`, and an exact match
 *   with `storedOwnerId` so another account on the same device never inherits consent.
 */
export function canAutoSyncLeaderboard(input: CanAutoSyncLeaderboardInput): boolean {
  if (input.weekOffset !== 0) return false;
  if (!input.optIn) return false;
  const alias = input.alias?.trim() ?? "";
  if (!alias) return false;
  const currentOwnerId = input.currentOwnerId?.trim() ?? "";
  if (!currentOwnerId) return false;
  const storedOwnerId = input.storedOwnerId?.trim() ?? "";
  return storedOwnerId === currentOwnerId;
}

/**
 * Treats local `optIn: true` as opted-in ONLY when it belongs to the currently signed-in account.
 */
export function isLeaderboardOptedInForOwner(input: {
  optIn: boolean;
  storedOwnerId?: string;
  currentOwnerId?: string | null;
}): boolean {
  if (!input.optIn) return false;
  const currentOwnerId = input.currentOwnerId?.trim() ?? "";
  if (!currentOwnerId) return false;
  const storedOwnerId = input.storedOwnerId?.trim() ?? "";
  return storedOwnerId === currentOwnerId;
}

export const DEFAULT_LEADERBOARD_OPT_OUT_ERROR = "Couldn't leave right now — check your connection and try again.";

export function resolveLeaderboardOptOutResult(result: LeaderboardMutationResult): {
  shouldClearLocalOptIn: boolean;
  errorMessage: string | null;
} {
  if (result.ok) {
    return { shouldClearLocalOptIn: true, errorMessage: null };
  }
  const trimmed = result.error?.trim();
  return {
    shouldClearLocalOptIn: false,
    errorMessage: trimmed && trimmed.length > 0 ? trimmed : DEFAULT_LEADERBOARD_OPT_OUT_ERROR,
  };
}
