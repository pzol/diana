import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseManualWeightKg } from "../../lib/weightSync";
import {
  createInitialAddFoodModalState,
  resolveCloseAddFoodModalState,
  resolveOpenAddFoodModalState,
} from "../../store/addFoodModalStoreCore";
import {
  closeQuickAddMenu,
  consumeShoppingAddItemRequest,
  getQuickAddMenuSnapshot,
  openQuickAddMenu,
  requestOpenShoppingAddItem,
} from "../../store/quickAddMenuStore";
import { buildQuickAddMenuSections } from "./quickAddMenuHelpers";

describe("buildQuickAddMenuSections", () => {
  it("includes all 11 items across 3 sections in exact order when native, OCR, and bowel are enabled", () => {
    const sections = buildQuickAddMenuSections({
      isWeb: false,
      ocrSupported: true,
      showBowelTracking: true,
    });

    assert.deepEqual(
      sections.map((section) => ({
        id: section.id,
        title: section.title,
        itemIds: section.items.map((item) => item.id),
      })),
      [
        {
          id: "food-log",
          title: "Food Log",
          itemIds: ["food", "ai-photo", "barcode", "quick-add", "custom-food", "scan-label"],
        },
        {
          id: "body-health",
          title: "Body & Health",
          itemIds: ["weight", "bowel"],
        },
        {
          id: "prep",
          title: "Prep",
          itemIds: ["shopping-item", "saved-meal", "recipe"],
        },
      ],
    );

    const totalItems = sections.reduce((sum, section) => sum + section.items.length, 0);
    assert.equal(totalItems, 11);
  });

  it("omits ai-photo on web", () => {
    const sections = buildQuickAddMenuSections({
      isWeb: true,
      ocrSupported: true,
      showBowelTracking: true,
    });

    const foodLog = sections.find((section) => section.id === "food-log");
    assert.ok(foodLog);
    assert.deepEqual(
      foodLog.items.map((item) => item.id),
      ["food", "barcode", "quick-add", "custom-food", "scan-label"],
    );
  });

  it("omits scan-label when ocrSupported is false", () => {
    const sections = buildQuickAddMenuSections({
      isWeb: false,
      ocrSupported: false,
      showBowelTracking: true,
    });

    const foodLog = sections.find((section) => section.id === "food-log");
    assert.ok(foodLog);
    assert.deepEqual(
      foodLog.items.map((item) => item.id),
      ["food", "ai-photo", "barcode", "quick-add", "custom-food"],
    );
  });

  it("omits bowel when showBowelTracking is false while keeping weight", () => {
    const sections = buildQuickAddMenuSections({
      isWeb: false,
      ocrSupported: true,
      showBowelTracking: false,
    });

    const bodyHealth = sections.find((section) => section.id === "body-health");
    assert.ok(bodyHealth);
    assert.deepEqual(
      bodyHealth.items.map((item) => item.id),
      ["weight"],
    );
  });
});

describe("parseManualWeightKg", () => {
  it("parses dot and comma decimals with optional surrounding whitespace", () => {
    assert.deepEqual(parseManualWeightKg("78.4"), { ok: true, weightKg: 78.4 });
    assert.deepEqual(parseManualWeightKg("78,4"), { ok: true, weightKg: 78.4 });
    assert.deepEqual(parseManualWeightKg("  78,4  "), { ok: true, weightKg: 78.4 });
  });

  it("accepts inclusive boundary values 20 and 400", () => {
    assert.deepEqual(parseManualWeightKg("20"), { ok: true, weightKg: 20 });
    assert.deepEqual(parseManualWeightKg("400"), { ok: true, weightKg: 400 });
  });

  it("rejects out-of-range, empty, and non-numeric values", () => {
    const expected = { ok: false, error: "Enter a valid weight between 20 and 400 kg." };
    assert.deepEqual(parseManualWeightKg("19.9"), expected);
    assert.deepEqual(parseManualWeightKg("400.1"), expected);
    assert.deepEqual(parseManualWeightKg(""), expected);
    assert.deepEqual(parseManualWeightKg("   "), expected);
    assert.deepEqual(parseManualWeightKg("abc"), expected);
    assert.deepEqual(parseManualWeightKg("78.4kg"), expected);
    assert.deepEqual(parseManualWeightKg("78,4,2"), expected);
    assert.deepEqual(parseManualWeightKg("Infinity"), expected);
  });
});

describe("quickAddMenuStore", () => {
  it("opens/closes menu and handles shopping add-item requests, stale consumes, and repeat requests", () => {
    closeQuickAddMenu();
    assert.equal(getQuickAddMenuSnapshot().visible, false);

    openQuickAddMenu();
    assert.equal(getQuickAddMenuSnapshot().visible, true);
    closeQuickAddMenu();
    assert.equal(getQuickAddMenuSnapshot().visible, false);

    requestOpenShoppingAddItem();
    const firstId = getQuickAddMenuSnapshot().shoppingAddItemRequestId;
    assert.ok(firstId > 0);

    // Stale ID does not clear the active request.
    consumeShoppingAddItemRequest(firstId - 1);
    assert.equal(getQuickAddMenuSnapshot().shoppingAddItemRequestId, firstId);

    // Matching ID consumes the request.
    consumeShoppingAddItemRequest(firstId);
    assert.equal(getQuickAddMenuSnapshot().shoppingAddItemRequestId, 0);

    // Repeat request produces a strictly greater ID.
    requestOpenShoppingAddItem();
    const secondId = getQuickAddMenuSnapshot().shoppingAddItemRequestId;
    assert.ok(secondId > firstId);
    consumeShoppingAddItemRequest(secondId);
    assert.equal(getQuickAddMenuSnapshot().shoppingAddItemRequestId, 0);
  });
});

describe("addFoodModalStoreCore", () => {
  it("resets initialMode and initialOpenLabelScanner on plain open after custom/OCR opens", () => {
    let state = createInitialAddFoodModalState(new Date("2026-12-30T12:00:00Z"));
    state = resolveOpenAddFoodModalState(state, {
      date: "2026-12-30",
      hour: 12,
      selectedDate: "2026-12-30",
      options: { initialOpenLabelScanner: true },
    });
    assert.equal(state.visible, true);
    assert.equal(state.initialMode, "custom");
    assert.equal(state.initialOpenLabelScanner, true);

    state = resolveCloseAddFoodModalState(state);
    assert.equal(state.visible, false);
    assert.equal(state.initialMode, "search");
    assert.equal(state.initialOpenLabelScanner, false);

    state = resolveOpenAddFoodModalState(state, {
      date: "2026-12-30",
      hour: 12,
      selectedDate: "2026-12-30",
      options: { initialMode: "quick" },
    });
    assert.equal(state.initialMode, "quick");

    // Plain single-tap open resets to search without leftover mode or scanner flags.
    state = resolveOpenAddFoodModalState(state, {
      date: "2026-12-30",
      hour: 12,
      selectedDate: "2026-12-30",
    });
    assert.equal(state.visible, true);
    assert.equal(state.initialMode, "search");
    assert.equal(state.initialOpenLabelScanner, false);
    assert.equal(state.initialOpenScanner, false);
    assert.equal(state.initialOpenAiPhoto, false);
  });
});
