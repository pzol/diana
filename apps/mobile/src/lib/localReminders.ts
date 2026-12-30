import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking, Platform } from "react-native";
import {
  AndroidImportance,
  SchedulableTriggerInputTypes,
  addNotificationResponseReceivedListener,
  cancelScheduledNotificationAsync,
  clearLastNotificationResponse,
  getAllScheduledNotificationsAsync,
  getExactAlarmPermissionsAsync,
  getLastNotificationResponse,
  getPermissionsAsync,
  requestExactAlarmPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type NotificationRequest,
  type NotificationResponse,
} from "expo-notifications";
import { REMINDER_ID_PREFIX, type PlannedReminder, type ReminderRoute } from "@diana/contracts";
import {
  diffScheduledReminders,
  extractReminderTap,
  mapExactAlarmPermissionStatus,
  mapPermissionStatus,
  shouldForceRescheduleForExactAlarmChange,
  type ExactAlarmPermissionStatus,
  type NotificationPermissionStatus,
  type ScheduledReminderDescriptor,
} from "./localRemindersCore";
import { shouldShowForegroundBannerForNotificationData } from "./remotePushCore";

export type { ExactAlarmPermissionStatus, NotificationPermissionStatus };

export const REMINDERS_ANDROID_CHANNEL_ID = "diana-smart-reminders";
const EXACT_ALARM_STATUS_STORAGE_KEY = "diana.reminders.exactAlarmStatus.v1";

let reconcileChain: Promise<void> = Promise.resolve();
let androidChannelReady = false;
let notificationHandlerConfigured = false;
const handledTapKeys = new Set<string>();
const reconciledListeners = new Set<() => void>();

function notifyRemindersReconciled(): void {
  for (const listener of reconciledListeners) {
    try {
      listener();
    } catch {
      // Non-fatal listener error.
    }
  }
}

export function subscribeRemindersReconciled(listener: () => void): () => void {
  reconciledListeners.add(listener);
  return () => {
    reconciledListeners.delete(listener);
  };
}

function ensureNotificationHandler(): void {
  if (notificationHandlerConfigured) return;
  notificationHandlerConfigured = true;
  try {
    setNotificationHandler({
      handleNotification: async (notification) => {
        const showForegroundBanner = shouldShowForegroundBannerForNotificationData(notification.request.content.data);
        return {
          shouldPlaySound: false,
          shouldSetBadge: false,
          shouldShowBanner: showForegroundBanner,
          shouldShowList: showForegroundBanner,
        };
      },
    });
  } catch {
    // Non-fatal on unsupported environments.
  }
}

async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android" || androidChannelReady) return;
  try {
    await setNotificationChannelAsync(REMINDERS_ANDROID_CHANNEL_ID, {
      name: "Smart Reminders",
      importance: AndroidImportance.DEFAULT,
      vibrationPattern: [0, 150],
      sound: "default",
    });
    androidChannelReady = true;
  } catch {
    // Non-fatal channel setup error.
  }
}

export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  try {
    const perms = await getPermissionsAsync();
    return mapPermissionStatus(perms);
  } catch {
    return "unavailable";
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  try {
    await ensureAndroidChannel();
    const perms = await requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowSound: true,
        allowBadge: false,
      },
    });
    return mapPermissionStatus(perms);
  } catch {
    return "unavailable";
  }
}

export async function openNotificationSystemSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // Ignore if system settings cannot be opened.
  }
}

export function isAndroidExactAlarmGated(): boolean {
  if (Platform.OS !== "android") return false;
  if (typeof Platform.Version === "number" && Platform.Version < 31) return false;
  return true;
}

export async function getExactAlarmPermissionStatus(): Promise<ExactAlarmPermissionStatus> {
  if (!isAndroidExactAlarmGated()) return "granted";
  try {
    const perms = await getExactAlarmPermissionsAsync();
    return mapExactAlarmPermissionStatus(perms);
  } catch {
    return "denied";
  }
}

export type ExactAlarmRequestResult = {
  ok: boolean;
  status: ExactAlarmPermissionStatus;
};

export async function requestExactAlarmPermission(): Promise<ExactAlarmRequestResult> {
  if (!isAndroidExactAlarmGated()) return { ok: true, status: "granted" };
  try {
    const perms = await requestExactAlarmPermissionsAsync();
    return { ok: true, status: mapExactAlarmPermissionStatus(perms) };
  } catch {
    const status = await getExactAlarmPermissionStatus();
    return { ok: false, status };
  }
}

async function readPersistedExactAlarmStatus(): Promise<ExactAlarmPermissionStatus | null> {
  try {
    const raw = await AsyncStorage.getItem(EXACT_ALARM_STATUS_STORAGE_KEY);
    return raw === "granted" || raw === "denied" ? raw : null;
  } catch {
    return null;
  }
}

async function writePersistedExactAlarmStatus(status: ExactAlarmPermissionStatus): Promise<void> {
  try {
    await AsyncStorage.setItem(EXACT_ALARM_STATUS_STORAGE_KEY, status);
  } catch {
    // Non-fatal persistence error.
  }
}

function toScheduledDescriptor(req: NotificationRequest): ScheduledReminderDescriptor {
  const data = req.content.data as Record<string, unknown> | undefined;
  const triggerAtIso = typeof data?.triggerAtIso === "string" ? data.triggerAtIso : null;
  return {
    identifier: req.identifier,
    title: req.content.title ?? null,
    body: req.content.body ?? null,
    triggerAtIso,
  };
}

export async function getScheduledManagedReminders(): Promise<ScheduledReminderDescriptor[]> {
  await reconcileChain.catch(() => {});
  try {
    const scheduled = await getAllScheduledNotificationsAsync();
    return scheduled.map(toScheduledDescriptor);
  } catch {
    return [];
  }
}

async function cancelManagedRemindersInternal(options?: { throwOnError?: boolean }): Promise<void> {
  const scheduled = await getAllScheduledNotificationsAsync();
  const managedIds = scheduled.map((item) => item.identifier).filter((id) => id.startsWith(REMINDER_ID_PREFIX));

  for (const id of managedIds) {
    if (options?.throwOnError) {
      await cancelScheduledNotificationAsync(id);
    } else {
      await cancelScheduledNotificationAsync(id).catch(() => {});
    }
  }
  await AsyncStorage.removeItem(EXACT_ALARM_STATUS_STORAGE_KEY).catch(() => {});
}

export function cancelAllManagedReminders(options?: { throwOnError?: boolean }): Promise<void> {
  const task = reconcileChain.then(async () => {
    await cancelManagedRemindersInternal(options);
    notifyRemindersReconciled();
  });
  // Keep reconcileChain healthy even if this caller asked to propagate errors.
  reconcileChain = task.catch(() => {});
  return options?.throwOnError ? task : reconcileChain;
}

export function reconcileLocalReminders(planned: readonly PlannedReminder[]): Promise<void> {
  ensureNotificationHandler();
  const snapshot = [...planned];

  reconcileChain = reconcileChain
    .then(async () => {
      const status = snapshot.length > 0 ? await getNotificationPermissionStatus() : "denied";
      const effectivePlan = status === "granted" ? snapshot : [];

      let currentExactStatus: ExactAlarmPermissionStatus | null = null;
      let exactAlarmChanged = false;
      if (isAndroidExactAlarmGated()) {
        const [previousExactStatus, nextExactStatus] = await Promise.all([
          readPersistedExactAlarmStatus(),
          getExactAlarmPermissionStatus(),
        ]);
        currentExactStatus = nextExactStatus;
        exactAlarmChanged = shouldForceRescheduleForExactAlarmChange(previousExactStatus, nextExactStatus);
      }

      const scheduled = await getAllScheduledNotificationsAsync();
      const existing = scheduled.map(toScheduledDescriptor);
      const { toCancel, toSchedule } = diffScheduledReminders(existing, effectivePlan, Date.now(), {
        forceReschedule: exactAlarmChanged,
      });

      for (const id of toCancel) {
        await cancelScheduledNotificationAsync(id).catch(() => {});
      }

      if (toSchedule.length > 0) {
        await ensureAndroidChannel();

        for (const item of toSchedule) {
          const triggerDate = new Date(item.triggerAtIso);
          if (!Number.isFinite(triggerDate.getTime()) || triggerDate.getTime() <= Date.now()) continue;

          await scheduleNotificationAsync({
            identifier: item.id,
            content: {
              title: item.title,
              body: item.body,
              sound: "default",
              data: {
                dianaReminder: true,
                kind: item.kind,
                route: item.route,
                triggerAtIso: item.triggerAtIso,
              },
            },
            trigger: {
              type: SchedulableTriggerInputTypes.DATE,
              date: triggerDate,
              ...(Platform.OS === "android" ? { channelId: REMINDERS_ANDROID_CHANNEL_ID } : {}),
            },
          }).catch(() => {
            // Catch per item so one failure never drops the rest of the schedule.
          });
        }
      }

      if (currentExactStatus !== null) {
        await writePersistedExactAlarmStatus(currentExactStatus);
      }
      notifyRemindersReconciled();
    })
    .catch(() => {
      // Non-fatal scheduling error; never crash or block UI.
    });

  return reconcileChain;
}

export type TestReminderResult = { ok: true } | { ok: false; reason: "denied" | "unavailable" | "error" };

const TEST_REMINDER_ID = "diana.test-reminder";

export async function sendTestLocalReminder(): Promise<TestReminderResult> {
  ensureNotificationHandler();
  try {
    let status = await getNotificationPermissionStatus();
    if (status === "undetermined") {
      status = await requestNotificationPermission();
    }
    if (status === "unavailable") {
      return { ok: false, reason: "unavailable" };
    }
    if (status !== "granted") {
      return { ok: false, reason: "denied" };
    }

    await ensureAndroidChannel();
    await cancelScheduledNotificationAsync(TEST_REMINDER_ID).catch(() => {});

    const triggerDate = new Date(Date.now() + 2000);
    await scheduleNotificationAsync({
      identifier: TEST_REMINDER_ID,
      content: {
        title: "Diana test notification",
        body: "Local reminders are working on this device. Tap to open your Food Log.",
        sound: "default",
        data: {
          dianaReminder: true,
          kind: "test",
          route: "/food-log",
          triggerAtIso: triggerDate.toISOString(),
        },
      },
      trigger: {
        type: SchedulableTriggerInputTypes.DATE,
        date: triggerDate,
        ...(Platform.OS === "android" ? { channelId: REMINDERS_ANDROID_CHANNEL_ID } : {}),
      },
    });
    return { ok: true };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export function subscribeReminderTap(onRoute: (route: ReminderRoute) => void): () => void {
  ensureNotificationHandler();

  const handleResponse = (response: NotificationResponse | null) => {
    if (!response) return;
    const tap = extractReminderTap({
      identifier: response.notification.request.identifier,
      actionIdentifier: response.actionIdentifier,
      date: response.notification.date,
      data: response.notification.request.content.data,
    });
    if (!tap) return;
    if (handledTapKeys.has(tap.dedupeKey)) return;
    handledTapKeys.add(tap.dedupeKey);
    if (handledTapKeys.size > 32) {
      handledTapKeys.clear();
      handledTapKeys.add(tap.dedupeKey);
    }
    try {
      clearLastNotificationResponse();
    } catch {
      // Ignore if unsupported.
    }
    onRoute(tap.route);
  };

  try {
    handleResponse(getLastNotificationResponse());
  } catch {
    // Ignore cold-start read failure.
  }

  const sub = addNotificationResponseReceivedListener((response) => {
    handleResponse(response);
  });

  return () => {
    sub.remove();
  };
}
