---
id: 0111-mobile-logging-streak-counter
title: Recoverable logging streak counter with fasting and partial day exemptions
status: release
build: 50
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, dashboard, calendar, streak, widgets, engagement]
---

# Recoverable logging streak counter with fasting and partial day exemptions

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0110-mobile-weekly-review-and-day-budgets.md](./0110-mobile-weekly-review-and-day-budgets.md)

## Brief

### Why

- **Daily logging has no immediate continuity signal.** Users can see charts and weekly compliance, but there is no simple at-a-glance indicator of how many consecutive days they have kept up their habit.
- **Traditional streaks punish real life and cause users to quit after one missed day.** If a user forgets to log yesterday and catches up today, or takes an intentional fasting day or marks a travel day as **Partially Logged**, a brittle streak counter resets to zero and feels unfair.
- **Diana already tracks `fasting` and `partial` day flags and full dated history.** Computing the streak purely from history makes it automatically recoverable whenever a missed day is backfilled or flagged.

### What

- **Pure, history-derived streak engine in `@diana/contracts` (`computeLoggingStreak`):**
  - Derived deterministically from eaten `FoodEntry[]` (`status !== "planned"`), `DayLogFlagsMap` (`"fasting" | "partial"`), and `todayKey`—never stored as a fragile mutable counter.
  - **Day classification:**
    - **Logged day:** has at least 1 eaten food entry AND is not flagged `partial` or `fasting`. Increments the streak by `+1`.
    - **Exempt day:** flagged `fasting` or `partial` in `dayLogFlags`. Transparently bridges across without breaking the streak and without inflating the logged-day count.
    - **Missed day:** no eaten entries and no `fasting`/`partial` flag. Stops the streak walk.
  - **Today grace rule:**
    - If `todayKey` is not yet logged (and not flagged), the active streak walk starts at `yesterday` so users do not wake up to `0` before breakfast. Logging today immediately adds `+1`.
  - **Retroactive recovery:**
    - Logging an eaten entry on a previously missed date—or marking that date `fasting` or `partial`—immediately reconnects the chain and restores the full streak.
    - Also computes `longestStreak` across all history and detects a **recoverable gap** when a single recent missed day (within the last 7 days) is the only break before a prior streak of `>= 2` days, returning `{ gapDate, restoredStreak }`.
  - **Worked examples (with `todayKey = 2026-12-27`):**
    - `Dec 24` logged, `Dec 25` `fasting`, `Dec 26` logged, `Dec 27` not yet logged → `currentStreak = 2`, `todayLogged = false`. Logging `Dec 27` updates `currentStreak = 3`, `todayLogged = true`.
    - `Dec 20–24` logged (5 days), `Dec 25` missed, `Dec 26` logged, `Dec 27` logged → `currentStreak = 2`, `recoverableGap = { gapDate: "2026-12-25", restoredStreak: 8 }` (logging `Dec 25` restores to `8`; marking `Dec 25` as `fasting` or `partial` restores to `7`).

- **UI surfaces (Dashboard + Calendar + Streak Detail Sheet + Home Screen Widget):**
  - **Compact Streak Pill** on the **Dashboard** header and **Calorie Calendar** header showing the active streak count (e.g. `12d streak`), subtly styled when `todayLogged === false` (pending today) vs. active when `todayLogged === true`.
  - Tapping the pill opens a compact **Logging Streak** bottom sheet showing:
    1. **Current Streak** (consecutive logged days) and **Best Streak** (all-time).
    2. **Exemptions explainer:** clear note that **Fasting** and **Partially Logged** days pause/bridge the streak without breaking it.
    3. **Recover Streak prompt (when a single recent gap exists):** e.g. *"Dec 25 is unlogged — log it or mark Fasting/Partial to restore your 7–8 day streak"*, with a 1-tap **Open Dec 25** button that jumps straight to that day in the Food Log.
  - **Home Screen Widget — "Diana Logging Streak" (iOS WidgetKit + Android AppWidget):**
    - A dedicated small/medium Home Screen Widget synced alongside the existing Diana widgets whenever food entries or `dayLogFlags` change.
    - Displays the prominent streak count (`12 days`), a subtle **Best: 24d** badge, a compact **7-day dot/bar strip** (`M T W T F S S`) color-coded by day status (**logged** = solid accent, **exempt (`fasting`/`partial`)** = outlined/hollow ring, **today pending** = soft pulse/ring, **missed** = muted), and a 1-line status cue (`Logged today` / `Log today to reach 13d`).
    - Tapping the widget deep-links straight to today's Food Log (or to the recoverable gap date when a single-day gap is active).

```text
┌─────────────────────────────┐   ┌───────────────────────────────────────────────────────────┐
│  DIANA STREAK      Best 24d │   │  Logging Streak                                 Best: 24d │
│                             │   │  12 consecutive logged days           (Today not logged)  │
│  12 days                    │   │  Fasting & Partially Logged days are exempt.              │
│  ● ● ○ ● ● ● ◌              │   │                                                           │
│  M T W T F S S              │   │  ┌─────────────────────────────────────────────────────┐  │
│  Log today to reach 13d     │   │  │ Dec 25 is unlogged — backfill to restore 18d streak │  │
└─────────────────────────────┘   │  │                                     [ Open Dec 25 ] │  │
  (● logged  ○ exempt  ◌ due)     │  └─────────────────────────────────────────────────────┘  │
                                  └───────────────────────────────────────────────────────────┘
```

### What it costs

- **Native rebuild required for the Home Screen Widget:** Adding the third widget target/provider (iOS WidgetKit `DianaStreakWidget` + Android `AppWidgetProvider` XML/Kotlin layout) extends the existing widget plugin/native payload and requires `expo prebuild` and a new Android APK / iOS TestFlight build.
- **No backend or sync schema changes:** Streak state is computed purely on-device from existing `FoodEntry[]` and `DayLogFlagsMap` in O(N) time over unique dates and serialized into the shared App Group / SharedPreferences widget payload.

## Requirements

1. **Pure streak computation (`@diana/contracts`):**
   - `computeLoggingStreak(entries, dayLogFlags, todayKey)` derives `currentStreak`, `longestStreak`, `todayStatus` (`"logged" | "exempt" | "pending"`), `todayLogged`, `recoverableGap` (`{ gapDate, restoredStreakIfLogged, restoredStreakIfExempt } | null`), and `recent7Days` (7 chronological entries ending on `todayKey`) solely from eaten `FoodEntry[]` (`status !== "planned"`), `DayLogFlagsMap`, and `todayKey`.
   - Days flagged `fasting` or `partial` are exempt: they bridge across without breaking or incrementing the streak, even if eaten entries exist on a `partial` day.
   - Today grace rule: when `todayKey` has no eaten entries and no flag (`todayStatus === "pending"`), the active streak walk starts at yesterday; logging today immediately adds `+1`.
   - Retroactive recovery: a single missed day within the last 7 days (`1..7` days before `todayKey`) that is the sole break before a prior streak of `>= 2` logged days is surfaced as `recoverableGap`.
   - Future entries/flags (`date > todayKey`) are ignored.
2. **In-app Streak Pill & Detail Sheet (`@diana/mobile`):**
   - `LoggingStreakPill` is shown in the `DashboardScreen` header and `CalendarScreen` header, styled with `@/ui` tokens (active vs. pending-today state).
   - Tapping the pill opens `LoggingStreakSheet`, showing current streak, best streak, a 7-day status strip, an exemptions explainer (`Fasting` & `Partially Logged` days are exempt), and—when `recoverableGap` is present—a recovery callout with a 1-tap **Open <Date>** button that sets `selectedDate` and navigates to `/food-log`.
3. **Native Home Screen Widget (`Diana Logging Streak` for iOS WidgetKit + Android AppWidget):**
   - `WidgetSnapshot` includes streak fields (`streakCurrent`, `streakLongest`, `streakTodayStatus`, `streakRecent7Days`, `streakRecoverableGapDate`, `streakStatusLine`) and syncs automatically on food entry or `dayFlags` updates.
   - iOS `DianaWidget.swift` adds `DianaStreakWidget` (`systemSmall` and `systemMedium`) to `DianaWidgetBundle`.
   - Android adds `DianaStreakWidgetProvider`, `diana_streak_widget.xml` (RemoteViews-compatible layout with no raw `<View>` tags), `diana_streak_widget_info.xml`, manifest receiver, and module reload wiring.
   - Tapping the streak widget deep-links to `diana://food-log` (or `diana://food-log?date=<gapDate>` when a recoverable gap exists), and the Food Log route honors the `date` query param.

## Implementation plan

- [x] **Slice 1 — Contracts streak engine & tests**
  - **Files:** `packages/contracts/src/streak.ts`, `packages/contracts/src/streak.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `LoggingStreakDayStatus`, `LoggingStreakTodayStatus`, `LoggingStreakRecentDay`, `RecoverableStreakGap`, `LoggingStreakSummary`, `computeLoggingStreak(entries, dayLogFlags, todayKey)`
- [x] **Slice 2 — Dashboard & Calendar streak pill + detail sheet**
  - **Files:** `apps/mobile/src/features/dashboard/LoggingStreakPill.tsx`, `apps/mobile/src/features/dashboard/LoggingStreakSheet.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/calendar/CalendarScreen.tsx`, `apps/mobile/src/ui/Icon.tsx`
  - **Interfaces:** `LoggingStreakPill`, `LoggingStreakSheet`
- [x] **Slice 3 — Native Home Screen Widget (iOS WidgetKit + Android AppWidget) & deep-link support**
  - **Files:** `apps/mobile/src/lib/widgetSnapshot.ts`, `apps/mobile/src/lib/widgetSnapshot.test.ts`, `apps/mobile/src/app/(tabs)/food-log.tsx`, `apps/mobile/modules/diana-widget/ios-widget/DianaWidget.swift`, `apps/mobile/modules/diana-widget/android/src/main/java/app/diana/calories/widget/DianaStreakWidgetProvider.kt`, `apps/mobile/modules/diana-widget/android/src/main/java/app/diana/calories/widget/DianaWidgetModule.kt`, `apps/mobile/modules/diana-widget/android/src/main/res/layout/diana_streak_widget.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/xml/diana_streak_widget_info.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/values/strings.xml`, `apps/mobile/modules/diana-widget/android/src/main/AndroidManifest.xml`, `apps/mobile/plugins/withDianaWidget.js`
  - **Interfaces:** `WidgetSnapshot` streak fields, `parseWidgetDateParam`, `DianaStreakWidget` (iOS), `DianaStreakWidgetProvider` (Android)

## Shipped

- Added pure history-derived `computeLoggingStreak` in `packages/contracts/src/streak.ts` (with `fasting`/`partial` exemptions, today grace rule, all-time `longestStreak`, 7-day strip, and 1-gap retroactive recovery detection) with unit and property tests.
- Added `LoggingStreakPill.tsx` on `DashboardScreen.tsx` and `CalendarScreen.tsx` headers and `LoggingStreakSheet.tsx` with 1-tap gap recovery jump + warm deep-link date protection in `activeDate.ts`.
- Added the **Diana Logging Streak** Home Screen Widget for iOS WidgetKit (`DianaWidget.swift`, lenient decoding) and Android AppWidget (`DianaStreakWidgetProvider.kt`, `@RemoteView`-compatible XML) powered by precomputed TypeScript rollover projections (`+1d`, `+2d`, `stale`) in `widgetSnapshot.ts`.
