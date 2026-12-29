import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  BUNDLED_FOOD_GRAPH_SNAPSHOT,
  mergeFoodGraphOverlay,
  suggestFoodPairings,
  type PairingContextItem,
} from "./foodGraph";
import { ALLERGEN_IDS, HEALTH_PROFILE_IDS, inferFoodHealthMetadata, resolveActiveAllergenSet } from "./healthProfiles";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import type { FoodEntry, HealthPreferences, NutriScoreGrade } from "./schemas";

const GRADE_RANK: Readonly<Record<NutriScoreGrade, number>> = {
  E: 0,
  D: 1,
  C: 2,
  B: 3,
  A: 4,
};

const stapleArb = fc.constantFrom(...POLISH_FOOD_STAPLES);

const contextItemsArb: fc.Arbitrary<PairingContextItem[]> = fc
  .array(
    fc.record({
      food: stapleArb,
      amount: fc.integer({ min: 30, max: 250 }),
    }),
    { minLength: 1, maxLength: 3 },
  )
  .map((items) => {
    const seen = new Set<string>();
    const out: PairingContextItem[] = [];
    for (const item of items) {
      if (seen.has(item.food.id)) continue;
      seen.add(item.food.id);
      out.push({ food: item.food, servingId: "g", amount: item.amount });
    }
    return out;
  });

const entriesArb: fc.Arbitrary<FoodEntry[]> = fc
  .array(
    fc.record({
      food: stapleArb,
      dayOffset: fc.integer({ min: 0, max: 20 }),
      hour: fc.integer({ min: 7, max: 21 }),
    }),
    { minLength: 0, maxLength: 12 },
  )
  .map((rows) =>
    rows.map((row, idx) => {
      const day = String(1 + (row.dayOffset % 28)).padStart(2, "0");
      const date = `2026-12-${day}`;
      return {
        id: `entry-${idx}`,
        date,
        hour: row.hour,
        foodId: row.food.id,
        name: row.food.name,
        source: row.food.source,
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 100,
        totalGrams: 100,
        kcal: row.food.per100g.kcal,
        protein: row.food.per100g.protein,
        fat: row.food.per100g.fat,
        carbs: row.food.per100g.carbs,
        loggedAt: `${date}T${String(row.hour).padStart(2, "0")}:00:00.000Z`,
      };
    }),
  );

const healthPrefsArb: fc.Arbitrary<HealthPreferences> = fc.record({
  enabledProfiles: fc.subarray([...HEALTH_PROFILE_IDS], { maxLength: 2 }),
  enabledAllergens: fc.subarray([...ALLERGEN_IDS], { maxLength: 3 }),
});

describe("foodGraph properties", () => {
  test("suggestFoodPairings guarantees deduplication, non-overlap, strict Nutri-Score boost, allergen safety, and determinism", () => {
    fc.assert(
      fc.property(
        contextItemsArb,
        entriesArb,
        fc.constantFrom("satiety" as const, "nutriscore-2023" as const, "off" as const),
        healthPrefsArb,
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 4 }),
        (contextItems, entries, nutriScoreSystem, healthPreferences, maxOftenWith, maxBoosters) => {
          const input = {
            contextItems,
            entries,
            catalogFoods: POLISH_FOOD_STAPLES,
            nutriScoreSystem,
            healthPreferences,
            nowDate: "2026-12-29",
            maxOftenWith,
            maxBoosters,
          };

          const r1 = suggestFoodPairings(input);
          const r2 = suggestFoodPairings(input);
          assert.deepEqual(r1, r2);

          assert.ok(r1.oftenWith.length <= maxOftenWith);
          assert.ok(r1.nutriBoosters.length <= maxBoosters);

          const contextIds = new Set(contextItems.map((i) => i.food.id));
          const oftenIds = new Set<string>();
          for (const item of r1.oftenWith) {
            assert.ok(!contextIds.has(item.food.id), `oftenWith leaked context food ${item.food.id}`);
            assert.ok(!oftenIds.has(item.food.id), `duplicate oftenWith food ${item.food.id}`);
            oftenIds.add(item.food.id);
          }

          if (nutriScoreSystem === "off" || r1.currentMealNutriScore === null) {
            assert.equal(r1.nutriBoosters.length, 0);
            return;
          }

          const activeAllergens = resolveActiveAllergenSet(healthPreferences);

          const boosterIds = new Set<string>();
          const current = r1.currentMealNutriScore;

          for (const booster of r1.nutriBoosters) {
            assert.ok(!contextIds.has(booster.food.id), `booster leaked context food ${booster.food.id}`);
            assert.ok(!oftenIds.has(booster.food.id), `booster overlapped oftenWith ${booster.food.id}`);
            assert.ok(!boosterIds.has(booster.food.id), `duplicate booster ${booster.food.id}`);
            boosterIds.add(booster.food.id);

            // Allergen & trace safety
            const meta = inferFoodHealthMetadata(booster.food);
            for (const allergen of meta.allergens ?? []) {
              assert.ok(
                !activeAllergens.has(allergen),
                `booster ${booster.food.id} contains enabled allergen ${allergen}`,
              );
            }
            for (const trace of meta.traces ?? []) {
              assert.ok(
                !activeAllergens.has(trace),
                `booster ${booster.food.id} contains enabled allergen trace ${trace}`,
              );
            }

            // Strict Nutri-Score improvement
            assert.ok(booster.projectedNutriScore !== null && booster.projectedNutriScore !== undefined);
            const projected = booster.projectedNutriScore;
            const gradeDelta = GRADE_RANK[projected.grade] - GRADE_RANK[current.grade];
            const scoreImprovement =
              current.system === "nutriscore-2023" ? current.score - projected.score : projected.score - current.score;
            assert.ok(
              gradeDelta > 0 || (gradeDelta === 0 && scoreImprovement > 0),
              `booster ${booster.food.id} did not strictly improve ${current.system}: ${current.grade}(${current.score}) -> ${projected.grade}(${projected.score})`,
            );
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  test("mergeFoodGraphOverlay always preserves referential integrity and never mutates bundled snapshot", () => {
    const conceptIds = BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.map((c) => c.id);
    fc.assert(
      fc.property(fc.subarray(conceptIds, { maxLength: 5 }), (toArchive) => {
        const beforeConcepts = BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length;
        const beforeEdges = BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length;

        const merged = mergeFoodGraphOverlay(BUNDLED_FOOD_GRAPH_SNAPSHOT, {
          concepts: toArchive.map((id) => {
            const orig = BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.find((c) => c.id === id);
            assert.ok(orig);
            return { ...orig, archived: true };
          }),
        });

        assert.equal(BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length, beforeConcepts);
        assert.equal(BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length, beforeEdges);

        const survivingIds = new Set(merged.concepts.map((c) => c.id));
        for (const archivedId of toArchive) {
          assert.ok(!survivingIds.has(archivedId));
        }
        for (const edge of merged.edges) {
          assert.ok(survivingIds.has(edge.sourceConceptId));
          assert.ok(survivingIds.has(edge.targetConceptId));
        }
      }),
      { numRuns: 30 },
    );
  });
});
