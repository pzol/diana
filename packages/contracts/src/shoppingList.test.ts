import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry } from "./schemas";
import {
  IsoDateTimeSchema,
  SHOPPING_AISLE_LABELS,
  SHOPPING_AISLE_ORDER,
  ShoppingAcquiredRecordSchema,
  ShoppingAddedMealSchema,
  ShoppingAisleSchema,
  ShoppingDismissedRecordSchema,
  ShoppingListRecordSchema,
  ShoppingListStateSchema,
  ShoppingListViewModeSchema,
  ShoppingManualItemSchema,
  ShoppingTripRecordSchema,
  buildShoppingItemKey,
  buildShoppingMealGroups,
  buildWeeklyShoppingList,
  captureShoppingStartSnapshot,
  clampTimestampToNow,
  formatGramsWithUnit,
  formatShoppingListShareText,
  getDefaultShoppingRange,
  inferShoppingAisle,
  isCookedFoodLabel,
  makeShoppingRangeKey,
} from "./shoppingList";
import type { ShoppingListRecord, ShoppingListViewItem } from "./shoppingList";
import { createEmptyWeekPlan } from "./weekPlan";
import type { WeekPlan, WeekPlanMealItemSnapshot, WeekPlanMealSnapshot } from "./weekPlan";

function makeItem(overrides: Partial<WeekPlanMealItemSnapshot> = {}): WeekPlanMealItemSnapshot {
  return {
    foodId: "food-chicken",
    name: "Pierś z kurczaka bez skóry",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 180,
    totalGrams: 180,
    kcal: 200,
    protein: 40,
    fat: 2,
    carbs: 0,
    ...overrides,
  };
}

function makeMeal(overrides: Partial<WeekPlanMealSnapshot> = {}): WeekPlanMealSnapshot {
  const items = overrides.items ?? [makeItem()];
  const baseKcal = overrides.baseKcal ?? items.reduce((sum, i) => sum + i.kcal, 0);
  const baseProtein = overrides.baseProtein ?? items.reduce((sum, i) => sum + i.protein, 0);
  const baseFat = overrides.baseFat ?? items.reduce((sum, i) => sum + i.fat, 0);
  const baseCarbs = overrides.baseCarbs ?? items.reduce((sum, i) => sum + i.carbs, 0);
  return {
    id: "meal-1",
    title: "Kurczak z ryżem",
    sourceKind: "saved-meal",
    items,
    baseKcal,
    baseProtein,
    baseFat,
    baseCarbs,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "entry-1",
    date: "2026-01-05",
    hour: 13,
    status: "planned",
    foodId: "food-chicken",
    name: "Pierś z kurczaka bez skóry",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 180,
    totalGrams: 180,
    kcal: 200,
    protein: 40,
    fat: 2,
    carbs: 0,
    loggedAt: "2026-01-05T13:00:00.000Z",
    ...overrides,
  };
}

function makeRecord(overrides: Partial<ShoppingListRecord> = {}): ShoppingListRecord {
  return {
    weekKey: "2026-01-05",
    acquiredByKey: {},
    roundUpRecipeIds: [],
    manualItems: [],
    updatedAt: "2026-01-05T08:00:00.000Z",
    ...overrides,
  };
}

function findItem(view: ReturnType<typeof buildWeeklyShoppingList>, key: string): ShoppingListViewItem | undefined {
  for (const group of view.aisleGroups) {
    const found = group.items.find((item) => item.key === key);
    if (found) return found;
  }
  return undefined;
}

describe("shoppingList schemas", () => {
  it("validates aisle constants, records, manual items, and state", () => {
    assert.equal(SHOPPING_AISLE_ORDER.length, 8);
    for (const aisle of SHOPPING_AISLE_ORDER) {
      assert.equal(ShoppingAisleSchema.parse(aisle), aisle);
      assert.ok(SHOPPING_AISLE_LABELS[aisle].length > 0);
    }

    const acquired = ShoppingAcquiredRecordSchema.parse({
      grams: 900,
      name: "Pierś z kurczaka",
      aisle: "meat-fish",
      updatedAt: "2026-01-05T09:00:00.000Z",
    });
    assert.equal(acquired.grams, 900);

    const manual = ShoppingManualItemSchema.parse({
      id: "m-1",
      name: "Paper towels",
      quantityLabel: "2 rolls",
      aisle: "other",
      checked: false,
      createdAt: "2026-01-05T09:00:00.000Z",
    });
    assert.equal(manual.name, "Paper towels");

    const record = ShoppingListRecordSchema.parse({
      weekKey: "2026-01-05",
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      listStartedAt: "2026-01-05T08:30:00.000Z",
      acquiredByKey: { "food-chicken:raw": acquired },
      roundUpRecipeIds: ["recipe-pasta"],
      manualItems: [manual],
      updatedAt: "2026-01-05T09:00:00.000Z",
    });
    assert.equal(record.weekKey, "2026-01-05");

    const state = ShoppingListStateSchema.parse({
      listsByWeek: { "2026-01-05": record },
      aisleOverrides: { "food-tofu": "meat-fish" },
    });
    assert.equal(state.aisleOverrides["food-tofu"], "meat-fish");
  });
});

describe("getDefaultShoppingRange", () => {
  it("returns Mon-Sun with isFutureWeek=true for a future week", () => {
    // Today is Sunday 2026-01-04; viewing next week starting Monday 2026-01-05
    const range = getDefaultShoppingRange("2026-01-05", "2026-01-04");
    assert.deepEqual(range, {
      start: "2026-01-05",
      end: "2026-01-11",
      isFutureWeek: true,
    });
  });

  it("returns Today-Sun with isFutureWeek=false for the current week", () => {
    // Today is Wednesday 2026-01-07
    const midWeek = getDefaultShoppingRange("2026-01-05", "2026-01-07");
    assert.deepEqual(midWeek, {
      start: "2026-01-07",
      end: "2026-01-11",
      isFutureWeek: false,
    });

    // Today is Sunday 2026-01-11
    const sunday = getDefaultShoppingRange("2026-01-05", "2026-01-11");
    assert.deepEqual(sunday, {
      start: "2026-01-11",
      end: "2026-01-11",
      isFutureWeek: false,
    });
  });

  it("returns full Mon-Sun with isFutureWeek=false for a past week", () => {
    const past = getDefaultShoppingRange("2026-01-05", "2026-01-15");
    assert.deepEqual(past, {
      start: "2026-01-05",
      end: "2026-01-11",
      isFutureWeek: false,
    });
  });
});

describe("post-shopping eaten rule (R2)", () => {
  function buildFiveDayChickenPlan(): WeekPlan {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chicken",
      meal: makeMeal({
        id: "meal-chicken",
        items: [makeItem({ foodId: "food-chicken", totalGrams: 180, amount: 180 })],
      }),
      days: [0, 1, 2, 3, 4], // Mon..Fri = 5 * 180g = 900g
    });
    return plan;
  }

  it("excludes meals eaten BEFORE listStartedAt from required totals", () => {
    const plan = buildFiveDayChickenPlan();
    const eatenMondayBeforeStart = makeEntry({
      id: "eaten-mon",
      date: "2026-01-05",
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
      loggedAt: "2026-01-05T12:30:00.000Z",
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [eatenMondayBeforeStart],
      todayDateKey: "2026-01-05",
      record: makeRecord({ listStartedAt: "2026-01-05T15:00:00.000Z" }),
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.requiredGrams, 720); // 4 remaining days * 180g
    assert.equal(chicken.mealCount, 4);
  });

  it("keeps meals eaten AFTER listStartedAt counted so 0 false spare is reported", () => {
    const plan = buildFiveDayChickenPlan();
    const eatenMondayAfterStart = makeEntry({
      id: "eaten-mon",
      date: "2026-01-05",
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
      loggedAt: "2026-01-05T13:15:00.000Z",
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [eatenMondayAfterStart],
      todayDateKey: "2026-01-05",
      record: makeRecord({
        listStartedAt: "2026-01-05T09:00:00.000Z",
        acquiredByKey: {
          "food-chicken:raw": {
            grams: 900,
            name: "Pierś z kurczaka bez skóry",
            aisle: "meat-fish",
            updatedAt: "2026-01-05T09:10:00.000Z",
          },
        },
      }),
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.requiredGrams, 900);
    assert.equal(chicken.status, "acquired");
    assert.equal(chicken.spareGrams, undefined);
  });

  it("excludes already-eaten meals when listStartedAt is unset", () => {
    const plan = buildFiveDayChickenPlan();
    const eatenMonday = makeEntry({
      id: "eaten-mon",
      date: "2026-01-05",
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
      loggedAt: "2026-01-05T13:15:00.000Z",
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [eatenMonday],
      todayDateKey: "2026-01-05",
      record: makeRecord({ listStartedAt: undefined }),
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.requiredGrams, 720);
  });
});

describe("quantityAcquired delta state machine", () => {
  it("handles need-more (+200 g), spare (160 g), no-longer-needed, and manual items", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-1",
      meal: makeMeal({
        id: "meal-1",
        items: [
          makeItem({ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", totalGrams: 550, amount: 550 }),
          makeItem({ foodId: "food-skyr", name: "Skyr naturalny", totalGrams: 370, amount: 370 }),
        ],
      }),
      days: [0, 1], // Chicken = 1,100g, Skyr = 740g
    });

    const record = makeRecord({
      listStartedAt: "2026-01-05T08:00:00.000Z",
      acquiredByKey: {
        "food-chicken:raw": {
          grams: 900,
          name: "Pierś z kurczaka bez skóry",
          aisle: "meat-fish",
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
        "food-skyr:raw": {
          grams: 900,
          name: "Skyr naturalny",
          aisle: "dairy-eggs",
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
        "food-salmon:raw": {
          grams: 200,
          name: "Łosoś atlantycki wędzony",
          aisle: "meat-fish",
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
      },
      manualItems: [
        {
          id: "manual-1",
          name: "Paper towels",
          quantityLabel: "1 pack",
          aisle: "other",
          checked: false,
          createdAt: "2026-01-05T08:15:00.000Z",
        },
      ],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record,
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.status, "need-more");
    assert.equal(chicken.deltaGrams, 200);
    assert.equal(chicken.statusNote, "Bought 900 g · Need +200 g more");

    const skyr = findItem(view, "food-skyr:raw");
    assert.ok(skyr);
    assert.equal(skyr.status, "acquired");
    assert.equal(skyr.spareGrams, 160);
    assert.equal(skyr.statusNote, "160 g spare");

    assert.equal(view.noLongerNeeded.length, 1);
    assert.equal(view.noLongerNeeded[0]?.key, "food-salmon:raw");
    assert.equal(view.noLongerNeeded[0]?.name, "Łosoś atlantycki wędzony");
    assert.equal(view.noLongerNeeded[0]?.status, "no-longer-needed");
    assert.equal(view.noLongerNeeded[0]?.requiredGrams, 0);
    assert.equal(view.noLongerNeeded[0]?.acquiredGrams, 200);

    const otherGroup = view.aisleGroups.find((g) => g.aisle === "other");
    assert.ok(otherGroup);
    assert.equal(otherGroup.manualItems.length, 1);
    assert.equal(otherGroup.manualItems[0]?.name, "Paper towels");

    assert.equal(view.summary.totalItems, 3); // chicken + skyr + paper towels
    assert.equal(view.summary.acquiredCount, 1); // skyr
    assert.equal(view.summary.needMoreCount, 1); // chicken
    assert.equal(view.summary.toBuyCount, 2); // chicken + paper towels
    assert.equal(view.summary.noLongerNeededCount, 1); // salmon
    assert.equal(view.summary.progressPct, 33);
  });
});

describe("deduplication, units, and raw vs cooked separation", () => {
  it("formats countable pieces with known weight as '4 pcs (~220 g)'", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-eggs",
      meal: makeMeal({
        id: "meal-eggs",
        items: [
          makeItem({
            foodId: "food-eggs",
            name: "Jaja kurze (L)",
            servingId: "szt",
            servingLabel: "szt",
            servingGrams: 55,
            amount: 2,
            totalGrams: 110,
            countable: true,
          }),
        ],
      }),
      days: [0, 1], // 2 days * 2 eggs = 4 pcs (~220 g)
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
    });

    const eggs = findItem(view, "food-eggs:raw");
    assert.ok(eggs);
    assert.equal(eggs.countablePieces, 4);
    assert.equal(eggs.hasMixedUnknownUnits, false);
    assert.equal(eggs.requiredLabel, "4 pcs (~220 g)");
  });

  it("formats mixed countable and gram entries as '2 pcs + 100 g' without guessing", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-apple-pcs",
      meal: makeMeal({
        id: "meal-apple-pcs",
        items: [
          makeItem({
            foodId: "food-apple",
            name: "Jabłko",
            servingId: "pcs",
            servingLabel: "pcs",
            servingGrams: 1,
            amount: 2,
            totalGrams: 2,
            countable: true,
          }),
        ],
      }),
      days: [0],
    });

    const manualAppleGrams = makeEntry({
      id: "manual-apple",
      date: "2026-01-06",
      status: "planned",
      foodId: "food-apple",
      name: "Jabłko",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [manualAppleGrams],
      todayDateKey: "2026-01-04",
    });

    const apple = findItem(view, "food-apple:raw");
    assert.ok(apple);
    assert.equal(apple.hasMixedUnknownUnits, true);
    assert.equal(apple.countablePieces, 2);
    assert.equal(apple.requiredLabel, "2 pcs + 100 g");
  });

  it("never merges cooked-weight rice with dry/raw rice and labels cooked explicitly", () => {
    assert.equal(isCookedFoodLabel("Ryż biały gotowany"), true);
    assert.equal(isCookedFoodLabel("Boiled potatoes"), true);
    assert.equal(isCookedFoodLabel("Ryż biały suchy"), false);
    assert.equal(isCookedFoodLabel("Uncooked rice"), false);

    assert.notEqual(
      buildShoppingItemKey({ foodId: "food-rice", name: "Ryż biały" }),
      buildShoppingItemKey({ foodId: "food-rice", name: "Ryż biały gotowany" }),
    );

    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-rice",
      meal: makeMeal({
        id: "meal-rice",
        items: [
          makeItem({ foodId: "food-rice", name: "Ryż biały", totalGrams: 100, amount: 100 }),
          makeItem({ foodId: "food-rice", name: "Ryż biały gotowany", totalGrams: 275, amount: 275 }),
        ],
      }),
      days: [0, 1], // dry: 200g, cooked: 550g
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
    });

    const dryRice = findItem(view, "food-rice:raw");
    const cookedRice = findItem(view, "food-rice:cooked");
    assert.ok(dryRice);
    assert.ok(cookedRice);
    assert.equal(dryRice.isCooked, false);
    assert.equal(dryRice.requiredGrams, 200);
    assert.equal(dryRice.requiredLabel, "200 g");
    assert.equal(cookedRice.isCooked, true);
    assert.equal(cookedRice.requiredGrams, 550);
    assert.equal(cookedRice.requiredLabel, "550 g cooked");
  });

  it("includes manually planned entries without double-counting plan-owned entries", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chicken",
      meal: makeMeal({
        id: "meal-chicken",
        items: [makeItem({ foodId: "food-chicken", totalGrams: 200, amount: 200 })],
      }),
      days: [0],
    });

    const planOwnedEntry = makeEntry({
      id: "plan-owned",
      date: "2026-01-05",
      status: "planned",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
      foodId: "food-chicken",
      totalGrams: 200,
      amount: 200,
    });
    const manualPlannedEntry = makeEntry({
      id: "manual-planned",
      date: "2026-01-06",
      status: "planned",
      foodId: "food-chicken",
      totalGrams: 150,
      amount: 150,
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [planOwnedEntry, manualPlannedEntry],
      todayDateKey: "2026-01-04",
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.requiredGrams, 350); // 200 from plan + 150 manual, no double count
  });
});

describe("multi-serving recipe batch rounding", () => {
  it("detects 4.7 of 6 servings -> 1 batch (6) and scales ingredients when toggled on", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const dinner = plan.slots.find((s) => s.id === "dinner")!;
    const pastaMeal = makeMeal({
      id: "meal-pasta",
      title: "Makaron z indykiem",
      sourceKind: "recipe",
      sourceId: "recipe-pasta",
      recipeServingsTotal: 6,
      recipePlannedServings: 1,
      items: [
        makeItem({ foodId: "food-turkey", name: "Indyk mielony", totalGrams: 100, amount: 100 }),
        makeItem({ foodId: "food-pasta", name: "Makaron pełnoziarnisty", totalGrams: 80, amount: 80 }),
      ],
    });
    dinner.rules.push({
      id: "rule-pasta",
      meal: pastaMeal,
      days: [0, 1, 2, 3], // 4 servings
    });
    // Add 0.7 serving on Friday via replace scaleFactor = 0.7 -> total = 4.7 servings
    dinner.overrides["2026-01-09"] = {
      kind: "replace",
      meal: pastaMeal,
      scaleFactor: 0.7,
    };

    const baseView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
    });

    assert.equal(baseView.recipeBatches.length, 1);
    assert.deepEqual(baseView.recipeBatches[0], {
      recipeKey: "recipe-pasta",
      title: "Makaron z indykiem",
      plannedServings: 4.7,
      recipeServingsTotal: 6,
      fullBatchesCount: 1,
      fullBatchServings: 6,
      isRoundedUp: false,
    });
    assert.equal(findItem(baseView, "food-turkey:raw")?.requiredGrams, 470);
    assert.equal(findItem(baseView, "food-pasta:raw")?.requiredGrams, 376);

    const roundedView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({ roundUpRecipeIds: ["recipe-pasta"] }),
    });

    assert.equal(roundedView.recipeBatches[0]?.isRoundedUp, true);
    assert.equal(findItem(roundedView, "food-turkey:raw")?.requiredGrams, 600);
    assert.equal(findItem(roundedView, "food-pasta:raw")?.requiredGrams, 480);
  });

  it("detects 7 of 4 servings -> 2 batches (8) and omits exact multiples", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chili",
      meal: makeMeal({
        id: "meal-chili",
        title: "Chili con carne",
        sourceKind: "recipe",
        sourceId: "recipe-chili",
        recipeServingsTotal: 4,
        recipePlannedServings: 1,
        items: [makeItem({ foodId: "food-beef", name: "Wołowina mielona", totalGrams: 150, amount: 150 })],
      }),
      days: [0, 1, 2, 3, 4, 5, 6], // 7 servings of 4 -> 2 batches (8)
    });

    const dinner = plan.slots.find((s) => s.id === "dinner")!;
    dinner.rules.push({
      id: "rule-soup",
      meal: makeMeal({
        id: "meal-soup",
        title: "Zupa krem",
        sourceKind: "recipe",
        sourceId: "recipe-soup",
        recipeServingsTotal: 4,
        recipePlannedServings: 1,
        items: [makeItem({ foodId: "food-pumpkin", name: "Dynia", totalGrams: 200, amount: 200 })],
      }),
      days: [0, 1, 2, 3], // Exact 4 of 4 -> should NOT emit batch candidate
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({ roundUpRecipeIds: ["recipe-chili"] }),
    });

    assert.equal(view.recipeBatches.length, 1);
    assert.equal(view.recipeBatches[0]?.recipeKey, "recipe-chili");
    assert.equal(view.recipeBatches[0]?.fullBatchesCount, 2);
    assert.equal(view.recipeBatches[0]?.fullBatchServings, 8);
    assert.equal(findItem(view, "food-beef:raw")?.requiredGrams, 1200); // 8 * 150g
  });
});

describe("aisle inference, overrides, and share formatting", () => {
  it("maps Polish and English food names & categories to deterministic aisles", () => {
    assert.equal(inferShoppingAisle("Banany"), "produce");
    assert.equal(inferShoppingAisle("Fresh spinach"), "produce");
    assert.equal(inferShoppingAisle("Skyr naturalny"), "dairy-eggs");
    assert.equal(inferShoppingAisle("Jaja kurze (L)"), "dairy-eggs");
    assert.equal(inferShoppingAisle("Pierś z kurczaka"), "meat-fish");
    assert.equal(inferShoppingAisle("Atlantic salmon"), "meat-fish");
    assert.equal(inferShoppingAisle("Chleb żytni na zakwasie"), "bakery");
    assert.equal(inferShoppingAisle("Ryż basmati"), "pantry-dry");
    assert.equal(inferShoppingAisle("Masło orzechowe 100%"), "pantry-dry");
    assert.equal(inferShoppingAisle("Mrożony szpinak"), "frozen");
    assert.equal(inferShoppingAisle("Napój owsiany"), "drinks");
    assert.equal(inferShoppingAisle("Woda mineralna"), "drinks");
    assert.equal(inferShoppingAisle("Tajemniczy produkt", "Nabiał i jaja"), "dairy-eggs");
    assert.equal(inferShoppingAisle("Tajemniczy produkt"), "other");
  });

  it("applies remembered aisle overrides and formats clean plain-text share checklist", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-1",
      meal: makeMeal({
        id: "meal-1",
        items: [
          makeItem({ foodId: "food-chicken", name: "Pierś z kurczaka", totalGrams: 550, amount: 550 }),
          makeItem({ foodId: "food-skyr", name: "Skyr naturalny", totalGrams: 770, amount: 770 }),
        ],
      }),
      days: [0, 1], // Chicken = 1,100g, Skyr = 1,540g
    });

    const record = makeRecord({
      acquiredByKey: {
        "food-chicken:raw": {
          grams: 900,
          name: "Pierś z kurczaka",
          updatedAt: "2026-01-05T08:00:00.000Z",
        },
        "food-skyr:raw": {
          grams: 1540,
          name: "Skyr naturalny",
          updatedAt: "2026-01-05T08:00:00.000Z",
        },
      },
      manualItems: [
        {
          id: "m-1",
          name: "Ręcznik papierowy",
          quantityLabel: "2 rolki",
          aisle: "other",
          checked: false,
          createdAt: "2026-01-05T08:00:00.000Z",
        },
        {
          id: "m-2",
          name: "Oliwa z oliwek",
          aisle: "pantry-dry",
          checked: true,
          createdAt: "2026-01-05T08:00:00.000Z",
        },
      ],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record,
      aisleOverrides: { "food-chicken": "frozen" },
    });

    const chicken = findItem(view, "food-chicken:raw");
    assert.equal(chicken?.aisle, "frozen");

    const uncheckedShare = formatShoppingListShareText(view);
    assert.ok(uncheckedShare.includes("Frozen"));
    assert.ok(uncheckedShare.includes("- [ ] Pierś z kurczaka — +200 g more (1,100 g total)"));
    assert.ok(uncheckedShare.includes("- [ ] Ręcznik papierowy — 2 rolki"));
    assert.ok(!uncheckedShare.includes("Skyr naturalny"));
    assert.ok(!uncheckedShare.includes("Oliwa z oliwek"));

    const allShare = formatShoppingListShareText(view, { includeChecked: true, title: "Next Week Groceries" });
    assert.ok(allShare.startsWith("Next Week Groceries"));
    assert.ok(allShare.includes("- [x] Skyr naturalny — 1,540 g"));
    assert.ok(allShare.includes("- [x] Oliwa z oliwek"));
  });
});

describe("Stage 3 review regressions", () => {
  it("Blocker 1: frozen trip range stays intact on later days with 0 false spare and 0 no-longer-needed", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chicken",
      meal: makeMeal({
        id: "meal-chicken",
        items: [makeItem({ foodId: "food-chicken", totalGrams: 200, amount: 200 })],
      }),
      days: [0, 1, 2, 3, 4], // Mon..Fri = 1,000 g
    });
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-mon-only",
      meal: makeMeal({
        id: "meal-mon-only",
        items: [makeItem({ foodId: "food-oats", name: "Płatki owsiane", totalGrams: 80, amount: 80 })],
      }),
      days: [0], // Monday only = 80 g
    });

    const rangeKey = makeShoppingRangeKey("2026-01-05", "2026-01-11");
    const snapshot = captureShoppingStartSnapshot({
      plan,
      entries: [],
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
    });

    const trip = ShoppingTripRecordSchema.parse({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      listStartedAt: "2026-01-05T08:00:00.000Z",
      eatenBeforeStartKeys: snapshot.eatenBeforeStartKeys,
      countedManualEntryIds: snapshot.countedManualEntryIds,
      acquiredByKey: {
        "food-chicken:raw": {
          grams: 1000,
          name: "Pierś z kurczaka bez skóry",
          aisle: "meat-fish",
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
        "food-oats:raw": {
          grams: 80,
          name: "Płatki owsiane",
          aisle: "pantry-dry",
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
      },
      updatedAt: "2026-01-05T08:10:00.000Z",
    });

    const record = makeRecord({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      tripsByRange: { [rangeKey]: trip },
    });

    for (const todayDateKey of ["2026-01-07", "2026-01-10"] as const) {
      const view = buildWeeklyShoppingList({
        plan,
        entries: [],
        todayDateKey,
        record,
      });
      assert.equal(view.rangeStart, "2026-01-05");
      assert.equal(view.rangeEnd, "2026-01-11");
      assert.equal(view.noLongerNeeded.length, 0);
      const chicken = findItem(view, "food-chicken:raw");
      const oats = findItem(view, "food-oats:raw");
      assert.equal(chicken?.status, "acquired");
      assert.equal(chicken?.spareGrams, undefined);
      assert.equal(oats?.status, "acquired");
      assert.equal(oats?.spareGrams, undefined);
    }
  });

  it("Blocker 2: snapshot excludes pre-shopped eaten meals and keeps post-shopped eaten meals even with earlier loggedAt", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-oats",
      meal: makeMeal({
        id: "meal-oats",
        items: [makeItem({ foodId: "food-oats", name: "Płatki owsiane", totalGrams: 100, amount: 100 })],
      }),
      days: [0, 1], // Mon + Tue = 200 g
    });
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chicken",
      meal: makeMeal({
        id: "meal-chicken",
        items: [makeItem({ foodId: "food-chicken", totalGrams: 180, amount: 180 })],
      }),
      days: [0, 1, 2], // Mon..Wed = 540 g
    });

    // Monday breakfast already eaten BEFORE shopping starts.
    // Monday lunch is still planned (created earlier on Sunday, so loggedAt < listStartedAt).
    const eatenBreakfastBeforeStart = makeEntry({
      id: "eaten-bf-mon",
      date: "2026-01-05",
      hour: 8,
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "breakfast",
      foodId: "food-oats",
      name: "Płatki owsiane",
      totalGrams: 100,
      amount: 100,
      loggedAt: "2026-01-05T08:00:00.000Z",
    });
    const plannedLunchMon = makeEntry({
      id: "planned-lunch-mon",
      date: "2026-01-05",
      hour: 13,
      status: "planned",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
      foodId: "food-chicken",
      totalGrams: 180,
      amount: 180,
      loggedAt: "2026-01-04T19:00:00.000Z",
    });

    const snapshot = captureShoppingStartSnapshot({
      plan,
      entries: [eatenBreakfastBeforeStart, plannedLunchMon],
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
    });
    assert.deepEqual(snapshot.eatenBeforeStartKeys, ["2026-01-05:breakfast"]);

    // Now user shops at 10:00 and buys 100 g oats (Tue only) + 540 g chicken (Mon..Wed).
    // At 13:00, confirmEntriesEaten flips plannedLunchMon.status -> "eaten" WITHOUT changing loggedAt.
    const confirmedLunchMon: FoodEntry = {
      ...plannedLunchMon,
      status: "eaten",
    };

    const rangeKey = makeShoppingRangeKey("2026-01-05", "2026-01-11");
    const record = makeRecord({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      tripsByRange: {
        [rangeKey]: {
          rangeStart: "2026-01-05",
          rangeEnd: "2026-01-11",
          listStartedAt: "2026-01-05T10:00:00.000Z",
          eatenBeforeStartKeys: snapshot.eatenBeforeStartKeys,
          countedManualEntryIds: snapshot.countedManualEntryIds,
          acquiredByKey: {
            "food-oats:raw": {
              grams: 100,
              name: "Płatki owsiane",
              aisle: "pantry-dry",
              updatedAt: "2026-01-05T10:05:00.000Z",
            },
            "food-chicken:raw": {
              grams: 540,
              name: "Pierś z kurczaka bez skóry",
              aisle: "meat-fish",
              updatedAt: "2026-01-05T10:05:00.000Z",
            },
          },
          updatedAt: "2026-01-05T10:05:00.000Z",
        },
      },
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [eatenBreakfastBeforeStart, confirmedLunchMon],
      todayDateKey: "2026-01-05",
      record,
    });

    const oats = findItem(view, "food-oats:raw");
    assert.equal(oats?.requiredGrams, 100);
    assert.equal(oats?.status, "acquired");
    assert.equal(oats?.spareGrams, undefined);

    const chicken = findItem(view, "food-chicken:raw");
    assert.equal(chicken?.requiredGrams, 540);
    assert.equal(chicken?.status, "acquired");
    assert.equal(chicken?.spareGrams, undefined);
  });

  it("High 1: captured manual planned entry stays counted after being eaten, while unplanned eaten entry is excluded", () => {
    const manualPlanned = makeEntry({
      id: "manual-planned-1",
      date: "2026-01-06",
      status: "planned",
      foodId: "food-skyr",
      name: "Skyr naturalny",
      totalGrams: 150,
      amount: 150,
    });
    const unplannedEaten = makeEntry({
      id: "unplanned-eaten-1",
      date: "2026-01-06",
      status: "eaten",
      foodId: "food-skyr",
      name: "Skyr naturalny",
      totalGrams: 200,
      amount: 200,
    });

    const snapshot = captureShoppingStartSnapshot({
      plan: null,
      entries: [manualPlanned, unplannedEaten],
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
    });
    assert.deepEqual(snapshot.countedManualEntryIds, ["manual-planned-1"]);

    const manualNowEaten: FoodEntry = { ...manualPlanned, status: "eaten" };
    const rangeKey = makeShoppingRangeKey("2026-01-05", "2026-01-11");
    const record = makeRecord({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      tripsByRange: {
        [rangeKey]: {
          rangeStart: "2026-01-05",
          rangeEnd: "2026-01-11",
          listStartedAt: "2026-01-05T09:00:00.000Z",
          eatenBeforeStartKeys: snapshot.eatenBeforeStartKeys,
          countedManualEntryIds: snapshot.countedManualEntryIds,
          acquiredByKey: {
            "food-skyr:raw": {
              grams: 150,
              name: "Skyr naturalny",
              aisle: "dairy-eggs",
              updatedAt: "2026-01-05T09:05:00.000Z",
            },
          },
          updatedAt: "2026-01-05T09:05:00.000Z",
        },
      },
    });

    const view = buildWeeklyShoppingList({
      plan: null,
      entries: [manualNowEaten, unplannedEaten],
      todayDateKey: "2026-01-06",
      weekKey: "2026-01-05",
      record,
    });

    const skyr = findItem(view, "food-skyr:raw");
    assert.equal(skyr?.requiredGrams, 150);
    assert.equal(skyr?.status, "acquired");
    assert.equal(skyr?.spareGrams, undefined);
  });

  it("High 2: switching ranges isolates trips (Mon-Wed 540 g vs Thu-Sun 720 g) and switching back preserves acquired state", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-chicken",
      meal: makeMeal({
        id: "meal-chicken",
        items: [makeItem({ foodId: "food-chicken", totalGrams: 180, amount: 180 })],
      }),
      days: [0, 1, 2, 3, 4, 5, 6], // Mon..Wed = 540 g, Thu..Sun = 720 g
    });

    const monWedKey = makeShoppingRangeKey("2026-01-05", "2026-01-07");
    const record = makeRecord({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-07",
      tripsByRange: {
        [monWedKey]: {
          rangeStart: "2026-01-05",
          rangeEnd: "2026-01-07",
          listStartedAt: "2026-01-05T08:00:00.000Z",
          acquiredByKey: {
            "food-chicken:raw": {
              grams: 540,
              name: "Pierś z kurczaka bez skóry",
              aisle: "meat-fish",
              updatedAt: "2026-01-05T08:10:00.000Z",
            },
          },
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
      },
    });

    // Switch to Thu–Sun: fresh trip, full 720 g to buy
    const thuSunView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-05",
      rangeStart: "2026-01-08",
      rangeEnd: "2026-01-11",
      record,
    });
    const thuSunChicken = findItem(thuSunView, "food-chicken:raw");
    assert.equal(thuSunChicken?.requiredGrams, 720);
    assert.equal(thuSunChicken?.acquiredGrams, 0);
    assert.equal(thuSunChicken?.status, "to-buy");

    // Switch back to Mon–Wed: 540 g acquired preserved
    const monWedView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-05",
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-07",
      record,
    });
    const monWedChicken = findItem(monWedView, "food-chicken:raw");
    assert.equal(monWedChicken?.requiredGrams, 540);
    assert.equal(monWedChicken?.acquiredGrams, 540);
    assert.equal(monWedChicken?.status, "acquired");
  });

  it("High 3: formatGramsWithUnit formats integers with commas and sub-1g decimals", () => {
    assert.equal(formatGramsWithUnit(0), "0 g");
    assert.equal(formatGramsWithUnit(0.3), "0.3 g");
    assert.equal(formatGramsWithUnit(0.25), "0.3 g");
    assert.equal(formatGramsWithUnit(1), "1 g");
    assert.equal(formatGramsWithUnit(1250), "1,250 g");
  });

  it("Security: foodId 'constructor' does not crash on prototype lookups", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-proto",
      meal: makeMeal({
        id: "meal-proto",
        items: [makeItem({ foodId: "constructor", name: "Tajemniczy produkt", totalGrams: 100, amount: 100 })],
      }),
      days: [0],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      aisleOverrides: {},
      foodCategoriesById: {},
      record: makeRecord({ acquiredByKey: {} }),
    });

    const item = findItem(view, "constructor:raw");
    assert.ok(item);
    assert.equal(item.aisle, "other");
    assert.equal(item.status, "to-buy");
  });

  it("Medium: < 0.5 g spice can be acquired, quick-add is skipped, and Polish spices/jarred tomato/jam map to pantry-dry", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-spice",
      meal: makeMeal({
        id: "meal-spice",
        items: [makeItem({ foodId: "food-pepper", name: "Pieprz mielony", totalGrams: 0.3, amount: 0.3 })],
      }),
      days: [0],
    });

    const quickAddEntry = makeEntry({
      id: "quick-add-1",
      date: "2026-01-05",
      status: "planned",
      source: "quick-add",
      foodId: "quick-add-kcal",
      name: "Quick add",
      totalGrams: 100,
      amount: 100,
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [quickAddEntry],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-pepper:raw": {
            grams: 0.3,
            name: "Pieprz mielony",
            aisle: "pantry-dry",
            updatedAt: "2026-01-05T08:00:00.000Z",
          },
        },
      }),
    });

    assert.equal(findItem(view, "quick-add-kcal:raw"), undefined);
    const pepper = findItem(view, "food-pepper:raw");
    assert.ok(pepper);
    assert.equal(pepper.requiredGrams, 0.3);
    assert.equal(pepper.requiredLabel, "0.3 g");
    assert.equal(pepper.status, "acquired");
    assert.equal(pepper.aisle, "pantry-dry");

    assert.equal(inferShoppingAisle("pieprz mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("cynamon mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("papryka mielona"), "pantry-dry");
    assert.equal(inferShoppingAisle("dżem truskawkowy"), "pantry-dry");
    assert.equal(inferShoppingAisle("passata pomidorowa"), "pantry-dry");
    assert.equal(inferShoppingAisle("sos pomidorowy"), "pantry-dry");
    assert.equal(inferShoppingAisle("Indyk mielony"), "meat-fish");
    assert.equal(inferShoppingAisle("Wołowina mielona"), "meat-fish");
  });

  it("Low: eggs (55 g) + 100 g has hasMixedUnknownUnits=false, and unknown piece weight compares acquired.count", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-mixed-eggs",
      meal: makeMeal({
        id: "meal-mixed-eggs",
        items: [
          makeItem({
            foodId: "food-eggs",
            name: "Jaja kurze (L)",
            servingId: "szt",
            servingLabel: "szt",
            servingGrams: 55,
            amount: 2,
            totalGrams: 110,
            countable: true,
          }),
          makeItem({
            foodId: "food-bun",
            name: "Bułka kajzerka",
            servingId: "pcs",
            servingLabel: "pcs",
            servingGrams: 1,
            amount: 3,
            totalGrams: 3,
            countable: true,
          }),
        ],
      }),
      days: [0],
    });

    const manualEggGrams = makeEntry({
      id: "manual-egg-grams",
      date: "2026-01-06",
      status: "planned",
      foodId: "food-eggs",
      name: "Jaja kurze (L)",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [manualEggGrams],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-bun:raw": {
            grams: 2,
            count: 2,
            name: "Bułka kajzerka",
            aisle: "bakery",
            updatedAt: "2026-01-05T08:00:00.000Z",
          },
        },
      }),
    });

    const eggs = findItem(view, "food-eggs:raw");
    assert.ok(eggs);
    assert.equal(eggs.hasMixedUnknownUnits, false);
    assert.equal(eggs.requiredLabel, "2 pcs + 100 g");

    const bun = findItem(view, "food-bun:raw");
    assert.ok(bun);
    assert.equal(bun.status, "need-more");
    assert.equal(bun.statusNote, "Bought 2 pcs · Need +1 pcs more");
  });

  it("M1: spiced meat/dairy/bakery keep their primary aisle while standalone/ground spices and pantry jars stay pantry-dry", () => {
    assert.equal(inferShoppingAisle("Kurczak w przyprawach"), "meat-fish");
    assert.equal(inferShoppingAisle("Szynka z pieprzem"), "meat-fish");
    assert.equal(inferShoppingAisle("Ser z pieprzem"), "dairy-eggs");
    assert.equal(inferShoppingAisle("Bułka cynamonowa"), "bakery");
    assert.equal(inferShoppingAisle("Rogal z dżemem"), "bakery");
    assert.equal(inferShoppingAisle("Tuńczyk w sosie pomidorowym"), "meat-fish");
    assert.equal(inferShoppingAisle("Pieprz mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("Cynamon mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("Papryka mielona"), "pantry-dry");
    assert.equal(inferShoppingAisle("Imbir mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("Czosnek mielony"), "pantry-dry");
    assert.equal(inferShoppingAisle("Dżem truskawkowy"), "pantry-dry");
    assert.equal(inferShoppingAisle("Passata pomidorowa"), "pantry-dry");
    assert.equal(inferShoppingAisle("Sos pomidorowy"), "pantry-dry");
  });
});

describe("Spec 0219 dual views, addedMeals, and dismissedByKey", () => {
  it("validates new 0219 schemas (viewMode, addedMeals, dismissedByKey, actor fields)", () => {
    assert.equal(ShoppingListViewModeSchema.parse("aisle"), "aisle");
    assert.equal(ShoppingListViewModeSchema.parse("meal"), "meal");

    const addedMeal = ShoppingAddedMealSchema.parse({
      id: "added-1",
      sourceKind: "recipe",
      sourceId: "recipe-pasta",
      title: "Makaron z indykiem",
      multiplierLabel: "2 batches = 8 servings",
      servings: 8,
      batches: 2,
      ingredients: [
        { foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400, aisle: "produce" },
        { foodId: "food-turkey", name: "Indyk mielony", grams: 600 },
      ],
      addedByOwnerId: "owner-anna",
      addedByName: "Anna",
      createdAt: "2026-01-05T10:00:00.000Z",
    });
    assert.equal(addedMeal.ingredients.length, 2);

    const dismissed = ShoppingDismissedRecordSchema.parse({
      key: "food-cabbage:raw",
      name: "Red cabbage",
      aisle: "produce",
      dismissedRequiredGrams: 300,
      reason: "already-have",
      dismissedByOwnerId: "owner-piotr",
      dismissedByName: "Piotr",
      dismissedAt: "2026-01-05T10:05:00.000Z",
    });
    assert.equal(dismissed.reason, "already-have");

    const state = ShoppingListStateSchema.parse({
      listsByWeek: {},
      aisleOverrides: {},
      viewMode: "meal",
    });
    assert.equal(state.viewMode, "meal");
  });

  it("merges addedMeals with WeekPlan, tracks mealContributions, and reopens already-acquired items", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-pasta",
      meal: makeMeal({
        id: "meal-tomato-lunch",
        title: "Kurczak w sosie",
        items: [makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 100, amount: 100 })],
      }),
      days: [0, 1, 2, 3, 4], // 5 * 100 g = 500 g planned
    });

    const record = makeRecord({
      acquiredByKey: {
        "food-tomatoes:raw": {
          grams: 500,
          name: "Pomidory krojone",
          aisle: "produce",
          checkedByOwnerId: "owner-anna",
          checkedByName: "Anna",
          updatedAt: "2026-01-05T09:00:00.000Z",
        },
      },
      addedMeals: [
        {
          id: "added-meal-1",
          sourceKind: "recipe",
          sourceId: "recipe-makaron",
          title: "Makaron z indykiem",
          multiplierLabel: "2 batches = 8 servings",
          batches: 2,
          servings: 8,
          ingredients: [
            { foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400 },
            { foodId: "food-turkey", name: "Indyk mielony", grams: 600 },
          ],
          addedByOwnerId: "owner-anna",
          addedByName: "Anna",
          createdAt: "2026-01-05T10:00:00.000Z",
        },
      ],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record,
    });

    const tomatoes = findItem(view, "food-tomatoes:raw");
    assert.ok(tomatoes);
    assert.equal(tomatoes.plannedGrams, 500);
    assert.equal(tomatoes.addedMealGrams, 400);
    assert.equal(tomatoes.addedMealCount, 1);
    assert.equal(tomatoes.requiredGrams, 900);
    assert.equal(tomatoes.status, "need-more");
    assert.equal(tomatoes.deltaGrams, 400);
    assert.equal(tomatoes.statusNote, "Bought 500 g · Need +400 g more");
    assert.equal(tomatoes.checkedByOwnerId, "owner-anna");
    assert.equal(tomatoes.checkedByName, "Anna");
    assert.equal(tomatoes.mealContributions.length, 2);
    assert.deepEqual(
      tomatoes.mealContributions.map((c) => ({ sourceKind: c.sourceKind, title: c.title, grams: c.grams })),
      [
        { sourceKind: "week-plan", title: "Kurczak w sosie", grams: 500 },
        { sourceKind: "added-meal", title: "Makaron z indykiem", grams: 400 },
      ],
    );

    const turkey = findItem(view, "food-turkey:raw");
    assert.ok(turkey);
    assert.equal(turkey.plannedGrams, 0);
    assert.equal(turkey.addedMealGrams, 600);
    assert.equal(turkey.status, "to-buy");
    assert.equal(view.addedMeals.length, 1);
  });

  it("builds By meal groups with bidirectional check-off and partial acquired accounting", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const breakfast = plan.slots.find((s) => s.id === "breakfast")!;
    breakfast.rules.push({
      id: "rule-bf",
      meal: makeMeal({
        id: "meal-bf",
        title: "Jajecznica",
        items: [makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 200, amount: 200 })],
      }),
      days: [0, 1], // 400 g
    });
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-lunch",
      meal: makeMeal({
        id: "meal-lunch",
        title: "Makaron",
        items: [makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 500, amount: 500 })],
      }),
      days: [0], // 500 g
    });

    // Case 1: Partially acquired (650 g of 900 g) -> covers Jajecznica (400 g) completely, partially covers Makaron (250 g)
    const partialView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 650,
            name: "Pomidory krojone",
            checkedByName: "Anna",
            updatedAt: "2026-01-05T09:00:00.000Z",
          },
        },
      }),
    });

    assert.equal(partialView.mealGroups.length, 2);
    const bfGroup = partialView.mealGroups.find((g) => g.title === "Jajecznica");
    const lunchGroup = partialView.mealGroups.find((g) => g.title === "Makaron");
    assert.ok(bfGroup);
    assert.ok(lunchGroup);
    assert.equal(bfGroup.subtitle, "2 meals");
    assert.equal(bfGroup.boughtCount, 1);
    assert.equal(bfGroup.toBuyCount, 0);
    assert.equal(bfGroup.items[0]?.checked, true);
    assert.equal(bfGroup.items[0]?.acquiredGrams, 400);
    assert.equal(bfGroup.items[0]?.checkedByName, "Anna");

    assert.equal(lunchGroup.boughtCount, 0);
    assert.equal(lunchGroup.toBuyCount, 1);
    assert.equal(lunchGroup.items[0]?.checked, false);
    assert.equal(lunchGroup.items[0]?.partialAcquiredGrams, 250);
    assert.equal(lunchGroup.items[0]?.status, "need-more");

    // Case 2: Fully acquired (900 g) -> both meal groups marked checked
    const fullView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 900,
            name: "Pomidory krojone",
            updatedAt: "2026-01-05T09:10:00.000Z",
          },
        },
      }),
    });
    assert.equal(
      fullView.mealGroups.every((g) => g.boughtCount === g.totalItems && g.toBuyCount === 0),
      true,
    );
  });

  it("hides dismissed items while requiredGrams <= dismissedRequiredGrams and resurfaces on delta increase", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-cabbage",
      meal: makeMeal({
        id: "meal-cabbage",
        title: "Surówka",
        items: [
          makeItem({ foodId: "food-cabbage", name: "Red cabbage", totalGrams: 150, amount: 150 }),
          makeItem({ foodId: "food-chicken", name: "Pierś z kurczaka", totalGrams: 200, amount: 200 }),
        ],
      }),
      days: [0, 1], // 300 g cabbage, 400 g chicken
    });

    const dismissedRecord = makeRecord({
      dismissedByKey: {
        "food-cabbage:raw": {
          key: "food-cabbage:raw",
          name: "Red cabbage",
          aisle: "produce",
          dismissedRequiredGrams: 300,
          reason: "already-have",
          dismissedByOwnerId: "owner-piotr",
          dismissedByName: "Piotr",
          dismissedAt: "2026-01-05T08:00:00.000Z",
        },
      },
    });

    const hiddenView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: dismissedRecord,
    });

    assert.equal(findItem(hiddenView, "food-cabbage:raw"), undefined);
    assert.equal(hiddenView.hiddenItems.length, 1);
    assert.equal(hiddenView.hiddenItems[0]?.key, "food-cabbage:raw");
    assert.equal(hiddenView.hiddenItems[0]?.reason, "already-have");
    assert.equal(hiddenView.hiddenItems[0]?.dismissedByName, "Piotr");
    assert.equal(hiddenView.noLongerNeeded.length, 0);
    assert.equal(hiddenView.summary.toBuyCount, 1); // Only chicken!
    assert.equal(hiddenView.mealGroups[0]?.items.length, 1);

    // Adding an addedMeal with +200 g cabbage raises required to 500 g > 300 g -> resurfaces!
    const resurfacedView = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: {
        ...dismissedRecord,
        addedMeals: [
          {
            id: "added-coleslaw",
            sourceKind: "saved-meal",
            sourceId: "saved-1",
            title: "Coleslaw",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-cabbage", name: "Red cabbage", grams: 200 }],
            createdAt: "2026-01-05T09:00:00.000Z",
          },
        ],
      },
    });

    const cabbage = findItem(resurfacedView, "food-cabbage:raw");
    assert.ok(cabbage);
    assert.equal(cabbage.requiredGrams, 500);
    assert.equal(resurfacedView.hiddenItems.length, 0);
    assert.equal(resurfacedView.summary.toBuyCount, 2);
  });

  it("P0 #5 & P2 #19: buildWeeklyShoppingList honors acquiredByMealSource so ticking Meal B checks Meal B ONLY and preserves piece labels", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-a",
      meal: makeMeal({
        id: "meal-a",
        title: "Meal A",
        items: [
          makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 500, amount: 500 }),
          makeItem({
            foodId: "food-eggs",
            name: "Jaja kurze",
            servingLabel: "szt.",
            servingGrams: 60,
            amount: 3,
            totalGrams: 180,
            countable: true,
          }),
        ],
      }),
      days: [0],
    });
    const dinner = plan.slots.find((s) => s.id === "dinner")!;
    dinner.rules.push({
      id: "rule-b",
      meal: makeMeal({
        id: "meal-b",
        title: "Meal B",
        items: [makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 400, amount: 400 })],
      }),
      days: [0],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 400,
            name: "Pomidory krojone",
            acquiredByMealSource: {
              "week-plan:meal-b": 400,
            },
            updatedAt: "2026-01-05T09:00:00.000Z",
          },
        },
      }),
    });

    const tomatoes = findItem(view, "food-tomatoes:raw");
    assert.ok(tomatoes);
    assert.equal(tomatoes.status, "need-more");
    assert.equal(tomatoes.statusNote, "Bought 400 g · Need +500 g more");

    const groupA = view.mealGroups.find((g) => g.title === "Meal A");
    const groupB = view.mealGroups.find((g) => g.title === "Meal B");
    assert.ok(groupA);
    assert.ok(groupB);

    const tomA = groupA.items.find((i) => i.key === "food-tomatoes:raw");
    const tomB = groupB.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(tomB?.checked, true);
    assert.equal(tomB?.acquiredGrams, 400);
    assert.equal(tomA?.checked, false);
    assert.equal(tomA?.acquiredGrams, 0);

    // Piece label preserved via buildShoppingMealGroups (P2 #19)
    const eggsA = groupA.items.find((i) => i.key === "food-eggs:raw");
    assert.equal(eggsA?.requiredLabel, "3 pcs (~180 g)");

    // Direct call to exported buildShoppingMealGroups matches
    assert.equal(
      buildShoppingMealGroups({
        items: [tomatoes],
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 400,
            name: "Pomidory krojone",
            acquiredByMealSource: { "week-plan:meal-b": 400 },
            updatedAt: "2026-01-05T09:00:00.000Z",
          },
        },
      }).find((g) => g.sourceId === "meal-b")?.items[0]?.checked,
      true,
    );
  });

  it("P1 #7: folds food-search manual items (foodId + grams > 0) into ingredient buckets and keeps free-text manual items standalone", () => {
    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-tom",
      meal: makeMeal({
        id: "meal-tom",
        title: "Kurczak w sosie",
        items: [makeItem({ foodId: "food-tomatoes", name: "Pomidory krojone", totalGrams: 500, amount: 500 })],
      }),
      days: [0],
    });

    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 500,
            name: "Pomidory krojone",
            updatedAt: "2026-01-05T08:00:00.000Z",
          },
        },
        manualItems: [
          {
            id: "manual-search-tomatoes",
            name: "Pomidory krojone",
            foodId: "food-tomatoes",
            grams: 300,
            quantityLabel: "300 g",
            aisle: "produce",
            checked: false,
            addedByName: "Anna",
            createdAt: "2026-01-05T09:00:00.000Z",
          },
          {
            id: "manual-free-text",
            name: "Paper towels",
            aisle: "other",
            checked: false,
            createdAt: "2026-01-05T09:05:00.000Z",
          },
        ],
      }),
    });

    // Folded into food-tomatoes:raw and reopened to need-more
    const tomatoes = findItem(view, "food-tomatoes:raw");
    assert.ok(tomatoes);
    assert.equal(tomatoes.plannedGrams, 500);
    assert.equal(tomatoes.addedMealGrams, 300);
    assert.equal(tomatoes.manualAddedGrams, 300);
    assert.equal(tomatoes.requiredGrams, 800);
    assert.equal(tomatoes.status, "need-more");
    assert.equal(tomatoes.deltaGrams, 300);
    assert.equal(
      tomatoes.mealContributions.some((c) => c.sourceKind === "added-item" && c.sourceId === "manual-search-tomatoes"),
      true,
    );

    // Not duplicated as standalone manual item in Produce; Paper towels stays standalone in Other
    const produceGroup = view.aisleGroups.find((g) => g.aisle === "produce");
    const otherGroup = view.aisleGroups.find((g) => g.aisle === "other");
    assert.equal(produceGroup?.manualItems.length, 0);
    assert.equal(otherGroup?.manualItems.length, 1);
    assert.equal(otherGroup?.manualItems[0]?.name, "Paper towels");
    assert.equal(view.summary.totalItems, 2); // 1 bucket + 1 standalone manual item
  });

  it("P1 #15 & P2 #18: validates IsoDateTimeSchema, clampTimestampToNow, and preserves mealContributions on hiddenItems", () => {
    assert.equal(IsoDateTimeSchema.parse("2026-01-05T10:00:00.000Z"), "2026-01-05T10:00:00.000Z");
    assert.equal(IsoDateTimeSchema.parse("2026-01-05T10:00:00+02:00"), "2026-01-05T10:00:00+02:00");
    assert.throws(() => IsoDateTimeSchema.parse("2026-01-05"));
    assert.throws(() => IsoDateTimeSchema.parse("not-a-date"));

    assert.equal(
      clampTimestampToNow("2099-01-01T00:00:00.000Z", "2026-01-05T10:00:00.000Z"),
      "2026-01-05T10:00:00.000Z",
    );
    assert.equal(
      clampTimestampToNow("2026-01-05T09:00:00.000Z", "2026-01-05T10:00:00.000Z"),
      "2026-01-05T09:00:00.000Z",
    );

    const plan = createEmptyWeekPlan("2026-01-05", "2026-01-04T18:00:00.000Z");
    const lunch = plan.slots.find((s) => s.id === "lunch")!;
    lunch.rules.push({
      id: "rule-cabbage",
      meal: makeMeal({
        id: "meal-cabbage",
        title: "Surówka",
        items: [makeItem({ foodId: "food-cabbage", name: "Red cabbage", totalGrams: 300, amount: 300 })],
      }),
      days: [0],
    });
    const view = buildWeeklyShoppingList({
      plan,
      entries: [],
      todayDateKey: "2026-01-04",
      record: makeRecord({
        dismissedByKey: {
          "food-cabbage:raw": {
            key: "food-cabbage:raw",
            name: "Red cabbage",
            aisle: "produce",
            dismissedRequiredGrams: 300,
            reason: "already-have",
            dismissedAt: "2026-01-05T08:00:00.000Z",
          },
        },
      }),
    });
    assert.equal(view.hiddenItems.length, 1);
    assert.equal(view.hiddenItems[0]?.plannedGrams, 300);
    assert.equal(view.hiddenItems[0]?.mealContributions?.length, 1);
    assert.equal(view.hiddenItems[0]?.mealContributions?.[0]?.title, "Surówka");
  });
});
