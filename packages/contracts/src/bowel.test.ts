import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BRISTOL_SCALE,
  computeBowelDietContext,
  computeBowelTrends,
  computeBowelWeightCorrelation,
  exportBowelEntriesCsv,
  formatBowelTime,
  getBristolCategory,
  getBristolCategoryForAvg,
  getBristolMeta,
} from "./bowel";
import { parseCsvRecords } from "./macroFactorCsv";
import {
  BowelEntrySchema,
  DEFAULT_SHOW_BOWEL_TRACKING,
  type BowelEntry,
  type BristolType,
  type DateKey,
  type FoodEntry,
} from "./schemas";
import { SyncRecordEnvelopeSchema } from "./sync";
import type { WeightTrendSeriesPoint } from "./tdee";

function makeBowelEntry(
  overrides: Partial<BowelEntry> & { id: string; date: DateKey; bristolType: BristolType },
): BowelEntry {
  const { id, date, bristolType, ...rest } = overrides;
  return {
    id,
    date,
    hour: 8,
    bristolType,
    createdAt: `${date}T08:00:00.000Z`,
    updatedAt: `${date}T08:00:00.000Z`,
    ...rest,
  };
}

function makeFoodEntry(
  overrides: Partial<FoodEntry> & { id: string; date: DateKey; hour: number; kcal: number },
): FoodEntry {
  const { id, date, hour, kcal, ...rest } = overrides;
  return {
    id,
    date,
    hour,
    foodId: `food-${id}`,
    name: `Food ${id}`,
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal,
    protein: 10,
    fat: 5,
    carbs: 20,
    loggedAt: `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`,
    ...rest,
  };
}

describe("bowel schemas & sync entity type", () => {
  test("DEFAULT_SHOW_BOWEL_TRACKING is false", () => {
    assert.equal(DEFAULT_SHOW_BOWEL_TRACKING, false);
  });

  test("validates valid BowelEntry and rejects invalid bristolType, minute, and long note", () => {
    const valid = BowelEntrySchema.safeParse({
      id: "b-1",
      date: "2026-12-29",
      hour: 8,
      minute: 15,
      bristolType: 4,
      volume: "medium",
      urgency: "normal",
      symptoms: ["bloating", "gas"],
      blood: false,
      mucus: true,
      note: "  morning coffee  ",
      createdAt: "2026-12-29T08:15:00.000Z",
      updatedAt: "2026-12-29T08:15:00.000Z",
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.note, "morning coffee");
    }

    assert.equal(
      BowelEntrySchema.safeParse({
        id: "b-bad-type",
        date: "2026-12-29",
        hour: 8,
        bristolType: 8,
        createdAt: "2026-12-29T08:00:00.000Z",
        updatedAt: "2026-12-29T08:00:00.000Z",
      }).success,
      false,
    );

    assert.equal(
      BowelEntrySchema.safeParse({
        id: "b-bad-min",
        date: "2026-12-29",
        hour: 8,
        minute: 60,
        bristolType: 3,
        createdAt: "2026-12-29T08:00:00.000Z",
        updatedAt: "2026-12-29T08:00:00.000Z",
      }).success,
      false,
    );

    assert.equal(
      BowelEntrySchema.safeParse({
        id: "b-bad-note",
        date: "2026-12-29",
        hour: 8,
        bristolType: 3,
        note: "a".repeat(301),
        createdAt: "2026-12-29T08:00:00.000Z",
        updatedAt: "2026-12-29T08:00:00.000Z",
      }).success,
      false,
    );
  });

  test("accepts bowel_entry in SyncRecordEnvelopeSchema for upsert and delete", () => {
    const upsert = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-b1",
      ownerId: "user-1",
      entityType: "bowel_entry",
      recordId: "b-1",
      op: "upsert",
      updatedAt: "2026-12-29T08:15:00.000Z",
      dateKey: "2026-12-29",
      payload: { id: "b-1", bristolType: 4 },
    });
    assert.equal(upsert.success, true);

    const del = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-b2",
      ownerId: "user-1",
      entityType: "bowel_entry",
      recordId: "b-1",
      op: "delete",
      updatedAt: "2026-12-29T08:16:00.000Z",
    });
    assert.equal(del.success, true);
  });
});

describe("Bristol scale metadata & formatting helpers", () => {
  test("BRISTOL_SCALE has 7 ordered entries matching getBristolCategory and getBristolMeta", () => {
    assert.equal(BRISTOL_SCALE.length, 7);
    const expectedCategories = ["constipated", "constipated", "ideal", "ideal", "loose", "loose", "loose"] as const;
    for (let i = 0; i < 7; i += 1) {
      const type = (i + 1) as BristolType;
      const meta = getBristolMeta(type);
      assert.equal(meta.type, type);
      assert.equal(meta.category, expectedCategories[i]);
      assert.equal(getBristolCategory(type), expectedCategories[i]);
      assert.equal(BRISTOL_SCALE[i], meta);
    }
  });

  test("getBristolCategoryForAvg maps boundary values accurately", () => {
    assert.equal(getBristolCategoryForAvg(1.0), "constipated");
    assert.equal(getBristolCategoryForAvg(2.4), "constipated");
    assert.equal(getBristolCategoryForAvg(2.5), "ideal");
    assert.equal(getBristolCategoryForAvg(4.5), "ideal");
    assert.equal(getBristolCategoryForAvg(4.6), "loose");
    assert.equal(getBristolCategoryForAvg(7.0), "loose");
  });

  test("formatBowelTime pads hours and optional minutes", () => {
    assert.equal(formatBowelTime(8, 15), "08:15");
    assert.equal(formatBowelTime(8), "08:00");
    assert.equal(formatBowelTime(0, 5), "00:05");
    assert.equal(formatBowelTime(23, 59), "23:59");
  });
});

describe("computeBowelTrends", () => {
  test("matches spec worked example over a 7-day window", () => {
    const entries: BowelEntry[] = [
      makeBowelEntry({ id: "1", date: "2026-12-23", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "2", date: "2026-12-24", hour: 9, bristolType: 2 }),
      makeBowelEntry({ id: "3", date: "2026-12-25", hour: 7, bristolType: 4 }),
      makeBowelEntry({ id: "4", date: "2026-12-26", hour: 8, bristolType: 6 }),
      makeBowelEntry({ id: "5", date: "2026-12-28", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "6", date: "2026-12-29", hour: 10, minute: 30, bristolType: 4 }),
    ];

    const res = computeBowelTrends(entries, 7, "2026-12-29");
    assert.equal(res.points.length, 7);
    assert.equal(res.points[0]?.date, "2026-12-23");
    assert.equal(res.points[6]?.date, "2026-12-29");

    assert.equal(res.summary.totalCount, 6);
    assert.equal(res.summary.loggedDays, 6);
    assert.equal(res.summary.avgPerDay, 0.9);
    assert.equal(res.summary.avgBristol, 4);
    assert.equal(res.summary.idealPct, 67);
    assert.equal(res.summary.constipatedPct, 17);
    assert.equal(res.summary.loosePct, 17);
    assert.equal(res.summary.redFlagCount, 0);
    assert.equal(res.summary.daysSinceLast, 0);
    assert.equal(res.summary.currentIdealStreak, 2);
    assert.equal(res.summary.longestIdealStreak, 2);
  });

  test("handles red flags, sorting within a day, yesterday streak continuation, and empty input", () => {
    const empty = computeBowelTrends([], 7, "2026-12-29");
    assert.equal(empty.points.length, 7);
    assert.equal(empty.summary.totalCount, 0);
    assert.equal(empty.summary.avgBristol, null);
    assert.equal(empty.summary.daysSinceLast, null);
    assert.equal(empty.summary.currentIdealStreak, 0);
    assert.equal(empty.summary.longestIdealStreak, 0);

    const entries: BowelEntry[] = [
      makeBowelEntry({ id: "a", date: "2026-12-26", hour: 8, bristolType: 3 }),
      makeBowelEntry({ id: "b", date: "2026-12-27", hour: 19, minute: 40, bristolType: 4, blood: true }),
      makeBowelEntry({ id: "c", date: "2026-12-27", hour: 8, minute: 15, bristolType: 4, mucus: true }),
      makeBowelEntry({ id: "d", date: "2026-12-28", hour: 9, bristolType: 3 }),
      // Future entry should be ignored relative to endDate
      makeBowelEntry({ id: "future", date: "2026-12-30", hour: 9, bristolType: 1 }),
    ];

    const res = computeBowelTrends(entries, 7, "2026-12-29");
    // Today (2026-12-29) has no entries yet, so currentIdealStreak continues from 2026-12-28 -> 27 -> 26 = 3
    assert.equal(res.summary.daysSinceLast, 1);
    assert.equal(res.summary.currentIdealStreak, 3);
    assert.equal(res.summary.longestIdealStreak, 3);
    assert.equal(res.summary.redFlagCount, 2);

    const dec27 = res.points.find((p) => p.date === "2026-12-27");
    assert.ok(dec27);
    assert.equal(dec27.hasRedFlag, true);
    assert.deepEqual(
      dec27.entries.map((e) => e.id),
      ["c", "b"],
    );
  });

  test("breaks currentIdealStreak when a day has a mixed ideal + non-ideal entry", () => {
    const entries: BowelEntry[] = [
      makeBowelEntry({ id: "1", date: "2026-12-25", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "2", date: "2026-12-26", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "3", date: "2026-12-27", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "4", date: "2026-12-29", hour: 8, bristolType: 4 }),
      makeBowelEntry({ id: "5", date: "2026-12-29", hour: 15, bristolType: 6 }),
    ];
    const res = computeBowelTrends(entries, 7, "2026-12-29");
    assert.equal(res.summary.currentIdealStreak, 0);
    assert.equal(res.summary.longestIdealStreak, 3);
  });
});

describe("computeBowelDietContext", () => {
  test("computes preceding 24h fiber & kcal per category, ignoring planned foods and requiring >= 5 overlaps", () => {
    const foods: FoodEntry[] = [
      // Day 2026-12-24 evening (hour 19) -> falls in 24h window of 2026-12-25 hour 9
      makeFoodEntry({ id: "f1", date: "2026-12-24", hour: 19, kcal: 800, fiber: 15 }),
      // Day 2026-12-25 morning (hour 8) -> falls in 24h window of 2026-12-25 hour 9
      makeFoodEntry({ id: "f2", date: "2026-12-25", hour: 8, kcal: 400, fiber: 15 }),
      // Planned food should be excluded
      makeFoodEntry({ id: "f-plan", date: "2026-12-25", hour: 8, kcal: 5000, fiber: 99, status: "planned" }),
      // Day 2026-12-26
      makeFoodEntry({ id: "f3", date: "2026-12-26", hour: 7, kcal: 1500, fiber: 14 }),
      // Day 2026-12-27
      makeFoodEntry({ id: "f4", date: "2026-12-27", hour: 7, kcal: 2000, fiber: 28 }),
      // Day 2026-12-28
      makeFoodEntry({ id: "f5", date: "2026-12-28", hour: 7, kcal: 2100, fiber: 30 }),
      // Day 2026-12-29
      makeFoodEntry({ id: "f6", date: "2026-12-29", hour: 7, kcal: 1900, fiber: 20 }),
    ];

    const bowels: BowelEntry[] = [
      makeBowelEntry({ id: "b1", date: "2026-12-25", hour: 9, bristolType: 4 }), // 24h: f1 + f2 = 30g fiber, 1200 kcal
      makeBowelEntry({ id: "b2", date: "2026-12-26", hour: 8, bristolType: 2 }), // 24h: f3 = 14g fiber, 1500 kcal (f2 at hour 8 is NOT > 8)
      makeBowelEntry({ id: "b3", date: "2026-12-27", hour: 8, bristolType: 4 }), // 24h: f4 = 28g fiber, 2000 kcal
      makeBowelEntry({ id: "b4", date: "2026-12-28", hour: 8, bristolType: 3 }), // 24h: f5 = 30g fiber, 2100 kcal
      makeBowelEntry({ id: "b5", date: "2026-12-29", hour: 8, bristolType: 6 }), // 24h: f6 = 20g fiber, 1900 kcal
      // No food on 2026-12-10 or 2026-12-09 -> excluded
      makeBowelEntry({ id: "b-no-food", date: "2026-12-10", hour: 8, bristolType: 4 }),
    ];

    const ctx = computeBowelDietContext(bowels, foods);
    assert.equal(ctx.overlappingEntryCount, 5);
    assert.equal(ctx.hasEnoughData, true);
    assert.equal(ctx.byCategory.ideal.count, 3);
    assert.equal(ctx.byCategory.ideal.avgFiberG, 29.3); // (30 + 28 + 30) / 3 = 29.333...
    assert.equal(ctx.byCategory.ideal.avgKcal, 1767); // (1200 + 2000 + 2100) / 3
    assert.equal(ctx.byCategory.constipated.count, 1);
    assert.equal(ctx.byCategory.constipated.avgFiberG, 14);
    assert.equal(ctx.byCategory.loose.count, 1);
    assert.equal(ctx.byCategory.loose.avgFiberG, 20);

    // Fewer than 5 overlaps -> hasEnoughData is false
    const smallCtx = computeBowelDietContext(bowels.slice(0, 4), foods);
    assert.equal(smallCtx.overlappingEntryCount, 4);
    assert.equal(smallCtx.hasEnoughData, false);
  });

  test("excludes 24h windows with missing fiber from avgFiberG instead of counting them as 0g", () => {
    const foods: FoodEntry[] = [
      // Window for b1 (ideal): known fiber = 24g
      makeFoodEntry({ id: "f1", date: "2026-12-25", hour: 7, kcal: 1000, fiber: 24 }),
      // Window for b2 (ideal): fiber is undefined -> must NOT pull ideal avgFiberG down to 12g
      makeFoodEntry({ id: "f2", date: "2026-12-27", hour: 7, kcal: 1400 }),
      // Window for b3 (constipated): fiber is undefined -> avgFiberG must be null, avgKcal still computed
      makeFoodEntry({ id: "f3", date: "2026-12-29", hour: 7, kcal: 1600 }),
    ];

    const bowels: BowelEntry[] = [
      makeBowelEntry({ id: "b1", date: "2026-12-25", hour: 9, bristolType: 4 }),
      makeBowelEntry({ id: "b2", date: "2026-12-27", hour: 9, bristolType: 3 }),
      makeBowelEntry({ id: "b3", date: "2026-12-29", hour: 9, bristolType: 1 }),
    ];

    const ctx = computeBowelDietContext(bowels, foods);
    assert.equal(ctx.overlappingEntryCount, 3);
    assert.equal(ctx.byCategory.ideal.count, 2);
    assert.equal(ctx.byCategory.ideal.avgFiberG, 24);
    assert.equal(ctx.byCategory.ideal.avgKcal, 1200);
    assert.equal(ctx.byCategory.constipated.count, 1);
    assert.equal(ctx.byCategory.constipated.avgFiberG, null);
    assert.equal(ctx.byCategory.constipated.avgKcal, 1600);
  });
});

describe("computeBowelWeightCorrelation", () => {
  test("computes regular vs gap residuals, post-relief drop, and live alert for active logger", () => {
    const bowelDates: DateKey[] = [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      // 3-day gap: Dec 06 (1d), Dec 07 (2d), Dec 08 (3d) -> relief on Dec 09
      "2026-12-09",
      // 2-day gap: Dec 10 (1d), Dec 11 (2d) -> relief on Dec 12
      "2026-12-12",
      // Active logger in last 14 days (Dec 16..Dec 29): 3 entries on Dec 20, 23, 26
      "2026-12-20",
      "2026-12-23",
      "2026-12-26",
      // Today is Dec 29 -> 3d gap from Dec 26
    ];
    const bowels = bowelDates.map((date, idx) => makeBowelEntry({ id: `b-${idx}`, date, bristolType: 4 }));

    const weights: WeightTrendSeriesPoint[] = [
      // Regular (0-1d gap): 5 points with residual -0.10 kg
      { date: "2026-12-01", scaleKg: 79.9, trendKg: 80.0 },
      { date: "2026-12-02", scaleKg: 79.9, trendKg: 80.0 },
      { date: "2026-12-03", scaleKg: 79.9, trendKg: 80.0 },
      { date: "2026-12-04", scaleKg: 79.9, trendKg: 80.0 },
      { date: "2026-12-05", scaleKg: 79.9, trendKg: 80.0 },
      // Gap days:
      { date: "2026-12-08", scaleKg: 80.6, trendKg: 80.0 }, // 3d gap, residual +0.60, relief on Dec 09
      { date: "2026-12-09", scaleKg: 80.0, trendKg: 80.0 }, // regular (0d), drop from Dec 08 = -0.60
      { date: "2026-12-11", scaleKg: 80.5, trendKg: 80.0 }, // 2d gap, residual +0.50, relief on Dec 12
      { date: "2026-12-12", scaleKg: 80.1, trendKg: 80.0 }, // regular (0d), drop from Dec 11 = -0.40
      // >7d gap on Dec 19 (7d from Dec 12 is Dec 19; let's test Dec 19 = 7d included vs Dec 29 = 3d)
      { date: "2026-12-29", scaleKg: 80.4, trendKg: 80.0 }, // 3d gap, residual +0.40
    ];

    const res = computeBowelWeightCorrelation(bowels, weights, "2026-12-29");
    assert.equal(res.activeLogger, true);
    assert.equal(res.currentGapDays, 3);
    assert.equal(res.regularCount, 7);
    assert.equal(res.gapCount, 3);
    assert.equal(res.hasEnoughData, true);
    assert.equal(res.gapResidualKg, 0.5); // (0.6 + 0.5 + 0.4) / 3
    assert.equal(res.regularResidualKg, -0.06); // (-0.5 + 0 + 0.1) / 7 = -0.057 -> -0.06
    assert.equal(res.deltaKg, 0.56); // 0.5 - (-0.05714) = 0.55714 -> 0.56
    assert.equal(res.avgPostReliefDropKg, -0.5); // (-0.6 + -0.4) / 2
    assert.deepEqual(res.liveAlert, { gapDays: 3, residualKg: 0.4 });
    assert.equal(res.gapDaysByDate["2026-12-08"], 3);
    assert.equal(res.gapDaysByDate["2026-12-11"], 2);
    assert.equal(res.gapDaysByDate["2026-12-29"], 3);
    assert.equal(res.gapDaysByDate["2026-12-05"], undefined);
  });

  test("enforces active-logger guard and excludes gaps > 7 days", () => {
    // Only 2 entries in last 14 days -> NOT an active logger
    const bowels: BowelEntry[] = [
      makeBowelEntry({ id: "b1", date: "2026-12-01", bristolType: 4 }),
      makeBowelEntry({ id: "b2", date: "2026-12-20", bristolType: 4 }),
      makeBowelEntry({ id: "b3", date: "2026-12-26", bristolType: 4 }),
    ];
    const weights: WeightTrendSeriesPoint[] = [
      // 10-day gap from Dec 01 -> must be ignored (> 7d)
      { date: "2026-12-11", scaleKg: 82.0, trendKg: 80.0 },
      // 3-day gap on Dec 29 with +0.5 residual, but activeLogger is false -> no liveAlert
      { date: "2026-12-29", scaleKg: 80.5, trendKg: 80.0 },
    ];

    const res = computeBowelWeightCorrelation(bowels, weights, "2026-12-29");
    assert.equal(res.activeLogger, false);
    assert.equal(res.liveAlert, null);
    assert.equal(res.gapDaysByDate["2026-12-11"], undefined);
    assert.equal(res.gapDaysByDate["2026-12-29"], 3);
    assert.equal(res.gapCount, 1);
    assert.equal(res.hasEnoughData, false);
    assert.equal(res.deltaKg, null);
  });

  test("suppresses liveAlert when residual < 0.2 kg or weigh-in is stale (> 1d old)", () => {
    const bowels: BowelEntry[] = [
      makeBowelEntry({ id: "b1", date: "2026-12-20", bristolType: 4 }),
      makeBowelEntry({ id: "b2", date: "2026-12-23", bristolType: 4 }),
      makeBowelEntry({ id: "b3", date: "2026-12-26", bristolType: 4 }),
    ];

    const lowResidual = computeBowelWeightCorrelation(
      bowels,
      [{ date: "2026-12-29", scaleKg: 80.15, trendKg: 80.0 }],
      "2026-12-29",
    );
    assert.equal(lowResidual.activeLogger, true);
    assert.equal(lowResidual.liveAlert, null);

    const staleWeighIn = computeBowelWeightCorrelation(
      bowels,
      [{ date: "2026-12-27", scaleKg: 80.8, trendKg: 80.0 }],
      "2026-12-29",
    );
    assert.equal(staleWeighIn.activeLogger, true);
    assert.equal(staleWeighIn.liveAlert, null);

    // Exact 0.2 kg boundary with IEEE-754 subtraction drift (81.1 - 80.9 = 0.19999999999998863)
    const exactBoundary = computeBowelWeightCorrelation(
      bowels,
      [{ date: "2026-12-29", scaleKg: 81.1, trendKg: 80.9 }],
      "2026-12-29",
    );
    assert.equal(exactBoundary.activeLogger, true);
    assert.deepEqual(exactBoundary.liveAlert, { gapDays: 3, residualKg: 0.2 });
  });
});

describe("exportBowelEntriesCsv", () => {
  test("exports RFC 4180 CSV sorted chronologically with proper quoting and formula neutralization", () => {
    const entries: BowelEntry[] = [
      makeBowelEntry({
        id: "b2",
        date: "2026-12-29",
        hour: 19,
        minute: 5,
        bristolType: 2,
        volume: "small",
        urgency: "straining",
        symptoms: ["bloating", "cramps"],
        blood: true,
        mucus: false,
        note: 'After "heavy", spicy\ndinner',
      }),
      makeBowelEntry({
        id: "b1",
        date: "2026-12-28",
        hour: 8,
        minute: 15,
        bristolType: 4,
        note: "=SUM(A1:A2)",
      }),
    ];

    const csv = exportBowelEntriesCsv(entries);
    const rows = parseCsvRecords(csv);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], [
      "Date",
      "Time",
      "Bristol Type",
      "Category",
      "Volume",
      "Urgency",
      "Symptoms",
      "Blood",
      "Mucus",
      "Note",
    ]);
    assert.deepEqual(rows[1], ["2026-12-28", "08:15", "4", "ideal", "", "", "", "No", "No", "'=SUM(A1:A2)"]);
    assert.deepEqual(rows[2], [
      "2026-12-29",
      "19:05",
      "2",
      "constipated",
      "small",
      "straining",
      "bloating; cramps",
      "Yes",
      "No",
      'After "heavy", spicy\ndinner',
    ]);
  });
});
