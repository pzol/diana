import { planLocalReminders } from "@diana/contracts";
import { reconcileLocalReminders } from "@/lib/localReminders";
import type { FoodLogState } from "@/store/foodLogEngine";
import { getRemindersSnapshot, remindersStoreActions } from "@/store/remindersStore";

const RECONCILE_DEBOUNCE_MS = 250;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let latestState: FoodLogState | null = null;

async function runReconciliation(state: FoodLogState): Promise<void> {
  try {
    await remindersStoreActions.hydrate();
    const { preferences } = getRemindersSnapshot();
    const planned = planLocalReminders({
      now: new Date(),
      preferences,
      entries: state.entries,
      dayFlags: state.dayFlags,
      targetKcal: state.targets.kcal,
      weightEntries: state.weightEntries,
    });
    await reconcileLocalReminders(planned);
  } catch {
    // Non-fatal: reminder reconciliation must never throw or disrupt app state.
  }
}

export function scheduleReminderReconciliation(state: FoodLogState): void {
  latestState = state;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const nextState = latestState;
    if (nextState) {
      void runReconciliation(nextState);
    }
  }, RECONCILE_DEBOUNCE_MS);
}

export function reconcileRemindersNow(state: FoodLogState): Promise<void> {
  latestState = state;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return runReconciliation(state);
}
