---
id: 0131-mobile-entry-edit-sheet-compact-redesign
title: Compact EntryEditSheet redesign with pinned warning strip and two-tab split
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, food-log, timeline, health-profiles, allergens, ux]
---

# Compact EntryEditSheet redesign with pinned warning strip and two-tab split

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Editing a logged food now requires scrolling past a wall of health cards.** After spec `0130` added `HealthInsightsSection` inline above the edit controls in `EntryEditSheet`, five stacked full-width blocks (allergen banner, one card per health profile, disclaimer box, and a full-width settings button) push `Amount`, `Timeline Hour`, and `Move / Copy / Delete` off the initial viewport.
- **Critical warnings are diluted by visual noise and duplication.** The same roll-up badge (`? Check`) appears twice, single-entry allergen banners repeat the full food name on every allergen line, and supportive profiles take just as much vertical space as actual warnings.
- **Optional nutrient inputs bloat the edit form even when empty.** `Fiber (g)`, `Alcohol (g)`, and `GI (0–100)` occupy two full rows of stacked text fields, adding unnecessary height on a screen where most edits only adjust amount or hour.

### What

Redesign `EntryEditSheet` around a **pinned summary hero card + two-tab segmented split** (`Edit Entry` | `Health & Allergies`) so the most important information—calories, macros, GI/GL, urgent allergen/health flags, and primary edit controls—fits at first glance without scrolling on a standard phone screen.

```text
┌──────────────────────────────────────────────────────────┐
│ Biscoff Europe's Favourite Cookie With Coffee        [✕] │
│ 07:00                                                    │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ 44 kcal                             [P 1g][F 2g][C 7g]│ │
│ │ 9 g · ~GI 68 · ~GL 4.8                               │ │
│ │ ──────────────────────────────────────────────────── │ │
│ │ [⚠ Check label: Fish, Shellfish] [● Heart: Watch]    │ │
│ │ [✓ 2 OK]                                             │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─────────────────────────┬────────────────────────────┐ │
│ │      Edit Entry         │  Health & Allergies   [2]  │ │
│ └─────────────────────────┴────────────────────────────┘ │
│                                                          │
│ Amount (g)                                               │
│ [ 9                                                 g ]  │
│ (50 g) (100 g) (150 g) (200 g) (250 g)                   │
│                                                          │
│ [Fiber (g): Opt]  [Alcohol (g): Opt]  [GI (0–100): Opt]  │
│                                                          │
│ TIMELINE HOUR                                            │
│ (06:00) [07:00] (08:00) (09:00) (10:00) ...              │
│                                                          │
│ [ ↦ Move ]          [ ⧉ Copy ]          [ 🗑 Delete ]    │
├──────────────────────────────────────────────────────────┤
│                   [ ✓ Save Changes ]                     │
└──────────────────────────────────────────────────────────┘
```

#### 1. Pinned Hero Card with Compact Warning Strip

- Keep the top summary card pinned above the tabs so live macro, GI/GL, and health status changes remain visible while editing.
- **Top row:** `kcal` metric and compact `amount` (+ extended nutrient summary / GI & GL summary when enabled) on the left; macro badges (`P`, `F`, `C`, plus `Fi` and `Alc` when present) on the right.
- **Compact health strip (only when `previewHealth !== null`):** Replaces the single duplicate `MealHealthPill` with a wrapping row of compact, tappable chips ordered by severity:
  - **Allergen chips** grouped by severity (`! Contains: ...` in danger tone, `⚠ Traces: ...` in warning tone, `⚠ Check label: ...` in warning tone), listing allergen names without repeating the food's name.
  - **Non-supportive profile chips** (`Limit` / `Avoid` in danger tone, `Watch` / `Check label` in warning tone), using concise profile short labels (e.g. `Heart: Watch`, `Insulin: Limit`).
  - **Collapsed supportive chip** (`✓ N OK` in success tone) when one or more enabled profiles are `supportive` / `safe`.
- Tapping any chip in the warning strip switches directly to the **`Health & Allergies`** tab.

#### 2. Two-Tab Segmented Control (`Edit Entry` | `Health & Allergies`)

- Rendered immediately below the hero card whenever `previewHealth !== null`. When the user has no enabled health profiles or allergies, no segmented control or Health tab is shown.
- **`Edit Entry`** is selected by default so adjusting portion, time, or moving/copying/deleting takes zero extra taps.
- **`Health & Allergies`** shows a small attention count badge (number of allergen alert groups + non-supportive profiles) when > 0.
- The `Save Changes` footer button stays pinned across both tabs so edits can be saved from either view.

#### 3. Compact `Edit Entry` Tab

- Serving/unit chips (when multiple units exist) + `Amount` field + quick preset chips.
- Compact single-row layout for enabled optional nutrient fields (`Fiber (g)`, plus `Alcohol (g)` when alcohol tracking is on, plus `GI (0–100)` when GI is on) instead of two stacked rows, with inline validation errors beneath the row when invalid.
- `Timeline Hour` horizontal chip strip and the `Move` / `Copy` / `Delete` action row.
- Scrolling remains available as a fallback (e.g., on very small screens, large accessibility font scales, or `quick-add` entries with extra fields), but the default layout fits on one screen without scrolling.

#### 4. `Health & Allergies` Tab

- Displays the full `HealthInsightsSection` (allergen details, per-profile suitability cards with drivers and `Tip:` recommendations, metadata provenance note, `HEALTH_GUIDANCE_DISCLAIMER`, and a compact `Settings` link to `/settings/health-profiles`) updated live from the current edited portion and nutrients.
- Suppresses the redundant top `HEALTH & ALLERGIES` header + duplicate `MealHealthPill` when rendered inside the dedicated tab.

### What it costs

- **No material cost.** Purely a mobile UI refactor in `apps/mobile` (`EntryEditSheet` and `HealthInsightsSection` / compact health chip helper); no API, contract schema, or sync changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
