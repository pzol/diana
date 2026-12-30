import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createEmptyWeekPlan,
  resolveWeekDayMeals,
  setSlotMealDays,
  WeekPlanMealSnapshotSchema,
  type FoodEntry,
  type Recipe,
  type WeekPlan,
} from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import {
  applyLibraryMealToWeekPlan,
  applyRepeatSlotUpdatePreservingExceptions,
  bundleToWeekPlanMealSnapshot,
  clearSlotExceptions,
  findNextFreeSnackHour,
  formatExceptionDaysLabel,
  formatWeekdayRangeLabel,
  formatWeekRangeLabel,
  getAvailableStartSources,
  hasLibraryPlanConflict,
  isExternalPlannedEntry,
  isLibrarySlotOccupiedInWeekPlan,
  matchesMealPickerQuery,
  recipeToWeekPlanMealSnapshot,
  resolveLibraryTargetSlot,
  searchMealPickerFoods,
  seedStarterBreakfastDraft,
  slotIdForTypicalHour,
  sortMealPickerBundlesByHour,
  STARTER_BREAKFAST_MEALS,
} from "./weekPlanUiHelpers";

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

  describe("getAvailableStartSources", () => {
    it("prioritizes repeat-plan > copy-log > frequent-meals > scratch and hides empty sources", () => {
      const prevPlan = createEmptyWeekPlan("2026-12-21");
      prevPlan.slots[0]!.rules.push({
        id: "r1",
        meal: STARTER_BREAKFAST_MEALS[0]!,
        days: [0, 1, 2, 3, 4, 5, 6],
      });

      const all = getAvailableStartSources({
        previousPlan: prevPlan,
        lastWeekLoggedEntries: [makeLoggedEntry()],
        frequentBundles: [makeBundle()],
      });
      assert.deepEqual(
        all.map((o) => o.id),
        ["repeat-plan", "copy-log", "frequent-meals", "scratch"],
      );
      assert.equal(all[0]?.recommended, true);
      assert.equal(all[0]?.skipsRepeatSheet, true);
      assert.equal(all[1]?.recommended, false);
      assert.equal(all[1]?.skipsRepeatSheet, true);
      assert.equal(all[2]?.skipsRepeatSheet, false);
      assert.equal(all[3]?.skipsRepeatSheet, false);

      const noPrev = getAvailableStartSources({
        previousPlan: null,
        lastWeekLoggedEntries: [makeLoggedEntry()],
        frequentBundles: [makeBundle()],
      });
      assert.deepEqual(
        noPrev.map((o) => o.id),
        ["copy-log", "frequent-meals", "scratch"],
      );
      assert.equal(noPrev[0]?.recommended, true);

      const onlyFrequent = getAvailableStartSources({
        previousPlan: createEmptyWeekPlan("2026-12-21"),
        lastWeekLoggedEntries: [makeLoggedEntry({ status: "planned" })],
        frequentBundles: [makeBundle()],
      });
      assert.deepEqual(
        onlyFrequent.map((o) => o.id),
        ["frequent-meals", "scratch"],
      );
      assert.equal(onlyFrequent[0]?.recommended, true);

      const brandNew = getAvailableStartSources({
        previousPlan: null,
        lastWeekLoggedEntries: [],
        frequentBundles: [],
      });
      assert.deepEqual(
        brandNew.map((o) => o.id),
        ["scratch"],
      );
      assert.equal(brandNew[0]?.recommended, true);
    });
  });

  describe("applyRepeatSlotUpdatePreservingExceptions & clearSlotExceptions", () => {
    it("preserves single-day overrides and reports kept exception dates", () => {
      const plan: WeekPlan = createEmptyWeekPlan("2026-12-28");
      const dinner = plan.slots.find((s) => s.id === "dinner")!;
      dinner.rules.push({
        id: "r-dinner",
        meal: STARTER_BREAKFAST_MEALS[0]!,
        days: [0, 1, 2, 3, 4, 5, 6],
      });
      // Thursday 2026-12-31 is hand-edited override
      dinner.overrides["2026-12-31"] = {
        kind: "replace",
        meal: STARTER_BREAKFAST_MEALS[1]!,
        handEdited: true,
      };

      const { nextPlan, keptExceptionDates } = applyRepeatSlotUpdatePreservingExceptions(plan, "dinner", (slot) =>
        setSlotMealDays(slot, "r-dinner", [0, 1, 2, 3, 4]),
      );

      assert.deepEqual(keptExceptionDates, ["2026-12-31"]);
      assert.equal(formatExceptionDaysLabel(keptExceptionDates), "Thu");

      const updatedDinner = nextPlan.slots.find((s) => s.id === "dinner")!;
      assert.deepEqual(updatedDinner.rules[0]?.days, [0, 1, 2, 3, 4]);
      assert.equal(updatedDinner.overrides["2026-12-31"]?.kind, "replace");

      const cleared = clearSlotExceptions(nextPlan, "dinner");
      const clearedDinner = cleared.slots.find((s) => s.id === "dinner")!;
      assert.deepEqual(clearedDinner.overrides, {});
    });

    it("prunes stale scale overrides when repeat meal or days change while keeping replace/skip exceptions", () => {
      const plan: WeekPlan = createEmptyWeekPlan("2026-12-28");
      const dinner = plan.slots.find((s) => s.id === "dinner")!;
      dinner.rules.push({
        id: "r-dinner",
        meal: STARTER_BREAKFAST_MEALS[0]!,
        days: [0, 1, 2, 3, 4, 5, 6],
      });
      // Stale scale override tied to STARTER_BREAKFAST_MEALS[0] on Tue
      dinner.overrides["2026-12-29"] = {
        kind: "scale",
        sourceMealId: STARTER_BREAKFAST_MEALS[0]!.id,
        scaleFactor: 1.2,
        scaledItems: STARTER_BREAKFAST_MEALS[0]!.items,
        fromFitToGoal: true,
      };
      // Genuine replace exception on Thu
      dinner.overrides["2026-12-31"] = {
        kind: "replace",
        meal: STARTER_BREAKFAST_MEALS[1]!,
        handEdited: true,
      };
      // Genuine skip exception on Fri
      dinner.overrides["2027-01-01"] = { kind: "skip" };

      const { nextPlan, keptExceptionDates } = applyRepeatSlotUpdatePreservingExceptions(plan, "dinner", (slot) => ({
        ...slot,
        rules: [{ ...slot.rules[0]!, meal: STARTER_BREAKFAST_MEALS[2]! }],
      }));

      const updatedDinner = nextPlan.slots.find((s) => s.id === "dinner")!;
      assert.equal(updatedDinner.overrides["2026-12-29"], undefined);
      assert.equal(updatedDinner.overrides["2026-12-31"]?.kind, "replace");
      assert.equal(updatedDinner.overrides["2027-01-01"]?.kind, "skip");
      assert.deepEqual(keptExceptionDates, ["2026-12-31", "2027-01-01"]);
    });
  });

  describe("formatWeekdayRangeLabel", () => {
    it("formats full week, weekdays, weekend, and custom day lists", () => {
      assert.equal(formatWeekdayRangeLabel([0, 1, 2, 3, 4, 5, 6]), "Every day");
      assert.equal(formatWeekdayRangeLabel([4, 0, 2, 1, 3]), "Mon–Fri");
      assert.equal(formatWeekdayRangeLabel([5, 6]), "Sat–Sun");
      assert.equal(formatWeekdayRangeLabel([0, 2, 4]), "Mon, Wed, Fri");
      assert.equal(formatWeekdayRangeLabel([3]), "Thu");
      assert.equal(formatWeekdayRangeLabel([]), "No days");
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

  describe("formatWeekRangeLabel & slotIdForTypicalHour", () => {
    it("formats same-month and cross-month week ranges", () => {
      assert.equal(formatWeekRangeLabel("2026-01-05"), "Mon 5 – Sun 11 Jan");
      assert.equal(formatWeekRangeLabel("2026-12-28"), "Mon 28 Dec – Sun 3 Jan");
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

  describe("seedStarterBreakfastDraft & Library routing helpers", () => {
    it("seeds a 7-day breakfast draft from a starter meal", () => {
      const draft = seedStarterBreakfastDraft("2026-12-28", STARTER_BREAKFAST_MEALS[0]!);
      assert.equal(draft.isDraft, true);
      const breakfast = draft.slots.find((s) => s.id === "breakfast")!;
      assert.equal(breakfast.rules.length, 1);
      assert.deepEqual(breakfast.rules[0]?.days, [0, 1, 2, 3, 4, 5, 6]);
    });

    it("detects occupied slots and routes day or week Library meals into WeekPlan", () => {
      const empty = createEmptyWeekPlan("2026-12-28");
      assert.equal(isLibrarySlotOccupiedInWeekPlan(empty, "breakfast", ["2026-12-29"]), false);

      const withDay = applyLibraryMealToWeekPlan(empty, makeBundle({ typicalHour: 8 }), {
        kind: "day",
        dateKey: "2026-12-29",
      });
      assert.equal(isLibrarySlotOccupiedInWeekPlan(withDay, "breakfast", ["2026-12-29"]), true);
      assert.equal(isLibrarySlotOccupiedInWeekPlan(withDay, "breakfast", ["2026-12-30"]), false);

      const withWeek = applyLibraryMealToWeekPlan(empty, makeBundle({ typicalHour: 13 }), {
        kind: "week",
      });
      assert.equal(isLibrarySlotOccupiedInWeekPlan(withWeek, "lunch", ["2026-12-28", "2027-01-03"]), true);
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

    it("checks conflicts against draft/live plans, manual planned entries, and eaten entries", () => {
      const draft = applyLibraryMealToWeekPlan(createEmptyWeekPlan("2026-12-28"), makeBundle({ typicalHour: 8 }), {
        kind: "day",
        dateKey: "2026-12-29",
      });
      assert.equal(
        hasLibraryPlanConflict({
          typicalHour: 8,
          dates: ["2026-12-29"],
          getActivePlanForWeek: () => draft,
          entries: [],
        }),
        true,
      );

      // Eaten entry at 13:00 conflicts with lunch
      assert.equal(
        hasLibraryPlanConflict({
          typicalHour: 13,
          dates: ["2026-12-30"],
          getActivePlanForWeek: () => null,
          entries: [makeLoggedEntry({ date: "2026-12-30", hour: 13, status: "eaten" })],
        }),
        true,
      );

      // Manual planned entry at 16:00 conflicts with 16:00 snack
      assert.equal(
        hasLibraryPlanConflict({
          typicalHour: 16,
          dates: ["2026-12-30"],
          getActivePlanForWeek: () => null,
          entries: [makeLoggedEntry({ date: "2026-12-30", hour: 16, status: "planned" })],
        }),
        true,
      );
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

  describe("searchMealPickerFoods", () => {
    it("finds matching recent foods (using remembered serving) and bundled Polish staples", () => {
      const biscoffFood = {
        id: "recent-biscoff",
        name: "Biscoff Europe's Favourite Cookie With Coffee",
        source: "openfoodfacts-pl" as const,
        per100g: { kcal: 484, protein: 4.9, fat: 19, carbs: 72.6 },
        servings: [
          { id: "cookie", label: "cookie", grams: 8 },
          { id: "g", label: "g", grams: 1 },
        ],
        defaultServingId: "cookie",
        defaultAmount: 1,
      };
      const recents = [
        {
          food: biscoffFood,
          lastServingId: "cookie",
          lastAmount: 2,
          lastUsedAt: "2026-12-29T10:00:00.000Z",
          useCount: 5,
        },
      ];

      const biscoffResults = searchMealPickerFoods("Biscof", recents, [], 10);
      assert.equal(biscoffResults.length, 1);
      assert.equal(biscoffResults[0]?.title, biscoffFood.name);
      assert.equal(biscoffResults[0]?.items[0]?.amount, 2);
      assert.equal(biscoffResults[0]?.items[0]?.totalGrams, 16);

      const stapleResults = searchMealPickerFoods("skyr", [], [], 10);
      assert.ok(stapleResults.length >= 1);
    });
  });
});
