import { toDateKey, type DateKey } from "@diana/contracts";

export type ActiveDateState = {
  todayDate: DateKey;
  selectedDate: DateKey;
};

/**
 * Resolves the store's `todayDate` and `selectedDate` when the app becomes active.
 * Always updates `todayDate` and resets `selectedDate` to today's local calendar date.
 * Returns the original reference when both are already today so subscribers do not re-render.
 */
export function resolveActivationDates<T extends ActiveDateState>(current: T, now: Date = new Date()): T {
  const today = toDateKey(now);
  if (current.todayDate === today && current.selectedDate === today) {
    return current;
  }
  return {
    ...current,
    todayDate: today,
    selectedDate: today,
  };
}
