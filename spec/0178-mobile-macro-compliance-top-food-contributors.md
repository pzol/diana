---
id: 0178-mobile-macro-compliance-top-food-contributors
title: Macro Compliance — Tap-to-Inspect Top Contributing Foods
status: release
build: 77
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [mobile, dashboard, macro-compliance, analytics, ux]
---

# Macro Compliance — Tap-to-Inspect Top Contributing Foods

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0103-mobile-macro-compliance-exclude-today.md](./0103-mobile-macro-compliance-exclude-today.md), [0104-mobile-macro-compliance-gram-percentage.md](./0104-mobile-macro-compliance-gram-percentage.md)

## Brief

### Why

- **Macro Compliance charts show *whether* you hit a macro target, not *which foods* drove that outcome.** When Carbs are at `88%`, Fiber is at `22%`, or Fat spikes on a given day, the user has to leave the Dashboard and scroll through days of the Food Log to figure out which foods carried (or blew) that macro.
- **Repeated staples dominate 7d, 30d, and 90d compliance, but their cumulative impact is invisible.** A single daily log hides how much a recurring food (e.g. oatmeal, chicken breast, olive oil, or a nightly snack) accounts for across a whole compliance window.
- **Tapping a macro row header on the Macro Compliance card currently does nothing.** Users naturally tap a macro row (Protein, Fat, Carbs, Fiber) expecting a drill-down into what contributed to that number.

### What

Make each macro row header in the Dashboard **Macro Compliance** card (`WeeklyMacrosChart`) tappable to open a bottom sheet (**Macro Contributors Sheet**) showing the foods that contributed most to that macro's compliance — both across the active compliance window (`7d` / `30d` / `90d`) and for the currently selected bar (day or 7-day bucket).

```text
Dashboard › Macro Compliance (Rows mode)
┌──────────────────────────────────────────────────────────┐
│ ● Carbs   [Avg 206 / 234g]  [42% E%]           [88%] ›   │ ← tap row header
│   [ daily bar chart — tapping a bar still selects day ]  │
├──────────────────────────────────────────────────────────┤
│ ● Fiber   [Avg 7 / 30g]     [EU ≥25g]          [22%] ›   │ ← tap row header
│   [ daily bar chart — tapping a bar still selects day ]  │
└──────────────────────────────────────────────────────────┘
                           │
                           ▼  opens Macro Contributors Sheet
┌──────────────────────────────────────────────────────────┐
│ Carbs Contributors                                   [✕] │
│ Last 30d · 27 logged days                                │
│                                                          │
│ [ Protein ]  [ Fat ]  [● Carbs ]  [ Fiber ]              │ ← quick macro switch
│ [● Last 30d ]  [ Thu, 31 Dec ]                           │ ← window vs selected bar
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ ● Carbs   Avg 206 / 234g                    [ 88% ] │ │
│ │ Top 5 foods drive 54% of Carbs (3,012 / 5,562g)     │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ 1. Rolled Oats                               486g · 18g/d│
│    ████████████░░░░░░░░░░░░░  19% of Carbs · 16% target  │
│    14× across 12 days · avg 34.7g / log                  │
│                                                          │
│ 2. Jasmine Rice                              412g · 15g/d│
│    ██████████░░░░░░░░░░░░░░░  16% of Carbs · 14% target  │
│    9× across 8 days · avg 45.8g / log                    │
│                                                          │
│ 3. Banana                                    298g · 11g/d│
│    ███████░░░░░░░░░░░░░░░░░░  11% of Carbs · 10% target  │
│    11× across 10 days · avg 27.1g / log                  │
│                                                          │
│             [ Show all 28 foods ▾ ]                      │
└──────────────────────────────────────────────────────────┘
```

1. **Tappable entry points without breaking existing chart gestures:**
   - **Rows mode:** Tapping any macro row header (`Protein`, `Fat`, `Carbs`, or `Fiber`, indicated by a subtle trailing chevron `›`) opens the **Macro Contributors Sheet** focused on that macro in the active window (`7d`, `30d`, or `90d`). Tapping bars in the SVG chart continues to select the day/week slot in the top summary card unchanged.
   - **Stacked `%` mode:** Tapping the `Caloric Split (%)` header (with a subtle chevron `›`) opens the same sheet (defaulting to `Protein`), where the user can switch between `Protein`, `Fat`, `Carbs`, and `Fiber` via top pills.
2. **Scope toggle inside the sheet (Window vs. Selected Bar):**
   - **Window scope (default):** Aggregates every eaten (`status !== "planned"`) `FoodEntry` on the exact **compliance-counted logged days** of the active window (`7d`, `30d`, or `90d` completed days ending yesterday, excluding today and any `partial` / `fasting` flagged days — matching `computeMacroCompliance` 1:1).
   - **Selected bar scope:** When a bar is selected on the chart (e.g. `Thu, 31 Dec` in `7d`/`30d` mode, or `25–31 Dec` in `90d` mode), a secondary pill lets the user toggle to that specific day (including today if today's bar is selected) or 7-day bucket to see the exact foods behind a spike or dip, plus an `"Open <date> in Food Log"` action button when `onSelectDate` is available.
3. **Food grouping, ranking, and contribution math:**
   - Entries are grouped by normalized identity (`normalizePolish(name)` + optional `normalizePolish(brand)`, falling back to `foodId` if empty) so the same food logged via catalog, recents, or AI photo rolls up cleanly while distinct branded products remain separate.
   - Only foods contributing `> 0g` to the active macro are included, ranked descending by total grams of that macro (tie-breakers: higher total kcal, higher log count, alphabetical name).
   - For each ranked food, compute:
     - `totalGrams`: sum of that macro across included entries.
     - `avgPerLoggedDay`: `totalGrams / loggedDays` (window / multi-day bucket scopes).
     - `shareOfIntakePct`: `Math.round((totalGrams / totalMacroGrams) * 100)` — share of the user's actual intake of that macro.
     - `shareOfTargetPct`: `Math.round((totalGrams / totalTargetGrams) * 100)` — how much of the cumulative compliance target this single food covered (`totalTargetGrams` sums per-day targets via `getTargetsForDate` / `resolveFiberTarget`, matching `computeMacroCompliance`).
     - `logCount`, `daysLogged`, and `avgPerLogGrams` (`totalGrams / logCount`) in multi-day scopes; serving grams (`totalFoodGrams`) and logged hour in single-day scope.
   - Display a proportional progress bar (colored with the macro's accent token) scaled relative to the top contributor (`totalGrams / topFood.totalGrams`) or intake share so relative dominance reads at a glance, showing top 10 foods by default with a `"Show all N foods"` toggle.
4. **Empty & edge states:**
   - When there are no logged days in the window or no foods with `> 0g` of the selected macro (e.g. a day with `0g` Fiber), render a clear empty state instead of an empty list.
   - Zero-target days or zero-intake scopes never divide by zero (`0%` or `—`).

#### Worked Example

- Active window is `30d` ending `2026-12-31` (`27` compliance-counted logged days; today `2027-01-01` and 3 unlogged/partial days excluded).
- Carbs target is `234g/day` → cumulative window target = `27 × 234 = 6,318g`.
- User logged `5,562g` total Carbs across those 27 days (`avg = 206g/d`, `88%` of target).
- *Rolled Oats* was logged `14` times across `12` of those 27 days for `486g` Carbs total:
  - `avgPerLoggedDay = 486 / 27 = 18.0g/d`
  - `shareOfIntakePct = round(486 / 5,562 × 100) = 9%`
  - `shareOfTargetPct = round(486 / 6,318 × 100) = 8%`
  - `avgPerLogGrams = 486 / 14 = 34.7g / log`
- User switches scope pill to `Thu, 31 Dec` (a single logged day with `248g` Carbs vs `234g` target) → list immediately shows that day's eaten foods ranked by Carbs grams, with `shareOfIntakePct`, `shareOfTargetPct`, total portion grams, and a button to open `Thu, 31 Dec` in the Food Log.

### What it costs

No material cost. Pure client-side mobile feature (`apps/mobile`) reusing already-loaded `FoodEntry[]`, `DailyTargets`, and `dayFlags` in `WeeklyMacrosChart`; zero API, contract, database, or native dependency changes.

## Requirements

1. **Pure contributor aggregation & ranking (`macroContributors.ts`):**
   - Filters to eaten entries (`entry.status !== "planned"`) whose `date` falls within the requested scope:
     - **Window scope (`7d` / `30d` / `90d`):** Uses the exact compliance-counted logged dates from `computeMacroCompliance` (ending yesterday, excluding today and `partial`/`fasting` flagged days).
     - **Selected day scope (`7d` / `30d`):** Uses the selected date (including today if today's bar is selected), summing that day's eaten entries and that day's target (`getTargetsForDate` / `resolveFiberTarget`).
     - **Selected week bucket scope (`90d`):** Uses the logged compliance-counted dates inside the selected 7-day bucket (`startDateKey..endDateKey`), summing those logged days' eaten entries and targets.
   - Groups entries by normalized identity (`normalizePolish(name)` + optional `normalizePolish(brand)`, falling back to `foodId` if name normalizes empty), preserving display `name` and `brand`.
   - Excludes foods with `<= 0` grams of the selected macro (`protein`, `fat`, `carbs`, or `fiber`).
   - Ranks descending by `totalGrams` (tie-breakers: higher `totalKcal`, higher `logCount`, alphabetical `name`).
   - Computes per-food metrics: `totalGrams`, `avgPerLoggedDay`, `avgPerLogGrams`, `shareOfIntakePct`, `shareOfTargetPct`, `logCount`, `daysLogged`, `totalFoodGrams`, and `earliestHour` (for single-day display).
   - Computes summary totals: `loggedDays`, `totalMacroGrams`, `avgMacroGrams`, `avgTargetGrams`, `totalTargetGrams`, `pctOfTarget`, `topNCount`, `topNGrams`, `topNSharePct`, and `totalFoodCount` — never dividing by zero when intake or target is `0`.
2. **Tappable Macro Compliance headers (`WeeklyMacrosChart.tsx`):**
   - In **Rows** mode, each macro row header (`Protein`, `Fat`, `Carbs`, `Fiber`) is wrapped in a `Tappable` with a subtle trailing chevron (`Icon name="chevronRight"`) and descriptive accessibility label (including average, target, compliance % or `"no data"`, and EFSA status); tapping opens `MacroContributorsSheet` for that macro in the active window.
   - Tapping bars in the SVG chart continues to select the day/week slot without opening the sheet.
   - In **Stacked `%`** mode, the `Caloric Split (%)` header is wrapped in a `Tappable` with a subtle trailing chevron; tapping opens `MacroContributorsSheet` (defaulting to `protein`).
3. **`MacroContributorsSheet` UI (`MacroContributorsSheet.tsx`):**
   - Uses `@/ui` primitives (`Sheet`, `Tappable`, `Text`, `Icon`, `Button`, `themedStyles`, `useColors`, `radius`, `space`).
   - Resets active macro to the tapped macro, scope to `"window"`, and expanded state to `false` whenever opened.
   - Includes a 4-pill macro switcher (`Protein`, `Fat`, `Carbs`, `Fiber`), a 2-segment scope toggle (`Last Nd` vs. selected slot title when a slot is available), a hero summary card showing intake vs. target, compliance % pill, and top-N share sentence, and the ranked list of food contributor cards with proportional bars, `% intake`, `% target`, and frequency/serving metadata.
   - Shows top 10 foods by default with a `"Show all N foods"` / `"Show top 10 foods"` toggle when `items.length > 10`.
   - When in selected-day or selected-bucket scope and `onSelectDate` is provided, shows an `"Open <date> in Food Log"` button that closes the sheet and navigates to `openDateKey`.
   - Renders a clear empty state when there are no logged days or no foods with `> 0g` of the selected macro in the active scope.

## Implementation plan

- [x] **Slice 1 — Pure macro contributor aggregation & ranking helpers + unit tests**
  - Files: `apps/mobile/src/features/dashboard/macroContributors.ts`, `apps/mobile/src/features/dashboard/macroContributors.test.ts`
  - Interfaces: `MacroContributorScope`, `MacroContributorItem`, `MacroContributorSummary`, `buildContributorFoodKey`, `extractMacroGrams`, `computeMacroContributors`.
- [x] **Slice 2 — `MacroContributorsSheet` UI & `WeeklyMacrosChart` tap wiring**
  - Files: `apps/mobile/src/features/dashboard/MacroContributorsSheet.tsx`, `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`
  - Interfaces: `MacroContributorsSheet`, tappable macro row headers in Rows mode and `Caloric Split (%)` header in Stacked `%` mode, wired to `MacroContributorsSheet` state and `onSelectDate`.

## Shipped

- Added pure macro contributor aggregation and ranking helpers (`computeMacroContributors`, `buildContributorFoodKey`, `extractMacroGrams`) in `apps/mobile/src/features/dashboard/macroContributors.ts` with 1:1 daily subtotal parity against `computeMacroCompliance`, normalized Polish `(name, brand)` grouping, quick-add placeholder portion omission, 0 kcal single-day support, and unit + 200-run `fast-check` property tests in `apps/mobile/src/features/dashboard/macroContributors.test.ts`.
- Extracted shared macro label/color/tone helpers into `apps/mobile/src/features/dashboard/macroChartTheme.ts`.
- Built `MacroContributorsSheet` (`apps/mobile/src/features/dashboard/MacroContributorsSheet.tsx`) with a 4-pill macro switcher (`Protein`, `Fat`, `Carbs`, `Fiber`), compliance window vs. selected-bar scope toggle, hero summary card, ranked contributor list with proportional bars and 1-decimal per-day/per-log averages, `"Show all N foods"` toggle, empty states, and `"Open <date> in Food Log"` shortcut.
- Made each macro row header (Rows mode) and the `Caloric Split (%)` header (Stacked `%` mode) in `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx` tappable with a trailing chevron, expanded hit target, and full screen-reader announcements while preserving bar-selection gestures.
