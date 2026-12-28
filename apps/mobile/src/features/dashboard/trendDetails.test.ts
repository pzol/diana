import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DateKey, WeightSource } from "@diana/contracts";
import { roundBodyFatPct } from "../../lib/bodyCompositionSync";
import { roundWeightKg } from "../../lib/weightSync";
import {
  buildRecentTrendHistory,
  computeTrendChartGeometry,
  computeTrendWindowStats,
  filterTrendPointsByRange,
  formatWeightSourceLabel,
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
      assert.ok(geom.trendPath.startsWith("M48.0,"));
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
});
