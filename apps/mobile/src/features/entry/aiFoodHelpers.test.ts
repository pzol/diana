import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiRecognizedFoodItem } from "@diana/contracts";
import {
  AI_PORTION_SCALE_PRESETS,
  aiItemsToStagedMealItems,
  appendBatchPhotos,
  applyGroupPortionScale,
  applyScaleToNewItems,
  applyWholeMealPortionScale,
  buildBatchMealTitle,
  buildEditableAiItems,
  buildHiddenCalorieEditableItem,
  buildMultiPhotoEditableItems,
  buildReviewGalleryPhotos,
  buildSelectedBatchMealTitle,
  buildUniformGroupScales,
  collectSelectedBatchStoragePhotos,
  computeDownscaleResize,
  computeEditableItemMacros,
  computeInitialExpandedAiItemIds,
  countInvalidSelectedAiItems,
  deriveUniformGroupScale,
  formatCreditsRemainingCaption,
  formatHiddenCalorieChipLabel,
  formatPortionScaleLabel,
  formatWholeMealScaleHelper,
  getEditableAiItemValidationError,
  getReviewAppendPhotoStatus,
  groupEditableItemsByPhoto,
  hasEnoughCreditsForBatch,
  HIDDEN_CALORIE_PRESETS,
  isCustomPortionScale,
  isEditableAiItemExpanded,
  mapStagedItemsToCanonicalPhotos,
  MAX_AI_BATCH_PHOTOS,
  mergeBatchRecognitionResults,
  parseCustomPortionScale,
  pickBoundedPictureSize,
  pickDefaultBatchPhotoIdForManualItem,
  pickPrimaryReviewPhoto,
  reconcileExpandedAiItemIdsOnSelectToggle,
  remainingBatchPhotoSlots,
  removeBatchPhoto,
  removeEditableAiItemAt,
  removeReviewPhoto,
  resolveAiSheetView,
  resolvePhotoDimensions,
  restoreEditableAiItem,
  restoreReviewPhoto,
  shouldAutoExpandEditableAiItem,
  shouldDeleteSourcePhotoUri,
  summarizePhotoGroup,
  summarizeSelectedAiItems,
  toggleEditableAiItemSelected,
  updateBatchPhotoNote,
  updateEditableItemGrams,
  updateEditableItemGramsWithBaseline,
  updateEditableItemMacro,
  type AiBatchPhoto,
  type EditableAiPhotoGroup,
} from "./aiFoodHelpers";
import type { PreparedStoragePhoto } from "./aiPhotoPrepCore";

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

  describe("multi-photo batch helpers", () => {
    function makeStoragePhoto(tag: string): PreparedStoragePhoto {
      return {
        imageBase64: `storage-${tag}`,
        width: 480,
        height: 360,
        mimeType: "image/jpeg",
      };
    }

    function makeBatchPhoto(id: string, opts?: { note?: string; withStorage?: boolean }): AiBatchPhoto {
      return {
        id,
        imageBase64: `ai-${id}`,
        note: opts?.note ?? "",
        ...(opts?.withStorage ? { storagePhoto: makeStoragePhoto(id) } : {}),
      };
    }

    it("computes remainingBatchPhotoSlots and caps appendBatchPhotos at MAX_AI_BATCH_PHOTOS (5)", () => {
      assert.equal(MAX_AI_BATCH_PHOTOS, 5);
      assert.equal(remainingBatchPhotoSlots(0), 5);
      assert.equal(remainingBatchPhotoSlots(3), 2);
      assert.equal(remainingBatchPhotoSlots(5), 0);
      assert.equal(remainingBatchPhotoSlots(8), 0);
      assert.equal(remainingBatchPhotoSlots(-2), 5);
      assert.equal(remainingBatchPhotoSlots(1, 3), 2);

      const existing = [makeBatchPhoto("p1"), makeBatchPhoto("p2"), makeBatchPhoto("p3")];
      const incoming = [makeBatchPhoto("p4"), makeBatchPhoto("p5"), makeBatchPhoto("p6"), makeBatchPhoto("p7")];
      const appended = appendBatchPhotos(existing, incoming);
      assert.deepEqual(
        appended.map((p) => p.id),
        ["p1", "p2", "p3", "p4", "p5"],
      );
      // Pure: original array untouched
      assert.equal(existing.length, 3);

      // Already at max -> no new photos added
      const atMax = appendBatchPhotos(appended, [makeBatchPhoto("p8")]);
      assert.deepEqual(
        atMax.map((p) => p.id),
        ["p1", "p2", "p3", "p4", "p5"],
      );
    });

    it("removes first, middle, last, or only photo and clamps selectedIndex cleanly", () => {
      const photos = [makeBatchPhoto("p1"), makeBatchPhoto("p2"), makeBatchPhoto("p3")];

      // Remove first while viewing first -> stays at index 0 (now p2)
      const rmFirstViewingFirst = removeBatchPhoto(photos, "p1", 0);
      assert.deepEqual(
        rmFirstViewingFirst.photos.map((p) => p.id),
        ["p2", "p3"],
      );
      assert.equal(rmFirstViewingFirst.selectedIndex, 0);

      // Remove first while viewing last -> shifts left to keep viewing p3
      const rmFirstViewingLast = removeBatchPhoto(photos, "p1", 2);
      assert.deepEqual(
        rmFirstViewingLast.photos.map((p) => p.id),
        ["p2", "p3"],
      );
      assert.equal(rmFirstViewingLast.selectedIndex, 1);

      // Remove middle while viewing middle -> stays at index 1 (now p3)
      const rmMiddle = removeBatchPhoto(photos, "p2", 1);
      assert.deepEqual(
        rmMiddle.photos.map((p) => p.id),
        ["p1", "p3"],
      );
      assert.equal(rmMiddle.selectedIndex, 1);

      // Remove last while viewing last -> clamps to new last index (1, p2)
      const rmLast = removeBatchPhoto(photos, "p3", 2);
      assert.deepEqual(
        rmLast.photos.map((p) => p.id),
        ["p1", "p2"],
      );
      assert.equal(rmLast.selectedIndex, 1);

      // Remove only photo -> empty array, selectedIndex 0
      const rmOnly = removeBatchPhoto([makeBatchPhoto("p1")], "p1", 0);
      assert.deepEqual(rmOnly, { photos: [], selectedIndex: 0 });

      // Remove nonexistent ID -> preserves photos and clamps out-of-range selectedIndex
      const rmMissing = removeBatchPhoto(photos, "does-not-exist", 99);
      assert.equal(rmMissing.photos.length, 3);
      assert.equal(rmMissing.selectedIndex, 2);
    });

    it("updates a single photo note independently and respects maxLength", () => {
      const photos = [makeBatchPhoto("p1", { note: "initial" }), makeBatchPhoto("p2", { note: "keep me" })];
      const updated = updateBatchPhotoNote(photos, "p1", "with 1 tbsp olive oil", 10);

      assert.equal(updated[0]?.note, "with 1 tbs");
      assert.equal(updated[1]?.note, "keep me");
      // Unmodified photo keeps its reference
      assert.equal(updated[1], photos[1]);

      const uncapped = updateBatchPhotoNote(photos, "p2", "zero-sugar tonic");
      assert.equal(uncapped[0], photos[0]);
      assert.equal(uncapped[1]?.note, "zero-sugar tonic");
    });

    it("checks credit sufficiency for batches", () => {
      assert.equal(hasEnoughCreditsForBatch(null, 5), true);
      assert.equal(hasEnoughCreditsForBatch(0, 0), true);
      assert.equal(hasEnoughCreditsForBatch(3, 3), true);
      assert.equal(hasEnoughCreditsForBatch(10, 3), true);
      assert.equal(hasEnoughCreditsForBatch(2, 3), false);
      assert.equal(hasEnoughCreditsForBatch(0, 1), false);
      assert.equal(hasEnoughCreditsForBatch(Number.NaN, 1), false);
    });

    it("builds multi-photo editable items with unique IDs and batchPhotoId", () => {
      const combined = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: SAMPLE_ITEMS },
        { batchPhotoId: "p2", items: [] },
        { batchPhotoId: "p3", items: [SAMPLE_ITEMS[0]!] },
      ]);

      assert.equal(combined.length, 3);
      const ids = new Set(combined.map((item) => item.id));
      assert.equal(ids.size, 3);
      assert.equal(combined[0]?.batchPhotoId, "p1");
      assert.equal(combined[1]?.batchPhotoId, "p1");
      assert.equal(combined[2]?.batchPhotoId, "p3");
    });

    it("groups editable items by photo in photoNumber order even after out-of-order retry", () => {
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p3", items: [SAMPLE_ITEMS[1]!] },
        // Photo 2 succeeded later via partial-failure retry
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[0]!] },
      ]);

      const groups = groupEditableItemsByPhoto(items, {
        p1: { photoNumber: 1, mealTitle: "Tomato soup", imageBase64: "img1" },
        p2: { photoNumber: 2, mealTitle: "Grilled salmon", imageBase64: "img2" },
        p3: { photoNumber: 3, mealTitle: "Espresso", imageBase64: "img3" },
      });

      assert.deepEqual(
        groups.map((g) => ({ id: g.batchPhotoId, num: g.photoNumber, title: g.mealTitle, count: g.items.length })),
        [
          { id: "p1", num: 1, title: "Tomato soup", count: 1 },
          { id: "p2", num: 2, title: "Grilled salmon", count: 1 },
          { id: "p3", num: 3, title: "Espresso", count: 1 },
        ],
      );
    });

    it("synthesizes batch meal titles with deduplication and clean fallbacks", () => {
      assert.equal(buildBatchMealTitle([]), "AI Food Photo");
      assert.equal(buildBatchMealTitle(["", "   "]), "AI Food Photo");
      assert.equal(buildBatchMealTitle(["  Tomato soup  "]), "Tomato soup");
      assert.equal(buildBatchMealTitle(["Tomato soup", "tomato soup"]), "Tomato soup");
      assert.equal(buildBatchMealTitle(["Tomato soup", "Grilled salmon"]), "Tomato soup + Grilled salmon");
      assert.equal(
        buildBatchMealTitle(["Tomato soup", "Grilled salmon", "Espresso"]),
        "Tomato soup, Grilled salmon, Espresso",
      );
      assert.equal(buildBatchMealTitle(["Soup", "Salmon", "Salad", "Espresso"]), "Soup, Salmon + 2 more");
    });

    it("collects only storage photos that have at least one selected valid item", () => {
      const photos = [
        makeBatchPhoto("p1", { withStorage: true }),
        makeBatchPhoto("p2", { withStorage: true }),
        makeBatchPhoto("p3", { withStorage: false }),
        makeBatchPhoto("p4", { withStorage: true }),
      ];

      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[1]!] },
        { batchPhotoId: "p3", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p4", items: [SAMPLE_ITEMS[1]!] },
      ]);

      // Uncheck p2's item and zero out p4's grams
      const modified = [
        items[0]!,
        { ...items[1]!, selected: false },
        items[2]!,
        updateEditableItemGrams(items[3]!, "0"),
      ];

      const collected = collectSelectedBatchStoragePhotos(modified, photos);
      assert.deepEqual(Object.keys(collected), ["p1"]);
      assert.equal(collected.p1?.imageBase64, "storage-p1");
    });

    it("propagates batchPhotoId to StagedMealItem.photoId", () => {
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[1]!] },
      ]);

      let seq = 0;
      const directStaged = aiItemsToStagedMealItems(items, () => `d-${++seq}`);
      assert.equal(directStaged.length, 2);
      assert.equal(directStaged[0]?.photoId, "p1");
      assert.equal(directStaged[1]?.photoId, "p2");
    });

    it("rebuilds mealTitle from only selected valid items in photoNumber order", () => {
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p3", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[1]!] },
      ]);
      const photoMetaById = {
        p1: { photoNumber: 1, mealTitle: "Tomato soup", imageBase64: "img1" },
        p2: { photoNumber: 2, mealTitle: "Grilled salmon", imageBase64: "img2" },
        p3: { photoNumber: 3, mealTitle: "Espresso", imageBase64: "img3" },
      };

      // All selected -> ordered by photoNumber (1, 2, 3) despite input order
      assert.equal(buildSelectedBatchMealTitle(items, photoMetaById), "Tomato soup, Grilled salmon, Espresso");

      // Uncheck all items of photo 2 -> excludes "Grilled salmon"
      const withoutP2 = items.map((item) => (item.batchPhotoId === "p2" ? { ...item, selected: false } : item));
      assert.equal(buildSelectedBatchMealTitle(withoutP2, photoMetaById), "Tomato soup + Espresso");

      // Zero out grams on photo 3's item -> excludes "Espresso"
      const withoutP2AndP3 = withoutP2.map((item) =>
        item.batchPhotoId === "p3" ? updateEditableItemGrams(item, "0") : item,
      );
      assert.equal(buildSelectedBatchMealTitle(withoutP2AndP3, photoMetaById), "Tomato soup");

      // Uncheck everything -> falls back to "AI Food Photo"
      const noneSelected = items.map((item) => ({ ...item, selected: false }));
      assert.equal(buildSelectedBatchMealTitle(noneSelected, photoMetaById), "AI Food Photo");
    });

    it("merges initial, partial-failure, and retry-failed batch recognition results without ID collisions or lost edits", () => {
      const p1 = makeBatchPhoto("p1");
      const p2 = makeBatchPhoto("p2");
      const p3 = makeBatchPhoto("p3");

      // Initial batch: p1 and p3 succeed, p2 fails
      const initial = mergeBatchRecognitionResults({
        batchPhotos: [p1, p2, p3],
        newlyRecognized: [
          {
            batchPhotoId: "p1",
            photoNumber: 1,
            mealTitle: "Chicken bowl",
            imageBase64: p1.imageBase64,
            items: [SAMPLE_ITEMS[0]!],
            warnings: ["Portion estimated from bowl size", "Shared warning"],
          },
          {
            batchPhotoId: "p3",
            photoNumber: 3,
            mealTitle: "Rice side",
            imageBase64: p3.imageBase64,
            items: [SAMPLE_ITEMS[1]!],
            warnings: ["Shared warning"],
          },
        ],
        failedPhotos: [{ photo: p2, index: 1, reason: "error", message: "Timeout" }],
      });

      assert.equal(initial.items.length, 2);
      assert.equal(initial.newItemCount, 2);
      assert.equal(initial.mealTitle, "Chicken bowl + Rice side");
      assert.deepEqual(initial.warnings, ["Portion estimated from bowl size", "Shared warning"]);
      assert.equal(initial.failedPhotos.length, 1);

      // User edits p1's item weight before retrying p2
      const editedItems = [updateEditableItemGrams(initial.items[0]!, "250"), initial.items[1]!];

      // Retry-failed succeeds for p2
      const retried = mergeBatchRecognitionResults({
        batchPhotos: [p1, p2, p3],
        newlyRecognized: [
          {
            batchPhotoId: "p2",
            photoNumber: 2,
            mealTitle: "Tomato soup",
            imageBase64: p2.imageBase64,
            items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!],
            warnings: ["Shared warning", "New retry warning"],
          },
        ],
        failedPhotos: [],
        existing: {
          items: editedItems,
          warnings: initial.warnings,
          photoMetaById: initial.photoMetaById,
          batchPhotos: initial.batchPhotos,
        },
      });

      assert.equal(retried.items.length, 4);
      assert.equal(retried.newItemCount, 2);
      // Prior edit preserved
      assert.equal(retried.items[0]?.gramsText, "250");
      // Collision-free deterministic IDs
      const ids = new Set(retried.items.map((item) => item.id));
      assert.equal(ids.size, 4);
      // Warnings deduplicated
      assert.deepEqual(retried.warnings, ["Portion estimated from bowl size", "Shared warning", "New retry warning"]);
      // Meal title follows original batch order (p1, p2, p3)
      assert.equal(retried.mealTitle, "Chicken bowl, Tomato soup, Rice side");
      assert.equal(retried.failedPhotos.length, 0);
    });

    it("maps staged items to canonical photo IDs, deduplicates shared batchPhotoId, and strips unstored photoIds", () => {
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[0]!] },
      ]);
      // Add an item with no batchPhotoId
      const withoutPhoto = buildEditableAiItems([SAMPLE_ITEMS[1]!])[0]!;

      let itemSeq = 0;
      const staged = aiItemsToStagedMealItems([...items, withoutPhoto], () => `s-${++itemSeq}`);
      const storagePhotosById = {
        p1: makeStoragePhoto("p1"),
        // p2 intentionally absent (e.g. storage prep failed)
      };

      let photoSeq = 0;
      const mapped = mapStagedItemsToCanonicalPhotos(staged, storagePhotosById, () => `canon-${++photoSeq}`);

      // Only one canonical photo created for p1 even though two items share it
      assert.equal(mapped.photos.length, 1);
      assert.equal(mapped.photos[0]?.id, "canon-1");
      assert.equal(mapped.photos[0]?.storagePhoto.imageBase64, "storage-p1");

      assert.equal(mapped.items.length, 4);
      assert.equal(mapped.items[0]?.photoId, "canon-1");
      assert.equal(mapped.items[1]?.photoId, "canon-1");
      // Unstored p2 stripped
      assert.equal(mapped.items[2]?.photoId, undefined);
      // Item without photoId preserved without photoId
      assert.equal(mapped.items[3]?.photoId, undefined);

      // Opted-out (undefined storagePhotosById) strips all photoIds
      const optedOut = mapStagedItemsToCanonicalPhotos(staged, undefined, () => "never-called");
      assert.equal(optedOut.photos.length, 0);
      assert.ok(optedOut.items.every((item) => item.photoId === undefined));
    });
  });

  describe("whole-meal portion scaler (Spec 0160)", () => {
    it("populates baselineGrams in buildEditableAiItems and exposes all 6 scale presets", () => {
      assert.deepEqual(
        AI_PORTION_SCALE_PRESETS.map((p) => ({ value: p.value, label: p.label })),
        [
          { value: 0.25, label: "¼×" },
          { value: 0.5, label: "½×" },
          { value: 0.75, label: "¾×" },
          { value: 1, label: "1×" },
          { value: 1.5, label: "1.5×" },
          { value: 2, label: "2×" },
        ],
      );
      const rows = buildEditableAiItems(SAMPLE_ITEMS);
      assert.equal(rows[0]?.baselineGrams, 180);
      assert.equal(rows[1]?.baselineGrams, 150);
    });

    it("scales checked items losslessly across 1x -> 0.5x -> 0.75x -> 1x with zero rounding drift", () => {
      const initial = buildEditableAiItems([
        {
          name: "Hard-boiled eggs",
          estimatedGrams: 130,
          per100g: { kcal: 150, protein: 13.1, fat: 10.8, carbs: 1.5 },
          confidence: "high",
        },
        {
          name: "Sourdough toast",
          estimatedGrams: 80,
          per100g: { kcal: 250, protein: 8.8, fat: 1.3, carbs: 50 },
          confidence: "high",
        },
      ]);

      const half = applyWholeMealPortionScale(initial, 0.5);
      assert.equal(half[0]?.gramsText, "65");
      assert.equal(half[0]?.baselineGrams, 130);
      assert.equal(half[0]?.kcalText, "98");
      assert.equal(half[1]?.gramsText, "40");
      assert.equal(half[1]?.baselineGrams, 80);
      assert.equal(half[1]?.kcalText, "100");

      const threeQuarter = applyWholeMealPortionScale(half, 0.75);
      assert.equal(threeQuarter[0]?.gramsText, "97.5");
      assert.equal(threeQuarter[0]?.baselineGrams, 130);
      assert.equal(threeQuarter[1]?.gramsText, "60");
      assert.equal(threeQuarter[1]?.baselineGrams, 80);

      const quarter = applyWholeMealPortionScale(threeQuarter, 0.25);
      assert.equal(quarter[0]?.gramsText, "32.5");
      assert.equal(quarter[1]?.gramsText, "20");

      const restored = applyWholeMealPortionScale(quarter, 1);
      assert.equal(restored[0]?.gramsText, "130");
      assert.equal(restored[0]?.kcalText, initial[0]?.kcalText);
      assert.equal(restored[1]?.gramsText, "80");
      assert.equal(restored[1]?.kcalText, initial[1]?.kcalText);
    });

    it("leaves unchecked items untouched and clamps scaled grams to [0.1, 5000]", () => {
      const rows = buildEditableAiItems(SAMPLE_ITEMS);
      const uncheckedRow = { ...rows[1]!, selected: false };
      const tinyRow = { ...rows[0]!, gramsText: "0.2", baselineGrams: 0.2 };
      const hugeRow = { ...rows[0]!, id: "huge", gramsText: "4500", baselineGrams: 4500 };

      const scaledDown = applyWholeMealPortionScale([tinyRow, uncheckedRow], 0.25);
      assert.equal(scaledDown[0]?.gramsText, "0.1");
      assert.equal(scaledDown[0]?.baselineGrams, 0.2);
      assert.equal(scaledDown[1], uncheckedRow);

      const scaledUp = applyWholeMealPortionScale([hugeRow], 1.25);
      assert.equal(scaledUp[0]?.gramsText, "5000");
      assert.equal(scaledUp[0]?.baselineGrams, 4500);
    });

    it("falls back to parsed gramsText when baselineGrams is absent and ignores invalid multipliers", () => {
      const [row] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
      const { baselineGrams: _omitted, ...withoutBaseline } = row!;
      void _omitted;

      const scaled = applyWholeMealPortionScale([withoutBaseline], 0.5);
      assert.equal(scaled[0]?.gramsText, "90");
      assert.equal(scaled[0]?.baselineGrams, 180);

      const zeroItem = updateEditableItemGrams(withoutBaseline, "0");
      assert.equal(applyWholeMealPortionScale([zeroItem], 0.5)[0], zeroItem);

      assert.equal(applyWholeMealPortionScale([row!], 0)[0], row);
      assert.equal(applyWholeMealPortionScale([row!], -1)[0], row);
    });

    it("updates baselineGrams normalized by activeScale on manual grams edit and preserves baseline on <=0g", () => {
      const [chicken] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
      assert.ok(chicken);

      // Editing to 100g while at 0.5x sets baseline to 200g
      const editedAtHalf = updateEditableItemGramsWithBaseline(chicken, "100", 0.5);
      assert.equal(editedAtHalf.gramsText, "100");
      assert.equal(editedAtHalf.baselineGrams, 200);

      // Scaling back to 1x produces 200g
      const atFull = applyWholeMealPortionScale([editedAtHalf], 1);
      assert.equal(atFull[0]?.gramsText, "200");

      // Null activeScale defaults divisor to 1
      const editedNoScale = updateEditableItemGramsWithBaseline(chicken, "150", null);
      assert.equal(editedNoScale.baselineGrams, 150);

      // Clearing grams to 0 keeps previous baselineGrams
      const cleared = updateEditableItemGramsWithBaseline(editedNoScale, "0", 1);
      assert.equal(cleared.gramsText, "0");
      assert.equal(cleared.baselineGrams, 150);
    });

    it("preserves baselineGrams across multi-keystroke edits while scaled (130g at 0.5x -> 6 -> '' -> 7 -> 70)", () => {
      const [eggs] = buildEditableAiItems([
        {
          name: "Hard-boiled eggs",
          estimatedGrams: 130,
          per100g: { kcal: 150, protein: 13.1, fat: 10.8, carbs: 1.5 },
          confidence: "high",
        },
      ]);
      assert.ok(eggs);

      const appliedScale = 0.5;
      const half = applyWholeMealPortionScale([eggs], appliedScale)[0]!;
      assert.equal(half.gramsText, "65");
      assert.equal(half.baselineGrams, 130);

      // Simulate typing: backspace "5" -> "6", backspace "6" -> "", type "7" -> "7", type "0" -> "70"
      const step1 = updateEditableItemGramsWithBaseline(half, "6", appliedScale);
      const step2 = updateEditableItemGramsWithBaseline(step1, "", appliedScale);
      const step3 = updateEditableItemGramsWithBaseline(step2, "7", appliedScale);
      const step4 = updateEditableItemGramsWithBaseline(step3, "70", appliedScale);

      assert.equal(step4.gramsText, "70");
      assert.equal(step4.baselineGrams, 140);

      const atFull = applyWholeMealPortionScale([step4], 1)[0]!;
      assert.equal(atFull.gramsText, "140");

      const backToHalf = applyWholeMealPortionScale([atFull], 0.5)[0]!;
      assert.equal(backToHalf.gramsText, "70");
    });

    it("rescales re-checked items to active appliedScale and scales only newly appended items", () => {
      const [eggs, rice] = buildEditableAiItems(SAMPLE_ITEMS);
      assert.ok(eggs && rice);

      const unchecked = toggleEditableAiItemSelected(eggs, 1);
      assert.equal(unchecked.selected, false);
      assert.equal(unchecked.gramsText, "180");

      const recheckedAtHalf = toggleEditableAiItemSelected(unchecked, 0.5);
      assert.equal(recheckedAtHalf.selected, true);
      assert.equal(recheckedAtHalf.gramsText, "90");
      assert.equal(recheckedAtHalf.baselineGrams, 180);

      const uncheckedAtHalf = toggleEditableAiItemSelected(recheckedAtHalf, 0.5);
      const recheckedAtFull = toggleEditableAiItemSelected(uncheckedAtHalf, 1);
      assert.equal(recheckedAtFull.gramsText, "180");

      const existingAtHalf = applyWholeMealPortionScale([eggs], 0.5);
      const combined = applyScaleToNewItems([...existingAtHalf, rice], 1, 0.5);
      assert.equal(combined[0]?.gramsText, "90");
      assert.equal(combined[1]?.gramsText, "75");
      assert.equal(combined[1]?.baselineGrams, 150);
    });
  });

  describe("hidden calorie presets (Spec 0160)", () => {
    it("defines olive_oil, butter, and sauce presets with expected nutritional values", () => {
      assert.deepEqual(
        HIDDEN_CALORIE_PRESETS.map((p) => p.key),
        ["olive_oil", "butter", "sauce"],
      );
      assert.equal(formatHiddenCalorieChipLabel(HIDDEN_CALORIE_PRESETS[0], 1), "+1 tbsp Olive Oil (119)");
      assert.equal(formatHiddenCalorieChipLabel(HIDDEN_CALORIE_PRESETS[0], 0.5), "+1 tbsp Olive Oil (60)");
      assert.equal(formatHiddenCalorieChipLabel(HIDDEN_CALORIE_PRESETS[1], 1), "+Butter (102)");
      assert.equal(formatHiddenCalorieChipLabel(HIDDEN_CALORIE_PRESETS[2], 1), "+Sauce (60)");

      const oil = buildHiddenCalorieEditableItem("olive_oil", { id: "hc-1", batchPhotoId: "p1" });
      assert.equal(oil.id, "hc-1");
      assert.equal(oil.batchPhotoId, "p1");
      assert.equal(oil.selected, true);
      assert.equal(oil.name, "Olive oil");
      assert.equal(oil.gramsText, "13.5");
      assert.equal(oil.baselineGrams, 13.5);
      assert.equal(oil.kcalText, "119");
      assert.equal(oil.fatText, "13.5");
      assert.equal(oil.proteinText, "0");
      assert.equal(oil.carbsText, "0");
      assert.equal(oil.atwaterWarning, undefined);

      const butter = buildHiddenCalorieEditableItem("butter", { id: "hc-2" });
      assert.equal(butter.name, "Butter");
      assert.equal(butter.gramsText, "14.2");
      assert.equal(butter.baselineGrams, 14.2);
      assert.equal(butter.kcalText, "102");
      assert.equal(butter.fatText, "11.5");
      assert.equal(butter.batchPhotoId, undefined);
      assert.equal(butter.atwaterWarning, undefined);

      const sauce = buildHiddenCalorieEditableItem("sauce", { id: "hc-3" });
      assert.equal(sauce.name, "Sauce / dressing");
      assert.equal(sauce.gramsText, "30");
      assert.equal(sauce.baselineGrams, 30);
      assert.equal(sauce.kcalText, "60");
      assert.equal(sauce.proteinText, "0.5");
      assert.equal(sauce.fatText, "4.5");
      assert.equal(sauce.carbsText, "4.5");
      assert.equal(sauce.atwaterWarning, undefined);
    });

    it("applies optional initial scale while keeping unscaled baselineGrams for lossless re-scaling", () => {
      const halfSauce = buildHiddenCalorieEditableItem("sauce", { id: "hc-half", scale: 0.5 });
      assert.equal(halfSauce.gramsText, "15");
      assert.equal(halfSauce.baselineGrams, 30);
      assert.equal(halfSauce.kcalText, "30");

      const fullSauce = applyWholeMealPortionScale([halfSauce], 1)[0]!;
      assert.equal(fullSauce.gramsText, "30");
      assert.equal(fullSauce.kcalText, "60");
    });

    it("picks the first batch photo that has review metadata, skipping failed photos", () => {
      const photos: AiBatchPhoto[] = [
        { id: "p1", imageBase64: "img1", note: "" },
        { id: "p2", imageBase64: "img2", note: "" },
      ];
      const photoMetaById = {
        p2: { photoNumber: 2, mealTitle: "Grilled salmon", imageBase64: "img2" },
      };
      assert.equal(pickDefaultBatchPhotoIdForManualItem(photos, photoMetaById), "p2");
      assert.equal(pickDefaultBatchPhotoIdForManualItem(photos, {}), undefined);
    });
  });

  describe("inline item validation (Spec 0160)", () => {
    it("flags checked items with empty name or <=0g and clears errors when unchecked", () => {
      const rows = buildEditableAiItems(SAMPLE_ITEMS);
      const valid = rows[0]!;
      assert.equal(getEditableAiItemValidationError(valid), null);

      const emptyName = { ...valid, name: "   " };
      assert.equal(getEditableAiItemValidationError(emptyName), "Enter a food name or uncheck item to remove");
      assert.equal(getEditableAiItemValidationError({ ...emptyName, selected: false }), null);

      const zeroGrams = updateEditableItemGrams(valid, "0");
      assert.equal(getEditableAiItemValidationError(zeroGrams), "Enter >0g or uncheck item to remove");
      assert.equal(getEditableAiItemValidationError({ ...zeroGrams, selected: false }), null);

      const negativeGrams = updateEditableItemGrams(valid, "-10");
      assert.equal(getEditableAiItemValidationError(negativeGrams), "Enter >0g or uncheck item to remove");

      const blankGrams = updateEditableItemGrams(valid, "");
      assert.equal(getEditableAiItemValidationError(blankGrams), "Enter >0g or uncheck item to remove");

      assert.equal(
        countInvalidSelectedAiItems([
          valid,
          emptyName,
          zeroGrams,
          { ...zeroGrams, selected: false },
          { ...emptyName, selected: false },
        ]),
        2,
      );
      assert.equal(countInvalidSelectedAiItems([valid]), 0);
    });
  });

  describe("compact review expansion & polish helpers (Spec 0165)", () => {
    it("auto-expands only items with validation errors, Atwater warnings, or low confidence", () => {
      const [highClean, mediumClean] = buildEditableAiItems(SAMPLE_ITEMS);
      assert.ok(highClean && mediumClean);

      assert.equal(shouldAutoExpandEditableAiItem(highClean), false);
      assert.equal(shouldAutoExpandEditableAiItem(mediumClean), false);

      const lowConfidence = { ...highClean, id: "low-1", confidence: "low" as const };
      assert.equal(shouldAutoExpandEditableAiItem(lowConfidence), true);

      const withAtwater = { ...highClean, id: "atwater-1", atwaterWarning: "Calories diverge from macros" };
      assert.equal(shouldAutoExpandEditableAiItem(withAtwater), true);

      const invalidZeroGrams = { ...updateEditableItemGrams(highClean, "0"), id: "zero-1" };
      assert.equal(shouldAutoExpandEditableAiItem(invalidZeroGrams), true);

      const invalidBlankName = { ...highClean, id: "blank-1", name: "   " };
      assert.equal(shouldAutoExpandEditableAiItem(invalidBlankName), true);

      // Unchecked items with 0g or blank name have no validation error -> stay collapsed unless risky
      const uncheckedZeroGrams = { ...invalidZeroGrams, id: "unchecked-zero", selected: false };
      assert.equal(shouldAutoExpandEditableAiItem(uncheckedZeroGrams), false);

      const uncheckedBlankName = { ...invalidBlankName, id: "unchecked-blank", selected: false };
      assert.equal(shouldAutoExpandEditableAiItem(uncheckedBlankName), false);

      // Unchecked low-confidence or Atwater-warning item still returns true
      assert.equal(shouldAutoExpandEditableAiItem({ ...lowConfidence, selected: false }), true);
      assert.equal(shouldAutoExpandEditableAiItem({ ...withAtwater, selected: false }), true);

      // Hidden calorie preset starts trusted/clean -> stays collapsed
      const hiddenOil = buildHiddenCalorieEditableItem("olive_oil", { id: "oil-1" });
      assert.equal(shouldAutoExpandEditableAiItem(hiddenOil), false);

      const initialExpanded = computeInitialExpandedAiItemIds([
        highClean,
        mediumClean,
        lowConfidence,
        withAtwater,
        invalidZeroGrams,
        invalidBlankName,
        uncheckedZeroGrams,
        hiddenOil,
      ]);
      assert.deepEqual(initialExpanded, {
        "low-1": true,
        "atwater-1": true,
        "zero-1": true,
        "blank-1": true,
      });
    });

    it("supports manual expand/collapse while forcing invalid checked items open", () => {
      const [clean] = buildEditableAiItems([SAMPLE_ITEMS[0]!]);
      assert.ok(clean);

      // Clean item: follows expandedById
      assert.equal(isEditableAiItemExpanded(clean, {}), false);
      assert.equal(isEditableAiItemExpanded(clean, { [clean.id]: false }), false);
      assert.equal(isEditableAiItemExpanded(clean, { [clean.id]: true }), true);

      // Low-confidence / Atwater item: can be manually collapsed once reviewed
      const lowConfidence = { ...clean, id: "low-2", confidence: "low" as const };
      assert.equal(isEditableAiItemExpanded(lowConfidence, { "low-2": true }), true);
      assert.equal(isEditableAiItemExpanded(lowConfidence, { "low-2": false }), false);
      assert.equal(isEditableAiItemExpanded(lowConfidence, {}), false);

      const atwater = { ...clean, id: "atw-2", atwaterWarning: "Mismatch" };
      assert.equal(isEditableAiItemExpanded(atwater, { "atw-2": false }), false);

      // Invalid checked items stay expanded even when expandedById is false or empty
      const zeroGrams = { ...updateEditableItemGrams(clean, "0"), id: "bad-grams" };
      assert.equal(isEditableAiItemExpanded(zeroGrams, {}), true);
      assert.equal(isEditableAiItemExpanded(zeroGrams, { "bad-grams": false }), true);

      const blankName = { ...clean, id: "bad-name", name: "" };
      assert.equal(isEditableAiItemExpanded(blankName, { "bad-name": false }), true);

      // Unchecking an invalid item allows it to collapse again
      assert.equal(isEditableAiItemExpanded({ ...zeroGrams, selected: false }, { "bad-grams": false }), false);
    });

    it("reconcileExpandedAiItemIdsOnSelectToggle keeps editor open while typing after re-checking an invalid item", () => {
      const [base] = buildEditableAiItems([
        {
          name: "Eggs",
          estimatedGrams: 100,
          per100g: { kcal: 150, protein: 13, fat: 11, carbs: 1 },
          confidence: "high",
        },
      ]);
      // Clear name -> uncheck -> collapse -> re-check -> type first character
      const uncheckedBlank = { ...base!, name: "", selected: false };
      let expandedById: Record<string, boolean> = {};
      const rechecked = toggleEditableAiItemSelected(uncheckedBlank, 1);
      expandedById = reconcileExpandedAiItemIdsOnSelectToggle(rechecked, expandedById);
      assert.equal(isEditableAiItemExpanded(rechecked, expandedById), true);

      const afterFirstChar = { ...rechecked, name: "E" };
      assert.equal(getEditableAiItemValidationError(afterFirstChar), null);
      assert.equal(isEditableAiItemExpanded(afterFirstChar, expandedById), true);

      // Clean re-check should not force-expand
      const cleanUnchecked = { ...base!, selected: false };
      const cleanRechecked = toggleEditableAiItemSelected(cleanUnchecked, 1);
      const unchanged = reconcileExpandedAiItemIdsOnSelectToggle(cleanRechecked, {});
      assert.equal(isEditableAiItemExpanded(cleanRechecked, unchanged), false);
    });
  });

  describe("review summary thumbnail & edge-state helpers (Spec 0166)", () => {
    describe("pickPrimaryReviewPhoto", () => {
      it("returns the single succeeded photo with storagePhoto dimensions when available", () => {
        const batchPhotos: AiBatchPhoto[] = [
          {
            id: "p1",
            imageBase64: "ai-img-1",
            note: "",
            storagePhoto: {
              imageBase64: "storage-img-1",
              width: 640,
              height: 480,
              mimeType: "image/jpeg",
            },
          },
        ];
        const photoMetaById = {
          p1: { photoNumber: 1, mealTitle: "  Breakfast Plate  ", imageBase64: "meta-img-1" },
        };

        assert.deepEqual(pickPrimaryReviewPhoto(batchPhotos, photoMetaById), {
          id: "p1",
          imageBase64: "meta-img-1",
        });
      });

      it("skips a failed first photo and picks the first succeeded photo in batch order", () => {
        const batchPhotos: AiBatchPhoto[] = [
          { id: "p1", imageBase64: "img-1", note: "" },
          { id: "p2", imageBase64: "img-2", note: "" },
          { id: "p3", imageBase64: "img-3", note: "" },
        ];
        const photoMetaById = {
          p2: { photoNumber: 2, mealTitle: "Grilled Salmon", imageBase64: "meta-img-2" },
          p3: { photoNumber: 3, mealTitle: "Espresso", imageBase64: "meta-img-3" },
        };

        assert.deepEqual(pickPrimaryReviewPhoto(batchPhotos, photoMetaById), {
          id: "p2",
          imageBase64: "meta-img-2",
        });
      });

      it("picks the first succeeded photo in multi-photo batches", () => {
        const batchPhotos: AiBatchPhoto[] = [
          { id: "p1", imageBase64: "img-1", note: "" },
          { id: "p2", imageBase64: "img-2", note: "" },
        ];
        const photoMetaById = {
          p1: { photoNumber: 1, mealTitle: "Tomato Soup", imageBase64: "meta-img-1" },
          p2: { photoNumber: 2, mealTitle: "Grilled Salmon", imageBase64: "meta-img-2" },
        };

        assert.deepEqual(pickPrimaryReviewPhoto(batchPhotos, photoMetaById), {
          id: "p1",
          imageBase64: "meta-img-1",
        });
      });

      it("returns null when no succeeded photo has non-empty imageBase64", () => {
        const batchPhotos: AiBatchPhoto[] = [
          { id: "p1", imageBase64: "", note: "" },
          { id: "p2", imageBase64: "   ", note: "" },
        ];
        assert.equal(pickPrimaryReviewPhoto(batchPhotos, {}), null);
        assert.equal(
          pickPrimaryReviewPhoto(batchPhotos, {
            p1: { photoNumber: 1, mealTitle: "Meal", imageBase64: "  " },
          }),
          null,
        );
        assert.equal(pickPrimaryReviewPhoto([], {}), null);
      });
    });

    describe("getReviewAppendPhotoStatus", () => {
      it("allows appending when batch slots remain and credits are positive or null", () => {
        assert.deepEqual(getReviewAppendPhotoStatus(1, 5), { canAppend: true, unavailableLabel: null });
        assert.deepEqual(getReviewAppendPhotoStatus(4, 1), { canAppend: true, unavailableLabel: null });
        assert.deepEqual(getReviewAppendPhotoStatus(1, null), { canAppend: true, unavailableLabel: null });
      });

      it("returns 5/5 max when batch is full and takes precedence over 0 credits", () => {
        assert.deepEqual(getReviewAppendPhotoStatus(5, 10), {
          canAppend: false,
          unavailableLabel: "5/5 max",
        });
        assert.deepEqual(getReviewAppendPhotoStatus(6, 10), {
          canAppend: false,
          unavailableLabel: "5/5 max",
        });
        assert.deepEqual(getReviewAppendPhotoStatus(5, 0), {
          canAppend: false,
          unavailableLabel: "5/5 max",
        });
      });

      it("returns 0 credits when batch slots remain and credits are exhausted or invalid", () => {
        assert.deepEqual(getReviewAppendPhotoStatus(1, 0), {
          canAppend: false,
          unavailableLabel: "0 credits",
        });
        assert.deepEqual(getReviewAppendPhotoStatus(4, -1), {
          canAppend: false,
          unavailableLabel: "0 credits",
        });
        assert.deepEqual(getReviewAppendPhotoStatus(1, Number.NaN), {
          canAppend: false,
          unavailableLabel: "0 credits",
        });
      });
    });

    describe("formatWholeMealScaleHelper", () => {
      it("returns 'Check an item to scale' for 0, negative, or non-finite counts", () => {
        assert.equal(formatWholeMealScaleHelper(0), "Check an item to scale");
        assert.equal(formatWholeMealScaleHelper(-3), "Check an item to scale");
        assert.equal(formatWholeMealScaleHelper(Number.NaN), "Check an item to scale");
        assert.equal(formatWholeMealScaleHelper(Number.POSITIVE_INFINITY), "Check an item to scale");
      });

      it("returns 'Scales all N' for positive counts and 'Mixed · N items' when isMixed", () => {
        assert.equal(formatWholeMealScaleHelper(1), "Scales all 1");
        assert.equal(formatWholeMealScaleHelper(4), "Scales all 4");
        assert.equal(formatWholeMealScaleHelper(2.9), "Scales all 2");
        assert.equal(formatWholeMealScaleHelper(10, true), "Mixed · 10 items");
        assert.equal(formatWholeMealScaleHelper(1, true), "Mixed · 1 item");
        assert.equal(formatWholeMealScaleHelper(0, true), "Check an item to scale");
      });
    });
  });

  describe("per-photo scaling, custom multiplier, delete/undo & gallery helpers (Spec 0177)", () => {
    describe("parseCustomPortionScale", () => {
      it("parses valid numbers with dot or comma and rounds to 2 decimals", () => {
        assert.equal(parseCustomPortionScale("0.1"), 0.1);
        assert.equal(parseCustomPortionScale("10"), 10);
        assert.equal(parseCustomPortionScale("0.3333"), 0.33);
        assert.equal(parseCustomPortionScale("1,5"), 1.5);
        assert.equal(parseCustomPortionScale("  2,756 "), 2.76);
        assert.equal(parseCustomPortionScale("3"), 3);
      });

      it("rejects empty, non-numeric, and out-of-range inputs", () => {
        for (const raw of ["", "   ", "abc", "0", "0.09", "-1", "10.01", "100", "NaN", "Infinity", "1.5x"]) {
          assert.equal(parseCustomPortionScale(raw), null, `Expected null for "${raw}"`);
        }
      });
    });

    describe("isCustomPortionScale & formatPortionScaleLabel", () => {
      it("distinguishes presets from custom multipliers within epsilon", () => {
        for (const preset of AI_PORTION_SCALE_PRESETS) {
          assert.equal(isCustomPortionScale(preset.value), false);
          assert.equal(formatPortionScaleLabel(preset.value), preset.label);
        }
        assert.equal(isCustomPortionScale(0.5005), false);
        assert.equal(isCustomPortionScale(null), false);
        assert.equal(isCustomPortionScale(Number.NaN), false);

        assert.equal(isCustomPortionScale(0.33), true);
        assert.equal(isCustomPortionScale(3), true);
        assert.equal(formatPortionScaleLabel(0.33), "0.33×");
        assert.equal(formatPortionScaleLabel(3), "3×");
        assert.equal(formatPortionScaleLabel(1.25), "1.25×");
      });
    });

    describe("applyGroupPortionScale", () => {
      it("scales only checked items belonging to the target batchPhotoId losslessly", () => {
        const items = buildMultiPhotoEditableItems([
          { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!] },
          { batchPhotoId: "p2", items: [SAMPLE_ITEMS[0]!] },
        ]);
        // Uncheck second item in p1
        const mixedSelection = [items[0]!, { ...items[1]!, selected: false }, items[2]!];

        const halvedP1 = applyGroupPortionScale(mixedSelection, "p1", 0.5);
        assert.equal(halvedP1[0]?.gramsText, "90");
        assert.equal(halvedP1[0]?.baselineGrams, 180);
        // Unchecked item in p1 untouched
        assert.equal(halvedP1[1], mixedSelection[1]);
        // Other photo group p2 untouched
        assert.equal(halvedP1[2], mixedSelection[2]);

        // Scaling p1 back to 2x uses baselineGrams (180 -> 360) with zero drift
        const doubledP1 = applyGroupPortionScale(halvedP1, "p1", 2);
        assert.equal(doubledP1[0]?.gramsText, "360");
        assert.equal(doubledP1[2]?.gramsText, "180");

        // Invalid multiplier returns shallow copy unchanged
        const invalid = applyGroupPortionScale(doubledP1, "p1", 0);
        assert.deepEqual(invalid, doubledP1);
      });
    });

    describe("deriveUniformGroupScale", () => {
      it("returns the common scale when all photo groups match and null when mixed or empty", () => {
        assert.equal(deriveUniformGroupScale([], {}), null);
        assert.equal(deriveUniformGroupScale(["p1", "p2"], {}), 1);
        assert.equal(deriveUniformGroupScale(["p1", "p2"], { p1: 0.5, p2: 0.5 }), 0.5);
        assert.equal(deriveUniformGroupScale(["p1", "p2"], { p1: 0.5, p2: 1 }), null);
        assert.equal(deriveUniformGroupScale(["p1", "p2"], { p1: 0.5, p2: null }), null);
        assert.equal(deriveUniformGroupScale(["p1"], { p1: 0.33 }), 0.33);
      });
    });

    describe("summarizePhotoGroup", () => {
      it("computes checked count and kcal for a photo group", () => {
        const items = buildEditableAiItems(SAMPLE_ITEMS);
        const full = summarizePhotoGroup(items);
        assert.deepEqual(full, { checkedCount: 2, kcal: 492 });

        const withUnchecked = [{ ...items[0]!, selected: false }, items[1]!];
        assert.deepEqual(summarizePhotoGroup(withUnchecked), { checkedCount: 1, kcal: 195 });

        const allUnchecked = items.map((item) => ({ ...item, selected: false }));
        assert.deepEqual(summarizePhotoGroup(allUnchecked), { checkedCount: 0, kcal: 0 });
      });
    });

    describe("buildUniformGroupScales", () => {
      it("populates both scale maps for all recognized photo IDs including empty groups", () => {
        const result = buildUniformGroupScales(["p1", "p2", "p3"], 2);
        assert.deepEqual(result.groupScales, { p1: 2, p2: 2, p3: 2 });
        assert.deepEqual(result.appliedGroupScales, { p1: 2, p2: 2, p3: 2 });
        assert.equal(deriveUniformGroupScale(["p1", "p2", "p3"], result.groupScales), 2);
      });
    });

    describe("removeEditableAiItemAt & restoreEditableAiItem", () => {
      it("removes an item and restores it at its exact previous index without duplicating", () => {
        const items = buildMultiPhotoEditableItems([
          { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!] },
          { batchPhotoId: "p2", items: [SAMPLE_ITEMS[0]!] },
        ]);

        const missing = removeEditableAiItemAt(items, "non-existent");
        assert.equal(missing.removed, null);
        assert.equal(missing.items.length, 3);

        const { items: afterRemove, removed } = removeEditableAiItemAt(items, items[1]!.id);
        assert.ok(removed);
        assert.equal(removed.index, 1);
        assert.equal(removed.item.id, items[1]!.id);
        assert.deepEqual(
          afterRemove.map((i) => i.id),
          [items[0]!.id, items[2]!.id],
        );

        const restored = restoreEditableAiItem(afterRemove, removed);
        assert.deepEqual(
          restored.map((i) => i.id),
          items.map((i) => i.id),
        );

        // Restoring again does not duplicate
        const deduped = restoreEditableAiItem(restored, removed);
        assert.equal(deduped.length, 3);

        // Restoring when index exceeds current length clamps to end
        const clamped = restoreEditableAiItem([], { item: removed.item, index: 99 });
        assert.deepEqual(
          clamped.map((i) => i.id),
          [removed.item.id],
        );
      });
    });

    describe("buildReviewGalleryPhotos", () => {
      it("orders gallery photos by photoNumber, skips empty base64, and preserves storage dimensions", () => {
        const batchPhotos: AiBatchPhoto[] = [
          {
            id: "p3",
            imageBase64: "img-3",
            note: "",
            storagePhoto: { imageBase64: "s3", width: 800, height: 600, mimeType: "image/jpeg" },
          },
          { id: "p1", imageBase64: "img-1", note: "" },
          { id: "pEmpty", imageBase64: "   ", note: "" },
          { id: "p2", imageBase64: "img-2", note: "" },
        ];
        const photoMetaById = {
          p1: { photoNumber: 1, mealTitle: "Sangria", imageBase64: "meta-1" },
          p2: { photoNumber: 2, mealTitle: "Beef Tacos", imageBase64: "meta-2" },
          p3: { photoNumber: 3, mealTitle: "Chicken Taco", imageBase64: "meta-3" },
        };

        const gallery = buildReviewGalleryPhotos(batchPhotos, photoMetaById);
        assert.deepEqual(
          gallery.map((p) => ({ id: p.id, imageBase64: p.imageBase64, width: p.width, height: p.height })),
          [
            { id: "p1", imageBase64: "meta-1", width: 0, height: 0 },
            { id: "p2", imageBase64: "meta-2", width: 0, height: 0 },
            { id: "p3", imageBase64: "meta-3", width: 800, height: 600 },
          ],
        );
      });
    });
  });

  describe("removeReviewPhoto & restoreReviewPhoto (Spec 0180)", () => {
    function buildThreePhotoState() {
      const batchPhotos: AiBatchPhoto[] = [
        { id: "p1", imageBase64: "img-1", note: "pitcher" },
        { id: "p2", imageBase64: "img-2", note: "tacos" },
        { id: "p3", imageBase64: "img-3", note: "chicken" },
      ];
      const photoMetaById = {
        p1: { photoNumber: 1, mealTitle: "Sangria Pitcher", imageBase64: "meta-1" },
        p2: { photoNumber: 2, mealTitle: "Shredded Beef Tacos", imageBase64: "meta-2" },
        p3: { photoNumber: 3, mealTitle: "Grilled Chicken Taco", imageBase64: "meta-3" },
      };
      const rawItems = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[0]!, SAMPLE_ITEMS[1]!] },
        { batchPhotoId: "p3", items: [SAMPLE_ITEMS[1]!] },
      ]);
      // Scale p2 to 0.5x and uncheck p2's second item, plus edit p2's first item grams
      const scaledItems = applyGroupPortionScale(rawItems, "p2", 0.5);
      const items = [
        scaledItems[0]!,
        updateEditableItemGramsWithBaseline(scaledItems[1]!, "110", 0.5),
        { ...scaledItems[2]!, selected: false },
        scaledItems[3]!,
      ];
      const groupScales: Record<string, number | null> = { p1: 1, p2: 0.5, p3: 1 };
      const appliedGroupScales: Record<string, number> = { p1: 1, p2: 0.5, p3: 1 };

      return { items, batchPhotos, photoMetaById, groupScales, appliedGroupScales };
    }

    it("removes middle photo (2 of 3), re-numbers remaining photos, frees batch slot, cleans scales, and restores cleanly on undo", () => {
      const initial = buildThreePhotoState();
      assert.equal(deriveUniformGroupScale(["p1", "p2", "p3"], initial.groupScales), null);
      assert.equal(remainingBatchPhotoSlots(initial.batchPhotos.length), 2);

      const afterRemove = removeReviewPhoto(initial, "p2");
      assert.ok(afterRemove.removed);
      assert.equal(afterRemove.removed.batchPhotoId, "p2");
      assert.equal(afterRemove.removed.photoNumber, 2);
      assert.equal(afterRemove.removed.mealTitle, "Shredded Beef Tacos");
      assert.equal(afterRemove.removed.batchPhotoIndex, 1);
      assert.equal(afterRemove.removed.photo?.id, "p2");
      assert.equal(afterRemove.removed.photoMeta?.photoNumber, 2);
      assert.equal(afterRemove.removed.groupScale, 0.5);
      assert.equal(afterRemove.removed.appliedGroupScale, 0.5);
      assert.deepEqual(
        afterRemove.removed.removedItems.map((entry) => ({ id: entry.item.id, index: entry.index })),
        [
          { id: initial.items[1]!.id, index: 1 },
          { id: initial.items[2]!.id, index: 2 },
        ],
      );

      // Items of p2 removed; p1 and p3 items remain
      assert.deepEqual(
        afterRemove.items.map((item) => item.id),
        [initial.items[0]!.id, initial.items[3]!.id],
      );
      // batchPhotos drops from 3 to 2 (freeing a batch slot)
      assert.deepEqual(
        afterRemove.batchPhotos.map((p) => p.id),
        ["p1", "p3"],
      );
      assert.equal(remainingBatchPhotoSlots(afterRemove.batchPhotos.length), 3);
      // Photo 3 re-numbers to Photo 2
      assert.equal(afterRemove.photoMetaById.p1?.photoNumber, 1);
      assert.equal(afterRemove.photoMetaById.p2, undefined);
      assert.equal(afterRemove.photoMetaById.p3?.photoNumber, 2);
      // Scales cleaned up; remaining photos are now uniform 1x
      assert.deepEqual(afterRemove.groupScales, { p1: 1, p3: 1 });
      assert.deepEqual(afterRemove.appliedGroupScales, { p1: 1, p3: 1 });
      assert.equal(deriveUniformGroupScale(["p1", "p3"], afterRemove.groupScales), 1);
      // Meal title updated
      assert.equal(afterRemove.mealTitle, "Sangria Pitcher + Grilled Chicken Taco");

      // Edit p1's item before undoing p2 removal to verify edits on other photos are preserved
      const editedAfterRemove = {
        ...afterRemove,
        items: [updateEditableItemGrams(afterRemove.items[0]!, "250"), afterRemove.items[1]!],
      };

      const restored = restoreReviewPhoto(editedAfterRemove, afterRemove.removed);
      // Photo returns at original index
      assert.deepEqual(
        restored.batchPhotos.map((p) => p.id),
        ["p1", "p2", "p3"],
      );
      // Photo numbers restored to 1, 2, 3
      assert.equal(restored.photoMetaById.p1?.photoNumber, 1);
      assert.equal(restored.photoMetaById.p2?.photoNumber, 2);
      assert.equal(restored.photoMetaById.p3?.photoNumber, 3);
      // All removed items return at exact original indices with edits, baseline, and selection preserved
      assert.deepEqual(
        restored.items.map((item) => item.id),
        initial.items.map((item) => item.id),
      );
      assert.equal(restored.items[0]?.gramsText, "250");
      assert.equal(restored.items[1]?.gramsText, "110");
      assert.equal(restored.items[1]?.baselineGrams, 220);
      assert.equal(restored.items[2]?.selected, false);
      // Scales restored
      assert.deepEqual(restored.groupScales, { p1: 1, p2: 0.5, p3: 1 });
      assert.deepEqual(restored.appliedGroupScales, { p1: 1, p2: 0.5, p3: 1 });
      assert.equal(restored.mealTitle, "Sangria Pitcher, Shredded Beef Tacos, Grilled Chicken Taco");
    });

    it("removes first photo (1 of 2), re-numbers remaining photo to 1, and restores both in original order", () => {
      const batchPhotos: AiBatchPhoto[] = [
        { id: "p1", imageBase64: "img-1", note: "" },
        { id: "p2", imageBase64: "img-2", note: "" },
      ];
      const photoMetaById = {
        p1: { photoNumber: 1, mealTitle: "Tomato soup", imageBase64: "meta-1" },
        p2: { photoNumber: 2, mealTitle: "Grilled salmon", imageBase64: "meta-2" },
      };
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "p1", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "p2", items: [SAMPLE_ITEMS[1]!] },
      ]);
      const state = {
        items,
        batchPhotos,
        photoMetaById,
        groupScales: { p1: null, p2: 1.5 } as Record<string, number | null>,
        appliedGroupScales: { p1: 1, p2: 1.5 },
      };

      const afterRemove = removeReviewPhoto(state, "p1");
      assert.ok(afterRemove.removed);
      assert.equal(afterRemove.removed.photoNumber, 1);
      assert.equal(afterRemove.removed.batchPhotoIndex, 0);
      assert.equal(afterRemove.removed.groupScale, null);
      assert.deepEqual(
        afterRemove.batchPhotos.map((p) => p.id),
        ["p2"],
      );
      assert.equal(afterRemove.photoMetaById.p2?.photoNumber, 1);
      assert.equal(afterRemove.mealTitle, "Grilled salmon");

      const restored = restoreReviewPhoto(afterRemove, afterRemove.removed);
      assert.deepEqual(
        restored.batchPhotos.map((p) => p.id),
        ["p1", "p2"],
      );
      assert.equal(restored.photoMetaById.p1?.photoNumber, 1);
      assert.equal(restored.photoMetaById.p2?.photoNumber, 2);
      assert.deepEqual(
        restored.items.map((item) => item.id),
        items.map((item) => item.id),
      );
      assert.deepEqual(restored.groupScales, { p1: null, p2: 1.5 });
      assert.deepEqual(restored.appliedGroupScales, { p1: 1, p2: 1.5 });
      assert.equal(restored.mealTitle, "Tomato soup + Grilled salmon");
    });

    it("returns removed: null without mutating state for an unknown batchPhotoId", () => {
      const initial = buildThreePhotoState();
      const result = removeReviewPhoto(initial, "does-not-exist");

      assert.equal(result.removed, null);
      assert.deepEqual(result.items, initial.items);
      assert.deepEqual(result.batchPhotos, initial.batchPhotos);
      assert.deepEqual(result.photoMetaById, initial.photoMetaById);
      assert.deepEqual(result.groupScales, initial.groupScales);
      assert.deepEqual(result.appliedGroupScales, initial.appliedGroupScales);
      assert.equal(result.mealTitle, "Sangria Pitcher, Shredded Beef Tacos, Grilled Chicken Taco");
      // Shallow copies, not the same references
      assert.notEqual(result.items, initial.items);
      assert.notEqual(result.batchPhotos, initial.batchPhotos);
      assert.notEqual(result.photoMetaById, initial.photoMetaById);
    });

    it("is idempotent when restoreReviewPhoto is called after photo and items already exist", () => {
      const initial = buildThreePhotoState();
      const afterRemove = removeReviewPhoto(initial, "p2");
      assert.ok(afterRemove.removed);

      const restoredOnce = restoreReviewPhoto(afterRemove, afterRemove.removed);
      const restoredTwice = restoreReviewPhoto(restoredOnce, afterRemove.removed);

      assert.deepEqual(restoredTwice.batchPhotos, restoredOnce.batchPhotos);
      assert.deepEqual(restoredTwice.photoMetaById, restoredOnce.photoMetaById);
      assert.deepEqual(restoredTwice.items, restoredOnce.items);
      assert.deepEqual(restoredTwice.groupScales, restoredOnce.groupScales);
      assert.deepEqual(restoredTwice.appliedGroupScales, restoredOnce.appliedGroupScales);
      assert.equal(restoredTwice.mealTitle, restoredOnce.mealTitle);
    });

    it("excludes the removed photo from collectSelectedBatchStoragePhotos", () => {
      const initial = buildThreePhotoState();
      const withStorage = {
        ...initial,
        batchPhotos: initial.batchPhotos.map((p) => ({
          ...p,
          storagePhoto: {
            imageBase64: `stored-${p.id}`,
            mimeType: "image/jpeg" as const,
            width: 800,
            height: 600,
            sizeBytes: 1234,
          },
        })),
      };

      const afterRemove = removeReviewPhoto(withStorage, "p2");
      const storagePhotos = collectSelectedBatchStoragePhotos(afterRemove.items, afterRemove.batchPhotos);
      assert.deepEqual(Object.keys(storagePhotos).sort(), ["p1", "p3"]);
      assert.equal(storagePhotos.p2, undefined);
    });

    it("preserves batch-position numbering and failedPhotos indices on remove + retry merge (failed photo first)", () => {
      const batchPhotos: AiBatchPhoto[] = [
        { id: "pA", imageBase64: "img-a", note: "" },
        { id: "pB", imageBase64: "img-b", note: "" },
        { id: "pC", imageBase64: "img-c", note: "" },
      ];
      const photoMetaById = {
        pB: { photoNumber: 2, mealTitle: "Tacos", imageBase64: "meta-b" },
        pC: { photoNumber: 3, mealTitle: "Salad", imageBase64: "meta-c" },
      };
      const failedPhotos = [{ photo: batchPhotos[0]!, index: 0, reason: "error" as const, message: "Timeout" }];
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "pB", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "pC", items: [SAMPLE_ITEMS[1]!] },
      ]);

      const afterRemove = removeReviewPhoto(
        {
          items,
          batchPhotos,
          photoMetaById,
          failedPhotos,
          groupScales: { pB: 1, pC: 1 },
          appliedGroupScales: { pB: 1, pC: 1 },
        },
        "pB",
      );

      assert.deepEqual(
        afterRemove.batchPhotos.map((p) => p.id),
        ["pA", "pC"],
      );
      // pA is failed at index 0 (Photo 1); pC must be Photo 2 (not Photo 1)
      assert.equal(afterRemove.failedPhotos[0]?.index, 0);
      assert.equal(afterRemove.photoMetaById.pC?.photoNumber, 2);

      // Retrying pA at its failed index (0) produces unique photo numbers 1 and 2
      const retried = mergeBatchRecognitionResults({
        batchPhotos: afterRemove.batchPhotos,
        newlyRecognized: [
          {
            batchPhotoId: afterRemove.failedPhotos[0]!.photo.id,
            photoNumber: afterRemove.failedPhotos[0]!.index + 1,
            mealTitle: "Soup",
            imageBase64: "meta-a",
            items: [SAMPLE_ITEMS[0]!],
            warnings: [],
          },
        ],
        failedPhotos: [],
        existing: {
          items: afterRemove.items,
          warnings: [],
          photoMetaById: afterRemove.photoMetaById,
          batchPhotos: afterRemove.batchPhotos,
        },
      });
      assert.equal(retried.photoMetaById.pA?.photoNumber, 1);
      assert.equal(retried.photoMetaById.pC?.photoNumber, 2);
    });

    it("updates failedPhotos index and restores original numbering on undo when removing a photo before a failed photo", () => {
      const batchPhotos: AiBatchPhoto[] = [
        { id: "pA", imageBase64: "img-a", note: "" },
        { id: "pB", imageBase64: "img-b", note: "" },
        { id: "pC", imageBase64: "img-c", note: "" },
      ];
      const photoMetaById = {
        pA: { photoNumber: 1, mealTitle: "Soup", imageBase64: "meta-a" },
        pC: { photoNumber: 3, mealTitle: "Salad", imageBase64: "meta-c" },
      };
      const failedPhotos = [{ photo: batchPhotos[1]!, index: 1, reason: "error" as const, message: "Timeout" }];
      const items = buildMultiPhotoEditableItems([
        { batchPhotoId: "pA", items: [SAMPLE_ITEMS[0]!] },
        { batchPhotoId: "pC", items: [SAMPLE_ITEMS[1]!] },
      ]);

      const afterRemove = removeReviewPhoto(
        {
          items,
          batchPhotos,
          photoMetaById,
          failedPhotos,
          groupScales: { pA: 1, pC: 1 },
          appliedGroupScales: { pA: 1, pC: 1 },
        },
        "pA",
      );
      assert.ok(afterRemove.removed);
      assert.deepEqual(
        afterRemove.batchPhotos.map((p) => p.id),
        ["pB", "pC"],
      );
      // pB moved from index 1 -> 0 (Photo 1); pC moved from Photo 3 -> Photo 2
      assert.equal(afterRemove.failedPhotos[0]?.index, 0);
      assert.equal(afterRemove.photoMetaById.pC?.photoNumber, 2);

      // Undo restores pA=1, pB failed at index 1 (Photo 2), pC=3
      const restored = restoreReviewPhoto(afterRemove, afterRemove.removed);
      assert.deepEqual(
        restored.batchPhotos.map((p) => p.id),
        ["pA", "pB", "pC"],
      );
      assert.equal(restored.photoMetaById.pA?.photoNumber, 1);
      assert.equal(restored.failedPhotos[0]?.index, 1);
      assert.equal(restored.photoMetaById.pC?.photoNumber, 3);
    });
  });
});
