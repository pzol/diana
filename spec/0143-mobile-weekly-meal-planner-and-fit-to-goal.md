---
id: 0143-mobile-weekly-meal-planner-and-fit-to-goal
title: Weekly meal planner with repeating templates, exceptions, and Fit to Goal scaling
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, contracts, plan, meal-planning, scaling, food-log, sync, ux]
---

# Weekly meal planner with repeating templates, exceptions, and Fit to Goal scaling

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0120-mobile-recipes-and-bakers-mode.md](./0120-mobile-recipes-and-bakers-mode.md), [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md)

## Brief

### Why

- **The Plan tab is currently a static meal library, not a weekly planner.** Users can schedule individual meals via `+ Today`, `+ Tomorrow`, or `Whole Week`, but cannot see what is planned across Mon–Sun, spot empty or over-budget days, or edit exceptions without jumping day by day in the Food Log.
- **Re-using routine meals with day-specific tweaks requires repetitive manual work.** Most users eat the same breakfast all week and often repeat the same lunch or dinner across Mon–Fri, then swap one or two dinners; today, bulk scheduling blindly skips any hour that already has an entry (so a logged 08:00 coffee blocks breakfast) and drops all repeat/origin metadata once written.
- **Planned meals do not adapt to daily calorie ceilings or weekday/weekend budgets.** Diana already computes per-day targets (`getTargetsForDate` / `dayBudgets`), but users must manually calculate gram adjustments across ingredients to stay at or under their daily ceiling.

### What

Replace the Plan tab's 2-tab layout (`Saved Meals` | `Recipes`) with a 3-segment **Plan** workspace (**`Week`** | **`Shopping`** | **`Library`**), backed by a persistent, local-first `WeekPlan` model in `@diana/contracts` that syncs cleanly with planned `FoodEntry` items. The `Shopping` tab is specified in [0144](./0144-mobile-weekly-shopping-list.md); this spec covers `Week`, the `Start` and `Repeat` sheets, `Fit to goal` scaling, and unified `Library` routing.

```text
  [ Plan Tab: Week (default) | Shopping | Library ]
        │
        ├─ (Empty week / "✦ Plan Week") ──▶ [ Start Sheet ]
        │                                      ├─ Repeat last plan ──────────┐
        │                                      ├─ Copy last week's log ──────┤ (skips Repeat)
        │                                      ├─ Seed from frequent meals ──┼─▶ [ Repeat Sheet ]
        │                                      └─ Build from scratch ────────┘    (M T W T F S S
        │                                                                          exclusive days,
        │                                                                          up to 2 meals/slot)
        │                                                                                 │
        ▼                                                                                 ▼
  [ Week Screen (Live or Draft — the single weekly editor) ] ◀────────────────────────────┘
  ┌──────────────────────────────────────────────────────────────────┐
  │ Mon 5  Tue 6  Wed 7  [Thu 8]  Fri 9  Sat 10  Sun 11              │
  │  ✓      ✓      ✓       ✓       ✓       !       ✓                 │
  ├──────────────────────────────────────────────────────────────────┤
  │ 1,978 / 2,002 kcal (weekday)                [ ⚖ Fit to goal ]    │
  │ ███████████████████████████████████████░░                        │
  ├──────────────────────────────────────────────────────────────────┤
  │ 08:00 · Śniadanie · PZO Protein Pancakes + Skyr        650 kcal  │
  │   P 75g                                                          │
  │ 13:00 · Pierś z kurczaka z ryżem basmati i brokułem    690 kcal  │
  │   P 54g                                                          │
  │ 18:00 · Wołowina stir-fry z makaronem     [Only Thu]   638 kcal  │
  │   P 44g   ── tap card ──▶ [ Swap | Portion | Repeat | Skip ]     │
  ├──────────────────────────────────────────────────────────────────┤
  │ (Draft) Adds 14 · Replaces 5 · Keeps 3 logged  [Add to Food Log] │
  │ (Post-apply snackbar) ✓ Added · [Undo] · [View shopping (18)]    │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Persistent `WeekPlan` Source of Truth & Safe Food Log Sync

- Store a persistent `WeekPlan` record per ISO week (`Mon–Sun`, keyed by Monday `DateKey`) containing whole-hour named slots (`08:00` Breakfast, `13:00` Lunch, `18:00` Dinner, plus optional Snack slots matching `HourSchema`), repeating meal rules, per-day overrides/skips, base portions, applied scale factors, and snapshotted recipe ingredients.
- Planned `FoodEntry` items written by `WeekPlan` carry a slot link (`planWeekKey`, `planSlotId`) so re-applying matches **by slot, never by hour** (a logged 08:00 coffee never blocks Breakfast).
- **Safe Apply boundaries:**
  - `eaten` entries and past days are strictly read-only and never overwritten.
  - Plan-owned `planned` entries are replaced when the plan changes.
  - Manually planned entries (from Food Log or shared meal imports) appear in `Week` and count toward daily kcal, but stay manually owned and are preserved unless the user opts to replace them.
  - Deleting a plan-owned meal in the Food Log records a per-day **skip** so re-applying does not resurrect it; hand-editing it becomes a per-day override.
  - Missed past planned meals show `Not logged` with `Ate it / Skip / Move` (never auto-confirmed).
- **Draft vs. Live boundaries:**
  - One autosaved draft per week (`Resume draft` / `Discard`). The live plan, Food Log, and Shopping List remain unchanged until **`Add to Food Log`**.
  - Pre-apply bar shows exact impact (`Adds 14 · Replaces 5 · Keeps 3 logged`). **`Undo`** appears in the post-apply snackbar (`✓ Added · Undo · View shopping (18)`) and restores plan-owned entries without touching anything since eaten or hand-edited.

#### 2. `Start` Sheet & `Repeat` Sheet (Zero-Friction Seeding)

- **Tap budget:** Repeat last plan in **≤ 3 taps** (`Plan Week` → `Preview week` → `Add to Food Log`); seed from top frequent meals in **≤ 5 taps**; swap a single dinner in **≤ 3 taps**.
- **`Start` Sheet:** Pick week (`Next week Mon–Sun` or `Rest of this week`), then choose a source. Hide sources with no data and preselect the best available one:
  1. **`Repeat last plan`** (whole-week source → skips `Repeat` sheet, opens `Week` in Draft).
  2. **`Copy last week's log`** (whole-week source from actual logged history → skips `Repeat` sheet).
  3. **`Seed from top frequent meals`** (ranked strictly by actual logged frequency within each time window → opens `Repeat` sheet).
  4. **`Build from scratch`** (opens `Repeat` sheet with empty slots).
  - **New users (no history):** Empty `Week` screen shows `Pick a breakfast to repeat` alongside a small set of starter meals so Day 1 never hits a dead end.
- **`Repeat` Sheet:** Shows Breakfast (`08:00`), Lunch (`13:00`), Dinner (`18:00`), and `+ Add slot`.
  - Each slot shows its assigned meal (`Change ▾` / `+ Pick meal` from Saved Meals, Frequent Meals, or Recipes) and an explicit **`Repeats: Every day ▾`** M T W T F S S toggle strip (plus presets `Every day`, `Mon–Fri`, `Sat–Sun`).
  - Supports up to **2 meals in the same slot** with **exclusive day ownership** (e.g., `Lunch: Chicken bowl Mon–Fri · Pasta Sat–Sun`; tapping Saturday on Pasta removes it from Chicken bowl with immediate visual feedback). Unselected days become visible empty slots in `Week`.
  - Editing repeat rules on a live plan preserves single-day exceptions (`Updated 6 days · Kept Thu` with an optional `Apply to Thu too` action). CTA reads **`Preview week`** for drafts and **`Update week`** for live plans.

#### 3. `Week` Screen (Compact 375 px Editor)

- Header shows week range and `Avg X kcal/day`; each day uses its real target from `getTargetsForDate` (respecting `dayBudgets` such as `higher-weekends`). Mid-week Goal Plan changes do not rescale silently — they show a banner: `Goal is now 2,120. Adjust remaining days?`.
- 7-day strip marks each day with `✓` (within target), `!` (incomplete slot), or over-target indicator (no "Template vs. Modified" jargon).
- Compact meal cards display only time, title (wrapping cleanly for long Polish food names), kcal, protein, and at most one exception badge (`Only Thu`; portions changed by `Fit to goal` do not get an exception badge). Tapping a card reveals **`Swap`**, **`Portion`**, **`Repeat`**, and **`Skip`**.
- Swapping a meal applies to that day only and shows a snackbar: `Changed Thu · Apply to all · Undo`.
- Empty slots display `Lunch not planned · 924 kcal open` with `+ Pick lunch` and pause `Fit to goal` for that day.

#### 4. `Fit to goal` Scaling Action (Explicit, Ceiling-Biased)

- Triggered explicitly via **`⚖ Fit to goal`** on `Week` (never a silent always-on toggle), opening a before/after preview sheet for the selected day or remaining week.
- **Rules & worked example:**
  - Always scales from **base portions** (never compounding prior scales).
  - Bounded to **`0.8×–1.25×`** with a **`±5%` tolerance**, aiming **at or just below** the daily calorie ceiling when rounding (grams to nearest `5 g` / `10 g`).
  - **Locks:** Breakfast (when repeated) and any hand-edited meal are locked by default, with 1-tap lock toggles per meal in the preview sheet.
  - **Meal-prep consistency:** When fitting a week, repeated Lunch is solved **once** across its repeated days, and Dinner absorbs each day's remaining delta. For today, already-eaten entries (including unplanned snacks) count toward the total and only uneaten planned meals can change.
  - **Item-level vs. recipe scaling:** Whole recipes scale by **portion multiplier only**; multi-item meals keep countable items (eggs, scoops, slices, packs) fixed or whole-unit and prefer adjusting weighable carb/fat items while protecting protein.
  - **Cap outcome:** If scaling hits `0.8×` or `1.25×` and still misses the ceiling beyond `±5%`, stop at the cap and show one concrete action (e.g., `180 kcal under · + Add a snack` or `240 over · Swap dinner`).
  - *Worked example (weekday ceiling `2,002 kcal`):* Base day = Breakfast `650` (locked) + Lunch `620` + Dinner `540` = `1,810 kcal` (`−192 kcal`). Remaining flex pool = `1,160 kcal`; uniform ratio `1 + 192/1160 = 1.165×` (within `1.25×`). Lunch scales `620 → 705 kcal` (`×1.14`, rice `+25 g`, kept identical Mon–Fri); Dinner scales `540 → 630 kcal` (`×1.17` portion). Total = **`1,985 / 2,002 kcal ✓`** (`−17 kcal`, within ceiling).

#### 5. Unified `Library` Tab Routing

- Existing `Saved Meals` and `Recipes` live inside the `Library` segment.
- Tapping `+ Today`, `+ Tomorrow`, or `Whole Week` on a Library meal routes through `WeekPlan` (prompting `Replace breakfast / Add alongside / Cancel` if the slot is already occupied) so `Week`, `Shopping`, and `Food Log` stay strictly in sync.

### What it costs

- **Local-first storage & sync:** Adds a new `weekPlans` record type to `@diana/contracts`, `AsyncStorage` persistence, and the existing idempotent record sync queue (small JSON payload per week, a few KB). No new backend endpoints or third-party services required.
- **Migration safety:** Existing planned `FoodEntry` items without a `planSlotId` are surfaced cleanly in `Week` as manually owned entries, requiring no destructive data migration.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
