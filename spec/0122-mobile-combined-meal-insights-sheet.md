---
id: 0122-mobile-combined-meal-insights-sheet
title: Combined meal insights sheet with score explanations and GI/GL breakdown
status: release
build: 58
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, timeline, plan, nutri-score, glycemic-index, ux]
---

# Combined meal insights sheet with score explanations and GI/GL breakdown

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Meal quality is split across two separate popups.** On the Timeline (both meal rows and the daily summary header) and the Plan screen, tapping the Nutri-Score badge (`A`–`E`) opens `NutriScoreBreakdownSheet` while tapping the GI/GL pill opens `GlycemicBreakdownSheet`, forcing two round-trips to inspect one meal.
- **Raw pillar numbers do not explain *why* a meal scored well or poorly.** Seeing `26 / 100`, `11 / 40`, `0 / 20`, or `~GI 68` alongside `GL 4.8 · Low` leaves users guessing what pulled the score up or down, why a medium/high-GI food still has a low GL, or what simple change would improve the meal.
- **Both sheets duplicate chrome and navigation.** Both render separate bottom sheets with identical navigation to `/settings/food-database` and separate warning banners for estimated data.

### What

Replace `NutriScoreBreakdownSheet` and `GlycemicBreakdownSheet` with a single, combined bottom sheet (`MealInsightsSheet`) that shows the full nutrition score, glycemic index/load, and a plain-language explanation of what drives the score up or down.

#### 1. Single entry point from all score & GI/GL badges

- On `TimelineScreen` (per-hour meal rows and the `CONSUMED` daily summary card) and `PlanScreen` (meal cards), tapping **either** the `NutriScoreBadge` **or** the `GlycemicPill` opens `MealInsightsSheet` populated with all available data for that meal (or day).
- Graceful degradation when only one metric is active:
  - If Nutri-Score is `"off"` (or unavailable), the sheet renders the Glycemic section and glycemic explanation without empty Nutri-Score placeholders.
  - If `showGlycemicIndex` is `false` (or the meal has no available carbs), the sheet renders the Nutrition Score section and score explanation cleanly.

#### 2. Combined Sheet Layout (`MealInsightsSheet`)

Uses `@/ui` `Sheet` (`variant="bottom"`) and `themedStyles((c) => ...)`:

```text
07:00 meal                                              ✕
44 kcal · P 1g · F 2g · C 7g · 7g avail. carbs
──────────────────────────────────────────────────────────
┌────────────────────────────────────────────────────────┐
│ [ D~ ]  Satiety / Macro-NRF        MEAL GI   MEAL GL   │
│         26 / 100                   ~68 Med   4.8 Low   │
└────────────────────────────────────────────────────────┘

WHY THIS SCORE
┌────────────────────────────────────────────────────────┐
│ Low satiety score — very calorie-dense with little     │
│ protein and unknown fiber, though the small portion    │
│ keeps glycemic load low.                               │
│                                                        │
│ ↑ What helps                                           │
│  • Low glycemic load (4.8) — small carb portion (7g)   │
│    keeps blood-sugar impact mild despite medium GI.    │
│                                                        │
│ ↓ What pulls it down                                   │
│  • Very calorie-dense (489 kcal/100 g, 0/20 pts) —     │
│    small portions pack lots of energy.                 │
│  • Low protein density (2.3 g/100 kcal, 11/40 pts) —   │
│    adding lean protein lifts this score quickly.       │
│  • Fiber is missing on logged items (grade capped at B)│
└────────────────────────────────────────────────────────┘

NUTRITION SCORE BREAKDOWN
┌────────────────────────────────────────────────────────┐
│ Protein density                                11 / 40 │
│ 2.3 g/100 kcal · Higher is better (target ≥ 8 g)       │
│ ██████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │
└────────────────────────────────────────────────────────┘
... (Fiber density, Energy density, Macro balance)

GLYCEMIC IMPACT
  ITEM CONTRIBUTIONS (meal mode) / MEAL BREAKDOWN (day)
┌────────────────────────────────────────────────────────┐
│ Biscoff Europe's Favourite Cookie...          [~GI 68] │
│ 9g · 7g avail. carbs · 100% share               GL 4.8 │
└────────────────────────────────────────────────────────┘

DATA NOTES
┌────────────────────────────────────────────────────────┐
│ • Nutrition score estimated — missing fiber (capped B) │
│ • 100% carb coverage · ~ values estimated from macros  │
└────────────────────────────────────────────────────────┘

[ Nutrition & GI settings ]
```

#### 3. Deterministic plain-language explanations (`@diana/contracts`)

Add a pure, local-first explanation builder in `packages/contracts` (zero network or AI calls) that inspects `MealNutriScoreResult` and/or `MealGlycemicSummary` / `DailyGlycemicSummary` and produces:

- **`headline`**: One plain-language sentence summarizing the overall meal/day quality and glycemic context.
- **`positives` ("What helps")**: Up to 3 concise, human-readable drivers that lift the score or keep glycemic impact steady, ordered by impact.
- **`negatives` ("What pulls it down")**: Up to 3 concise, human-readable drivers that drag the score down or raise glycemic load, ordered by impact, with brief actionable framing where helpful.
- **Scoring-system-aware rules**:
  - **Satiety / Macro-NRF**:
    - Protein density (`40 pts`): positive when `>= 28/40` (`>= 5.6 g/100 kcal`); negative when `< 16/40` (`< 3.2 g/100 kcal`).
    - Fiber density (`30 pts`): positive when `>= 18/30`; negative when known and `< 9/30`; missing-fiber note when unknown (`grade capped at B`).
    - Energy density (`20 pts`): positive when `>= 14/20` (`<= 192 kcal/100 g`); negative when `<= 4/20` (`>= 312 kcal/100 g`).
    - Macro balance (`-15` to `+10 pts`): positive when `>= 8/10`; negative when `< 4/10` (distinguishing high fat share vs refined-carb/sugar penalty when `points < 0`).
  - **Nutri-Score 2023 (EU)**:
    - Highlights the highest-penalty negative pillars (`energy`, `saturatedFat`, `sugars`, `salt` with `points >= 3`, sorted by points descending).
    - Highlights strong positive pillars (`fiber`, `protein` with `points >= 2`).
    - Explicitly explains the EU protein cap when `negativePts >= 11` and protein credit was zeroed.
  - **Glycemic Index & Load** (meal and daily):
    - Explains GI vs GL interaction:
      - Low GI + Low GL → steady blood-sugar response (positive).
      - Med/High GI + Low GL → fast-digesting carbs, but small portion keeps overall load low (positive/nuanced).
      - Low GI + Med/High GL → slower carbs, but large carb portion raises overall load (negative).
      - Med/High GI + Med/High GL → fast carbs and larger portion produce a sharper blood-sugar spike (negative).
    - **Why Glycemic Load matters (`glImpactNote`)**: Always includes a concise, practical plain-language explanation of how this meal's or day's GL band actually affects the user, plus a one-line GI-vs-GL framing (`"GI is how fast carbs raise blood sugar; GL factors in portion size to show the real impact."`) and the band scale (`Meal GL: Low ≤ 10 · Med 11–19 · High ≥ 20` or `Daily GL: Low < 80 · Med 80–119 · High ≥ 120`):
      - **Low GL** (`≤ 10` meal / `< 80` day): Gentle, steady blood-sugar rise — supports stable energy and helps prevent post-meal crashes or rebound cravings.
      - **Medium GL** (`11–19` meal / `80–119` day): Moderate blood-sugar rise — steady for most people, especially around activity or with protein and fiber, though larger portions can bring hunger back sooner.
      - **High GL** (`≥ 20` meal / `≥ 120` day): Sharper blood-sugar spike and insulin response — useful for quick energy around hard workouts, but at rest can cause an energy dip and earlier hunger; pairing with protein, fiber, or fat slows absorption.
    - In meal mode with 2+ carb-bearing items, calls out the top carb/GL contributor when it accounts for `>= 50%` of available carbs.
    - In daily mode, interprets Daily GL against the `< 80` Low / `80–119` Med / `>= 120` High thresholds.
- **Pillar direction hints**: Each nutrition pillar card also shows a brief directional hint (e.g., `Target ≥ 8 g/100 kcal`, `Lower kcal/100 g scores higher`, or `Adds penalty points` / `Subtracts penalty points` for Nutri-Score 2023).

#### 4. Daily mode & unified footer

- **Daily mode** (opened from the Timeline `CONSUMED` header's Nutri-Score badge or Daily GL pill): shows the day's Nutri-Score + Daily Glycemic Load in the top hero, day-level `WHY THIS SCORE` drivers, Nutrition Score pillar breakdown, and `MEAL BREAKDOWN` by hour.
- **Consolidated data notes**: Combines missing-nutrient estimation notes and GI carb-coverage/estimation notes into a single `DATA NOTES` callout box when any value is estimated or partial.
- **Single settings button**: Footer button `"Nutrition & GI settings"` closes the sheet and navigates to `/settings/food-database`.
- **Cleanup**: Remove the superseded `NutriScoreBreakdownSheet.tsx` and `GlycemicBreakdownSheet.tsx` once all callers migrate to `MealInsightsSheet`.

#### Worked Example

For the logged `07:00 meal` containing 9 g of `Biscoff Europe's Favourite Cookie With Coffee` (`44 kcal`, `P 1g`, `F 2g`, `C 7g`, fiber unknown, `~GI 68 Med`, `GL 4.8 Low`, Satiety score `26 / 100` grade `D~`):
- **Hero**: `D~` (`26 / 100`, Satiety / Macro-NRF) alongside `MEAL GI ~68 · Med` and `MEAL GL 4.8 · Low`.
- **Headline**: `"Low satiety score — very calorie-dense with little protein and unknown fiber, though the small portion keeps glycemic load low."`
- **What helps**:
  - `"Low glycemic load (4.8) — small carb portion (7g) keeps blood-sugar impact mild despite medium GI (~68)."`
- **What pulls it down**:
  - `"Very calorie-dense (489 kcal/100 g, 0/20 pts) — small portions pack lots of energy."`
  - `"Low protein density (2.3 g/100 kcal, 11/40 pts) — adding lean protein lifts this score quickly."`
  - `"Fiber is missing on logged items, capping the grade at B."`

### What it costs

- **No material cost.** All explanation rules are pure deterministic TypeScript functions in `@diana/contracts` with zero API, AI, or database overhead. Net mobile code footprint decreases slightly by replacing two separate sheet components with one shared sheet.

## Requirements

- **Combined sheet entry points**: Tapping either the Nutri-Score badge (`A`–`E`) or the GI/GL pill on a Timeline meal row, the Timeline `CONSUMED` daily summary card, or a Plan screen meal card opens a single combined `MealInsightsSheet` populated with all available nutrition score, macro summary, and glycemic data for that meal or day.
- **Graceful partial-feature rendering**: When Nutri-Score is `"off"` (or unavailable for the meal/day), the sheet renders only the glycemic summary, glycemic explanations, and item/meal breakdown. When `showGlycemicIndex` is `false` (or no available carbs exist), the sheet renders only the nutrition score summary, score explanations, and pillar breakdown.
- **Plain-language explanations (`@diana/contracts`)**:
  - `explainMealInsights` produces a deterministic `headline`, up to 3 `positives` ("What helps"), up to 3 `negatives` ("What pulls it down" / "Watch-outs"), and (when glycemic data is present) a `glImpactNote` explaining how the meal or day's GL band affects energy, blood sugar, and hunger, plus a GI-vs-GL one-liner and band scale.
  - Supports both `satiety` (Satiety / Macro-NRF) and `nutriscore-2023` (Nutri-Score 2023 EU, including the 11+ negative points protein cap), plus both meal and daily glycemic summaries (including top carb-driver callout when 2+ items and top item `>= 50%` share).
  - `getNutriScorePillarHint` returns a concise directional target/meaning hint for every pillar key across both scoring systems.
- **Consolidated data notes & settings navigation**: Missing-nutrient estimation warnings and GI coverage/estimation notes appear together in one `DATA NOTES` box at the bottom of the sheet; a single footer button `"Nutrition & GI settings"` closes the sheet and navigates to `/settings/food-database`.
- **No superseded sheet duplication**: `NutriScoreBreakdownSheet.tsx` and `GlycemicBreakdownSheet.tsx` are removed once all callers use `MealInsightsSheet.tsx`.
- **Quality gates**: `@diana/contracts` and `@diana/mobile` typecheck, lint, format, and unit tests pass cleanly with zero hard-coded hex colors in the new sheet.

## Implementation plan

- [x] **Slice 1 — Deterministic meal insights explanation engine (`@diana/contracts`)**
  - **Files**: `packages/contracts/src/mealInsights.ts`, `packages/contracts/src/mealInsights.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces**: `MealInsightsDriver`, `MealInsightsExplanation`, `MealInsightsExplanationInput`, `explainMealInsights(input)`, `getNutriScorePillarHint(pillar, system)`, `getGlycemicLoadImpactNote(band, mode)`.
- [x] **Slice 2 — Combined `MealInsightsSheet` component & screen wiring (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/shared/MealInsightsSheet.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, delete `apps/mobile/src/features/shared/NutriScoreBreakdownSheet.tsx` and `apps/mobile/src/features/shared/GlycemicBreakdownSheet.tsx`.
  - **Interfaces**: `MealInsightsSheet`, `MealInsightsSheetProps`, `MealInsightsData`, `MealInsightsMacroSummary`, `DailyGlycemicMealRow`.

## Shipped

- Added deterministic meal & daily insight explanation engine (`explainMealInsights`, `getNutriScorePillarHint`, `getGlycemicLoadImpactNote`) in `packages/contracts/src/mealInsights.ts` with unit and regression tests in `packages/contracts/src/mealInsights.test.ts` covering both **Satiety / Macro-NRF** and **Nutri-Score 2023 (EU)** scoring systems, meal & daily glycemic index/load interactions, plain-language GL real-world impact notes, partial carb-coverage handling, and dominant carb-driver callouts.
- Added the combined `MealInsightsSheet` component (`apps/mobile/src/features/shared/MealInsightsSheet.tsx`) displaying the unified Nutri-Score + GI/GL hero, plain-language **Why this score** drivers (`What helps` / `What pulls it down` or `Watch-outs`), nutrition pillar breakdown with directional target hints, glycemic impact & item/hourly meal breakdown, consolidated **Data notes**, and a single **Nutrition & GI settings** footer button.
- Wired `TimelineScreen` (per-hour meal rows and the `CONSUMED` daily summary card) and `PlanScreen` (meal cards) so tapping either the Nutri-Score badge or GI/GL pill opens `MealInsightsSheet`, and removed the superseded `NutriScoreBreakdownSheet.tsx` and `GlycemicBreakdownSheet.tsx`.
