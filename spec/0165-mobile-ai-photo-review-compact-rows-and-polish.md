---
id: 0165-mobile-ai-photo-review-compact-rows-and-polish
title: AI Photo Review — Compact Collapsible Item Rows, Above-the-Fold Hidden Calories & Review Polish
status: release
build: 71
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, ai-photo, review, food-log, ux]
---

# AI Photo Review — Compact Collapsible Item Rows, Above-the-Fold Hidden Calories & Review Polish

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md)

## Brief

### Why

- **Always-expanded item editors stretch AI Photo Review to ~3 screens tall and bury `+ Add Hidden Calories`.** Every recognized item card currently renders 6–7 open `TextField` inputs (`Food item`, `Weight`, `kcal`, `Fiber`, optional `Alcohol`, `P`, `F`, `C`), consuming ~290 px per item so a typical 5–6 item plate pushes the `+ ADD HIDDEN CALORIES TO THIS MEAL` chip bar ~1,150 px below the fold on a `390×844` screen and defeats its 1-tap convenience.
- **Single-photo Review omits visual confirmation of the snapped plate, and edge states lack clear cues.** Single-photo Review hides the photo thumbnail (only multi-photo group headers show one), the whole-meal scaler stays tappable with `"Scales all 0"` when every item is unchecked, and a full 5-photo batch silently hides `+ Photo` with no `5/5 max` indicator.

### What

Upgrade `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`) so a typical 5-item plate—including summary, whole-meal scaler, all recognized items, and `+ Add Hidden Calories`—fits cleanly on one `390×844` screen while keeping full per-item editing one tap away:

```text
┌──────────────────────────────────────────────────────────┐
│ AI Food Photo                              [14 cr]  [✕] │
│ Adjust portions or add hidden oils/sauces                │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [44×44] Breakfast Plate (Eggs, Avocado)    [+ Photo] │ │
│ │ [thumb] 642 kcal                     420 g · 5 items │ │
│ │         [P 38g] [F 31g] [C 48g] [Fi 8g]              │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ SHARED PLATE / WHOLE MEAL SCALE ── Scales all 5 ────┐ │
│ │  [ ¼× ]  [ ½× ]  [ ¾× ]  [● 1× Full ]  [ 1.25× ]      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [✓] Hard-boiled eggs        130 g · 195 kcal [Edit ▾]│ │
│ │     P 17g · F 14g · C 2g                             │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [✓] Sourdough toast          80 g · 200 kcal [Edit ▾]│ │
│ │     P 7g · F 1g · C 40g · Fi 3g                      │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [✓] Sliced avocado           70 g · 112 kcal [Edit ▾]│ │
│ │     P 1.4g · F 10.3g · C 6g · Fi 4.7g                │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [✓] Smoked salmon            60 g · 117 kcal [Edit ▾]│ │
│ │     P 12g · F 5.7g · C 0g                            │ │
│ ├──────────────────────────────────────────────────────┤ │
│ │ [✓] Cherry tomatoes           80 g · 18 kcal [Edit ▾]│ │
│ │     P 0.7g · F 0.2g · C 3.1g · Fi 1g                 │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ + ADD HIDDEN CALORIES TO THIS MEAL ─────────────────┐ │
│ │ [+1 tbsp Olive Oil (119)] [+Butter (102)]            │ │
│ │ [+Sauce (60)]             [🔍 + Search]              │ │
│ └──────────────────────────────────────────────────────┘ │
├──────────────────────────────────────────────────────────┤
│ [ ↻ Retake ]  [ + Add to Meal Plate ]                    │
│ [            ✓ Log Now (5 · 642 kcal)                  ] │
└──────────────────────────────────────────────────────────┘
```

1. **Compact collapsible AI item rows in Review:**
   - Each recognized item renders by default as a compact summary card (~60 px tall):
     - Check/uncheck toggle (`checkCircle` / `circleOutline`).
     - Single-line dish name (`numberOfLines={1}`), tabular weight + calories (`130 g · 195 kcal`), and compact `P / F / C` (plus `Fi` / `Alc` when > 0) summary line.
     - Optional warning badge (`Check macros` / `Low confidence`) or inline validation error (`"Enter >0g or uncheck item to remove"` / `"Enter a food name or uncheck item to remove"`) when applicable.
     - 1-tap **`Edit ▾`** toggle (flips to **`Done ▴`** when open) to expand/collapse the full editor drawer (`Per 100g` breakdown, optional GI/GL pills, `Food item`, `Weight (g)`, `kcal`, `Fiber (g)`, optional `Alcohol (g)`, `P (g)`, `F (g)`, `C (g)`, `Note`, and `atwaterWarning`).
   - **Auto-expand guardrails:** Any item with a validation error (`<=0g` or blank name while checked), an `atwaterWarning`, or `confidence === "low"` auto-expands so risky or invalid rows are never hidden behind a collapsed toggle.
   - Items added via `+ Add Hidden Calories` chips start collapsed (pre-filled trusted macros) and can be expanded in 1 tap.
2. **Above-the-fold `+ ADD HIDDEN CALORIES` placement:**
   - With compact rows, a typical 5-item plate shrinks from ~1,810 px (~3 screens) to ~610 px (~1 screen), bringing `+ ADD HIDDEN CALORIES TO THIS MEAL` (`+1 tbsp Olive Oil`, `+Butter`, `+Sauce`, `+ Search`) above the fold on `390×844` directly below the compact item list.
   - **Placement evaluation:**
     - *Below the compact list (recommended):* preserves natural scan-what-AI-recognized → add-what's-missing reading order, keeps newly appended hidden-calorie rows right next to the chips that created them, and fits above the fold for typical 1–5 item plates.
     - *Alternative — directly below the scaler:* guarantees `+ Add Hidden Calories` stays above the fold even on 6–8 item plates or when multiple rows auto-expand, at the cost of separating the scaler from the item list. (Operator can confirm preferred placement on approval.)
3. **Small Review polish (from the Spec 0160 audit):**
   - **Single-photo thumbnail in Review summary card:** When `reviewPhotoGroups.length === 1`, `failedPhotos.length === 0`, and `imageBase64` is available, display a `44×44` rounded photo thumbnail at the left of the Review summary card beside the meal title.
   - **Disable scale chips when `checkedItemCount === 0`:** Disable all `AI_PORTION_SCALE_PRESETS` chips with muted styling when no items are selected, and display `"Select an item to scale"` instead of `"Scales all 0"`.
   - **Muted `5/5 max` badge when the photo batch is full:** When `batchPhotos.length >= MAX_AI_BATCH_PHOTOS` (so `+ Photo` is unavailable due to batch capacity), render a muted `5/5 max` badge in the Review summary card header so the limit is explicit.

### What it costs

No material cost. Pure client-side mobile UX change (`apps/mobile`); zero API, contract, database, or native dependency changes, and 100% backwards-compatible with existing AI recognition payloads and stored `FoodPhoto` records.

## Requirements

1. **Compact collapsible AI item rows in Review:**
   - Every recognized item renders collapsed by default as a compact card showing: check/uncheck toggle, single-line dish name (`numberOfLines={1}`), tabular weight and calories (`<grams> g · <kcal> kcal`), compact macro summary (`P / F / C`, plus `Fi` / `Alc` when > 0), any warning badge (`Check macros` / `Low confidence`), and an `Edit` toggle (`Edit ▾` when collapsed, `Done ▴` when expanded).
   - Expanding a row reveals the full editor (`Per 100g` line, optional GI/GL pills, `Food item`, `Weight (g)`, `kcal`, `Fiber (g)`, optional `Alcohol (g)`, `P (g)`, `F (g)`, `C (g)`, `Note`, and `atwaterWarning`).
   - Rows with a validation error (`<=0g` or blank name while checked), an `atwaterWarning`, or `confidence === "low"` auto-expand on initial Review entry (and when newly appended). Rows with an active validation error always stay expanded so invalid fields are never hidden.
   - Items added via `+ Add Hidden Calories` chips start collapsed and can be expanded in 1 tap.
2. **Above-the-fold `+ ADD HIDDEN CALORIES` reachability:**
   - The Review summary card, whole-meal scaler, compact collapsible item list, and `+ ADD HIDDEN CALORIES TO THIS MEAL` chip bar (directly below the compact list) fit cleanly on a `390×844` viewport for typical 1–5 item plates without multi-screen scrolling.
3. **Single-photo Review thumbnail, zero-selected scale guard, and batch-full badge:**
   - When `reviewPhotoGroups.length === 1`, `failedPhotos.length === 0`, and `imageBase64` is present, display a `44×44` rounded thumbnail at the left of the Review summary card beside the meal title.
   - When `checkedItemCount === 0`, disable all whole-meal scale preset chips (muted styling, non-interactive) and display `"Select an item to scale"` instead of `"Scales all 0"`.
   - When `batchPhotos.length >= MAX_AI_BATCH_PHOTOS`, display a muted `5/5 max` badge in the Review summary card header where `+ Photo` would otherwise appear.

## Implementation plan

- [x] **Slice 1 — Pure Review expansion & polish helpers + unit tests** (`Files`: `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`; `Interfaces`: `shouldAutoExpandEditableAiItem`, `computeInitialExpandedAiItemIds`, `isEditableAiItemExpanded`, `resolveSinglePhotoReviewThumbnail`, `formatWholeMealScaleCaption`, `formatReviewBatchCapacityBadge`).
- [x] **Slice 2 — Compact collapsible item rows & Review polish in `AiFoodPhotoSheet`** (`Files`: `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`; `Interfaces`: `expandedItemIds` state + toggle, compact collapsed card with `Edit ▾` / `Done ▴` drawer, `44×44` single-photo summary thumbnail, disabled zero-selected scale strip, and muted `5/5 max` batch-full badge).

## Shipped

- Added pure Review expansion and polish helpers (`shouldAutoExpandEditableAiItem`, `computeInitialExpandedAiItemIds`, `isEditableAiItemExpanded`, `reconcileExpandedAiItemIdsOnSelectToggle`, `resolveSinglePhotoReviewThumbnail`, `formatWholeMealScaleCaption`, `formatReviewBatchCapacityBadge`) with 59 unit tests in `apps/mobile/src/features/entry/aiFoodHelpers.ts` and `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`.
- Upgraded `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`) so recognized items render as compact collapsible summary rows (`checkbox`, dish name, `grams · kcal`, `P/F/C` line, warning badge, and 1-tap `Edit ▾` / `Done ▴` drawer toggle with `hitSlop` and `accessibilityState.expanded` via `Tappable`), auto-expanding rows with validation errors, Atwater warnings, or low confidence and keeping `+ ADD HIDDEN CALORIES TO THIS MEAL` above the fold on `390×844` plates.
- Added Review summary and edge-state polish in `AiFoodPhotoSheet`: a `44×44` single-photo meal thumbnail in the Review summary card, disabled whole-meal scale chips with `"Select an item to scale"` when 0 items are selected, and a muted `5/5 max` badge when the photo batch is full.
