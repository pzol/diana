import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { shiftDateKey } from "./nutrition";
import type { DateKey, DayLogFlag, FoodEntry } from "./schemas";
import { computeAlcoholFreeStreak, computeLoggingStreak, findFirstAlcoholDate } from "./streak";
import { makeFoodEntry as makeEntry } from "./testFixtures";

function loggedOn(dates: readonly DateKey[]): FoodEntry[] {
  return dates.map((date, idx) => makeEntry({ id: `e-${date}-${idx}`, date, status: "eaten" }));
}

test("computeLoggingStreak returns zeroed summary for empty history", () => {
  const res = computeLoggingStreak([], {}, "2026-12-27");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 0);
  assert.equal(res.todayStatus, "pending");
  assert.equal(res.todayLogged, false);
  assert.equal(res.recoverableGap, null);
  assert.equal(res.recent7Days.length, 7);
  assert.equal(res.recent7Days[0]?.date, "2026-12-21");
  assert.equal(res.recent7Days[6]?.date, "2026-12-27");
  assert.equal(res.recent7Days[6]?.status, "pending");
  assert.deepEqual(
    res.recent7Days.slice(0, 6).map((d) => d.status),
    ["missed", "missed", "missed", "missed", "missed", "missed"],
  );
});

test("worked example 1: fasting day bridges streak and today grace rule preserves count until logged", () => {
  const entries = loggedOn(["2026-12-24", "2026-12-26"]);
  const flags: Record<DateKey, DayLogFlag> = { "2026-12-25": "fasting" };

  const beforeToday = computeLoggingStreak(entries, flags, "2026-12-27");
  assert.equal(beforeToday.currentStreak, 2);
  assert.equal(beforeToday.longestStreak, 2);
  assert.equal(beforeToday.todayStatus, "pending");
  assert.equal(beforeToday.todayLogged, false);
  assert.equal(beforeToday.recoverableGap, null);

  const afterToday = computeLoggingStreak(
    [...entries, makeEntry({ id: "today", date: "2026-12-27", status: "eaten" })],
    flags,
    "2026-12-27",
  );
  assert.equal(afterToday.currentStreak, 3);
  assert.equal(afterToday.longestStreak, 3);
  assert.equal(afterToday.todayStatus, "logged");
  assert.equal(afterToday.todayLogged, true);
});

test("worked example 2: detects recoverable single-day gap and restores on backfill or exemption", () => {
  const entries = loggedOn([
    "2026-12-20",
    "2026-12-21",
    "2026-12-22",
    "2026-12-23",
    "2026-12-24",
    "2026-12-26",
    "2026-12-27",
  ]);

  const withGap = computeLoggingStreak(entries, {}, "2026-12-27");
  assert.equal(withGap.currentStreak, 2);
  assert.equal(withGap.longestStreak, 5);
  assert.equal(withGap.todayStatus, "logged");
  assert.equal(withGap.todayLogged, true);
  assert.deepEqual(withGap.recoverableGap, {
    gapDate: "2026-12-25",
    restoredStreakIfLogged: 8,
    restoredStreakIfExempt: 7,
  });

  // Backfilling Dec 25 with an eaten entry restores streak to 8
  const backfilled = computeLoggingStreak(
    [...entries, makeEntry({ id: "backfill", date: "2026-12-25", status: "eaten" })],
    {},
    "2026-12-27",
  );
  assert.equal(backfilled.currentStreak, 8);
  assert.equal(backfilled.longestStreak, 8);
  assert.equal(backfilled.recoverableGap, null);

  // Marking Dec 25 as partial or fasting restores streak to 7
  const flaggedPartial = computeLoggingStreak(entries, { "2026-12-25": "partial" }, "2026-12-27");
  assert.equal(flaggedPartial.currentStreak, 7);
  assert.equal(flaggedPartial.longestStreak, 7);
  assert.equal(flaggedPartial.recoverableGap, null);

  const flaggedFasting = computeLoggingStreak(entries, { "2026-12-25": "fasting" }, "2026-12-27");
  assert.equal(flaggedFasting.currentStreak, 7);
  assert.equal(flaggedFasting.longestStreak, 7);
  assert.equal(flaggedFasting.recoverableGap, null);
});

test("partial day with eaten entries is treated as exempt (bridges without inflating count)", () => {
  const entries = loggedOn(["2026-12-25", "2026-12-26", "2026-12-27"]);
  const flags: Record<DateKey, DayLogFlag> = { "2026-12-26": "partial" };

  const res = computeLoggingStreak(entries, flags, "2026-12-27");
  assert.equal(res.currentStreak, 2);
  assert.equal(res.longestStreak, 2);
  const dec26 = res.recent7Days.find((d) => d.date === "2026-12-26");
  assert.equal(dec26?.status, "exempt");
});

test("today flagged as fasting/partial sets todayStatus to exempt and bridges yesterday's streak", () => {
  const entries = loggedOn(["2026-12-25", "2026-12-26"]);
  const res = computeLoggingStreak(entries, { "2026-12-27": "fasting" }, "2026-12-27");
  assert.equal(res.currentStreak, 2);
  assert.equal(res.longestStreak, 2);
  assert.equal(res.todayStatus, "exempt");
  assert.equal(res.todayLogged, false);
  assert.equal(res.recent7Days[6]?.status, "exempt");
});

test("planned-only entries and future entries do not count toward streak", () => {
  const entries: FoodEntry[] = [
    makeEntry({ id: "e-1", date: "2026-12-25", status: "eaten" }),
    makeEntry({ id: "e-planned", date: "2026-12-26", status: "planned" }),
    makeEntry({ id: "e-today-planned", date: "2026-12-27", status: "planned" }),
    makeEntry({ id: "e-future", date: "2026-12-28", status: "eaten" }),
  ];

  const res = computeLoggingStreak(entries, { "2026-12-29": "fasting" }, "2026-12-27");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 1);
  assert.equal(res.todayStatus, "pending");
  assert.equal(res.todayLogged, false);
  assert.equal(res.recoverableGap, null); // prior streak is only 1 (< 2)
});

test("recoverable gap is null when missed day is older than 7 days or prior streak < 2", () => {
  // Gap 8 days ago (2026-12-19 when today is 2026-12-27)
  const entriesOldGap = loggedOn([
    "2026-12-16",
    "2026-12-17",
    "2026-12-18",
    // 2026-12-19 missed (8 days before 2026-12-27)
    "2026-12-20",
    "2026-12-21",
    "2026-12-22",
    "2026-12-23",
    "2026-12-24",
    "2026-12-25",
    "2026-12-26",
    "2026-12-27",
  ]);
  const resOld = computeLoggingStreak(entriesOldGap, {}, "2026-12-27");
  assert.equal(resOld.currentStreak, 8);
  assert.equal(resOld.recoverableGap, null);

  // Gap 7 days ago (2026-12-20 when today is 2026-12-27) IS recoverable
  const entriesEdgeGap = loggedOn([
    "2026-12-18",
    "2026-12-19",
    // 2026-12-20 missed (7 days before 2026-12-27)
    "2026-12-21",
    "2026-12-22",
    "2026-12-23",
    "2026-12-24",
    "2026-12-25",
    "2026-12-26",
    "2026-12-27",
  ]);
  const resEdge = computeLoggingStreak(entriesEdgeGap, {}, "2026-12-27");
  assert.equal(resEdge.currentStreak, 7);
  assert.deepEqual(resEdge.recoverableGap, {
    gapDate: "2026-12-20",
    restoredStreakIfLogged: 10,
    restoredStreakIfExempt: 9,
  });
});

test("recent7Days weekday labels match calendar weekdays ending on todayKey", () => {
  // 2026-12-27 is a Sunday
  const res = computeLoggingStreak([], {}, "2026-12-27");
  assert.deepEqual(
    res.recent7Days.map((d) => d.weekdayLabel),
    ["M", "T", "W", "T", "F", "S", "S"],
  );
});

test("property: streak invariants hold across arbitrary histories", () => {
  const todayKey: DateKey = "2026-12-27";
  const dayStateArb = fc.constantFrom<"none" | "eaten" | "planned" | "fasting" | "partial">(
    "none",
    "eaten",
    "planned",
    "fasting",
    "partial",
  );

  fc.assert(
    fc.property(fc.array(dayStateArb, { minLength: 1, maxLength: 35 }), (states) => {
      const entries: FoodEntry[] = [];
      const flags: Record<DateKey, DayLogFlag> = {};
      for (let i = 0; i < states.length; i += 1) {
        const date = shiftDateKey(todayKey, -i);
        const st = states[i];
        if (st === "eaten") {
          entries.push(makeEntry({ id: `p-${i}`, date, status: "eaten" }));
        } else if (st === "planned") {
          entries.push(makeEntry({ id: `p-${i}`, date, status: "planned" }));
        } else if (st === "fasting" || st === "partial") {
          flags[date] = st;
        }
      }

      const res = computeLoggingStreak(entries, flags, todayKey);
      assert.ok(res.currentStreak >= 0);
      assert.ok(res.longestStreak >= res.currentStreak);
      assert.equal(res.todayLogged, res.todayStatus === "logged");
      assert.equal(res.recent7Days.length, 7);
      assert.equal(res.recent7Days[6]?.date, todayKey);
      assert.equal(res.recent7Days[6]?.status, res.todayStatus);

      if (res.recoverableGap) {
        const { gapDate, restoredStreakIfLogged, restoredStreakIfExempt } = res.recoverableGap;
        assert.equal(restoredStreakIfLogged, restoredStreakIfExempt + 1);
        assert.ok(restoredStreakIfExempt >= res.currentStreak + 2);

        // Actually logging the gapDate must yield restoredStreakIfLogged
        const afterLog = computeLoggingStreak(
          [...entries, makeEntry({ id: "recover-log", date: gapDate, status: "eaten" })],
          flags,
          todayKey,
        );
        assert.equal(afterLog.currentStreak, restoredStreakIfLogged);

        // Actually flagging the gapDate as fasting must yield restoredStreakIfExempt
        const afterExempt = computeLoggingStreak(entries, { ...flags, [gapDate]: "fasting" }, todayKey);
        assert.equal(afterExempt.currentStreak, restoredStreakIfExempt);
      }
    }),
  );
});

test("computeAlcoholFreeStreak returns empty summary when there is no logged history", () => {
  const res = computeAlcoholFreeStreak([], {}, "2026-12-28");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 0);
  assert.equal(res.longestStreakStart, null);
  assert.equal(res.longestStreakEnd, null);
  assert.equal(res.effectiveStartDate, null);
  assert.equal(res.startDateSource, "none");
});

test("computeAlcoholFreeStreak returns none/zero when there are no alcohol entries and no custom start date", () => {
  const entries = loggedOn(["2026-12-20", "2026-12-21", "2026-12-22"]);
  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-28", null);
  assert.equal(res.effectiveStartDate, null);
  assert.equal(res.startDateSource, "none");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 0);
  assert.equal(res.longestStreakStart, null);
  assert.equal(res.longestStreakEnd, null);
});

test("computeAlcoholFreeStreak auto mode ignores pre-alcohol imported history (worked example 1)", () => {
  const entries: FoodEntry[] = [];
  for (let offset = 1303; offset >= 1; offset -= 1) {
    const date = shiftDateKey("2026-12-28", -offset);
    if (date === "2026-12-10") {
      entries.push(makeEntry({ id: `alc-${offset}`, date, status: "eaten", kcal: 300, alcohol: 25 }));
    } else {
      entries.push(makeEntry({ id: `clean-${offset}`, date, status: "eaten", kcal: 1800 }));
    }
  }

  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-28", null);
  assert.equal(res.effectiveStartDate, "2026-12-10");
  assert.equal(res.startDateSource, "first-alcohol");
  assert.equal(res.longestStreak, 17);
  assert.equal(res.currentStreak, 17);
  assert.equal(res.longestStreakStart, "2026-12-11");
  assert.equal(res.longestStreakEnd, "2026-12-27");
});

test("computeAlcoholFreeStreak custom start before first drink includes pre-drink days (worked example 2)", () => {
  const entries: FoodEntry[] = [];
  for (let offset = 38; offset >= 1; offset -= 1) {
    const date = shiftDateKey("2026-12-28", -offset);
    if (date === "2026-12-10") {
      entries.push(makeEntry({ id: `alc-${offset}`, date, status: "eaten", kcal: 300, alcohol: 25 }));
    } else {
      entries.push(makeEntry({ id: `clean-${offset}`, date, status: "eaten", kcal: 1800 }));
    }
  }

  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "2026-11-20");
  assert.equal(res.effectiveStartDate, "2026-11-20");
  assert.equal(res.startDateSource, "custom");
  assert.equal(res.longestStreak, 20);
  assert.equal(res.currentStreak, 17);
  assert.equal(res.longestStreakStart, "2026-11-20");
  assert.equal(res.longestStreakEnd, "2026-12-09");
});

test("computeAlcoholFreeStreak custom start with zero alcohol entries counts clean days from start date (worked example 3)", () => {
  const entries: FoodEntry[] = [];
  for (let offset = 27; offset >= 1; offset -= 1) {
    const date = shiftDateKey("2026-12-28", -offset);
    entries.push(makeEntry({ id: `clean-${offset}`, date, status: "eaten", kcal: 1800 }));
  }

  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "2026-12-01");
  assert.equal(res.effectiveStartDate, "2026-12-01");
  assert.equal(res.startDateSource, "custom");
  assert.equal(res.longestStreak, 27);
  assert.equal(res.currentStreak, 27);
  assert.equal(res.longestStreakStart, "2026-12-01");
  assert.equal(res.longestStreakEnd, "2026-12-27");
});

test("computeAlcoholFreeStreak planned alcohol entries do not trigger first-alcohol start", () => {
  const entries: FoodEntry[] = [
    ...loggedOn(["2026-12-01", "2026-12-02", "2026-12-03"]),
    makeEntry({ id: "planned-alc", date: "2026-12-01", status: "planned", kcal: 200, alcohol: 20 }),
    makeEntry({ id: "future-alc", date: "2026-12-10", status: "eaten", kcal: 200, alcohol: 20 }),
  ];

  assert.equal(findFirstAlcoholDate(entries, "2026-12-09"), null);
  assert.equal(findFirstAlcoholDate(entries, "2026-12-10"), "2026-12-10");

  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-09");
  assert.equal(res.effectiveStartDate, null);
  assert.equal(res.startDateSource, "none");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 0);
});

test("computeAlcoholFreeStreak computes longest and current streaks across alcohol days with custom start", () => {
  const entries: FoodEntry[] = [
    ...loggedOn(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]),
    makeEntry({ id: "alc-1", date: "2026-12-06", status: "eaten", kcal: 300, alcohol: 25 }),
    ...loggedOn(["2026-12-07", "2026-12-08", "2026-12-09"]),
    // Planned alcohol in the future or today must be ignored
    makeEntry({ id: "planned-alc", date: "2026-12-09", status: "planned", kcal: 200, alcohol: 20 }),
    makeEntry({ id: "future-clean", date: "2026-12-10", status: "eaten", kcal: 500 }),
  ];

  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-09", "2026-12-01");
  assert.equal(res.effectiveStartDate, "2026-12-01");
  assert.equal(res.startDateSource, "custom");
  assert.equal(res.currentStreak, 3);
  assert.equal(res.longestStreak, 5);
  assert.equal(res.longestStreakStart, "2026-12-01");
  assert.equal(res.longestStreakEnd, "2026-12-05");
});

test("computeAlcoholFreeStreak applies today grace rule when unlogged, but resets to 0 if today has alcohol", () => {
  const cleanDays = loggedOn(["2026-12-25", "2026-12-26", "2026-12-27"]);

  const beforeToday = computeAlcoholFreeStreak(cleanDays, {}, "2026-12-28", "2026-12-25");
  assert.equal(beforeToday.currentStreak, 3);
  assert.equal(beforeToday.longestStreak, 3);
  assert.equal(beforeToday.effectiveStartDate, "2026-12-25");
  assert.equal(beforeToday.startDateSource, "custom");

  const drankToday = computeAlcoholFreeStreak(
    [...cleanDays, makeEntry({ id: "drink-today", date: "2026-12-28", status: "eaten", kcal: 150, alcohol: 14 })],
    {},
    "2026-12-28",
    "2026-12-25",
  );
  assert.equal(drankToday.currentStreak, 0);
  assert.equal(drankToday.longestStreak, 3);
  assert.equal(drankToday.longestStreakEnd, "2026-12-27");
});

test("computeAlcoholFreeStreak counts fasting as alcohol-free, bridges clean partial days, and breaks on alcohol partial days", () => {
  const entries = loggedOn(["2026-12-20", "2026-12-21", "2026-12-24", "2026-12-25"]);
  const flags: Record<DateKey, DayLogFlag> = {
    "2026-12-22": "fasting",
    "2026-12-23": "partial",
  };

  const bridged = computeAlcoholFreeStreak(entries, flags, "2026-12-25", "2026-12-20");
  // 20, 21, 22 (fasting) + [23 partial exempt] + 24, 25 = 5 alcohol-free days
  assert.equal(bridged.currentStreak, 5);
  assert.equal(bridged.longestStreak, 5);

  const alcoholOnPartial = computeAlcoholFreeStreak(
    [...entries, makeEntry({ id: "partial-drink", date: "2026-12-23", status: "eaten", kcal: 120, alcohol: 12 })],
    flags,
    "2026-12-25",
    "2026-12-20",
  );
  assert.equal(alcoholOnPartial.currentStreak, 2);
  assert.equal(alcoholOnPartial.longestStreak, 3);
  assert.equal(alcoholOnPartial.longestStreakStart, "2026-12-20");
  assert.equal(alcoholOnPartial.longestStreakEnd, "2026-12-22");
});

test("computeAlcoholFreeStreak returns 0 days when every logged day had alcohol", () => {
  const entries = [
    makeEntry({ id: "a1", date: "2026-12-26", status: "eaten", kcal: 400, alcohol: 20 }),
    makeEntry({ id: "a2", date: "2026-12-27", status: "eaten", kcal: 400, alcohol: 15 }),
  ];
  const res = computeAlcoholFreeStreak(entries, {}, "2026-12-27");
  assert.equal(res.effectiveStartDate, "2026-12-26");
  assert.equal(res.startDateSource, "first-alcohol");
  assert.equal(res.currentStreak, 0);
  assert.equal(res.longestStreak, 0);
  assert.equal(res.longestStreakStart, null);
  assert.equal(res.longestStreakEnd, null);
});

test("computeAlcoholFreeStreak ignores invalid, impossible calendar, or future custom startDateKey", () => {
  const entries: FoodEntry[] = [
    makeEntry({ id: "a1", date: "2026-12-25", status: "eaten", kcal: 400, alcohol: 14 }),
    ...loggedOn(["2026-12-26", "2026-12-27"]),
  ];

  const futureStart = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "2026-12-30");
  assert.equal(futureStart.effectiveStartDate, "2026-12-25");
  assert.equal(futureStart.startDateSource, "first-alcohol");
  assert.equal(futureStart.longestStreak, 2);
  assert.equal(futureStart.currentStreak, 2);

  const malformedStart = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "not-a-date");
  assert.equal(malformedStart.effectiveStartDate, "2026-12-25");
  assert.equal(malformedStart.startDateSource, "first-alcohol");

  const impossibleFeb = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "2026-02-31");
  assert.equal(impossibleFeb.effectiveStartDate, "2026-12-25");
  assert.equal(impossibleFeb.startDateSource, "first-alcohol");

  const zeroDate = computeAlcoholFreeStreak(entries, {}, "2026-12-28", "0000-00-00");
  assert.equal(zeroDate.effectiveStartDate, "2026-12-25");
  assert.equal(zeroDate.startDateSource, "first-alcohol");
});

test("computeAlcoholFreeStreak property: invariants hold with optional startDateKey and floor bounds", () => {
  const todayKey: DateKey = "2026-12-28";
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom("empty", "clean", "alcohol", "fasting", "partial"), {
        minLength: 1,
        maxLength: 25,
      }),
      fc.option(fc.integer({ min: 0, max: 30 }), { nil: null }),
      (states, customOffset) => {
        const entries: FoodEntry[] = [];
        const flags: Record<DateKey, DayLogFlag> = {};
        states.forEach((st, idx) => {
          const date = shiftDateKey(todayKey, -(states.length - 1 - idx));
          if (st === "clean") {
            entries.push(makeEntry({ id: `c-${idx}`, date, status: "eaten", kcal: 500, alcohol: 0 }));
          } else if (st === "alcohol") {
            entries.push(makeEntry({ id: `a-${idx}`, date, status: "eaten", kcal: 500, alcohol: 14 }));
          } else if (st === "fasting") {
            flags[date] = "fasting";
          } else if (st === "partial") {
            flags[date] = "partial";
          }
        });

        const startDateKey = customOffset === null ? null : shiftDateKey(todayKey, -customOffset);
        const res = computeAlcoholFreeStreak(entries, flags, todayKey, startDateKey);
        assert.ok(res.currentStreak >= 0);
        assert.ok(res.longestStreak >= res.currentStreak);

        if (startDateKey !== null) {
          assert.equal(res.startDateSource, "custom");
          assert.equal(res.effectiveStartDate, startDateKey);
        } else if (res.effectiveStartDate === null) {
          assert.equal(res.startDateSource, "none");
          assert.equal(res.longestStreak, 0);
          assert.equal(res.currentStreak, 0);
        } else {
          assert.equal(res.startDateSource, "first-alcohol");
        }

        if (res.longestStreak === 0) {
          assert.equal(res.longestStreakStart, null);
          assert.equal(res.longestStreakEnd, null);
        } else {
          assert.ok(res.effectiveStartDate !== null);
          assert.ok(res.longestStreakStart !== null && res.longestStreakEnd !== null);
          assert.ok(res.longestStreakStart >= res.effectiveStartDate);
          assert.ok(res.longestStreakStart <= res.longestStreakEnd);
          assert.ok(res.longestStreakEnd <= todayKey);
        }
      },
    ),
  );
});
