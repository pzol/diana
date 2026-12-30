import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FoodEntrySchema } from "./schemas";
import type { FoodEntry } from "./schemas";
import {
  WeekPlanRepeatRuleSchema,
  WeekPlanSchema,
  WeekPlanSlotSchema,
  computeWeekPlanApplyDiff,
  createEmptyWeekPlan,
  getWeekDateKeys,
  getWeekStartDateKey,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  pruneStaleScaleOverrides,
  resolveWeekDayMeals,
  seedWeekPlanFromFrequentMeals,
  seedWeekPlanFromLoggedWeek,
  seedWeekPlanFromPreviousPlan,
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
  it("seedWeekPlanFromPreviousPlan copies rules and shifts overrides by weekday offset as draft", () => {
    const prev = createEmptyWeekPlan("2026-01-05", "2026-01-04T00:00:00.000Z");
    prev.slots[0]!.rules.push({ id: "r-bf", meal: makeMeal({ id: "bf" }), days: [0, 1, 2, 3, 4, 5, 6] });
    // Thu 2026-01-08 -> should shift to Thu 2026-01-15
    prev.slots[2]!.overrides["2026-01-08"] = {
      kind: "replace",
      meal: makeMeal({ id: "thu-dinner", title: "Stir-fry" }),
      handEdited: true,
    };
    // Out-of-week stale key should be ignored
    prev.slots[2]!.overrides["2025-12-25"] = { kind: "skip" };

    const seeded = seedWeekPlanFromPreviousPlan(prev, "2026-01-12", "2026-01-11T10:00:00.000Z");
    assert.equal(seeded.weekKey, "2026-01-12");
    assert.equal(seeded.isDraft, true);
    assert.deepEqual(seeded.slots[0]?.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);
    const shifted = seeded.slots[2]?.overrides["2026-01-15"];
    assert.equal(shifted?.kind, "replace");
    if (shifted?.kind === "replace") {
      assert.equal(shifted.meal.title, "Stir-fry");
    }
    assert.equal(seeded.slots[2]?.overrides["2026-01-08"], undefined);
    assert.deepEqual(Object.keys(seeded.slots[2]?.overrides ?? {}), ["2026-01-15"]);
  });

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
