import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { areAllDayEntriesSelected, getSelectedDayIds, toggleSelectAllDayEntries } from "./selectionHelpers";

describe("timeline selection helpers", () => {
  it("selects all day entries when none are selected", () => {
    const next = toggleSelectAllDayEntries(["a", "b", "c"], new Set());
    assert.deepEqual(Array.from(next), ["a", "b", "c"]);
    assert.equal(areAllDayEntriesSelected(["a", "b", "c"], next), true);
  });

  it("selects all day entries when only a subset is selected", () => {
    const next = toggleSelectAllDayEntries(["a", "b", "c"], new Set(["b"]));
    assert.deepEqual(Array.from(next), ["a", "b", "c"]);
  });

  it("clears selection when all day entries are already selected", () => {
    const next = toggleSelectAllDayEntries(["a", "b", "c"], new Set(["a", "b", "c"]));
    assert.equal(next.size, 0);
    assert.equal(areAllDayEntriesSelected(["a", "b", "c"], next), false);
  });

  it("treats empty day as not all selected and returns empty set on toggle", () => {
    assert.equal(areAllDayEntriesSelected([], new Set()), false);
    const next = toggleSelectAllDayEntries([], new Set(["stale"]));
    assert.equal(next.size, 0);
  });

  it("filters out stale selected ids not present on the current day", () => {
    const selected = new Set(["a", "stale-1", "c"]);
    assert.deepEqual(getSelectedDayIds(["a", "b", "c"], selected), ["a", "c"]);
    assert.equal(areAllDayEntriesSelected(["a", "c"], selected), true);
  });

  it("drops stale ids when toggling from partial or full day selection", () => {
    const fromPartial = toggleSelectAllDayEntries(["a", "b", "c"], new Set(["a", "stale-1"]));
    assert.deepEqual(Array.from(fromPartial), ["a", "b", "c"]);

    const fromFull = toggleSelectAllDayEntries(["a", "b"], new Set(["a", "b", "stale-1"]));
    assert.equal(fromFull.size, 0);
  });
});
