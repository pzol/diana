import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDateKey, type DateKey, type DayLogFlag, type FoodEntry } from "@diana/contracts";
import { buildAlcoholHeatmap } from "./alcoholHeatmap";

function makeEntry(
  date: DateKey,
  overrides: Partial<Pick<FoodEntry, "alcohol" | "status" | "kcal" | "id">> = {},
): FoodEntry {
  const alcohol = overrides.alcohol ?? 0;
  return {
    id: overrides.id ?? `entry-${date}-${alcohol}`,
    date,
    hour: 19,
    foodId: "food-1",
    name: alcohol > 0 ? "Beer" : "Meal",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: overrides.kcal ?? (alcohol > 0 ? Math.round(alcohol * 7) : 500),
    protein: 20,
    fat: 10,
    carbs: 30,
    ...(alcohol > 0 ? { alcohol } : {}),
    status: overrides.status ?? "eaten",
    loggedAt: `${date}T19:00:00.000Z`,
  };
}

describe("buildAlcoholHeatmap", () => {
  it("aligns weeks Mon-Sun and pads days after endDateKey as future", () => {
    // 2026-12-30 is Wednesday (Mon=28, Tue=29, Wed=30, Thu=31 future, Fri=1 future, Sat=2 future, Sun=3 future)
    const data = buildAlcoholHeatmap([], undefined, "2026-12-30", "3m");
    assert.equal(data.weekCount, 13);
    assert.equal(data.weeks.length, 13);

    for (const week of data.weeks) {
      assert.equal(week.days.length, 7);
      // Every weekStartKey must be a Monday (getDay() === 1)
      assert.equal(parseDateKey(week.weekStartKey).getDay(), 1);
    }

    const lastWeek = data.weeks[data.weeks.length - 1];
    assert.ok(lastWeek);
    assert.equal(lastWeek.weekStartKey, "2026-12-28");
    assert.deepEqual(
      lastWeek.days.map((d) => [d.dateKey, d.state]),
      [
        ["2026-12-28", "unlogged"],
        ["2026-12-29", "unlogged"],
        ["2026-12-30", "unlogged"],
        ["2026-12-31", "future"],
        ["2027-01-01", "future"],
        ["2027-01-02", "future"],
        ["2027-01-03", "future"],
      ],
    );
    // Future Jan 1 cell must not emit a Jan '27 month label on the last week
    assert.equal(lastWeek.monthLabel, null);
  });

  it("supports 3m (13w), 6m (26w), 1y (52w), and all ranges with year-suffixed labels", () => {
    const endDateKey = "2026-12-28"; // Monday
    const entries: FoodEntry[] = [
      makeEntry("2024-06-15", { alcohol: 20 }),
      makeEntry("2025-03-10", { alcohol: 30 }),
      makeEntry("2026-11-02", { alcohol: 40 }),
    ];

    const r3m = buildAlcoholHeatmap(entries, undefined, endDateKey, "3m");
    assert.equal(r3m.weekCount, 13);
    assert.equal(r3m.weeks.length, 13);
    // Single-year range (Oct..Dec 2026): no year suffixes
    const labels3m = r3m.weeks.map((w) => w.monthLabel).filter((l): l is string => l !== null);
    assert.deepEqual(labels3m, ["Oct", "Nov", "Dec"]);

    const r6m = buildAlcoholHeatmap(entries, undefined, endDateKey, "6m");
    assert.equal(r6m.weekCount, 26);
    assert.equal(r6m.weeks.length, 26);

    const r1y = buildAlcoholHeatmap(entries, undefined, endDateKey, "1y");
    assert.equal(r1y.weekCount, 52);
    assert.equal(r1y.weeks.length, 52);

    const rAll = buildAlcoholHeatmap(entries, undefined, endDateKey, "all");
    assert.ok(rAll.weekCount > 100);
    assert.equal(rAll.startDateKey, "2024-06-15");
    const labelsAll = rAll.weeks.map((w) => w.monthLabel).filter((l): l is string => l !== null);
    assert.ok(labelsAll.includes("Jun '24"), `expected Jun '24 in ${labelsAll.join(", ")}`);
    assert.ok(labelsAll.includes("Jan '25"), `expected Jan '25 in ${labelsAll.join(", ")}`);
    assert.ok(labelsAll.includes("Jan '26"), `expected Jan '26 in ${labelsAll.join(", ")}`);

    // Short / empty history in "all" still renders minimum 13 weeks
    const emptyAll = buildAlcoholHeatmap([], undefined, endDateKey, "all");
    assert.equal(emptyAll.weekCount, 13);
    const shortAll = buildAlcoholHeatmap([makeEntry("2026-12-20", { alcohol: 15 })], undefined, endDateKey, "all");
    assert.equal(shortAll.weekCount, 13);
    assert.equal(shortAll.startDateKey, "2026-12-20");
    assert.equal(shortAll.spanDays, 9);
  });

  it("avoids colliding adjacent month labels on week 0 and week 1", () => {
    // 2026-12-28 (Mon), 52 weeks -> gridStartMonday = 2026-01-05 (Wait: 51*7=357 days before Dec 28 = Jan 5, 2026)
    // Choose endDateKey = 2026-12-21 -> 51*7=357 days before = 2025-12-29 (Mon, contains Jan 1 2026)
    // Choose endDateKey = 2026-12-14 -> 51*7=357 days before = 2025-12-22 (Mon, week 0 is Dec 22..28, week 1 is Dec 29..Jan 4)
    const data = buildAlcoholHeatmap([], undefined, "2026-12-14", "1y");
    assert.equal(data.weeks[0]?.weekStartKey, "2025-12-22");
    assert.equal(data.weeks[0]?.monthLabel, null);
    assert.equal(data.weeks[1]?.monthLabel, "Jan '26");
  });

  it("excludes planned entries and entries after endDateKey", () => {
    const entries: FoodEntry[] = [
      makeEntry("2026-12-20", { alcohol: 25, status: "planned", id: "planned-1" }),
      makeEntry("2026-12-22", { alcohol: 0, status: "planned", id: "planned-2" }),
      makeEntry("2026-12-29", { alcohol: 40, id: "future-1" }),
      makeEntry("2026-12-21", { alcohol: 10, id: "eaten-1" }),
    ];

    const data = buildAlcoholHeatmap(entries, undefined, "2026-12-28", "3m");
    const dayMap = new Map(data.weeks.flatMap((w) => w.days).map((d) => [d.dateKey, d]));

    assert.equal(dayMap.get("2026-12-20")?.state, "unlogged");
    assert.equal(dayMap.get("2026-12-20")?.alcoholGrams, 0);
    assert.equal(dayMap.get("2026-12-22")?.state, "unlogged");
    assert.equal(dayMap.get("2026-12-29")?.state, "future");
    assert.equal(dayMap.get("2026-12-21")?.state, 1);
    assert.equal(data.alcoholDays, 1);
    assert.equal(data.loggedDays, 1);
    assert.equal(data.totalAlcoholGrams, 10);
  });

  it("classifies unlogged, clean (logged or fasting), and levels 1..4 across custom standardDrinkGrams", () => {
    const entries: FoodEntry[] = [
      makeEntry("2026-12-14", { alcohol: 0 }), // clean (logged)
      makeEntry("2026-12-16", { alcohol: 15 }), // 10g -> 1.5 drinks (lvl 1); 14g -> 1.1 drinks (lvl 1)
      makeEntry("2026-12-17", { alcohol: 20 }), // 10g -> 2.0 drinks (lvl 2); 14g -> 1.4 drinks (lvl 1)
      makeEntry("2026-12-18", { alcohol: 30 }), // 10g -> 3.0 drinks (lvl 2); 14g -> 2.1 drinks (lvl 2)
      makeEntry("2026-12-19", { alcohol: 45 }), // 10g -> 4.5 drinks (lvl 3); 14g -> 3.2 drinks (lvl 3)
      makeEntry("2026-12-20", { alcohol: 50 }), // 10g -> 5.0 drinks (lvl 3); 14g -> 3.6 drinks (lvl 3)
      makeEntry("2026-12-21", { alcohol: 55 }), // 10g -> 5.5 drinks (lvl 4); 14g -> 3.9 drinks (lvl 3)
      makeEntry("2026-12-22", { alcohol: 80 }), // 10g -> 8.0 drinks (lvl 4); 14g -> 5.7 drinks (lvl 4)
    ];
    const dayFlags: Record<string, DayLogFlag> = {
      "2026-12-15": "fasting",
      "2026-12-23": "partial",
    };

    const eu = buildAlcoholHeatmap(entries, dayFlags, "2026-12-28", "3m", 10);
    const euMap = new Map(eu.weeks.flatMap((w) => w.days).map((d) => [d.dateKey, d]));

    assert.equal(euMap.get("2026-12-13")?.state, "unlogged");
    assert.equal(euMap.get("2026-12-14")?.state, "clean");
    assert.equal(euMap.get("2026-12-15")?.state, "clean");
    assert.equal(euMap.get("2026-12-15")?.isFasting, true);
    assert.equal(euMap.get("2026-12-23")?.state, "unlogged");
    assert.equal(euMap.get("2026-12-16")?.state, 1);
    assert.equal(euMap.get("2026-12-17")?.state, 2);
    assert.equal(euMap.get("2026-12-18")?.state, 2);
    assert.equal(euMap.get("2026-12-19")?.state, 3);
    assert.equal(euMap.get("2026-12-20")?.state, 3);
    assert.equal(euMap.get("2026-12-21")?.state, 4);
    assert.equal(euMap.get("2026-12-22")?.state, 4);
    assert.equal(eu.loggedDays, 9); // 8 entry days + 1 fasting day
    assert.equal(eu.alcoholDays, 7);

    // US 14g standard drink shifts 20g (1.4 drinks) to level 1 and 55g (3.9 drinks) to level 3
    const us = buildAlcoholHeatmap(entries, dayFlags, "2026-12-28", "3m", 14);
    const usMap = new Map(us.weeks.flatMap((w) => w.days).map((d) => [d.dateKey, d]));
    assert.equal(usMap.get("2026-12-17")?.state, 1);
    assert.equal(usMap.get("2026-12-21")?.state, 3);
    assert.equal(usMap.get("2026-12-22")?.state, 4);
  });

  it("computes monthly and yearly averages across 3m, 1y, multi-year all, and short-history guard", () => {
    // 3M ending on Sunday 2026-12-27 -> exactly 13*7 = 91 days
    const endSun = "2026-12-27";
    const entries3m: FoodEntry[] = [
      makeEntry("2026-09-28"),
      makeEntry("2026-10-15", { alcohol: 200 }),
      makeEntry("2026-11-15", { alcohol: 200 }),
      makeEntry("2026-12-15", { alcohol: 200 }),
    ];
    const r3m = buildAlcoholHeatmap(entries3m, undefined, endSun, "3m", 10);
    assert.equal(r3m.spanDays, 91);
    assert.equal(r3m.totalAlcoholGrams, 600);
    assert.equal(r3m.totalStandardDrinks, 60);
    // 600 / (91 / 30.4375) = 200.7
    assert.equal(r3m.avgGramsPerMonth, 200.7);
    assert.equal(r3m.avgDrinksPerMonth, 20.1);
    // 600 / (91 / 365.25) = 2408.2
    assert.equal(r3m.avgGramsPerYear, 2408.2);
    assert.equal(r3m.avgDrinksPerYear, 240.8);

    // 1Y ending on Sunday 2026-12-27 -> 52*7 = 364 days when history reaches start of window
    const entries1y: FoodEntry[] = [
      makeEntry("2025-12-29"),
      makeEntry("2026-02-01", { alcohol: 600 }),
      makeEntry("2026-05-01", { alcohol: 600 }),
      makeEntry("2026-08-01", { alcohol: 600 }),
      makeEntry("2026-11-01", { alcohol: 600 }),
    ];
    const r1y = buildAlcoholHeatmap(entries1y, undefined, endSun, "1y", 10);
    assert.equal(r1y.spanDays, 364);
    assert.equal(r1y.totalAlcoholGrams, 2400);
    assert.equal(r1y.avgGramsPerMonth, 200.7);
    assert.equal(r1y.avgGramsPerYear, 2408.2);

    // New user with 30 days of history viewing 1Y clamps spanDays to elapsed history
    const newUser1y = buildAlcoholHeatmap(
      [makeEntry("2026-11-28", { alcohol: 300 }), makeEntry("2026-12-15", { alcohol: 300 })],
      undefined,
      endSun,
      "1y",
      10,
    );
    assert.equal(newUser1y.spanDays, 30);
    assert.equal(newUser1y.avgGramsPerMonth, 600);

    // Multi-year ALL (> 5 years, uncapped): 2019-12-30 through 2026-12-27
    const longAll = buildAlcoholHeatmap([makeEntry("2019-12-30", { alcohol: 50 })], undefined, endSun, "all", 10);
    assert.ok(longAll.weekCount > 360);
    assert.equal(longAll.totalAlcoholGrams, 50);

    // Unrounded drink tier cutoff: 15.4g at 10g/drink = 1.54 drinks -> level 2 (not 1)
    const boundary = buildAlcoholHeatmap([makeEntry("2026-12-20", { alcohol: 15.4 })], undefined, endSun, "3m", 10);
    const boundaryDay = boundary.weeks.flatMap((w) => w.days).find((d) => d.dateKey === "2026-12-20");
    assert.equal(boundaryDay?.state, 2);

    // Multi-year ALL: 2024-12-28 through 2026-12-27 -> 730 days (2 years)
    const entriesAll: FoodEntry[] = [
      makeEntry("2024-12-28", { alcohol: 1200 }),
      makeEntry("2025-06-28", { alcohol: 1200 }),
      makeEntry("2025-12-28", { alcohol: 1200 }),
      makeEntry("2026-06-28", { alcohol: 1200 }),
    ];
    const rAll = buildAlcoholHeatmap(entriesAll, undefined, endSun, "all", 10);
    assert.equal(rAll.spanDays, 730);
    assert.equal(rAll.totalAlcoholGrams, 4800);
    assert.equal(rAll.avgGramsPerMonth, 200.1);
    assert.equal(rAll.avgGramsPerYear, 2401.6);

    // Short history guard in ALL: 5 days of history does not inflate monthly average
    const shortAll = buildAlcoholHeatmap([makeEntry("2026-12-23", { alcohol: 40 })], undefined, endSun, "all", 10);
    assert.equal(shortAll.spanDays, 5);
    assert.equal(shortAll.avgGramsPerMonth, 40);
    assert.equal(shortAll.avgDrinksPerMonth, 4);
    assert.equal(shortAll.avgGramsPerYear, 480);
    assert.equal(shortAll.avgDrinksPerYear, 48);
  });

  it("picks the most recent alcohol day as defaultSelectedDateKey or falls back to endDateKey", () => {
    const withAlcohol = buildAlcoholHeatmap(
      [makeEntry("2026-11-10", { alcohol: 20 }), makeEntry("2026-12-05", { alcohol: 35 }), makeEntry("2026-12-20")],
      undefined,
      "2026-12-28",
      "3m",
    );
    assert.equal(withAlcohol.defaultSelectedDateKey, "2026-12-05");

    const withoutAlcohol = buildAlcoholHeatmap([makeEntry("2026-12-20")], undefined, "2026-12-28", "3m");
    assert.equal(withoutAlcohol.defaultSelectedDateKey, "2026-12-28");
  });
});
