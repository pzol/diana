---
id: 0160-mobile-ai-photo-review-scaler-hidden-calories
title: AI Photo Review — Shared-Plate Scaler, Hidden Calories, Validation & Timeline Photo Header
status: release
build: 71
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, ai-photo, review, food-log, timeline, ux]
---

# AI Photo Review — Shared-Plate Scaler, Hidden Calories, Validation & Timeline Photo Header

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0156-mobile-honest-sync-states-and-clean-sync-settings.md](./0156-mobile-honest-sync-states-and-clean-sync-settings.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md)

## Brief

### Why

- **Shared restaurant plates and hidden cooking fats turn AI Review into slow manual work.** When a user eats half of a shared 6-item plate, they have to recalculate and edit grams on every row individually; when the AI misses olive oil, butter, or dressing, Review offers no way to add an item—forcing a 5-tap Meal Plate detour or a costly `Retake`.
- **Silent item drops and unguarded `Retake` destroy user edits.** Setting an item's weight to `0g` or clearing its name silently omits the row on save with no inline warning, and tapping `Retake` immediately wipes all captured batch photos and manual edits without confirmation (7 inferred `scan → scan` loops in production).
- **Logged AI meals on the Timeline hide their photo behind raw clipped text.** The meal group header truncates long AI titles (e.g. `...Cheese, Roas`) while detaching or omitting the meal's photo thumbnail from the group header itself.

### What

Deliver **Screen 1A (WF1 + WF4 pre-save review)** in `AiFoodPhotoSheet` and the matching AI meal group header upgrade in `TimelineScreen` (pure client-side mobile UX; no API contract changes):

```text
┌──────────────────────────────────────────────────────────┐
│ Review AI Meal                                       [✕] │
│ Adjust portions or add hidden oils/sauces                │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [🍽️ AI] Breakfast Plate (Eggs & Veg)       [+ Photo] │ │
│ │         487 kcal · 6 items                           │ │
│ │         [P 27g] [F 29g] [C 31g] [Fi 2g]              │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ SHARED PLATE / WHOLE MEAL SCALE ── Scales all 6 ────┐ │
│ │  [ ¼× ]  [ ½× ]  [ ¾× ]  [● 1× Full ]  [ 1.25× ]      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [✓] Hard-boiled eggs                 130 g · 195 kcal│ │
│ │     P 17g · F 14g · C 2g                             │ │
│ └──────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [!] Cooked bacon strip                        [ 0 g ]│ │
│ │     Enter >0g or uncheck item to remove              │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ + ADD HIDDEN CALORIES TO THIS MEAL ─────────────────┐ │
│ │ [+1 tbsp Olive Oil (119)] [+Butter (102)]            │ │
│ │ [+Sauce (60)]             [+ Search]                 │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [ ↻ Retake… ]  [ + Plate ]  [   Log Now · 487 kcal    ] │
└──────────────────────────────────────────────────────────┘

Timeline Meal Group Header (390px):
┌──────────────────────────────────────────────────────────┐
│ [36×36 photo] Breakfast Plate (Eggs & Veg)               │
│ (tap → lightbox)                                         │
└──────────────────────────────────────────────────────────┘
```

1. **Whole-meal portion scaler (`¼× · ½× · ¾× · 1× · 1.25×`) in AI Review:**
   - Displays a compact chip row directly below the Review summary card (`¼×`, `½×`, `¾×`, `1× Full`, `1.25×`), defaulting to `1× Full`.
   - Tapping a multiplier scales every **checked** item's weight (`grams`) and derived macros proportionally from each item's unscaled `1×` baseline grams (so toggling `1× → ½× → ¾× → 1×` is lossless and never accumulates rounding drift).
   - Unchecked items are left untouched; manually editing an individual item's grams updates its baseline (normalized by the active multiplier) or clears the active preset highlight if the user diverges, while keeping all totals live.
2. **`+ Add Hidden Calories` quick-chip bar inside AI Review:**
   - Displays a compact chip bar below the recognized items:
     - **`+1 tbsp Olive Oil (119)`** — appends a checked editable item (`Olive oil`, `13.5 g`, `119 kcal`, `P 0g · F 13.5g · C 0g`, `per100g: 884 kcal / 100g fat`).
     - **`+Butter (102)`** — appends a checked editable item (`Butter`, `14.2 g`, `102 kcal`, `P 0.1g · F 11.5g · C 0g`, `per100g: 717 kcal / 81.1g fat`).
     - **`+Sauce (60)`** — appends a checked editable item (`Sauce / dressing`, `30 g`, `60 kcal`, `P 0.5g · F 4.5g · C 4.5g`, `per100g: 200 kcal / 1.7g P / 15g F / 15g C`).
     - **`+ Search`** — stages the currently valid reviewed items into the Meal Plate and returns focus to `AddFoodSheet` search so the user can add any other food without losing their AI meal or spending a credit.
   - Items added via chips are editable/uncheckable like any AI item, attach to the first meal photo's `batchPhotoId` when available (keeping the meal grouped), and are included in `Log Now` / `Add to Meal Plate` totals immediately.
3. **Inline `0g` / empty-name validation (no silent drops):**
   - Any **checked** item with `grams <= 0` or an empty/whitespace-only name is highlighted with an amber warning border and an inline message (`"Enter >0g or uncheck item to remove"` / `"Enter a food name or uncheck item to remove"`).
   - `Log Now` and `Add to Meal Plate` are disabled while any checked item has a validation error (with a clear helper note if needed), so items are never silently dropped on save. Unchecking an invalid item clears its validation error immediately.
4. **Confirmation guard on `Retake` + non-destructive `+ Photo` in Review:**
   - Tapping **`Retake`** on Review opens a confirmation dialog (`"Discard photos and edits?"` with **Cancel** and **Retake** actions) before clearing `batchPhotos` and returning to the camera.
   - Adds a non-destructive **`+ Photo`** button in the Review summary card (enabled while `batchPhotos.length < MAX_AI_BATCH_PHOTOS` and credits allow): lets the user snap or pick an additional photo, analyze just the new photo(s), and append the newly recognized items to the existing Review list without discarding previously analyzed photos or edits.
5. **Tappable AI photo thumbnail on Timeline meal group header:**
   - When a Timeline meal group has one or more linked `FoodPhoto` records, render a tappable `36×36` rounded photo thumbnail inline at the left of that meal group's header (opening the existing photo lightbox on tap) alongside a cleanly ellipsized meal title (`numberOfLines={1}`), avoiding duplicate detached photo strips for that group.

#### Worked Example

- AI recognizes 2 checked items on a shared breakfast plate:
  - *Hard-boiled eggs*: `130 g` (`195 kcal`, `P 17g`, `F 14g`, `C 2g`) — baseline `130 g`.
  - *Sourdough toast*: `80 g` (`200 kcal`, `P 7g`, `F 1g`, `C 40g`) — baseline `80 g`.
  - Total at `1×`: `395 kcal`.
- User shared the plate and taps **`½×`**:
  - *Hard-boiled eggs*: `round(130 × 0.5, 1) = 65 g` (`98 kcal`, `P 8.5g`, `F 7g`, `C 1g`).
  - *Sourdough toast*: `round(80 × 0.5, 1) = 40 g` (`100 kcal`, `P 3.5g`, `F 0.5g`, `C 20g`).
  - Total at `½×`: `198 kcal`.
- User changes mind and taps **`1× Full`** → restores exact baseline weights (`130 g`, `80 g`; `395 kcal`), with zero rounding drift.
- User taps **`+1 tbsp Olive Oil (119)`** → appends checked `Olive oil (13.5 g · 119 kcal)` → total becomes `514 kcal` across 3 items.
- User accidentally clears weight on *Sourdough toast* (`0 g`) → row highlights amber with `"Enter >0g or uncheck item to remove"`, and `Log Now` disables until the user either enters a positive weight or unchecks the row.

### What it costs

No material cost. Pure client-side mobile UX change (`apps/mobile`); zero API, contract, database, or native dependency changes, and 100% backwards-compatible with existing sync and stored `FoodPhoto` records.

## Requirements

1. **Lossless whole-meal portion scaling in AI Review:**
   - A compact preset chip row (`¼×`, `½×`, `¾×`, `1× Full`, `1.25×`) renders directly below the Review summary card, defaulting to `1× Full`.
   - Tapping a multiplier scales all **checked** items' `gramsText` and derived macros proportionally from each item's `1×` `baselineGrams` (round to 0.1 g, min 0.1 g when baseline > 0), so switching `1× → ½× → ¾× → 1×` produces zero rounding drift.
   - Unchecked items are not modified by whole-meal scaling. Manually editing an item's grams updates its `baselineGrams` (normalized by the active multiplier) and clears the active preset highlight when diverging.
2. **Inline `+ Add Hidden Calories` chip bar in AI Review:**
   - Renders below recognized items with 4 chips: `+1 tbsp Olive Oil (119)`, `+Butter (102)`, `+Sauce (60)`, and `+ Search`.
   - Tapping any of the 3 preset chips appends a checked, editable `EditableAiFoodItem` linked to the first meal photo's `batchPhotoId` (if any), with `baselineGrams` set so it participates in subsequent scaling and live totals.
   - Tapping `+ Search` (disabled while any checked row has a validation error, matching `Add to Meal Plate`) stages all checked items onto the Meal Plate (preserving meal title & photos) and closes `AiFoodPhotoSheet` back to `AddFoodSheet` search without losing work or spending an AI credit.
3. **Inline `0g` and empty-name validation (no silent drops):**
   - Any checked item with `parseEditableGrams(gramsText) <= 0` displays an amber warning border and `"Enter >0g or uncheck item to remove"`.
   - Any checked item with `!name.trim()` displays an amber warning border and `"Enter a food name or uncheck item to remove"`.
   - `Log Now` and `Add to Meal Plate` are disabled whenever any checked item has a validation error. Unchecking an invalid item clears its error immediately.
4. **Confirmation guard on `Retake` and non-destructive `+ Photo` in Review:**
   - Tapping `Retake` on Review opens a confirmation dialog (`"Discard photos and edits?"` with `Cancel` and `Retake`) via `confirmDestructiveAction` before clearing photos/items and returning to the camera.
   - When `batchPhotos.length < MAX_AI_BATCH_PHOTOS` and credits allow, a `+ Photo` button in the Review summary card lets the user capture/pick additional photo(s), analyze only the newly added photo(s), and append the new items to the existing Review state without discarding prior photos or manual edits.
5. **Tappable inline AI photo thumbnail on Timeline meal group header:**
   - When a Timeline meal group with a `mealLabel` has linked `FoodPhoto` records, its first photo renders inline as a tappable `36×36` rounded thumbnail at the left of the group header (opening `FoodPhotoLightbox` on tap) beside a single-line ellipsized meal title (`numberOfLines={1}`), while any additional photos (2–5) remain reachable in the hour photo strip without duplicating the header thumbnail.
   - Photos already displayed on a meal group header are not duplicated in the hour-level photo strip; ungrouped photos continue rendering in the hour strip.

## Implementation plan

- [x] **Slice 1 — Pure AI Review helpers & unit tests** (`Files`: `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`; `Interfaces`: `AI_PORTION_SCALE_PRESETS`, `EditableAiFoodItem.baselineGrams`, `applyWholeMealPortionScale`, `HIDDEN_CALORIE_PRESETS`, `buildHiddenCalorieEditableItem`, `getEditableAiItemValidationError`, `countInvalidSelectedAiItems`).
- [x] **Slice 2 — `AiFoodPhotoSheet` Review UI upgrades** (`Files`: `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`; `Interfaces`: whole-meal scale strip, `+ Add Hidden Calories` bar with `+ Search` handoff to Meal Plate, inline amber validation & submit gating, `confirmDestructiveAction` guard on `Retake`, non-destructive `+ Photo` append-analyze mode).
- [x] **Slice 3 — Timeline meal group photo header & helper tests** (`Files`: `apps/mobile/src/features/timeline/mealGroupHelpers.ts`, `apps/mobile/src/features/timeline/mealGroupHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`; `Interfaces`: `partitionHourPhotosByMealGroup`, inline `36×36` tappable photo thumbnail + ellipsized meal title on `TimelineScreen`).

## Shipped

- Added lossless whole-meal portion scaling (`¼×`, `½×`, `¾×`, `1× Full`, `1.25×`) to `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/aiFoodHelpers.ts`), scaling all checked items from `1×` `baselineGrams`, keeping `appliedScale` across multi-keystroke edits and re-checked rows, and scaling only newly appended items.
- Added the `+ Add Hidden Calories` chip bar inside AI Review (`+1 tbsp Olive Oil`, `+Butter` at `14.2 g / 102 kcal`, `+Sauce`, with dynamic scaled kcal labels via `formatHiddenCalorieChipLabel`, plus `+ Search` handoff to Meal Plate) attaching manual items to the first succeeded batch photo in `photoMetaById`.
- Added inline validation for checked items with `<=0g` or blank names (`getEditableAiItemValidationError`, `countInvalidSelectedAiItems`), highlighting invalid rows in amber and blocking `Log Now`, `Add to Meal Plate`, and `+ Search` until fixed or unchecked.
- Guarded Review `Retake` with `confirmDestructiveAction` and added non-destructive `+ Photo` append-photo mode (including `Back to Review` protection on sheet close and `out_of_credits`).
- Updated `TimelineScreen` (`apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/timeline/mealGroupHelpers.ts`) to render a tappable `36×36` inline AI photo thumbnail beside a single-line ellipsized meal title on labeled meal group headers while keeping photos 2–5 reachable in the hour photo strip.
- Verification screenshots: [0160-timeline-meal-photo-thumb-after.png](./assets/0160-timeline-meal-photo-thumb-after.png), [0160-timeline-meal-header-after.png](./assets/0160-timeline-meal-header-after.png).
