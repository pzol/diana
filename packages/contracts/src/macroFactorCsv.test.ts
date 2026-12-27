import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { exportEntriesToMacroFactorCsv, MACROFACTOR_CSV_HEADERS, parseMacroFactorCsv } from "./macroFactorCsv";
import type { FoodEntry, Hour } from "./schemas";
import { makeFoodEntry } from "./testFixtures";

const SAMPLE_MACROFACTOR_CSV = `"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)","Alcohol (g)","Zinc (mg)"
"2026-11-21","08:20","Skyr to Go Vanille","flasche","1.0","330.0","248","1","32","24",,
"2026-11-21","08:43","Fried Eggs, Whole Egg","medium","3.0","46.8","267","21","1","17",,"1.4"
"2026-11-23","11:00","Apple, Fresh, With Skin","small - 2 3/4"" diameter","1.5","149.0","116","0","31","1",,"0.1"
"2026-12-14","17:30","Protein+ Twarożek","g","200.0","1.0","190","6","4","30",,
`;

describe("MacroFactor CSV import & export", () => {
  test("parses MacroFactor CSV with quoted commas, escaped quotes, Polish UTF-8, and extra columns", () => {
    const parsed = parseMacroFactorCsv(SAMPLE_MACROFACTOR_CSV);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.skippedRows, 0);
    assert.equal(parsed.rows.length, 4);
    assert.deepEqual(parsed.dates, ["2026-11-21", "2026-11-23", "2026-12-14"]);
    assert.equal(parsed.minDate, "2026-11-21");
    assert.equal(parsed.maxDate, "2026-12-14");

    const eggs = parsed.rows[1]!;
    assert.equal(eggs.name, "Fried Eggs, Whole Egg");
    assert.equal(eggs.time, "08:43");
    assert.equal(eggs.hour, 8);
    assert.equal(eggs.servingLabel, "medium");
    assert.equal(eggs.amount, 3);
    assert.equal(eggs.servingGrams, 46.8);
    assert.equal(eggs.totalGrams, 140.4);
    assert.equal(eggs.kcal, 267);
    assert.equal(eggs.fat, 21);
    assert.equal(eggs.carbs, 1);
    assert.equal(eggs.protein, 17);

    const apple = parsed.rows[2]!;
    assert.equal(apple.servingLabel, 'small - 2 3/4" diameter');
    assert.equal(apple.amount, 1.5);

    const twarozek = parsed.rows[3]!;
    assert.equal(twarozek.name, "Protein+ Twarożek");
  });

  test("exports 7d, 30d, and all-time ranges excluding planned entries", () => {
    const entries: FoodEntry[] = [
      makeFoodEntry({ id: "old", date: "2026-10-01", kcal: 300 }),
      makeFoodEntry({ id: "d20", date: "2026-12-01", kcal: 400 }),
      makeFoodEntry({ id: "d3", date: "2026-12-18", kcal: 500 }),
      makeFoodEntry({ id: "today", date: "2026-12-20", kcal: 600 }),
      makeFoodEntry({ id: "planned", date: "2026-12-20", kcal: 900, status: "planned" }),
    ];

    const exp7 = exportEntriesToMacroFactorCsv(entries, "7d", "2026-12-20");
    assert.equal(exp7.rowCount, 2);
    assert.equal(exp7.dayCount, 2);

    const exp30 = exportEntriesToMacroFactorCsv(entries, "30d", "2026-12-20");
    assert.equal(exp30.rowCount, 3);
    assert.equal(exp30.dayCount, 3);

    const expAll = exportEntriesToMacroFactorCsv(entries, "all", "2026-12-20");
    assert.equal(expAll.rowCount, 4);
    assert.equal(expAll.dayCount, 4);
  });

  test("handles 12h AM/PM times, thousands separators, unquoted quotes, and invalid calendar dates", () => {
    const csv = [
      '"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"',
      '"2026-12-20","7:45 PM","Steak Dinner","serving","1","300","1,250.5","45,5","1,200","80"',
      '"2026-12-20","12:15 AM","Late Snack","serving","","","250","5","30","15"',
      '2026-12-20,09:00,Apple 3" diameter,small,1,150,80,0.2,20.4,0.3',
      '"2026-02-31","08:00","Invalid Calendar Date","g","100","1","100","1","1","1"',
    ].join("\n");

    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.skippedRows, 1);

    assert.equal(parsed.rows[0]?.time, "19:45");
    assert.equal(parsed.rows[0]?.hour, 19);
    assert.equal(parsed.rows[0]?.kcal, 1251);
    assert.equal(parsed.rows[0]?.fat, 45.5);
    assert.equal(parsed.rows[0]?.carbs, 1200);

    assert.equal(parsed.rows[1]?.time, "00:15");
    assert.equal(parsed.rows[1]?.hour, 0);
    assert.equal(parsed.rows[1]?.servingGrams, 100);

    assert.equal(parsed.rows[2]?.name, 'Apple 3" diameter');
    assert.equal(parsed.rows[2]?.fat, 0.2);
    assert.equal(parsed.rows[2]?.protein, 0.3);
  });

  test("parses leading-zero EU 3-decimal numbers like '0,500' as decimals rather than thousands", () => {
    const csv = [
      '"Date","Time","Food Name","Serving Size","Serving Qty","Serving Weight (g)","Calories (kcal)","Fat (g)","Carbs (g)","Protein (g)"',
      '"2026-12-20","08:00","Olive Oil","tbsp","0,500","14","60","0,500","0,250","0,100"',
      '"2026-12-20","12:00","Big Meal","serving","1","500","1,200","40","100","90"',
    ].join("\n");

    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.rows.length, 2);

    const oil = parsed.rows[0]!;
    assert.equal(oil.amount, 0.5);
    assert.equal(oil.totalGrams, 7);
    assert.equal(oil.fat, 0.5);
    assert.equal(oil.carbs, 0.3);
    assert.equal(oil.protein, 0.1);

    const meal = parsed.rows[1]!;
    assert.equal(meal.kcal, 1200);
  });

  test("exports and imports optional Fiber (g) column while remaining compatible with legacy CSVs", () => {
    assert.equal(MACROFACTOR_CSV_HEADERS.includes("Fiber (g)"), true);

    const entries: FoodEntry[] = [
      makeFoodEntry({ id: "with-fiber", date: "2026-12-20", name: "Oats", fiber: 8.45 }),
      makeFoodEntry({ id: "zero-fiber", date: "2026-12-20", name: "Chicken", fiber: 0 }),
      makeFoodEntry({ id: "no-fiber", date: "2026-12-20", name: "Mystery Snack" }),
    ];

    const { csv } = exportEntriesToMacroFactorCsv(entries, "all", "2026-12-20");
    assert.ok(csv.startsWith('"Date",'));
    assert.ok(csv.includes('"Fiber (g)"'));

    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.rows[0]?.fiber, 8.5);
    assert.equal(parsed.rows[1]?.fiber, 0);
    assert.equal(parsed.rows[2]?.fiber, undefined);
    assert.equal("fiber" in parsed.rows[2]!, false);

    // Case-insensitive header, EU decimal comma, and invalid/negative fiber cells
    const customCsv = [
      '"Date","Time","Food Name","Calories (kcal)","FIBER (G)"',
      '"2026-12-20","08:00","Rye Bread","220","6,4"',
      '"2026-12-20","12:00","Negative Fiber","100","-2"',
      '"2026-12-20","18:00","Empty Fiber","150",""',
    ].join("\n");
    const parsedCustom = parseMacroFactorCsv(customCsv);
    assert.equal(parsedCustom.rows[0]?.fiber, 6.4);
    assert.equal(parsedCustom.rows[1]?.fiber, undefined);
    assert.equal(parsedCustom.rows[2]?.fiber, undefined);

    // Older CSV without Fiber column parses cleanly with fiber omitted
    const legacyParsed = parseMacroFactorCsv(SAMPLE_MACROFACTOR_CSV);
    assert.equal(legacyParsed.rows[0]?.fiber, undefined);
    assert.equal("fiber" in legacyParsed.rows[0]!, false);
  });

  test("exports and imports optional Alcohol (g) column while remaining backward-compatible", () => {
    assert.equal(MACROFACTOR_CSV_HEADERS.includes("Alcohol (g)"), true);

    const entries: FoodEntry[] = [
      makeFoodEntry({ id: "with-alc", date: "2026-12-20", name: "Pale Ale", alcohol: 14.34 }),
      makeFoodEntry({ id: "zero-alc", date: "2026-12-20", name: "Zero Beer", alcohol: 0 }),
      makeFoodEntry({ id: "no-alc", date: "2026-12-20", name: "Chicken" }),
    ];

    const { csv } = exportEntriesToMacroFactorCsv(entries, "all", "2026-12-20");
    assert.ok(csv.includes('"Alcohol (g)"'));

    const parsed = parseMacroFactorCsv(csv);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.rows[0]?.alcohol, 14.3);
    assert.equal(parsed.rows[1]?.alcohol, 0);
    assert.equal(parsed.rows[2]?.alcohol, undefined);
    assert.equal("alcohol" in parsed.rows[2]!, false);

    // EU decimal comma + missing column backward compatibility
    const customCsv = [
      '"Date","Time","Food Name","Calories (kcal)","Alcohol (g)"',
      '"2026-12-20","19:00","Red Wine","125","14,8"',
    ].join("\n");
    const parsedCustom = parseMacroFactorCsv(customCsv);
    assert.equal(parsedCustom.rows[0]?.alcohol, 14.8);

    const withoutAlcoholHeader = [
      '"Date","Time","Food Name","Calories (kcal)"',
      '"2026-12-20","08:00","Oats","300"',
    ].join("\n");
    const parsedLegacy = parseMacroFactorCsv(withoutAlcoholHeader);
    assert.equal(parsedLegacy.rows[0]?.alcohol, undefined);
    assert.equal("alcohol" in parsedLegacy.rows[0]!, false);
  });

  test("property: exported entries round-trip back through parseMacroFactorCsv", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            hour: fc.integer({ min: 0, max: 23 }),
            name: fc.string({ minLength: 1, maxLength: 32 }).filter((s) => s.trim().length > 0),
            servingLabel: fc.constantFrom("g", "ml", "serving", 'cup "250ml"'),
            amount: fc.integer({ min: 1, max: 500 }),
            servingGrams: fc.integer({ min: 1, max: 300 }),
            kcal: fc.integer({ min: 0, max: 2000 }),
            protein: fc.integer({ min: 0, max: 200 }),
            fat: fc.integer({ min: 0, max: 150 }),
            carbs: fc.integer({ min: 0, max: 300 }),
            fiber: fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
            alcohol: fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (items) => {
          const entries = items.map((item, idx) =>
            makeFoodEntry({
              id: `p-${idx}`,
              date: "2026-12-20",
              hour: item.hour as Hour,
              name: item.name.trim(),
              servingLabel: item.servingLabel,
              amount: item.amount,
              servingGrams: item.servingGrams,
              totalGrams: item.amount * item.servingGrams,
              kcal: item.kcal,
              protein: item.protein,
              fat: item.fat,
              carbs: item.carbs,
              ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
              ...(item.alcohol !== undefined ? { alcohol: item.alcohol } : {}),
              loggedAt: `2026-12-20T${String(item.hour).padStart(2, "0")}:00:00.000Z`,
            }),
          );
          const { csv } = exportEntriesToMacroFactorCsv(entries, "all", "2026-12-20");
          const parsed = parseMacroFactorCsv(csv);
          assert.equal(parsed.error, undefined);
          assert.equal(parsed.rows.length, entries.length);
          assert.equal(
            parsed.rows.reduce((s, r) => s + r.kcal, 0),
            entries.reduce((s, e) => s + e.kcal, 0),
          );
          const expected = [...entries].sort(
            (a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt),
          );
          for (let i = 0; i < expected.length; i += 1) {
            assert.equal(parsed.rows[i]?.fiber, expected[i]?.fiber);
            assert.equal(parsed.rows[i]?.alcohol, expected[i]?.alcohol);
          }
        },
      ),
    );
  });
});
