---
id: 0115-mobile-inferred-meal-copy-yesterday
title: Prompt to copy yesterday's meal on empty inferred meal rows
status: release
build: 54
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, food-log, timeline, copy, reminders, ux]
---

# Prompt to copy yesterday's meal on empty inferred meal rows

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md)

## Brief

### Why

- **Repeating a single usual meal takes too many taps once a day already has entries.** The full-day `RepeatDayCard` disappears as soon as the first item of the day is logged, leaving no one-tap shortcut to repeat breakfast, lunch, or dinner from yesterday.
- **Empty timeline rows look identical even at the user's habitual meal hours.** Diana already infers up to 3 usual meal hours from the last 14 days (`inferUsualMealHours`), yet those rows show the same generic `Tap to log at HH:00` placeholder as every other hour.
- **Users who eat similar meals day-to-day must navigate to yesterday or search again.** Having to flip back a day, copy an hour, and return to today adds friction right at the moment of logging.

### What

On empty timeline rows (`TimelineScreen`) that correspond to the user's inferred usual meal hours, add an inline prompt asking whether to copy the matching meal from yesterday (or the previous day) in one tap.

#### 1. Eligibility & Previous-Day Meal Matching

- **Inferred meal hours:** Reuse `inferUsualMealHours(entries, todayKey)` from `@diana/contracts` (up to 3 meal hours, `≥ 3h` apart, inferred from the 14 complete days preceding `todayKey` with `≥ 4` logged days).
- **Empty row & window suppression:** Only show the prompt on an hour `h` of `selectedDate` when:
  - `h` is in the inferred meal hours,
  - `activeDayFlag !== "fasting"`,
  - `selectedDate` has **no** entries (eaten or planned) within `[h - 1, h + 1]` (so logging breakfast at `09:00` suppresses the prompt at inferred `08:00`), and
  - `prevDate = shiftDateKey(selectedDate, -1)` has at least one **eaten** entry (`status !== "planned"`) in `[h - 1, h + 1]`.
- **Picking the matching hour from `prevDate`:**
  - Prefer exact hour `h`; if empty on `prevDate`, fall back to `h - 1`, then `h + 1`.
  - Because inferred meal hours are always `≥ 3h` apart, their `[h - 1, h + 1]` windows never overlap, so no meal from `prevDate` is ever suggested twice on the same day.
- **Relative day wording (consistent with `RepeatDayCard`):**
  - `prevDate === shiftDateKey(todayKey, -1)` (viewing Today) → `"Copy from yesterday?"`
  - `prevDate === todayKey` (viewing Tomorrow) → `"Copy from today?"`
  - Any other `selectedDate` → `"Copy from previous day?"`

#### 2. Empty Row UI & 1-Tap Copy Flow (`TimelineScreen`)

- Keep the existing `Tap to log at HH:00` + `+` action intact so normal logging is never obstructed.
- Directly below it inside the same dashed empty hour slot (separated by a subtle hairline), render the inline copy question with a compact preview of the matched meal (meal label or lead food name `+ N more` and rounded kcal) and a `Copy` action:

  ```text
  08:00 │ ┌────────────────────────────────────────────────────────┐
        │ │ Tap to log at 08:00                                  + │
        │ │ ────────────────────────────────────────────────────── │
        │ │ Copy from yesterday?  Owsianka + 1 · 520 kcal   [Copy] │
        │ └────────────────────────────────────────────────────────┘
  ```

- Tapping the copy row/button:
  1. Guards against rapid double-taps (no-op if `(selectedDate, h)` already has entries in the live store snapshot).
  2. Copies all eaten entries from `(prevDate, matchedSourceHour)` into `(selectedDate, h)` using `copyHourWithIds` / `copyEntriesWithIds` (automatically setting `status: "planned"` if `(selectedDate, h)` is in the future, or `"eaten"` otherwise).
  3. Shows the existing timed **Undo** banner (e.g., `Copied 2 items from yesterday` with `Undo` deleting only the newly created entry IDs).
  4. Tracks `food_entry_add` with `source: "repeat_day"` and `item_count`.

#### Worked Example

- User's inferred usual meal hours from the last 14 days: `[8, 13, 19]`.
- Yesterday (`2026-12-26`), the user logged:
  - `08:00`: *Owsianka* (350 kcal) + *Skyr* (170 kcal) → 2 items, `520 kcal`.
  - `14:00`: *Kurczak z ryżem* (640 kcal) → 1 item, `640 kcal`.
  - `19:00`: nothing logged.
- Today (`2026-12-27`) at `10:00`, the user has not logged anything yet:
  - Row `08:00` (empty, exact match on `2026-12-26` at `08:00`) → shows **`Copy from yesterday?`** with `Owsianka + 1 · 520 kcal` and `Copy`. Tapping `Copy` clones both items to `2026-12-27` at `08:00` as `eaten` and shows the Undo banner.
  - Row `13:00` (empty, window match on `2026-12-26` at `14:00`) → shows **`Copy from yesterday?`** with `Kurczak z ryżem · 640 kcal` and `Copy`. Tapping `Copy` clones the item to `2026-12-27` at `13:00` as `planned` (since `13:00 > 10:00`).
  - Row `19:00` (empty, no eaten entries in `[18, 20]` yesterday) → renders the normal `Tap to log at 19:00` row with no copy prompt.

### What it costs

- **No material cost.** Reuses existing `inferUsualMealHours` (`@diana/contracts`), `copyEntriesWithIds` (`foodLogEngine.ts`), and `TimelineScreen`'s existing Undo banner. No database schema, API, sync, or native dependency changes are required.

## Requirements

- **Previous-day meal matching (`apps/mobile`):**
  - `getInferredMealCopySuggestions(state, selectedDate, todayDate, options)` reuses `inferUsualMealHours(state.entries, todayDate)` from `@diana/contracts` to identify up to 3 usual meal hours (`≥ 3h` apart, `≥ 4` logged days in the preceding 14 days).
  - Returns no suggestions when `isFastingDay` is true or when fewer than 4 logged days exist in the 14-day lookback.
  - For each inferred hour `h`, suppresses the suggestion if `selectedDate` already has any entry (eaten or planned) within `[h - 1, h + 1]`.
  - Matches eaten entries (`status !== "planned"`) on `prevDate = shiftDateKey(selectedDate, -1)` within `[h - 1, h + 1]`, preferring exact hour `h`, then `h - 1`, then `h + 1` (clamped to valid hours `0..23`).
  - Produces relative day copy wording: `"Copy from yesterday?"` when `prevDate === shiftDateKey(todayDate, -1)`, `"Copy from today?"` when `prevDate === todayDate`, and `"Copy from previous day?"` otherwise, along with a concise meal summary (explicit `mealLabel` if present, else lead food name with `+ N` for multi-item meals) and rounded total kcal.
  - Unit tests in `foodLogEngine.test.ts` cover exact-hour match, `h - 1` / `h + 1` fallback preference, suppression when `[h - 1, h + 1]` is populated on `selectedDate`, fasting-day suppression, planned-only exclusion on `prevDate`, and relative day labels.
- **Copy action returning created IDs (`apps/mobile`):**
  - `foodLogActions.copyEntries(entryIds, targetDate, targetHour)` returns `string[]` (the created entry IDs, using `copyEntriesWithIds` and preserving created IDs on rebase/re-apply like `copyDay`), so callers can wire exact-ID Undo without duplicating copy logic.
- **Timeline empty-row prompt & Undo (`apps/mobile`):**
  - On empty hour rows (`items.length === 0`) in `TimelineScreen` where a suggestion exists for `hour`, keeps the `Tap to log at HH:00` + `+` row intact and renders an inline prompt row inside the same dashed empty slot showing the question (`Copy from yesterday?`), meal summary + kcal, and a `Copy` pill button using `@/ui` primitives and `themedStyles((c) => ...)`.
  - Tapping the copy action guards against rapid double-taps (checks live snapshot for entries at `(selectedDate, hour)`), copies the matched `entryIds` to `(selectedDate, hour)` (preserving `eaten` vs future `planned` status via `copyEntriesWithIds`), shows the timed Undo banner (`Copied N items from yesterday` with `Undo` deleting only `createdIds`), and tracks `food_entry_add` (`source: "repeat_day"`, `item_count`).

## Implementation plan

- [x] **Slice 1 — Previous-day meal matching & ID-returning copy action (`apps/mobile`):**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`
  - **Interfaces:** `InferredMealCopySuggestion`, `getInferredMealCopySuggestions`, `foodLogActions.copyEntries` (returning `string[]`)
- [x] **Slice 2 — Inline empty-row copy prompt in `TimelineScreen` (`apps/mobile`):**
  - **Files:** `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - **Interfaces:** `TimelineScreen` (`inferredMealCopyByHour`, `handleCopyInferredMeal`, dashed empty-slot copy prompt row, Undo banner integration)

## Shipped

- Added `InferredMealCopySuggestion` and `getInferredMealCopySuggestions` in `apps/mobile/src/store/foodLogEngine.ts`, reusing `inferUsualMealHours` from `@diana/contracts` to match eaten entries from the previous day in `[h, h - 1, h + 1]` preference order (clamped to `0..23`), suppress prompts on fasting days or when `[h - 1, h + 1]` is already populated on `selectedDate`, and format relative day labels (`Copy from yesterday?` / `Copy from today?` / `Copy from previous day?`) with meal summaries and kcal.
- Extracted `commitCopyWithIds` in `apps/mobile/src/store/foodLogStore.ts` so `foodLogActions.copyEntries` returns exact created entry IDs for Undo and preserves IDs on replay, matching `copyDay`.
- Updated empty hour rows in `apps/mobile/src/features/timeline/TimelineScreen.tsx` to render an inline `Copy from yesterday?` prompt row (hidden during selection mode) beneath `Tap to log at HH:00` with a 1-tap `Copy` pill, double-tap guard, analytics tracking, and timed Undo banner.
- Added unit tests in `apps/mobile/src/store/foodLogEngine.test.ts` and `apps/mobile/src/store/foodLogStore.test.ts` covering exact and fallback matching, suppression rules, boundary hours `0` and `23`, relative labels, and exact-ID Undo.
