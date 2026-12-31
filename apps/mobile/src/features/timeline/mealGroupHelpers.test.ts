import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Hour } from "@diana/contracts";
import {
  SHARE_TITLE_MAX_LENGTH,
  clampShareTitle,
  groupHourEntriesByMealLabel,
  groupHourPhotosByMealGroup,
  resolveSelectionShareTitle,
  type MealLabelGroup,
} from "./mealGroupHelpers";

interface StubEntry {
  id: string;
  mealLabel?: string;
  photoId?: string;
}

interface StubPhoto {
  id: string;
  label: string;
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

describe("groupHourPhotosByMealGroup", () => {
  it("returns an empty record when hourPhotos is empty", () => {
    const groups = groupHourEntriesByMealLabel<StubEntry>([{ id: "1", mealLabel: "Breakfast", photoId: "p1" }]);
    assert.deepEqual(groupHourPhotosByMealGroup(groups, []), {});
  });

  it("collects a single matching photo for a labeled meal group", () => {
    const groups = groupHourEntriesByMealLabel<StubEntry>([
      { id: "1", mealLabel: "Fruit Plate", photoId: "p1" },
      { id: "2", mealLabel: "Fruit Plate", photoId: "p1" },
    ]);
    const photos: StubPhoto[] = [
      { id: "p1", label: "plate" },
      { id: "p2", label: "other" },
    ];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(result, {
      "label:Fruit Plate": [photos[0]!],
    });
  });

  it("collects all distinct photos (2-5) for a multi-photo meal preserving hourPhotos order", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Breakfast Plate", photoId: "p5" },
      { id: "2", mealLabel: "Breakfast Plate", photoId: "p2" },
      { id: "3", mealLabel: "Breakfast Plate", photoId: "p2" },
      { id: "4", mealLabel: "Breakfast Plate", photoId: "p4" },
      { id: "5", mealLabel: "Breakfast Plate", photoId: "p1" },
      { id: "6", mealLabel: "Breakfast Plate", photoId: "p3" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "photo-1" },
      { id: "p2", label: "photo-2" },
      { id: "p3", label: "photo-3" },
      { id: "p4", label: "photo-4" },
      { id: "p5", label: "photo-5" },
    ];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(
      result["label:Breakfast Plate"]?.map((p) => p.id),
      ["p1", "p2", "p3", "p4", "p5"],
    );
  });

  it("collects photos independently across multiple labeled groups and omits groups without photos", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Bowl", photoId: "p1" },
      { id: "2", mealLabel: "Bowl", photoId: "p3" },
      { id: "3", mealLabel: "Smoothie", photoId: "p2" },
      { id: "4", mealLabel: "No Photo Meal" },
      { id: "5", photoId: "p4" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "bowl-1" },
      { id: "p2", label: "smoothie-1" },
      { id: "p3", label: "bowl-2" },
      { id: "p4", label: "unlabeled-apple" },
    ];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(Object.keys(result), ["label:Bowl", "label:Smoothie"]);
    assert.deepEqual(
      result["label:Bowl"]?.map((p) => p.id),
      ["p1", "p3"],
    );
    assert.deepEqual(
      result["label:Smoothie"]?.map((p) => p.id),
      ["p2"],
    );
    assert.equal(result["label:No Photo Meal"], undefined);
  });

  it("ignores unlabeled groups, blank-label groups, and unknown photoIds", () => {
    const groups: MealLabelGroup<StubEntry>[] = [
      { key: "unlabeled:0", entries: [{ id: "1", photoId: "p1" }] },
      { key: "label:Blank", mealLabel: "   ", entries: [{ id: "2", photoId: "p2" }] },
      { key: "label:MissingOnly", mealLabel: "MissingOnly", entries: [{ id: "3", photoId: "does-not-exist" }] },
      {
        key: "label:Partial",
        mealLabel: "Partial",
        entries: [
          { id: "4", photoId: "does-not-exist" },
          { id: "5", photoId: "p3" },
        ],
      },
    ];
    const photos: StubPhoto[] = [
      { id: "p1", label: "unlabeled" },
      { id: "p2", label: "blank" },
      { id: "p3", label: "partial" },
    ];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(Object.keys(result), ["label:Partial"]);
    assert.deepEqual(
      result["label:Partial"]?.map((p) => p.id),
      ["p3"],
    );
  });

  it("deduplicates repeated photo IDs in hourPhotos while preserving first-seen order", () => {
    const groups = groupHourEntriesByMealLabel<StubEntry>([{ id: "1", mealLabel: "Lunch", photoId: "p1" }]);
    const photos: StubPhoto[] = [
      { id: "p1", label: "first" },
      { id: "p1", label: "duplicate" },
    ];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(result["label:Lunch"], [{ id: "p1", label: "first" }]);
  });

  it("allows two labeled groups to reference the same shared photo", () => {
    const groups = groupHourEntriesByMealLabel<StubEntry>([
      { id: "1", mealLabel: "Bowl", photoId: "p1" },
      { id: "2", mealLabel: "Side", photoId: "p1" },
    ]);
    const photos: StubPhoto[] = [{ id: "p1", label: "shared" }];

    const result = groupHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(result["label:Bowl"], [{ id: "p1", label: "shared" }]);
    assert.deepEqual(result["label:Side"], [{ id: "p1", label: "shared" }]);
  });
});

describe("resolveSelectionShareTitle", () => {
  it("returns the shared trimmed mealLabel when all selected entries share it", () => {
    const title = resolveSelectionShareTitle(
      [
        { name: "Pineapple chunks", mealLabel: "Fresh Mixed Fruit Plate", hour: 13 },
        { name: "Watermelon chunks", mealLabel: "  Fresh Mixed Fruit Plate  ", hour: 13 },
      ],
      8,
    );
    assert.equal(title, "Fresh Mixed Fruit Plate");
  });

  it("falls back to default hour title when selected entries have mixed labels or partially unlabeled", () => {
    const mixed = resolveSelectionShareTitle(
      [
        { name: "Pineapple chunks", mealLabel: "Fruit Plate", hour: 13 },
        { name: "Orange juice", mealLabel: "Drink", hour: 13 },
      ],
      8,
    );
    assert.equal(mixed, "Lunch");

    const partial = resolveSelectionShareTitle(
      [
        { name: "Pineapple chunks", mealLabel: "Fruit Plate", hour: 17 },
        { name: "Orange juice", hour: 17 },
      ],
      8,
    );
    assert.equal(partial, "Snack");
  });

  it("returns the single entry name when one unlabeled entry is selected", () => {
    const title = resolveSelectionShareTitle([{ name: "  Orange juice  ", hour: 13 }], 8);
    assert.equal(title, "Orange juice");
  });

  it("prefers mealLabel over entry name when a single labeled entry is selected", () => {
    const title = resolveSelectionShareTitle([{ name: "Pineapple chunks", mealLabel: "Afternoon Snack", hour: 17 }], 8);
    assert.equal(title, "Afternoon Snack");
  });

  it("falls back to default hour title for a single entry with blank name", () => {
    const title = resolveSelectionShareTitle([{ name: "   ", hour: 20 }], 8);
    assert.equal(title, "Dinner");
  });

  it("returns default hour title for the earliest entry when multiple unlabeled entries are selected", () => {
    const title = resolveSelectionShareTitle(
      [
        { name: "Pasta", hour: 13 as Hour },
        { name: "Skyr", hour: 8 as Hour },
      ],
      19,
    );
    assert.equal(title, "Breakfast");
  });

  it("returns default meal title for fallbackHour when selection is empty", () => {
    assert.equal(resolveSelectionShareTitle([], 8), "Breakfast");
    assert.equal(resolveSelectionShareTitle([], 13), "Lunch");
    assert.equal(resolveSelectionShareTitle([], 17), "Snack");
    assert.equal(resolveSelectionShareTitle([], 21), "Dinner");
  });

  it("truncates titles exceeding SHARE_TITLE_MAX_LENGTH (120 chars)", () => {
    const longName = "A".repeat(150);
    const resolved = resolveSelectionShareTitle([{ name: longName, hour: 12 }], 12);
    assert.equal(resolved.length, SHARE_TITLE_MAX_LENGTH);
    assert.equal(clampShareTitle(`  ${"B".repeat(130)}  `).length, SHARE_TITLE_MAX_LENGTH);
  });
});
