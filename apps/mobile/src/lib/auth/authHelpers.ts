import { AuthUserSchema, type AppleAuthExchangeRequest, type AuthUser, type SyncPlatform } from "@diana/contracts";
import { z } from "zod";

const StoredAuthSessionSchema = z.object({
  sessionToken: z.string().min(16).max(256),
  expiresAt: z.string().min(1).max(64),
  user: AuthUserSchema,
});
export type StoredAuthSession = z.infer<typeof StoredAuthSessionSchema>;

export type AppleFullName = {
  givenName?: string | null;
  familyName?: string | null;
};

export type AppleIdentityTokenInput = {
  identityToken: string;
  rawNonce?: string;
  fullName?: string;
};

export function formatAppleFullName(fullName?: AppleFullName | null): string | undefined {
  if (!fullName) return undefined;
  const parts = [fullName.givenName, fullName.familyName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0);
  if (parts.length === 0) return undefined;
  return parts.join(" ").slice(0, 200).trim() || undefined;
}

export function getAuthDisplayLabel(user: AuthUser): string {
  return user.email ?? user.name ?? (user.provider === "apple" ? "Apple Account" : "Google Account");
}

export function isAuthSessionExpired(expiresAt: string, nowMs = Date.now()): boolean {
  const parsed = Date.parse(expiresAt);
  return !Number.isFinite(parsed) || parsed <= nowMs;
}

export function parseStoredAuthSession(raw: string, nowMs = Date.now()): StoredAuthSession | null {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }

  const parsed = StoredAuthSessionSchema.safeParse(parsedJson);
  if (!parsed.success || isAuthSessionExpired(parsed.data.expiresAt, nowMs)) {
    return null;
  }

  return parsed.data;
}

export function buildAuthExchangeHeaders(
  sessionToken: string | null,
  opts?: { includeSessionAuth?: boolean },
): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (sessionToken && opts?.includeSessionAuth !== false) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  return headers;
}

export function checkReauthOwnerMismatch(
  previousOwnerId: string | null,
  nextOwnerId: string,
  mode: "signin" | "link",
): string | null {
  if (mode === "signin" && previousOwnerId && previousOwnerId !== nextOwnerId) {
    return "This sign-in belongs to a different Diana account. Sign out first to switch accounts.";
  }
  return null;
}

export function buildAppleExchangeRequest(
  input: AppleIdentityTokenInput,
  syncMeta: { currentOwnerId?: string; deviceId?: string; platform?: SyncPlatform },
): AppleAuthExchangeRequest {
  const rawNonce = input.rawNonce?.trim();
  const fullName = input.fullName?.trim();

  return {
    identityToken: input.identityToken,
    ...(rawNonce ? { rawNonce } : {}),
    ...(fullName ? { fullName } : {}),
    ...(syncMeta.currentOwnerId ? { currentOwnerId: syncMeta.currentOwnerId } : {}),
    ...(syncMeta.deviceId ? { deviceId: syncMeta.deviceId } : {}),
    ...(syncMeta.platform ? { platform: syncMeta.platform } : {}),
  };
}

export function parseAuthErrorDetail(bodyText: string): string {
  const text = bodyText.trim();
  if (!text) return "";
  try {
    const errJson = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (errJson && typeof errJson === "object") {
      if (typeof errJson.error === "string" && errJson.error.trim()) {
        return errJson.error.trim();
      }
      if (typeof errJson.message === "string" && errJson.message.trim()) {
        return errJson.message.trim();
      }
    }
    return "";
  } catch {
    return text.slice(0, 160);
  }
}

export function formatAuthExchangeError(status: number, bodyText: string): string {
  const detail = parseAuthErrorDetail(bodyText);
  return detail ? `Sign-in failed (${status}): ${detail}` : `Sign-in failed (HTTP ${status})`;
}
