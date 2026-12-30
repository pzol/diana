import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry, FoodPhoto } from "@diana/contracts";
import { buildDeleteMealConfirmation, formatDeleteUndoLabel, prepareDeleteSnapshot } from "./mealDeleteHelpers";

function makeEntry(overrides: Partial<FoodEntry> & { id: string; name: string }): FoodEntry {
  return {
    date: "2026-12-30",
    hour: 13,
    foodId: `food-${overrides.id}`,
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: 100,
    protein: 10,
    fat: 5,
    carbs: 10,
    status: "eaten",
    loggedAt: "2026-12-30T13:00:00.000Z",
    ...overrides,
  };
}

function makePhoto(id: string): FoodPhoto {
  return {
    id,
    date: "2026-12-30",
    mimeType: "image/jpeg",
    imageBase64: "abc",
    width: 640,
    height: 480,
    createdAt: "2026-12-30T13:00:00.000Z",
  };
}

describe("prepareDeleteSnapshot", () => {
  it("returns the photo for a single deleted entry", () => {
    const e1 = makeEntry({ id: "e1", name: "Omelette", photoId: "p1" });
    const e2 = makeEntry({ id: "e2", name: "Coffee", hour: 9 });
    const p1 = makePhoto("p1");
    const p2 = makePhoto("p2");

    const result = prepareDeleteSnapshot([e1, e2], [p1, p2], ["e1"]);
    assert.deepEqual(result, { entries: [e1], photos: [p1] });
  });

  it("returns a shared photo once when deleting a multi-item meal", () => {
    const e1 = makeEntry({ id: "e1", name: "Omelette", photoId: "p1" });
    const e2 = makeEntry({ id: "e2", name: "Bread", photoId: "p1" });
    const e3 = makeEntry({ id: "e3", name: "Salad", photoId: "p2" });
    const p1 = makePhoto("p1");
    const p2 = makePhoto("p2");

    const result = prepareDeleteSnapshot([e1, e2, e3], [p1, p2], ["e1", "e2", "e3"]);
    assert.deepEqual(result, { entries: [e1, e2, e3], photos: [p1, p2] });
  });

  it("excludes photos still referenced by a remaining entry", () => {
    const e1 = makeEntry({ id: "e1", name: "Omelette", photoId: "p1" });
    const e2 = makeEntry({ id: "e2", name: "Leftover omelette", hour: 19, photoId: "p1" });
    const e3 = makeEntry({ id: "e3", name: "Salad", photoId: "p2" });
    const p1 = makePhoto("p1");
    const p2 = makePhoto("p2");

    const result = prepareDeleteSnapshot([e1, e2, e3], [p1, p2], ["e1", "e3"]);
    assert.deepEqual(result, { entries: [e1, e3], photos: [p2] });
  });

  it("returns empty entries and photos on repeated delete (already removed IDs)", () => {
    const e2 = makeEntry({ id: "e2", name: "Coffee", hour: 9 });
    const p1 = makePhoto("p1");

    const result = prepareDeleteSnapshot([e2], [p1], ["e1"]);
    assert.deepEqual(result, { entries: [], photos: [] });
  });

  it("resolves live entries from the latest snapshot rather than stale render data", () => {
    const updated = makeEntry({ id: "e1", name: "Updated Omelette", amount: 150 });
    const result = prepareDeleteSnapshot([updated], [], ["e1"]);
    assert.deepEqual(result, { entries: [updated], photos: [] });
  });
});

describe("buildDeleteMealConfirmation", () => {
  it("uses trimmed mealLabel when provided", () => {
    const items = [makeEntry({ id: "e1", name: "Omelette" }), makeEntry({ id: "e2", name: "Bread" })];
    const dialog = buildDeleteMealConfirmation({
      hour: 13,
      items,
      totalKcal: 1035,
      mealLabel: "  Spanish Lunch  ",
    });

    assert.deepEqual(dialog, {
      title: "Delete Spanish Lunch (13:00)?",
      message: "Remove all 2 items (1 035 kcal)?",
      confirmLabel: "Delete meal",
    });
  });

  it("falls back to hour meal title when mealLabel is omitted or blank", () => {
    const items = [
      makeEntry({ id: "e1", name: "Oats" }),
      makeEntry({ id: "e2", name: "Milk" }),
      makeEntry({ id: "e3", name: "Berries" }),
    ];
    const dialog = buildDeleteMealConfirmation({
      hour: 8,
      items,
      totalKcal: 487.4,
      mealLabel: "   ",
    });

    assert.deepEqual(dialog, {
      title: "Delete 08:00 meal?",
      message: "Remove all 3 items (487 kcal)?",
      confirmLabel: "Delete meal",
    });
  });
});

describe("formatDeleteUndoLabel", () => {
  it("formats a single deleted item by name with or without hour", () => {
    const entry = makeEntry({ id: "e1", name: "Spanish Omelette" });
    assert.equal(formatDeleteUndoLabel([entry]), "Deleted Spanish Omelette");
    assert.equal(formatDeleteUndoLabel([entry], 13), "Deleted Spanish Omelette");
  });

  it("formats multiple deleted items with hour", () => {
    const entries = [makeEntry({ id: "e1", name: "A" }), makeEntry({ id: "e2", name: "B" })];
    assert.equal(formatDeleteUndoLabel(entries, 13), "Deleted 2 items from 13:00");
  });

  it("formats multiple deleted items without hour", () => {
    const entries = [
      makeEntry({ id: "e1", name: "A" }),
      makeEntry({ id: "e2", name: "B" }),
      makeEntry({ id: "e3", name: "C" }),
    ];
    assert.equal(formatDeleteUndoLabel(entries), "Deleted 3 items");
  });
});
