import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildHourActionItems } from "./hourActionsHelpers";

describe("buildHourActionItems", () => {
  it("builds default actions for an unsaved meal without insights and uses singular item grammar", () => {
    const items = buildHourActionItems({
      hour: 8,
      itemCount: 1,
      isSavedMeal: false,
      hasInsights: false,
    });

    assert.deepEqual(items, [
      {
        id: "share",
        icon: "share",
        title: "Share meal",
        subtitle: "Share 08:00 meal",
        tone: "default",
      },
      {
        id: "save-meal",
        icon: "bookmark",
        title: "Save as meal",
        subtitle: "Save 08:00 to My Meals",
        tone: "default",
      },
      {
        id: "copy-move",
        icon: "copy",
        title: "Copy or move meal",
        subtitle: "Copy or move 1 item",
        tone: "default",
      },
      {
        id: "change-location",
        icon: "location",
        title: "Add location",
        subtitle: "Tag all items in 08:00",
        tone: "default",
      },
      {
        id: "delete",
        icon: "trash",
        title: "Delete meal",
        subtitle: "Remove 1 item from 08:00",
        tone: "danger",
      },
    ]);
  });

  it("uses bookmarkCheck, Edit saved meal, and plural item grammar for a saved meal", () => {
    const items = buildHourActionItems({
      hour: 13,
      itemCount: 3,
      isSavedMeal: true,
      hasInsights: false,
    });

    assert.deepEqual(items[1], {
      id: "save-meal",
      icon: "bookmarkCheck",
      title: "Edit saved meal",
      subtitle: "Update this saved meal in My Meals",
      tone: "default",
    });
    assert.deepEqual(items[2], {
      id: "copy-move",
      icon: "copy",
      title: "Copy or move meal",
      subtitle: "Copy or move 3 items",
      tone: "default",
    });
    assert.deepEqual(items[3], {
      id: "change-location",
      icon: "location",
      title: "Add location",
      subtitle: "Tag all items in 13:00",
      tone: "default",
    });
    assert.deepEqual(items[4], {
      id: "delete",
      icon: "trash",
      title: "Delete meal",
      subtitle: "Remove all 3 items from 13:00",
      tone: "danger",
    });
  });

  it("includes insights with default initialTab 'primary' when hasInsights is true", () => {
    const items = buildHourActionItems({
      hour: 18,
      itemCount: 2,
      isSavedMeal: false,
      hasInsights: true,
    });

    assert.deepEqual(
      items.map((item) => item.id),
      ["share", "save-meal", "copy-move", "insights", "change-location", "delete"],
    );
    assert.deepEqual(items[3], {
      id: "insights",
      icon: "sparkle",
      title: "Meal insights",
      subtitle: "Nutri-Score, glycemic load & health",
      tone: "default",
      initialTab: "primary",
    });
  });

  it("respects explicit insightsTab 'health' and keeps delete last with danger tone", () => {
    const items = buildHourActionItems({
      hour: 7,
      itemCount: 4,
      isSavedMeal: true,
      hasInsights: true,
      insightsTab: "health",
    });

    assert.deepEqual(
      items.map((item) => item.id),
      ["share", "save-meal", "copy-move", "insights", "change-location", "delete"],
    );
    assert.deepEqual(items[3], {
      id: "insights",
      icon: "sparkle",
      title: "Meal insights",
      subtitle: "Nutri-Score, glycemic load & health",
      tone: "default",
      initialTab: "health",
    });
    const last = items[items.length - 1];
    assert.equal(last?.id, "delete");
    assert.equal(last?.tone, "danger");
  });

  it("includes Change location and Remove location right above Delete meal when items have a shared or mixed place", () => {
    const shared = buildHourActionItems({
      hour: 15,
      itemCount: 2,
      isSavedMeal: false,
      hasInsights: false,
      hasAnyLocation: true,
      sharedLocationName: "Costa Coffee",
    });

    assert.deepEqual(
      shared.map((item) => item.id),
      ["share", "save-meal", "copy-move", "change-location", "remove-location", "delete"],
    );
    assert.deepEqual(shared[3], {
      id: "change-location",
      icon: "location",
      title: "Change location",
      subtitle: "Costa Coffee · 2 items",
      tone: "default",
    });
    assert.deepEqual(shared[4], {
      id: "remove-location",
      icon: "locationOff",
      title: "Remove location",
      subtitle: "Clear place from 15:00",
      tone: "danger",
    });

    const mixed = buildHourActionItems({
      hour: 15,
      itemCount: 3,
      isSavedMeal: false,
      hasInsights: false,
      hasAnyLocation: true,
      sharedLocationName: null,
    });
    assert.deepEqual(mixed[3], {
      id: "change-location",
      icon: "location",
      title: "Change location",
      subtitle: "Mixed places · 3 items",
      tone: "default",
    });
    assert.equal(mixed[4]?.id, "remove-location");
  });
});
