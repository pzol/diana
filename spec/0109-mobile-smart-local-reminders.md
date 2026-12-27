---
id: 0109-mobile-smart-local-reminders
title: Smart adherence-neutral local reminders for meals, evening close-out, and weigh-ins
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, notifications, reminders, engagement, settings, tdee]
---

# Smart adherence-neutral local reminders for meals, evening close-out, and weigh-ins

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0108-mobile-weekly-checkin-adaptive-targets.md](./0108-mobile-weekly-checkin-adaptive-targets.md)

## Brief

### Why

- **Users forget to log meals on busy days and only remember the next morning.** Once a day goes unlogged or half-logged, Dynamic TDEE becomes less accurate and users lose momentum.
- **Half-logged days silently corrupt Dynamic TDEE unless marked Partially Logged.** Users rarely remember to scroll to the bottom of the timeline at night to toggle **Partially Logged** when they ate out or skipped tracking dinner.
- **Generic fixed-time reminders feel noisy and get muted.** Sending a "Log your lunch!" ping when the user already logged lunch—or a weigh-in reminder when Apple Health already synced their morning weight—teaches users to disable notifications altogether.

### What

- **Dedicated `Reminders & Notifications` configuration subscreen in `More & Settings`:**
  - Adds a top-level **Reminders & Notifications** row to the **More & Settings** hub (matching the `0105` subscreen architecture) opening a dedicated configuration screen with:
    - **Permission & Status Header:** live OS notification permission status (`Enabled` / `Not Enabled` / `Denied`), a one-tap **Enable Notifications** or **Open System Settings** button, and a master **All Reminders** toggle.
    - **Quiet Hours:** configurable start/end times (default `22:00–07:00`); no reminder is ever scheduled inside quiet hours.
    - **Four independent reminder cards** (each with an on/off switch and time/day controls):
      1. **Weekly Check-In Notification (shared with `0108`):** fires on the user's configured check-in weekday & time (default `Mon 09:00`) when a Weekly Check-In is ready; automatically cancelled if already completed that week; tapping opens the Dashboard Weekly Check-In sheet.
      2. **Usual-Hour Meal Nudge (default off until opted in):**
         - Infers up to **2 typical meal hours** from the user's last 14 days of eaten entries (clustering meal hours by frequency with at least a 3-hour separation, plus manual hour override).
         - Schedules a quiet nudge 30 minutes after a usual meal hour *only* if nothing has been logged in the surrounding window (`[hour - 1, hour + 1]`).
         - Copy example: *"Usual lunch window — quick-log or repeat yesterday?"*
      3. **Evening Close-Out Check-In (default time `21:00`):**
         - Fires only when today has at least one eaten entry, total eaten calories are below **65%** of today's target, and today is neither marked `partial` nor `fasting`.
         - Tapping the notification opens today's **Food Log** so the user can finish logging or tap **Partially Logged** in one step.
         - Copy example: *"Today looks half-logged (1 120 / 2 100 kcal). Finish logging or mark Partially Logged to keep your burn estimate accurate."*
      4. **Morning Weigh-In Nudge (default time `08:00`):**
         - Fires only if no weigh-in is recorded for today (neither manual nor auto-synced from Apple Health / Health Connect).
         - Tapping opens the **Dashboard** weigh-in flow.
  - **Smart reconciliation:**
    - Every time the app opens, foregrounds, logs/edits food, completes a Weekly Check-In, toggles `partial`/`fasting`, or syncs weight, Diana reconciles and cancels/reschedules upcoming local notifications for the next 7 days so already-completed actions never fire stale pings.

- **Pure reminder planning engine in `@diana/contracts`:**
  - `inferUsualMealHours(entries, todayKey)` returns up to 2 peak meal hours from the last 14 complete days (requiring at least 4 logged days in that window).
  - `planLocalReminders(input)` deterministically computes the exact list of `{ id, kind, triggerAtIso, title, body, route }` notifications to schedule given current preferences, today's logged kcal/entries/flags, today's weigh-ins, and quiet hours.
  - Worked example:
    - User has Evening Close-Out enabled at `21:00`, target `2 200 kcal`, and has logged `1 050 kcal` (`47.7% < 65%`) with no day flag → schedules today's `21:00` Evening Close-Out notification.
    - User then logs dinner (`+800 kcal`, total `1 850 kcal` = `84% >= 65%`) → reconciler immediately cancels today's `21:00` Evening Close-Out notification and keeps tomorrow's scheduled.

### What it costs

- **New native Expo dependency & native rebuild:** Requires installing `expo-notifications` (`npx expo install expo-notifications`), adding Android 13+ `POST_NOTIFICATIONS` permission and notification channel setup, running `expo prebuild`, and shipping a new Android APK / iOS TestFlight build.
- **Web no-op:** Web builds gracefully hide or disable native local reminder scheduling while keeping preferences intact.
- **No backend or sync schema changes:** Reminder preferences are stored locally per device (with optional sync of non-device-specific toggles via `preferences` if desired, never syncing OS permission state).

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
