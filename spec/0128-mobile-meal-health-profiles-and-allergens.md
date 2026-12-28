---
id: 0128-mobile-meal-health-profiles-and-allergens
title: Meal health profile ratings, allergen alerts, and instant rule-based recommendations
status: release
build: 59
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, api, contracts, timeline, plan, meal-insights, health-profiles, allergens, openfoodfacts, settings, sync]
---

# Meal health profile ratings, allergen alerts, and instant rule-based recommendations

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Generic meal scores miss condition-specific dietary needs.** Nutri-Score and GI/GL describe general satiety and blood-sugar load, but a user managing Hashimoto's, insulin resistance, IBS, hypertension, or celiac disease cannot tell at a glance whether a logged meal supports or conflicts with their condition—or why.
- **Packaged-food triggers and allergens are invisible once logged.** Diana does not extract Open Food Facts `nova_group`, `allergens_tags`, `traces_tags`, or ingredient signals, so ultra-processed foods, FODMAP triggers, gluten, dairy, and common allergens go unflagged on logged meals.
- **Users with multiple sensitivities need tailored, zero-latency feedback.** People frequently combine a health goal with one or more allergies or intolerances (e.g., Hashimoto's + lactose sensitivity, or IBS + gluten), and need instant, offline-capable guidance on their logged meals without waiting for AI calls or cluttering the timeline for users who do not opt in.

### What

Add opt-in **Health Profiles** and **Allergies & Sensitivities** toggles in Settings, enrich food items with compact Open Food Facts and Polish-staple dietary metadata, and surface deterministic, instant meal suitability ratings, allergen alerts, and rule-based swap/pairing recommendations on logged meals (Timeline & Plan) and inside `MealInsightsSheet`.

#### 1. Opt-in Settings: Health Profiles & Allergies (`Settings → Health & Allergies`)

All toggles default to **OFF** so the existing experience is unchanged until opted in. Preferences persist locally and sync across devices via user settings.

- **Health Profiles** (multi-select toggles):
  1. **Hashimoto's** *(pure food/meal-based)* — evaluates anti-inflammatory whole-food quality, ultra-processing (`NOVA 4`), added sugars, alcohol, glycemic load, and thyroid-supportive staples (selenium, zinc, omega-3 rich foods such as fatty fish, eggs, nuts, seeds, berries, leafy greens).
  2. **Insulin Resistance** — evaluates meal GL/GI, sugars, fiber, and protein/fat pairing relative to available carbs.
  3. **IBS (Low-FODMAP)** — flags common high-FODMAP triggers (onion, garlic, wheat/rye, legumes, high-fructose fruits, polyols, lactose) across items in the meal.
  4. **Hypertension / Heart** — evaluates meal salt/sodium, saturated fat, fiber, alcohol, ultra-processing (`NOVA 4`), and heart-healthy staples.
  5. **Celiac (Gluten-free)** — strict gluten safety check (hard alert rather than a soft score; automatically aligns with the Gluten allergen toggle).
- **Allergies & Sensitivities** (multi-select toggles):
  - **Gluten / Wheat**, **Dairy / Milk**, **Lactose**, **Eggs**, **Soy**, **Peanuts**, **Tree Nuts**, **Fish**, **Shellfish**, **Sesame**.
- **Non-medical disclaimer:** Shown prominently in `Settings → Health & Allergies` AND as a compact footer note inside the `MealInsightsSheet` Health & Allergies section: *"This is general dietary guidance, NOT medical advice. Always consult a doctor or qualified healthcare professional for medical conditions, and always verify product packaging for severe allergies or celiac disease."*

```text
← Health & Allergies
────────────────────────────────────────────
ℹ Dietary guidance only, not medical advice.
  Always check packaging for severe allergies.

HEALTH PROFILES (on logged meals)
  Hashimoto's (food & anti-inflammatory) [●]
  Insulin Resistance (GL, sugars, fiber) [●]
  IBS / Low-FODMAP                       [○]
  Hypertension / Heart                   [●]
  Celiac (strict gluten-free)            [○]

ALLERGIES & SENSITIVITIES
  Gluten / Wheat  [○]    Dairy / Milk   [●]
  Lactose         [●]    Eggs           [○]
  Soy             [○]    Peanuts        [○]
  Tree Nuts       [○]    Fish           [○]
  Shellfish       [○]    Sesame         [○]
```

#### 2. Compact Food Metadata Enrichment (OFF + Curated Polish Staples)

Keep `FoodItem` / `FoodEntry` sync payloads lightweight by storing compact normalized fields instead of raw multi-kilobyte ingredient text:

- **Optional compact metadata on `FoodItem` and `FoodEntry`:**
  - `novaGroup?: 1 | 2 | 3 | 4` (from Open Food Facts `nova_group`, or inferred for curated staples).
  - `allergens?: AllergenId[]` (confirmed allergens present).
  - `traces?: AllergenId[]` (from OFF `traces_tags`, i.e. "may contain").
  - `dietaryTags?: DietaryTag[]` (compact normalized tags such as `fodmap-onion-garlic`, `fodmap-wheat`, `fodmap-legumes`, `fodmap-fructose`, `fodmap-polyols`, `fodmap-lactose`, `thyroid-omega3`, `thyroid-selenium`, `heart-whole-food`, `refined-grain`).
  - `ingredientMetadataSource?: "curated" | "off-tags" | "off-ingredients" | "name-inferred"` so the UI can distinguish verified product metadata from name-only fallback.
- **Data sources:**
  - **Open Food Facts PL & US (`apps/api` + `@diana/contracts`):** extract `nova_group`, `allergens_tags`, `traces_tags`, and classify `ingredients_text_pl` / `ingredients_text` at fetch time into the compact arrays above.
  - **Curated Polish Staples (`polishFoods.ts`):** statically tagged with `novaGroup`, `allergens`, and `dietaryTags`.
  - **Custom / FatSecret / Quick-Add / AI Photo:** nutrient-driven rules (Insulin Resistance, Hypertension, Hashimoto's macro/GI/alcohol signals) work at 100%; allergen, Celiac, and IBS checks run deterministic PL/EN name/category matching and explicitly mark items without ingredient data as **`Unverified`** (never falsely claiming a packaged food is guaranteed allergen- or gluten-free).

#### 3. Logged Meal UI (Timeline & Plan) + Combined `MealInsightsSheet`

- **Logged Meal Row (Timeline & Plan):**
  - Only shown when at least one Health Profile or Allergy is enabled.
  - Adds a single compact pill alongside the existing Nutri-Score and GI/GL badges, prioritizing highest-severity signal so rows stay clean:
    - Hard alert (Celiac / Allergy **Contains**): red pill, e.g. `! Dairy` or `! Gluten` (or `! 2 alerts`).
    - Hard trace / unverified warning (only when no `Contains` alert): amber pill, e.g. `? Gluten`.
    - Otherwise, roll-up of active Health Profiles: e.g. `2 Watch` (amber), `1 Limit` (red), or `✓ Fit` (green when all active profiles are Supportive).
  - Tapping the pill opens `MealInsightsSheet` directly (same unified sheet as Nutri-Score and GI/GL).

```text
08:00 · Breakfast                          [ B ] [ GL 9 ] [ ! Dairy ]
  Skyr naturalny (150g), Jagody (80g), Orzechy brazylijskie (10g)

13:00 · Lunch                              [ C ] [ GL 24 ] [ 2 Watch ]
  Makaron pszenny (90g), Sos pomidorowy z czosnkiem (120g), Kurczak (120g)

19:00 · Dinner                             [ A ] [ GL 6 ] [ ✓ Fit ]
  Łosoś pieczony (150g), Brokuły (150g), Oliwa z oliwek (10g)
```

- **Inside `MealInsightsSheet` (new `HEALTH & ALLERGIES` section):**
  - **Allergen & Celiac Banner (top of section, if any active allergy/Celiac is triggered or unverified):**
    - Distinguishes **`Contains`** (red), **`May contain / Traces`** (amber), and **`Unverified — check label`** (muted amber) with the specific item names that triggered it.
  - **Per-Profile Cards** for each enabled Health Profile:
    - Status badge: **Supportive** (green), **Moderate / Watch** (amber), **Limit** (red), or **Avoid / Safe / Check label** for Celiac.
    - **Why:** up to 2–3 concrete drivers naming the actual meal metrics or items (e.g., *"Ultra-processed (NOVA 4) + 18g sugars"*, *"High meal GL (24) with low fiber (2.5g)"*, *"Salt 2.6g — over half the daily target"*).
    - **Instant Recommendation:** 1–2 deterministic, actionable swap or pairing tips tied directly to the triggered rule (e.g., *"Pair carbs with 20g+ protein or 5g+ fiber to blunt the GL spike"*, *"Swap wheat pasta for buckwheat or rice noodles"*, *"Use fresh herbs instead of garlic/onion powder"*).

#### 4. Deterministic Rule Engine & Worked Examples (`@diana/contracts`)

All ratings and recommendations are pure, synchronous functions in `packages/contracts` (zero network or AI calls):

- **Worked Example A — `13:00 Lunch`: Wheat pasta (90g) + jarred garlic-tomato sauce (120g, NOVA 4, 2.4g salt, 11g sugar) + chicken breast (120g)** — Total: `540 kcal`, `P 42g`, `F 9g`, `C 70g`, `Fiber 4g`, `Sugars 13g`, `Sat. fat 2g`, `Salt 2.6g`, `Meal GL 24 (High)`.
  - **Insulin Resistance → `Limit`**: High Meal GL (`24 ≥ 20`) and sugars (`13g`), partially buffered by `42g` protein. *Recommendation:* `"Reduce pasta portion or swap to whole-grain / legume pasta and add leafy greens for extra fiber."`
  - **IBS (Low-FODMAP) → `Limit`**: 2 high-FODMAP triggers (`wheat pasta`, `garlic in sauce`). *Recommendation:* `"Swap wheat pasta for rice or buckwheat noodles and choose a garlic/onion-free tomato passata."`
  - **Hypertension / Heart → `Limit`**: High meal salt (`2.6g ≥ 2.0g` meal threshold) and NOVA 4 sauce. *Recommendation:* `"Replace jarred sauce with plain passata + fresh basil to cut ~1.8g of salt."`
  - **Hashimoto's → `Moderate / Watch`**: Ultra-processed sauce (`NOVA 4`) and elevated GL (`24`), offset by lean whole-food protein. *Recommendation:* `"Swap jarred sauce for simple passata + olive oil to avoid ultra-processed additives and added sugar."`

- **Worked Example B — `19:00 Dinner`: Baked salmon (150g, `thyroid-omega3`, `thyroid-selenium`) + broccoli (150g) + olive oil (10g)** — Total: `420 kcal`, `P 34g`, `F 26g`, `C 9g`, `Fiber 4.5g`, `Sugars 2g`, `Sat. fat 4.5g`, `Salt 0.4g`, `Meal GL 3 (Low)`, `NOVA 1`.
  - **Hashimoto's → `Supportive`**: Whole foods (`NOVA 1`), rich in omega-3 & selenium (`Łosoś pieczony`), low sugar and low GL.
  - **Insulin Resistance → `Supportive`**: Low Meal GL (`3`) with strong protein (`34g`) and fiber (`4.5g`).
  - **Hypertension / Heart → `Supportive`**: Low salt (`0.4g`), omega-3 fatty fish, and unprocessed whole foods.
  - **Allergies (if Fish enabled) → `! Contains Fish`** (`Łosoś pieczony`).

### What it costs

- **Negligible runtime and storage cost.** Rule evaluation is pure TypeScript in `@diana/contracts` with zero LLM or API latency per meal. Adding compact optional fields (`novaGroup`, `allergens`, `traces`, `dietaryTags`, `ingredientMetadataSource`) adds ~40–120 bytes per food item/entry when present and is backward-compatible with existing synced records (older entries simply evaluate via nutrient + name-inferred rules).
- **Maintenance:** Curated Polish staples and PL/EN keyword dictionaries need clean test coverage so allergen/FODMAP matching stays accurate without false confidence on unverified custom entries.
- **Pre-built SQLite snapshots (planned follow-up):** Extending `apps/api/scripts/import-off-sqlite.py`, `apps/mobile/src/lib/localSqliteFoods.ts`, and `apps/mobile/src/lib/curatedFoodsDb.ts` to populate `nova_group`, `allergens_tags`, `traces_tags`, and `ingredients_text` in pre-built SQLite snapshots is a planned follow-up. Until those snapshots are rebuilt, `apps/api/src/lib/sqliteFoods.ts` gracefully reads the optional columns when present and otherwise leaves metadata unset so the engine honestly marks unannotated packaged foods as `Unverified`.

## Requirements

- **Opt-in Health Profiles & Allergies preferences (`@diana/contracts`, `@diana/mobile`)**:
  - `HealthPreferences` supports toggling any combination of 5 health profiles (`hashimoto`, `insulin-resistance`, `ibs`, `hypertension`, `celiac`) and 10 allergies/sensitivities (`gluten`, `dairy`, `lactose`, `eggs`, `soy`, `peanuts`, `tree-nuts`, `fish`, `shellfish`, `sesame`). All default to disabled (`[]`).
  - Preferences persist locally, sync via the existing `preferences` sync record, and are configurable in a dedicated `Settings → Health & Allergies` subscreen with a prominent non-medical disclaimer (*not medical advice; always consult a doctor or qualified healthcare professional; always verify product labels*).
- **Compact food health metadata & OFF enrichment (`@diana/contracts`, `@diana/api`)**:
  - `FoodItem`, `FoodEntry`, and `SavedMealItem` accept optional backward-compatible fields: `novaGroup` (`1`–`4`), `allergens`, `traces`, `dietaryTags`, and `ingredientMetadataSource` (`"curated" | "off-tags" | "off-ingredients" | "name-inferred"`).
  - Open Food Facts PL & US search/barcode requests include `nova_group,allergens_tags,traces_tags,ingredients_text_pl,ingredients_text` and normalize them at fetch time into compact arrays without storing raw ingredient text on entries.
  - Curated Polish staples (`polishFoods.ts`) are tagged with deterministic `novaGroup`, `allergens`, and `dietaryTags`.
  - Entries logged from foods carry their compact health metadata into `FoodEntry` / `SavedMealItem`.
- **Deterministic meal evaluation & instant recommendations (`@diana/contracts`)**:
  - `evaluateMealHealth` is pure, synchronous, offline-first, and evaluates active health profiles and allergies/sensitivities for a logged meal (using macros, GI/GL, compact metadata, and PL/EN name fallback).
  - Each active allergy (and `celiac` for gluten) reports `contains`, `traces`, `unverified` (when no ingredient/curated metadata exists on any item), or `clear`, naming the triggering items.
  - Each active health profile produces a rating (`supportive` | `moderate` | `limit`, or `safe` | `check-label` | `avoid` for celiac), up to 3 concrete meal-specific drivers, and 1–2 instant rule-based swap/pairing recommendations.
  - A compact roll-up badge summary (`MealHealthBadgeSummary`) selects the highest-priority single pill for meal rows (`! <Allergen>` / `! N alerts` → `? <Allergen>` → `N Limit` / `N Watch` → `✓ Fit`).
- **Logged meal UI & `MealInsightsSheet` integration (`@diana/mobile`)**:
  - When no health profiles or allergies are enabled, logged meal rows and `MealInsightsSheet` remain completely unchanged.
  - When at least one profile or allergy is enabled, Timeline and Plan logged meal rows display `MealHealthPill` alongside Nutri-Score and GI/GL; tapping it opens `MealInsightsSheet`.
  - `MealInsightsSheet` renders the new **Health & Allergies** section (allergen/celiac alert banner + per-profile suitability cards with drivers and instant tips + metadata source note + non-medical disclaimer reminding the user to always consult a doctor + navigation to `/settings/health-profiles`).
- **Quality gates**: `@diana/contracts`, `@diana/api`, and `@diana/mobile` typecheck, lint, format, and unit tests pass cleanly with zero hard-coded hex colors in new mobile components.

## Implementation plan

- [x] **Slice 1 — Contracts schemas, OFF/staple metadata classifier, and deterministic meal health engine (`@diana/contracts`)**
  - **Files**: `packages/contracts/src/schemas.ts`, `packages/contracts/src/healthProfiles.ts`, `packages/contracts/src/healthProfiles.test.ts`, `packages/contracts/src/offSearch.ts`, `packages/contracts/src/offSearch.test.ts`, `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/index.ts`.
  - **Interfaces**: `HealthProfileId`, `AllergenId`, `DietaryTag`, `NovaGroup`, `IngredientMetadataSource`, `HealthPreferences`, `DEFAULT_HEALTH_PREFERENCES`, `FoodHealthMetadata`, `AllergenMatchStatus`, `MealAllergenAlert`, `MealHealthProfileRating`, `MealHealthBadgeSummary`, `MealHealthSummary`, `classifyOffHealthMetadata`, `inferFoodHealthMetadata`, `evaluateMealHealth`.
- [x] **Slice 2 — API Open Food Facts metadata propagation (`@diana/api`)**
  - **Files**: `apps/api/src/lib/openFoodFacts.ts`, `apps/api/src/lib/openFoodFacts.test.ts`, `apps/api/src/lib/sqliteFoods.ts`, `apps/api/src/lib/sqliteFoods.test.ts`.
  - **Interfaces**: `OFF_SEARCH_FIELDS` / `OFF_BARCODE_FIELDS` propagation in live OFF search & barcode lookups, plus safe optional `novaGroup` / `allergens` / `traces` / `dietaryTags` / `ingredientMetadataSource` hydration on mapped `FoodItem`s.
- [x] **Slice 3 — Mobile preferences sync, `Settings → Health & Allergies`, `MealHealthPill`, and `MealInsightsSheet` section (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogRuntime.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/features/settings/HealthProfilesSettingsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/settings/health-profiles.tsx`, `apps/mobile/src/features/shared/MealHealthPill.tsx`, `apps/mobile/src/features/shared/MealInsightsSheet.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`.
  - **Interfaces**: `healthPreferences` state & sync persistence, `toggleHealthProfile`, `toggleAllergen`, `HealthProfilesSettingsCard`, `MealHealthPill`, `MealInsightsData.healthSummary`.

## Shipped

- Added opt-in **Health Profiles** (`hashimoto`, `insulin-resistance`, `ibs`, `hypertension`, `celiac`) and **Allergies & Sensitivities** (`gluten`, `dairy`, `lactose`, `eggs`, `soy`, `peanuts`, `tree-nuts`, `fish`, `shellfish`, `sesame`) schemas, compact optional food health metadata (`novaGroup`, `allergens`, `traces`, `dietaryTags`, `ingredientMetadataSource`), and the deterministic offline meal evaluation engine (`classifyOffHealthMetadata`, `inferFoodHealthMetadata`, `evaluateMealHealth`, `pickFoodHealthMetadata`, `HEALTH_GUIDANCE_DISCLAIMER`) in `packages/contracts/src/healthProfiles.ts` with unit and `fast-check` monotonicity property tests.
- Extended Open Food Facts search & barcode field extraction (`packages/contracts/src/offSearch.ts`), curated Polish staple tagging (`packages/contracts/src/polishFoods.ts`), and API SQLite optional column hydration (`apps/api/src/lib/sqliteFoods.ts`) while keeping variable composites, NOVA 4 staples, and unannotated foods honestly marked as `name-inferred` / `unverified`.
- Persisted and synced `healthPreferences` and atomic entry health metadata across `foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`, `syncDiff`, `syncPull`, `planHelpers`, `AddFoodSheet`, and `historicFoods`.
- Added **More & Settings → Health & Allergies** (`HealthProfilesSettingsCard`, `/settings/health-profiles`), the compact `MealHealthPill` on Timeline and Plan logged meal rows, and the new **Health & Allergies** section in `MealInsightsSheet` featuring allergen/celiac alert banners, per-profile suitability cards with drivers and instant rule-based swap/pairing tips, and a prominent non-medical disclaimer (*NOT medical advice; always consult a doctor or qualified healthcare professional*).
