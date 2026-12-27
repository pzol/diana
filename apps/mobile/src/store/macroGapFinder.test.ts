import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { POLISH_FOOD_STAPLES, type SavedMeal } from "@diana/contracts";
import { createInitialFoodLogState, logFoodItem, logQuickAdd, saveMeal, updateTargets } from "./foodLogEngine";
import { findMacroGapSuggestions } from "./macroGapFinder";

describe("findMacroGapSuggestions", () => {
  test("recommends high-protein recent foods and saved meals that fit remaining calories", () => {
    let state = updateTargets(createInitialFoodLogState(), { kcal: 2000, protein: 160, fat: 65, carbs: 195 });
    // User already ate 1600 kcal with 115g protein -> 400 kcal & 45g protein left.
    state = logQuickAdd(state, { date: "2026-12-25", hour: 13, kcal: 1600, protein: 115, fat: 55, carbs: 160 }).state;

    // Add a lean high-protein food (skyr or chicken) and a calorie-dense food to recents
    const leanFood = POLISH_FOOD_STAPLES.find((f) => f.per100g.protein >= 10 && f.per100g.kcal <= 170)!;
    assert.ok(leanFood);
    state = logFoodItem(state, { food: leanFood, date: "2026-12-24", hour: 8, amount: 1 }).state;

    const heavyMeal: SavedMeal = {
      id: "meal-heavy",
      title: "Giant Pizza",
      typicalHour: 19,
      updatedAt: "2026-12-24T19:00:00.000Z",
      items: [
        {
          id: "i1",
          foodId: "custom-pizza",
          name: "Pizza",
          source: "custom",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 400,
          totalGrams: 400,
          kcal: 1100,
          protein: 45,
          fat: 44,
          carbs: 130,
        },
      ],
    };
    const fittingMeal: SavedMeal = {
      id: "meal-fit",
      title: "Protein Bowl",
      typicalHour: 19,
      updatedAt: "2026-12-24T19:00:00.000Z",
      items: [
        {
          id: "i2",
          foodId: "custom-bowl",
          name: "Twaróg + Skyr",
          source: "custom",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 300,
          totalGrams: 300,
          kcal: 340,
          protein: 44,
          fat: 6,
          carbs: 26,
        },
      ],
    };
    state = saveMeal(saveMeal(state, heavyMeal), fittingMeal);

    const res = findMacroGapSuggestions({ state, date: "2026-12-25", filter: "all", limit: 8 });
    assert.equal(res.overKcal, false);
    assert.equal(res.remaining.kcal, 400);
    assert.equal(res.remaining.protein, 45);
    assert.ok(res.suggestions.length > 0);

    // Heavy meal (1100 kcal) must be filtered out; fitting saved meal (340 kcal, 44g P) should appear near top
    assert.ok(!res.suggestions.some((s) => s.title === "Giant Pizza"));
    assert.ok(res.suggestions.some((s) => s.title === "Protein Bowl"));

    // Meals-only filter returns only saved/frequent meals
    const mealsOnly = findMacroGapSuggestions({ state, date: "2026-12-25", filter: "meals" });
    assert.equal(mealsOnly.suggestions.length, 1);
    assert.equal(mealsOnly.suggestions[0]?.title, "Protein Bowl");

    // High-protein filter enforces >= 15g protein
    const highProtein = findMacroGapSuggestions({ state, date: "2026-12-25", filter: "high-protein" });
    assert.ok(highProtein.suggestions.length > 0);
    for (const s of highProtein.suggestions) {
      assert.ok(s.macros.protein >= 15);
    }
  });

  test("marks overKcal when daily calorie target is already met", () => {
    let state = updateTargets(createInitialFoodLogState(), { kcal: 2000, protein: 160, fat: 65, carbs: 195 });
    state = logQuickAdd(state, { date: "2026-12-25", hour: 19, kcal: 2050, protein: 140, fat: 70, carbs: 210 }).state;

    const res = findMacroGapSuggestions({ state, date: "2026-12-25" });
    assert.equal(res.overKcal, true);
    assert.equal(res.remaining.kcal, 0);
    assert.equal(res.remaining.protein, 20);
  });

  test("resolves per-date shifted targets when dayBudgetSchedule is active", () => {
    let state = updateTargets(createInitialFoodLogState(), {
      kcal: 2100,
      protein: 160,
      fat: 70,
      carbs: 208,
      dayBudgetSchedule: { mode: "higher-weekends" },
    });
    // 2026-12-14 is Monday (1911 kcal), 2026-12-19 is Saturday (2352 kcal)
    state = logQuickAdd(state, { date: "2026-12-14", hour: 12, kcal: 1000, protein: 80, fat: 30, carbs: 100 }).state;
    state = logQuickAdd(state, { date: "2026-12-19", hour: 12, kcal: 1000, protein: 80, fat: 30, carbs: 100 }).state;

    const mon = findMacroGapSuggestions({ state, date: "2026-12-14" });
    const sat = findMacroGapSuggestions({ state, date: "2026-12-19" });

    assert.equal(mon.remaining.kcal, 911);
    assert.equal(mon.remaining.protein, 80);
    assert.equal(sat.remaining.kcal, 1352);
    assert.equal(sat.remaining.protein, 80);
  });

  test("computes remaining fiber budget and ranks high-fiber foods/meals in fiber filter", () => {
    let state = updateTargets(createInitialFoodLogState(), {
      kcal: 2000,
      protein: 150,
      fat: 65,
      carbs: 205,
      fiber: 32,
    });
    // User ate 1500 kcal with 10g fiber -> 500 kcal & 22g fiber remaining
    state = logQuickAdd(state, {
      date: "2026-12-25",
      hour: 13,
      kcal: 1500,
      protein: 120,
      fat: 50,
      carbs: 150,
      fiber: 10,
    }).state;

    const highFiberMeal: SavedMeal = {
      id: "meal-oats",
      title: "Berry Oats",
      typicalHour: 8,
      updatedAt: "2026-12-24T08:00:00.000Z",
      items: [
        {
          id: "i-oats",
          foodId: "custom-oats",
          name: "Oats + Raspberries",
          source: "custom",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 200,
          totalGrams: 200,
          kcal: 320,
          protein: 11,
          fat: 5,
          carbs: 56,
          fiber: 12,
        },
      ],
    };
    const lowFiberMeal: SavedMeal = {
      id: "meal-shake",
      title: "Whey Shake",
      typicalHour: 16,
      updatedAt: "2026-12-24T16:00:00.000Z",
      items: [
        {
          id: "i-shake",
          foodId: "custom-whey",
          name: "Whey Isolate",
          source: "custom",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 40,
          totalGrams: 40,
          kcal: 150,
          protein: 32,
          fat: 1,
          carbs: 2,
          fiber: 0,
        },
      ],
    };
    state = saveMeal(saveMeal(state, highFiberMeal), lowFiberMeal);

    const fiberRes = findMacroGapSuggestions({ state, date: "2026-12-25", filter: "fiber", limit: 10 });
    assert.equal(fiberRes.remaining.fiber, 22);
    assert.ok(fiberRes.suggestions.length > 0);
    assert.ok(fiberRes.suggestions.some((s) => s.title === "Berry Oats"));
    assert.ok(!fiberRes.suggestions.some((s) => s.title === "Whey Shake"));
    for (const s of fiberRes.suggestions) {
      assert.ok((s.macros.fiber ?? 0) >= 3);
      assert.match(s.reason, /fiber/i);
    }
  });
});
