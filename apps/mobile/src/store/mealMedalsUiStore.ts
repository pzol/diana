import { useSyncExternalStore } from "react";
import type { MealMedalAward } from "@diana/contracts";

export type PendingLeaguePromotion = {
  leagueName: string;
  xp: number;
};

export type PendingPromotionToast = {
  leagueName: string;
  totalXp: number;
};

export type MealMedalsUiState = {
  pendingToastAward: MealMedalAward | null;
  pendingPromotionToast: PendingPromotionToast | null;
  activeRevealAwardId: string | null;
  trophyCaseOpen: boolean;
  pendingLeaguePromotion: PendingLeaguePromotion | null;
};

function createInitialMealMedalsUiState(): MealMedalsUiState {
  return {
    pendingToastAward: null,
    pendingPromotionToast: null,
    activeRevealAwardId: null,
    trophyCaseOpen: false,
    pendingLeaguePromotion: null,
  };
}

let state: MealMedalsUiState = createInitialMealMedalsUiState();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getMealMedalsUiSnapshot(): MealMedalsUiState {
  return state;
}

export function subscribeMealMedalsUi(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showMedalToast(award: MealMedalAward, promotedLeagueName?: string | null, totalXp?: number): void {
  const trimmedLeague = promotedLeagueName?.trim() ?? "";
  state = {
    ...state,
    pendingToastAward: award,
    pendingPromotionToast: null,
    pendingLeaguePromotion:
      trimmedLeague.length > 0
        ? {
            leagueName: trimmedLeague,
            xp:
              typeof totalXp === "number" && Number.isFinite(totalXp)
                ? Math.max(0, Math.floor(totalXp))
                : award.xpAwarded,
          }
        : null,
  };
  emit();
}

export function showLeaguePromotionToast(leagueName: string, totalXp: number): void {
  const trimmedLeague = leagueName.trim();
  if (trimmedLeague.length === 0) return;
  const safeXp = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;
  state = {
    ...state,
    pendingPromotionToast: {
      leagueName: trimmedLeague,
      totalXp: safeXp,
    },
  };
  emit();
}

export function dismissMedalToast(): void {
  if (
    state.pendingToastAward === null &&
    state.pendingPromotionToast === null &&
    (state.activeRevealAwardId !== null || state.pendingLeaguePromotion === null)
  ) {
    return;
  }
  state = {
    ...state,
    pendingToastAward: null,
    pendingPromotionToast: null,
    ...(state.activeRevealAwardId === null ? { pendingLeaguePromotion: null } : {}),
  };
  emit();
}

export function openMedalReveal(awardId: string): void {
  if (
    state.activeRevealAwardId === awardId &&
    state.pendingToastAward === null &&
    state.pendingPromotionToast === null
  ) {
    return;
  }
  state = {
    ...state,
    pendingToastAward: null,
    pendingPromotionToast: null,
    activeRevealAwardId: awardId,
  };
  emit();
}

export function closeMedalReveal(): void {
  if (state.activeRevealAwardId === null && state.pendingLeaguePromotion === null) {
    return;
  }
  state = {
    ...state,
    activeRevealAwardId: null,
    pendingLeaguePromotion: null,
  };
  emit();
}

export function openTrophyCase(): void {
  if (state.trophyCaseOpen && state.pendingPromotionToast === null) {
    return;
  }
  state = {
    ...state,
    pendingPromotionToast: null,
    trophyCaseOpen: true,
  };
  emit();
}

export function closeTrophyCase(): void {
  if (!state.trophyCaseOpen) {
    return;
  }
  state = {
    ...state,
    trophyCaseOpen: false,
  };
  emit();
}

export function resetMealMedalsUi(): void {
  state = createInitialMealMedalsUiState();
  emit();
}

export const mealMedalsUiActions = {
  showMedalToast,
  showLeaguePromotionToast,
  dismissMedalToast,
  openMedalReveal,
  closeMedalReveal,
  openTrophyCase,
  closeTrophyCase,
  resetMealMedalsUi,
};

export function useMealMedalsUi(): MealMedalsUiState {
  return useSyncExternalStore(subscribeMealMedalsUi, getMealMedalsUiSnapshot, getMealMedalsUiSnapshot);
}
