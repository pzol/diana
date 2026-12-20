import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import { shiftDateKey, type DateKey, type WeightEntry } from "@diana/contracts";
import { computeWeightTrend, mergeWeightEntries } from "./weightSync";

const weightEntryArb = fc
  .record({
    id: fc.string({ minLength: 1, maxLength: 12 }),
    dayOffset: fc.integer({ min: 0, max: 45 }),
    minuteOffset: fc.integer({ min: 0, max: 1439 }),
    weightKg: fc.double({ min: 20, max: 400, noNaN: true, noDefaultInfinity: true }),
    source: fc.constantFrom<"health-connect" | "manual">("health-connect", "manual"),
  })
  .map(({ id, dayOffset, minuteOffset, weightKg, source }): WeightEntry => {
    const date: DateKey = shiftDateKey("2026-11-01", dayOffset);
    const hh = String(Math.floor(minuteOffset / 60)).padStart(2, "0");
    const mm = String(minuteOffset % 60).padStart(2, "0");
    return {
      id: `w-${id.replace(/\s+/g, "_") || "x"}`,
      date,
      recordedAt: `${date}T${hh}:${mm}:00.000Z`,
      weightKg,
      source,
    };
  });

describe("weightSync properties", () => {
  test("merged entries are strictly ascending by date with unique ids and idempotent re-merge", () => {
    fc.assert(
      fc.property(
        fc.array(weightEntryArb, { maxLength: 30 }),
        fc.array(weightEntryArb, { maxLength: 30 }),
        (existing, incoming) => {
          const merged = mergeWeightEntries(existing, incoming);
          const ids = new Set<string>();
          for (let i = 0; i < merged.length; i += 1) {
            const cur = merged[i]!;
            assert.ok(Number.isFinite(cur.weightKg) && cur.weightKg >= 20 && cur.weightKg <= 400);
            assert.ok(!ids.has(cur.id));
            ids.add(cur.id);
            if (i > 0) {
              assert.ok(cur.date > merged[i - 1]!.date);
            }
          }

          // Re-merging merged output with itself is idempotent.
          const reMerged = mergeWeightEntries(merged, merged);
          assert.deepEqual(reMerged, merged);
        },
      ),
    );
  });

  test("trend weight is always finite and bounded between min and max scale weights", () => {
    fc.assert(
      fc.property(fc.array(weightEntryArb, { minLength: 1, maxLength: 30 }), (entries) => {
        const summary = computeWeightTrend(entries);
        assert.ok(summary.latestScaleKg !== null);
        assert.ok(summary.latestTrendKg !== null);
        assert.equal(summary.points.length, summary.entryCount);

        const weights = summary.points.map((p) => p.scaleWeightKg);
        const minKg = Math.min(...weights);
        const maxKg = Math.max(...weights);

        for (const pt of summary.points) {
          assert.ok(Number.isFinite(pt.trendWeightKg));
          assert.ok(pt.trendWeightKg >= minKg - 0.01 && pt.trendWeightKg <= maxKg + 0.01);
        }
      }),
    );
  });
});
