import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import {
  allocateMacrosFromPercents,
  BAKERS_RECIPE_TEMPLATES,
  computeGoalPlan,
  computeRecipeNutrition,
  DEFAULT_DASHBOARD_CARD_ORDER,
  DEFAULT_DASHBOARD_LAYOUT,
  DEFAULT_HEALTH_PREFERENCES,
  DEFAULT_LOG_FOOD_LOCATION,
  DEFAULT_NUTRI_SCORE_SYSTEM,
  DEFAULT_SHOW_BOWEL_TRACKING,
  DEFAULT_SHOW_GLYCEMIC_INDEX,
  DEFAULT_STANDARD_DRINK_GRAMS,
  DEFAULT_STORE_AI_FOOD_PHOTOS,
  parseMacroFactorCsv,
  parseMealMedalStateDefensive,
  POLISH_FOOD_STAPLES,
  shiftDateKey,
  sumMacros,
  type BakersRecipe,
  type DateKey,
  type FoodEntry,
  type FoodEntryLocation,
  type FoodItem,
  type FoodPhoto,
  type Hour,
  type StandardRecipe,
  type SyncServerRecord,
} from "@diana/contracts";
import { diffFoodLogState } from "../lib/sync/syncDiff";
import { applyServerSyncRecords } from "../lib/sync/syncPull";
import {
  addFoodPhoto,
  applyGoalPlan,
  applyPreparedMacroFactorImport,
  bowelEntriesForDate,
  buildMealBundleFromEntries,
  claimWeeklyReview,
  confirmEntriesEaten,
  confirmHourEaten,
  copyDayWithIds,
  copyEntries,
  copyEntriesWithIds,
  copyHour,
  createInitialFoodLogState,
  dayCaloriesAndPlannedMaps,
  dayCaloriesMap,
  dayMacros,
  dayPlannedCaloriesMap,
  dayPlannedMacros,
  deleteAllFoodPhotos,
  deleteBowelEntry,
  deleteEntries,
  deleteRecipe,
  deleteSavedMeal,
  dismissWeeklyReview,
  eatenMacros,
  ensureVeteranFounderSeal,
  entriesByHour,
  entriesForDate,
  evaluateActivityXpForDate,
  evaluateMealMedalsForSave,
  extractFrequentMeals,
  extractSimilarTimeMealBundles,
  getInferredMealCopySuggestions,
  getRepeatDayOptions,
  groupEntriesByHour,
  hideFrequentMeal,
  importSharedMeal,
  removeFoodPhoto,
  removeFrequentMeals,
  restoreFrequentMeals,
  importMacroFactorRows,
  logBowelEntry,
  logFoodItem,
  logMealBatch,
  logQuickAdd,
  logRecipe,
  monthSummary,
  moveDashboardCard,
  moveEntries,
  moveHour,
  planMealBundle,
  planMealBundleForDates,
  planMealBundlesForDates,
  planRoutineForDates,
  prepareMacroFactorImportAsync,
  plannedMacros,
  reorderDashboardCards,
  resetDashboardLayout,
  restoreEntries,
  saveMeal,
  saveRecipe,
  saveRecipes,
  scaleMealEntries,
  setDashboardCardVisible,
  setDashboardLayout,
  setDayFlag,
  setHealthPreferences,
  setStoreAiFoodPhotos,
  setLogFoodLocation,
  setEntriesLocation,
  setLeaderboardSettings,
  setNutriScoreSystem,
  setShowGlycemicIndex,
  setShowAlcohol,
  setShowBowelTracking,
  setStandardDrinkGrams,
  setAlcoholTrackingStartDate,
  stagedItemsToSavedMealItems,
  syncWeightToGoalPlan,
  toggleAllergen,
  toggleHealthProfile,
  unhideFrequentMeal,
  updateBowelEntry,
  updateEntry,
  updateTargets,
  weekStripDayKcalMap,
  type FoodLogState,
} from "./foodLogEngine";

const STAPLES_BY_ID = new Map(POLISH_FOOD_STAPLES.map((f) => [f.id, f]));

const SAMPLE_MEALS = {
  breakfast: [
    { hour: 8 as Hour, foodId: "pl-skyr-naturalny", servingId: "opak", amount: 1 },
    { hour: 8 as Hour, foodId: "pl-bialko-wpc", servingId: "miarka", amount: 1 },
    { hour: 8 as Hour, foodId: "pl-banan", servingId: "szt", amount: 1 },
    { hour: 8 as Hour, foodId: "pl-borowki", servingId: "g", amount: 80 },
  ],
  lunch: [
    { hour: 13 as Hour, foodId: "pl-piers-kurczaka-pieczona", servingId: "g", amount: 200 },
    { hour: 13 as Hour, foodId: "pl-kasza-gryczana", servingId: "g", amount: 80 },
    { hour: 13 as Hour, foodId: "pl-oliwa-z-oliwek", servingId: "lyzka", amount: 1 },
  ],
  dinner: [
    { hour: 19 as Hour, foodId: "pl-twarog-poltlusty", servingId: "g", amount: 180 },
    { hour: 19 as Hour, foodId: "pl-chleb-zytni", servingId: "kromka", amount: 2 },
  ],
  pierogi: [{ hour: 13 as Hour, foodId: "pl-pierogi-ruskie", servingId: "szt", amount: 10 }],
  eggs: [{ hour: 8 as Hour, foodId: "pl-jajko-kurze", servingId: "szt", amount: 3 }],
} as const;

const SAMPLE_WEEK_SCHEDULE: readonly { dayOffset: number; meals: readonly (keyof typeof SAMPLE_MEALS)[] }[] = [
  { dayOffset: 0, meals: ["breakfast", "lunch", "dinner"] },
  { dayOffset: -1, meals: ["breakfast", "pierogi"] },
  { dayOffset: -2, meals: ["breakfast", "dinner"] },
  { dayOffset: -3, meals: ["lunch"] },
  { dayOffset: -4, meals: ["pierogi", "eggs"] },
  { dayOffset: -5, meals: ["eggs", "dinner"] },
  { dayOffset: -6, meals: ["breakfast", "lunch"] },
];

function seedSampleDaysFixture(state: FoodLogState, today: DateKey): FoodLogState {
  let next = state;
  let tick = Date.parse(`${today}T06:00:00.000Z`);
  for (const { dayOffset, meals } of SAMPLE_WEEK_SCHEDULE) {
    const date = shiftDateKey(today, dayOffset);
    for (const mealKey of meals) {
      for (const item of SAMPLE_MEALS[mealKey]) {
        const food = STAPLES_BY_ID.get(item.foodId);
        if (!food) continue;
        tick += 60_000;
        next = logFoodItem(next, {
          food,
          date,
          hour: item.hour,
          servingId: item.servingId,
          amount: item.amount,
          nowIso: new Date(tick).toISOString(),
        }).state;
      }
    }
  }
  return next;
}

describe("foodLogEngine", () => {
  const skyr = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-skyr-naturalny")!;
  const jajko = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-jajko-kurze")!;

  test("logs foods onto hourly timeline and orders recents most-recent-first", () => {
    let state = createInitialFoodLogState();
    const r1 = logFoodItem(state, {
      food: skyr,
      date: "2026-12-20",
      hour: 8,
      servingId: "opak",
      amount: 1,
      nowIso: "2026-12-20T08:00:00.000Z",
    });
    state = r1.state;

    const r2 = logFoodItem(state, {
      food: jajko,
      date: "2026-12-20",
      hour: 9,
      servingId: "szt",
      amount: 3,
      nowIso: "2026-12-20T09:00:00.000Z",
    });
    state = r2.state;

    assert.equal(state.recents[0]?.food.id, jajko.id);
    assert.equal(state.recents[1]?.food.id, skyr.id);

    // Re-logging skyr moves it back to the top of recents and increments useCount
    const r3 = logFoodItem(state, {
      food: skyr,
      date: "2026-12-20",
      hour: 16,
      servingId: "opak",
      amount: 2,
      nowIso: "2026-12-20T16:00:00.000Z",
    });
    state = r3.state;

    assert.equal(state.recents[0]?.food.id, skyr.id);
    assert.equal(state.recents[0]?.useCount, 2);
    assert.equal(state.recents[0]?.lastAmount, 2);

    const grouped = entriesByHour(state, "2026-12-20");
    assert.equal(grouped.get(8)?.length, 1);
    assert.equal(grouped.get(9)?.length, 1);
    assert.equal(grouped.get(16)?.length, 1);
  });

  test("supports quick calorie entry and records it in recents", () => {
    const initial = createInitialFoodLogState();
    const { state, entry } = logQuickAdd(initial, {
      date: "2026-12-20",
      hour: 12,
      kcal: 450,
      protein: 30,
      fat: 15,
      carbs: 48,
      name: "Obiad stołówka",
    });
    assert.equal(entry.kcal, 450);
    assert.equal(dayMacros(state, "2026-12-20").kcal, 450);
    assert.equal(state.recents[0]?.food.name, "Obiad stołówka");
  });

  test("moves and copies entries on the same day and across days", () => {
    let state = createInitialFoodLogState();
    const { state: s1, entry: e1 } = logFoodItem(state, { food: skyr, date: "2026-12-20", hour: 8, amount: 1 });
    const { state: s2, entry: e2 } = logFoodItem(s1, { food: jajko, date: "2026-12-20", hour: 8, amount: 2 });
    state = s2;

    const beforeKcal = dayMacros(state, "2026-12-20").kcal;

    // Move e1 from 08:00 to 15:00 same day -> total day kcal unchanged
    state = moveEntries(state, [e1.id], "2026-12-20", 15);
    assert.equal(dayMacros(state, "2026-12-20").kcal, beforeKcal);
    assert.equal(entriesByHour(state, "2026-12-20").get(8)?.length, 1);
    assert.equal(entriesByHour(state, "2026-12-20").get(15)?.length, 1);

    // Copy e2 from 08:00 to 12:00 same day (current/past hour at 14:00) -> remains eaten
    state = copyEntries(state, [e2.id], "2026-12-20", 12, { todayKey: "2026-12-20", currentHour: 14 });
    assert.equal(entriesByHour(state, "2026-12-20").get(12)?.length, 1);
    assert.equal(entriesByHour(state, "2026-12-20").get(12)?.[0]?.status, "eaten");
    assert.equal(dayMacros(state, "2026-12-20").kcal, beforeKcal + e2.kcal);

    // Copy e2 to a future hour today (19:00 at 14:00) -> marked planned
    state = copyEntries(state, [e2.id], "2026-12-20", 19, { todayKey: "2026-12-20", currentHour: 14 });
    assert.equal(entriesByHour(state, "2026-12-20").get(19)?.[0]?.status, "planned");
    assert.equal(dayPlannedMacros(state, "2026-12-20").kcal, e2.kcal);

    // Copy entire hour 08:00 to future day 2026-12-21 10:00 -> marked planned
    state = copyHour(state, "2026-12-20", 8, "2026-12-21", 10, { todayKey: "2026-12-20", currentHour: 14 });
    assert.equal(entriesByHour(state, "2026-12-21").get(10)?.length, 1);
    assert.equal(entriesByHour(state, "2026-12-21").get(10)?.[0]?.status, "planned");

    state = moveHour(state, "2026-12-21", 10, "2026-12-21", 11);
    assert.equal(entriesByHour(state, "2026-12-21").get(10), undefined);
    assert.equal(entriesByHour(state, "2026-12-21").get(11)?.length, 1);

    // Copy whole day 2026-12-20 to future day 2026-12-22 -> all copied entries marked planned
    state = copyDayWithIds(state, "2026-12-20", "2026-12-22", { todayKey: "2026-12-20", currentHour: 14 }).state;
    assert.equal(dayMacros(state, "2026-12-22").kcal, 0);
    assert.equal(
      dayPlannedMacros(state, "2026-12-22").kcal,
      dayMacros(state, "2026-12-20").kcal + dayPlannedMacros(state, "2026-12-20").kcal,
    );
    assert.equal(entriesByHour(state, "2026-12-22").get(15)?.[0]?.status, "planned");
  });

  test("updates portion and deletes entries cleanly", () => {
    const initial = createInitialFoodLogState();
    const { state: s1, entry } = logFoodItem(initial, {
      food: skyr,
      date: "2026-12-20",
      hour: 10,
      servingId: "opak",
      amount: 1,
    });
    const s2 = updateEntry(s1, entry.id, { amount: 2, food: skyr });
    assert.equal(dayMacros(s2, "2026-12-20").kcal, entry.kcal * 2);

    // Switch serving from opakowanie (150 g) to grams (200 g)
    const inGrams = updateEntry(s1, entry.id, {
      amount: 200,
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
    });
    assert.equal(inGrams.entries[0]?.servingId, "g");
    assert.equal(inGrams.entries[0]?.totalGrams, 200);
    assert.equal(inGrams.entries[0]?.kcal, Math.round((entry.kcal * 200) / entry.totalGrams));

    const s3 = deleteEntries(s2, [entry.id]);
    assert.equal(dayMacros(s3, "2026-12-20").kcal, 0);
  });

  test("aggregates dayCaloriesMap and monthSummary accurately", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const calMap = dayCaloriesMap(seeded);
    assert.ok((calMap["2026-12-20"] ?? 0) > 500);
    assert.ok((calMap["2026-12-19"] ?? 0) > 500);
    assert.ok((calMap["2026-12-18"] ?? 0) > 500);

    const summary = monthSummary(seeded, 2026, 11);
    assert.equal(summary.loggedDays, 7);
    assert.ok(summary.avgKcal > 500);
  });

  test("logs a multi-item staged plate as one meal with shared mealId and updates recents", () => {
    const initial = createInitialFoodLogState();
    const { state, entries } = logMealBatch(initial, {
      date: "2026-12-20",
      hour: 13,
      mealLabel: "Obiad",
      items: [
        { kind: "food", key: "1", food: skyr, servingId: "opak", amount: 1 },
        { kind: "food", key: "2", food: jajko, servingId: "szt", amount: 2 },
        { kind: "quick", key: "3", kcal: 120, protein: 0, fat: 13, carbs: 0, name: "Oliwa" },
      ],
    });

    assert.equal(entries.length, 3);
    assert.ok(entries[0]?.mealId);
    assert.equal(entries[0]?.mealId, entries[1]?.mealId);
    assert.equal(entries[1]?.mealId, entries[2]?.mealId);
    assert.equal(entries[0]?.mealLabel, "Obiad");
    assert.equal(entriesByHour(state, "2026-12-20").get(13)?.length, 3);
    assert.equal(state.recents.length, 3);
  });

  test("extracts frequent bundled meals, plans onto an empty day, and confirms eaten in one tap", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const bundles = extractFrequentMeals(seeded, 20);
    assert.ok(bundles.length >= 3);
    assert.ok(bundles.every((b) => b.saved || b.timesLogged >= 2));

    // Top bundle should be the recurring Skyr + Whey + Banana + Blueberries breakfast (logged 4x)
    const breakfast = bundles[0]!;
    assert.equal(breakfast.title, "Breakfast");
    assert.equal(breakfast.timesLogged, 4);
    assert.equal(breakfast.items.length, 4);

    // Plan it onto tomorrow (empty day 2026-12-21)
    const { state: plannedState, entries: plannedEntries } = planMealBundle(seeded, {
      date: "2026-12-21",
      bundle: breakfast,
    });
    assert.equal(plannedEntries.length, 4);
    assert.equal(dayMacros(plannedState, "2026-12-21").kcal, 0);
    assert.equal(dayPlannedMacros(plannedState, "2026-12-21").kcal, breakfast.totals.kcal);
    assert.equal(dayPlannedCaloriesMap(plannedState)["2026-12-21"], breakfast.totals.kcal);

    const partial = confirmEntriesEaten(plannedState, [plannedEntries[0]!.id]);
    assert.equal(dayMacros(partial, "2026-12-21").kcal, plannedEntries[0]!.kcal);

    // Confirm whole hour in 1 tap -> all remaining planned items become eaten
    const confirmed = confirmHourEaten(partial, "2026-12-21", breakfast.typicalHour);
    assert.equal(dayMacros(confirmed, "2026-12-21").kcal, breakfast.totals.kcal);
    assert.equal(dayPlannedMacros(confirmed, "2026-12-21").kcal, 0);

    // Similar-time meal suggestions (±2h around 09:00 returns 08:00 breakfasts, excludes 13:00 lunch & 19:00 dinner)
    const morningBundles = extractSimilarTimeMealBundles(seeded, 9, 2, 5);
    assert.ok(morningBundles.length >= 1);
    assert.ok(morningBundles.every((b) => Math.abs(b.typicalHour - 9) <= 2));
    assert.ok(!morningBundles.some((b) => b.typicalHour === 13 || b.typicalHour === 19));
  });

  test("plans routine or single meal across tomorrow and whole week without duplicating occupied hours", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const weekDates = [
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
    ];
    const breakfast = extractFrequentMeals(seeded, 5)[0]!;

    // Today (2026-12-20) already has 08:00 occupied, so planning breakfast for the whole week fills the other 6 days
    const singleWeek = planMealBundleForDates(seeded, { dates: weekDates, bundle: breakfast });
    assert.equal(singleWeek.mealsPlanned, 6);
    assert.equal(dayPlannedMacros(singleWeek.state, "2026-12-21").kcal, breakfast.totals.kcal);

    const routineRes = planRoutineForDates(seeded, { dates: ["2026-12-21", "2026-12-22"] });
    assert.ok(routineRes.mealsPlanned >= 6);
    assert.ok(dayPlannedMacros(routineRes.state, "2026-12-21").kcal > 1000);
    // Re-running on same dates skips already-planned slots (idempotent)
    const repeatRes = planRoutineForDates(routineRes.state, { dates: ["2026-12-21", "2026-12-22"] });
    assert.equal(repeatRes.mealsPlanned, 0);
  });

  test("saves and edits a frequent meal without duplicating, and restores deleted entries for undo", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const breakfast = extractFrequentMeals(seeded, 5)[0]!;

    const withSaved = saveMeal(seeded, {
      id: "saved-b1",
      title: "Protein Skyr Bowl",
      typicalHour: 9,
      sourceSignature: breakfast.signature,
      updatedAt: "2026-12-20T14:55:00.000Z",
      items: breakfast.items.map((i, idx) => ({ ...i, id: `item-${idx}` })),
    });

    const bundles = extractFrequentMeals(withSaved, 10);
    const edited = bundles.find((b) => b.savedMealId === "saved-b1");
    assert.ok(edited);
    assert.equal(edited?.title, "Protein Skyr Bowl");
    assert.equal(edited?.typicalHour, 9);
    assert.equal(edited?.saved, true);
    assert.equal(edited?.timesLogged, breakfast.timesLogged);
    // Original auto-detected bundle with same signature must not duplicate
    assert.equal(bundles.filter((b) => b.signature === breakfast.signature).length, 1);

    const afterDelete = deleteSavedMeal(withSaved, "saved-b1");
    assert.equal(afterDelete.savedMeals.length, 0);

    const firstEntry = seeded.entries[0]!;
    const removed = deleteEntries(seeded, [firstEntry.id]);
    assert.equal(removed.entries.length, seeded.entries.length - 1);
    const restored = restoreEntries(removed, [firstEntry]);
    assert.equal(restored.entries.length, seeded.entries.length);
  });

  test("builds a save-as-meal draft from a logged hour and recognizes already-saved matches", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const today8 = seeded.entries.filter((e) => e.date === "2026-12-20" && e.hour === 8);
    assert.ok(today8.length >= 2);

    const draft = buildMealBundleFromEntries(today8, "2026-12-20", 8, seeded.savedMeals);
    assert.equal(draft.saved, false);
    assert.equal(draft.typicalHour, 8);
    assert.equal(draft.items.length, today8.length);
    assert.equal(
      draft.totals.kcal,
      today8.reduce((s, e) => s + e.kcal, 0),
    );

    const savedState = saveMeal(seeded, {
      id: "saved-morning-bowl",
      title: "Morning Skyr Bowl",
      typicalHour: 8,
      sourceSignature: draft.signature,
      updatedAt: "2026-12-20T09:00:00.000Z",
      items: draft.items.map((i, idx) => ({ id: `i-${idx}`, ...i })),
    });
    const matchedDraft = buildMealBundleFromEntries(today8, "2026-12-20", 8, savedState.savedMeals);
    assert.equal(matchedDraft.saved, true);
    assert.equal(matchedDraft.savedMealId, "saved-morning-bowl");
    assert.equal(matchedDraft.title, "Morning Skyr Bowl");
    assert.equal(matchedDraft.id, "saved-saved-morning-bowl");

    // Explicit bundleId and titleOverride take precedence over saved-meal match and existing mealLabel
    const overridden = buildMealBundleFromEntries(today8, "2026-12-20", 8, savedState.savedMeals, {
      bundleId: "group-2026-12-20-8-label:Fruit Plate",
      titleOverride: "Fresh Mixed Fruit Plate",
    });
    assert.equal(overridden.id, "group-2026-12-20-8-label:Fruit Plate");
    assert.equal(overridden.title, "Fresh Mixed Fruit Plate");
    assert.equal(overridden.saved, true);
    assert.equal(overridden.savedMealId, "saved-morning-bowl");

    // Whitespace-only options fall back to default behavior
    const blankOptions = buildMealBundleFromEntries(today8, "2026-12-20", 8, savedState.savedMeals, {
      bundleId: "   ",
      titleOverride: "   ",
    });
    assert.equal(blankOptions.id, "saved-saved-morning-bowl");
    assert.equal(blankOptions.title, "Morning Skyr Bowl");
  });

  test("hides auto-frequent meals without removing logged history and restores on unhide", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const before = extractFrequentMeals(seeded, 10);
    const target = before.find((b) => !b.saved)!;
    assert.ok(target);

    const hiddenState = hideFrequentMeal(seeded, target.signature);
    assert.equal(hiddenState.entries.length, seeded.entries.length);
    const afterHide = extractFrequentMeals(hiddenState, 10);
    assert.ok(!afterHide.some((b) => b.signature === target.signature));

    const restoredState = unhideFrequentMeal(hiddenState, target.signature);
    const afterRestore = extractFrequentMeals(restoredState, 10);
    assert.ok(afterRestore.some((b) => b.signature === target.signature));
  });

  test("bulk removes and restores mixed saved and auto-frequent meals atomically", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const bundles = extractFrequentMeals(seeded, 10);
    const auto1 = bundles[0]!;
    const auto2 = bundles[1]!;
    assert.ok(auto1 && auto2);

    const savedMeal = {
      id: "saved-bulk-1",
      title: "Bulk Saved Meal",
      typicalHour: auto1.typicalHour,
      sourceSignature: auto1.signature,
      updatedAt: "2026-12-20T09:00:00.000Z",
      items: auto1.items.map((i, idx) => ({ id: `i-${idx}`, ...i })),
    };
    const withSaved = saveMeal(seeded, savedMeal);

    const removed = removeFrequentMeals(withSaved, {
      savedMealIds: [savedMeal.id],
      hiddenSignatures: [auto2.signature],
    });
    assert.equal(removed.savedMeals.length, 0);
    const afterRemove = extractFrequentMeals(removed, 10);
    assert.ok(!afterRemove.some((b) => b.signature === auto1.signature));
    assert.ok(!afterRemove.some((b) => b.signature === auto2.signature));

    const restored = restoreFrequentMeals(removed, {
      savedMeals: [savedMeal],
      hiddenSignatures: [auto2.signature],
    });
    assert.equal(restored.savedMeals.length, 1);
    const afterRestore = extractFrequentMeals(restored, 10);
    assert.ok(afterRestore.some((b) => b.savedMealId === savedMeal.id));
    assert.ok(afterRestore.some((b) => b.signature === auto2.signature));
  });

  test("plans multiple selected bundles across a week without overwriting occupied hours", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const bundles = extractFrequentMeals(seeded, 10).slice(0, 2);
    assert.equal(bundles.length, 2);
    const dates = ["2026-12-21", "2026-12-22", "2026-12-23"] as const;

    const first = planMealBundlesForDates(seeded, { dates, bundles, skipOccupiedHour: true });
    assert.equal(first.mealsPlanned, 6);

    const second = planMealBundlesForDates(first.state, { dates, bundles, skipOccupiedHour: true });
    assert.equal(second.mealsPlanned, 0);
  });

  test("imports a shared meal as eaten, planned, or saved-only at the chosen day and hour", () => {
    const base = createInitialFoodLogState();
    const meal = {
      title: "Shared Skyr Bowl",
      typicalHour: 8 as const,
      items: [
        {
          foodId: "pl-skyr",
          name: "Skyr",
          source: "polish-staples" as const,
          servingId: "g150",
          servingLabel: "150 g",
          servingGrams: 150,
          amount: 1,
          totalGrams: 150,
          kcal: 95,
          protein: 18,
          fat: 0,
          carbs: 6,
        },
      ],
    };

    const logged = importSharedMeal(base, {
      meal,
      mode: "planned",
      date: "2026-12-27",
      hour: 10,
      alsoSave: true,
    });
    assert.equal(logged.entries.length, 1);
    assert.equal(logged.entries[0]?.status, "planned");
    assert.equal(logged.entries[0]?.date, "2026-12-27");
    assert.equal(logged.entries[0]?.hour, 10);
    assert.equal(logged.state.savedMeals.length, 1);
    assert.equal(logged.state.savedMeals[0]?.typicalHour, 10);

    const savedOnly = importSharedMeal(base, { meal, mode: "save-only", hour: 9 });
    assert.equal(savedOnly.entries.length, 0);
    assert.equal(savedOnly.state.savedMeals.length, 1);
    assert.equal(savedOnly.state.savedMeals[0]?.typicalHour, 9);
  });

  test("keeps goalPlan.plannedTargets synced as single source of truth when daily targets change", () => {
    let state = createInitialFoodLogState();
    state = applyGoalPlan(state, {
      currentWeightKg: 86,
      targetWeightKg: 84,
      targetDate: "2027-02-14",
      priority: "high-protein",
      activityLevel: "moderate",
      estimatedMaintenanceKcal: 2600,
      dailyDeltaKcal: -460,
      weeklyRateKg: -0.42,
      plannedTargets: { kcal: 2140, protein: 187, fat: 59, carbs: 215 },
      updatedAt: "2026-12-20T10:00:00.000Z",
    });
    assert.equal(state.targets.kcal, 2140);

    const updated = updateTargets(state, { kcal: 1800, protein: 170, fat: 40, carbs: 190 });
    assert.deepEqual(updated.targets, { kcal: 1800, protein: 170, fat: 40, carbs: 190 });
    assert.deepEqual(updated.goalPlan?.plannedTargets, updated.targets);
    assert.equal(updated.goalPlan?.dailyDeltaKcal, -800);
  });

  test("syncWeightToGoalPlan preserves percent, custom, and legacy customized macro modes", () => {
    const percentPlan = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      macroMode: "percent",
      macroPercents: { protein: 35, fat: 25, carbs: 40 },
    });
    const percentState = applyGoalPlan(createInitialFoodLogState(), percentPlan);
    const syncedPercent = syncWeightToGoalPlan(percentState, 82, "2027-01-10");
    assert.equal(syncedPercent.goalPlan?.macroMode, "percent");
    assert.deepEqual(syncedPercent.goalPlan?.macroPercents, { protein: 35, fat: 25, carbs: 40 });
    assert.equal(syncedPercent.goalPlan?.startDate, "2027-01-10");
    assert.deepEqual(
      syncedPercent.targets,
      allocateMacrosFromPercents(syncedPercent.goalPlan!.plannedTargets.kcal, { protein: 35, fat: 25, carbs: 40 }),
    );

    const customTargets = { kcal: 2050, protein: 185, fat: 60, carbs: 192 };
    const customPlan = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "balanced",
      activityLevel: "moderate",
      macroMode: "custom",
      customTargets,
    });
    const customState = applyGoalPlan(createInitialFoodLogState(), customPlan);
    const syncedCustom = syncWeightToGoalPlan(customState, 81.5, "2027-01-15");
    assert.equal(syncedCustom.goalPlan?.macroMode, "custom");
    assert.deepEqual(syncedCustom.targets, customTargets);
    assert.deepEqual(syncedCustom.goalPlan?.plannedTargets, customTargets);
    assert.equal(syncedCustom.goalPlan?.startDate, "2027-01-15");

    // Real legacy flow: applyGoalPlan (without macroMode) followed by updateTargets (which also rewrote plannedTargets)
    const legacyBase = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
    });
    delete legacyBase.macroMode;
    const legacyApplied = applyGoalPlan(createInitialFoodLogState(), legacyBase);
    const legacyEdited = updateTargets(legacyApplied, { kcal: 1950, protein: 175, fat: 55, carbs: 189 });
    const syncedLegacy = syncWeightToGoalPlan(legacyEdited, 82.5, "2027-01-12");
    assert.equal(syncedLegacy.goalPlan?.macroMode, "custom");
    assert.deepEqual(syncedLegacy.targets, { kcal: 1950, protein: 175, fat: 55, carbs: 189 });
    assert.deepEqual(syncedLegacy.goalPlan?.plannedTargets, { kcal: 1950, protein: 175, fat: 55, carbs: 189 });
  });

  test("imports MacroFactor CSV rows with clear-imported-days, merge, and clear-all modes", () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const csv = `"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"
"2026-12-20","08:08","Skyr","g","200.0","1.0","128","0","8","24"
"2026-12-20","08:08","Blueberries, Fresh","g","220.0","1.0","125","1","32","2"
`;
    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.rows.length, 2);

    // clear-imported-days: clears 2026-12-20, keeps earlier days intact
    const replaced = importMacroFactorRows(seeded, parsed.rows, "clear-imported-days");
    assert.equal(replaced.importedCount, 2);
    assert.equal(replaced.clearedDays, 1);
    const dec20Replaced = replaced.state.entries.filter((e) => e.date === "2026-12-20");
    assert.equal(dec20Replaced.length, 2);
    assert.ok(replaced.state.entries.some((e) => e.date === "2026-12-19"));

    // merge: keeps existing 2026-12-20 entries and adds imported rows
    const merged = importMacroFactorRows(seeded, parsed.rows, "merge");
    const dec20Before = seeded.entries.filter((e) => e.date === "2026-12-20").length;
    assert.equal(merged.state.entries.filter((e) => e.date === "2026-12-20").length, dec20Before + 2);
    assert.equal(merged.clearedDays, 0);

    // clear-all: removes all previous days and keeps only imported rows
    const fresh = importMacroFactorRows(seeded, parsed.rows, "clear-all");
    assert.equal(fresh.state.entries.length, 2);
    assert.equal(fresh.state.recents.length, 2);
  });

  test("getRepeatDayOptions returns Repeat Yesterday and Repeat Last Weekday when populated", () => {
    // 2026-12-21 is a Monday; yesterday = 2026-12-20 (Sun), last Monday = 2026-12-14 (Mon)
    let state = createInitialFoodLogState();
    state = logQuickAdd(state, { date: "2026-12-20", hour: 8, kcal: 500, protein: 35, fat: 15, carbs: 55 }).state;
    state = logQuickAdd(state, { date: "2026-12-20", hour: 13, kcal: 700, protein: 45, fat: 20, carbs: 80 }).state;
    state = logQuickAdd(state, { date: "2026-12-14", hour: 9, kcal: 600, protein: 40, fat: 18, carbs: 65 }).state;

    const opts = getRepeatDayOptions(state, "2026-12-21", "2026-12-21");
    assert.equal(opts.length, 2);
    assert.equal(opts[0]?.kind, "previous-day");
    assert.equal(opts[0]?.sourceDate, "2026-12-20");
    assert.equal(opts[0]?.label, "Repeat Yesterday");
    assert.equal(opts[0]?.itemCount, 2);
    assert.equal(opts[0]?.totals.kcal, 1200);
    assert.equal(opts[1]?.kind, "last-weekday");
    assert.equal(opts[1]?.sourceDate, "2026-12-14");
    assert.equal(opts[1]?.label, "Repeat Last Monday");
    assert.equal(opts[1]?.itemCount, 1);
    assert.equal(opts[1]?.totals.kcal, 600);

    // Viewing tomorrow (2026-12-22) when today (2026-12-21) has entries labels previous day as "Repeat Today"
    const withToday = logQuickAdd(state, { date: "2026-12-21", hour: 8, kcal: 420, protein: 30 }).state;
    const tomorrowOpts = getRepeatDayOptions(withToday, "2026-12-22", "2026-12-21");
    assert.equal(tomorrowOpts.length, 1);
    assert.equal(tomorrowOpts[0]?.label, "Repeat Today");
    assert.equal(tomorrowOpts[0]?.sourceDate, "2026-12-21");

    // Viewing an older day with an entry the day before uses "Repeat Previous Day"
    const pastOpts = getRepeatDayOptions(state, "2026-12-15", "2026-12-21");
    assert.equal(pastOpts.length, 1);
    assert.equal(pastOpts[0]?.label, "Repeat Previous Day");
    assert.equal(pastOpts[0]?.sourceDate, "2026-12-14");

    const emptyOpts = getRepeatDayOptions(createInitialFoodLogState(), "2026-12-21", "2026-12-21");
    assert.equal(emptyOpts.length, 0);
  });

  test("getRepeatDayOptions handles last-weekday-only, future dates, and ignores target entries", () => {
    // Only last Monday (2026-12-14) populated, plus entries already on target (2026-12-21)
    let state = createInitialFoodLogState();
    state = logQuickAdd(state, { date: "2026-12-14", hour: 9, kcal: 550, protein: 35 }).state;
    state = logQuickAdd(state, { date: "2026-12-21", hour: 8, kcal: 300, protein: 20 }).state;

    const opts = getRepeatDayOptions(state, "2026-12-21", "2026-12-21");
    assert.equal(opts.length, 1);
    assert.equal(opts[0]?.kind, "last-weekday");
    assert.equal(opts[0]?.label, "Repeat Last Monday");

    // Target 3 days ahead of today with previous day populated -> "Repeat Previous Day"
    const futureState = logQuickAdd(createInitialFoodLogState(), { date: "2026-12-23", hour: 12, kcal: 640 }).state;
    const futureOpts = getRepeatDayOptions(futureState, "2026-12-24", "2026-12-21");
    assert.equal(futureOpts.length, 1);
    assert.equal(futureOpts[0]?.label, "Repeat Previous Day");
    assert.notEqual(futureOpts[0]?.shortSourceLabel, "2026-12-23");
  });

  test("copyDayWithIds returns exact created IDs so undo deletes only the copied entries", () => {
    let state = createInitialFoodLogState();
    const existing = logQuickAdd(state, { date: "2026-12-21", hour: 7, kcal: 100 });
    state = existing.state;
    state = logQuickAdd(state, { date: "2026-12-20", hour: 8, kcal: 400 }).state;
    state = logQuickAdd(state, { date: "2026-12-20", hour: 13, kcal: 600 }).state;

    const copied = copyDayWithIds(state, "2026-12-20", "2026-12-21", { todayKey: "2026-12-21", currentHour: 20 });
    assert.equal(copied.createdIds.length, 2);
    assert.equal(copied.state.entries.filter((e) => e.date === "2026-12-21").length, 3);

    const undone = deleteEntries(copied.state, copied.createdIds);
    const remaining = undone.entries.filter((e) => e.date === "2026-12-21");
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]?.id, existing.entry.id);
  });

  test("setDayFlag sets, switches, and clears partial/fasting day flags cleanly", () => {
    let state = createInitialFoodLogState();
    state = setDayFlag(state, "2026-12-21", "partial");
    assert.equal(state.dayFlags["2026-12-21"], "partial");

    state = setDayFlag(state, "2026-12-21", "fasting");
    assert.equal(state.dayFlags["2026-12-21"], "fasting");

    state = setDayFlag(state, "2026-12-21", null);
    assert.equal(state.dayFlags["2026-12-21"], undefined);
    assert.equal(Object.keys(state.dayFlags).length, 0);
  });

  test("copyEntriesWithIds remaps mealId so copied meals do not corrupt extractFrequentMeals", () => {
    const initial = createInitialFoodLogState();
    const { state: logged, entries } = logMealBatch(initial, {
      date: "2026-12-20",
      hour: 8,
      mealLabel: "Morning Bowl",
      items: [
        { kind: "food", key: "1", food: skyr, servingId: "opak", amount: 1 },
        { kind: "food", key: "2", food: jajko, servingId: "szt", amount: 2 },
      ],
    });
    const sourceMealId = entries[0]?.mealId;
    assert.ok(sourceMealId);

    const { state: copied, createdIds } = copyEntriesWithIds(
      logged,
      entries.map((e) => e.id),
      "2026-12-21",
      8,
      { todayKey: "2026-12-21", currentHour: 12 },
    );
    const clonedEntries = copied.entries.filter((e) => createdIds.includes(e.id));
    assert.equal(clonedEntries.length, 2);
    assert.ok(clonedEntries[0]?.mealId);
    assert.notEqual(clonedEntries[0]?.mealId, sourceMealId);
    assert.equal(clonedEntries[0]?.mealId, clonedEntries[1]?.mealId);

    const bundles = extractFrequentMeals(copied, 5);
    assert.equal(bundles.length, 1);
    assert.equal(bundles[0]?.timesLogged, 2);
    assert.equal(bundles[0]?.items.length, 2);
    assert.equal(bundles[0]?.totals.kcal, dayMacros(logged, "2026-12-20").kcal);
  });

  test("updateEntry applies serving and amount patches when amount is omitted or kcal is provided", () => {
    const { state: s1, entry } = logFoodItem(createInitialFoodLogState(), {
      food: skyr,
      date: "2026-12-20",
      hour: 10,
      servingId: "opak",
      amount: 1,
    });

    // Patching serving fields without amount or food scales totalGrams and macros
    const servingOnly = updateEntry(s1, entry.id, {
      servingId: "large-cup",
      servingLabel: "duży kubek",
      servingGrams: 300,
    });
    assert.equal(servingOnly.entries[0]?.servingId, "large-cup");
    assert.equal(servingOnly.entries[0]?.servingLabel, "duży kubek");
    assert.equal(servingOnly.entries[0]?.servingGrams, 300);
    assert.equal(servingOnly.entries[0]?.totalGrams, 300);
    assert.equal(servingOnly.entries[0]?.kcal, entry.kcal * 2);

    // Patching amount and serving fields alongside an explicit kcal preserves serving/amount and recalculates totalGrams
    const withExplicitKcal = updateEntry(s1, entry.id, {
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 250,
      kcal: 210,
      protein: 28,
    });
    assert.equal(withExplicitKcal.entries[0]?.servingId, "g");
    assert.equal(withExplicitKcal.entries[0]?.servingLabel, "g");
    assert.equal(withExplicitKcal.entries[0]?.servingGrams, 1);
    assert.equal(withExplicitKcal.entries[0]?.amount, 250);
    assert.equal(withExplicitKcal.entries[0]?.totalGrams, 250);
    assert.equal(withExplicitKcal.entries[0]?.kcal, 210);
    assert.equal(withExplicitKcal.entries[0]?.protein, 28);
  });

  test("importMacroFactorRows excludes skipped duplicate rows from importedDays in merge mode", () => {
    const csv = `"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"
"2026-12-20","08:08","Skyr","g","200.0","1.0","128","0","8","24"
"2026-12-21","09:00","Blueberries, Fresh","g","100.0","1.0","57","0","14","1"
`;
    const parsed = parseMacroFactorCsv(csv);
    const first = importMacroFactorRows(createInitialFoodLogState(), parsed.rows, "merge");
    assert.equal(first.importedCount, 2);
    assert.equal(first.importedDays, 2);

    const dupMerge = importMacroFactorRows(first.state, parsed.rows, "merge");
    assert.equal(dupMerge.importedCount, 0);
    assert.equal(dupMerge.importedDays, 0);

    const partialCsv = `"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"
"2026-12-20","08:08","Skyr","g","200.0","1.0","128","0","8","24"
"2026-12-22","12:00","Oats","g","80.0","1.0","300","5","52","10"
`;
    const partialMerge = importMacroFactorRows(first.state, parseMacroFactorCsv(partialCsv).rows, "merge");
    assert.equal(partialMerge.importedCount, 1);
    assert.equal(partialMerge.importedDays, 1);
  });

  test("prepareMacroFactorImportAsync yields chunked progress and matches synchronous import across modes", async () => {
    const seeded = seedSampleDaysFixture(createInitialFoodLogState(), "2026-12-20");
    const header =
      '"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"';
    const lines = [header];
    for (let i = 0; i < 160; i += 1) {
      const day = String((i % 20) + 1).padStart(2, "0");
      lines.push(`"2026-12-${day}","08:08","Food ${i % 25}","g","100.0","1.0","200","5","20","18"`);
    }
    const parsed = parseMacroFactorCsv(lines.join("\n"));
    assert.equal(parsed.rows.length, 160);

    for (const mode of ["clear-imported-days", "merge", "clear-all"] as const) {
      const progressEvents: { phase: string; processed: number; total: number; fraction: number }[] = [];
      let yieldCount = 0;
      const prepared = await prepareMacroFactorImportAsync(seeded.entries, parsed.rows, mode, {
        chunkSize: 50,
        onProgress: (p) => progressEvents.push(p),
        yieldToUi: async () => {
          yieldCount += 1;
        },
      });
      const asyncRes = applyPreparedMacroFactorImport(seeded, prepared);
      const syncRes = importMacroFactorRows(seeded, parsed.rows, mode);

      assert.equal(asyncRes.importedCount, syncRes.importedCount);
      assert.equal(asyncRes.importedDays, syncRes.importedDays);
      assert.equal(asyncRes.clearedDays, syncRes.clearedDays);
      assert.equal(asyncRes.state.entries.length, syncRes.state.entries.length);
      assert.deepEqual(
        asyncRes.state.recents.map((r) => ({ id: r.food.id, useCount: r.useCount, lastUsedAt: r.lastUsedAt })),
        syncRes.state.recents.map((r) => ({ id: r.food.id, useCount: r.useCount, lastUsedAt: r.lastUsedAt })),
      );

      assert.equal(progressEvents[0]?.phase, "preparing");
      assert.equal(progressEvents.at(-1)?.phase, "saving");
      assert.equal(progressEvents.at(-1)?.processed, 160);
      assert.ok(yieldCount >= 5, `expected multiple UI yields, got ${yieldCount}`);
      for (let i = 1; i < progressEvents.length; i += 1) {
        assert.ok(progressEvents[i]!.fraction >= progressEvents[i - 1]!.fraction);
        assert.ok(progressEvents[i]!.fraction >= 0 && progressEvents[i]!.fraction <= 1);
      }
    }

    // Exercise async merge deduplication + recents merging with pre-existing imported rows
    const firstImport = importMacroFactorRows(seeded, parsed.rows.slice(0, 60), "clear-all").state;
    const preparedMerge = await prepareMacroFactorImportAsync(firstImport.entries, parsed.rows, "merge", {
      chunkSize: 50,
      yieldToUi: async () => {},
    });
    const asyncMerge = applyPreparedMacroFactorImport(firstImport, preparedMerge);
    const syncMerge = importMacroFactorRows(firstImport, parsed.rows, "merge");
    assert.equal(asyncMerge.importedCount, 100);
    assert.equal(asyncMerge.importedCount, syncMerge.importedCount);
    assert.deepEqual(
      asyncMerge.state.recents.map((r) => ({ id: r.food.id, useCount: r.useCount, lastUsedAt: r.lastUsedAt })),
      syncMerge.state.recents.map((r) => ({ id: r.food.id, useCount: r.useCount, lastUsedAt: r.lastUsedAt })),
    );

    // Exercise empty rows input
    const emptyPrepared = await prepareMacroFactorImportAsync(seeded.entries, [], "clear-imported-days", {
      yieldToUi: async () => {},
    });
    const emptyRes = applyPreparedMacroFactorImport(seeded, emptyPrepared);
    assert.equal(emptyRes.state, seeded);
    assert.equal(emptyRes.importedCount, 0);
    assert.equal(emptyRes.importedDays, 0);
    assert.equal(emptyRes.clearedDays, 0);
  });

  test("stagedItemsToSavedMealItems uses rounded kcal in quick-add foodId and default name matching logQuickAdd", () => {
    const quick = logQuickAdd(createInitialFoodLogState(), {
      date: "2026-12-20",
      hour: 12,
      kcal: 123.6,
      protein: 10.24,
      fat: 5.55,
      carbs: 12.11,
    });
    const [savedDefault] = stagedItemsToSavedMealItems([
      { kind: "quick", key: "q1", kcal: 123.6, protein: 10.24, fat: 5.55, carbs: 12.11 },
    ]);
    assert.equal(savedDefault?.kcal, 124);
    assert.equal(savedDefault?.name, quick.entry.name);
    assert.equal(savedDefault?.foodId, quick.entry.foodId);

    const quickNamed = logQuickAdd(createInitialFoodLogState(), {
      date: "2026-12-20",
      hour: 12,
      kcal: 249.4,
      name: "Kawa z mlekiem",
    });
    const [savedNamed] = stagedItemsToSavedMealItems([
      { kind: "quick", key: "q2", kcal: 249.4, protein: 0, fat: 0, carbs: 0, name: "Kawa z mlekiem" },
    ]);
    assert.equal(savedNamed?.kcal, 249);
    assert.equal(savedNamed?.name, quickNamed.entry.name);
    assert.equal(savedNamed?.foodId, quickNamed.entry.foodId);
  });

  test("setNutriScoreSystem defaults to satiety, updates validly, and ignores invalid values", () => {
    const initial = createInitialFoodLogState();
    assert.equal(initial.nutriScoreSystem, DEFAULT_NUTRI_SCORE_SYSTEM);
    assert.equal(initial.nutriScoreSystem, "satiety");

    const unchanged = setNutriScoreSystem(initial, "satiety");
    assert.equal(unchanged, initial);

    const eu = setNutriScoreSystem(initial, "nutriscore-2023");
    assert.equal(eu.nutriScoreSystem, "nutriscore-2023");

    const off = setNutriScoreSystem(eu, "off");
    assert.equal(off.nutriScoreSystem, "off");

    const invalid = setNutriScoreSystem(off, "bogus" as unknown as FoodLogState["nutriScoreSystem"]);
    assert.equal(invalid, off);
  });

  test("propagates optional extended nutrients across log, update, saveMeal, planMealBundle, copy, repeat day, and shared meal import", () => {
    const richOats: FoodItem = {
      id: "test-oats",
      name: "Płatki owsiane",
      source: "custom",
      per100g: {
        kcal: 370,
        protein: 13,
        fat: 7,
        carbs: 60,
        fiber: 10,
        sugars: 1.2,
        saturatedFat: 1.3,
        salt: 0.02,
      },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "porcja", label: "porcja", grams: 50 },
      ],
      defaultServingId: "porcja",
      defaultAmount: 1,
    };

    const minimalFood: FoodItem = {
      id: "test-minimal",
      name: "Plain food",
      source: "custom",
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    // 1. logFoodItem computes extended nutrients when present and leaves undefined when absent
    let state = createInitialFoodLogState();
    const logged = logFoodItem(state, { food: richOats, date: "2026-12-20", hour: 8, servingId: "porcja", amount: 1 });
    state = logged.state;
    assert.equal(logged.entry.fiber, 5);
    assert.equal(logged.entry.sugars, 0.6);
    assert.equal(logged.entry.saturatedFat, 0.7);
    assert.equal(logged.entry.salt, 0.01);

    const loggedMinimal = logFoodItem(state, { food: minimalFood, date: "2026-12-20", hour: 8, amount: 100 });
    state = loggedMinimal.state;
    assert.equal(loggedMinimal.entry.fiber, undefined);
    assert.equal(loggedMinimal.entry.sugars, undefined);
    assert.equal(loggedMinimal.entry.saturatedFat, undefined);
    assert.equal(loggedMinimal.entry.salt, undefined);

    // 2. updateEntry scales extended nutrients via computeEntryNutrition (with food) and via ratio (without food)
    const updatedWithFood = updateEntry(state, logged.entry.id, { food: richOats, amount: 2 });
    const eFood = updatedWithFood.entries.find((e) => e.id === logged.entry.id)!;
    assert.equal(eFood.fiber, 10);
    assert.equal(eFood.sugars, 1.2);
    assert.equal(eFood.saturatedFat, 1.3);
    assert.equal(eFood.salt, 0.02);

    const updatedByRatio = updateEntry(updatedWithFood, logged.entry.id, { amount: 1.5 });
    const eRatio = updatedByRatio.entries.find((e) => e.id === logged.entry.id)!;
    assert.equal(eRatio.fiber, 7.5);
    assert.equal(eRatio.sugars, 0.9);
    assert.equal(eRatio.saturatedFat, 1);
    assert.equal(eRatio.salt, 0.02);

    // Scaling minimal entry without extended nutrients keeps them undefined
    const scaledMinimal = updateEntry(state, loggedMinimal.entry.id, { amount: 200 });
    const eMin = scaledMinimal.entries.find((e) => e.id === loggedMinimal.entry.id)!;
    assert.equal(eMin.fiber, undefined);
    assert.equal(eMin.sugars, undefined);

    // 3. saveMeal + extractFrequentMeals + planMealBundle preserve extended nutrients
    const savedItems = stagedItemsToSavedMealItems([
      { kind: "food", key: "k1", food: richOats, servingId: "porcja", amount: 2 },
    ]);
    assert.equal(savedItems[0]?.fiber, 10);
    assert.equal(savedItems[0]?.sugars, 1.2);
    assert.equal(savedItems[0]?.saturatedFat, 1.3);
    assert.equal(savedItems[0]?.salt, 0.02);

    const withSavedMeal = saveMeal(updatedWithFood, {
      id: "saved-oats",
      title: "Oats Bowl",
      typicalHour: 8,
      updatedAt: "2026-12-20T09:00:00.000Z",
      items: savedItems,
    });
    const bundle = extractFrequentMeals(withSavedMeal, 10).find((b) => b.savedMealId === "saved-oats")!;
    assert.ok(bundle);
    assert.equal(bundle.items[0]?.fiber, 10);
    assert.equal(bundle.totals.fiber, 10);

    const planned = planMealBundle(withSavedMeal, { date: "2026-12-22", bundle });
    assert.equal(planned.entries[0]?.fiber, 10);
    assert.equal(planned.entries[0]?.sugars, 1.2);
    assert.equal(planned.entries[0]?.saturatedFat, 1.3);
    assert.equal(planned.entries[0]?.salt, 0.02);

    // 4. copyEntries and copyDayWithIds (repeat day) preserve extended nutrients
    const copiedEntryState = copyEntries(updatedWithFood, [logged.entry.id], "2026-12-21", 9, {
      todayKey: "2026-12-21",
      currentHour: 12,
    });
    const copiedEntry = copiedEntryState.entries.find((e) => e.date === "2026-12-21" && e.hour === 9)!;
    assert.equal(copiedEntry.fiber, 10);
    assert.equal(copiedEntry.sugars, 1.2);

    const repeatedDay = copyDayWithIds(updatedWithFood, "2026-12-20", "2026-12-23", {
      todayKey: "2026-12-21",
      currentHour: 12,
    });
    const repeatedOats = repeatedDay.state.entries.find((e) => e.date === "2026-12-23" && e.foodId === "test-oats")!;
    const repeatedMin = repeatedDay.state.entries.find((e) => e.date === "2026-12-23" && e.foodId === "test-minimal")!;
    assert.equal(repeatedOats.fiber, 10);
    assert.equal(repeatedOats.saturatedFat, 1.3);
    assert.equal(repeatedMin.fiber, undefined);

    // 5. importSharedMeal preserves extended nutrients on both logged entries and saved meal
    const imported = importSharedMeal(createInitialFoodLogState(), {
      meal: {
        title: "Shared Oats",
        typicalHour: 8,
        items: [
          {
            foodId: "test-oats",
            name: "Płatki owsiane",
            source: "custom",
            servingId: "porcja",
            servingLabel: "porcja",
            servingGrams: 50,
            amount: 2,
            totalGrams: 100,
            kcal: 370,
            protein: 13,
            fat: 7,
            carbs: 60,
            fiber: 10,
            sugars: 1.2,
            saturatedFat: 1.3,
            salt: 0.02,
          },
        ],
      },
      mode: "eaten",
      date: "2026-12-24",
      hour: 8,
      alsoSave: true,
    });
    assert.equal(imported.entries[0]?.fiber, 10);
    assert.equal(imported.entries[0]?.sugars, 1.2);
    assert.equal(imported.entries[0]?.saturatedFat, 1.3);
    assert.equal(imported.entries[0]?.salt, 0.02);
    assert.equal(imported.savedMeal?.items[0]?.fiber, 10);
    assert.equal(imported.savedMeal?.items[0]?.salt, 0.02);
  });

  test("property: moving entries on the same day always conserves total daily calories", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 10, max: 1200 }), { minLength: 1, maxLength: 10 }),
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 23 }),
        (kcals, fromHour, toHour) => {
          let state = createInitialFoodLogState();
          const ids: string[] = [];
          for (const kcal of kcals) {
            const res = logQuickAdd(state, { date: "2026-12-20", hour: fromHour as Hour, kcal });
            state = res.state;
            ids.push(res.entry.id);
          }
          const before = dayMacros(state, "2026-12-20").kcal;
          const after = dayMacros(moveEntries(state, ids, "2026-12-20", toHour as Hour), "2026-12-20").kcal;
          assert.equal(after, before);
        },
      ),
    );
  });

  describe("single-pass day helpers", () => {
    const week = Array.from({ length: 7 }, (_, i) => `2026-12-${20 + i}`);
    const base = logQuickAdd(createInitialFoodLogState(), { date: week[0]!, hour: 8, kcal: 100 }).entry;
    // Spans 18-29 Dec so some entries fall outside the week; kcal is fractional to exercise rounding.
    const entriesArb: fc.Arbitrary<FoodEntry[]> = fc.array(
      fc
        .record({
          day: fc.integer({ min: 18, max: 29 }),
          hour: fc.integer({ min: 0, max: 23 }),
          minute: fc.integer({ min: 10, max: 59 }),
          kcal: fc.integer({ min: 0, max: 12000 }).map((n) => n / 10),
          status: fc.constantFrom<FoodEntry["status"]>(undefined, "eaten", "planned"),
        })
        .map(({ day, hour, minute, kcal, status }) => {
          const { status: _status, ...rest } = base;
          const date = `2026-12-${day}`;
          return {
            ...rest,
            date,
            hour: hour as Hour,
            loggedAt: `${date}T12:${minute}:00.000Z`,
            kcal,
            ...(status ? { status } : {}),
          };
        }),
      { maxLength: 60 },
    );

    test("reports zero for requested days without entries", () => {
      assert.deepEqual(
        weekStripDayKcalMap([], week),
        new Map(week.map((date) => [date, { eatenKcal: 0, plannedKcal: 0 }])),
      );
      assert.deepEqual(dayCaloriesAndPlannedMaps([]), { eaten: {}, planned: {} });
    });

    test("property: match the per-day helpers exactly", () => {
      fc.assert(
        fc.property(entriesArb, (entries) => {
          const state = { ...createInitialFoodLogState(), entries };

          const strip = weekStripDayKcalMap(entries, week);
          assert.deepEqual([...strip.keys()], week);
          const maps = dayCaloriesAndPlannedMaps(entries);
          assert.deepEqual(maps.eaten, dayCaloriesMap(state));
          assert.deepEqual(maps.planned, dayPlannedCaloriesMap(state));

          for (const date of week) {
            assert.deepEqual(strip.get(date), {
              eatenKcal: dayMacros(state, date).kcal,
              plannedKcal: dayPlannedMacros(state, date).kcal,
            });
            const dayEntries = entriesForDate(state, date);
            assert.deepEqual(eatenMacros(dayEntries), dayMacros(state, date));
            assert.deepEqual(plannedMacros(dayEntries), dayPlannedMacros(state, date));
            assert.deepEqual(groupEntriesByHour(dayEntries), entriesByHour(state, date));
          }
        }),
      );
    });
  });

  test("syncWeightToGoalPlan preserves dayBudgetSchedule and dismissWeeklyReview tracks weekKey", () => {
    const plan = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 76,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      dayBudgetSchedule: { mode: "higher-weekends" },
    });
    let state = applyGoalPlan(createInitialFoodLogState(), plan);
    assert.deepEqual(state.targets.dayBudgetSchedule, { mode: "higher-weekends" });

    state = syncWeightToGoalPlan(state, 80.5, "2026-12-27");
    assert.deepEqual(state.targets.dayBudgetSchedule, { mode: "higher-weekends" });
    assert.deepEqual(state.goalPlan?.plannedTargets.dayBudgetSchedule, { mode: "higher-weekends" });

    state = dismissWeeklyReview(state, "2026-12-14");
    assert.equal(state.lastDismissedReviewWeekKey, "2026-12-14");
    // Idempotent for same weekKey
    assert.equal(dismissWeeklyReview(state, "2026-12-14"), state);
  });

  test("preserves aiRecognized across copy, move, edit, frequent meal bundles, saved meals, and planning", () => {
    const aiFood = {
      id: "ai-salmon-bowl",
      name: "Grilled Salmon",
      source: "custom" as const,
      aiRecognized: true,
      per100g: { kcal: 208, protein: 20, fat: 13, carbs: 0 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 150,
    };

    let state = createInitialFoodLogState();
    const logged = logFoodItem(state, {
      food: aiFood,
      date: "2026-12-20",
      hour: 13,
      id: "ai-entry-1",
      nowIso: "2026-12-20T13:00:00.000Z",
    });
    state = logged.state;
    assert.equal(logged.entry.aiRecognized, true);

    // Edit preserves aiRecognized
    state = updateEntry(state, "ai-entry-1", { amount: 200 });
    assert.equal(state.entries.find((e) => e.id === "ai-entry-1")?.aiRecognized, true);

    // Copy day / copy entries preserves aiRecognized
    const copied = copyDayWithIds(state, "2026-12-20", "2026-12-21", {
      todayKey: "2026-12-21",
      currentHour: 15,
    });
    state = copied.state;
    const copiedEntry = state.entries.find((e) => e.id === copied.createdIds[0]);
    assert.equal(copiedEntry?.aiRecognized, true);

    // Move preserves aiRecognized
    state = moveEntries(state, [copied.createdIds[0]!], "2026-12-21", 14);
    assert.equal(state.entries.find((e) => e.id === copied.createdIds[0])?.aiRecognized, true);

    // buildMealBundleFromEntries + extractFrequentMeals + planMealBundle preserve aiRecognized
    const day20Entries = entriesForDate(state, "2026-12-20");
    const bundle = buildMealBundleFromEntries(day20Entries, "2026-12-20", 13);
    assert.equal(bundle.items[0]?.aiRecognized, true);

    const frequent = extractFrequentMeals(state, 10);
    const matchedFrequent = frequent.find((b) => b.items.some((i) => i.foodId === aiFood.id));
    assert.equal(matchedFrequent?.items[0]?.aiRecognized, true);

    // Saved meal via stagedItemsToSavedMealItems -> extractFrequentMeals -> planMealBundle
    const savedItems = stagedItemsToSavedMealItems([
      { kind: "food", key: "k1", food: aiFood, servingId: "g", amount: 150 },
    ]);
    assert.equal(savedItems[0]?.aiRecognized, true);

    state = saveMeal(state, {
      id: "saved-ai-meal",
      title: "AI Salmon Lunch",
      typicalHour: 13,
      items: savedItems,
      updatedAt: "2026-12-21T14:00:00.000Z",
    });
    const savedBundle = extractFrequentMeals(state, 10).find((b) => b.savedMealId === "saved-ai-meal");
    assert.equal(savedBundle?.items[0]?.aiRecognized, true);

    const planned = planMealBundle(state, { date: "2026-12-22", bundle: savedBundle! });
    assert.equal(planned.entries[0]?.aiRecognized, true);
  });

  test("updateEntry supports setting, preserving, clearing, and overriding fiber", () => {
    const oats: FoodItem = {
      id: "test-fiber-oats",
      name: "Oats",
      source: "custom",
      per100g: { kcal: 370, protein: 13, fat: 7, carbs: 60, fiber: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    const { state: s1, entry } = logFoodItem(createInitialFoodLogState(), {
      food: oats,
      date: "2026-12-20",
      hour: 8,
      amount: 100,
    });
    assert.equal(entry.fiber, 10);

    // undefined preserves existing fiber
    const preserved = updateEntry(s1, entry.id, { hour: 9 });
    assert.equal(preserved.entries[0]?.fiber, 10);

    // number sets rounded non-negative fiber
    const updated = updateEntry(s1, entry.id, { fiber: 12.34 });
    assert.equal(updated.entries[0]?.fiber, 12.3);

    const clamped = updateEntry(s1, entry.id, { fiber: -5 });
    assert.equal(clamped.entries[0]?.fiber, 0);

    // null clears fiber
    const cleared = updateEntry(updated, entry.id, { fiber: null });
    assert.equal(cleared.entries[0]?.fiber, undefined);
    assert.equal("fiber" in cleared.entries[0]!, false);

    // explicit fiber overrides scaled fiber on portion change (by ratio and with food)
    const ratioOverride = updateEntry(s1, entry.id, { amount: 200, fiber: 17.5 });
    assert.equal(ratioOverride.entries[0]?.fiber, 17.5);
    assert.equal(ratioOverride.entries[0]?.kcal, 740);

    const foodOverride = updateEntry(s1, entry.id, { food: oats, amount: 200, fiber: null });
    assert.equal(foodOverride.entries[0]?.fiber, undefined);
    assert.equal(foodOverride.entries[0]?.kcal, 740);
  });

  test("importMacroFactorRows persists parsed fiber on entries and recents when present", () => {
    const csv = `"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)","Fiber (g)"
"2026-12-20","08:00","Oats","g","50","1","185","3.5","30","6.5","5.2"
"2026-12-20","08:00","Skyr","g","200","1","128","0","8","24",""
`;
    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.rows.length, 2);

    const imported = importMacroFactorRows(createInitialFoodLogState(), parsed.rows, "clear-all");
    const oatsEntry = imported.state.entries.find((e) => e.name === "Oats")!;
    const skyrEntry = imported.state.entries.find((e) => e.name === "Skyr")!;
    assert.equal(oatsEntry.fiber, 5.2);
    assert.equal(skyrEntry.fiber, undefined);

    const oatsRecent = imported.state.recents.find((r) => r.food.name === "Oats")!;
    const skyrRecent = imported.state.recents.find((r) => r.food.name === "Skyr")!;
    assert.equal(oatsRecent.food.per100g.fiber, 10.4);
    assert.equal(skyrRecent.food.per100g.fiber, undefined);
  });

  test("syncWeightToGoalPlan preserves explicit custom fiber target", () => {
    const plan = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 76,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      customFiber: 38,
    });
    const applied = applyGoalPlan(createInitialFoodLogState(), plan);
    assert.equal(applied.targets.fiber, 38);

    const synced = syncWeightToGoalPlan(applied, 80, "2026-12-27");
    assert.equal(synced.targets.fiber, 38);
    assert.equal(synced.goalPlan?.plannedTargets.fiber, 38);
  });

  test("getInferredMealCopySuggestions matches exact yesterday hour with mealLabel, multi-item summaries, and sorted availableMeals", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    // Seed 4 prior days (Dec 22-25) with habitual meals at 8:00, 13:00, and 19:00
    for (let offset = -5; offset <= -2; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Owsianka" }).state;
      state = logQuickAdd(state, { date, hour: 13, kcal: 600, name: "Kurczak" }).state;
      state = logQuickAdd(state, { date, hour: 19, kcal: 500, name: "Kolacja" }).state;
    }

    // Log yesterday meals out of chronological order to verify availableMeals sorting
    // Yesterday 19:00: single item without mealLabel -> "Twaróg"
    const y19 = logQuickAdd(state, {
      date: yesterday,
      hour: 19,
      kcal: 310,
      protein: 28,
      fat: 8,
      carbs: 30,
      name: "Twaróg",
    });
    state = y19.state;

    // Yesterday 08:00: two items without explicit mealLabel -> "Owsianka + 1", 520 kcal
    const y8a = logQuickAdd(state, {
      date: yesterday,
      hour: 8,
      kcal: 350,
      protein: 14,
      fat: 8,
      carbs: 54,
      name: "Owsianka",
    });
    state = y8a.state;
    const y8b = logQuickAdd(state, {
      date: yesterday,
      hour: 8,
      kcal: 170,
      protein: 18,
      fat: 0,
      carbs: 10,
      name: "Skyr",
    });
    state = y8b.state;

    // Yesterday 13:00: batch with explicit mealLabel -> "Obiad białkowy"
    const y13 = logMealBatch(state, {
      date: yesterday,
      hour: 13,
      mealLabel: "  Obiad białkowy  ",
      items: [
        { kind: "quick", key: "1", kcal: 420, protein: 40, fat: 10, carbs: 40, name: "Kurczak" },
        { kind: "quick", key: "2", kcal: 220, protein: 6, fat: 2, carbs: 45, name: "Ryż" },
      ],
    });
    state = y13.state;

    const suggestions = getInferredMealCopySuggestions(state, today, today);
    assert.equal(suggestions.size, 3);

    const s8 = suggestions.get(8);
    assert.ok(s8);
    assert.equal(s8.targetHour, 8);
    assert.equal(s8.sourceDate, yesterday);
    assert.equal(s8.questionLabel, "Copy from yesterday?");
    assert.equal(s8.shortSourceLabel, "yesterday");
    assert.deepEqual(s8.matchedMeal, {
      sourceDate: yesterday,
      sourceHour: 8,
      entryIds: [y8a.entry.id, y8b.entry.id],
      mealSummary: "Owsianka + 1",
      itemCount: 2,
      totals: { kcal: 520, protein: 32, fat: 8, carbs: 64 },
    });
    assert.deepEqual(
      s8.availableMeals.map((m) => m.sourceHour),
      [8, 13, 19],
    );
    assert.equal(s8.availableMeals[0]?.itemCount, 2);
    assert.deepEqual(s8.availableMeals[1]?.totals, { kcal: 640, protein: 46, fat: 12, carbs: 85 });
    assert.equal(s8.availableMeals[2]?.itemCount, 1);

    const s13 = suggestions.get(13);
    assert.ok(s13);
    assert.equal(s13.matchedMeal?.mealSummary, "Obiad białkowy");
    assert.equal(s13.matchedMeal?.itemCount, 2);
    assert.deepEqual(s13.matchedMeal?.totals, { kcal: 640, protein: 46, fat: 12, carbs: 85 });
    assert.deepEqual(
      s13.matchedMeal?.entryIds,
      y13.entries.map((e) => e.id),
    );

    const s19 = suggestions.get(19);
    assert.ok(s19);
    assert.equal(s19.matchedMeal?.mealSummary, "Twaróg");
    assert.equal(s19.matchedMeal?.itemCount, 1);
    assert.deepEqual(s19.matchedMeal?.totals, { kcal: 310, protein: 28, fat: 8, carbs: 30 });
  });

  test("getInferredMealCopySuggestions emits matchedMeal: null on shifted schedule while listing all prevDate eaten meals", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    // Establish habitual hours 8, 13, 19 over 4 days (Dec 22-25)
    for (let offset = -5; offset <= -2; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Breakfast" }).state;
      state = logQuickAdd(state, { date, hour: 13, kcal: 600, name: "Lunch" }).state;
      state = logQuickAdd(state, { date, hour: 19, kcal: 500, name: "Dinner" }).state;
    }

    // With zero eaten entries on yesterday, no suggestions are emitted at all
    assert.equal(getInferredMealCopySuggestions(state, today, today).size, 0);

    // Yesterday: 08:00, 15:00 (outside [12, 14]), 20:00 (h+1 for 19)
    const y20 = logQuickAdd(state, {
      date: yesterday,
      hour: 20,
      kcal: 340,
      protein: 30,
      fat: 6,
      carbs: 40,
      name: "Twaróg",
    });
    state = y20.state;
    const y15 = logQuickAdd(state, {
      date: yesterday,
      hour: 15,
      kcal: 640,
      protein: 50,
      fat: 14,
      carbs: 78,
      name: "Kurczak z ryżem",
    });
    state = y15.state;
    const y8 = logQuickAdd(state, {
      date: yesterday,
      hour: 8,
      kcal: 520,
      protein: 32,
      fat: 10,
      carbs: 72,
      name: "Owsianka",
    });
    state = y8.state;

    const suggestions = getInferredMealCopySuggestions(state, today, today);
    assert.equal(suggestions.size, 3);

    // 13:00 has no match in [12, 14] -> matchedMeal is null, availableMeals lists all 3 sorted chronologically
    const s13 = suggestions.get(13);
    assert.ok(s13);
    assert.equal(s13.matchedMeal, null);
    assert.deepEqual(
      s13.availableMeals.map((m) => m.sourceHour),
      [8, 15, 20],
    );
    assert.deepEqual(s13.availableMeals[1]?.entryIds, [y15.entry.id]);

    // 08:00 matches 08:00 and 19:00 matches 20:00 (h+1)
    assert.equal(suggestions.get(8)?.matchedMeal?.sourceHour, 8);
    assert.equal(suggestions.get(19)?.matchedMeal?.sourceHour, 20);
  });

  test("getInferredMealCopySuggestions prefers h - 1 over h + 1 when exact h is empty on prevDate", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    // Establish habitual hours 8 and 13 over 4 days (Dec 22-25)
    for (let offset = -5; offset <= -2; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Breakfast" }).state;
      state = logQuickAdd(state, { date, hour: 13, kcal: 600, name: "Lunch" }).state;
    }

    // Yesterday: 8 is empty, both 7 (h-1) and 9 (h+1) are populated -> must pick 7
    const y7 = logQuickAdd(state, { date: yesterday, hour: 7, kcal: 300, name: "Early Oats" });
    state = y7.state;
    state = logQuickAdd(state, { date: yesterday, hour: 9, kcal: 350, name: "Late Eggs" }).state;

    // Yesterday: 13 and 12 are empty, 14 (h+1) is populated -> must pick 14
    const y14 = logQuickAdd(state, { date: yesterday, hour: 14, kcal: 640, name: "Late Lunch" });
    state = y14.state;

    const suggestions = getInferredMealCopySuggestions(state, today, today);
    assert.equal(suggestions.get(8)?.matchedMeal?.sourceHour, 7);
    assert.deepEqual(suggestions.get(8)?.matchedMeal?.entryIds, [y7.entry.id]);
    assert.equal(suggestions.get(8)?.matchedMeal?.mealSummary, "Early Oats");
    assert.deepEqual(
      suggestions.get(8)?.availableMeals.map((m) => m.sourceHour),
      [7, 9, 14],
    );

    assert.equal(suggestions.get(13)?.matchedMeal?.sourceHour, 14);
    assert.deepEqual(suggestions.get(13)?.matchedMeal?.entryIds, [y14.entry.id]);
    assert.equal(suggestions.get(13)?.matchedMeal?.mealSummary, "Late Lunch");
  });

  test("getInferredMealCopySuggestions suppresses when selectedDate has eaten or planned entry in [h - 1, h + 1]", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    for (let offset = -5; offset <= -1; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Breakfast" }).state;
      state = logQuickAdd(state, { date, hour: 13, kcal: 600, name: "Lunch" }).state;
      state = logQuickAdd(state, { date, hour: 19, kcal: 500, name: "Dinner" }).state;
    }

    // Eaten entry at 09:00 suppresses inferred 08:00
    state = logQuickAdd(state, { date: today, hour: 9, kcal: 250, name: "Late Breakfast" }).state;

    // Planned entry at 12:00 suppresses inferred 13:00
    const plannedLunch = logQuickAdd(state, { date: today, hour: 12, kcal: 500, name: "Planned Lunch" });
    state = {
      ...plannedLunch.state,
      entries: plannedLunch.state.entries.map((e) =>
        e.id === plannedLunch.entry.id ? { ...e, status: "planned" as const } : e,
      ),
    };

    const suggestions = getInferredMealCopySuggestions(state, today, today);
    assert.equal(suggestions.has(8), false);
    assert.equal(suggestions.has(13), false);
    assert.equal(suggestions.has(19), true);
    assert.equal(suggestions.get(19)?.sourceDate, yesterday);
    assert.equal(suggestions.get(19)?.matchedMeal?.sourceHour, 19);
  });

  test("getInferredMealCopySuggestions suppresses on fasting days and excludes planned entries on prevDate", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    for (let offset = -5; offset <= -2; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Breakfast" }).state;
      state = logQuickAdd(state, { date, hour: 13, kcal: 600, name: "Lunch" }).state;
    }

    // Yesterday 08:00 is planned-only -> excluded from both matchedMeal and availableMeals
    const y8Planned = logQuickAdd(state, { date: yesterday, hour: 8, kcal: 400, name: "Unconfirmed Breakfast" });
    state = {
      ...y8Planned.state,
      entries: y8Planned.state.entries.map((e) =>
        e.id === y8Planned.entry.id ? { ...e, status: "planned" as const } : e,
      ),
    };

    // Yesterday 13:00 is planned -> with only planned entries on prevDate, return empty Map
    const y13Planned = logQuickAdd(state, { date: yesterday, hour: 13, kcal: 600, name: "Planned Lunch" });
    state = {
      ...y13Planned.state,
      entries: y13Planned.state.entries.map((e) =>
        e.id === y13Planned.entry.id ? { ...e, status: "planned" as const } : e,
      ),
    };
    assert.equal(getInferredMealCopySuggestions(state, today, today).size, 0);

    // Add eaten entry at 14:00 -> planned 08:00 & 13:00 stay excluded; 08:00 gets matchedMeal: null, 13:00 matches 14:00
    const y14Eaten = logQuickAdd(state, { date: yesterday, hour: 14, kcal: 550, name: "Eaten Lunch" });
    state = y14Eaten.state;

    const normal = getInferredMealCopySuggestions(state, today, today);
    assert.equal(normal.get(8)?.matchedMeal, null);
    assert.deepEqual(
      normal.get(8)?.availableMeals.map((m) => m.sourceHour),
      [14],
    );
    assert.equal(normal.get(13)?.matchedMeal?.sourceHour, 14);
    assert.deepEqual(normal.get(13)?.matchedMeal?.entryIds, [y14Eaten.entry.id]);
    assert.deepEqual(
      normal.get(13)?.availableMeals.map((m) => m.sourceHour),
      [14],
    );

    // Fasting day suppresses everything
    const fasting = getInferredMealCopySuggestions(state, today, today, { isFastingDay: true });
    assert.equal(fasting.size, 0);
  });

  test("getInferredMealCopySuggestions uses relative day labels and returns empty with fewer than 4 logged days", () => {
    const today: DateKey = "2026-12-27";
    const tomorrow: DateKey = "2026-12-28";
    let state = createInitialFoodLogState();

    // Only 3 logged days in lookback -> empty
    for (let offset = -3; offset <= -1; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 8, kcal: 400, name: "Breakfast" }).state;
    }
    assert.equal(getInferredMealCopySuggestions(state, today, today).size, 0);

    // Add 4th logged day in lookback + an eaten entry today
    state = logQuickAdd(state, { date: shiftDateKey(today, -4), hour: 8, kcal: 400, name: "Breakfast" }).state;
    state = logQuickAdd(state, { date: today, hour: 8, kcal: 420, name: "Today Oats" }).state;

    // Viewing tomorrow (prevDate === today) -> "Copy from today?"
    const forTomorrow = getInferredMealCopySuggestions(state, tomorrow, today);
    assert.equal(forTomorrow.get(8)?.questionLabel, "Copy from today?");
    assert.equal(forTomorrow.get(8)?.shortSourceLabel, "today");
    assert.equal(forTomorrow.get(8)?.sourceDate, today);

    // Viewing a past date (2026-12-22, prevDate === 2026-12-21) -> "Copy from previous day?"
    const olderTarget: DateKey = "2026-12-22";
    const prevOfOlder: DateKey = "2026-12-21";
    const withOlder = logQuickAdd(state, { date: prevOfOlder, hour: 8, kcal: 390, name: "Older Oats" }).state;
    const forOlder = getInferredMealCopySuggestions(withOlder, olderTarget, today);
    assert.equal(forOlder.get(8)?.questionLabel, "Copy from previous day?");
    assert.equal(forOlder.get(8)?.shortSourceLabel, "previous day");
    assert.equal(forOlder.get(8)?.sourceDate, prevOfOlder);
  });

  test("getInferredMealCopySuggestions clamps boundary hours 0 and 23 without wrapping across midnight", () => {
    const today: DateKey = "2026-12-27";
    const yesterday: DateKey = "2026-12-26";
    let state = createInitialFoodLogState();

    // Establish habitual hours 0 and 23 over 4 days (Dec 22-25)
    for (let offset = -5; offset <= -2; offset += 1) {
      const date = shiftDateKey(today, offset);
      state = logQuickAdd(state, { date, hour: 0, kcal: 200, name: "Midnight Shake" }).state;
      state = logQuickAdd(state, { date, hour: 23, kcal: 300, name: "Late Snack" }).state;
    }

    // Yesterday has 01:00 (h+1 for 0) and 22:00 (h-1 for 23); exact 0 and 23 are empty
    const y1 = logQuickAdd(state, { date: yesterday, hour: 1, kcal: 210, name: "After Midnight" });
    state = y1.state;
    const y22 = logQuickAdd(state, { date: yesterday, hour: 22, kcal: 310, name: "Before Midnight" });
    state = y22.state;

    const suggestions = getInferredMealCopySuggestions(state, today, today);
    assert.equal(suggestions.get(0)?.matchedMeal?.sourceHour, 1);
    assert.deepEqual(suggestions.get(0)?.matchedMeal?.entryIds, [y1.entry.id]);
    assert.equal(suggestions.get(23)?.matchedMeal?.sourceHour, 22);
    assert.deepEqual(suggestions.get(23)?.matchedMeal?.entryIds, [y22.entry.id]);

    // Logging at 23:00 today must suppress 23:00 only — never wrap to suppress 00:00
    const withLateToday = logQuickAdd(state, { date: today, hour: 23, kcal: 280, name: "Tonight Snack" }).state;
    const afterLate = getInferredMealCopySuggestions(withLateToday, today, today);
    assert.equal(afterLate.has(23), false);
    assert.equal(afterLate.has(0), true);
  });

  describe("recipes (CRUD and logRecipe)", () => {
    function sampleStandardRecipe(overrides?: Partial<StandardRecipe>): StandardRecipe {
      return {
        kind: "standard",
        id: "rec-oats",
        name: "Protein Oatmeal",
        servingsCount: 2,
        servingLabel: "bowl",
        cookedWeightGrams: 500,
        ingredients: [
          {
            id: "ing-oats",
            foodId: "food-oats",
            name: "Oats",
            source: "polish-staples",
            per100g: { kcal: 380, protein: 13, fat: 7, carbs: 66, fiber: 10, sugars: 1, saturatedFat: 1.2, salt: 0.02 },
            grams: 100,
          },
          {
            id: "ing-whey",
            foodId: "food-whey",
            name: "Whey Protein",
            source: "custom",
            per100g: { kcal: 400, protein: 80, fat: 6, carbs: 6, fiber: 0, sugars: 4, saturatedFat: 3, salt: 0.5 },
            grams: 60,
          },
          {
            id: "ing-water",
            foodId: "food-water",
            name: "Water",
            source: "custom",
            per100g: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
            grams: 340,
          },
        ],
        updatedAt: "2026-12-27T10:00:00.000Z",
        ...overrides,
      };
    }

    function sampleBakersRecipe(): BakersRecipe {
      const template = BAKERS_RECIPE_TEMPLATES.find((t) => t.id === "template-neapolitan-poolish")!;
      return {
        ...template,
        id: "rec-pizza-poolish",
        name: "My Poolish Pizza",
        updatedAt: "2026-12-27T11:00:00.000Z",
      };
    }

    test("saveRecipe, saveRecipes, and deleteRecipe manage recipes sorted by updatedAt desc", () => {
      let state = createInitialFoodLogState();
      const older = sampleStandardRecipe({ id: "r-1", name: "Older", updatedAt: "2026-12-25T10:00:00.000Z" });
      const newer = sampleBakersRecipe();

      state = saveRecipe(state, older);
      state = saveRecipe(state, newer);
      assert.deepEqual(
        state.recipes.map((r) => r.id),
        ["rec-pizza-poolish", "r-1"],
      );

      // Upsert existing recipe with newer timestamp moves it to front
      const updatedOlder = { ...older, name: "Updated Older", updatedAt: "2026-12-27T12:00:00.000Z" };
      state = saveRecipe(state, updatedOlder);
      assert.equal(state.recipes.length, 2);
      assert.equal(state.recipes[0]?.id, "r-1");
      assert.equal(state.recipes[0]?.name, "Updated Older");

      // Batch upsert via saveRecipes
      const batchNew = sampleStandardRecipe({ id: "r-3", name: "Batch New", updatedAt: "2026-12-27T15:00:00.000Z" });
      const batchUpdate = { ...newer, name: "Batch Updated Pizza", updatedAt: "2026-12-27T14:00:00.000Z" };
      state = saveRecipes(state, [batchUpdate, batchNew]);
      assert.deepEqual(
        state.recipes.map((r) => r.id),
        ["r-3", "rec-pizza-poolish", "r-1"],
      );
      assert.equal(state.recipes[1]?.name, "Batch Updated Pizza");

      // Empty saveRecipes is a reference no-op
      assert.equal(saveRecipes(state, []), state);

      // deleteRecipe removes by id and is no-op for missing id
      assert.equal(deleteRecipe(state, "does-not-exist"), state);
      state = deleteRecipe(state, "r-1");
      assert.deepEqual(
        state.recipes.map((r) => r.id),
        ["r-3", "rec-pizza-poolish"],
      );
    });

    test("logRecipe logs Standard recipe in single-entry mode by serving and by grams without mutating on later edit", () => {
      const recipe = sampleStandardRecipe();
      let state = saveRecipe(createInitialFoodLogState(), recipe);
      const nutrition = computeRecipeNutrition(recipe);

      // Log 1 bowl (1 serving = half the batch)
      const res1 = logRecipe(state, {
        recipe,
        date: "2026-12-27",
        hour: 8,
        unit: "serving",
        amount: 1,
        mode: "single",
        now: "2026-12-27T08:00:00.000Z",
      });
      state = res1.state;
      assert.equal(res1.entries.length, 1);
      const entry1 = res1.entries[0]!;
      assert.equal(entry1.foodId, `recipe:${recipe.id}`);
      assert.equal(entry1.source, "custom");
      assert.equal(entry1.servingLabel, "bowl");
      assert.equal(entry1.totalGrams, 250);
      assert.equal(entry1.kcal, nutrition.perServingMacros.kcal);
      assert.equal(entry1.protein, nutrition.perServingMacros.protein);
      assert.equal(entry1.fiber, nutrition.perServingMacros.fiber);
      assert.equal(entry1.salt, nutrition.perServingMacros.salt);

      // Log 100 g finished weight (= 20% of 500 g batch)
      const res2 = logRecipe(state, {
        recipe,
        date: "2026-12-27",
        hour: 12,
        unit: "grams",
        amount: 100,
        status: "planned",
        now: "2026-12-27T12:00:00.000Z",
      });
      state = res2.state;
      const entry2 = res2.entries[0]!;
      assert.equal(entry2.servingLabel, "g");
      assert.equal(entry2.totalGrams, 100);
      assert.equal(entry2.status, "planned");
      assert.equal(entry2.kcal, Math.round(nutrition.batchMacros.kcal * 0.2));

      // Editing the recipe later does NOT mutate historical entries
      const editedRecipe: StandardRecipe = {
        ...recipe,
        name: "Renamed Double Oats",
        ingredients: recipe.ingredients.map((i) => ({ ...i, grams: i.grams * 2 })),
        updatedAt: "2026-12-27T16:00:00.000Z",
      };
      state = saveRecipe(state, editedRecipe);
      const historical = state.entries.find((e) => e.id === entry1.id)!;
      assert.equal(historical.name, "Protein Oatmeal");
      assert.equal(historical.kcal, entry1.kcal);
      assert.equal(historical.totalGrams, 250);
    });

    test("logRecipe logs Standard recipe in explode mode, skipping pure water and grouping under one mealId", () => {
      const recipe = sampleStandardRecipe();
      const res = logRecipe(createInitialFoodLogState(), {
        recipe,
        date: "2026-12-27",
        hour: 9,
        unit: "serving",
        amount: 1,
        mode: "explode",
        now: "2026-12-27T09:00:00.000Z",
      });

      // Oats + Whey logged; pure water skipped
      assert.equal(res.entries.length, 2);
      const mealId = res.entries[0]!.mealId;
      assert.ok(mealId);
      for (const e of res.entries) {
        assert.equal(e.mealId, mealId);
        assert.equal(e.mealLabel, recipe.name);
      }
      const oats = res.entries.find((e) => e.foodId === "food-oats")!;
      const whey = res.entries.find((e) => e.foodId === "food-whey")!;
      assert.equal(oats.totalGrams, 50);
      assert.equal(whey.totalGrams, 30);

      const expected = computeRecipeNutrition(recipe).perServingMacros;
      const totals = sumMacros(res.entries);
      assert.equal(totals.kcal, expected.kcal);
      assert.equal(totals.protein, expected.protein);
    });

    test("logRecipe logs Baker's recipe in single-entry mode (unit, slice, grams, full vs dough)", () => {
      const pizza = sampleBakersRecipe();
      const fullNutrition = computeRecipeNutrition(pizza, { bakersScope: "full" });
      const doughNutrition = computeRecipeNutrition(pizza, { bakersScope: "dough" });

      // 1 full pizza
      const fullRes = logRecipe(createInitialFoodLogState(), {
        recipe: pizza,
        date: "2026-12-27",
        hour: 19,
        unit: "serving",
        amount: 1,
        mode: "single",
        bakersScope: "full",
      });
      assert.equal(fullRes.entries.length, 1);
      assert.equal(fullRes.entries[0]!.servingLabel, "pizza");
      assert.equal(fullRes.entries[0]!.foodId, `recipe:${pizza.id}`);
      assert.equal(fullRes.entries[0]!.kcal, fullNutrition.perServingMacros.kcal);

      // 2 slices (2/8 = 0.25 of 1 pizza)
      const sliceRes = logRecipe(createInitialFoodLogState(), {
        recipe: pizza,
        date: "2026-12-27",
        hour: 19,
        unit: "slice",
        amount: 2,
        mode: "single",
        bakersScope: "full",
      });
      assert.equal(sliceRes.entries.length, 1);
      assert.equal(sliceRes.entries[0]!.servingLabel, "slice (1/8)");
      assert.ok(Math.abs(sliceRes.entries[0]!.kcal - Math.round(fullNutrition.perServingMacros.kcal * 0.25)) <= 1);

      // 1 dough-only ball
      const doughRes = logRecipe(createInitialFoodLogState(), {
        recipe: pizza,
        date: "2026-12-27",
        hour: 19,
        unit: "serving",
        amount: 1,
        mode: "single",
        bakersScope: "dough",
      });
      assert.equal(doughRes.entries[0]!.foodId, `recipe:${pizza.id}:dough`);
      assert.equal(doughRes.state.recents[0]?.food.id, `recipe:${pizza.id}:dough`);
      assert.equal(doughRes.entries[0]!.kcal, doughNutrition.perServingMacros.kcal);
      assert.ok(doughRes.entries[0]!.kcal < fullRes.entries[0]!.kcal);
    });

    test("logRecipe explodes Baker's recipe without double-counting preferment flour and respects bakersScope", () => {
      const pizza = sampleBakersRecipe();
      const fullNutrition = computeRecipeNutrition(pizza, { bakersScope: "full" });
      const doughNutrition = computeRecipeNutrition(pizza, { bakersScope: "dough" });

      // Explode 1 full pizza (poolish 30% preferment + 3 toppings)
      const fullExploded = logRecipe(createInitialFoodLogState(), {
        recipe: pizza,
        date: "2026-12-27",
        hour: 20,
        unit: "serving",
        amount: 1,
        mode: "explode",
        bakersScope: "full",
      });
      // Expect flour (1 entry, NOT 2!), salt, dry yeast, + 3 toppings = 6 entries (no water)
      assert.equal(fullExploded.entries.length, 6);
      const flourEntries = fullExploded.entries.filter((e) => e.foodId === "pl-maka-pszenna-00");
      assert.equal(flourEntries.length, 1);

      const mealId = fullExploded.entries[0]!.mealId;
      assert.ok(mealId);
      assert.ok(fullExploded.entries.every((e) => e.mealId === mealId && e.mealLabel === pizza.name));

      const fullTotals = sumMacros(fullExploded.entries);
      assert.ok(
        Math.abs(fullTotals.kcal - fullNutrition.perServingMacros.kcal) <= 2,
        `expected exploded kcal (${fullTotals.kcal}) to match single-entry (${fullNutrition.perServingMacros.kcal})`,
      );

      // Explode 1 dough-only ball -> omits toppings
      const doughExploded = logRecipe(createInitialFoodLogState(), {
        recipe: pizza,
        date: "2026-12-27",
        hour: 20,
        unit: "serving",
        amount: 1,
        mode: "explode",
        bakersScope: "dough",
      });
      // Flour + salt + dry yeast = 3 entries
      assert.equal(doughExploded.entries.length, 3);
      const doughTotals = sumMacros(doughExploded.entries);
      assert.ok(
        Math.abs(doughTotals.kcal - doughNutrition.perServingMacros.kcal) <= 2,
        `expected exploded dough kcal (${doughTotals.kcal}) to match dough-only (${doughNutrition.perServingMacros.kcal})`,
      );
    });

    test("logRecipe propagates alcohol and glycemicIndex in both single and explode modes", () => {
      const wineBolognese: StandardRecipe = {
        kind: "standard",
        id: "rec-wine-bolognese",
        name: "Bolognese with Wine",
        servingsCount: 2,
        servingLabel: "portion",
        cookedWeightGrams: 500,
        ingredients: [
          {
            id: "ing-passata",
            foodId: "pl-passata-pomidorowa",
            name: "Passata",
            source: "polish-staples",
            per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2 },
            glycemicIndex: 38,
            grams: 300,
          },
          {
            id: "ing-wine",
            foodId: "pl-wino-czerwone",
            name: "Red Wine",
            source: "polish-staples",
            per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 10.3 },
            glycemicIndex: 15,
            grams: 200,
          },
        ],
        updatedAt: "2026-12-27T12:00:00.000Z",
      };

      const singleRes = logRecipe(createInitialFoodLogState(), {
        recipe: wineBolognese,
        date: "2026-12-27",
        hour: 19,
        unit: "serving",
        amount: 1,
        mode: "single",
      });
      assert.equal(singleRes.entries.length, 1);
      assert.equal(singleRes.entries[0]?.alcohol, 10.3);
      assert.equal(singleRes.entries[0]?.glycemicIndex, 31);

      const explodeRes = logRecipe(createInitialFoodLogState(), {
        recipe: wineBolognese,
        date: "2026-12-27",
        hour: 19,
        unit: "serving",
        amount: 1,
        mode: "explode",
      });
      assert.equal(explodeRes.entries.length, 2);
      const wineEntry = explodeRes.entries.find((e) => e.foodId === "pl-wino-czerwone");
      const passataEntry = explodeRes.entries.find((e) => e.foodId === "pl-passata-pomidorowa");
      assert.equal(wineEntry?.alcohol, 10.3);
      assert.equal(wineEntry?.glycemicIndex, 15);
      assert.equal(passataEntry?.alcohol, undefined);
      assert.equal(passataEntry?.glycemicIndex, 38);
    });
  });

  test("setShowGlycemicIndex defaults to true, toggles cleanly, and ignores no-ops", () => {
    const initial = createInitialFoodLogState();
    assert.equal(initial.showGlycemicIndex, DEFAULT_SHOW_GLYCEMIC_INDEX);
    assert.equal(initial.showGlycemicIndex, true);

    const same = setShowGlycemicIndex(initial, true);
    assert.equal(same, initial);

    const disabled = setShowGlycemicIndex(initial, false);
    assert.equal(disabled.showGlycemicIndex, false);

    const reenabled = setShowGlycemicIndex(disabled, true);
    assert.equal(reenabled.showGlycemicIndex, true);

    const invalid = setShowGlycemicIndex(reenabled, "yes" as unknown as boolean);
    assert.equal(invalid, reenabled);
  });

  test("preserves intrinsic glycemicIndex across log, edit, copy, move, saved meals, plan, and shared meal import", () => {
    const oats: FoodItem = {
      id: "test-gi-oats",
      name: "Płatki owsiane",
      source: "custom",
      glycemicIndex: 55,
      per100g: { kcal: 370, protein: 13, fat: 7, carbs: 60, fiber: 10 },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "porcja", label: "porcja", grams: 50 },
      ],
      defaultServingId: "porcja",
      defaultAmount: 1,
    };

    // 1. logFoodItem copies intrinsic GI without scaling by portion
    let state = createInitialFoodLogState();
    const logged = logFoodItem(state, { food: oats, date: "2026-12-20", hour: 8, servingId: "porcja", amount: 1 });
    state = logged.state;
    assert.equal(logged.entry.glycemicIndex, 55);

    // 2. updateEntry portion change preserves GI (does NOT scale it)
    state = updateEntry(state, logged.entry.id, { amount: 2 });
    assert.equal(state.entries[0]?.glycemicIndex, 55);
    assert.equal(state.entries[0]?.totalGrams, 100);

    // 3. updateEntry with food also preserves GI and allows explicit override or null clear
    state = updateEntry(state, logged.entry.id, { food: oats, amount: 1.5, glycemicIndex: 48 });
    assert.equal(state.entries[0]?.glycemicIndex, 48);

    // 4. copyEntries & moveEntries preserve GI
    const copied = copyEntriesWithIds(state, [logged.entry.id], "2026-12-21", 9, {
      todayKey: "2026-12-20",
      currentHour: 10,
    });
    const copiedEntry = copied.state.entries.find((e) => e.id === copied.createdIds[0]);
    assert.equal(copiedEntry?.glycemicIndex, 48);

    const moved = moveEntries(copied.state, [copied.createdIds[0]!], "2026-12-21", 10);
    assert.equal(moved.entries.find((e) => e.id === copied.createdIds[0])?.glycemicIndex, 48);

    // 5. Clearing GI with null removes the property
    const cleared = updateEntry(state, logged.entry.id, { glycemicIndex: null });
    assert.equal(cleared.entries[0]?.glycemicIndex, undefined);
    assert.equal("glycemicIndex" in (cleared.entries[0] ?? {}), false);

    // 6. stagedItemsToSavedMealItems, buildMealBundleFromEntries, saveMeal, and planMealBundle preserve GI
    const savedItems = stagedItemsToSavedMealItems([
      { kind: "food", key: "k1", food: oats, servingId: "porcja", amount: 1 },
    ]);
    assert.equal(savedItems[0]?.glycemicIndex, 55);

    const bundle = buildMealBundleFromEntries(state.entries, "2026-12-20", 8);
    assert.equal(bundle.items[0]?.glycemicIndex, 48);

    const planned = planMealBundle(state, { date: "2026-12-22", bundle });
    assert.equal(planned.entries[0]?.glycemicIndex, 48);

    // 7. importSharedMeal preserves GI on both entries and savedMeal items
    const imported = importSharedMeal(createInitialFoodLogState(), {
      meal: {
        title: "Owsianka",
        typicalHour: 8,
        items: [
          {
            foodId: oats.id,
            name: oats.name,
            source: "custom",
            servingId: "porcja",
            servingLabel: "porcja",
            servingGrams: 50,
            amount: 1,
            totalGrams: 50,
            kcal: 185,
            protein: 6.5,
            fat: 3.5,
            carbs: 30,
            fiber: 5,
            glycemicIndex: 55,
          },
        ],
      },
      mode: "eaten",
      date: "2026-12-23",
      hour: 8,
      alsoSave: true,
    });
    assert.equal(imported.entries[0]?.glycemicIndex, 55);
    assert.equal(imported.savedMeal?.items[0]?.glycemicIndex, 55);
  });

  test("defaults and updates showAlcohol and standardDrinkGrams preferences", () => {
    const initial = createInitialFoodLogState();
    assert.equal(initial.showAlcohol, true);
    assert.equal(initial.standardDrinkGrams, DEFAULT_STANDARD_DRINK_GRAMS);

    // No-op returns identical reference
    assert.equal(setShowAlcohol(initial, true), initial);
    assert.equal(setStandardDrinkGrams(initial, 10), initial);

    const hidden = setShowAlcohol(initial, false);
    assert.equal(hidden.showAlcohol, false);

    const usDrink = setStandardDrinkGrams(hidden, 14);
    assert.equal(usDrink.standardDrinkGrams, 14);

    const ukDrink = setStandardDrinkGrams(usDrink, 8);
    assert.equal(ukDrink.standardDrinkGrams, 8);

    // Invalid drink size is ignored
    assert.equal(setStandardDrinkGrams(ukDrink, 12 as unknown as 10), ukDrink);
  });

  test("defaults, updates, clears, and validates alcoholTrackingStartDate", () => {
    const initial = createInitialFoodLogState();
    assert.equal(initial.alcoholTrackingStartDate, null);

    // Clearing when already null is a no-op returning identical reference
    assert.equal(setAlcoholTrackingStartDate(initial, null), initial);

    // Setting a valid DateKey updates state
    const withDate = setAlcoholTrackingStartDate(initial, "2026-12-01");
    assert.equal(withDate.alcoholTrackingStartDate, "2026-12-01");

    // Setting the same DateKey is a no-op returning identical reference
    assert.equal(setAlcoholTrackingStartDate(withDate, "2026-12-01"), withDate);

    // Invalid and impossible calendar date strings are ignored without mutating state
    assert.equal(setAlcoholTrackingStartDate(withDate, "2026-12-1" as DateKey), withDate);
    assert.equal(setAlcoholTrackingStartDate(withDate, "2026-02-31"), withDate);
    assert.equal(setAlcoholTrackingStartDate(withDate, "0000-00-00"), withDate);
    assert.equal(setAlcoholTrackingStartDate(withDate, "not-a-date" as DateKey), withDate);
    assert.equal(setAlcoholTrackingStartDate(withDate, "" as DateKey), withDate);

    // Clearing to null resets back to auto mode
    const cleared = setAlcoholTrackingStartDate(withDate, null);
    assert.equal(cleared.alcoholTrackingStartDate, null);
    assert.equal(setAlcoholTrackingStartDate(cleared, null), cleared);
  });

  test("updateEntry sets, scales, and clears alcohol cleanly", () => {
    const paleAle: FoodItem = {
      id: "custom-pale-ale",
      name: "Pale Ale 4.3%",
      source: "custom",
      per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    let state = createInitialFoodLogState();
    const logged = logFoodItem(state, {
      food: paleAle,
      date: "2026-12-27",
      hour: 20,
      amount: 420,
      id: "e-ale",
    });
    state = logged.state;
    assert.equal(state.entries[0]?.alcohol, 14.3);

    // Direct patch rounds alcohol
    state = updateEntry(state, "e-ale", { alcohol: 15.66 });
    assert.equal(state.entries[0]?.alcohol, 15.7);

    // Portion change scales alcohol proportionally
    state = updateEntry(state, "e-ale", { amount: 210 });
    assert.equal(state.entries[0]?.alcohol, 7.9);

    // Passing null clears alcohol
    state = updateEntry(state, "e-ale", { alcohol: null });
    assert.equal(state.entries[0]?.alcohol, undefined);
    assert.equal("alcohol" in state.entries[0]!, false);

    // Recomputing from a non-alcoholic food strips prior alcohol
    state = updateEntry(state, "e-ale", { alcohol: 10 });
    assert.equal(state.entries[0]?.alcohol, 10);
    state = updateEntry(state, "e-ale", { food: skyr, amount: 150 });
    assert.equal(state.entries[0]?.alcohol, undefined);
  });

  test("importMacroFactorRows propagates optional alcohol onto entries and recents", () => {
    const csv = [
      "Date,Time,Food Name,Serving Size,Serving Qty,Serving Weight (g),Calories (kcal),Fat (g),Carbs (g),Protein (g),Fiber (g),Alcohol (g)",
      "2026-12-26,20:00,Hazy Pale Ale,pint,1,420,176,0,14.7,1.7,0,14.3",
      "2026-12-26,08:00,Skyr Naturalny,g,150,1,96,0,6,18,0,",
    ].join("\n");
    const parsed = parseMacroFactorCsv(csv);
    const res = importMacroFactorRows(createInitialFoodLogState(), parsed.rows, "merge");
    assert.equal(res.importedCount, 2);

    const ale = res.state.entries.find((e) => e.name === "Hazy Pale Ale");
    const skyrEntry = res.state.entries.find((e) => e.name === "Skyr Naturalny");
    assert.equal(ale?.alcohol, 14.3);
    assert.equal(skyrEntry?.alcohol, undefined);

    const aleRecent = res.state.recents.find((r) => r.food.name === "Hazy Pale Ale");
    assert.equal(aleRecent?.food.per100g.alcohol, 3.4);
  });

  test("claimWeeklyReview records stamps, dismisses week, and locks next week's focus", () => {
    const initial = createInitialFoodLogState();
    const claimed = claimWeeklyReview(initial, {
      weekKey: "2026-12-21",
      stampIds: ["perfect-week", "on-pace", "perfect-week"],
      claimedAt: "2026-12-28T08:35:00.000Z",
      nextWeekFocus: {
        weekKey: "2026-12-28",
        kind: "protein-days",
        targetValue: 5,
        title: "Hit ≥90% protein on 5+ days",
        lockedAt: "2026-12-28T08:35:00.000Z",
      },
    });

    assert.equal(claimed.lastDismissedReviewWeekKey, "2026-12-21");
    assert.deepEqual(claimed.weeklyReviewClaims?.["2026-12-21"], {
      weekKey: "2026-12-21",
      claimedAt: "2026-12-28T08:35:00.000Z",
      stampIds: ["perfect-week", "on-pace"],
    });
    assert.deepEqual(claimed.weeklyReviewFocuses?.["2026-12-28"], {
      weekKey: "2026-12-28",
      kind: "protein-days",
      targetValue: 5,
      title: "Hit ≥90% protein on 5+ days",
      lockedAt: "2026-12-28T08:35:00.000Z",
    });

    // Claiming a second week without a new focus preserves prior claims and focuses
    const second = claimWeeklyReview(claimed, {
      weekKey: "2026-12-28",
      stampIds: ["streak-milestone"],
      claimedAt: "2027-01-04T09:00:00.000Z",
      nextWeekFocus: null,
    });
    assert.equal(second.lastDismissedReviewWeekKey, "2026-12-28");
    assert.ok(second.weeklyReviewClaims?.["2026-12-21"]);
    assert.deepEqual(second.weeklyReviewClaims?.["2026-12-28"]?.stampIds, ["streak-milestone"]);
    assert.ok(second.weeklyReviewFocuses?.["2026-12-28"]);
  });

  test("setLeaderboardSettings toggles opt-in, scopes ownerId, trims or clears alias, and short-circuits no-ops", () => {
    const initial = createInitialFoodLogState();
    const optedIn = setLeaderboardSettings(initial, { optIn: true, alias: "  pzol_fit  ", ownerId: "  owner-42  " });
    assert.equal(optedIn.leaderboardOptIn, true);
    assert.equal(optedIn.leaderboardAlias, "pzol_fit");
    assert.equal(optedIn.leaderboardOwnerId, "owner-42");

    // No-op returns identical reference
    assert.equal(setLeaderboardSettings(optedIn, { optIn: true, alias: "pzol_fit", ownerId: "owner-42" }), optedIn);
    assert.equal(setLeaderboardSettings(optedIn, { optIn: true }), optedIn);

    // Opting out clears leaderboardOwnerId while preserving alias unless clearAlias or blank alias is passed
    const optedOut = setLeaderboardSettings(optedIn, { optIn: false });
    assert.equal(optedOut.leaderboardOptIn, false);
    assert.equal(optedOut.leaderboardAlias, "pzol_fit");
    assert.equal(optedOut.leaderboardOwnerId, undefined);
    assert.equal("leaderboardOwnerId" in optedOut, false);

    // Passing blank alias or clearAlias clears leaderboardAlias cleanly
    const cleared = setLeaderboardSettings(optedOut, { optIn: false, alias: "   " });
    assert.equal(cleared.leaderboardOptIn, false);
    assert.equal(cleared.leaderboardAlias, undefined);
    assert.equal("leaderboardAlias" in cleared, false);

    const clearedFlag = setLeaderboardSettings(optedIn, { optIn: false, clearAlias: true });
    assert.equal(clearedFlag.leaderboardOptIn, false);
    assert.equal(clearedFlag.leaderboardAlias, undefined);
    assert.equal(clearedFlag.leaderboardOwnerId, undefined);
  });

  test("healthPreferences default to off, toggle cleanly, and round-trip through preferences sync", () => {
    const initial = createInitialFoodLogState();
    assert.deepEqual(initial.healthPreferences, DEFAULT_HEALTH_PREFERENCES);

    const s1 = toggleHealthProfile(initial, "ibs");
    const s2 = toggleHealthProfile(s1, "hashimoto");
    const s3 = toggleAllergen(s2, "lactose");
    const s4 = toggleAllergen(s3, "dairy");

    // Canonical ordering preserved regardless of toggle order
    assert.deepEqual(s4.healthPreferences, {
      enabledProfiles: ["hashimoto", "ibs"],
      enabledAllergens: ["dairy", "lactose"],
    });

    // No-op setHealthPreferences returns identical reference
    const same = setHealthPreferences(s4, {
      enabledProfiles: ["ibs", "hashimoto", "ibs"],
      enabledAllergens: ["lactose", "dairy"],
    });
    assert.equal(same, s4);

    // Toggling off removes item
    const s5 = toggleHealthProfile(s4, "hashimoto");
    assert.deepEqual(s5.healthPreferences.enabledProfiles, ["ibs"]);
    const s6 = toggleAllergen(s5, "lactose");
    assert.deepEqual(s6.healthPreferences.enabledAllergens, ["dairy"]);

    // Sync diff emits a preferences record containing healthPreferences, and syncPull applies it
    const diffRecords = diffFoodLogState(initial, s6, "owner-1", "2026-12-28T10:00:00.000Z", () => "mut-1");
    const prefRecord = diffRecords.find((r) => r.entityType === "preferences");
    assert.ok(prefRecord?.payload);

    const serverRec: SyncServerRecord = {
      ownerId: "owner-1",
      entityType: "preferences",
      recordId: "singleton",
      op: "upsert",
      dateKey: null,
      payload: prefRecord.payload,
      clientUpdatedAt: "2026-12-28T10:00:00.000Z",
      serverSeq: 1,
      deviceId: "dev-a",
      updatedAt: "2026-12-28T10:00:00.000Z",
    };
    const pulled = applyServerSyncRecords(initial, [serverRec]);
    assert.equal(pulled.appliedCount, 1);
    assert.deepEqual(pulled.state.healthPreferences, {
      enabledProfiles: ["ibs"],
      enabledAllergens: ["dairy"],
    });
  });

  test("logFoodItem, updateEntry, stagedItemsToSavedMealItems, and planMealBundle preserve food health metadata", () => {
    const food: FoodItem = {
      id: "off-garlic-pasta-sauce",
      name: "Sos pomidorowy z czosnkiem",
      brand: "TestBrand",
      source: "openfoodfacts-pl",
      per100g: { kcal: 95, protein: 2.2, fat: 3.1, carbs: 14, fiber: 2, sugars: 9.5, saturatedFat: 0.5, salt: 2.0 },
      novaGroup: 4,
      allergens: ["dairy", "lactose"],
      traces: ["gluten", "soy"],
      dietaryTags: ["fodmap-onion-garlic", "fodmap-lactose"],
      ingredientMetadataSource: "off-ingredients",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 120,
    };

    const initial = createInitialFoodLogState();
    const { state: loggedState, entry } = logFoodItem(initial, {
      food,
      date: "2026-12-28",
      hour: 13,
      servingId: "g",
      amount: 120,
    });

    assert.equal(entry.novaGroup, 4);
    assert.deepEqual(entry.allergens, ["dairy", "lactose"]);
    assert.deepEqual(entry.traces, ["gluten", "soy"]);
    assert.deepEqual(entry.dietaryTags, ["fodmap-onion-garlic", "fodmap-lactose"]);
    assert.equal(entry.ingredientMetadataSource, "off-ingredients");

    const updated = updateEntry(loggedState, entry.id, { food, amount: 150 });
    const updatedEntry = updated.entries[0]!;
    assert.equal(updatedEntry.novaGroup, 4);
    assert.deepEqual(updatedEntry.allergens, ["dairy", "lactose"]);
    assert.deepEqual(updatedEntry.traces, ["gluten", "soy"]);
    assert.deepEqual(updatedEntry.dietaryTags, ["fodmap-onion-garlic", "fodmap-lactose"]);
    assert.equal(updatedEntry.ingredientMetadataSource, "off-ingredients");

    const savedItems = stagedItemsToSavedMealItems([{ kind: "food", key: "k1", food, servingId: "g", amount: 120 }]);
    const savedItem = savedItems[0]!;
    assert.equal(savedItem.novaGroup, 4);
    assert.deepEqual(savedItem.allergens, ["dairy", "lactose"]);
    assert.deepEqual(savedItem.traces, ["gluten", "soy"]);
    assert.deepEqual(savedItem.dietaryTags, ["fodmap-onion-garlic", "fodmap-lactose"]);
    assert.equal(savedItem.ingredientMetadataSource, "off-ingredients");

    const bundle = buildMealBundleFromEntries([updatedEntry], "2026-12-28", 13);
    const { entries: plannedEntries } = planMealBundle(updated, { date: "2026-12-29", bundle, hour: 13 });
    const plannedEntry = plannedEntries[0]!;
    assert.equal(plannedEntry.novaGroup, 4);
    assert.deepEqual(plannedEntry.allergens, ["dairy", "lactose"]);
    assert.deepEqual(plannedEntry.traces, ["gluten", "soy"]);
    assert.deepEqual(plannedEntry.dietaryTags, ["fodmap-onion-garlic", "fodmap-lactose"]);
    assert.equal(plannedEntry.ingredientMetadataSource, "off-ingredients");
  });

  test("updateEntry treats food health metadata atomically (never mixes fields across sources)", () => {
    const cleanFood: FoodItem = {
      id: "food-oat-milk",
      name: "Napój owsiany",
      source: "openfoodfacts-pl",
      per100g: { kcal: 45, protein: 1, fat: 1.5, carbs: 7 },
      novaGroup: 2,
      dietaryTags: ["heart-whole-food"],
      ingredientMetadataSource: "curated",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 200,
    };

    const mismatchedCandidateFood: FoodItem = {
      ...cleanFood,
      novaGroup: 4,
      allergens: ["dairy", "lactose"],
      traces: ["soy"],
      dietaryTags: ["fodmap-lactose"],
      ingredientMetadataSource: "off-tags",
    };

    const { state: loggedState, entry } = logFoodItem(createInitialFoodLogState(), {
      food: cleanFood,
      date: "2026-12-28",
      hour: 8,
      servingId: "g",
      amount: 200,
    });

    // Entry already has ingredientMetadataSource: "curated" with no allergens -> must NOT inherit allergens/traces from patch.food
    const updated = updateEntry(loggedState, entry.id, { food: mismatchedCandidateFood, amount: 250 });
    const updatedEntry = updated.entries[0]!;
    assert.equal(updatedEntry.ingredientMetadataSource, "curated");
    assert.equal(updatedEntry.novaGroup, 2);
    assert.equal(updatedEntry.allergens, undefined);
    assert.equal(updatedEntry.traces, undefined);
    assert.deepEqual(updatedEntry.dietaryTags, ["heart-whole-food"]);

    // Legacy entry with ingredientMetadataSource === undefined -> inherits full metadata unit from patch.food
    const legacyFood: FoodItem = {
      id: "legacy-bar",
      name: "Baton zbożowy",
      source: "openfoodfacts-pl",
      per100g: { kcal: 400, protein: 8, fat: 12, carbs: 64 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 40,
    };
    const { state: legacyState, entry: legacyEntry } = logFoodItem(createInitialFoodLogState(), {
      food: legacyFood,
      date: "2026-12-28",
      hour: 11,
      servingId: "g",
      amount: 40,
    });
    const enrichedFood: FoodItem = {
      ...legacyFood,
      novaGroup: 4,
      allergens: ["gluten"],
      ingredientMetadataSource: "off-tags",
    };
    const enriched = updateEntry(legacyState, legacyEntry.id, { food: enrichedFood, amount: 50 });
    const enrichedEntry = enriched.entries[0]!;
    assert.equal(enrichedEntry.ingredientMetadataSource, "off-tags");
    assert.equal(enrichedEntry.novaGroup, 4);
    assert.deepEqual(enrichedEntry.allergens, ["gluten"]);
  });

  test("bowel tracking CRUD, sorting by hour/minute/createdAt, and toggle preserves stored entries", () => {
    let state = createInitialFoodLogState();
    assert.equal(state.showBowelTracking, DEFAULT_SHOW_BOWEL_TRACKING);
    assert.deepEqual(state.bowelEntries, []);

    state = setShowBowelTracking(state, true);
    assert.equal(state.showBowelTracking, true);
    assert.equal(setShowBowelTracking(state, true), state);

    const first = logBowelEntry(
      state,
      {
        date: "2026-12-29",
        hour: 14,
        minute: 30,
        bristolType: 4,
        volume: "medium",
        urgency: "normal",
        symptoms: ["bloating", "bloating", "gas"],
        note: "  Normal afternoon  ",
      },
      "2026-12-29T14:30:00.000Z",
    );
    state = first.state;
    assert.equal(first.entry.bristolType, 4);
    assert.deepEqual(first.entry.symptoms, ["bloating", "gas"]);
    assert.equal(first.entry.note, "Normal afternoon");

    const second = logBowelEntry(
      state,
      {
        date: "2026-12-29",
        hour: 8,
        minute: 15,
        bristolType: 3,
      },
      "2026-12-29T08:15:00.000Z",
    );
    state = second.state;

    const third = logBowelEntry(
      state,
      {
        date: "2026-12-29",
        hour: 8,
        bristolType: 2,
        blood: true,
      },
      "2026-12-29T08:05:00.000Z",
    );
    state = third.state;

    const otherDay = logBowelEntry(
      state,
      {
        date: "2026-12-28",
        hour: 19,
        bristolType: 5,
      },
      "2026-12-28T19:00:00.000Z",
    );
    state = otherDay.state;

    const forDay = bowelEntriesForDate(state, "2026-12-29");
    assert.deepEqual(
      forDay.map((e) => e.id),
      [third.entry.id, second.entry.id, first.entry.id],
    );

    // Update entry: change type, clear optional fields, and bump updatedAt
    state = updateBowelEntry(
      state,
      first.entry.id,
      {
        bristolType: 6,
        urgency: "urgent",
        symptoms: [],
        mucus: true,
        note: "   ",
      },
      "2026-12-29T15:00:00.000Z",
    );
    const updatedFirst = state.bowelEntries.find((e) => e.id === first.entry.id)!;
    assert.equal(updatedFirst.bristolType, 6);
    assert.equal(updatedFirst.urgency, "urgent");
    assert.equal(updatedFirst.symptoms, undefined);
    assert.equal(updatedFirst.mucus, true);
    assert.equal(updatedFirst.note, undefined);
    assert.equal(updatedFirst.createdAt, "2026-12-29T14:30:00.000Z");
    assert.equal(updatedFirst.updatedAt, "2026-12-29T15:00:00.000Z");

    // Explicit undefined clears EVERY optional field (matching BowelLogSheet edit save payload)
    state = updateBowelEntry(
      state,
      first.entry.id,
      {
        bristolType: 4,
        volume: undefined,
        urgency: undefined,
        symptoms: undefined,
        blood: undefined,
        mucus: undefined,
        note: undefined,
      },
      "2026-12-29T15:05:00.000Z",
    );
    const clearedFirst = state.bowelEntries.find((e) => e.id === first.entry.id)!;
    assert.equal(clearedFirst.bristolType, 4);
    assert.equal(clearedFirst.volume, undefined);
    assert.equal(clearedFirst.urgency, undefined);
    assert.equal(clearedFirst.symptoms, undefined);
    assert.equal(clearedFirst.blood, undefined);
    assert.equal(clearedFirst.mucus, undefined);
    assert.equal(clearedFirst.note, undefined);

    // No-op update/delete on unknown id preserves state reference
    assert.equal(updateBowelEntry(state, "non-existent", { bristolType: 1 }), state);
    assert.equal(deleteBowelEntry(state, "non-existent"), state);

    // Toggling off hides UI without deleting stored entries
    state = setShowBowelTracking(state, false);
    assert.equal(state.showBowelTracking, false);
    assert.equal(state.bowelEntries.length, 4);

    // Deleting an entry removes only that entry
    state = deleteBowelEntry(state, second.entry.id);
    assert.equal(state.bowelEntries.length, 3);
    assert.equal(
      state.bowelEntries.some((e) => e.id === second.entry.id),
      false,
    );
  });

  test("dashboardLayout defaults, visibility toggles, reorder, move, normalization, and reset", () => {
    const initial = createInitialFoodLogState();
    assert.deepEqual(initial.dashboardLayout, DEFAULT_DASHBOARD_LAYOUT);
    assert.notEqual(initial.dashboardLayout.order, DEFAULT_DASHBOARD_LAYOUT.order);

    // No-op calls preserve state reference
    assert.equal(setDashboardCardVisible(initial, "today_macros", true), initial);
    assert.equal(reorderDashboardCards(initial, 0, 0), initial);
    assert.equal(reorderDashboardCards(initial, -1, 2), initial);
    assert.equal(moveDashboardCard(initial, "today_macros", "up"), initial);
    assert.equal(resetDashboardLayout(initial), initial);

    // Hide and show cards without mutating previous state
    const hidden = setDashboardCardVisible(initial, "weekly_review", false);
    assert.deepEqual(initial.dashboardLayout.hidden, []);
    assert.deepEqual(hidden.dashboardLayout.hidden, ["weekly_review"]);
    assert.equal(setDashboardCardVisible(hidden, "weekly_review", false), hidden);

    const shownAgain = setDashboardCardVisible(hidden, "weekly_review", true);
    assert.deepEqual(shownAgain.dashboardLayout.hidden, []);

    // Reorder and move cards
    const reordered = reorderDashboardCards(hidden, 2, 0);
    assert.equal(reordered.dashboardLayout.order[0], "weight_trend");
    assert.equal(reordered.dashboardLayout.order[1], "today_macros");
    assert.equal(reordered.dashboardLayout.order[2], "weekly_review");
    assert.deepEqual(reordered.dashboardLayout.hidden, ["weekly_review"]);

    const movedDown = moveDashboardCard(reordered, "weight_trend", "down");
    assert.equal(movedDown.dashboardLayout.order[0], "today_macros");
    assert.equal(movedDown.dashboardLayout.order[1], "weight_trend");

    const movedUp = moveDashboardCard(movedDown, "weight_trend", "up");
    assert.deepEqual(movedUp.dashboardLayout, reordered.dashboardLayout);

    // setDashboardLayout normalizes duplicates and missing cards
    const normalized = setDashboardLayout(initial, {
      order: ["dynamic_tdee", "dynamic_tdee", "today_macros"],
      hidden: ["dynamic_tdee"],
    });
    assert.equal(normalized.dashboardLayout.order.length, DEFAULT_DASHBOARD_CARD_ORDER.length);
    assert.equal(normalized.dashboardLayout.order[0], "dynamic_tdee");
    assert.equal(normalized.dashboardLayout.order[1], "today_macros");
    assert.deepEqual(normalized.dashboardLayout.hidden, ["dynamic_tdee"]);

    // Reset restores default order and clears hidden cards
    const reset = resetDashboardLayout(normalized);
    assert.deepEqual(reset.dashboardLayout, DEFAULT_DASHBOARD_LAYOUT);
  });

  test("foodPhotos lifecycle, photoId propagation, privacy toggle, and orphan cleanup", () => {
    const initial = createInitialFoodLogState();
    assert.deepEqual(initial.foodPhotos, []);
    assert.equal(initial.storeAiFoodPhotos, DEFAULT_STORE_AI_FOOD_PHOTOS);
    assert.equal(initial.storeAiFoodPhotos, true);

    // No-op operations preserve state reference
    assert.equal(removeFoodPhoto(initial, "missing"), initial);
    assert.equal(deleteAllFoodPhotos(initial), initial);
    assert.equal(setStoreAiFoodPhotos(initial, true), initial);

    const foodA = POLISH_FOOD_STAPLES[0]!;
    const foodB = POLISH_FOOD_STAPLES[1]!;

    const photo1: FoodPhoto = {
      id: "photo-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-29T12:00:00.000Z",
    };
    const photo2: FoodPhoto = {
      id: "photo-2",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 320,
      height: 240,
      imageBase64: "/9j/4AAQSkZJRgAB",
      createdAt: "2026-12-29T18:00:00.000Z",
    };

    // addFoodPhoto inserts and upserts by id
    let state = addFoodPhoto(initial, photo1);
    assert.equal(state.foodPhotos.length, 1);
    state = addFoodPhoto(state, { ...photo1, width: 400 });
    assert.equal(state.foodPhotos.length, 1);
    assert.equal(state.foodPhotos[0]?.width, 400);

    // Log a meal batch where 2 items share photo-1
    const batch = logMealBatch(state, {
      date: "2026-12-29",
      hour: 12,
      items: [
        { kind: "food", key: "k1", food: foodA, servingId: foodA.defaultServingId, amount: 1, photoId: "photo-1" },
        { kind: "food", key: "k2", food: foodB, servingId: foodB.defaultServingId, amount: 1, photoId: "photo-1" },
      ],
      mealLabel: "Lunch",
    });
    state = batch.state;
    assert.equal(batch.entries.length, 2);
    assert.equal(batch.entries[0]?.photoId, "photo-1");
    assert.equal(batch.entries[1]?.photoId, "photo-1");

    // Log an unrelated entry without photoId, and add photo-2 before its entries exist
    const unrelated = logFoodItem(state, { food: foodA, date: "2026-12-29", hour: 8, id: "e-unrelated" });
    state = addFoodPhoto(unrelated.state, photo2);
    assert.equal(state.foodPhotos.length, 2);

    // Deleting an unrelated entry does NOT delete photo-2 (which has no entries yet)
    state = deleteEntries(state, ["e-unrelated"]);
    assert.deepEqual(
      state.foodPhotos.map((p) => p.id),
      ["photo-1", "photo-2"],
    );

    // updateEntry and moveEntries preserve photoId
    const entry1Id = batch.entries[0]!.id;
    const entry2Id = batch.entries[1]!.id;
    state = updateEntry(state, entry1Id, { amount: 2 });
    state = moveEntries(state, [entry1Id], "2026-12-29", 13);
    assert.equal(state.entries.find((e) => e.id === entry1Id)?.photoId, "photo-1");

    // Deleting 1 of 2 sharing entries preserves photo-1
    state = deleteEntries(state, [entry1Id]);
    assert.equal(
      state.foodPhotos.some((p) => p.id === "photo-1"),
      true,
    );

    // Deleting the last entry referencing photo-1 cleans up orphaned photo-1
    state = deleteEntries(state, [entry2Id]);
    assert.equal(
      state.foodPhotos.some((p) => p.id === "photo-1"),
      false,
    );
    assert.deepEqual(
      state.foodPhotos.map((p) => p.id),
      ["photo-2"],
    );

    // Attach photo-2 to an entry, then removeFoodPhoto removes photo AND strips photoId
    const loggedWithPhoto2 = logFoodItem(state, {
      food: foodA,
      date: "2026-12-29",
      hour: 18,
      id: "e-p2",
      photoId: "photo-2",
    });
    state = loggedWithPhoto2.state;
    assert.equal(state.entries.find((e) => e.id === "e-p2")?.photoId, "photo-2");

    state = removeFoodPhoto(state, "photo-2");
    assert.deepEqual(state.foodPhotos, []);
    assert.equal(state.entries.find((e) => e.id === "e-p2")?.photoId, undefined);

    // deleteAllFoodPhotos clears all photos and strips photoId from all entries
    state = addFoodPhoto(state, photo1);
    state = addFoodPhoto(state, photo2);
    state = logFoodItem(state, { food: foodA, date: "2026-12-29", hour: 19, id: "e-all-1", photoId: "photo-1" }).state;
    state = logQuickAdd(state, { date: "2026-12-29", hour: 20, kcal: 200, id: "e-all-2", photoId: "photo-2" }).state;
    assert.equal(state.foodPhotos.length, 2);
    state = deleteAllFoodPhotos(state);
    assert.deepEqual(state.foodPhotos, []);
    assert.equal(
      state.entries.every((e) => e.photoId === undefined),
      true,
    );

    // setStoreAiFoodPhotos toggles privacy setting
    state = setStoreAiFoodPhotos(state, false);
    assert.equal(state.storeAiFoodPhotos, false);
    assert.equal(setStoreAiFoodPhotos(state, false), state);
    state = setStoreAiFoodPhotos(state, true);
    assert.equal(state.storeAiFoodPhotos, true);
  });

  test("delete -> undo restores both deleted entry and its orphaned FoodPhoto, and copyEntries strips photoId while moveEntries keeps it", () => {
    const food = POLISH_FOOD_STAPLES[0]!;
    const photo: FoodPhoto = {
      id: "photo-undo-1",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-29T12:00:00.000Z",
    };

    // Atomic logMealBatch with photos upserts photo and entries together
    const logged = logMealBatch(createInitialFoodLogState(), {
      date: "2026-12-29",
      hour: 12,
      items: [{ kind: "food", key: "k1", food, servingId: food.defaultServingId, amount: 1 }],
      photoId: photo.id,
      photos: [photo],
    });
    let state = logged.state;
    const entry = logged.entries[0]!;
    assert.equal(state.foodPhotos.length, 1);
    assert.equal(entry.photoId, photo.id);

    // copyEntries strips photoId so copied meals do not carry yesterday's photo
    const copiedState = copyEntries(state, [entry.id], "2026-12-30", 12, {
      idFactory: () => "copied-entry-1",
      todayKey: "2026-12-29",
      currentHour: 12,
    });
    const copiedEntry = copiedState.entries.find((e) => e.id === "copied-entry-1")!;
    assert.equal(copiedEntry.photoId, undefined);

    // moveEntries preserves photoId
    const movedState = moveEntries(state, [entry.id], "2026-12-29", 14);
    assert.equal(movedState.entries.find((e) => e.id === entry.id)?.photoId, photo.id);

    // Deleting the sole referencing entry prunes the orphaned photo
    const capturedPhoto = state.foodPhotos.find((p) => p.id === entry.photoId)!;
    state = deleteEntries(state, [entry.id]);
    assert.equal(state.entries.length, 0);
    assert.equal(state.foodPhotos.length, 0);

    // Undo restores both the entry and its FoodPhoto
    state = restoreEntries(state, [entry], [capturedPhoto]);
    assert.equal(state.entries.length, 1);
    assert.equal(state.entries[0]?.id, entry.id);
    assert.equal(state.entries[0]?.photoId, photo.id);
    assert.deepEqual(state.foodPhotos, [capturedPhoto]);

    // Calling restoreEntries again is a no-op
    assert.equal(restoreEntries(state, [entry], [capturedPhoto]), state);
  });

  test("scaleMealEntries scales matching entries proportionally while preserving photoId, mealLabel, and metadata", () => {
    const photo: FoodPhoto = {
      id: "photo-meal-scale",
      date: "2026-12-30",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-30T08:00:00.000Z",
    };

    const { state: logged, entries } = logMealBatch(createInitialFoodLogState(), {
      date: "2026-12-30",
      hour: 8,
      mealLabel: "Breakfast Plate",
      photoId: photo.id,
      photos: [photo],
      items: [
        { kind: "food", key: "1", food: jajko, servingId: "g", amount: 120 },
        { kind: "food", key: "2", food: skyr, servingId: "opak", amount: 1 },
      ],
    });
    const untouched = logFoodItem(logged, {
      food: skyr,
      date: "2026-12-30",
      hour: 13,
      servingId: "opak",
      amount: 1,
    });
    const state = untouched.state;
    const [e1, e2] = entries;
    assert.ok(e1 && e2);

    // No-op on invalid, 1x, or empty entryIds
    assert.equal(scaleMealEntries(state, [e1.id, e2.id], 1), state);
    assert.equal(scaleMealEntries(state, [e1.id, e2.id], 1 + 1e-9), state);
    assert.equal(scaleMealEntries(state, [e1.id, e2.id], 0), state);
    assert.equal(scaleMealEntries(state, [e1.id, e2.id], -0.5), state);
    assert.equal(scaleMealEntries(state, [e1.id, e2.id], Number.NaN), state);
    assert.equal(scaleMealEntries(state, [], 0.5), state);
    assert.equal(scaleMealEntries(state, ["non-existent"], 0.5), state);

    // Scale the 2-item meal by 0.5x
    const scaled = scaleMealEntries(state, [e1.id, e2.id], 0.5);
    const s1 = scaled.entries.find((e) => e.id === e1.id)!;
    const s2 = scaled.entries.find((e) => e.id === e2.id)!;
    const sOther = scaled.entries.find((e) => e.id === untouched.entry.id)!;

    assert.equal(s1.amount, 60);
    assert.equal(s1.totalGrams, 60);
    assert.equal(s1.kcal, Math.round(e1.kcal * 0.5));
    assert.equal(s1.protein, Math.round(e1.protein * 0.5 * 10) / 10);
    assert.equal(s1.fat, Math.round(e1.fat * 0.5 * 10) / 10);
    assert.equal(s1.carbs, Math.round(e1.carbs * 0.5 * 10) / 10);
    if (e1.saturatedFat !== undefined) {
      assert.equal(s1.saturatedFat, Math.round(e1.saturatedFat * 0.5 * 10) / 10);
    }
    assert.equal(s1.photoId, photo.id);
    assert.equal(s1.mealLabel, "Breakfast Plate");
    assert.equal(s1.date, "2026-12-30");
    assert.equal(s1.hour, 8);
    assert.equal(s1.source, e1.source);

    assert.equal(s2.amount, 0.5);
    assert.equal(s2.totalGrams, Math.round(e2.servingGrams * 0.5 * 10) / 10);
    assert.equal(s2.kcal, Math.round(e2.kcal * 0.5));
    assert.equal(s2.photoId, photo.id);
    assert.equal(s2.mealLabel, "Breakfast Plate");

    // Non-matching entry is untouched
    assert.equal(sOther, untouched.entry);
  });

  test("updateEntry scales extended nutrients when both portion and explicit macros change (M1)", () => {
    const initial = logFoodItem(createInitialFoodLogState(), {
      food: jajko,
      date: "2026-12-30",
      hour: 8,
      servingId: "g",
      amount: 130,
    });
    const seededState: FoodLogState = {
      ...initial.state,
      entries: initial.state.entries.map((e) =>
        e.id === initial.entry.id ? { ...e, fiber: 3, sugars: 2, saturatedFat: 4, salt: 1, alcohol: 5 } : e,
      ),
    };
    const updated = updateEntry(seededState, initial.entry.id, {
      amount: 260,
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      name: "Scrambled eggs with butter",
      kcal: 520,
      protein: 32,
      fat: 40,
      carbs: 4,
    });
    const next = updated.entries.find((e) => e.id === initial.entry.id)!;
    assert.equal(next.totalGrams, 260);
    assert.equal(next.kcal, 520);
    assert.equal(next.fiber, 6);
    assert.equal(next.sugars, 4);
    assert.equal(next.saturatedFat, 8);
    assert.equal(next.salt, 2);
    assert.equal(next.alcohol, 10);
  });

  test("scaleMealEntries keeps grams and macros exact at 0.25x and 1.25x on 1-unit servings (M2)", () => {
    const eggServing = jajko.servings.find((s) => s.id !== "g")!;
    const { state: logged, entries } = logMealBatch(createInitialFoodLogState(), {
      date: "2026-12-30",
      hour: 8,
      mealLabel: "Egg Meal",
      items: [
        { kind: "food", key: "1", food: jajko, servingId: eggServing.id, amount: 1 },
        { kind: "food", key: "2", food: skyr, servingId: "opak", amount: 1 },
      ],
    });
    const e1 = entries[0]!;
    const ids = entries.map((e) => e.id);

    const quarter = scaleMealEntries(logged, ids, 0.25);
    const q1 = quarter.entries.find((e) => e.id === e1.id)!;
    assert.equal(q1.amount, 0.25);
    assert.equal(q1.totalGrams, Math.round(eggServing.grams * 0.25 * 10) / 10);
    assert.equal(q1.kcal, Math.round(e1.kcal * (q1.totalGrams / e1.totalGrams)));

    const plusQuarter = scaleMealEntries(logged, ids, 1.25);
    const p1 = plusQuarter.entries.find((e) => e.id === e1.id)!;
    assert.equal(p1.amount, 1.25);
    assert.equal(p1.totalGrams, Math.round(eggServing.grams * 1.25 * 10) / 10);
    assert.equal(p1.kcal, Math.round(e1.kcal * (p1.totalGrams / e1.totalGrams)));
  });

  test("setLogFoodLocation toggles default-false preference and setEntriesLocation attaches/clears entry location", () => {
    const initial = createInitialFoodLogState();
    assert.equal(initial.logFoodLocation, DEFAULT_LOG_FOOD_LOCATION);
    assert.equal(initial.logFoodLocation, false);

    let state = setLogFoodLocation(initial, false);
    assert.equal(state, initial);
    state = setLogFoodLocation(initial, true);
    assert.equal(state.logFoodLocation, true);

    const logged = logFoodItem(state, { food: skyr, date: "2026-12-31", hour: 12, id: "e-loc-1" });
    const loc: FoodEntryLocation = {
      placeId: "place-1",
      name: "Cafe Roma",
      address: "ul. Mokotowska 1",
      category: "cafe",
      lat: 52.22,
      lng: 21.02,
      source: "google-places",
      resolvedAt: "2026-12-31T12:01:00.000Z",
    };

    const withLoc = setEntriesLocation(logged.state, ["e-loc-1"], loc);
    assert.deepEqual(withLoc.entries[0]?.location, loc);

    // Copying strips location so copied entries do not inherit an old venue
    const copied = copyEntries(withLoc, ["e-loc-1"], "2026-12-31", 18, {
      todayKey: "2026-12-31",
      currentHour: 18,
    });
    assert.equal(copied.entries.length, 2);
    assert.equal(copied.entries[1]?.location, undefined);

    const cleared = setEntriesLocation(withLoc, ["e-loc-1"], undefined);
    assert.equal(cleared.entries[0]?.location, undefined);
    assert.equal(setEntriesLocation(cleared, ["e-loc-1"], undefined), cleared);
  });
});

describe("foodLogEngine meal medals (Spec 0181)", () => {
  const highProteinFood: FoodItem = {
    id: "medal-test-chicken",
    name: "Grilled Chicken Breast",
    source: "custom",
    per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0, fiber: 0 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 200,
  };

  const highFiberFood: FoodItem = {
    id: "medal-test-lentils",
    name: "Lentil & Chia Power Bowl",
    source: "custom",
    per100g: { kcal: 220, protein: 14, fat: 4, carbs: 32, fiber: 15 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 200,
  };

  const beerFood: FoodItem = {
    id: "medal-test-beer",
    name: "Craft IPA",
    source: "custom",
    per100g: { kcal: 45, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 4.5 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 500,
  };

  test("truncates long 200-char food names safely and parses cleanly via parseMealMedalStateDefensive", () => {
    const longNameFood: FoodItem = {
      ...highProteinFood,
      id: "medal-test-long-name",
      name: "A".repeat(200),
    };
    const logged = logFoodItem(createInitialFoodLogState(), {
      food: longNameFood,
      date: "2027-01-02",
      hour: 12,
      amount: 200,
    });
    const res = evaluateMealMedalsForSave(logged.state, {
      date: "2027-01-02",
      hour: 12,
      todayKey: "2027-01-02",
      nowIso: "2027-01-02T12:15:00.000Z",
      randomFn: () => 0.1,
    });

    assert.ok(res.award);
    assert.ok((res.award.mealLabel?.length ?? 0) <= 120);
    const reparsed = parseMealMedalStateDefensive(JSON.parse(JSON.stringify(res.state.mealMedals)));
    assert.equal(reparsed.awards.length, 1);
    assert.equal(reparsed.awards[0]?.id, res.award.id);
  });

  test("anti-farm slot key: deleting and re-logging the same hour never rolls twice", () => {
    const logged1 = logFoodItem(createInitialFoodLogState(), {
      food: highProteinFood,
      date: "2027-01-02",
      hour: 13,
      amount: 200,
      id: "entry-farm-1",
    });
    const eval1 = evaluateMealMedalsForSave(logged1.state, {
      date: "2027-01-02",
      hour: 13,
      todayKey: "2027-01-02",
      nowIso: "2027-01-02T13:00:00.000Z",
      randomFn: () => 0.0,
    });
    assert.ok(eval1.award);

    // Delete and re-log the exact same date + hour
    const deleted = deleteEntries(eval1.state, ["entry-farm-1"]);
    const logged2 = logFoodItem(deleted, {
      food: highProteinFood,
      date: "2027-01-02",
      hour: 13,
      amount: 250,
      id: "entry-farm-2",
    });
    const eval2 = evaluateMealMedalsForSave(logged2.state, {
      date: "2027-01-02",
      hour: 13,
      todayKey: "2027-01-02",
      nowIso: "2027-01-02T13:10:00.000Z",
      randomFn: () => 0.0,
    });
    assert.equal(eval2.award, null);
    assert.equal(eval2.xpGained, 0);
    assert.equal(eval2.state.mealMedals.awards.length, 1);
  });

  test("evaluates alcohol streak as of today so logging on a past drinking day never double-pays milestones", () => {
    // 5 consecutive alcohol-free days: 2027-01-02..2027-01-06, with a beer on 2027-01-01
    let state = setAlcoholTrackingStartDate(createInitialFoodLogState(), "2027-01-01");
    state = logFoodItem(state, { food: beerFood, date: "2027-01-01", hour: 20, amount: 500 }).state;
    for (const day of ["2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06"] as const) {
      state = logFoodItem(state, { food: highProteinFood, date: day, hour: 12, amount: 200 }).state;
    }

    // Evaluate on today (2027-01-06): 5-day streak claims 3d quarterly milestone once
    const evalToday = evaluateMealMedalsForSave(state, {
      date: "2027-01-06",
      hour: 12,
      todayKey: "2027-01-06",
      nowIso: "2027-01-06T12:00:00.000Z",
      randomFn: () => 0.99,
    });
    assert.ok(evalToday.state.mealMedals.alcoholQuarterlyClaims.includes("2027-Q1:3"));
    const xpAfterToday = evalToday.state.mealMedals.totalXp;
    const runIdAfterToday = evalToday.state.mealMedals.alcoholCurrentRunId;
    assert.equal(runIdAfterToday, "run:2027-01-02");

    // Now log a meal on past drinking day 2027-01-01 while today is still 2027-01-06
    const loggedPast = logFoodItem(evalToday.state, {
      food: highProteinFood,
      date: "2027-01-01",
      hour: 12,
      amount: 200,
    });
    const evalPast = evaluateMealMedalsForSave(loggedPast.state, {
      date: "2027-01-01",
      hour: 12,
      todayKey: "2027-01-06",
      nowIso: "2027-01-06T12:30:00.000Z",
      randomFn: () => 0.99,
    });
    // Must not wipe alcoholCurrentRunId or double-pay any alcohol milestone XP
    assert.equal(evalPast.state.mealMedals.alcoholCurrentRunId, "run:2027-01-02");
    assert.equal(evalPast.state.mealMedals.totalXp, xpAfterToday);
  });

  test("ensureVeteranFounderSeal marks new users checked without seal and grants veterans a seal once", () => {
    // Brand-new user with 0 entries
    const newUser = ensureVeteranFounderSeal(createInitialFoodLogState(), "2027-01-02T09:00:00.000Z", "2027-01-02");
    assert.equal(newUser.mealMedals.founderSealChecked, true);
    assert.equal(newUser.mealMedals.activatedAtDate, "2027-01-02");
    assert.equal(newUser.mealMedals.legacyFounderSeal, null);

    // Even after logging entries later, re-running ensureVeteranFounderSeal never retroactively grants a seal
    const afterLogging = logFoodItem(newUser, {
      food: highProteinFood,
      date: "2027-01-02",
      hour: 12,
      amount: 200,
    }).state;
    const rechecked = ensureVeteranFounderSeal(afterLogging, "2027-01-03T09:00:00.000Z", "2027-01-03");
    assert.equal(rechecked, afterLogging);
    assert.equal(rechecked.mealMedals.legacyFounderSeal, null);

    // Veteran user with historical entries before feature activation
    let veteran = createInitialFoodLogState();
    veteran = logFoodItem(veteran, { food: highProteinFood, date: "2026-11-01", hour: 12, amount: 200 }).state;
    veteran = logFoodItem(veteran, { food: highProteinFood, date: "2026-11-02", hour: 12, amount: 200 }).state;
    const sealed = ensureVeteranFounderSeal(veteran, "2027-01-02T09:00:00.000Z", "2027-01-02");
    assert.equal(sealed.mealMedals.founderSealChecked, true);
    assert.equal(sealed.mealMedals.activatedAtDate, "2027-01-02");
    assert.equal(sealed.mealMedals.legacyFounderSeal?.historicalLoggedDays, 2);
    // Idempotent on second call
    assert.equal(ensureVeteranFounderSeal(sealed, "2027-01-03T09:00:00.000Z", "2027-01-03"), sealed);
  });

  test("evaluateActivityXpForDate gates pre-activation dates, delta-upgrades tiers, and reports leaguePromoted", () => {
    let state = ensureVeteranFounderSeal(createInitialFoodLogState(), "2027-01-10T08:00:00.000Z", "2027-01-10");
    // Seed totalXp just below Home Regular (500 XP)
    state = {
      ...state,
      mealMedals: {
        ...state.mealMedals,
        totalXp: 490,
      },
    };

    // Historical date before activatedAtDate awards 0 XP
    const beforeActivation = evaluateActivityXpForDate(state, {
      date: "2027-01-09",
      steps: 19_000,
      nowIso: "2027-01-10T08:05:00.000Z",
    });
    assert.equal(beforeActivation.xpGained, 0);
    assert.equal(beforeActivation.leaguePromoted, null);

    // Date on activatedAtDate awards Active (+10 XP) and crosses 500 XP -> Home Regular promotion
    const activeRes = evaluateActivityXpForDate(state, {
      date: "2027-01-10",
      steps: 8_500,
      nowIso: "2027-01-10T12:00:00.000Z",
    });
    assert.equal(activeRes.xpGained, 10);
    assert.equal(activeRes.state.mealMedals.totalXp, 500);
    assert.equal(activeRes.leaguePromoted?.name, "Home Regular");

    // Same day upgraded to Epic (18,000+ steps) awards only the delta (+25 XP = 35 - 10)
    const epicRes = evaluateActivityXpForDate(activeRes.state, {
      date: "2027-01-10",
      steps: 18_500,
      nowIso: "2027-01-10T20:00:00.000Z",
    });
    assert.equal(epicRes.xpGained, 25);
    assert.equal(epicRes.state.mealMedals.totalXp, 525);
    assert.equal(epicRes.leaguePromoted, null);
  });

  test("attaches same-save High-Fiber Day XP onto the winning medal's xpBreakdown", () => {
    const logged = logFoodItem(createInitialFoodLogState(), {
      food: highFiberFood,
      date: "2027-01-02",
      hour: 12,
      amount: 200, // 30g fiber >= 25g threshold
    });
    const res = evaluateMealMedalsForSave(logged.state, {
      date: "2027-01-02",
      hour: 12,
      todayKey: "2027-01-02",
      nowIso: "2027-01-02T12:00:00.000Z",
      randomFn: () => 0.0,
    });

    assert.ok(res.award);
    const fiberPill = res.award.xpBreakdown.find((item) => item.reason === "daily-fiber");
    assert.ok(fiberPill, "winning award xpBreakdown must include same-save daily-fiber pill");
    assert.equal(fiberPill.xp, 10);
    assert.equal(res.award.xpAwarded, res.xpGained);
    assert.equal(res.state.mealMedals.totalXp, res.xpGained);
  });

  test("alcohol-free run ID stays anchored on unlogged today and partial bridging days (no double payout)", () => {
    let state = setShowAlcohol(createInitialFoodLogState(), true);
    state = setAlcoholTrackingStartDate(state, "2026-10-01");
    // Log 65 consecutive alcohol-free days: 2026-10-01 .. 2026-12-04 (65 days)
    for (let i = 0; i < 65; i += 1) {
      const date = shiftDateKey("2026-10-01", i);
      state = logFoodItem(state, { food: highFiberFood, date, hour: 12, amount: 100 }).state;
    }

    // 1. Evaluate on 2026-12-04 (today logged): pays 60d + PB + quarterly milestones
    const day65 = evaluateMealMedalsForSave(state, {
      date: "2026-12-04",
      hour: 12,
      todayKey: "2026-12-04",
      nowIso: "2026-12-04T12:00:00.000Z",
      randomFn: () => 0.99,
    });
    const xpAfterDay65 = day65.state.mealMedals.totalXp;
    assert.ok(day65.state.mealMedals.alcoholRunClaims.includes("run:2026-10-01:60"));

    // 2. Next morning (2026-12-05, today unlogged yet): add a snack to yesterday (2026-12-04)
    const withYesterdaySnack = logFoodItem(day65.state, {
      food: highFiberFood,
      date: "2026-12-04",
      hour: 20,
      amount: 50,
    }).state;
    const unloggedTodayRes = evaluateMealMedalsForSave(withYesterdaySnack, {
      date: "2026-12-04",
      hour: 20,
      todayKey: "2026-12-05",
      nowIso: "2026-12-05T08:00:00.000Z",
      randomFn: () => 0.99,
    });
    assert.equal(unloggedTodayRes.state.mealMedals.totalXp, xpAfterDay65);

    // 3. Mark 2026-12-05 as partial (bridging day), then log 2026-12-06 normally
    let bridged = setDayFlag(unloggedTodayRes.state, "2026-12-05", "partial");
    bridged = logFoodItem(bridged, { food: highFiberFood, date: "2026-12-06", hour: 12, amount: 100 }).state;
    const afterBridgeRes = evaluateMealMedalsForSave(bridged, {
      date: "2026-12-06",
      hour: 12,
      todayKey: "2026-12-06",
      nowIso: "2026-12-06T12:00:00.000Z",
      randomFn: () => 0.99,
    });
    assert.equal(afterBridgeRes.state.mealMedals.totalXp, xpAfterDay65);
  });
});
