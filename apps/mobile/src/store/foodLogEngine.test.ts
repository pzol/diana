import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import {
  parseMacroFactorCsv,
  POLISH_FOOD_STAPLES,
  type FoodItem,
  type Hour,
  type ParsedMacroFactorRow,
  type RecentFood,
} from "@diana/contracts";
import {
  applyGoalPlan,
  buildMealBundleFromEntries,
  confirmEntriesEaten,
  confirmHourEaten,
  copyDay,
  copyDayWithIds,
  copyEntries,
  copyHour,
  createInitialFoodLogState,
  dayCaloriesMap,
  dayMacros,
  dayPlannedCaloriesMap,
  dayPlannedMacros,
  deleteEntries,
  deleteSavedMeal,
  entriesByHour,
  extractFrequentMeals,
  extractSimilarTimeMealBundles,
  getRepeatDayOptions,
  hideFrequentMeal,
  importMacroFactorRows,
  logFoodItem,
  logMealBatch,
  logQuickAdd,
  MAX_RECENTS,
  monthSummary,
  moveEntries,
  moveHour,
  planMealBundle,
  planMealBundleForDates,
  planRoutineForDates,
  restoreEntries,
  saveMeal,
  setDayFlag,
  seedSamplePolishDays,
  unhideFrequentMeal,
  updateEntry,
  updateTargets,
  type StagedMealItem,
} from "./foodLogEngine";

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

    // Move entire hour 10:00 on 2026-12-21 to 11:00
    state = moveHour(state, "2026-12-21", 10, "2026-12-21", 11);
    assert.equal(entriesByHour(state, "2026-12-21").get(10), undefined);
    assert.equal(entriesByHour(state, "2026-12-21").get(11)?.length, 1);

    // Copy whole day 2026-12-20 to future day 2026-12-22 -> all copied entries marked planned
    state = copyDay(state, "2026-12-20", "2026-12-22", { todayKey: "2026-12-20", currentHour: 14 });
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
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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

    // Confirm single entry first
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
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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

    // Planning full routine across the next 7 days fills remaining empty meal slots cleanly
    const routineRes = planRoutineForDates(seeded, { dates: ["2026-12-21", "2026-12-22"] });
    assert.ok(routineRes.mealsPlanned >= 6);
    assert.ok(dayPlannedMacros(routineRes.state, "2026-12-21").kcal > 1000);
    // Re-running on same dates skips already-planned slots (idempotent)
    const repeatRes = planRoutineForDates(routineRes.state, { dates: ["2026-12-21", "2026-12-22"] });
    assert.equal(repeatRes.mealsPlanned, 0);
  });

  test("saves and edits a frequent meal without duplicating, and restores deleted entries for undo", () => {
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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

    // Undo delete restore check
    const firstEntry = seeded.entries[0]!;
    const removed = deleteEntries(seeded, [firstEntry.id]);
    assert.equal(removed.entries.length, seeded.entries.length - 1);
    const restored = restoreEntries(removed, [firstEntry]);
    assert.equal(restored.entries.length, seeded.entries.length);
  });

  test("builds a save-as-meal draft from a logged hour and recognizes already-saved matches", () => {
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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
  });

  test("hides auto-frequent meals without removing logged history and restores on unhide", () => {
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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

  test("imports MacroFactor CSV rows with clear-imported-days, merge, and clear-all modes", () => {
    const seeded = seedSamplePolishDays(createInitialFoodLogState(), "2026-12-20");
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

    // Empty source dates return no options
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
});

describe("batch recents parity", () => {
  const makeFood = (i: number): FoodItem => ({
    id: `food-${i}`,
    name: `Food ${i}`,
    source: "custom",
    per100g: { kcal: 100 + i, protein: 5, fat: 3, carbs: 10 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  });
  const makeRecent = (food: FoodItem, lastUsedAt: string): RecentFood => ({
    food,
    lastServingId: "g",
    lastAmount: 50,
    lastUsedAt,
    useCount: 3,
  });

  /** One-at-a-time reference: re-sorts and truncates after every single use. */
  function referenceUpsert(recents: RecentFood[], next: Omit<RecentFood, "useCount">): RecentFood[] {
    const existing = recents.find((r) => r.food.id === next.food.id);
    const useCount = (existing?.useCount ?? 0) + 1;
    const item = existing && existing.lastUsedAt > next.lastUsedAt ? { ...existing, useCount } : { ...next, useCount };
    return [item, ...recents.filter((r) => r.food.id !== next.food.id)]
      .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
      .slice(0, MAX_RECENTS);
  }

  test("logMealBatch matches logging each item on its own, plus meal tags", () => {
    const nowIso = "2026-12-20T12:00:00.000Z";
    const baseMs = Date.parse(nowIso);
    const initial = {
      ...logFoodItem(createInitialFoodLogState(), { food: makeFood(500), date: "2026-12-19", hour: 9 }).state,
      // Full list with timestamp ties; food-0 was last used after this batch, so its details must win.
      recents: Array.from({ length: MAX_RECENTS }, (_, i) =>
        makeRecent(makeFood(i), i === 0 ? "2026-12-21T00:00:00.000Z" : "2026-12-19T08:00:00.000Z"),
      ),
    };
    const foodItem = (i: number, amount: number): StagedMealItem => ({
      kind: "food",
      key: `${i}-${amount}`,
      food: makeFood(i),
      servingId: "g",
      amount,
    });
    const items: StagedMealItem[] = [
      foodItem(0, 10),
      foodItem(200, 20),
      { kind: "quick", key: "q", kcal: 120, protein: 0, fat: 13, carbs: 0, name: "Oliwa" },
      foodItem(200, 30),
      foodItem(42, 40),
      foodItem(99, 50),
    ];

    let expected = initial;
    items.forEach((item, index) => {
      const slot = { date: "2026-12-20", hour: 12 as Hour, nowIso: new Date(baseMs + index).toISOString() };
      expected =
        item.kind === "food"
          ? logFoodItem(expected, { ...slot, food: item.food, servingId: item.servingId, amount: item.amount }).state
          : logQuickAdd(expected, { ...slot, ...item }).state;
    });

    const { state, entries } = logMealBatch(initial, {
      date: "2026-12-20",
      hour: 12,
      items,
      mealId: "meal-1",
      mealLabel: " Obiad ",
      nowIso,
    });

    assert.deepEqual(state.recents, expected.recents);
    assert.equal(state.entries[0], initial.entries[0]);
    assert.deepEqual(state.entries.slice(1), entries);
    assert.deepEqual(
      entries.map((e) => ({ ...e, id: "" })),
      expected.entries.slice(1).map((e) => ({ ...e, id: "", mealId: "meal-1", mealLabel: "Obiad" })),
    );
    assert.equal(new Set(entries.map((e) => e.id)).size, items.length);
    assert.equal(initial.entries.length, 1);

    const unlabelled = logMealBatch(initial, { date: "2026-12-20", hour: 12, items, mealLabel: "  " });
    assert.ok(unlabelled.entries.every((e) => e.mealId === unlabelled.entries[0]?.mealId && !("mealLabel" in e)));
  });

  test("importMacroFactorRows matches one-at-a-time recents, including evicted foods that come back", () => {
    const row = (i: number, foodIdx: number): ParsedMacroFactorRow => ({
      date: `2026-11-${String(1 + Math.floor(i / 20)).padStart(2, "0")}`,
      time: `${String(7 + Math.floor((i % 20) / 2)).padStart(2, "0")}:15`,
      hour: (7 + Math.floor((i % 20) / 2)) as Hour,
      name: `Imported ${foodIdx}`,
      servingLabel: "g",
      amount: 100 + (i % 7),
      servingGrams: 1,
      totalGrams: 100 + (i % 7),
      kcal: 200,
      protein: 10,
      fat: 5,
      carbs: 20,
    });
    const property = fc.property(
      fc.array(fc.nat({ max: 130 }), { minLength: 150, maxLength: 400 }),
      fc.constantFrom("merge" as const, "clear-imported-days" as const, "clear-all" as const),
      (foodIdxs, mode) => {
        const initial = {
          ...createInitialFoodLogState(),
          recents: [
            makeRecent({ ...makeFood(1), id: "mf-imported-1" }, "2026-12-01T08:00:00.000Z"),
            makeRecent(makeFood(2), "2026-11-03T08:00:00.000Z"),
            makeRecent(makeFood(3), "2026-11-03T08:00:00.000Z"),
          ],
        };
        const { state } = importMacroFactorRows(
          initial,
          foodIdxs.map((foodIdx, i) => row(i, foodIdx)),
          mode,
        );

        let expected: RecentFood[] = mode === "clear-all" ? [] : initial.recents;
        for (const entry of state.entries) {
          expected = referenceUpsert(expected, {
            food: {
              id: entry.foodId,
              name: entry.name,
              source: "custom",
              per100g: {
                kcal: Math.round((entry.kcal * 100) / entry.totalGrams),
                protein: Math.round((entry.protein * 1000) / entry.totalGrams) / 10,
                fat: Math.round((entry.fat * 1000) / entry.totalGrams) / 10,
                carbs: Math.round((entry.carbs * 1000) / entry.totalGrams) / 10,
              },
              servings: [{ id: "g", label: "g", grams: 1 }],
              defaultServingId: "g",
              defaultAmount: entry.amount,
            },
            lastServingId: "g",
            lastAmount: entry.amount,
            lastUsedAt: entry.loggedAt,
          });
        }
        assert.equal(state.entries.length, foodIdxs.length);
        assert.deepEqual(state.recents, expected);
      },
    );
    fc.assert(property, { numRuns: 40 });
  });
});
