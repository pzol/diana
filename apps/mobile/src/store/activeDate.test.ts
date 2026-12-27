import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { clearDeepLinkDateSelection, markDeepLinkDateSelection, resolveActivationDates } from "./activeDate";

describe("resolveActivationDates", () => {
  afterEach(() => {
    clearDeepLinkDateSelection();
  });

  it("updates both todayDate and selectedDate when the calendar day changes", () => {
    const prev = {
      loading: false,
      todayDate: "2026-12-22",
      selectedDate: "2026-12-22",
      marker: "keep",
    };

    const next = resolveActivationDates(prev, new Date(2026, 11, 23, 9, 15));

    assert.equal(next.todayDate, "2026-12-23");
    assert.equal(next.selectedDate, "2026-12-23");
    assert.equal(next.loading, false);
    assert.equal(next.marker, "keep");
    assert.notEqual(next, prev);
  });

  it("resets selectedDate to today when activated on the same day while viewing another day", () => {
    const prev = {
      todayDate: "2026-12-23",
      selectedDate: "2026-12-20",
    };

    const next = resolveActivationDates(prev, new Date(2026, 11, 23, 16, 52));

    assert.equal(next.todayDate, "2026-12-23");
    assert.equal(next.selectedDate, "2026-12-23");
    assert.notEqual(next, prev);
  });

  it("returns the same reference when both todayDate and selectedDate are already today", () => {
    const prev = {
      todayDate: "2026-12-23",
      selectedDate: "2026-12-23",
    };

    const next = resolveActivationDates(prev, new Date(2026, 11, 23, 16, 52));

    assert.equal(next, prev);
  });

  it("preserves a fresh deep-link date across activation once, then resets on subsequent activation", () => {
    const now = new Date(2026, 11, 27, 10, 0, 0);
    markDeepLinkDateSelection("2026-12-25", now.getTime());

    const prev = {
      todayDate: "2026-12-26",
      selectedDate: "2026-12-25",
    };

    const first = resolveActivationDates(prev, new Date(now.getTime() + 500));
    assert.equal(first.todayDate, "2026-12-27");
    assert.equal(first.selectedDate, "2026-12-25");

    // Guard was consumed; a subsequent activation resets selectedDate back to today.
    const second = resolveActivationDates(first, new Date(now.getTime() + 1000));
    assert.equal(second.todayDate, "2026-12-27");
    assert.equal(second.selectedDate, "2026-12-27");
  });

  it("ignores an expired deep-link date guard and resets to today", () => {
    const now = new Date(2026, 11, 27, 10, 0, 0);
    markDeepLinkDateSelection("2026-12-25", now.getTime());

    const prev = {
      todayDate: "2026-12-27",
      selectedDate: "2026-12-25",
    };

    const next = resolveActivationDates(prev, new Date(now.getTime() + 5000));
    assert.equal(next.todayDate, "2026-12-27");
    assert.equal(next.selectedDate, "2026-12-27");
  });
});
