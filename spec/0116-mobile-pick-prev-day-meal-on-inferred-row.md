---
id: 0116-mobile-pick-prev-day-meal-on-inferred-row
title: Select any previous-day meal from empty inferred meal rows
status: release
build: 55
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
  - When `availableMeals.length > 1`, renders a clean 2-line prompt stack so neither the question nor the meal summary truncates on narrow screens: line 1 shows `Copy from yesterday?` with an `Other meal ▾` trigger on the right, and line 2 shows the meal summary + kcal with the `Copy` pill on the right:

  ```text
  08:00 │ ┌──────────────────────────────────────────────────────────────┐
        │ │ Tap to log at 08:00                                        + │
        │ │ ──────────────────────────────────────────────────────────── │
        │ │ Copy from yesterday?                           Other meal ▾  │
        │ │ Owsianka + 1 · 520 kcal                               [Copy] │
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

- **Previous-day meal options & suggestion model (`apps/mobile`):**
  - `PreviousDayMealOption` represents one eaten meal hour on `prevDate = shiftDateKey(selectedDate, -1)` with `sourceDate`, `sourceHour`, `entryIds`, `mealSummary` (explicit `mealLabel` if present, else `Lead + N`), `itemCount`, and `totals` (`Macros`).
  - `getInferredMealCopySuggestions(state, selectedDate, todayDate, options)` returns `Map<Hour, InferredMealCopySuggestion>` where each suggestion contains `targetHour`, `sourceDate`, `questionLabel`, `shortSourceLabel`, `matchedMeal: PreviousDayMealOption | null` (matched in `[h, h - 1, h + 1]` preference order clamped to `0..23`), and `availableMeals: PreviousDayMealOption[]` (all eaten meal hours on `prevDate` sorted chronologically by `sourceHour`).
  - Suppresses all suggestions when `isFastingDay` is true, when fewer than 4 logged days exist in the 14-day lookback, or when `prevDate` has zero eaten entries; suppresses an individual inferred hour `h` when `selectedDate` already has any entry (eaten or planned) within `[h - 1, h + 1]`.
  - Unit tests in `foodLogEngine.test.ts` cover `matchedMeal` + multi-meal `availableMeals`, `matchedMeal: null` fallback when `prevDate` has meals outside `[h - 1, h + 1]`, chronological ordering of `availableMeals`, exclusion of planned entries on `prevDate`, suppression rules, boundary hours `0` and `23`, and relative day labels.
- **Previous-day meal picker sheet (`apps/mobile`):**
  - `CopyPreviousDayMealSheet` uses `@/ui` `Sheet` and `themedStyles((c) => ...)` (no hard-coded hex colors).
  - Displays header `Copy from <shortSourceLabel> → <HH:00>` and lists every meal in `availableMeals` chronologically with source hour badge, optional `Usual match` badge on `matchedMeal`, meal summary, rounded kcal, `P / F / C` macros (`tabular`), and `Copy` pill.
  - Tapping a meal calls `onSelectMeal(meal)` and closes the sheet.
- **Timeline empty-row actions & Undo (`apps/mobile`):**
  - In `TimelineScreen`, empty inferred rows (outside `selectionMode`) render:
    - Case A (`matchedMeal !== null`): when `availableMeals.length > 1`, 2-line prompt stack with `questionLabel` + `Other meal ▾` (opens `CopyPreviousDayMealSheet`) on line 1 and `matchedMeal.mealSummary · kcal` + `Copy` pill (1-tap copy of `matchedMeal`) on line 2; when `availableMeals.length === 1`, the compact single-row 1-tap `Copy` prompt.
    - Case B (`matchedMeal === null` and `availableMeals.length > 0`): when `availableMeals.length === 1`, direct 1-tap `Copy` for that single meal; when `availableMeals.length > 1`, `questionLabel` + `Pick from N meals` + `Pick` pill opening `CopyPreviousDayMealSheet`.
  - Copying any meal (either via 1-tap `Copy` or via `CopyPreviousDayMealSheet`) flows through a shared handler with live-snapshot double-tap guard, `foodLogActions.copyEntries`, `food_entry_add` (`source: "repeat_day"`), and the timed Undo banner.

## Implementation plan

- [x] **Slice 1 — Previous-day meal options & updated suggestion model (`apps/mobile`):**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`
  - **Interfaces:** `PreviousDayMealOption`, `InferredMealCopySuggestion` (`matchedMeal`, `availableMeals`), `getInferredMealCopySuggestions`
- [x] **Slice 2 — `CopyPreviousDayMealSheet` & `TimelineScreen` integration (`apps/mobile`):**
  - **Files:** `apps/mobile/src/features/timeline/CopyPreviousDayMealSheet.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - **Interfaces:** `CopyPreviousDayMealSheet`, `TimelineScreen` (Case A 2-line `Other meal ▾` + `Copy`, Case B `Pick`, sheet state & shared copy handler)

## Shipped

- Added `PreviousDayMealOption` (`sourceDate`, `sourceHour`, `entryIds`, `mealSummary`, `itemCount`, `totals`) and updated `getInferredMealCopySuggestions` in `apps/mobile/src/store/foodLogEngine.ts` to return `matchedMeal` (matched in `[h, h - 1, h + 1]` clamped to `0..23`, or `null` on shifted schedules) alongside chronologically sorted `availableMeals` from the previous day.
- Added `InferredMealCopyPrompt` and `CopyPreviousDayMealSheet` in `apps/mobile/src/features/timeline/CopyPreviousDayMealSheet.tsx`, providing 44 px touch targets for both `Other meal ▾` and 1-tap `Copy` on Case A rows, `Pick from N meals` + `Pick` on shifted-schedule Case B rows, and a chronological previous-day meal picker sheet showing source hour, item count, `Usual match` badge, meal summary, kcal, and `P / F / C`.
- Wired `InferredMealCopyPrompt` and `CopyPreviousDayMealSheet` into `apps/mobile/src/features/timeline/TimelineScreen.tsx` using live-derived `prevDayPickerHour` state and shared `handleCopyInferredMeal` with double-tap guard, analytics, and timed Undo banner.
- Expanded unit tests in `apps/mobile/src/store/foodLogEngine.test.ts` covering `availableMeals` chronological ordering, `totals`, `itemCount`, shifted-schedule `matchedMeal: null` fallback, and planned-entry exclusion.
