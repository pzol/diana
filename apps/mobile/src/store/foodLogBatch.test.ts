import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  POLISH_FOOD_STAPLES,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type ParsedMacroFactorRow,
  type RecentFood,
} from "@diana/contracts";
import {
  MAX_RECENTS,
  createInitialFoodLogState,
  importMacroFactorRows,
  logFoodItem,
  logMealBatch,
  logQuickAdd,
  type FoodLogState,
  type StagedMealItem,
} from "./foodLogEngine";

/** Reference: the pre-batching sequential recents upsert (find/filter/sort/slice per touch). */
function refUpsert(
  recents: readonly RecentFood[],
  food: FoodItem,
  servingId: string,
  amount: number,
  nowIso: string,
): RecentFood[] {
  const existing = recents.find((r) => r.food.id === food.id);
  const keep = existing ? existing.lastUsedAt.localeCompare(nowIso) > 0 : false;
  const next: RecentFood =
    keep && existing
      ? { ...existing, useCount: existing.useCount + 1 }
      : {
          food,
          lastServingId: servingId,
          lastAmount: amount,
          lastUsedAt: nowIso,
          useCount: (existing?.useCount ?? 0) + 1,
        };
  const rest = recents.filter((r) => r.food.id !== food.id);
  return [next, ...rest].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt)).slice(0, MAX_RECENTS);
}

/** Reference: the pre-batching logMealBatch (one logFoodItem/logQuickAdd per item, then tag). */
function refLogMealBatch(
  state: FoodLogState,
  input: {
    date: string;
    hour: Hour;
    items: readonly StagedMealItem[];
    mealId: string;
    mealLabel?: string;
    nowIso: string;
  },
): { state: FoodLogState; entries: FoodEntry[] } {
  const baseMs = Date.parse(input.nowIso);
  let next = state;
  const created: FoodEntry[] = [];
  input.items.forEach((item, index) => {
    const nowIso = new Date(baseMs + index).toISOString();
    const res =
      item.kind === "food"
        ? logFoodItem(next, {
            food: item.food,
            date: input.date,
            hour: input.hour,
            servingId: item.servingId,
            amount: item.amount,
            nowIso,
          })
        : logQuickAdd(next, {
            date: input.date,
            hour: input.hour,
            kcal: item.kcal,
            protein: item.protein,
            fat: item.fat,
            carbs: item.carbs,
            name: item.name,
            nowIso,
          });
    const tagged: FoodEntry = {
      ...res.entry,
      mealId: input.mealId,
      ...(input.mealLabel ? { mealLabel: input.mealLabel } : {}),
    };
    next = { ...res.state, entries: res.state.entries.map((e) => (e.id === res.entry.id ? tagged : e)) };
    created.push(tagged);
  });
  return { state: next, entries: created };
}

const withoutId = (e: FoodEntry): FoodEntry => ({ ...e, id: "" });

describe("logMealBatch batching parity", () => {
  const foods = POLISH_FOOD_STAPLES.slice(0, 6);
  const [f0, f1, f2, f3] = foods as [FoodItem, FoodItem, FoodItem, FoodItem];

  function seededState(): FoodLogState {
    let state = createInitialFoodLogState();
    // Existing log + recents, including one recent with a newer timestamp than the batch and one tie.
    state = logFoodItem(state, { food: f1, date: "2026-12-19", hour: 8, nowIso: "2026-12-25T12:00:00.000Z" }).state;
    state = logFoodItem(state, { food: f2, date: "2026-12-19", hour: 9, nowIso: "2026-12-20T12:00:00.001Z" }).state;
    state = logFoodItem(state, { food: f3, date: "2026-12-19", hour: 10, nowIso: "2026-12-01T00:00:00.000Z" }).state;
    state = logQuickAdd(state, { date: "2026-12-19", hour: 11, kcal: 300, nowIso: "2026-12-02T00:00:00.000Z" }).state;
    return state;
  }

  test("produces identical entries, mealId/mealLabel tagging and recents as sequential logging", () => {
    const items: StagedMealItem[] = [
      { kind: "food", key: "a", food: f0, servingId: f0.defaultServingId, amount: 2 },
      { kind: "food", key: "b", food: f1, servingId: f1.defaultServingId, amount: 1 },
      { kind: "quick", key: "c", kcal: 120, protein: 0, fat: 13, carbs: 0, name: "Oliwa" },
      { kind: "food", key: "d", food: f2, servingId: f2.defaultServingId, amount: 0 },
      { kind: "food", key: "e", food: f0, servingId: "does-not-exist", amount: 3 },
      { kind: "quick", key: "f", kcal: 300, protein: 0, fat: 0, carbs: 0 },
    ];
    const input = {
      date: "2026-12-20",
      hour: 13 as Hour,
      items,
      mealId: "meal-fixed",
      mealLabel: "Obiad",
      nowIso: "2026-12-20T12:00:00.000Z",
    };
    const base = seededState();
    const actual = logMealBatch(base, { ...input, mealLabel: "  Obiad  " });
    const expected = refLogMealBatch(base, input);

    assert.deepEqual(actual.entries.map(withoutId), expected.entries.map(withoutId));
    assert.ok(actual.entries.every((e) => e.mealId === "meal-fixed" && e.mealLabel === "Obiad"));
    assert.equal(actual.state.entries.length, base.entries.length + items.length);
    assert.deepEqual(actual.state.entries.slice(0, base.entries.length), base.entries);
    assert.deepEqual(actual.state.entries.slice(base.entries.length), actual.entries);
    assert.deepEqual(actual.state.recents, expected.state.recents);
    assert.equal(base.entries.length, 4, "input state is not mutated");
  });

  test("omits mealLabel when blank", () => {
    const { entries } = logMealBatch(createInitialFoodLogState(), {
      date: "2026-12-20",
      hour: 8,
      mealLabel: "   ",
      items: [{ kind: "food", key: "a", food: f0, servingId: f0.defaultServingId, amount: 1 }],
    });
    assert.ok(entries[0]?.mealId);
    assert.equal("mealLabel" in entries[0]!, false);
  });
});

describe("importMacroFactorRows batched recents parity", () => {
  function makeRows(count: number, distinct: number): ParsedMacroFactorRow[] {
    const rows: ParsedMacroFactorRow[] = [];
    for (let i = 0; i < count; i += 1) {
      const hour = (6 + (i % 14)) as Hour;
      rows.push({
        date: `2026-11-${String(1 + (i % 9)).padStart(2, "0")}`,
        time: `${String(hour).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`,
        hour,
        name: `Food ${(i * 13) % distinct}`,
        servingLabel: i % 3 === 0 ? "g" : "porcja",
        amount: 1 + (i % 4),
        servingGrams: i % 3 === 0 ? 1 : 50,
        totalGrams: 100,
        kcal: 150 + (i % 11),
        fat: 3,
        carbs: 20,
        protein: 8,
      });
    }
    return rows;
  }

  /** Re-derives the expected recents by running the old sequential upsert over the imported entries. */
  function expectedRecents(base: readonly RecentFood[], imported: readonly FoodEntry[], result: FoodLogState) {
    let recents = [...base];
    for (const entry of imported) {
      // Foods evicted past MAX_RECENTS are absent from the result; only their id matters for ordering.
      const food = result.recents.find((r) => r.food.id === entry.foodId)?.food ?? ({ id: entry.foodId } as FoodItem);
      recents = refUpsert(recents, food, entry.servingId, entry.amount, entry.loggedAt);
    }
    return recents;
  }

  function seededState(): FoodLogState {
    let state = createInitialFoodLogState();
    // A recent with a timestamp newer than every imported row, plus older recents that imports outrank.
    state = logQuickAdd(state, { date: "2026-12-24", hour: 8, kcal: 500, nowIso: "2026-12-24T08:00:00.000Z" }).state;
    for (const food of POLISH_FOOD_STAPLES.slice(0, 5)) {
      state = logFoodItem(state, { food, date: "2026-10-01", hour: 9, nowIso: "2026-10-01T09:00:00.000Z" }).state;
    }
    return state;
  }

  for (const mode of ["merge", "clear-imported-days", "clear-all"] as const) {
    test(`matches sequential recents ordering and details (${mode})`, () => {
      const base = seededState();
      const rows = makeRows(300, 40);
      const { state, importedCount } = importMacroFactorRows(base, rows, mode);
      assert.equal(importedCount, rows.length);
      const imported = state.entries.filter((e) => e.id.startsWith("imp-"));
      const baseRecents = mode === "clear-all" ? [] : base.recents;
      assert.deepEqual(state.recents, expectedRecents(baseRecents, imported, state));
      assert.ok(state.recents.length <= MAX_RECENTS);
    });
  }

  test("keeps sequential ordering when distinct foods exceed MAX_RECENTS", () => {
    const base = seededState();
    const rows = makeRows(600, 150);
    const { state } = importMacroFactorRows(base, rows, "merge");
    const imported = state.entries.filter((e) => e.id.startsWith("imp-"));
    const expected = expectedRecents(base.recents, imported, state);
    assert.equal(state.recents.length, MAX_RECENTS);
    assert.deepEqual(
      state.recents.map((r) => [r.food.id, r.lastUsedAt, r.lastServingId, r.lastAmount]),
      expected.map((r) => [r.food.id, r.lastUsedAt, r.lastServingId, r.lastAmount]),
    );
  });

  test("leaves recents untouched when merge skips every row", () => {
    const rows = makeRows(10, 10);
    const first = importMacroFactorRows(createInitialFoodLogState(), rows, "clear-all").state;
    const second = importMacroFactorRows(first, rows, "merge");
    assert.equal(second.importedCount, 0);
    assert.deepEqual(second.state.recents, first.recents);
  });
});
