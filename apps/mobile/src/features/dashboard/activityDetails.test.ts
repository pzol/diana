import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeActivityWindowSummary, type DailyActivityEntry, type DateKey } from "@diana/contracts";
import {
  buildActivityDailyLog,
  buildActivityWindowAverages,
  computeTodayVsAvgPct,
  formatActiveKcalOrDash,
  formatStepsOrDash,
} from "./activityDetails";

function makeActivityEntry(
  date: DateKey,
  overrides: Partial<Pick<DailyActivityEntry, "steps" | "activeKcal" | "source">> = {},
): DailyActivityEntry {
  return {
    date,
    ...(overrides.steps !== undefined ? { steps: overrides.steps } : {}),
    ...(overrides.activeKcal !== undefined ? { activeKcal: overrides.activeKcal } : {}),
    source: overrides.source ?? "health-connect",
  };
}

describe("formatters", () => {
  it("formats steps and active kcal or falls back to em dash", () => {
    assert.equal(formatStepsOrDash(5895), "5 895");
    assert.equal(formatStepsOrDash(null), "—");
    assert.equal(formatActiveKcalOrDash(232), "232 kcal");
    assert.equal(formatActiveKcalOrDash(null), "—");
  });
});

describe("buildActivityWindowAverages", () => {
  it("handles empty entries cleanly across all windows", () => {
    const result = buildActivityWindowAverages([], "2026-12-31");
    assert.equal(result.length, 3);
    assert.deepEqual(
      result.map((r) => r.summary.windowDays),
      [7, 30, 90],
    );

    for (const item of result) {
      assert.equal(item.completeDaysCount, 0);
      assert.equal(item.summary.avgSteps, null);
      assert.equal(item.summary.avgActiveKcal, null);
      assert.equal(item.summary.todaySteps, null);
      assert.equal(item.summary.todayActiveKcal, null);
      assert.equal(item.summary.points.length, item.summary.windowDays + 1);
    }
  });

  it("computes 7d, 30d, and 90d averages excluding today and counts all past days with either metric", () => {
    const todayKey: DateKey = "2026-12-31";
    const entries: DailyActivityEntry[] = [
      // Outside 90d window (95 days ago) -> ignored everywhere
      makeActivityEntry("2026-09-27", { steps: 20000, activeKcal: 900 }),
      // Inside 90d only (60 days ago): steps only
      makeActivityEntry("2026-11-01", { steps: 12000 }),
      // Inside 30d and 90d (20 days ago): activeKcal only
      makeActivityEntry("2026-12-11", { activeKcal: 600 }),
      // Inside 7d, 30d, 90d (2 days ago): both metrics
      makeActivityEntry("2026-12-29", { steps: 6000, activeKcal: 300 }),
      // Inside 7d, 30d, 90d (yesterday): both metrics
      makeActivityEntry("2026-12-30", { steps: 8000, activeKcal: 500 }),
      // Today: must be excluded from averages and completeDaysCount
      makeActivityEntry("2026-12-31", { steps: 1000, activeKcal: 50 }),
    ];

    const [w7, w30, w90] = buildActivityWindowAverages(entries, todayKey);
    assert.ok(w7 && w30 && w90);

    // 7d: 2 complete days (6000, 8000) -> avgSteps 7000; (300, 500) -> avgActiveKcal 400
    assert.equal(w7.summary.windowDays, 7);
    assert.equal(w7.summary.avgSteps, 7000);
    assert.equal(w7.summary.avgActiveKcal, 400);
    assert.equal(w7.summary.todaySteps, 1000);
    assert.equal(w7.summary.todayActiveKcal, 50);
    assert.equal(w7.completeDaysCount, 2);

    // 30d: 3 past days with data (20d ago kcal, 2d ago both, yesterday both)
    assert.equal(w30.summary.windowDays, 30);
    assert.equal(w30.summary.avgSteps, 7000);
    assert.equal(w30.summary.avgActiveKcal, 467);
    assert.equal(w30.completeDaysCount, 3);

    // 90d: 4 past days with data (60d ago steps, 20d ago kcal, 2d ago both, yesterday both)
    assert.equal(w90.summary.windowDays, 90);
    assert.equal(w90.summary.avgSteps, 8667);
    assert.equal(w90.summary.avgActiveKcal, 467);
    assert.equal(w90.completeDaysCount, 4);
  });

  it("handles missing today and partial metrics (steps only)", () => {
    const todayKey: DateKey = "2026-12-31";
    const entries: DailyActivityEntry[] = [
      makeActivityEntry("2026-12-30", { steps: 9000 }),
      makeActivityEntry("2026-12-28", { steps: 7000 }),
    ];

    const [w7] = buildActivityWindowAverages(entries, todayKey);
    assert.ok(w7);
    assert.equal(w7.summary.todaySteps, null);
    assert.equal(w7.summary.todayActiveKcal, null);
    assert.equal(w7.summary.avgSteps, 8000);
    assert.equal(w7.summary.avgActiveKcal, null);
    assert.equal(w7.completeDaysCount, 2);
  });

  it("keeps completeDaysCount at 0 when only today has data", () => {
    const todayKey: DateKey = "2026-12-31";
    const entries: DailyActivityEntry[] = [makeActivityEntry("2026-12-31", { steps: 5895, activeKcal: 232 })];

    const averages = buildActivityWindowAverages(entries, todayKey);
    for (const item of averages) {
      assert.equal(item.completeDaysCount, 0);
      assert.equal(item.summary.avgSteps, null);
      assert.equal(item.summary.avgActiveKcal, null);
      assert.equal(item.summary.todaySteps, 5895);
      assert.equal(item.summary.todayActiveKcal, 232);
    }
  });
});

describe("computeTodayVsAvgPct", () => {
  it("formats positive, negative, and zero percentage deltas with integer rounding", () => {
    assert.equal(computeTodayVsAvgPct(5895, 5564), "+6%");
    assert.equal(computeTodayVsAvgPct(4500, 6000), "-25%");
    assert.equal(computeTodayVsAvgPct(6000, 6000), "0%");
    assert.equal(computeTodayVsAvgPct(0, 5000), "-100%");
    // Rounds to 0% without a sign (no "+0%" or "-0%")
    assert.equal(computeTodayVsAvgPct(5001, 5000), "0%");
    assert.equal(computeTodayVsAvgPct(4999, 5000), "0%");
  });

  it("returns null for null or non-positive average inputs", () => {
    assert.equal(computeTodayVsAvgPct(null, 5000), null);
    assert.equal(computeTodayVsAvgPct(5000, null), null);
    assert.equal(computeTodayVsAvgPct(null, null), null);
    assert.equal(computeTodayVsAvgPct(5000, 0), null);
    assert.equal(computeTodayVsAvgPct(5000, -100), null);
  });
});

describe("buildActivityDailyLog", () => {
  it("always includes today at the top even when both metrics are null and filters empty past days", () => {
    const summary = computeActivityWindowSummary([], "2026-12-31", 7);
    const rows = buildActivityDailyLog(summary);

    assert.deepEqual(rows, [
      {
        date: "2026-12-31",
        isToday: true,
        steps: null,
        activeKcal: null,
      },
    ]);
  });

  it("orders rows reverse-chronologically, keeps partial-metric past days, and does not mutate summary.points", () => {
    const todayKey: DateKey = "2026-12-31";
    const entries: DailyActivityEntry[] = [
      makeActivityEntry("2026-12-25", { steps: 7100 }),
      makeActivityEntry("2026-12-28", { activeKcal: 420 }),
      makeActivityEntry("2026-12-30", { steps: 17210, activeKcal: 710 }),
      makeActivityEntry("2026-12-31", { steps: 5895, activeKcal: 232 }),
    ];

    const summary = computeActivityWindowSummary(entries, todayKey, 7);
    const originalFirstDate = summary.points[0]?.date;
    const originalLastDate = summary.points[summary.points.length - 1]?.date;

    const rows = buildActivityDailyLog(summary);

    assert.equal(summary.points[0]?.date, originalFirstDate);
    assert.equal(summary.points[summary.points.length - 1]?.date, originalLastDate);

    assert.deepEqual(rows, [
      { date: "2026-12-31", isToday: true, steps: 5895, activeKcal: 232 },
      { date: "2026-12-30", isToday: false, steps: 17210, activeKcal: 710 },
      { date: "2026-12-28", isToday: false, steps: null, activeKcal: 420 },
      { date: "2026-12-25", isToday: false, steps: 7100, activeKcal: null },
    ]);
  });

  it("keeps today first with null metrics while listing recorded past days below it", () => {
    const todayKey: DateKey = "2026-12-31";
    const entries: DailyActivityEntry[] = [
      makeActivityEntry("2026-12-29", { steps: 8412, activeKcal: 470 }),
      makeActivityEntry("2026-12-30", { steps: 9200, activeKcal: 510 }),
    ];

    const summary = computeActivityWindowSummary(entries, todayKey, 7);
    const rows = buildActivityDailyLog(summary);

    assert.deepEqual(rows, [
      { date: "2026-12-31", isToday: true, steps: null, activeKcal: null },
      { date: "2026-12-30", isToday: false, steps: 9200, activeKcal: 510 },
      { date: "2026-12-29", isToday: false, steps: 8412, activeKcal: 470 },
    ]);
  });
});
