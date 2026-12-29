import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BowelEntry, BristolType, DateKey, Hour } from "@diana/contracts";
import {
  BOWEL_DETAIL_RANGE_OPTIONS,
  buildBowelDetailModel,
  computeBowelBarLayout,
  getBowelQuickDatePresets,
  sortBowelEntriesNewestFirst,
  stepBowelDateKey,
} from "./bowelDetails";

function makeBowelEntry(
  date: DateKey,
  bristolType: BristolType,
  overrides: Partial<Pick<BowelEntry, "id" | "hour" | "minute" | "blood" | "mucus" | "createdAt">> = {},
): BowelEntry {
  const hour = (overrides.hour ?? 8) as Hour;
  const minute = overrides.minute;
  const padMin = String(minute ?? 0).padStart(2, "0");
  const ts = `${date}T${String(hour).padStart(2, "0")}:${padMin}:00.000Z`;
  return {
    id: overrides.id ?? `bowel-${date}-${hour}-${padMin}-${bristolType}`,
    date,
    hour,
    ...(minute !== undefined ? { minute } : {}),
    bristolType,
    ...(overrides.blood ? { blood: true } : {}),
    ...(overrides.mucus ? { mucus: true } : {}),
    createdAt: overrides.createdAt ?? ts,
    updatedAt: ts,
  };
}

describe("BOWEL_DETAIL_RANGE_OPTIONS", () => {
  it("exposes 7D, 30D, 90D, and ALL in order", () => {
    assert.deepEqual(BOWEL_DETAIL_RANGE_OPTIONS, [
      { id: 7, label: "7D" },
      { id: 30, label: "30D" },
      { id: 90, label: "90D" },
      { id: 0, label: "ALL" },
    ]);
  });
});

describe("stepBowelDateKey", () => {
  it("shifts forward and backward across month and year boundaries", () => {
    assert.equal(stepBowelDateKey("2026-12-29", -1, "2026-12-29"), "2026-12-28");
    assert.equal(stepBowelDateKey("2026-12-28", 1, "2026-12-29"), "2026-12-29");
    assert.equal(stepBowelDateKey("2026-03-01", -1, "2026-12-29"), "2026-02-28");
    assert.equal(stepBowelDateKey("2026-01-01", -1, "2026-12-29"), "2025-12-31");
  });

  it("clamps shifted dates so they never exceed maxDate", () => {
    assert.equal(stepBowelDateKey("2026-12-29", 1, "2026-12-29"), "2026-12-29");
    assert.equal(stepBowelDateKey("2026-12-28", 5, "2026-12-29"), "2026-12-29");
    assert.equal(stepBowelDateKey("2027-01-05", 0, "2026-12-29"), "2026-12-29");
  });
});

describe("getBowelQuickDatePresets", () => {
  it("returns Today, Yesterday, and 2d ago presets", () => {
    assert.deepEqual(getBowelQuickDatePresets("2026-03-01"), [
      { id: "today", label: "Today", date: "2026-03-01" },
      { id: "yesterday", label: "Yesterday", date: "2026-02-28" },
      { id: "twoDaysAgo", label: "2d ago", date: "2026-02-27" },
    ]);
  });
});

describe("sortBowelEntriesNewestFirst", () => {
  it("sorts descending by date, hour, minute (defaulting undefined to 0), createdAt, then id without mutating input", () => {
    const entries: BowelEntry[] = [
      makeBowelEntry("2026-12-27", 4, { id: "older-day", hour: 22, minute: 30 }),
      makeBowelEntry("2026-12-28", 4, { id: "same-day-undef-min", hour: 9 }),
      makeBowelEntry("2026-12-28", 3, { id: "same-day-later-min", hour: 9, minute: 15 }),
      makeBowelEntry("2026-12-28", 5, { id: "same-day-evening", hour: 19, minute: 0 }),
      makeBowelEntry("2026-12-28", 4, {
        id: "tie-a",
        hour: 12,
        minute: 10,
        createdAt: "2026-12-28T12:10:00.000Z",
      }),
      makeBowelEntry("2026-12-28", 4, {
        id: "tie-b",
        hour: 12,
        minute: 10,
        createdAt: "2026-12-28T12:10:00.000Z",
      }),
      makeBowelEntry("2026-12-28", 4, {
        id: "tie-later-created",
        hour: 12,
        minute: 10,
        createdAt: "2026-12-28T12:11:00.000Z",
      }),
    ];
    const originalOrder = entries.map((e) => e.id);

    const sorted = sortBowelEntriesNewestFirst(entries);

    assert.deepEqual(
      entries.map((e) => e.id),
      originalOrder,
    );
    assert.deepEqual(
      sorted.map((e) => e.id),
      [
        "same-day-evening",
        "tie-later-created",
        "tie-b",
        "tie-a",
        "same-day-later-min",
        "same-day-undef-min",
        "older-day",
      ],
    );
  });
});

describe("buildBowelDetailModel", () => {
  it("handles empty entries cleanly for fixed ranges and ALL", () => {
    const model30 = buildBowelDetailModel([], 30, "2026-12-29");
    assert.equal(model30.points.length, 30);
    assert.equal(model30.firstDate, "2026-11-30");
    assert.equal(model30.lastDate, "2026-12-29");
    assert.deepEqual(model30.allTime, {
      totalCount: 0,
      loggedDays: 0,
      avgBristol: null,
      avgBristolCategory: null,
      idealPct: 0,
      avgPerDay: 0,
      redFlagCount: 0,
    });
    assert.equal(model30.windowSummary.totalCount, 0);
    assert.equal(model30.windowSummary.loggedDays, 0);
    assert.equal(model30.windowSummary.avgPerDay, 0);
    assert.equal(model30.windowSummary.avgBristol, null);
    assert.equal(model30.windowSummary.idealPct, 0);
    assert.equal(model30.windowSummary.redFlagCount, 0);
    assert.deepEqual(model30.recentEntries, []);

    const modelAll = buildBowelDetailModel([], 0, "2026-12-29");
    assert.equal(modelAll.points.length, 30);
    assert.deepEqual(modelAll.recentEntries, []);
  });

  it("handles a single entry on todayDate and clamps ALL points length to at least 7", () => {
    const entry = makeBowelEntry("2026-12-29", 4, { id: "only", hour: 8, minute: 30 });
    const model = buildBowelDetailModel([entry], 0, "2026-12-29");

    assert.equal(model.points.length, 7);
    assert.equal(model.firstDate, "2026-12-23");
    assert.equal(model.lastDate, "2026-12-29");
    assert.deepEqual(model.allTime, {
      totalCount: 1,
      loggedDays: 1,
      avgBristol: 4,
      avgBristolCategory: "ideal",
      idealPct: 100,
      avgPerDay: 1,
      redFlagCount: 0,
    });
    assert.equal(model.windowSummary.totalCount, 1);
    assert.equal(model.windowSummary.loggedDays, 1);
    assert.equal(model.windowSummary.avgPerDay, 0.1);
    assert.equal(model.windowSummary.avgBristol, 4);
    assert.equal(model.windowSummary.idealPct, 100);
    assert.equal(model.windowSummary.redFlagCount, 0);
    assert.deepEqual(
      model.recentEntries.map((e) => e.id),
      ["only"],
    );
  });

  it("filters 7D, 30D, 90D, and ALL windows accurately across multi-month spans", () => {
    const todayDate: DateKey = "2026-12-29";
    const entries: BowelEntry[] = [
      // 120 days before today (only in ALL)
      makeBowelEntry("2026-08-31", 2, { id: "d120", hour: 7 }),
      // 60 days before today (in 90D and ALL)
      makeBowelEntry("2026-10-30", 6, { id: "d60", hour: 11, blood: true }),
      // 20 days before today (in 30D, 90D, ALL)
      makeBowelEntry("2026-12-09", 4, { id: "d20", hour: 9 }),
      // 2 days before today (in all ranges), two entries same day
      makeBowelEntry("2026-12-27", 3, { id: "d2-am", hour: 8, minute: 5 }),
      makeBowelEntry("2026-12-27", 4, { id: "d2-pm", hour: 18, minute: 45 }),
      // today (in all ranges)
      makeBowelEntry("2026-12-29", 5, { id: "d0", hour: 10, minute: 15, mucus: true }),
    ];

    const m7 = buildBowelDetailModel(entries, 7, todayDate);
    assert.equal(m7.points.length, 7);
    assert.equal(m7.firstDate, "2026-12-23");
    assert.equal(m7.lastDate, "2026-12-29");
    assert.deepEqual(
      m7.recentEntries.map((e) => e.id),
      ["d0", "d2-pm", "d2-am"],
    );
    assert.equal(m7.windowSummary.totalCount, 3);
    assert.equal(m7.windowSummary.loggedDays, 2);
    assert.equal(m7.windowSummary.avgBristol, 4);
    assert.equal(m7.windowSummary.idealPct, 67);
    assert.equal(m7.windowSummary.redFlagCount, 1);

    // allTime is independent of selected range
    assert.equal(m7.allTime.totalCount, 6);
    assert.equal(m7.allTime.loggedDays, 5);
    assert.equal(m7.allTime.avgBristol, 4); // (2 + 6 + 4 + 3 + 4 + 5) / 6 = 4
    assert.equal(m7.allTime.avgBristolCategory, "ideal");
    assert.equal(m7.allTime.idealPct, 50); // 3 of 6 are Bristol 3-4
    assert.equal(m7.allTime.redFlagCount, 2);
    // Inclusive span from 2026-08-31 to 2026-12-29 is 121 days -> 6 / 121 = 0.0495 -> 0
    assert.equal(m7.allTime.avgPerDay, 0);

    const m30 = buildBowelDetailModel(entries, 30, todayDate);
    assert.equal(m30.points.length, 30);
    assert.deepEqual(
      m30.recentEntries.map((e) => e.id),
      ["d0", "d2-pm", "d2-am", "d20"],
    );
    assert.equal(m30.windowSummary.totalCount, 4);

    const m90 = buildBowelDetailModel(entries, 90, todayDate);
    assert.equal(m90.points.length, 90);
    assert.deepEqual(
      m90.recentEntries.map((e) => e.id),
      ["d0", "d2-pm", "d2-am", "d20", "d60"],
    );
    assert.equal(m90.windowSummary.totalCount, 5);
    assert.equal(m90.windowSummary.redFlagCount, 2);

    const mAll = buildBowelDetailModel(entries, 0, todayDate);
    assert.equal(mAll.points.length, 121);
    assert.equal(mAll.firstDate, "2026-08-31");
    assert.equal(mAll.lastDate, "2026-12-29");
    assert.deepEqual(
      mAll.recentEntries.map((e) => e.id),
      ["d0", "d2-pm", "d2-am", "d20", "d60", "d120"],
    );
    assert.equal(mAll.windowSummary.totalCount, 6);
  });

  it("matches getBristolCategoryForAvg at the 4.5 boundary and includes future entries in ALL", () => {
    const todayDate: DateKey = "2026-12-29";
    const boundary = buildBowelDetailModel(
      [makeBowelEntry("2026-12-28", 4, { id: "b1" }), makeBowelEntry("2026-12-29", 5, { id: "b2" })],
      7,
      todayDate,
    );
    assert.equal(boundary.allTime.avgBristol, 4.5);
    assert.equal(boundary.allTime.avgBristolCategory, "ideal");

    const withFuture = buildBowelDetailModel(
      [makeBowelEntry("2026-12-29", 4, { id: "today" }), makeBowelEntry("2026-12-31", 3, { id: "future" })],
      0,
      todayDate,
    );
    assert.equal(withFuture.allTime.totalCount, 2);
    assert.equal(withFuture.windowSummary.totalCount, 2);
    assert.equal(withFuture.lastDate, "2026-12-31");
    assert.deepEqual(
      withFuture.recentEntries.map((e) => e.id),
      ["future", "today"],
    );
  });

  it("computes avgBristolCategory for constipated and loose averages and rounds avgPerDay", () => {
    const todayDate: DateKey = "2026-12-29";
    const constipated = buildBowelDetailModel(
      [
        makeBowelEntry("2026-12-28", 1, { id: "c1" }),
        makeBowelEntry("2026-12-29", 2, { id: "c2" }),
        makeBowelEntry("2026-12-29", 2, { id: "c3", hour: 15 }),
      ],
      7,
      todayDate,
    );
    assert.equal(constipated.allTime.avgBristol, 1.7);
    assert.equal(constipated.allTime.avgBristolCategory, "constipated");
    assert.equal(constipated.allTime.avgPerDay, 1.5); // 3 entries / 2 days

    const loose = buildBowelDetailModel(
      [makeBowelEntry("2026-12-29", 6, { id: "l1", hour: 8 }), makeBowelEntry("2026-12-29", 5, { id: "l2", hour: 14 })],
      7,
      todayDate,
    );
    assert.equal(loose.allTime.avgBristol, 5.5);
    assert.equal(loose.allTime.avgBristolCategory, "loose");
    assert.equal(loose.allTime.avgPerDay, 2);
  });
});

describe("computeBowelBarLayout", () => {
  it("caps bar width to step so bars never overlap on long ALL ranges", () => {
    const yearLayout = computeBowelBarLayout(365, 266);
    assert.ok(yearLayout.barW <= yearLayout.step, `expected barW (${yearLayout.barW}) <= step (${yearLayout.step})`);
    assert.ok(yearLayout.barW > 0);
  });
});
