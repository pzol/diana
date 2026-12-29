import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiRecognizedFoodItem } from "@diana/contracts";
import {
  aiItemsToStagedMealItems,
  buildEditableAiItems,
  computeDownscaleResize,
  computeEditableItemMacros,
  formatCreditsRemainingCaption,
  pickBoundedPictureSize,
  resolveAiSheetView,
  resolvePhotoDimensions,
  shouldDeleteSourcePhotoUri,
  summarizeSelectedAiItems,
  updateEditableItemGrams,
  updateEditableItemMacro,
} from "./aiFoodHelpers";

const SAMPLE_ITEMS: AiRecognizedFoodItem[] = [
  {
    name: "Grilled chicken breast",
    estimatedGrams: 180,
    per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
    confidence: "high",
    notes: "Lightly seasoned",
  },
  {
    name: "Cooked jasmine rice",
    estimatedGrams: 150,
    per100g: { kcal: 130, protein: 2.7, fat: 0.3, carbs: 28 },
    confidence: "medium",
  },
];

describe("aiFoodHelpers", () => {
  describe("resolveAiSheetView", () => {
    it("shows review even when creditsRemaining is 0 (last credit used)", () => {
      assert.equal(resolveAiSheetView("review", true, 0), "review");
      assert.equal(resolveAiSheetView("analyzing", true, 0), "analyzing");
    });

    it("gates camera, preview, and retry on 0 credits, and requires sign-in first", () => {
      assert.equal(resolveAiSheetView("camera", true, 0), "out_of_credits");
      assert.equal(resolveAiSheetView("preview", true, 0), "out_of_credits");
      assert.equal(resolveAiSheetView("retry", true, 0), "out_of_credits");
      assert.equal(resolveAiSheetView("camera", true, 5), "camera");
      assert.equal(resolveAiSheetView("preview", true, 5), "preview");
      assert.equal(resolveAiSheetView("preview", true, null), "preview");
      assert.equal(resolveAiSheetView("retry", true, 5), "retry");
      assert.equal(resolveAiSheetView("review", false, 10), "auth_gate");
      assert.equal(resolveAiSheetView("preview", false, 5), "auth_gate");
      assert.equal(resolveAiSheetView("preview", false, 0), "auth_gate");
      assert.equal(resolveAiSheetView("camera", false, 0), "auth_gate");
    });

    it("leaves out_of_credits automatically when a refreshed balance is positive", () => {
      assert.equal(resolveAiSheetView("out_of_credits", true, 0), "out_of_credits");
      assert.equal(resolveAiSheetView("out_of_credits", true, null), "out_of_credits");
      assert.equal(resolveAiSheetView("out_of_credits", true, 50), "camera");
    });
  });

  describe("formatCreditsRemainingCaption", () => {
    it("formats loading and offline fallback states when balance is null", () => {
      assert.deepEqual(formatCreditsRemainingCaption(null, { loading: true }), {
        text: "Checking credits…",
        tone: "muted",
        showRequestLink: false,
      });
      assert.deepEqual(formatCreditsRemainingCaption(null), {
        text: "Credits unavailable offline",
        tone: "muted",
        showRequestLink: false,
      });
    });

    it("formats 0 and low credit balances with warning tone and request link", () => {
      assert.deepEqual(formatCreditsRemainingCaption(0), {
        text: "0 credits remaining",
        tone: "warning",
        showRequestLink: true,
      });
      assert.deepEqual(formatCreditsRemainingCaption(1), {
        text: "1 credit remaining",
        tone: "warning",
        showRequestLink: true,
      });
      assert.deepEqual(formatCreditsRemainingCaption(5), {
        text: "5 credits remaining",
        tone: "warning",
        showRequestLink: true,
      });
    });

    it("formats balances above threshold with muted tone and no request link", () => {
      assert.deepEqual(formatCreditsRemainingCaption(6), {
        text: "6 credits remaining",
        tone: "muted",
        showRequestLink: false,
      });
      assert.deepEqual(formatCreditsRemainingCaption(100), {
        text: "100 credits remaining",
        tone: "muted",
        showRequestLink: false,
      });
    });
  });

  describe("pickBoundedPictureSize", () => {
    it("prefers the smallest size whose longest edge is in [800, 1400]", () => {
      assert.equal(pickBoundedPictureSize(["4032x3024", "1920x1080", "1280x720", "1024x768", "640x480"]), "1024x768");
      assert.equal(pickBoundedPictureSize(["1280x960", "800x600", "1400x1050"]), "800x600");
    });

    it("falls back to smallest >= 1024 when none are in [800, 1400]", () => {
      assert.equal(pickBoundedPictureSize(["4032x3024", "1920x1080", "640x480"]), "1920x1080");
    });

    it("falls back to largest <= 1600 when all sizes are below 800", () => {
      assert.equal(pickBoundedPictureSize(["320x240", "640x480", "720x540"]), "720x540");
    });

    it("returns undefined for empty or malformed inputs", () => {
      assert.equal(pickBoundedPictureSize([]), undefined);
      assert.equal(pickBoundedPictureSize(["invalid", "0x0", "1024"]), undefined);
    });
  });

  describe("shouldDeleteSourcePhotoUri", () => {
    const cacheDir = "file:///var/mobile/Containers/Data/Application/123/Library/Caches";

    it("always deletes temporary camera captures", () => {
      assert.equal(shouldDeleteSourcePhotoUri("camera"), true);
      assert.equal(shouldDeleteSourcePhotoUri("camera", "file:///tmp/photo.jpg", cacheDir), true);
    });

    it("deletes gallery copies strictly inside the app cache directory", () => {
      assert.equal(shouldDeleteSourcePhotoUri("gallery", `${cacheDir}/ImagePicker/picked-1.jpg`, cacheDir), true);
      assert.equal(shouldDeleteSourcePhotoUri("gallery", `${cacheDir}/ImagePicker/picked-1.jpg`, `${cacheDir}/`), true);
    });

    it("never deletes gallery assets outside the app cache or with missing/unsafe URIs", () => {
      assert.equal(shouldDeleteSourcePhotoUri("gallery"), false);
      assert.equal(shouldDeleteSourcePhotoUri("gallery", "content://media/external/images/media/42", cacheDir), false);
      assert.equal(shouldDeleteSourcePhotoUri("gallery", "ph://CC95F08C-88C3-4012-9D6D-64A413D254B3", cacheDir), false);
      assert.equal(shouldDeleteSourcePhotoUri("gallery", `${cacheDir}/../Documents/keep.jpg`, cacheDir), false);
      assert.equal(shouldDeleteSourcePhotoUri("gallery", `${cacheDir}/ImagePicker/picked-1.jpg`, ""), false);
    });
  });

  describe("resolvePhotoDimensions", () => {
    it("returns dimensions when both width and height are positive finite numbers", () => {
      assert.deepEqual(resolvePhotoDimensions({ width: 4032, height: 3024 }), { width: 4032, height: 3024 });
      assert.deepEqual(resolvePhotoDimensions({ width: 1, height: 1 }), { width: 1, height: 1 });
    });

    it("returns undefined for missing, null, non-positive, or non-finite dimensions", () => {
      assert.equal(resolvePhotoDimensions({}), undefined);
      assert.equal(resolvePhotoDimensions({ width: null, height: null }), undefined);
      assert.equal(resolvePhotoDimensions({ width: 0, height: 1000 }), undefined);
      assert.equal(resolvePhotoDimensions({ width: 1000, height: 0 }), undefined);
      assert.equal(resolvePhotoDimensions({ width: -100, height: 1000 }), undefined);
      assert.equal(resolvePhotoDimensions({ width: Number.NaN, height: 1000 }), undefined);
      assert.equal(resolvePhotoDimensions({ width: Number.POSITIVE_INFINITY, height: 1000 }), undefined);
    });
  });

  describe("computeDownscaleResize", () => {
    it("downscales landscape and square images exceeding maxEdge by width", () => {
      assert.deepEqual(computeDownscaleResize(4032, 3024), { width: 768 });
      assert.deepEqual(computeDownscaleResize(1024, 1024), { width: 768 });
      assert.deepEqual(computeDownscaleResize(1600, 900, 1024), { width: 1024 });
    });

    it("downscales portrait images exceeding maxEdge by height", () => {
      assert.deepEqual(computeDownscaleResize(3024, 4032), { height: 768 });
      assert.deepEqual(computeDownscaleResize(900, 1600, 1024), { height: 1024 });
    });

    it("returns null when image already fits within maxEdge or has invalid dimensions", () => {
      assert.equal(computeDownscaleResize(768, 576), null);
      assert.equal(computeDownscaleResize(576, 768), null);
      assert.equal(computeDownscaleResize(768, 768), null);
      assert.equal(computeDownscaleResize(640, 480), null);
      assert.equal(computeDownscaleResize(0, 1000), null);
      assert.equal(computeDownscaleResize(1000, -1), null);
      assert.equal(computeDownscaleResize(Number.NaN, 1000), null);
      assert.equal(computeDownscaleResize(1000, 1000, 0), null);
    });
  });

  it("builds selected editable rows and scales macros when grams change (180g -> 220g chicken)", () => {
    const rows = buildEditableAiItems(SAMPLE_ITEMS);
    assert.equal(rows.length, 2);
    const chicken = rows[0];
    assert.ok(chicken);
    assert.equal(chicken.selected, true);
    assert.equal(chicken.gramsText, "180");
    assert.equal(chicken.kcalText, "297");
    assert.equal(chicken.proteinText, "55.8");
    assert.equal(chicken.fatText, "6.5");
    assert.equal(chicken.carbsText, "0");

    assert.deepEqual(computeEditableItemMacros(chicken), {
      kcal: 297,
      protein: 55.8,
      fat: 6.5,
      carbs: 0,
    });

    const updatedChicken = updateEditableItemGrams(chicken, "220");
    assert.equal(updatedChicken.kcalText, "363");
    assert.equal(updatedChicken.proteinText, "68.2");
    assert.equal(updatedChicken.fatText, "7.9");
    assert.equal(updatedChicken.carbsText, "0");
    assert.deepEqual(computeEditableItemMacros(updatedChicken), {
      kcal: 363,
      protein: 68.2,
      fat: 7.9,
      carbs: 0,
    });
  });

  it("supports editing macros directly, back-computes per100g, and recomputes Atwater warning live", () => {
    const [chicken] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
    assert.ok(chicken);
    assert.equal(chicken.atwaterWarning, undefined);

    // Inflate kcal far beyond 4*P + 9*F + 4*C -> triggers Atwater warning
    const inflated = updateEditableItemMacro(chicken, "kcal", "900");
    assert.equal(inflated.kcalText, "900");
    assert.equal(inflated.per100g.kcal, 500);
    assert.equal(computeEditableItemMacros(inflated).kcal, 900);
    assert.ok(inflated.atwaterWarning, "Expected Atwater warning when kcal diverges >25% from macros");

    // Fix kcal back to realistic value -> clears Atwater warning
    const fixed = updateEditableItemMacro(inflated, "kcal", "297");
    assert.equal(fixed.per100g.kcal, 165);
    assert.equal(fixed.atwaterWarning, undefined);

    // Edit protein and verify back-computed per100g
    const moreProtein = updateEditableItemMacro(fixed, "protein", "72");
    assert.equal(moreProtein.proteinText, "72");
    assert.equal(moreProtein.per100g.protein, 40);
    assert.equal(computeEditableItemMacros(moreProtein).protein, 72);
  });

  it("supports decimal comma input", () => {
    const [chicken] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
    assert.ok(chicken);
    const updated = updateEditableItemGrams(chicken, "125,5");
    assert.deepEqual(computeEditableItemMacros(updated), {
      kcal: 207,
      protein: 38.9,
      fat: 4.5,
      carbs: 0,
    });
  });

  it("defaults invalid, empty, or non-positive gram input to zero", () => {
    const [chicken] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
    assert.ok(chicken);
    for (const bad of ["", "   ", "abc", "-50", "0"]) {
      const updated = updateEditableItemGrams(chicken, bad);
      assert.deepEqual(computeEditableItemMacros(updated), {
        kcal: 0,
        protein: 0,
        fat: 0,
        carbs: 0,
      });
    }
  });

  it("excludes unchecked and invalid items from summary", () => {
    const rows = buildEditableAiItems(SAMPLE_ITEMS);
    const withUnchecked = [{ ...rows[0]!, selected: false }, rows[1]!];
    const summary = summarizeSelectedAiItems(withUnchecked);
    assert.equal(summary.selectedCount, 1);
    assert.equal(summary.totalGrams, 150);
    assert.deepEqual(summary.macros, {
      kcal: 195,
      protein: 4.1,
      fat: 0.5,
      carbs: 42,
    });
  });

  it("converts selected valid items to StagedMealItem[] with custom source and aiRecognized flag", () => {
    const rows = buildEditableAiItems(SAMPLE_ITEMS);
    const modified = [
      updateEditableItemMacro(updateEditableItemGrams(rows[0]!, "200"), "kcal", "360"),
      { ...rows[1]!, selected: false },
    ];
    let seq = 0;
    const staged = aiItemsToStagedMealItems(modified, () => `id-${++seq}`);

    assert.equal(staged.length, 1);
    const first = staged[0];
    assert.ok(first && first.kind === "food");
    assert.equal(first.servingId, "g");
    assert.equal(first.amount, 200);
    assert.equal(first.food.id, "id-1");
    assert.equal(first.key, "id-2");
    assert.equal(first.food.name, "Grilled chicken breast");
    assert.equal(first.food.source, "custom");
    assert.equal(first.food.aiRecognized, true);
    assert.equal(first.food.per100g.kcal, 180);
    assert.deepEqual(first.food.servings, [{ id: "g", label: "g", grams: 1 }]);
    assert.equal(first.food.defaultServingId, "g");
    assert.equal(first.food.defaultAmount, 200);
    assert.equal(first.food.per100g.fiber, undefined);
  });

  describe("fiber support", () => {
    const FIBER_ITEMS: AiRecognizedFoodItem[] = [
      {
        name: "Oatmeal",
        estimatedGrams: 150,
        per100g: { kcal: 70, protein: 2.5, fat: 1.5, carbs: 12, fiber: 2.2 },
        confidence: "high",
      },
      {
        name: "Raspberries",
        estimatedGrams: 80,
        per100g: { kcal: 52, protein: 1.2, fat: 0.7, carbs: 11.9, fiber: 6.5 },
        confidence: "high",
      },
    ];

    it("preserves and scales fiber when building items and changing grams", () => {
      const rows = buildEditableAiItems(FIBER_ITEMS);
      const oats = rows[0]!;
      assert.equal(oats.fiberText, "3.3");
      assert.equal(oats.per100g.fiber, 2.2);
      assert.equal(computeEditableItemMacros(oats).fiber, 3.3);

      const scaled = updateEditableItemGrams(oats, "200");
      assert.equal(scaled.fiberText, "4.4");
      assert.equal(computeEditableItemMacros(scaled).fiber, 4.4);

      const zeroed = updateEditableItemGrams(oats, "0");
      assert.equal(zeroed.fiberText, "0");
      assert.equal(computeEditableItemMacros(zeroed).fiber, 0);
    });

    it("edits fiber directly via updateEditableItemMacro and supports clearing fiber", () => {
      const [oats] = buildEditableAiItems([FIBER_ITEMS[0]!]);
      assert.ok(oats);

      const edited = updateEditableItemMacro(oats, "fiber", "6");
      assert.equal(edited.fiberText, "6");
      assert.equal(edited.per100g.fiber, 4);
      assert.equal(computeEditableItemMacros(edited).fiber, 6);

      const cleared = updateEditableItemMacro(edited, "fiber", "");
      assert.equal(cleared.fiberText, "");
      assert.equal(cleared.per100g.fiber, undefined);
      assert.equal(computeEditableItemMacros(cleared).fiber, undefined);
    });

    it("sums fiber in summarizeSelectedAiItems and propagates fiber in aiItemsToStagedMealItems", () => {
      const rows = buildEditableAiItems(FIBER_ITEMS);
      const summary = summarizeSelectedAiItems(rows);
      assert.equal(summary.selectedCount, 2);
      // 3.3g (oats) + 5.2g (raspberries) = 8.5g
      assert.equal(summary.macros.fiber, 8.5);

      let seq = 0;
      const staged = aiItemsToStagedMealItems(rows, () => `fiber-id-${++seq}`);
      assert.equal(staged.length, 2);
      const first = staged[0];
      const second = staged[1];
      assert.ok(first && first.kind === "food");
      assert.ok(second && second.kind === "food");
      assert.equal(first.food.per100g.fiber, 2.2);
      assert.equal(second.food.per100g.fiber, 6.5);
    });
  });

  describe("alcohol support", () => {
    const DRINK_ITEMS: AiRecognizedFoodItem[] = [
      {
        name: "Hazy Day Pale Ale",
        estimatedGrams: 420,
        per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 },
        confidence: "high",
      },
      {
        name: "Dry red wine",
        estimatedGrams: 150,
        per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 10.3 },
        confidence: "high",
      },
    ];

    it("preserves alcohol, avoids false Atwater warning, and scales alcohol when grams change", () => {
      const rows = buildEditableAiItems(DRINK_ITEMS);
      const ale = rows[0]!;
      assert.equal(ale.alcoholText, "14.3");
      assert.equal(ale.per100g.alcohol, 3.4);
      assert.equal(ale.atwaterWarning, undefined);
      assert.equal(computeEditableItemMacros(ale).alcohol, 14.3);

      const halfPint = updateEditableItemGrams(ale, "210");
      assert.equal(halfPint.alcoholText, "7.1");
      assert.equal(computeEditableItemMacros(halfPint).alcohol, 7.1);

      const zeroed = updateEditableItemGrams(ale, "0");
      assert.equal(zeroed.alcoholText, "0");
      assert.equal(computeEditableItemMacros(zeroed).alcohol, 0);
    });

    it("edits alcohol via updateEditableItemMacro and re-evaluates Atwater warning on edit and clear", () => {
      const [ale] = buildEditableAiItems([DRINK_ITEMS[0]!]);
      assert.ok(ale);
      assert.equal(ale.atwaterWarning, undefined);

      // Clearing alcohol leaves 42 kcal/100g vs ~15.6 kcal from P/F/C -> triggers Atwater warning
      const cleared = updateEditableItemMacro(ale, "alcohol", "");
      assert.equal(cleared.alcoholText, "");
      assert.equal(cleared.per100g.alcohol, undefined);
      assert.equal(computeEditableItemMacros(cleared).alcohol, undefined);
      assert.ok(cleared.atwaterWarning, "Expected Atwater warning after clearing alcohol on alcoholic drink");

      // Restoring alcohol clears Atwater warning again
      const restored = updateEditableItemMacro(cleared, "alcohol", "14.3");
      assert.equal(restored.alcoholText, "14.3");
      assert.equal(restored.per100g.alcohol, 3.4);
      assert.equal(restored.atwaterWarning, undefined);
    });

    it("sums alcohol in summarizeSelectedAiItems and propagates alcohol in aiItemsToStagedMealItems", () => {
      const rows = buildEditableAiItems(DRINK_ITEMS);
      const summary = summarizeSelectedAiItems(rows);
      assert.equal(summary.selectedCount, 2);
      // 14.3g (ale) + 15.5g (wine) = 29.8g
      assert.equal(summary.macros.alcohol, 29.8);

      let seq = 0;
      const staged = aiItemsToStagedMealItems(rows, () => `alc-id-${++seq}`);
      assert.equal(staged.length, 2);
      const first = staged[0];
      const second = staged[1];
      assert.ok(first && first.kind === "food");
      assert.ok(second && second.kind === "food");
      assert.equal(first.food.per100g.alcohol, 3.4);
      assert.equal(second.food.per100g.alcohol, 10.3);
    });
  });
});
