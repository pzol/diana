import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import { shiftDateKey } from "./nutrition";
import {
  DEFAULT_REMINDER_PREFERENCES,
  REMINDER_ID_PREFIX,
  ReminderPreferencesSchema,
  findLastLoggedMealForWindow,
  inferUsualMealHours,
  isMinuteInQuietHours,
  planLocalReminders,
  type ReminderPreferences,
  type ReminderQuietHours,
} from "./reminders";
import type { DateKey, Hour } from "./schemas";

const TODAY: DateKey = "2026-12-27"; // Sunday

function makeEatenEntries(
  specs: ReadonlyArray<{ dayOffset: number; hour: Hour; kcal?: number; status?: "eaten" | "planned" }>,
  todayKey: DateKey = TODAY,
) {
  return specs.map((s) => ({
    date: shiftDateKey(todayKey, s.dayOffset),
    hour: s.hour,
    kcal: s.kcal ?? 500,
    ...(s.status ? { status: s.status } : {}),
  }));
}

function enabledPrefs(overrides: Partial<ReminderPreferences> = {}): ReminderPreferences {
  return {
    ...DEFAULT_REMINDER_PREFERENCES,
    enabled: true,
    ...overrides,
  };
}

describe("ReminderPreferencesSchema", () => {
  it("validates default reminder preferences", () => {
    const parsed = ReminderPreferencesSchema.parse(DEFAULT_REMINDER_PREFERENCES);
    assert.deepEqual(parsed, DEFAULT_REMINDER_PREFERENCES);
    assert.equal(parsed.enabled, false);
    assert.equal(parsed.quietHours.startHour, 22);
    assert.equal(parsed.quietHours.endHour, 7);
    assert.equal(parsed.weeklyCheckIn.weekday, 1);
    assert.equal(parsed.weeklyCheckIn.hour, 9);
    assert.equal(parsed.mealNudge.enabled, false);
    assert.equal(parsed.eveningCloseOut.hour, 21);
    assert.equal(parsed.morningWeighIn.hour, 8);
  });

  it("rejects out-of-range weekday, hour, minute, or too many manual hours", () => {
    assert.throws(() =>
      ReminderPreferencesSchema.parse({
        ...DEFAULT_REMINDER_PREFERENCES,
        weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, weekday: 7 },
      }),
    );
    assert.throws(() =>
      ReminderPreferencesSchema.parse({
        ...DEFAULT_REMINDER_PREFERENCES,
        eveningCloseOut: { enabled: true, hour: 24, minute: 0 },
      }),
    );
    assert.throws(() =>
      ReminderPreferencesSchema.parse({
        ...DEFAULT_REMINDER_PREFERENCES,
        mealNudge: { enabled: true, mode: "manual", manualHours: [8, 12, 19] },
      }),
    );
  });
});

describe("isMinuteInQuietHours", () => {
  it("handles overnight quiet windows (22:00–07:00)", () => {
    const quiet: ReminderQuietHours = { startHour: 22, startMinute: 0, endHour: 7, endMinute: 0 };
    assert.equal(isMinuteInQuietHours(21, 59, quiet), false);
    assert.equal(isMinuteInQuietHours(22, 0, quiet), true);
    assert.equal(isMinuteInQuietHours(2, 30, quiet), true);
    assert.equal(isMinuteInQuietHours(6, 59, quiet), true);
    assert.equal(isMinuteInQuietHours(7, 0, quiet), false);
    assert.equal(isMinuteInQuietHours(12, 0, quiet), false);
  });

  it("handles same-day quiet windows and empty windows", () => {
    const sameDay: ReminderQuietHours = { startHour: 13, startMinute: 0, endHour: 15, endMinute: 30 };
    assert.equal(isMinuteInQuietHours(12, 59, sameDay), false);
    assert.equal(isMinuteInQuietHours(13, 0, sameDay), true);
    assert.equal(isMinuteInQuietHours(15, 29, sameDay), true);
    assert.equal(isMinuteInQuietHours(15, 30, sameDay), false);

    const empty: ReminderQuietHours = { startHour: 22, startMinute: 0, endHour: 22, endMinute: 0 };
    assert.equal(isMinuteInQuietHours(22, 0, empty), false);
    assert.equal(isMinuteInQuietHours(0, 0, empty), false);
  });
});

describe("inferUsualMealHours", () => {
  it("returns empty array when fewer than 4 complete days are logged", () => {
    const entries = makeEatenEntries([
      { dayOffset: -1, hour: 12 },
      { dayOffset: -2, hour: 12 },
      { dayOffset: -3, hour: 12 },
      { dayOffset: 0, hour: 12 }, // today is excluded
      { dayOffset: -15, hour: 12 }, // outside 14-day lookback
    ]);
    assert.deepEqual(inferUsualMealHours(entries, TODAY), []);
  });

  it("selects up to 3 peak meal hours (e.g. breakfast, lunch, dinner) while skipping rare snacks", () => {
    const entries = makeEatenEntries([
      ...Array.from({ length: 12 }, (_, i) => ({ dayOffset: -(i + 1), hour: 8 as Hour })),
      ...Array.from({ length: 8 }, (_, i) => ({ dayOffset: -(i + 1), hour: 13 as Hour })),
      ...Array.from({ length: 12 }, (_, i) => ({ dayOffset: -(i + 1), hour: 17 as Hour })),
      { dayOffset: -2, hour: 21 as Hour }, // stray 1-day snack ignored (< 25% of logged days)
    ]);
    assert.deepEqual(inferUsualMealHours(entries, TODAY), [8, 13, 17]);
  });

  it("ignores planned entries and selects up to 2 peak hours at least 3h apart", () => {
    const entries = makeEatenEntries([
      // 6 days at 12:00
      { dayOffset: -1, hour: 12 },
      { dayOffset: -2, hour: 12 },
      { dayOffset: -3, hour: 12 },
      { dayOffset: -4, hour: 12 },
      { dayOffset: -5, hour: 12 },
      { dayOffset: -6, hour: 12 },
      // 5 days at 13:00 (too close to 12:00, < 3h apart)
      { dayOffset: -1, hour: 13 },
      { dayOffset: -2, hour: 13 },
      { dayOffset: -3, hour: 13 },
      { dayOffset: -4, hour: 13 },
      { dayOffset: -5, hour: 13 },
      // 4 days at 19:00 (>= 3h from 12:00)
      { dayOffset: -1, hour: 19 },
      { dayOffset: -2, hour: 19 },
      { dayOffset: -3, hour: 19 },
      { dayOffset: -4, hour: 19 },
      // Planned entries at 8:00 must be ignored
      { dayOffset: -1, hour: 8, status: "planned" },
      { dayOffset: -2, hour: 8, status: "planned" },
      { dayOffset: -3, hour: 8, status: "planned" },
      { dayOffset: -4, hour: 8, status: "planned" },
      { dayOffset: -5, hour: 8, status: "planned" },
      { dayOffset: -6, hour: 8, status: "planned" },
      { dayOffset: -7, hour: 8, status: "planned" },
    ]);
    assert.deepEqual(inferUsualMealHours(entries, TODAY), [12, 19]);
  });

  it("returns 1 hour when all logged hours are within 2h of the peak", () => {
    const entries = makeEatenEntries([
      { dayOffset: -1, hour: 12 },
      { dayOffset: -2, hour: 12 },
      { dayOffset: -3, hour: 12 },
      { dayOffset: -4, hour: 12 },
      { dayOffset: -1, hour: 14 },
      { dayOffset: -2, hour: 14 },
    ]);
    assert.deepEqual(inferUsualMealHours(entries, TODAY), [12]);
  });
});

describe("planLocalReminders", () => {
  it("returns empty list when master toggle is disabled", () => {
    const planned = planLocalReminders({
      now: new Date(2026, 11, 27, 7, 0, 0, 0),
      preferences: DEFAULT_REMINDER_PREFERENCES,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
    });
    assert.deepEqual(planned, []);
  });

  it("schedules Evening Close-Out for today only when half-logged and not flagged", () => {
    const now = new Date(2026, 11, 27, 15, 0, 0, 0);
    const prefs = enabledPrefs({
      weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, enabled: false },
      mealNudge: { ...DEFAULT_REMINDER_PREFERENCES.mealNudge, enabled: false },
      morningWeighIn: { ...DEFAULT_REMINDER_PREFERENCES.morningWeighIn, enabled: false },
      eveningCloseOut: { enabled: true, hour: 21, minute: 0 },
    });

    // Half-logged today: 1050 / 2200 (47.7% < 65%) -> today's 21:00 only (no false future pings)
    const halfLogged = planLocalReminders({
      now,
      preferences: prefs,
      entries: makeEatenEntries([{ dayOffset: 0, hour: 12, kcal: 1050 }]),
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 3,
    });
    assert.equal(halfLogged.length, 1);
    assert.equal(halfLogged[0]?.id, `${REMINDER_ID_PREFIX}evening-closeout.2026-12-27`);
    assert.match(halfLogged[0]?.body ?? "", /1 050 \/ 2 200 kcal/);
    assert.equal(halfLogged[0]?.route, "/food-log");

    // After logging dinner (+800 -> 1850 / 2200 = 84% >= 65%) -> today's is cancelled
    const wellLogged = planLocalReminders({
      now,
      preferences: prefs,
      entries: makeEatenEntries([
        { dayOffset: 0, hour: 12, kcal: 1050 },
        { dayOffset: 0, hour: 19, kcal: 800 },
      ]),
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 3,
    });
    assert.equal(wellLogged.length, 0);

    // Marked partial or fasting -> today's is cancelled
    for (const flag of ["partial", "fasting"] as const) {
      const flagged = planLocalReminders({
        now,
        preferences: prefs,
        entries: makeEatenEntries([{ dayOffset: 0, hour: 12, kcal: 1050 }]),
        dayFlags: { [TODAY]: flag },
        targetKcal: 2200,
        weightEntries: [],
        horizonDays: 3,
      });
      assert.equal(flagged.length, 0);
    }

    // Zero eaten entries today -> does NOT fire
    const emptyToday = planLocalReminders({
      now,
      preferences: prefs,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 3,
    });
    assert.equal(emptyToday.length, 0);
  });

  it("suppresses Meal Nudge when an eaten entry exists in [hour - 1, hour + 1] or on fasting days", () => {
    const now = new Date(2026, 11, 27, 7, 0, 0, 0);
    const prefs = enabledPrefs({
      weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, enabled: false },
      eveningCloseOut: { ...DEFAULT_REMINDER_PREFERENCES.eveningCloseOut, enabled: false },
      morningWeighIn: { ...DEFAULT_REMINDER_PREFERENCES.morningWeighIn, enabled: false },
      mealNudge: { enabled: true, mode: "manual", manualHours: [12, 19] },
    });

    // Entry at 11:00 suppresses 12:00 meal nudge; 19:00 remains scheduled for today
    const planned = planLocalReminders({
      now,
      preferences: prefs,
      entries: makeEatenEntries([{ dayOffset: 0, hour: 11, kcal: 400 }]),
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 1,
    });
    assert.equal(planned.length, 1);
    assert.equal(planned[0]?.id, `${REMINDER_ID_PREFIX}meal-nudge.2026-12-27.19`);
    assert.equal(planned[0]?.route, "/food-log");

    // Fasting day suppresses all meal nudges for that day
    const fastingDay = planLocalReminders({
      now,
      preferences: prefs,
      entries: [],
      dayFlags: { [TODAY]: "fasting" },
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 2,
    });
    assert.equal(fastingDay.filter((r) => r.id.includes(TODAY)).length, 0);
    assert.equal(fastingDay.length, 2);
  });

  it("suppresses Morning Weigh-In when today already has a weigh-in", () => {
    const now = new Date(2026, 11, 27, 7, 0, 0, 0);
    const prefs = enabledPrefs({
      weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, enabled: false },
      mealNudge: { ...DEFAULT_REMINDER_PREFERENCES.mealNudge, enabled: false },
      eveningCloseOut: { ...DEFAULT_REMINDER_PREFERENCES.eveningCloseOut, enabled: false },
      morningWeighIn: { enabled: true, hour: 8, minute: 0 },
    });

    const planned = planLocalReminders({
      now,
      preferences: prefs,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [{ date: TODAY }],
      horizonDays: 2,
    });
    assert.equal(planned.length, 1);
    assert.equal(planned[0]?.id, `${REMINDER_ID_PREFIX}morning-weighin.2026-12-28`);
    assert.equal(planned[0]?.route, "/");
  });

  it("schedules Weekly Check-In only when weeklyCheckInDue is true and not completed this week", () => {
    // 2026-12-28 is Monday
    const mondayMorning = new Date(2026, 11, 28, 7, 0, 0, 0);
    const prefs = enabledPrefs({
      weeklyCheckIn: { enabled: true, weekday: 1, hour: 9, minute: 0 },
      mealNudge: { ...DEFAULT_REMINDER_PREFERENCES.mealNudge, enabled: false },
      eveningCloseOut: { ...DEFAULT_REMINDER_PREFERENCES.eveningCloseOut, enabled: false },
      morningWeighIn: { ...DEFAULT_REMINDER_PREFERENCES.morningWeighIn, enabled: false },
    });

    // Omitting weeklyCheckInDue defaults to not due (prevents phantom notifications before 0108 wires it)
    const omitted = planLocalReminders({
      now: mondayMorning,
      preferences: prefs,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 7,
    });
    assert.equal(omitted.length, 0);

    const due = planLocalReminders({
      now: mondayMorning,
      preferences: prefs,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 7,
      weeklyCheckInDue: true,
      weeklyCheckInCompletedThisWeek: false,
    });
    assert.equal(due.length, 1);
    assert.equal(due[0]?.id, `${REMINDER_ID_PREFIX}weekly-checkin.2026-12-28`);

    const completed = planLocalReminders({
      now: mondayMorning,
      preferences: prefs,
      entries: [],
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 7,
      weeklyCheckInDue: true,
      weeklyCheckInCompletedThisWeek: true,
    });
    assert.equal(completed.length, 0);
  });
  it("includes the last logged meal for that window (or overall fallback) in meal nudge copy", () => {
    const entries = [
      {
        date: "2026-12-25" as DateKey,
        hour: 8 as Hour,
        kcal: 320,
        status: "eaten" as const,
        mealId: "m-bfast",
        mealLabel: "Owsianka ze skyrem",
        name: "Płatki owsiane",
        loggedAt: "2026-12-25T08:05:00.000Z",
      },
      {
        date: "2026-12-25" as DateKey,
        hour: 8 as Hour,
        kcal: 200,
        status: "eaten" as const,
        mealId: "m-bfast",
        mealLabel: "Owsianka ze skyrem",
        name: "Skyr",
        loggedAt: "2026-12-25T08:06:00.000Z",
      },
      {
        date: "2026-12-26" as DateKey,
        hour: 19 as Hour,
        kcal: 640,
        status: "eaten" as const,
        name: "Kurczak z ryżem",
        loggedAt: "2026-12-26T19:10:00.000Z",
      },
      {
        date: "2026-12-27" as DateKey,
        hour: 8 as Hour,
        kcal: 400,
        status: "planned" as const,
        name: "Planned breakfast",
        loggedAt: "2026-12-27T07:00:00.000Z",
      },
    ];

    const breakfast = findLastLoggedMealForWindow(entries, TODAY, 8);
    assert.deepEqual(breakfast, {
      title: "Owsianka ze skyrem",
      kcal: 520,
      date: "2026-12-25",
      hour: 8,
    });

    // Window with no prior meals falls back to the most recent eaten meal overall
    const lunchFallback = findLastLoggedMealForWindow(entries, TODAY, 13);
    assert.deepEqual(lunchFallback, {
      title: "Kurczak z ryżem",
      kcal: 640,
      date: "2026-12-26",
      hour: 19,
    });

    const prefs: ReminderPreferences = {
      ...DEFAULT_REMINDER_PREFERENCES,
      enabled: true,
      weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, enabled: false },
      eveningCloseOut: { ...DEFAULT_REMINDER_PREFERENCES.eveningCloseOut, enabled: false },
      morningWeighIn: { ...DEFAULT_REMINDER_PREFERENCES.morningWeighIn, enabled: false },
      mealNudge: { enabled: true, mode: "manual", manualHours: [8] },
    };
    const planned = planLocalReminders({
      now: new Date(2026, 11, 27, 7, 30, 0),
      preferences: prefs,
      entries,
      dayFlags: {},
      targetKcal: 2200,
      weightEntries: [],
      horizonDays: 1,
    });
    assert.equal(planned.length, 1);
    assert.match(planned[0]!.body, /log "Owsianka ze skyrem" \(520 kcal\), quick-log, or repeat yesterday\?/);
  });
});

describe("property invariants", () => {
  const hourArb = fc.integer({ min: 0, max: 23 });
  const minuteArb = fc.integer({ min: 0, max: 59 });
  const weekdayArb = fc.integer({ min: 0, max: 6 });

  const prefsArb: fc.Arbitrary<ReminderPreferences> = fc.record({
    enabled: fc.boolean(),
    quietHours: fc.record({
      startHour: hourArb,
      startMinute: minuteArb,
      endHour: hourArb,
      endMinute: minuteArb,
    }),
    weeklyCheckIn: fc.record({
      enabled: fc.boolean(),
      weekday: weekdayArb,
      hour: hourArb,
      minute: minuteArb,
    }),
    mealNudge: fc.record({
      enabled: fc.boolean(),
      mode: fc.constantFrom("auto" as const, "manual" as const),
      manualHours: fc.array(hourArb, { maxLength: 2 }),
    }),
    eveningCloseOut: fc.record({
      enabled: fc.boolean(),
      hour: hourArb,
      minute: minuteArb,
    }),
    morningWeighIn: fc.record({
      enabled: fc.boolean(),
      hour: hourArb,
      minute: minuteArb,
    }),
  });

  it("inferUsualMealHours always returns <= 3 sorted hours pairwise separated by >= 3h", () => {
    const entryArb = fc.record({
      dayOffset: fc.integer({ min: -20, max: 2 }),
      hour: hourArb,
      status: fc.constantFrom("eaten" as const, "planned" as const),
    });

    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 60 }), (specs) => {
        const hours = inferUsualMealHours(makeEatenEntries(specs), TODAY);
        assert.ok(hours.length <= 3);
        for (let i = 1; i < hours.length; i += 1) {
          const prev = hours[i - 1]!;
          const curr = hours[i]!;
          assert.ok(prev < curr);
          assert.ok(curr - prev >= 3);
        }
      }),
    );
  });

  it("planLocalReminders satisfies quiet-hours, future-only, ordering, and suppression invariants across arbitrary logs", () => {
    const entryArb = fc.record({
      dayOffset: fc.integer({ min: -14, max: 6 }),
      hour: hourArb,
      kcal: fc.integer({ min: 0, max: 1500 }),
      status: fc.constantFrom("eaten" as const, "planned" as const),
    });
    const flagEntriesArb = fc.array(
      fc.tuple(fc.integer({ min: 0, max: 6 }), fc.constantFrom("partial" as const, "fasting" as const)),
      { maxLength: 7 },
    );
    const weightOffsetsArb = fc.array(fc.integer({ min: 0, max: 6 }), { maxLength: 7 });

    fc.assert(
      fc.property(
        prefsArb,
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 1, max: 7 }),
        fc.array(entryArb, { maxLength: 40 }),
        flagEntriesArb,
        weightOffsetsArb,
        fc.integer({ min: 1200, max: 3500 }),
        fc.boolean(),
        fc.boolean(),
        (
          preferences,
          nowHour,
          nowMin,
          horizonDays,
          entrySpecs,
          flagPairs,
          weightOffsets,
          targetKcal,
          weeklyCheckInDue,
          weeklyCheckInCompletedThisWeek,
        ) => {
          const now = new Date(2026, 11, 27, nowHour, nowMin, 0, 0);
          const entries = makeEatenEntries(entrySpecs, TODAY);
          const dayFlags: Record<string, "partial" | "fasting"> = {};
          for (const [offset, flag] of flagPairs) {
            dayFlags[shiftDateKey(TODAY, offset)] = flag;
          }
          const weightDates = new Set(weightOffsets.map((o) => shiftDateKey(TODAY, o)));
          const weightEntries = Array.from(weightDates, (date) => ({ date }));

          const planned = planLocalReminders({
            now,
            preferences,
            entries,
            dayFlags,
            targetKcal,
            weightEntries,
            horizonDays,
            weeklyCheckInDue,
            weeklyCheckInCompletedThisWeek,
          });

          if (!preferences.enabled) {
            assert.equal(planned.length, 0);
            return;
          }

          const eatenToday = entries.filter((e) => e.date === TODAY && e.status !== "planned");
          const eatenTodayKcal = eatenToday.reduce((sum, e) => sum + Math.max(0, e.kcal), 0);

          const ids = new Set<string>();
          for (let i = 0; i < planned.length; i += 1) {
            const item = planned[i]!;
            assert.ok(item.id.startsWith(REMINDER_ID_PREFIX));
            assert.ok(!ids.has(item.id), `duplicate id ${item.id}`);
            ids.add(item.id);

            const trigger = new Date(item.triggerAtIso);
            assert.ok(trigger.getTime() > now.getTime(), "trigger must be strictly in the future");
            assert.equal(
              isMinuteInQuietHours(trigger.getHours(), trigger.getMinutes(), preferences.quietHours),
              false,
              "trigger must never fall inside quiet hours",
            );

            if (i > 0) {
              const prev = planned[i - 1]!;
              assert.ok(prev.triggerAtIso <= item.triggerAtIso, "planned reminders must be sorted chronologically");
            }

            const datePart = item.id.slice(REMINDER_ID_PREFIX.length).split(".")[1] as DateKey;
            if (item.kind === "weekly-checkin") {
              assert.equal(weeklyCheckInDue && !weeklyCheckInCompletedThisWeek, true);
            } else if (item.kind === "meal-nudge") {
              assert.notEqual(dayFlags[datePart], "fasting");
              const mealHour = Number(item.id.split(".").at(-1));
              const hasNearbyEaten = entries.some(
                (e) =>
                  e.date === datePart && e.status !== "planned" && e.hour >= mealHour - 1 && e.hour <= mealHour + 1,
              );
              assert.equal(hasNearbyEaten, false);
            } else if (item.kind === "evening-closeout") {
              assert.equal(datePart, TODAY);
              assert.equal(dayFlags[TODAY], undefined);
              assert.ok(eatenToday.length >= 1);
              assert.ok(eatenTodayKcal < targetKcal * 0.65);
            } else if (item.kind === "morning-weighin") {
              assert.equal(weightDates.has(datePart), false);
            }
          }
        },
      ),
    );
  });
});
