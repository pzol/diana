import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DailyTargets, DateKey, FoodEntry } from "./schemas";
import { WeekPlanSchema, createEmptyWeekPlan, resolveWeekDayMeals } from "./weekPlan";
import type { WeekPlan, WeekPlanMealItemSnapshot, WeekPlanMealSnapshot } from "./weekPlan";
import {
  FIT_TO_GOAL_MAX_SCALE,
  FIT_TO_GOAL_MIN_SCALE,
  FIT_TO_GOAL_TOLERANCE_PCT,
  computeFitToGoalPlan,
  getDefaultLockedSlotIds,
  getDefaultLockedSlotsByDate,
  isCountableMealItem,
} from "./weekPlanScaling";

const WEEK_MONDAY: DateKey = "2026-01-05"; // Monday

function assertCloseTo(actual: number | undefined, expected: number, digits = 2): void {
  assert.ok(actual !== undefined, `Expected number close to ${expected}, got undefined`);
  const tolerance = Math.pow(10, -digits) / 2;
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be close to ${expected} (precision ${digits}, tolerance ${tolerance})`,
  );
}

function makeTarget(kcal: number): DailyTargets {
  return {
    kcal,
    protein: 160,
    fat: 65,
    carbs: Math.max(20, Math.round((kcal - 160 * 4 - 65 * 9) / 4)),
  };
}

function makeItem(overrides: Partial<WeekPlanMealItemSnapshot> = {}): WeekPlanMealItemSnapshot {
  return {
    foodId: "food-rice",
    name: "Ryż basmati",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 80,
    totalGrams: 80,
    kcal: 280,
    protein: 6,
    fat: 1,
    carbs: 62,
    ...overrides,
  };
}

function makeMeal(overrides: Partial<WeekPlanMealSnapshot> = {}): WeekPlanMealSnapshot {
  const items = overrides.items ?? [makeItem()];
  const baseKcal = overrides.baseKcal ?? items.reduce((s, i) => s + i.kcal, 0);
  const baseProtein = overrides.baseProtein ?? items.reduce((s, i) => s + i.protein, 0);
  const baseFat = overrides.baseFat ?? items.reduce((s, i) => s + i.fat, 0);
  const baseCarbs = overrides.baseCarbs ?? items.reduce((s, i) => s + i.carbs, 0);
  return {
    id: "meal-1",
    title: "Meal",
    sourceKind: "saved-meal",
    items,
    baseKcal,
    baseProtein,
    baseFat,
    baseCarbs,
    ...overrides,
  };
}

function makeFoodEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "entry-1",
    date: WEEK_MONDAY,
    hour: 8,
    status: "eaten",
    foodId: "food-pancakes",
    name: "Protein Pancakes",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 250,
    totalGrams: 250,
    kcal: 650,
    protein: 80,
    fat: 11,
    carbs: 55,
    loggedAt: "2026-01-05T08:00:00.000Z",
    ...overrides,
  };
}

/**
 * Builds the spec's worked-example week plan:
 * - Breakfast (08:00, lockedByDefault): 650 kcal every day
 * - Lunch (13:00, multi-item): 620 kcal
 * - Dinner (18:00, recipe): Stir-fry recipe 540 kcal (1 serving)
 */
function buildWorkedExamplePlan(): WeekPlan {
  const plan = createEmptyWeekPlan(WEEK_MONDAY, "2026-01-04T12:00:00.000Z");

  const breakfast = makeMeal({
    id: "meal-breakfast",
    title: "PZO Protein Pancakes + Skyr",
    sourceKind: "saved-meal",
    items: [
      makeItem({
        foodId: "food-pancakes",
        name: "Protein Pancakes",
        amount: 250,
        totalGrams: 250,
        kcal: 450,
        protein: 50,
        fat: 10,
        carbs: 40,
      }),
      makeItem({
        foodId: "food-skyr",
        name: "Skyr naturalny",
        amount: 300,
        totalGrams: 300,
        kcal: 200,
        protein: 30,
        fat: 1,
        carbs: 15,
      }),
    ],
  });

  const lunch = makeMeal({
    id: "meal-lunch",
    title: "Pierś z kurczaka z ryżem basmati i brokułem",
    sourceKind: "saved-meal",
    items: [
      makeItem({
        foodId: "food-chicken",
        name: "Pierś z kurczaka",
        amount: 200,
        totalGrams: 200,
        kcal: 240,
        protein: 46,
        fat: 4,
        carbs: 0,
      }),
      makeItem({
        foodId: "food-rice",
        name: "Ryż basmati",
        amount: 80,
        totalGrams: 80,
        kcal: 280,
        protein: 6,
        fat: 1,
        carbs: 62,
      }),
      makeItem({
        foodId: "food-broccoli",
        name: "Brokuły",
        amount: 150,
        totalGrams: 150,
        kcal: 50,
        protein: 4,
        fat: 0.5,
        carbs: 9,
      }),
      makeItem({
        foodId: "food-oil",
        name: "Oliwa z oliwek",
        amount: 6,
        totalGrams: 6,
        kcal: 50,
        protein: 0,
        fat: 5.5,
        carbs: 0,
      }),
    ],
  });

  const dinner = makeMeal({
    id: "meal-dinner",
    title: "Wołowina stir-fry z makaronem",
    sourceKind: "recipe",
    recipeServingsTotal: 4,
    recipePlannedServings: 1,
    items: [
      makeItem({
        foodId: "food-beef",
        name: "Wołowina",
        amount: 150,
        totalGrams: 150,
        kcal: 260,
        protein: 32,
        fat: 14,
        carbs: 0,
      }),
      makeItem({
        foodId: "food-noodles",
        name: "Makaron ryżowy",
        amount: 80,
        totalGrams: 80,
        kcal: 280,
        protein: 6,
        fat: 1,
        carbs: 62,
      }),
    ],
  });

  const allDays = [0, 1, 2, 3, 4, 5, 6] as const;
  plan.slots[0]!.rules.push({ id: "r-breakfast", meal: breakfast, days: [...allDays] });
  plan.slots[1]!.rules.push({ id: "r-lunch", meal: lunch, days: [...allDays] });
  plan.slots[2]!.rules.push({ id: "r-dinner", meal: dinner, days: [...allDays] });

  return plan;
}

describe("computeFitToGoalPlan", () => {
  it("fits the worked example (2,002 kcal ceiling, locked Breakfast 650, Lunch 620, Dinner 540) at or below ceiling within ±5%", () => {
    const plan = buildWorkedExamplePlan();
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
    });

    assert.equal(result.days.length, 1);
    const day = result.days[0]!;
    assert.equal(day.status, "fitted");
    assert.equal(day.baseKcal, 1810);
    assert.equal(day.targetKcal, 2002);
    assert.ok(day.fittedKcal <= 2002);
    assert.ok(Math.abs(day.targetKcal - day.fittedKcal) <= 2002 * FIT_TO_GOAL_TOLERANCE_PCT);
    assert.equal(day.gapAction, undefined);
    assert.equal(result.updatedPlan.fittedTargetKcal, 2002);

    const breakfast = day.meals.find((m) => m.slotId === "breakfast")!;
    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;

    assert.equal(breakfast.locked, true);
    assert.equal(breakfast.scaleFactor, 1);
    assert.equal(breakfast.fittedKcal, 650);

    assert.equal(lunch.locked, false);
    assert.ok(lunch.scaleFactor > 1);
    assert.ok(lunch.scaleFactor <= FIT_TO_GOAL_MAX_SCALE);

    assert.equal(dinner.locked, false);
    assert.equal(dinner.isRecipe, true);
    assert.ok(dinner.scaleFactor > 1);
    assert.ok(dinner.scaleFactor <= FIT_TO_GOAL_MAX_SCALE);
    assertCloseTo(dinner.fittedRecipeServings, dinner.scaleFactor, 2);

    // Scale overrides stamp sourceMealId (B4)
    const lunchOverride = result.updatedPlan.slots[1]!.overrides[WEEK_MONDAY];
    assert.equal(lunchOverride?.kind, "scale");
    if (lunchOverride?.kind === "scale") {
      assert.equal(lunchOverride.sourceMealId, "meal-lunch");
    }

    // Schema validity & no exception badges in resolveWeekDayMeals
    assert.equal(WeekPlanSchema.safeParse(result.updatedPlan).success, true);
    const resolved = resolveWeekDayMeals(result.updatedPlan, WEEK_MONDAY);
    for (const meal of resolved) {
      assert.equal(meal.isException, false);
    }
    const resolvedTotal = resolved.reduce((sum, m) => sum + (m.totals?.kcal ?? 0), 0);
    assert.equal(resolvedTotal, day.fittedKcal);
  });

  it("hits 1.25x cap on a high weekend ceiling (2,464 kcal) and returns status 'capped' with gapAction 'add-snack'", () => {
    const plan = buildWorkedExamplePlan();
    const saturday: DateKey = "2026-01-10";

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: saturday },
      getTargetForDate: () => makeTarget(2464),
    });

    const day = result.days[0]!;
    assert.equal(day.status, "capped");
    assert.ok(day.gapKcal > 2464 * FIT_TO_GOAL_TOLERANCE_PCT);
    assert.equal(day.gapAction, "add-snack");

    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;
    assert.ok(lunch.scaleFactor <= FIT_TO_GOAL_MAX_SCALE);
    assert.ok(dinner.scaleFactor <= FIT_TO_GOAL_MAX_SCALE);
    // Max possible = 650 + 620*1.25 + 540*1.25 = 2100 kcal
    assert.ok(day.fittedKcal <= 2100);
  });

  it("hits 0.8x floor on a low ceiling and returns status 'capped' with negative gapKcal and gapAction 'swap-dinner'", () => {
    const plan = buildWorkedExamplePlan();
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(1300),
    });

    const day = result.days[0]!;
    assert.equal(day.status, "capped");
    assert.ok(day.gapKcal < 0);
    assert.equal(day.gapAction, "swap-dinner");

    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;
    assert.ok(lunch.scaleFactor >= FIT_TO_GOAL_MIN_SCALE);
    assert.ok(dinner.scaleFactor >= FIT_TO_GOAL_MIN_SCALE);
  });

  it("marks days with any empty slot as 'incomplete' and leaves their meals untouched", () => {
    const plan = buildWorkedExamplePlan();
    // Remove Monday (0) from Lunch so Monday has an empty Lunch slot.
    plan.slots[1]!.rules[0]!.days = [1, 2, 3, 4, 5, 6];

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
    });

    const day = result.days[0]!;
    assert.equal(day.status, "incomplete");
    assert.equal(day.fittedKcal, day.baseKcal);
    assert.equal(day.gapAction, undefined);
    assert.equal(result.updatedPlan.slots[2]!.overrides[WEEK_MONDAY], undefined);
  });

  it("does not treat a skipped slot as incomplete", () => {
    const plan = buildWorkedExamplePlan();
    plan.slots[1]!.overrides[WEEK_MONDAY] = { kind: "skip" };

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(1300),
    });

    const day = result.days[0]!;
    assert.notEqual(day.status, "incomplete");
    assert.ok(day.fittedKcal <= 1300);
  });

  it("solves repeated Lunch once across Mon-Fri in remaining-week mode while Dinner absorbs Friday's higher budget", () => {
    const plan = buildWorkedExamplePlan();
    const friday: DateKey = "2026-01-09";
    const saturday: DateKey = "2026-01-10";
    const sunday: DateKey = "2026-01-11";

    const getTargetForDate = (dateKey: DateKey): DailyTargets => {
      if (dateKey === friday) return makeTarget(2050);
      if (dateKey === saturday || dateKey === sunday) return makeTarget(2464);
      return makeTarget(2002);
    };

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "remaining-week", fromDateKey: WEEK_MONDAY },
      getTargetForDate,
    });

    assert.equal(result.days.length, 7);

    const monLunch = result.days[0]!.meals.find((m) => m.slotId === "lunch")!;
    const friLunch = result.days[4]!.meals.find((m) => m.slotId === "lunch")!;
    const monDinner = result.days[0]!.meals.find((m) => m.slotId === "dinner")!;
    const friDinner = result.days[4]!.meals.find((m) => m.slotId === "dinner")!;

    // Lunch is solved once and identical across Mon-Sun
    assert.equal(monLunch.sharedAcrossDays, true);
    assert.equal(friLunch.sharedAcrossDays, true);
    assert.equal(friLunch.fittedKcal, monLunch.fittedKcal);
    assert.equal(friLunch.scaleFactor, monLunch.scaleFactor);

    // Dinner absorbs Friday's higher budget
    assert.ok(friDinner.fittedKcal > monDinner.fittedKcal);
    assert.equal(result.days[0]!.status, "fitted");
    assert.equal(result.days[4]!.status, "fitted");
    assert.equal(result.days[5]!.status, "capped");
    assert.equal(result.days[5]!.gapAction, "add-snack");
  });

  it("counts eatenKcalByDate (unplanned snacks) and manualPlannedKcalByDate without rescaling them", () => {
    const plan = buildWorkedExamplePlan();
    // Base planned = 650 (locked) + 620 + 540 = 1810. Add 350 kcal eaten snack -> 2160 kcal vs 2002 target.
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      eatenKcalByDate: { [WEEK_MONDAY]: 300 },
      manualPlannedKcalByDate: { [WEEK_MONDAY]: 50 },
    });

    const day = result.days[0]!;
    assert.equal(day.baseKcal, 2160);
    assert.equal(day.status, "fitted");
    assert.ok(day.fittedKcal <= 2002);

    // Lunch & Dinner scaled DOWN to make room for the 350 kcal eaten + manual planned
    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;
    assert.ok(lunch.scaleFactor < 1);
    assert.ok(dinner.scaleFactor < 1);

    // Verify sum: 300 (eaten) + 50 (manual) + breakfast + lunch + dinner === day.fittedKcal
    const plannedSum = day.meals.reduce((s, m) => s + m.fittedKcal, 0);
    assert.equal(plannedSum + 350, day.fittedKcal);
  });

  it("does not double-count an eaten plan meal in Fit to Goal when fulfilledSlotIdsByDate or existingEntries is passed (B3)", () => {
    const plan = buildWorkedExamplePlan();
    // Breakfast (650 kcal) was eaten -> eatenKcalByDate has 650 kcal AND breakfast is fulfilled.
    // Total baseKcal must be 650 (eaten) + 620 (lunch) + 540 (dinner) = 1810 (NOT 2460!).
    const bySetResult = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      eatenKcalByDate: { [WEEK_MONDAY]: 650 },
      fulfilledSlotIdsByDate: { [WEEK_MONDAY]: new Set(["breakfast"]) },
      // Even if caller passes empty lockedSlotIds, an already-eaten slot stays locked!
      lockedSlotIds: new Set<string>(),
    });

    const day = bySetResult.days[0]!;
    assert.equal(day.baseKcal, 1810);
    assert.equal(day.status, "fitted");
    assert.ok(day.fittedKcal <= 2002);

    const breakfast = day.meals.find((m) => m.slotId === "breakfast")!;
    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;
    assert.equal(breakfast.locked, true);
    assert.equal(breakfast.fulfilled, true);
    assert.equal(breakfast.scaleFactor, 1);
    assert.ok(lunch.scaleFactor > 1);
    assert.ok(dinner.scaleFactor > 1);
    assert.equal(650 + lunch.fittedKcal + dinner.fittedKcal, day.fittedKcal);

    // Same behavior when passing existingEntries directly (without eatenKcalByDate)
    const byEntriesResult = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      existingEntries: [
        makeFoodEntry({
          id: "eaten-bf",
          date: WEEK_MONDAY,
          status: "eaten",
          planWeekKey: WEEK_MONDAY,
          planSlotId: "breakfast",
          kcal: 650,
        }),
      ],
    });

    assert.equal(byEntriesResult.days[0]!.baseKcal, 1810);
    assert.equal(byEntriesResult.days[0]!.fittedKcal, day.fittedKcal);
  });

  it("keeps countable items fixed and scales weighable carb/fat items first while protecting protein", () => {
    const plan = createEmptyWeekPlan(WEEK_MONDAY, "2026-01-04T12:00:00.000Z");

    const lunchWithCountables = makeMeal({
      id: "meal-countable-lunch",
      title: "Jajka + kurczak + ryż + białko",
      sourceKind: "saved-meal",
      items: [
        makeItem({
          foodId: "food-eggs",
          name: "Jajka",
          servingId: "egg",
          servingLabel: "jajko",
          servingGrams: 55,
          amount: 2,
          totalGrams: 110,
          kcal: 155,
          protein: 13,
          fat: 11,
          carbs: 1,
        }),
        makeItem({
          foodId: "food-whey",
          name: "Białko WPC",
          servingId: "scoop",
          servingLabel: "miarka",
          servingGrams: 30,
          amount: 1,
          totalGrams: 30,
          kcal: 120,
          protein: 24,
          fat: 2,
          carbs: 2,
        }),
        makeItem({
          foodId: "food-chicken",
          name: "Pierś z kurczaka",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 200,
          totalGrams: 200,
          kcal: 220,
          protein: 44,
          fat: 4,
          carbs: 0,
        }),
        makeItem({
          foodId: "food-rice",
          name: "Ryż basmati",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 100,
          totalGrams: 100,
          kcal: 350,
          protein: 7,
          fat: 1,
          carbs: 78,
        }),
      ],
    });

    // Skip breakfast and dinner so only lunch is evaluated
    plan.slots[0]!.overrides[WEEK_MONDAY] = { kind: "skip" };
    plan.slots[1]!.rules.push({ id: "r-lunch", meal: lunchWithCountables, days: [0] });
    plan.slots[2]!.overrides[WEEK_MONDAY] = { kind: "skip" };

    // Base = 845 kcal, target = 950 kcal (+105 kcal, ~1.12x)
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(950),
    });

    const day = result.days[0]!;
    assert.equal(day.status, "fitted");
    assert.ok(day.fittedKcal <= 950);

    const resolved = resolveWeekDayMeals(result.updatedPlan, WEEK_MONDAY);
    const resolvedLunch = resolved.find((m) => m.slotId === "lunch")!;
    const eggs = resolvedLunch.items!.find((i) => i.foodId === "food-eggs")!;
    const whey = resolvedLunch.items!.find((i) => i.foodId === "food-whey")!;
    const chicken = resolvedLunch.items!.find((i) => i.foodId === "food-chicken")!;
    const rice = resolvedLunch.items!.find((i) => i.foodId === "food-rice")!;

    // Countable items (eggs & whey scoop) stayed completely fixed
    assert.equal(eggs.amount, 2);
    assert.equal(eggs.totalGrams, 110);
    assert.equal(whey.amount, 1);
    assert.equal(whey.totalGrams, 30);

    // Protein-dominant chicken stayed protected at 200 g while carb-dominant rice scaled up
    assert.equal(chicken.totalGrams, 200);
    assert.ok(rice.totalGrams > 100);
    assert.equal(rice.totalGrams % 10, 0); // >= 100 g rounded to 10 g steps
  });

  it("keeps countable items whole on unlocked replace overrides and stores scaledItems (M1)", () => {
    const plan = createEmptyWeekPlan(WEEK_MONDAY, "2026-01-04T12:00:00.000Z");
    const replacedLunch = makeMeal({
      id: "replace-eggs-rice",
      title: "3 jajka z ryżem",
      sourceKind: "saved-meal",
      items: [
        makeItem({
          foodId: "food-eggs",
          name: "Jajka",
          servingId: "egg",
          servingLabel: "jajko",
          servingGrams: 55,
          amount: 3,
          totalGrams: 165,
          kcal: 230,
          protein: 19,
          fat: 16,
          carbs: 1,
        }),
        makeItem({
          foodId: "food-rice",
          name: "Ryż basmati",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 100,
          totalGrams: 100,
          kcal: 350,
          protein: 7,
          fat: 1,
          carbs: 78,
        }),
      ],
    });

    plan.slots[0]!.overrides[WEEK_MONDAY] = { kind: "skip" };
    plan.slots[1]!.overrides[WEEK_MONDAY] = {
      kind: "replace",
      meal: replacedLunch,
      handEdited: false,
    };
    plan.slots[2]!.overrides[WEEK_MONDAY] = { kind: "skip" };

    // Base = 580 kcal, target = 695 kcal (~1.20x) -> eggs MUST stay 3 (NOT 3.6!)
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(695),
    });

    const override = result.updatedPlan.slots[1]!.overrides[WEEK_MONDAY];
    assert.equal(override?.kind, "replace");
    if (override?.kind === "replace") {
      assert.ok(override.scaledItems !== undefined);
      assert.equal(override.scaledItems.find((i) => i.foodId === "food-eggs")?.amount, 3);
      assert.ok((override.scaledItems.find((i) => i.foodId === "food-rice")?.totalGrams ?? 0) > 100);
    }

    const resolvedLunch = resolveWeekDayMeals(result.updatedPlan, WEEK_MONDAY).find((m) => m.slotId === "lunch")!;
    assert.equal(resolvedLunch.items!.find((i) => i.foodId === "food-eggs")?.amount, 3);
    assert.equal(resolvedLunch.totals?.kcal, result.days[0]!.fittedKcal);
  });

  it("scales whole recipes uniformly by portion multiplier across all ingredients", () => {
    const plan = createEmptyWeekPlan(WEEK_MONDAY, "2026-01-04T12:00:00.000Z");
    const recipe = makeMeal({
      id: "recipe-pasta",
      title: "Pasta bolognese",
      sourceKind: "recipe",
      recipeServingsTotal: 4,
      recipePlannedServings: 1,
      items: [
        makeItem({
          foodId: "food-egg",
          name: "Jajko w sosie",
          servingId: "egg",
          servingLabel: "egg",
          servingGrams: 55,
          amount: 1,
          totalGrams: 55,
          kcal: 80,
          protein: 6,
          fat: 5,
          carbs: 1,
          countable: true,
        }),
        makeItem({
          foodId: "food-beef",
          name: "Wołowina",
          amount: 150,
          totalGrams: 150,
          kcal: 220,
          protein: 30,
          fat: 10,
          carbs: 0,
        }),
        makeItem({
          foodId: "food-pasta",
          name: "Makaron",
          amount: 100,
          totalGrams: 100,
          kcal: 350,
          protein: 12,
          fat: 2,
          carbs: 70,
        }),
      ],
    });

    plan.slots[0]!.overrides[WEEK_MONDAY] = { kind: "skip" };
    plan.slots[1]!.overrides[WEEK_MONDAY] = { kind: "skip" };
    plan.slots[2]!.rules.push({ id: "r-dinner", meal: recipe, days: [0] });

    // Base = 650 kcal, target = 750 kcal (~1.15x)
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(750),
    });

    const dinnerPreview = result.days[0]!.meals[0]!;
    assert.equal(dinnerPreview.isRecipe, true);
    assertCloseTo(dinnerPreview.scaleFactor, 1.15, 2);
    assertCloseTo(dinnerPreview.fittedRecipeServings, 1.15, 2);

    // Every item in the recipe scaled uniformly by the same portion multiplier
    const resolvedDinner = resolveWeekDayMeals(result.updatedPlan, WEEK_MONDAY).find((m) => m.slotId === "dinner")!;
    for (let i = 0; i < recipe.items.length; i += 1) {
      const baseItem = recipe.items[i]!;
      const scaledItem = resolvedDinner.items![i]!;
      assertCloseTo(scaledItem.totalGrams / baseItem.totalGrams, dinnerPreview.scaleFactor, 1);
    }
  });

  it("never compounds existing scaleFactor when run repeatedly", () => {
    const plan = buildWorkedExamplePlan();
    const first = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
    });

    const second = computeFitToGoalPlan({
      plan: first.updatedPlan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
    });

    assert.equal(second.days[0]!.baseKcal, first.days[0]!.baseKcal);
    assert.equal(second.days[0]!.fittedKcal, first.days[0]!.fittedKcal);
    assert.deepEqual(
      second.days[0]!.meals.map((m) => m.scaleFactor),
      first.days[0]!.meals.map((m) => m.scaleFactor),
    );
  });

  it("returns 'already-on-target' when base calories are already at or just below ceiling within ±5%", () => {
    const plan = buildWorkedExamplePlan(); // 1810 kcal base
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(1850), // -40 kcal (-2.2%, within ±5%)
    });

    const day = result.days[0]!;
    assert.equal(day.status, "already-on-target");
    assert.equal(day.fittedKcal, 1810);
    assert.equal(result.updatedPlan.slots[1]!.overrides[WEEK_MONDAY], undefined);
    assert.equal(result.updatedPlan.slots[2]!.overrides[WEEK_MONDAY], undefined);
  });

  it("respects explicit lockedSlotIds toggles including unlocking handEdited and locked overrides (H6)", () => {
    const plan = buildWorkedExamplePlan();
    // Mark dinner as handEdited: true and lunch as locked: true on Monday
    plan.slots[2]!.overrides[WEEK_MONDAY] = {
      kind: "replace",
      meal: plan.slots[2]!.rules[0]!.meal,
      handEdited: true,
    };
    plan.slots[1]!.overrides[WEEK_MONDAY] = {
      kind: "scale",
      sourceMealId: "meal-lunch",
      scaleFactor: 1.0,
      scaledItems: plan.slots[1]!.rules[0]!.meal.items,
      locked: true,
    };

    // getDefaultLockedSlotIds includes breakfast (lockedByDefault), lunch (locked), dinner (handEdited)
    const defaults = getDefaultLockedSlotIds(plan, [WEEK_MONDAY]);
    assert.deepEqual(Array.from(defaults).sort(), ["breakfast", "dinner", "lunch"]);

    // Explicitly passing empty lockedSlotIds unlocks ALL three slots (authoritative)
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      lockedSlotIds: new Set<string>(),
    });

    const breakfast = result.days[0]!.meals.find((m) => m.slotId === "breakfast")!;
    const lunch = result.days[0]!.meals.find((m) => m.slotId === "lunch")!;
    const dinner = result.days[0]!.meals.find((m) => m.slotId === "dinner")!;
    assert.equal(breakfast.locked, false);
    assert.equal(lunch.locked, false);
    assert.equal(dinner.locked, false);
    assert.ok(breakfast.scaleFactor > 1);
    assert.ok(lunch.scaleFactor > 1);
    assert.ok(dinner.scaleFactor > 1);
  });

  it("detects English and Polish countable serving labels", () => {
    assert.equal(isCountableMealItem({ servingLabel: "egg" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "2 scoops" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "slice" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "pack" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "szt." }), true);
    assert.equal(isCountableMealItem({ servingLabel: "miarka" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "kromka" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "jajko" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "opak." }), true);
    assert.equal(isCountableMealItem({ servingLabel: "g" }), false);
    assert.equal(isCountableMealItem({ servingLabel: "ml" }), false);
    assert.equal(isCountableMealItem({ servingLabel: "g", countable: true }), true);
    assert.equal(isCountableMealItem({ servingLabel: "egg", countable: false }), false);
  });

  it("counts remaining planned items of a partially eaten meal in Fit to Goal day totals (Finding 1)", () => {
    const plan = buildWorkedExamplePlan();
    // Breakfast has 2 items: Pancakes (450 kcal, already eaten) + Skyr (200 kcal, still planned).
    // Day base must be 450 (eaten) + 200 (remaining planned on fulfilled slot) + 620 (lunch) + 540 (dinner) = 1810!
    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      existingEntries: [
        makeFoodEntry({
          id: "b0-eaten",
          date: WEEK_MONDAY,
          hour: 8,
          status: "eaten",
          planWeekKey: WEEK_MONDAY,
          planSlotId: "breakfast",
          foodId: "food-pancakes",
          name: "Protein Pancakes",
          kcal: 450,
        }),
        makeFoodEntry({
          id: "b1-planned",
          date: WEEK_MONDAY,
          hour: 8,
          status: "planned",
          planWeekKey: WEEK_MONDAY,
          planSlotId: "breakfast",
          foodId: "food-skyr",
          name: "Skyr naturalny",
          kcal: 200,
        }),
      ],
    });

    const day = result.days[0]!;
    assert.equal(day.baseKcal, 1810);
    assert.equal(day.status, "fitted");
    assert.ok(day.fittedKcal <= 2002);

    const breakfast = day.meals.find((m) => m.slotId === "breakfast")!;
    const lunch = day.meals.find((m) => m.slotId === "lunch")!;
    const dinner = day.meals.find((m) => m.slotId === "dinner")!;
    assert.equal(breakfast.fulfilled, true);
    assert.equal(breakfast.locked, true);
    // 450 (eaten) + 200 (remaining planned) + fitted lunch + fitted dinner === day.fittedKcal
    assert.equal(450 + 200 + lunch.fittedKcal + dinner.fittedKcal, day.fittedKcal);
  });

  it("keeps other 6 days complete when an optionalDays snack slot is added on 1 day (Finding 5)", () => {
    const plan = buildWorkedExamplePlan();
    const saturday: DateKey = "2026-01-10";
    plan.slots.push({
      id: "snack-16",
      label: "Snack",
      hour: 16,
      optionalDays: true,
      rules: [],
      overrides: {
        [saturday]: {
          kind: "replace",
          meal: makeMeal({
            id: "snack-sat",
            title: "Baton proteinowy",
            items: [makeItem({ foodId: "food-bar", name: "Baton", kcal: 300, carbs: 30, protein: 20, fat: 10 })],
          }),
          handEdited: false,
        },
      },
    });

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "remaining-week", fromDateKey: WEEK_MONDAY },
      getTargetForDate: (dateKey) => makeTarget(dateKey === saturday ? 2400 : 2002),
    });

    assert.equal(result.days.length, 7);
    for (const day of result.days) {
      assert.notEqual(day.status, "incomplete", `Expected ${day.dateKey} not to be incomplete`);
    }
  });

  it("locks a swapped Thursday dinner only on Thursday via getDefaultLockedSlotsByDate (Finding 6)", () => {
    const plan = buildWorkedExamplePlan();
    const thursday: DateKey = "2026-01-08";
    const swappedDinner = makeMeal({
      id: "meal-thu-dinner",
      title: "Pizza domowa",
      sourceKind: "saved-meal",
      items: [makeItem({ foodId: "food-pizza", name: "Pizza", kcal: 700, protein: 35, fat: 22, carbs: 85 })],
    });
    plan.slots[2]!.overrides[thursday] = {
      kind: "replace",
      meal: swappedDinner,
      handEdited: true,
    };

    const allWeekDates: DateKey[] = [
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
    ];
    const lockedByDate = getDefaultLockedSlotsByDate(plan, allWeekDates);

    // Thursday locks breakfast + dinner; all other 6 days lock ONLY breakfast!
    assert.deepEqual(Array.from(lockedByDate[thursday]!).sort(), ["breakfast", "dinner"]);
    for (const d of allWeekDates) {
      if (d === thursday) continue;
      assert.deepEqual(Array.from(lockedByDate[d]!), ["breakfast"]);
    }

    const result = computeFitToGoalPlan({
      plan,
      scope: { kind: "remaining-week", fromDateKey: WEEK_MONDAY },
      getTargetForDate: () => makeTarget(2002),
      lockedSlotsByDate: lockedByDate,
    });

    const thuPreview = result.days.find((d) => d.dateKey === thursday)!;
    const thuDinner = thuPreview.meals.find((m) => m.slotId === "dinner")!;
    assert.equal(thuDinner.locked, true);
    assert.equal(thuDinner.scaleFactor, 1);

    // Mon/Tue/Wed/Fri/Sat/Sun all keep Dinner unlocked and fit within cap!
    for (const day of result.days) {
      if (day.dateKey === thursday) continue;
      const dinner = day.meals.find((m) => m.slotId === "dinner")!;
      assert.equal(dinner.locked, false);
      assert.ok(dinner.scaleFactor > 1);
      assert.equal(day.status, "fitted");
    }
  });

  it("computes fittedTargetKcal from the full 7-day average even when fitting a single day with higher-weekends (False goal banner)", () => {
    const plan = buildWorkedExamplePlan();
    const saturday: DateKey = "2026-01-10";
    const sunday: DateKey = "2026-01-11";
    const getTargetForDate = (dateKey: DateKey): DailyTargets =>
      dateKey === saturday || dateKey === sunday ? makeTarget(2400) : makeTarget(2000);
    // Full 7-day average = (5 * 2000 + 2 * 2400) / 7 = 14800 / 7 = 2114.2857 -> 2114
    const expectedFullWeekAvg = Math.round((5 * 2000 + 2 * 2400) / 7);

    const singleDayResult = computeFitToGoalPlan({
      plan,
      scope: { kind: "day", dateKey: WEEK_MONDAY },
      getTargetForDate,
    });
    assert.equal(singleDayResult.updatedPlan.fittedTargetKcal, expectedFullWeekAvg);

    const partialWeekResult = computeFitToGoalPlan({
      plan,
      scope: { kind: "remaining-week", fromDateKey: "2026-01-09" }, // Fri-Sun (2000, 2400, 2400 -> subset avg would be 2267)
      getTargetForDate,
    });
    assert.equal(partialWeekResult.updatedPlan.fittedTargetKcal, expectedFullWeekAvg);
  });
});
