import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FoodEntrySchema } from "./schemas";
import type { FoodEntry } from "./schemas";
import {
  DELETED_WEEK_PLAN_TTL_DAYS,
  DeletedWeekPlanEntrySchema,
  WeekPlanRepeatRuleSchema,
  WeekPlanSchema,
  WeekPlanSlotSchema,
  buildCompleteStarterWeekPlan,
  cloneWeekPlanForCleanReuse,
  computeWeekPlanApplyDiff,
  computeWeekPlanAverageKcal,
  computeWeekPlanRemovalEntries,
  createEmptyWeekPlan,
  formatWeekPlanDisplayTitle,
  getDefaultStarterWeekKey,
  getWeekDateKeys,
  getWeekStartDateKey,
  isDeletedPlanExpired,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  pruneStaleScaleOverrides,
  resolveWeekDayMeals,
  seedWeekPlanFromFrequentMeals,
  seedWeekPlanFromLoggedWeek,
  setSlotMealDays,
} from "./weekPlan";
import type { FrequentMealSeedBundle, WeekPlanMealItemSnapshot, WeekPlanMealSnapshot, WeekPlanSlot } from "./weekPlan";

function makeItem(overrides: Partial<WeekPlanMealItemSnapshot> = {}): WeekPlanMealItemSnapshot {
  return {
    foodId: "food-oats",
    name: "Płatki owsiane",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 80,
    totalGrams: 80,
    kcal: 300,
    protein: 10,
    fat: 5,
    carbs: 54,
    fiber: 8,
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
    title: "Owsianka ze skyrem",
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
    date: "2026-01-05",
    hour: 8,
    status: "eaten",
    foodId: "food-coffee",
    name: "Kawa z mlekiem",
    source: "polish-staples",
    servingId: "cup",
    servingLabel: "kubek",
    servingGrams: 250,
    amount: 1,
    totalGrams: 250,
    kcal: 60,
    protein: 3,
    fat: 2,
    carbs: 5,
    loggedAt: "2026-01-05T08:00:00.000Z",
    ...overrides,
  };
}

describe("weekPlan schemas & FoodEntry slot links", () => {
  it("accepts optional planWeekKey and planSlotId on FoodEntrySchema", () => {
    const withSlotLink = FoodEntrySchema.parse(
      makeFoodEntry({
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
      }),
    );
    assert.equal(withSlotLink.planWeekKey, "2026-01-05");
    assert.equal(withSlotLink.planSlotId, "breakfast");

    const withoutSlotLink = FoodEntrySchema.parse(makeFoodEntry());
    assert.equal(withoutSlotLink.planWeekKey, undefined);
    assert.equal(withoutSlotLink.planSlotId, undefined);
  });

  it("deduplicates and sorts repeat rule days", () => {
    const parsed = WeekPlanRepeatRuleSchema.parse({
      id: "rule-1",
      meal: makeMeal(),
      days: [4, 0, 2, 0, 4],
    });
    assert.deepEqual(parsed.days, [0, 2, 4]);
  });

  it("rejects overlapping days across two rules in a slot", () => {
    const result = WeekPlanSlotSchema.safeParse({
      id: "lunch",
      label: "Lunch",
      hour: 13,
      rules: [
        { id: "r1", meal: makeMeal({ id: "m1" }), days: [0, 1, 2, 3, 4] },
        { id: "r2", meal: makeMeal({ id: "m2" }), days: [4, 5, 6] },
      ],
      overrides: {},
    });
    assert.equal(result.success, false);
  });

  it("accepts up to 7 exclusive rules in a slot and rejects more than 7", () => {
    const valid = WeekPlanSlotSchema.safeParse({
      id: "lunch",
      label: "Lunch",
      hour: 13,
      rules: [
        { id: "r1", meal: makeMeal({ id: "m1" }), days: [0, 1] },
        { id: "r2", meal: makeMeal({ id: "m2" }), days: [2, 3] },
        { id: "r3", meal: makeMeal({ id: "m3" }), days: [4, 5, 6] },
      ],
      overrides: {},
    });
    assert.equal(valid.success, true);

    const tooMany = WeekPlanSlotSchema.safeParse({
      id: "lunch",
      label: "Lunch",
      hour: 13,
      rules: Array.from({ length: 8 }, (_, idx) => ({
        id: `r${idx}`,
        meal: makeMeal({ id: `m${idx}` }),
        days: idx < 7 ? [idx] : [],
      })),
      overrides: {},
    });
    assert.equal(tooMany.success, false);
  });

  it("enforces Monday weekKey on WeekPlanSchema", () => {
    const validPlan = createEmptyWeekPlan("2026-01-05", "2026-01-04T12:00:00.000Z");
    assert.equal(WeekPlanSchema.safeParse(validPlan).success, true);

    // 2026-01-06 is Tuesday
    const invalidPlan = { ...validPlan, weekKey: "2026-01-06" };
    assert.equal(WeekPlanSchema.safeParse(invalidPlan).success, false);
  });
});

describe("week date helpers & createEmptyWeekPlan", () => {
  it("computes Monday week start for any weekday including Sunday and year boundaries", () => {
    assert.equal(getWeekStartDateKey("2026-01-05"), "2026-01-05"); // Mon
    assert.equal(getWeekStartDateKey("2026-01-08"), "2026-01-05"); // Thu
    assert.equal(getWeekStartDateKey("2026-01-11"), "2026-01-05"); // Sun
    assert.equal(getWeekStartDateKey("2026-01-01"), "2025-12-29"); // Thu -> prev year Mon
  });

  it("returns all 7 Mon-Sun date keys", () => {
    assert.deepEqual(getWeekDateKeys("2026-01-08"), [
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
    ]);
  });

  it("seeds default Breakfast (08:00 locked), Lunch (13:00), and Dinner (18:00) slots", () => {
    const plan = createEmptyWeekPlan("2026-01-07", "2026-01-04T10:00:00.000Z");
    assert.equal(plan.weekKey, "2026-01-05");
    assert.deepEqual(
      plan.slots.map((s) => ({ id: s.id, hour: s.hour, locked: s.lockedByDefault })),
      [
        { id: "breakfast", hour: 8, locked: true },
        { id: "lunch", hour: 13, locked: undefined },
        { id: "dinner", hour: 18, locked: undefined },
      ],
    );
  });
});

describe("setSlotMealDays & pruneStaleScaleOverrides", () => {
  it("enforces exclusive day ownership across 2 meals in the same slot", () => {
    const slot = {
      id: "lunch",
      label: "Lunch",
      hour: 13 as const,
      rules: [
        {
          id: "chicken",
          meal: makeMeal({ id: "m-chicken", title: "Chicken bowl" }),
          days: [0, 1, 2, 3, 4, 5] as const,
        },
        { id: "pasta", meal: makeMeal({ id: "m-pasta", title: "Pasta" }), days: [6] as const },
      ].map((r) => ({ ...r, days: [...r.days] })),
      overrides: {},
    };

    // Assign Sat (5) and Sun (6) to pasta -> Sat is removed from chicken
    const updated = setSlotMealDays(slot, "pasta", [6, 5, 5]);
    assert.deepEqual(updated.rules[0]?.days, [0, 1, 2, 3, 4]);
    assert.deepEqual(updated.rules[1]?.days, [5, 6]);
    // Original slot is not mutated
    assert.deepEqual(slot.rules[0]?.days, [0, 1, 2, 3, 4, 5]);
  });

  it("returns original slot if ruleId does not exist", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    const slot = plan.slots[0]!;
    assert.equal(setSlotMealDays(slot, "non-existent", [0, 1]), slot);
  });

  it("drops stale scale overrides when setSlotMealDays moves a day to another meal or removes its rule (B4)", () => {
    const slot: WeekPlanSlot = {
      id: "lunch",
      label: "Lunch",
      hour: 13,
      rules: [
        { id: "chicken", meal: makeMeal({ id: "m-chicken", title: "Chicken" }), days: [0, 1, 2] },
        { id: "pasta", meal: makeMeal({ id: "m-pasta", title: "Pasta" }), days: [3, 4] },
      ],
      overrides: {
        // Mon 2026-01-05 (weekday 0): matches m-chicken -> stays
        "2026-01-05": {
          kind: "scale" as const,
          sourceMealId: "m-chicken",
          scaleFactor: 1.1,
          scaledItems: [makeItem({ kcal: 330 })],
          fromFitToGoal: true,
        },
        // Tue 2026-01-06 (weekday 1): moved to pasta -> stale, dropped
        "2026-01-06": {
          kind: "scale" as const,
          sourceMealId: "m-chicken",
          scaleFactor: 1.1,
          scaledItems: [makeItem({ kcal: 330 })],
          fromFitToGoal: true,
        },
        // Wed 2026-01-07 (weekday 2): removed from chicken -> no rule, dropped
        "2026-01-07": {
          kind: "scale" as const,
          sourceMealId: "m-chicken",
          scaleFactor: 1.1,
          scaledItems: [makeItem({ kcal: 330 })],
          fromFitToGoal: true,
        },
      },
    };

    // Move Tue (1) to pasta
    const afterMove = setSlotMealDays(slot, "pasta", [1, 3, 4]);
    assert.ok(afterMove.overrides["2026-01-05"]);
    assert.equal(afterMove.overrides["2026-01-06"], undefined);
    assert.ok(afterMove.overrides["2026-01-07"]);

    // Remove Wed (2) from chicken
    const afterRemove = setSlotMealDays(afterMove, "chicken", [0]);
    assert.ok(afterRemove.overrides["2026-01-05"]);
    assert.equal(afterRemove.overrides["2026-01-07"], undefined);

    // Direct pruneStaleScaleOverrides is a no-op when nothing is stale
    assert.equal(pruneStaleScaleOverrides(afterRemove), afterRemove);
  });
});

describe("resolveWeekDayMeals", () => {
  it("resolves rules, empty slots, skips, hand-edited exceptions, and Fit to Goal scales accurately", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T12:00:00.000Z");
    const breakfastMeal = makeMeal({
      id: "bf-1",
      title: "Protein Pancakes",
      items: [makeItem({ kcal: 650, protein: 75, fat: 15, carbs: 50, amount: 1, servingGrams: 300, totalGrams: 300 })],
    });
    const lunchMeal = makeMeal({
      id: "ln-1",
      title: "Chicken & Rice",
      items: [makeItem({ kcal: 600, protein: 50, fat: 10, carbs: 70, amount: 400, servingGrams: 1, totalGrams: 400 })],
    });
    const dinnerMeal = makeMeal({
      id: "dn-1",
      title: "Salmon Bowl",
      items: [makeItem({ kcal: 550, protein: 40, fat: 20, carbs: 45, amount: 350, servingGrams: 1, totalGrams: 350 })],
    });
    const swappedDinner = makeMeal({
      id: "dn-thu",
      title: "Wołowina stir-fry",
      items: [makeItem({ kcal: 640, protein: 44, fat: 18, carbs: 72, amount: 380, servingGrams: 1, totalGrams: 380 })],
    });

    plan.slots[0]!.rules.push({ id: "r-bf", meal: breakfastMeal, days: [0, 1, 2, 3, 4, 5, 6] });
    plan.slots[1]!.rules.push({ id: "r-ln", meal: lunchMeal, days: [0, 1, 2, 3, 4] });
    plan.slots[2]!.rules.push({ id: "r-dn", meal: dinnerMeal, days: [0, 1, 2, 3, 4, 5, 6] });

    // Thu 2026-01-08: Lunch scaled by Fit to Goal (NOT an exception), Dinner swapped (IS an exception)
    plan.slots[1]!.overrides["2026-01-08"] = {
      kind: "scale",
      sourceMealId: "ln-1",
      scaleFactor: 1.15,
      scaledItems: [makeItem({ kcal: 690, protein: 57.5, fat: 11.5, carbs: 80.5, amount: 460, totalGrams: 460 })],
      fromFitToGoal: true,
    };
    plan.slots[2]!.overrides["2026-01-08"] = {
      kind: "replace",
      meal: swappedDinner,
      handEdited: true,
    };

    // Fri 2026-01-09: Lunch hand-edited scale (IS an exception), Dinner skipped
    plan.slots[1]!.overrides["2026-01-09"] = {
      kind: "scale",
      sourceMealId: "ln-1",
      scaleFactor: 1.2,
      scaledItems: [makeItem({ kcal: 720, protein: 60, fat: 12, carbs: 84, amount: 480, totalGrams: 480 })],
      handEdited: true,
    };
    plan.slots[2]!.overrides["2026-01-09"] = { kind: "skip" };

    // Sat 2026-01-10: Lunch unassigned -> empty
    const thu = resolveWeekDayMeals(plan, "2026-01-08");
    assert.equal(thu[0]?.slotId, "breakfast");
    assert.equal(thu[0]?.status, "planned");
    assert.equal(thu[0]?.scaleFactor, 1);
    assert.equal(thu[0]?.isException, false);
    assert.equal(thu[0]?.isLocked, true);

    assert.equal(thu[1]?.slotId, "lunch");
    assert.equal(thu[1]?.status, "planned");
    assert.equal(thu[1]?.scaleFactor, 1.15);
    assert.equal(thu[1]?.isException, false); // NEVER true for fromFitToGoal
    assert.equal(thu[1]?.isLocked, false);
    assert.equal(thu[1]?.totals?.kcal, 690);

    assert.equal(thu[2]?.slotId, "dinner");
    assert.equal(thu[2]?.status, "planned");
    assert.equal(thu[2]?.isException, true);
    assert.equal(thu[2]?.isLocked, true);
    assert.equal(thu[2]?.meal?.title, "Wołowina stir-fry");

    const fri = resolveWeekDayMeals(plan, "2026-01-09");
    assert.equal(fri[1]?.slotId, "lunch");
    assert.equal(fri[1]?.status, "planned");
    assert.equal(fri[1]?.isException, true);
    assert.equal(fri[1]?.isLocked, true);

    assert.equal(fri[2]?.slotId, "dinner");
    assert.equal(fri[2]?.status, "skipped");
    assert.equal(fri[2]?.isException, false);
    assert.equal(fri[2]?.isLocked, false);

    const sat = resolveWeekDayMeals(plan, "2026-01-10");
    assert.equal(sat[1]?.slotId, "lunch");
    assert.equal(sat[1]?.status, "empty");
    assert.equal(sat[1]?.isException, false);
    assert.equal(sat[1]?.isLocked, false);
  });

  it("ignores stale scale overrides whose sourceMealId differs from the matched rule meal (B4)", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    const newLunch = makeMeal({
      id: "ln-new",
      title: "New Pasta",
      items: [makeItem({ foodId: "f-pasta", name: "Pasta", kcal: 580 })],
    });
    plan.slots[1]!.rules.push({ id: "r-ln", meal: newLunch, days: [0] });
    plan.slots[1]!.overrides["2026-01-05"] = {
      kind: "scale",
      sourceMealId: "ln-old",
      scaleFactor: 1.2,
      scaledItems: [makeItem({ foodId: "f-old", name: "Old Chicken", kcal: 720 })],
      fromFitToGoal: true,
    };

    const mon = resolveWeekDayMeals(plan, "2026-01-05");
    assert.equal(mon[1]?.meal?.id, "ln-new");
    assert.equal(mon[1]?.items?.[0]?.foodId, "f-pasta");
    assert.equal(mon[1]?.totals?.kcal, 580);
    assert.equal(mon[1]?.scaleFactor, 1);
  });

  it("uses scaledItems on replace overrides when present (M1)", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    const eggsMeal = makeMeal({
      id: "eggs-meal",
      title: "Jajka z ryżem",
      items: [
        makeItem({ foodId: "eggs", name: "Jajka", servingLabel: "jajko", amount: 3, totalGrams: 165, kcal: 230 }),
        makeItem({ foodId: "rice", name: "Ryż", servingLabel: "g", amount: 80, totalGrams: 80, kcal: 280 }),
      ],
    });
    plan.slots[1]!.overrides["2026-01-05"] = {
      kind: "replace",
      meal: eggsMeal,
      scaleFactor: 1.14,
      scaledItems: [
        makeItem({ foodId: "eggs", name: "Jajka", servingLabel: "jajko", amount: 3, totalGrams: 165, kcal: 230 }),
        makeItem({ foodId: "rice", name: "Ryż", servingLabel: "g", amount: 100, totalGrams: 100, kcal: 350 }),
      ],
      fromFitToGoal: true,
    };

    const mon = resolveWeekDayMeals(plan, "2026-01-05");
    assert.equal(mon[1]?.items?.[0]?.amount, 3);
    assert.equal(mon[1]?.items?.[1]?.totalGrams, 100);
    assert.equal(mon[1]?.totals?.kcal, 580);
  });

  it("never marks fromFitToGoal as an exception even if handEdited is true", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    plan.slots[1]!.rules.push({ id: "r-ln", meal: makeMeal(), days: [0] });
    plan.slots[1]!.overrides["2026-01-05"] = {
      kind: "scale",
      scaleFactor: 1.1,
      scaledItems: [makeItem({ kcal: 330 })],
      handEdited: true,
      fromFitToGoal: true,
    };

    const mon = resolveWeekDayMeals(plan, "2026-01-05");
    assert.equal(mon[1]?.isException, false);
  });
});

describe("seeding helpers", () => {
  it("seedWeekPlanFromLoggedWeek groups eaten entries by time window onto target week and preserves aiRecognized (M5)", () => {
    const entries: FoodEntry[] = [
      // Mon 2026-01-05 morning (hour 7 & 9 -> breakfast)
      makeFoodEntry({
        id: "e1",
        date: "2026-01-05",
        hour: 7,
        name: "Jajecznica",
        kcal: 320,
        protein: 22,
        fat: 20,
        carbs: 3,
        aiRecognized: true,
      }),
      makeFoodEntry({
        id: "e2",
        date: "2026-01-05",
        hour: 9,
        name: "Chleb żytni",
        kcal: 180,
        protein: 5,
        fat: 1,
        carbs: 36,
      }),
      // Mon 2026-01-05 midday (hour 13 -> lunch)
      makeFoodEntry({
        id: "e3",
        date: "2026-01-05",
        hour: 13,
        mealLabel: "Kurczak z ryżem",
        name: "Pierś z kurczaka",
        kcal: 550,
        protein: 48,
        fat: 10,
        carbs: 62,
      }),
      // Wed 2026-01-07 evening (hour 19 -> dinner)
      makeFoodEntry({
        id: "e4",
        date: "2026-01-07",
        hour: 19,
        name: "Łosoś pieczony",
        kcal: 620,
        protein: 42,
        fat: 30,
        carbs: 40,
      }),
      // Planned entry should be ignored
      makeFoodEntry({
        id: "e5",
        date: "2026-01-06",
        hour: 12,
        status: "planned",
        name: "Ignored planned",
        kcal: 400,
      }),
      // Entry outside source week should be ignored
      makeFoodEntry({
        id: "e6",
        date: "2026-01-12",
        hour: 8,
        name: "Next week",
        kcal: 300,
      }),
    ];

    const plan = seedWeekPlanFromLoggedWeek(entries, "2026-01-05", "2026-01-12", "2026-01-11T18:00:00.000Z");
    assert.equal(plan.weekKey, "2026-01-12");
    assert.equal(plan.isDraft, true);

    const mon = resolveWeekDayMeals(plan, "2026-01-12");
    assert.equal(mon[0]?.status, "planned");
    assert.equal(mon[0]?.meal?.title, "Jajecznica + Chleb żytni");
    assert.equal(mon[0]?.items?.length, 2);
    assert.equal(mon[0]?.items?.[0]?.aiRecognized, true);
    assert.equal(mon[0]?.items?.[1]?.aiRecognized, undefined);
    assert.equal(mon[0]?.totals?.kcal, 500);
    assert.equal(mon[0]?.isException, false);

    assert.equal(mon[1]?.status, "planned");
    assert.equal(mon[1]?.meal?.title, "Kurczak z ryżem");
    assert.equal(mon[1]?.totals?.kcal, 550);

    const tue = resolveWeekDayMeals(plan, "2026-01-13");
    assert.equal(tue[1]?.status, "empty");

    const wed = resolveWeekDayMeals(plan, "2026-01-14");
    assert.equal(wed[2]?.status, "planned");
    assert.equal(wed[2]?.meal?.title, "Łosoś pieczony");

    // Applying the seeded plan propagates aiRecognized onto planned entry drafts (M5)
    const diff = computeWeekPlanApplyDiff(plan, [], "2026-01-12");
    const jajecznicaDraft = diff.entriesToAdd.find((e) => e.name === "Jajecznica");
    const chlebDraft = diff.entriesToAdd.find((e) => e.name === "Chleb żytni");
    assert.equal(jajecznicaDraft?.aiRecognized, true);
    assert.equal(chlebDraft?.aiRecognized, undefined);
  });

  it("seedWeekPlanFromFrequentMeals ranks strictly by timesLogged descending within each time window", () => {
    const bundles: FrequentMealSeedBundle[] = [
      {
        id: "bf-low",
        title: "Kanapki",
        typicalHour: 8,
        timesLogged: 4,
        items: [makeItem({ name: "Chleb", kcal: 450 })],
      },
      {
        id: "bf-high",
        title: "Owsianka białkowa",
        typicalHour: 9,
        timesLogged: 19,
        savedMealId: "saved-bf-1",
        items: [makeItem({ name: "Płatki owsiane", kcal: 620 })],
      },
      {
        id: "ln-high",
        title: "Kurczak z ryżem",
        typicalHour: 13,
        timesLogged: 12,
        items: [makeItem({ name: "Kurczak", kcal: 680 })],
      },
      {
        id: "ln-mid",
        title: "Makaron",
        typicalHour: 14,
        timesLogged: 7,
        items: [makeItem({ name: "Makaron", kcal: 700 })],
      },
      {
        id: "dn-zero",
        title: "Zero logged",
        typicalHour: 19,
        timesLogged: 0,
        items: [makeItem({ name: "Zero", kcal: 500 })],
      },
      {
        id: "dn-winner",
        title: "Twaróg z warzywami",
        typicalHour: 18,
        timesLogged: 9,
        items: [makeItem({ name: "Twaróg", kcal: 480 })],
      },
    ];

    const plan = seedWeekPlanFromFrequentMeals(bundles, "2026-01-12", "2026-01-11T12:00:00.000Z");
    assert.equal(plan.isDraft, true);
    assert.equal(plan.slots[0]?.rules[0]?.meal.title, "Owsianka białkowa");
    assert.equal(plan.slots[0]?.rules[0]?.meal.sourceId, "saved-bf-1");
    assert.deepEqual(plan.slots[0]?.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);

    assert.equal(plan.slots[1]?.rules[0]?.meal.title, "Kurczak z ryżem");
    assert.deepEqual(plan.slots[1]?.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);

    assert.equal(plan.slots[2]?.rules[0]?.meal.title, "Twaróg z warzywami");
    assert.deepEqual(plan.slots[2]?.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);
  });
});

describe("plan slot ownership & computeWeekPlanApplyDiff", () => {
  it("detects slot ownership and eaten fulfillment via shared helpers (B3)", () => {
    const eatenBf = makeFoodEntry({
      id: "eaten-bf",
      date: "2026-01-06",
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "breakfast",
    });
    const plannedLunch = makeFoodEntry({
      id: "planned-ln",
      date: "2026-01-06",
      status: "planned",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
    });

    assert.equal(isEntryOwnedByPlanSlot(eatenBf, "2026-01-05", "breakfast"), true);
    assert.equal(isEntryOwnedByPlanSlot(eatenBf, "2026-01-05", "lunch"), false);
    assert.equal(isSlotFulfilledByEatenEntry([eatenBf, plannedLunch], "2026-01-05", "breakfast", "2026-01-06"), true);
    assert.equal(isSlotFulfilledByEatenEntry([eatenBf, plannedLunch], "2026-01-05", "lunch", "2026-01-06"), false);
    assert.equal(isSlotFulfilledByEatenEntry([eatenBf, plannedLunch], "2026-01-05", "breakfast", "2026-01-07"), false);
  });

  it("does not duplicate an eaten plan-owned breakfast when re-applying the plan (B3)", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-05T07:00:00.000Z");
    const bfMeal = makeMeal({
      id: "bf-1",
      title: "Owsianka",
      items: [makeItem({ foodId: "f-oats", name: "Oats", kcal: 500 })],
    });
    const lunchMeal = makeMeal({
      id: "ln-1",
      title: "Chicken Bowl",
      items: [makeItem({ foodId: "f-chicken", name: "Chicken", kcal: 650 })],
    });

    plan.slots[0]!.rules.push({ id: "r-bf", meal: bfMeal, days: [1] }); // Tue
    plan.slots[1]!.rules.push({ id: "r-ln", meal: lunchMeal, days: [1] }); // Tue

    const existingEntries: FoodEntry[] = [
      // Breakfast was already marked eaten by the user (planWeekKey + planSlotId preserved)
      makeFoodEntry({
        id: "tue-eaten-bf",
        date: "2026-01-06",
        hour: 8,
        status: "eaten",
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
        name: "Oats",
        kcal: 500,
      }),
    ];

    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06");
    // Only lunch is added; eaten breakfast is NOT duplicated and is counted in keepsLogged
    assert.equal(diff.adds, 1);
    assert.equal(diff.replaces, 0);
    assert.equal(diff.keepsLogged, 1);
    assert.deepEqual(diff.entriesToRemoveIds, []);
    assert.equal(diff.entriesToAdd.length, 1);
    assert.equal(diff.entriesToAdd[0]?.planSlotId, "lunch");
  });

  it("protects eaten entries and past days, allows 08:00 coffee without blocking breakfast, and matches strictly by slot", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-05T07:00:00.000Z");
    const bfMeal = makeMeal({
      id: "bf-1",
      title: "Protein Pancakes",
      items: [
        makeItem({ foodId: "f-pancake", name: "Pancakes", kcal: 450 }),
        makeItem({ foodId: "f-skyr", name: "Skyr", kcal: 200 }),
      ],
    });
    const lunchMeal = makeMeal({
      id: "ln-1",
      title: "Chicken Bowl",
      items: [makeItem({ foodId: "f-chicken", name: "Chicken", kcal: 650 })],
    });

    plan.slots[0]!.rules.push({ id: "r-bf", meal: bfMeal, days: [0, 1, 2] }); // Mon, Tue, Wed
    plan.slots[1]!.rules.push({ id: "r-ln", meal: lunchMeal, days: [0, 1, 2] });
    // Skip lunch on Wed 2026-01-07
    plan.slots[1]!.overrides["2026-01-07"] = { kind: "skip" };

    const existingEntries: FoodEntry[] = [
      // Past day (Mon 2026-01-05): eaten + old plan-owned -> MUST NOT be touched
      makeFoodEntry({
        id: "mon-eaten",
        date: "2026-01-05",
        hour: 8,
        status: "eaten",
      }),
      makeFoodEntry({
        id: "mon-old-plan",
        date: "2026-01-05",
        hour: 13,
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "lunch",
      }),
      // Today (Tue 2026-01-06): logged 08:00 coffee (status undefined -> eaten) MUST NOT block Breakfast
      makeFoodEntry({
        id: "tue-coffee",
        date: "2026-01-06",
        hour: 8,
        status: undefined,
        name: "Espresso",
      }),
      // Today (Tue 2026-01-06): existing plan-owned lunch (even at different hour 14) MUST be replaced by slotId
      makeFoodEntry({
        id: "tue-old-lunch",
        date: "2026-01-06",
        hour: 14,
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "lunch",
      }),
      // Today (Tue 2026-01-06): manual planned snack at 13:00 MUST be preserved by default
      makeFoodEntry({
        id: "tue-manual-planned",
        date: "2026-01-06",
        hour: 13,
        status: "planned",
        name: "Manual Yogurt",
      }),
      // Future (Wed 2026-01-07): previously applied plan-owned lunch -> now skipped, MUST be removed
      makeFoodEntry({
        id: "wed-skipped-lunch",
        date: "2026-01-07",
        hour: 13,
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "lunch",
      }),
    ];

    // Today is Tue 2026-01-06
    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06");

    // Mon skipped (past).
    // Tue: breakfast added (2 items, despite 08:00 coffee!), lunch replaced (1 item).
    // Wed: breakfast added (2 items), lunch skipped (old wed-skipped-lunch removed).
    assert.equal(diff.adds, 2); // Tue breakfast + Wed breakfast
    assert.equal(diff.replaces, 1); // Tue lunch
    assert.equal(diff.keepsLogged, 2); // mon-eaten + tue-coffee
    assert.equal(diff.keepsManualPlanned, 1); // tue-manual-planned

    assert.deepEqual(diff.entriesToRemoveIds, ["tue-old-lunch", "wed-skipped-lunch"]);
    assert.equal(diff.entriesToRemoveIds.includes("mon-old-plan"), false);
    assert.equal(diff.entriesToRemoveIds.includes("mon-eaten"), false);
    assert.equal(diff.entriesToRemoveIds.includes("tue-coffee"), false);
    assert.equal(diff.entriesToRemoveIds.includes("tue-manual-planned"), false);

    // 5 total items added: Tue bf (2) + Tue lunch (1) + Wed bf (2)
    assert.equal(diff.entriesToAdd.length, 5);
    assert.equal(
      diff.entriesToAdd.every((e) => e.date >= "2026-01-06"),
      true,
    );
    assert.equal(
      diff.entriesToAdd.every((e) => e.status === "planned" && e.planWeekKey === "2026-01-05"),
      true,
    );
    assert.equal(diff.entriesToAdd.filter((e) => e.date === "2026-01-06" && e.planSlotId === "breakfast").length, 2);
  });

  it("replaces manual planned entries at matching slot hour when replaceManualPlanned is true", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    plan.slots[1]!.rules.push({ id: "r-ln", meal: makeMeal({ id: "ln-1" }), days: [1] }); // Tue 13:00

    const existingEntries: FoodEntry[] = [
      makeFoodEntry({
        id: "tue-manual-13",
        date: "2026-01-06",
        hour: 13,
        status: "planned",
        name: "Manual Lunch",
      }),
      makeFoodEntry({
        id: "tue-manual-16",
        date: "2026-01-06",
        hour: 16,
        status: "planned",
        name: "Manual Snack",
      }),
    ];

    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06", { replaceManualPlanned: true });
    assert.equal(diff.replaces, 1);
    assert.equal(diff.adds, 0);
    assert.equal(diff.keepsManualPlanned, 1); // 16:00 snack preserved
    assert.deepEqual(diff.entriesToRemoveIds, ["tue-manual-13"]);
  });

  it("keeps remaining planned items of a partially eaten meal untouched on re-apply (Finding 1)", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-05T07:00:00.000Z");
    const bfMeal = makeMeal({
      id: "bf-partial",
      title: "Pancakes + Skyr",
      items: [
        makeItem({ foodId: "f-pancakes", name: "Pancakes", kcal: 450 }),
        makeItem({ foodId: "f-skyr", name: "Skyr", kcal: 200 }),
      ],
    });
    const lunchMeal = makeMeal({
      id: "ln-1",
      title: "Chicken Bowl",
      items: [makeItem({ foodId: "f-chicken", name: "Chicken", kcal: 650 })],
    });

    plan.slots[0]!.rules.push({ id: "r-bf", meal: bfMeal, days: [1] }); // Tue
    plan.slots[1]!.rules.push({ id: "r-ln", meal: lunchMeal, days: [1] }); // Tue

    const existingEntries: FoodEntry[] = [
      // B0 already eaten, B1 still planned for the same breakfast slot
      makeFoodEntry({
        id: "b0-eaten",
        date: "2026-01-06",
        hour: 8,
        status: "eaten",
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
        foodId: "f-pancakes",
        name: "Pancakes",
        kcal: 450,
      }),
      makeFoodEntry({
        id: "b1-planned",
        date: "2026-01-06",
        hour: 8,
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
        foodId: "f-skyr",
        name: "Skyr",
        kcal: 200,
      }),
    ];

    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06");
    // B0 stays eaten, B1 stays planned (NOT removed, NOT duplicated), only lunch is added
    assert.deepEqual(diff.entriesToRemoveIds, []);
    assert.equal(diff.adds, 1);
    assert.equal(diff.replaces, 0);
    assert.equal(diff.keepsLogged, 1);
    assert.equal(diff.entriesToAdd.length, 1);
    assert.equal(diff.entriesToAdd[0]?.planSlotId, "lunch");
  });

  it("replaces manual planned entries only on specified (date, hour) with replaceManualPlannedFor (Finding 4)", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    plan.slots[1]!.rules.push({ id: "r-ln", meal: makeMeal({ id: "ln-1" }), days: [1, 2] }); // Tue & Wed 13:00

    const existingEntries: FoodEntry[] = [
      makeFoodEntry({
        id: "tue-manual-13",
        date: "2026-01-06",
        hour: 13,
        status: "planned",
        name: "Tue Manual Lunch",
      }),
      makeFoodEntry({
        id: "tue-manual-16",
        date: "2026-01-06",
        hour: 16,
        status: "planned",
        name: "Tue Manual Snack",
      }),
      makeFoodEntry({
        id: "wed-manual-13",
        date: "2026-01-07",
        hour: 13,
        status: "planned",
        name: "Wed Manual Lunch",
      }),
    ];

    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06", {
      replaceManualPlannedFor: [{ date: "2026-01-06", hour: 13 }],
    });

    assert.deepEqual(diff.entriesToRemoveIds, ["tue-manual-13"]);
    assert.equal(diff.replaces, 1); // Tue lunch replaced manual planned
    assert.equal(diff.adds, 1); // Wed lunch added alongside preserved manual planned
    assert.equal(diff.keepsManualPlanned, 2); // tue-manual-16 + wed-manual-13 preserved
  });

  it("resolves optionalDays snack slot as skipped on unassigned days instead of empty (Finding 5)", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    plan.slots.push({
      id: "snack-16",
      label: "Snack",
      hour: 16,
      optionalDays: true,
      rules: [],
      overrides: {
        "2026-01-10": {
          kind: "replace",
          meal: makeMeal({ id: "snack-sat", title: "Protein Bar", items: [makeItem({ kcal: 220 })] }),
          handEdited: false,
        },
      },
    });

    assert.equal(WeekPlanSchema.safeParse(plan).success, true);

    const sat = resolveWeekDayMeals(plan, "2026-01-10");
    assert.equal(sat.find((s) => s.slotId === "snack-16")?.status, "planned");

    for (const dateKey of ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-11"]) {
      const resolved = resolveWeekDayMeals(plan, dateKey);
      assert.equal(resolved.find((s) => s.slotId === "snack-16")?.status, "skipped");
    }
  });

  it("replaces a 09:00 manual meal when breakfast@08:00 is applied with slotId-scoped hour (Finding 4a)", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    plan.slots[0]!.rules = [
      { id: "r-bf", meal: makeMeal({ id: "m-bf", title: "Oatmeal", items: [makeItem({ kcal: 600 })] }), days: [1] },
    ];
    const existingEntries: FoodEntry[] = [
      makeFoodEntry({
        id: "tue-manual-9",
        date: "2026-01-06",
        hour: 9,
        status: "planned",
        name: "Manual 09:00 Breakfast",
        kcal: 500,
      }),
    ];

    const diff = computeWeekPlanApplyDiff(plan, existingEntries, "2026-01-06", {
      replaceManualPlannedFor: [
        { date: "2026-01-06", hour: 8, slotId: "breakfast" },
        { date: "2026-01-06", hour: 9, slotId: "breakfast" },
      ],
    });

    assert.deepEqual(diff.entriesToRemoveIds, ["tue-manual-9"]);
    assert.equal(diff.replaces, 1);
    assert.equal(diff.adds, 0);
    assert.equal(diff.keepsManualPlanned, 0);
  });

  it("honors pendingManualReplacements stored on a draft plan for both diff preview and apply (Finding 4b)", () => {
    const draft = createEmptyWeekPlan("2026-01-05");
    draft.isDraft = true;
    draft.slots[0]!.rules = [
      { id: "r-bf", meal: makeMeal({ id: "m-bf", title: "Oatmeal", items: [makeItem({ kcal: 600 })] }), days: [1] },
    ];
    draft.pendingManualReplacements = [{ date: "2026-01-06", slotId: "breakfast", hours: [8, 9] }];

    assert.equal(WeekPlanSchema.safeParse(draft).success, true);

    const existingEntries: FoodEntry[] = [
      makeFoodEntry({
        id: "tue-manual-9",
        date: "2026-01-06",
        hour: 9,
        status: "planned",
        name: "Manual 09:00 Breakfast",
        kcal: 500,
      }),
    ];

    // No options passed (mirrors Draft preview & Add to Food Log in WeekPlanView)
    const diff = computeWeekPlanApplyDiff(draft, existingEntries, "2026-01-06");
    assert.deepEqual(diff.entriesToRemoveIds, ["tue-manual-9"]);
    assert.equal(diff.replaces, 1);
    assert.equal(diff.adds, 0);
    assert.equal(diff.keepsManualPlanned, 0);
  });
});

describe("DeletedWeekPlanEntrySchema, isDeletedPlanExpired & WeekPlanSchema title/preAdd", () => {
  it("accepts optional title on WeekPlanSchema and preAdd on all 3 override variants", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T12:00:00.000Z");
    plan.title = "Cutting week";
    plan.slots[0]!.overrides["2026-01-05"] = { kind: "skip", preAdd: true };
    plan.slots[1]!.overrides["2026-01-06"] = {
      kind: "replace",
      meal: makeMeal({ id: "m-rep" }),
      preAdd: true,
    };
    plan.slots[2]!.overrides["2026-01-07"] = {
      kind: "scale",
      sourceMealId: "m-1",
      scaleFactor: 1.1,
      scaledItems: [makeItem({ kcal: 330 })],
      preAdd: true,
    };

    const parsed = WeekPlanSchema.parse(plan);
    assert.equal(parsed.title, "Cutting week");
    assert.equal(parsed.slots[0]?.overrides["2026-01-05"]?.preAdd, true);
    assert.equal(parsed.slots[1]?.overrides["2026-01-06"]?.preAdd, true);
    assert.equal(parsed.slots[2]?.overrides["2026-01-07"]?.preAdd, true);

    // Rejects empty title or > 80 chars
    assert.equal(WeekPlanSchema.safeParse({ ...plan, title: "" }).success, false);
    assert.equal(WeekPlanSchema.safeParse({ ...plan, title: "a".repeat(81) }).success, false);
  });

  it("validates DeletedWeekPlanEntrySchema and checks 7-day TTL expiration", () => {
    assert.equal(DELETED_WEEK_PLAN_TTL_DAYS, 7);
    const entry = DeletedWeekPlanEntrySchema.parse({
      id: "del-1",
      plan: createEmptyWeekPlan("2026-01-05", "2026-01-04T10:00:00.000Z"),
      deletedAt: "2026-01-10T12:00:00.000Z",
      reason: "deleted",
    });

    assert.equal(isDeletedPlanExpired(entry, "2026-01-17T11:59:59.000Z"), false);
    assert.equal(isDeletedPlanExpired(entry, "2026-01-17T12:00:00.000Z"), true);
    assert.equal(isDeletedPlanExpired(entry, "2026-01-12T12:00:00.000Z", 2), true);
    assert.equal(isDeletedPlanExpired({ ...entry, deletedAt: "not-a-date" }, "2026-01-11T12:00:00.000Z"), true);
  });
});

describe("cloneWeekPlanForCleanReuse", () => {
  it("copies rules + preAdd overrides, drops post-add skips/scales, and surfaces post-add swaps in omittedSwaps", () => {
    const source = createEmptyWeekPlan("2026-01-05", "2026-01-04T10:00:00.000Z");
    source.title = "High-protein week";
    source.fittedTargetKcal = 2170;
    source.pendingManualReplacements = [{ date: "2026-01-06", slotId: "lunch", hours: [13] }];

    const bfMeal = makeMeal({ id: "bf-1", title: "Skyr & Oats" });
    const lunchMeal = makeMeal({ id: "ln-1", title: "Chicken Bowl" });
    const dinnerMeal = makeMeal({ id: "dn-1", title: "Salmon Salad" });
    const satBrunch = makeMeal({ id: "brunch-sat", title: "Hotel Brunch" });
    const thuSushi = makeMeal({ id: "sushi-thu", title: "Thu Sushi" });

    source.slots[0]!.rules.push({ id: "r-bf", meal: bfMeal, days: [0, 1, 2, 3, 4, 5, 6] });
    source.slots[1]!.rules.push({ id: "r-ln", meal: lunchMeal, days: [0, 1, 2, 3, 4, 5, 6] });
    source.slots[2]!.rules.push({ id: "r-dn", meal: dinnerMeal, days: [0, 1, 2, 3, 4, 5, 6] });

    // Pre-add overrides (should be copied & shifted to target week 2026-01-12):
    // - Sat 2026-01-10 (weekday 5) breakfast replace -> Sat 2026-01-17
    source.slots[0]!.overrides["2026-01-10"] = {
      kind: "replace",
      meal: satBrunch,
      preAdd: true,
    };
    // - Sun 2026-01-11 (weekday 6) lunch intentional skip -> Sun 2026-01-18
    source.slots[1]!.overrides["2026-01-11"] = {
      kind: "skip",
      preAdd: true,
    };
    // - Mon 2026-01-05 (weekday 0) valid preAdd scale -> Mon 2026-01-12
    source.slots[1]!.overrides["2026-01-05"] = {
      kind: "scale",
      sourceMealId: "ln-1",
      scaleFactor: 1.1,
      scaledItems: [makeItem({ kcal: 330 })],
      preAdd: true,
    };
    // - Tue 2026-01-06 (weekday 1) stale preAdd scale -> dropped
    source.slots[1]!.overrides["2026-01-06"] = {
      kind: "scale",
      sourceMealId: "stale-old-meal",
      scaleFactor: 1.1,
      scaledItems: [makeItem({ kcal: 330 })],
      preAdd: true,
    };

    // Post-add live edits (preAdd omitted / false):
    // - Fri 2026-01-09 (weekday 4) restaurant skip -> NEVER copied
    source.slots[2]!.overrides["2026-01-09"] = { kind: "skip" };
    // - Thu 2026-01-08 (weekday 3) one-off sushi swap -> omitted + returned in omittedSwaps
    source.slots[2]!.overrides["2026-01-08"] = {
      kind: "replace",
      meal: thuSushi,
      handEdited: true,
    };
    // - Wed 2026-01-07 (weekday 2) one-day scale -> dropped
    source.slots[2]!.overrides["2026-01-07"] = {
      kind: "scale",
      sourceMealId: "dn-1",
      scaleFactor: 1.25,
      scaledItems: [makeItem({ kcal: 375 })],
      handEdited: true,
    };

    const { plan, omittedSwaps } = cloneWeekPlanForCleanReuse(source, "2026-01-14", "2026-01-12T08:00:00.000Z");

    assert.equal(WeekPlanSchema.safeParse(plan).success, true);
    assert.equal(plan.weekKey, "2026-01-12");
    assert.equal(plan.title, "High-protein week");
    assert.equal(plan.isDraft, true);
    assert.equal(plan.createdAt, "2026-01-12T08:00:00.000Z");
    assert.equal(plan.updatedAt, "2026-01-12T08:00:00.000Z");
    assert.equal(plan.fittedTargetKcal, undefined);
    assert.equal(plan.pendingManualReplacements, undefined);

    // Pre-add Sat breakfast replace copied to 2026-01-17
    const copiedSatBf = plan.slots[0]?.overrides["2026-01-17"];
    assert.equal(copiedSatBf?.kind, "replace");
    assert.equal(copiedSatBf?.preAdd, true);
    if (copiedSatBf?.kind === "replace") {
      assert.equal(copiedSatBf.meal.title, "Hotel Brunch");
    }

    // Pre-add Sun lunch skip copied to 2026-01-18, valid Mon scale copied, stale Tue scale dropped
    assert.deepEqual(plan.slots[1]?.overrides["2026-01-18"], { kind: "skip", preAdd: true });
    assert.equal(plan.slots[1]?.overrides["2026-01-12"]?.kind, "scale");
    assert.equal(plan.slots[1]?.overrides["2026-01-13"], undefined);

    // Post-add Fri skip, Wed scale, and Thu swap all omitted from dinner overrides
    assert.deepEqual(plan.slots[2]?.overrides, {});

    // Omitted post-add swap returned for 1-tap restore pill
    assert.equal(omittedSwaps.length, 1);
    assert.deepEqual(omittedSwaps[0], {
      slotId: "dinner",
      slotLabel: "Dinner",
      targetDate: "2026-01-15",
      weekday: 3,
      meal: thuSushi,
    });
  });

  it("H1: repeating an uncommitted 'What I ate last week' draft copies all 21 meals with 0 pills, and skipping Wed lunch post-commit still includes Wed lunch on reuse", () => {
    const sourceWeekDates = getWeekDateKeys("2026-01-05");
    const loggedEntries: FoodEntry[] = [];
    for (const date of sourceWeekDates) {
      loggedEntries.push(
        makeFoodEntry({ id: `bf-${date}`, date, hour: 8, name: `Bf ${date}`, kcal: 500 }),
        makeFoodEntry({ id: `ln-${date}`, date, hour: 13, name: `Ln ${date}`, kcal: 700 }),
        makeFoodEntry({ id: `dn-${date}`, date, hour: 18, name: `Dn ${date}`, kcal: 600 }),
      );
    }

    // Seed an uncommitted draft for 2026-01-12 (21 per-day replace overrides, no rules)
    const draft = seedWeekPlanFromLoggedWeek(loggedEntries, "2026-01-05", "2026-01-12", "2026-01-11T10:00:00.000Z");
    assert.equal(draft.isDraft, true);

    // 1. Reusing the uncommitted draft for 2026-01-19 copies all 21 meals and emits 0 pills
    const reusedFromDraft = cloneWeekPlanForCleanReuse(draft, "2026-01-19", "2026-01-18T10:00:00.000Z");
    assert.equal(reusedFromDraft.omittedSwaps.length, 0);
    const draftReuseMealCount = getWeekDateKeys("2026-01-19").reduce(
      (sum, d) => sum + resolveWeekDayMeals(reusedFromDraft.plan, d).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(draftReuseMealCount, 21);

    // 2. Commit the draft (stamping preAdd: true and saving committedSlots), then skip Wed lunch post-commit
    const committedSlots = draft.slots.map((slot) => ({
      ...slot,
      rules: slot.rules.map((r) => ({ ...r, days: [...r.days] })),
      overrides: Object.fromEntries(Object.entries(slot.overrides).map(([k, v]) => [k, { ...v, preAdd: true }])),
    }));
    const livePlan = WeekPlanSchema.parse({
      weekKey: draft.weekKey,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      slots: committedSlots.map((slot) =>
        slot.id === "lunch"
          ? {
              ...slot,
              overrides: {
                ...slot.overrides,
                // Post-add skip on Wed 2026-01-14
                "2026-01-14": { kind: "skip" as const },
              },
            }
          : slot,
      ),
      committedSlots,
    });

    // Reusing the committed plan for 2026-01-19 MUST still include Wed lunch (2026-01-21)
    const reusedFromLive = cloneWeekPlanForCleanReuse(livePlan, "2026-01-19", "2026-01-18T12:00:00.000Z");
    assert.equal(reusedFromLive.plan.committedSlots, undefined);
    assert.equal(reusedFromLive.omittedSwaps.length, 0);
    const wedMeals = resolveWeekDayMeals(reusedFromLive.plan, "2026-01-21");
    const wedLunch = wedMeals.find((m) => m.slotId === "lunch");
    assert.equal(wedLunch?.status, "planned");
    assert.equal(wedLunch?.meal?.title, "Ln 2026-01-07");

    const liveReuseMealCount = getWeekDateKeys("2026-01-19").reduce(
      (sum, d) => sum + resolveWeekDayMeals(reusedFromLive.plan, d).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(liveReuseMealCount, 21);

    // 3. Item 2: After Remove from Food Log / Restore (isDraft: true WITH committedSlots),
    // cloneWeekPlanForCleanReuse still uses committedSlots and drops the post-add Wed skip!
    const demotedDraft = {
      ...livePlan,
      isDraft: true,
    };
    const reusedFromDemoted = cloneWeekPlanForCleanReuse(demotedDraft, "2026-01-19", "2026-01-18T13:00:00.000Z");
    assert.equal(reusedFromDemoted.omittedSwaps.length, 0);
    const demotedWedLunch = resolveWeekDayMeals(reusedFromDemoted.plan, "2026-01-21").find((m) => m.slotId === "lunch");
    assert.equal(demotedWedLunch?.status, "planned");
    assert.equal(demotedWedLunch?.meal?.title, "Ln 2026-01-07");

    // 4. Swapping one day on a demoted draft (even stamped preAdd: true) surfaces as a "Left out..." pill on reuse
    const swappedDemotedDraft = {
      ...demotedDraft,
      slots: demotedDraft.slots.map((slot) =>
        slot.id === "dinner"
          ? {
              ...slot,
              overrides: {
                ...slot.overrides,
                "2026-01-15": {
                  kind: "replace" as const,
                  preAdd: true,
                  meal: makeMeal({ id: "thu-ramen", title: "Thu Ramen" }),
                },
              },
            }
          : slot,
      ),
    };
    const reusedFromSwappedDemoted = cloneWeekPlanForCleanReuse(
      swappedDemotedDraft,
      "2026-01-19",
      "2026-01-18T14:00:00.000Z",
    );
    assert.equal(reusedFromSwappedDemoted.omittedSwaps.length, 1);
    assert.equal(reusedFromSwappedDemoted.omittedSwaps[0]?.meal.id, "thu-ramen");
  });
});

describe("formatWeekPlanDisplayTitle & computeWeekPlanAverageKcal", () => {
  it("uses explicit title when set, derives top 2 unique meal titles otherwise, and falls back cleanly", () => {
    const empty = createEmptyWeekPlan("2026-01-05");
    assert.equal(formatWeekPlanDisplayTitle(empty), "Weekly meal plan");

    const withRules = createEmptyWeekPlan("2026-01-05");
    withRules.slots[0]!.rules.push({
      id: "r1",
      meal: makeMeal({ id: "m1", title: "Skyr & Oats" }),
      days: [0, 1, 2, 3, 4],
    });
    withRules.slots[1]!.rules.push({
      id: "r2",
      meal: makeMeal({ id: "m2", title: "skyr & oats" }), // duplicate case-insensitive
      days: [0, 1, 2, 3, 4],
    });
    withRules.slots[2]!.rules.push({
      id: "r3",
      meal: makeMeal({ id: "m3", title: "Chicken Bowl" }),
      days: [0, 1, 2, 3, 4],
    });
    assert.equal(formatWeekPlanDisplayTitle(withRules), "Skyr & Oats · Chicken Bowl");

    withRules.title = "  My Custom Week  ";
    assert.equal(formatWeekPlanDisplayTitle(withRules), "My Custom Week");
  });

  it("computes rounded average kcal across only days that have at least one planned meal", () => {
    const plan = createEmptyWeekPlan("2026-01-05");
    assert.equal(computeWeekPlanAverageKcal(plan), 0);

    // Mon: 500 kcal, Tue: 700 kcal, Wed..Sun: empty -> avg = 600
    plan.slots[0]!.rules.push({
      id: "r-bf",
      meal: makeMeal({ id: "m-bf", items: [makeItem({ kcal: 500 })] }),
      days: [0, 1],
    });
    plan.slots[1]!.overrides["2026-01-06"] = {
      kind: "replace",
      meal: makeMeal({ id: "m-ln", items: [makeItem({ kcal: 200 })] }),
    };

    assert.equal(computeWeekPlanAverageKcal(plan), 600);
  });
});

describe("getDefaultStarterWeekKey & buildCompleteStarterWeekPlan", () => {
  it("picks current week Mon-Thu and next week Fri-Sun", () => {
    assert.equal(getDefaultStarterWeekKey("2026-01-05"), "2026-01-05"); // Mon
    assert.equal(getDefaultStarterWeekKey("2026-01-07"), "2026-01-05"); // Wed
    assert.equal(getDefaultStarterWeekKey("2026-01-08"), "2026-01-05"); // Thu
    assert.equal(getDefaultStarterWeekKey("2026-01-09"), "2026-01-12"); // Fri -> next Mon
    assert.equal(getDefaultStarterWeekKey("2026-01-10"), "2026-01-12"); // Sat -> next Mon
    assert.equal(getDefaultStarterWeekKey("2026-01-11"), "2026-01-12"); // Sun -> next Mon
  });

  it("omits past days and past mealtimes on current week (Wed 10:00 -> 14 planned meals)", () => {
    const today = "2026-01-07"; // Wed
    const weekKey = getDefaultStarterWeekKey(today);
    assert.equal(weekKey, "2026-01-05");

    const plan = buildCompleteStarterWeekPlan({
      weekKey,
      todayDateKey: today,
      currentHour: 10,
      targetKcal: 2170,
      nowIso: "2026-01-07T10:00:00.000Z",
    });

    assert.equal(WeekPlanSchema.safeParse(plan).success, true);
    assert.equal(plan.isDraft, true);
    assert.equal(plan.title, "Starter week");

    // Mon & Tue have 0 planned meals
    for (const pastDate of ["2026-01-05", "2026-01-06"] as const) {
      const resolved = resolveWeekDayMeals(plan, pastDate);
      assert.equal(resolved.filter((s) => s.status === "planned").length, 0);
    }

    // Wed 08:00 breakfast is skipped with preAdd: false (starter past-hour skip); lunch & dinner planned
    const wed = resolveWeekDayMeals(plan, today);
    assert.equal(wed[0]?.status, "skipped");
    assert.equal(plan.slots[0]?.overrides[today]?.preAdd, false);
    assert.equal(wed[1]?.status, "planned");
    assert.equal(wed[2]?.status, "planned");

    // Total planned meals across week: Wed(2) + Thu-Sun(4*3=12) = 14
    const totalPlanned = getWeekDateKeys(weekKey).reduce(
      (sum, date) => sum + resolveWeekDayMeals(plan, date).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(totalPlanned, 14);

    // Apply diff matches exact 14 meals
    const diff = computeWeekPlanApplyDiff(plan, [], today);
    assert.equal(diff.adds, 14);
  });

  it("H2: starter week created on Thu 14:00 has 10 meals this week and produces all 21 meals when reused next week", () => {
    const today = "2026-01-08"; // Thu
    const weekKey = getDefaultStarterWeekKey(today);
    assert.equal(weekKey, "2026-01-05");

    const starter = buildCompleteStarterWeekPlan({
      weekKey,
      todayDateKey: today,
      currentHour: 14,
      targetKcal: 2170,
      nowIso: "2026-01-08T14:00:00.000Z",
    });

    // All 3 slot rules keep all 7 weekdays
    for (const slot of starter.slots) {
      assert.deepEqual(slot.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);
    }

    // Current week preview & apply diff have exact 10 planned meals (Thu dinner + Fri-Sun)
    const thisWeekPlanned = getWeekDateKeys(weekKey).reduce(
      (sum, date) => sum + resolveWeekDayMeals(starter, date).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(thisWeekPlanned, 10);
    assert.equal(computeWeekPlanApplyDiff(starter, [], today).adds, 10);

    // Reusing as draft for next week drops preAdd: false skips and yields all 21 meals
    const reusedFromDraft = cloneWeekPlanForCleanReuse(starter, "2026-01-12", "2026-01-11T10:00:00.000Z");
    const nextWeekFromDraft = getWeekDateKeys("2026-01-12").reduce(
      (sum, date) => sum + resolveWeekDayMeals(reusedFromDraft.plan, date).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(nextWeekFromDraft, 21);

    // Reusing after commit (with committedSlots preserving preAdd: false) also yields all 21 meals
    const committedStarter = WeekPlanSchema.parse({
      weekKey: starter.weekKey,
      title: starter.title,
      createdAt: starter.createdAt,
      updatedAt: starter.updatedAt,
      slots: starter.slots,
      committedSlots: starter.slots,
    });
    const reusedFromLive = cloneWeekPlanForCleanReuse(committedStarter, "2026-01-12", "2026-01-11T10:00:00.000Z");
    const nextWeekFromLive = getWeekDateKeys("2026-01-12").reduce(
      (sum, date) => sum + resolveWeekDayMeals(reusedFromLive.plan, date).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(nextWeekFromLive, 21);
  });

  it("plans all 21 meals for next week (Fri-Sun default)", () => {
    const today = "2026-01-09"; // Fri
    const weekKey = getDefaultStarterWeekKey(today);
    assert.equal(weekKey, "2026-01-12");

    const plan = buildCompleteStarterWeekPlan({
      weekKey,
      todayDateKey: today,
      currentHour: 15,
      targetKcal: 2170,
      nowIso: "2026-01-09T15:00:00.000Z",
    });

    assert.equal(WeekPlanSchema.safeParse(plan).success, true);
    const totalPlanned = getWeekDateKeys(weekKey).reduce(
      (sum, date) => sum + resolveWeekDayMeals(plan, date).filter((s) => s.status === "planned").length,
      0,
    );
    assert.equal(totalPlanned, 21);
  });

  it("sizes all 3 calorie tiers (1600, 2170, 2800) within 5% of targetKcal", () => {
    for (const targetKcal of [1600, 2170, 2800]) {
      const plan = buildCompleteStarterWeekPlan({
        weekKey: "2026-01-12",
        todayDateKey: "2026-01-09",
        targetKcal,
        nowIso: "2026-01-09T12:00:00.000Z",
      });
      assert.equal(WeekPlanSchema.safeParse(plan).success, true);
      const avgKcal = computeWeekPlanAverageKcal(plan);
      const pctDiff = Math.abs(avgKcal - targetKcal) / targetKcal;
      assert.ok(
        pctDiff <= 0.05,
        `Expected starter week for ${targetKcal} kcal to land within 5%, got ${avgKcal} kcal (${(pctDiff * 100).toFixed(1)}%)`,
      );
    }
  });
});

describe("computeWeekPlanRemovalEntries", () => {
  it("partitions uneaten planned entries (including missed past planned) vs eaten entries for the target week", () => {
    const entries: FoodEntry[] = [
      // Missed past planned entry from this week -> MUST be removed
      makeFoodEntry({
        id: "mon-missed-plan",
        date: "2026-01-05",
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "lunch",
      }),
      // Upcoming planned entry from this week -> MUST be removed
      makeFoodEntry({
        id: "thu-future-plan",
        date: "2026-01-08",
        status: "planned",
        planWeekKey: "2026-01-05",
        planSlotId: "dinner",
      }),
      // Eaten plan entry from this week -> MUST stay (counted)
      makeFoodEntry({
        id: "mon-eaten-plan",
        date: "2026-01-05",
        status: "eaten",
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
      }),
      // Legacy eaten entry (status undefined) owned by plan -> MUST stay (counted)
      makeFoodEntry({
        id: "tue-eaten-plan",
        date: "2026-01-06",
        status: undefined,
        planWeekKey: "2026-01-05",
        planSlotId: "breakfast",
      }),
      // Manual planned entry in same week -> ignored
      makeFoodEntry({
        id: "wed-manual-plan",
        date: "2026-01-07",
        status: "planned",
      }),
      // Planned entry from another week -> ignored
      makeFoodEntry({
        id: "next-week-plan",
        date: "2026-01-12",
        status: "planned",
        planWeekKey: "2026-01-12",
        planSlotId: "breakfast",
      }),
    ];

    const result = computeWeekPlanRemovalEntries(entries, "2026-01-07"); // Wed normalizes to 2026-01-05
    assert.deepEqual(result.uneatenPlanEntryIds, ["mon-missed-plan", "thu-future-plan"]);
    assert.equal(result.uneatenMealCount, 2);
    assert.equal(result.eatenPlanEntryCount, 2);
    assert.equal(result.eatenMealCount, 2);
  });

  it("M9: counts distinct meals (21) instead of individual ingredients (91) for a full multi-ingredient starter week", () => {
    const starter = buildCompleteStarterWeekPlan({
      weekKey: "2026-01-12",
      todayDateKey: "2026-01-09",
      targetKcal: 2170,
      nowIso: "2026-01-09T12:00:00.000Z",
    });
    const diff = computeWeekPlanApplyDiff(starter, [], "2026-01-12");
    assert.equal(diff.adds, 21);
    assert.equal(diff.entriesToAdd.length, 91); // 7 days * (4 + 4 + 5) ingredients

    const entries: FoodEntry[] = diff.entriesToAdd.map((draft, idx) => ({
      ...draft,
      id: `starter-entry-${idx}`,
      loggedAt: "2026-01-09T12:00:00.000Z",
    }));

    const result = computeWeekPlanRemovalEntries(entries, "2026-01-12");
    assert.equal(result.uneatenPlanEntryIds.length, 91);
    assert.equal(result.uneatenMealCount, 21);
    assert.equal(result.eatenPlanEntryCount, 0);
    assert.equal(result.eatenMealCount, 0);
  });
});
