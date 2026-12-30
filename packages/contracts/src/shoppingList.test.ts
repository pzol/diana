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
  ShoppingItemMealContributionSchema,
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
  computeRangeCarryOver,
  formatGramsWithUnit,
  formatShoppingListShareText,
  getDefaultShoppingRange,
  inferShoppingAisle,
  isCookedFoodLabel,
  isCountableMealItem,
  makeShoppingRangeKey,
} from "./shoppingList";
import type { ShoppingListRecord, ShoppingListViewItem } from "./shoppingList";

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
  it("validates aisle constants, records, manual items, state, and legacy week-plan contribution sourceKind", () => {
    assert.equal(SHOPPING_AISLE_ORDER.length, 8);
    for (const aisle of SHOPPING_AISLE_ORDER) {
      assert.equal(ShoppingAisleSchema.parse(aisle), aisle);
      assert.ok(SHOPPING_AISLE_LABELS[aisle].length > 0);
    }

    const legacyContrib = ShoppingItemMealContributionSchema.parse({
      sourceKind: "week-plan",
      sourceId: "manual-planned",
      title: "Planned entries",
      mealCount: 2,
      grams: 360,
    });
    assert.equal(legacyContrib.sourceKind, "week-plan");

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

describe("isCountableMealItem", () => {
  it("detects Polish and English countable serving labels and respects explicit overrides", () => {
    assert.equal(isCountableMealItem({ servingLabel: "szt" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "szt." }), true);
    assert.equal(isCountableMealItem({ servingLabel: "kromka" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "miarka" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "jajko" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "egg" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "slice" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "scoop" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "pack" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "piece" }), true);
    assert.equal(isCountableMealItem({ servingLabel: "g" }), false);
    assert.equal(isCountableMealItem({ servingLabel: "ml" }), false);
    assert.equal(isCountableMealItem({ servingLabel: "g", countable: true }), true);
    assert.equal(isCountableMealItem({ servingLabel: "egg", countable: false }), false);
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

describe("quantityAcquired delta state machine", () => {
  it("handles need-more (+200 g), spare (160 g), no-longer-needed, and manual items", () => {
    const record = makeRecord({
      listStartedAt: "2026-01-05T08:00:00.000Z",
      addedMeals: [
        {
          id: "meal-prep-1",
          sourceKind: "saved-meal",
          sourceId: "saved-1",
          title: "Obiad",
          multiplierLabel: "2 meals",
          ingredients: [
            { foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 1100 },
            { foodId: "food-skyr", name: "Skyr naturalny", grams: 740 },
          ],
          createdAt: "2026-01-05T08:00:00.000Z",
        },
      ],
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
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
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

    // Orphaned acquired records (e.g. from legacy Food Log check-offs or removed meals) are suppressed.
    assert.equal(view.noLongerNeeded.length, 0);
    assert.equal(view.summary.noLongerNeededCount, 0);

    const otherGroup = view.aisleGroups.find((g) => g.aisle === "other");
    assert.ok(otherGroup);
    assert.equal(otherGroup.manualItems.length, 1);
    assert.equal(otherGroup.manualItems[0]?.name, "Paper towels");

    assert.equal(view.summary.totalItems, 3); // chicken + skyr + paper towels
    assert.equal(view.summary.acquiredCount, 1); // skyr
    assert.equal(view.summary.needMoreCount, 1); // chicken
    assert.equal(view.summary.toBuyCount, 2); // chicken + paper towels
    assert.equal(view.summary.noLongerNeededCount, 0);
    assert.equal(view.summary.progressPct, 33);
  });
});

describe("deduplication, units, and raw vs cooked separation", () => {
  it("formats countable pieces with known weight as '4 pcs (~220 g)'", () => {
    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "eggs-mon",
            sourceKind: "saved-meal",
            sourceId: "s-eggs-1",
            title: "Śniadanie 1",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-eggs", name: "Jaja kurze (L)", grams: 110, count: 2, unitLabel: "szt" }],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
          {
            id: "eggs-tue",
            sourceKind: "saved-meal",
            sourceId: "s-eggs-2",
            title: "Śniadanie 2",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-eggs", name: "Jaja kurze (L)", grams: 110, count: 2, unitLabel: "szt" }],
            createdAt: "2026-01-05T08:05:00.000Z",
          },
        ],
      }),
    });

    const eggs = findItem(view, "food-eggs:raw");
    assert.ok(eggs);
    assert.equal(eggs.countablePieces, 4);
    assert.equal(eggs.hasMixedUnknownUnits, false);
    assert.equal(eggs.requiredLabel, "4 pcs (~220 g)");
  });

  it("formats mixed countable and gram entries as '2 pcs + 100 g' without guessing", () => {
    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "apple-meal-1",
            sourceKind: "saved-meal",
            sourceId: "s-apple-1",
            title: "Przekąska",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-apple", name: "Jabłko", grams: 2, count: 2, unitLabel: "piece" }],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
          {
            id: "apple-meal-2",
            sourceKind: "saved-meal",
            sourceId: "s-apple-2",
            title: "Owsianka",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-apple", name: "Jabłko", grams: 100, unitLabel: "g" }],
            createdAt: "2026-01-05T08:05:00.000Z",
          },
        ],
      }),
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

    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "rice-meal-1",
            sourceKind: "saved-meal",
            sourceId: "s-rice-1",
            title: "Obiad 1",
            multiplierLabel: "1 meal",
            ingredients: [
              { foodId: "food-rice", name: "Ryż biały", grams: 100 },
              { foodId: "food-rice", name: "Ryż biały gotowany", grams: 275 },
            ],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
          {
            id: "rice-meal-2",
            sourceKind: "saved-meal",
            sourceId: "s-rice-2",
            title: "Obiad 2",
            multiplierLabel: "1 meal",
            ingredients: [
              { foodId: "food-rice", name: "Ryż biały", grams: 100 },
              { foodId: "food-rice", name: "Ryż biały gotowany", grams: 275 },
            ],
            createdAt: "2026-01-05T08:05:00.000Z",
          },
        ],
      }),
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

  it("ignores Food Log planned and eaten entries (including legacy plan-tagged entries) and accepts omitted entries", () => {
    const legacyPlanEntry = makeEntry({
      id: "legacy-plan-owned",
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
    const eatenEntry = makeEntry({
      id: "eaten-skyr",
      date: "2026-01-06",
      status: "eaten",
      foodId: "food-skyr",
      name: "Skyr naturalny",
      totalGrams: 150,
      amount: 150,
    });

    const viewWithEntries = buildWeeklyShoppingList({
      entries: [legacyPlanEntry, manualPlannedEntry, eatenEntry],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
    });

    assert.equal(viewWithEntries.aisleGroups.length, 0);
    assert.equal(viewWithEntries.mealGroups.length, 0);
    assert.equal(viewWithEntries.summary.totalItems, 0);

    // Omitting `entries` works identically
    const viewWithoutEntries = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
    });
    assert.equal(viewWithoutEntries.aisleGroups.length, 0);
    assert.equal(viewWithoutEntries.summary.totalItems, 0);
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
    const record = makeRecord({
      addedMeals: [
        {
          id: "meal-share-1",
          sourceKind: "saved-meal",
          sourceId: "saved-share",
          title: "Obiad",
          multiplierLabel: "1 meal",
          ingredients: [
            { foodId: "food-chicken", name: "Pierś z kurczaka", grams: 1100 },
            { foodId: "food-skyr", name: "Skyr naturalny", grams: 1540 },
          ],
          createdAt: "2026-01-05T08:00:00.000Z",
        },
      ],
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
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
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

describe("trip snapshots, range isolation, and carry-over", () => {
  it("keeps frozen trip range intact on later days with 0 false spare and 0 no-longer-needed", () => {
    const rangeKey = makeShoppingRangeKey("2026-01-05", "2026-01-11");

    const trip = ShoppingTripRecordSchema.parse({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      listStartedAt: "2026-01-05T08:00:00.000Z",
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
      addedMeals: [
        {
          id: "trip-meal",
          sourceKind: "saved-meal",
          sourceId: "s-trip",
          title: "Meal prep",
          multiplierLabel: "5 meals",
          ingredients: [
            { foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 1000 },
            { foodId: "food-oats", name: "Płatki owsiane", grams: 80 },
          ],
          createdAt: "2026-01-05T08:00:00.000Z",
        },
      ],
      tripsByRange: { [rangeKey]: trip },
    });

    for (const todayDateKey of ["2026-01-07", "2026-01-10"] as const) {
      const view = buildWeeklyShoppingList({
        todayDateKey,
        weekKey: "2026-01-05",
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

  it("captureShoppingStartSnapshot remains backwards-compatible while buildWeeklyShoppingList ignores Food Log entries", () => {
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
      entries: [manualPlanned, unplannedEaten],
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
    });
    assert.deepEqual(snapshot.countedManualEntryIds, ["manual-planned-1"]);

    const manualNowEaten: FoodEntry = { ...manualPlanned, status: "eaten" };
    const view = buildWeeklyShoppingList({
      entries: [manualNowEaten, unplannedEaten],
      todayDateKey: "2026-01-06",
      weekKey: "2026-01-05",
      record: makeRecord({
        rangeStart: "2026-01-05",
        rangeEnd: "2026-01-11",
      }),
    });

    assert.equal(findItem(view, "food-skyr:raw"), undefined);
    assert.equal(view.summary.totalItems, 0);
  });

  it("isolates disjoint trips and preserves acquired state when switching back", () => {
    const monWedKey = makeShoppingRangeKey("2026-01-05", "2026-01-07");
    const record = makeRecord({
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-07",
      addedMeals: [
        {
          id: "chicken-meal",
          sourceKind: "saved-meal",
          sourceId: "s-chicken",
          title: "Kurczak",
          multiplierLabel: "3 meals",
          ingredients: [{ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 540 }],
          createdAt: "2026-01-05T08:00:00.000Z",
        },
      ],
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

    // Switch to Thu–Sun: fresh trip, full 540 g to buy
    const thuSunView = buildWeeklyShoppingList({
      todayDateKey: "2026-01-05",
      weekKey: "2026-01-05",
      rangeStart: "2026-01-08",
      rangeEnd: "2026-01-11",
      record,
    });
    const thuSunChicken = findItem(thuSunView, "food-chicken:raw");
    assert.equal(thuSunChicken?.requiredGrams, 540);
    assert.equal(thuSunChicken?.acquiredGrams, 0);
    assert.equal(thuSunChicken?.status, "to-buy");

    // Switch back to Mon–Wed: 540 g acquired preserved
    const monWedView = buildWeeklyShoppingList({
      todayDateKey: "2026-01-05",
      weekKey: "2026-01-05",
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-07",
      record,
    });
    const monWedChicken = findItem(monWedView, "food-chicken:raw");
    assert.equal(monWedChicken?.requiredGrams, 540);
    assert.equal(monWedChicken?.acquiredGrams, 540);
    assert.equal(monWedChicken?.status, "acquired");
  });

  it("carries over acquired items across overlapping ranges via computeRangeCarryOver", () => {
    const monEntry = makeEntry({
      id: "mon-chicken",
      date: "2026-01-05",
      status: "eaten",
      foodId: "food-chicken",
      totalGrams: 200,
      amount: 200,
    });
    const tueEntry = makeEntry({
      id: "tue-chicken",
      date: "2026-01-06",
      status: "planned",
      foodId: "food-chicken",
      totalGrams: 200,
      amount: 200,
    });
    const wedEntry = makeEntry({
      id: "wed-chicken",
      date: "2026-01-07",
      status: "planned",
      foodId: "food-chicken",
      totalGrams: 200,
      amount: 200,
    });

    const monTueKey = makeShoppingRangeKey("2026-01-05", "2026-01-06");
    const carryResult = computeRangeCarryOver({
      entries: [monEntry, tueEntry, wedEntry],
      tripsByRange: {
        [monTueKey]: {
          rangeStart: "2026-01-05",
          rangeEnd: "2026-01-06",
          listStartedAt: "2026-01-05T08:00:00.000Z",
          countedManualEntryIds: ["mon-chicken", "tue-chicken"],
          acquiredByKey: {
            "food-chicken:raw": {
              grams: 400,
              name: "Pierś z kurczaka bez skóry",
              aisle: "meat-fish",
              coveredDates: ["2026-01-05", "2026-01-06"],
              updatedAt: "2026-01-05T08:10:00.000Z",
            },
          },
          updatedAt: "2026-01-05T08:10:00.000Z",
        },
      },
      targetRangeStart: "2026-01-06",
      targetRangeEnd: "2026-01-07",
      nowIso: "2026-01-06T08:00:00.000Z",
    });

    assert.deepEqual(carryResult.overlappingTripKeys, [monTueKey]);
    assert.ok(carryResult.carriedTrip);
    assert.deepEqual(carryResult.carriedTrip.droppedCoveredDates, ["2026-01-05"]);

    const tueWedKey = makeShoppingRangeKey("2026-01-06", "2026-01-07");
    const view = buildWeeklyShoppingList({
      entries: [monEntry, tueEntry, wedEntry],
      todayDateKey: "2026-01-06",
      weekKey: "2026-01-05",
      rangeStart: "2026-01-06",
      rangeEnd: "2026-01-07",
      record: makeRecord({
        rangeStart: "2026-01-06",
        rangeEnd: "2026-01-07",
        addedMeals: [
          {
            id: "carried-meal",
            sourceKind: "saved-meal",
            sourceId: "s-carried",
            title: "Kurczak",
            multiplierLabel: "3 meals",
            ingredients: [{ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 600 }],
            createdAt: "2026-01-06T08:00:00.000Z",
          },
        ],
        tripsByRange: { [tueWedKey]: carryResult.carriedTrip },
      }),
    });

    // 400 g carried over acquired against 600 g added meal -> need +200 g more (Food Log entries ignored)
    const chicken = findItem(view, "food-chicken:raw");
    assert.ok(chicken);
    assert.equal(chicken.requiredGrams, 600);
    assert.equal(chicken.acquiredGrams, 400);
    assert.equal(chicken.status, "need-more");
    assert.equal(chicken.deltaGrams, 200);
  });
});

describe("edge cases, security, and aisle precision", () => {
  it("formatGramsWithUnit formats integers with commas and sub-1g decimals", () => {
    assert.equal(formatGramsWithUnit(0), "0 g");
    assert.equal(formatGramsWithUnit(0.3), "0.3 g");
    assert.equal(formatGramsWithUnit(0.25), "0.3 g");
    assert.equal(formatGramsWithUnit(1), "1 g");
    assert.equal(formatGramsWithUnit(1250), "1,250 g");
  });

  it("foodId 'constructor' does not crash on prototype lookups", () => {
    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      aisleOverrides: {},
      foodCategoriesById: {},
      record: makeRecord({
        acquiredByKey: {},
        manualItems: [
          {
            id: "proto-1",
            foodId: "constructor",
            name: "Tajemniczy produkt",
            grams: 100,
            aisle: "other",
            checked: false,
            createdAt: "2026-01-05T08:00:00.000Z",
          },
        ],
      }),
    });

    const item = findItem(view, "constructor:raw");
    assert.ok(item);
    assert.equal(item.aisle, "other");
    assert.equal(item.status, "to-buy");
  });

  it("supports < 0.5 g spice acquisition, ignores Food Log quick-add, and maps Polish spices/jarred tomato/jam to pantry-dry", () => {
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
      entries: [quickAddEntry],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "spice-meal",
            sourceKind: "saved-meal",
            sourceId: "s-spice",
            title: "Przyprawy",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-pepper", name: "Pieprz mielony", grams: 0.3 }],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
        ],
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

  it("handles mixed eggs (55 g) + 100 g with hasMixedUnknownUnits=false, and unknown piece weight compares acquired.count", () => {
    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "mixed-meal-1",
            sourceKind: "saved-meal",
            sourceId: "s-mixed-1",
            title: "Śniadanie",
            multiplierLabel: "1 meal",
            ingredients: [
              { foodId: "food-eggs", name: "Jaja kurze (L)", grams: 110, count: 2, unitLabel: "szt" },
              { foodId: "food-bun", name: "Bułka kajzerka", grams: 3, count: 3, unitLabel: "piece" },
            ],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
          {
            id: "mixed-meal-2",
            sourceKind: "saved-meal",
            sourceId: "s-mixed-2",
            title: "Kolacja",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-eggs", name: "Jaja kurze (L)", grams: 100, unitLabel: "g" }],
            createdAt: "2026-01-05T08:05:00.000Z",
          },
        ],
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

  it("keeps spiced meat/dairy/bakery in primary aisles while standalone/ground spices and pantry jars stay pantry-dry", () => {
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

  it("ignores legacy plan-owned entries (planned or eaten) and does not populate hiddenItems from dismissed Food Log items", () => {
    const legacyEntry = makeEntry({
      id: "legacy-plan-0",
      date: "2026-01-05",
      foodId: "food-chicken",
      name: "Chicken breast",
      amount: 100,
      totalGrams: 100,
      status: "planned",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
    });
    const legacyEatenEntry = makeEntry({
      id: "legacy-plan-1",
      date: "2026-01-06",
      foodId: "food-chicken",
      name: "Chicken breast",
      amount: 100,
      totalGrams: 100,
      status: "eaten",
      planWeekKey: "2026-01-05",
      planSlotId: "lunch",
    });

    const view = buildWeeklyShoppingList({
      entries: [legacyEntry, legacyEatenEntry],
      todayDateKey: "2026-01-06",
      weekKey: "2026-01-05",
      record: makeRecord({
        dismissedByKey: {
          "food-chicken:raw": {
            key: "food-chicken:raw",
            name: "Chicken breast",
            aisle: "meat-fish",
            dismissedRequiredGrams: 200,
            reason: "already-have",
            dismissedAt: "2026-01-05T08:00:00.000Z",
          },
        },
      }),
    });

    assert.equal(findItem(view, "food-chicken:raw"), undefined);
    assert.equal(view.hiddenItems.length, 0);
    assert.equal(view.summary.totalItems, 0);
  });
});

describe("Spec 0219 dual views, addedMeals, and dismissedByKey", () => {
  it("validates 0219 schemas (viewMode, addedMeals, dismissedByKey, actor fields)", () => {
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

  it("merges multiple addedMeals, tracks mealContributions, ignores Food Log planned entries, and reopens already-acquired items", () => {
    const ignoredPlannedEntries: FoodEntry[] = [
      makeEntry({
        id: "tom-ignored",
        date: "2026-01-05",
        foodId: "food-tomatoes",
        name: "Pomidory krojone",
        totalGrams: 999,
        amount: 999,
      }),
    ];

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
          id: "added-meal-0",
          sourceKind: "saved-meal",
          sourceId: "saved-shakshuka",
          title: "Szakszuka",
          multiplierLabel: "2 meals",
          ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 500 }],
          createdAt: "2026-01-05T08:00:00.000Z",
        },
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
      entries: ignoredPlannedEntries,
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record,
    });

    const tomatoes = findItem(view, "food-tomatoes:raw");
    assert.ok(tomatoes);
    assert.equal(tomatoes.plannedGrams, 0);
    assert.equal(tomatoes.addedMealGrams, 900);
    assert.equal(tomatoes.addedMealCount, 2);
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
        { sourceKind: "added-meal", title: "Makaron z indykiem", grams: 400 },
        { sourceKind: "added-meal", title: "Szakszuka", grams: 500 },
      ],
    );

    const turkey = findItem(view, "food-turkey:raw");
    assert.ok(turkey);
    assert.equal(turkey.plannedGrams, 0);
    assert.equal(turkey.addedMealGrams, 600);
    assert.equal(turkey.status, "to-buy");
    assert.equal(view.addedMeals.length, 2);
  });

  it("builds By meal groups with bidirectional check-off and partial acquired accounting", () => {
    const addedMeals = [
      {
        id: "added-bf",
        sourceKind: "saved-meal" as const,
        sourceId: "saved-bf",
        title: "Jajecznica",
        multiplierLabel: "2 meals",
        ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400 }],
        createdAt: "2026-01-05T08:00:00.000Z",
      },
      {
        id: "added-lunch",
        sourceKind: "saved-meal" as const,
        sourceId: "saved-lunch",
        title: "Makaron",
        multiplierLabel: "1 meal",
        ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 500 }],
        createdAt: "2026-01-05T08:05:00.000Z",
      },
    ];

    // Case 1: Partially acquired (650 g of 900 g) -> covers Jajecznica (400 g) completely, partially covers Makaron (250 g)
    const partialView = buildWeeklyShoppingList({
      entries: [],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals,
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
    assert.equal(bfGroup.subtitle, "2 meals · Added");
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
      entries: [],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals,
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
    const baseMeal = {
      id: "added-base",
      sourceKind: "saved-meal" as const,
      sourceId: "saved-base",
      title: "Obiad",
      multiplierLabel: "1 meal",
      ingredients: [
        { foodId: "food-cabbage", name: "Red cabbage", grams: 300 },
        { foodId: "food-chicken", name: "Pierś z kurczaka", grams: 400 },
      ],
      createdAt: "2026-01-05T07:30:00.000Z",
    };

    const dismissedRecord = makeRecord({
      addedMeals: [baseMeal],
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
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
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
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: {
        ...dismissedRecord,
        addedMeals: [
          baseMeal,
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

  it("honors acquiredByMealSource so ticking Meal B checks Meal B ONLY and preserves piece labels", () => {
    const view = buildWeeklyShoppingList({
      entries: [],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "meal-a",
            sourceKind: "saved-meal",
            sourceId: "saved-a",
            title: "Meal A",
            multiplierLabel: "1 meal",
            ingredients: [
              { foodId: "food-tomatoes", name: "Pomidory krojone", grams: 500 },
              { foodId: "food-eggs", name: "Jaja kurze", grams: 180, count: 3, unitLabel: "szt." },
            ],
            createdAt: "2026-01-05T08:00:00.000Z",
          },
          {
            id: "meal-b",
            sourceKind: "saved-meal",
            sourceId: "saved-b",
            title: "Meal B",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400 }],
            createdAt: "2026-01-05T08:05:00.000Z",
          },
        ],
        acquiredByKey: {
          "food-tomatoes:raw": {
            grams: 400,
            name: "Pomidory krojone",
            acquiredByMealSource: {
              "added-meal:meal-b": 400,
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

    // Piece label preserved via buildShoppingMealGroups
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
            acquiredByMealSource: { "added-meal:meal-b": 400 },
            updatedAt: "2026-01-05T09:00:00.000Z",
          },
        },
      }).find((g) => g.sourceId === "meal-b")?.items[0]?.checked,
      true,
    );
  });

  it("folds food-search manual items (foodId + grams > 0) into ingredient buckets and keeps free-text manual items standalone", () => {
    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "added-pasta",
            sourceKind: "saved-meal",
            sourceId: "saved-pasta",
            title: "Makaron",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 500 }],
            createdAt: "2026-01-05T07:30:00.000Z",
          },
        ],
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
    assert.equal(tomatoes.plannedGrams, 0);
    assert.equal(tomatoes.addedMealGrams, 800);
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

  it("validates IsoDateTimeSchema, clampTimestampToNow, and preserves mealContributions on hiddenItems", () => {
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

    const view = buildWeeklyShoppingList({
      entries: [],
      todayDateKey: "2026-01-04",
      weekKey: "2026-01-05",
      record: makeRecord({
        addedMeals: [
          {
            id: "added-surowka",
            sourceKind: "saved-meal",
            sourceId: "saved-surowka",
            title: "Surówka",
            multiplierLabel: "1 meal",
            ingredients: [{ foodId: "food-cabbage", name: "Red cabbage", grams: 300 }],
            createdAt: "2026-01-05T07:30:00.000Z",
          },
        ],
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
    assert.equal(view.hiddenItems[0]?.addedMealGrams, 300);
    assert.equal(view.hiddenItems[0]?.mealContributions?.length, 1);
    assert.equal(view.hiddenItems[0]?.mealContributions?.[0]?.title, "Surówka");
  });
});
