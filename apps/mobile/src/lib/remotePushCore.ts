import { parseRemotePushPayloadData } from "@diana/contracts";
import { isApiVersionUnsupportedError } from "./dianaApiFetch";

export const PUSH_TOKEN_RESYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const PUSH_UNSUPPORTED_BACKOFF_MS = 5 * 60 * 1000;
export const PUSH_TOKEN_FETCH_TIMEOUT_MS = 8_000;

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      },
      (err: unknown) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      },
    );
  });
}

export type RemotePushTapAction =
  | {
      kind: "friend_invite";
      route: "/settings/friends";
    }
  | {
      kind: "shopping_list_invite";
      route: "/(tabs)/plan";
      openShoppingTab: true;
    }
  | {
      kind: "meal_share";
      route: `/share/${string}`;
      notificationId?: string;
    };

export function extractRemotePushTap(data: unknown): RemotePushTapAction | null {
  const payload = parseRemotePushPayloadData(data);
  if (!payload) return null;

  switch (payload.kind) {
    case "friend_invite":
      return {
        kind: "friend_invite",
        route: "/settings/friends",
      };
    case "shopping_list_invite":
      return {
        kind: "shopping_list_invite",
        route: "/(tabs)/plan",
        openShoppingTab: true,
      };
    case "meal_share":
      return {
        kind: "meal_share",
        route: `/share/${encodeURIComponent(payload.shareId)}`,
        ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
      };
  }
}

export function shouldShowForegroundBannerForNotificationData(data: unknown): boolean {
  return parseRemotePushPayloadData(data) === null;
}

export type ShouldSyncPushTokenRegistrationInput = {
  ownerId: string | null | undefined;
  token: string | null | undefined;
  lastSyncedOwnerId: string | null | undefined;
  lastSyncedToken: string | null | undefined;
  lastSyncedAtMs: number | null | undefined;
  nowMs: number;
};

export function shouldSyncPushTokenRegistration(input: ShouldSyncPushTokenRegistrationInput): boolean {
  const ownerId = input.ownerId?.trim() ?? "";
  const token = input.token?.trim() ?? "";
  if (!ownerId || !token) return false;

  const lastOwnerId = input.lastSyncedOwnerId?.trim() ?? "";
  const lastToken = input.lastSyncedToken?.trim() ?? "";
  const lastSyncedAtMs = input.lastSyncedAtMs;

  if (
    lastOwnerId === ownerId &&
    lastToken === token &&
    typeof lastSyncedAtMs === "number" &&
    Number.isFinite(lastSyncedAtMs)
  ) {
    const elapsedMs = input.nowMs - lastSyncedAtMs;
    if (elapsedMs >= 0 && elapsedMs < PUSH_TOKEN_RESYNC_INTERVAL_MS) {
      return false;
    }
  }

  return true;
}

export function isInUnsupportedBackoff(backoffUntilMs: number | null | undefined, nowMs: number): boolean {
  return typeof backoffUntilMs === "number" && Number.isFinite(backoffUntilMs) && nowMs < backoffUntilMs;
}

export function isPushApiUnsupportedError(err: unknown): boolean {
  if (isApiVersionUnsupportedError(err)) {
    return true;
  }
  if (err instanceof Error && "status" in err && (err as { status?: unknown }).status === 426) {
    return true;
  }
  return false;
}
