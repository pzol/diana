---
id: 0110-mobile-weekly-review-and-day-budgets
title: Weekly Review summary and Day-of-Week Calorie Shifting
status: spec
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

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
