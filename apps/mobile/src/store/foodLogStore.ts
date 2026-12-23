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
  WeightEntrySchema,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type GoalPlan,
  type Hour,
  type ParsedMacroFactorRow,
  type SavedMeal,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import type { WeightReplaceWindow } from "@/lib/weightSync";
import { computeWidgetSnapshot, serializeWidgetSnapshot } from "@/lib/widgetSnapshot";
import { syncWidgetSnapshot } from "../../modules/diana-widget";
import { resolveActivationDates } from "./activeDate";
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
  hideFrequentMeal as engineHideFrequentMeal,
  importMacroFactorRows as engineImportMacroFactorRows,
  unhideFrequentMeal as engineUnhideFrequentMeal,
  logFoodItem as engineLogFoodItem,
  logManualWeight as engineLogManualWeight,
  logMealBatch as engineLogMealBatch,
  logQuickAdd as engineLogQuickAdd,
  mergeSyncedWeightEntries as engineMergeSyncedWeightEntries,
  moveEntries as engineMoveEntries,
  moveHour as engineMoveHour,
  planMealBundle as enginePlanMealBundle,
  planMealBundleForDates as enginePlanMealBundleForDates,
  planRoutineForDates as enginePlanRoutineForDates,
  restoreEntries as engineRestoreEntries,
  saveCustomFood as engineSaveCustomFood,
  saveMeal as engineSaveMeal,
  seedSamplePolishDays,
  setHealthConnectEnabled as engineSetHealthConnectEnabled,
  syncWeightToGoalPlan as engineSyncWeightToGoalPlan,
  updateEntry as engineUpdateEntry,
  updateTargets as engineUpdateTargets,
  updateTimelinePrefs as engineUpdateTimelinePrefs,
  type CsvImportClearMode,
  type CsvImportResult,
  type FoodLogState,
  type FrequentMealBundle,
  type StagedMealItem,
} from "./foodLogEngine";

const STORAGE_KEY = "diana.foodlog.v1";

function filterValidItems<T>(raw: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(raw)) return [];
  const valid: T[] = [];
  for (const item of raw) {
    const parsed = schema.safeParse(item);
    if (parsed.success) valid.push(parsed.data);
  }
  return valid;
}

function parsePersistedStateDefensively(rawJson: unknown): FoodLogState | null {
  if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
    return null;
  }
  const obj = rawJson as Record<string, unknown>;
  const base = createInitialFoodLogState();
  const parsedTargets = DailyTargetsSchema.safeParse(obj.targets);
  const parsedGoalPlan = GoalPlanSchema.safeParse(obj.goalPlan);
  const startH = z.number().int().min(0).max(23).safeParse(obj.timelineStartHour);
  const endH = z.number().int().min(0).max(23).safeParse(obj.timelineEndHour);
  const lastSynced = z.string().min(1).safeParse(obj.healthConnectLastSyncedAt);

  return {
    ...base,
    entries: filterValidItems(obj.entries, FoodEntrySchema),
    recents: filterValidItems(obj.recents, RecentFoodSchema),
    customFoods: filterValidItems(obj.customFoods, FoodItemSchema),
    savedMeals: filterValidItems(obj.savedMeals, SavedMealSchema),
    hiddenMealSignatures: filterValidItems(obj.hiddenMealSignatures, z.string()),
    targets: parsedTargets.success ? parsedTargets.data : base.targets,
    ...(parsedGoalPlan.success ? { goalPlan: parsedGoalPlan.data } : {}),
    timelineStartHour: (startH.success ? startH.data : base.timelineStartHour) as Hour,
    timelineEndHour: (endH.success ? endH.data : base.timelineEndHour) as Hour,
    showAllHours: typeof obj.showAllHours === "boolean" ? obj.showAllHours : base.showAllHours,
    onlineFoodDbEnabled:
      typeof obj.onlineFoodDbEnabled === "boolean" ? obj.onlineFoodDbEnabled : base.onlineFoodDbEnabled,
    weightEntries: filterValidItems(obj.weightEntries, WeightEntrySchema),
    healthConnectEnabled:
      typeof obj.healthConnectEnabled === "boolean" ? obj.healthConnectEnabled : base.healthConnectEnabled,
    ...(lastSynced.success ? { healthConnectLastSyncedAt: lastSynced.data } : {}),
  };
}

export type StoreSnapshot = {
  loading: boolean;
  todayDate: DateKey;
  selectedDate: DateKey;
  state: FoodLogState;
};

const initialToday = toDateKey(new Date());

let snapshot: StoreSnapshot = {
  loading: true,
  todayDate: initialToday,
  selectedDate: initialToday,
  state: createInitialFoodLogState(),
};

let hydratePromise: Promise<void> | null = null;
let didMutateBeforeHydration = false;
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
    weightEntries: state.weightEntries,
    goalPlan: state.goalPlan,
  });
  syncWidgetSnapshot(serializeWidgetSnapshot(widgetSnap));
}

export function syncFoodLogWidget(): void {
  if (snapshot.loading) return;
  syncWidget(snapshot.state);
}

function commit(updater: (prev: FoodLogState) => FoodLogState) {
  if (snapshot.loading) {
    didMutateBeforeHydration = true;
  }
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
      // If a mutation already committed before AsyncStorage resolved, do not overwrite it.
      if (didMutateBeforeHydration) {
        snapshot = { ...snapshot, loading: false };
        emit();
        return;
      }
      if (raw) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(raw);
        } catch {
          // Corrupted JSON on disk: never overwrite raw storage with an empty state.
          snapshot = { ...snapshot, loading: false };
          emit();
          return;
        }
        const recovered = parsePersistedStateDefensively(parsedJson);
        if (recovered) {
          snapshot = {
            ...snapshot,
            loading: false,
            state: recovered,
          };
          emit();
          syncWidget(snapshot.state);
          return;
        }
        // Unrecognized non-object payload: leave storage untouched instead of wiping.
        snapshot = { ...snapshot, loading: false };
        emit();
        return;
      }
      // Genuine first launch (no stored key): start completely empty.
      const initial = createInitialFoodLogState();
      snapshot = { ...snapshot, loading: false, state: initial };
      emit();
      persist(initial);
      syncWidget(initial);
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

export function getFoodLogStateSnapshot(): FoodLogState {
  return snapshot.state;
}

export function setSelectedDate(date: DateKey): void {
  if (snapshot.selectedDate === date) return;
  snapshot = { ...snapshot, selectedDate: date };
  emit();
}

export function resetDatesToToday(now: Date = new Date()): void {
  const next = resolveActivationDates(snapshot, now);
  if (next === snapshot) return;
  snapshot = next;
  emit();
}

export const foodLogActions = {
  setSelectedDate,
  resetDatesToToday,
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
  hideFrequentMeal(signature: string) {
    commit((prev) => engineHideFrequentMeal(prev, signature));
  },
  unhideFrequentMeal(signature: string) {
    commit((prev) => engineUnhideFrequentMeal(prev, signature));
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
    commit((prev) =>
      seedSamplePolishDays({ ...prev, entries: [], recents: [], hiddenMealSignatures: [] }, toDateKey(new Date())),
    );
  },
  clearAllLogs() {
    commit((prev) => ({ ...prev, entries: [], recents: [], hiddenMealSignatures: [] }));
  },
  importCsvRows(rows: readonly ParsedMacroFactorRow[], mode: CsvImportClearMode): Omit<CsvImportResult, "state"> {
    let summary: Omit<CsvImportResult, "state"> = { importedCount: 0, importedDays: 0, clearedDays: 0 };
    commit((prev) => {
      const res = engineImportMacroFactorRows(prev, rows, mode);
      summary = {
        importedCount: res.importedCount,
        importedDays: res.importedDays,
        clearedDays: res.clearedDays,
      };
      return res.state;
    });
    return summary;
  },
  mergeWeightEntries(
    entries: readonly WeightEntry[],
    options?: { syncedAt?: string; replaceWindow?: WeightReplaceWindow },
  ) {
    commit((prev) => engineMergeSyncedWeightEntries(prev, entries, options));
  },
  logManualWeight(input: { weightKg: number; date?: DateKey; recordedAt?: string; id?: string }): WeightEntry {
    let created: WeightEntry | undefined;
    commit((prev) => {
      const res = engineLogManualWeight(prev, input);
      created = res.entry;
      return res.state;
    });
    return created!;
  },
  setHealthConnectEnabled(enabled: boolean) {
    commit((prev) => engineSetHealthConnectEnabled(prev, enabled));
  },
  syncWeightToGoalPlan(weightKg: number) {
    commit((prev) => engineSyncWeightToGoalPlan(prev, weightKg, toDateKey(new Date())));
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
