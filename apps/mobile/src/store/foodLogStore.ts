import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  BodyFatEntrySchema,
  DailyTargetsSchema,
  DateKeySchema,
  DayLogFlagSchema,
  FoodEntrySchema,
  FoodItemSchema,
  GoalPlanSchema,
  HourSchema,
  LeanBodyMassEntrySchema,
  RecentFoodSchema,
  SavedMealSchema,
  toDateKey,
  WeightEntrySchema,
  type BodyFatEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type FoodItem,
  type GoalPlan,
  type Hour,
  type LeanBodyMassEntry,
  type ParsedMacroFactorRow,
  type SavedMeal,
  type SyncServerRecord,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import { enqueueStateDiff } from "@/lib/sync/syncClient";
import { applyServerSyncRecords } from "@/lib/sync/syncPull";
import type { WeightReplaceWindow } from "@/lib/weightSync";
import { computeWidgetSnapshot, serializeWidgetSnapshot } from "@/lib/widgetSnapshot";
import { endLiveActivity, startLiveActivity, syncWidgetSnapshot, updateLiveActivity } from "../../modules/diana-widget";
import { resolveActivationDates } from "./activeDate";
import {
  applyGoalPlan as engineApplyGoalPlan,
  confirmEntriesEaten as engineConfirmEntriesEaten,
  confirmHourEaten as engineConfirmHourEaten,
  copyDayWithIds as engineCopyDayWithIds,
  copyEntries as engineCopyEntries,
  copyHour as engineCopyHour,
  createInitialFoodLogState,
  deleteEntries as engineDeleteEntries,
  deleteSavedMeal as engineDeleteSavedMeal,
  hideFrequentMeal as engineHideFrequentMeal,
  importMacroFactorRows as engineImportMacroFactorRows,
  unhideFrequentMeal as engineUnhideFrequentMeal,
  logFoodItem as engineLogFoodItem,
  logManualWeight as engineLogManualWeight,
  logMealBatch as engineLogMealBatch,
  mergeSyncedBodyCompositionEntries as engineMergeSyncedBodyCompositionEntries,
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
  setDayFlag as engineSetDayFlag,
  setHealthConnectEnabled as engineSetHealthConnectEnabled,
  setLiveActivityEnabled as engineSetLiveActivityEnabled,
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

function filterValidDayFlags(raw: unknown): Record<DateKey, DayLogFlag> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const valid: Record<DateKey, DayLogFlag> = {};
  for (const [k, v] of Object.entries(raw)) {
    const parsedKey = DateKeySchema.safeParse(k);
    const parsedVal = DayLogFlagSchema.safeParse(v);
    if (parsedKey.success && parsedVal.success) {
      valid[parsedKey.data] = parsedVal.data;
    }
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
  const startH = HourSchema.safeParse(obj.timelineStartHour);
  const endH = HourSchema.safeParse(obj.timelineEndHour);
  const lastSynced = z.string().min(1).safeParse(obj.healthConnectLastSyncedAt);

  return {
    ...base,
    entries: filterValidItems(obj.entries, FoodEntrySchema),
    recents: filterValidItems(obj.recents, RecentFoodSchema),
    customFoods: filterValidItems(obj.customFoods, FoodItemSchema),
    savedMeals: filterValidItems(obj.savedMeals, SavedMealSchema),
    hiddenMealSignatures: filterValidItems(obj.hiddenMealSignatures, z.string()),
    dayFlags: filterValidDayFlags(obj.dayFlags),
    targets: parsedTargets.success ? parsedTargets.data : base.targets,
    ...(parsedGoalPlan.success ? { goalPlan: parsedGoalPlan.data } : {}),
    timelineStartHour: startH.success ? startH.data : base.timelineStartHour,
    timelineEndHour: endH.success ? endH.data : base.timelineEndHour,
    showAllHours: typeof obj.showAllHours === "boolean" ? obj.showAllHours : base.showAllHours,
    onlineFoodDbEnabled:
      typeof obj.onlineFoodDbEnabled === "boolean" ? obj.onlineFoodDbEnabled : base.onlineFoodDbEnabled,
    weightEntries: filterValidItems(obj.weightEntries, WeightEntrySchema),
    bodyFatEntries: filterValidItems(obj.bodyFatEntries, BodyFatEntrySchema),
    leanBodyMassEntries: filterValidItems(obj.leanBodyMassEntries, LeanBodyMassEntrySchema),
    healthConnectEnabled:
      typeof obj.healthConnectEnabled === "boolean" ? obj.healthConnectEnabled : base.healthConnectEnabled,
    ...(lastSynced.success ? { healthConnectLastSyncedAt: lastSynced.data } : {}),
    liveActivityEnabled:
      typeof obj.liveActivityEnabled === "boolean" ? obj.liveActivityEnabled : base.liveActivityEnabled,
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

type PendingPreHydrationMutation =
  | { kind: "commit"; updater: (prev: FoodLogState) => FoodLogState }
  | { kind: "syncPull"; records: SyncServerRecord[]; pendingKeys: Set<string> };

let hydratePromise: Promise<void> | null = null;
let hydrated = false;
let pendingPreHydrationMutations: PendingPreHydrationMutation[] = [];
let persistChain: Promise<void> = Promise.resolve();
let liveActivityEpoch = 0;
let liveActivityChain: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function persist(nextState: FoodLogState) {
  const payload = JSON.stringify(nextState);
  persistChain = persistChain
    .then(() => AsyncStorage.setItem(STORAGE_KEY, payload))
    .catch(() => {
      // Non-fatal storage error.
    });
}

function buildSerializedWidgetSnapshot(state: FoodLogState): string {
  const widgetSnap = computeWidgetSnapshot({
    entries: state.entries,
    targets: state.targets,
    dateKey: toDateKey(new Date()),
    weightEntries: state.weightEntries,
    goalPlan: state.goalPlan,
    dayFlags: state.dayFlags,
  });
  return serializeWidgetSnapshot(widgetSnap);
}

function syncWidget(state: FoodLogState) {
  const serialized = buildSerializedWidgetSnapshot(state);
  syncWidgetSnapshot(serialized);
  if (state.liveActivityEnabled) {
    const epoch = liveActivityEpoch;
    liveActivityChain = liveActivityChain
      .then(async () => {
        if (epoch !== liveActivityEpoch || !snapshot.state.liveActivityEnabled) return;
        const updated = await updateLiveActivity(serialized);
        if (!updated && epoch === liveActivityEpoch && snapshot.state.liveActivityEnabled) {
          await startLiveActivity(serialized);
        }
      })
      .catch(() => {
        // Non-fatal Live Activity sync error.
      });
  }
}

export function syncFoodLogWidget(): void {
  if (snapshot.loading) return;
  syncWidget(snapshot.state);
}

function commit(updater: (prev: FoodLogState) => FoodLogState) {
  if (!hydrated) {
    pendingPreHydrationMutations.push({ kind: "commit", updater });
    void hydrateFoodLog();
    const nextState = updater(snapshot.state);
    snapshot = { ...snapshot, state: nextState };
    emit();
    return;
  }
  const prevState = snapshot.state;
  const nextState = updater(prevState);
  snapshot = { ...snapshot, loading: false, state: nextState };
  emit();
  persist(nextState);
  syncWidget(nextState);
  enqueueStateDiff(prevState, nextState);
}

/**
 * Applies records pulled from the sync server into local state WITHOUT re-enqueueing them
 * back into the outbound sync queue.
 */
export function applyPulledSyncRecords(records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>): number {
  if (!hydrated) {
    pendingPreHydrationMutations.push({
      kind: "syncPull",
      records: [...records],
      pendingKeys: new Set(pendingKeys),
    });
    void hydrateFoodLog();
    const { state: nextState, appliedCount } = applyServerSyncRecords(snapshot.state, records, pendingKeys);
    if (appliedCount === 0 || nextState === snapshot.state) return 0;
    snapshot = { ...snapshot, state: nextState };
    emit();
    return appliedCount;
  }
  const { state: nextState, appliedCount } = applyServerSyncRecords(snapshot.state, records, pendingKeys);
  if (appliedCount === 0 || nextState === snapshot.state) return 0;
  snapshot = { ...snapshot, loading: false, state: nextState };
  emit();
  persist(nextState);
  syncWidget(nextState);
  return appliedCount;
}

function replayPendingPreHydrationMutations(baseState: FoodLogState): {
  nextState: FoodLogState;
  commitDiffs: { prev: FoodLogState; next: FoodLogState }[];
  hadMutations: boolean;
} {
  if (pendingPreHydrationMutations.length === 0) {
    return { nextState: baseState, commitDiffs: [], hadMutations: false };
  }
  const queued = pendingPreHydrationMutations;
  pendingPreHydrationMutations = [];
  let nextState = baseState;
  const commitDiffs: { prev: FoodLogState; next: FoodLogState }[] = [];
  for (const mutation of queued) {
    if (mutation.kind === "commit") {
      const prev = nextState;
      nextState = mutation.updater(prev);
      commitDiffs.push({ prev, next: nextState });
    } else {
      const res = applyServerSyncRecords(nextState, mutation.records, mutation.pendingKeys);
      if (res.appliedCount > 0 && res.state !== nextState) {
        nextState = res.state;
      }
    }
  }
  return { nextState, commitDiffs, hadMutations: true };
}

export function hydrateFoodLog(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(raw);
        } catch {
          // Corrupted JSON on disk: never overwrite raw storage with an empty state.
          hydrated = true;
          pendingPreHydrationMutations = [];
          snapshot = { ...snapshot, loading: false };
          emit();
          return;
        }
        const recovered = parsePersistedStateDefensively(parsedJson);
        if (recovered) {
          const replayed = replayPendingPreHydrationMutations(recovered);
          hydrated = true;
          snapshot = {
            ...snapshot,
            loading: false,
            state: replayed.nextState,
          };
          emit();
          if (replayed.hadMutations) {
            persist(replayed.nextState);
          }
          syncWidget(replayed.nextState);
          for (const diff of replayed.commitDiffs) {
            enqueueStateDiff(diff.prev, diff.next);
          }
          return;
        }
        // Unrecognized non-object payload: leave storage untouched instead of wiping.
        hydrated = true;
        pendingPreHydrationMutations = [];
        snapshot = { ...snapshot, loading: false };
        emit();
        return;
      }
      // Genuine first launch (no stored key): start completely empty.
      const initial = createInitialFoodLogState();
      const replayed = replayPendingPreHydrationMutations(initial);
      hydrated = true;
      snapshot = { ...snapshot, loading: false, state: replayed.nextState };
      emit();
      persist(replayed.nextState);
      syncWidget(replayed.nextState);
      for (const diff of replayed.commitDiffs) {
        enqueueStateDiff(diff.prev, diff.next);
      }
    } catch {
      hydrated = true;
      pendingPreHydrationMutations = [];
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
  logFoodItem(input: { food: FoodItem; date: DateKey; hour: Hour; servingId?: string; amount?: number }) {
    commit((prev) => engineLogFoodItem(prev, input).state);
  },
  logMealBatch(input: { date: DateKey; hour: Hour; items: readonly StagedMealItem[]; mealLabel?: string }) {
    commit((prev) => engineLogMealBatch(prev, input).state);
  },
  planMealBundle(input: { date: DateKey; bundle: FrequentMealBundle; hour?: Hour }): string[] {
    let createdIds: string[] = [];
    commit((prev) => {
      const prevIds = new Set(prev.entries.map((e) => e.id));
      const next = enginePlanMealBundle(prev, input).state;
      createdIds = next.entries.filter((e) => !prevIds.has(e.id)).map((e) => e.id);
      return next;
    });
    return createdIds;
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
  copyDay(sourceDate: DateKey, targetDate: DateKey): string[] {
    let createdIds: string[] = [];
    commit((prev) => {
      const res = engineCopyDayWithIds(prev, sourceDate, targetDate);
      createdIds = res.createdIds;
      return res.state;
    });
    return createdIds;
  },
  saveCustomFood(food: FoodItem) {
    commit((prev) => engineSaveCustomFood(prev, food));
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
  updateTimelinePrefs(prefs: Parameters<typeof engineUpdateTimelinePrefs>[1]) {
    commit((prev) => engineUpdateTimelinePrefs(prev, prefs));
  },
  seedSampleDays() {
    commit((prev) =>
      seedSamplePolishDays(
        { ...prev, entries: [], recents: [], hiddenMealSignatures: [], dayFlags: {} },
        toDateKey(new Date()),
      ),
    );
  },
  clearAllLogs() {
    commit((prev) => ({ ...prev, entries: [], recents: [], hiddenMealSignatures: [], dayFlags: {} }));
  },
  setDayFlag(date: DateKey, flag: DayLogFlag | null) {
    commit((prev) => engineSetDayFlag(prev, date, flag));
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
  mergeBodyCompositionEntries(input: {
    bodyFatEntries?: readonly BodyFatEntry[];
    leanBodyMassEntries?: readonly LeanBodyMassEntry[];
    replaceBodyFatWindow?: WeightReplaceWindow;
    replaceLeanMassWindow?: WeightReplaceWindow;
    syncedAt?: string;
  }) {
    commit((prev) => engineMergeSyncedBodyCompositionEntries(prev, input));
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
  async setLiveActivityEnabled(enabled: boolean): Promise<boolean> {
    liveActivityEpoch += 1;
    const epoch = liveActivityEpoch;
    if (enabled) {
      const serialized = buildSerializedWidgetSnapshot(snapshot.state);
      let started = false;
      liveActivityChain = liveActivityChain
        .then(async () => {
          if (epoch !== liveActivityEpoch) return;
          started = await startLiveActivity(serialized);
        })
        .catch(() => {
          started = false;
        });
      await liveActivityChain;
      if (!started || epoch !== liveActivityEpoch) return false;
      commit((prev) => engineSetLiveActivityEnabled(prev, true));
      return true;
    }
    // Persist disabled state immediately so any concurrent commit/syncWidget cannot resurrect the activity.
    commit((prev) => engineSetLiveActivityEnabled(prev, false));
    liveActivityChain = liveActivityChain
      .then(async () => {
        await endLiveActivity();
      })
      .catch(() => {
        // Non-fatal end error.
      });
    await liveActivityChain;
    return true;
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
