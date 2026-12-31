---
id: 0157-mobile-time-aware-habitual-meal-fast-log
title: Time-Aware 1-Tap Habitual Meal Fast-Log and Morning Recents
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, add-food, recents, frequent-meals, ux]
---

# Time-Aware 1-Tap Habitual Meal Fast-Log and Morning Recents

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0109-mobile-repeat-day-and-frequent-meals.md](./0109-mobile-repeat-day-and-frequent-meals.md), [0150-mobile-timeline-single-top-bar.md](./0150-mobile-timeline-single-top-bar.md)

## Brief

### Why

- **Habitual meal shortcuts are unused in production (`food_entry_add:frequent_meal = 0`).** `FrequentMealsCard` forces two taps (`+ Plan` → `✓ Eaten`), surfaces `0×` meals above the user's real `35×` breakfast, and disappears completely as soon as a single coffee or planned dinner exists on the day.
- **Copying yesterday's meals triggers a time-of-day `PLANNED` trap and cleanup loops.** Copying an `08:00` breakfast at `07:50` marks it `PLANNED` so `CONSUMED` stays at `0`, while `Repeat Yesterday` dumps all 32 items of the prior day (causing `3/3` production `repeat_day` adds to be followed immediately by `food_entry_delete`).
- **Morning food logging surfaces last night's dinner and drinks first.** `AddFoodSheet`'s `RECENTLY ENTERED` list is strictly chronological (putting `estrella Damm Beer 660ml` at #1 at 07:00), hides the AI Photo camera icon from the bottom search bar, and drops any staged Meal Plate without confirmation on accidental dismiss.

### What

Deliver **Mockup 2 (WF2)** to cut habitual meal logging from 3–5 taps down to **1 tap** while keeping morning recents relevant:

```text
┌──────────────────────────────────────────────────────────┐
│ Today · Thu 31 Dec                     0 / 2 170 kcal    │
│                                                          │
│ ┌─ Usual Breakfast · 35× · 08:00 ──────────────────────┐ │
│ │ Blueberries · Protein Pancakes · Skyr                │ │
│ │ 650 kcal · P 75g · F 13g · C 59g          [ + Log ]  │ │
│ │ Logs immediately as Eaten (+60m grace) · 4.5s Undo   │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ REPEAT FROM YESTERDAY          Copy full day (32) → ┐ │
│ │ Yesterday's Breakfast (6 items) · 487 kcal  [ Copy ] │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ MORNING RECENTS (07:00–10:00)        Time-weighted ┐ │
│ │ Skyr Naturalny · 150 g · 96 kcal               [ + ] │ │
│ │ Hard-boiled eggs · 2 pcs · 155 kcal            [ + ] │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [ 🔍 Search food...              ✨ Photo   🎤   ||| ]   │
└──────────────────────────────────────────────────────────┘
```

1. **+60 min grace window for `EATEN` vs `PLANNED`:**
   - When logging or copying a meal for Today within `+60 minutes` of the current wall-clock time (e.g., logging/copying an `08:00` breakfast at `07:50`), commit entries with `status: "eaten"` so daily totals update immediately (with the existing 4.5s `Undo` toast). Hours more than 60 minutes in the future remain `status: "planned"`.
2. **1-tap `+ Log` on `FrequentMealsCard` & hide `0×` meals:**
   - Flip the primary action on `FrequentMealsCard` from `+ Plan` to **`+ Log`** for current/past hours (within the +60 min grace window), keeping `+ Plan` only for future hours >60 min ahead.
   - Filter out `0×` meals from `Quick Plan Frequent Meals` and rank the user's true highest-frequency meal for the current time window first.
   - Keep the compact **"Usual around HH:00"** quick-log card visible on Timeline (and as a dismissible morning pill on Dashboard) until a real meal (`>= 150 kcal`) is logged in that window — ignoring `< 50 kcal` drinks/coffee or planned dinner entries.
3. **Split `Repeat Yesterday` into current-meal vs. full-day:**
   - Make **`Repeat Yesterday's <Meal> (N items)`** (matching current time ±2h) the primary 1-tap card action, with **`Copy full day (M items)`** as a secondary link so users don't dump 32 items of clutter just to repeat breakfast.
4. **Time-of-day weighted `RECENTLY ENTERED` & `AddFoodSheet` polish:**
   - Weight `RECENTLY ENTERED` in `AddFoodSheet` by time-of-day affinity (foods logged within ±2h of the target hour ranked first, then chronological recents).
   - Add a dedicated **`✨ Photo`** icon beside Mic and Barcode in the `AddFoodSheet` bottom bar and keep the search placeholder readable (`"Search food..."`).
   - Add a confirmation guard (`"Discard N staged items?"`) when dismissing `AddFoodSheet` with an uncommitted Meal Plate.

### What it costs

No material cost. Pure client-side mobile UX and ranking update (`apps/mobile`); no API or sync schema changes required.

## Requirements

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
