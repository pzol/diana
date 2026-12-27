---
id: 0107-mobile-meal-nutri-score
title: Manual A–E Nutri-Score for Saved Meals and Food Log entries
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, meals, food-log, plan, sync]
---

# Manual A–E Nutri-Score for Saved Meals and Food Log entries

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Calories and macros alone do not capture overall meal quality.** Two meals with identical macros can differ sharply in food quality, processing level, or personal nutrition standards, and Diana currently has no lightweight way to tag that at a glance.
- **Users want their own judgment, not an opaque formula.** Automated Nutri-Score calculations require micronutrients (fiber, sodium, saturated fat, fruit/veg %) that are missing from most logged foods and custom recipes; a simple manual A–E grade lets the user rate each meal in one tap.

### What

- **Optional A–E grade (`"A" | "B" | "C" | "D" | "E"`) on both `SavedMeal` and `FoodEntry`:**
  - Unset by default so existing meals and entries remain clean and backward-compatible.
  - Standard Nutri-Score color palette (dark green `A`, light green `B`, yellow `C`, orange `D`, red `E`) with accessible text contrast in both light and dark themes.
- **Picker in meal & entry forms:**
  - **Saved Meals (`EditMealSheet` in Plan):** compact segmented A–E selector (`[ A ] [ B ] [ C ] [ D ] [ E ]`) where tapping the active grade clears it back to unset.
  - **Logged entries (`EntryEditSheet` on Food Log):** same A–E selector so any individual logged item or meal entry can be rated, overridden, or cleared directly on the timeline.
  - **Inheritance when logging, copying, or sharing:**
    - Logging a `SavedMeal` onto the Food Log (or Quick-Add / Plan logging) copies its `nutriScore` onto the created `FoodEntry` items.
    - Copying, moving, or repeating a day/entry preserves `nutriScore`.
    - Saving a frequent meal bundle or sharing/importing a `SavedMeal` preserves `nutriScore` when present.
- **Color-coded A–E badge in lists:**
  - **Plan tab (`PlanScreen`):** displays the compact color-coded Nutri-Score pill (`A`–`E`) alongside the meal title / summary when set.
  - **Food Log timeline (`TimelineScreen`):** displays the compact color-coded Nutri-Score pill on rated entries (and on saved-meal headers/items when present) without cluttering unrated rows.
- **Local persistence & cross-device sync:**
  - Local SQLite (`entries` table) adds a nullable `nutri_score TEXT` column via an idempotent additive migration; `savedMeals` and sync envelopes carry the optional `nutriScore` field inside their existing JSON payloads so multi-device sync works without a server DB migration.
- **Scope boundary for v1:** Picker, color-coded badge, inheritance, and sync only — no daily average, dashboard widget, or automatic formula calculation yet.

```text
Nutri-Score (optional)
┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐
│ A │ │ B │ │ C │ │ D │ │ E │   (tap active grade again to clear)
└───┘ └───┘ └───┘ └───┘ └───┘

Plan row:       [B] Chicken & Rice Bowl · 13:00 · 640 kcal
Timeline entry: [B] Chicken & Rice Bowl · 420 g · 640 kcal
```

### What it costs

- Small additive schema update in `@diana/contracts` (`NutriScoreSchema`, optional `nutriScore` on `SavedMeal`, `FoodEntry`, and `SharedMealPayload`).
- One idempotent `ALTER TABLE entries ADD COLUMN nutri_score TEXT` migration in mobile SQLite (`foodLogSqliteCore.ts`).
- No server database migration, no new native modules, and no new API routes; existing sync payloads remain backward-compatible.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
