import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  computeBowelDietContext,
  computeBowelTrends,
  computeBowelWeightCorrelation,
  exportBowelEntriesCsv,
} from "./bowel";
import { parseCsvRecords } from "./macroFactorCsv";
import { shiftDateKey } from "./nutrition";
import type { BowelEntry, BowelSymptom, BowelUrgency, BowelVolume, BristolType, DateKey, FoodEntry } from "./schemas";
import type { WeightTrendSeriesPoint } from "./tdee";

const BASE_DATE: DateKey = "2026-12-29";

const dateKeyArb: fc.Arbitrary<DateKey> = fc
  .integer({ min: -40, max: 5 })
  .map((offset) => shiftDateKey(BASE_DATE, offset));

const bristolTypeArb: fc.Arbitrary<BristolType> = fc.constantFrom<BristolType>(1, 2, 3, 4, 5, 6, 7);
const volumeArb: fc.Arbitrary<BowelVolume | undefined> = fc.option(
  fc.constantFrom<BowelVolume>("small", "medium", "large"),
  { nil: undefined },
);
const urgencyArb: fc.Arbitrary<BowelUrgency | undefined> = fc.option(
  fc.constantFrom<BowelUrgency>("normal", "urgent", "straining"),
  { nil: undefined },
);
const symptomsArb: fc.Arbitrary<BowelSymptom[] | undefined> = fc.option(
  fc.uniqueArray(fc.constantFrom<BowelSymptom>("bloating", "cramps", "gas", "nausea")),
  { nil: undefined },
);

const bowelEntryArb: fc.Arbitrary<BowelEntry> = fc
  .record({
    id: fc.uuid(),
    date: dateKeyArb,
    hour: fc.integer({ min: 0, max: 23 }),
    minute: fc.option(fc.integer({ min: 0, max: 59 }), { nil: undefined }),
    bristolType: bristolTypeArb,
    volume: volumeArb,
    urgency: urgencyArb,
    symptoms: symptomsArb,
    blood: fc.option(fc.boolean(), { nil: undefined }),
    mucus: fc.option(fc.boolean(), { nil: undefined }),
    note: fc.option(fc.string({ maxLength: 60 }), { nil: undefined }),
  })
  .map((r) => ({
    ...r,
    createdAt: `${r.date}T${String(r.hour).padStart(2, "0")}:${String(r.minute ?? 0).padStart(2, "0")}:00.000Z`,
    updatedAt: `${r.date}T${String(r.hour).padStart(2, "0")}:${String(r.minute ?? 0).padStart(2, "0")}:00.000Z`,
  }));

const foodEntryArb: fc.Arbitrary<FoodEntry> = fc
  .record({
    id: fc.uuid(),
    date: dateKeyArb,
    hour: fc.integer({ min: 0, max: 23 }),
    kcal: fc.integer({ min: 0, max: 2000 }),
    fiber: fc.option(fc.double({ min: 0, max: 50, noNaN: true, noDefaultInfinity: true }), { nil: undefined }),
    status: fc.option(fc.constantFrom<"eaten" | "planned">("eaten", "planned"), { nil: undefined }),
  })
  .map((r) => ({
    id: r.id,
    date: r.date,
    hour: r.hour,
    ...(r.status !== undefined ? { status: r.status } : {}),
    foodId: "food-1",
    name: "Test Food",
    source: "custom" as const,
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: r.kcal,
    protein: 10,
    fat: 5,
    carbs: 20,
    ...(r.fiber !== undefined ? { fiber: r.fiber } : {}),
    loggedAt: `${r.date}T${String(r.hour).padStart(2, "0")}:00:00.000Z`,
  }));

const weightPointArb: fc.Arbitrary<WeightTrendSeriesPoint> = fc.record({
  date: dateKeyArb,
  scaleKg: fc.double({ min: 40, max: 150, noNaN: true, noDefaultInfinity: true }),
  trendKg: fc.double({ min: 40, max: 150, noNaN: true, noDefaultInfinity: true }),
});

describe("bowel analytics property tests", () => {
  test("computeBowelTrends invariants: point length, bounded percentages, non-negative counts, no NaN/Infinity", () => {
    fc.assert(
      fc.property(fc.array(bowelEntryArb, { maxLength: 50 }), fc.integer({ min: 1, max: 90 }), (entries, days) => {
        const res = computeBowelTrends(entries, days, BASE_DATE);
        assert.equal(res.points.length, days);

        const pointSum = res.points.reduce((acc, p) => acc + p.count, 0);
        assert.equal(res.summary.totalCount, pointSum);
        assert.ok(res.summary.loggedDays >= 0 && res.summary.loggedDays <= days);
        assert.ok(res.summary.redFlagCount >= 0 && res.summary.redFlagCount <= res.summary.totalCount);
        assert.ok(Number.isFinite(res.summary.avgPerDay) && res.summary.avgPerDay >= 0);

        if (res.summary.totalCount > 0) {
          assert.ok(res.summary.avgBristol !== null);
          assert.ok(
            Number.isFinite(res.summary.avgBristol) && res.summary.avgBristol >= 1 && res.summary.avgBristol <= 7,
          );
          const pctSum = res.summary.idealPct + res.summary.constipatedPct + res.summary.loosePct;
          // Rounding three percentages independently can drift by at most +/- 2
          assert.ok(pctSum >= 98 && pctSum <= 102, `Unexpected pctSum=${pctSum}`);
        } else {
          assert.equal(res.summary.avgBristol, null);
          assert.equal(res.summary.idealPct, 0);
          assert.equal(res.summary.constipatedPct, 0);
          assert.equal(res.summary.loosePct, 0);
        }

        for (const pct of [res.summary.idealPct, res.summary.constipatedPct, res.summary.loosePct]) {
          assert.ok(Number.isInteger(pct) && pct >= 0 && pct <= 100);
        }

        assert.ok(res.summary.currentIdealStreak >= 0);
        assert.ok(res.summary.longestIdealStreak >= res.summary.currentIdealStreak);
        if (res.summary.daysSinceLast !== null) {
          assert.ok(res.summary.daysSinceLast >= 0);
        }
      }),
      { numRuns: 100 },
    );
  });

  test("exportBowelEntriesCsv always produces entries.length + 1 RFC 4180 rows", () => {
    fc.assert(
      fc.property(fc.array(bowelEntryArb, { maxLength: 30 }), (entries) => {
        const csv = exportBowelEntriesCsv(entries);
        const rows = parseCsvRecords(csv);
        assert.equal(rows.length, entries.length + 1);
        for (const row of rows) {
          assert.equal(row.length, 10);
        }
      }),
      { numRuns: 100 },
    );
  });

  test("computeBowelDietContext & computeBowelWeightCorrelation never produce NaN/Infinity", () => {
    fc.assert(
      fc.property(
        fc.array(bowelEntryArb, { maxLength: 30 }),
        fc.array(foodEntryArb, { maxLength: 40 }),
        fc.array(weightPointArb, { maxLength: 30 }),
        (bowels, foods, weights) => {
          const diet = computeBowelDietContext(bowels, foods);
          assert.ok(diet.overlappingEntryCount >= 0 && diet.overlappingEntryCount <= bowels.length);
          assert.equal(diet.hasEnoughData, diet.overlappingEntryCount >= 5);
          const bucketCountSum =
            diet.byCategory.constipated.count + diet.byCategory.ideal.count + diet.byCategory.loose.count;
          assert.equal(bucketCountSum, diet.overlappingEntryCount);

          for (const stats of Object.values(diet.byCategory)) {
            if (stats.avgFiberG !== null) assert.ok(Number.isFinite(stats.avgFiberG) && stats.avgFiberG >= 0);
            if (stats.avgKcal !== null) assert.ok(Number.isFinite(stats.avgKcal) && stats.avgKcal >= 0);
          }

          const corr = computeBowelWeightCorrelation(bowels, weights, BASE_DATE);
          assert.ok(corr.regularCount >= 0 && corr.gapCount >= 0);
          if (corr.regularResidualKg !== null) assert.ok(Number.isFinite(corr.regularResidualKg));
          if (corr.gapResidualKg !== null) assert.ok(Number.isFinite(corr.gapResidualKg));
          if (corr.deltaKg !== null) assert.ok(Number.isFinite(corr.deltaKg));
          if (corr.avgPostReliefDropKg !== null) assert.ok(Number.isFinite(corr.avgPostReliefDropKg));
          if (corr.currentGapDays !== null) {
            assert.ok(corr.currentGapDays >= 0 && corr.currentGapDays <= 7);
          }
          for (const gap of Object.values(corr.gapDaysByDate)) {
            assert.ok(gap >= 2 && gap <= 7);
          }
          if (corr.liveAlert !== null) {
            assert.equal(corr.activeLogger, true);
            assert.ok(corr.liveAlert.gapDays >= 2 && corr.liveAlert.gapDays <= 7);
            assert.ok(Number.isFinite(corr.liveAlert.residualKg) && corr.liveAlert.residualKg >= 0.2);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
