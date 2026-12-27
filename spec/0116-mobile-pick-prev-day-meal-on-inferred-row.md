---
id: 0116-mobile-pick-prev-day-meal-on-inferred-row
title: Select any previous-day meal from empty inferred meal rows
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, food-log, timeline, copy, reminders, ux]
---

# Select any previous-day meal from empty inferred meal rows

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0115-mobile-inferred-meal-copy-yesterday.md](./0115-mobile-inferred-meal-copy-yesterday.md), [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md)

## Brief

### Why

- **Yesterday's meal at the same hour is not always the meal you want to repeat.** Eating yesterday's dinner leftovers for lunch—or eating lunch two hours later than usual yesterday—leaves the auto-matched `[h - 1, h + 1]` suggestion pointing at the wrong meal.
- **Inferred meal rows hide the copy shortcut whenever yesterday's schedule shifted by more than an hour.** If a user usually eats lunch at `13:00` but ate at `15:00` yesterday, `0115` shows no copy prompt at `13:00` at all, forcing them to navigate back to yesterday and copy manually.
- **Keeping the 1-tap default fast while allowing a quick override avoids extra friction.** Most days the matched hour is right, so picking a different meal from yesterday should be an optional secondary trigger rather than an extra mandatory step.

### What

Extend the empty inferred meal row prompt from `0115` so users can either 1-tap copy the matched meal or pick **any** eaten meal from the previous day via a lightweight bottom sheet.

#### 1. Previous-Day Meal Options & Suggestion States (`foodLogEngine.ts`)

- Collect all eaten meal hours (`status !== "planned"`) on `prevDate = shiftDateKey(selectedDate, -1)`, sorted chronologically by `sourceHour` (`0..23`), each summarized with `sourceDate`, `sourceHour`, `entryIds`, `mealSummary` (explicit `mealLabel` or `Lead + N`), `itemCount`, and `totals` (`Macros`).
- For each inferred usual meal hour `h` on `selectedDate` (using `inferUsualMealHours(entries, todayDate)`, suppressed on fasting days or when `selectedDate` already has any entry in `[h - 1, h + 1]`):
  - **When `prevDate` has no eaten meals at all:** emit no suggestion (render the standard `Tap to log at HH:00` row).
  - **When `prevDate` has an eaten meal in `[h - 1, h + 1]` (exact `h`, then `h - 1`, then `h + 1`):** emit a suggestion with `matchedMeal` set to that meal and `availableMeals` listing all eaten meals from `prevDate`.
  - **When `prevDate` has no eaten meal in `[h - 1, h + 1]`, but has `≥ 1` eaten meal at other hours:** emit a suggestion with `matchedMeal: null` and `availableMeals` listing all eaten meals from `prevDate`.

#### 2. Empty Row Actions (`TimelineScreen`)

- **Case A — Direct match exists (`matchedMeal !== null`):**
  - Preserves the 1-tap `Copy` pill for `matchedMeal`.
  - When `availableMeals.length > 1`, adds a compact secondary `Other` button (or chevron/list pill) beside `Copy` that opens the previous-day meal picker sheet for `(selectedDate, h)`:

  ```text
  08:00 │ ┌──────────────────────────────────────────────────────────────┐
        │ │ Tap to log at 08:00                                        + │
        │ │ ──────────────────────────────────────────────────────────── │
        │ │ Copy from yesterday?  Owsianka + 1 · 520 kcal  [Other] [Copy]│
        │ └──────────────────────────────────────────────────────────────┘
  ```

- **Case B — No window match, but other meals exist on `prevDate` (`matchedMeal === null`):**
  - Renders the prompt row with `Copy from yesterday?` (or `today?` / `previous day?`), subtitle `Pick from N meals` (or the single meal's summary when `availableMeals.length === 1`), and a `Pick` (or `Copy` when only 1 meal exists) action:

  ```text
  13:00 │ ┌──────────────────────────────────────────────────────────────┐
        │ │ Tap to log at 13:00                                        + │
        │ │ ──────────────────────────────────────────────────────────── │
        │ │ Copy from yesterday?  Pick from 2 meals               [Pick] │
        │ └──────────────────────────────────────────────────────────────┘
  ```

- Hidden during `selectionMode` (same as `0115`).

#### 3. Previous-Day Meal Picker Sheet (`CopyPreviousDayMealSheet`)

- Uses `@/ui` `Sheet` and `themedStyles((c) => ...)` (no hard-coded hex colors).
- Title shows relative source day and target hour, e.g. `Copy from yesterday → 13:00`.
- Lists every eaten meal from `prevDate` chronologically (`08:00`, `15:00`, `20:00`), displaying:
  - Source hour (`formatHour(meal.sourceHour)`), optional `Usual match` badge on `matchedMeal`,
  - Meal summary (`mealSummary`) and item count,
  - Calories and `P / F / C` macro breakdown (`tabular`).
- Tapping any meal row copies its `entryIds` into `(selectedDate, targetHour)` through the existing `handleCopyInferredMeal` path (live-snapshot double-tap guard, `foodLogActions.copyEntries`, automatic `eaten` vs future `planned` status, `food_entry_add` analytics, and timed Undo banner) and closes the sheet.

#### Worked Example

- User's inferred usual meal hours: `[8, 13, 19]`.
- Yesterday (`2026-12-26`), the user logged:
  - `08:00`: *Owsianka* + *Skyr* (`520 kcal`)
  - `15:00`: *Kurczak z ryżem* (`640 kcal`)
  - `20:00`: *Twaróg z miodem* (`340 kcal`)
- Today (`2026-12-27`), nothing logged yet:
  - Row `08:00` → matches `08:00` (*Owsianka + 1 · 520 kcal*), shows **`Other`** + **`Copy`**. Tapping **`Other`** opens the sheet with all 3 meals from yesterday (`08:00` badged `Usual match`, `15:00`, `20:00`); tapping `20:00` copies *Twaróg z miodem* into today at `08:00` with Undo.
  - Row `13:00` → no meal in `[12, 14]` yesterday, so `matchedMeal` is `null`; shows `Copy from yesterday?` · `Pick from 3 meals` + **`Pick`**. Tapping **`Pick`** opens the sheet; tapping `15:00` copies *Kurczak z ryżem* into today at `13:00` with Undo.
  - Row `19:00` → matches `20:00` (`h + 1`), shows **`Other`** + **`Copy`**.

### What it costs

- **No material cost.** Reuses `inferUsualMealHours`, `foodLogActions.copyEntries`, `@/ui` `Sheet`, and `TimelineScreen`'s existing Undo banner. No database schema, API, sync, or native dependency changes are required.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
