import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REMINDER_ID_PREFIX, type PlannedReminder } from "@diana/contracts";
import {
  diffScheduledReminders,
  extractReminderTap,
  formatScheduledReminderTime,
  mapExactAlarmPermissionStatus,
  mapPermissionStatus,
  selectUpcomingScheduledReminders,
  shouldForceRescheduleForExactAlarmChange,
  type ScheduledReminderDescriptor,
} from "./localRemindersCore";

function makePlanned(overrides: Partial<PlannedReminder> = {}): PlannedReminder {
  return {
    id: `${REMINDER_ID_PREFIX}morning-weighin.2026-12-28`,
    kind: "morning-weighin",
    triggerAtIso: "2026-12-28T07:00:00.000Z",
    title: "Morning weigh-in",
    body: "Log your morning weight.",
    route: "/",
    ...overrides,
  };
}

describe("mapPermissionStatus", () => {
  it("maps granted responses to granted", () => {
    assert.equal(mapPermissionStatus({ granted: true, status: "granted", canAskAgain: true }), "granted");
    assert.equal(mapPermissionStatus({ granted: false, status: "granted", canAskAgain: false }), "granted");
  });

  it("maps Android 13+ fresh install denied + canAskAgain:true to undetermined", () => {
    assert.equal(mapPermissionStatus({ granted: false, status: "denied", canAskAgain: true }), "undetermined");
  });

  it("maps permanently denied responses to denied and undetermined to undetermined", () => {
    assert.equal(mapPermissionStatus({ granted: false, status: "denied", canAskAgain: false }), "denied");
    assert.equal(mapPermissionStatus({ granted: false, status: "denied" }), "denied");
    assert.equal(mapPermissionStatus({ granted: false, status: "undetermined", canAskAgain: true }), "undetermined");
  });
});

describe("diffScheduledReminders", () => {
  const nowMs = Date.parse("2026-12-27T12:00:00.000Z");

  it("keeps unchanged reminders, cancels removed/changed ones, and ignores non-Diana IDs", () => {
    const unchanged = makePlanned({
      id: `${REMINDER_ID_PREFIX}morning-weighin.2026-12-28`,
      triggerAtIso: "2026-12-28T07:00:00.000Z",
    });
    const changed = makePlanned({
      id: `${REMINDER_ID_PREFIX}evening-closeout.2026-12-27`,
      kind: "evening-closeout",
      triggerAtIso: "2026-12-27T20:00:00.000Z",
      title: "Evening check-in",
      body: "Updated kcal body",
      route: "/food-log",
    });
    const brandNew = makePlanned({
      id: `${REMINDER_ID_PREFIX}meal-nudge.2026-12-28.12`,
      kind: "meal-nudge",
      triggerAtIso: "2026-12-28T11:30:00.000Z",
      title: "Usual lunch window",
      body: "Usual lunch window — quick-log or repeat yesterday?",
      route: "/food-log",
    });
    const inPast = makePlanned({
      id: `${REMINDER_ID_PREFIX}morning-weighin.2026-12-27`,
      triggerAtIso: "2026-12-27T07:00:00.000Z",
    });

    const existing: ScheduledReminderDescriptor[] = [
      // Unrelated notification (e.g. Live Activity / third-party) must never be cancelled
      {
        identifier: "diana.liveActivity.today",
        title: "Live Activity",
        body: "1200 kcal",
        triggerAtIso: null,
      },
      // Unchanged managed reminder -> neither cancelled nor rescheduled
      {
        identifier: unchanged.id,
        title: unchanged.title,
        body: unchanged.body,
        triggerAtIso: unchanged.triggerAtIso,
      },
      // Changed managed reminder (old body) -> cancelled and rescheduled
      {
        identifier: changed.id,
        title: changed.title,
        body: "Old kcal body",
        triggerAtIso: changed.triggerAtIso,
      },
      // Removed managed reminder -> cancelled only
      {
        identifier: `${REMINDER_ID_PREFIX}weekly-checkin.2026-12-28`,
        title: "Weekly Check-In ready",
        body: "Review your weight trend.",
        triggerAtIso: "2026-12-28T08:00:00.000Z",
      },
    ];

    const diff = diffScheduledReminders(existing, [unchanged, changed, brandNew, inPast], nowMs);
    assert.deepEqual(diff.toCancel.sort(), [changed.id, `${REMINDER_ID_PREFIX}weekly-checkin.2026-12-28`].sort());
    assert.deepEqual(diff.toSchedule.map((r) => r.id).sort(), [changed.id, brandNew.id].sort());
  });

  it("cancels and reschedules unchanged managed reminders when forceReschedule is true", () => {
    const unchanged = makePlanned({
      id: `${REMINDER_ID_PREFIX}morning-weighin.2026-12-28`,
      triggerAtIso: "2026-12-28T07:00:00.000Z",
    });
    const inPast = makePlanned({
      id: `${REMINDER_ID_PREFIX}morning-weighin.2026-12-27`,
      triggerAtIso: "2026-12-27T07:00:00.000Z",
    });

    const existing: ScheduledReminderDescriptor[] = [
      {
        identifier: "diana.liveActivity.today",
        title: "Live Activity",
        body: "1200 kcal",
        triggerAtIso: null,
      },
      {
        identifier: unchanged.id,
        title: unchanged.title,
        body: unchanged.body,
        triggerAtIso: unchanged.triggerAtIso,
      },
    ];

    const diff = diffScheduledReminders(existing, [unchanged, inPast], nowMs, { forceReschedule: true });
    assert.deepEqual(diff.toCancel, [unchanged.id]);
    assert.deepEqual(
      diff.toSchedule.map((r) => r.id),
      [unchanged.id],
    );
  });
});

describe("mapExactAlarmPermissionStatus", () => {
  it("maps granted responses to granted and everything else to denied", () => {
    assert.equal(mapExactAlarmPermissionStatus({ granted: true, status: "granted" }), "granted");
    assert.equal(mapExactAlarmPermissionStatus({ granted: true }), "granted");
    assert.equal(mapExactAlarmPermissionStatus({ status: "granted" }), "granted");
    assert.equal(mapExactAlarmPermissionStatus({ granted: false, status: "denied", canAskAgain: true }), "denied");
    assert.equal(mapExactAlarmPermissionStatus({ granted: false, status: "undetermined" }), "denied");
    assert.equal(mapExactAlarmPermissionStatus({}), "denied");
  });
});

describe("selectUpcomingScheduledReminders", () => {
  const nowMs = Date.parse("2026-12-27T12:00:00.000Z");

  it("filters to future managed reminders, sorts chronologically then by id, and applies limit", () => {
    const existing: ScheduledReminderDescriptor[] = [
      {
        identifier: "diana.liveActivity.today",
        title: "Live Activity",
        body: "1200 kcal",
        triggerAtIso: "2026-12-27T13:00:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}past`,
        title: "Past reminder",
        body: "Already passed",
        triggerAtIso: "2026-12-27T11:59:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}invalid`,
        title: "Invalid date",
        body: "Bad",
        triggerAtIso: "not-a-date",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}null-trigger`,
        title: "Null trigger",
        body: "None",
        triggerAtIso: null,
      },
      {
        identifier: `${REMINDER_ID_PREFIX}later`,
        title: "Later reminder",
        body: "Later",
        triggerAtIso: "2026-12-28T09:00:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}tie-b`,
        title: "   ",
        body: "Tie B",
        triggerAtIso: "2026-12-27T18:00:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}tie-a`,
        title: "Dinner nudge",
        body: "Tie A",
        triggerAtIso: "2026-12-27T18:00:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}earliest`,
        title: "Afternoon snack",
        body: "Earliest",
        triggerAtIso: "2026-12-27T15:30:00.000Z",
      },
    ];

    const result = selectUpcomingScheduledReminders(existing, nowMs, 3);
    assert.equal(result.totalCount, 4);
    assert.deepEqual(result.items, [
      {
        identifier: `${REMINDER_ID_PREFIX}earliest`,
        title: "Afternoon snack",
        triggerAtIso: "2026-12-27T15:30:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}tie-a`,
        title: "Dinner nudge",
        triggerAtIso: "2026-12-27T18:00:00.000Z",
      },
      {
        identifier: `${REMINDER_ID_PREFIX}tie-b`,
        title: "Scheduled reminder",
        triggerAtIso: "2026-12-27T18:00:00.000Z",
      },
    ]);
  });
});

describe("formatScheduledReminderTime", () => {
  it("formats Today, Tomorrow, future weekday, and returns empty string for invalid ISO", () => {
    // Use local-time Dates so assertions hold in any timezone.
    const now = new Date(2026, 11, 27, 12, 0, 0); // Sun Dec 27, 2026 12:00 local
    const todayTrigger = new Date(2026, 11, 27, 17, 30, 0).toISOString();
    const tomorrowTrigger = new Date(2026, 11, 28, 8, 5, 0).toISOString();
    const wedTrigger = new Date(2026, 11, 30, 8, 0, 0).toISOString(); // Wed Dec 30, 2026 08:00 local

    assert.equal(formatScheduledReminderTime(todayTrigger, now), "Today 17:30");
    assert.equal(formatScheduledReminderTime(tomorrowTrigger, now), "Tomorrow 08:05");
    assert.equal(formatScheduledReminderTime(wedTrigger, now), "Wed 08:00");
    assert.equal(formatScheduledReminderTime("invalid-iso", now), "");
  });

  it("handles late-night to after-midnight and spring-forward DST boundaries", () => {
    const lateNight = new Date(2026, 11, 27, 23, 55, 0);
    const afterMidnight = new Date(2026, 11, 28, 0, 10, 0).toISOString();
    assert.equal(formatScheduledReminderTime(afterMidnight, lateNight), "Tomorrow 00:10");

    // Across EU spring-forward DST (2026-03-29)
    const dstEve = new Date(2026, 2, 28, 22, 0, 0);
    const dstMorning = new Date(2026, 2, 29, 8, 0, 0).toISOString();
    assert.equal(formatScheduledReminderTime(dstMorning, dstEve), "Tomorrow 08:00");
  });
});

describe("shouldForceRescheduleForExactAlarmChange", () => {
  it("forces reschedule on first granted run (post-upgrade) and on any permission transition", () => {
    assert.equal(shouldForceRescheduleForExactAlarmChange(null, "granted"), true);
    assert.equal(shouldForceRescheduleForExactAlarmChange(null, "denied"), false);
    assert.equal(shouldForceRescheduleForExactAlarmChange("granted", "granted"), false);
    assert.equal(shouldForceRescheduleForExactAlarmChange("denied", "denied"), false);
    assert.equal(shouldForceRescheduleForExactAlarmChange("denied", "granted"), true);
    assert.equal(shouldForceRescheduleForExactAlarmChange("granted", "denied"), true);
  });
});

describe("extractReminderTap", () => {
  it("extracts valid Diana routes and includes timestamp in dedupeKey", () => {
    const first = extractReminderTap({
      identifier: `${REMINDER_ID_PREFIX}evening-closeout.2026-12-27`,
      actionIdentifier: "default",
      date: 1700000000,
      data: { dianaReminder: true, route: "/food-log" },
    });
    const second = extractReminderTap({
      identifier: `${REMINDER_ID_PREFIX}evening-closeout.2026-12-27`,
      actionIdentifier: "default",
      date: 1700003600,
      data: { dianaReminder: true, route: "/food-log" },
    });
    assert.equal(first?.route, "/food-log");
    assert.equal(second?.route, "/food-log");
    assert.notEqual(first?.dedupeKey, second?.dedupeKey);

    const weeklyReviewTap = extractReminderTap({
      identifier: `${REMINDER_ID_PREFIX}weekly-review.2026-12-28`,
      actionIdentifier: "default",
      date: 1700007200,
      data: { dianaReminder: true, kind: "weekly-review", route: "/?openWeeklyReview=1" },
    });
    assert.deepEqual(weeklyReviewTap, {
      route: "/?openWeeklyReview=1",
      dedupeKey: `${REMINDER_ID_PREFIX}weekly-review.2026-12-28:default:1700007200`,
    });
  });

  it("rejects non-Diana notifications and unknown routes", () => {
    assert.equal(extractReminderTap(null), null);
    assert.equal(
      extractReminderTap({
        identifier: "other",
        data: { dianaReminder: false, route: "/food-log" },
      }),
      null,
    );
    assert.equal(
      extractReminderTap({
        identifier: `${REMINDER_ID_PREFIX}bad`,
        data: { dianaReminder: true, route: "/settings/evil" },
      }),
      null,
    );
  });
});
