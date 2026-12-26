import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import {
  AuthUserSchema,
  GoogleAuthExchangeResponseSchema,
  type AuthUser,
  type GoogleAuthExchangeRequest,
} from "@diana/contracts";
import { z } from "zod";
import {
  applyAuthSessionToSync,
  clearAuthSessionFromSync,
  getSyncApiUrl,
  getSyncDeviceId,
  getSyncOwnerId,
  getSyncPlatform,
  initMobileSync,
  pullSyncIfNewer,
  triggerSyncNow,
} from "@/lib/sync/syncClient";
import { applyPulledSyncRecords } from "@/store/foodLogStore";

export const AUTH_SESSION_STORAGE_KEY = "diana.auth.session.v1";

const StoredAuthSessionSchema = z.object({
  sessionToken: z.string().min(16).max(256),
  expiresAt: z.string().min(1).max(64),
  user: AuthUserSchema,
});
type StoredAuthSession = z.infer<typeof StoredAuthSessionSchema>;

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

function isExpired(expiresAt: string): boolean {
  const parsed = Date.parse(expiresAt);
  return !Number.isFinite(parsed) || parsed <= Date.now();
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

export function hydrateAuthSession(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(AUTH_SESSION_STORAGE_KEY);
      if (!raw) {
        setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
        return;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        parsedJson = null;
      }

      const parsed = StoredAuthSessionSchema.safeParse(parsedJson);
      if (!parsed.success || isExpired(parsed.data.expiresAt)) {
        await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY).catch(() => {});
        setAuthState({ loading: false, user: null, sessionToken: null, expiresAt: null });
        return;
      }

      const session = parsed.data;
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

export async function exchangeGoogleIdToken(idToken: string): Promise<AuthUser> {
  await initMobileSync();

  const body: GoogleAuthExchangeRequest = {
    idToken,
    currentOwnerId: getSyncOwnerId(),
    deviceId: getSyncDeviceId(),
    platform: getSyncPlatform(),
  };

  const res = await fetch(`${getSyncApiUrl()}/api/auth/google`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let detail = "";
    try {
      const errJson = (await res.json()) as { error?: unknown; message?: unknown };
      if (typeof errJson.error === "string" && errJson.error.trim()) {
        detail = errJson.error.trim();
      } else if (typeof errJson.message === "string" && errJson.message.trim()) {
        detail = errJson.message.trim();
      }
    } catch {
      detail = (await res.text().catch(() => "")).trim();
    }
    throw new Error(detail ? `Sign-in failed (${res.status}): ${detail}` : `Sign-in failed (HTTP ${res.status})`);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new Error("Invalid auth response from server.");
  }

  const parsed = GoogleAuthExchangeResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error("Unexpected auth response format from server.");
  }

  const session: StoredAuthSession = {
    sessionToken: parsed.data.sessionToken,
    expiresAt: parsed.data.expiresAt,
    user: parsed.data.user,
  };

  await AsyncStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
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

export async function signOutGoogleAccount(): Promise<void> {
  const token = authState.sessionToken;

  // Clear local session state immediately so sign-out never blocks on network availability.
  await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY).catch(() => {});
  setAuthState({
    loading: false,
    user: null,
    sessionToken: null,
    expiresAt: null,
  });
  clearAuthSessionFromSync();

  if (token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    void fetch(`${getSyncApiUrl()}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  }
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
