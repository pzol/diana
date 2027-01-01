import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DateKey, WeightSource } from "@diana/contracts";
import { roundBodyFatPct } from "../../lib/bodyCompositionSync";
import { roundWeightKg } from "../../lib/weightSync";
import {
  BOWEL_STRIP_BASELINE_OFFSET,
  BOWEL_STRIP_HEIGHT,
  buildRecentTrendHistory,
  computeBowelStripDots,
  computeBowelStripLayout,
  computeTrendChartGeometry,
  computeTrendWindowStats,
  countBowelEntriesByDate,
  filterTrendPointsByRange,
  formatWeightSourceLabel,
  getBowelDotRadii,
  getSignedDeltaColor,
  type TrendSeriesPoint,
} from "./trendDetails";

function makePoint(
  date: DateKey,
  value: number,
  source: WeightSource = "health-connect",
  trend = value,
): TrendSeriesPoint {
  return { date, value, trend, source };
}

describe("trendDetails", () => {
  describe("filterTrendPointsByRange", () => {
    const series: TrendSeriesPoint[] = [
      makePoint("2026-08-01", 90.0),
      makePoint("2026-09-29", 88.5), // 90 days before 2026-12-28
      makePoint("2026-11-27", 87.2), // 31 days before 2026-12-28
      makePoint("2026-11-28", 87.0), // exactly 30 days before 2026-12-28 (inclusive boundary)
      makePoint("2026-12-20", 86.0), // 8 days before 2026-12-28
      makePoint("2026-12-21", 85.8), // exactly 7 days before 2026-12-28 (inclusive boundary)
      makePoint("2026-12-28", 85.1),
    ];

    test("returns empty array for empty input", () => {
      assert.deepEqual(filterTrendPointsByRange([], 7), []);
      assert.deepEqual(filterTrendPointsByRange([], 30), []);
      assert.deepEqual(filterTrendPointsByRange([], 90), []);
      assert.deepEqual(filterTrendPointsByRange([], 0), []);
    });

    test("returns a copy of single-point array for any range", () => {
      const single = [makePoint("2026-12-28", 85.1)];
      assert.deepEqual(filterTrendPointsByRange(single, 7), single);
      assert.deepEqual(filterTrendPointsByRange(single, 30), single);
      assert.deepEqual(filterTrendPointsByRange(single, 90), single);
      assert.deepEqual(filterTrendPointsByRange(single, 0), single);
      assert.notEqual(filterTrendPointsByRange(single, 30), single);
    });

    test("filters to 7D with inclusive boundary (daysBetweenDateKeys === 7)", () => {
      const filtered = filterTrendPointsByRange(series, 7);
      assert.deepEqual(
        filtered.map((pt) => pt.date),
        ["2026-12-21", "2026-12-28"],
      );
    });

    test("filters to 30D with inclusive boundary (daysBetweenDateKeys === 30)", () => {
      const filtered = filterTrendPointsByRange(series, 30);
      assert.deepEqual(
        filtered.map((pt) => pt.date),
        ["2026-11-28", "2026-12-20", "2026-12-21", "2026-12-28"],
      );
    });

    test("filters to 90D with inclusive boundary", () => {
      const filtered = filterTrendPointsByRange(series, 90);
      assert.deepEqual(
        filtered.map((pt) => pt.date),
        ["2026-09-29", "2026-11-27", "2026-11-28", "2026-12-20", "2026-12-21", "2026-12-28"],
      );
    });

    test("returns all points when range is 0 (ALL)", () => {
      const filtered = filterTrendPointsByRange(series, 0);
      assert.deepEqual(filtered, series);
      assert.notEqual(filtered, series);
    });
  });

  describe("computeTrendWindowStats", () => {
    test("returns null for empty points", () => {
      assert.equal(computeTrendWindowStats([], roundWeightKg), null);
    });

    test("returns null change for a single point", () => {
      assert.deepEqual(computeTrendWindowStats([makePoint("2026-12-28", 85.1)], roundWeightKg), {
        low: 85.1,
        high: 85.1,
        avg: 85.1,
        change: null,
      });
    });

    test("matches the worked scale weight example from Spec 0121", () => {
      const points = [
        makePoint("2026-12-20", 86.0, "health-connect"),
        makePoint("2026-12-22", 85.6, "health-connect"),
        makePoint("2026-12-26", 85.3, "manual"),
        makePoint("2026-12-28", 85.1, "health-connect"),
      ];

      assert.deepEqual(computeTrendWindowStats(points, roundWeightKg), {
        low: 85.1,
        high: 86.0,
        avg: 85.5,
        change: -0.9,
      });
    });

    test("computes body fat % window stats", () => {
      const bfPoints = [makePoint("2026-12-22", 21.2), makePoint("2026-12-28", 20.7)];
      assert.deepEqual(computeTrendWindowStats(bfPoints, roundBodyFatPct), {
        low: 20.7,
        high: 21.2,
        avg: 21.0,
        change: -0.5,
      });
    });
  });

  describe("buildRecentTrendHistory", () => {
    const allPoints = [
      makePoint("2026-11-15", 87.2, "health-connect"),
      makePoint("2026-12-20", 86.0, "health-connect"),
      makePoint("2026-12-22", 85.6, "health-connect"),
      makePoint("2026-12-26", 85.3, "manual"),
      makePoint("2026-12-28", 85.1, "health-connect"),
    ];

    test("returns newest-first history with null delta for the earliest reading overall", () => {
      const history = buildRecentTrendHistory(allPoints, allPoints, roundWeightKg, 10);
      assert.deepEqual(history, [
        { date: "2026-12-28", value: 85.1, deltaFromPrev: -0.2, source: "health-connect" },
        { date: "2026-12-26", value: 85.3, deltaFromPrev: -0.3, source: "manual" },
        { date: "2026-12-22", value: 85.6, deltaFromPrev: -0.4, source: "health-connect" },
        { date: "2026-12-20", value: 86.0, deltaFromPrev: -1.2, source: "health-connect" },
        { date: "2026-11-15", value: 87.2, deltaFromPrev: null, source: "health-connect" },
      ]);
    });

    test("computes deltaFromPrev for the oldest reading in a 30D slice using its predecessor in allPoints", () => {
      const rangePoints = filterTrendPointsByRange(allPoints, 30);
      const history = buildRecentTrendHistory(allPoints, rangePoints, roundWeightKg, 10);
      assert.deepEqual(history, [
        { date: "2026-12-28", value: 85.1, deltaFromPrev: -0.2, source: "health-connect" },
        { date: "2026-12-26", value: 85.3, deltaFromPrev: -0.3, source: "manual" },
        { date: "2026-12-22", value: 85.6, deltaFromPrev: -0.4, source: "health-connect" },
        { date: "2026-12-20", value: 86.0, deltaFromPrev: -1.2, source: "health-connect" },
      ]);
    });

    test("truncates to limit keeping the newest readings", () => {
      const history = buildRecentTrendHistory(allPoints, allPoints, roundWeightKg, 2);
      assert.deepEqual(history, [
        { date: "2026-12-28", value: 85.1, deltaFromPrev: -0.2, source: "health-connect" },
        { date: "2026-12-26", value: 85.3, deltaFromPrev: -0.3, source: "manual" },
      ]);
    });

    test("returns empty array when limit is 0", () => {
      assert.deepEqual(buildRecentTrendHistory(allPoints, allPoints, roundWeightKg, 0), []);
    });
  });

  describe("computeTrendChartGeometry", () => {
    const pts = [makePoint("2026-12-20", 86.0, "health-connect", 86.2), makePoint("2026-12-28", 85.1, "manual", 85.6)];

    test("returns null when fewer than 2 points or width too small", () => {
      assert.equal(
        computeTrendChartGeometry({
          points: [pts[0]!],
          chartWidth: 300,
          chartHeight: 172,
          padTop: 16,
          padBottom: 24,
          padLeft: 48,
          padRight: 12,
          formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
        }),
        null,
      );
      assert.equal(
        computeTrendChartGeometry({
          points: pts,
          chartWidth: 60,
          chartHeight: 172,
          padTop: 16,
          padBottom: 24,
          padLeft: 48,
          padRight: 12,
          formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
        }),
        null,
      );
    });

    test("computes axis bounds, path, and bottom axis visibility", () => {
      const geom = computeTrendChartGeometry({
        points: pts,
        chartWidth: 300,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
      });
      assert.ok(geom);
      assert.equal(geom.minLabel, "85.1 kg");
      assert.equal(geom.maxLabel, "86.2 kg");
      assert.equal(geom.coords.length, 2);
      assert.equal(geom.coords[0]!.x, 48);
      assert.equal(geom.lastCoord.x, 288);
      assert.equal(geom.showBottomAxis, true);
      assert.equal(geom.lastDateLabel, "28 Dec");
      assert.equal(geom.carryForward, null);
      assert.ok(geom.trendPath.startsWith("M48.0,"));
    });

    test("extends x-axis and computes carryForward when extendToDate > lastDate (worked example)", () => {
      const workedPts = [
        makePoint("2026-11-22", 88.2, "health-connect", 88.0),
        makePoint("2026-12-29", 85.5, "health-connect", 85.6),
      ];
      // padLeft = 48, padRight = 12, chartWidth = 460 -> innerW = 400
      // 2026-11-22 to 2026-12-29 = 37 days; 2026-11-22 to 2027-01-01 = 40 days
      const geom = computeTrendChartGeometry({
        points: workedPts,
        chartWidth: 460,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
        extendToDate: "2027-01-01",
      });

      assert.ok(geom);
      assert.equal(geom.lastDateLabel, "1 Jan");
      assert.equal(geom.coords[0]!.x, 48);
      assert.equal(geom.lastCoord.x, 48 + (37 / 40) * 400);
      assert.deepEqual(geom.carryForward, {
        x1: geom.lastCoord.x,
        x2: 448,
        y: geom.lastCoord.trendY,
      });
    });

    test("does not carry forward when extendToDate equals or precedes lastDate", () => {
      const base = computeTrendChartGeometry({
        points: pts,
        chartWidth: 300,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
      });
      const sameDay = computeTrendChartGeometry({
        points: pts,
        chartWidth: 300,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
        extendToDate: "2026-12-28",
      });
      const earlierDay = computeTrendChartGeometry({
        points: pts,
        chartWidth: 300,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
        extendToDate: "2026-12-25",
      });

      assert.ok(base);
      assert.deepEqual(sameDay, base);
      assert.deepEqual(earlierDay, base);
      assert.equal(sameDay?.carryForward, null);
      assert.equal(earlierDay?.carryForward, null);
    });

    test("hides bottom axis when all values are identical", () => {
      const flat = [makePoint("2026-12-20", 85.0), makePoint("2026-12-28", 85.0)];
      const geom = computeTrendChartGeometry({
        points: flat,
        chartWidth: 300,
        chartHeight: 172,
        padTop: 16,
        padBottom: 24,
        padLeft: 48,
        padRight: 12,
        formatAxisLabel: (v) => `${v.toFixed(1)} kg`,
      });
      assert.ok(geom);
      assert.equal(geom.showBottomAxis, false);
    });
  });

  describe("getSignedDeltaColor & formatWeightSourceLabel", () => {
    test("maps signed delta to semantic color tokens", () => {
      assert.equal(getSignedDeltaColor(null), "textMuted");
      assert.equal(getSignedDeltaColor(0), "textMuted");
      assert.equal(getSignedDeltaColor(-0.04), "textMuted");
      assert.equal(getSignedDeltaColor(-0.1), "primary");
      assert.equal(getSignedDeltaColor(0.2), "warning");
    });

    test("formats health-connect per platform and manual consistently", () => {
      assert.equal(formatWeightSourceLabel("health-connect", true), "Apple Health");
      assert.equal(formatWeightSourceLabel("health-connect", false), "Health Connect");
      assert.equal(formatWeightSourceLabel("manual", true), "Manual");
      assert.equal(formatWeightSourceLabel("manual", false), "Manual");
    });
  });

  describe("bowel strip helpers", () => {
    test("countBowelEntriesByDate returns empty map for empty input and aggregates multi-log days", () => {
      assert.deepEqual(countBowelEntriesByDate([]), {});
      assert.deepEqual(
        countBowelEntriesByDate([
          { date: "2026-12-20" },
          { date: "2026-12-22" },
          { date: "2026-12-20" },
          { date: "2026-12-25" },
          { date: "2026-12-22" },
          { date: "2026-12-22" },
        ]),
        {
          "2026-12-20": 2,
          "2026-12-22": 3,
          "2026-12-25": 1,
        },
      );
    });

    test("computeBowelStripDots returns empty array for undefined, empty, invalid range, or narrow width", () => {
      assert.deepEqual(
        computeBowelStripDots({
          bowelCountsByDate: undefined,
          firstDate: "2026-12-20",
          lastDate: "2026-12-28",
          chartWidth: 300,
          padLeft: 48,
          padRight: 12,
        }),
        [],
      );
      assert.deepEqual(
        computeBowelStripDots({
          bowelCountsByDate: {},
          firstDate: "2026-12-20",
          lastDate: "2026-12-28",
          chartWidth: 300,
          padLeft: 48,
          padRight: 12,
        }),
        [],
      );
      assert.deepEqual(
        computeBowelStripDots({
          bowelCountsByDate: { "2026-12-24": 1 },
          firstDate: "2026-12-28",
          lastDate: "2026-12-20",
          chartWidth: 300,
          padLeft: 48,
          padRight: 12,
        }),
        [],
      );
      assert.deepEqual(
        computeBowelStripDots({
          bowelCountsByDate: { "2026-12-24": 1 },
          firstDate: "2026-12-20",
          lastDate: "2026-12-28",
          chartWidth: 80, // equals padLeft + padRight + 20
          padLeft: 48,
          padRight: 12,
        }),
        [],
      );
    });

    test("computeBowelStripDots filters out-of-range and non-positive counts, sorts ascending, and computes exact x coords", () => {
      const dots = computeBowelStripDots({
        bowelCountsByDate: {
          "2026-12-19": 2, // before firstDate
          "2026-12-29": 1, // after lastDate
          "2026-12-24": 0, // zero count ignored
          "2026-12-28": 1, // lastDate boundary
          "2026-12-22": 3, // mid-window date without a weigh-in
          "2026-12-20": 2, // firstDate boundary
        },
        firstDate: "2026-12-20",
        lastDate: "2026-12-28",
        chartWidth: 300, // innerW = 300 - 48 - 12 = 240, totalDays = 8 -> 30px/day
        padLeft: 48,
        padRight: 12,
      });

      assert.deepEqual(dots, [
        { date: "2026-12-20", x: 48, count: 2 },
        { date: "2026-12-22", x: 108, count: 3 },
        { date: "2026-12-28", x: 288, count: 1 },
      ]);
    });

    test("computeBowelStripDots handles single-day window (firstDate === lastDate)", () => {
      const dots = computeBowelStripDots({
        bowelCountsByDate: { "2026-12-20": 1 },
        firstDate: "2026-12-20",
        lastDate: "2026-12-20",
        chartWidth: 300,
        padLeft: 48,
        padRight: 12,
      });

      assert.deepEqual(dots, [{ date: "2026-12-20", x: 48, count: 1 }]);
    });

    test("getBowelDotRadii prevents adjacent-day dot overlap at 30, 45, and 90 days on a 260px phone plot", () => {
      const innerWidth = 260;
      for (const days of [30, 45, 90]) {
        const pxPerDay = innerWidth / days;
        const radii = getBowelDotRadii(innerWidth, days);
        assert.ok(
          radii.single * 2 < pxPerDay,
          `expected single dot diameter (${radii.single * 2}) < pxPerDay (${pxPerDay}) at ${days}d`,
        );
        assert.ok(radii.multi >= radii.single);
        assert.ok(radii.halo > radii.multi);
      }

      // Caps at standard desktop/7d radii when space is plentiful, floors at legible minimum on multi-year ALL windows.
      assert.deepEqual(getBowelDotRadii(260, 7), { single: 3, multi: 3.6, halo: 5.5 });
      assert.deepEqual(getBowelDotRadii(260, 365), { single: 0.9, multi: 1.2, halo: 2.0 });
    });

    test("computeBowelStripLayout reserves height only when dots exist in window", () => {
      const pts = [makePoint("2026-12-20", 86.0), makePoint("2026-12-28", 85.1)];
      const inactive = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: { "2026-12-10": 1 },
        chartWidth: 320,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
      });
      assert.equal(inactive.hasStrip, false);
      assert.equal(inactive.chartHeight, 172);
      assert.equal(inactive.padBottom, 24);

      const active = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: { "2026-12-24": 2 },
        chartWidth: 320,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
      });
      assert.equal(active.hasStrip, true);
      assert.equal(active.chartHeight, 172 + BOWEL_STRIP_HEIGHT);
      assert.equal(active.padBottom, 24 + BOWEL_STRIP_HEIGHT);
      assert.equal(active.stripY, 172 + BOWEL_STRIP_HEIGHT - BOWEL_STRIP_BASELINE_OFFSET);
      assert.equal(active.dots.length, 1);
    });

    test("computeBowelStripLayout extends window to extendToDate, aligns dots, and ignores dots after extendToDate", () => {
      const pts = [makePoint("2026-11-22", 88.2), makePoint("2026-12-29", 85.5)];
      // innerW = 460 - 48 - 12 = 400; 2026-11-22..2027-01-01 = 40 days -> 10px/day
      const layout = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: {
          "2026-12-29": 1, // day 37 -> x = 48 + 370 = 418
          "2026-12-30": 2, // day 38 -> x = 48 + 380 = 428 (between lastDate and extendToDate)
          "2027-01-01": 1, // day 40 -> x = 48 + 400 = 448 (at extendToDate)
          "2027-01-02": 3, // after extendToDate -> ignored
        },
        chartWidth: 460,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
        extendToDate: "2027-01-01",
      });

      assert.equal(layout.hasStrip, true);
      assert.deepEqual(layout.dots, [
        { date: "2026-12-29", x: 418, count: 1 },
        { date: "2026-12-30", x: 428, count: 2 },
        { date: "2027-01-01", x: 448, count: 1 },
      ]);
      assert.deepEqual(layout.radii, getBowelDotRadii(400, 40));
    });

    test("computeBowelStripLayout ignores extendToDate when extendToDate <= lastDate", () => {
      const pts = [makePoint("2026-12-20", 86.0), makePoint("2026-12-28", 85.1)];
      const counts = { "2026-12-24": 1, "2026-12-29": 2 };
      const base = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: counts,
        chartWidth: 320,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
      });
      const sameDay = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: counts,
        chartWidth: 320,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
        extendToDate: "2026-12-28",
      });
      const earlierDay = computeBowelStripLayout({
        points: pts,
        bowelCountsByDate: counts,
        chartWidth: 320,
        baseHeight: 172,
        basePadBottom: 24,
        padLeft: 48,
        padRight: 12,
        extendToDate: "2026-12-25",
      });

      assert.deepEqual(sameDay, base);
      assert.deepEqual(earlierDay, base);
    });
  });
});
