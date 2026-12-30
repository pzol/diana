import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupHourEntriesByMealLabel } from "./mealGroupHelpers";

interface StubEntry {
  id: string;
  mealLabel?: string;
}

describe("groupHourEntriesByMealLabel", () => {
  it("returns an empty array for empty input", () => {
    assert.deepEqual(groupHourEntriesByMealLabel([]), []);
  });

  it("groups all entries sharing the same mealLabel into one group", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Feta and Hummus Bowl with Grilled Chicken" },
      { id: "2", mealLabel: "Feta and Hummus Bowl with Grilled Chicken" },
      { id: "3", mealLabel: "  Feta and Hummus Bowl with Grilled Chicken  " },
    ];

    const groups = groupHourEntriesByMealLabel(items);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.mealLabel, "Feta and Hummus Bowl with Grilled Chicken");
    assert.deepEqual(
      groups[0]?.entries.map((e) => e.id),
      ["1", "2", "3"],
    );
  });

  it("keeps distinct meal labels as separate groups in first-seen order", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Bowl" },
      { id: "2", mealLabel: "Bowl" },
      { id: "3", mealLabel: "Smoothie" },
      { id: "4", mealLabel: "Smoothie" },
    ];

    const groups = groupHourEntriesByMealLabel(items);
    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.mealLabel, "Bowl");
    assert.deepEqual(
      groups[0]?.entries.map((e) => e.id),
      ["1", "2"],
    );
    assert.equal(groups[1]?.mealLabel, "Smoothie");
    assert.deepEqual(
      groups[1]?.entries.map((e) => e.id),
      ["3", "4"],
    );
  });

  it("merges non-adjacent entries with the same mealLabel so the label is never repeated", () => {
    const items: StubEntry[] = [{ id: "1", mealLabel: "Bowl" }, { id: "2" }, { id: "3", mealLabel: "Bowl" }];

    const groups = groupHourEntriesByMealLabel(items);
    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.mealLabel, "Bowl");
    assert.deepEqual(
      groups[0]?.entries.map((e) => e.id),
      ["1", "3"],
    );
    assert.equal(groups[1]?.mealLabel, undefined);
    assert.deepEqual(
      groups[1]?.entries.map((e) => e.id),
      ["2"],
    );
  });

  it("treats blank or whitespace-only mealLabel as unlabeled and preserves unlabeled runs", () => {
    const items: StubEntry[] = [
      { id: "1" },
      { id: "2", mealLabel: "   " },
      { id: "3", mealLabel: "Lunch" },
      { id: "4" },
    ];

    const groups = groupHourEntriesByMealLabel(items);
    assert.equal(groups.length, 3);
    assert.equal(groups[0]?.mealLabel, undefined);
    assert.deepEqual(
      groups[0]?.entries.map((e) => e.id),
      ["1", "2"],
    );
    assert.equal(groups[1]?.mealLabel, "Lunch");
    assert.deepEqual(
      groups[1]?.entries.map((e) => e.id),
      ["3"],
    );
    assert.equal(groups[2]?.mealLabel, undefined);
    assert.deepEqual(
      groups[2]?.entries.map((e) => e.id),
      ["4"],
    );
  });
});
