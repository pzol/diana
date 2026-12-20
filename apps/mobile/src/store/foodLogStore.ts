import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DailyTargetsSchema,
  FoodEntrySchema,
  FoodItemSchema,
  GoalPlanSchema,
  RecentFoodSchema,
  SavedMealSchema,
  toDateKey,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type GoalPlan,
  type Hour,
  type SavedMeal,
} from "@diana/contracts";
import { z } from "zod";
import { computeWidgetSnapshot, serializeWidgetSnapshot } from "@/lib/widgetSnapshot";
import { syncWidgetSnapshot } from "../../modules/diana-widget";
import {
  applyGoalPlan as engineApplyGoalPlan,
  clearGoalPlan as engineClearGoalPlan,
  confirmEntriesEaten as engineConfirmEntriesEaten,
  confirmHourEaten as engineConfirmHourEaten,
  copyDay as engineCopyDay,
  copyEntries as engineCopyEntries,
  copyHour as engineCopyHour,
  createInitialFoodLogState,
  deleteCustomFood as engineDeleteCustomFood,
  deleteEntries as engineDeleteEntries,
  deleteSavedMeal as engineDeleteSavedMeal,
  logFoodItem as engineLogFoodItem,
  logMealBatch as engineLogMealBatch,
  logQuickAdd as engineLogQuickAdd,
  moveEntries as engineMoveEntries,
  moveHour as engineMoveHour,
  planMealBundle as enginePlanMealBundle,
  planMealBundleForDates as enginePlanMealBundleForDates,
  planRoutineForDates as enginePlanRoutineForDates,
  restoreEntries as engineRestoreEntries,
  saveCustomFood as engineSaveCustomFood,
  saveMeal as engineSaveMeal,
  seedSamplePolishDays,
  updateEntry as engineUpdateEntry,
  updateTargets as engineUpdateTargets,
  updateTimelinePrefs as engineUpdateTimelinePrefs,
  type FoodLogState,
  type FrequentMealBundle,
  type StagedMealItem,
} from "./foodLogEngine";

const STORAGE_KEY = "diana.foodlog.v1";

const PersistedSchema = z.object({
  entries: z.array(FoodEntrySchema).default([]),
  recents: z.array(RecentFoodSchema).default([]),
  customFoods: z.array(FoodItemSchema).default([]),
  savedMeals: z.array(SavedMealSchema).default([]),
  targets: DailyTargetsSchema.optional(),
  goalPlan: GoalPlanSchema.optional(),
  timelineStartHour: z.number().int().min(0).max(23).optional(),
  timelineEndHour: z.number().int().min(0).max(23).optional(),
  showAllHours: z.boolean().optional(),
  onlineFoodDbEnabled: z.boolean().optional(),
});

export type StoreSnapshot = {
  loading: boolean;
  selectedDate: DateKey;
  state: FoodLogState;
};

let snapshot: StoreSnapshot = {
  loading: true,
  selectedDate: toDateKey(new Date()),
  state: createInitialFoodLogState(),
};

let hydratePromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function persist(nextState: FoodLogState) {
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(nextState)).catch(() => {
    // Non-fatal storage error.
  });
}

function syncWidget(state: FoodLogState) {
  const widgetSnap = computeWidgetSnapshot({
    entries: state.entries,
    targets: state.targets,
    dateKey: toDateKey(new Date()),
  });
  syncWidgetSnapshot(serializeWidgetSnapshot(widgetSnap));
}

export function syncFoodLogWidget(): void {
  if (snapshot.loading) return;
  syncWidget(snapshot.state);
}

function commit(updater: (prev: FoodLogState) => FoodLogState) {
  const nextState = updater(snapshot.state);
  snapshot = { ...snapshot, loading: false, state: nextState };
  emit();
  persist(nextState);
  syncWidget(nextState);
}

export function hydrateFoodLog(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = PersistedSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          const base = createInitialFoodLogState();
          snapshot = {
            ...snapshot,
            loading: false,
            state: {
              ...base,
              entries: parsed.data.entries,
              recents: parsed.data.recents,
              customFoods: parsed.data.customFoods,
              savedMeals: parsed.data.savedMeals,
              targets: parsed.data.targets ?? base.targets,
              ...(parsed.data.goalPlan ? { goalPlan: parsed.data.goalPlan } : {}),
              timelineStartHour: (parsed.data.timelineStartHour ?? base.timelineStartHour) as Hour,
              timelineEndHour: (parsed.data.timelineEndHour ?? base.timelineEndHour) as Hour,
              showAllHours: parsed.data.showAllHours ?? base.showAllHours,
              onlineFoodDbEnabled: parsed.data.onlineFoodDbEnabled ?? base.onlineFoodDbEnabled,
            },
          };
          emit();
          syncWidget(snapshot.state);
          return;
        }
      }
      // First launch: seed a couple of sample Polish days so timeline & calendar feel alive immediately.
      const seeded = seedSamplePolishDays(createInitialFoodLogState(), toDateKey(new Date()));
      snapshot = { ...snapshot, loading: false, state: seeded };
      emit();
      persist(seeded);
      syncWidget(seeded);
    } catch {
      snapshot = { ...snapshot, loading: false };
      emit();
    }
  })();
  return hydratePromise;
}

export function getSelectedDateSnapshot(): DateKey {
  return snapshot.selectedDate;
}

export function setSelectedDate(date: DateKey): void {
  if (snapshot.selectedDate === date) return;
  snapshot = { ...snapshot, selectedDate: date };
  emit();
}

export const foodLogActions = {
  setSelectedDate,
  logFoodItem(input: { food: FoodItem; date: DateKey; hour: Hour; servingId?: string; amount?: number }) {
    commit((prev) => engineLogFoodItem(prev, input).state);
  },
  logQuickAdd(input: {
    date: DateKey;
    hour: Hour;
    kcal: number;
    protein?: number;
    fat?: number;
    carbs?: number;
    name?: string;
  }) {
    commit((prev) => engineLogQuickAdd(prev, input).state);
  },
  logMealBatch(input: { date: DateKey; hour: Hour; items: readonly StagedMealItem[]; mealLabel?: string }) {
    commit((prev) => engineLogMealBatch(prev, input).state);
  },
  planMealBundle(input: { date: DateKey; bundle: FrequentMealBundle; hour?: Hour }) {
    commit((prev) => enginePlanMealBundle(prev, input).state);
  },
  planMealBundleForDates(input: {
    dates: readonly DateKey[];
    bundle: FrequentMealBundle;
    hour?: Hour;
    skipOccupiedHour?: boolean;
  }): number {
    let planned = 0;
    commit((prev) => {
      const res = enginePlanMealBundleForDates(prev, input);
      planned = res.mealsPlanned;
      return res.state;
    });
    return planned;
  },
  planRoutineForDates(input: { dates: readonly DateKey[]; bundles?: readonly FrequentMealBundle[] }): number {
    let planned = 0;
    commit((prev) => {
      const res = enginePlanRoutineForDates(prev, input);
      planned = res.mealsPlanned;
      return res.state;
    });
    return planned;
  },
  confirmEntriesEaten(entryIds: readonly string[]) {
    commit((prev) => engineConfirmEntriesEaten(prev, entryIds));
  },
  confirmHourEaten(date: DateKey, hour: Hour) {
    commit((prev) => engineConfirmHourEaten(prev, date, hour));
  },
  updateEntry(entryId: string, patch: Parameters<typeof engineUpdateEntry>[2]) {
    commit((prev) => engineUpdateEntry(prev, entryId, patch));
  },
  deleteEntries(entryIds: readonly string[]) {
    commit((prev) => engineDeleteEntries(prev, entryIds));
  },
  restoreEntries(entries: readonly FoodEntry[]) {
    commit((prev) => engineRestoreEntries(prev, entries));
  },
  moveEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep") {
    commit((prev) => engineMoveEntries(prev, entryIds, targetDate, targetHour));
  },
  copyEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep") {
    commit((prev) => engineCopyEntries(prev, entryIds, targetDate, targetHour));
  },
  copyHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    commit((prev) => engineCopyHour(prev, sourceDate, sourceHour, targetDate, targetHour));
  },
  moveHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    commit((prev) => engineMoveHour(prev, sourceDate, sourceHour, targetDate, targetHour));
  },
  copyDay(sourceDate: DateKey, targetDate: DateKey) {
    commit((prev) => engineCopyDay(prev, sourceDate, targetDate));
  },
  saveCustomFood(food: FoodItem) {
    commit((prev) => engineSaveCustomFood(prev, food));
  },
  deleteCustomFood(foodId: string) {
    commit((prev) => engineDeleteCustomFood(prev, foodId));
  },
  saveMeal(meal: SavedMeal) {
    commit((prev) => engineSaveMeal(prev, meal));
  },
  deleteSavedMeal(mealId: string) {
    commit((prev) => engineDeleteSavedMeal(prev, mealId));
  },
  updateTargets(targets: DailyTargets) {
    commit((prev) => engineUpdateTargets(prev, targets));
  },
  applyGoalPlan(plan: GoalPlan) {
    commit((prev) => engineApplyGoalPlan(prev, plan));
  },
  clearGoalPlan() {
    commit((prev) => engineClearGoalPlan(prev));
  },
  updateTimelinePrefs(prefs: Parameters<typeof engineUpdateTimelinePrefs>[1]) {
    commit((prev) => engineUpdateTimelinePrefs(prev, prefs));
  },
  seedSampleDays() {
    commit((prev) => seedSamplePolishDays({ ...prev, entries: [], recents: [] }, toDateKey(new Date())));
  },
  clearAllLogs() {
    commit((prev) => ({ ...prev, entries: [], recents: [] }));
  },
};

export function useFoodLog(): StoreSnapshot {
  const snap = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => snapshot,
    () => snapshot,
  );
  useEffect(() => {
    void hydrateFoodLog();
  }, []);
  return snap;
}
