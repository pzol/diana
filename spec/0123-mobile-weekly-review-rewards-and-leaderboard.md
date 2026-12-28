---
id: 0123-mobile-weekly-review-rewards-and-leaderboard
title: Weekly Review v2 — Actionable Coaching, Stamps, Focus Loop, Dynamic Notification & Global Consistency Board
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, api, contracts, dashboard, weekly-review, gamification, streak, reminders, notifications, leaderboard, sync]
---

# Weekly Review v2 — Actionable Coaching, Stamps, Focus Loop, Dynamic Notification & Global Consistency Board

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md), [0110-mobile-weekly-review-and-day-budgets.md](./0110-mobile-weekly-review-and-day-budgets.md), [0111-mobile-logging-streak-counter.md](./0111-mobile-logging-streak-counter.md)

## Brief

### Why

- **The current Weekly Review reads like a static dashboard dump rather than a rewarding weekly ritual.** Even after a standout week (7/7 logged, −0.4 kg on pace, crossing a 1,300-day streak milestone), the recap displays a generic one-line banner and flat cards with no emotional payoff, no week-over-week progress, and no reason to look forward to Monday.
- **Macro percentages alone do not tell the user what to change next week.** Seeing `Protein 81%` and `Fat 110%` leaves the user to figure out which days dipped, which foods drove the gap, and what single adjustment would close it.
- **Users have no proactive hook bringing them back when a recap is ready.** There is no scheduled Weekly Review notification with compelling, personalized numbers, no weekly focus loop carried across weeks, and no community consistency benchmark for long-streak loggers.

### What

- **1. Hero Payoff, Streak Milestones & Weekly Stamps (`@diana/contracts` + `WeeklyReviewSheet`):**
  - Replaces the flat highlight banner with a **Hero Payoff card** combining:
    - Active logging streak badge (`🔥 1,303d streak · +7`) and milestone celebration when crossing a milestone threshold (`7, 14, 30, 50, 100, 200, 365, 500, 750, 1000`, and every `+100` thereafter).
    - **Last Week's Focus Verdict** chip (`✓ Last focus won` / `Focus: 4/5 days`) when the user locked a focus for the reviewed week.
    - Synthesized headline + 1–2 sentence narrative weaving together logged days, 7d EMA weight trend vs. `GoalPlan`, and streak milestones.
  - **Collectible Weekly Stamps** (rule-based, deterministic per `weekKey`, persisted when claimed):
    - `Streak Milestone` (gold stamp when crossing a milestone in that week)
    - `7/7 Perfect` (all 7 days complete logged or fasting)
    - `On-Pace` (calorie balance within ±5% of counted budget OR 7d EMA weight delta aligned with `GoalPlan` direction)
    - `Protein Anchor` (hit ≥90% protein on ≥5 logged days)
    - `Clean Week` (0 g alcohol across all 7 days when alcohol tracking is enabled)
    - `Personal Best` (new 90-day low 7d EMA on a cut, highest compliance in 8+ weeks, or highest weekly avg steps in 8+ weeks)
  - Users tap **"Lock Focus & Claim N Stamps"** at the bottom of the sheet to mark the week reviewed, save earned stamps, and dismiss the dashboard banner.

- **2. Interactive Calorie Bars, Target Line & Week-over-Week Progress:**
  - Adds a horizontal **target reference line** (per-day aware for shifted budgets) across the 7-day calorie bars.
  - **Tap-to-inspect** any day bar (`M–S`) to display an inline inspector showing that day's date, `P / F / C` grams, calorie delta vs. target, compliance %, and `★ Best day` indicator.
  - Adds **Week-over-Week (WoW) deltas** (comparing against `weekOffset + 1`) on macro compliance (`+4%`), avg protein (`+9g`), avg steps (`+420/d`), plus a **Goal Pace** line under 7d EMA Weight (e.g. `End 85.8 kg · ETA ~9 wks`) and `90D LOW` / `NEW BEST` tags when earned.

- **3. Actionable "1 Lever for Next Week" Coaching Card:**
  - Computes the single highest-impact macro or consistency gap from the reviewed week (e.g., lowest-adherence macro below 90%, or fat/carbs > 108%):
    - Names the average daily shortfall/surplus and the **2 weakest days** (e.g., *"You averaged 152g protein (−35g/day short), with the biggest dips on Mon and Sun."*).
    - Generates a concrete food-anchored suggestion using the user's own top protein sources from the week (e.g., *"1 extra scoop of WPC 80 (+24g P) or 150g Skyr (+18g P) on lighter days lifts compliance from 86% → ~94%."*).
    - When fat or calories are over target, surfaces the **Top 2 Calorie/Fat Drivers** so the user sees what actually caused the overshoot.

- **4. "Next Week's Focus" Mini-Quest Loop:**
  - At the bottom of the sheet, proposes **2 auto-tailored, winnable quests** for the upcoming Mon–Sun week (e.g., *"Hit ≥90% protein on 5+ days"*, *"Average 5,000+ steps/day"*, *"Log all 7 days"*, *"Keep fat ≤105% on 5+ days"*).
  - The user selects one and locks it in (persisted locally and synced via `user_settings` / metadata). The following Monday's Weekly Review automatically grades the locked focus at the top of the Hero card.

- **5. Dynamic "Wow" Monday Notification (extends `0109-mobile-smart-local-reminders`):**
  - Adds a `weekly-review` reminder kind to `ReminderPreferences` (default **enabled** when reminders are on, **Monday 08:30**, respecting quiet hours) and a deep-link route (`/?openWeeklyReview=1`) that opens `WeeklyReviewSheet` directly on tap.
  - Because `planReminders` re-reconciles on every food/weight log and foreground, Sunday's logs pre-populate Monday morning's local notification with **priority-ranked, real-data copy** (no push server needed):
    1. **Streak Milestone:** *"🏆 1,300-day streak + 4 stamps unlocked! — 7/7 logged and −0.4 kg on 7d EMA. Tap to claim your milestone stamp."*
    2. **Focus Won / Personal Best:** *"✨ Focus won & new 90-day low! — You beat last week's focus, hit 86% macros, and earned 3 stamps."*
    3. **Perfect 7/7 Week:** *"🔥 Perfect 7/7 week · 86% macros — 3 weekly stamps ready to claim. See your #1 lever for next week →"*
    4. **Solid Week (3–6 days):** *"Your Weekly Recap is ready (5/7 days) — Best day: Tue (98%). Claim your stamps & set next week's focus."*
    5. **Fallback (scheduled mid-week before Sunday completes):** *"📊 Your Weekly Recap is ready — See your earned stamps, weekly balance, and pick next week's focus."*
  - Only scheduled when ≥3 days are logged (or projected), auto-cancelled if the user already opened/claimed that week's review, and de-duplicated / spaced from `weekly-checkin` if both fall on the same Monday morning.

- **6. Opt-In Global Consistency Leaderboard (`apps/api` + `WeeklyReviewSheet` + Settings):**
  - **Strictly opt-in** (default off) with a user-chosen display alias (e.g., `pzol` or generated anonymous handle). Toggleable from Settings or an opt-in card inside Weekly Review.
  - **Ranks habits only — never weight, BMI, or low calories** (safe across cut, bulk, and maintenance goals):
    - **🔥 Streak:** current active logging streak days.
    - **🎯 Macro % (Weekly):** current completed week's macro compliance % (requires ≥5 complete logged days so single-day gaming cannot top the board).
    - **🛡️ 7/7 Weeks:** consecutive perfect 7/7 weeks.
  - Displays the user's **percentile badge** (`Top 1%`), rank summary (`#3 of 1,420 active loggers`), and a compact **4-row window** (`#1` leader + user ± 1 neighbor) so it feels motivating at both 20 users and 50,000 users.
  - Clients upload only aggregate weekly consistency metrics (`alias`, `weekKey`, `currentStreak`, `weeklyCompliancePct`, `loggedDays`, `perfectWeeksStreak`) to a dedicated Turso/SQLite table in `apps/api`; raw food logs and weight are never exposed.

```text
┌─────────────────────────────────────────────┐
│ Weekly Review · 21 – 27 Dec 2026        [×] │
├─────────────────────────────────────────────┤
│ [🔥 1,303d streak · +7]   [✓ Last focus won]│
│ On-pace cut & 1,300-day milestone           │
│ [🏆 1,300d] [🛡️ 7/7] [🎯 On-Pace] [✨ Clean] │
├─────────────────────────────────────────────┤
│ WEEKLY CALORIE BALANCE         [-1,269 kcal]│
│ 13,921 / 15,190 kcal    --- target line --- │
│ [M] [T*] [W] [T] [F] [S] [S]  (tap bar)     │
│ Tue 22 Dec · ★ Best · P178 F59 C215 · 98%  │
├─────────────────────────────────────────────┤
│ 1 LEVER FOR NEXT WEEK  [Prot 81%] [Fat 110%]│
│ Avg 152g P (-35g/d), dips on Mon & Sun.     │
│ 💡 +1 scoop WPC 80 or 150g Skyr → ~94%      │
├─────────────────────────────────────────────┤
│ PROGRESS & GOAL PACE        [86% · +4% WoW] │
│ 7d EMA: -0.4 kg [90D LOW] | 3,801 stp +420/d│
├─────────────────────────────────────────────┤
│ GLOBAL CONSISTENCY BOARD (Opt-in)  [Top 1%] │
│ [🔥 Streak]  [🎯 Macro %]  [🛡️ 7/7 Weeks]   │
│ #1 kasia_fit (1,512d) · #3 You (1,303d)     │
├─────────────────────────────────────────────┤
│ NEXT WEEK'S FOCUS (Graded Mon)              │
│ (●) Hit ≥90% protein on 5+ days             │
│ ( ) Average 5,000+ steps / day              │
│     [ Lock Focus & Claim 4 Stamps ]         │
└─────────────────────────────────────────────┘
```

### What it costs

- **New lightweight API table & endpoints (`apps/api`):** Adds a `leaderboard_entries` table (idempotent Turso/SQLite migration) plus authenticated `PUT /api/leaderboard/me` (upsert opt-in alias + aggregate weekly stats, or `DELETE` on opt-out / account deletion) and `GET /api/leaderboard?weekKey=...&board=streak|compliance|weeks` returning percentile + top-1 + neighbor slice.
- **Account deletion & privacy hygiene:** Opt-out and `0204` account deletion must purge the user's `leaderboard_entries` row immediately. Imported historical streaks (e.g. MacroFactor CSV) naturally qualify for the All-Time Streak board while Weekly Macro % and 7/7 Weeks give newer users a fresh weekly competition.
- **No native rebuild required:** Reuses existing `expo-notifications` local scheduling (`0109`), AsyncStorage/SQLite persistence, and existing UI primitives.

## Requirements

TBD in Stage 2.

## Implementation plan

TBD in Stage 2.

## Shipped

TBD in Stage 4.
