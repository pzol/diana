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
  MEAL_MEDAL_SYNC_RECORD_ID,
  normalizeDashboardLayout,
  NutriScoreSystemSchema,
  parseMealMedalStateDefensive,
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
  type DailyActivityEntry,
  type DailyTargets,
  type DashboardCardId,
  type DashboardLayout,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type FoodEntryLocation,
  type FoodItem,
  type FoodPhoto,
  type GoalPlan,
  type HealthProfileId,
  type Hour,
  type LeagueProgress,
  type LeanBodyMassEntry,
  type MealMedalAward,
  type NutriScoreSystem,
  type ParsedMacroFactorRow,
  type Recipe,
  type SavedMeal,
  type SharedMealPayload,
  type StandardDrinkGrams,
  type SyncServerRecord,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeeklyReviewStampId,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import { captureAndAttachFoodLocation } from "@/lib/foodLocationCapture";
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
import { activityStoreActions, getActivitySnapshot, subscribeActivityStore } from "./activityStore";
import { createFoodLogRuntime } from "./foodLogRuntime";
import { createNativeFoodLogPersistence } from "./foodLogSqlite";
import { mealMedalsUiActions } from "./mealMedalsUiStore";
import { setWeeklyCheckInLocalChangeHandler, weeklyCheckInStoreActions } from "./weeklyCheckInStore";
import {
  addCopiedEntries as engineAddCopiedEntries,
  addFoodPhoto as engineAddFoodPhoto,
  applyGoalPlan as engineApplyGoalPlan,
  applyPreparedMacroFactorImport as engineApplyPreparedMacroFactorImport,
  claimWeeklyReview as engineClaimWeeklyReview,
  confirmEntriesEaten as engineConfirmEntriesEaten,
  confirmHourEaten as engineConfirmHourEaten,
  copyDayWithIds as engineCopyDayWithIds,
  copyEntriesWithIds as engineCopyEntriesWithIds,
  createInitialFoodLogState,
  deleteAllFoodPhotos as engineDeleteAllFoodPhotos,
  deleteBowelEntry as engineDeleteBowelEntry,
  deleteEntries as engineDeleteEntries,
  deleteRecipe as engineDeleteRecipe,
  deleteSavedMeal as engineDeleteSavedMeal,
  dismissWeeklyReview as engineDismissWeeklyReview,
  ensureVeteranFounderSeal as engineEnsureVeteranFounderSeal,
  evaluateActivityXpForDate as engineEvaluateActivityXpForDate,
  evaluateMealMedalsForSave as engineEvaluateMealMedalsForSave,
  hideFrequentMeal as engineHideFrequentMeal,
  importMacroFactorRows as engineImportMacroFactorRows,
  importSharedMeal as engineImportSharedMeal,
  markMealMedalSeen as engineMarkMealMedalSeen,
  prepareMacroFactorImportAsync as enginePrepareMacroFactorImportAsync,
  removeFoodPhoto as engineRemoveFoodPhoto,
  removeFrequentMeals as engineRemoveFrequentMeals,
  restoreFrequentMeals as engineRestoreFrequentMeals,
  unhideFrequentMeal as engineUnhideFrequentMeal,
  logBowelEntry as engineLogBowelEntry,
  logFoodItem as engineLogFoodItem,
  logManualBodyFat as engineLogManualBodyFat,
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
  scaleMealEntries as engineScaleMealEntries,
  setDashboardCardVisible as engineSetDashboardCardVisible,
  setDashboardLayout as engineSetDashboardLayout,
  setDayFlag as engineSetDayFlag,
  setEntriesLocation as engineSetEntriesLocation,
  setHealthConnectEnabled as engineSetHealthConnectEnabled,
  setLeaderboardSettings as engineSetLeaderboardSettings,
  setLiveActivityEnabled as engineSetLiveActivityEnabled,
  setLogFoodLocation as engineSetLogFoodLocation,
  setNutriScoreSystem as engineSetNutriScoreSystem,
  setShowGlycemicIndex as engineSetShowGlycemicIndex,
  setShowAlcohol as engineSetShowAlcohol,
  setShowBowelTracking as engineSetShowBowelTracking,
  setShowMealMedals as engineSetShowMealMedals,
  setStandardDrinkGrams as engineSetStandardDrinkGrams,
  setStoreAiFoodPhotos as engineSetStoreAiFoodPhotos,
  setAlcoholTrackingStartDate as engineSetAlcoholTrackingStartDate,
  setWeeklyCheckInPreferences as engineSetWeeklyCheckInPreferences,
  syncWeightToGoalPlan as engineSyncWeightToGoalPlan,
  toggleAllergen as engineToggleAllergen,
  toggleHealthProfile as engineToggleHealthProfile,
  updateBowelEntry as engineUpdateBowelEntry,
  updateEntry as engineUpdateEntry,
  updateTargets as engineUpdateTargets,
  updateTimelinePrefs as engineUpdateTimelinePrefs,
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
  const parsedMealMedals =
    obj.mealMedals !== undefined ? parseMealMedalStateDefensive(obj.mealMedals) : base.mealMedals;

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
    logFoodLocation: typeof obj.logFoodLocation === "boolean" ? obj.logFoodLocation : base.logFoodLocation,
    showMealMedals: typeof obj.showMealMedals === "boolean" ? obj.showMealMedals : base.showMealMedals,
    mealMedals: parsedMealMedals,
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
const listeners = new Set<() => void>();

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
    activityEntries: getActivitySnapshot().entries,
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

export function refreshFoodLogWidget(): void {
  if (snapshot.loading) return;
  syncWidget(snapshot.state);
}

export function syncFoodLogWidget(): void {
  if (snapshot.loading) return;
  // The OS or the user may have dismissed the Live Activity while we were away, so always re-deliver it.
  resetWidgetPayloadCache("liveActivity");
  syncWidget(snapshot.state);
}

subscribeActivityStore(() => {
  refreshFoodLogWidget();
  if (!snapshot.loading && runtime.didHydrateCleanly()) {
    const entries = getActivitySnapshot().entries;
    if (entries.length > 0) {
      foodLogActions.syncActivityXp(entries);
    }
  }
});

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
  const prevState = snapshot.state;
  const prevWeeklyCheckIn = prevState.weeklyCheckIn;
  const applied = runtime.applyPulledSyncRecords(records, pendingKeys);
  if (applied > 0) {
    if (snapshot.state.weeklyCheckIn && snapshot.state.weeklyCheckIn !== prevWeeklyCheckIn) {
      void weeklyCheckInStoreActions.applySyncedPreferences(snapshot.state.weeklyCheckIn);
    }
    const mealMedalPendingKey = `meal_medal:${MEAL_MEDAL_SYNC_RECORD_ID}`;
    if (pendingKeys.has(mealMedalPendingKey) && snapshot.state.mealMedals !== prevState.mealMedals) {
      enqueueStateDiff({ ...snapshot.state, mealMedals: prevState.mealMedals }, snapshot.state);
    }
  }
  return applied;
}

export async function hydrateFoodLog(): Promise<void> {
  await activityStoreActions.hydrate().catch(() => {
    // Non-fatal: activity cache hydration errors never block food log hydration.
  });
  await runtime.hydrate();
  if (!runtime.didHydrateCleanly()) {
    return;
  }
  if (!snapshot.state.mealMedals.founderSealChecked) {
    const nowIso = new Date().toISOString();
    const todayDate = toDateKey(new Date());
    commit((prev) => engineEnsureVeteranFounderSeal(prev, nowIso, todayDate));
  }
  const activityEntries = getActivitySnapshot().entries;
  if (activityEntries.length > 0) {
    foodLogActions.syncActivityXp(activityEntries);
  }
}

export async function resetLocalFoodLogForAccountDeletion(): Promise<void> {
  liveActivityEpoch += 1;
  const epoch = liveActivityEpoch;
  resetWidgetPayloadCache("liveActivity");
  resetWidgetPayloadCache("widget");
  mealMedalsUiActions.resetMealMedalsUi();

  const today = toDateKey(new Date());
  snapshot = { ...snapshot, todayDate: today, selectedDate: today };

  const base = createInitialFoodLogState();
  const postDeleteState: FoodLogState = {
    ...base,
    mealMedals: {
      ...base.mealMedals,
      founderSealChecked: true,
      activatedAtDate: today,
    },
  };
  await runtime.resetStateWithoutSync(postDeleteState);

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

const locationEditedEntryIds = new Set<string>();

function markLocationManuallyEdited(entryIds: readonly string[]): void {
  if (locationEditedEntryIds.size > 500) {
    locationEditedEntryIds.clear();
  }
  for (const id of entryIds) {
    locationEditedEntryIds.add(id);
  }
}

function triggerLocationCaptureForNewEntries(
  entries: readonly FoodEntry[],
  existingEntriesBeforeAdd: readonly FoodEntry[],
  options?: { force?: boolean },
): void {
  if (entries.length === 0) return;
  const state = snapshot.state;
  const effectiveLogFoodLocation = Boolean(options?.force || state.logFoodLocation);
  if (!effectiveLogFoodLocation) return;
  const todayDateKey = toDateKey(new Date());
  void captureAndAttachFoodLocation({
    entries,
    todayDateKey,
    existingEntries: existingEntriesBeforeAdd,
    logFoodLocation: effectiveLogFoodLocation,
    onAttach: (entryIds, location) => {
      const currentEntriesById = new Map(snapshot.state.entries.map((e) => [e.id, e] as const));
      const stillEligibleIds = entryIds.filter((id) => {
        if (locationEditedEntryIds.has(id)) return false;
        const current = currentEntriesById.get(id);
        if (!current) return false;
        if (current.location !== undefined) return false;
        if (current.date !== todayDateKey) return false;
        if ((current.status ?? "eaten") !== "eaten") return false;
        return true;
      });
      if (stillEligibleIds.length === 0) return;
      commit((prev) => engineSetEntriesLocation(prev, stillEligibleIds, location));
    },
  }).catch(() => {
    // Non-fatal: location capture never blocks or throws.
  });
}

function commitCopyWithIds(runCopy: (prev: FoodLogState) => { state: FoodLogState; createdIds: string[] }): string[] {
  let createdEntries: FoodEntry[] = [];
  let prevEntries: FoodEntry[] = [];
  let winningAward: MealMedalAward | null = null;
  let leaguePromoted: LeagueProgress | null = null;
  const nowIso = new Date().toISOString();
  commit(
    (prev) => {
      prevEntries = prev.entries;
      const res = runCopy(prev);
      const idSet = new Set(res.createdIds);
      createdEntries = res.state.entries.filter((e) => idSet.has(e.id));
      const slots = collectEatenSlots(createdEntries);
      if (slots.length === 0) return res.state;
      const medalRes = evaluateSlotsInState(res.state, slots, nowIso);
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    },
    (prev) => {
      const base = createdEntries.length > 0 ? engineRestoreEntries(prev, createdEntries) : runCopy(prev).state;
      const slots = collectEatenSlots(createdEntries);
      return slots.length > 0 ? evaluateSlotsInState(base, slots, nowIso).state : base;
    },
  );
  notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
  triggerLocationCaptureForNewEntries(createdEntries, prevEntries);
  return createdEntries.map((e) => e.id);
}

type MedalEvaluationSlot = {
  date: DateKey;
  hour: Hour;
  aiMealGroupId?: string | null;
  isAiPhoto?: boolean;
  isRecipe?: boolean;
  hasLocation?: boolean;
};

function collectEatenSlots(
  entries: readonly FoodEntry[],
  overrides?: { isAiPhoto?: boolean; isRecipe?: boolean },
): MedalEvaluationSlot[] {
  const byKey = new Map<string, MedalEvaluationSlot>();
  for (const entry of entries) {
    if ((entry.status ?? "eaten") !== "eaten") continue;
    const entryIsAiPhoto = overrides?.isAiPhoto === true || entry.aiRecognized === true || entry.photoId !== undefined;
    const aiGroupId = entryIsAiPhoto ? (entry.mealId ?? entry.photoId ?? null) : null;
    const key = aiGroupId ? `ai:${entry.date}:${aiGroupId}` : `hour:${entry.date}:${entry.hour}`;
    const existing = byKey.get(key);
    const entryIsRecipe = overrides?.isRecipe === true || entry.foodId.startsWith("recipe:");
    const entryHasLocation = entry.location !== undefined;
    if (existing) {
      if (entryIsAiPhoto) existing.isAiPhoto = true;
      if (entryIsRecipe) existing.isRecipe = true;
      if (entryHasLocation) existing.hasLocation = true;
    } else {
      byKey.set(key, {
        date: entry.date,
        hour: entry.hour,
        ...(aiGroupId ? { aiMealGroupId: aiGroupId } : {}),
        ...(entryIsAiPhoto ? { isAiPhoto: true } : {}),
        ...(entryIsRecipe ? { isRecipe: true } : {}),
        ...(entryHasLocation ? { hasLocation: true } : {}),
      });
    }
  }
  return Array.from(byKey.values());
}

function evaluateSlotsInState(
  state: FoodLogState,
  slots: readonly MedalEvaluationSlot[],
  nowIso: string,
): { state: FoodLogState; award: MealMedalAward | null; leaguePromoted: LeagueProgress | null } {
  let nextState = state;
  let winningAward: MealMedalAward | null = null;
  let leaguePromoted: LeagueProgress | null = null;
  const todayKey = toDateKey(new Date());
  for (const slot of slots) {
    const res = engineEvaluateMealMedalsForSave(nextState, {
      ...slot,
      todayKey,
      nowIso,
    });
    nextState = res.state;
    if (res.award) {
      winningAward = res.award;
    }
    if (res.leaguePromoted) {
      leaguePromoted = res.leaguePromoted;
    }
  }
  return { state: nextState, award: winningAward, leaguePromoted };
}

function notifyMedalAwardIfEnabled(
  award: MealMedalAward | null,
  leaguePromoted: LeagueProgress | null,
  state: FoodLogState,
): void {
  if (!state.showMealMedals) return;
  if (award) {
    mealMedalsUiActions.showMedalToast(award, leaguePromoted?.name, state.mealMedals.totalXp);
  } else if (leaguePromoted) {
    mealMedalsUiActions.showLeaguePromotionToast(leaguePromoted.name, state.mealMedals.totalXp);
  }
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
    location?: FoodEntryLocation;
    skipLocationCapture?: boolean;
    forceLocationCapture?: boolean;
  }) {
    let createdEntry: FoodEntry | undefined;
    let prevEntries: FoodEntry[] = [];
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    commit((prev) => {
      prevEntries = prev.entries;
      const res = engineLogFoodItem(prev, input);
      createdEntry = res.entry;
      const medalRes = evaluateSlotsInState(res.state, collectEatenSlots([res.entry]), res.entry.loggedAt);
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
    if (createdEntry) {
      if (input.skipLocationCapture) {
        markLocationManuallyEdited([createdEntry.id]);
      } else {
        triggerLocationCaptureForNewEntries([createdEntry], prevEntries, {
          force: Boolean(input.forceLocationCapture),
        });
      }
    }
  },
  logMealBatch(input: {
    date: DateKey;
    hour: Hour;
    items: readonly StagedMealItem[];
    mealLabel?: string;
    photoId?: string;
    photos?: readonly FoodPhoto[];
  }) {
    let createdEntries: FoodEntry[] = [];
    let prevEntries: FoodEntry[] = [];
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    commit((prev) => {
      prevEntries = prev.entries;
      const res = engineLogMealBatch(prev, input);
      createdEntries = res.entries;
      if (res.entries.length === 0) return res.state;
      const isAiPhoto = Boolean(input.photoId || (input.photos && input.photos.length > 0));
      const medalRes = evaluateSlotsInState(
        res.state,
        collectEatenSlots(res.entries, { isAiPhoto }),
        res.entries[0]!.loggedAt,
      );
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
    const skippedIds: string[] = [];
    const forcedEntries: FoodEntry[] = [];
    const defaultEligibleEntries: FoodEntry[] = [];
    createdEntries.forEach((entry, index) => {
      const item = input.items[index];
      if (item?.kind === "food" && item.skipLocationCapture) {
        skippedIds.push(entry.id);
      } else if (item?.kind === "food" && item.forceLocationCapture) {
        forcedEntries.push(entry);
      } else {
        defaultEligibleEntries.push(entry);
      }
    });
    if (skippedIds.length > 0) {
      markLocationManuallyEdited(skippedIds);
    }
    if (forcedEntries.length > 0) {
      triggerLocationCaptureForNewEntries(forcedEntries, prevEntries, { force: true });
    }
    if (defaultEligibleEntries.length > 0) {
      triggerLocationCaptureForNewEntries(defaultEligibleEntries, prevEntries);
    }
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
  setLogFoodLocation(enabled: boolean) {
    commit((prev) => engineSetLogFoodLocation(prev, enabled));
  },
  setEntriesLocation(entryIds: readonly string[], location: FoodEntryLocation | undefined) {
    markLocationManuallyEdited(entryIds);
    commit((prev) => engineSetEntriesLocation(prev, entryIds, location));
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
  confirmEntriesEaten(entryIds: readonly string[]) {
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    const nowIso = new Date().toISOString();
    commit((prev) => {
      const idSet = new Set(entryIds);
      const previouslyPlannedIds = new Set(
        prev.entries.filter((e) => idSet.has(e.id) && e.status === "planned").map((e) => e.id),
      );
      const next = engineConfirmEntriesEaten(prev, entryIds);
      if (previouslyPlannedIds.size === 0) return next;
      const confirmedEntries = next.entries.filter((e) => previouslyPlannedIds.has(e.id));
      const medalRes = evaluateSlotsInState(next, collectEatenSlots(confirmedEntries), nowIso);
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
  },
  confirmHourEaten(date: DateKey, hour: Hour) {
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    const nowIso = new Date().toISOString();
    commit((prev) => {
      const hadPlanned = prev.entries.some((e) => e.date === date && e.hour === hour && e.status === "planned");
      const next = engineConfirmHourEaten(prev, date, hour);
      if (!hadPlanned) return next;
      const medalRes = evaluateSlotsInState(next, [{ date, hour }], nowIso);
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
  },
  updateEntry(entryId: string, patch: Parameters<typeof engineUpdateEntry>[2]) {
    commit((prev) => engineUpdateEntry(prev, entryId, patch));
  },
  scaleMealEntries(entryIds: readonly string[], multiplier: number) {
    commit((prev) => engineScaleMealEntries(prev, entryIds, multiplier));
  },
  deleteEntries(entryIds: readonly string[]) {
    commit((prev) => engineDeleteEntries(prev, entryIds));
  },
  restoreEntries(entries: readonly FoodEntry[], photos?: readonly FoodPhoto[]) {
    commit((prev) => engineRestoreEntries(prev, entries, photos));
  },
  moveEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep") {
    commit((prev) => engineMoveEntries(prev, entryIds, targetDate, targetHour));
  },
  addCopiedEntries(entries: readonly FoodEntry[]): string[] {
    if (entries.length === 0) return [];
    let prevEntries: FoodEntry[] = [];
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    const nowIso = new Date().toISOString();
    commit((prev) => {
      prevEntries = prev.entries;
      const next = engineAddCopiedEntries(prev, entries);
      const slots = collectEatenSlots(entries);
      if (slots.length === 0) return next;
      const medalRes = evaluateSlotsInState(next, slots, nowIso);
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
    triggerLocationCaptureForNewEntries(entries, prevEntries);
    return entries.map((e) => e.id);
  },
  copyEntries(entryIds: readonly string[], targetDate: DateKey, targetHour: Hour | "keep"): string[] {
    return commitCopyWithIds((prev) => engineCopyEntriesWithIds(prev, entryIds, targetDate, targetHour));
  },
  copyHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    commitCopyWithIds((prev) => {
      const ids = prev.entries.filter((e) => e.date === sourceDate && e.hour === sourceHour).map((e) => e.id);
      return engineCopyEntriesWithIds(prev, ids, targetDate, targetHour);
    });
  },
  moveHour(sourceDate: DateKey, sourceHour: Hour, targetDate: DateKey, targetHour: Hour) {
    commit((prev) => engineMoveHour(prev, sourceDate, sourceHour, targetDate, targetHour));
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
    let prevEntries: FoodEntry[] = [];
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    const nowIso = new Date().toISOString();
    commit(
      (prev) => {
        prevEntries = prev.entries;
        const res = engineLogRecipe(prev, input);
        createdEntries = res.entries;
        if (res.entries.length === 0) return res.state;
        const medalRes = evaluateSlotsInState(
          res.state,
          collectEatenSlots(res.entries, { isRecipe: true }),
          res.entries[0]?.loggedAt ?? nowIso,
        );
        winningAward = medalRes.award;
        leaguePromoted = medalRes.leaguePromoted;
        return medalRes.state;
      },
      (prev) => {
        if (createdEntries.length > 0) {
          const restored = engineRestoreEntries(prev, createdEntries);
          const slots = collectEatenSlots(createdEntries, { isRecipe: true });
          return slots.length > 0
            ? evaluateSlotsInState(restored, slots, createdEntries[0]?.loggedAt ?? nowIso).state
            : restored;
        }
        const res = engineLogRecipe(prev, input);
        if (res.entries.length === 0) return res.state;
        return evaluateSlotsInState(
          res.state,
          collectEatenSlots(res.entries, { isRecipe: true }),
          res.entries[0]?.loggedAt ?? nowIso,
        ).state;
      },
    );
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
    triggerLocationCaptureForNewEntries(createdEntries, prevEntries);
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
    let createdEntries: FoodEntry[] = [];
    let prevEntries: FoodEntry[] = [];
    let winningAward: MealMedalAward | null = null;
    let leaguePromoted: LeagueProgress | null = null;
    const nowIso = new Date().toISOString();
    commit((prev) => {
      prevEntries = prev.entries;
      const res = engineImportSharedMeal(prev, input);
      createdEntries = res.entries;
      summary = { entryCount: res.entries.length, saved: Boolean(res.savedMeal) };
      if (input.mode !== "eaten" || res.entries.length === 0) return res.state;
      const medalRes = evaluateSlotsInState(
        res.state,
        collectEatenSlots(res.entries),
        res.entries[0]?.loggedAt ?? nowIso,
      );
      winningAward = medalRes.award;
      leaguePromoted = medalRes.leaguePromoted;
      return medalRes.state;
    });
    notifyMedalAwardIfEnabled(winningAward, leaguePromoted, snapshot.state);
    triggerLocationCaptureForNewEntries(createdEntries, prevEntries);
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
  setShowMealMedals(enabled: boolean) {
    commit((prev) => engineSetShowMealMedals(prev, enabled));
  },
  markMealMedalSeen(awardId: string) {
    const nowIso = new Date().toISOString();
    commit((prev) => engineMarkMealMedalSeen(prev, awardId, nowIso));
  },
  syncActivityXp(entries: readonly DailyActivityEntry[]) {
    if (entries.length === 0) return;
    const nowIso = new Date().toISOString();
    const activatedAtDate = snapshot.state.mealMedals.activatedAtDate;
    const eligibleEntries = entries.filter(
      (entry) =>
        (entry.steps != null || entry.activeKcal != null) &&
        (activatedAtDate === null || entry.date >= activatedAtDate),
    );
    if (eligibleEntries.length === 0) return;

    let changed = false;
    let probe = snapshot.state;
    for (const entry of eligibleEntries) {
      const res = engineEvaluateActivityXpForDate(probe, {
        date: entry.date,
        steps: entry.steps,
        activeKcal: entry.activeKcal,
        nowIso,
      });
      if (res.state !== probe) {
        probe = res.state;
        changed = true;
      }
    }
    if (!changed) return;

    let leaguePromoted: LeagueProgress | null = null;
    commit((prev) => {
      let next = prev;
      for (const entry of eligibleEntries) {
        const res = engineEvaluateActivityXpForDate(next, {
          date: entry.date,
          steps: entry.steps,
          activeKcal: entry.activeKcal,
          nowIso,
        });
        next = res.state;
        if (res.leaguePromoted) {
          leaguePromoted = res.leaguePromoted;
        }
      }
      return next;
    });
    if (leaguePromoted) {
      notifyMedalAwardIfEnabled(null, leaguePromoted, snapshot.state);
    }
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
  logManualBodyFat(input: { percentage: number; date?: DateKey; recordedAt?: string; id?: string }): BodyFatEntry {
    let created: BodyFatEntry | undefined;
    commit(
      (prev) => {
        const res = engineLogManualBodyFat(prev, input);
        created = res.entry;
        return res.state;
      },
      (prev) =>
        created
          ? engineLogManualBodyFat(prev, {
              ...input,
              id: created.id,
              date: created.date,
              recordedAt: created.recordedAt,
            }).state
          : engineLogManualBodyFat(prev, input).state,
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
