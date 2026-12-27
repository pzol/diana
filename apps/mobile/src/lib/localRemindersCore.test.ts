import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REMINDER_ID_PREFIX, type PlannedReminder } from "@diana/contracts";
import {
  diffScheduledReminders,
  extractReminderTap,
  mapPermissionStatus,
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
