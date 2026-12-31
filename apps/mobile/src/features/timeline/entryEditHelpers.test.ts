import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { roundKcal, roundMacro, type FoodEntry, type ServingOption } from "@diana/contracts";
import {
  buildEntryPortionChips,
  ENTRY_EDIT_MEAL_SCALE_PRESETS,
  findMealGroupSiblings,
  formatEntryDateLabel,
  scaleMacroValueFromRate,
  validateManualEntryEdits,
} from "./entryEditHelpers";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "e1",
    date: "2026-12-30",
    hour: 8,
    foodId: "food-1",
    name: "Hard-boiled eggs",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 130,
    totalGrams: 130,
    kcal: 195,
    protein: 17,
    fat: 14,
    carbs: 2,
    loggedAt: "2026-12-30T08:00:00.000Z",
    ...overrides,
  };
}

describe("ENTRY_EDIT_MEAL_SCALE_PRESETS", () => {
  it("exposes the 7 expected whole-meal scale presets in ascending order", () => {
    assert.deepEqual(
      ENTRY_EDIT_MEAL_SCALE_PRESETS.map((p) => [p.label, p.factor]),
      [
        ["¼×", 0.25],
        ["½×", 0.5],
        ["¾×", 0.75],
        ["1×", 1],
        ["1.25×", 1.25],
        ["1.5×", 1.5],
        ["2×", 2],
      ],
    );
  });
});

describe("buildEntryPortionChips", () => {
  const gramServing: ServingOption = { id: "g", label: "g", grams: 1 };

  it("surfaces natural unit quick-chips plus current amount alongside deduplicated gram presets", () => {
    const eggServing: ServingOption = { id: "egg", label: "1 egg", grams: 50 };
    const chips = buildEntryPortionChips(gramServing, [eggServing, gramServing], 130);

    assert.equal(chips.length, 5);
    assert.deepEqual(
      chips.map((c) => ({ label: c.label, servingId: c.servingId, amount: c.amount, grams: c.grams })),
      [
        { label: "1 egg (50g)", servingId: "g", amount: 50, grams: 50 },
        { label: "2 eggs (100g)", servingId: "g", amount: 100, grams: 100 },
        { label: "130g", servingId: "g", amount: 130, grams: 130 },
        { label: "150g", servingId: "g", amount: 150, grams: 150 },
        { label: "200g", servingId: "g", amount: 200, grams: 200 },
      ],
    );
  });

  it("pluralizes irregular words ending in s like glass", () => {
    const glassServing: ServingOption = { id: "glass", label: "1 glass", grams: 250 };
    const chips = buildEntryPortionChips(gramServing, [glassServing, gramServing], 250);
    assert.equal(chips[0]?.label, "1 glass (250g)");
    assert.equal(chips[1]?.label, "2 glasses (500g)");
  });

  it("does not double-print grams when natural serving label already includes grams", () => {
    const sliceServing: ServingOption = { id: "slice", label: "1 slice (35 g)", grams: 35 };
    const chips = buildEntryPortionChips(gramServing, [sliceServing, gramServing], 70);

    assert.equal(chips[0]?.label, "1 slice (35g)");
    assert.equal(chips[1]?.label, "2 slices (70g)");
    assert.equal(chips[2]?.label, "100g");
    assert.equal(chips[3]?.label, "150g");
    assert.equal(chips[4]?.label, "200g");
    assert.equal(chips.length, 5);
  });

  it("formats non-English or unit-only serving labels cleanly with ×", () => {
    const polishServing: ServingOption = { id: "kromka", label: "kromka (35 g)", grams: 35 };
    const chips = buildEntryPortionChips(gramServing, [polishServing, gramServing], 100);

    assert.equal(chips[0]?.label, "1 × kromka (35g)");
    assert.equal(chips[1]?.label, "2 × kromka (70g)");
  });

  it("returns standard gram presets when no natural serving option exists", () => {
    const chips = buildEntryPortionChips(gramServing, [gramServing], 130);
    assert.deepEqual(
      chips.map((c) => ({ label: c.label, amount: c.amount, grams: c.grams })),
      [
        { label: "50g", amount: 50, grams: 50 },
        { label: "100g", amount: 100, grams: 100 },
        { label: "150g", amount: 150, grams: 150 },
        { label: "200g", amount: 200, grams: 200 },
        { label: "250g", amount: 250, grams: 250 },
      ],
    );
  });

  it("returns multiplier presets when a non-gram serving is active", () => {
    const eggServing: ServingOption = { id: "egg", label: "1 egg", grams: 50 };
    const chips = buildEntryPortionChips(eggServing, [eggServing, gramServing], 2);
    assert.deepEqual(
      chips.map((c) => ({ label: c.label, servingId: c.servingId, amount: c.amount, grams: c.grams })),
      [
        { label: "0.5×", servingId: "egg", amount: 0.5, grams: 25 },
        { label: "1×", servingId: "egg", amount: 1, grams: 50 },
        { label: "1.5×", servingId: "egg", amount: 1.5, grams: 75 },
        { label: "2×", servingId: "egg", amount: 2, grams: 100 },
        { label: "3×", servingId: "egg", amount: 3, grams: 150 },
      ],
    );
  });
});

describe("findMealGroupSiblings", () => {
  it("matches siblings on the same date and hour by trimmed mealLabel", () => {
    const e1 = makeEntry({ id: "e1", mealLabel: "Breakfast Plate" });
    const e2 = makeEntry({ id: "e2", mealLabel: "  Breakfast Plate  " });
    const otherHour = makeEntry({ id: "e3", hour: 12, mealLabel: "Breakfast Plate" });
    const otherDate = makeEntry({ id: "e4", date: "2026-12-29", mealLabel: "Breakfast Plate" });
    const otherLabel = makeEntry({ id: "e5", mealLabel: "Snack" });

    const siblings = findMealGroupSiblings([e1, e2, otherHour, otherDate, otherLabel], e1);
    assert.deepEqual(
      siblings.map((e) => e.id),
      ["e1", "e2"],
    );
  });

  it("matches siblings on the same date and hour by photoId", () => {
    const e1 = makeEntry({ id: "e1", photoId: "photo-1" });
    const e2 = makeEntry({ id: "e2", photoId: "photo-1" });
    const e3 = makeEntry({ id: "e3", photoId: "photo-2" });

    const siblings = findMealGroupSiblings([e1, e2, e3], e1);
    assert.deepEqual(
      siblings.map((e) => e.id),
      ["e1", "e2"],
    );
  });

  it("returns empty array when target has neither mealLabel nor photoId", () => {
    const e1 = makeEntry({ id: "e1", mealLabel: "   " });
    const e2 = makeEntry({ id: "e2", mealLabel: "   " });
    assert.deepEqual(findMealGroupSiblings([e1, e2], e1), []);
  });

  it("does not mix planned and eaten entries with the same mealLabel and hour", () => {
    const eaten1 = makeEntry({ id: "e1", mealLabel: "Breakfast Plate", status: "eaten" });
    const eaten2 = makeEntry({ id: "e2", mealLabel: "Breakfast Plate", status: "eaten" });
    const planned = makeEntry({ id: "p1", mealLabel: "Breakfast Plate", status: "planned" });

    const siblings = findMealGroupSiblings([eaten1, eaten2, planned], eaten1);
    assert.deepEqual(
      siblings.map((e) => e.id),
      ["e1", "e2"],
    );
    assert.deepEqual(findMealGroupSiblings([eaten1, eaten2, planned], planned), []);
  });

  it("returns empty array when fewer than 2 entries match", () => {
    const e1 = makeEntry({ id: "e1", mealLabel: "Solo Meal", photoId: "photo-solo" });
    const e2 = makeEntry({ id: "e2", mealLabel: "Different Meal" });
    assert.deepEqual(findMealGroupSiblings([e1, e2], e1), []);
  });
});

describe("formatEntryDateLabel", () => {
  it("returns Today, Yesterday, and Tomorrow for relative dates", () => {
    assert.equal(formatEntryDateLabel("2026-12-31", "2026-12-31"), "Today");
    assert.equal(formatEntryDateLabel("2026-12-30", "2026-12-31"), "Yesterday");
    assert.equal(formatEntryDateLabel("2027-01-01", "2026-12-31"), "Tomorrow");
  });

  it("formats other dates as short weekday, day, and month", () => {
    assert.equal(formatEntryDateLabel("2026-12-29", "2026-12-31"), "Tue 29 Dec");
    assert.equal(formatEntryDateLabel("2026-01-05", "2026-12-31"), "Mon 5 Jan");
  });
});

describe("validateManualEntryEdits", () => {
  it("validates and parses valid edits including comma decimals and zero values", () => {
    const res = validateManualEntryEdits({
      name: "  Scrambled eggs with butter  ",
      kcalText: "260",
      proteinText: "16,4",
      fatText: "20.1",
      carbsText: "0",
    });

    assert.equal(res.valid, true);
    assert.equal(res.nameError, undefined);
    assert.equal(res.macroError, undefined);
    assert.deepEqual(res.parsed, {
      name: "Scrambled eggs with butter",
      kcal: 260,
      protein: 16.4,
      fat: 20.1,
      carbs: 0,
    });
  });

  it("rejects empty or whitespace-only name", () => {
    const res = validateManualEntryEdits({
      name: "   ",
      kcalText: "200",
      proteinText: "10",
      fatText: "5",
      carbsText: "20",
    });
    assert.equal(res.valid, false);
    assert.ok(res.nameError);
    assert.equal(res.macroError, undefined);
    assert.equal(res.parsed, null);
  });

  it("rejects negative, empty, scientific, hex, over-max, or non-numeric macro fields", () => {
    for (const badField of [
      { kcalText: "-10" },
      { proteinText: "abc" },
      { fatText: "" },
      { carbsText: "NaN" },
      { kcalText: "Infinity" },
      { proteinText: "1e308" },
      { kcalText: "0x10" },
      { kcalText: "30000" },
      { proteinText: "6000" },
    ]) {
      const res = validateManualEntryEdits({
        name: "Eggs",
        kcalText: "200",
        proteinText: "15",
        fatText: "10",
        carbsText: "2",
        ...badField,
      });
      assert.equal(res.valid, false);
      assert.equal(res.nameError, undefined);
      assert.ok(res.macroError);
      assert.equal(res.parsed, null);
    }
  });
});

describe("scaleMacroValueFromRate", () => {
  it("scales proportionally from the edited value and grams using the provided rounder", () => {
    assert.equal(scaleMacroValueFromRate(260, 130, 195, roundKcal), 390);
    assert.equal(scaleMacroValueFromRate(16, 130, 65, roundMacro), 8);
    assert.equal(scaleMacroValueFromRate(17, 100, 150, roundMacro), 25.5);
  });

  it("falls back to rounded editedValue when editedGrams <= 0", () => {
    assert.equal(scaleMacroValueFromRate(260.4, 0, 150, roundKcal), 260);
    assert.equal(scaleMacroValueFromRate(16.24, -10, 150, roundMacro), 16.2);
  });
});
