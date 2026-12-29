import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DASHBOARD_CARD_IDS,
  DEFAULT_DASHBOARD_CARD_ORDER,
  DEFAULT_DASHBOARD_LAYOUT,
  DashboardCardIdSchema,
  DashboardLayoutSchema,
  formatDashboardLayoutSubtitle,
  isDefaultDashboardLayout,
  moveDashboardCard,
  normalizeDashboardLayout,
  reorderDashboardCards,
  setDashboardCardVisible,
  type DashboardLayout,
} from "./dashboardLayout";

describe("dashboardLayout contracts", () => {
  test("exports all 10 card IDs in default order and validates schemas", () => {
    assert.deepEqual(DASHBOARD_CARD_IDS, [
      "today_macros",
      "weekly_review",
      "weight_trend",
      "activity",
      "dynamic_tdee",
      "goal_plan",
      "calorie_ema",
      "weekly_macros",
      "alcohol_trend",
      "bowel_trend",
    ]);
    assert.equal(DEFAULT_DASHBOARD_CARD_ORDER, DASHBOARD_CARD_IDS);
    assert.equal(DEFAULT_DASHBOARD_LAYOUT.order.length, 10);
    assert.deepEqual(DEFAULT_DASHBOARD_LAYOUT.hidden, []);

    assert.equal(DashboardCardIdSchema.safeParse("today_macros").success, true);
    assert.equal(DashboardCardIdSchema.safeParse("unknown_card").success, false);

    assert.equal(DashboardLayoutSchema.safeParse(DEFAULT_DASHBOARD_LAYOUT).success, true);
    assert.equal(DashboardLayoutSchema.safeParse({ order: ["unknown_card"], hidden: [] }).success, false);
  });

  test("normalizeDashboardLayout returns fresh default copy for non-objects", () => {
    for (const input of [null, undefined, "string", 42, true, ["today_macros"]]) {
      const result = normalizeDashboardLayout(input);
      assert.deepEqual(result, DEFAULT_DASHBOARD_LAYOUT);
      assert.notEqual(result, DEFAULT_DASHBOARD_LAYOUT);
      assert.notEqual(result.order, DEFAULT_DASHBOARD_LAYOUT.order);
      assert.notEqual(result.hidden, DEFAULT_DASHBOARD_LAYOUT.hidden);
    }
  });

  test("normalizeDashboardLayout deduplicates, strips unknown IDs, and appends missing defaults", () => {
    const result = normalizeDashboardLayout({
      order: ["weight_trend", "unknown_card", 123, "today_macros", "weight_trend", null],
      hidden: ["bowel_trend", "unknown_card", "today_macros", "bowel_trend", 99],
    });

    assert.deepEqual(result.order, [
      "weight_trend",
      "today_macros",
      "weekly_review",
      "activity",
      "dynamic_tdee",
      "goal_plan",
      "calorie_ema",
      "weekly_macros",
      "alcohol_trend",
      "bowel_trend",
    ]);
    assert.deepEqual(result.hidden, ["today_macros", "bowel_trend"]);
  });

  test("normalizeDashboardLayout handles partial objects and non-array fields", () => {
    assert.deepEqual(normalizeDashboardLayout({}), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(normalizeDashboardLayout({ order: "invalid", hidden: 123 }), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(normalizeDashboardLayout({ hidden: ["goal_plan"] }), {
      order: [...DEFAULT_DASHBOARD_CARD_ORDER],
      hidden: ["goal_plan"],
    });
  });

  test("setDashboardCardVisible toggles visibility without mutating input", () => {
    const initial: DashboardLayout = {
      order: [...DEFAULT_DASHBOARD_CARD_ORDER],
      hidden: [],
    };

    const hiddenOnce = setDashboardCardVisible(initial, "dynamic_tdee", false);
    assert.deepEqual(initial.hidden, []);
    assert.deepEqual(hiddenOnce.hidden, ["dynamic_tdee"]);

    const hiddenTwice = setDashboardCardVisible(hiddenOnce, "dynamic_tdee", false);
    assert.deepEqual(hiddenTwice.hidden, ["dynamic_tdee"]);

    const hiddenTwo = setDashboardCardVisible(hiddenTwice, "weekly_review", false);
    assert.deepEqual(hiddenTwo.hidden, ["weekly_review", "dynamic_tdee"]);

    const shownAgain = setDashboardCardVisible(hiddenTwo, "dynamic_tdee", true);
    assert.deepEqual(shownAgain.hidden, ["weekly_review"]);

    const shownNoOp = setDashboardCardVisible(shownAgain, "today_macros", true);
    assert.deepEqual(shownNoOp.hidden, ["weekly_review"]);
  });

  test("reorderDashboardCards moves cards and ignores out-of-bounds or equal indices", () => {
    const movedDown = reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, 0, 2);
    assert.deepEqual(movedDown.order.slice(0, 4), ["weekly_review", "weight_trend", "today_macros", "activity"]);

    const movedUp = reorderDashboardCards(movedDown, 2, 0);
    assert.deepEqual(movedUp.order, [...DEFAULT_DASHBOARD_CARD_ORDER]);

    // No-op cases
    assert.deepEqual(reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, 3, 3), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, -1, 2), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, 0, 10), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, 1.5, 2), DEFAULT_DASHBOARD_LAYOUT);
    assert.deepEqual(reorderDashboardCards(DEFAULT_DASHBOARD_LAYOUT, 0, Number.NaN), DEFAULT_DASHBOARD_LAYOUT);
  });

  test("reorderDashboardCards keeps hidden cards ordered consistently with order", () => {
    const withHidden = setDashboardCardVisible(
      setDashboardCardVisible(DEFAULT_DASHBOARD_LAYOUT, "today_macros", false),
      "weight_trend",
      false,
    );
    assert.deepEqual(withHidden.hidden, ["today_macros", "weight_trend"]);

    const reordered = reorderDashboardCards(withHidden, 2, 0);
    assert.equal(reordered.order[0], "weight_trend");
    assert.deepEqual(reordered.hidden, ["weight_trend", "today_macros"]);
  });

  test("moveDashboardCard shifts one slot and is a no-op at boundaries", () => {
    const upAtTop = moveDashboardCard(DEFAULT_DASHBOARD_LAYOUT, "today_macros", "up");
    assert.deepEqual(upAtTop.order, [...DEFAULT_DASHBOARD_CARD_ORDER]);

    const downAtBottom = moveDashboardCard(DEFAULT_DASHBOARD_LAYOUT, "bowel_trend", "down");
    assert.deepEqual(downAtBottom.order, [...DEFAULT_DASHBOARD_CARD_ORDER]);

    const movedDown = moveDashboardCard(DEFAULT_DASHBOARD_LAYOUT, "today_macros", "down");
    assert.deepEqual(movedDown.order.slice(0, 3), ["weekly_review", "today_macros", "weight_trend"]);

    const movedBackUp = moveDashboardCard(movedDown, "today_macros", "up");
    assert.deepEqual(movedBackUp.order, [...DEFAULT_DASHBOARD_CARD_ORDER]);
  });

  test("isDefaultDashboardLayout detects default vs customized layouts", () => {
    assert.equal(isDefaultDashboardLayout(DEFAULT_DASHBOARD_LAYOUT), true);
    assert.equal(isDefaultDashboardLayout(normalizeDashboardLayout({})), true);

    const hiddenCard = setDashboardCardVisible(DEFAULT_DASHBOARD_LAYOUT, "activity", false);
    assert.equal(isDefaultDashboardLayout(hiddenCard), false);

    const reordered = moveDashboardCard(DEFAULT_DASHBOARD_LAYOUT, "today_macros", "down");
    assert.equal(isDefaultDashboardLayout(reordered), false);
  });

  test("formatDashboardLayoutSubtitle formats default, hidden-only, and custom-order states", () => {
    assert.equal(formatDashboardLayoutSubtitle(DEFAULT_DASHBOARD_LAYOUT), "Default layout · All 10 cards");

    const threeHidden = setDashboardCardVisible(
      setDashboardCardVisible(
        setDashboardCardVisible(DEFAULT_DASHBOARD_LAYOUT, "alcohol_trend", false),
        "bowel_trend",
        false,
      ),
      "goal_plan",
      false,
    );
    assert.equal(formatDashboardLayoutSubtitle(threeHidden), "7 of 10 cards shown");

    const allHidden = DASHBOARD_CARD_IDS.reduce(
      (acc, id) => setDashboardCardVisible(acc, id, false),
      DEFAULT_DASHBOARD_LAYOUT,
    );
    assert.equal(formatDashboardLayoutSubtitle(allHidden), "0 of 10 cards shown");

    const customOrderAllVisible = moveDashboardCard(DEFAULT_DASHBOARD_LAYOUT, "weight_trend", "up");
    assert.equal(formatDashboardLayoutSubtitle(customOrderAllVisible), "10 of 10 cards · Custom order");

    const customOrderAndHidden = setDashboardCardVisible(customOrderAllVisible, "weekly_review", false);
    assert.equal(formatDashboardLayoutSubtitle(customOrderAndHidden), "9 of 10 cards · Custom order");
  });
});
