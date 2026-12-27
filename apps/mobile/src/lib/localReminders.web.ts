import type { PlannedReminder, ReminderRoute } from "@diana/contracts";
import type { NotificationPermissionStatus } from "./localRemindersCore";

export type { NotificationPermissionStatus };

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  return "unavailable";
}

export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  return "unavailable";
}

export async function openNotificationSystemSettings(): Promise<void> {}

export async function cancelAllManagedReminders(_options?: { throwOnError?: boolean }): Promise<void> {}

export async function reconcileLocalReminders(_planned: readonly PlannedReminder[]): Promise<void> {}

export type TestReminderResult = { ok: true } | { ok: false; reason: "denied" | "unavailable" | "error" };

export async function sendTestLocalReminder(): Promise<TestReminderResult> {
  return { ok: false, reason: "unavailable" };
}

export function subscribeReminderTap(_onRoute: (route: ReminderRoute) => void): () => void {
  return () => {};
}
