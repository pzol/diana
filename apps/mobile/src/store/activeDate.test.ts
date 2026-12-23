import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveActivationDates } from "./activeDate";

describe("resolveActivationDates", () => {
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

  it("updates both dates when activated on a new day while viewing an older day", () => {
    const prev = {
      todayDate: "2026-12-22",
      selectedDate: "2026-12-19",
    };

    const next = resolveActivationDates(prev, new Date(2026, 11, 23, 8, 0));

    assert.equal(next.todayDate, "2026-12-23");
    assert.equal(next.selectedDate, "2026-12-23");
  });

  it("returns the same reference when both todayDate and selectedDate are already today", () => {
    const prev = {
      todayDate: "2026-12-23",
      selectedDate: "2026-12-23",
    };

    const next = resolveActivationDates(prev, new Date(2026, 11, 23, 16, 52));

    assert.equal(next, prev);
  });
});
