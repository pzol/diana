---
id: 0126-mobile-weekly-review-reentry-and-active-focus
title: Weekly Review Re-Entry & Active Weekly Focus Card on Dashboard
status: release
build: 59
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, contracts, dashboard, weekly-review, focus, ux, sync]
---

# Weekly Review Re-Entry & Active Weekly Focus Card on Dashboard

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0110-mobile-weekly-review-and-day-budgets.md](./0110-mobile-weekly-review-and-day-budgets.md), [0123-mobile-weekly-review-rewards-and-leaderboard.md](./0123-mobile-weekly-review-rewards-and-leaderboard.md)

## Brief

### Why

- **Dismissing or completing the Weekly Review banner leaves no discoverable way to reopen it.** Once the user taps `×` or claims their weekly stamps, `WeeklyReviewCard` disappears completely from the Dashboard, leaving only an unlabeled `history` icon tucked into the top-right header bar.
- **Goals ("Next Week's Focus") locked inside Weekly Review vanish until the week is already over.** Locking a focus saves it under the current Mon–Sun `weekKey`, but nothing on the Dashboard or Food Log ever displays that active focus or tracks live progress toward it during the week.
- **Weekly Review claims and locked focuses are local-only.** Because `weeklyReviewClaims`, `weeklyReviewFocuses`, and `lastDismissedReviewWeekKey` are not included in synced `preferences`, locked weekly focuses and claimed stamps disappear on another device or fresh install.

### What

- **1. Always-Accessible Weekly Review & Active Focus Card on Dashboard:**
  - Replaces the all-or-nothing `showWeeklyReviewBanner` disappearance with a three-state card slot on `DashboardScreen`:
    1. **Recap Ready (unclaimed & not dismissed, ≥3 logged days):** Keeps the full `WeeklyReviewCard` banner (*"WEEKLY RECAP READY · Open Recap"* with dismiss `×`).
    2. **Active Focus This Week (a focus is locked for the current Mon–Sun week):** Renders a compact **"THIS WEEK'S FOCUS"** card showing:
       - Focus title (e.g., *"Hit ≥90% protein on 5+ days"*, *"Average 5,000+ steps/day"*, *"Log all 7 days"*, *"Keep fat ≤105% on 5+ days"*).
       - Live progress bar + status counter for the current week through today (e.g., `3 / 5 days`, `5,240 / 5,000 steps/d`, or `✓ Achieved` badge once reached).
       - An explicit **"Weekly Review"** action button that reopens `WeeklyReviewSheet` (to revisit last week's recap, browse older weeks, or update this week's focus).
    3. **Compact Re-Entry Row (dismissed or claimed, with no active focus for this week):** Collapses cleanly into a single-line **"Weekly Review"** card showing the last completed week's range (and claimed stamp count if claimed) with a labeled **"Open"** button, so dismissing the full banner never strands the user.
  - Keeps the Dashboard header `history` icon as a quick shortcut.

```text
State B — Active focus locked for this week:
┌─────────────────────────────────────────────┐
│ THIS WEEK'S FOCUS · 28 DEC – 3 JAN   [3/5]  │
│ Hit ≥90% protein on 5+ days                 │
│ ████████████░░░░░░░░  3 of 5 days · 4d left │
│                          [ Weekly Review ]  │
└─────────────────────────────────────────────┘

State C — Dismissed / claimed, no active focus:
┌─────────────────────────────────────────────┐
│ Weekly Review · 21 – 27 Dec · 3 stamps [Open]│
└─────────────────────────────────────────────┘
```

- **2. Live Current-Week Focus Progress Helper (`@diana/contracts`):**
  - Adds a pure deterministic `computeCurrentWeekFocusProgress` function in `packages/contracts/src/weeklyReview.ts` that evaluates an active `WeeklyReviewFocusRecord` across `[currentWeekMonday .. todayKey]`:
    - `protein-days`: complete days where `protein >= 0.90 * dayTarget.protein` (e.g., `2 / 5 days`).
    - `steps-avg`: average steps across days with `steps > 0` in the current week (e.g., `4,820 / 5,000 steps/d`; `achieved` once average meets target and ≥4 days recorded, or target met on ≥1 day shown as on-pace progress).
    - `log-all-days`: complete logged + fasting days in the current week (e.g., `3 / 7 days`).
    - `fat-cap-days`: complete logged days where `fat <= 1.05 * dayTarget.fat` (e.g., `2 / 5 days`).
  - Returns `actualValue`, `targetValue`, `progressPct` (`0–100`), `achieved`, `daysElapsed`, `daysRemaining`, and a short `progressLabel`.

- **3. Sync Weekly Review Claims, Focuses, and Dismissal Across Devices (`apps/mobile`):**
  - Includes `weeklyReviewClaims`, `weeklyReviewFocuses`, and `lastDismissedReviewWeekKey` as optional fields in the synced `preferences` payload (`syncDiff.ts` / `syncPull.ts`) so locked focuses and claimed weeks survive across devices and reinstalls without breaking older clients.

### What it costs

- No material cost. Reuses existing `FoodLogState` fields, `preferences` sync entity (additive JSON fields, no API migration), and existing Dashboard UI primitives.

## Requirements

1. **Live Current-Week Focus Progress (`@diana/contracts`):**
   - `computeCurrentWeekFocusProgress` evaluates a `WeeklyReviewFocusRecord` across `[focus.weekKey .. min(todayKey, weekEndDate)]` (Monday through Sunday) using the same per-day completeness and macro/step definitions as `buildWeeklyReviewSummary`:
     - `protein-days`: counts complete logged days where `protein >= 0.90 * dayTarget.protein`.
     - `steps-avg`: averages recorded `steps > 0` days in the window; `achieved` requires `stepsDays >= 4 && avgSteps >= targetValue`.
     - `log-all-days`: counts complete logged + fasting days in the window.
     - `fat-cap-days`: counts complete logged days where `fat <= 1.05 * dayTarget.fat`.
   - Returns `weekStartDate`, `weekEndDate`, `actualValue`, `targetValue`, `progressPct` (`0–100`), `achieved`, `daysElapsed` (`0–7`), `daysRemaining` (`0–7`), `badgeLabel` (e.g. `"3 / 5 days"`, `"4,820 / 5,000"`, `"✓ Achieved"`, or `"✓ On track"` mid-week for `fat-cap-days` / `steps-avg`), and `detailLabel` (e.g. `"3 of 5 days · 4 days left"`).
   - Pure and deterministic; shares per-day hit logic and `gradeFocus` with `buildWeeklyReviewSummary`, handling 0 logged days, zero fat targets, future/past `todayKey`, shifted day budgets, and partial/fasting day flags without NaN or out-of-range percentages.
2. **Cross-Device Sync for Weekly Review State (`apps/mobile`):**
   - `extractPreferences` in `syncDiff.ts` includes `weeklyReviewClaims`, `weeklyReviewFocuses`, and `lastDismissedReviewWeekKey` when present so changes emit a `preferences` upsert.
   - `PreferencesPayloadSchema` and `applyServerSyncRecords` in `syncPull.ts` defensively validate (`record.weekKey === key`) and monotonically merge `weeklyReviewClaims` (later `claimedAt`), `weeklyReviewFocuses` (later `lockedAt`), and `lastDismissedReviewWeekKey` (later `DateKey`) so pulling never wipes local history or resurrects a dismissed banner. Note: because the server stores the `preferences` singleton as last-write-wins, a pre-0126 client writing preferences can still omit these fields on the server copy until a 0126 client writes again.
3. **Three-State Weekly Review & Active Focus Slot on Dashboard (`apps/mobile`):**
   - **State A (Recap Ready):** When `latestWeeklyReview.loggedDays >= 3` and the week is neither dismissed nor claimed, render `WeeklyReviewCard` as today.
   - **State B (Active Focus):** Otherwise, when `state.weeklyReviewFocuses?.[currentWeekKey]` exists (where `currentWeekKey` is the Monday of `todayKey`'s week), render `WeeklyFocusCard` displaying the focus title, live progress bar, progress badge (`badgeLabel` / `✓ Achieved`), `detailLabel`, and a labeled `"Weekly Review"` button that opens `WeeklyReviewSheet`.
   - **State C (Compact Re-Entry):** Otherwise (dismissed or claimed with no active focus for this week, or fewer than 3 logged days), render `WeeklyReviewReentryCard` displaying `"Weekly Review"`, the last completed week's date range (plus claimed stamp count if claimed), and a labeled `"Open"` button that opens `WeeklyReviewSheet`.
   - The Dashboard header `history` icon remains wired to `setWeeklyReviewOpen(true)`.

## Implementation plan

- [x] **Slice 1 — Contracts: Live Current-Week Focus Progress Helper**
  - Files: `packages/contracts/src/weeklyReview.ts`, `packages/contracts/src/weeklyReview.test.ts`, `packages/contracts/src/index.ts`
  - Interfaces: `CurrentWeekFocusProgress`, `CurrentWeekFocusProgressInput`, `computeCurrentWeekFocusProgress`
- [x] **Slice 2 — Mobile Sync: Sync Weekly Review Claims, Focuses, and Dismissal**
  - Files: `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
  - Interfaces: `SyncPreferencesPayload` (`weeklyReviewClaims`, `weeklyReviewFocuses`, `lastDismissedReviewWeekKey`), `PreferencesPayloadSchema`, `applyServerSyncRecords`
- [x] **Slice 3 — Mobile UI: Active Weekly Focus Card & Compact Weekly Review Re-Entry on Dashboard**
  - Files: `apps/mobile/src/features/dashboard/WeeklyReviewCard.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - Interfaces: `WeeklyFocusCard`, `WeeklyReviewReentryCard`, three-state Dashboard slot in `DashboardScreen`

## Shipped

- Added `computeCurrentWeekFocusProgress` (`CurrentWeekFocusProgress`, `CurrentWeekFocusProgressInput`) in `packages/contracts/src/weeklyReview.ts`, sharing per-day protein/fat hit helpers (`isProteinHit`, `isFatCapHit`) and `gradeFocus` with `buildWeeklyReviewSummary`, with mid-week `"✓ On track"` badges for non-monotonic focuses (`fat-cap-days`, `steps-avg`) and end-of-week parity tests across all four focus kinds.
- Extended synced `preferences` (`apps/mobile/src/lib/sync/syncDiff.ts` and `syncPull.ts`) with `weeklyReviewClaims`, `weeklyReviewFocuses`, and `lastDismissedReviewWeekKey` using monotonic merge (later `claimedAt`, later `lockedAt`, later dismissal `DateKey`) and `record.weekKey === key` validation, and deduplicated `filterValidDateKeyRecord` with `apps/mobile/src/store/foodLogStore.ts`.
- Added `WeeklyFocusCard` (active focus title, live progress bar, status badge, remaining-days caption, and **Weekly Review** button) and `WeeklyReviewReentryCard` (compact **Weekly Review · Open** row) in `apps/mobile/src/features/dashboard/WeeklyReviewCard.tsx`, and wired the three-state Dashboard slot in `apps/mobile/src/features/dashboard/DashboardScreen.tsx`.
