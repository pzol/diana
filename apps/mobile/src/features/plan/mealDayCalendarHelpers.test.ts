import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DateKey } from "@diana/contracts";
import {
  formatMealCalendarCtaLabel,
  formatMealCalendarDayHint,
  formatMealCalendarDayLabel,
  formatMealCalendarMonthTitle,
  getCalendarDayStatus,
  shiftCalendarMonth,
} from "./mealDayCalendarHelpers";

describe("formatMealCalendarDayLabel and formatMealCalendarCtaLabel", () => {
  const todayKey: DateKey = "2026-12-30";

  it("formats today with Today prefix", () => {
    assert.equal(formatMealCalendarDayLabel("2026-12-30", todayKey), "Today · Wed 30 Dec");
    assert.equal(formatMealCalendarCtaLabel("2026-12-30", todayKey), "Add to Today · Wed 30 Dec");
  });

  it("formats tomorrow with Tomorrow prefix", () => {
    assert.equal(formatMealCalendarDayLabel("2026-12-31", todayKey), "Tomorrow · Thu 31 Dec");
    assert.equal(formatMealCalendarCtaLabel("2026-12-31", todayKey), "Add to Tomorrow · Thu 31 Dec");
  });

  it("handles tomorrow across a year boundary without appending the year", () => {
    assert.equal(formatMealCalendarDayLabel("2027-01-01", "2026-12-31"), "Tomorrow · Fri 1 Jan");
  });

  it("formats same-year dates without year and different-year dates with year", () => {
    assert.equal(formatMealCalendarDayLabel("2026-12-29", todayKey), "Tue 29 Dec");
    assert.equal(formatMealCalendarDayLabel("2027-01-01", todayKey), "Fri 1 Jan 2027");
    assert.equal(formatMealCalendarCtaLabel("2027-01-01", todayKey), "Add to Fri 1 Jan 2027");
    assert.equal(formatMealCalendarDayLabel("2025-12-30", todayKey), "Tue 30 Dec 2025");
  });
});

describe("shiftCalendarMonth and formatMealCalendarMonthTitle", () => {
  it("shifts within the same year", () => {
    assert.deepEqual(shiftCalendarMonth(2026, 5, 1), { year: 2026, monthIndex: 6 });
    assert.deepEqual(shiftCalendarMonth(2026, 5, -1), { year: 2026, monthIndex: 4 });
  });

  it("rolls over forward across year boundary", () => {
    assert.deepEqual(shiftCalendarMonth(2026, 11, 1), { year: 2027, monthIndex: 0 });
    assert.deepEqual(shiftCalendarMonth(2026, 10, 3), { year: 2027, monthIndex: 1 });
  });

  it("rolls over backward across year boundary", () => {
    assert.deepEqual(shiftCalendarMonth(2027, 0, -1), { year: 2026, monthIndex: 11 });
    assert.deepEqual(shiftCalendarMonth(2026, 1, -14), { year: 2024, monthIndex: 11 });
  });

  it("formats full month name and year", () => {
    assert.equal(formatMealCalendarMonthTitle(2026, 11), "December 2026");
    assert.equal(formatMealCalendarMonthTitle(2027, 0), "January 2027");
  });
});

describe("getCalendarDayStatus and formatMealCalendarDayHint", () => {
  const eatenByDate: Record<DateKey, number> = {
    "2026-12-27": 0,
    "2026-12-28": 1480,
    "2026-12-29": 1200,
  };
  const plannedByDate: Record<DateKey, number> = {
    "2026-12-29": 420,
    "2026-12-30": 640,
    "2026-12-31": 0,
  };

  it("returns logged status and combined hint when both eaten and planned entries exist", () => {
    assert.equal(getCalendarDayStatus("2026-12-29", eatenByDate, plannedByDate), "logged");
    assert.equal(formatMealCalendarDayHint("2026-12-29", eatenByDate, plannedByDate), "1 200 logged · 420 planned");
  });

  it("returns logged status and logged-only hint for positive and 0-kcal eaten entries", () => {
    assert.equal(getCalendarDayStatus("2026-12-28", eatenByDate, plannedByDate), "logged");
    assert.equal(formatMealCalendarDayHint("2026-12-28", eatenByDate, plannedByDate), "1 480 kcal logged");
    assert.equal(getCalendarDayStatus("2026-12-27", eatenByDate, plannedByDate), "logged");
    assert.equal(formatMealCalendarDayHint("2026-12-27", eatenByDate, plannedByDate), "0 kcal logged");
  });

  it("returns planned status and planned-only hint for positive and 0-kcal planned entries", () => {
    assert.equal(getCalendarDayStatus("2026-12-30", eatenByDate, plannedByDate), "planned");
    assert.equal(formatMealCalendarDayHint("2026-12-30", eatenByDate, plannedByDate), "640 kcal planned");
    assert.equal(getCalendarDayStatus("2026-12-31", eatenByDate, plannedByDate), "planned");
    assert.equal(formatMealCalendarDayHint("2026-12-31", eatenByDate, plannedByDate), "0 kcal planned");
  });

  it("returns none status and empty hint when no entries exist for the day", () => {
    assert.equal(getCalendarDayStatus("2027-01-01", eatenByDate, plannedByDate), "none");
    assert.equal(formatMealCalendarDayHint("2027-01-01", eatenByDate, plannedByDate), "No entries yet");
  });
});
