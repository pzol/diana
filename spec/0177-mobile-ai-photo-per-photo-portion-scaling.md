---
id: 0177-mobile-ai-photo-per-photo-portion-scaling
title: AI Photo Review — Per-Photo Dish Scaling & Expanded Portion Multipliers
status: spec
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [mobile, ai-photo, review, food-log, scaling, ux]
---

# AI Photo Review — Per-Photo Dish Scaling & Expanded Portion Multipliers

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0165-mobile-ai-photo-review-compact-rows-and-polish.md](./0165-mobile-ai-photo-review-compact-rows-and-polish.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md)

## Brief

### Why

- **Multi-photo AI reviews only allow scaling the entire meal at once, not an individual dish.** When a meal includes several photos—such as a shared pitcher of sangria (Photo 1), a plate of two shredded beef tacos (Photo 2), and a single grilled chicken taco (Photo 3)—eating one of the two beef tacos (`½×`) or a third of the pitcher (`⅓×`) forces the user to manually recalculate and edit grams on every ingredient row (shells, beef, crema, lettuce, guacamole) one by one.
- **Current preset multipliers top out at `1.25×` and omit common dish multiples and fractions.** Users who eat two of a photographed dish (e.g. two grilled chicken tacos, `2×`) or split a dish three ways (`⅓×`) have no quick way to scale a whole dish without manual per-ingredient math.
- **Per-photo calorie subtotals are invisible while adjusting portions.** When scrolling through a multi-photo review, users cannot see how many calories a single photo/dish contributes or how scaling that dish changes its total without scrolling back to the top summary card.

### What

Add **per-photo (per-dish) lossless portion scaling** and **expanded multipliers (`¼× · ½× · ¾× · 1× · 1.5× · 2×` + custom `×`)** to `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` and `apps/mobile/src/features/entry/aiFoodHelpers.ts`), keeping the change pure client-side mobile UX with zero API or contract changes:

```text
┌──────────────────────────────────────────────────────────┐
│ ┌─ WHOLE MEAL SCALE ─────────────────── Scales all 18 ─┐ │
│ │ [ ¼× ] [ ½× ] [ ¾× ] [● 1× ] [ 1.5× ] [ 2× ] [ ×… ]  │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [thumb] Photo 1 · Red Sangria Pitcher        314 kcal    │
│   [ ¼× ] [ ½× ] [ ¾× ] [● 1× ] [ 1.5× ] [ 2× ] [ ×… ]   │
│   ┌────────────────────────────────────────────────────┐ │
│   │ [✓] Red sangria              350 g · 263 kcal [Ed▾]│ │
│   │ [✓] Orange & Lemon Slices     50 g ·  21 kcal [Ed▾]│ │
│   │ [✓] Mixed Berries             60 g ·  30 kcal [Ed▾]│ │
│   └────────────────────────────────────────────────────┘ │
│                                                          │
│ [thumb] Photo 2 · Shredded Beef Tacos    ½× · 399 kcal   │
│   [ ¼× ] [● ½× ] [ ¾× ] [ 1× ] [ 1.5× ] [ 2× ] [ ×… ]   │
│   ┌────────────────────────────────────────────────────┐ │
│   │ [✓] Crispy corn taco shells  27.5 g · 130 kcal [Ed▾]│ │
│   │ [✓] Shredded beef in chili     85 g · 156 kcal [Ed▾]│ │
│   │ [✓] Mexican crema dip          30 g ·  62 kcal [Ed▾]│ │
│   │ [✓] Shredded lettuce & radish  35 g ·   7 kcal [Ed▾]│ │
│   │ [✓] Guacamole                  25 g ·  45 kcal [Ed▾]│ │
│   └────────────────────────────────────────────────────┘ │
│                                                          │
│ [thumb] Photo 3 · Grilled Chicken Taco   2× · 418 kcal   │
│   [ ¼× ] [ ½× ] [ ¾× ] [ 1× ] [ 1.5× ] [● 2× ] [ ×… ]   │
│   ┌────────────────────────────────────────────────────┐ │
│   │ [✓] Corn Tortilla              70 g · 152 kcal [Ed▾]│ │
│   │ [✓] Grilled Seasoned Chicken  140 g · 266 kcal [Ed▾]│ │
│   └────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

1. **Per-photo portion scaler on every multi-photo group:**
   - Whenever Review contains more than one photo group (`reviewPhotoGroups.length > 1`), each photo group header renders:
     - The existing photo thumbnail and `Photo N · <mealTitle>`.
     - A live right-aligned subtotal of checked items in that group (e.g., `797 kcal`, or `½× · 399 kcal` when scaled away from `1×`).
     - A compact single-row scale chip bar directly beneath the group header (`¼×`, `½×`, `¾×`, `1×`, `1.5×`, `2×`, and a compact `×…` custom chip) that scales **only checked items belonging to that photo group**.
   - Single-photo reviews (`reviewPhotoGroups.length === 1`) keep only the top Whole Meal Scale card (upgraded with the same expanded presets and custom `×…` chip) so the screen never duplicates scaler controls.
2. **Lossless per-group baseline math & interaction with Whole Meal Scale:**
   - Each photo group tracks its own active scale (default `1`) independently from every other group, always computing scaled grams from each item's `1×` `baselineGrams` (`round(baselineGrams × scale, 1)`, clamped to `[0.1, 5000]`). Switching `1× → ½× → 2× → 1×` on any dish is completely lossless.
   - Tapping a **Whole Meal Scale** preset or custom multiplier applies that scale uniformly across **all** photo groups (overriding individual group scales so every group highlights the chosen multiplier).
   - Changing one photo group's scale leaves all other photo groups untouched and clears the top Whole Meal Scale active highlight while groups have mixed scales; if all groups converge on the same scale, the top Whole Meal Scale highlights that scale again.
   - Manually editing an individual item's grams updates that item's `baselineGrams` normalized by **its own photo group's** active scale, and clears only that group's (and the top whole-meal) preset highlight—other photo groups retain their active preset highlights.
   - Unchecking and re-checking an item re-applies **its own photo group's** active scale; if all items in a photo group are unchecked, that group's scale chips disable with muted styling.
   - Appending a new photo via `+ Photo` initializes the new photo group at `1×` (or at the uniform whole-meal scale if all existing groups share a non-`1×` whole-meal scale).
3. **Expanded presets + inline custom multiplier (`×…`):**
   - Presets across both Whole Meal Scale and per-photo scalers are: `¼× (0.25)`, `½× (0.5)`, `¾× (0.75)`, `1× (1)`, `1.5× (1.5)`, `2× (2)`.
   - Tapping `×…` opens a compact inline numeric input (e.g. `0.33` for ⅓ of a pitcher, `3` for 3 tacos; valid range `0.1`–`10`, supporting `,` or `.` decimal separators) with an **Apply** action. While a custom non-preset multiplier is active, the `×…` chip highlights and displays the active multiplier (e.g. `0.33×` or `3×`).

#### Worked Example

- User scans 3 photos at a Mexican restaurant:
  - **Photo 1 · Red Sangria Pitcher** (`350 g` sangria + `50 g` citrus + `60 g` berries = `314 kcal` at `1×`).
  - **Photo 2 · Shredded Beef Tacos** (`55 g` 2 shells + `170 g` beef + `60 g` crema + `70 g` lettuce + `50 g` guac = `797 kcal` at `1×`).
  - **Photo 3 · Grilled Chicken Taco** (`35 g` tortilla + `70 g` chicken = `209 kcal` at `1×`).
- User drank a third of the pitcher, ate 1 of the 2 beef tacos, and ate 2 grilled chicken tacos:
  - On **Photo 1**, user taps `×…`, enters `0.33`, and taps **Apply** → sangria `115.5 g`, citrus `16.5 g`, berries `19.8 g`; Photo 1 header shows `0.33× · 104 kcal`.
  - On **Photo 2**, user taps `½×` → shells `27.5 g`, beef `85 g`, crema `30 g`, lettuce `35 g`, guac `25 g`; Photo 2 header shows `½× · 399 kcal`.
  - On **Photo 3**, user taps `2×` → tortilla `70 g`, chicken `140 g`; Photo 3 header shows `2× · 418 kcal`.
  - Top Whole Meal Scale highlight clears (mixed scales across groups), and `Log Now` immediately updates to the exact combined total (`921 kcal`).
  - If the user taps `1×` on **Photo 2**, all 5 beef-taco rows restore their exact original `1×` weights (`55 g, 170 g, 60 g, 70 g, 50 g`) with zero rounding drift, while Photo 1 stays at `0.33×` and Photo 3 stays at `2×`.

### What it costs

No material cost. Pure client-side mobile UX change (`apps/mobile`); zero API, contract, database, or native dependency changes, and 100% backwards-compatible with existing AI recognition payloads and stored `FoodPhoto` records.

## Requirements

<!-- Filled in at Stage 2 (build). -->

## Implementation plan

<!-- Filled in at Stage 2 (build). -->

## Shipped

<!-- Filled in at Stage 4 (built). -->
