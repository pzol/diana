---
id: 0117-mobile-android-exact-reminder-delivery
title: Exact-alarm delivery and scheduled reminder visibility on Android
status: spec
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
