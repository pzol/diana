import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDateKey, type BowelEntry, type BristolType, type DateKey, type Hour } from "@diana/contracts";
import { buildBowelHeatmap } from "./bowelHeatmap";

function makeBowelEntry(
  date: DateKey,
  bristolType: BristolType,
  overrides: Partial<Pick<BowelEntry, "id" | "hour" | "minute" | "blood" | "mucus" | "createdAt">> = {},
): BowelEntry {
  const hour = (overrides.hour ?? 8) as Hour;
  const minute = overrides.minute ?? 0;
  const ts = `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
  return {
    id: overrides.id ?? `bowel-${date}-${hour}-${minute}-${bristolType}`,
    date,
    hour,
    minute,
    bristolType,
    ...(overrides.blood ? { blood: true } : {}),
    ...(overrides.mucus ? { mucus: true } : {}),
    createdAt: overrides.createdAt ?? ts,
    updatedAt: ts,
  };
}

describe("buildBowelHeatmap", () => {
  it("aligns weeks Mon-Sun and pads days after todayDate as future", () => {
    // 2026-12-30 is Wednesday (Mon=28, Tue=29, Wed=30, Thu=31..Sun=Jan 3 future)
    const data = buildBowelHeatmap([], "3m", "2026-12-30");
    assert.equal(data.weekCount, 13);
    assert.equal(data.weeks.length, 13);

    for (const week of data.weeks) {
      assert.equal(week.days.length, 7);
      assert.equal(parseDateKey(week.weekStartKey).getDay(), 1);
    }

    const lastWeek = data.weeks[data.weeks.length - 1];
    assert.ok(lastWeek);
    assert.equal(lastWeek.weekStartKey, "2026-12-28");
    assert.deepEqual(
      lastWeek.days.map((d) => [d.dateKey, d.state, d.intensity]),
      [
        ["2026-12-28", "unlogged", 0],
        ["2026-12-29", "unlogged", 0],
        ["2026-12-30", "unlogged", 0],
        ["2026-12-31", "future", 0],
        ["2027-01-01", "future", 0],
        ["2027-01-02", "future", 0],
        ["2027-01-03", "future", 0],
      ],
    );
    // Future Jan 1 cell must not emit a Jan '27 month label
    assert.equal(lastWeek.monthLabel, null);
  });

  it("supports 3m (13w), 6m (26w), 1y (52w), and all ranges with month labels and year suffixes", () => {
    const todayDate: DateKey = "2026-12-28"; // Monday
    const entries: BowelEntry[] = [
      makeBowelEntry("2024-06-15", 4),
      makeBowelEntry("2025-03-10", 3),
      makeBowelEntry("2026-11-02", 4),
    ];

    const r3m = buildBowelHeatmap(entries, "3m", todayDate);
    assert.equal(r3m.weekCount, 13);
    assert.equal(r3m.weeks.length, 13);
    const labels3m = r3m.weeks.map((w) => w.monthLabel).filter((l): l is string => l !== null);
    assert.deepEqual(labels3m, ["Oct", "Nov", "Dec"]);

    const r6m = buildBowelHeatmap(entries, "6m", todayDate);
    assert.equal(r6m.weekCount, 26);
    assert.equal(r6m.weeks.length, 26);

    const r1y = buildBowelHeatmap(entries, "1y", todayDate);
    assert.equal(r1y.weekCount, 52);
    assert.equal(r1y.weeks.length, 52);

    const rAll = buildBowelHeatmap(entries, "all", todayDate);
    assert.ok(rAll.weekCount > 100);
    assert.equal(rAll.startDateKey, "2024-06-15");
    const labelsAll = rAll.weeks.map((w) => w.monthLabel).filter((l): l is string => l !== null);
    assert.ok(labelsAll.includes("Jun '24"), `expected Jun '24 in ${labelsAll.join(", ")}`);
    assert.ok(labelsAll.includes("Jan '25"), `expected Jan '25 in ${labelsAll.join(", ")}`);
    assert.ok(labelsAll.includes("Jan '26"), `expected Jan '26 in ${labelsAll.join(", ")}`);

    // Short / empty history in "all" still renders minimum 13 weeks
    const emptyAll = buildBowelHeatmap([], "all", todayDate);
    assert.equal(emptyAll.weekCount, 13);
    const shortAll = buildBowelHeatmap([makeBowelEntry("2026-12-20", 4)], "all", todayDate);
    assert.equal(shortAll.weekCount, 13);
    assert.equal(shortAll.startDateKey, "2026-12-20");
    assert.equal(shortAll.spanDays, 9);
  });

  it("avoids colliding adjacent month labels on week 0 and week 1", () => {
    const data = buildBowelHeatmap([], "1y", "2026-12-14");
    assert.equal(data.weeks[0]?.weekStartKey, "2025-12-22");
    assert.equal(data.weeks[0]?.monthLabel, null);
    assert.equal(data.weeks[1]?.monthLabel, "Jan '26");
  });

  it("computes counts, intensity (0/1/2), categories, sorted entries, and red flags while excluding future entries", () => {
    const entries: BowelEntry[] = [
      makeBowelEntry("2026-12-20", 2, { id: "c1", hour: 9 }), // constipated, 1x -> intensity 1
      makeBowelEntry("2026-12-21", 4, { id: "i2", hour: 18, minute: 30 }), // ideal, 2x -> intensity 2
      makeBowelEntry("2026-12-21", 3, { id: "i1", hour: 7, minute: 15 }),
      makeBowelEntry("2026-12-22", 6, { id: "l1", hour: 10, blood: true }), // loose + red flag
      makeBowelEntry("2026-12-22", 5, { id: "l2", hour: 15, mucus: true }),
      makeBowelEntry("2026-12-29", 4, { id: "future", hour: 8 }), // after todayDate -> ignored
    ];

    const data = buildBowelHeatmap(entries, "3m", "2026-12-28");
    const dayMap = new Map(data.weeks.flatMap((w) => w.days).map((d) => [d.dateKey, d]));

    const d19 = dayMap.get("2026-12-19");
    assert.equal(d19?.state, "unlogged");
    assert.equal(d19?.count, 0);
    assert.equal(d19?.intensity, 0);
    assert.equal(d19?.category, null);
    assert.equal(d19?.hasRedFlag, false);

    const d20 = dayMap.get("2026-12-20");
    assert.equal(d20?.state, "logged");
    assert.equal(d20?.count, 1);
    assert.equal(d20?.intensity, 1);
    assert.equal(d20?.avgBristol, 2);
    assert.equal(d20?.category, "constipated");
    assert.equal(d20?.hasRedFlag, false);

    const d21 = dayMap.get("2026-12-21");
    assert.equal(d21?.state, "logged");
    assert.equal(d21?.count, 2);
    assert.equal(d21?.intensity, 2);
    assert.equal(d21?.avgBristol, 3.5);
    assert.equal(d21?.category, "ideal");
    assert.deepEqual(
      d21?.entries.map((e) => e.id),
      ["i1", "i2"],
    );

    const d22 = dayMap.get("2026-12-22");
    assert.equal(d22?.state, "logged");
    assert.equal(d22?.count, 2);
    assert.equal(d22?.intensity, 2);
    assert.equal(d22?.avgBristol, 5.5);
    assert.equal(d22?.category, "loose");
    assert.equal(d22?.hasRedFlag, true);

    const d29 = dayMap.get("2026-12-29");
    assert.equal(d29?.state, "future");
    assert.equal(d29?.count, 0);

    assert.equal(data.loggedDays, 3);
    assert.equal(data.totalEntries, 5);
    assert.equal(data.idealPct, 40); // 2 of 5 entries are Bristol 3-4
    assert.equal(data.avgBristol, 4); // (2 + 4 + 3 + 6 + 5) / 5 = 4
    assert.equal(data.redFlagCount, 2);
    assert.equal(data.defaultSelectedDateKey, "2026-12-22");
  });

  it("computes current and longest ideal streaks across history via computeBowelTrends", () => {
    const entries: BowelEntry[] = [
      // Earlier 4-day ideal streak outside 3m window
      makeBowelEntry("2026-01-01", 3),
      makeBowelEntry("2026-01-02", 4),
      makeBowelEntry("2026-01-03", 4),
      makeBowelEntry("2026-01-04", 3),
      // Current 2-day ideal streak ending yesterday (today has no entries yet)
      makeBowelEntry("2026-12-25", 2), // breaks streak
      makeBowelEntry("2026-12-26", 4),
      makeBowelEntry("2026-12-27", 3),
    ];

    const data = buildBowelHeatmap(entries, "3m", "2026-12-28");
    assert.equal(data.currentIdealStreak, 2);
    assert.equal(data.longestIdealStreak, 4);
    assert.equal(data.defaultSelectedDateKey, "2026-12-27");

    // Empty history falls back defaultSelectedDateKey to todayDate
    const empty = buildBowelHeatmap([], "3m", "2026-12-28");
    assert.equal(empty.defaultSelectedDateKey, "2026-12-28");
    assert.equal(empty.currentIdealStreak, 0);
    assert.equal(empty.longestIdealStreak, 0);
    assert.equal(empty.avgBristol, null);
  });
});
