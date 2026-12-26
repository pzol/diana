import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import type { DailyTargets, FoodEntry } from "@diana/contracts";
import {
  buildWidgetPayload,
  computeWidgetSnapshot,
  isWidgetPayloadDelivered,
  markWidgetPayloadDelivered,
  parseWidgetScanParam,
  resetWidgetPayloadCache,
  serializeWidgetSnapshot,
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

test("computeWidgetSnapshot returns zeroes on an empty day", () => {
  const snap = computeWidgetSnapshot({
    entries: [],
    targets: DEFAULT_TARGETS,
    dateKey: "2026-12-20",
    updatedAt: "2026-12-20T09:00:00.000Z",
  });

  assert.deepEqual(snap, {
    dateKey: "2026-12-20",
    kcal: 0,
    kcalTarget: 2000,
    kcalProgress: 0,
    protein: 0,
    proteinTarget: 170,
    proteinPct: 0,
    fat: 0,
    fatTarget: 40,
    fatPct: 0,
    carbs: 0,
    carbsTarget: 190,
    carbsPct: 0,
    kcalAvg7d: null,
    dynamicTdeeKcal: null,
    weightScaleKg: null,
    weightTrendKg: null,
    weightTargetKg: null,
    weightDelta7dKg: null,
    weightTrendPoints: [],
    weightScalePoints: [],
    updatedAt: "2026-12-20T09:00:00.000Z",
  });
});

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
  assert.equal(JSON.parse(serializeWidgetSnapshot(snap)).kcal, 500);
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
