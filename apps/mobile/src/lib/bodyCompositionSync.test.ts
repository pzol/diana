import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeBodyFatTrend,
  computeLeanBodyMassTrend,
  mapHealthConnectBodyFatRecords,
  mapHealthConnectLeanBodyMassRecords,
  mergeBodyFatEntries,
  mergeLeanBodyMassEntries,
  parseOptionalManualBodyFatPct,
} from "./bodyCompositionSync";

describe("bodyCompositionSync", () => {
  it("maps valid Health Connect body fat and lean body mass records and filters out-of-range rows", () => {
    const bf = mapHealthConnectBodyFatRecords([
      { id: "bf1", date: "2026-12-20", recordedAt: "2026-12-20T07:00:00Z", percentage: 18.44 },
      { id: "bf2", date: "2026-12-21", recordedAt: "2026-12-21T07:00:00Z", percentage: 0.2 },
      { id: "bf3", date: "2026-12-21", recordedAt: "2026-12-21T07:00:00Z", percentage: 85 },
      { id: "", date: "2026-12-21", recordedAt: "2026-12-21T07:00:00Z", percentage: 20 },
    ]);
    assert.equal(bf.length, 1);
    assert.equal(bf[0]!.percentage, 18.4);

    const lbm = mapHealthConnectLeanBodyMassRecords([
      { id: "lbm1", date: "2026-12-20", recordedAt: "2026-12-20T07:00:00Z", massKg: 68.256 },
      { id: "lbm2", date: "2026-12-21", recordedAt: "2026-12-21T07:00:00Z", massKg: 4 },
    ]);
    assert.equal(lbm.length, 1);
    assert.equal(lbm[0]!.massKg, 68.26);
  });

  it("merges, collapses same-day readings to latest, and honors replaceWindow", () => {
    const existing = [
      {
        id: "old-keep",
        date: "2026-11-10",
        recordedAt: "2026-11-10T07:00:00Z",
        percentage: 20.1,
        source: "health-connect" as const,
      },
      {
        id: "old-drop",
        date: "2026-12-18",
        recordedAt: "2026-12-18T07:00:00Z",
        percentage: 19.2,
        source: "health-connect" as const,
      },
    ];
    const incoming = [
      {
        id: "am",
        date: "2026-12-22",
        recordedAt: "2026-12-22T07:00:00Z",
        percentage: 18.5,
        source: "health-connect" as const,
      },
      {
        id: "pm",
        date: "2026-12-22",
        recordedAt: "2026-12-22T19:00:00Z",
        percentage: 18.2,
        source: "health-connect" as const,
      },
    ];

    const merged = mergeBodyFatEntries(existing, incoming, {
      replaceWindow: { source: "health-connect", startDate: "2026-12-01", endDate: "2026-12-24" },
    });

    assert.deepEqual(
      merged.map((e) => [e.date, e.id, e.percentage]),
      [
        ["2026-11-10", "old-keep", 20.1],
        ["2026-12-22", "pm", 18.2],
      ],
    );
  });

  it("preserves manual body fat entries across Health Connect replaceWindow and resolves same-day timestamps", () => {
    const manualMorning = {
      id: "bf-manual",
      date: "2026-12-22" as const,
      recordedAt: "2026-12-22T09:00:00Z",
      percentage: 18.4,
      source: "manual" as const,
    };
    const hcEarlier = {
      id: "bf-hc-am",
      date: "2026-12-22" as const,
      recordedAt: "2026-12-22T07:00:00Z",
      percentage: 19.0,
      source: "health-connect" as const,
    };
    const hcLater = {
      id: "bf-hc-pm",
      date: "2026-12-22" as const,
      recordedAt: "2026-12-22T18:00:00Z",
      percentage: 18.1,
      source: "health-connect" as const,
    };
    const replaceWindow = {
      source: "health-connect" as const,
      startDate: "2026-12-01" as const,
      endDate: "2026-12-24" as const,
    };

    // 1. Manual entry survives an empty Health Connect replaceWindow
    const survivesEmpty = mergeBodyFatEntries([manualMorning], [], { replaceWindow });
    assert.deepEqual(
      survivesEmpty.map((e) => [e.id, e.source, e.percentage]),
      [["bf-manual", "manual", 18.4]],
    );

    // 2. Manual entry beats an older same-day Health Connect reading
    const manualWins = mergeBodyFatEntries([manualMorning], [hcEarlier], { replaceWindow });
    assert.deepEqual(
      manualWins.map((e) => [e.id, e.source, e.percentage]),
      [["bf-manual", "manual", 18.4]],
    );

    // 3. Newer same-day Health Connect reading replaces the manual entry
    const hcWins = mergeBodyFatEntries([manualMorning], [hcLater], { replaceWindow });
    assert.deepEqual(
      hcWins.map((e) => [e.id, e.source, e.percentage]),
      [["bf-hc-pm", "health-connect", 18.1]],
    );
  });

  it("computes 7d EMA trend and 7d delta for body fat % and lean body mass", () => {
    const bfTrend = computeBodyFatTrend([
      { id: "1", date: "2026-12-15", recordedAt: "2026-12-15T07:00:00Z", percentage: 19.5, source: "health-connect" },
      { id: "2", date: "2026-12-18", recordedAt: "2026-12-18T07:00:00Z", percentage: 19.0, source: "health-connect" },
      { id: "3", date: "2026-12-22", recordedAt: "2026-12-22T07:00:00Z", percentage: 18.4, source: "health-connect" },
    ]);

    assert.equal(bfTrend.entryCount, 3);
    assert.equal(bfTrend.latestPct, 18.4);
    assert.ok(bfTrend.latestTrendPct !== null && bfTrend.latestTrendPct < 19.5);
    assert.ok(bfTrend.delta7dPct !== null && bfTrend.delta7dPct < 0);

    const lbmTrend = computeLeanBodyMassTrend(
      mergeLeanBodyMassEntries(
        [],
        [
          { id: "1", date: "2026-12-15", recordedAt: "2026-12-15T07:00:00Z", massKg: 67.8, source: "health-connect" },
          { id: "2", date: "2026-12-22", recordedAt: "2026-12-22T07:00:00Z", massKg: 68.4, source: "health-connect" },
        ],
      ),
    );

    assert.equal(lbmTrend.latestKg, 68.4);
    assert.ok(lbmTrend.delta7dKg !== null && lbmTrend.delta7dKg > 0);
  });

  it("parses optional manual body fat % with dot/comma decimals, rounding, boundaries, and rejections", () => {
    const expectedError = "Enter a valid body fat % between 1 and 75.";

    // Blank and whitespace return null
    assert.deepEqual(parseOptionalManualBodyFatPct(""), { ok: true, bodyFatPct: null });
    assert.deepEqual(parseOptionalManualBodyFatPct("   \t\n  "), { ok: true, bodyFatPct: null });

    // Dot and comma decimals, trimming, and rounding to 1 decimal place
    assert.deepEqual(parseOptionalManualBodyFatPct("18.2"), { ok: true, bodyFatPct: 18.2 });
    assert.deepEqual(parseOptionalManualBodyFatPct(" 18,4 "), { ok: true, bodyFatPct: 18.4 });
    assert.deepEqual(parseOptionalManualBodyFatPct("18.24"), { ok: true, bodyFatPct: 18.2 });
    assert.deepEqual(parseOptionalManualBodyFatPct("18.26"), { ok: true, bodyFatPct: 18.3 });
    assert.deepEqual(parseOptionalManualBodyFatPct("18,25"), { ok: true, bodyFatPct: 18.3 });

    // Boundary values (inclusive)
    assert.deepEqual(parseOptionalManualBodyFatPct("1"), { ok: true, bodyFatPct: 1 });
    assert.deepEqual(parseOptionalManualBodyFatPct("75"), { ok: true, bodyFatPct: 75 });
    assert.deepEqual(parseOptionalManualBodyFatPct("1.0"), { ok: true, bodyFatPct: 1 });
    assert.deepEqual(parseOptionalManualBodyFatPct("75.0"), { ok: true, bodyFatPct: 75 });

    // Out-of-range values
    for (const raw of ["0.9", "75.1", "0", "-5", "100"]) {
      assert.deepEqual(parseOptionalManualBodyFatPct(raw), { ok: false, error: expectedError }, raw);
    }

    // Invalid strings
    for (const raw of ["abc", "18%", "18,2,1", "Infinity", "-Infinity", "NaN"]) {
      assert.deepEqual(parseOptionalManualBodyFatPct(raw), { ok: false, error: expectedError }, raw);
    }
  });
});
