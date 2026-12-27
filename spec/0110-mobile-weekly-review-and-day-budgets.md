---
id: 0110-mobile-weekly-review-and-day-budgets
title: Weekly Review summary and Day-of-Week Calorie Shifting
status: release
build: 50
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, dashboard, goals, calendar, widgets, engagement, sync]
---

# Weekly Review summary and Day-of-Week Calorie Shifting

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0108-mobile-weekly-checkin-adaptive-targets.md](./0108-mobile-weekly-checkin-adaptive-targets.md)

## Brief

### Why

- **A flat daily calorie target collides with real-world weekends and training schedules.** Many users eat slightly less Mon–Thu and more Fri–Sun (or more on heavy training days); seeing "OVER TARGET" every Saturday causes unnecessary guilt and weekend abandonment even when their 7-day calorie average is right on plan.
- **Raw charts do not give users a clear emotional payoff at the end of a week.** Users can inspect individual graphs for calories, macros, weight, and steps, but nothing synthesizes the past week into a quick, rewarding narrative showing what went well and which foods drove their results.
- **Inconsistent targets across surfaces break trust.** If a user shifts calories to the weekend, the Food Log bar, **What Should I Eat?**, Macro Compliance, Live Activity, and Home Widgets must all agree on that day's budget.

### What

- **Part 1 — Day-of-Week Calorie Shifting (Weekly Budget Schedule):**
  - Extends `GoalPlan` / `DailyTargets` with an optional `dayBudgetSchedule` (synced via `goal_plan` / `daily_targets`):
    - **Presets:**
      - `even` (default): identical target every day (`7 × baseKcal`).
      - `higher-weekends`: **Fri–Sun `+12%`**, **Mon–Thu `−9%`**, adjusted by whole-calorie rounding so the 7-day sum **always equals `7 × baseKcal`**.
      - `custom`: user picks high / normal / low (or exact kcal offsets) per weekday (`Mon`–`Sun`) while a live **Weekly Budget Lock** automatically balances the remaining days so the 7-day total stays invariant.
  - **Protein-anchored macro scaling:**
    - Daily **protein (g)** stays anchored at `baseTargets.protein` across all 7 days for satiety and muscle retention.
    - The daily calorie delta (`dayKcal - baseKcal`) is distributed across **carbs and fat** in proportion to their base calorie share (clamped so neither drops below a safe floor).
  - **Worked example (`baseTargets`: `2 100 kcal`, `160 g P`, `70 g F`, `208 g C`):**
    - Weekly total = `14 700 kcal`.
    - `higher-weekends` preset:
      - **Mon–Thu (4 days):** `1 911 kcal` (`160 g P`, `61 g F`, `181 g C`).
      - **Fri–Sun (3 days):** `2 352 kcal` (`160 g P`, `82 g F`, `244 g C`).
      - Sum: `4 × 1 911 + 3 × 2 352 = 7 644 + 7 056 = 14 700 kcal` (exact).
  - **Unified day-target selector (`getTargetsForDate(dateKey, baseTargets, schedule)`):**
    - Used consistently by **Food Log** header, **What Should I Eat?**, **Macro Compliance** (daily target bands), **Calorie Calendar**, **Live Activity**, and **Home Screen Widgets**.
    - Configured inside **Goal Plan & Macros** via a compact **Weekly Distribution** card with a 7-bar preview (`M T W T F S S`).

- **Part 2 — Weekly Review Summary ("Your Week in Review"):**
  - Pure weekly digest builder in `@diana/contracts` (`buildWeeklyReviewSummary(input)`) covering any completed Mon–Sun week:
    - **Logged Consistency:** complete logged days out of 7 (excluding `partial`, noting `fasting` days explicitly).
    - **Weekly Calorie Balance:** total eaten vs. 7-day weekly budget (`14 420 / 14 700 kcal · −280 kcal`) so weekend shifts read as a win rather than a miss.
    - **Macro Compliance:** overall P/F/C compliance % (reusing the gram-percentage engine from `0104`) and best-compliance day.
    - **Body & Activity:** 7d EMA weight trend delta (when weigh-ins exist) and average daily steps / active burn (when Health data exists).
    - **Top Protein Sources:** top 3 foods by total protein grams across the week (e.g., *1. Skyr naturalny — 142 g P*, *2. Pierś z kurczaka — 118 g P*).
    - **Adherence-Neutral Highlight:** one concise, plain-English takeaway (e.g., *"You stayed within 2% of your weekly calorie budget and hit your protein target 6 of 7 days."*).
  - **UI surfaces:**
    - Dismissible **Your Week in Review** card on the **Dashboard** on Mondays (or first open of the new week) when at least 3 days were logged in the prior week.
    - Tapping opens a clean **Weekly Review** sheet with previous/next week navigation so users can browse any past week anytime.

```text
┌───────────────────────────────────────────────────────────┐
│  Your Week in Review · Dec 14 – Dec 20               [×]  │
│  6/7 days logged · 14 420 / 14 700 kcal · 94% macros      │
│  Top protein: Skyr (142 g) · Weight trend: −0.3 kg        │
│                                      [ Open Full Recap ]  │
└───────────────────────────────────────────────────────────┘
```

### What it costs

- **No native rebuild or backend schema migration:** Day-of-week schedule fields are optional and backward-compatible on `GoalPlan` / `DailyTargets` (existing sync records without a schedule default to `even`), and Weekly Review is computed on-device from local SQLite / store data.
- **Cross-surface target plumbing:** Updating Food Log, Macro Compliance, Calendar, What Should I Eat?, Live Activity, and Home Widgets to call `getTargetsForDate(...)` touches several UI consumers, mitigated by centralizing the resolver in `@diana/contracts`.
- **Widget midnight rollover:** Home Widgets and Live Activity refresh shifted day targets on the next app open (matching the no-native-rebuild scope; no background midnight timeline extension is added).

## Requirements

1. **Day-of-Week Calorie Shifting (`@diana/contracts`):**
   - `DayBudgetScheduleSchema` (`mode: "even" | "higher-weekends" | "custom"`, optional 7-element integer `dayOffsetsKcal` for Mon–Sun) is an optional, backward-compatible field on `DailyTargetsSchema` so existing local storage, SQLite metadata, and cloud sync (`daily_targets` / `goal_plan`) work with zero backend migration.
   - `buildDayBudgetSchedule(mode, baseTargets, customOffsets?)` guarantees exact weekly calorie invariance (`sum(Mon..Sun) === 7 * baseTargets.kcal`) across all modes, with `higher-weekends` applying Fri–Sun `+12%` and Mon–Thu `−9%` (whole-calorie rounded to exact weekly sum).
   - `getTargetsForDate(dateKey, baseTargets, schedule?)` returns `{ kcal, protein, fat, carbs }` for that calendar weekday with protein anchored at `baseTargets.protein` and the calorie delta distributed proportionally across fat and carbs (clamped to safe floors).
2. **Weekly Review Summary (`@diana/contracts`):**
   - `getCompletedWeekRange(todayKey, weekOffset = 0)` returns the Mon–Sun `DateKey[]` window for the previous completed week (`weekOffset = 0`) and earlier weeks (`weekOffset > 0`).
   - `buildWeeklyReviewSummary(input)` computes logged consistency (complete days out of 7 excluding `partial`, counting `fasting` separately), total eaten kcal vs. 7-day weekly budget, overall P/F/C gram-percentage compliance and best-compliance day against per-date targets, 7d EMA weight trend delta (when weigh-ins exist), average steps / active burn (when `DailyActivityEntry[]` exists), top 3 protein sources by total grams, and one plain-English adherence-neutral highlight.
3. **Cross-Surface Target Plumbing & Store (`apps/mobile`):**
   - `FoodLogState` persists `targets.dayBudgetSchedule` (defaulting to `even`) and local `lastDismissedReviewWeekKey`.
   - Food Log header & day scrollbar, **What Should I Eat?** (`macroGapFinder.ts`), **Macro Compliance** (`computeMacroCompliance` / `WeeklyMacrosChart`), **Calorie Calendar**, **Live Activity**, and **Home Screen Widgets** (`widgetSnapshot.ts`) all resolve per-date targets via `getTargetsForDate`.
4. **Mobile UI (`apps/mobile`):**
   - **Goal Plan & Macros** includes a compact **Weekly Distribution** card (`Even` / `Higher Weekends` / `Custom`) with a 7-bar Mon–Sun preview and live locked weekly calorie total.
   - **Dashboard** displays a dismissible **Your Week in Review** card (`WeeklyReviewCard`) on Mondays / first open of a new week when at least 3 complete days were logged in the prior week, plus a compact button to open **Weekly Review** (`WeeklyReviewSheet`) anytime with previous/next week navigation.

## Implementation plan

- [x] **Slice 1 — Contracts schemas, day-budget math, and weekly review builder**
  - Files: `packages/contracts/src/schemas.ts`, `packages/contracts/src/dayBudgets.ts`, `packages/contracts/src/dayBudgets.test.ts`, `packages/contracts/src/weeklyReview.ts`, `packages/contracts/src/weeklyReview.test.ts`, `packages/contracts/src/analytics.ts`, `packages/contracts/src/index.ts`
  - Interfaces: `DayBudgetModeSchema`, `WeekdayOffsetsKcalSchema`, `DayBudgetScheduleSchema`, `DailyTargets.dayBudgetSchedule`, `buildDayBudgetSchedule`, `balanceCustomOffsets`, `getTargetsForDate`, `getWeeklyTargetBreakdown`, `getCompletedWeekRange`, `buildWeeklyReviewSummary`, per-date target resolution in `computeMacroCompliance`
- [x] **Slice 2 — Mobile store persistence and cross-surface per-date target plumbing**
  - Files: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/macroGapFinder.ts`, `apps/mobile/src/lib/widgetSnapshot.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/timeline/DayScrollbar.tsx`, `apps/mobile/src/features/calendar/CalendarScreen.tsx`, `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - Interfaces: `FoodLogState.lastDismissedReviewWeekKey`, `dismissWeeklyReview`, `foodLogActions.dismissWeeklyReview`, `getTargetsForDate` wired into Food Log, DayScrollbar, MacroGapFinder, Macro Compliance, Calendar, Dashboard, and Widget/Live Activity snapshot
- [x] **Slice 3 — Weekly Distribution UI in Goal Plan and Weekly Review Card & Sheet**
  - Files: `apps/mobile/src/features/goals/GoalPlanScreen.tsx`, `apps/mobile/src/features/dashboard/WeeklyReviewCard.tsx`, `apps/mobile/src/features/dashboard/WeeklyReviewSheet.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - Interfaces: Weekly Distribution selector (`Even` / `Higher Weekends` / `Custom` with 7-bar Mon–Sun preview and weekly budget lock), `WeeklyReviewCard`, `WeeklyReviewSheet` with prev/next week navigation, auto-show & dismissal on Dashboard

## Shipped

- Added backward-compatible `DayBudgetScheduleSchema` (`even`, `higher-weekends`, `custom` locked to `7 × baseKcal` with protein-anchored macro scaling and 1,200 kcal floor clamping) in `packages/contracts/src/dayBudgets.ts`, plus `buildWeeklyReviewSummary` (counted-day calorie balance, macro compliance, 7d EMA weight trend, steps, top 3 protein sources, and adherence-neutral highlights) in `packages/contracts/src/weeklyReview.ts` with unit and property tests.
- Wired per-date targets via `getTargetsForDate` consistently across `computeMacroCompliance`, Food Log, What Should I Eat?, Macro Compliance charts, Dashboard `CalorieEmaChart` & today summary, Calorie Calendar, Home Widgets / Live Activity, and MCP `get_day_summary`.
- Added the **Weekly Distribution** card in `GoalPlanScreen.tsx` and the dismissible **Your Week in Review** card + browsable `WeeklyReviewSheet.tsx` on `DashboardScreen.tsx`.
