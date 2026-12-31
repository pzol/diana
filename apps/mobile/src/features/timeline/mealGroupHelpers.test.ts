import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupHourEntriesByMealLabel, partitionHourPhotosByMealGroup, type MealLabelGroup } from "./mealGroupHelpers";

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

describe("partitionHourPhotosByMealGroup", () => {
  it("returns empty results when there are no photos", () => {
    const groups = groupHourEntriesByMealLabel<StubEntry>([{ id: "1", mealLabel: "Breakfast", photoId: "p1" }]);
    assert.deepEqual(partitionHourPhotosByMealGroup(groups, []), {
      headerPhotoByGroupKey: {},
      ungroupedPhotos: [],
    });
  });

  it("attaches only the first photo to a labeled meal group header and leaves photos 2-5 in ungroupedPhotos", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Breakfast Plate", photoId: "p1" },
      { id: "2", mealLabel: "Breakfast Plate", photoId: "p1" },
      { id: "3", mealLabel: "Breakfast Plate", photoId: "p2" },
      { id: "4", mealLabel: "Breakfast Plate", photoId: "p3" },
      { id: "5", mealLabel: "Breakfast Plate", photoId: "p4" },
      { id: "6", mealLabel: "Breakfast Plate", photoId: "p5" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "photo-1" },
      { id: "p2", label: "photo-2" },
      { id: "p3", label: "photo-3" },
      { id: "p4", label: "photo-4" },
      { id: "p5", label: "photo-5" },
    ];

    const result = partitionHourPhotosByMealGroup(groups, photos);
    assert.deepEqual(result.headerPhotoByGroupKey["label:Breakfast Plate"], photos[0]);
    assert.deepEqual(
      result.ungroupedPhotos.map((p) => p.id),
      ["p2", "p3", "p4", "p5"],
    );
  });

  it("picks the first photo in hourPhotos order regardless of entry photoId order", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Lunch", photoId: "p2" },
      { id: "2", mealLabel: "Lunch", photoId: "p1" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "first" },
      { id: "p2", label: "second" },
    ];

    const result = partitionHourPhotosByMealGroup(groups, photos);
    assert.equal(result.headerPhotoByGroupKey["label:Lunch"]?.id, "p1");
    assert.deepEqual(
      result.ungroupedPhotos.map((p) => p.id),
      ["p2"],
    );
  });

  it("keeps unlabeled-group photos and unreferenced photos in ungroupedPhotos", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "AI Dinner", photoId: "p1" },
      { id: "2", photoId: "p2" },
      { id: "3", mealLabel: "   ", photoId: "p3" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "dinner" },
      { id: "p2", label: "snack" },
      { id: "p3", label: "blank-label" },
      { id: "p4", label: "orphan" },
    ];

    const result = partitionHourPhotosByMealGroup(groups, photos);
    assert.equal(result.headerPhotoByGroupKey["label:AI Dinner"]?.id, "p1");
    assert.deepEqual(
      result.ungroupedPhotos.map((p) => p.id),
      ["p2", "p3", "p4"],
    );
  });

  it("partitions multiple labeled meal groups independently without duplicating into ungroupedPhotos", () => {
    const items: StubEntry[] = [
      { id: "1", mealLabel: "Bowl", photoId: "p1" },
      { id: "2", mealLabel: "Smoothie", photoId: "p2" },
      { id: "3", mealLabel: "No Photo Meal" },
      { id: "4", photoId: "p3" },
    ];
    const groups = groupHourEntriesByMealLabel(items);
    const photos: StubPhoto[] = [
      { id: "p1", label: "bowl" },
      { id: "p2", label: "smoothie" },
      { id: "p3", label: "apple" },
    ];

    const result = partitionHourPhotosByMealGroup(groups, photos);
    assert.equal(result.headerPhotoByGroupKey["label:Bowl"]?.id, "p1");
    assert.equal(result.headerPhotoByGroupKey["label:Smoothie"]?.id, "p2");
    assert.equal(result.headerPhotoByGroupKey["label:No Photo Meal"], undefined);
    assert.deepEqual(
      result.ungroupedPhotos.map((p) => p.id),
      ["p3"],
    );
  });

  it("handles a photo referenced by two labeled groups and ignores unknown photoIds", () => {
    const groups: MealLabelGroup<StubEntry>[] = [
      {
        key: "label:A",
        mealLabel: "A",
        entries: [
          { id: "1", photoId: "p1" },
          { id: "2", photoId: "missing" },
        ],
      },
      { key: "label:B", mealLabel: "B", entries: [{ id: "3", photoId: "p1" }] },
      { key: "label:Blank", mealLabel: "   ", entries: [{ id: "4", photoId: "p2" }] },
    ];
    const photos: StubPhoto[] = [
      { id: "p1", label: "shared" },
      { id: "p2", label: "blank" },
    ];

    const result = partitionHourPhotosByMealGroup(groups, photos);
    assert.equal(result.headerPhotoByGroupKey["label:A"]?.id, "p1");
    assert.equal(result.headerPhotoByGroupKey["label:B"]?.id, "p1");
    assert.equal(result.headerPhotoByGroupKey["label:Blank"], undefined);
    assert.deepEqual(
      result.ungroupedPhotos.map((p) => p.id),
      ["p2"],
    );
  });
});
