import type { PlannedReminder, ReminderRoute } from "@diana/contracts";
import type {
  ExactAlarmPermissionStatus,
  NotificationPermissionStatus,
  ScheduledReminderDescriptor,
} from "./localRemindersCore";

export type { ExactAlarmPermissionStatus, NotificationPermissionStatus };

export type ExactAlarmRequestResult = {
  ok: boolean;
  status: ExactAlarmPermissionStatus;
};

export function isAndroidExactAlarmGated(): boolean {
  return false;
}

export function subscribeRemindersReconciled(_listener: () => void): () => void {
  return () => {};
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  return "unavailable";
}

export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  return "unavailable";
}

export async function openNotificationSystemSettings(): Promise<void> {}

export async function getExactAlarmPermissionStatus(): Promise<ExactAlarmPermissionStatus> {
  return "granted";
}

export async function requestExactAlarmPermission(): Promise<ExactAlarmRequestResult> {
  return { ok: true, status: "granted" };
}

export async function getScheduledManagedReminders(): Promise<ScheduledReminderDescriptor[]> {
  return [];
}

export async function cancelAllManagedReminders(_options?: { throwOnError?: boolean }): Promise<void> {}

export async function reconcileLocalReminders(_planned: readonly PlannedReminder[]): Promise<void> {}

export type TestReminderResult = { ok: true } | { ok: false; reason: "denied" | "unavailable" | "error" };

export async function sendTestLocalReminder(): Promise<TestReminderResult> {
  return { ok: false, reason: "unavailable" };
}

export function subscribeReminderTap(_onRoute: (route: ReminderRoute) => void): () => void {
  return () => {};
}
