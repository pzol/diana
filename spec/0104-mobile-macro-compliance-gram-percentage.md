---
id: 0104-mobile-macro-compliance-gram-percentage
title: Calculate Macro Compliance percentages in grams across the window
status: release
build: 41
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

- **Per-macro gram compliance percentage (`7d`, `30d`, `90d`):**
  - Each macro row (`Protein`, `Fat`, `Carbs`) in `WeeklyMacrosChart` displays `${metric.avgPctOfTarget}%` in its right-hand pill (which equals `round(sumActualGrams / (target * loggedDays) * 100)` across compliance-counted logged days in the active window, excluding today and `partial`/`fasting` days).
  - When `loggedDays === 0` or `target <= 0`, the row pill displays `—` with neutral tone.
  - Row pill tone is evaluated against `MACRO_COMPLIANCE_BOUNDS` (`P ≥ 90%`, `F 75–115%`, `C 85–115%`):
    - `success` (green) when `pct` is within `[minPct, maxPct]` (or `≥ minPct` for protein).
    - `warning` (amber) when `pct` is outside the target band by `≤ 15` percentage points.
    - `danger` (red) when `pct` is outside the target band by `> 15` percentage points.
- **Overall P / F / C gram compliance percentage:**
  - The top pill (`XX% on target`) computes the unweighted average of per-macro gram adherence scores across active macros (`target > 0`) when `loggedDays > 0`:
    - Protein: `clamp(pct / 100, 0, 1)` (exceeding target is 100% adherent).
    - Fat and Carbs: `clamp(1 - |pct / 100 - 1|, 0, 1)` (under- and over-shooting both reduce adherence symmetrically).
    - Rounded to the nearest integer (`0–100%`), colored with `complianceTone` (`≥75%` success, `≥50%` warning, `<50%` danger; `neutral` when `loggedDays === 0` or no active macro targets).
  - When `loggedDays === 0`, the top pill still displays `No logged days`. When `loggedDays > 0` and all P/F/C targets are `<= 0`, display `—` with neutral tone.
- **No dead helpers or regressions:**
  - Replace the day-hit `computePfcOverallCompliancePct` helper in `weeklyMacrosMath.ts` with the gram-based helpers so no unused exports remain.
  - Keep `computeMacroCompliance` in `@diana/contracts` backward-compatible.
  - Keep per-day bar status, miss dots, target bands, and inspector `✓` checkmarks unchanged.

## Implementation plan

- [x] **Slice 1: Pure gram-compliance math helpers and unit tests**
  - **Files:** `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts`, `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts`
  - **Interfaces:** Add `macroGramComplianceTone(kind, pctOfTarget, loggedDays, target)` and `computeMacroGramAdherence(kind, pctOfTarget)` + `computePfcOverallGramCompliancePct(compliance, loggedDays)` (replacing `computePfcOverallCompliancePct`), using `MACRO_COMPLIANCE_BOUNDS` from `@diana/contracts`; add unit tests covering exact band edges, 15pp warning/danger boundaries, overshoots, zero targets, zero logged days, and the 7-day screenshot worked example (`144/187g` = 77%, `63/60g` = 105%, `188/221g` = 85% -> 86%).
- [x] **Slice 2: Wire gram-based compliance percentages and tones into `WeeklyMacrosChart`**
  - **Files:** `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`
  - **Interfaces:** Replace day-hit overall calculation with `computePfcOverallGramCompliancePct`, replace row pill `X/Yd · Z%` text with `${row.metric.avgPctOfTarget}%` (or `—` when `loggedDays === 0 || row.target <= 0`), and color row pills via `macroGramComplianceTone`.

## Shipped

- Added `macroGramComplianceTone`, `computeMacroGramAdherence`, and `computePfcOverallGramCompliancePct` in `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts` (reusing `MACRO_COMPLIANCE_BOUNDS` from `@diana/contracts`) and removed the superseded day-hit `computePfcOverallCompliancePct` helper.
- Updated `WeeklyMacrosChart` (`apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`) to display cumulative gram percentages (`${avgPctOfTarget}%`) colored against each macro's target band on the Protein, Fat, and Carbs rows (`7d`, `30d`, `90d`), and to compute the overall `% on target` badge from cumulative P/F/C gram adherence rather than daily hit counts.
- Added unit tests in `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts` covering target-band edges, 15pp warning/danger thresholds, overshoots, zero targets/logged days, and the 7-day cumulative gram worked example.
