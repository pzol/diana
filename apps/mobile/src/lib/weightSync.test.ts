import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeGoalPlan, WeightEntrySchema, type WeightEntry } from "@diana/contracts";
import { z } from "zod";
import {
  applyGoalPlan,
  createInitialFoodLogState,
  logManualWeight,
  mergeSyncedWeightEntries,
  syncWeightToGoalPlan,
} from "../store/foodLogEngine";
import {
  computeHealthConnectReplaceWindow,
  computeWeightTrend,
  mapHealthConnectRecords,
  mergeWeightEntries,
} from "./weightSync";

describe("weightSync", () => {
  test("maps raw Health Connect records and filters invalid rows", () => {
    const mapped = mapHealthConnectRecords([
      { id: "hc-1", date: "2026-12-10", recordedAt: "2026-12-10T07:30:00.000Z", weightKg: 82.456 },
      { id: "", date: "2026-12-11", recordedAt: "2026-12-11T07:30:00.000Z", weightKg: 82.0 },
      { id: "hc-bad-date", date: "2026-99-99", recordedAt: "2026-12-11T07:30:00.000Z", weightKg: 82.0 },
      { id: "hc-too-low", date: "2026-12-12", recordedAt: "2026-12-12T07:30:00.000Z", weightKg: 5 },
      { id: "hc-too-high", date: "2026-12-13", recordedAt: "2026-12-13T07:30:00.000Z", weightKg: 500 },
    ]);

    assert.equal(mapped.length, 1);
    assert.deepEqual(mapped[0], {
      id: "hc-1",
      date: "2026-12-10",
      recordedAt: "2026-12-10T07:30:00.000Z",
      weightKg: 82.46,
      source: "health-connect",
    });
  });

  test("merges, dedupes by id, collapses same-day readings to latest, and sorts ascending", () => {
    const existing: WeightEntry[] = [
      { id: "w-2", date: "2026-12-12", recordedAt: "2026-12-12T07:00:00.000Z", weightKg: 81.4, source: "manual" },
      {
        id: "w-1",
        date: "2026-12-10",
        recordedAt: "2026-12-10T07:00:00.000Z",
        weightKg: 82.0,
        source: "health-connect",
      },
    ];
    const incoming: WeightEntry[] = [
      {
        id: "w-1",
        date: "2026-12-10",
        recordedAt: "2026-12-10T07:00:00.000Z",
        weightKg: 81.9,
        source: "health-connect",
      },
      {
        id: "w-2b",
        date: "2026-12-12",
        recordedAt: "2026-12-12T08:15:00.000Z",
        weightKg: 81.1,
        source: "health-connect",
      },
      {
        id: "w-3",
        date: "2026-12-11",
        recordedAt: "2026-12-11T07:30:00.000Z",
        weightKg: 81.6,
        source: "health-connect",
      },
    ];

    const merged = mergeWeightEntries(existing, incoming);
    assert.deepEqual(
      merged.map((e) => [e.date, e.id, e.weightKg]),
      [
        ["2026-12-10", "w-1", 81.9],
        ["2026-12-11", "w-3", 81.6],
        ["2026-12-12", "w-2b", 81.1],
      ],
    );
  });

  test("replaceWindow drops deleted or corrected Health Connect records inside window while keeping manual & older entries", () => {
    const existing: WeightEntry[] = [
      {
        id: "hc-old",
        date: "2026-10-01",
        recordedAt: "2026-10-01T07:00:00.000Z",
        weightKg: 85.0,
        source: "health-connect",
      },
      {
        id: "hc-deleted",
        date: "2026-12-15",
        recordedAt: "2026-12-15T19:00:00.000Z",
        weightKg: 84.0,
        source: "health-connect",
      },
      {
        id: "manual-16",
        date: "2026-12-16",
        recordedAt: "2026-12-16T08:00:00.000Z",
        weightKg: 82.1,
        source: "manual",
      },
    ];

    // Health Connect deleted hc-deleted and replaced 2026-12-15 with an earlier corrected reading.
    const incoming: WeightEntry[] = [
      {
        id: "hc-corrected",
        date: "2026-12-15",
        recordedAt: "2026-12-15T07:00:00.000Z",
        weightKg: 82.3,
        source: "health-connect",
      },
    ];

    const merged = mergeWeightEntries(existing, incoming, {
      replaceWindow: { source: "health-connect", startDate: "2026-11-20", endDate: "2026-12-20" },
    });

    assert.deepEqual(
      merged.map((e) => [e.date, e.id, e.weightKg, e.source]),
      [
        ["2026-10-01", "hc-old", 85.0, "health-connect"],
        ["2026-12-15", "hc-corrected", 82.3, "health-connect"],
        ["2026-12-16", "manual-16", 82.1, "manual"],
      ],
    );
  });

  test("preserves day -30 morning weigh-in when replaceWindow uses -(days - 1) inner range", () => {
    const existing: WeightEntry[] = [
      {
        id: "hc-day-minus-30-morning",
        date: "2026-11-20",
        recordedAt: "2026-11-20T07:00:00.000Z",
        weightKg: 84.5,
        source: "health-connect",
      },
      {
        id: "hc-recent",
        date: "2026-12-19",
        recordedAt: "2026-12-19T07:00:00.000Z",
        weightKg: 82.0,
        source: "health-connect",
      },
    ];
    // Syncing on 2026-12-20 afternoon reads [2026-11-20T18:00Z, 2026-12-20T18:00Z], so 2026-11-20 07:00
    // is not returned. Using startDate = shiftDateKey("2026-12-20", -29) = "2026-11-21" preserves it.
    const replaceWindow = computeHealthConnectReplaceWindow("2026-12-20", 30);
    assert.equal(replaceWindow.startDate, "2026-11-21");
    const merged = mergeWeightEntries(existing, [existing[1]!], { replaceWindow });
    assert.deepEqual(
      merged.map((e) => e.id),
      ["hc-day-minus-30-morning", "hc-recent"],
    );
  });

  test("same-day manual weight round-trip reconciles cleanly when returned from Health Connect with new id", () => {
    const manualRes = logManualWeight(createInitialFoodLogState(), {
      weightKg: 80.5,
      date: "2026-12-20",
      recordedAt: "2026-12-20T07:30:00.000Z",
      id: "weight-local-1",
    });

    // When Health Connect returns the written record with the same timestamp and a new HC id,
    // incoming wins the tie and there is still only 1 entry for 2026-12-20.
    const synced = mergeSyncedWeightEntries(
      manualRes.state,
      [
        {
          id: "hc-uuid-999",
          date: "2026-12-20",
          recordedAt: "2026-12-20T07:30:00.000Z",
          weightKg: 80.5,
          source: "health-connect",
        },
      ],
      {
        syncedAt: "2026-12-20T07:31:00.000Z",
        replaceWindow: { source: "health-connect", startDate: "2026-11-20", endDate: "2026-12-20" },
      },
    );

    assert.equal(synced.weightEntries.length, 1);
    assert.equal(synced.weightEntries[0]?.id, "hc-uuid-999");
    assert.equal(synced.weightEntries[0]?.weightKg, 80.5);

    // Java Instant.toString() ("...Z") vs JS Date.toISOString() ("...000Z") tie: incoming must win.
    const tieMerged = mergeWeightEntries(
      [
        {
          id: "hc-whole-sec",
          date: "2026-12-20",
          recordedAt: "2026-12-20T12:00:00Z",
          weightKg: 80.0,
          source: "health-connect",
        },
      ],
      [
        {
          id: "manual-whole-sec",
          date: "2026-12-20",
          recordedAt: "2026-12-20T12:00:00.000Z",
          weightKg: 81.2,
          source: "manual",
        },
      ],
    );
    assert.equal(tieMerged.length, 1);
    assert.equal(tieMerged[0]?.id, "manual-whole-sec");
    assert.equal(tieMerged[0]?.weightKg, 81.2);
  });

  test("computes day-gap-aware 7d EMA trend and enforces 3-10 day window for delta7dKg", () => {
    const daily: WeightEntry[] = [
      { id: "1", date: "2026-12-10", recordedAt: "2026-12-10T07:00:00.000Z", weightKg: 82.0, source: "health-connect" },
      { id: "2", date: "2026-12-12", recordedAt: "2026-12-12T07:00:00.000Z", weightKg: 81.8, source: "health-connect" },
      { id: "3", date: "2026-12-14", recordedAt: "2026-12-14T07:00:00.000Z", weightKg: 81.5, source: "health-connect" },
      { id: "4", date: "2026-12-17", recordedAt: "2026-12-17T07:00:00.000Z", weightKg: 81.2, source: "health-connect" },
    ];

    const summary = computeWeightTrend(daily);
    assert.equal(summary.latestScaleKg, 81.2);
    assert.ok(summary.latestTrendKg !== null && summary.latestTrendKg > 81.2 && summary.latestTrendKg < 82.0);
    assert.ok(summary.delta7dKg !== null && summary.delta7dKg < 0);

    // Sparse readings 3 weeks apart: EMA decays strongly toward latest reading, and delta7dKg is null.
    const sparse: WeightEntry[] = [
      {
        id: "s1",
        date: "2026-11-20",
        recordedAt: "2026-11-20T07:00:00.000Z",
        weightKg: 85.0,
        source: "health-connect",
      },
      {
        id: "s2",
        date: "2026-12-15",
        recordedAt: "2026-12-15T07:00:00.000Z",
        weightKg: 80.0,
        source: "health-connect",
      },
    ];
    const sparseSummary = computeWeightTrend(sparse);
    assert.ok(sparseSummary.latestTrendKg !== null && sparseSummary.latestTrendKg < 80.1);
    assert.equal(sparseSummary.delta7dKg, null);
  });

  test("logManualWeight clamps 20..400 and derives recordedAt from explicit date", () => {
    const low = logManualWeight(createInitialFoodLogState(), { weightKg: 5, date: "2026-12-15" });
    assert.equal(low.entry.weightKg, 20);
    assert.equal(low.entry.date, "2026-12-15");
    assert.equal(low.entry.recordedAt, "2026-12-15T12:00:00.000Z");

    const high = logManualWeight(createInitialFoodLogState(), { weightKg: 999, date: "2026-12-16" });
    assert.equal(high.entry.weightKg, 400);
  });

  test("syncWeightToGoalPlan is a no-op without a plan and updates targets when a plan exists", () => {
    const empty = createInitialFoodLogState();
    assert.strictEqual(syncWeightToGoalPlan(empty, 80, "2026-12-20"), empty);

    const plan = computeGoalPlan({
      currentWeightKg: 88,
      targetWeightKg: 80,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
    });
    const withPlan = applyGoalPlan(empty, plan);
    const updated = syncWeightToGoalPlan(withPlan, 84, "2026-12-20");

    assert.equal(updated.goalPlan?.currentWeightKg, 84);
    assert.deepEqual(updated.targets, updated.goalPlan?.plannedTargets);
    assert.notEqual(updated.targets.kcal, withPlan.targets.kcal);
  });

  test("persisted state schema stays backward compatible when weightEntries is missing or malformed", () => {
    const schema = z.object({
      weightEntries: z.array(WeightEntrySchema).catch([]).default([]),
      healthConnectEnabled: z.boolean().optional(),
      healthConnectLastSyncedAt: z.string().min(1).optional(),
    });

    const legacy = schema.parse({});
    assert.deepEqual(legacy.weightEntries, []);
    assert.equal(legacy.healthConnectEnabled, undefined);

    const corrupted = schema.parse({ weightEntries: [{ id: "", weightKg: -5 }] });
    assert.deepEqual(corrupted.weightEntries, []);
  });
});
