import {
  BodyFatEntrySchema,
  BowelEntrySchema,
  compareBowelEntries,
  DailyTargetsSchema,
  DateKeySchema,
  DayLogFlagsMapSchema,
  FoodEntrySchema,
  FoodItemSchema,
  FoodPhotoSchema,
  GoalPlanSchema,
  HealthPreferencesSchema,
  isValidCalendarDateKey,
  LeanBodyMassEntrySchema,
  MealMedalSyncPayloadSchema,
  mergeMealMedalStates,
  normalizeDashboardLayout,
  NutriScoreSystemSchema,
  RecipeSchema,
  SavedMealSchema,
  StandardDrinkGramsSchema,
  WeeklyCheckInPreferencesSchema,
  WeeklyReviewClaimRecordSchema,
  WeeklyReviewFocusRecordSchema,
  WeightEntrySchema,
  type BodyFatEntry,
  type BowelEntry,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type FoodPhoto,
  type Hour,
  type LeanBodyMassEntry,
  type Recipe,
  type SavedMeal,
  type SyncServerRecord,
  type WeeklyCheckInPreferences,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import { stripPhotoId, type FoodLogState } from "../../store/foodLogEngine";

const PreferencesPayloadSchema = z.object({
  timelineStartHour: z.number().int().min(0).max(23).optional(),
  timelineEndHour: z.number().int().min(0).max(23).optional(),
  showAllHours: z.boolean().optional(),
  onlineFoodDbEnabled: z.boolean().optional(),
  usOnlineFoodDbEnabled: z.boolean().optional(),
  fatSecretOnlineFoodDbEnabled: z.boolean().optional(),
  nutriScoreSystem: z.unknown().optional(),
  showGlycemicIndex: z.boolean().optional(),
  healthPreferences: z.unknown().optional(),
  showAlcohol: z.boolean().optional(),
  standardDrinkGrams: z.unknown().optional(),
  alcoholTrackingStartDate: z.unknown().optional(),
  showBowelTracking: z.boolean().optional(),
  storeAiFoodPhotos: z.boolean().optional(),
  logFoodLocation: z.boolean().optional(),
  showMealMedals: z.boolean().optional(),
  dashboardLayout: z.unknown().optional(),
  hiddenMealSignatures: z.array(z.string()).optional(),
  dayFlags: DayLogFlagsMapSchema.optional(),
  weeklyCheckIn: WeeklyCheckInPreferencesSchema.optional(),
  lastDismissedReviewWeekKey: z.unknown().optional(),
  weeklyReviewClaims: z.unknown().optional(),
  weeklyReviewFocuses: z.unknown().optional(),
});

export function filterValidDateKeyRecord<T>(
  raw: unknown,
  schema: z.ZodType<T>,
  matchKey?: (key: DateKey, value: T) => boolean,
): Record<DateKey, T> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const valid: Record<DateKey, T> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    const parsedKey = DateKeySchema.safeParse(k);
    const parsedVal = schema.safeParse(v);
    if (parsedKey.success && parsedVal.success && (!matchKey || matchKey(parsedKey.data, parsedVal.data))) {
      valid[parsedKey.data] = parsedVal.data;
      count += 1;
    }
  }
  return count > 0 ? valid : undefined;
}

function mergeDateKeyRecordsByTimestamp<T>(
  existing: Readonly<Record<DateKey, T>> | undefined,
  incoming: Readonly<Record<DateKey, T>>,
  getTimestamp: (value: T) => string,
): Record<DateKey, T> {
  const merged: Record<DateKey, T> = existing ? { ...existing } : {};
  for (const [key, value] of Object.entries(incoming)) {
    const prev = merged[key];
    if (!prev || getTimestamp(value) >= getTimestamp(prev)) {
      merged[key] = value;
    }
  }
  return merged;
}

/**
 * Batches upserts/deletes for one collection in a `Map` built on first mutation, so a pull costs
 * O(existing + incoming) instead of copying the list per record. `Map` ordering matches list
 * semantics: updates stay in place, inserts append, and a re-insert after a delete goes last.
 */
class CollectionMerger<T extends { id: string }> {
  private byId: Map<string, T> | undefined;

  constructor(private readonly initial: T[]) {}

  get(id: string): T | undefined {
    if (this.byId) return this.byId.get(id);
    return this.initial.find((item) => item.id === id);
  }

  upsert(item: T): void {
    this.mutable().set(item.id, item);
  }

  delete(id: string): void {
    this.mutable().delete(id);
  }

  /** Returns the original array reference when the collection was never mutated. */
  toArray(): T[] {
    return this.byId ? Array.from(this.byId.values()) : this.initial;
  }

  /** Returns the original array reference when untouched, or a sorted copy when mutated. */
  toSortedArray(compare: (a: T, b: T) => number): T[] {
    return this.byId ? Array.from(this.byId.values()).sort(compare) : this.initial;
  }

  private mutable(): Map<string, T> {
    this.byId ??= new Map(this.initial.map((item) => [item.id, item]));
    return this.byId;
  }
}

/**
 * Pure reducer that applies server-pulled `SyncServerRecord[]` into local `FoodLogState`.
 * - Skips any `(entityType, recordId)` currently queued in `pendingKeys` so unsent local edits
 *   are never overwritten by older server state.
 * - Validates every upsert payload with its Zod schema before applying.
 * - Applies delete tombstones cleanly across all collections and `goal_plan`.
 */
export function applyServerSyncRecords(
  prev: FoodLogState,
  serverRecords: readonly SyncServerRecord[],
  pendingKeys: ReadonlySet<string> = new Set(),
): { state: FoodLogState; appliedCount: number } {
  if (serverRecords.length === 0) {
    return { state: prev, appliedCount: 0 };
  }

  const entries = new CollectionMerger<FoodEntry>(prev.entries);
  const foodPhotos = new CollectionMerger<FoodPhoto>(prev.foodPhotos);
  const deletedPhotoIds = new Set<string>();
  const deletedEntryPhotoIds = new Set<string>();
  const upsertedPhotoIds = new Set<string>();
  const bowelEntries = new CollectionMerger<BowelEntry>(prev.bowelEntries);
  const weightEntries = new CollectionMerger<WeightEntry>(prev.weightEntries);
  const bodyFatEntries = new CollectionMerger<BodyFatEntry>(prev.bodyFatEntries);
  const leanBodyMassEntries = new CollectionMerger<LeanBodyMassEntry>(prev.leanBodyMassEntries);
  const savedMeals = new CollectionMerger<SavedMeal>(prev.savedMeals);
  const customFoods = new CollectionMerger<FoodItem>(prev.customFoods);
  const recipes = new CollectionMerger<Recipe>(prev.recipes);
  let targets = prev.targets;
  let goalPlan = prev.goalPlan;
  let timelineStartHour = prev.timelineStartHour;
  let timelineEndHour = prev.timelineEndHour;
  let showAllHours = prev.showAllHours;
  let onlineFoodDbEnabled = prev.onlineFoodDbEnabled;
  let usOnlineFoodDbEnabled = prev.usOnlineFoodDbEnabled;
  let fatSecretOnlineFoodDbEnabled = prev.fatSecretOnlineFoodDbEnabled;
  let nutriScoreSystem = prev.nutriScoreSystem;
  let showGlycemicIndex = prev.showGlycemicIndex;
  let healthPreferences = prev.healthPreferences;
  let showAlcohol = prev.showAlcohol;
  let standardDrinkGrams = prev.standardDrinkGrams;
  let alcoholTrackingStartDate = prev.alcoholTrackingStartDate;
  let showBowelTracking = prev.showBowelTracking;
  let storeAiFoodPhotos = prev.storeAiFoodPhotos;
  let logFoodLocation = prev.logFoodLocation;
  let showMealMedals = prev.showMealMedals;
  let mealMedals = prev.mealMedals;
  let dashboardLayout = prev.dashboardLayout;
  let hiddenMealSignatures = prev.hiddenMealSignatures;
  let dayFlags = prev.dayFlags;
  let weeklyCheckIn: WeeklyCheckInPreferences | undefined = prev.weeklyCheckIn;
  let lastDismissedReviewWeekKey: DateKey | undefined = prev.lastDismissedReviewWeekKey;
  let weeklyReviewClaims: Record<DateKey, WeeklyReviewClaimRecord> | undefined = prev.weeklyReviewClaims;
  let weeklyReviewFocuses: Record<DateKey, WeeklyReviewFocusRecord> | undefined = prev.weeklyReviewFocuses;

  let appliedCount = 0;

  for (const rec of serverRecords) {
    const key = `${rec.entityType}:${rec.recordId}`;
    if (rec.entityType !== "meal_medal" && pendingKeys.has(key)) continue;

    switch (rec.entityType) {
      case "food_entry": {
        if (rec.op === "delete") {
          const existing = entries.get(rec.recordId);
          if (existing?.photoId) {
            deletedEntryPhotoIds.add(existing.photoId);
          }
          entries.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            entries.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "food_photo": {
        if (rec.op === "delete") {
          foodPhotos.delete(rec.recordId);
          deletedPhotoIds.add(rec.recordId);
          upsertedPhotoIds.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodPhotoSchema.safeParse(rec.payload);
          if (parsed.success) {
            foodPhotos.upsert(parsed.data);
            deletedPhotoIds.delete(parsed.data.id);
            upsertedPhotoIds.add(parsed.data.id);
            appliedCount += 1;
          }
        }
        break;
      }
      case "bowel_entry": {
        if (rec.op === "delete") {
          bowelEntries.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = BowelEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            bowelEntries.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "weight_entry": {
        if (rec.op === "delete") {
          weightEntries.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = WeightEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            weightEntries.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "body_fat_entry": {
        if (rec.op === "delete") {
          bodyFatEntries.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = BodyFatEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            bodyFatEntries.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "lean_body_mass_entry": {
        if (rec.op === "delete") {
          leanBodyMassEntries.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = LeanBodyMassEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            leanBodyMassEntries.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "saved_meal": {
        if (rec.op === "delete") {
          savedMeals.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = SavedMealSchema.safeParse(rec.payload);
          if (parsed.success) {
            savedMeals.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "custom_food": {
        if (rec.op === "delete") {
          customFoods.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodItemSchema.safeParse(rec.payload);
          if (parsed.success) {
            customFoods.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "recipe": {
        if (rec.op === "delete") {
          recipes.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = RecipeSchema.safeParse(rec.payload);
          if (parsed.success) {
            recipes.upsert(parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "daily_targets": {
        if (rec.op === "upsert" && rec.payload) {
          const parsed = DailyTargetsSchema.safeParse(rec.payload);
          if (parsed.success) {
            targets = parsed.data;
            appliedCount += 1;
          }
        }
        break;
      }
      case "goal_plan": {
        if (rec.op === "delete") {
          goalPlan = undefined;
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = GoalPlanSchema.safeParse(rec.payload);
          if (parsed.success) {
            goalPlan = parsed.data;
            appliedCount += 1;
          }
        }
        break;
      }
      case "preferences": {
        if (rec.op === "upsert" && rec.payload) {
          const parsed = PreferencesPayloadSchema.safeParse(rec.payload);
          if (parsed.success) {
            if (parsed.data.timelineStartHour !== undefined) {
              timelineStartHour = parsed.data.timelineStartHour as Hour;
            }
            if (parsed.data.timelineEndHour !== undefined) {
              timelineEndHour = parsed.data.timelineEndHour as Hour;
            }
            if (parsed.data.showAllHours !== undefined) {
              showAllHours = parsed.data.showAllHours;
            }
            if (parsed.data.onlineFoodDbEnabled !== undefined) {
              onlineFoodDbEnabled = parsed.data.onlineFoodDbEnabled;
            }
            if (parsed.data.usOnlineFoodDbEnabled !== undefined) {
              usOnlineFoodDbEnabled = parsed.data.usOnlineFoodDbEnabled;
            }
            if (parsed.data.fatSecretOnlineFoodDbEnabled !== undefined) {
              fatSecretOnlineFoodDbEnabled = parsed.data.fatSecretOnlineFoodDbEnabled;
            }
            if (parsed.data.nutriScoreSystem !== undefined) {
              const parsedSystem = NutriScoreSystemSchema.safeParse(parsed.data.nutriScoreSystem);
              if (parsedSystem.success) {
                nutriScoreSystem = parsedSystem.data;
              }
            }
            if (parsed.data.showGlycemicIndex !== undefined) {
              showGlycemicIndex = parsed.data.showGlycemicIndex;
            }
            if (parsed.data.healthPreferences !== undefined) {
              const parsedHealth = HealthPreferencesSchema.safeParse(parsed.data.healthPreferences);
              if (parsedHealth.success) {
                healthPreferences = parsedHealth.data;
              }
            }
            if (parsed.data.showAlcohol !== undefined) {
              showAlcohol = parsed.data.showAlcohol;
            }
            if (parsed.data.standardDrinkGrams !== undefined) {
              const parsedDrinkGrams = StandardDrinkGramsSchema.safeParse(parsed.data.standardDrinkGrams);
              if (parsedDrinkGrams.success) {
                standardDrinkGrams = parsedDrinkGrams.data;
              }
            }
            if (parsed.data.alcoholTrackingStartDate !== undefined) {
              if (parsed.data.alcoholTrackingStartDate === null) {
                alcoholTrackingStartDate = null;
              } else if (
                typeof parsed.data.alcoholTrackingStartDate === "string" &&
                isValidCalendarDateKey(parsed.data.alcoholTrackingStartDate)
              ) {
                alcoholTrackingStartDate = parsed.data.alcoholTrackingStartDate;
              }
            }
            if (parsed.data.showBowelTracking !== undefined) {
              showBowelTracking = parsed.data.showBowelTracking;
            }
            if (parsed.data.storeAiFoodPhotos !== undefined) {
              storeAiFoodPhotos = parsed.data.storeAiFoodPhotos;
            }
            if (parsed.data.logFoodLocation !== undefined) {
              logFoodLocation = parsed.data.logFoodLocation;
            }
            if (parsed.data.showMealMedals !== undefined) {
              showMealMedals = parsed.data.showMealMedals;
            }
            if (parsed.data.dashboardLayout !== undefined) {
              const rawLayout = parsed.data.dashboardLayout;
              if (rawLayout !== null && typeof rawLayout === "object" && !Array.isArray(rawLayout)) {
                const record = rawLayout as Record<string, unknown>;
                if (Array.isArray(record.order) || Array.isArray(record.hidden)) {
                  const normalized = normalizeDashboardLayout(rawLayout);
                  const sameOrder =
                    normalized.order.length === dashboardLayout.order.length &&
                    normalized.order.every((id, i) => id === dashboardLayout.order[i]);
                  const sameHidden =
                    normalized.hidden.length === dashboardLayout.hidden.length &&
                    normalized.hidden.every((id, i) => id === dashboardLayout.hidden[i]);
                  if (!sameOrder || !sameHidden) {
                    dashboardLayout = normalized;
                  }
                }
              }
            }
            if (parsed.data.hiddenMealSignatures !== undefined) {
              hiddenMealSignatures = parsed.data.hiddenMealSignatures;
            }
            if (parsed.data.dayFlags !== undefined) {
              dayFlags = parsed.data.dayFlags;
            }
            if (parsed.data.weeklyCheckIn !== undefined) {
              weeklyCheckIn = parsed.data.weeklyCheckIn;
            }
            if (parsed.data.lastDismissedReviewWeekKey !== undefined) {
              const parsedWeekKey = DateKeySchema.safeParse(parsed.data.lastDismissedReviewWeekKey);
              if (
                parsedWeekKey.success &&
                (!lastDismissedReviewWeekKey || parsedWeekKey.data > lastDismissedReviewWeekKey)
              ) {
                lastDismissedReviewWeekKey = parsedWeekKey.data;
              }
            }
            if (parsed.data.weeklyReviewClaims !== undefined) {
              const parsedClaims = filterValidDateKeyRecord(
                parsed.data.weeklyReviewClaims,
                WeeklyReviewClaimRecordSchema,
                (key, val) => val.weekKey === key,
              );
              if (parsedClaims) {
                weeklyReviewClaims = mergeDateKeyRecordsByTimestamp(
                  weeklyReviewClaims,
                  parsedClaims,
                  (val) => val.claimedAt,
                );
              }
            }
            if (parsed.data.weeklyReviewFocuses !== undefined) {
              const parsedFocuses = filterValidDateKeyRecord(
                parsed.data.weeklyReviewFocuses,
                WeeklyReviewFocusRecordSchema,
                (key, val) => val.weekKey === key,
              );
              if (parsedFocuses) {
                weeklyReviewFocuses = mergeDateKeyRecordsByTimestamp(
                  weeklyReviewFocuses,
                  parsedFocuses,
                  (val) => val.lockedAt,
                );
              }
            }
            appliedCount += 1;
          }
        }
        break;
      }
      case "meal_medal": {
        if (rec.op === "upsert" && rec.payload) {
          const parsed = MealMedalSyncPayloadSchema.safeParse(rec.payload);
          if (parsed.success) {
            mealMedals = mergeMealMedalStates(mealMedals, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
    }
  }

  if (appliedCount === 0) {
    return { state: prev, appliedCount: 0 };
  }

  let nextEntries = entries.toArray();
  if (deletedPhotoIds.size > 0 && nextEntries.some((e) => e.photoId !== undefined && deletedPhotoIds.has(e.photoId))) {
    nextEntries = nextEntries.map((entry) =>
      entry.photoId !== undefined && deletedPhotoIds.has(entry.photoId) ? stripPhotoId(entry) : entry,
    );
  }

  if (deletedEntryPhotoIds.size > 0) {
    const stillReferenced = new Set<string>();
    for (const entry of nextEntries) {
      if (entry.photoId && deletedEntryPhotoIds.has(entry.photoId)) {
        stillReferenced.add(entry.photoId);
      }
    }
    for (const photoId of deletedEntryPhotoIds) {
      if (!stillReferenced.has(photoId) && !upsertedPhotoIds.has(photoId)) {
        foodPhotos.delete(photoId);
      }
    }
  }

  const nextState: FoodLogState = {
    ...prev,
    entries: nextEntries,
    foodPhotos: foodPhotos.toArray(),
    bowelEntries: bowelEntries.toSortedArray(compareBowelEntries),
    weightEntries: weightEntries.toSortedArray((a, b) => a.date.localeCompare(b.date)),
    bodyFatEntries: bodyFatEntries.toSortedArray((a, b) => a.date.localeCompare(b.date)),
    leanBodyMassEntries: leanBodyMassEntries.toSortedArray((a, b) => a.date.localeCompare(b.date)),
    savedMeals: savedMeals.toArray(),
    customFoods: customFoods.toArray(),
    recipes: recipes.toArray(),
    targets,
    timelineStartHour,
    timelineEndHour,
    showAllHours,
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
    nutriScoreSystem,
    showGlycemicIndex,
    healthPreferences,
    showAlcohol,
    standardDrinkGrams,
    alcoholTrackingStartDate,
    showBowelTracking,
    storeAiFoodPhotos,
    logFoodLocation,
    showMealMedals,
    mealMedals,
    dashboardLayout,
    hiddenMealSignatures,
    dayFlags,
  };
  if (goalPlan) {
    nextState.goalPlan = goalPlan;
  } else {
    delete nextState.goalPlan;
  }
  if (weeklyCheckIn) {
    nextState.weeklyCheckIn = weeklyCheckIn;
  } else {
    delete nextState.weeklyCheckIn;
  }
  if (lastDismissedReviewWeekKey) {
    nextState.lastDismissedReviewWeekKey = lastDismissedReviewWeekKey;
  } else {
    delete nextState.lastDismissedReviewWeekKey;
  }
  if (weeklyReviewClaims) {
    nextState.weeklyReviewClaims = weeklyReviewClaims;
  } else {
    delete nextState.weeklyReviewClaims;
  }
  if (weeklyReviewFocuses) {
    nextState.weeklyReviewFocuses = weeklyReviewFocuses;
  } else {
    delete nextState.weeklyReviewFocuses;
  }

  return { state: nextState, appliedCount };
}
