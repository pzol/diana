import { toDateKey, type DateKey } from "@diana/contracts";

export type ActiveDateState = {
  todayDate: DateKey;
  selectedDate: DateKey;
};

const DEEP_LINK_GUARD_MS = 3000;

let pendingDeepLink: { date: DateKey; expiresAtMs: number } | null = null;

/**
 * Records a date selected via an external deep link (e.g. tapping the Home Screen Widget)
 * so an immediately following AppState `active` reset does not overwrite it back to today.
 */
export function markDeepLinkDateSelection(date: DateKey, nowMs: number = Date.now()): void {
  pendingDeepLink = { date, expiresAtMs: nowMs + DEEP_LINK_GUARD_MS };
}

export function clearDeepLinkDateSelection(): void {
  pendingDeepLink = null;
}

/**
 * Resolves the store's `todayDate` and `selectedDate` when the app becomes active.
 * Always updates `todayDate` and resets `selectedDate` to today's local calendar date,
 * unless a fresh deep-link date selection is pending (consumed once).
 * Returns the original reference when neither field changes so subscribers do not re-render.
 */
export function resolveActivationDates<T extends ActiveDateState>(current: T, now: Date = new Date()): T {
  const today = toDateKey(now);
  let nextSelected = today;

  if (pendingDeepLink !== null) {
    const activeGuard = pendingDeepLink;
    pendingDeepLink = null;
    if (now.getTime() <= activeGuard.expiresAtMs) {
      nextSelected = activeGuard.date;
    }
  }

  if (current.todayDate === today && current.selectedDate === nextSelected) {
    return current;
  }
  return {
    ...current,
    todayDate: today,
    selectedDate: nextSelected,
  };
}
