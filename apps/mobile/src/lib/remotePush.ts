import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import {
  AndroidImportance,
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  clearLastNotificationResponse,
  getDevicePushTokenAsync,
  getLastNotificationResponse,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
  type NotificationResponse,
} from "expo-notifications";
import {
  SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID,
  parseRemotePushPayloadData,
  type RemotePushPayloadData,
} from "@diana/contracts";
import { getAuthSessionSnapshot } from "@/lib/auth/authStore";
import { registerPushToken, unregisterPushToken } from "@/lib/pushNotificationsClient";
import {
  PUSH_TOKEN_FETCH_TIMEOUT_MS,
  PUSH_UNSUPPORTED_BACKOFF_MS,
  extractRemotePushTap,
  isInUnsupportedBackoff,
  isPushApiUnsupportedError,
  shouldSyncPushTokenRegistration,
  withTimeout,
  type RemotePushTapAction,
} from "@/lib/remotePushCore";
import { getSyncApiUrl, resolveAppVersion } from "@/lib/runtimeInfo";

export type { RemotePushTapAction };

const PUSH_REGISTRATION_STORAGE_KEY = "diana.push.registration.v1";
const PUSH_PERMISSION_PROMPTED_KEY = "diana.remotePush.permissionPrompted.v1";
const UNREGISTER_TIMEOUT_MS = 4_000;

type PersistedPushRegistration = {
  ownerId: string;
  token: string;
};

let socialChannelReady = false;
let unsupportedBackoffUntilMs: number | null = null;
let lastSyncedOwnerId: string | null = null;
let lastSyncedToken: string | null = null;
let lastSyncedAtMs: number | null = null;
let lastRegisteredTokenForCleanup: string | null = null;
let registrationEpoch = 0;
let pushOpQueue: Promise<void> = Promise.resolve();
let inFlightSyncPromise: Promise<void> | null = null;
const handledRemoteTapKeys = new Set<string>();

function isSupportedNativePlatform(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

function enqueuePushOp(task: () => Promise<void>): Promise<void> {
  const next = pushOpQueue.then(task, task);
  pushOpQueue = next.catch(() => {});
  return next;
}

async function hasPromptedForPushPermission(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(PUSH_PERMISSION_PROMPTED_KEY)) === "1";
  } catch {
    return true;
  }
}

async function markPushPermissionPrompted(): Promise<void> {
  try {
    await AsyncStorage.setItem(PUSH_PERMISSION_PROMPTED_KEY, "1");
  } catch {
    // Non-fatal persistence error.
  }
}

async function readPersistedPushRegistration(): Promise<PersistedPushRegistration | null> {
  try {
    const raw = await AsyncStorage.getItem(PUSH_REGISTRATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    const ownerId = typeof record.ownerId === "string" ? record.ownerId.trim() : "";
    const token = typeof record.token === "string" ? record.token.trim() : "";
    if (!ownerId || !token) return null;
    return { ownerId, token };
  } catch {
    return null;
  }
}

async function writePersistedPushRegistration(registration: PersistedPushRegistration): Promise<void> {
  try {
    await AsyncStorage.setItem(PUSH_REGISTRATION_STORAGE_KEY, JSON.stringify(registration));
  } catch {
    // Non-fatal persistence error.
  }
}

async function removePersistedPushRegistration(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PUSH_REGISTRATION_STORAGE_KEY);
  } catch {
    // Non-fatal persistence error.
  }
}

function resetInMemorySyncState(): void {
  lastSyncedOwnerId = null;
  lastSyncedToken = null;
  lastSyncedAtMs = null;
}

export async function clearPersistedPushTokenRegistration(): Promise<void> {
  registrationEpoch += 1;
  inFlightSyncPromise = null;
  resetInMemorySyncState();
  lastRegisteredTokenForCleanup = null;
  await removePersistedPushRegistration();
}

export async function ensureSocialNotificationsAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android" || socialChannelReady) return;
  try {
    await setNotificationChannelAsync(SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID, {
      name: "Friends & Shares",
      importance: AndroidImportance.HIGH,
      sound: "default",
    });
    socialChannelReady = true;
  } catch {
    // Non-fatal channel setup error.
  }
}

async function runPushTokenSync(epoch: number, tokenOverride?: string): Promise<void> {
  if (!isSupportedNativePlatform()) return;
  if (epoch !== registrationEpoch) return;
  if (isInUnsupportedBackoff(unsupportedBackoffUntilMs, Date.now())) return;

  try {
    const session = getAuthSessionSnapshot();
    const bearerToken = session.sessionToken?.trim() ?? "";
    const ownerId = session.user?.ownerId?.trim() ?? "";
    if (!bearerToken || !ownerId) return;

    let perms = await getPermissionsAsync();
    if (epoch !== registrationEpoch) return;

    let granted = perms.granted || perms.status === "granted";
    if (!granted) {
      if (perms.status === "undetermined" && perms.canAskAgain !== false) {
        const alreadyPrompted = await hasPromptedForPushPermission();
        if (epoch !== registrationEpoch) return;
        if (!alreadyPrompted) {
          await markPushPermissionPrompted();
          await ensureSocialNotificationsAndroidChannel();
          perms = await requestPermissionsAsync({
            ios: {
              allowAlert: true,
              allowSound: true,
              allowBadge: false,
            },
          });
          if (epoch !== registrationEpoch) return;
          granted = perms.granted || perms.status === "granted";
        }
      }
      if (!granted) return;
    }

    await ensureSocialNotificationsAndroidChannel();
    if (epoch !== registrationEpoch) return;

    let token = tokenOverride?.trim() ?? "";
    if (!token) {
      try {
        const devicePushToken = await withTimeout(getDevicePushTokenAsync(), PUSH_TOKEN_FETCH_TIMEOUT_MS);
        if (devicePushToken && typeof devicePushToken.data === "string") {
          token = devicePushToken.data.trim();
        }
      } catch {
        // Simulators/emulators without push entitlement throw here; treat as no-op.
        return;
      }
    }
    if (!token || epoch !== registrationEpoch) return;

    const nowMs = Date.now();
    if (
      !shouldSyncPushTokenRegistration({
        ownerId,
        token,
        lastSyncedOwnerId,
        lastSyncedToken,
        lastSyncedAtMs,
        nowMs,
      })
    ) {
      return;
    }

    const platform = Platform.OS === "ios" ? "ios" : "android";
    const apnsEnvironment = Platform.OS === "ios" ? (__DEV__ ? "sandbox" : "production") : undefined;
    const appVersion = resolveAppVersion();

    lastRegisteredTokenForCleanup = token;

    await registerPushToken(
      {
        apiUrl: getSyncApiUrl(),
        bearerToken,
      },
      {
        platform,
        token,
        ...(apnsEnvironment ? { apnsEnvironment } : {}),
        appVersion,
      },
    );

    if (epoch !== registrationEpoch) return;

    unsupportedBackoffUntilMs = null;
    lastSyncedOwnerId = ownerId;
    lastSyncedToken = token;
    lastSyncedAtMs = nowMs;
    await writePersistedPushRegistration({ ownerId, token });
  } catch (err) {
    if (isPushApiUnsupportedError(err)) {
      unsupportedBackoffUntilMs = Date.now() + PUSH_UNSUPPORTED_BACKOFF_MS;
    }
    // Non-fatal: never throw or crash UI on background push registration failure.
  }
}

function enqueuePushTokenSync(tokenOverride?: string): Promise<void> {
  if (!tokenOverride && inFlightSyncPromise) {
    return inFlightSyncPromise;
  }

  const epoch = registrationEpoch;
  const task = enqueuePushOp(() => runPushTokenSync(epoch, tokenOverride));

  if (!tokenOverride) {
    inFlightSyncPromise = task;
    void task.finally(() => {
      if (inFlightSyncPromise === task) {
        inFlightSyncPromise = null;
      }
    });
  }

  return task;
}

export function syncPushTokenRegistration(): Promise<void> {
  return enqueuePushTokenSync();
}

export async function unregisterCurrentPushToken(sessionOverride?: {
  apiUrl: string;
  bearerToken: string;
}): Promise<void> {
  // Bump epoch and clear in-flight sync immediately so any concurrent registration aborts
  // and sign-out/logout never blocks behind a slow or stuck token fetch.
  registrationEpoch += 1;
  inFlightSyncPromise = null;
  const capturedToken = lastSyncedToken ?? lastRegisteredTokenForCleanup ?? "";
  resetInMemorySyncState();
  lastRegisteredTokenForCleanup = null;

  const persisted = await readPersistedPushRegistration();
  const token = persisted?.token ?? capturedToken;
  const bearerToken = sessionOverride?.bearerToken?.trim() || getAuthSessionSnapshot().sessionToken?.trim() || "";
  const apiUrl = sessionOverride?.apiUrl?.trim() || getSyncApiUrl();

  await removePersistedPushRegistration();

  if (!token || !bearerToken) {
    return;
  }

  try {
    await unregisterPushToken(
      {
        apiUrl,
        bearerToken,
        timeoutMs: UNREGISTER_TIMEOUT_MS,
      },
      { token },
    );
  } catch {
    // Non-fatal: offline or transient network failure during sign-out; next sign-in reassigns the token.
  }
}

export type SubscribeRemotePushOptions = {
  onTap: (tap: RemotePushTapAction) => void;
  onForegroundReceive?: (payload: RemotePushPayloadData) => void;
};

export function subscribeRemotePushNotifications(options: SubscribeRemotePushOptions): () => void {
  if (!isSupportedNativePlatform()) {
    return () => {};
  }

  const handleResponse = (response: NotificationResponse | null) => {
    if (!response) return;
    const tap = extractRemotePushTap(response.notification.request.content.data);
    if (!tap) return;

    const id = response.notification.request.identifier ?? "";
    const action = response.actionIdentifier ?? "";
    const date =
      typeof response.notification.date === "number" && Number.isFinite(response.notification.date)
        ? response.notification.date
        : 0;
    const dedupeKey = `${id}:${action}:${date}`;
    if (handledRemoteTapKeys.has(dedupeKey)) return;
    handledRemoteTapKeys.add(dedupeKey);
    if (handledRemoteTapKeys.size > 64) {
      handledRemoteTapKeys.clear();
      handledRemoteTapKeys.add(dedupeKey);
    }

    try {
      clearLastNotificationResponse();
    } catch {
      // Ignore if unsupported.
    }

    options.onTap(tap);
  };

  try {
    handleResponse(getLastNotificationResponse());
  } catch {
    // Ignore cold-start read failure.
  }

  const receivedSub = addNotificationReceivedListener((notification) => {
    const payload = parseRemotePushPayloadData(notification.request.content.data);
    if (!payload) return;
    options.onForegroundReceive?.(payload);
  });

  const responseSub = addNotificationResponseReceivedListener((response) => {
    handleResponse(response);
  });

  const tokenSub = addPushTokenListener((deviceToken) => {
    const nextToken = typeof deviceToken.data === "string" ? deviceToken.data.trim() : "";
    void enqueuePushTokenSync(nextToken || undefined);
  });

  return () => {
    receivedSub.remove();
    responseSub.remove();
    tokenSub.remove();
  };
}
