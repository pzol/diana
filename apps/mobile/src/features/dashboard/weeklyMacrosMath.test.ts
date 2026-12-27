import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeDailySeriesWithEma,
  computeMacroCompliance,
  shiftDateKey,
  type DailyTargets,
  type DailyTrendPoint,
  type FoodEntry,
} from "@diana/contracts";
import {
  buildWeeklyMacroBuckets,
  complianceTone,
  computeEnergySplit,
  computeMacroEmaSeries,
  computeMacroRowScale,
  computePfcOverallCompliancePct,
  computeTargetBand,
  defaultSelectedIndex,
  evaluateMacroStatus,
  resolveMacroWindowConfig,
} from "./weeklyMacrosMath";

const TARGETS: DailyTargets = { kcal: 2170, protein: 187, fat: 60, carbs: 221 };

describe("weeklyMacrosMath", () => {
  it("computes calorie-weighted percentages summing to 100", () => {
    const split = computeEnergySplit(174, 44, 216);
    assert.equal(split.proteinKcal, 696);
    assert.equal(split.fatKcal, 396);
    assert.equal(split.carbsKcal, 864);
    assert.equal(split.totalKcal, 1956);
    assert.equal(split.proteinPct + split.fatPct + split.carbsPct, 100);
    assert.equal(split.proteinPct, 36);
    assert.equal(split.fatPct, 20);
    assert.equal(split.carbsPct, 44);
  });

  it("handles zero or negative macro inputs safely", () => {
    const split = computeEnergySplit(0, 0, 0);
    assert.equal(split.totalKcal, 0);
    assert.equal(split.proteinPct, 0);
    assert.equal(split.fatPct, 0);
    assert.equal(split.carbsPct, 0);
  });

  it("computes independent Y-axis scales with headroom above values and target", () => {
    const fatScale = computeMacroRowScale("fat", [35, 40, 44, 56], 40);
    assert.ok(fatScale.maxY >= 60);
    assert.equal(fatScale.maxY % 5, 0);
    assert.equal(fatScale.midY, Math.round(fatScale.maxY / 2));

    const proteinScale = computeMacroRowScale("protein", [150, 174, 185], 170);
    assert.ok(proteinScale.maxY >= 210);
    assert.equal(proteinScale.maxY % 10, 0);
  });

  it("computes clamped target bands matching compliance ratios", () => {
    const fatBand = computeTargetBand("fat", 40, 65);
    assert.equal(fatBand.low, 30);
    assert.equal(fatBand.high, 46);

    const carbsBand = computeTargetBand("carbs", 200, 260);
    assert.equal(carbsBand.low, 170);
    assert.equal(carbsBand.high, 230);

    const proteinBand = computeTargetBand("protein", 170, 220);
    assert.equal(proteinBand.low, 153);
    assert.equal(proteinBand.high, 195.5);
  });

  it("evaluates macro status on exact band edges, target=0, and semantic tones", () => {
    assert.equal(evaluateMacroStatus("protein", 220, 187, true), "hit"); // >= 90% has no upper cap
    assert.equal(evaluateMacroStatus("protein", 187 * 0.9, 187, true), "hit"); // exact lower edge
    assert.equal(evaluateMacroStatus("protein", 150, 187, true), "under");
    assert.equal(evaluateMacroStatus("fat", 60 * 0.75, 60, true), "hit"); // exact lower edge
    assert.equal(evaluateMacroStatus("fat", 60 * 1.15, 60, true), "hit"); // exact upper edge
    assert.equal(evaluateMacroStatus("fat", 75, 60, true), "over");
    assert.equal(evaluateMacroStatus("carbs", 221 * 0.85, 221, true), "hit");
    assert.equal(evaluateMacroStatus("carbs", 0, 221, false), "empty");
    assert.equal(evaluateMacroStatus("protein", 0, 0, true), "hit");
    assert.equal(evaluateMacroStatus("protein", 10, 0, true), "over");

    assert.equal(complianceTone(80, 6), "success");
    assert.equal(complianceTone(50, 6), "warning");
    assert.equal(complianceTone(17, 6), "danger");
    assert.equal(complianceTone(0, 0), "neutral");

    assert.equal(computePfcOverallCompliancePct(1, 3, 4, 6), 44);
    assert.equal(computePfcOverallCompliancePct(0, 0, 0, 0), 0);
  });

  it("evaluates weekly bucket compliance on raw averages and tracks lastLoggedDateKey", () => {
    // 5 logged days averaging 168.4g protein vs 187g target (90% = 168.3g -> hit even though rounded avg is 168)
    const points: DailyTrendPoint[] = [
      { dateKey: "2026-12-21", kcal: 2000, protein: 168, fat: 60, carbs: 210, emaKcal: 2000, hasEntries: true },
      { dateKey: "2026-12-22", kcal: 2000, protein: 168, fat: 60, carbs: 210, emaKcal: 2000, hasEntries: true },
      { dateKey: "2026-12-23", kcal: 2000, protein: 168, fat: 60, carbs: 210, emaKcal: 2000, hasEntries: true },
      { dateKey: "2026-12-24", kcal: 2000, protein: 169, fat: 60, carbs: 210, emaKcal: 2000, hasEntries: true },
      { dateKey: "2026-12-25", kcal: 2000, protein: 169, fat: 60, carbs: 210, emaKcal: 2000, hasEntries: true },
      { dateKey: "2026-12-26", kcal: 0, protein: 0, fat: 0, carbs: 0, emaKcal: 2000, hasEntries: false },
      { dateKey: "2026-12-27", kcal: 0, protein: 0, fat: 0, carbs: 0, emaKcal: 2000, hasEntries: false },
    ];
    const buckets = buildWeeklyMacroBuckets(points, [true, true, true, true, true, false, false], TARGETS);
    assert.equal(buckets.length, 1);
    assert.equal(buckets[0]?.avgProtein, 168);
    assert.equal(buckets[0]?.status.protein, "hit");
    assert.equal(buckets[0]?.lastLoggedDateKey, "2026-12-25");

    const emptyBuckets = buildWeeklyMacroBuckets(points, [false, false, false, false, false, false, false], TARGETS);
    assert.equal(emptyBuckets[0]?.loggedDays, 0);
    assert.equal(emptyBuckets[0]?.lastLoggedDateKey, null);
    assert.equal(emptyBuckets[0]?.status.protein, "empty");
  });

  it("computes a 7-day EMA series carrying forward across unlogged days", () => {
    const ema = computeMacroEmaSeries([0, 160, 0, 200], [false, true, false, true], 7);
    assert.equal(ema[0], null);
    assert.equal(ema[1], 160);
    assert.equal(ema[2], 160); // carried forward across unlogged day
    assert.equal(ema[3], 170); // 0.25 * 200 + 0.75 * 160
  });

  it("groups 90 daily points into 13 end-anchored weekly buckets", () => {
    const points: DailyTrendPoint[] = [];
    const loggedMask: boolean[] = [];
    for (let offset = -89; offset <= 0; offset += 1) {
      const dateKey = shiftDateKey("2026-12-27", offset);
      const isLogged = offset !== 0; // today unlogged
      points.push({
        dateKey,
        kcal: isLogged ? 2100 : 0,
        protein: isLogged ? 180 : 0,
        fat: isLogged ? 60 : 0,
        carbs: isLogged ? 210 : 0,
        emaKcal: 2100,
        hasEntries: isLogged,
      });
      loggedMask.push(isLogged);
    }

    const buckets = buildWeeklyMacroBuckets(points, loggedMask, TARGETS);
    assert.equal(buckets.length, 13);
    assert.equal(buckets[0]?.totalDays, 6);
    assert.equal(buckets[12]?.totalDays, 7);
    assert.equal(buckets[12]?.endDateKey, "2026-12-27");
    assert.equal(buckets[12]?.loggedDays, 6);
    assert.equal(buckets[12]?.avgProtein, 180);
    assert.equal(buckets[12]?.status.protein, "hit");
    assert.equal(buckets[12]?.status.fat, "hit");
    assert.equal(buckets[12]?.status.carbs, "hit");
  });

  it("selects the latest logged index by default and falls back to last when empty", () => {
    assert.equal(defaultSelectedIndex([true, true, false]), 1);
    assert.equal(defaultSelectedIndex([false, false, false]), 2);
    assert.equal(defaultSelectedIndex([]), 0);
  });

  it("resolves 7d+today, 30d+today, and 90d completed windows with today excluded from compliance", () => {
    const today = "2026-12-27";

    const w7 = resolveMacroWindowConfig(today, 7);
    assert.deepEqual(w7, {
      complianceEndDateKey: "2026-12-26",
      seriesEndDateKey: "2026-12-27",
      seriesWindowDays: 8,
      includesToday: true,
    });

    const w30 = resolveMacroWindowConfig(today, 30);
    assert.deepEqual(w30, {
      complianceEndDateKey: "2026-12-26",
      seriesEndDateKey: "2026-12-27",
      seriesWindowDays: 31,
      includesToday: true,
    });

    const w90 = resolveMacroWindowConfig(today, 90);
    assert.deepEqual(w90, {
      complianceEndDateKey: "2026-12-26",
      seriesEndDateKey: "2026-12-26",
      seriesWindowDays: 90,
      includesToday: false,
    });

    // End-to-end check: 7 completed compliant days + low-intake today still yields 100% compliance across 7/7d
    // while the chart series exposes all 8 days (7 completed + today).
    const makeEntry = (date: string, kcal: number, protein: number, fat: number, carbs: number): FoodEntry => ({
      id: `entry-${date}`,
      date,
      hour: 12,
      foodId: "food-1",
      name: "Meal",
      source: "custom",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
      kcal,
      protein,
      fat,
      carbs,
      status: "eaten",
      loggedAt: `${date}T12:00:00.000Z`,
    });

    const entries: FoodEntry[] = [];
    for (let offset = -7; offset <= -1; offset += 1) {
      entries.push(makeEntry(shiftDateKey(today, offset), 2170, 187, 60, 221));
    }
    // Today has partial mid-morning intake that would fail every macro band if counted
    entries.push(makeEntry(today, 532, 65, 8, 53));

    const trend = computeDailySeriesWithEma(entries, w7.seriesEndDateKey, w7.seriesWindowDays, 7);
    const compliance = computeMacroCompliance(entries, TARGETS, w7.complianceEndDateKey, 7);

    assert.equal(trend.points.length, 8);
    assert.equal(trend.points[0]?.dateKey, "2026-12-20");
    assert.equal(trend.points[6]?.dateKey, "2026-12-26");
    assert.equal(trend.points[7]?.dateKey, today);
    assert.equal(trend.points[7]?.protein, 65);

    assert.equal(compliance.loggedDays, 7);
    assert.equal(compliance.protein.compliantDays, 7);
    assert.equal(compliance.protein.compliancePct, 100);
    assert.equal(compliance.fat.compliancePct, 100);
    assert.equal(compliance.carbs.compliancePct, 100);
    assert.equal(compliance.protein.avg, 187);

    // Alignment: indices 0..6 in trend.points match compliance.protein.days[0..6]
    for (let i = 0; i < 7; i += 1) {
      assert.equal(trend.points[i]?.dateKey, compliance.protein.days[i]?.dateKey);
    }

    // 30d alignment (31 series points vs 30 compliance days) + EMA carries yesterday's value forward across today
    const entries30: FoodEntry[] = [];
    for (let offset = -30; offset <= -1; offset += 1) {
      entries30.push(makeEntry(shiftDateKey(today, offset), 2170, 187, 60, 221));
    }
    entries30.push(makeEntry(today, 532, 65, 8, 53));

    const trend30 = computeDailySeriesWithEma(entries30, w30.seriesEndDateKey, w30.seriesWindowDays, 7);
    const compliance30 = computeMacroCompliance(entries30, TARGETS, w30.complianceEndDateKey, 30);
    assert.equal(trend30.points.length, 31);
    assert.equal(compliance30.protein.days.length, 30);
    assert.equal(trend30.points[30]?.dateKey, today);
    for (let i = 0; i < 30; i += 1) {
      assert.equal(trend30.points[i]?.dateKey, compliance30.protein.days[i]?.dateKey);
    }

    const mask30 = trend30.points.map(
      (pt, idx) => pt.dateKey !== today && compliance30.protein.days[idx]?.status !== "empty",
    );
    const ema30 = computeMacroEmaSeries(
      trend30.points.map((p) => p.protein),
      mask30,
      7,
    );
    assert.equal(mask30[30], false);
    assert.equal(ema30[29], 187);
    assert.equal(ema30[30], ema30[29]); // today's 65g does not pull EMA down

    // 90d alignment (90 completed days ending yesterday)
    const trend90 = computeDailySeriesWithEma(entries30, w90.seriesEndDateKey, w90.seriesWindowDays, 7);
    const compliance90 = computeMacroCompliance(entries30, TARGETS, w90.complianceEndDateKey, 90);
    assert.equal(trend90.points.length, 90);
    assert.equal(compliance90.protein.days.length, 90);
    assert.equal(trend90.points[89]?.dateKey, "2026-12-26");
    for (let i = 0; i < 90; i += 1) {
      assert.equal(trend90.points[i]?.dateKey, compliance90.protein.days[i]?.dateKey);
    }
  });
});
