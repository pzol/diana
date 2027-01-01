import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  buildDayBudgetSchedule,
  computeMacroCompliance,
  getTargetsForDate,
  resolveFiberTarget,
  shiftDateKey,
  type DailyTargets,
  type DayLogFlag,
  type FoodEntry,
} from "@diana/contracts";
import { buildContributorFoodKey, computeMacroContributors, extractMacroGrams } from "./macroContributors";
import type { MacroKind, MacroWindow } from "./weeklyMacrosMath";

const BASE_TARGETS: DailyTargets = {
  kcal: 2200,
  protein: 180,
  fat: 65,
  carbs: 230,
  fiber: 30,
};

let seq = 0;
function makeEntry(overrides: Partial<FoodEntry> & { date: string; name: string }): FoodEntry {
  seq += 1;
  return {
    id: `entry-${seq}`,
    hour: 12,
    foodId: `food-${seq}`,
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: 300,
    protein: 20,
    fat: 10,
    carbs: 30,
    status: "eaten",
    loggedAt: `${overrides.date}T12:00:00.000Z`,
    ...overrides,
  };
}

describe("macroContributors", () => {
  describe("buildContributorFoodKey", () => {
    it("merges Polish diacritics, case, and extra whitespace", () => {
      const k1 = buildContributorFoodKey({ foodId: "cat-1", name: "Płatki owsiane" });
      const k2 = buildContributorFoodKey({ foodId: "ai-99", name: "  platki   OWSIANE " });
      assert.equal(k1, "platki owsiane");
      assert.equal(k1, k2);
    });

    it("separates distinct brands and normalizes brand names", () => {
      const generic = buildContributorFoodKey({ foodId: "f1", name: "Skyr naturalny" });
      const piatnica1 = buildContributorFoodKey({ foodId: "f2", name: "Skyr naturalny", brand: "Piątnica" });
      const piatnica2 = buildContributorFoodKey({ foodId: "f3", name: "skyr naturalny", brand: "piatnica" });
      const bakoma = buildContributorFoodKey({ foodId: "f4", name: "Skyr naturalny", brand: "Bakoma" });

      assert.notEqual(generic, piatnica1);
      assert.equal(piatnica1, piatnica2);
      assert.notEqual(piatnica1, bakoma);
    });

    it("falls back to foodId when name normalizes empty", () => {
      assert.equal(buildContributorFoodKey({ foodId: "custom-42", name: "!!!" }), "food:custom-42");
      assert.equal(buildContributorFoodKey({ foodId: "custom-43", name: "   ", brand: "Brand" }), "food:custom-43");
    });
  });

  describe("extractMacroGrams", () => {
    it("extracts macro grams and clamps negative/undefined values to 0", () => {
      assert.equal(extractMacroGrams({ protein: 25.4, fat: 8, carbs: 40, fiber: 6.2 }, "protein"), 25.4);
      assert.equal(extractMacroGrams({ protein: 25.4, fat: 8, carbs: 40 }, "fiber"), 0);
      assert.equal(extractMacroGrams({ protein: -5, fat: 8, carbs: 40, fiber: -2 }, "protein"), 0);
      assert.equal(extractMacroGrams({ protein: -5, fat: 8, carbs: 40, fiber: -2 }, "fiber"), 0);
    });
  });

  describe("window scope", () => {
    it("matches computeMacroCompliance 1:1 (excludes today, partial/fasting days, and planned entries)", () => {
      const today = "2027-01-01";
      const complianceEnd = shiftDateKey(today, -1); // 2026-12-31
      const dayFlags: Record<string, DayLogFlag> = {
        "2026-12-27": "partial",
        "2026-12-28": "fasting",
      };

      const entries: FoodEntry[] = [
        // Day 1 (counted): 2026-12-25
        makeEntry({ date: "2026-12-25", name: "Płatki owsiane", kcal: 380, protein: 13, fat: 7, carbs: 66, fiber: 10 }),
        makeEntry({ date: "2026-12-25", name: "Chicken Breast", kcal: 330, protein: 62, fat: 7, carbs: 0, fiber: 0 }),
        // Day 2 (counted): 2026-12-26
        makeEntry({ date: "2026-12-26", name: "platki owsiane", kcal: 380, protein: 13, fat: 7, carbs: 66, fiber: 10 }),
        makeEntry({ date: "2026-12-26", name: "Jasmine Rice", kcal: 420, protein: 8, fat: 1, carbs: 92, fiber: 1.5 }),
        // Planned entry on counted day -> excluded
        makeEntry({
          date: "2026-12-26",
          name: "Planned Donut",
          kcal: 500,
          protein: 5,
          fat: 25,
          carbs: 65,
          status: "planned",
        }),
        // Day 3 (partial) -> excluded
        makeEntry({ date: "2026-12-27", name: "Partial Pasta", kcal: 600, protein: 20, fat: 10, carbs: 110 }),
        // Day 4 (fasting) -> excluded
        makeEntry({ date: "2026-12-28", name: "Fasting Broth", kcal: 50, protein: 5, fat: 1, carbs: 2 }),
        // Day 5 (counted): 2026-12-31
        makeEntry({ date: "2026-12-31", name: "Banana", kcal: 105, protein: 1.3, fat: 0.4, carbs: 27, fiber: 3.1 }),
        // Today (2027-01-01) -> outside compliance window ending 2026-12-31
        makeEntry({ date: today, name: "Today Bagel", kcal: 300, protein: 10, fat: 2, carbs: 58 }),
      ];

      const compliance = computeMacroCompliance(entries, BASE_TARGETS, complianceEnd, 7, dayFlags);
      const result = computeMacroContributors({
        entries,
        targets: BASE_TARGETS,
        macro: "carbs",
        scope: { kind: "window", complianceEndDateKey: complianceEnd, windowDays: 7 },
        dayFlags,
      });

      assert.equal(result.loggedDays, compliance.loggedDays);
      assert.equal(result.loggedDays, 3);
      assert.equal(result.avgMacroGrams, compliance.carbs.avg);
      assert.equal(result.avgTargetGrams, compliance.carbs.target);
      assert.equal(result.pctOfTarget, compliance.carbs.avgPctOfTarget);
      assert.equal(result.totalMacroGrams, 251); // 66 + 66 + 92 + 27
      assert.equal(result.totalTargetGrams, 690); // 3 * 230

      // Chicken Breast has 0g carbs -> excluded
      assert.equal(result.totalFoodCount, 3);
      assert.deepEqual(
        result.items.map((i) => i.name),
        ["Płatki owsiane", "Jasmine Rice", "Banana"],
      );

      const oats = result.items[0]!;
      assert.equal(oats.totalGrams, 132);
      assert.equal(oats.logCount, 2);
      assert.equal(oats.daysLogged, 2);
      assert.equal(oats.avgPerLoggedDay, 44);
      assert.equal(oats.avgPerLogGrams, 66);
      assert.equal(oats.shareOfIntakePct, Math.round((132 / 251) * 100));
      assert.equal(oats.shareOfTargetPct, Math.round((132 / 690) * 100));
      assert.equal(result.topNCount, 3);
      assert.equal(result.topNGrams, 251);
      assert.equal(result.topNSharePct, 100);
    });

    it("respects dayBudgetSchedule per-day targets", () => {
      // Higher-weekends shifts Mon-Thu (-9%) vs Fri-Sun (+12%) for fat/carbs while anchoring protein
      const targets: DailyTargets = {
        ...BASE_TARGETS,
        dayBudgetSchedule: buildDayBudgetSchedule("higher-weekends", BASE_TARGETS),
      };
      // 2026-12-28 is Monday (-9%), 2026-12-25 is Friday (+12%)
      const monDate = "2026-12-28";
      const friDate = "2026-12-25";
      const monTargetCarbs = getTargetsForDate(monDate, targets).carbs;
      const friTargetCarbs = getTargetsForDate(friDate, targets).carbs;
      assert.notEqual(monTargetCarbs, friTargetCarbs);

      const entries: FoodEntry[] = [
        makeEntry({ date: friDate, name: "Oats", kcal: 400, protein: 20, fat: 8, carbs: 100 }),
        makeEntry({ date: monDate, name: "Oats", kcal: 400, protein: 20, fat: 8, carbs: 100 }),
      ];

      const compliance = computeMacroCompliance(entries, targets, "2026-12-31", 7);
      const result = computeMacroContributors({
        entries,
        targets,
        macro: "carbs",
        scope: { kind: "window", complianceEndDateKey: "2026-12-31", windowDays: 7 },
      });

      const expectedTotalTarget = monTargetCarbs + friTargetCarbs;
      assert.equal(result.totalTargetGrams, expectedTotalTarget);
      assert.equal(result.avgTargetGrams, Math.round(expectedTotalTarget / 2));
      assert.equal(result.avgTargetGrams, compliance.carbs.target);
      assert.equal(result.pctOfTarget, Math.round((200 / expectedTotalTarget) * 100));
      assert.equal(result.pctOfTarget, compliance.carbs.avgPctOfTarget);
    });
  });

  describe("day scope", () => {
    it("includes today even if partial flag is set and tracks earliestHour and single-day target", () => {
      const today = "2027-01-01"; // Friday (+12% carbs in higher-weekends)
      const targets: DailyTargets = {
        ...BASE_TARGETS,
        dayBudgetSchedule: buildDayBudgetSchedule("higher-weekends", BASE_TARGETS),
      };
      const fridayCarbsTarget = getTargetsForDate(today, targets).carbs;
      assert.ok(fridayCarbsTarget > BASE_TARGETS.carbs);

      const entries: FoodEntry[] = [
        makeEntry({ date: today, hour: 18, name: "Greek Yogurt", totalGrams: 200, kcal: 140, carbs: 20 }),
        makeEntry({ date: today, hour: 8, name: "Greek Yogurt", totalGrams: 150, kcal: 105, carbs: 15.5 }),
        makeEntry({ date: today, hour: 13, name: "Jasmine Rice", totalGrams: 220, kcal: 360, carbs: 68.2 }),
        makeEntry({ date: today, hour: 20, name: "Planned Shake", status: "planned", carbs: 30, kcal: 150 }),
      ];

      const result = computeMacroContributors({
        entries,
        targets,
        macro: "carbs",
        scope: { kind: "day", dateKey: today },
        dayFlags: { [today]: "partial" },
      });

      assert.equal(result.loggedDays, 1);
      assert.equal(result.totalMacroGrams, 103.7);
      assert.equal(result.avgMacroGrams, 103.7); // single day uses roundMacro
      assert.equal(result.avgTargetGrams, fridayCarbsTarget);
      assert.equal(result.totalTargetGrams, fridayCarbsTarget);
      assert.equal(result.pctOfTarget, Math.round((103.7 / fridayCarbsTarget) * 100));

      assert.equal(result.items.length, 2);
      assert.equal(result.items[0]!.name, "Jasmine Rice");
      assert.equal(result.items[0]!.earliestHour, 13);
      assert.equal(result.items[0]!.totalFoodGrams, 220);

      const yogurt = result.items[1]!;
      assert.equal(yogurt.name, "Greek Yogurt");
      assert.equal(yogurt.totalGrams, 35.5);
      assert.equal(yogurt.logCount, 2);
      assert.equal(yogurt.daysLogged, 1);
      assert.equal(yogurt.totalFoodGrams, 350);
      assert.equal(yogurt.earliestHour, 8);
    });

    it("counts a 0 kcal day with macro grams in day scope and omits placeholder weight for quick-add", () => {
      const date = "2026-12-30";
      const entries: FoodEntry[] = [
        makeEntry({
          date,
          hour: 10,
          name: "Quick Protein",
          source: "quick-add",
          totalGrams: 100,
          kcal: 0,
          protein: 25,
          fat: 0,
          carbs: 0,
        }),
      ];

      const result = computeMacroContributors({
        entries,
        targets: BASE_TARGETS,
        macro: "protein",
        scope: { kind: "day", dateKey: date },
      });

      assert.equal(result.loggedDays, 1);
      assert.equal(result.totalMacroGrams, 25);
      assert.equal(result.items.length, 1);
      assert.equal(result.items[0]!.totalGrams, 25);
      assert.equal(result.items[0]!.totalFoodGrams, null);
    });
  });

  describe("bucket scope", () => {
    it("aggregates logged compliance-counted days in an inclusive date range", () => {
      const entries: FoodEntry[] = [
        makeEntry({ date: "2026-12-20", name: "Outside Before", fat: 50, kcal: 500 }),
        makeEntry({ date: "2026-12-21", name: "Olive Oil", fat: 14, kcal: 126 }),
        makeEntry({ date: "2026-12-22", name: "Partial Butter", fat: 40, kcal: 360 }),
        makeEntry({ date: "2026-12-24", name: "Olive Oil", fat: 21, kcal: 189 }),
        makeEntry({ date: "2026-12-24", name: "Walnuts", fat: 19.5, kcal: 196 }),
        makeEntry({ date: "2026-12-27", name: "Avocado", fat: 15, kcal: 160 }),
        makeEntry({ date: "2026-12-28", name: "Outside After", fat: 50, kcal: 500 }),
      ];

      const result = computeMacroContributors({
        entries,
        targets: BASE_TARGETS,
        macro: "fat",
        scope: { kind: "bucket", startDateKey: "2026-12-21", endDateKey: "2026-12-27" },
        dayFlags: { "2026-12-22": "partial" },
      });

      assert.equal(result.loggedDays, 3); // Dec 21, 24, 27
      assert.equal(result.totalTargetGrams, 195); // 3 * 65
      assert.equal(result.totalMacroGrams, 69.5); // 14 + 21 + 19.5 + 15
      assert.deepEqual(
        result.items.map((i) => i.name),
        ["Olive Oil", "Walnuts", "Avocado"],
      );
      assert.equal(result.items[0]!.daysLogged, 2);
      assert.equal(result.items[0]!.avgPerLoggedDay, 11.7); // 35 / 3 = 11.666 -> 11.7
    });
  });

  describe("ranking, tie-breakers, fiber, and edge cases", () => {
    it("applies tie-breakers: higher totalKcal, then higher logCount, then alphabetical name", () => {
      const date = "2026-12-30";
      const entries: FoodEntry[] = [
        // All have 20g protein total:
        // Alpha: 200 kcal, 1 log
        makeEntry({ date, name: "Alpha", protein: 20, kcal: 200 }),
        // Beta: 300 kcal, 1 log (beats Alpha on kcal)
        makeEntry({ date, name: "Beta", protein: 20, kcal: 300 }),
        // Gamma: 200 kcal, 2 logs (beats Alpha on logCount)
        makeEntry({ date, name: "Gamma", protein: 10, kcal: 100 }),
        makeEntry({ date, name: "Gamma", protein: 10, kcal: 100 }),
        // Aardvark: 200 kcal, 1 log (beats Alpha alphabetically)
        makeEntry({ date, name: "Aardvark", protein: 20, kcal: 200 }),
        // Zero protein -> excluded
        makeEntry({ date, name: "Sugar", protein: 0, kcal: 100 }),
      ];

      const result = computeMacroContributors({
        entries,
        targets: BASE_TARGETS,
        macro: "protein",
        scope: { kind: "day", dateKey: date },
      });

      assert.deepEqual(
        result.items.map((i) => i.name),
        ["Beta", "Gamma", "Aardvark", "Alpha"],
      );
      assert.equal(result.totalFoodCount, 4);
    });

    it("caps topNCount at 5 and computes topNGrams and topNSharePct", () => {
      const date = "2026-12-30";
      const entries: FoodEntry[] = [
        makeEntry({ date, name: "F1", carbs: 50, kcal: 200 }),
        makeEntry({ date, name: "F2", carbs: 40, kcal: 160 }),
        makeEntry({ date, name: "F3", carbs: 30, kcal: 120 }),
        makeEntry({ date, name: "F4", carbs: 20, kcal: 80 }),
        makeEntry({ date, name: "F5", carbs: 10, kcal: 40 }),
        makeEntry({ date, name: "F6", carbs: 50, kcal: 100 }), // ties F1 on carbs, lower kcal -> #2
      ];

      const result = computeMacroContributors({
        entries,
        targets: BASE_TARGETS,
        macro: "carbs",
        scope: { kind: "day", dateKey: date },
      });

      assert.equal(result.totalFoodCount, 6);
      assert.equal(result.topNCount, 5);
      // Top 5: F1(50), F6(50), F2(40), F3(30), F4(20) = 190 / 200 = 95%
      assert.equal(result.topNGrams, 190);
      assert.equal(result.topNSharePct, 95);
    });

    it("handles undefined fiber, zero targets, and empty windows without division by zero", () => {
      const date = "2026-12-30";
      const zeroTargets: DailyTargets = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };

      // Empty window
      const empty = computeMacroContributors({
        entries: [],
        targets: BASE_TARGETS,
        macro: "fiber",
        scope: { kind: "window", complianceEndDateKey: date, windowDays: 7 },
      });
      assert.equal(empty.loggedDays, 0);
      assert.equal(empty.totalMacroGrams, 0);
      assert.equal(empty.avgMacroGrams, 0);
      assert.equal(empty.avgTargetGrams, 30);
      assert.equal(empty.totalTargetGrams, 0);
      assert.equal(empty.pctOfTarget, 0);
      assert.equal(empty.topNCount, 0);
      assert.equal(empty.topNGrams, 0);
      assert.equal(empty.topNSharePct, 0);
      assert.deepEqual(empty.items, []);

      // Logged day with undefined fiber -> 0 items, loggedDays = 1
      const noFiber = computeMacroContributors({
        entries: [makeEntry({ date, name: "Chicken", kcal: 300, protein: 60, fat: 5, carbs: 0 })],
        targets: BASE_TARGETS,
        macro: "fiber",
        scope: { kind: "day", dateKey: date },
      });
      assert.equal(noFiber.loggedDays, 1);
      assert.equal(noFiber.totalMacroGrams, 0);
      assert.equal(noFiber.pctOfTarget, 0);
      assert.equal(noFiber.items.length, 0);

      // Zero target -> shareOfTargetPct and pctOfTarget are 0 (no NaN / Infinity)
      const zeroTargetResult = computeMacroContributors({
        entries: [makeEntry({ date, name: "Oats", kcal: 300, protein: 10, fat: 5, carbs: 50 })],
        targets: zeroTargets,
        macro: "carbs",
        scope: { kind: "day", dateKey: date },
      });
      assert.equal(zeroTargetResult.totalTargetGrams, 0);
      assert.equal(zeroTargetResult.pctOfTarget, 0);
      assert.equal(zeroTargetResult.items[0]!.shareOfTargetPct, 0);
      assert.equal(zeroTargetResult.items[0]!.shareOfIntakePct, 100);

      // Undefined fiber target falls back to resolveFiberTarget
      const targetsWithoutFiber: DailyTargets = { kcal: 2200, protein: 180, fat: 65, carbs: 230 };
      const expectedFiberTarget = resolveFiberTarget(targetsWithoutFiber);
      const fiberDefaultResult = computeMacroContributors({
        entries: [makeEntry({ date, name: "Oats", kcal: 300, protein: 10, fat: 5, carbs: 50, fiber: 12 })],
        targets: targetsWithoutFiber,
        macro: "fiber",
        scope: { kind: "window", complianceEndDateKey: date, windowDays: 30 },
      });
      assert.equal(fiberDefaultResult.avgTargetGrams, expectedFiberTarget);
      assert.equal(fiberDefaultResult.totalTargetGrams, expectedFiberTarget);
    });
  });

  describe("computeMacroCompliance 1:1 parity (property test)", () => {
    it("matches computeMacroCompliance across 7d, 30d, and 90d for all macros including floating-point boundaries", () => {
      const endDate = "2026-12-31";
      const macroArb = fc.constantFrom<MacroKind>("protein", "fat", "carbs", "fiber");
      const windowArb = fc.constantFrom<MacroWindow>(7, 30, 90);
      const entryArb = fc.record({
        dayOffset: fc.integer({ min: -92, max: 1 }),
        name: fc.constantFrom("Oats", "Chicken", "Rice", "Olive Oil", "Banana", "Skyr"),
        kcal: fc.double({ min: 0, max: 900, noNaN: true }),
        protein: fc.double({ min: 0, max: 90, noNaN: true }),
        fat: fc.double({ min: 0, max: 60, noNaN: true }),
        carbs: fc.double({ min: 0, max: 140, noNaN: true }),
        fiber: fc.option(fc.double({ min: 0, max: 25, noNaN: true }), { nil: undefined }),
        planned: fc.boolean(),
      });
      const flagArb = fc.dictionary(
        fc.integer({ min: -90, max: 0 }).map((o) => shiftDateKey(endDate, o)),
        fc.constantFrom<DayLogFlag>("partial", "fasting"),
        { maxKeys: 6 },
      );

      fc.assert(
        fc.property(
          fc.array(entryArb, { minLength: 0, maxLength: 35 }),
          windowArb,
          macroArb,
          flagArb,
          fc.boolean(),
          (rawEntries, windowDays, macro, dayFlags, omitFiberTarget) => {
            const targets: DailyTargets = omitFiberTarget
              ? { kcal: 2200, protein: 180, fat: 65, carbs: 230 }
              : BASE_TARGETS;
            const entries: FoodEntry[] = rawEntries.map((r) =>
              makeEntry({
                date: shiftDateKey(endDate, r.dayOffset),
                name: r.name,
                kcal: Math.round(r.kcal * 10) / 10,
                protein: Math.round(r.protein * 10) / 10,
                fat: Math.round(r.fat * 10) / 10,
                carbs: Math.round(r.carbs * 10) / 10,
                ...(r.fiber !== undefined ? { fiber: Math.round(r.fiber * 10) / 10 } : {}),
                status: r.planned ? "planned" : "eaten",
              }),
            );

            const compliance = computeMacroCompliance(entries, targets, endDate, windowDays, dayFlags);
            const result = computeMacroContributors({
              entries,
              targets,
              macro,
              scope: { kind: "window", complianceEndDateKey: endDate, windowDays },
              dayFlags,
            });

            const metric = compliance[macro];
            assert.equal(result.loggedDays, compliance.loggedDays);
            assert.equal(result.avgMacroGrams, metric.avg);
            assert.equal(result.avgTargetGrams, metric.target);
            assert.equal(result.pctOfTarget, metric.avgPctOfTarget);
          },
        ),
        { numRuns: 200 },
      );
    });
  });
});
