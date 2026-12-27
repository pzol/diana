import {
  REMINDER_ID_PREFIX,
  ReminderRouteSchema,
  shiftDateKey,
  toDateKey,
  type PlannedReminder,
  type ReminderRoute,
} from "@diana/contracts";

export type NotificationPermissionStatus = "granted" | "undetermined" | "denied" | "unavailable";

export type ExactAlarmPermissionStatus = "granted" | "denied";

export type RawPermissionResponse = {
  granted?: boolean;
  status?: string;
  canAskAgain?: boolean;
};

/**
 * Maps Expo's notification permission response to Diana's UI status.
 * On fresh Android 13+ installs, Expo reports `{ status: "denied", canAskAgain: true }`
 * before the first runtime prompt; map that to `"undetermined"` so the user sees
 * "Enable Notifications" and gets prompted properly.
 */
export function mapPermissionStatus(response: RawPermissionResponse): NotificationPermissionStatus {
  if (response.granted === true || response.status === "granted") {
    return "granted";
  }
  if (response.status === "denied") {
    return response.canAskAgain === true ? "undetermined" : "denied";
  }
  return "undetermined";
}

export function mapExactAlarmPermissionStatus(response: RawPermissionResponse): ExactAlarmPermissionStatus {
  return response.granted === true || response.status === "granted" ? "granted" : "denied";
}

export function shouldForceRescheduleForExactAlarmChange(
  previousStatus: ExactAlarmPermissionStatus | null,
  currentStatus: ExactAlarmPermissionStatus,
): boolean {
  if (previousStatus === null) {
    return currentStatus === "granted";
  }
  return previousStatus !== currentStatus;
}

export type ScheduledReminderDescriptor = {
  identifier: string;
  title: string | null;
  body: string | null;
  triggerAtIso: string | null;
};

export type ReminderScheduleDiff = {
  toCancel: string[];
  toSchedule: PlannedReminder[];
};

export function diffScheduledReminders(
  existing: readonly ScheduledReminderDescriptor[],
  planned: readonly PlannedReminder[],
  nowMs: number,
  options?: { forceReschedule?: boolean },
): ReminderScheduleDiff {
  const existingManaged = new Map<string, ScheduledReminderDescriptor>();
  for (const item of existing) {
    if (item.identifier.startsWith(REMINDER_ID_PREFIX)) {
      existingManaged.set(item.identifier, item);
    }
  }

  const desired = new Map<string, PlannedReminder>();
  for (const item of planned) {
    if (!item.id.startsWith(REMINDER_ID_PREFIX)) continue;
    const triggerMs = Date.parse(item.triggerAtIso);
    if (!Number.isFinite(triggerMs) || triggerMs <= nowMs) continue;
    desired.set(item.id, item);
  }

  const forceReschedule = options?.forceReschedule === true;
  const toCancel: string[] = [];
  const toSchedule: PlannedReminder[] = [];

  for (const [id, current] of existingManaged.entries()) {
    const next = desired.get(id);
    if (!next) {
      toCancel.push(id);
      continue;
    }
    const unchanged =
      !forceReschedule &&
      current.title === next.title &&
      current.body === next.body &&
      current.triggerAtIso === next.triggerAtIso;
    if (!unchanged) {
      toCancel.push(id);
      toSchedule.push(next);
    }
  }

  for (const [id, next] of desired.entries()) {
    if (!existingManaged.has(id)) {
      toSchedule.push(next);
    }
  }

  return { toCancel, toSchedule };
}

export type UpcomingScheduledReminder = {
  identifier: string;
  title: string;
  triggerAtIso: string;
};

export type UpcomingScheduledReminders = {
  items: UpcomingScheduledReminder[];
  totalCount: number;
};

export function selectUpcomingScheduledReminders(
  existing: readonly ScheduledReminderDescriptor[],
  nowMs: number,
  limit = 5,
): UpcomingScheduledReminders {
  const upcoming: { triggerMs: number; item: UpcomingScheduledReminder }[] = [];
  for (const item of existing) {
    if (!item.identifier.startsWith(REMINDER_ID_PREFIX)) continue;
    if (!item.triggerAtIso) continue;
    const triggerMs = Date.parse(item.triggerAtIso);
    if (!Number.isFinite(triggerMs) || triggerMs <= nowMs) continue;
    upcoming.push({
      triggerMs,
      item: {
        identifier: item.identifier,
        title: item.title?.trim() || "Scheduled reminder",
        triggerAtIso: item.triggerAtIso,
      },
    });
  }

  upcoming.sort((a, b) => a.triggerMs - b.triggerMs || a.item.identifier.localeCompare(b.item.identifier));

  return {
    items: upcoming.slice(0, Math.max(0, limit)).map((entry) => entry.item),
    totalCount: upcoming.length,
  };
}

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function formatScheduledReminderTime(triggerAtIso: string, now: Date): string {
  const triggerMs = Date.parse(triggerAtIso);
  if (!Number.isFinite(triggerMs)) return "";
  const trigger = new Date(triggerMs);

  const todayKey = toDateKey(now);
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const triggerKey = toDateKey(trigger);

  let dayLabel: string;
  if (triggerKey === todayKey) {
    dayLabel = "Today";
  } else if (triggerKey === tomorrowKey) {
    dayLabel = "Tomorrow";
  } else {
    dayLabel = SHORT_WEEKDAYS[trigger.getDay()] ?? "";
  }

  const hh = String(trigger.getHours()).padStart(2, "0");
  const mm = String(trigger.getMinutes()).padStart(2, "0");
  return `${dayLabel} ${hh}:${mm}`;
}

export type RawNotificationTap = {
  identifier?: string;
  actionIdentifier?: string;
  date?: number;
  data?: unknown;
};

export function extractReminderTap(
  tap: RawNotificationTap | null | undefined,
): { route: ReminderRoute; dedupeKey: string } | null {
  if (!tap || !tap.data || typeof tap.data !== "object") return null;
  const record = tap.data as Record<string, unknown>;
  if (record.dianaReminder !== true) return null;
  const parsed = ReminderRouteSchema.safeParse(record.route);
  if (!parsed.success) return null;

  const id = tap.identifier ?? "";
  const action = tap.actionIdentifier ?? "";
  const timestamp = typeof tap.date === "number" && Number.isFinite(tap.date) ? tap.date : 0;
  return {
    route: parsed.data,
    dedupeKey: `${id}:${action}:${timestamp}`,
  };
}
