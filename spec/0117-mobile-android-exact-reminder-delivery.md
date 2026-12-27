---
id: 0117-mobile-android-exact-reminder-delivery
title: Exact-alarm delivery and scheduled reminder visibility on Android
status: release
build: 56
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, notifications, reminders, android, settings]
---

# Exact-alarm delivery and scheduled reminder visibility on Android

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md)

## Brief

### Why

- **Scheduled reminders miss their window on Android 12+ devices.** Without `SCHEDULE_EXACT_ALARM`, Android forces `expo-notifications` to fall back to inexact `AlarmManagerCompat.setAndAllowWhileIdle()` alarms, which Doze and OEM battery policies (such as Samsung One UI) defer by 10–15+ minutes or drop until the phone wakes.
- **Test notifications hide the failure.** The 2-second test reminder runs while Diana is in the foreground, so users see "notifications work" even though real meal, weigh-in, and close-out reminders arrive late or not at all.
- **Users cannot tell what reminders are actually queued on the device.** The Reminders screen shows configured preferences and inferred hours, but gives no visibility into the notifications currently registered with the OS scheduler.

### What

Upgrade Android reminder delivery to exact alarms (when granted by the user) and surface live scheduled-reminder visibility on the **Reminders & Notifications** settings screen.

#### 1. Android Exact-Alarm Permission & Trigger Upgrade (`app.json`, `localReminders.ts`)

- Declare `android.permission.SCHEDULE_EXACT_ALARM` in `apps/mobile/app.json` (`android.permissions`) and regenerate the Android manifest via `expo prebuild` (Android only).
- Expose exact-alarm permission helpers in `localReminders.ts` (and no-op/granted stubs in `localReminders.web.ts`):
  - `getExactAlarmPermissionStatus()` wrapping `expo-notifications`'s `getExactAlarmPermissionsAsync()` (returns `"granted"` on iOS, web, and Android < 12; `"granted" | "denied"` on Android 12+).
  - `requestExactAlarmPermission()` wrapping `requestExactAlarmPermissionsAsync()`, which opens Android's system **Alarms & reminders** screen for Diana and resolves when the user returns.
- Keep trigger delivery at `bestEffort` (which uses `AlarmManagerCompat.setExactAndAllowWhileIdle()` once `SCHEDULE_EXACT_ALARM` is granted, delivering on time without adding a permanent alarm-clock icon to the status bar).
- **Re-register alarms on permission upgrade:** When exact-alarm permission transitions from denied to granted (either via the in-app button or on foreground resume from system settings), force-reschedule all Diana-managed reminders so alarms originally registered as inexact are replaced with exact alarms even though their `title`, `body`, and `triggerAtIso` did not change.

#### 2. Exact-Alarm Status & Upcoming Schedule on `Reminders & Notifications` (`RemindersSettingsCard`)

- **Android 12+ Exact-Alarm Banner / Row (inside the top `Notification Permission` card):**
  - Shown on Android when notifications are enabled (`permission === "granted"`) and `exactAlarmPermission !== "granted"`.
  - Explains briefly that Android may delay reminders unless **Alarms & reminders** is enabled, with a single-tap **Allow Exact Timing** button calling `requestExactAlarmPermission()`.
  - Automatically refreshes on `AppState` foreground return and triggers a forced reminder reschedule when newly granted.
  - Hidden on iOS, web, Android < 12, and once granted (showing a subtle `Exact timing on` confirmation or badge when granted).

  ```text
  ┌──────────────────────────────────────────────────────────────┐
  │ Notification Permission                            [Enabled] │
  │ [ Send Test Notification ]                                   │
  │ ──────────────────────────────────────────────────────────── │
  │ Exact Timing (Android)                             [Delayed] │
  │ Android may delay reminders when the phone is idle.          │
  │ [ Allow Exact Timing ]                                       │
  │ ──────────────────────────────────────────────────────────── │
  │ All Reminders                                         (●───) │
  └──────────────────────────────────────────────────────────────┘
  ```

- **Upcoming Scheduled Reminders Card (at the bottom of `Reminders & Notifications` on iOS & Android):**
  - Queries `getAllScheduledNotificationsAsync()` for Diana-managed reminders (`diana.reminder.*`), sorted chronologically by `triggerAtIso`.
  - Displays the next up to **5** upcoming reminders with local day/time (`Today 17:30`, `Today 21:00`, `Tomorrow 08:00`) and title, plus a count if more are queued across the 7-day horizon, or an empty state (`No reminders currently scheduled`) when reminders are off / permission denied / nothing due.
  - Refreshes automatically after every settings change, reconciliation, or foreground return so the user can immediately verify that a `17:30` meal nudge is queued on the OS.

### What it costs

- **Native Android manifest change & prebuild:** Adding `SCHEDULE_EXACT_ALARM` requires running `expo prebuild --platform android` (or updating `AndroidManifest.xml`) and shipping a new Android APK. iOS and web require no native changes.
- **No Play Store blocker for personal/sideloaded APK, minor policy note for Play Store:** `SCHEDULE_EXACT_ALARM` is user-granted via system settings (no special auto-grant like `USE_EXACT_ALARM`); Android 14+ starts it off by default until the user taps **Allow Exact Timing**.
- **No backend, database, or sync schema changes.**

## Requirements

- **Android exact-alarm declaration (`apps/mobile`):**
  - `apps/mobile/app.json` declares `android.permission.SCHEDULE_EXACT_ALARM` under `expo.android.permissions` (`apps/mobile/android` is gitignored, so `expo prebuild` emits `<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM"/>` into `AndroidManifest.xml` during Android prebuild).
- **Pure reminder core helpers (`apps/mobile/src/lib/localRemindersCore.ts`):**
  - `mapExactAlarmPermissionStatus(response)` maps Expo's exact-alarm permission response to `"granted" | "denied"`.
  - `diffScheduledReminders(existing, planned, nowMs, { forceReschedule })` cancels and reschedules all matching managed reminders when `forceReschedule` is `true` (so previously inexact alarms are re-registered as exact alarms after permission is granted), while still ignoring non-Diana IDs and past triggers.
  - `selectUpcomingScheduledReminders(existing, nowMs, limit)` filters to future Diana-managed reminders (`diana.reminder.*`) with valid `triggerAtIso`, sorts chronologically (tie-breaking by `identifier`), and returns `{ items, totalCount }` capped to `limit` (default `5`).
  - `formatScheduledReminderTime(triggerAtIso, now)` formats local relative day + 24-hour time (`Today HH:MM`, `Tomorrow HH:MM`, or short weekday `Mon HH:MM`).
  - Unit tests in `localRemindersCore.test.ts` cover `mapExactAlarmPermissionStatus`, `forceReschedule`, `selectUpcomingScheduledReminders`, and `formatScheduledReminderTime`.
- **Native & web scheduler bridge (`localReminders.ts`, `localReminders.web.ts`, `reminderReconciler.ts`, `_layout.tsx`):**
  - `getExactAlarmPermissionStatus()` returns `"granted"` on iOS, web, and Android < 12, and `"granted" | "denied"` on Android 12+ via `getExactAlarmPermissionsAsync()`.
  - `requestExactAlarmPermission()` opens Android's **Alarms & reminders** settings via `requestExactAlarmPermissionsAsync()` and returns `{ ok, status }` (`{ ok: true, status: "granted" }` on non-Android platforms).
  - `reconcileLocalReminders` persists the last Android exact-alarm status used for scheduling in `AsyncStorage` and automatically forces a reschedule whenever exact-alarm permission changes in either direction (or on first granted run after upgrade); `_layout.tsx` reconciles on foreground resume so permission changes made while the Reminders screen is unmounted still re-register alarms.
  - `getScheduledManagedReminders()` awaits `reconcileChain` before reading `getAllScheduledNotificationsAsync()`, and `subscribeRemindersReconciled` notifies listeners after every reconcile/cancel pass.
- **Reminders Settings UI (`RemindersSettingsCard.tsx`):**
  - Inside the `Notification Permission` card on Android 12+ when `permission === "granted"`:
    - When exact-alarm permission is `"denied"`, displays an **Exact Timing (Android)** row with a `Delayed` warning badge, brief explanation, and an **Allow Exact Timing** button that invokes `requestExactAlarmPermission()` (displaying feedback if the system settings screen cannot be opened).
    - When exact-alarm permission is `"granted"`, displays an **Exact Timing (Android)** row with an `On` success badge.
    - On `AppState` foreground return or after `requestExactAlarmPermission()`, refreshes permission status and reconciles reminders (with `reconcileLocalReminders` automatically forcing a reschedule whenever persisted exact-alarm status changed).
  - Adds an **Upcoming Scheduled Reminders** card on iOS and Android (hidden on web) using `@/ui` primitives and `themedStyles((c) => ...)` (no hard-coded hex colors), listing the next up to 5 queued OS reminders with formatted local time and title, a `+N more queued` note when `totalCount > 5`, or an empty state when none are scheduled; refreshes automatically via `subscribeRemindersReconciled` after preference commits, reconciliation, and foreground return.

## Implementation plan

- [x] **Slice 1 — Android manifest, exact-alarm helpers, and scheduler bridge (`apps/mobile`):**
  - **Files:** `apps/mobile/app.json` (`apps/mobile/android` is gitignored; `SCHEDULE_EXACT_ALARM` is emitted to `AndroidManifest.xml` during Android prebuild), `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/lib/localRemindersCore.ts`, `apps/mobile/src/lib/localRemindersCore.test.ts`, `apps/mobile/src/lib/localReminders.ts`, `apps/mobile/src/lib/localReminders.web.ts`.
  - **Interfaces:** `ExactAlarmPermissionStatus`, `mapExactAlarmPermissionStatus`, `shouldForceRescheduleForExactAlarmChange`, `UpcomingScheduledReminders`, `selectUpcomingScheduledReminders`, `formatScheduledReminderTime`, `diffScheduledReminders(..., options?: { forceReschedule?: boolean })`, `isAndroidExactAlarmGated`, `getExactAlarmPermissionStatus`, `requestExactAlarmPermission`, `getScheduledManagedReminders`, `subscribeRemindersReconciled`.
- [x] **Slice 2 — Exact Timing & Upcoming Scheduled Reminders UI (`apps/mobile`):**
  - **Files:** `apps/mobile/src/features/settings/RemindersSettingsCard.tsx`.
  - **Interfaces:** Android Exact Timing permission row in `RemindersSettingsCard`, plus `Upcoming Scheduled` card displaying live OS-queued reminders.

## Shipped

- Declared `android.permission.SCHEDULE_EXACT_ALARM` in `apps/mobile/app.json` (emitted into `AndroidManifest.xml` during Android prebuild) so `expo-notifications` upgrades from inexact `setAndAllowWhileIdle()` to exact `setExactAndAllowWhileIdle()` alarms on Android 12+ once granted.
- Added pure helpers and 12 passing unit tests in `apps/mobile/src/lib/localRemindersCore.ts` and `localRemindersCore.test.ts` (`mapExactAlarmPermissionStatus`, `shouldForceRescheduleForExactAlarmChange`, `diffScheduledReminders(..., { forceReschedule })`, `selectUpcomingScheduledReminders`, and DST/midnight-safe `formatScheduledReminderTime`).
- Updated `apps/mobile/src/lib/localReminders.ts`, `localReminders.web.ts`, and `apps/mobile/src/app/_layout.tsx` to expose `isAndroidExactAlarmGated`, `getExactAlarmPermissionStatus`, `requestExactAlarmPermission` (with structured `{ ok, status }` error handling), `getScheduledManagedReminders` (serialized behind `reconcileChain`), and `subscribeRemindersReconciled`, while persisting the last exact-alarm status in `AsyncStorage` (`diana.reminders.exactAlarmStatus.v1`) so any permission transition or post-upgrade grant automatically force-reschedules alarms on startup or foreground resume.
- Added the Android 12+ **Exact Timing (Android)** status/action row and the live **Upcoming Scheduled** reminders card (next 5 OS-queued reminders + overflow count) to `apps/mobile/src/features/settings/RemindersSettingsCard.tsx`.
