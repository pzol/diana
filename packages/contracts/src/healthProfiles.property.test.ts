import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  ALLERGEN_IDS,
  classifyOffHealthMetadata,
  evaluateMealHealth,
  type MealHealthEntryInput,
} from "./healthProfiles";
import type { AllergenId, IngredientMetadataSource } from "./schemas";

const allergenClauseArb = fc.constantFrom(
  "mąka pszenna",
  "pszenica",
  "słód jęczmienny",
  "płatki owsiane",
  "serwatka w proszku",
  "białka mleka",
  "skim milk",
  "Vollmilchpulver",
  "masa jajowa",
  "Eier",
  "lecytyny (z soi)",
  "sos sojowy",
  "orzechy ziemne",
  "orzechy laskowe",
  "migdały",
  "łosoś",
  "krewetki",
  "sezam",
);

const extraClauseArb = fc.constantFrom(
  "woda",
  "sól",
  "cukier",
  "chleb bezglutenowy",
  "gluten-free",
  "mleko kokosowe",
  "napój migdałowy",
  "mleko bez laktozy",
  "wegański ser",
  "masło kakaowe",
  "cocoa butter",
  "masło orzechowe",
  "makaron ryżowy",
  "wasabi",
  "butternut squash",
  "pasta jajeczna",
  "Może zawierać orzechy",
  "may contain traces of sesame",
);

const allergenArb: fc.Arbitrary<AllergenId> = fc.constantFrom(...ALLERGEN_IDS);

const sourceArb: fc.Arbitrary<IngredientMetadataSource | undefined> = fc.constantFrom(
  "curated",
  "off-tags",
  "off-ingredients",
  "name-inferred",
  undefined,
);

const mealEntryArb: fc.Arbitrary<MealHealthEntryInput> = fc.record({
  name: fc.constantFrom(
    "Chleb pszenny",
    "Chleb bezglutenowy",
    "Mleko 2%",
    "Mleko bez laktozy",
    "Mleko kokosowe",
    "Łosoś pieczony",
    "Masło orzechowe",
    "Ryż basmati",
    "Jajko kurze",
    "Tofu wędzone",
    "Hummus",
  ),
  totalGrams: fc.double({ min: 10, max: 500, noNaN: true }),
  kcal: fc.double({ min: 0, max: 900, noNaN: true }),
  protein: fc.double({ min: 0, max: 80, noNaN: true }),
  fat: fc.double({ min: 0, max: 80, noNaN: true }),
  carbs: fc.double({ min: 0, max: 120, noNaN: true }),
  allergens: fc.option(fc.uniqueArray(allergenArb, { maxLength: 4 }), { nil: undefined }),
  traces: fc.option(fc.uniqueArray(allergenArb, { maxLength: 3 }), { nil: undefined }),
  ingredientMetadataSource: sourceArb,
});

describe("healthProfiles properties", () => {
  test("appending, prepending a sentence, or joining an extra ingredient clause never removes a contains allergen alert", () => {
    fc.assert(
      fc.property(
        fc.array(allergenClauseArb, { minLength: 1, maxLength: 5 }),
        extraClauseArb,
        fc.constantFrom("append-comma", "prepend-sentence", "same-clause-and"),
        (baseClauses, extraClause, mode) => {
          const baseText = baseClauses.join(", ");
          const extendedText =
            mode === "append-comma"
              ? `${baseText}, ${extraClause}`
              : mode === "prepend-sentence"
                ? `${extraClause}. ${baseText}`
                : `${extraClause} i ${baseText}`;

          // Skip same-clause combining with a free-from/vegan/trace claim that explicitly negates the same clause
          if (
            mode === "same-clause-and" &&
            /bezglutenow|gluten-free|bez laktozy|wegańsk|może zawierać|may contain/i.test(extraClause)
          ) {
            return;
          }

          const baseMeta = classifyOffHealthMetadata({ ingredientsText: baseText });
          const extendedMeta = classifyOffHealthMetadata({ ingredientsText: extendedText });

          const baseAllergens = new Set(baseMeta.allergens ?? []);
          const extendedAllergens = new Set(extendedMeta.allergens ?? []);

          for (const allergen of baseAllergens) {
            assert.ok(
              extendedAllergens.has(allergen),
              `Allergen "${allergen}" lost (${mode}) with "${extraClause}" and "${baseText}"`,
            );
          }
        },
      ),
    );
  });

  test("adding an extra meal entry never removes a contains allergen alert", () => {
    fc.assert(
      fc.property(
        fc.array(mealEntryArb, { minLength: 1, maxLength: 4 }),
        mealEntryArb,
        fc.uniqueArray(allergenArb, { minLength: 1, maxLength: 5 }),
        (baseEntries, extraEntry, enabledAllergens) => {
          const prefs = { enabledProfiles: [], enabledAllergens };
          const baseSummary = evaluateMealHealth({ entries: baseEntries, preferences: prefs });
          const extendedSummary = evaluateMealHealth({
            entries: [...baseEntries, extraEntry],
            preferences: prefs,
          });

          assert.ok(baseSummary !== null);
          assert.ok(extendedSummary !== null);

          const baseContains = new Set(
            baseSummary.allergenAlerts.filter((a) => a.status === "contains").map((a) => a.allergenId),
          );
          const extendedContains = new Set(
            extendedSummary.allergenAlerts.filter((a) => a.status === "contains").map((a) => a.allergenId),
          );

          for (const allergen of baseContains) {
            assert.ok(
              extendedContains.has(allergen),
              `Contains alert for "${allergen}" disappeared after adding entry "${extraEntry.name}"`,
            );
          }
        },
      ),
    );
  });
});
