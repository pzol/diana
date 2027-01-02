import {
  aggregateMealNutriScoreInput,
  ALLERGEN_IDS,
  appendHabitXpToAward,
  BAKERS_DEFAULT_OIL_PER_100G,
  BAKERS_DEFAULT_SALT_PER_100G,
  BAKERS_DEFAULT_SUGAR_PER_100G,
  BAKERS_DEFAULT_YEAST_PER_100G,
  compareBowelEntries,
  computeAlcoholFreeStreak,
  computeBakersDough,
  computeEntryNutrition,
  computeGoalPlan,
  computeMealGlycemicSummary,
  computeMealNutriScore,
  computeRecipeNutrition,
  computeTotalGrams,
  createInitialMealMedalState,
  DEFAULT_DAILY_TARGETS,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_HEALTH_PREFERENCES,
  DEFAULT_LOG_FOOD_LOCATION,
  DEFAULT_NUTRI_SCORE_SYSTEM,
  DEFAULT_SHOW_BOWEL_TRACKING,
  DEFAULT_SHOW_GLYCEMIC_INDEX,
  DEFAULT_STANDARD_DRINK_GRAMS,
  DEFAULT_STORE_AI_FOOD_PHOTOS,
  ensureLegacyFounderSeal,
  evaluateAlcoholStreakXp,
  evaluateDailyActivityXp,
  evaluateDailyFiberXp,
  evaluateMealMedalRoll,
  getSeasonKey,
  getTargetsForDate,
  HEALTH_PROFILE_IDS,
  HealthPreferencesSchema,
  inferUsualMealHours,
  isValidCalendarDateKey,
  isWholeMealEligible,
  moveDashboardCard as moveDashboardCardLayout,
  normalizeDashboardLayout,
  normalizeGlycemicIndex,
  normalizePolish,
  NutriScoreSystemSchema,
  parseDateKey,
  pickExtendedNutrients,
  pickFoodHealthMetadata,
  recipeToFoodItem,
  reorderDashboardCards as reorderDashboardCardsLayout,
  resolveGoalPlanMacroMode,
  resolveServing,
  roundKcal,
  roundMacro,
  scaleExtendedNutrients,
  setDashboardCardVisible as setDashboardCardVisibleLayout,
  shiftDateKey,
  StandardDrinkGramsSchema,
  sumMacros,
  toDateKey,
  type AllergenId,
  type BodyFatEntry,
  type BowelEntry,
  type BowelSymptom,
  type BowelUrgency,
  type BowelVolume,
  type BristolType,
  type DailyTargets,
  type DashboardCardId,
  type DashboardLayout,
  type DateKey,
  type DayLogFlag,
  type DietaryTag,
  type EntryStatus,
  type FoodEntry,
  type FoodEntryLocation,
  type FoodItem,
  type FoodPhoto,
  type GoalPlan,
  type HealthPreferences,
  type HealthProfileId,
  type Hour,
  type IngredientMetadataSource,
  type LeagueProgress,
  type LeanBodyMassEntry,
  type Macros,
  type MealMedalAward,
  type MealMedalState,
  type NovaGroup,
  type NutriScoreSystem,
  type ParsedMacroFactorRow,
  type RecentFood,
  type Recipe,
  type SavedMeal,
  type SavedMealItem,
  type SharedMealPayload,
  type ServingOption,
  type StandardDrinkGrams,
  type WeeklyCheckInPreferences,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeeklyReviewStampId,
  type WeightEntry,
  type XpBreakdownItem,
} from "@diana/contracts";
import { mergeBodyFatEntries, mergeLeanBodyMassEntries, roundBodyFatPct } from "../lib/bodyCompositionSync";
import { mergeWeightEntries, roundWeightKg, type WeightReplaceWindow } from "../lib/weightSync";

export type FoodLogState = {
  entries: FoodEntry[];
  foodPhotos: FoodPhoto[];
  recents: RecentFood[];
  customFoods: FoodItem[];
  savedMeals: SavedMeal[];
  recipes: Recipe[];
  hiddenMealSignatures: string[];
  dayFlags: Record<DateKey, DayLogFlag>;
  targets: DailyTargets;
  goalPlan?: GoalPlan;
  timelineStartHour: Hour;
  timelineEndHour: Hour;
  showAllHours: boolean;
  onlineFoodDbEnabled: boolean;
  usOnlineFoodDbEnabled: boolean;
  fatSecretOnlineFoodDbEnabled: boolean;
  nutriScoreSystem: NutriScoreSystem;
  showGlycemicIndex: boolean;
  healthPreferences: HealthPreferences;
  showAlcohol: boolean;
  standardDrinkGrams: StandardDrinkGrams;
  alcoholTrackingStartDate: DateKey | null;
  showBowelTracking: boolean;
  storeAiFoodPhotos: boolean;
  logFoodLocation: boolean;
  showMealMedals: boolean;
  mealMedals: MealMedalState;
  dashboardLayout: DashboardLayout;
  bowelEntries: BowelEntry[];
  weightEntries: WeightEntry[];
  bodyFatEntries: BodyFatEntry[];
  leanBodyMassEntries: LeanBodyMassEntry[];
  healthConnectEnabled: boolean;
  healthConnectLastSyncedAt?: string;
  liveActivityEnabled: boolean;
  weeklyCheckIn?: WeeklyCheckInPreferences;
  lastDismissedReviewWeekKey?: DateKey;
  weeklyReviewClaims?: Record<DateKey, WeeklyReviewClaimRecord>;
  weeklyReviewFocuses?: Record<DateKey, WeeklyReviewFocusRecord>;
  leaderboardOptIn?: boolean;
  leaderboardAlias?: string;
  leaderboardOwnerId?: string;
};

type EntriesSlice = Pick<FoodLogState, "entries">;

export const MAX_RECENTS = 100;

export function createInitialFoodLogState(): FoodLogState {
  return {
    entries: [],
    foodPhotos: [],
    recents: [],
    customFoods: [],
    savedMeals: [],
    recipes: [],
    hiddenMealSignatures: [],
    dayFlags: {},
    targets: { ...DEFAULT_DAILY_TARGETS },
    timelineStartHour: 6,
    timelineEndHour: 23,
    showAllHours: false,
    onlineFoodDbEnabled: true,
    usOnlineFoodDbEnabled: false,
    fatSecretOnlineFoodDbEnabled: false,
    nutriScoreSystem: DEFAULT_NUTRI_SCORE_SYSTEM,
    showGlycemicIndex: DEFAULT_SHOW_GLYCEMIC_INDEX,
    healthPreferences: {
      enabledProfiles: [...DEFAULT_HEALTH_PREFERENCES.enabledProfiles],
      enabledAllergens: [...DEFAULT_HEALTH_PREFERENCES.enabledAllergens],
    },
    showAlcohol: true,
    standardDrinkGrams: DEFAULT_STANDARD_DRINK_GRAMS,
    alcoholTrackingStartDate: null,
    showBowelTracking: DEFAULT_SHOW_BOWEL_TRACKING,
    storeAiFoodPhotos: DEFAULT_STORE_AI_FOOD_PHOTOS,
    logFoodLocation: DEFAULT_LOG_FOOD_LOCATION,
    showMealMedals: true,
    mealMedals: createInitialMealMedalState(),
    dashboardLayout: normalizeDashboardLayout(DEFAULT_DASHBOARD_LAYOUT),
    bowelEntries: [],
    weightEntries: [],
    bodyFatEntries: [],
    leanBodyMassEntries: [],
    healthConnectEnabled: false,
    liveActivityEnabled: false,
  };
}

let seq = 0;
export function generateId(prefix = "entry"): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function stripExtendedNutrients(entry: FoodEntry): FoodEntry {
  const { fiber: _f, sugars: _s, saturatedFat: _sf, salt: _sa, alcohol: _al, ...rest } = entry;
  void _f;
  void _s;
  void _sf;
  void _sa;
  void _al;
  return rest;
}

function upsertRecent(
  recents: readonly RecentFood[],
  food: FoodItem,
  servingId: string,
  amount: number,
  nowIso: string,
): RecentFood[] {
  const existing = recents.find((r) => r.food.id === food.id);
  const keepExistingDetails = existing ? existing.lastUsedAt.localeCompare(nowIso) > 0 : false;
  const nextItem: RecentFood =
    keepExistingDetails && existing
      ? {
          ...existing,
          useCount: existing.useCount + 1,
        }
      : {
          food,
          lastServingId: servingId,
          lastAmount: amount,
          lastUsedAt: nowIso,
          useCount: (existing?.useCount ?? 0) + 1,
        };
  const rest = recents.filter((r) => r.food.id !== food.id);
  return [nextItem, ...rest].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt)).slice(0, MAX_RECENTS);
}

type RecentTouch = { food: FoodItem; servingId: string; amount: number; nowIso: string };

/**
 * Applies many recents upserts at once: one Map pass plus a single sort/slice, instead of
 * `upsertRecent`'s find/filter/sort per touch. Ordering matches sequential `upsertRecent` calls:
 * newest `lastUsedAt` first; on ties the most recently touched item wins, and untouched items keep
 * their prior relative order. The only divergence is that a food touched again after it would have
 * been pushed past `MAX_RECENTS` mid-batch keeps accumulating `useCount` instead of restarting at 1.
 */
function upsertRecentsBatch(recents: readonly RecentFood[], touches: readonly RecentTouch[]): RecentFood[] {
  if (touches.length === 0) return [...recents];
  const firstExisting = new Map<string, RecentFood>();
  for (const r of recents) {
    if (!firstExisting.has(r.food.id)) firstExisting.set(r.food.id, r);
  }
  const touched = new Map<string, { item: RecentFood; seq: number }>();
  touches.forEach((t, seq) => {
    const existing = touched.get(t.food.id)?.item ?? firstExisting.get(t.food.id);
    const keepExistingDetails = existing ? existing.lastUsedAt.localeCompare(t.nowIso) > 0 : false;
    const item: RecentFood =
      keepExistingDetails && existing
        ? { ...existing, useCount: existing.useCount + 1 }
        : {
            food: t.food,
            lastServingId: t.servingId,
            lastAmount: t.amount,
            lastUsedAt: t.nowIso,
            useCount: (existing?.useCount ?? 0) + 1,
          };
    touched.set(t.food.id, { item, seq });
  });
  const ranked = Array.from(touched.values());
  recents.forEach((r, idx) => {
    if (!touched.has(r.food.id)) ranked.push({ item: r, seq: -1 - idx });
  });
  ranked.sort((a, b) => b.item.lastUsedAt.localeCompare(a.item.lastUsedAt) || b.seq - a.seq);
  return ranked.slice(0, MAX_RECENTS).map((r) => r.item);
}

export function logFoodItem(
  state: FoodLogState,
  input: {
    food: FoodItem;
    date: DateKey;
    hour: Hour;
    servingId?: string;
    amount?: number;
    id?: string;
    nowIso?: string;
    photoId?: string;
    location?: FoodEntryLocation;
  },
): { state: FoodLogState; entry: FoodEntry } {
  const serving = resolveServing(input.food, input.servingId);
  const amount = Math.max(0.1, input.amount ?? input.food.defaultAmount);
  const totalGrams = Math.max(0.1, computeTotalGrams(serving.grams, amount));
  const macros = computeEntryNutrition(input.food.per100g, totalGrams);
  const glycemicIndex = normalizeGlycemicIndex(input.food.glycemicIndex);
  const nowIso = input.nowIso ?? new Date().toISOString();

  const entry: FoodEntry = {
    id: input.id ?? generateId("entry"),
    date: input.date,
    hour: input.hour,
    foodId: input.food.id,
    name: input.food.name,
    ...(input.food.brand ? { brand: input.food.brand } : {}),
    source: input.food.source,
    ...(input.food.aiRecognized ? { aiRecognized: true } : {}),
    ...(input.photoId ? { photoId: input.photoId } : {}),
    ...(input.location ? { location: input.location } : {}),
    servingId: serving.id,
    servingLabel: serving.label,
    servingGrams: serving.grams,
    amount,
    totalGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
    ...pickExtendedNutrients(macros),
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    ...pickFoodHealthMetadata(input.food),
    loggedAt: nowIso,
  };

  return {
    entry,
    state: {
      ...state,
      entries: [...state.entries, entry],
      recents: upsertRecent(state.recents, input.food, serving.id, amount, nowIso),
    },
  };
}

export function logQuickAdd(
  state: FoodLogState,
  input: {
    date: DateKey;
    hour: Hour;
    kcal: number;
    protein?: number;
    fat?: number;
    carbs?: number;
    fiber?: number;
    sugars?: number;
    saturatedFat?: number;
    salt?: number;
    glycemicIndex?: number;
    alcohol?: number;
    name?: string;
    id?: string;
    nowIso?: string;
    photoId?: string;
  },
): { state: FoodLogState; entry: FoodEntry } {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const kcal = roundKcal(input.kcal);
  const protein = roundMacro(input.protein ?? 0);
  const fat = roundMacro(input.fat ?? 0);
  const carbs = roundMacro(input.carbs ?? 0);
  const extended = scaleExtendedNutrients(input, 1);
  const glycemicIndex = normalizeGlycemicIndex(input.glycemicIndex);
  const cleanName = input.name?.trim() || `Quick Add (${kcal} kcal)`;
  const foodId = `quick-${cleanName.toLowerCase().replace(/[^a-z0-9ąęćłńóśźż]+/gi, "-")}-${kcal}`;

  const syntheticFood: FoodItem = {
    id: foodId,
    name: cleanName,
    source: "quick-add",
    per100g: { kcal, protein, fat, carbs, ...extended },
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    servings: [{ id: "porcja", label: "porcja", grams: 100 }],
    defaultServingId: "porcja",
    defaultAmount: 1,
  };

  const entry: FoodEntry = {
    id: input.id ?? generateId("quick"),
    date: input.date,
    hour: input.hour,
    foodId,
    name: cleanName,
    source: "quick-add",
    servingId: "porcja",
    servingLabel: "porcja",
    servingGrams: 100,
    amount: 1,
    totalGrams: 100,
    kcal,
    protein,
    fat,
    carbs,
    ...extended,
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    ...(input.photoId ? { photoId: input.photoId } : {}),
    loggedAt: nowIso,
  };

  return {
    entry,
    state: {
      ...state,
      entries: [...state.entries, entry],
      recents: upsertRecent(state.recents, syntheticFood, "porcja", 1, nowIso),
    },
  };
}

export type StagedMealItem =
  | {
      kind: "food";
      key: string;
      food: FoodItem;
      servingId: string;
      amount: number;
      photoId?: string;
      location?: FoodEntryLocation;
      skipLocationCapture?: boolean;
      forceLocationCapture?: boolean;
    }
  | {
      kind: "quick";
      key: string;
      kcal: number;
      protein: number;
      fat: number;
      carbs: number;
      fiber?: number;
      sugars?: number;
      saturatedFat?: number;
      salt?: number;
      glycemicIndex?: number;
      alcohol?: number;
      name?: string;
      photoId?: string;
    };

export function logMealBatch(
  state: FoodLogState,
  input: {
    date: DateKey;
    hour: Hour;
    items: readonly StagedMealItem[];
    mealLabel?: string;
    mealId?: string;
    nowIso?: string;
    photoId?: string;
    photos?: readonly FoodPhoto[];
  },
): { state: FoodLogState; entries: FoodEntry[] } {
  if (input.items.length === 0) return { state, entries: [] };
  const mealId = input.mealId ?? generateId("meal");
  const mealLabel = input.mealLabel?.trim() || undefined;
  const baseMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();

  // Build every entry against an empty scratch state (so logFoodItem/logQuickAdd stay the single
  // source of entry shape), then append to `entries` and fold recents exactly once.
  const scratch: FoodLogState = { ...state, entries: [], recents: [] };
  const created: FoodEntry[] = [];
  const touches: RecentTouch[] = [];

  input.items.forEach((item, index) => {
    const nowIso = new Date(baseMs + index).toISOString();
    const photoId = item.photoId ?? input.photoId;
    let entry: FoodEntry;
    if (item.kind === "food") {
      entry = logFoodItem(scratch, {
        food: item.food,
        date: input.date,
        hour: input.hour,
        servingId: item.servingId,
        amount: item.amount,
        nowIso,
        ...(photoId ? { photoId } : {}),
        ...(item.location ? { location: item.location } : {}),
      }).entry;
      touches.push({ food: item.food, servingId: entry.servingId, amount: entry.amount, nowIso });
    } else {
      const res = logQuickAdd(scratch, {
        date: input.date,
        hour: input.hour,
        kcal: item.kcal,
        protein: item.protein,
        fat: item.fat,
        carbs: item.carbs,
        ...pickExtendedNutrients(item),
        ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
        name: item.name,
        nowIso,
        ...(photoId ? { photoId } : {}),
      });
      entry = res.entry;
      const syntheticFood = res.state.recents[0]?.food;
      if (syntheticFood) touches.push({ food: syntheticFood, servingId: "porcja", amount: 1, nowIso });
    }
    created.push({ ...entry, mealId, ...(mealLabel ? { mealLabel } : {}) });
  });

  const nextFoodPhotos =
    input.photos && input.photos.length > 0 ? upsertFoodPhotos(state.foodPhotos, input.photos) : state.foodPhotos;

  return {
    state: {
      ...state,
      entries: [...state.entries, ...created],
      ...(nextFoodPhotos !== state.foodPhotos ? { foodPhotos: nextFoodPhotos } : {}),
      recents: upsertRecentsBatch(state.recents, touches),
    },
    entries: created,
  };
}

function applyFiberPatch(entry: FoodEntry, fiberPatch: number | null | undefined): FoodEntry {
  if (fiberPatch === undefined) return entry;
  if (fiberPatch === null) {
    const { fiber: _f, ...rest } = entry;
    void _f;
    return rest;
  }
  const safeFiber = Number.isFinite(fiberPatch) ? roundMacro(Math.max(0, fiberPatch)) : 0;
  return { ...entry, fiber: safeFiber };
}

function applyGlycemicIndexPatch(entry: FoodEntry, giPatch: number | null | undefined): FoodEntry {
  if (giPatch === undefined) return entry;
  if (giPatch === null) {
    const { glycemicIndex: _gi, ...rest } = entry;
    void _gi;
    return rest;
  }
  if (!Number.isFinite(giPatch)) return entry;
  const safeGi = Math.max(0, Math.min(100, Math.round(giPatch)));
  return { ...entry, glycemicIndex: safeGi };
}

function applyAlcoholPatch(entry: FoodEntry, alcoholPatch: number | null | undefined): FoodEntry {
  if (alcoholPatch === undefined) return entry;
  if (alcoholPatch === null) {
    const { alcohol: _al, ...rest } = entry;
    void _al;
    return rest;
  }
  const safeAlcohol = Number.isFinite(alcoholPatch) ? roundMacro(Math.max(0, alcoholPatch)) : 0;
  return { ...entry, alcohol: safeAlcohol };
}

export type EntryUpdatePatch = {
  date?: DateKey;
  hour?: Hour;
  servingId?: string;
  servingLabel?: string;
  servingGrams?: number;
  amount?: number;
  food?: FoodItem;
  name?: string;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  fiber?: number | null;
  glycemicIndex?: number | null;
  alcohol?: number | null;
};

export function updateEntry(state: FoodLogState, entryId: string, patch: EntryUpdatePatch): FoodLogState {
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (entry.id !== entryId) return entry;
      const nextDate = patch.date ?? entry.date;
      const nextHour = patch.hour ?? entry.hour;
      const nextName = patch.name?.trim() || entry.name;
      const baseEntry = nextDate !== entry.date ? stripPlanLink(entry) : entry;

      if (patch.food && (patch.amount !== undefined || patch.servingId !== undefined)) {
        const serving = resolveServing(patch.food, patch.servingId ?? entry.servingId);
        const amount = Math.max(0.1, patch.amount ?? entry.amount);
        const totalGrams = Math.max(0.1, computeTotalGrams(serving.grams, amount));
        const macros = computeEntryNutrition(patch.food.per100g, totalGrams);
        const inheritedGi =
          entry.glycemicIndex !== undefined ? entry.glycemicIndex : normalizeGlycemicIndex(patch.food.glycemicIndex);
        return applyGlycemicIndexPatch(
          applyAlcoholPatch(
            applyFiberPatch(
              {
                ...stripExtendedNutrients(baseEntry),
                date: nextDate,
                hour: nextHour,
                name: nextName,
                servingId: serving.id,
                servingLabel: serving.label,
                servingGrams: serving.grams,
                amount,
                totalGrams,
                kcal: patch.kcal !== undefined ? roundKcal(patch.kcal) : macros.kcal,
                protein: patch.protein !== undefined ? roundMacro(patch.protein) : macros.protein,
                fat: patch.fat !== undefined ? roundMacro(patch.fat) : macros.fat,
                carbs: patch.carbs !== undefined ? roundMacro(patch.carbs) : macros.carbs,
                ...pickExtendedNutrients(macros),
                ...(inheritedGi !== undefined ? { glycemicIndex: inheritedGi } : {}),
                ...(entry.ingredientMetadataSource === undefined
                  ? {
                      novaGroup: undefined,
                      allergens: undefined,
                      traces: undefined,
                      dietaryTags: undefined,
                      ingredientMetadataSource: undefined,
                      ...pickFoodHealthMetadata(patch.food),
                    }
                  : {}),
              },
              patch.fiber,
            ),
            patch.alcohol,
          ),
          patch.glycemicIndex,
        );
      }

      const nextServingId = patch.servingId ?? entry.servingId;
      const nextServingLabel = patch.servingLabel ?? entry.servingLabel;
      const nextServingGrams = patch.servingGrams ?? entry.servingGrams;
      const nextAmount = patch.amount !== undefined ? Math.max(0.1, patch.amount) : entry.amount;
      const hasPortionChange = patch.amount !== undefined || patch.servingGrams !== undefined;
      const nextTotalGrams = hasPortionChange
        ? Math.max(0.1, computeTotalGrams(nextServingGrams, nextAmount))
        : entry.totalGrams;

      if (hasPortionChange && entry.totalGrams > 0) {
        const ratio = nextTotalGrams / entry.totalGrams;
        return applyGlycemicIndexPatch(
          applyAlcoholPatch(
            applyFiberPatch(
              {
                ...stripExtendedNutrients(baseEntry),
                date: nextDate,
                hour: nextHour,
                name: nextName,
                servingId: nextServingId,
                servingLabel: nextServingLabel,
                servingGrams: nextServingGrams,
                amount: nextAmount,
                totalGrams: nextTotalGrams,
                kcal: patch.kcal !== undefined ? roundKcal(patch.kcal) : roundKcal(entry.kcal * ratio),
                protein: patch.protein !== undefined ? roundMacro(patch.protein) : roundMacro(entry.protein * ratio),
                fat: patch.fat !== undefined ? roundMacro(patch.fat) : roundMacro(entry.fat * ratio),
                carbs: patch.carbs !== undefined ? roundMacro(patch.carbs) : roundMacro(entry.carbs * ratio),
                ...scaleExtendedNutrients(entry, ratio),
              },
              patch.fiber,
            ),
            patch.alcohol,
          ),
          patch.glycemicIndex,
        );
      }

      return applyGlycemicIndexPatch(
        applyAlcoholPatch(
          applyFiberPatch(
            {
              ...baseEntry,
              date: nextDate,
              hour: nextHour,
              name: nextName,
              servingId: nextServingId,
              servingLabel: nextServingLabel,
              servingGrams: nextServingGrams,
              amount: nextAmount,
              totalGrams: nextTotalGrams,
              kcal: patch.kcal !== undefined ? roundKcal(patch.kcal) : entry.kcal,
              protein: patch.protein !== undefined ? roundMacro(patch.protein) : entry.protein,
              fat: patch.fat !== undefined ? roundMacro(patch.fat) : entry.fat,
              carbs: patch.carbs !== undefined ? roundMacro(patch.carbs) : entry.carbs,
            },
            patch.fiber,
          ),
          patch.alcohol,
        ),
        patch.glycemicIndex,
      );
    }),
  };
}

export function stripPhotoId<T extends { photoId?: string }>(item: T): T {
  if (item.photoId === undefined) return item;
  const { photoId: _photoId, ...rest } = item;
  void _photoId;
  return rest as T;
}

export function stripLocation<T extends { location?: FoodEntryLocation }>(item: T): T {
  if (item.location === undefined) return item;
  const { location: _location, ...rest } = item;
  void _location;
  return rest as T;
}

export function stripPlanLink<T extends { planWeekKey?: DateKey; planSlotId?: string }>(item: T): T {
  if (item.planWeekKey === undefined && item.planSlotId === undefined) return item;
  const { planWeekKey: _planWeekKey, planSlotId: _planSlotId, ...rest } = item;
  void _planWeekKey;
  void _planSlotId;
  return rest as T;
}

function upsertFoodPhotos(existing: FoodPhoto[], incoming: readonly FoodPhoto[]): FoodPhoto[] {
  if (incoming.length === 0) return existing;
  const next = [...existing];
  const indexById = new Map<string, number>();
  for (let i = 0; i < next.length; i += 1) {
    indexById.set(next[i]!.id, i);
  }
  for (const photo of incoming) {
    const idx = indexById.get(photo.id);
    if (idx !== undefined) {
      next[idx] = photo;
    } else {
      indexById.set(photo.id, next.length);
      next.push(photo);
    }
  }
  return next;
}

export function findOrphanFoodPhotoIds(
  remainingEntries: readonly FoodEntry[],
  candidatePhotoIds: ReadonlySet<string>,
): Set<string> {
  const orphans = new Set<string>();
  if (candidatePhotoIds.size === 0) return orphans;
  const stillReferenced = new Set<string>();
  for (const entry of remainingEntries) {
    if (entry.photoId && candidatePhotoIds.has(entry.photoId)) {
      stillReferenced.add(entry.photoId);
    }
  }
  for (const id of candidatePhotoIds) {
    if (!stillReferenced.has(id)) orphans.add(id);
  }
  return orphans;
}

function pruneOrphanFoodPhotos(
  foodPhotos: FoodPhoto[],
  remainingEntries: readonly FoodEntry[],
  candidatePhotoIds: ReadonlySet<string>,
): FoodPhoto[] {
  if (candidatePhotoIds.size === 0 || foodPhotos.length === 0) return foodPhotos;
  const orphans = findOrphanFoodPhotoIds(remainingEntries, candidatePhotoIds);
  if (orphans.size === 0) return foodPhotos;
  if (!foodPhotos.some((p) => orphans.has(p.id))) return foodPhotos;
  return foodPhotos.filter((p) => !orphans.has(p.id));
}

export function deleteEntries(state: FoodLogState, entryIds: readonly string[]): FoodLogState {
  if (entryIds.length === 0) return state;
  const toDelete = new Set(entryIds);
  const removedPhotoIds = new Set<string>();
  const remainingEntries: FoodEntry[] = [];
  let removedAny = false;
  for (const entry of state.entries) {
    if (toDelete.has(entry.id)) {
      removedAny = true;
      if (entry.photoId) removedPhotoIds.add(entry.photoId);
    } else {
      remainingEntries.push(entry);
    }
  }
  if (!removedAny) return state;
  const nextFoodPhotos = pruneOrphanFoodPhotos(state.foodPhotos, remainingEntries, removedPhotoIds);
  return {
    ...state,
    entries: remainingEntries,
    ...(nextFoodPhotos !== state.foodPhotos ? { foodPhotos: nextFoodPhotos } : {}),
  };
}

export function addFoodPhoto(state: FoodLogState, photo: FoodPhoto): FoodLogState {
  const existingIndex = state.foodPhotos.findIndex((p) => p.id === photo.id);
  if (existingIndex !== -1) {
    const nextPhotos = [...state.foodPhotos];
    nextPhotos[existingIndex] = photo;
    return { ...state, foodPhotos: nextPhotos };
  }
  return {
    ...state,
    foodPhotos: [...state.foodPhotos, photo],
  };
}

export function removeFoodPhoto(state: FoodLogState, photoId: string): FoodLogState {
  const hasPhoto = state.foodPhotos.some((p) => p.id === photoId);
  const hasRef = state.entries.some((e) => e.photoId === photoId);
  if (!hasPhoto && !hasRef) return state;
  return {
    ...state,
    ...(hasPhoto ? { foodPhotos: state.foodPhotos.filter((p) => p.id !== photoId) } : {}),
    ...(hasRef
      ? {
          entries: state.entries.map((entry) => (entry.photoId === photoId ? stripPhotoId(entry) : entry)),
        }
      : {}),
  };
}

export function deleteAllFoodPhotos(state: FoodLogState): FoodLogState {
  const hasPhotos = state.foodPhotos.length > 0;
  const hasRefs = state.entries.some((e) => e.photoId !== undefined);
  if (!hasPhotos && !hasRefs) return state;
  return {
    ...state,
    ...(hasPhotos ? { foodPhotos: [] } : {}),
    ...(hasRefs ? { entries: state.entries.map(stripPhotoId) } : {}),
  };
}

export function setStoreAiFoodPhotos(state: FoodLogState, enabled: boolean): FoodLogState {
  if (state.storeAiFoodPhotos === enabled) return state;
  return {
    ...state,
    storeAiFoodPhotos: enabled,
  };
}

export function setLogFoodLocation(state: FoodLogState, enabled: boolean): FoodLogState {
  if (state.logFoodLocation === enabled) return state;
  return {
    ...state,
    logFoodLocation: enabled,
  };
}

export function setEntriesLocation(
  state: FoodLogState,
  entryIds: readonly string[],
  location: FoodEntryLocation | undefined,
): FoodLogState {
  if (entryIds.length === 0) return state;
  const idSet = new Set(entryIds);
  let changed = false;
  const nextEntries = state.entries.map((entry) => {
    if (!idSet.has(entry.id)) return entry;
    if (location === undefined) {
      if (entry.location === undefined) return entry;
      changed = true;
      return stripLocation(entry);
    }
    changed = true;
    return { ...entry, location };
  });
  if (!changed) return state;
  return {
    ...state,
    entries: nextEntries,
  };
}

export function restoreEntries(
  state: FoodLogState,
  entries: readonly FoodEntry[],
  photos?: readonly FoodPhoto[],
): FoodLogState {
  const existingEntryIds = new Set(state.entries.map((e) => e.id));
  const missingEntries = entries.filter((e) => !existingEntryIds.has(e.id));

  let missingPhotos: FoodPhoto[] = [];
  if (photos && photos.length > 0) {
    const existingPhotoIds = new Set(state.foodPhotos.map((p) => p.id));
    missingPhotos = photos.filter((p) => !existingPhotoIds.has(p.id));
  }

  if (missingEntries.length === 0 && missingPhotos.length === 0) return state;
  return {
    ...state,
    ...(missingEntries.length > 0 ? { entries: [...state.entries, ...missingEntries] } : {}),
    ...(missingPhotos.length > 0 ? { foodPhotos: [...state.foodPhotos, ...missingPhotos] } : {}),
  };
}

function entryToSyntheticFoodItem(entry: FoodEntry): FoodItem {
  const safeTotalGrams = Math.max(0.1, entry.totalGrams);
  const factorTo100g = 100 / safeTotalGrams;
  const extended = scaleExtendedNutrients(entry, factorTo100g);
  const servings: ServingOption[] =
    entry.servingId === "g"
      ? [{ id: "g", label: "g", grams: 1 }]
      : [
          { id: entry.servingId, label: entry.servingLabel, grams: entry.servingGrams },
          { id: "g", label: "g", grams: 1 },
        ];

  return {
    id: entry.foodId,
    name: entry.name,
    ...(entry.brand ? { brand: entry.brand } : {}),
    source: entry.source,
    per100g: {
      kcal: roundKcal(entry.kcal * factorTo100g),
      protein: roundMacro(entry.protein * factorTo100g),
      fat: roundMacro(entry.fat * factorTo100g),
      carbs: roundMacro(entry.carbs * factorTo100g),
      ...extended,
    },
    ...(entry.glycemicIndex !== undefined ? { glycemicIndex: entry.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(entry),
    servings,
    defaultServingId: entry.servingId,
    defaultAmount: entry.amount,
  };
}

export function addCopiedEntries(state: FoodLogState, entries: readonly FoodEntry[]): FoodLogState {
  if (entries.length === 0) return state;
  const existingEntryIds = new Set(state.entries.map((e) => e.id));
  const missingEntries = entries.filter((e) => !existingEntryIds.has(e.id));
  if (missingEntries.length === 0) return state;

  const knownFoodById = new Map<string, FoodItem>();
  for (const recent of state.recents) {
    if (!knownFoodById.has(recent.food.id)) knownFoodById.set(recent.food.id, recent.food);
  }
  for (const custom of state.customFoods) {
    if (!knownFoodById.has(custom.id)) knownFoodById.set(custom.id, custom);
  }

  const touches: RecentTouch[] = missingEntries.map((entry) => ({
    food: knownFoodById.get(entry.foodId) ?? entryToSyntheticFoodItem(entry),
    servingId: entry.servingId,
    amount: entry.amount,
    nowIso: entry.loggedAt,
  }));

  return {
    ...state,
    entries: [...state.entries, ...missingEntries],
    recents: upsertRecentsBatch(state.recents, touches),
  };
}

export function moveEntries(
  state: FoodLogState,
  entryIds: readonly string[],
  targetDate: DateKey,
  targetHour: Hour | "keep",
): FoodLogState {
  if (entryIds.length === 0) return state;
  const toMove = new Set(entryIds);
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (!toMove.has(entry.id)) return entry;
      const base = entry.date !== targetDate ? stripPlanLink(entry) : entry;
      return {
        ...base,
        date: targetDate,
        hour: targetHour === "keep" ? entry.hour : targetHour,
      };
    }),
  };
}

export function scaleMealEntries(state: FoodLogState, entryIds: readonly string[], multiplier: number): FoodLogState {
  if (!Number.isFinite(multiplier) || multiplier <= 0 || Math.abs(multiplier - 1) < 1e-6 || entryIds.length === 0) {
    return state;
  }
  const toScale = new Set(entryIds);
  let changed = false;
  const nextEntries = state.entries.map((entry) => {
    if (!toScale.has(entry.id)) return entry;
    changed = true;
    const nextAmount = Math.max(0.01, Math.round(entry.amount * multiplier * 100) / 100);
    const nextTotalGrams =
      entry.servingGrams > 0
        ? Math.max(0.1, computeTotalGrams(entry.servingGrams, nextAmount))
        : Math.max(0.1, roundMacro(entry.totalGrams * multiplier));
    const effectiveRatio = entry.totalGrams > 0 ? nextTotalGrams / entry.totalGrams : multiplier;
    return {
      ...stripExtendedNutrients(entry),
      amount: nextAmount,
      totalGrams: nextTotalGrams,
      kcal: roundKcal(entry.kcal * effectiveRatio),
      protein: roundMacro(entry.protein * effectiveRatio),
      fat: roundMacro(entry.fat * effectiveRatio),
      carbs: roundMacro(entry.carbs * effectiveRatio),
      ...scaleExtendedNutrients(entry, effectiveRatio),
    };
  });
  if (!changed) return state;
  return {
    ...state,
    entries: nextEntries,
  };
}

export type CopyOptions = {
  idFactory?: () => string;
  nowIso?: string;
  todayKey?: DateKey;
  currentHour?: number;
};

function isFutureTarget(targetDate: DateKey, targetHour: Hour, todayKey: DateKey, currentHour: number): boolean {
  if (targetDate > todayKey) return true;
  if (targetDate === todayKey && targetHour > currentHour) return true;
  return false;
}

export function copyEntriesWithIds(
  state: FoodLogState,
  entryIds: readonly string[],
  targetDate: DateKey,
  targetHour: Hour | "keep",
  options?: CopyOptions,
): { state: FoodLogState; createdIds: string[] } {
  if (entryIds.length === 0) return { state, createdIds: [] };
  const toCopy = new Set(entryIds);
  const now = new Date();
  const nowIso = options?.nowIso ?? now.toISOString();
  const todayKey = options?.todayKey ?? toDateKey(now);
  const currentHour = options?.currentHour ?? now.getHours();
  const makeId = options?.idFactory ?? (() => generateId("copy"));

  const remappedMealIds = new Map<string, string>();
  const clones: FoodEntry[] = [];
  for (const entry of state.entries) {
    if (!toCopy.has(entry.id)) continue;
    const resolvedHour = targetHour === "keep" ? entry.hour : targetHour;
    const future = isFutureTarget(targetDate, resolvedHour, todayKey, currentHour);
    let nextMealId: string | undefined;
    if (entry.mealId) {
      nextMealId = remappedMealIds.get(entry.mealId);
      if (!nextMealId) {
        nextMealId = generateId("meal");
        remappedMealIds.set(entry.mealId, nextMealId);
      }
    }
    clones.push({
      ...stripLocation(stripPlanLink(stripPhotoId(entry))),
      id: makeId(),
      ...(nextMealId ? { mealId: nextMealId } : {}),
      date: targetDate,
      hour: resolvedHour,
      status: future ? "planned" : (entry.status ?? "eaten"),
      loggedAt: nowIso,
    });
  }
  if (clones.length === 0) return { state, createdIds: [] };

  return {
    state: {
      ...state,
      entries: [...state.entries, ...clones],
    },
    createdIds: clones.map((c) => c.id),
  };
}

export function copyEntries(
  state: FoodLogState,
  entryIds: readonly string[],
  targetDate: DateKey,
  targetHour: Hour | "keep",
  options?: CopyOptions,
): FoodLogState {
  return copyEntriesWithIds(state, entryIds, targetDate, targetHour, options).state;
}

export function copyHour(
  state: FoodLogState,
  sourceDate: DateKey,
  sourceHour: Hour,
  targetDate: DateKey,
  targetHour: Hour,
  options?: CopyOptions,
): FoodLogState {
  const ids = state.entries.filter((e) => e.date === sourceDate && e.hour === sourceHour).map((e) => e.id);
  return copyEntries(state, ids, targetDate, targetHour, options);
}

export function moveHour(
  state: FoodLogState,
  sourceDate: DateKey,
  sourceHour: Hour,
  targetDate: DateKey,
  targetHour: Hour,
): FoodLogState {
  const ids = state.entries.filter((e) => e.date === sourceDate && e.hour === sourceHour).map((e) => e.id);
  return moveEntries(state, ids, targetDate, targetHour);
}

export function copyDayWithIds(
  state: FoodLogState,
  sourceDate: DateKey,
  targetDate: DateKey,
  options?: CopyOptions,
): { state: FoodLogState; createdIds: string[] } {
  const ids = state.entries.filter((e) => e.date === sourceDate).map((e) => e.id);
  return copyEntriesWithIds(state, ids, targetDate, "keep", options);
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type RepeatDayOption = {
  kind: "previous-day" | "last-weekday";
  sourceDate: DateKey;
  label: string;
  shortSourceLabel: string;
  itemCount: number;
  totals: Macros;
};

/**
 * Computes 1-tap full-day repeat candidates for `targetDate`:
 * 1) The immediately preceding day (`targetDate - 1d`, e.g. "Repeat Yesterday" / "Repeat Today")
 * 2) The same weekday one week earlier (`targetDate - 7d`, e.g. "Repeat Last Monday")
 * Only candidates with at least one logged entry are returned.
 */
export function getRepeatDayOptions(state: EntriesSlice, targetDate: DateKey, todayDate: DateKey): RepeatDayOption[] {
  const options: RepeatDayOption[] = [];

  const prevDate = shiftDateKey(targetDate, -1);
  const prevEntries = state.entries.filter((e) => e.date === prevDate);
  if (prevEntries.length > 0) {
    const yesterdayDate = shiftDateKey(todayDate, -1);
    let label: string;
    let shortSourceLabel: string;
    if (prevDate === todayDate) {
      label = "Repeat Today";
      shortSourceLabel = "Today";
    } else if (prevDate === yesterdayDate) {
      label = "Repeat Yesterday";
      shortSourceLabel = "Yesterday";
    } else {
      label = "Repeat Previous Day";
      shortSourceLabel = parseDateKey(prevDate).toLocaleDateString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
      });
    }
    options.push({
      kind: "previous-day",
      sourceDate: prevDate,
      label,
      shortSourceLabel,
      itemCount: prevEntries.length,
      totals: sumMacros(prevEntries),
    });
  }

  const lastWeekDate = shiftDateKey(targetDate, -7);
  const lastWeekEntries = state.entries.filter((e) => e.date === lastWeekDate);
  if (lastWeekEntries.length > 0) {
    const weekdayName = WEEKDAY_NAMES[parseDateKey(lastWeekDate).getDay()] ?? "Day";
    options.push({
      kind: "last-weekday",
      sourceDate: lastWeekDate,
      label: `Repeat Last ${weekdayName}`,
      shortSourceLabel: `Last ${weekdayName}`,
      itemCount: lastWeekEntries.length,
      totals: sumMacros(lastWeekEntries),
    });
  }

  return options;
}

export type PreviousDayMealOption = {
  sourceDate: DateKey;
  sourceHour: Hour;
  entryIds: string[];
  mealSummary: string;
  itemCount: number;
  totals: Macros;
};

export type InferredMealCopySuggestion = {
  targetHour: Hour;
  sourceDate: DateKey;
  questionLabel: string;
  shortSourceLabel: "yesterday" | "today" | "previous day";
  matchedMeal: PreviousDayMealOption | null;
  availableMeals: PreviousDayMealOption[];
};

function summarizeMealEntries(entries: readonly FoodEntry[]): string {
  const explicitLabel = entries.find((e) => e.mealLabel?.trim())?.mealLabel?.trim();
  if (explicitLabel) return explicitLabel;
  const leadName = entries.find((e) => e.name.trim())?.name.trim() ?? "Meal";
  return entries.length > 1 ? `${leadName} + ${entries.length - 1}` : leadName;
}

/**
 * For each inferred usual meal hour on `selectedDate`, returns a suggestion to copy either the
 * matching eaten meal (`[h, h - 1, h + 1]`) or any eaten meal from `prevDate = shiftDateKey(selectedDate, -1)`.
 * Suppressed on fasting days, when fewer than 4 logged days exist in the 14-day lookback, when
 * `prevDate` has no eaten meals, or when `selectedDate` already has any entry (eaten or planned)
 * within `[h - 1, h + 1]`.
 */
export function getInferredMealCopySuggestions(
  state: EntriesSlice,
  selectedDate: DateKey,
  todayDate: DateKey,
  options?: { isFastingDay?: boolean },
): Map<Hour, InferredMealCopySuggestion> {
  const suggestions = new Map<Hour, InferredMealCopySuggestion>();
  if (options?.isFastingDay) return suggestions;

  const inferredHours = inferUsualMealHours(state.entries, todayDate);
  if (inferredHours.length === 0) return suggestions;

  const prevDate = shiftDateKey(selectedDate, -1);
  const selectedHours = new Set<Hour>();
  const prevEatenByHour = new Map<Hour, FoodEntry[]>();

  for (const entry of state.entries) {
    if (entry.date === selectedDate) {
      selectedHours.add(entry.hour);
    } else if (entry.date === prevDate && entry.status !== "planned") {
      const bucket = prevEatenByHour.get(entry.hour);
      if (bucket) {
        bucket.push(entry);
      } else {
        prevEatenByHour.set(entry.hour, [entry]);
      }
    }
  }

  if (prevEatenByHour.size === 0) return suggestions;

  const availableMeals: PreviousDayMealOption[] = Array.from(prevEatenByHour.entries())
    .sort(([a], [b]) => a - b)
    .map(([sourceHour, entries]) => ({
      sourceDate: prevDate,
      sourceHour,
      entryIds: entries.map((e) => e.id),
      mealSummary: summarizeMealEntries(entries),
      itemCount: entries.length,
      totals: sumMacros(entries),
    }));

  const yesterdayDate = shiftDateKey(todayDate, -1);
  let questionLabel: string;
  let shortSourceLabel: "yesterday" | "today" | "previous day";
  if (prevDate === yesterdayDate) {
    questionLabel = "Copy from yesterday?";
    shortSourceLabel = "yesterday";
  } else if (prevDate === todayDate) {
    questionLabel = "Copy from today?";
    shortSourceLabel = "today";
  } else {
    questionLabel = "Copy from previous day?";
    shortSourceLabel = "previous day";
  }

  for (const h of inferredHours) {
    const candidates = [h, h - 1, h + 1].filter((c): c is Hour => c >= 0 && c <= 23);
    if (candidates.some((c) => selectedHours.has(c))) continue;

    let matchedMeal: PreviousDayMealOption | null = null;
    for (const candidate of candidates) {
      const meal = availableMeals.find((m) => m.sourceHour === candidate);
      if (meal) {
        matchedMeal = meal;
        break;
      }
    }

    suggestions.set(h, {
      targetHour: h,
      sourceDate: prevDate,
      questionLabel,
      shortSourceLabel,
      matchedMeal,
      availableMeals,
    });
  }

  return suggestions;
}

export function saveCustomFood(state: FoodLogState, food: FoodItem): FoodLogState {
  const filtered = state.customFoods.filter((f) => f.id !== food.id);
  return {
    ...state,
    customFoods: [food, ...filtered],
  };
}

export function deleteCustomFood(state: FoodLogState, foodId: string): FoodLogState {
  return {
    ...state,
    customFoods: state.customFoods.filter((f) => f.id !== foodId),
  };
}

export function saveRecipe(state: FoodLogState, recipe: Recipe): FoodLogState {
  const filtered = state.recipes.filter((r) => r.id !== recipe.id);
  const next = [recipe, ...filtered].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    ...state,
    recipes: next,
  };
}

export function saveRecipes(state: FoodLogState, recipes: readonly Recipe[]): FoodLogState {
  if (recipes.length === 0) return state;
  const byId = new Map<string, Recipe>();
  for (const existing of state.recipes) {
    byId.set(existing.id, existing);
  }
  for (const incoming of recipes) {
    byId.set(incoming.id, incoming);
  }
  const next = Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    ...state,
    recipes: next,
  };
}

export function deleteRecipe(state: FoodLogState, recipeId: string): FoodLogState {
  if (!state.recipes.some((r) => r.id === recipeId)) return state;
  return {
    ...state,
    recipes: state.recipes.filter((r) => r.id !== recipeId),
  };
}

export type LogRecipeUnit = "serving" | "slice" | "grams";
export type LogRecipeMode = "single" | "explode";

export type LogRecipeInput = {
  recipe: Recipe;
  date: DateKey;
  hour: Hour;
  status?: EntryStatus;
  now?: string;
  mealLabel?: string;
  bakersScope?: "full" | "dough";
  unit: LogRecipeUnit;
  amount: number;
  mode?: LogRecipeMode;
};

function isPureWaterMacros(per100g: Macros): boolean {
  return (
    per100g.kcal === 0 &&
    per100g.protein === 0 &&
    per100g.fat === 0 &&
    per100g.carbs === 0 &&
    !(per100g.salt !== undefined && per100g.salt > 0) &&
    !(per100g.alcohol !== undefined && per100g.alcohol > 0)
  );
}

function roundRecipeWeight(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10) / 10;
}

export function logRecipe(state: FoodLogState, input: LogRecipeInput): { state: FoodLogState; entries: FoodEntry[] } {
  const { recipe } = input;
  const safeAmount = Number.isFinite(input.amount) && input.amount > 0 ? input.amount : 1;
  const mode: LogRecipeMode = input.mode ?? "single";
  const bakersScope: "full" | "dough" = input.bakersScope ?? "full";
  const nowIso = input.now ?? new Date().toISOString();
  const parsedMs = Date.parse(nowIso);
  const baseMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  const nutrition = computeRecipeNutrition(recipe, { bakersScope });

  let fractionOfBatch = 0;
  let servingId = "serving";
  let servingLabel = nutrition.servingLabel;
  let servingGrams = Math.max(0.1, roundRecipeWeight(nutrition.gramsPerServing));
  let totalGrams = Math.max(0.1, roundRecipeWeight(nutrition.gramsPerServing * safeAmount));

  switch (input.unit) {
    case "serving": {
      fractionOfBatch = nutrition.servingsCount > 0 ? safeAmount / nutrition.servingsCount : 0;
      servingId = "serving";
      servingLabel = nutrition.servingLabel;
      servingGrams = Math.max(0.1, roundRecipeWeight(nutrition.gramsPerServing));
      totalGrams = Math.max(0.1, roundRecipeWeight(nutrition.gramsPerServing * safeAmount));
      break;
    }
    case "slice": {
      const slicesPerUnit =
        recipe.kind === "bakers" && recipe.bakers.slicesPerUnit && recipe.bakers.slicesPerUnit > 0
          ? recipe.bakers.slicesPerUnit
          : 1;
      fractionOfBatch = nutrition.servingsCount > 0 ? safeAmount / (nutrition.servingsCount * slicesPerUnit) : 0;
      servingId = "slice";
      servingLabel = slicesPerUnit > 1 ? `slice (1/${slicesPerUnit})` : nutrition.servingLabel;
      const gramsPerSlice = nutrition.gramsPerServing / slicesPerUnit;
      servingGrams = Math.max(0.1, roundRecipeWeight(gramsPerSlice));
      totalGrams = Math.max(0.1, roundRecipeWeight(gramsPerSlice * safeAmount));
      break;
    }
    case "grams": {
      fractionOfBatch = nutrition.finishedWeightGrams > 0 ? safeAmount / nutrition.finishedWeightGrams : 0;
      servingId = "g";
      servingLabel = "g";
      servingGrams = 1;
      totalGrams = Math.max(0.1, roundRecipeWeight(safeAmount));
      break;
    }
  }

  if (mode === "single") {
    const foodItem = recipeToFoodItem(recipe, { bakersScope });
    const scaledMacros: Macros =
      input.unit === "serving" && Math.abs(safeAmount - 1) < 1e-9
        ? { ...nutrition.perServingMacros }
        : {
            kcal: roundKcal(nutrition.batchMacros.kcal * fractionOfBatch),
            protein: roundMacro(nutrition.batchMacros.protein * fractionOfBatch),
            fat: roundMacro(nutrition.batchMacros.fat * fractionOfBatch),
            carbs: roundMacro(nutrition.batchMacros.carbs * fractionOfBatch),
            ...scaleExtendedNutrients(nutrition.batchMacros, fractionOfBatch),
          };
    const mealLabel = input.mealLabel?.trim() || undefined;
    const glycemicIndex = normalizeGlycemicIndex(foodItem.glycemicIndex);

    const entry: FoodEntry = {
      id: generateId("entry"),
      date: input.date,
      hour: input.hour,
      ...(input.status ? { status: input.status } : {}),
      ...(mealLabel ? { mealLabel } : {}),
      foodId: foodItem.id,
      name: foodItem.name,
      source: "custom",
      servingId,
      servingLabel,
      servingGrams,
      amount: safeAmount,
      totalGrams,
      kcal: scaledMacros.kcal,
      protein: scaledMacros.protein,
      fat: scaledMacros.fat,
      carbs: scaledMacros.carbs,
      ...pickExtendedNutrients(scaledMacros),
      ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
      loggedAt: nowIso,
    };

    return {
      entries: [entry],
      state: {
        ...state,
        entries: [...state.entries, entry],
        recents: upsertRecent(state.recents, foodItem, servingId, safeAmount, nowIso),
      },
    };
  }

  // Explode mode: log constituent ingredients grouped under one mealId & mealLabel.
  type ExplodeIngredient = {
    foodId: string;
    name: string;
    brand?: string;
    source: FoodEntry["source"];
    per100g: Macros;
    glycemicIndex?: number;
    rawGrams: number;
  };

  const ingredientsToLog: ExplodeIngredient[] = [];

  if (recipe.kind === "standard") {
    for (const ing of recipe.ingredients) {
      const rawGrams = ing.grams * fractionOfBatch;
      if (rawGrams <= 0 || isPureWaterMacros(ing.per100g)) continue;
      ingredientsToLog.push({
        foodId: ing.foodId,
        name: ing.name,
        ...(ing.brand ? { brand: ing.brand } : {}),
        source: ing.source,
        per100g: ing.per100g,
        ...(ing.glycemicIndex !== undefined ? { glycemicIndex: ing.glycemicIndex } : {}),
        rawGrams,
      });
    }
  } else {
    const computed = computeBakersDough(recipe.bakers);
    const flourPctSum = recipe.bakers.flours.reduce((sum, f) => sum + f.pct, 0);
    const safeFlourPctSum = flourPctSum > 0 ? flourPctSum : 100;

    // Total flours counted once (never double-counting preferment flour).
    for (const flour of recipe.bakers.flours) {
      const rawGrams = computed.totalFlourGrams * (flour.pct / safeFlourPctSum) * fractionOfBatch;
      if (rawGrams <= 0 || isPureWaterMacros(flour.per100g)) continue;
      ingredientsToLog.push({
        foodId: flour.foodId,
        name: flour.name,
        source: "custom",
        per100g: flour.per100g,
        ...(flour.glycemicIndex !== undefined ? { glycemicIndex: flour.glycemicIndex } : {}),
        rawGrams,
      });
    }

    if (computed.saltGrams > 0) {
      const rawGrams = computed.saltGrams * fractionOfBatch;
      if (rawGrams > 0) {
        ingredientsToLog.push({
          foodId: "bakers-salt",
          name: "Salt",
          source: "custom",
          per100g: BAKERS_DEFAULT_SALT_PER_100G,
          glycemicIndex: 0,
          rawGrams,
        });
      }
    }

    if (computed.yeastGrams > 0 && recipe.bakers.yeastType !== "none") {
      const rawGrams = computed.yeastGrams * fractionOfBatch;
      if (rawGrams > 0) {
        const isFresh = recipe.bakers.yeastType === "fresh";
        ingredientsToLog.push({
          foodId: isFresh ? "bakers-fresh-yeast" : "bakers-dry-yeast",
          name: isFresh ? "Fresh yeast" : "Dry yeast",
          source: "custom",
          per100g: BAKERS_DEFAULT_YEAST_PER_100G[recipe.bakers.yeastType],
          glycemicIndex: 35,
          rawGrams,
        });
      }
    }

    if (computed.oilGrams > 0) {
      const rawGrams = computed.oilGrams * fractionOfBatch;
      if (rawGrams > 0) {
        ingredientsToLog.push({
          foodId: "bakers-olive-oil",
          name: "Olive oil",
          source: "custom",
          per100g: BAKERS_DEFAULT_OIL_PER_100G,
          glycemicIndex: 0,
          rawGrams,
        });
      }
    }

    if (computed.sugarGrams > 0) {
      const rawGrams = computed.sugarGrams * fractionOfBatch;
      if (rawGrams > 0) {
        ingredientsToLog.push({
          foodId: "bakers-sugar",
          name: "Sugar",
          source: "custom",
          per100g: BAKERS_DEFAULT_SUGAR_PER_100G,
          glycemicIndex: 65,
          rawGrams,
        });
      }
    }

    for (const addIn of recipe.bakers.otherDoughIngredients ?? []) {
      const rawGrams = computed.totalFlourGrams * (addIn.pct / 100) * fractionOfBatch;
      if (rawGrams <= 0 || isPureWaterMacros(addIn.per100g)) continue;
      ingredientsToLog.push({
        foodId: addIn.foodId,
        name: addIn.name,
        source: "custom",
        per100g: addIn.per100g,
        ...(addIn.glycemicIndex !== undefined ? { glycemicIndex: addIn.glycemicIndex } : {}),
        rawGrams,
      });
    }

    if (bakersScope === "full") {
      for (const topping of computed.toppingsBatch) {
        const rawGrams = topping.batchGrams * fractionOfBatch;
        if (rawGrams <= 0 || isPureWaterMacros(topping.per100g)) continue;
        ingredientsToLog.push({
          foodId: topping.foodId,
          name: topping.name,
          source: topping.source,
          per100g: topping.per100g,
          ...(topping.glycemicIndex !== undefined ? { glycemicIndex: topping.glycemicIndex } : {}),
          rawGrams,
        });
      }
    }
  }

  if (ingredientsToLog.length === 0) {
    return { state, entries: [] };
  }

  const mealId = generateId("meal");
  const mealLabel = input.mealLabel?.trim() || recipe.name;

  const created: FoodEntry[] = ingredientsToLog.map((item, idx) => {
    const entryGrams = Math.max(0.1, roundRecipeWeight(item.rawGrams));
    const macros = computeEntryNutrition(item.per100g, item.rawGrams);
    const glycemicIndex = normalizeGlycemicIndex(item.glycemicIndex);
    return {
      id: generateId("entry"),
      date: input.date,
      hour: input.hour,
      ...(input.status ? { status: input.status } : {}),
      mealId,
      mealLabel,
      foodId: item.foodId,
      name: item.name,
      ...(item.brand ? { brand: item.brand } : {}),
      source: item.source,
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: entryGrams,
      totalGrams: entryGrams,
      kcal: macros.kcal,
      protein: macros.protein,
      fat: macros.fat,
      carbs: macros.carbs,
      ...pickExtendedNutrients(macros),
      ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
      loggedAt: new Date(baseMs + idx).toISOString(),
    };
  });

  return {
    entries: created,
    state: {
      ...state,
      entries: [...state.entries, ...created],
    },
  };
}

export function saveMeal(state: FoodLogState, meal: SavedMeal): FoodLogState {
  const filtered = state.savedMeals.filter(
    (m) => m.id !== meal.id && (!meal.sourceSignature || m.sourceSignature !== meal.sourceSignature),
  );
  const currentSig = bundleSignatureForFoodIds(meal.items.map((i) => i.foodId));
  const unhideSet = new Set([currentSig, ...(meal.sourceSignature ? [meal.sourceSignature] : [])]);
  return {
    ...state,
    savedMeals: [meal, ...filtered],
    hiddenMealSignatures: state.hiddenMealSignatures.filter((sig) => !unhideSet.has(sig)),
  };
}

export function deleteSavedMeal(state: FoodLogState, mealId: string): FoodLogState {
  const removed = state.savedMeals.find((m) => m.id === mealId);
  const nextHidden = new Set(state.hiddenMealSignatures);
  if (removed) {
    if (removed.sourceSignature) {
      nextHidden.add(removed.sourceSignature);
    }
    const currentSig = bundleSignatureForFoodIds(removed.items.map((i) => i.foodId));
    if (currentSig) {
      nextHidden.add(currentSig);
    }
  }
  return {
    ...state,
    savedMeals: state.savedMeals.filter((m) => m.id !== mealId),
    hiddenMealSignatures: Array.from(nextHidden),
  };
}

export function hideFrequentMeal(state: FoodLogState, signature: string): FoodLogState {
  if (!signature || state.hiddenMealSignatures.includes(signature)) return state;
  return {
    ...state,
    hiddenMealSignatures: [...state.hiddenMealSignatures, signature],
  };
}

export function unhideFrequentMeal(state: FoodLogState, signature: string): FoodLogState {
  if (!state.hiddenMealSignatures.includes(signature)) return state;
  return {
    ...state,
    hiddenMealSignatures: state.hiddenMealSignatures.filter((s) => s !== signature),
  };
}

export function removeFrequentMeals(
  state: FoodLogState,
  input: { savedMealIds?: readonly string[]; hiddenSignatures?: readonly string[] },
): FoodLogState {
  let next = state;
  for (const mealId of input.savedMealIds ?? []) {
    next = deleteSavedMeal(next, mealId);
  }
  for (const signature of input.hiddenSignatures ?? []) {
    next = hideFrequentMeal(next, signature);
  }
  return next;
}

export function restoreFrequentMeals(
  state: FoodLogState,
  input: { savedMeals?: readonly SavedMeal[]; hiddenSignatures?: readonly string[] },
): FoodLogState {
  let next = state;
  for (const meal of input.savedMeals ?? []) {
    next = saveMeal(next, meal);
  }
  for (const signature of input.hiddenSignatures ?? []) {
    next = unhideFrequentMeal(next, signature);
  }
  return next;
}

export function importSharedMeal(
  state: FoodLogState,
  input: {
    meal: SharedMealPayload;
    mode: "eaten" | "planned" | "save-only";
    date?: DateKey;
    hour?: Hour;
    alsoSave?: boolean;
    nowIso?: string;
  },
): { state: FoodLogState; entries: FoodEntry[]; savedMeal?: SavedMeal } {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const baseMs = Date.parse(nowIso);
  const hour = input.hour ?? input.meal.typicalHour;
  let next = state;
  let entries: FoodEntry[] = [];
  let savedMeal: SavedMeal | undefined;

  if (input.mode !== "save-only") {
    const date = input.date ?? toDateKey(new Date(Number.isFinite(baseMs) ? baseMs : Date.now()));
    const mealId = generateId("shared");
    entries = input.meal.items.map((item, idx) => ({
      id: generateId("entry"),
      date,
      hour,
      status: input.mode === "planned" ? "planned" : "eaten",
      mealId,
      mealLabel: input.meal.title,
      foodId: item.foodId,
      name: item.name,
      ...(item.brand ? { brand: item.brand } : {}),
      source: item.source,
      servingId: item.servingId,
      servingLabel: item.servingLabel,
      servingGrams: item.servingGrams,
      amount: item.amount,
      totalGrams: item.totalGrams,
      kcal: item.kcal,
      protein: item.protein,
      fat: item.fat,
      carbs: item.carbs,
      ...pickExtendedNutrients(item),
      ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      loggedAt: new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + idx).toISOString(),
    }));
    next = {
      ...next,
      entries: [...next.entries, ...entries],
    };
  }

  if (input.mode === "save-only" || input.alsoSave) {
    savedMeal = {
      id: generateId("meal"),
      title: input.meal.title,
      typicalHour: hour,
      items: input.meal.items.map((item) => ({
        id: generateId("item"),
        foodId: item.foodId,
        name: item.name,
        ...(item.brand ? { brand: item.brand } : {}),
        source: item.source,
        servingId: item.servingId,
        servingLabel: item.servingLabel,
        servingGrams: item.servingGrams,
        amount: item.amount,
        totalGrams: item.totalGrams,
        kcal: item.kcal,
        protein: item.protein,
        fat: item.fat,
        carbs: item.carbs,
        ...pickExtendedNutrients(item),
        ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      })),
      updatedAt: nowIso,
    };
    next = saveMeal(next, savedMeal);
  }

  return { state: next, entries, ...(savedMeal ? { savedMeal } : {}) };
}

export function stagedItemsToSavedMealItems(items: readonly StagedMealItem[]): SavedMealItem[] {
  return items.map((item) => {
    if (item.kind === "quick") {
      const kcal = roundKcal(item.kcal);
      const name = item.name?.trim() || `Quick Add (${kcal} kcal)`;
      const glycemicIndex = normalizeGlycemicIndex(item.glycemicIndex);
      return {
        id: generateId("smi"),
        foodId: `quick-${name.toLowerCase().replace(/[^a-z0-9ąęćłńóśźż]+/gi, "-")}-${kcal}`,
        name,
        source: "quick-add",
        servingId: "porcja",
        servingLabel: "porcja",
        servingGrams: 100,
        amount: 1,
        totalGrams: 100,
        kcal,
        protein: roundMacro(item.protein),
        fat: roundMacro(item.fat),
        carbs: roundMacro(item.carbs),
        ...scaleExtendedNutrients(item, 1),
        ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
      };
    }
    const serving = resolveServing(item.food, item.servingId);
    const amount = Math.max(0.1, item.amount);
    const totalGrams = Math.max(0.1, computeTotalGrams(serving.grams, amount));
    const macros = computeEntryNutrition(item.food.per100g, totalGrams);
    const glycemicIndex = normalizeGlycemicIndex(item.food.glycemicIndex);
    return {
      id: generateId("smi"),
      foodId: item.food.id,
      name: item.food.name,
      ...(item.food.brand ? { brand: item.food.brand } : {}),
      source: item.food.source,
      ...(item.food.aiRecognized ? { aiRecognized: true } : {}),
      servingId: serving.id,
      servingLabel: serving.label,
      servingGrams: serving.grams,
      amount,
      totalGrams,
      kcal: macros.kcal,
      protein: macros.protein,
      fat: macros.fat,
      carbs: macros.carbs,
      ...pickExtendedNutrients(macros),
      ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
      ...pickFoodHealthMetadata(item.food),
    };
  });
}

export function updateTargets(state: FoodLogState, targets: DailyTargets): FoodLogState {
  if (!state.goalPlan) {
    return { ...state, targets };
  }
  const rawDelta = roundKcal(targets.kcal) - roundKcal(state.goalPlan.estimatedMaintenanceKcal);
  const dailyDeltaKcal = Math.max(-4000, Math.min(4000, rawDelta));
  const rawWeekly = Math.round(((dailyDeltaKcal * 7) / 7700) * 100) / 100;
  const weeklyRateKg = Math.max(-5, Math.min(5, rawWeekly));
  return {
    ...state,
    targets,
    goalPlan: {
      ...state.goalPlan,
      plannedTargets: { ...targets },
      dailyDeltaKcal,
      weeklyRateKg,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function applyGoalPlan(state: FoodLogState, goalPlan: GoalPlan): FoodLogState {
  return {
    ...state,
    goalPlan,
    targets: { ...goalPlan.plannedTargets },
  };
}

export function clearGoalPlan(state: FoodLogState): FoodLogState {
  const { goalPlan: _removed, ...rest } = state;
  void _removed;
  return rest;
}

export function updateTimelinePrefs(
  state: FoodLogState,
  prefs: Partial<
    Pick<
      FoodLogState,
      | "timelineStartHour"
      | "timelineEndHour"
      | "showAllHours"
      | "onlineFoodDbEnabled"
      | "usOnlineFoodDbEnabled"
      | "fatSecretOnlineFoodDbEnabled"
    >
  >,
): FoodLogState {
  return { ...state, ...prefs };
}

export function setNutriScoreSystem(state: FoodLogState, system: NutriScoreSystem): FoodLogState {
  const parsed = NutriScoreSystemSchema.safeParse(system);
  if (!parsed.success || state.nutriScoreSystem === parsed.data) return state;
  return {
    ...state,
    nutriScoreSystem: parsed.data,
  };
}

export function setShowGlycemicIndex(state: FoodLogState, enabled: boolean): FoodLogState {
  if (typeof enabled !== "boolean" || state.showGlycemicIndex === enabled) return state;
  return {
    ...state,
    showGlycemicIndex: enabled,
  };
}

function normalizeHealthPreferences(prefs: HealthPreferences): HealthPreferences {
  const profileSet = new Set(prefs.enabledProfiles);
  const allergenSet = new Set(prefs.enabledAllergens);
  return {
    enabledProfiles: HEALTH_PROFILE_IDS.filter((id) => profileSet.has(id)),
    enabledAllergens: ALLERGEN_IDS.filter((id) => allergenSet.has(id)),
  };
}

function healthPreferencesEqual(a: HealthPreferences, b: HealthPreferences): boolean {
  return (
    a.enabledProfiles.length === b.enabledProfiles.length &&
    a.enabledAllergens.length === b.enabledAllergens.length &&
    a.enabledProfiles.every((id, idx) => b.enabledProfiles[idx] === id) &&
    a.enabledAllergens.every((id, idx) => b.enabledAllergens[idx] === id)
  );
}

export function setHealthPreferences(state: FoodLogState, prefs: HealthPreferences): FoodLogState {
  const parsed = HealthPreferencesSchema.safeParse(prefs);
  if (!parsed.success) return state;
  const normalized = normalizeHealthPreferences(parsed.data);
  if (healthPreferencesEqual(state.healthPreferences, normalized)) return state;
  return {
    ...state,
    healthPreferences: normalized,
  };
}

export function toggleHealthProfile(state: FoodLogState, profile: HealthProfileId): FoodLogState {
  const current = state.healthPreferences.enabledProfiles;
  const nextProfiles = current.includes(profile) ? current.filter((p) => p !== profile) : [...current, profile];
  return setHealthPreferences(state, {
    enabledProfiles: nextProfiles,
    enabledAllergens: state.healthPreferences.enabledAllergens,
  });
}

export function toggleAllergen(state: FoodLogState, allergen: AllergenId): FoodLogState {
  const current = state.healthPreferences.enabledAllergens;
  const nextAllergens = current.includes(allergen) ? current.filter((a) => a !== allergen) : [...current, allergen];
  return setHealthPreferences(state, {
    enabledProfiles: state.healthPreferences.enabledProfiles,
    enabledAllergens: nextAllergens,
  });
}

export function setShowAlcohol(state: FoodLogState, enabled: boolean): FoodLogState {
  if (state.showAlcohol === enabled) return state;
  return {
    ...state,
    showAlcohol: enabled,
  };
}

export function setStandardDrinkGrams(state: FoodLogState, grams: StandardDrinkGrams): FoodLogState {
  const parsed = StandardDrinkGramsSchema.safeParse(grams);
  if (!parsed.success || state.standardDrinkGrams === parsed.data) return state;
  return {
    ...state,
    standardDrinkGrams: parsed.data,
  };
}

export function setAlcoholTrackingStartDate(state: FoodLogState, date: DateKey | null): FoodLogState {
  if (date === null) {
    if (state.alcoholTrackingStartDate === null) return state;
    return {
      ...state,
      alcoholTrackingStartDate: null,
    };
  }
  if (typeof date !== "string" || !isValidCalendarDateKey(date) || state.alcoholTrackingStartDate === date)
    return state;
  return {
    ...state,
    alcoholTrackingStartDate: date,
  };
}

export function setWeeklyCheckInPreferences(
  state: FoodLogState,
  weeklyCheckIn: WeeklyCheckInPreferences,
): FoodLogState {
  return { ...state, weeklyCheckIn };
}

function compareTimelineOrder(a: FoodEntry, b: FoodEntry): number {
  return a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt);
}

export function entriesForDate(state: EntriesSlice, date: DateKey): FoodEntry[] {
  return state.entries.filter((entry) => entry.date === date).sort(compareTimelineOrder);
}

/** Groups one day's entries (already in `entriesForDate` order) by hour. */
export function groupEntriesByHour(dayEntries: readonly FoodEntry[]): Map<Hour, FoodEntry[]> {
  const map = new Map<Hour, FoodEntry[]>();
  for (const entry of dayEntries) {
    const bucket = map.get(entry.hour);
    if (bucket) bucket.push(entry);
    else map.set(entry.hour, [entry]);
  }
  return map;
}

/** Eaten macros of one day's entries (already in `entriesForDate` order). */
export function eatenMacros(dayEntries: readonly FoodEntry[]): Macros {
  return sumMacros(dayEntries.filter((e) => e.status !== "planned"));
}

/** Planned macros of one day's entries (already in `entriesForDate` order). */
export function plannedMacros(dayEntries: readonly FoodEntry[]): Macros {
  return sumMacros(dayEntries.filter((e) => e.status === "planned"));
}

export function entriesByHour(state: EntriesSlice, date: DateKey): Map<Hour, FoodEntry[]> {
  return groupEntriesByHour(entriesForDate(state, date));
}

export function dayMacros(state: EntriesSlice, date: DateKey): Macros {
  return eatenMacros(entriesForDate(state, date));
}

export function dayPlannedMacros(state: EntriesSlice, date: DateKey): Macros {
  return plannedMacros(entriesForDate(state, date));
}

export type DayKcal = { eatenKcal: number; plannedKcal: number };

/**
 * Eaten and planned kcal for each of `dateKeys` in one pass over `entries`.
 * Matches `dayMacros().kcal` and `dayPlannedMacros().kcal`; days without entries are 0.
 */
export function weekStripDayKcalMap(
  entries: readonly FoodEntry[],
  dateKeys: readonly DateKey[],
): Map<DateKey, DayKcal> {
  const byDate = new Map<DateKey, FoodEntry[]>(dateKeys.map((date) => [date, []]));
  for (const entry of entries) byDate.get(entry.date)?.push(entry);

  const totals = new Map<DateKey, DayKcal>();
  for (const [date, dayEntries] of byDate) {
    // Same summation order as `entriesForDate`, so fractional kcal round identically.
    dayEntries.sort(compareTimelineOrder);
    totals.set(date, { eatenKcal: eatenMacros(dayEntries).kcal, plannedKcal: plannedMacros(dayEntries).kcal });
  }
  return totals;
}

/** `dayCaloriesMap` (eaten) and `dayPlannedCaloriesMap` (planned) in one pass over `entries`. */
export function dayCaloriesAndPlannedMaps(entries: readonly FoodEntry[]): {
  eaten: Record<DateKey, number>;
  planned: Record<DateKey, number>;
} {
  const eaten: Record<DateKey, number> = {};
  const planned: Record<DateKey, number> = {};
  for (const entry of entries) {
    const totals = entry.status === "planned" ? planned : eaten;
    totals[entry.date] = roundKcal((totals[entry.date] ?? 0) + entry.kcal);
  }
  return { eaten, planned };
}

export function dayCaloriesMap(state: FoodLogState): Record<DateKey, number> {
  const totals: Record<DateKey, number> = {};
  for (const entry of state.entries) {
    if (entry.status === "planned") continue;
    totals[entry.date] = roundKcal((totals[entry.date] ?? 0) + entry.kcal);
  }
  return totals;
}

export function dayPlannedCaloriesMap(state: FoodLogState): Record<DateKey, number> {
  const totals: Record<DateKey, number> = {};
  for (const entry of state.entries) {
    if (entry.status !== "planned") continue;
    totals[entry.date] = roundKcal((totals[entry.date] ?? 0) + entry.kcal);
  }
  return totals;
}

export type MonthSummary = {
  loggedDays: number;
  avgKcal: number;
  avgProtein: number;
  totalKcal: number;
};

export function monthSummary(state: FoodLogState, year: number, monthIndex: number): MonthSummary {
  const prefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}-`;
  const byDay = new Map<DateKey, FoodEntry[]>();
  for (const entry of state.entries) {
    if (entry.status === "planned" || !entry.date.startsWith(prefix)) continue;
    const list = byDay.get(entry.date);
    if (list) list.push(entry);
    else byDay.set(entry.date, [entry]);
  }
  const loggedDays = byDay.size;
  if (loggedDays === 0) {
    return { loggedDays: 0, avgKcal: 0, avgProtein: 0, totalKcal: 0 };
  }
  let totalKcal = 0;
  let totalProtein = 0;
  for (const list of byDay.values()) {
    const m = sumMacros(list);
    totalKcal += m.kcal;
    totalProtein += m.protein;
  }
  return {
    loggedDays,
    avgKcal: roundKcal(totalKcal / loggedDays),
    avgProtein: roundMacro(totalProtein / loggedDays),
    totalKcal: roundKcal(totalKcal),
  };
}

export type FrequentMealItemSnapshot = {
  foodId: string;
  name: string;
  brand?: string;
  source: FoodEntry["source"];
  aiRecognized?: boolean;
  servingId: string;
  servingLabel: string;
  servingGrams: number;
  amount: number;
  totalGrams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  glycemicIndex?: number;
  alcohol?: number;
  novaGroup?: NovaGroup;
  allergens?: AllergenId[];
  traces?: AllergenId[];
  dietaryTags?: DietaryTag[];
  ingredientMetadataSource?: IngredientMetadataSource;
};

export type FrequentMealBundle = {
  id: string;
  signature: string;
  saved: boolean;
  savedMealId?: string;
  title: string;
  typicalHour: Hour;
  timesLogged: number;
  lastLoggedDate: DateKey;
  totals: Macros;
  items: FrequentMealItemSnapshot[];
};

export function defaultMealTitleForHour(hour: Hour): string {
  if (hour >= 5 && hour <= 11) return "Breakfast";
  if (hour >= 12 && hour <= 15) return "Lunch";
  if (hour >= 16 && hour <= 18) return "Snack";
  return "Dinner";
}

function bundleSignatureForFoodIds(foodIds: readonly string[]): string {
  return Array.from(new Set(foodIds)).sort().join("|");
}

function toMealItemSnapshot(item: FrequentMealItemSnapshot): FrequentMealItemSnapshot {
  return {
    foodId: item.foodId,
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    source: item.source,
    ...(item.aiRecognized ? { aiRecognized: true } : {}),
    servingId: item.servingId,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
    totalGrams: item.totalGrams,
    kcal: item.kcal,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    ...pickExtendedNutrients(item),
    ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(item),
  };
}

/**
 * Converts a logged hour's entries into an editable meal bundle draft so the user
 * can save (or update) that meal directly from the Food Log timeline.
 */
export function buildMealBundleFromEntries(
  entries: readonly FoodEntry[],
  date: DateKey,
  hour: Hour,
  savedMeals: readonly SavedMeal[] = [],
  options?: { bundleId?: string; titleOverride?: string },
): FrequentMealBundle {
  const signature = bundleSignatureForFoodIds(entries.map((e) => e.foodId));
  const matchingSaved = savedMeals.find(
    (m) => m.sourceSignature === signature || bundleSignatureForFoodIds(m.items.map((i) => i.foodId)) === signature,
  );
  const existingLabel = entries.find((e) => e.mealLabel?.trim())?.mealLabel?.trim();
  const explicitBundleId = options?.bundleId?.trim() || undefined;
  const explicitTitle = options?.titleOverride?.trim() || undefined;
  const items: FrequentMealItemSnapshot[] = entries.map(toMealItemSnapshot);

  return {
    id: explicitBundleId ?? (matchingSaved ? `saved-${matchingSaved.id}` : `hour-${date}-${hour}`),
    signature,
    saved: Boolean(matchingSaved),
    ...(matchingSaved ? { savedMealId: matchingSaved.id } : {}),
    title: explicitTitle ?? matchingSaved?.title ?? existingLabel ?? defaultMealTitleForHour(hour),
    typicalHour: matchingSaved?.typicalHour ?? hour,
    timesLogged: 1,
    lastLoggedDate: date,
    totals: sumMacros(entries),
    items,
  };
}

/**
 * Extracts user-saved meals merged with most frequently logged bundled meals
 * (multi-item meals grouped by `mealId` or `(date, hour)`).
 * Saved meals override matching auto-detected bundles while preserving their use count.
 */
export function extractFrequentMeals(
  state: Pick<FoodLogState, "entries" | "savedMeals" | "hiddenMealSignatures">,
  limit = 6,
): FrequentMealBundle[] {
  const groups = new Map<string, FoodEntry[]>();
  for (const entry of state.entries) {
    if (entry.status === "planned") continue;
    const key = entry.mealId ? `meal:${entry.mealId}` : `slot:${entry.date}@${entry.hour}`;
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }

  type Acc = {
    signature: string;
    timesLogged: number;
    lastLoggedDate: DateKey;
    hourSum: number;
    label?: string;
    latestEntries: FoodEntry[];
  };

  const bySignature = new Map<string, Acc>();
  for (const rawList of groups.values()) {
    const list = [...rawList].sort((a, b) => a.loggedAt.localeCompare(b.loggedAt));
    const first = list[0]!;
    const signature = bundleSignatureForFoodIds(list.map((e) => e.foodId));
    const explicitLabel = list.find((e) => e.mealLabel)?.mealLabel;

    const existing = bySignature.get(signature);
    if (!existing) {
      bySignature.set(signature, {
        signature,
        timesLogged: 1,
        lastLoggedDate: first.date,
        hourSum: first.hour,
        ...(explicitLabel ? { label: explicitLabel } : {}),
        latestEntries: list,
      });
    } else {
      existing.timesLogged += 1;
      existing.hourSum += first.hour;
      if (first.date >= existing.lastLoggedDate) {
        existing.lastLoggedDate = first.date;
        existing.latestEntries = list;
        if (explicitLabel) existing.label = explicitLabel;
      }
    }
  }

  const overriddenSignatures = new Set<string>();
  const merged: FrequentMealBundle[] = [];

  for (const saved of state.savedMeals) {
    const currentSig = bundleSignatureForFoodIds(saved.items.map((i) => i.foodId));
    const linkedSig = saved.sourceSignature || currentSig;
    const matchedAcc = bySignature.get(linkedSig) ?? bySignature.get(currentSig);
    overriddenSignatures.add(currentSig);
    if (saved.sourceSignature) overriddenSignatures.add(saved.sourceSignature);

    const items: FrequentMealItemSnapshot[] = saved.items.map(toMealItemSnapshot);

    merged.push({
      id: saved.id,
      signature: linkedSig,
      saved: true,
      savedMealId: saved.id,
      title: saved.title,
      typicalHour: saved.typicalHour,
      timesLogged: matchedAcc?.timesLogged ?? 0,
      lastLoggedDate: matchedAcc?.lastLoggedDate ?? saved.updatedAt.slice(0, 10),
      totals: sumMacros(items),
      items,
    });
  }

  const hiddenSignatures = new Set(state.hiddenMealSignatures);
  for (const acc of bySignature.values()) {
    if (acc.timesLogged < 2) continue;
    if (overriddenSignatures.has(acc.signature) || hiddenSignatures.has(acc.signature)) continue;
    const typicalHour = Math.max(0, Math.min(23, Math.round(acc.hourSum / acc.timesLogged))) as Hour;
    const items: FrequentMealItemSnapshot[] = acc.latestEntries.map(toMealItemSnapshot);
    merged.push({
      id: `bundle-${acc.signature}`,
      signature: acc.signature,
      saved: false,
      title: acc.label || defaultMealTitleForHour(typicalHour),
      typicalHour,
      timesLogged: acc.timesLogged,
      lastLoggedDate: acc.lastLoggedDate,
      totals: sumMacros(items),
      items,
    });
  }

  return merged
    .sort((a, b) => {
      // Saved meals and bundled multi-item meals come first, then frequency, then recency.
      const aSaved = a.saved ? 1 : 0;
      const bSaved = b.saved ? 1 : 0;
      if (bSaved !== aSaved) return bSaved - aSaved;
      const aBundled = a.items.length >= 2 ? 1 : 0;
      const bBundled = b.items.length >= 2 ? 1 : 0;
      if (bBundled !== aBundled) return bBundled - aBundled;
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
      return b.lastLoggedDate.localeCompare(a.lastLoggedDate);
    })
    .slice(0, limit);
}

export function hourDistance(a: Hour, b: Hour): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 24 - diff);
}

/**
 * Returns frequently logged meal bundles whose typical hour is within `±toleranceHours` (default ±2h)
 * of `targetHour`, ranked by frequency, time proximity, and recency.
 */
export function extractSimilarTimeMealBundles(
  state: FoodLogState,
  targetHour: Hour,
  toleranceHours = 2,
  limit = 4,
): FrequentMealBundle[] {
  const all = extractFrequentMeals(state, 30);
  return all
    .filter((bundle) => hourDistance(bundle.typicalHour, targetHour) <= toleranceHours)
    .sort((a, b) => {
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
      const distDiff = hourDistance(a.typicalHour, targetHour) - hourDistance(b.typicalHour, targetHour);
      if (distDiff !== 0) return distDiff;
      return b.lastLoggedDate.localeCompare(a.lastLoggedDate);
    })
    .slice(0, limit);
}

export function planMealBundle(
  state: FoodLogState,
  input: {
    date: DateKey;
    bundle: FrequentMealBundle;
    hour?: Hour;
    mealId?: string;
    nowIso?: string;
  },
): { state: FoodLogState; entries: FoodEntry[] } {
  const hour = input.hour ?? input.bundle.typicalHour;
  const mealId = input.mealId ?? generateId("plan");
  const baseMs = input.nowIso ? Date.parse(input.nowIso) : Date.now();

  const created: FoodEntry[] = input.bundle.items.map((item, idx) => ({
    id: generateId("planned"),
    date: input.date,
    hour,
    status: "planned",
    mealId,
    mealLabel: input.bundle.title,
    foodId: item.foodId,
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    source: item.source,
    ...(item.aiRecognized ? { aiRecognized: true } : {}),
    servingId: item.servingId,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
    totalGrams: item.totalGrams,
    kcal: item.kcal,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    ...pickExtendedNutrients(item),
    ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(item),
    loggedAt: new Date(baseMs + idx).toISOString(),
  }));

  return {
    entries: created,
    state: {
      ...state,
      entries: [...state.entries, ...created],
    },
  };
}

export function planMealBundleForDates(
  state: FoodLogState,
  input: {
    dates: readonly DateKey[];
    bundle: FrequentMealBundle;
    hour?: Hour;
    skipOccupiedHour?: boolean;
  },
): { state: FoodLogState; mealsPlanned: number } {
  const hour = input.hour ?? input.bundle.typicalHour;
  const skipOccupied = input.skipOccupiedHour ?? true;
  let next = state;
  let mealsPlanned = 0;

  for (const date of input.dates) {
    if (skipOccupied && next.entries.some((e) => e.date === date && e.hour === hour)) {
      continue;
    }
    const res = planMealBundle(next, { date, bundle: input.bundle, hour });
    next = res.state;
    mealsPlanned += 1;
  }

  return { state: next, mealsPlanned };
}

export function planMealBundlesForDates(
  state: FoodLogState,
  input: {
    dates: readonly DateKey[];
    bundles: readonly FrequentMealBundle[];
    skipOccupiedHour?: boolean;
  },
): { state: FoodLogState; mealsPlanned: number } {
  const skipOccupied = input.skipOccupiedHour ?? true;
  let next = state;
  let mealsPlanned = 0;

  for (const bundle of input.bundles) {
    const res = planMealBundleForDates(next, {
      dates: input.dates,
      bundle,
      skipOccupiedHour: skipOccupied,
    });
    next = res.state;
    mealsPlanned += res.mealsPlanned;
  }

  return { state: next, mealsPlanned };
}

/**
 * Picks the most frequent bundle per meal slot (distinct title & hour) and plans them
 * onto every date in `dates`, skipping hours that already have entries so existing logs stay intact.
 */
export function planRoutineForDates(
  state: FoodLogState,
  input: {
    dates: readonly DateKey[];
    bundles?: readonly FrequentMealBundle[];
  },
): { state: FoodLogState; mealsPlanned: number } {
  const sourceBundles = input.bundles ?? extractFrequentMeals(state, 12);
  const chosen: FrequentMealBundle[] = [];
  const usedTitles = new Set<string>();
  const usedHours = new Set<Hour>();

  for (const bundle of sourceBundles) {
    if (usedTitles.has(bundle.title) || usedHours.has(bundle.typicalHour)) continue;
    usedTitles.add(bundle.title);
    usedHours.add(bundle.typicalHour);
    chosen.push(bundle);
  }

  let next = state;
  let mealsPlanned = 0;

  for (const date of input.dates) {
    for (const bundle of chosen) {
      if (next.entries.some((e) => e.date === date && e.hour === bundle.typicalHour)) {
        continue;
      }
      const res = planMealBundle(next, { date, bundle });
      next = res.state;
      mealsPlanned += 1;
    }
  }

  return { state: next, mealsPlanned };
}

export function confirmEntriesEaten(state: FoodLogState, entryIds: readonly string[]): FoodLogState {
  if (entryIds.length === 0) return state;
  const toConfirm = new Set(entryIds);
  return {
    ...state,
    entries: state.entries.map((entry) => {
      if (!toConfirm.has(entry.id)) return entry;
      return { ...entry, status: "eaten" };
    }),
  };
}

export function confirmHourEaten(state: FoodLogState, date: DateKey, hour: Hour): FoodLogState {
  const ids = state.entries
    .filter((e) => e.date === date && e.hour === hour && e.status === "planned")
    .map((e) => e.id);
  return confirmEntriesEaten(state, ids);
}

export type CsvImportClearMode = "clear-imported-days" | "merge" | "clear-all";

export type CsvImportResult = {
  state: FoodLogState;
  importedCount: number;
  importedDays: number;
  clearedDays: number;
};

function makeImportedFoodId(name: string): string {
  const slug = normalizePolish(name)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return `mf-${slug || "item"}`;
}

function makeImportedServingId(label: string, grams: number): string {
  const trimmed = label.trim().toLowerCase();
  if ((trimmed === "g" || trimmed === "gram" || trimmed === "grams") && Math.abs(grams - 1) < 0.01) {
    return "g";
  }
  const slug = normalizePolish(trimmed)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return slug ? `srv-${slug}` : "serving";
}

export type CsvImportProgress = {
  phase: "preparing" | "importing" | "saving";
  processed: number;
  total: number;
  fraction: number;
};

export type PreparedMacroFactorImport = {
  mode: CsvImportClearMode;
  importedDates: ReadonlySet<DateKey>;
  importedEntries: readonly FoodEntry[];
  importedRecents: readonly RecentFood[];
};

function upsertRecentIntoMap(
  recentMap: Map<string, RecentFood>,
  food: FoodItem,
  servingId: string,
  amount: number,
  nowIso: string,
): void {
  const existing = recentMap.get(food.id);
  const keepExistingDetails = existing ? existing.lastUsedAt.localeCompare(nowIso) > 0 : false;
  const nextItem: RecentFood =
    keepExistingDetails && existing
      ? {
          ...existing,
          useCount: existing.useCount + 1,
        }
      : {
          food,
          lastServingId: servingId,
          lastAmount: amount,
          lastUsedAt: nowIso,
          useCount: (existing?.useCount ?? 0) + 1,
        };
  recentMap.set(food.id, nextItem);
}

function buildExistingMergeCounts(entries: readonly FoodEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const sig = `${entry.date}|${entry.hour}|${entry.foodId}|${Math.round(entry.totalGrams * 10)}|${Math.round(entry.kcal)}`;
    counts.set(sig, (counts.get(sig) ?? 0) + 1);
  }
  return counts;
}

function buildImportedRow(
  row: ParsedMacroFactorRow,
  index: number,
  existingCounts: Map<string, number> | null,
): { entry: FoodEntry; food: FoodItem; servingId: string; amount: number; loggedAt: string } | null {
  const foodId = makeImportedFoodId(row.name);
  if (existingCounts) {
    const sig = `${row.date}|${row.hour}|${foodId}|${Math.round(row.totalGrams * 10)}|${Math.round(row.kcal)}`;
    const remaining = existingCounts.get(sig) ?? 0;
    if (remaining > 0) {
      existingCounts.set(sig, remaining - 1);
      return null;
    }
  }

  const servingId = makeImportedServingId(row.servingLabel, row.servingGrams);
  const factor = row.totalGrams > 0 ? 100 / row.totalGrams : 1;
  const per100g: Macros = {
    kcal: Math.min(10_000, roundKcal(Math.max(0, Number.isFinite(row.kcal * factor) ? row.kcal * factor : 0))),
    protein: Math.min(1000, roundMacro(Math.max(0, Number.isFinite(row.protein * factor) ? row.protein * factor : 0))),
    fat: Math.min(1000, roundMacro(Math.max(0, Number.isFinite(row.fat * factor) ? row.fat * factor : 0))),
    carbs: Math.min(1000, roundMacro(Math.max(0, Number.isFinite(row.carbs * factor) ? row.carbs * factor : 0))),
    ...(row.fiber !== undefined
      ? {
          fiber: Math.min(1000, roundMacro(Math.max(0, Number.isFinite(row.fiber * factor) ? row.fiber * factor : 0))),
        }
      : {}),
    ...(row.alcohol !== undefined
      ? {
          alcohol: Math.min(
            1000,
            roundMacro(Math.max(0, Number.isFinite(row.alcohol * factor) ? row.alcohol * factor : 0)),
          ),
        }
      : {}),
  };
  const servings: ServingOption[] = [{ id: servingId, label: row.servingLabel, grams: row.servingGrams }];
  if (servingId !== "g") {
    servings.push({ id: "g", label: "g", grams: 1 });
  }

  const food: FoodItem = {
    id: foodId,
    name: row.name,
    source: "custom",
    per100g,
    servings,
    defaultServingId: servingId,
    defaultAmount: row.amount,
  };

  const [yStr, mStr, dStr] = row.date.split("-");
  const [hhStr, mmStr] = row.time.split(":");
  const localDate = new Date(
    Number(yStr),
    Number(mStr) - 1,
    Number(dStr),
    Number(hhStr) || row.hour,
    Number(mmStr) || 0,
    0,
    index % 1000,
  );
  const loggedAt = Number.isNaN(localDate.getTime())
    ? `${row.date}T${row.time}:00.${String(index % 1000).padStart(3, "0")}Z`
    : localDate.toISOString();

  const entry: FoodEntry = {
    id: generateId("imp"),
    date: row.date,
    hour: row.hour,
    status: "eaten",
    foodId,
    name: row.name,
    source: "custom",
    servingId,
    servingLabel: row.servingLabel,
    servingGrams: row.servingGrams,
    amount: row.amount,
    totalGrams: row.totalGrams,
    kcal: row.kcal,
    protein: row.protein,
    fat: row.fat,
    carbs: row.carbs,
    ...(row.fiber !== undefined ? { fiber: row.fiber } : {}),
    ...(row.alcohol !== undefined ? { alcohol: row.alcohol } : {}),
    loggedAt,
  };

  return { entry, food, servingId, amount: row.amount, loggedAt };
}

/**
 * Applies a prepared MacroFactor CSV import onto the current food log state.
 */
export function applyPreparedMacroFactorImport(
  state: FoodLogState,
  prepared: PreparedMacroFactorImport,
): CsvImportResult {
  const { mode, importedDates, importedEntries, importedRecents } = prepared;
  if (importedDates.size === 0 && importedEntries.length === 0) {
    return { state, importedCount: 0, importedDays: 0, clearedDays: 0 };
  }

  let baseEntries: FoodEntry[];
  let clearedDays = 0;
  const removedPhotoIds = new Set<string>();
  const recentMap = new Map<string, RecentFood>();

  if (mode === "clear-all") {
    clearedDays = new Set(state.entries.map((e) => e.date)).size;
    for (const entry of state.entries) {
      if (entry.photoId) removedPhotoIds.add(entry.photoId);
    }
    baseEntries = [];
  } else if (mode === "clear-imported-days") {
    const overlappingDates = new Set<DateKey>();
    baseEntries = [];
    for (const entry of state.entries) {
      if (importedDates.has(entry.date)) {
        overlappingDates.add(entry.date);
        if (entry.photoId) removedPhotoIds.add(entry.photoId);
      } else {
        baseEntries.push(entry);
      }
    }
    clearedDays = overlappingDates.size;
    for (const r of state.recents) recentMap.set(r.food.id, r);
  } else {
    baseEntries = [...state.entries];
    for (const r of state.recents) recentMap.set(r.food.id, r);
  }

  for (const incoming of importedRecents) {
    const existing = recentMap.get(incoming.food.id);
    if (!existing) {
      recentMap.set(incoming.food.id, incoming);
    } else {
      const keepExistingDetails = existing.lastUsedAt.localeCompare(incoming.lastUsedAt) > 0;
      recentMap.set(
        incoming.food.id,
        keepExistingDetails
          ? { ...existing, useCount: existing.useCount + incoming.useCount }
          : { ...incoming, useCount: existing.useCount + incoming.useCount },
      );
    }
  }

  const nextRecents = [...recentMap.values()]
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, MAX_RECENTS);

  const nextEntries = [...baseEntries, ...importedEntries];
  const nextFoodPhotos = pruneOrphanFoodPhotos(state.foodPhotos, nextEntries, removedPhotoIds);

  return {
    state: {
      ...state,
      entries: nextEntries,
      ...(nextFoodPhotos !== state.foodPhotos ? { foodPhotos: nextFoodPhotos } : {}),
      recents: nextRecents,
      ...(mode === "clear-all" ? { hiddenMealSignatures: [] } : {}),
    },
    importedCount: importedEntries.length,
    importedDays: new Set(importedEntries.map((e) => e.date)).size,
    clearedDays,
  };
}

/**
 * Prepares parsed MacroFactor CSV rows asynchronously in chunks, yielding control to the UI
 * between chunks so large imports (10k+ rows) can display smooth progress without freezing.
 */
export async function prepareMacroFactorImportAsync(
  existingEntries: readonly FoodEntry[],
  rows: readonly ParsedMacroFactorRow[],
  mode: CsvImportClearMode,
  options?: {
    chunkSize?: number;
    onProgress?: (progress: CsvImportProgress) => void;
    yieldToUi?: () => Promise<void>;
  },
): Promise<PreparedMacroFactorImport> {
  const total = rows.length;
  const yieldToUi = options?.yieldToUi ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const chunkSize = Math.max(50, options?.chunkSize ?? 500);
  const emit = options?.onProgress;

  if (total === 0) {
    return {
      mode,
      importedDates: new Set<DateKey>(),
      importedEntries: [],
      importedRecents: [],
    };
  }

  emit?.({ phase: "preparing", processed: 0, total, fraction: 0.02 });
  await yieldToUi();

  const importedDates = new Set<DateKey>(rows.map((r) => r.date));
  const sortedRows = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const existingCounts = mode === "merge" ? buildExistingMergeCounts(existingEntries) : null;

  const importedEntries: FoodEntry[] = [];
  const importedRecentMap = new Map<string, RecentFood>();

  for (let start = 0; start < sortedRows.length; start += chunkSize) {
    const end = Math.min(sortedRows.length, start + chunkSize);
    for (let i = start; i < end; i += 1) {
      const built = buildImportedRow(sortedRows[i]!, i, existingCounts);
      if (!built) continue;
      importedEntries.push(built.entry);
      upsertRecentIntoMap(importedRecentMap, built.food, built.servingId, built.amount, built.loggedAt);
    }
    emit?.({
      phase: "importing",
      processed: end,
      total,
      fraction: 0.05 + (end / total) * 0.85,
    });
    await yieldToUi();
  }

  emit?.({ phase: "saving", processed: total, total, fraction: 0.94 });
  await yieldToUi();

  return {
    mode,
    importedDates,
    importedEntries,
    importedRecents: [...importedRecentMap.values()],
  };
}

/**
 * Imports parsed MacroFactor CSV rows into the food log.
 * Supports clearing only overlapping dates ("clear-imported-days"), merging alongside existing entries ("merge"),
 * or clearing all existing logs before import ("clear-all").
 */
export function importMacroFactorRows(
  state: FoodLogState,
  rows: readonly ParsedMacroFactorRow[],
  mode: CsvImportClearMode,
): CsvImportResult {
  if (rows.length === 0) {
    return { state, importedCount: 0, importedDays: 0, clearedDays: 0 };
  }

  const importedDates = new Set<DateKey>(rows.map((r) => r.date));
  const sortedRows = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  const existingCounts = mode === "merge" ? buildExistingMergeCounts(state.entries) : null;
  const importedEntries: FoodEntry[] = [];
  const importedRecentMap = new Map<string, RecentFood>();

  for (let i = 0; i < sortedRows.length; i += 1) {
    const built = buildImportedRow(sortedRows[i]!, i, existingCounts);
    if (!built) continue;
    importedEntries.push(built.entry);
    upsertRecentIntoMap(importedRecentMap, built.food, built.servingId, built.amount, built.loggedAt);
  }

  return applyPreparedMacroFactorImport(state, {
    mode,
    importedDates,
    importedEntries,
    importedRecents: [...importedRecentMap.values()],
  });
}

export function mergeSyncedWeightEntries(
  state: FoodLogState,
  incoming: readonly WeightEntry[],
  options?: { syncedAt?: string; replaceWindow?: WeightReplaceWindow },
): FoodLogState {
  return {
    ...state,
    weightEntries: mergeWeightEntries(
      state.weightEntries,
      incoming,
      options?.replaceWindow ? { replaceWindow: options.replaceWindow } : undefined,
    ),
    ...(options?.syncedAt ? { healthConnectLastSyncedAt: options.syncedAt } : {}),
  };
}

export function mergeSyncedBodyCompositionEntries(
  state: FoodLogState,
  input: {
    bodyFatEntries?: readonly BodyFatEntry[];
    leanBodyMassEntries?: readonly LeanBodyMassEntry[];
    replaceBodyFatWindow?: WeightReplaceWindow;
    replaceLeanMassWindow?: WeightReplaceWindow;
    syncedAt?: string;
  },
): FoodLogState {
  return {
    ...state,
    ...(input.bodyFatEntries !== undefined
      ? {
          bodyFatEntries: mergeBodyFatEntries(
            state.bodyFatEntries,
            input.bodyFatEntries,
            input.replaceBodyFatWindow ? { replaceWindow: input.replaceBodyFatWindow } : undefined,
          ),
        }
      : {}),
    ...(input.leanBodyMassEntries !== undefined
      ? {
          leanBodyMassEntries: mergeLeanBodyMassEntries(
            state.leanBodyMassEntries,
            input.leanBodyMassEntries,
            input.replaceLeanMassWindow ? { replaceWindow: input.replaceLeanMassWindow } : undefined,
          ),
        }
      : {}),
    ...(input.syncedAt ? { healthConnectLastSyncedAt: input.syncedAt } : {}),
  };
}

function resolveManualReadingTimestamp(input: { date?: DateKey; recordedAt?: string }): {
  date: DateKey;
  recordedAt: string;
} {
  const candidateIso = input.recordedAt ?? (input.date ? `${input.date}T12:00:00.000Z` : new Date().toISOString());
  const parsedDateObj = new Date(candidateIso);
  const recordedAt = Number.isNaN(parsedDateObj.getTime()) ? new Date().toISOString() : candidateIso;
  const date = input.date ?? toDateKey(Number.isNaN(parsedDateObj.getTime()) ? new Date() : parsedDateObj);
  return { date, recordedAt };
}

export function logManualWeight(
  state: FoodLogState,
  input: {
    weightKg: number;
    date?: DateKey;
    recordedAt?: string;
    id?: string;
  },
): { state: FoodLogState; entry: WeightEntry } {
  const safeWeight = Number.isFinite(input.weightKg) ? input.weightKg : 75;
  const { date, recordedAt } = resolveManualReadingTimestamp(input);
  const clampedKg = roundWeightKg(Math.max(20, Math.min(400, safeWeight)));
  const entry: WeightEntry = {
    id: input.id ?? generateId("weight"),
    date,
    recordedAt,
    weightKg: clampedKg,
    source: "manual",
  };
  return {
    entry,
    state: {
      ...state,
      weightEntries: mergeWeightEntries(state.weightEntries, [entry]),
    },
  };
}

export function logManualBodyFat(
  state: FoodLogState,
  input: {
    percentage: number;
    date?: DateKey;
    recordedAt?: string;
    id?: string;
  },
): { state: FoodLogState; entry: BodyFatEntry } {
  const safePct = Number.isFinite(input.percentage) ? input.percentage : 18;
  const { date, recordedAt } = resolveManualReadingTimestamp(input);
  const clampedPct = roundBodyFatPct(Math.max(1, Math.min(75, safePct)));
  const entry: BodyFatEntry = {
    id: input.id ?? generateId("bodyfat"),
    date,
    recordedAt,
    percentage: clampedPct,
    source: "manual",
  };
  return {
    entry,
    state: {
      ...state,
      bodyFatEntries: mergeBodyFatEntries(state.bodyFatEntries, [entry]),
    },
  };
}

export function setHealthConnectEnabled(state: FoodLogState, enabled: boolean): FoodLogState {
  return {
    ...state,
    healthConnectEnabled: enabled,
  };
}

export function setLiveActivityEnabled(state: FoodLogState, enabled: boolean): FoodLogState {
  return {
    ...state,
    liveActivityEnabled: enabled,
  };
}

export function setDayFlag(state: FoodLogState, date: DateKey, flag: DayLogFlag | null): FoodLogState {
  const existing = state.dayFlags[date];
  if (flag === null) {
    if (existing === undefined) return state;
    const next = { ...state.dayFlags };
    delete next[date];
    return { ...state, dayFlags: next };
  }
  if (existing === flag) return state;
  return {
    ...state,
    dayFlags: {
      ...state.dayFlags,
      [date]: flag,
    },
  };
}

export function dismissWeeklyReview(state: FoodLogState, weekKey: DateKey): FoodLogState {
  if (state.lastDismissedReviewWeekKey === weekKey) return state;
  return {
    ...state,
    lastDismissedReviewWeekKey: weekKey,
  };
}

export function claimWeeklyReview(
  state: FoodLogState,
  input: {
    weekKey: DateKey;
    stampIds: readonly WeeklyReviewStampId[];
    claimedAt: string;
    nextWeekFocus?: WeeklyReviewFocusRecord | null;
  },
): FoodLogState {
  const uniqueStampIds = Array.from(new Set(input.stampIds));
  const nextClaim: WeeklyReviewClaimRecord = {
    weekKey: input.weekKey,
    claimedAt: input.claimedAt,
    stampIds: uniqueStampIds,
  };
  const nextClaims: Record<DateKey, WeeklyReviewClaimRecord> = {
    ...(state.weeklyReviewClaims ?? {}),
    [input.weekKey]: nextClaim,
  };
  const nextFocuses = input.nextWeekFocus
    ? {
        ...(state.weeklyReviewFocuses ?? {}),
        [input.nextWeekFocus.weekKey]: input.nextWeekFocus,
      }
    : state.weeklyReviewFocuses;

  return {
    ...state,
    weeklyReviewClaims: nextClaims,
    ...(nextFocuses ? { weeklyReviewFocuses: nextFocuses } : {}),
    lastDismissedReviewWeekKey: input.weekKey,
  };
}

export function setLeaderboardSettings(
  state: FoodLogState,
  input: { optIn: boolean; alias?: string; ownerId?: string; clearAlias?: boolean },
): FoodLogState {
  const nextOptIn = input.optIn;
  const trimmedAlias = input.alias !== undefined ? input.alias.trim() : undefined;
  let nextAlias: string | undefined;
  if (!nextOptIn && input.clearAlias) {
    nextAlias = undefined;
  } else if (trimmedAlias !== undefined) {
    nextAlias = trimmedAlias.length > 0 ? trimmedAlias : undefined;
  } else {
    nextAlias = state.leaderboardAlias;
  }

  let nextOwnerId: string | undefined;
  if (nextOptIn) {
    const trimmedOwnerId = input.ownerId !== undefined ? input.ownerId.trim() : undefined;
    nextOwnerId =
      trimmedOwnerId !== undefined
        ? trimmedOwnerId.length > 0
          ? trimmedOwnerId
          : undefined
        : state.leaderboardOwnerId;
  } else {
    nextOwnerId = undefined;
  }

  if (
    state.leaderboardOptIn === nextOptIn &&
    state.leaderboardAlias === nextAlias &&
    state.leaderboardOwnerId === nextOwnerId
  ) {
    return state;
  }

  const next: FoodLogState = {
    ...state,
    leaderboardOptIn: nextOptIn,
  };
  if (nextAlias !== undefined) {
    next.leaderboardAlias = nextAlias;
  } else {
    delete next.leaderboardAlias;
  }
  if (nextOwnerId !== undefined) {
    next.leaderboardOwnerId = nextOwnerId;
  } else {
    delete next.leaderboardOwnerId;
  }
  return next;
}

export function syncWeightToGoalPlan(state: FoodLogState, weightKg: number, todayKey: DateKey): FoodLogState {
  if (!state.goalPlan || !Number.isFinite(weightKg)) return state;
  const clamped = roundWeightKg(Math.max(30, Math.min(300, weightKg)));
  const macroMode = resolveGoalPlanMacroMode(state.goalPlan, state.targets);
  const existingSchedule = state.targets.dayBudgetSchedule ?? state.goalPlan.plannedTargets.dayBudgetSchedule;
  const existingFiber = state.targets.fiber ?? state.goalPlan.plannedTargets.fiber;
  const updatedPlan = computeGoalPlan({
    currentWeightKg: clamped,
    targetWeightKg: state.goalPlan.targetWeightKg,
    startDate: todayKey,
    targetDate: state.goalPlan.targetDate,
    todayKey,
    priority: state.goalPlan.priority,
    activityLevel: state.goalPlan.activityLevel,
    macroMode,
    ...(state.goalPlan.macroPercents ? { macroPercents: state.goalPlan.macroPercents } : {}),
    ...(macroMode === "custom" ? { customTargets: state.targets } : {}),
    ...(existingFiber !== undefined ? { customFiber: existingFiber } : {}),
    ...(existingSchedule ? { dayBudgetSchedule: existingSchedule } : {}),
  });
  return {
    ...state,
    goalPlan: updatedPlan,
    targets: { ...updatedPlan.plannedTargets },
  };
}

export type LogBowelEntryInput = {
  date: DateKey;
  hour: Hour;
  minute?: number;
  bristolType: BristolType;
  volume?: BowelVolume;
  urgency?: BowelUrgency;
  symptoms?: BowelSymptom[];
  blood?: boolean;
  mucus?: boolean;
  note?: string;
  id?: string;
};

export type BowelEntryUpdatePatch = Partial<Omit<BowelEntry, "id" | "createdAt">>;

function normalizeBowelMinute(minute: number | undefined): number | undefined {
  if (minute === undefined || !Number.isFinite(minute)) return undefined;
  return Math.max(0, Math.min(59, Math.floor(minute)));
}

function normalizeBowelNote(note: string | undefined): string | undefined {
  if (note === undefined) return undefined;
  const trimmed = note.trim().slice(0, 300);
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeBowelSymptoms(symptoms: readonly BowelSymptom[] | undefined): BowelSymptom[] | undefined {
  if (!symptoms || symptoms.length === 0) return undefined;
  const unique = Array.from(new Set(symptoms));
  return unique.length > 0 ? unique : undefined;
}

export function bowelEntriesForDate(state: FoodLogState, date: DateKey): BowelEntry[] {
  return state.bowelEntries.filter((entry) => entry.date === date).sort(compareBowelEntries);
}

export function logBowelEntry(
  state: FoodLogState,
  input: LogBowelEntryInput,
  nowIso?: string,
): { state: FoodLogState; entry: BowelEntry } {
  const timestamp = nowIso ?? new Date().toISOString();
  const minute = normalizeBowelMinute(input.minute);
  const symptoms = normalizeBowelSymptoms(input.symptoms);
  const note = normalizeBowelNote(input.note);

  const entry: BowelEntry = {
    id: input.id ?? generateId("bowel"),
    date: input.date,
    hour: input.hour,
    ...(minute !== undefined ? { minute } : {}),
    bristolType: input.bristolType,
    ...(input.volume !== undefined ? { volume: input.volume } : {}),
    ...(input.urgency !== undefined ? { urgency: input.urgency } : {}),
    ...(symptoms !== undefined ? { symptoms } : {}),
    ...(input.blood === true ? { blood: true } : {}),
    ...(input.mucus === true ? { mucus: true } : {}),
    ...(note !== undefined ? { note } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  return {
    entry,
    state: {
      ...state,
      bowelEntries: [...state.bowelEntries, entry],
    },
  };
}

export function updateBowelEntry(
  state: FoodLogState,
  id: string,
  patch: BowelEntryUpdatePatch,
  nowIso?: string,
): FoodLogState {
  const existingIndex = state.bowelEntries.findIndex((entry) => entry.id === id);
  if (existingIndex === -1) return state;

  const timestamp = patch.updatedAt ?? nowIso ?? new Date().toISOString();

  return {
    ...state,
    bowelEntries: state.bowelEntries.map((entry) => {
      if (entry.id !== id) return entry;
      const minute = "minute" in patch ? normalizeBowelMinute(patch.minute) : entry.minute;
      const volume = "volume" in patch ? patch.volume : entry.volume;
      const urgency = "urgency" in patch ? patch.urgency : entry.urgency;
      const symptoms = "symptoms" in patch ? normalizeBowelSymptoms(patch.symptoms) : entry.symptoms;
      const blood = "blood" in patch ? (patch.blood === true ? true : undefined) : entry.blood;
      const mucus = "mucus" in patch ? (patch.mucus === true ? true : undefined) : entry.mucus;
      const note = "note" in patch ? normalizeBowelNote(patch.note) : entry.note;

      return {
        id: entry.id,
        date: patch.date ?? entry.date,
        hour: patch.hour ?? entry.hour,
        ...(minute !== undefined ? { minute } : {}),
        bristolType: patch.bristolType ?? entry.bristolType,
        ...(volume !== undefined ? { volume } : {}),
        ...(urgency !== undefined ? { urgency } : {}),
        ...(symptoms !== undefined ? { symptoms } : {}),
        ...(blood !== undefined ? { blood } : {}),
        ...(mucus !== undefined ? { mucus } : {}),
        ...(note !== undefined ? { note } : {}),
        createdAt: entry.createdAt,
        updatedAt: timestamp,
      };
    }),
  };
}

export function deleteBowelEntry(state: FoodLogState, id: string): FoodLogState {
  if (!state.bowelEntries.some((entry) => entry.id === id)) return state;
  return {
    ...state,
    bowelEntries: state.bowelEntries.filter((entry) => entry.id !== id),
  };
}

export function setShowBowelTracking(state: FoodLogState, enabled: boolean): FoodLogState {
  if (state.showBowelTracking === enabled) return state;
  return {
    ...state,
    showBowelTracking: enabled,
  };
}

function isSameDashboardLayout(a: DashboardLayout, b: DashboardLayout): boolean {
  return (
    a.order.length === b.order.length &&
    a.hidden.length === b.hidden.length &&
    a.order.every((id, index) => id === b.order[index]) &&
    a.hidden.every((id, index) => id === b.hidden[index])
  );
}

export function setDashboardLayout(state: FoodLogState, layout: DashboardLayout): FoodLogState {
  const next = normalizeDashboardLayout(layout);
  if (isSameDashboardLayout(state.dashboardLayout, next)) return state;
  return {
    ...state,
    dashboardLayout: next,
  };
}

export function setDashboardCardVisible(state: FoodLogState, cardId: DashboardCardId, visible: boolean): FoodLogState {
  return setDashboardLayout(state, setDashboardCardVisibleLayout(state.dashboardLayout, cardId, visible));
}

export function reorderDashboardCards(state: FoodLogState, fromIndex: number, toIndex: number): FoodLogState {
  return setDashboardLayout(state, reorderDashboardCardsLayout(state.dashboardLayout, fromIndex, toIndex));
}

export function moveDashboardCard(
  state: FoodLogState,
  cardId: DashboardCardId,
  direction: "up" | "down",
): FoodLogState {
  return setDashboardLayout(state, moveDashboardCardLayout(state.dashboardLayout, cardId, direction));
}

export function resetDashboardLayout(state: FoodLogState): FoodLogState {
  return setDashboardLayout(state, DEFAULT_DASHBOARD_LAYOUT);
}

// ---------------------------------------------------------------------------
// Meal Medals & Collector XP Engine (Spec 0181)
// ---------------------------------------------------------------------------

export function setShowMealMedals(state: FoodLogState, value: boolean): FoodLogState {
  if (state.showMealMedals === value) return state;
  return {
    ...state,
    showMealMedals: value,
  };
}

export type EvaluateMealMedalsForSaveInput = {
  date: DateKey;
  hour: Hour;
  todayKey?: DateKey;
  aiMealGroupId?: string | null;
  isAiPhoto?: boolean;
  isRecipe?: boolean;
  hasLocation?: boolean;
  isNewFood30d?: boolean;
  isHabitualCombo?: boolean;
  nowIso: string;
  randomFn?: () => number;
};

export type EvaluateMealMedalsForSaveResult = {
  state: FoodLogState;
  award: MealMedalAward | null;
  xpGained: number;
  leaguePromoted: LeagueProgress | null;
};

function buildSlotComboSignature(entries: readonly FoodEntry[]): string {
  return Array.from(new Set(entries.map((e) => e.foodId)))
    .sort()
    .join("|");
}

function countWholeMealsOnDate(dayEatenEntries: readonly FoodEntry[]): number {
  const bySlot = new Map<string, FoodEntry[]>();
  for (const entry of dayEatenEntries) {
    const key = entry.mealId ? `meal:${entry.mealId}` : `hour:${entry.hour}`;
    const list = bySlot.get(key);
    if (list) {
      list.push(entry);
    } else {
      bySlot.set(key, [entry]);
    }
  }
  let count = 0;
  for (const slotEntries of bySlot.values()) {
    const kcal = slotEntries.reduce((sum, e) => sum + e.kcal, 0);
    const distinctItemCount = new Set(slotEntries.map((e) => e.foodId)).size;
    const isAiPhoto = slotEntries.some((e) => e.aiRecognized === true || e.photoId !== undefined);
    if (isWholeMealEligible({ kcal, distinctItemCount, isAiPhoto })) {
      count += 1;
    }
  }
  return count;
}

function detectNovelFood30d(
  allEntries: readonly FoodEntry[],
  slotEntries: readonly FoodEntry[],
  date: DateKey,
): boolean {
  const windowStart = shiftDateKey(date, -30);
  const windowEnd = shiftDateKey(date, -1);
  const recentFoodIds = new Set<string>();
  for (const entry of allEntries) {
    if ((entry.status ?? "eaten") !== "eaten") continue;
    if (entry.date >= windowStart && entry.date <= windowEnd) {
      recentFoodIds.add(entry.foodId);
    }
  }
  return slotEntries.some((entry) => !recentFoodIds.has(entry.foodId));
}

function detectHabitualCombo(
  allEntries: readonly FoodEntry[],
  slotEntries: readonly FoodEntry[],
  date: DateKey,
): boolean {
  const targetSig = buildSlotComboSignature(slotEntries);
  if (!targetSig) return false;
  const priorSlots = new Map<string, FoodEntry[]>();
  for (const entry of allEntries) {
    if ((entry.status ?? "eaten") !== "eaten") continue;
    if (entry.date >= date) continue;
    const key = entry.mealId ? `${entry.date}:meal:${entry.mealId}` : `${entry.date}:hour:${entry.hour}`;
    const list = priorSlots.get(key);
    if (list) {
      list.push(entry);
    } else {
      priorSlots.set(key, [entry]);
    }
  }
  let matches = 0;
  for (const entries of priorSlots.values()) {
    if (buildSlotComboSignature(entries) === targetSig) {
      matches += 1;
      if (matches >= 2) return true;
    }
  }
  return false;
}

export function evaluateMealMedalsForSave(
  state: FoodLogState,
  input: EvaluateMealMedalsForSaveInput,
): EvaluateMealMedalsForSaveResult {
  const dayEatenEntries = state.entries.filter((e) => e.date === input.date && (e.status ?? "eaten") === "eaten");
  const trimmedGroupId = input.aiMealGroupId?.trim() || null;
  let slotEntries = trimmedGroupId
    ? dayEatenEntries.filter((e) => e.mealId === trimmedGroupId)
    : dayEatenEntries.filter((e) => e.hour === input.hour);
  if (trimmedGroupId && slotEntries.length === 0) {
    slotEntries = dayEatenEntries.filter((e) => e.hour === input.hour);
  }
  if (slotEntries.length === 0) {
    return { state, award: null, xpGained: 0, leaguePromoted: null };
  }

  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;
  for (const entry of slotEntries) {
    kcal += entry.kcal;
    protein += entry.protein;
    fat += entry.fat;
    carbs += entry.carbs;
    fiber += entry.fiber ?? 0;
  }

  const distinctItemCount = new Set(slotEntries.map((e) => e.foodId)).size;
  const isAiPhoto = input.isAiPhoto ?? slotEntries.some((e) => e.aiRecognized === true || e.photoId !== undefined);
  const isCustomRecipe = input.isRecipe ?? slotEntries.some((e) => e.foodId.startsWith("recipe:"));
  const hasLocation = input.hasLocation ?? slotEntries.some((e) => e.location !== undefined);
  const hasNovelFood30d = input.isNewFood30d ?? detectNovelFood30d(state.entries, slotEntries, input.date);
  const isSignatureDish = input.isHabitualCombo ?? detectHabitualCombo(state.entries, slotEntries, input.date);
  const wholeMealsTodayCount = countWholeMealsOnDate(dayEatenEntries);

  const nutriInput = aggregateMealNutriScoreInput(slotEntries);
  const effectiveNutriSystem = state.nutriScoreSystem === "off" ? DEFAULT_NUTRI_SCORE_SYSTEM : state.nutriScoreSystem;
  const nutriScoreGrade = computeMealNutriScore(nutriInput, effectiveNutriSystem)?.grade ?? null;
  const glycemicLoad = computeMealGlycemicSummary(slotEntries)?.mealGL ?? null;
  const mealLabel = slotEntries.find((e) => e.mealLabel)?.mealLabel ?? slotEntries[0]?.name;

  const rollRes = evaluateMealMedalRoll({
    state: state.mealMedals,
    date: input.date,
    hour: input.hour,
    aiMealGroupId: trimmedGroupId,
    kcal,
    protein,
    fat,
    carbs,
    fiber,
    distinctItemCount,
    rawIngredientCount: distinctItemCount,
    isAiPhoto,
    isCustomRecipe,
    hasLocation,
    hasNovelFood30d,
    isSignatureDish,
    wholeMealsTodayCount,
    nutriScoreGrade,
    glycemicLoad,
    mealLabel,
    loggedAtIso: input.nowIso,
    ...(input.randomFn ? { randomFn: input.randomFn } : {}),
  });

  let nextMedalState = rollRes.state;
  let totalXpGained = rollRes.xpGained;
  let leaguePromoted: LeagueProgress | null = rollRes.leaguePromoted;
  const sameSaveHabitBreakdown: XpBreakdownItem[] = [];

  // Daily High-Fiber bonus (once per calendar date)
  const dayFiberGrams = dayEatenEntries.reduce((sum, e) => sum + (e.fiber ?? 0), 0);
  const dayFiberTarget = getTargetsForDate(input.date, state.targets).fiber ?? null;
  const fiberRes = evaluateDailyFiberXp(nextMedalState, {
    date: input.date,
    totalFiberGrams: dayFiberGrams,
    fiberGoalGrams: dayFiberTarget,
    nowIso: input.nowIso,
  });
  nextMedalState = fiberRes.state;
  totalXpGained += fiberRes.xpGained;
  if (fiberRes.xpGained > 0) {
    sameSaveHabitBreakdown.push({
      reason: "daily-fiber",
      label: "High-Fiber Day",
      xp: fiberRes.xpGained,
    });
  }
  if (fiberRes.leaguePromoted) {
    leaguePromoted = fiberRes.leaguePromoted;
  }

  // Alcohol-free streak milestones (opt-in, evaluated as of today so past edits never double-pay)
  if (state.showAlcohol) {
    const isoDatePart = input.nowIso.slice(0, 10);
    const asOfDate: DateKey =
      input.todayKey ??
      (isValidCalendarDateKey(isoDatePart) ? (isoDatePart as DateKey) : toDateKey(new Date(input.nowIso)));
    const alcSummary = computeAlcoholFreeStreak(
      state.entries,
      state.dayFlags,
      asOfDate,
      state.alcoholTrackingStartDate,
    );
    const prevAlcSummary = computeAlcoholFreeStreak(
      state.entries,
      state.dayFlags,
      shiftDateKey(asOfDate, -1),
      state.alcoholTrackingStartDate,
    );
    const streakStartDate = alcSummary.currentStreakStart;
    const alcRes = evaluateAlcoholStreakXp(nextMedalState, {
      date: asOfDate,
      currentStreak: alcSummary.currentStreak,
      previousLongestStreak: prevAlcSummary.longestStreak,
      seasonKey: getSeasonKey(asOfDate),
      showAlcohol: state.showAlcohol,
      nowIso: input.nowIso,
      streakStartDate,
    });
    nextMedalState = alcRes.state;
    totalXpGained += alcRes.xpGained;
    if (alcRes.breakdown.length > 0) {
      sameSaveHabitBreakdown.push(...alcRes.breakdown);
    }
    if (alcRes.leaguePromoted) {
      leaguePromoted = alcRes.leaguePromoted;
    }
  }

  let finalAward = rollRes.award;
  if (finalAward && sameSaveHabitBreakdown.length > 0) {
    nextMedalState = appendHabitXpToAward(nextMedalState, finalAward.id, sameSaveHabitBreakdown);
    finalAward = nextMedalState.awards.find((a) => a.id === finalAward!.id) ?? finalAward;
  }

  if (nextMedalState === state.mealMedals) {
    return { state, award: finalAward, xpGained: totalXpGained, leaguePromoted };
  }

  return {
    state: {
      ...state,
      mealMedals: nextMedalState,
    },
    award: finalAward,
    xpGained: totalXpGained,
    leaguePromoted,
  };
}

export function evaluateActivityXpForDate(
  state: FoodLogState,
  input: {
    date: DateKey;
    steps?: number | null;
    activeKcal?: number | null;
    nowIso: string;
  },
): {
  state: FoodLogState;
  xpGained: number;
  leaguePromoted: LeagueProgress | null;
} {
  const res = evaluateDailyActivityXp(state.mealMedals, input);
  if (res.state === state.mealMedals) {
    return { state, xpGained: 0, leaguePromoted: null };
  }
  return {
    state: {
      ...state,
      mealMedals: res.state,
    },
    xpGained: res.xpGained,
    leaguePromoted: res.leaguePromoted,
  };
}

export function ensureVeteranFounderSeal(state: FoodLogState, nowIso: string, todayDateKey?: DateKey): FoodLogState {
  if (state.mealMedals.founderSealChecked) {
    return state;
  }
  const distinctDates = new Set<DateKey>();
  for (const entry of state.entries) {
    if ((entry.status ?? "eaten") === "eaten") {
      distinctDates.add(entry.date);
    }
  }
  const nextMedals = ensureLegacyFounderSeal(state.mealMedals, distinctDates.size, nowIso, todayDateKey);
  if (nextMedals === state.mealMedals) {
    return state;
  }
  return {
    ...state,
    mealMedals: nextMedals,
  };
}

export function markMealMedalSeen(state: FoodLogState, awardId: string, nowIso?: string): FoodLogState {
  const target = state.mealMedals.awards.find((a) => a.id === awardId);
  if (!target || target.seenAt !== null) {
    return state;
  }
  const timestamp = nowIso ?? new Date().toISOString();
  return {
    ...state,
    mealMedals: {
      ...state.mealMedals,
      awards: state.mealMedals.awards.map((a) => (a.id === awardId ? { ...a, seenAt: timestamp } : a)),
      updatedAt: timestamp,
    },
  };
}
