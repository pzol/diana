import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCompleteStarterWeekPlan,
  cloneWeekPlanForCleanReuse,
  computeFitToGoalPlan,
  createEmptyWeekPlan,
  getWeekDateKeys,
  resolveWeekDayMeals,
  shiftDateKey,
  WeekPlanMealSnapshotSchema,
  type DateKey,
  type FoodEntry,
  type Recipe,
  type WeekPlan,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import {
  applyLibraryMealToWeekPlan,
  applyUnifiedMealSaveToPlan,
  bundleToWeekPlanMealSnapshot,
  computeFitToGoalEligibility,
  findNextFreeSnackHour,
  formatConciseWeekRange,
  formatKcalNbsp,
  getNextFreeWeekKey,
  groupPlansForMyPlansList,
  isExternalPlannedEntry,
  matchesMealPickerQuery,
  mergePendingManualReplacements,
  pluralizeSlotLabel,
  recipeToWeekPlanMealSnapshot,
  resolveLibraryTargetSlot,
  slotIdForTypicalHour,
  sortMealPickerBundlesByHour,
  STARTER_BREAKFAST_MEALS,
} from "./weekPlanUiHelpers";

function makeBreakfastDraft(weekKey: DateKey, meal: WeekPlanMealSnapshot, nowIso?: string): WeekPlan {
  const plan = createEmptyWeekPlan(weekKey, nowIso);
  plan.isDraft = true;
  plan.slots[0]!.rules.push({
    id: `rule:breakfast:${meal.id}`,
    meal,
    days: [0, 1, 2, 3, 4, 5, 6],
  });
  return plan;
}

function makeBundle(overrides?: Partial<FrequentMealBundle>): FrequentMealBundle {
  return {
    id: "bundle-1",
    signature: "sig-1",
    saved: true,
    savedMealId: "saved-1",
    title: "Skyr Bowl",
    typicalHour: 8,
    timesLogged: 5,
    lastLoggedDate: "2026-12-28",
    totals: { kcal: 320, protein: 30, fat: 4, carbs: 40 },
    items: [
      {
        foodId: "skyr-1",
        name: "Skyr naturalny",
        source: "polish-staples",
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 200,
        totalGrams: 200,
        kcal: 130,
        protein: 24,
        fat: 0.4,
        carbs: 8,
      },
      {
        foodId: "oats-1",
        name: "Płatki owsiane",
        source: "polish-staples",
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 50,
        totalGrams: 50,
        kcal: 190,
        protein: 6,
        fat: 3.6,
        carbs: 32,
      },
    ],
    ...overrides,
  };
}

function makeLoggedEntry(overrides?: Partial<FoodEntry>): FoodEntry {
  return {
    id: "e-1",
    date: "2026-12-22",
    hour: 8,
    status: "eaten",
    foodId: "skyr-1",
    name: "Skyr naturalny",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 200,
    totalGrams: 200,
    kcal: 130,
    protein: 24,
    fat: 0.4,
    carbs: 8,
    loggedAt: "2026-12-22T08:05:00.000Z",
    ...overrides,
  };
}

describe("weekPlanUiHelpers", () => {
  describe("bundleToWeekPlanMealSnapshot", () => {
    it("maps saved and frequent bundles into valid WeekPlanMealSnapshot records", () => {
      const savedSnap = bundleToWeekPlanMealSnapshot(makeBundle({ saved: true, savedMealId: "sm-99" }));
      assert.equal(savedSnap.sourceKind, "saved-meal");
      assert.equal(savedSnap.sourceId, "sm-99");
      assert.equal(savedSnap.baseKcal, 320);
      assert.equal(savedSnap.baseProtein, 30);
      assert.equal(savedSnap.items.length, 2);
      assert.ok(WeekPlanMealSnapshotSchema.safeParse(savedSnap).success);

      const frequentSnap = bundleToWeekPlanMealSnapshot(makeBundle({ saved: false, savedMealId: undefined }));
      assert.equal(frequentSnap.sourceKind, "frequent-meal");
      assert.equal(frequentSnap.sourceId, "bundle-1");
    });

    it("preserves aiRecognized on mapped meal items", () => {
      const base = makeBundle();
      const withAi = makeBundle({
        items: [{ ...base.items[0]!, aiRecognized: true }, base.items[1]!],
      });
      const snap = bundleToWeekPlanMealSnapshot(withAi);
      assert.equal(snap.items[0]?.aiRecognized, true);
      assert.equal(snap.items[1]?.aiRecognized, undefined);
      assert.ok(WeekPlanMealSnapshotSchema.safeParse(snap).success);
    });
  });

  describe("recipeToWeekPlanMealSnapshot", () => {
    it("snapshots standard recipe ingredients scaled to plannedServings and preserves serving counts", () => {
      const recipe: Recipe = {
        kind: "standard",
        id: "rec-chicken",
        name: "Kurczak z ryżem",
        servingsCount: 4,
        servingLabel: "portion",
        updatedAt: "2026-12-20T10:00:00.000Z",
        ingredients: [
          {
            id: "ing-1",
            foodId: "chicken",
            name: "Pierś z kurczaka",
            source: "polish-staples",
            per100g: { kcal: 120, protein: 23, fat: 2.5, carbs: 0 },
            grams: 600,
          },
          {
            id: "ing-2",
            foodId: "rice",
            name: "Ryż basmati",
            source: "polish-staples",
            per100g: { kcal: 350, protein: 8, fat: 1, carbs: 78 },
            grams: 400,
          },
        ],
      };

      const snap = recipeToWeekPlanMealSnapshot(recipe, 1);
      assert.equal(snap.sourceKind, "recipe");
      assert.equal(snap.sourceId, "rec-chicken");
      assert.equal(snap.recipeServingsTotal, 4);
      assert.equal(snap.recipePlannedServings, 1);
      assert.equal(snap.items.length, 2);
      assert.equal(snap.items[0]?.totalGrams, 150);
      assert.equal(snap.items[1]?.totalGrams, 100);
      assert.equal(snap.baseKcal, 530);
      assert.ok(WeekPlanMealSnapshotSchema.safeParse(snap).success);

      const doubleSnap = recipeToWeekPlanMealSnapshot(recipe, 2);
      assert.equal(doubleSnap.recipePlannedServings, 2);
      assert.equal(doubleSnap.items[0]?.totalGrams, 300);
      assert.equal(doubleSnap.baseKcal, 1060);
    });
  });

  describe("STARTER_BREAKFAST_MEALS", () => {
    it("provides 2-3 schema-valid starter breakfasts", () => {
      assert.ok(STARTER_BREAKFAST_MEALS.length >= 2 && STARTER_BREAKFAST_MEALS.length <= 3);
      for (const meal of STARTER_BREAKFAST_MEALS) {
        assert.equal(meal.sourceKind, "starter");
        assert.ok(meal.baseKcal > 250);
        assert.ok(WeekPlanMealSnapshotSchema.safeParse(meal).success);
      }
    });
  });

  describe("findNextFreeSnackHour & matchesMealPickerQuery", () => {
    it("picks an unused snack hour and matches Polish diacritics", () => {
      const plan = createEmptyWeekPlan("2026-12-28");
      assert.equal(findNextFreeSnackHour(plan.slots), 16);
      assert.equal(matchesMealPickerQuery(STARTER_BREAKFAST_MEALS[0]!, "platki"), true);
      assert.equal(matchesMealPickerQuery(STARTER_BREAKFAST_MEALS[0]!, "kurczak"), false);
    });
  });

  describe("pluralizeSlotLabel & slotIdForTypicalHour", () => {
    it("pluralizes meal slot labels properly (L21)", () => {
      assert.equal(pluralizeSlotLabel("Lunch"), "lunches");
      assert.equal(pluralizeSlotLabel("Breakfast"), "breakfasts");
      assert.equal(pluralizeSlotLabel("Dinner"), "dinners");
      assert.equal(pluralizeSlotLabel("Snack"), "snacks");
      assert.equal(pluralizeSlotLabel("Brunch"), "brunches");
      assert.equal(pluralizeSlotLabel(""), "");
    });

    it("maps typical hours to breakfast, lunch, dinner, or null for snack hours", () => {
      assert.equal(slotIdForTypicalHour(8), "breakfast");
      assert.equal(slotIdForTypicalHour(13), "lunch");
      assert.equal(slotIdForTypicalHour(18), "dinner");
      assert.equal(slotIdForTypicalHour(16), null);
      assert.equal(slotIdForTypicalHour(23), null);
      assert.equal(slotIdForTypicalHour(3), null);
    });
  });

  describe("isExternalPlannedEntry", () => {
    it("identifies manual, other-week, and orphan-slot planned entries as external", () => {
      const plan = createEmptyWeekPlan("2026-12-28");
      const owned = makeLoggedEntry({
        status: "planned",
        date: "2026-12-29",
        planWeekKey: "2026-12-28",
        planSlotId: "breakfast",
      });
      const manual = makeLoggedEntry({ status: "planned", date: "2026-12-29" });
      const otherWeek = makeLoggedEntry({
        status: "planned",
        date: "2026-12-29",
        planWeekKey: "2026-12-21",
        planSlotId: "breakfast",
      });
      const missingSlot = makeLoggedEntry({
        status: "planned",
        date: "2026-12-29",
        planWeekKey: "2026-12-28",
        planSlotId: "snack-16",
      });
      const eaten = makeLoggedEntry({ status: "eaten", date: "2026-12-29" });

      assert.equal(isExternalPlannedEntry(owned, plan), false);
      assert.equal(isExternalPlannedEntry(manual, plan), true);
      assert.equal(isExternalPlannedEntry(otherWeek, plan), true);
      assert.equal(isExternalPlannedEntry(missingSlot, plan), true);
      assert.equal(isExternalPlannedEntry(eaten, plan), false);
      assert.equal(isExternalPlannedEntry(owned, null), true);
    });
  });

  describe("Library routing helpers", () => {
    it("routes day or week Library meals into WeekPlan", () => {
      const empty = createEmptyWeekPlan("2026-12-28");

      const withDay = applyLibraryMealToWeekPlan(empty, makeBundle({ typicalHour: 8 }), {
        kind: "day",
        dateKey: "2026-12-29",
      });
      assert.equal(resolveWeekDayMeals(withDay, "2026-12-29").find((m) => m.slotId === "breakfast")?.status, "planned");
      assert.equal(resolveWeekDayMeals(withDay, "2026-12-30").find((m) => m.slotId === "breakfast")?.status, "empty");

      const withWeek = applyLibraryMealToWeekPlan(empty, makeBundle({ typicalHour: 13 }), {
        kind: "week",
      });
      assert.equal(resolveWeekDayMeals(withWeek, "2026-12-28").find((m) => m.slotId === "lunch")?.status, "planned");
      assert.equal(resolveWeekDayMeals(withWeek, "2027-01-03").find((m) => m.slotId === "lunch")?.status, "planned");
    });

    it("preserves 16:00 snack hour in a dedicated Snack slot instead of collapsing into Dinner", () => {
      const empty = createEmptyWeekPlan("2026-12-28");
      const target = resolveLibraryTargetSlot(empty, 16);
      assert.equal(target.isNewSnackSlot, true);
      assert.equal(target.hour, 16);
      assert.equal(target.label, "Snack");

      const withSnack = applyLibraryMealToWeekPlan(empty, makeBundle({ typicalHour: 16, title: "Protein Shake" }), {
        kind: "day",
        dateKey: "2026-12-29",
      });
      const dinner = withSnack.slots.find((s) => s.id === "dinner")!;
      assert.deepEqual(dinner.overrides, {});
      const snackSlot = withSnack.slots.find((s) => s.hour === 16);
      assert.ok(snackSlot);
      assert.equal(snackSlot.overrides["2026-12-29"]?.kind, "replace");
      assert.equal(resolveLibraryTargetSlot(withSnack, 16).isNewSnackSlot, false);
    });

    it("applies partial rolling week dates and preserves exceptions unless replaceExceptions is true", () => {
      const base = createEmptyWeekPlan("2026-12-28");
      const lunch = base.slots.find((s) => s.id === "lunch")!;
      lunch.overrides["2026-12-31"] = {
        kind: "replace",
        meal: STARTER_BREAKFAST_MEALS[1]!,
        handEdited: true,
      };

      const partialDates = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"] as const;
      const preserved = applyLibraryMealToWeekPlan(base, makeBundle({ typicalHour: 13 }), {
        kind: "week",
        dates: partialDates,
        replaceExceptions: false,
      });
      const preservedLunch = preserved.slots.find((s) => s.id === "lunch")!;
      assert.deepEqual(preservedLunch.rules[0]?.days, [2, 3, 4, 5, 6]);
      assert.equal(preservedLunch.overrides["2026-12-31"]?.kind, "replace");

      const replaced = applyLibraryMealToWeekPlan(base, makeBundle({ typicalHour: 13 }), {
        kind: "week",
        dates: partialDates,
        replaceExceptions: true,
      });
      const replacedLunch = replaced.slots.find((s) => s.id === "lunch")!;
      assert.equal(replacedLunch.overrides["2026-12-31"], undefined);
    });

    it("preserves both existing rules via per-day replace overrides when adding a 3rd meal to a subset of days", () => {
      const base = createEmptyWeekPlan("2026-12-28");
      const lunch = base.slots.find((s) => s.id === "lunch")!;
      lunch.rules.push(
        { id: "rule-lunch-weekdays", meal: STARTER_BREAKFAST_MEALS[0]!, days: [0, 1, 2, 3, 4] },
        { id: "rule-lunch-weekend", meal: STARTER_BREAKFAST_MEALS[1]!, days: [5, 6] },
      );

      // Apply a 3rd meal on Mon (2026-12-28) & Tue (2026-12-29) only
      const thirdMealBundle = makeBundle({ id: "third-meal", title: "Salmon Rice", typicalHour: 13 });
      const updated = applyLibraryMealToWeekPlan(base, thirdMealBundle, {
        kind: "week",
        dates: ["2026-12-28", "2026-12-29"],
        replaceExceptions: true,
      });

      const updatedLunch = updated.slots.find((s) => s.id === "lunch")!;
      // Both original rules remain intact (Sat & Sun are NOT dropped!)
      assert.equal(updatedLunch.rules.length, 2);
      assert.deepEqual(updatedLunch.rules[1]?.days, [5, 6]);
      assert.equal(updatedLunch.rules[1]?.meal.id, STARTER_BREAKFAST_MEALS[1]!.id);

      // Mon & Tue resolve to the 3rd meal via replace overrides; Wed resolves to rule 1; Sat resolves to rule 2
      assert.equal(
        resolveWeekDayMeals(updated, "2026-12-28").find((m) => m.slotId === "lunch")?.meal?.id,
        "third-meal",
      );
      assert.equal(
        resolveWeekDayMeals(updated, "2026-12-29").find((m) => m.slotId === "lunch")?.meal?.id,
        "third-meal",
      );
      assert.equal(
        resolveWeekDayMeals(updated, "2026-12-30").find((m) => m.slotId === "lunch")?.meal?.id,
        STARTER_BREAKFAST_MEALS[0]!.id,
      );
      assert.equal(
        resolveWeekDayMeals(updated, "2027-01-02").find((m) => m.slotId === "lunch")?.meal?.id,
        STARTER_BREAKFAST_MEALS[1]!.id,
      );
    });

    it("sets optionalDays: true on newly created ad-hoc snack slots so other days resolve as skipped, not empty", () => {
      const base = createEmptyWeekPlan("2026-12-28");
      const withSnack = applyLibraryMealToWeekPlan(
        base,
        makeBundle({ id: "snack-shake", title: "Protein Shake", typicalHour: 16 }),
        { kind: "day", dateKey: "2026-12-29" },
      );

      const snackSlot = withSnack.slots.find((s) => s.hour === 16);
      assert.ok(snackSlot);
      assert.equal(snackSlot.optionalDays, true);

      // Target day resolves as planned; other 6 days resolve as skipped (never empty)
      assert.equal(
        resolveWeekDayMeals(withSnack, "2026-12-29").find((m) => m.slotId === snackSlot.id)?.status,
        "planned",
      );
      assert.equal(
        resolveWeekDayMeals(withSnack, "2026-12-28").find((m) => m.slotId === snackSlot.id)?.status,
        "skipped",
      );
      assert.equal(
        resolveWeekDayMeals(withSnack, "2026-12-30").find((m) => m.slotId === snackSlot.id)?.status,
        "skipped",
      );
    });
  });

  describe("sortMealPickerBundlesByHour", () => {
    it("places meals within ±2h of targetHour first (by frequency), then remaining meals by hour proximity", () => {
      const dinner = makeBundle({ id: "din", title: "PZO Sandwich Dinner", typicalHour: 18, timesLogged: 50 });
      const psyBf = makeBundle({ id: "psy", title: "PZO PSY Breakfast", typicalHour: 8, timesLogged: 4 });
      const earlyBf = makeBundle({ id: "early", title: "Early Breakfast", typicalHour: 7, timesLogged: 12 });
      const lateBf = makeBundle({ id: "late", title: "Late Breakfast", typicalHour: 10, timesLogged: 2 });
      const lunch = makeBundle({ id: "lun", title: "Penne Bolognese", typicalHour: 13, timesLogged: 30 });

      const sorted = sortMealPickerBundlesByHour([dinner, psyBf, earlyBf, lateBf, lunch], 8);
      assert.deepEqual(
        sorted.map((b) => b.id),
        ["early", "psy", "late", "lun", "din"],
      );
    });
  });

  describe("formatConciseWeekRange & formatKcalNbsp", () => {
    it("formats concise same-month and cross-month date ranges", () => {
      assert.equal(formatConciseWeekRange("2027-01-04"), "4–10 Jan");
      assert.equal(formatConciseWeekRange("2026-12-28"), "28 Dec–3 Jan");
    });

    it("formats kcal with non-breaking space thousands separators", () => {
      assert.equal(formatKcalNbsp(2140), "2\u00A0140");
      assert.equal(formatKcalNbsp(850), "850");
      assert.equal(formatKcalNbsp(0), "0");
    });
  });

  describe("groupPlansForMyPlansList", () => {
    it("merges live plans and drafts, derives titles/avg kcal, and sorts sections", () => {
      const currentWeekKey = "2027-01-04";
      const liveThisWeek = makeBreakfastDraft(currentWeekKey, STARTER_BREAKFAST_MEALS[0]!, "2027-01-04T08:00:00.000Z");
      liveThisWeek.isDraft = false;
      liveThisWeek.title = "Live Title";

      const draftThisWeek = makeBreakfastDraft(currentWeekKey, STARTER_BREAKFAST_MEALS[1]!, "2027-01-04T09:00:00.000Z");
      draftThisWeek.title = "Draft Override Title";

      const upcomingWeek2 = makeBreakfastDraft("2027-01-18", STARTER_BREAKFAST_MEALS[0]!, "2027-01-05T08:00:00.000Z");
      const upcomingWeek1 = makeBreakfastDraft("2027-01-11", STARTER_BREAKFAST_MEALS[2]!, "2027-01-05T07:00:00.000Z");

      const pastOlderUpdated = makeBreakfastDraft(
        "2026-12-28",
        STARTER_BREAKFAST_MEALS[0]!,
        "2026-12-29T08:00:00.000Z",
      );
      pastOlderUpdated.isDraft = false;
      const pastNewerUpdated = makeBreakfastDraft(
        "2026-12-21",
        STARTER_BREAKFAST_MEALS[1]!,
        "2027-01-02T12:00:00.000Z",
      );
      pastNewerUpdated.isDraft = false;

      const grouped = groupPlansForMyPlansList({
        plans: {
          [currentWeekKey]: liveThisWeek,
          "2026-12-28": pastOlderUpdated,
          "2026-12-21": pastNewerUpdated,
        },
        drafts: {
          [currentWeekKey]: draftThisWeek,
          "2027-01-18": upcomingWeek2,
          "2027-01-11": upcomingWeek1,
        },
        currentWeekKey,
      });

      assert.equal(grouped.thisWeek.length, 1);
      assert.equal(grouped.thisWeek[0]?.title, "Draft Override Title");
      assert.equal(grouped.thisWeek[0]?.isLive, true);
      assert.equal(grouped.thisWeek[0]?.isDraft, true);
      assert.equal(grouped.thisWeek[0]?.dateRangeLabel, "4–10 Jan");
      assert.equal(grouped.thisWeek[0]?.avgKcal, STARTER_BREAKFAST_MEALS[1]!.baseKcal);

      // Upcoming sorted ascending by weekKey
      assert.deepEqual(
        grouped.upcoming.map((item) => item.weekKey),
        ["2027-01-11", "2027-01-18"],
      );
      assert.equal(grouped.upcoming[0]?.isLive, false);
      assert.equal(grouped.upcoming[0]?.isDraft, true);
      assert.equal(grouped.upcoming[0]?.title, STARTER_BREAKFAST_MEALS[2]!.title);

      // Recently used sorted descending by updatedAt, then weekKey
      assert.deepEqual(
        grouped.recentlyUsed.map((item) => item.weekKey),
        ["2026-12-21", "2026-12-28"],
      );
      assert.equal(grouped.recentlyUsed[1]?.dateRangeLabel, "28 Dec–3 Jan");
    });
  });

  describe("getNextFreeWeekKey", () => {
    it("starts on current week Mon–Thu, next week Fri–Sun, skips occupied weeks, and caps at 12 weeks", () => {
      // Wednesday 2027-01-06 -> starts on 2027-01-04
      assert.equal(getNextFreeWeekKey({ plans: {}, drafts: {}, todayDateKey: "2027-01-06" }), "2027-01-04");

      // Friday 2027-01-08 -> starts on 2027-01-11
      assert.equal(getNextFreeWeekKey({ plans: {}, drafts: {}, todayDateKey: "2027-01-08" }), "2027-01-11");

      // Skips both live plans and drafts
      assert.equal(
        getNextFreeWeekKey({
          plans: { "2027-01-04": createEmptyWeekPlan("2027-01-04") },
          drafts: { "2027-01-11": createEmptyWeekPlan("2027-01-11") },
          todayDateKey: "2027-01-06",
        }),
        "2027-01-18",
      );

      // Caps at +12 weeks when all 13 weeks are occupied
      const fullPlans: Record<string, WeekPlan> = {};
      for (let i = 0; i <= 12; i += 1) {
        const wk = shiftDateKey("2027-01-04", i * 7);
        fullPlans[wk] = createEmptyWeekPlan(wk);
      }
      assert.equal(
        getNextFreeWeekKey({ plans: fullPlans, drafts: {}, todayDateKey: "2027-01-06" }),
        shiftDateKey("2027-01-04", 12 * 7),
      );
    });
  });

  describe("computeFitToGoalEligibility", () => {
    it("returns canReachGoal: true when scaling can bring the selected day into tolerance", () => {
      const plan = buildCompleteStarterWeekPlan({
        weekKey: "2027-01-04",
        todayDateKey: "2027-01-04",
        targetKcal: 2000,
        nowIso: "2027-01-04T07:00:00.000Z",
      });

      // Ask for 2200 kcal (~10% higher than ~2000 kcal plan -> reachable within 1.25x scaling)
      const eligibility = computeFitToGoalEligibility({
        plan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2200,
        goalPlan: null,
      });

      assert.equal(eligibility.canReachGoal, true);
      assert.equal(eligibility.selectedDayStatus, "under");
      assert.ok(eligibility.selectedDayGapKcal > 0);
    });

    it("Item 3: returns on-target and canReachGoal: false after computeFitToGoalPlan fits the day", () => {
      const basePlan = buildCompleteStarterWeekPlan({
        weekKey: "2027-01-04",
        todayDateKey: "2027-01-04",
        targetKcal: 2000,
        nowIso: "2027-01-04T07:00:00.000Z",
      });

      const before = computeFitToGoalEligibility({
        plan: basePlan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2300,
        goalPlan: null,
      });
      assert.equal(before.canReachGoal, true);
      assert.equal(before.selectedDayStatus, "under");

      const fitted = computeFitToGoalPlan({
        plan: basePlan,
        scope: { kind: "day", dateKey: "2027-01-04" },
        getTargetForDate: () => ({ kcal: 2300, protein: 140, fat: 75, carbs: 265 }),
      });
      assert.equal(fitted.days[0]?.status, "fitted");

      const after = computeFitToGoalEligibility({
        plan: fitted.updatedPlan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2300,
        goalPlan: null,
      });
      assert.equal(after.canReachGoal, false);
      assert.equal(after.selectedDayStatus, "on-target");
      assert.equal(after.selectedDayGapKcal, 0);
    });

    it("H6: returns canReachGoal: false when selected Monday is 552/2400 kcal (capped) even if Tue-Sun can fit", () => {
      const plan = buildCompleteStarterWeekPlan({
        weekKey: "2027-01-04",
        todayDateKey: "2027-01-04",
        targetKcal: 2200,
        nowIso: "2027-01-04T07:00:00.000Z",
      });
      // Skip Monday lunch and dinner so Monday only has ~552 kcal breakfast against 2400 kcal target
      plan.slots[1]!.overrides["2027-01-04"] = { kind: "skip" };
      plan.slots[2]!.overrides["2027-01-04"] = { kind: "skip" };

      const monEligibility = computeFitToGoalEligibility({
        plan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2400,
        goalPlan: null,
      });
      assert.equal(monEligibility.canReachGoal, false);
      assert.equal(monEligibility.selectedDayStatus, "under");
      assert.ok(monEligibility.selectedDayGapKcal > 1500);

      // Meanwhile Tuesday (~2200 kcal vs 2400 kcal target) CAN reach goal
      const tueEligibility = computeFitToGoalEligibility({
        plan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-05",
        dailyTargetKcal: 2400,
        goalPlan: null,
      });
      assert.equal(tueEligibility.canReachGoal, true);
      assert.equal(tueEligibility.selectedDayStatus, "under");
    });

    it("returns canReachGoal: false when remaining days are too far under goal to reach within 1.25x", () => {
      // Only breakfast (~403 kcal) against a 2170 kcal target -> capped far below tolerance
      const plan = makeBreakfastDraft("2027-01-04", STARTER_BREAKFAST_MEALS[0]!);

      const eligibility = computeFitToGoalEligibility({
        plan,
        entries: [],
        todayDateKey: "2027-01-06",
        selectedDate: "2027-01-06",
        dailyTargetKcal: 2170,
        goalPlan: null,
      });

      assert.equal(eligibility.canReachGoal, false);
      assert.equal(eligibility.selectedDayStatus, "incomplete");
      assert.equal(eligibility.selectedDayGapKcal, 2170 - STARTER_BREAKFAST_MEALS[0]!.baseKcal);
    });

    it("returns canReachGoal: false when already on target or empty", () => {
      const emptyPlan = createEmptyWeekPlan("2027-01-04");
      const emptyRes = computeFitToGoalEligibility({
        plan: emptyPlan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2000,
        goalPlan: null,
      });
      assert.equal(emptyRes.canReachGoal, false);
      assert.equal(emptyRes.selectedDayStatus, "empty");

      const onTargetPlan = buildCompleteStarterWeekPlan({
        weekKey: "2027-01-04",
        todayDateKey: "2027-01-04",
        targetKcal: 2160,
        nowIso: "2027-01-04T07:00:00.000Z",
      });
      const onTargetRes = computeFitToGoalEligibility({
        plan: onTargetPlan,
        entries: [],
        todayDateKey: "2027-01-04",
        selectedDate: "2027-01-04",
        dailyTargetKcal: 2160,
        goalPlan: null,
      });
      assert.equal(onTargetRes.canReachGoal, false);
      assert.equal(onTargetRes.selectedDayStatus, "on-target");
    });
  });

  describe("applyUnifiedMealSaveToPlan (M18)", () => {
    it("applies 7-day rule, single-day replace/scale, add-alongside, and new snack slot creation", () => {
      const base = createEmptyWeekPlan("2027-01-04", "2027-01-03T10:00:00.000Z");
      const weekDates = [
        "2027-01-04",
        "2027-01-05",
        "2027-01-06",
        "2027-01-07",
        "2027-01-08",
        "2027-01-09",
        "2027-01-10",
      ];

      // 1. All 7 days -> writes repeat rule and clears overrides
      const withRule = applyUnifiedMealSaveToPlan(
        base,
        {
          slotId: "breakfast",
          targetDates: weekDates,
          meal: STARTER_BREAKFAST_MEALS[0]!,
          scaleFactor: 1,
          hour: 8,
          mode: "replace",
        },
        true,
        undefined,
        "2027-01-03T11:00:00.000Z",
      );
      assert.equal(withRule.slots[0]?.rules.length, 1);
      assert.deepEqual(withRule.slots[0]?.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);

      // 2. Single-day scale of same meal -> writes scale override with preAdd: true in draft
      const withScale = applyUnifiedMealSaveToPlan(
        withRule,
        {
          slotId: "breakfast",
          targetDates: ["2027-01-05"],
          meal: STARTER_BREAKFAST_MEALS[0]!,
          scaleFactor: 1.2,
          hour: 8,
          mode: "replace",
        },
        true,
      );
      const tueOverride = withScale.slots[0]?.overrides["2027-01-05"];
      assert.equal(tueOverride?.kind, "scale");
      assert.equal(tueOverride?.preAdd, true);

      // 3. Single-day add-alongside on live plan -> combines meals without preAdd
      const withAlongside = applyUnifiedMealSaveToPlan(
        withScale,
        {
          slotId: "breakfast",
          targetDates: ["2027-01-06"],
          meal: STARTER_BREAKFAST_MEALS[1]!,
          scaleFactor: 1,
          hour: 8,
          mode: "add-alongside",
        },
        false,
      );
      const wedOverride = withAlongside.slots[0]?.overrides["2027-01-06"];
      assert.equal(wedOverride?.kind, "replace");
      assert.equal(wedOverride?.preAdd, undefined);
      if (wedOverride?.kind === "replace") {
        assert.equal(
          wedOverride.meal.items.length,
          STARTER_BREAKFAST_MEALS[0]!.items.length + STARTER_BREAKFAST_MEALS[1]!.items.length,
        );
      }

      // 4. New snack slot creation sorted by hour
      const withSnack = applyUnifiedMealSaveToPlan(
        withAlongside,
        {
          slotId: "snack-16",
          targetDates: ["2027-01-07"],
          meal: STARTER_BREAKFAST_MEALS[2]!,
          scaleFactor: 1,
          hour: 16,
          mode: "replace",
        },
        true,
        { label: "Afternoon Snack" },
      );
      const snackSlot = withSnack.slots.find((s) => s.id === "snack-16");
      assert.ok(snackSlot);
      assert.equal(snackSlot.label, "Afternoon Snack");
      assert.equal(snackSlot.optionalDays, true);
      assert.equal(snackSlot.overrides["2027-01-07"]?.kind, "replace");
    });

    it("Item 1: all-days edit and mid-week isAllMatchingDays edit update committedSlots and carry forward on reuse", () => {
      const weekDates = getWeekDateKeys("2027-01-04");
      const base = createEmptyWeekPlan("2027-01-04", "2027-01-03T10:00:00.000Z");
      const lunchSlot = base.slots[1]!;
      // Commit 7 different lunches as pre-add overrides
      for (const d of weekDates) {
        lunchSlot.overrides[d] = {
          kind: "replace",
          preAdd: true,
          meal: {
            ...STARTER_BREAKFAST_MEALS[0]!,
            id: `old-lunch-${d}`,
            title: `Old Lunch ${d}`,
          },
        };
      }
      const committed: WeekPlan = {
        ...base,
        committedSlots: structuredClone(base.slots),
      };

      // 1. All-7-days replace updates committedSlots so reuse does NOT revert to 7 old lunches
      const newLunch = { ...STARTER_BREAKFAST_MEALS[1]!, id: "new-lunch", title: "Chicken Bowl" };
      const afterAllDays = applyUnifiedMealSaveToPlan(
        committed,
        {
          slotId: "lunch",
          targetDates: [...weekDates],
          meal: newLunch,
          scaleFactor: 1,
          hour: 13,
          mode: "replace",
          isAllMatchingDays: true,
        },
        false,
      );
      const reusedAll = cloneWeekPlanForCleanReuse(afterAllDays, "2027-01-11", "2027-01-10T10:00:00.000Z");
      assert.equal(reusedAll.omittedSwaps.length, 0);
      for (const d of getWeekDateKeys("2027-01-11")) {
        const lunch = resolveWeekDayMeals(reusedAll.plan, d).find((m) => m.slotId === "lunch");
        assert.equal(lunch?.status, "planned");
        assert.equal(lunch?.meal?.id, "new-lunch");
      }

      // 2. Mid-week isAllMatchingDays (Wed–Sun) scale to 1.2x carries forward cleanly with 0 pills
      const wedToSun = weekDates.slice(2);
      const afterMidWeekScale = applyUnifiedMealSaveToPlan(
        afterAllDays,
        {
          slotId: "lunch",
          targetDates: wedToSun,
          meal: newLunch,
          scaleFactor: 1.2,
          hour: 13,
          mode: "replace",
          isAllMatchingDays: true,
        },
        false,
      );
      const reusedMidWeek = cloneWeekPlanForCleanReuse(afterMidWeekScale, "2027-01-11", "2027-01-10T11:00:00.000Z");
      assert.equal(reusedMidWeek.omittedSwaps.length, 0);
      const nextWedLunch = resolveWeekDayMeals(reusedMidWeek.plan, "2027-01-13").find((m) => m.slotId === "lunch");
      assert.equal(nextWedLunch?.status, "planned");
      assert.equal(nextWedLunch?.scaleFactor, 1.2);
    });

    it("Item 6: explicit timeOnlyChange preserves multi-day fitted grams, while re-picking same meal ID with new contents applies", () => {
      const basePlan = buildCompleteStarterWeekPlan({
        weekKey: "2027-01-04",
        todayDateKey: "2027-01-04",
        targetKcal: 2000,
        nowIso: "2027-01-04T07:00:00.000Z",
      });
      const fitted = computeFitToGoalPlan({
        plan: basePlan,
        scope: { kind: "day", dateKey: "2027-01-04" },
        getTargetForDate: () => ({ kcal: 2300, protein: 140, fat: 75, carbs: 265 }),
      });
      const fittedPlan: WeekPlan = {
        ...fitted.updatedPlan,
        committedSlots: structuredClone(fitted.updatedPlan.slots),
      };
      const weekDates = getWeekDateKeys("2027-01-04");
      const beforeMon = resolveWeekDayMeals(fittedPlan, "2027-01-04").find((m) => m.slotId === "lunch")!;
      const beforeTue = resolveWeekDayMeals(fittedPlan, "2027-01-05").find((m) => m.slotId === "lunch")!;
      assert.equal(beforeMon.status, "planned");
      assert.ok(beforeMon.meal);
      assert.ok(beforeMon.items);
      const beforeMonGrams = beforeMon.items.map((item) => item.totalGrams);
      const beforeTueGrams = beforeTue.items?.map((item) => item.totalGrams);

      // 1. Multi-day time-only save (13 -> 14) with explicit timeOnlyChange: true preserves BOTH Mon (fitted) and Tue (base)
      const afterTimeChange = applyUnifiedMealSaveToPlan(
        fittedPlan,
        {
          slotId: "lunch",
          targetDates: [...weekDates],
          meal: beforeMon.meal,
          scaleFactor: beforeMon.scaleFactor ?? 1,
          hour: 14,
          mode: "replace",
          timeOnlyChange: true,
        },
        false,
      );
      const afterLunchSlot = afterTimeChange.slots.find((s) => s.id === "lunch")!;
      assert.equal(afterLunchSlot.hour, 14);
      assert.equal(afterTimeChange.committedSlots?.find((s) => s.id === "lunch")?.hour, 14);

      const afterMon = resolveWeekDayMeals(afterTimeChange, "2027-01-04").find((m) => m.slotId === "lunch")!;
      const afterTue = resolveWeekDayMeals(afterTimeChange, "2027-01-05").find((m) => m.slotId === "lunch")!;
      assert.deepEqual(
        afterMon.items?.map((item) => item.totalGrams),
        beforeMonGrams,
      );
      assert.deepEqual(
        afterTue.items?.map((item) => item.totalGrams),
        beforeTueGrams,
      );

      // 2. Re-picking a meal with the SAME id but updated contents (no timeOnlyChange flag) MUST apply
      const editedSameIdMeal = {
        ...beforeTue.meal!,
        baseKcal: 800,
        items: beforeTue.meal!.items.map((item, idx) => (idx === 0 ? { ...item, kcal: 800, totalGrams: 350 } : item)),
      };
      const afterSameIdRepick = applyUnifiedMealSaveToPlan(
        afterTimeChange,
        {
          slotId: "lunch",
          targetDates: ["2027-01-05"],
          meal: editedSameIdMeal,
          scaleFactor: 1,
          hour: 14,
          mode: "replace",
        },
        false,
      );
      const afterRepickTue = resolveWeekDayMeals(afterSameIdRepick, "2027-01-05").find((m) => m.slotId === "lunch")!;
      assert.equal(afterRepickTue.items?.[0]?.totalGrams, 350);
    });
  });

  describe("getNextFreeWeekKey past-week clamp (Item 4)", () => {
    it("never returns a past week when startWeekKey is earlier than current week", () => {
      const nextWeek = getNextFreeWeekKey({
        plans: {},
        drafts: {},
        todayDateKey: "2025-12-30",
        startWeekKey: "2025-12-14",
      });
      assert.ok(nextWeek >= "2025-12-29", `expected >= 2025-12-29, got ${nextWeek}`);
      assert.notEqual(nextWeek, "2025-12-14");
      assert.notEqual(nextWeek, "2025-12-08");
    });
  });

  describe("mergePendingManualReplacements (Item 7)", () => {
    it("merges and deduplicates manual replacement targets by (date, slotId) and unions hours", () => {
      const merged = mergePendingManualReplacements(
        [{ date: "2027-01-05", slotId: "breakfast", hours: [8] }],
        [
          { date: "2027-01-05", hour: 9, slotId: "breakfast" },
          { date: "2027-01-05", hour: 8, slotId: "breakfast" },
          { date: "2027-01-06", hour: 13, slotId: "lunch" },
        ],
      );
      assert.deepEqual(merged, [
        { date: "2027-01-05", slotId: "breakfast", hours: [8, 9] },
        { date: "2027-01-06", slotId: "lunch", hours: [13] },
      ]);
    });
  });
});
