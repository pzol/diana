import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatRelativeTime, formatSignedKg, formatSignedPct, formatWeekdayShortDate } from "./formatters";

describe("formatWeekdayShortDate", () => {
  it("formats a DateKey as short weekday, day, and short month without comma", () => {
    assert.equal(formatWeekdayShortDate("2026-12-30"), "Wed 30 Dec");
    assert.equal(formatWeekdayShortDate("2026-12-28"), "Mon 28 Dec");
  });
});

describe("formatSignedKg", () => {
  it("handles null, zero, near-zero, negative, and positive values", () => {
    assert.equal(formatSignedKg(null), "—");
    assert.equal(formatSignedKg(0), "0.0 kg");
    assert.equal(formatSignedKg(-0.04), "0.0 kg");
    assert.equal(formatSignedKg(0.04), "0.0 kg");
    assert.equal(formatSignedKg(-0.5), "-0.5 kg");
    assert.equal(formatSignedKg(0.5), "+0.5 kg");
    assert.equal(formatSignedKg(-0.004, 2), "0.00 kg");
    assert.equal(formatSignedKg(0.25, 2), "+0.25 kg");
  });
});

describe("formatSignedPct", () => {
  it("handles null, zero, near-zero, negative, and positive values", () => {
    assert.equal(formatSignedPct(null), "—");
    assert.equal(formatSignedPct(0), "0.0%");
    assert.equal(formatSignedPct(-0.04), "0.0%");
    assert.equal(formatSignedPct(0.04), "0.0%");
    assert.equal(formatSignedPct(-0.5), "-0.5%");
    assert.equal(formatSignedPct(0.5), "+0.5%");
  });
});

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-12-27T09:15:00.000Z");

  it("returns null for missing or invalid timestamps", () => {
    assert.equal(formatRelativeTime(undefined, now), null);
    assert.equal(formatRelativeTime("", now), null);
    assert.equal(formatRelativeTime("not-a-date", now), null);
  });

  it("returns 'just now' for sub-minute diffs and future timestamps", () => {
    assert.equal(formatRelativeTime("2026-12-27T09:15:00.000Z", now), "just now");
    assert.equal(formatRelativeTime("2026-12-27T09:14:01.000Z", now), "just now");
    assert.equal(formatRelativeTime("2026-12-27T09:20:00.000Z", now), "just now");
  });

  it("formats minutes, hours, days, weeks, months, and years", () => {
    assert.equal(formatRelativeTime("2026-12-27T09:14:00.000Z", now), "1m ago");
    assert.equal(formatRelativeTime("2026-12-27T08:16:00.000Z", now), "59m ago");
    assert.equal(formatRelativeTime("2026-12-27T08:15:00.000Z", now), "1h ago");
    assert.equal(formatRelativeTime("2026-12-26T10:15:00.000Z", now), "23h ago");
    assert.equal(formatRelativeTime("2026-12-26T09:15:00.000Z", now), "1d ago");
    assert.equal(formatRelativeTime("2026-12-21T09:15:00.000Z", now), "6d ago");
    assert.equal(formatRelativeTime("2026-12-20T09:15:00.000Z", now), "1w ago");
    assert.equal(formatRelativeTime("2026-11-27T09:15:00.000Z", now), "1mo ago");
    assert.equal(formatRelativeTime("2025-12-27T09:15:00.000Z", now), "1y ago");
  });
});
