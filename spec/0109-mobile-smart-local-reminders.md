---
id: 0109-mobile-smart-local-reminders
title: Smart adherence-neutral local reminders for meals, evening close-out, and weigh-ins
status: release
build: 50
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
    - User then logs dinner (`+800 kcal`, total `1 850 kcal` = `84% >= 65%`) → reconciler immediately cancels today's `21:00` Evening Close-Out notification (Evening Close-Out is only ever scheduled for today once at least one entry is logged, so future un-opened days never fire false half-logged pings).

### What it costs

- **New native Expo dependency & native rebuild:** Requires installing `expo-notifications` (`npx expo install expo-notifications`), adding Android 13+ `POST_NOTIFICATIONS` permission and notification channel setup, running `expo prebuild`, and shipping a new Android APK / iOS TestFlight build.
- **Web no-op:** Web builds gracefully hide or disable native local reminder scheduling while keeping preferences intact.
- **No backend or sync schema changes:** Reminder preferences are stored locally per device (with optional sync of non-device-specific toggles via `preferences` if desired, never syncing OS permission state).

## Requirements

- **Shared reminder contracts & planner (`@diana/contracts`):**
  - `ReminderPreferencesSchema` and `DEFAULT_REMINDER_PREFERENCES` define master `enabled` (default `false`), `quietHours` (`startHour: 22`, `startMinute: 0`, `endHour: 7`, `endMinute: 0`), `weeklyCheckIn` (`enabled: true`, `weekday: 1` Mon, `hour: 9`, `minute: 0`), `mealNudge` (`enabled: false`, `mode: "auto" | "manual"`, `manualHours: [12, 19]`), `eveningCloseOut` (`enabled: true`, `hour: 21`, `minute: 0`), and `morningWeighIn` (`enabled: true`, `hour: 8`, `minute: 0`).
  - `inferUsualMealHours(entries, todayKey)` inspects eaten entries from the 14 complete days preceding `todayKey`, requires at least 4 distinct logged days, and returns up to 2 peak meal hours separated by at least 3 hours (sorted ascending).
  - `planLocalReminders(input)` deterministically produces `{ id, kind, triggerAtIso, title, body, route }[]` for the next 7 days strictly after `now`, suppressing any notification whose local time falls in quiet hours, suppressing meal nudges on `fasting` days or when an eaten entry exists within `[hour - 1, hour + 1]`, scheduling Evening Close-Out for today only when eaten entries >= 1, eaten kcal < 65% of target, and day flag is neither `partial` nor `fasting`, suppressing morning weigh-in when a weight entry already exists for that date, and scheduling Weekly Check-In only when `weeklyCheckInDue === true && !weeklyCheckInCompletedThisWeek`.
  - Unit and `fast-check` property tests verify quiet-hours exclusion, 3-hour separation, deterministic ordering, and suppression invariants.
- **Local persistence, native scheduler & account wipe (`apps/mobile`):**
  - `expo-notifications` is installed via `npx expo install expo-notifications` and registered in `app.json` plugins.
  - `remindersStoreCore.ts` + `remindersStore.ts` persist `ReminderPreferences` locally in `AsyncStorage` under `diana.reminders.v1`, with defensive parsing and a `clear({ throwOnError })` method invoked during account deletion wipe (which also cancels all Diana-managed scheduled reminders).
  - `localReminders.ts` (native) and `localReminders.web.ts` (web no-op) expose permission status (`granted` | `undetermined` | `denied` | `unavailable`), permission request, Android notification channel setup, safe reconciliation that cancels only Diana-managed reminder IDs (never clobbering Live Activity or unrelated notifications), and tap deep-link listener.
- **Settings UI & lifecycle reconciliation (`apps/mobile`):**
  - **More & Settings** (`MoreHubScreen`) adds a **Reminders & Notifications** row navigating to `/settings/reminders`, registered in `_layout.tsx` and route telemetry.
  - `RemindersSettingsCard` uses `@/ui` primitives and `themedStyles((c) => ...)` with no hard-coded hex colors, displaying OS permission status (`Enabled` / `Not Enabled` / `Denied` / `Unavailable`) with **Enable Notifications** / **Open System Settings** action, master **All Reminders** toggle, Quiet Hours controls, and all 4 reminder cards (**Weekly Check-In**, **Usual-Hour Meal Nudge** showing inferred hours and Auto/Manual mode, **Evening Close-Out**, **Morning Weigh-In**).
  - Reconciliation runs safely (debounced, non-blocking, never throwing) on app startup/foreground, reminder preference changes, food log / day-flag mutations, and weight updates; tapping a notification navigates to its target route (`/` or `/food-log`).

## Implementation plan

- [x] **Slice 1 — Contracts & pure reminder planner (`@diana/contracts`):**
  - **Files:** `packages/contracts/src/reminders.ts`, `packages/contracts/src/reminders.test.ts`, `packages/contracts/src/index.ts`.
  - **Interfaces:** `ReminderPreferencesSchema`, `DEFAULT_REMINDER_PREFERENCES`, `PlannedReminder`, `ReminderKind`, `ReminderRoute`, `isMinuteInQuietHours`, `inferUsualMealHours`, `planLocalReminders`.
- [x] **Slice 2 — Native dependency, reminder store & local scheduler (`apps/mobile`):**
  - **Files:** `apps/mobile/package.json`, `apps/mobile/app.json`, `apps/mobile/src/store/remindersStoreCore.ts`, `apps/mobile/src/store/remindersStoreCore.test.ts`, `apps/mobile/src/store/remindersStore.ts`, `apps/mobile/src/lib/localRemindersCore.ts`, `apps/mobile/src/lib/localRemindersCore.test.ts`, `apps/mobile/src/lib/localReminders.ts`, `apps/mobile/src/lib/localReminders.web.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.test.ts`, `apps/mobile/src/lib/auth/authStore.ts`.
  - **Interfaces:** `REMINDERS_STORAGE_KEY`, `createRemindersStore`, `useRemindersStore`, `remindersStoreActions`, `NotificationPermissionStatus`, `getNotificationPermissionStatus`, `requestNotificationPermission`, `reconcileLocalReminders`, `cancelAllManagedReminders`, `subscribeReminderTap`.
- [x] **Slice 3 — Settings UI, More hub entry & reconciliation wiring (`apps/mobile`):**
  - **Files:** `apps/mobile/src/ui/Icon.tsx`, `apps/mobile/src/lib/reminderReconciler.ts`, `apps/mobile/src/features/settings/RemindersSettingsCard.tsx`, `apps/mobile/src/app/settings/reminders.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/store/foodLogStore.ts`.
  - **Interfaces:** `RemindersSettingsCard`, `/settings/reminders` route, `scheduleReminderReconciliation` / `reconcileRemindersNow` hookup on app startup, foreground, food/day-flag/weight mutations, and notification tap navigation.

## Shipped

- Added `ReminderPreferencesSchema`, `inferUsualMealHours`, and deterministic 7-day `planLocalReminders` (with quiet hours, fasting-day meal suppression, today-only Evening Close-Out, Morning Weigh-In suppression, and Weekly Check-In slot) in `packages/contracts/src/reminders.ts` with unit and property tests.
- Installed `expo-notifications` (`enableRemoteNotifications: false` in `app.json`), added `remindersStoreCore.ts` / `remindersStore.ts`, incremental diff scheduler `localRemindersCore.ts` / `localReminders.ts` / `.web.ts` (handling Android 13+ `canAskAgain`, preserving Live Activity notifications, and wiping cleanly on account delete), and debounced reconciliation in `reminderReconciler.ts`.
- Added the dedicated **More & Settings → Reminders & Notifications** subscreen (`RemindersSettingsCard.tsx`, `app/settings/reminders.tsx`) with a **Send Test Notification** button (`sendTestLocalReminder`), last-logged-meal meal nudge copy (`findLastLoggedMealForWindow`), hub row in `MoreHubScreen.tsx`, and tap deep-linking in `_layout.tsx`.
