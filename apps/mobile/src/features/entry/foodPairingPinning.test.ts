import assert from "node:assert/strict";
import { test } from "node:test";
import type { FoodPairingSuggestion } from "@diana/contracts";
import {
  EMPTY_PAIRING_GRID_PINS,
  mergePinnedPairingSuggestions,
  pinPairingSuggestion,
  type PinnedPairingEntry,
} from "./foodPairingPinning";

function makeSuggestion(id: string, kind: "often_with" | "nutri_booster" = "nutri_booster"): FoodPairingSuggestion {
  return {
    kind,
    food: {
      id,
      name: `Food ${id}`,
      source: "polish-staples",
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    },
    conceptId: `concept.${id}`,
    imageKey: "broccoli",
    servingId: "g",
    amount: 100,
    totalGrams: 100,
    kcal: 100,
    reasonLabel: "+3.0g fiber",
  };
}

test("initial render shows live suggestions in order with count 0", () => {
  const a = makeSuggestion("a");
  const b = makeSuggestion("b");
  const c = makeSuggestion("c");
  const d = makeSuggestion("d");
  const stagedCounts = new Map<string, number>();

  const displayed = mergePinnedPairingSuggestions([a, b, c, d], EMPTY_PAIRING_GRID_PINS.nutriBoosters, 4);
  assert.deepEqual(
    displayed.map((item) => item.food.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(stagedCounts.get("b") ?? 0, 0);
});

test("tapping + pins card in place for 0 -> 1 -> 2 even when live engine excludes it", () => {
  const a = makeSuggestion("a");
  const b = makeSuggestion("b");
  const c = makeSuggestion("c");
  const d = makeSuggestion("d");
  const e = makeSuggestion("e");

  const stagedCounts = new Map<string, number>();
  let pinned: PinnedPairingEntry[] = [];

  // Initial render (count 0)
  const initialDisplayed = mergePinnedPairingSuggestions([a, b, c, d], pinned, 4);
  assert.deepEqual(
    initialDisplayed.map((item) => item.food.id),
    ["a", "b", "c", "d"],
  );

  // First tap on B: stage it (count -> 1), pin at slot 1, engine now excludes B and returns [A, C, D, E]
  stagedCounts.set("b", (stagedCounts.get("b") ?? 0) + 1);
  pinned = pinPairingSuggestion(pinned, b, initialDisplayed);
  const afterFirstTap = mergePinnedPairingSuggestions([a, c, d, e], pinned, 4);
  assert.deepEqual(
    afterFirstTap.map((item) => item.food.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(stagedCounts.get("b"), 1);

  // Second tap on B: stage it again (count -> 2), pinning is idempotent and B remains in slot 1
  stagedCounts.set("b", (stagedCounts.get("b") ?? 0) + 1);
  pinned = pinPairingSuggestion(pinned, b, afterFirstTap);
  assert.equal(pinned.length, 1);
  const afterSecondTap = mergePinnedPairingSuggestions([a, c, d, e], pinned, 4);
  assert.deepEqual(
    afterSecondTap.map((item) => item.food.id),
    ["a", "b", "c", "d"],
  );
  assert.equal(stagedCounts.get("b"), 2);

  // Also works if engine returns empty list after meal already reaches top score
  const afterEmptyLive = mergePinnedPairingSuggestions([], pinned, 4);
  assert.deepEqual(
    afterEmptyLive.map((item) => item.food.id),
    ["b"],
  );
});

test("resetting pins on view change drops previously staged cards from the grid", () => {
  const a = makeSuggestion("a");
  const b = makeSuggestion("b");
  const c = makeSuggestion("c");
  const d = makeSuggestion("d");
  const e = makeSuggestion("e");

  const initialDisplayed = mergePinnedPairingSuggestions([a, b, c, d], [], 4);
  const pinned = pinPairingSuggestion([], b, initialDisplayed);

  // While pinned in the same view, B stays at slot 1
  assert.deepEqual(
    mergePinnedPairingSuggestions([a, c, d, e], pinned, 4).map((item) => item.food.id),
    ["a", "b", "c", "d"],
  );

  // After view change (reset pins to EMPTY_PAIRING_GRID_PINS), grid reflects fresh live suggestions
  const afterReset = mergePinnedPairingSuggestions([a, c, d, e], EMPTY_PAIRING_GRID_PINS.nutriBoosters, 4);
  assert.deepEqual(
    afterReset.map((item) => item.food.id),
    ["a", "c", "d", "e"],
  );
});
