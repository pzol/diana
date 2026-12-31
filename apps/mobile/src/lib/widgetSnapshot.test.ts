import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import type { DailyActivityEntry, DailyTargets, FoodEntry } from "@diana/contracts";
import {
  buildWidgetPayload,
  computeWidgetSnapshot,
  DEFAULT_WIDGET_ACTIVE_KCAL_TARGET,
  DEFAULT_WIDGET_STEPS_TARGET,
  isWidgetPayloadDelivered,
  markWidgetPayloadDelivered,
  parseWidgetAiSnapParam,
  parseWidgetDateParam,
  parseWidgetScanParam,
  resetWidgetPayloadCache,
} from "./widgetSnapshot";

const DEFAULT_TARGETS: DailyTargets = {
  kcal: 2000,
  protein: 170,
  fat: 40,
  carbs: 190,
};

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: overrides.id ?? "e-1",
    date: overrides.date ?? "2026-12-20",
    hour: overrides.hour ?? 8,
    foodId: overrides.foodId ?? "oats",
    name: overrides.name ?? "Owsianka",
    source: overrides.source ?? "polish-staples",
    servingId: overrides.servingId ?? "g",
    servingLabel: overrides.servingLabel ?? "g",
    servingGrams: overrides.servingGrams ?? 1,
    amount: overrides.amount ?? 100,
    totalGrams: overrides.totalGrams ?? 100,
    kcal: overrides.kcal ?? 400,
    protein: overrides.protein ?? 20,
    fat: overrides.fat ?? 8,
    carbs: overrides.carbs ?? 60,
    status: overrides.status ?? "eaten",
    loggedAt: overrides.loggedAt ?? "2026-12-20T08:00:00.000Z",
  };
}

test("computeWidgetSnapshot aggregates partial-day eaten entries and ignores other dates", () => {
  const snap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "e-1", date: "2026-12-20", kcal: 588, protein: 60, fat: 10.4, carbs: 67.2 }),
      makeEntry({ id: "e-2", date: "2026-12-20", kcal: 600, protein: 59.6, fat: 9.2, carbs: 69.8 }),
      makeEntry({ id: "e-other", date: "2026-12-19", kcal: 999, protein: 99, fat: 50, carbs: 100 }),
    ],
    targets: { kcal: 2000, protein: 171, fat: 40, carbs: 190 },
    dateKey: "2026-12-20",
    updatedAt: "2026-12-20T14:00:00.000Z",
  });

  assert.equal(snap.kcal, 1188);
  assert.equal(snap.kcalTarget, 2000);
  assert.equal(snap.kcalProgress, 0.594);
  assert.equal(snap.protein, 120);
  assert.equal(snap.proteinPct, 70);
  assert.equal(snap.fat, 20);
  assert.equal(snap.fatPct, 49);
  assert.equal(snap.carbs, 137);
  assert.equal(snap.carbsPct, 72);
});

test("computeWidgetSnapshot excludes planned entries", () => {
  const snap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "e-eaten", kcal: 500, protein: 40, fat: 10, carbs: 50, status: "eaten" }),
      makeEntry({ id: "e-planned", kcal: 900, protein: 80, fat: 25, carbs: 90, status: "planned" }),
    ],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    updatedAt: "2026-12-20T12:00:00.000Z",
  });

  assert.equal(snap.kcal, 500);
  assert.equal(snap.kcalProgress, 0.25);
  assert.equal(snap.protein, 40);
  assert.equal(snap.fat, 10);
  assert.equal(snap.carbs, 50);
});

test("computeWidgetSnapshot clamps kcalProgress to 1.0 when over target", () => {
  const snap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "e-1", kcal: 1600, protein: 120, fat: 30, carbs: 150 }),
      makeEntry({ id: "e-2", kcal: 1200, protein: 90, fat: 20, carbs: 100 }),
    ],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    updatedAt: "2026-12-20T20:00:00.000Z",
  });

  assert.equal(snap.kcal, 2800);
  assert.equal(snap.kcalProgress, 1);
  assert.equal(snap.protein, 210);
  assert.equal(snap.proteinPct, 124);
  assert.equal(snap.fat, 50);
  assert.equal(snap.fatPct, 125);
  assert.equal(snap.carbs, 250);
  assert.equal(snap.carbsPct, 132);
});

test("computeWidgetSnapshot handles zero targets safely without NaN or Infinity", () => {
  const snap = computeWidgetSnapshot({
    entries: [makeEntry({ kcal: 500, protein: 30, fat: 10, carbs: 60 })],
    targets: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
    dateKey: "2026-12-20",
    updatedAt: "2026-12-20T10:00:00.000Z",
  });

  assert.equal(snap.kcalProgress, 0);
  assert.equal(snap.proteinPct, 0);
  assert.equal(snap.fatPct, 0);
  assert.equal(snap.carbsPct, 0);
});

test("computeWidgetSnapshot includes 7d calorie average and weight trend sparkline data", () => {
  const snap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "d1", date: "2026-12-19", kcal: 1900 }),
      makeEntry({ id: "d2", date: "2026-12-20", kcal: 1700 }),
    ],
    targets: { kcal: 2000, protein: 160, fat: 65, carbs: 200 },
    dateKey: "2026-12-20",
    weightEntries: [
      {
        id: "w1",
        date: "2026-12-13",
        recordedAt: "2026-12-13T07:00:00.000Z",
        weightKg: 82.0,
        source: "health-connect",
      },
      {
        id: "w2",
        date: "2026-12-20",
        recordedAt: "2026-12-20T07:00:00.000Z",
        weightKg: 81.2,
        source: "health-connect",
      },
    ],
    updatedAt: "2026-12-20T12:00:00.000Z",
  });

  assert.equal(snap.kcal, 1700);
  assert.equal(snap.kcalAvg7d, 1800);
  assert.equal(snap.weightScaleKg, 81.2);
  assert.ok(snap.weightTrendKg !== null && snap.weightTrendKg < 82.0);
  assert.ok(snap.weightDelta7dKg !== null && snap.weightDelta7dKg < 0);
  assert.equal(snap.weightTrendPoints.length, 2);
  assert.equal(snap.weightScalePoints.length, 2);
});

test("parseWidgetScanParam accepts truthy widget deep-link scan values", () => {
  assert.equal(parseWidgetScanParam("1"), true);
  assert.equal(parseWidgetScanParam("true"), true);
  assert.equal(parseWidgetScanParam(" TRUE "), true);
  assert.equal(parseWidgetScanParam(["1", "0"]), true);
  assert.equal(parseWidgetScanParam("0"), false);
  assert.equal(parseWidgetScanParam("false"), false);
  assert.equal(parseWidgetScanParam(undefined), false);
});

test("parseWidgetAiSnapParam accepts truthy widget deep-link aiSnap values", () => {
  assert.equal(parseWidgetAiSnapParam("1"), true);
  assert.equal(parseWidgetAiSnapParam("true"), true);
  assert.equal(parseWidgetAiSnapParam(" TRUE "), true);
  assert.equal(parseWidgetAiSnapParam(["1", "0"]), true);
  assert.equal(parseWidgetAiSnapParam("0"), false);
  assert.equal(parseWidgetAiSnapParam("false"), false);
  assert.equal(parseWidgetAiSnapParam(undefined), false);
});

test("parseWidgetDateParam validates calendar DateKeys and rejects malformed values", () => {
  assert.equal(parseWidgetDateParam("2026-12-25"), "2026-12-25");
  assert.equal(parseWidgetDateParam(" 2026-02-28 "), "2026-02-28");
  assert.equal(parseWidgetDateParam(["2026-12-25", "2026-12-24"]), "2026-12-25");
  assert.equal(parseWidgetDateParam("2026-02-30"), null);
  assert.equal(parseWidgetDateParam("not-a-date"), null);
  assert.equal(parseWidgetDateParam(undefined), null);
});

test("computeWidgetSnapshot populates streak fields, 7-day strip, and recoverable gap status line", () => {
  const snap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "s1", date: "2026-12-22" }),
      makeEntry({ id: "s2", date: "2026-12-23" }),
      makeEntry({ id: "s3", date: "2026-12-24" }),
      // 2026-12-25 missed
      makeEntry({ id: "s4", date: "2026-12-26" }),
      makeEntry({ id: "s5", date: "2026-12-27" }),
    ],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-27",
    updatedAt: "2026-12-27T12:00:00.000Z",
  });

  assert.equal(snap.streakCurrent, 2);
  assert.equal(snap.streakLongest, 3);
  assert.equal(snap.streakTodayStatus, "logged");
  assert.equal(snap.streakRecent7Days.length, 7);
  assert.equal(snap.streakRecoverableGapDate, "2026-12-25");
  assert.equal(snap.streakStatusLine, "Backfill 25 Dec to restore 6d");

  // Pending today with active streak and no gap
  const pendingSnap = computeWidgetSnapshot({
    entries: [makeEntry({ id: "p1", date: "2026-12-25" }), makeEntry({ id: "p2", date: "2026-12-26" })],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-27",
    dayFlags: { "2026-12-24": "fasting" },
    updatedAt: "2026-12-27T08:00:00.000Z",
  });
  assert.equal(pendingSnap.streakCurrent, 2);
  assert.equal(pendingSnap.streakTodayStatus, "pending");
  assert.equal(pendingSnap.streakRecoverableGapDate, null);
  assert.equal(pendingSnap.streakStatusLine, "Log today to reach 3d");
});

test("computeWidgetSnapshot precomputes +1 day, +2 days, and stale rollover streak snapshots", () => {
  // Case A: day 0 (Dec 27) was logged -> +1 day keeps streak 3 pending; +2 days breaks with Dec 28 recoverable gap
  const loggedSnap = computeWidgetSnapshot({
    entries: [
      makeEntry({ id: "l1", date: "2026-12-25" }),
      makeEntry({ id: "l2", date: "2026-12-26" }),
      makeEntry({ id: "l3", date: "2026-12-27" }),
    ],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-27",
    updatedAt: "2026-12-27T18:00:00.000Z",
  });
  assert.equal(loggedSnap.streakRollover.plus1Day.current, 3);
  assert.equal(loggedSnap.streakRollover.plus1Day.todayStatus, "pending");
  assert.equal(loggedSnap.streakRollover.plus1Day.recoverableGapDate, null);
  assert.equal(loggedSnap.streakRollover.plus1Day.statusLine, "Log today to reach 4d");
  assert.equal(loggedSnap.streakRollover.plus1Day.recent7Days[6]?.date, "2026-12-28");

  assert.equal(loggedSnap.streakRollover.plus2Days.current, 0);
  assert.equal(loggedSnap.streakRollover.plus2Days.todayStatus, "pending");
  assert.equal(loggedSnap.streakRollover.plus2Days.recoverableGapDate, "2026-12-28");
  assert.equal(loggedSnap.streakRollover.plus2Days.statusLine, "Backfill 28 Dec to restore 4d");

  assert.equal(loggedSnap.streakRollover.stale.current, 0);
  assert.equal(loggedSnap.streakRollover.stale.longest, 3);
  assert.equal(loggedSnap.streakRollover.stale.todayStatus, "pending");
  assert.equal(loggedSnap.streakRollover.stale.recoverableGapDate, null);
  assert.equal(loggedSnap.streakRollover.stale.statusLine, "Start a streak today");
  assert.deepEqual(
    loggedSnap.streakRollover.stale.recent7Days.map((d) => d.status),
    ["missed", "missed", "missed", "missed", "missed", "missed", "pending"],
  );

  // Case B: day 0 (Dec 27) was exempt -> +1 day keeps streak 2 pending (bridged through exempt Dec 27)
  const exemptSnap = computeWidgetSnapshot({
    entries: [makeEntry({ id: "e1", date: "2026-12-25" }), makeEntry({ id: "e2", date: "2026-12-26" })],
    dayFlags: { "2026-12-27": "fasting" },
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-27",
    updatedAt: "2026-12-27T18:00:00.000Z",
  });
  assert.equal(exemptSnap.streakRollover.plus1Day.current, 2);
  assert.equal(exemptSnap.streakRollover.plus1Day.todayStatus, "pending");
  assert.equal(exemptSnap.streakRollover.plus1Day.statusLine, "Log today to reach 3d");

  // Case C: day 0 (Dec 27) was pending -> +1 day breaks streak to 0 with Dec 27 recoverable gap; +2 days has no 1-day gap
  const pendingSnap = computeWidgetSnapshot({
    entries: [makeEntry({ id: "p1", date: "2026-12-25" }), makeEntry({ id: "p2", date: "2026-12-26" })],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-27",
    updatedAt: "2026-12-27T08:00:00.000Z",
  });
  assert.equal(pendingSnap.streakRollover.plus1Day.current, 0);
  assert.equal(pendingSnap.streakRollover.plus1Day.recoverableGapDate, "2026-12-27");
  assert.equal(pendingSnap.streakRollover.plus1Day.statusLine, "Backfill 27 Dec to restore 3d");
  assert.equal(pendingSnap.streakRollover.plus2Days.current, 0);
  assert.equal(pendingSnap.streakRollover.plus2Days.recoverableGapDate, null);
  assert.equal(pendingSnap.streakRollover.plus2Days.statusLine, "Start a streak today");
});

test("property: computeWidgetSnapshot always yields [0,1] progress and non-negative integers", () => {
  const entryArb = fc.record({
    kcal: fc.double({ min: 0, max: 3000, noNaN: true, noDefaultInfinity: true }),
    protein: fc.double({ min: 0, max: 250, noNaN: true, noDefaultInfinity: true }),
    fat: fc.double({ min: 0, max: 200, noNaN: true, noDefaultInfinity: true }),
    carbs: fc.double({ min: 0, max: 400, noNaN: true, noDefaultInfinity: true }),
    planned: fc.boolean(),
    sameDay: fc.boolean(),
  });
  const targetsArb = fc.record({
    kcal: fc.integer({ min: 0, max: 5000 }),
    protein: fc.integer({ min: 0, max: 400 }),
    fat: fc.integer({ min: 0, max: 250 }),
    carbs: fc.integer({ min: 0, max: 600 }),
  });

  fc.assert(
    fc.property(fc.array(entryArb, { maxLength: 12 }), targetsArb, (rawEntries, targets) => {
      const entries = rawEntries.map((r, idx) =>
        makeEntry({
          id: `p-${idx}`,
          date: r.sameDay ? "2026-12-20" : "2026-12-19",
          kcal: r.kcal,
          protein: r.protein,
          fat: r.fat,
          carbs: r.carbs,
          status: r.planned ? "planned" : "eaten",
        }),
      );
      const snap = computeWidgetSnapshot({
        entries,
        targets,
        dateKey: "2026-12-20",
        updatedAt: "2026-12-20T12:00:00.000Z",
      });
      assert.ok(snap.kcalProgress >= 0 && snap.kcalProgress <= 1);
      for (const field of [
        snap.kcal,
        snap.kcalTarget,
        snap.protein,
        snap.proteinTarget,
        snap.proteinPct,
        snap.fat,
        snap.fatTarget,
        snap.fatPct,
        snap.carbs,
        snap.carbsTarget,
        snap.carbsPct,
      ]) {
        assert.ok(Number.isInteger(field) && field >= 0);
      }
    }),
  );
});

test("widget payload cache ignores updatedAt, separates channels and can be reset", () => {
  resetWidgetPayloadCache();
  const input = {
    entries: [],
    targets: { kcal: 2000, protein: 150, fat: 70, carbs: 200 },
    dateKey: "2026-07-26",
  } satisfies Parameters<typeof computeWidgetSnapshot>[0];
  const first = buildWidgetPayload(computeWidgetSnapshot({ ...input, updatedAt: "2026-07-26T08:00:00.000Z" }));
  const later = buildWidgetPayload(computeWidgetSnapshot({ ...input, updatedAt: "2026-07-26T09:00:00.000Z" }));
  const nextDay = buildWidgetPayload(computeWidgetSnapshot({ ...input, dateKey: "2026-07-27" }));
  assert.notEqual(first.json, later.json);

  markWidgetPayloadDelivered("widget", first);
  assert.equal(isWidgetPayloadDelivered("widget", later), true);
  assert.equal(isWidgetPayloadDelivered("widget", nextDay), false);
  assert.equal(isWidgetPayloadDelivered("liveActivity", later), false);

  resetWidgetPayloadCache();
  assert.equal(isWidgetPayloadDelivered("widget", later), false);
});

test("computeWidgetSnapshot resolves shifted per-date targets from dayBudgetSchedule", () => {
  const targets = {
    kcal: 2100,
    protein: 160,
    fat: 70,
    carbs: 208,
    dayBudgetSchedule: { mode: "higher-weekends" as const },
  };
  // 2026-12-14 is Monday (-9% -> 1911 kcal), 2026-12-19 is Saturday (+12% -> 2352 kcal)
  const monSnap = computeWidgetSnapshot({ entries: [], targets, dateKey: "2026-12-14" });
  const satSnap = computeWidgetSnapshot({ entries: [], targets, dateKey: "2026-12-19" });

  assert.equal(monSnap.kcalTarget, 1911);
  assert.equal(monSnap.proteinTarget, 160);
  assert.equal(satSnap.kcalTarget, 2352);
  assert.equal(satSnap.proteinTarget, 160);
});

test("computeWidgetSnapshot populates today's activity metrics, ignores other dates, and applies default targets", () => {
  const activityEntries: DailyActivityEntry[] = [
    { date: "2026-12-19", steps: 11200, activeKcal: 540, source: "apple-health" },
    { date: "2026-12-20", steps: 6420.6, activeKcal: 319.4, source: "apple-health" },
    { date: "2026-12-21", steps: 3000, activeKcal: 120, source: "apple-health" },
  ];

  const snap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    activityEntries,
    updatedAt: "2026-12-20T14:00:00.000Z",
  });

  assert.equal(snap.todaySteps, 6421);
  assert.equal(snap.todayActiveKcal, 319);
  assert.equal(snap.stepsTarget, DEFAULT_WIDGET_STEPS_TARGET);
  assert.equal(snap.activeKcalTarget, DEFAULT_WIDGET_ACTIVE_KCAL_TARGET);
});

test("computeWidgetSnapshot handles missing, partial, negative, and non-finite activity values safely", () => {
  // Missing activityEntries altogether
  const missingSnap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
  });
  assert.equal(missingSnap.todaySteps, null);
  assert.equal(missingSnap.todayActiveKcal, null);
  assert.equal(missingSnap.stepsTarget, 8000);
  assert.equal(missingSnap.activeKcalTarget, 400);

  // Only other dates present
  const otherDateSnap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    activityEntries: [{ date: "2026-12-19", steps: 9000, activeKcal: 420, source: "health-connect" }],
  });
  assert.equal(otherDateSnap.todaySteps, null);
  assert.equal(otherDateSnap.todayActiveKcal, null);

  // Partial entry (steps only, activeKcal omitted)
  const partialSnap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    activityEntries: [{ date: "2026-12-20", steps: 0, source: "health-connect" }],
  });
  assert.equal(partialSnap.todaySteps, 0);
  assert.equal(partialSnap.todayActiveKcal, null);

  // Negative / NaN / Infinity values fall back safely
  const invalidSnap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    activityEntries: [{ date: "2026-12-20", steps: -50, activeKcal: Number.NaN, source: "apple-health" }],
  });
  assert.equal(invalidSnap.todaySteps, null);
  assert.equal(invalidSnap.todayActiveKcal, null);
  assert.equal(invalidSnap.stepsTarget, DEFAULT_WIDGET_STEPS_TARGET);
  assert.equal(invalidSnap.activeKcalTarget, DEFAULT_WIDGET_ACTIVE_KCAL_TARGET);
});

test("property: computeWidgetSnapshot always yields valid activity metrics and positive integer targets", () => {
  const numOrInvalidArb = fc.oneof(
    fc.constant(undefined),
    fc.double({ min: -1000, max: 50000, noDefaultInfinity: false }),
    fc.constant(Number.NaN),
    fc.constant(Number.POSITIVE_INFINITY),
    fc.constant(Number.NEGATIVE_INFINITY),
    fc.constant(-0),
  );
  const activityEntryArb = fc.record({
    sameDay: fc.boolean(),
    steps: numOrInvalidArb,
    activeKcal: numOrInvalidArb,
  });

  fc.assert(
    fc.property(fc.array(activityEntryArb, { maxLength: 6 }), (rawActivity) => {
      const activityEntries: DailyActivityEntry[] = rawActivity.map((item, idx) => ({
        date: item.sameDay ? "2026-12-20" : idx % 2 === 0 ? "2026-12-19" : "2026-12-21",
        ...(item.steps !== undefined ? { steps: item.steps } : {}),
        ...(item.activeKcal !== undefined ? { activeKcal: item.activeKcal } : {}),
        source: "apple-health",
      }));

      const snap = computeWidgetSnapshot({
        entries: [],
        targets: DEFAULT_TARGETS,
        dateKey: "2026-12-20",
        activityEntries,
        updatedAt: "2026-12-20T12:00:00.000Z",
      });

      assert.ok(snap.todaySteps === null || (Number.isInteger(snap.todaySteps) && snap.todaySteps >= 0));
      assert.ok(snap.todayActiveKcal === null || (Number.isInteger(snap.todayActiveKcal) && snap.todayActiveKcal >= 0));
      assert.equal(snap.stepsTarget, DEFAULT_WIDGET_STEPS_TARGET);
      assert.equal(snap.activeKcalTarget, DEFAULT_WIDGET_ACTIVE_KCAL_TARGET);
    }),
  );
});
