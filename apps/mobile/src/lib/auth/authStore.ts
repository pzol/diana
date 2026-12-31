import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import {
  AuthExchangeResponseSchema,
  type AppleAuthExchangeRequest,
  type AuthUser,
  type DeleteAccountResponse,
  type GoogleAuthExchangeRequest,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import {
  applyAuthSessionToSync,
  clearAuthSessionFromSync,
  getSyncApiUrl,
  getSyncDeviceId,
  getSyncOwnerId,
  getSyncPlatform,
  initMobileSync,
  pullSyncIfNewer,
  resetSyncForAccountDeletion,
  triggerSyncNow,
} from "@/lib/sync/syncClient";
import { resetAiCreditsCache } from "@/lib/aiFoodClient";
import { dianaApiFetch } from "@/lib/dianaApiFetch";
import { cancelAllManagedReminders } from "@/lib/localReminders";
import { clearPersistedPushTokenRegistration, unregisterCurrentPushToken } from "@/lib/remotePush";
import { activityStoreActions } from "@/store/activityStore";
import { applyPulledSyncRecords, foodLogActions, resetLocalFoodLogForAccountDeletion } from "@/store/foodLogStore";
import { resetFriendsState } from "@/store/friendsStore";
import { resetNotificationsState } from "@/store/notificationsStore";
import { remindersStoreActions } from "@/store/remindersStore";
import { sharedShoppingActions } from "@/store/sharedShoppingStore";
import { shoppingListActions } from "@/store/shoppingListStore";
import { weeklyCheckInStoreActions } from "@/store/weeklyCheckInStore";
import {
  buildAppleExchangeRequest,
  buildAuthExchangeHeaders,
  checkReauthOwnerMismatch,
  formatAppleFullName,
  formatAuthExchangeError,
  getAuthDisplayLabel,
  parseStoredAuthSession,
  type AppleIdentityTokenInput,
  type StoredAuthSession,
} from "./authHelpers";
import { executeDeleteAccount, runAccountDeletionWipe, type AccountDeletionWipeDeps } from "./deleteAccountCore";

export { formatAppleFullName, getAuthDisplayLabel };

export const AUTH_SESSION_STORAGE_KEY = "diana.auth.session.v1";
export const PENDING_ACCOUNT_WIPE_KEY = "diana.auth.pendingWipe.v1";
export const DELETE_ATTEMPTED_KEY = "diana.auth.deleteAttempted.v1";
const LEGACY_WEEK_PLAN_STORAGE_KEY = "diana.weekPlans.v1";

export type AuthSessionState = {
  loading: boolean;
  user: AuthUser | null;
  sessionToken: string | null;
  expiresAt: string | null;
};

export type GoogleAuthClientIds = {
  webClientId?: string;
  androidClientId?: string;
  iosClientId?: string;
};

let authState: AuthSessionState = {
  loading: true,
  user: null,
  sessionToken: null,
  expiresAt: null,
};

const listeners = new Set<() => void>();
let hydratePromise: Promise<void> | null = null;

function setAuthState(next: AuthSessionState): void {
  authState = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getGoogleAuthClientIds(): GoogleAuthClientIds {
  const extra = Constants.expoConfig?.extra as
    | {
        googleWebClientId?: string;
        googleAndroidClientId?: string;
        googleIosClientId?: string;
      }
    | undefined;

  const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || extra?.googleWebClientId?.trim();
  const androidClientId =
    process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID?.trim() || extra?.googleAndroidClientId?.trim();
  const iosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() || extra?.googleIosClientId?.trim();

  return {
    ...(webClientId ? { webClientId } : {}),
    ...(androidClientId ? { androidClientId } : {}),
    ...(iosClientId ? { iosClientId } : {}),
  };
}

function makeAccountDeletionWipeDeps(): AccountDeletionWipeDeps {
  return {
    markPendingWipe: () => AsyncStorage.setItem(PENDING_ACCOUNT_WIPE_KEY, "1"),
    clearAuthSession: async () => {
      await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      setAuthState({
        loading: false,
        user: null,
        sessionToken: null,
        expiresAt: null,
      });
    },
    resetSync: () => resetSyncForAccountDeletion(),
    resetFoodLog: () => resetLocalFoodLogForAccountDeletion(),
    resetLegacyWeekPlans: () => AsyncStorage.removeItem(LEGACY_WEEK_PLAN_STORAGE_KEY),
    resetShoppingLists: () => shoppingListActions.clear({ throwOnError: true }),
    resetSharedShopping: () => sharedShoppingActions.clear({ throwOnError: true }),
    resetFriends: async () => {
      await resetFriendsState();
      resetNotificationsState();
      await clearPersistedPushTokenRegistration();
    },
    resetActivity: () => activityStoreActions.clear({ throwOnError: true }),
    resetWeeklyCheckIn: () => weeklyCheckInStoreActions.clear({ throwOnError: true }),
    resetReminders: async () => {
      await remindersStoreActions.clear({ throwOnError: true });
      await cancelAllManagedReminders({ throwOnError: true });
    },
    resetAiCredits: () => resetAiCreditsCache(),
    clearDeleteAttempted: () => AsyncStorage.removeItem(DELETE_ATTEMPTED_KEY),
    clearPendingWipe: () => AsyncStorage.removeItem(PENDING_ACCOUNT_WIPE_KEY),
  };
}

export async function completePendingAccountWipeIfNeeded(): Promise<boolean> {
  const pending = await AsyncStorage.getItem(PENDING_ACCOUNT_WIPE_KEY);
  if (pending !== "1") return false;
  await runAccountDeletionWipe(makeAccountDeletionWipeDeps());
  return true;
}

export async function eraseLocalDeviceDataAfterAccountDeletion(): Promise<void> {
  await runAccountDeletionWipe(makeAccountDeletionWipeDeps());
}

export function hydrateAuthSession(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const wiped = await completePendingAccountWipeIfNeeded();
      if (wiped) {
        setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
        return;
      }

      const raw = await AsyncStorage.getItem(AUTH_SESSION_STORAGE_KEY);
      if (!raw) {
        setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
        return;
      }

      const session = parseStoredAuthSession(raw);
      if (!session) {
        await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY).catch(() => {});
        setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
        return;
      }

      setAuthState({
        loading: false,
        user: session.user,
        sessionToken: session.sessionToken,
        expiresAt: session.expiresAt,
      });
      await applyAuthSessionToSync(session.user.ownerId, session.sessionToken);
    } catch {
      setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
    }
  })();
  return hydratePromise;
}

async function exchangeProviderToken(
  path: "/api/auth/google" | "/api/auth/apple",
  body: GoogleAuthExchangeRequest | AppleAuthExchangeRequest,
  mode: "signin" | "link" = "signin",
): Promise<AuthUser> {
  const res = await dianaApiFetch(`${getSyncApiUrl()}${path}`, {
    method: "POST",
    headers: buildAuthExchangeHeaders(authState.sessionToken, { includeSessionAuth: mode === "link" }),
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const rawError = await res.text().catch(() => "");
    throw new Error(formatAuthExchangeError(res.status, rawError));
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error("Invalid auth response from server.");
  }

  const parsed = AuthExchangeResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error("Unexpected auth response format from server.");
  }

  const mismatchError = checkReauthOwnerMismatch(authState.user?.ownerId ?? null, parsed.data.user.ownerId, mode);
  if (mismatchError) {
    throw new Error(mismatchError);
  }

  const session: StoredAuthSession = {
    sessionToken: parsed.data.sessionToken,
    expiresAt: parsed.data.expiresAt,
    user: parsed.data.user,
  };

  await AsyncStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
  await AsyncStorage.removeItem(DELETE_ATTEMPTED_KEY).catch(() => {});
  track("auth_sign_in", { provider: path === "/api/auth/apple" ? "apple" : "google" });
  setAuthState({
    loading: false,
    user: session.user,
    sessionToken: session.sessionToken,
    expiresAt: session.expiresAt,
  });

  await applyAuthSessionToSync(session.user.ownerId, session.sessionToken);
  await pullSyncIfNewer(applyPulledSyncRecords, { force: true });
  await triggerSyncNow();

  return session.user;
}

export async function exchangeGoogleIdToken(
  idToken: string,
  options?: { mode?: "signin" | "link" },
): Promise<AuthUser> {
  await completePendingAccountWipeIfNeeded();
  await initMobileSync();

  const body: GoogleAuthExchangeRequest = {
    idToken,
    currentOwnerId: getSyncOwnerId(),
    deviceId: getSyncDeviceId(),
    platform: getSyncPlatform(),
  };

  return exchangeProviderToken("/api/auth/google", body, options?.mode ?? "signin");
}

export async function exchangeAppleIdentityToken(
  input: AppleIdentityTokenInput,
  options?: { mode?: "signin" | "link" },
): Promise<AuthUser> {
  await completePendingAccountWipeIfNeeded();
  await initMobileSync();

  const body = buildAppleExchangeRequest(input, {
    currentOwnerId: getSyncOwnerId(),
    deviceId: getSyncDeviceId(),
    platform: getSyncPlatform(),
  });

  return exchangeProviderToken("/api/auth/apple", body, options?.mode ?? "signin");
}

export async function signOutAccount(): Promise<void> {
  const token = authState.sessionToken;
  const apiUrl = getSyncApiUrl();

  // Clear local session state immediately so sign-out never blocks on network availability.
  await Promise.all([
    AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY).catch(() => {}),
    AsyncStorage.removeItem(DELETE_ATTEMPTED_KEY).catch(() => {}),
  ]);
  setAuthState({
    loading: false,
    user: null,
    sessionToken: null,
    expiresAt: null,
  });
  clearAuthSessionFromSync();
  void sharedShoppingActions.clear();
  void resetFriendsState();
  resetNotificationsState();
  foodLogActions.setLeaderboardSettings({ optIn: false, alias: "" });

  if (token) {
    // Unregister the device push token BEFORE revoking the session so the bearer token is still valid.
    void (async () => {
      await unregisterCurrentPushToken({ apiUrl, bearerToken: token }).catch(() => {});
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        await dianaApiFetch(`${apiUrl}/api/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
      } catch {
        // Non-fatal background logout error.
      } finally {
        clearTimeout(timer);
      }
    })();
  } else {
    void clearPersistedPushTokenRegistration();
  }
}

export async function deleteAccount(): Promise<DeleteAccountResponse> {
  return executeDeleteAccount({
    sessionToken: authState.sessionToken,
    apiUrl: getSyncApiUrl(),
    wasDeleteAttempted: async () => (await AsyncStorage.getItem(DELETE_ATTEMPTED_KEY).catch(() => null)) === "1",
    markDeleteAttempted: () => AsyncStorage.setItem(DELETE_ATTEMPTED_KEY, "1"),
    ...makeAccountDeletionWipeDeps(),
  });
}

export function getAuthSessionSnapshot(): AuthSessionState {
  return authState;
}

export function useAuthSession(): AuthSessionState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getAuthSessionSnapshot,
    getAuthSessionSnapshot,
  );
}
