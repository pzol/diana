import {
  MEAL_MEDAL_SYNC_RECORD_ID,
  type DateKey,
  type DayLogFlag,
  type SyncEntityType,
  type SyncRecordEnvelope,
  type WeeklyCheckInPreferences,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
} from "@diana/contracts";
import type { FoodLogState } from "../../store/foodLogEngine";

const SINGLETON_RECORD_ID = "singleton";

type SyncPreferencesPayload = {
  timelineStartHour: FoodLogState["timelineStartHour"];
  timelineEndHour: FoodLogState["timelineEndHour"];
  showAllHours: boolean;
  onlineFoodDbEnabled: boolean;
  usOnlineFoodDbEnabled: boolean;
  fatSecretOnlineFoodDbEnabled: boolean;
  nutriScoreSystem: FoodLogState["nutriScoreSystem"];
  showGlycemicIndex: boolean;
  healthPreferences: FoodLogState["healthPreferences"];
  showAlcohol: boolean;
  standardDrinkGrams: FoodLogState["standardDrinkGrams"];
  alcoholTrackingStartDate: DateKey | null;
  showBowelTracking: boolean;
  storeAiFoodPhotos: boolean;
  logFoodLocation: boolean;
  showMealMedals: boolean;
  dashboardLayout: FoodLogState["dashboardLayout"];
  hiddenMealSignatures: string[];
  dayFlags: Record<DateKey, DayLogFlag>;
  weeklyCheckIn?: WeeklyCheckInPreferences;
  lastDismissedReviewWeekKey?: DateKey;
  weeklyReviewClaims?: Record<DateKey, WeeklyReviewClaimRecord>;
  weeklyReviewFocuses?: Record<DateKey, WeeklyReviewFocusRecord>;
};

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
  const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key) || !deepEqual(objA[key], objB[key])) {
      return false;
    }
  }
  return true;
}

function extractPreferences(state: FoodLogState): SyncPreferencesPayload {
  return {
    timelineStartHour: state.timelineStartHour,
    timelineEndHour: state.timelineEndHour,
    showAllHours: state.showAllHours,
    onlineFoodDbEnabled: state.onlineFoodDbEnabled,
    usOnlineFoodDbEnabled: state.usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled: state.fatSecretOnlineFoodDbEnabled,
    nutriScoreSystem: state.nutriScoreSystem,
    showGlycemicIndex: state.showGlycemicIndex,
    healthPreferences: {
      enabledProfiles: [...state.healthPreferences.enabledProfiles],
      enabledAllergens: [...state.healthPreferences.enabledAllergens],
    },
    showAlcohol: state.showAlcohol,
    standardDrinkGrams: state.standardDrinkGrams,
    alcoholTrackingStartDate: state.alcoholTrackingStartDate,
    showBowelTracking: state.showBowelTracking,
    storeAiFoodPhotos: state.storeAiFoodPhotos,
    logFoodLocation: state.logFoodLocation,
    showMealMedals: state.showMealMedals,
    dashboardLayout: {
      order: [...state.dashboardLayout.order],
      hidden: [...state.dashboardLayout.hidden],
    },
    hiddenMealSignatures: [...state.hiddenMealSignatures],
    dayFlags: { ...state.dayFlags },
    ...(state.weeklyCheckIn ? { weeklyCheckIn: state.weeklyCheckIn } : {}),
    ...(state.lastDismissedReviewWeekKey ? { lastDismissedReviewWeekKey: state.lastDismissedReviewWeekKey } : {}),
    ...(state.weeklyReviewClaims && Object.keys(state.weeklyReviewClaims).length > 0
      ? { weeklyReviewClaims: { ...state.weeklyReviewClaims } }
      : {}),
    ...(state.weeklyReviewFocuses && Object.keys(state.weeklyReviewFocuses).length > 0
      ? { weeklyReviewFocuses: { ...state.weeklyReviewFocuses } }
      : {}),
  };
}

function toPayload(value: object): Record<string, unknown> {
  return { ...(value as Record<string, unknown>) };
}

function hasMealMedalData(medalState: FoodLogState["mealMedals"]): boolean {
  return (
    medalState.totalXp > 0 ||
    medalState.starterClaimed ||
    medalState.awards.length > 0 ||
    medalState.rolledSlotKeys.length > 0 ||
    medalState.fiberBonusDates.length > 0 ||
    Object.keys(medalState.activityBonusByDate).length > 0 ||
    medalState.alcoholQuarterlyClaims.length > 0 ||
    medalState.alcoholRunClaims.length > 0 ||
    medalState.legacyFounderSeal !== null
  );
}

function diffCollection<T extends { id: string }>(
  prevItems: readonly T[],
  nextItems: readonly T[],
  entityType: SyncEntityType,
  ownerId: string,
  nowIso: string,
  makeMutationId: () => string,
  out: SyncRecordEnvelope[],
  getDateKey?: (item: T) => DateKey,
): void {
  if (prevItems === nextItems) return;

  const prevMap = new Map<string, T>();
  for (const item of prevItems) {
    prevMap.set(item.id, item);
  }
  const nextMap = new Map<string, T>();
  for (const item of nextItems) {
    nextMap.set(item.id, item);
    const prevItem = prevMap.get(item.id);
    if (!prevItem || !deepEqual(prevItem, item)) {
      const dateKey = getDateKey?.(item);
      out.push({
        mutationId: makeMutationId(),
        ownerId,
        entityType,
        recordId: item.id,
        op: "upsert",
        updatedAt: nowIso,
        ...(dateKey ? { dateKey } : {}),
        payload: toPayload(item),
      });
    }
  }

  for (const prevItem of prevItems) {
    if (!nextMap.has(prevItem.id)) {
      const dateKey = getDateKey?.(prevItem);
      out.push({
        mutationId: makeMutationId(),
        ownerId,
        entityType,
        recordId: prevItem.id,
        op: "delete",
        updatedAt: nowIso,
        ...(dateKey ? { dateKey } : {}),
      });
    }
  }
}

export function diffFoodLogState(
  prev: FoodLogState,
  next: FoodLogState,
  ownerId: string,
  nowIso: string,
  makeMutationId: () => string,
): SyncRecordEnvelope[] {
  if (prev === next) return [];

  const records: SyncRecordEnvelope[] = [];

  diffCollection(prev.entries, next.entries, "food_entry", ownerId, nowIso, makeMutationId, records, (x) => x.date);
  diffCollection(
    prev.foodPhotos,
    next.foodPhotos,
    "food_photo",
    ownerId,
    nowIso,
    makeMutationId,
    records,
    (x) => x.date,
  );
  diffCollection(
    prev.bowelEntries,
    next.bowelEntries,
    "bowel_entry",
    ownerId,
    nowIso,
    makeMutationId,
    records,
    (x) => x.date,
  );
  diffCollection(
    prev.weightEntries,
    next.weightEntries,
    "weight_entry",
    ownerId,
    nowIso,
    makeMutationId,
    records,
    (x) => x.date,
  );
  diffCollection(
    prev.bodyFatEntries,
    next.bodyFatEntries,
    "body_fat_entry",
    ownerId,
    nowIso,
    makeMutationId,
    records,
    (x) => x.date,
  );
  diffCollection(
    prev.leanBodyMassEntries,
    next.leanBodyMassEntries,
    "lean_body_mass_entry",
    ownerId,
    nowIso,
    makeMutationId,
    records,
    (x) => x.date,
  );
  diffCollection(prev.savedMeals, next.savedMeals, "saved_meal", ownerId, nowIso, makeMutationId, records);
  diffCollection(prev.customFoods, next.customFoods, "custom_food", ownerId, nowIso, makeMutationId, records);
  diffCollection(prev.recipes, next.recipes, "recipe", ownerId, nowIso, makeMutationId, records);

  if (!deepEqual(prev.targets, next.targets)) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "daily_targets",
      recordId: SINGLETON_RECORD_ID,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(next.targets),
    });
  }

  if (!deepEqual(prev.goalPlan, next.goalPlan)) {
    if (next.goalPlan) {
      records.push({
        mutationId: makeMutationId(),
        ownerId,
        entityType: "goal_plan",
        recordId: SINGLETON_RECORD_ID,
        op: "upsert",
        updatedAt: nowIso,
        payload: toPayload(next.goalPlan),
      });
    } else if (prev.goalPlan) {
      records.push({
        mutationId: makeMutationId(),
        ownerId,
        entityType: "goal_plan",
        recordId: SINGLETON_RECORD_ID,
        op: "delete",
        updatedAt: nowIso,
      });
    }
  }

  const prevPrefs = extractPreferences(prev);
  const nextPrefs = extractPreferences(next);
  if (!deepEqual(prevPrefs, nextPrefs)) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "preferences",
      recordId: SINGLETON_RECORD_ID,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(nextPrefs),
    });
  }

  if (
    !deepEqual(prev.mealMedals, next.mealMedals) &&
    (hasMealMedalData(prev.mealMedals) || hasMealMedalData(next.mealMedals))
  ) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "meal_medal",
      recordId: MEAL_MEDAL_SYNC_RECORD_ID,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(next.mealMedals),
    });
  }

  return records;
}

export function snapshotAllSyncRecords(
  state: FoodLogState,
  ownerId: string,
  nowIso: string,
  makeMutationId: () => string,
): SyncRecordEnvelope[] {
  const records: SyncRecordEnvelope[] = [];

  for (const item of state.entries) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "food_entry",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.foodPhotos) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "food_photo",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.bowelEntries) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "bowel_entry",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.weightEntries) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "weight_entry",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.bodyFatEntries) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "body_fat_entry",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.leanBodyMassEntries) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "lean_body_mass_entry",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      dateKey: item.date,
      payload: toPayload(item),
    });
  }

  for (const item of state.savedMeals) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "saved_meal",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(item),
    });
  }

  for (const item of state.customFoods) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "custom_food",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(item),
    });
  }

  for (const item of state.recipes) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "recipe",
      recordId: item.id,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(item),
    });
  }

  records.push({
    mutationId: makeMutationId(),
    ownerId,
    entityType: "daily_targets",
    recordId: SINGLETON_RECORD_ID,
    op: "upsert",
    updatedAt: nowIso,
    payload: toPayload(state.targets),
  });

  if (state.goalPlan) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "goal_plan",
      recordId: SINGLETON_RECORD_ID,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(state.goalPlan),
    });
  }

  records.push({
    mutationId: makeMutationId(),
    ownerId,
    entityType: "preferences",
    recordId: SINGLETON_RECORD_ID,
    op: "upsert",
    updatedAt: nowIso,
    payload: toPayload(extractPreferences(state)),
  });

  if (hasMealMedalData(state.mealMedals)) {
    records.push({
      mutationId: makeMutationId(),
      ownerId,
      entityType: "meal_medal",
      recordId: MEAL_MEDAL_SYNC_RECORD_ID,
      op: "upsert",
      updatedAt: nowIso,
      payload: toPayload(state.mealMedals),
    });
  }

  return records;
}

export function hasSyncableUserData(state: FoodLogState): boolean {
  return (
    state.entries.length > 0 ||
    state.foodPhotos.length > 0 ||
    state.bowelEntries.length > 0 ||
    state.weightEntries.length > 0 ||
    state.bodyFatEntries.length > 0 ||
    state.leanBodyMassEntries.length > 0 ||
    state.savedMeals.length > 0 ||
    state.customFoods.length > 0 ||
    state.recipes.length > 0 ||
    state.goalPlan !== undefined ||
    hasMealMedalData(state.mealMedals)
  );
}
