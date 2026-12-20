import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import { shiftDateKey } from "./nutrition";
import type { DateKey, FoodEntry, WeightEntry } from "./schemas";
import { computeDynamicTdee } from "./tdee";

describe("computeDynamicTdee properties", () => {
  test("constant weight over 14 days always yields TDEE equal to constant daily intake", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 5000 }),
        fc.double({ min: 45, max: 140, noNaN: true, noDefaultInfinity: true }),
        (dailyKcal, weightKg) => {
          const start: DateKey = "2026-11-15";
          const entries: FoodEntry[] = [];
          const weightEntries: WeightEntry[] = [];
          for (let i = 0; i <= 14; i += 1) {
            const date = shiftDateKey(start, i);
            entries.push({
              id: `e-${i}`,
              date,
              hour: 12,
              status: "eaten",
              foodId: "f-1",
              name: "Food",
              source: "custom",
              servingId: "g",
              servingLabel: "g",
              servingGrams: 1,
              amount: 100,
              totalGrams: 100,
              kcal: dailyKcal,
              protein: 100,
              fat: 50,
              carbs: 150,
              loggedAt: `${date}T12:00:00.000Z`,
            });
            weightEntries.push({
              id: `w-${i}`,
              date,
              recordedAt: `${date}T07:00:00.000Z`,
              weightKg,
              source: "health-connect",
            });
          }

          const res = computeDynamicTdee({
            entries,
            weightEntries,
            todayKey: "2026-11-29",
          });

          assert.equal(res.status, "ready");
          assert.equal(res.estimatedTdeeKcal, dailyKcal);
          assert.equal(res.trendDeltaKg, 0);
        },
      ),
    );
  });

  test("output estimatedTdeeKcal is always finite and clamped to [1000, 6000]", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 500, max: 5500 }),
        fc.double({ min: 50, max: 130, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -0.4, max: 0.4, noNaN: true, noDefaultInfinity: true }),
        (dailyKcal, startKg, dailyDeltaKg) => {
          const start: DateKey = "2026-11-01";
          const entries: FoodEntry[] = [];
          const weightEntries: WeightEntry[] = [];
          for (let i = 0; i <= 14; i += 1) {
            const date = shiftDateKey(start, i);
            const kg = Math.max(25, Math.min(350, startKg + i * dailyDeltaKg));
            entries.push({
              id: `e-${i}`,
              date,
              hour: 12,
              status: "eaten",
              foodId: "f-1",
              name: "Food",
              source: "custom",
              servingId: "g",
              servingLabel: "g",
              servingGrams: 1,
              amount: 100,
              totalGrams: 100,
              kcal: dailyKcal,
              protein: 100,
              fat: 50,
              carbs: 150,
              loggedAt: `${date}T12:00:00.000Z`,
            });
            weightEntries.push({
              id: `w-${i}`,
              date,
              recordedAt: `${date}T07:00:00.000Z`,
              weightKg: kg,
              source: "manual",
            });
          }

          const res = computeDynamicTdee({
            entries,
            weightEntries,
            todayKey: "2026-11-15",
          });

          assert.equal(res.status, "ready");
          assert.ok(Number.isFinite(res.estimatedTdeeKcal));
          assert.ok(res.estimatedTdeeKcal >= 1000 && res.estimatedTdeeKcal <= 6000);
        },
      ),
    );
  });
});
