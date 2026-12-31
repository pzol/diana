---
id: 0162-mobile-entry-edit-unlocked-macros-and-date-picker
title: Post-Save Entry Edit Sheet — Unlocked Name/Macros, Inline Date Picker & Clean Hero
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, food-log, timeline, ai-photo, ux]
---

# Post-Save Entry Edit Sheet — Unlocked Name/Macros, Inline Date Picker & Clean Hero

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0131-mobile-entry-edit-sheet-compact-redesign.md](./0131-mobile-entry-edit-sheet-compact-redesign.md), [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md)

## Brief

### Why

- **Post-save AI and standard food edits hit a destructive dead end when the dish name or macros are wrong.** Over 1 in 4 logged AI photo meals is edited after saving, yet `EntryEditSheet` locks `Name`, `kcal`, `P`, `F`, and `C` on non-quick-add entries (while exposing `Alcohol` and `GI` on hard-boiled eggs). Users must delete the entry and re-search (`6/22` post-save edits), which severs the linked AI photo (`photoId`) and breaks meal grouping (`mealLabel`).
- **Fixing a wrong-day backfill or scaling a multi-item meal requires slow detours.** Changing an entry's date forces a `Move → CopyMoveSheet` detour instead of editing the date alongside the hour, and scaling a logged multi-item meal requires opening and editing each item one by one (`6` back-to-back `edit → edit` loops in production).
- **The hero card wastes vertical space with wrapped calories, duplicate fiber, and noisy allergen chips.** On a 390px phone screen, `195 kcal` wraps onto two lines, `Fiber 0g` appears both as a `Fi 0g` badge and as plain text right below it, and unverified allergen badges (such as `Check label: Fish, Shellfish` on hard-boiled eggs) crowd the hero above the fold even though a dedicated `Health & Allergies` tab already exists.

### What

Upgrade `EntryEditSheet` (**Screen 1B — WF4 post-save editing**) so users can fix misidentified dish names, wrong macros, wrong dates/hours, and meal-wide portions directly in place while keeping the hero card clean and preserving linked AI photos and meal grouping.

```text
┌──────────────────────────────────────────────────────────┐
│ Hard-boiled eggs                                     [✕] │
│ AI Photo Meal · Yesterday · 08:00                        │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [🍳 AI] 195 kcal                    [P 17g] [F 14g]  │ │
│ │         130 g · Tap photo to zoom   [C  2g] [Fi 0g]  │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─────────────────────────┬────────────────────────────┐ │
│ │      Edit Entry         │  Health & Allergies   [2]  │ │
│ └─────────────────────────┴────────────────────────────┘ │
│                                                          │
│ ┌─ AMOUNT (G) ──────────────── Scale whole meal (6) ▸ ─┐ │
│ │ [ 130                                            g ] │ │
│ │ (1 egg · 50g) (2 eggs · 100g) [130g] (200g)          │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ ✎ Edit Name & Macros ──────────── [Keeps AI photo] ─┐ │
│ │ [ Hard-boiled eggs                            Name ] │ │
│ │ [kcal: 195]  [P(g): 17]  [F(g): 14]  [C(g): 2]       │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [ 📅 Yesterday ▾ ]                 [ 🕒 08:00 ▾ ]        │
│                                                          │
│ [ ⧉ Copy ]                         [ 🗑 Delete ]         │
├──────────────────────────────────────────────────────────┤
│                   [ ✓ Save Changes ]                     │
└──────────────────────────────────────────────────────────┘
```

#### 1. Collapsible `Edit Name & Macros` on AI & Standard Food Entries

- Add a collapsible **`✎ Edit Name & Macros`** accordion card inside `Edit Entry` for non-quick-add entries (collapsed by default for fast portion/time edits; shows a subtle `Keeps AI photo` pill when the entry has a linked `photoId`).
- Expanding the card unlocks inline editing of **`Name`**, **`kcal`**, **`P (g)`**, **`F (g)`**, and **`C (g)`**, pre-filled with the current live values.
- Saving edited name/macros updates the entry in place via `updateEntry` while **preserving `photoId`, `mealLabel`, `source`, and serving/amount metadata**—eliminating the `Delete → Search` workaround.
- **Interaction between Portion and Manual Macros:**
  - While the user has *not* manually edited `kcal`/`P`/`F`/`C`, changing `Amount` or `Serving` continues to scale `kcal`/`P`/`F`/`C` proportionally from the original entry.
  - Once the user manually edits any macro field, those explicit values take precedence and drive the live hero summary and `Health & Allergies` preview. Changing `Amount` afterward scales from the edited macros' implied per-gram rate (or resets cleanly if the user edits the macro field again).
  - Invalid values (empty/whitespace-only name or negative/non-numeric macro inputs) show an inline validation message and disable `Save Changes`.

#### 2. Inline Date & Hour Pickers

- Replace the horizontal-scroll-only hour strip + separate `Move` button detour with a compact two-pill row directly inside `Edit Entry`:
  - **`📅 <Date Label> ▾`** (e.g., `Today`, `Yesterday`, or `Tue 29 Dec`): opens a lightweight inline/modal date selector (quick presets like `Today`, `Yesterday`, `-2d`, plus a compact calendar/date picker) so users can fix wrong-day backfills in 1 tap.
  - **`🕒 <HH:00> ▾`**: opens or toggles the compact hour selector covering `00:00`–`23:00` (not hiding `00:00–05:00`).
- Saving with a changed date or hour updates the entry's `date` and `hour` in place (retaining `photoId` and `mealLabel`, and clearing any stale meal-plan link when moving across dates, matching existing `updateEntry` semantics).
- Because Date and Hour are now directly editable in place, the secondary action row simplifies to **`Copy`** and **`Delete`** (no separate `Move` button detour needed).

#### 3. De-Cluttered Hero Header & Allergen Warnings Moved to Tab 2

- **Single-line `kcal` display:** Ensure the hero calorie metric (`195 kcal`) never wraps onto two lines on 390px screens (using `numberOfLines={1}` / `adjustsFontSizeToFit` and giving the left metric column breathing room while capping macro badge wrap width on the right).
- **Inline tappable AI photo thumbnail in hero:** When `entry.photoId` resolves to a saved `FoodPhoto`, display the `44×44` rounded photo thumbnail with a small `AI` badge directly inside the hero card (`Tap photo to zoom` subtitle) instead of pushing a tall `140px` photo box above the form. Tapping the thumbnail opens the existing `FoodPhotoLightbox` (with `Remove photo` remaining accessible from the lightbox/photo actions).
- **Remove duplicate `Fiber 0g`:** When `Fi Xg` is already shown in the hero macro badge cluster, omit `Fiber` from the secondary extended-nutrients text line so `Fiber 0g` is never shown twice.
- **Move allergen & health warning chips into Tab 2 (`Health & Allergies`):** Remove the stacked `CompactHealthStrip` warning row (including unverified `Check label: Fish, Shellfish` chips on AI items) from the pinned hero card. Keep the **`Health & Allergies`** segmented tab with its attention count badge (e.g., `2`) directly below the hero card so warnings remain 1 tap away without cluttering the edit form.

#### 4. Natural Portion Chips & `Scale whole meal (N) ▸`

- **Natural unit quick-chips:** When the food has known natural serving options (from `servingOptions` such as `1 egg (50g)`, `1 slice`, `1 piece`, or `1 serving`), surface those natural presets alongside gram quick-chips (e.g. `1 egg (50g)`, `2 eggs (100g)`, current amount, `200g`) directly under the Amount field so users do not have to mentally convert natural units to grams.
- **`Scale whole meal (N) ▸` action:** When the entry belongs to a multi-item meal group (`N >= 2` entries sharing the same `date`, `hour`, and `mealLabel` or `photoId`), display a **`Scale whole meal (N) ▸`** link in the Amount card header.
  - Tapping it opens a compact whole-meal multiplier sheet/row (`¼×`, `½×`, `¾×`, `1×`, `1.25×`, `1.5×`, `2×`) showing the live before → after total meal kcal across all `N` sibling entries, and applies the chosen multiplier to every entry in the meal group in one action while preserving their `photoId` and `mealLabel`.

#### Worked Examples

- **In-place AI dish fix (keeps photo):** User logged an AI Breakfast Plate (`photoId: "p1"`, `mealLabel: "Breakfast Plate"`). One item is `Hard-boiled eggs` (`130 g`, `195 kcal`, `P 17g`, `F 14g`, `C 2g`), but it was actually scrambled eggs with butter (`260 kcal`, `P 16g`, `F 20g`, `C 2g`). User expands `✎ Edit Name & Macros`, renames to `Scrambled eggs with butter`, sets `kcal = 260`, `P = 16`, `F = 20`, taps `Save Changes`. The entry updates in place with `photoId: "p1"` and `mealLabel: "Breakfast Plate"` intact.
- **Wrong-day backfill fix:** Entry was logged to `Today · 08:00` by mistake. User taps `📅 Today ▾` → selects `Yesterday` → taps `Save Changes`. Entry moves to `Yesterday · 08:00` in 2 taps without leaving `EntryEditSheet`.
- **Whole-meal scaling:** User opens one item of a 6-item AI meal (`487 kcal` total), taps `Scale whole meal (6) ▸`, selects `½×` → preview shows `487 kcal → 244 kcal` across 6 items → confirms → each of the 6 entries scales `amount`, `totalGrams`, `kcal`, `P`, `F`, `C`, and extended nutrients by `0.5` (rounded via `roundKcal` / `roundMacro`).

### What it costs

No material cost. Pure client-side mobile UX change in `apps/mobile` (`EntryEditSheet`, pure edit/portion/meal-scaling helpers, and existing `foodLogEngine.updateEntry` / batch scale action). Zero API, contract schema, sync, or native dependency changes; 100% backwards-compatible with existing stored `FoodEntry` and `FoodPhoto` records.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
