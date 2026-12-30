import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  BodyFatEntrySchema,
  BowelEntrySchema,
  DailyTargetsSchema,
  DateKeySchema,
  DayLogFlagSchema,
  FoodEntrySchema,
  FoodItemSchema,
  FoodPhotoSchema,
  GoalPlanSchema,
  HealthPreferencesSchema,
  HourSchema,
  isValidCalendarDateKey,
  LeaderboardAliasSchema,
  LeanBodyMassEntrySchema,
  normalizeDashboardLayout,
  NutriScoreSystemSchema,
  RecentFoodSchema,
  RecipeSchema,
  SavedMealSchema,
  StandardDrinkGramsSchema,
  toDateKey,
  WeeklyCheckInPreferencesSchema,
  WeeklyReviewClaimRecordSchema,
  WeeklyReviewFocusRecordSchema,
  WeightEntrySchema,
  type AllergenId,
  type BodyFatEntry,
  type BowelEntry,
  type DailyTargets,
  type DashboardCardId,
  type DashboardLayout,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type FoodItem,
  type FoodPhoto,
  type GoalPlan,
  type HealthProfileId,
  type Hour,
  type LeanBodyMassEntry,
  type NutriScoreSystem,
  type ParsedMacroFactorRow,
  type Recipe,
  type SavedMeal,
  type SharedMealPayload,
  type StandardDrinkGrams,
  type SyncServerRecord,
  type WeekPlan,
  type WeekPlanApplyDiff,
  type WeekPlanApplyDiffOptions,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeeklyReviewStampId,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import { enqueueStateDiff, setFoodPhotoPayloadResolver } from "@/lib/sync/syncClient";
import { applyServerSyncRecords, filterValidDateKeyRecord } from "@/lib/sync/syncPull";
import type { WeightReplaceWindow } from "@/lib/weightSync";
import {
  buildWidgetPayload,
  computeWidgetSnapshot,
  isWidgetPayloadDelivered,
  markWidgetPayloadDelivered,
  resetWidgetPayloadCache,
  type WidgetPayload,
} from "@/lib/widgetSnapshot";
import { endLiveActivity, startLiveActivity, syncWidgetSnapshot, updateLiveActivity } from "../../modules/diana-widget";
import { markDeepLinkDateSelection, resolveActivationDates } from "./activeDate";
import { createFoodLogRuntime } from "./foodLogRuntime";
import { createNativeFoodLogPersistence } from "./foodLogSqlite";
import { setWeeklyCheckInLocalChangeHandler, weeklyCheckInStoreActions } from "./weeklyCheckInStore";
import { weekPlanActions } from "./weekPlanStore";
import {
  addCopiedEntries as engineAddCopiedEntries,
  addFoodPhoto as engineAddFoodPhoto,
  applyGoalPlan as engineApplyGoalPlan,
  applyPreparedMacroFactorImport as engineApplyPreparedMacroFactorImport,
  applyWeekPlanEntries as engineApplyWeekPlanEntries,
  claimWeeklyReview as engineClaimWeeklyReview,
  confirmEntriesEaten as engineConfirmEntriesEaten,
  confirmHourEaten as engineConfirmHourEaten,
  copyDayWithIds as engineCopyDayWithIds,
  copyEntriesWithIds as engineCopyEntriesWithIds,
  copyHour as engineCopyHour,
  createInitialFoodLogState,
  deleteAllFoodPhotos as engineDeleteAllFoodPhotos,
  deleteBowelEntry as engineDeleteBowelEntry,
  deleteEntries as engineDeleteEntries,
  deleteRecipe as engineDeleteRecipe,
  deleteSavedMeal as engineDeleteSavedMeal,
  dismissWeeklyReview as engineDismissWeeklyReview,
  hideFrequentMeal as engineHideFrequentMeal,
  importMacroFactorRows as engineImportMacroFactorRows,
  importSharedMeal as engineImportSharedMeal,
  prepareMacroFactorImportAsync as enginePrepareMacroFactorImportAsync,
  removeFoodPhoto as engineRemoveFoodPhoto,
  removeFrequentMeals as engineRemoveFrequentMeals,
  removeWeekPlanEntries as engineRemoveWeekPlanEntries,
  restoreFrequentMeals as engineRestoreFrequentMeals,
  unhideFrequentMeal as engineUnhideFrequentMeal,
  logBowelEntry as engineLogBowelEntry,
  logFoodItem as engineLogFoodItem,
  logManualWeight as engineLogManualWeight,
  logMealBatch as engineLogMealBatch,
  logRecipe as engineLogRecipe,
  mergeSyncedBodyCompositionEntries as engineMergeSyncedBodyCompositionEntries,
  mergeSyncedWeightEntries as engineMergeSyncedWeightEntries,
  moveDashboardCard as engineMoveDashboardCard,
  moveEntries as engineMoveEntries,
  moveHour as engineMoveHour,
  planMealBundle as enginePlanMealBundle,
  planMealBundleForDates as enginePlanMealBundleForDates,
  planMealBundlesForDates as enginePlanMealBundlesForDates,
  planRoutineForDates as enginePlanRoutineForDates,
  reorderDashboardCards as engineReorderDashboardCards,
  resetDashboardLayout as engineResetDashboardLayout,
  restoreEntries as engineRestoreEntries,
  saveCustomFood as engineSaveCustomFood,
  saveMeal as engineSaveMeal,
  saveRecipe as engineSaveRecipe,
  saveRecipes as engineSaveRecipes,
  setDashboardCardVisible as engineSetDashboardCardVisible,
  setDashboardLayout as engineSetDashboardLayout,
  setDayFlag as engineSetDayFlag,
  setHealthConnectEnabled as engineSetHealthConnectEnabled,
  setLeaderboardSettings as engineSetLeaderboardSettings,
  setLiveActivityEnabled as engineSetLiveActivityEnabled,
  setNutriScoreSystem as engineSetNutriScoreSystem,
  setShowGlycemicIndex as engineSetShowGlycemicIndex,
  setShowAlcohol as engineSetShowAlcohol,
  setShowBowelTracking as engineSetShowBowelTracking,
  setStandardDrinkGrams as engineSetStandardDrinkGrams,
  setStoreAiFoodPhotos as engineSetStoreAiFoodPhotos,
  setAlcoholTrackingStartDate as engineSetAlcoholTrackingStartDate,
  setWeeklyCheckInPreferences as engineSetWeeklyCheckInPreferences,
  syncWeightToGoalPlan as engineSyncWeightToGoalPlan,
  toggleAllergen as engineToggleAllergen,
  toggleHealthProfile as engineToggleHealthProfile,
  undoWeekPlanEntries as engineUndoWeekPlanEntries,
  updateBowelEntry as engineUpdateBowelEntry,
  updateEntry as engineUpdateEntry,
  updateTargets as engineUpdateTargets,
  updateTimelinePrefs as engineUpdateTimelinePrefs,
  type AppliedWeekPlanEntryFingerprint,
  type CsvImportClearMode,
  type CsvImportProgress,
  type CsvImportResult,
  type FoodLogState,
  type FrequentMealBundle,
  type LogRecipeInput,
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
  const parsedNutriScoreSystem = NutriScoreSystemSchema.safeParse(obj.nutriScoreSystem);
  const parsedHealthPreferences = HealthPreferencesSchema.safeParse(obj.healthPreferences);
  const parsedStandardDrinkGrams = StandardDrinkGramsSchema.safeParse(obj.standardDrinkGrams);
  const alcoholTrackingStartDate =
    typeof obj.alcoholTrackingStartDate === "string" && isValidCalendarDateKey(obj.alcoholTrackingStartDate)
      ? obj.alcoholTrackingStartDate
      : null;
  const lastSynced = z.string().min(1).safeParse(obj.healthConnectLastSyncedAt);
  const parsedWeeklyCheckIn = WeeklyCheckInPreferencesSchema.safeParse(obj.weeklyCheckIn);
  const lastDismissedReview = DateKeySchema.safeParse(obj.lastDismissedReviewWeekKey);
  const weeklyReviewClaims = filterValidDateKeyRecord<WeeklyReviewClaimRecord>(
    obj.weeklyReviewClaims,
    WeeklyReviewClaimRecordSchema,
    (key, val) => val.weekKey === key,
  );
  const weeklyReviewFocuses = filterValidDateKeyRecord<WeeklyReviewFocusRecord>(
    obj.weeklyReviewFocuses,
    WeeklyReviewFocusRecordSchema,
    (key, val) => val.weekKey === key,
  );
  const parsedLeaderboardAlias = LeaderboardAliasSchema.safeParse(obj.leaderboardAlias);
  const parsedLeaderboardOwnerId = z.string().trim().min(1).safeParse(obj.leaderboardOwnerId);

  return {
    ...base,
    entries: filterValidItems(obj.entries, FoodEntrySchema),
    foodPhotos: filterValidItems(obj.foodPhotos, FoodPhotoSchema),
    recents: filterValidItems(obj.recents, RecentFoodSchema),
    customFoods: filterValidItems(obj.customFoods, FoodItemSchema),
    savedMeals: filterValidItems(obj.savedMeals, SavedMealSchema),
    recipes: filterValidItems(obj.recipes, RecipeSchema),
    hiddenMealSignatures: filterValidItems(obj.hiddenMealSignatures, z.string()),
    dayFlags: filterValidDayFlags(obj.dayFlags),
    targets: parsedTargets.success ? parsedTargets.data : base.targets,
    ...(parsedGoalPlan.success ? { goalPlan: parsedGoalPlan.data } : {}),
    timelineStartHour: startH.success ? startH.data : base.timelineStartHour,
    timelineEndHour: endH.success ? endH.data : base.timelineEndHour,
    showAllHours: typeof obj.showAllHours === "boolean" ? obj.showAllHours : base.showAllHours,
    onlineFoodDbEnabled:
      typeof obj.onlineFoodDbEnabled === "boolean" ? obj.onlineFoodDbEnabled : base.onlineFoodDbEnabled,
    usOnlineFoodDbEnabled:
      typeof obj.usOnlineFoodDbEnabled === "boolean" ? obj.usOnlineFoodDbEnabled : base.usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled:
      typeof obj.fatSecretOnlineFoodDbEnabled === "boolean"
        ? obj.fatSecretOnlineFoodDbEnabled
        : base.fatSecretOnlineFoodDbEnabled,
    nutriScoreSystem: parsedNutriScoreSystem.success ? parsedNutriScoreSystem.data : base.nutriScoreSystem,
    showGlycemicIndex: typeof obj.showGlycemicIndex === "boolean" ? obj.showGlycemicIndex : base.showGlycemicIndex,
    healthPreferences: parsedHealthPreferences.success ? parsedHealthPreferences.data : base.healthPreferences,
    showAlcohol: typeof obj.showAlcohol === "boolean" ? obj.showAlcohol : base.showAlcohol,
    standardDrinkGrams: parsedStandardDrinkGrams.success ? parsedStandardDrinkGrams.data : base.standardDrinkGrams,
    alcoholTrackingStartDate,
    showBowelTracking: typeof obj.showBowelTracking === "boolean" ? obj.showBowelTracking : base.showBowelTracking,
    storeAiFoodPhotos: typeof obj.storeAiFoodPhotos === "boolean" ? obj.storeAiFoodPhotos : base.storeAiFoodPhotos,
    dashboardLayout: normalizeDashboardLayout(obj.dashboardLayout),
    bowelEntries: filterValidItems(obj.bowelEntries, BowelEntrySchema),
    weightEntries: filterValidItems(obj.weightEntries, WeightEntrySchema),
    bodyFatEntries: filterValidItems(obj.bodyFatEntries, BodyFatEntrySchema),
    leanBodyMassEntries: filterValidItems(obj.leanBodyMassEntries, LeanBodyMassEntrySchema),
    healthConnectEnabled:
      typeof obj.healthConnectEnabled === "boolean" ? obj.healthConnectEnabled : base.healthConnectEnabled,
    ...(lastSynced.success ? { healthConnectLastSyncedAt: lastSynced.data } : {}),
    liveActivityEnabled:
      typeof obj.liveActivityEnabled === "boolean" ? obj.liveActivityEnabled : base.liveActivityEnabled,
    ...(parsedWeeklyCheckIn.success ? { weeklyCheckIn: parsedWeeklyCheckIn.data } : {}),
    ...(lastDismissedReview.success ? { lastDismissedReviewWeekKey: lastDismissedReview.data } : {}),
    ...(weeklyReviewClaims ? { weeklyReviewClaims } : {}),
    ...(weeklyReviewFocuses ? { weeklyReviewFocuses } : {}),
    ...(typeof obj.leaderboardOptIn === "boolean" ? { leaderboardOptIn: obj.leaderboardOptIn } : {}),
    ...(parsedLeaderboardAlias.success ? { leaderboardAlias: parsedLeaderboardAlias.data } : {}),
    ...(parsedLeaderboardOwnerId.success ? { leaderboardOwnerId: parsedLeaderboardOwnerId.data } : {}),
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

let liveActivityEpoch = 0;
let liveActivityChain: Promise<void> = Promise.resolve();
let onReminderReconcile: ((state: FoodLogState) => void) | null = null;
const lastAppliedWeekPlanFingerprints = new Map<string, AppliedWeekPlanEntryFingerprint>();
const listeners = new Set<() => void>();

type PlanSlotDayRef = {
  weekKey: DateKey;
  slotId: string;
  date: DateKey;
};

function collectPlanSlotRefs(entries: readonly FoodEntry[]): PlanSlotDayRef[] {
  const refs: PlanSlotDayRef[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.status !== "planned" || !entry.planWeekKey || !entry.planSlotId) continue;
    const key = `${entry.planWeekKey}::${entry.planSlotId}::${entry.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({
      weekKey: entry.planWeekKey,
      slotId: entry.planSlotId,
      date: entry.date,
    });
  }
  return refs;
}

function syncPlanSlotsAfterMutation(
  refs: readonly PlanSlotDayRef[],
  currentEntries: readonly FoodEntry[],
  options?: { captureUndoSnapshot?: boolean },
): void {
  for (const ref of refs) {
    const remaining = currentEntries.filter(
      (entry) =>
        entry.status === "planned" &&
        entry.planWeekKey === ref.weekKey &&
        entry.planSlotId === ref.slotId &&
        entry.date === ref.date,
    );
    if (remaining.length === 0) {
      void weekPlanActions.recordPlanSlotSkip(ref.weekKey, ref.slotId, ref.date, options);
    } else {
      void weekPlanActions.recordPlanSlotHandEdit(ref.weekKey, ref.slotId, ref.date, remaining, options);
    }
  }
}

export function registerFoodLogReminderReconciler(handler: ((state: FoodLogState) => void) | null): void {
  onReminderReconcile = handler;
}

function emit() {
  for (const listener of listeners) listener();
}

function buildCurrentWidgetPayload(state: FoodLogState): WidgetPayload {
  const widgetSnap = computeWidgetSnapshot({
    entries: state.entries,
    targets: state.targets,
    dateKey: toDateKey(new Date()),
    weightEntries: state.weightEntries,
    goalPlan: state.goalPlan,
    dayFlags: state.dayFlags,
  });
  return buildWidgetPayload(widgetSnap);
}

function syncWidget(state: FoodLogState) {
  onReminderReconcile?.(state);
  const payload = buildCurrentWidgetPayload(state);
  if (!isWidgetPayloadDelivered("widget", payload) && syncWidgetSnapshot(payload.json)) {
    markWidgetPayloadDelivered("widget", payload);
  }
  if (state.liveActivityEnabled) {
    const epoch = liveActivityEpoch;
    liveActivityChain = liveActivityChain
      .then(async () => {
        if (epoch !== liveActivityEpoch || !snapshot.state.liveActivityEnabled) return;
        // Checked here, not when queued: earlier links in the chain may deliver or invalidate this payload.
        if (isWidgetPayloadDelivered("liveActivity", payload)) return;
        let delivered = await updateLiveActivity(payload.json);
        if (!delivered && epoch === liveActivityEpoch && snapshot.state.liveActivityEnabled) {
          delivered = await startLiveActivity(payload.json);
        }
        if (delivered) markWidgetPayloadDelivered("liveActivity", payload);
      })
      .catch(() => {
        // Non-fatal Live Activity sync error.
      });
  }
}

export function syncFoodLogWidget(): void {
  if (snapshot.loading) return;
  // The OS or the user may have dismissed the Live Activity while we were away, so always re-deliver it.
  resetWidgetPayloadCache("liveActivity");
  syncWidget(snapshot.state);
}

const nativePersistence = createNativeFoodLogPersistence({
  readLegacyRaw: () => AsyncStorage.getItem(STORAGE_KEY),
  writeLegacyRaw: (payload) => AsyncStorage.setItem(STORAGE_KEY, payload),
  removeLegacyRaw: () => AsyncStorage.removeItem(STORAGE_KEY),
  parseLegacyState: parsePersistedStateDefensively,
});

function hasWidgetRelevantChange(prev: FoodLogState, next: FoodLogState): boolean {
  return (
    prev.entries !== next.entries ||
    prev.targets !== next.targets ||
    prev.weightEntries !== next.weightEntries ||
    prev.goalPlan !== next.goalPlan ||
    prev.dayFlags !== next.dayFlags ||
    prev.liveActivityEnabled !== next.liveActivityEnabled
  );
}

function hasReminderRelevantChange(prev: FoodLogState, next: FoodLogState): boolean {
  return (
    prev.entries !== next.entries ||
    prev.targets !== next.targets ||
    prev.weightEntries !== next.weightEntries ||
    prev.goalPlan !== next.goalPlan ||
    prev.dayFlags !== next.dayFlags ||
    prev.weeklyCheckIn !== next.weeklyCheckIn ||
    prev.showAlcohol !== next.showAlcohol ||
    prev.weeklyReviewClaims !== next.weeklyReviewClaims ||
    prev.weeklyReviewFocuses !== next.weeklyReviewFocuses ||
    prev.lastDismissedReviewWeekKey !== next.lastDismissedReviewWeekKey
  );
}

function hasWidgetOrReminderRelevantChange(prev: FoodLogState, next: FoodLogState): boolean {
  return hasWidgetRelevantChange(prev, next) || hasReminderRelevantChange(prev, next);
}

let photosLoadedCleanly = false;

const runtime = createFoodLogRuntime<FoodLogState, SyncServerRecord>({
  ...(nativePersistence
    ? {
        loadState: nativePersistence.loadState,
        persistState: nativePersistence.persistState,
        wipeState: nativePersistence.wipeState,
      }
    : {}),
  readRaw: () => AsyncStorage.getItem(STORAGE_KEY),
  writeRaw: (payload) => AsyncStorage.setItem(STORAGE_KEY, payload),
  parsePersistedState: parsePersistedStateDefensively,
  createInitialState: createInitialFoodLogState,
  applyServerSyncRecords,
  syncWidget,
  shouldSyncWidget: hasWidgetOrReminderRelevantChange,
  enqueueStateDiff,
  getState: () => snapshot.state,
  setState: (state, options) => {
    if (options?.photosLoadedCleanly !== undefined) {
      photosLoadedCleanly = options.photosLoadedCleanly;
    }
    snapshot = {
      ...snapshot,
      ...(options?.loading !== undefined ? { loading: options.loading } : {}),
      state,
    };
    emit();
  },
});

function commit(updater: (prev: FoodLogState) => FoodLogState, replayUpdater?: (prev: FoodLogState) => FoodLogState) {
  runtime.commit(updater, replayUpdater);
}

setWeeklyCheckInLocalChangeHandler((prefs) => {
  commit((prev) => engineSetWeeklyCheckInPreferences(prev, prefs));
});

setFoodPhotoPayloadResolver((photoId) => {
  if (snapshot.loading) return undefined;
  const photo = snapshot.state.foodPhotos.find((p) => p.id === photoId);
  if (photo) return { ...photo };
  return photosLoadedCleanly ? null : undefined;
});

/**
 * Applies records pulled from the sync server into local state WITHOUT re-enqueueing them
 * back into the outbound sync queue.
 */
export function applyPulledSyncRecords(records: readonly SyncServerRecord[], pendingKeys: ReadonlySet<string>): number {
  const prevWeeklyCheckIn = snapshot.state.weeklyCheckIn;
  const applied = runtime.applyPulledSyncRecords(records, pendingKeys);
  if (applied > 0 && snapshot.state.weeklyCheckIn && snapshot.state.weeklyCheckIn !== prevWeeklyCheckIn) {
    void weeklyCheckInStoreActions.applySyncedPreferences(snapshot.state.weeklyCheckIn);
  }
  return applied;
}

export function hydrateFoodLog(): Promise<void> {
  return runtime.hydrate();
}

export async function resetLocalFoodLogForAccountDeletion(): Promise<void> {
  liveActivityEpoch += 1;
  const epoch = liveActivityEpoch;
  lastAppliedWeekPlanFingerprints.clear();
  resetWidgetPayloadCache("liveActivity");
  resetWidgetPayloadCache("widget");

  const today = toDateKey(new Date());
  snapshot = { ...snapshot, todayDate: today, selectedDate: today };

  await runtime.resetStateWithoutSync();

  liveActivityChain = liveActivityChain
    .then(async () => {
      if (epoch !== liveActivityEpoch) return;
      resetWidgetPayloadCache("liveActivity");
      await endLiveActivity();
    })
    .catch(() => {
      // Non-fatal Live Activity end error.
    });
  await liveActivityChain;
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

export function setFoodLogDateFromDeepLink(date: DateKey, nowMs: number = Date.now()): void {
  markDeepLinkDateSelection(date, nowMs);
  setSelectedDate(date);
}

export function resetDatesToToday(now: Date = new Date()): void {
  const next = resolveActivationDates(snapshot, now);
  if (next === snapshot) return;
  snapshot = next;
  emit();
}

function commitCopyWithIds(runCopy: (prev: FoodLogState) => { state: FoodLogState; createdIds: string[] }): string[] {
  let createdEntries: FoodEntry[] = [];
  commit(
    (prev) => {
      const res = runCopy(prev);
      const idSet = new Set(res.createdIds);
      createdEntries = res.state.entries.filter((e) => idSet.has(e.id));
      return res.state;
    },
    (prev) => (createdEntries.length > 0 ? engineRestoreEntries(prev, createdEntries) : runCopy(prev).state),
  );
  return createdEntries.map((e) => e.id);
}

export const foodLogActions = {
  setSelectedDate,
  logFoodItem(input: {
    food: FoodItem;
    date: DateKey;
    hour: Hour;
    servingId?: string;
    amount?: number;
    photoId?: string;
  }) {
    commit((prev) => engineLogFoodItem(prev, input).state);
  },
  logMealBatch(input: {
    date: DateKey;
    hour: Hour;
    items: readonly StagedMealItem[];
    mealLabel?: string;
    photoId?: string;
    photos?: readonly FoodPhoto[];
  }) {
    commit((prev) => engineLogMealBatch(prev, input).state);
  },
  addFoodPhoto(photo: FoodPhoto) {
    commit((prev) => engineAddFoodPhoto(prev, photo));
  },
  removeFoodPhoto(photoId: string) {
    commit((prev) => engineRemoveFoodPhoto(prev, photoId));
  },
  deleteAllFoodPhotos() {
    commit((prev) => engineDeleteAllFoodPhotos(prev));
  },
  setStoreAiFoodPhotos(enabled: boolean) {
    commit((prev) => engineSetStoreAiFoodPhotos(prev, enabled));
  },
  planMealBundle(input: { date: DateKey; bundle: FrequentMealBundle; hour?: Hour }): string[] {
    let createdEntries: FoodEntry[] = [];
    commit(
      (prev) => {
        const res = enginePlanMealBundle(prev, input);
        createdEntries = res.entries;
        return res.state;
      },
      (prev) => engineRestoreEntries(prev, createdEntries),
    );
    return createdEntries.map((e) => e.id);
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
  planMealBundlesForDates(input: {
    dates: readonly DateKey[];
    bundles: readonly FrequentMealBundle[];
    skipOccupiedHour?: boolean;
  }): number {
    let planned = 0;
    commit((prev) => {
      const res = enginePlanMealBundlesForDates(prev, input);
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
  applyWeekPlan(
    plan: WeekPlan,
    todayDateKey: DateKey,
    options?: WeekPlanApplyDiffOptions & { nowIso?: string },
  ): {
    diff: WeekPlanApplyDiff;
    addedEntryIds: string[];
    removedEntries: FoodEntry[];
    appliedFingerprints: AppliedWeekPlanEntryFingerprint[];
  } {
    let result:
      | {
          diff: WeekPlanApplyDiff;
          addedEntryIds: string[];
          removedEntries: FoodEntry[];
          appliedFingerprints: AppliedWeekPlanEntryFingerprint[];
          addedEntries: FoodEntry[];
        }
      | undefined;
    commit(
      (prev) => {
        const res = engineApplyWeekPlanEntries(prev, plan, todayDateKey, options);
        const addedIdSet = new Set(res.addedEntryIds);
        result = {
          diff: res.diff,
          addedEntryIds: res.addedEntryIds,
          removedEntries: res.removedEntries,
          appliedFingerprints: res.appliedFingerprints,
          addedEntries: res.nextState.entries.filter((e) => addedIdSet.has(e.id)),
        };
        return res.nextState;
      },
      (prev) => {
        if (!result) return engineApplyWeekPlanEntries(prev, plan, todayDateKey, options).nextState;
        const afterDelete = engineDeleteEntries(
          prev,
          result.removedEntries.map((e) => e.id),
        );
        return engineRestoreEntries(afterDelete, result.addedEntries);
      },
    );
    lastAppliedWeekPlanFingerprints.clear();
    for (const fp of result!.appliedFingerprints) {
      lastAppliedWeekPlanFingerprints.set(fp.id, fp);
    }
    return {
      diff: result!.diff,
      addedEntryIds: result!.addedEntryIds,
      removedEntries: result!.removedEntries,
      appliedFingerprints: result!.appliedFingerprints,
    };
  },
  undoWeekPlan(undo: {
    addedEntryIds: readonly string[];
    removedEntries: readonly FoodEntry[];
    appliedFingerprints?: readonly AppliedWeekPlanEntryFingerprint[];
  }) {
    const resolvedFingerprints: readonly AppliedWeekPlanEntryFingerprint[] =
      undo.appliedFingerprints ??
      undo.addedEntryIds
        .map((id) => lastAppliedWeekPlanFingerprints.get(id))
        .filter((fp): fp is AppliedWeekPlanEntryFingerprint => fp !== undefined);
    commit((prev) =>
      engineUndoWeekPlanEntries(prev, {
        addedEntryIds: undo.addedEntryIds,
        removedEntries: undo.removedEntries,
        ...(resolvedFingerprints.length > 0 ? { appliedFingerprints: resolvedFingerprints } : {}),
      }),
    );
    for (const id of undo.addedEntryIds) {
      lastAppliedWeekPlanFingerprints.delete(id);
    }
  },
  removeWeekPlan(weekKey: DateKey): { removedEntries: FoodEntry[]; keptEatenCount: number } {
    const preview = engineRemoveWeekPlanEntries(snapshot.state, weekKey);
    if (preview.removedEntries.length === 0) {
      return {
        removedEntries: [],
        keptEatenCount: preview.keptEatenCount,
      };
    }
    let result = preview;
    commit(
      (prev) => {
        result = engineRemoveWeekPlanEntries(prev, weekKey);
        return result.nextState;
      },
      (prev) =>
        engineDeleteEntries(
          prev,
          result.removedEntries.map((e) => e.id),
        ),
    );
    return {
      removedEntries: result.removedEntries,
      keptEatenCount: result.keptEatenCount,
    };
  },
  confirmEntriesEaten(entryIds: readonly string[]) {
    commit((prev) => engineConfirmEntriesEaten(prev, entryIds));
  },
  confirmHourEaten(date: DateKey, hour: Hour) {
    commit((prev) => engineConfirmHourEaten(prev, date, hour));
  },
  updateEntry(entryId: string, patch: Parameters<typeof engineUpdateEntry>[2]) {
    const prevEntry = snapshot.state.entries.find((e) => e.id === entryId);
    const affectedSlots = prevEntry ? collectPlanSlotRefs([prevEntry]) : [];
    commit((prev) => engineUpdateEntry(prev, entryId, patch));
    syncPlanSlotsAfterMutation(affectedSlots, snapshot.state.entries);
  },
  deleteEntries(entryIds: readonly string[]) {
    const toDelete = new Set(entryIds);
    const affectedSlots = collectPlanSlotRefs(snapshot.state.entries.filter((e) => toDelete.has(e.id)));
    commit((prev) => engineDeleteEntries(prev, entryIds));
    syncPlanSlotsAfterMutation(affectedSlots, snapshot.state.entries, { captureUndoSnapshot: true });
  },
  restoreEntries(entries: readonly FoodEntry[], photos?: readonly FoodPhoto[], options?: { skipPlanSync?: boolean }) {
    const restoredPlanSlots = options?.skipPlanSync ? [] : collectPlanSlotRefs(entries);
    commit((prev) => engineRestoreEntries(prev, entries, photos));
    for (const ref of restoredPlanSlots) {
      const slotEntriesAfterRestore = snapshot.state.entries.filter(
        (entry) =>
          entry.status === "planned" &&
          entry.planWeekKey === ref.weekKey &&
          entry.planSlotId === ref.slotId &&
          entry.date === ref.date,
      );
      void weekPlanActions.restorePlanSlotAfterEntryRestore(ref.weekKey, ref.slotId, ref.date, slotEntriesAfterRestore);
    }
  },
  moveEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep") {
    const toMove = new Set(entryIds);
    const affectedSlots = collectPlanSlotRefs(
      snapshot.state.entries.filter((e) => toMove.has(e.id) && e.date !== targetDate),
    );
    commit((prev) => engineMoveEntries(prev, entryIds, targetDate, targetHour));
    syncPlanSlotsAfterMutation(affectedSlots, snapshot.state.entries);
  },
  addCopiedEntries(entries: readonly FoodEntry[]): string[] {
    if (entries.length === 0) return [];
    commit((prev) => engineAddCopiedEntries(prev, entries));
    return entries.map((e) => e.id);
  },
  copyEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep"): string[] {
    return commitCopyWithIds((prev) => engineCopyEntriesWithIds(prev, entryIds, targetDate, targetHour));
  },
  copyHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    commit((prev) => engineCopyHour(prev, sourceDate, sourceHour, targetDate, targetHour));
  },
  moveHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    const affectedSlots =
      sourceDate !== targetDate
        ? collectPlanSlotRefs(snapshot.state.entries.filter((e) => e.date === sourceDate && e.hour === sourceHour))
        : [];
    commit((prev) => engineMoveHour(prev, sourceDate, sourceHour, targetDate, targetHour));
    syncPlanSlotsAfterMutation(affectedSlots, snapshot.state.entries);
  },
  copyDay(sourceDate: DateKey, targetDate: DateKey): string[] {
    return commitCopyWithIds((prev) => engineCopyDayWithIds(prev, sourceDate, targetDate));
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
  saveRecipe(recipe: Recipe) {
    commit((prev) => engineSaveRecipe(prev, recipe));
  },
  saveRecipes(recipes: readonly Recipe[]) {
    commit((prev) => engineSaveRecipes(prev, recipes));
  },
  deleteRecipe(recipeId: string) {
    commit((prev) => engineDeleteRecipe(prev, recipeId));
  },
  logRecipe(input: LogRecipeInput): FoodEntry[] {
    let createdEntries: FoodEntry[] = [];
    commit(
      (prev) => {
        const res = engineLogRecipe(prev, input);
        createdEntries = res.entries;
        return res.state;
      },
      (prev) =>
        createdEntries.length > 0 ? engineRestoreEntries(prev, createdEntries) : engineLogRecipe(prev, input).state,
    );
    return createdEntries;
  },
  hideFrequentMeal(signature: string) {
    commit((prev) => engineHideFrequentMeal(prev, signature));
  },
  unhideFrequentMeal(signature: string) {
    commit((prev) => engineUnhideFrequentMeal(prev, signature));
  },
  removeFrequentMeals(input: { savedMealIds?: readonly string[]; hiddenSignatures?: readonly string[] }) {
    commit((prev) => engineRemoveFrequentMeals(prev, input));
  },
  restoreFrequentMeals(input: { savedMeals?: readonly SavedMeal[]; hiddenSignatures?: readonly string[] }) {
    commit((prev) => engineRestoreFrequentMeals(prev, input));
  },
  importSharedMeal(input: {
    meal: SharedMealPayload;
    mode: "eaten" | "planned" | "save-only";
    date?: DateKey;
    hour?: Hour;
    alsoSave?: boolean;
  }): { entryCount: number; saved: boolean } {
    let summary = { entryCount: 0, saved: false };
    commit((prev) => {
      const res = engineImportSharedMeal(prev, input);
      summary = { entryCount: res.entries.length, saved: Boolean(res.savedMeal) };
      return res.state;
    });
    return summary;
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
  setNutriScoreSystem(system: NutriScoreSystem) {
    commit((prev) => engineSetNutriScoreSystem(prev, system));
  },
  setShowGlycemicIndex(enabled: boolean) {
    commit((prev) => engineSetShowGlycemicIndex(prev, enabled));
  },
  toggleHealthProfile(profile: HealthProfileId) {
    commit((prev) => engineToggleHealthProfile(prev, profile));
  },
  toggleAllergen(allergen: AllergenId) {
    commit((prev) => engineToggleAllergen(prev, allergen));
  },
  setShowAlcohol(enabled: boolean) {
    commit((prev) => engineSetShowAlcohol(prev, enabled));
  },
  setStandardDrinkGrams(grams: StandardDrinkGrams) {
    commit((prev) => engineSetStandardDrinkGrams(prev, grams));
  },
  setAlcoholTrackingStartDate(date: DateKey | null) {
    commit((prev) => engineSetAlcoholTrackingStartDate(prev, date));
  },
  setShowBowelTracking(enabled: boolean) {
    commit((prev) => engineSetShowBowelTracking(prev, enabled));
  },
  setDashboardLayout(layout: DashboardLayout) {
    commit((prev) => engineSetDashboardLayout(prev, layout));
  },
  setDashboardCardVisible(cardId: DashboardCardId, visible: boolean) {
    commit((prev) => engineSetDashboardCardVisible(prev, cardId, visible));
  },
  reorderDashboardCards(fromIndex: number, toIndex: number) {
    commit((prev) => engineReorderDashboardCards(prev, fromIndex, toIndex));
  },
  moveDashboardCard(cardId: DashboardCardId, direction: "up" | "down") {
    commit((prev) => engineMoveDashboardCard(prev, cardId, direction));
  },
  resetDashboardLayout() {
    commit((prev) => engineResetDashboardLayout(prev));
  },
  logBowelEntry(input: Parameters<typeof engineLogBowelEntry>[1], nowIso?: string): BowelEntry {
    let created: BowelEntry | undefined;
    commit(
      (prev) => {
        const res = engineLogBowelEntry(prev, input, nowIso);
        created = res.entry;
        return res.state;
      },
      (prev) =>
        created
          ? engineLogBowelEntry(prev, { ...input, id: created.id }, created.createdAt).state
          : engineLogBowelEntry(prev, input, nowIso).state,
    );
    return created!;
  },
  updateBowelEntry(id: string, patch: Parameters<typeof engineUpdateBowelEntry>[2], nowIso?: string) {
    commit((prev) => engineUpdateBowelEntry(prev, id, patch, nowIso));
  },
  deleteBowelEntry(id: string) {
    commit((prev) => engineDeleteBowelEntry(prev, id));
  },
  clearAllLogs() {
    commit((prev) => ({
      ...prev,
      entries: [],
      foodPhotos: [],
      recents: [],
      hiddenMealSignatures: [],
      dayFlags: {},
    }));
  },
  setDayFlag(date: DateKey, flag: DayLogFlag | null) {
    commit((prev) => engineSetDayFlag(prev, date, flag));
  },
  dismissWeeklyReview(weekKey: DateKey) {
    commit((prev) => engineDismissWeeklyReview(prev, weekKey));
  },
  claimWeeklyReview(input: {
    weekKey: DateKey;
    stampIds: readonly WeeklyReviewStampId[];
    claimedAt: string;
    nextWeekFocus?: WeeklyReviewFocusRecord | null;
  }) {
    commit((prev) => engineClaimWeeklyReview(prev, input));
  },
  setLeaderboardSettings(input: { optIn: boolean; alias?: string; ownerId?: string; clearAlias?: boolean }) {
    commit((prev) => engineSetLeaderboardSettings(prev, input));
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
  async importCsvRowsAsync(
    rows: readonly ParsedMacroFactorRow[],
    mode: CsvImportClearMode,
    onProgress?: (progress: CsvImportProgress) => void,
  ): Promise<Omit<CsvImportResult, "state">> {
    const prepared = await enginePrepareMacroFactorImportAsync(snapshot.state.entries, rows, mode, {
      onProgress,
    });
    let summary: Omit<CsvImportResult, "state"> = { importedCount: 0, importedDays: 0, clearedDays: 0 };
    commit((prev) => {
      const res = engineApplyPreparedMacroFactorImport(prev, prepared);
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
    commit(
      (prev) => {
        const res = engineLogManualWeight(prev, input);
        created = res.entry;
        return res.state;
      },
      (prev) =>
        created
          ? engineLogManualWeight(prev, {
              ...input,
              id: created.id,
              date: created.date,
              recordedAt: created.recordedAt,
            }).state
          : engineLogManualWeight(prev, input).state,
    );
    return created!;
  },
  setHealthConnectEnabled(enabled: boolean) {
    commit((prev) => engineSetHealthConnectEnabled(prev, enabled));
  },
  async setLiveActivityEnabled(enabled: boolean): Promise<boolean> {
    liveActivityEpoch += 1;
    const epoch = liveActivityEpoch;
    if (enabled) {
      const payload = buildCurrentWidgetPayload(snapshot.state);
      let started = false;
      liveActivityChain = liveActivityChain
        .then(async () => {
          if (epoch !== liveActivityEpoch) return;
          started = await startLiveActivity(payload.json);
          if (started) markWidgetPayloadDelivered("liveActivity", payload);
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
        resetWidgetPayloadCache("liveActivity");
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
