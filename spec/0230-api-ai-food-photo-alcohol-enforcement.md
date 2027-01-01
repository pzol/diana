---
id: 0230-api-ai-food-photo-alcohol-enforcement
title: AI Food Photo — Require Alcohol & Fiber in Schema and Backfill ABV Fallback
status: release
build: 77
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [api, contracts, ai-photo, alcohol, nutrition, bugfix]
---

# AI Food Photo — Require Alcohol & Fiber in Schema and Backfill ABV Fallback

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md)

## Brief

### Why

- **AI Food Photo silently omits `per100g.alcohol` on alcoholic drinks even when it recognizes them and counts their ethanol calories.** In production, a pitcher of red sangria returned `75 kcal/100g` with `notes: "Assumes red wine mixed with citrus juice/sweetener and ice melt (~7% ABV)..."`, yet left `per100g.alcohol` undefined—causing `Alcohol (g)` to render blank (`—`) in Review, losing alcohol tracking entirely, and triggering a false `"Calories (75 kcal) differ from macro math (~36 kcal)"` Atwater warning.
- **`FOOD_RECOGNITION_RESPONSE_SCHEMA` leaves `alcohol` and `fiber` optional on `per100g`.** Because Gemini structured output is only forced to emit `["kcal", "protein", "fat", "carbs"]`, it routinely drops `alcohol` even when the prompt asks for it.

### What

Apply a backwards-compatible, two-layer fix across `apps/api` and `packages/contracts` (strictly additive — existing mobile clients already accept and render `per100g.alcohol` and `per100g.fiber` without requiring any API version bump):

1. **Require `fiber` and `alcohol` in `FOOD_RECOGNITION_RESPONSE_SCHEMA` (`apps/api/src/lib/aiGateway.ts`):**
   - Update `per100g.required` from `["kcal", "protein", "fat", "carbs"]` to `["kcal", "protein", "fat", "carbs", "fiber", "alcohol"]`.
   - Reinforce the prompt instruction that alcoholic drinks (beer, wine, sangria, cocktails, spirits, cider) must populate `per100g.alcohol` as `ABV% × 0.789` (and non-alcoholic foods use `0`).
2. **Deterministic `% ABV` alcohol fallback in `normalizeAiRecognizedItems` (`packages/contracts/src/aiFoodRecognition.ts`):**
   - When an AI item omits `per100g.alcohol` or returns `0`, check `notes` and `name` for an explicit `% ABV` / `% alc` / `% alk.` / `% alkoholu` / `% obj.` / `% vol` pattern (value-first or label-first, bounded to `0.5%`–`80%` and ignoring non-alcoholic indicators shared with `alcoholEstimation.ts`, including `bez alkoholu`, `bezalkoholowe`, `alcohol-free`, `0% ABV`).
   - Compute `impliedAlcohol = roundMacro(abv * 0.789)` and `macroKcal = 4*P + 9*F + 4*C`.
   - Only backfill `per100g.alcohol` when `kcal > macroKcal` and the unexplained calorie surplus (`kcal - macroKcal`) is at least `50%` of `7 * impliedAlcohol` (confirming the model actually baked ethanol calories into `kcal` while forgetting `alcohol`). Cap the backfilled ethanol to `roundMacro(surplusKcal / 7)` so diluted drinks mentioning an ingredient's ABV cannot overshoot the calorie surplus.
   - Recompute `computeAtwaterWarning(per100g)` **after** the backfill so valid alcoholic drinks no longer trigger false `Check macros` warnings.

#### Worked Example

- Gemini returns for *Red sangria*: `per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9, fiber: 0.1 }` (missing `alcohol`), `notes: "Assumes red wine mixed with citrus juice/sweetener and ice melt (~7% ABV). Ice is excluded from weight."`.
- `macroKcal = 4(0.1) + 9(0) + 4(9) = 36.4 kcal`; surplus = `75 - 36.4 = 38.6 kcal`.
- Parsed ABV = `7%` → `impliedAlcohol = roundMacro(7 * 0.789) = 5.5 g/100g` (`5.5 * 7 = 38.5 kcal`).
- Surplus `38.6 >= 0.5 * 38.5` → backfills `per100g.alcohol = 5.5`.
- Recomputed Atwater expected kcal = `36.4 + 38.5 = 74.9 kcal` vs `75 kcal` → `atwaterWarning = undefined`!
- For `350 g` sangria in mobile Review: `Alcohol (g)` displays `19.3 g` (`~1.4 drinks`) with zero false warnings.
- Counterexample: *Non-alcoholic 0.0% beer* (`0% ABV`, `kcal: 24, carbs: 5.5`) → not backfilled (`alcohol: 0`).
- Counterexample: *Beer where AI already returned `alcohol: 3.9`* → untouched.

### What it costs

No material cost. Zero breaking API changes (strictly additive on existing optional `MacrosSchema` fields), no database migration, and 100% backwards-compatible with all deployed mobile builds.

## Requirements

1. **Require `fiber` and `alcohol` in Gemini structured output schema:**
   - `FOOD_RECOGNITION_RESPONSE_SCHEMA` in `apps/api/src/lib/aiGateway.ts` lists `["kcal", "protein", "fat", "carbs", "fiber", "alcohol"]` in `per100g.required`.
   - `buildNutritionPrompt` explicitly reminds the model to always populate `per100g.alcohol` (`0` for non-alcoholic foods; `ABV% × 0.789` for alcoholic drinks like wine, sangria, beer, cocktails, cider, spirits).
2. **Deterministic `% ABV` alcohol backfill in `normalizeAiRecognizedItems`:**
   - In `packages/contracts/src/alcoholEstimation.ts` (called by `normalizeAiRecognizedItems` in `aiFoodRecognition.ts`), when a recognized item has `per100g.alcohol` missing or `0`, parse explicit `% ABV` / `% alc` / `% alk.` / `% alkoholu` / `% obj.` / `% vol` mentions (value-first or label-first) from `notes` or `name` (in `[0.5, 80]`, skipping shared zero-alcohol markers including `bez alkoholu`).
   - Backfill `per100g.alcohol` only when `kcal - (4*P + 9*F + 4*C)` is at least `50%` of `7 * roundMacro(abv * 0.789)`, capping ethanol at `roundMacro(surplusKcal / 7)`.
   - Compute `computeAtwaterWarning(per100g)` after the backfill so accurately backfilled alcoholic drinks do not emit false Atwater warnings.
   - Preserve existing non-zero `per100g.alcohol` values untouched and remain 100% backwards-compatible with existing mobile clients.

## Implementation plan

- [x] **Slice 1 — Deterministic `% ABV` alcohol backfill in `@diana/contracts` + unit tests**
  - Files: `packages/contracts/src/alcoholEstimation.ts`, `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`
  - Interfaces: Added exported `inferMissingAlcoholFromAbv` in `alcoholEstimation.ts` (sharing zero-alcohol markers and `abvToAlcoholGramsPer100ml`), called inside `normalizeAiRecognizedItems` before `computeAtwaterWarning`, with unit tests covering English/Polish/label-first ABV forms, `bez alkoholu` and other non-alcoholic guardrails, surplus cap, 50% threshold, and 0.5–80% ABV bounds.
- [x] **Slice 2 — Require `fiber` and `alcohol` in `FOOD_RECOGNITION_RESPONSE_SCHEMA` + prompt reinforcement + API tests**
  - Files: `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts` (or existing gateway/route test file)
  - Interfaces: Update `FOOD_RECOGNITION_RESPONSE_SCHEMA.properties.items.items.properties.per100g.required` to include `"fiber"` and `"alcohol"`, tighten prompt wording for alcoholic beverages, and add/verify unit test assertions for the schema and prompt.

## Shipped

- Added `"fiber"` and `"alcohol"` to `per100g.required` in `FOOD_RECOGNITION_RESPONSE_SCHEMA` and reinforced `buildNutritionPrompt` in `apps/api/src/lib/aiGateway.ts` to always populate `per100g.alcohol` for alcoholic beverages (with schema, prompt, and end-to-end sangria tests in `aiGateway.test.ts`).
- Consolidated `inferMissingAlcoholFromAbv` into `packages/contracts/src/alcoholEstimation.ts` (sharing zero-alcohol markers including `bez alkoholu`, supporting English & Polish value-first/label-first ABV phrasing, and capping backfilled ethanol to the calorie surplus) and wired it into `normalizeAiRecognizedItems` in `packages/contracts/src/aiFoodRecognition.ts` before `computeAtwaterWarning`, backed by comprehensive unit tests in `aiFoodRecognition.test.ts`.
