import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  firstOfMonthDateKey,
  formatSettingsStreakStartValue,
  formatStreakStartDate,
  formatStreakStartSubtitle,
  parseAlcoholStartDateInput,
} from "./alcoholStreakStartHelpers";

describe("parseAlcoholStartDateInput", () => {
  const today = "2026-12-28";

  it("accepts valid dates on or before today and trims whitespace", () => {
    assert.deepEqual(parseAlcoholStartDateInput("2026-12-01", today), { ok: true, date: "2026-12-01" });
    assert.deepEqual(parseAlcoholStartDateInput("  2026-12-28  ", today), { ok: true, date: "2026-12-28" });
    assert.deepEqual(parseAlcoholStartDateInput("2024-02-29", today), { ok: true, date: "2024-02-29" });
  });

  it("rejects empty or malformed strings", () => {
    assert.equal(parseAlcoholStartDateInput("", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("   ", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("2026/12/01", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("2026-1-5", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("not-a-date", today).ok, false);
  });

  it("rejects non-existent calendar dates", () => {
    const feb31 = parseAlcoholStartDateInput("2026-02-31", today);
    assert.equal(feb31.ok, false);
    if (!feb31.ok) assert.match(feb31.error, /valid calendar date/i);

    assert.equal(parseAlcoholStartDateInput("2026-02-29", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("2026-04-31", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("2026-13-01", today).ok, false);
    assert.equal(parseAlcoholStartDateInput("2026-00-10", today).ok, false);
  });

  it("rejects future dates", () => {
    const tomorrow = parseAlcoholStartDateInput("2026-12-29", today);
    assert.equal(tomorrow.ok, false);
    if (!tomorrow.ok) assert.match(tomorrow.error, /future/i);
  });
});

describe("firstOfMonthDateKey", () => {
  it("returns the first day of the month for todayKey", () => {
    assert.equal(firstOfMonthDateKey("2026-12-28"), "2026-12-01");
    assert.equal(firstOfMonthDateKey("2026-01-01"), "2026-01-01");
  });
});

describe("formatStreakStartSubtitle & formatSettingsStreakStartValue", () => {
  it("formats same-year dates without year and cross-year dates with year", () => {
    assert.equal(formatStreakStartDate("2026-12-10", "2026-12-28"), "10 Dec");
    assert.equal(formatStreakStartDate("2025-12-10", "2026-12-28"), "10 Dec 2025");
    assert.equal(formatStreakStartDate("2026-12-10"), "10 Dec 2026");
  });

  it("formats dashboard tile subtitle for null, same-year, and prior-year start dates", () => {
    assert.equal(formatStreakStartSubtitle(null, "2026-12-28"), "Longest streak · tap for calendar");
    assert.equal(formatStreakStartSubtitle("2026-12-10", "2026-12-28"), "Longest streak · since 10 Dec");
    assert.equal(formatStreakStartSubtitle("2025-12-10", "2026-12-28"), "Longest streak · since 10 Dec 2025");
  });

  it("formats settings value for custom, future custom fallback, auto with first drink, and auto without drinks", () => {
    assert.equal(formatSettingsStreakStartValue("2026-12-01", "2026-12-10", "2026-12-28"), "1 Dec 2026");
    assert.equal(formatSettingsStreakStartValue("2026-12-29", "2026-12-10", "2026-12-28"), "Auto (since 10 Dec)");
    assert.equal(formatSettingsStreakStartValue("2026-12-29", null, "2026-12-28"), "Auto (first drink)");
    assert.equal(formatSettingsStreakStartValue(null, "2026-12-10", "2026-12-28"), "Auto (since 10 Dec)");
    assert.equal(formatSettingsStreakStartValue(null, "2025-12-10", "2026-12-28"), "Auto (since 10 Dec 2025)");
    assert.equal(formatSettingsStreakStartValue(null, null, "2026-12-28"), "Auto (first drink)");
  });
});
