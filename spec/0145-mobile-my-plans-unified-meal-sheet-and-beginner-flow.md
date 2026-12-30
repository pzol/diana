---
id: 0145-mobile-my-plans-unified-meal-sheet-and-beginner-flow
title: My Plans list, 1-tap beginner starter week, unified meal sheet, post-commit onboarding, and safe plan deletion
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, contracts, plan, meal-planning, food-log, ux]
---

# My Plans list, 1-tap beginner starter week, unified meal sheet, post-commit onboarding, and safe plan deletion

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0143-mobile-weekly-meal-planner-and-fit-to-goal.md](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md), [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md)

## Brief

### Why

- **Committed weekly plans currently have no management home or delete path.** After committing a week to the Food Log in [0143](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md), users cannot browse their active and past plans, delete a committed plan together with its uneaten Food Log entries, or reuse a previous week cleanly without carrying over one-off restaurant skips.
- **The post-commit moment feels like a dead end.** Committing 21 meals only shows a transient snackbar pointing to an unbuilt `Shopping` placeholder ("coming soon"), leaving first-time users asking *"Added meals — now what?"* with no path to the Food Log.
- **Too many overlapping concepts create friction for starting users.** Separating `Start Sheet`, `Repeat Sheet`, `Draft` vs. `Live`, `Fit to goal`, and multi-button `Library` actions forces beginners to learn six screens before getting a week into their Food Log, while tapping a meal lacks an unambiguous Save/Discard model.

### What

Simplify Plan Mode around a **2-concept mental model (`My plans` + `Week`)**: *"A plan is one week of meals. Add it to your Food Log. Change it and the log follows."* Hide the placeholder `Shopping` tab (amending [0143](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md)) until [0144](./0144-mobile-weekly-shopping-list.md) ships, and deliver the 12-frame UX blueprint signed off across visual reviews:

```text
  [ Open Plan Tab: Week | Library (hidden if 0 plans, 0 saved meals, 0 recipes) ]
      ├── Brand-new user (0 history) ──▶ Complete Starter Week (sized to kcal goal) ──▶ [ Use this plan ] (1 tap)
      ├── Has current week plan ──────▶ Opens Current Week directly (top pill: 4–10 Jan ▾ → My plans)
      └── No current week / All plans ─▶ [ My plans ] (This week → Upcoming → Recently used → Recently deleted 7d)
                                            ├─ + New plan sheet (Week + Start from: Usual / Last week / Empty)
                                            └─ Use again (next free week; copies plan as added + later all-days edits)
                                                               │
                                                               ▼
  [ Week View (Consistent header: Plan · ✓ In Food Log | 4–10 Jan ▾ | ⋯) ]
      ├─ Tap meal / empty slot ──▶ [ Unified Meal Sheet ] (Only Wed | Wed–Fri | Choose days, Portion −/+, Full-height Search, Skip, sticky Save)
      ├─ Smart goal row ─────────▶ Honest "811 kcal not planned yet" or "Adjust portions" (only if solver reaches tolerance)
      ├─ Commit (first plan) ────▶ [ Post-Commit Screen ] ("Your week is planned · First up… · Open Food Log")
      └─ ⋯ → Remove or delete… ─▶ [ Remove This Plan? ] (Remove from Food Log | Delete plan too · 7d restore | Cancel)
```

#### 1. 1-Tap Brand-New User Flow & Starter Week Content

- Expand starter content beyond breakfasts to include **starter lunches and dinners** sized to the user's calorie goal (with multiple size tiers so portions fit comfortably within `0.8×–1.25×`).
- When a user has **no plans, no saved meals, and no recipes**, hide the `Library` tab and land directly on a complete starter week (`A starter week for your 2 170 kcal goal.`, `Nothing is logged yet. Tap a meal to change it.`, `Same meals every day`), defaulting to the rest of this week (Mon–Thu, minus past mealtimes) or next week (Fri–Sun).
- Primary CTA reads **`Use this plan`** with helper text **`Adds N planned meals. You mark each one when you eat it.`** Leaving an untouched starter week saves nothing and offers it again next time; `Start empty` lives inside `⋯` with Undo.

#### 2. `My plans` List, `+ New plan` Sheet & Clean `Use again`

- Replace `StartWeekSheet` and the mandatory `RepeatMealsSheet` step with **`My plans`** (opened via the top `4–10 Jan ▾` pill or when no current-week plan exists), ordered: **This week**, **Upcoming**, **Recently used**, and a collapsed **`Recently deleted (N) ›`** row (7-day retention).
- Every plan is kept automatically (no separate "Saved Reusable Plans" type). Whole rows are tappable to open; past rows show **`Use again`**; `⋯` exposes `Rename` and `Delete`. Unnamed plans are titled from their meals with dates and `Avg X kcal` as secondary text.
- **`+ New plan` sheet:** Lets the user pick the target week (defaulting to the next free week; occupied weeks read `Already has a plan` and prompt `Open`, `Replace` [never touching eaten meals], or `Cancel`) and starting point (`My usual meals`, `What I ate last week`, `Empty week`, hiding empty sources), with a named CTA (`Create draft for 18–24 Jan`).
- **Clean `Use again` rule:** Picks the next free week and copies the plan **as you added it** (including days intentionally left empty) plus later "all days" edits. Later one-day skips are **never** copied; later one-day swaps are left out with a 1-tap pill (`Left out Thu Sushi · Include?`).
- **Leave before adding:** Leaving a new or reused plan on a free week saves it in `My plans` as `Not in Food Log yet`. Leaving a replacement preview discards the preview without touching the live plan.

#### 3. Consistent `Week` View & Honest Goal Row

- Use one consistent header across all Week states (`Plan`, quiet single-line status `✓ In Food Log` or `Not in Food Log yet`, `4–10 Jan ▾` pill, `⋯` menu: `Repeat next week`, `Rename`, `All plans`, divider, `Remove or delete…`), removing empty-week `‹ / ›` arrows.
- Keep the 7-day kcal + mini fill bar strip with a `Today` marker and consistent amber coloring on all under-goal days, plus a selected-day summary row (`Wed · 1 359 / 2 170 kcal · P 152g F 18g C 151g`).
- Run `computeFitToGoalPlan` before offering `Adjust portions`; when scaling cannot reach the goal within tolerance, show plain text **`811 kcal not planned yet`** (with one `+ Add food` button below the meals). At most one banner appears at a time (goal fix ahead of the Fri–Sun `"Next week is empty · Use this week again?"` prompt).
- Meal cards show Nutri-Score, title, 1-line truncated ingredients, P/F/C, kcal, and `✓ Eaten` on confirmed meals.

#### 4. Unified Meal Sheet (Single Sheet, Explicit Commit Model)

- Tapping any meal or empty slot opens one unified sheet (`Wed 6 Jan · 13:00`) with ≥ 44 px touch targets:
  1. **Apply changes to:** `Only Wed` (default for edits) | `Wed–Fri (3d)` | `Choose days` (expands `M T W T F S S` in place with past/eaten days locked via grey ticks and inline warning `Sat: replaces HOTEL Breakfast` only after selecting Sat; empty slots default to `All empty lunches (N)`).
  2. **Portion `−` / `+`:** Live kcal & day-total delta (`1.2× · 568 kcal (+95) · Day total 1 454`).
  3. **Swap for… (Full-Height Search):** Focusing Search opens a full-height picker above the keyboard showing ONLY matching meals, recipes, and single foods (`Usual lunches` when empty). Selecting a single food offers `Replace lunch` and `Add alongside`, returning to the meal sheet with the change pending until Save (`Swap for Wed (77 kcal)`).
  4. **`⋯` menu:** Contains `Change meal time`.
  5. **Pinned footer:** `Skip on <scope>` (separated cleanly from Save; takes effect immediately, closes sheet, discards unsaved portion edits, and shows Undo; label follows scope e.g. `Skip on 3 days`) and sticky **`Save`** (disabled until dirty; named e.g. `Save for Wed (568 kcal)`). `×`, swipe-down, and Android Back discard, prompting `"Discard changes?"` only when dirty.

#### 5. Post-Commit Screen, Safe Delete (`Recently deleted`), Food Log & Library Polish

- **Post-Commit Screen (first plan only):** Shows `Your week is planned`, `N meals are in your Food Log, ready to mark as eaten`, `First up` card (`Tap Mark eaten when you've had it. Changes to your plan show up there too.`), **`Open Food Log`** (opens the day of that first uneaten meal), `Back to plan`, and `Undo`. Subsequent commits return straight to `Week` with a snackbar (`✓ N meals added · View · Undo`).
- **Safe Delete + `Recently deleted` (7 days):** If no uneaten meals exist in Food Log, delete immediately with Undo. Otherwise open **`Remove this plan?`** (`14 meals you haven't marked as eaten will leave your Food Log. 7 eaten meals stay.`) with full-size buttons: **`Remove from Food Log`** (`Keeps the plan to use later`), red-text **`Delete plan too`** (`You can restore it for 7 days`), and **`Cancel`** at the bottom. Deleting also removes missed past `planned` entries while keeping eaten items of partly-eaten meals. Deleted and replaced plans move to **`Recently deleted`** (7-day TTL) with safe **`Restore`** (restores plan as `Not in Food Log yet`, never duplicating eaten meals or overwriting a newer plan without asking).
- **Food Log & Library:** Plan entries display one `🗓 From plan` tag on line 2, 44 px `Mark eaten` / `✓ Eaten` controls on today's meals (none on future days), and clear ingredient-removal feedback (`Blueberries removed for Thu · Undo`). Library replaces multi-button scheduling with **`+ Add`** → full-height day picker reaching any upcoming day (`Lunch: PHO w. Chicken · Updates Food Log`, `Draft plan · Adds to your draft`, `No plan · Adds to Sat's Food Log` without creating a surprise plan) + full-size occupied-slot sheet (`Replace lunch` / `Add alongside` / `Cancel`).

### What it costs

- **Local-first storage:** Adds a `deletedPlans` (7-day TTL) record and `committedSnapshot` / `title` metadata to `WeekPlan` in `@diana/contracts` and `weekPlanStore` (`AsyncStorage`), plus a lightweight `hasSeenPostCommitOnboarding` flag. No backend changes required.
- **Amends Spec 0143:** Temporarily hides the placeholder `Shopping` tab until [0144](./0144-mobile-weekly-shopping-list.md) ships, and replaces `StartWeekSheet` / `RepeatMealsSheet` with `MyPlansSheet`, `NewPlanSheet`, and `UnifiedMealSheet`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
