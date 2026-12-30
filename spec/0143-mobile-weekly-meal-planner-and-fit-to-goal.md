---
id: 0143-mobile-weekly-meal-planner-and-fit-to-goal
title: Weekly meal planner with repeating templates, exceptions, and Fit to Goal scaling
status: release
build: 65
created: 2026-12-29
updated: 2026-12-30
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

- **Local-first storage (multi-device `weekPlans` sync deferred):** Adds `WeekPlan` schemas to `@diana/contracts` and local-first `AsyncStorage` persistence (`diana.weekPlans.v1`, a few KB per week) plus optional `plan_week_key` / `plan_slot_id` SQLite columns on `food_entries`. Multi-device cloud sync for `weekPlans` is deferred to a follow-up `02xx` sync spec; synced planned `FoodEntry` rows remain visible on secondary devices without a local plan. No new backend endpoints or third-party services required.
- **Migration safety:** Existing planned `FoodEntry` items without a `planSlotId` are surfaced cleanly in `Week` as manually owned entries, and the SQLite columns migrate idempotently with no destructive changes.

## Requirements

- **R1 (`WeekPlan` schema & persistence):** A persistent `WeekPlan` record per Monday-keyed ISO week (`DateKey`) stores whole-hour named slots (`HourSchema`), repeating meal rules (up to 2 meals per slot with exclusive M–S day ownership), per-day overrides and skips, base portions, applied scale factors, and snapshotted recipe/meal items. One autosaved draft per week is supported without mutating the live plan or Food Log until applied.
- **R2 (Slot-linked safe Food Log sync & Undo):** Planned `FoodEntry` items written by `WeekPlan` carry optional `planWeekKey` and `planSlotId`. Re-applying replaces only plan-owned `planned` entries for that slot, never overwrites `eaten` entries or past days, and preserves manually planned entries unless explicitly replaced. Deleting a plan-owned entry in the Food Log records a per-day skip. Pre-apply summarizes `Adds X · Replaces Y · Keeps Z logged`; post-apply snackbar offers `Undo` (restoring only plan-owned entries untouched since apply).
- **R3 (`Start` & `Repeat` sheets):** `Start` separates `Repeat last plan`, `Copy last week's log`, `Seed from top frequent meals` (ranked strictly by logged use per hour window), and `Build from scratch`, hiding empty sources. Whole-week sources skip `Repeat` and open `Week` in Draft (`≤ 3` taps to repeat). `Repeat` provides exclusive M–S toggles for up to 2 meals/slot and preserves single-day exceptions with an `Apply to <Day> too` option. New users with no history see a starter breakfast prompt.
- **R4 (`Week` editor & per-day budgets):** Plan tab renders `Week` (default) | `Shopping` | `Library`. `Week` displays Mon–Sun with `✓` / `!` / over indicators, real per-day targets via `getTargetsForDate` (header `Avg X kcal/day`), compact 375 px meal cards (time, title, kcal, protein, max 1 exception badge like `Only Thu`; tap opens `Swap` / `Portion` / `Repeat` / `Skip`), empty-slot cards pausing scaling, and missed past planned meals (`Not logged` with `Ate it / Skip / Move`).
- **R5 (`Fit to goal` scaling):** Explicit action opening a before/after preview sheet. Scales strictly from base portions within `0.8×–1.25×` and `±5%` ceiling-biased tolerance (`5 g`/`10 g` rounding). Repeated Breakfast and hand-edited meals default to locked (with 1-tap lock toggles); repeated Lunch is solved once across its repeated days and Dinner absorbs daily deltas; today counts already-eaten entries. Whole recipes scale by portion only; multi-item meals keep countable units fixed/whole and prefer weighable carb/fat items while protecting protein. Hitting the cap stops cleanly with a gap CTA (`Add a snack` / `Swap dinner`).
- **R6 (Unified `Library` routing):** `+ Today`, `+ Tomorrow`, and `Whole Week` on Library cards route through `WeekPlan` (prompting `Replace / Add alongside / Cancel` on slot conflict) so `Week` and `Food Log` never drift.

## Implementation plan

- [x] **Slice 1 — Contracts: `WeekPlan` schemas, seeding, repeat resolution, and `FoodEntry` slot links**
  - *Files:* `packages/contracts/src/schemas.ts`, `packages/contracts/src/weekPlan.ts`, `packages/contracts/src/weekPlan.test.ts`, `packages/contracts/src/index.ts`
  - *Interfaces:* Optional `planWeekKey` / `planSlotId` on `FoodEntrySchema`; `WeekPlanSchema`, `WeekPlanSlotSchema`, `WeekPlanMealSnapshotSchema`, `WeekPlanDayOverrideSchema`; pure functions `getWeekStartDateKey`, `getWeekDateKeys`, `resolveWeekDayMeals`, `setSlotMealDays` (exclusive M–S ownership), `seedWeekPlanFromFrequentMeals`, `seedWeekPlanFromLoggedWeek`, `seedWeekPlanFromPreviousPlan`, `computeWeekPlanApplyDiff`.
- [x] **Slice 2 — Contracts: `Fit to goal` ceiling-biased scaling solver**
  - *Files:* `packages/contracts/src/weekPlanScaling.ts`, `packages/contracts/src/weekPlanScaling.test.ts`, `packages/contracts/src/index.ts`
  - *Interfaces:* `computeFitToGoalPlan` (single day & remaining week, locked Breakfast default, once-solved repeated Lunch, Dinner daily delta, `0.8×–1.25×` cap, `±5%` ceiling-biased rounding, whole-recipe portion scaling vs. multi-item countable-fixed carb/fat scaling, gap CTA metadata).
- [x] **Slice 3 — Mobile Store: `weekPlanStore` persistence & safe atomic Food Log sync**
  - *Files:* `apps/mobile/src/store/weekPlanStoreCore.ts`, `apps/mobile/src/store/weekPlanStoreCore.test.ts`, `apps/mobile/src/store/weekPlanStore.ts`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`
  - *Interfaces:* `createWeekPlanStore` (AsyncStorage-backed live plans + autosaved drafts per week, defensive parsing), `applyWeekPlanToEntries` / `undoWeekPlanApply` in `foodLogEngine.ts` + `foodLogActions.applyWeekPlan` / `foodLogActions.undoWeekPlan` (slot-linked replace, eaten/past-day protection, skip tracking on delete).
- [x] **Slice 4 — Mobile UI: `StartWeekSheet`, `RepeatMealsSheet`, and `FitToGoalSheet`**
  - *Files:* `apps/mobile/src/features/plan/StartWeekSheet.tsx`, `apps/mobile/src/features/plan/RepeatMealsSheet.tsx`, `apps/mobile/src/features/plan/FitToGoalSheet.tsx`, `apps/mobile/src/features/plan/weekPlanUiHelpers.ts`, `apps/mobile/src/features/plan/weekPlanUiHelpers.test.ts`
  - *Interfaces:* Modal sheets wired to `weekPlanStore`, `useFoodLog`, and `@diana/contracts` pure helpers, including new-user starter breakfasts, inline meal picker from Saved/Frequent/Recipes, exclusive M–S toggles, exception preservation notice, and before/after `Fit to goal` preview with lock toggles and cap gap CTA.
- [x] **Slice 5 — Mobile UI: `WeekPlanView` and 3-segment `PlanScreen` (`Week` | `Shopping` | `Library`)**
  - *Files:* `apps/mobile/src/features/plan/WeekPlanView.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - *Interfaces:* `Week` default tab with Mon–Sun strip, per-day `getTargetsForDate` bar, compact 375 px meal cards + inline action bar (`Swap` / `Portion` / `Repeat` / `Skip`), Draft bar + post-apply `Undo` snackbar, `Shopping` placeholder tab (ready for Spec 0144), and unified `Library` routing (`+ Today`, `+ Tomorrow`, `Whole Week` with conflict prompt).

## Shipped

- Added `WeekPlan` Zod schemas, optional `planWeekKey` / `planSlotId` links on `FoodEntrySchema`, exclusive M–S repeat-day helpers, seeding helpers (`Repeat last plan`, `Copy last week's log`, `Top frequent meals`), slot-scoped safe apply diffs, and the ceiling-biased `Fit to goal` scaling solver (`0.8×–1.25×` cap, `±5%` tolerance, per-day locks, once-solved repeated Lunch, Dinner daily deltas, countable-fixed multi-item scaling, whole-recipe portion scaling) in `packages/contracts/src/weekPlan.ts` and `packages/contracts/src/weekPlanScaling.ts` with full `node:test` coverage.
- Added local-first `weekPlanStore` persistence (`AsyncStorage` with defensive per-week parsing, `loadFailed` wipe guard, autosaved drafts, override undo snapshots, and account deletion wipe wiring), idempotent SQLite `plan_week_key` / `plan_slot_id` column migration in `foodLogSqliteCore.ts`, link stripping on copy/cross-day moves, and slot-aware `applyWeekPlan` / `undoWeekPlan` / skip & hand-edit tracking in `foodLogEngine.ts` and `foodLogStore.ts`.
- Refactored `PlanScreen` into a 3-segment workspace (`Week` | `Shopping` placeholder | `Library`) with `WeekPlanView`, `StartWeekSheet`, `RepeatMealsSheet`, `FitToGoalSheet`, shared `MealPickerList`, per-day `dayBudgets` targets, compact 375 px cards, Draft/Live apply + post-apply Undo, and unified Library `+ Today` / `+ Tomorrow` / `Whole Week` routing with conflict prompts.
