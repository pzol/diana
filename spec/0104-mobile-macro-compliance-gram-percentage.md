---
id: 0104-mobile-macro-compliance-gram-percentage
title: Calculate Macro Compliance percentages in grams across the window
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, dashboard, analytics, macro-compliance]
---

# Calculate Macro Compliance percentages in grams across the window

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Day-hit counting misrepresents weekly macro intake.** Missing a daily protein or fat band by a few grams on most days produces alarming scores like `1/7d · 14%` (Protein) or `3/7d · 43%` (Fat) and `38% on target` overall, even when total grams eaten across the 7-day window are close to or right on target (`Avg 144 / 187g` = 77%, `Avg 63 / 60g` = 105%, `Avg 188 / 221g` = 85%).
- **Nutrition outcomes depend on cumulative intake across days, not binary daily pass/fail.** Slightly higher fat one day and lower fat the next balances out over a 7-day, 30-day, or 90-day window, and the compliance percentages should reflect cumulative grams eaten against cumulative target grams.

### What

- **Per-macro gram compliance percentage (`7d`, `30d`, `90d`):**
  - Replace the day-hit fraction badge (`1/7d · 14%`) on each macro row (`Protein`, `Fat`, `Carbs`) in the Dashboard's Macro Compliance card (`WeeklyMacrosChart`) with the cumulative gram percentage across all compliance-counted logged days in the window (excluding today and `partial`/`fasting` days):
    $$\text{gramPct} = \text{round}\left(\frac{\sum \text{actual grams}}{\text{target} \times \text{loggedDays}} \times 100\right)$$
  - Display `${gramPct}%` in the right-hand row pill (or `—` when `loggedDays === 0` or `target <= 0`), alongside the existing `Avg X / Yg` pill on the left.
  - Color each row pill against its macro target band (`P ≥ 90%`, `F 75–115%`, `C 85–115%`):
    - **Success (green):** inside the target band.
    - **Warning (amber):** outside the target band by `≤ 15` percentage points (e.g. Protein `75–89%`, Fat `60–74%` or `116–130%`, Carbs `70–84%` or `116–130%`).
    - **Danger (red):** outside the target band by `> 15` percentage points.
- **Overall P / F / C compliance percentage (`XX% on target` top pill):**
  - Compute the top pill from cumulative grams across the window rather than counting day-hits, while preventing a large overshoot in one macro (e.g. 200% fat) from masking undereating in another:
    - Let `ratio = actualGrams / targetGrams` for each macro with `target > 0`.
    - **Protein** (floor-only; exceeding target is compliant): `adherence = clamp(ratio, 0, 1)`.
    - **Fat & Carbs** (two-sided; both under- and over-shooting miss target): `adherence = clamp(1 - |ratio - 1|, 0, 1)`.
    - **Overall:** unweighted mean of the active P/F/C adherence scores, rounded to an integer (`0–100%`), using existing `complianceTone` thresholds (`≥75%` success, `≥50%` warning, `<50%` danger).
- **Worked example (7/7 logged days):**
  - Protein `Avg 144 / 187g` (`1008g / 1309g`) → row pill **`77%`** (amber, 13pp below 90%), adherence `77%`.
  - Fat `Avg 63 / 60g` (`441g / 420g`) → row pill **`105%`** (green, inside 75–115%), adherence `95%`.
  - Carbs `Avg 188 / 221g` (`1316g / 1547g`) → row pill **`85%`** (green, inside 85–115%), adherence `85%`.
  - Overall top pill → **`86% on target`** (green; up from `38% on target`).
- **Keep per-day visual feedback unchanged:** Individual daily bars, miss dots, target band overlays, and `✓` checkmarks in the day inspector continue to reflect per-day target-band hits so users can still spot which specific days pulled the cumulative average up or down.

### What it costs

- Minimal complexity: pure math updates in `weeklyMacrosMath.ts` and `WeeklyMacrosChart.tsx` (using `avgPctOfTarget` / cumulative gram totals already computed by `computeMacroCompliance` in `@diana/contracts`), plus unit tests.
- Keeps `computeMacroCompliance` backward-compatible for existing callers (including the MCP server).
- No schema, sync, API, or native-module changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
