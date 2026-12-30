import crypto from "node:crypto";
import http2 from "node:http2";
import { after } from "next/server";
import type { Client } from "@libsql/client";
import {
  maskEmailForDisplay,
  RemotePushPayloadDataSchema,
  SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID,
  type RemotePushPayloadData,
} from "@diana/contracts";
import {
  deletePushDeviceTokensByTokens,
  listPushDeviceTokensForOwner,
  type StoredPushDeviceToken,
} from "./pushTokensDb";

const DEFAULT_APNS_BUNDLE_ID = "app.diana.calories";
const APNS_JWT_TTL_MS = 50 * 60 * 1000;
const FCM_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const FCM_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

const APNS_INVALID_TOKEN_REASONS = new Set(["BadDeviceToken", "Unregistered"]);
const FCM_INVALID_TOKEN_MESSAGE_RE = /not a valid fcm registration token|invalid registration token/i;
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_REASON_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface PushNotificationMessage {
  title: string;
  body: string;
  data: RemotePushPayloadData;
}

export interface FriendInvitePushInput {
  senderName?: string;
  senderEmailMasked: string;
  friendshipId: string;
}

export interface ShoppingListInvitePushInput {
  senderName?: string;
  senderEmailMasked: string;
  shareId: string;
  ownerId: string;
}

export interface MealSharePushInput {
  senderName?: string;
  senderEmailMasked: string;
  shareId: string;
  notificationId?: string;
  mealTitle: string;
  mealKcal: number;
}

function resolveSenderDisplayName(senderName: string | undefined, senderEmailMasked: string): string {
  const trimmedName = senderName?.trim();
  if (trimmedName && trimmedName.length > 0) {
    return EMAIL_LIKE_RE.test(trimmedName) ? maskEmailForDisplay(trimmedName) : trimmedName;
  }
  const trimmedMasked = senderEmailMasked.trim();
  if (trimmedMasked.length > 0) {
    return trimmedMasked;
  }
  return "Someone";
}

export function buildFriendInvitePushMessage(input: FriendInvitePushInput): PushNotificationMessage {
  const sender = resolveSenderDisplayName(input.senderName, input.senderEmailMasked);
  return {
    title: "Friend invite",
    body: `${sender} wants to be friends on Diana`,
    data: RemotePushPayloadDataSchema.parse({
      kind: "friend_invite",
      friendshipId: input.friendshipId,
    }),
  };
}

export function buildShoppingListInvitePushMessage(input: ShoppingListInvitePushInput): PushNotificationMessage {
  const sender = resolveSenderDisplayName(input.senderName, input.senderEmailMasked);
  return {
    title: "Shared shopping list",
    body: `${sender} shared their shopping list with you`,
    data: RemotePushPayloadDataSchema.parse({
      kind: "shopping_list_invite",
      shareId: input.shareId,
      ownerId: input.ownerId,
    }),
  };
}

export function buildMealSharePushMessage(input: MealSharePushInput): PushNotificationMessage {
  const sender = resolveSenderDisplayName(input.senderName, input.senderEmailMasked);
  const cleanTitle = input.mealTitle.trim() || "a meal";
  const roundedKcal = Number.isFinite(input.mealKcal) ? Math.max(0, Math.round(input.mealKcal)) : 0;
  return {
    title: "Shared meal",
    body: `${sender} shared ${cleanTitle} (${roundedKcal} kcal)`,
    data: RemotePushPayloadDataSchema.parse({
      kind: "meal_share",
      shareId: input.shareId,
      ...(input.notificationId !== undefined ? { notificationId: input.notificationId } : {}),
    }),
  };
}

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKeyPem: string;
  bundleId: string;
  useSandbox: boolean;
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

export interface PushProviderSendResult {
  ok: boolean;
  invalidToken: boolean;
  status?: number;
  reason?: string;
}

export interface ApnsTransportRequest {
  host: string;
  path: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface ApnsTransportResponse {
  status: number;
  body: string;
}

export type ApnsTransport = (request: ApnsTransportRequest) => Promise<ApnsTransportResponse>;

export interface PushDeliveryOptions {
  env?: Record<string, string | undefined>;
  apnsConfig?: ApnsConfig | null;
  fcmConfig?: FcmConfig | null;
  apnsTransport?: ApnsTransport;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}

export interface PushOwnerDeliverySummary {
  attempted: number;
  delivered: number;
  failed: number;
  pruned: number;
  skippedUnconfigured: number;
}

interface CachedToken {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
}

let cachedApnsJwt: CachedToken | null = null;
let cachedFcmAccessToken: CachedToken | null = null;

type PushDispatcherOverride = (
  client: Client,
  recipientOwnerId: string,
  message: PushNotificationMessage,
  opts?: PushDeliveryOptions,
) => Promise<unknown> | void;

let pushDispatcherOverrideForTests: PushDispatcherOverride | null = null;

export function resetPushDeliveryCachesForTests(): void {
  cachedApnsJwt = null;
  cachedFcmAccessToken = null;
}

export function setPushDispatcherForTests(dispatcher: PushDispatcherOverride | null): void {
  pushDispatcherOverrideForTests = dispatcher;
}

export function normalizePemKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.replace(/\\n/g, "\n").trim();
}

function hashCachePart(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16);
}

export function loadApnsConfigFromEnv(env: Record<string, string | undefined> = process.env): ApnsConfig | null {
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const rawPrivateKey = env.APNS_PRIVATE_KEY?.trim();
  if (!keyId || !teamId || !rawPrivateKey) {
    return null;
  }

  const privateKeyPem = normalizePemKey(rawPrivateKey);
  if (!privateKeyPem) {
    return null;
  }

  const bundleId = env.APNS_BUNDLE_ID?.trim() || DEFAULT_APNS_BUNDLE_ID;
  const sandboxRaw = env.APNS_USE_SANDBOX?.trim().toLowerCase();
  const useSandbox = sandboxRaw === "true" || sandboxRaw === "1";

  return {
    keyId,
    teamId,
    privateKeyPem,
    bundleId,
    useSandbox,
  };
}

export function loadFcmConfigFromEnv(env: Record<string, string | undefined> = process.env): FcmConfig | null {
  const rawJson = env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) {
    return null;
  }
  return parseServiceAccountJson(rawJson);
}

function parseServiceAccountJson(raw: string): FcmConfig | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
    const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const privateKeyRaw = typeof parsed.private_key === "string" ? parsed.private_key.trim() : "";
    const privateKeyPem = normalizePemKey(privateKeyRaw);
    if (projectId && clientEmail && privateKeyPem) {
      return { projectId, clientEmail, privateKeyPem };
    }
  } catch {
    // Invalid JSON
  }

  return null;
}

export function getOrCreateApnsJwt(config: ApnsConfig, nowMs = Date.now()): string {
  const cacheKey = `${config.keyId}:${config.teamId}:${hashCachePart(config.privateKeyPem)}`;
  if (cachedApnsJwt && cachedApnsJwt.cacheKey === cacheKey && cachedApnsJwt.expiresAtMs > nowMs) {
    return cachedApnsJwt.token;
  }

  const headerB64 = Buffer.from(JSON.stringify({ alg: "ES256", kid: config.keyId }), "utf8").toString("base64url");
  const payloadB64 = Buffer.from(
    JSON.stringify({ iss: config.teamId, iat: Math.floor(nowMs / 1000) }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto
    .sign("sha256", Buffer.from(signingInput, "utf8"), {
      key: config.privateKeyPem,
      dsaEncoding: "ieee-p1363",
    })
    .toString("base64url");

  const token = `${signingInput}.${signature}`;
  cachedApnsJwt = {
    cacheKey,
    token,
    expiresAtMs: nowMs + APNS_JWT_TTL_MS,
  };
  return token;
}

async function defaultApnsTransport(request: ApnsTransportRequest): Promise<ApnsTransportResponse> {
  return new Promise<ApnsTransportResponse>((resolve, reject) => {
    const client = http2.connect(`https://${request.host}`);
    let settled = false;

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        // Ignore close errors
      }
      cb();
    };

    const timer = setTimeout(() => {
      finish(() => {
        try {
          client.destroy();
        } catch {
          // Ignore destroy errors
        }
        reject(new Error(`APNs request timed out after ${request.timeoutMs}ms`));
      });
    }, request.timeoutMs);

    client.on("error", (err) => {
      finish(() => reject(err));
    });

    const req = client.request({
      ":method": "POST",
      ":path": request.path,
      ...request.headers,
    });

    let status = 0;
    const chunks: Buffer[] = [];

    req.on("response", (headers) => {
      const rawStatus = headers[":status"];
      status = typeof rawStatus === "number" ? rawStatus : Number(rawStatus ?? 0);
    });

    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });

    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      finish(() => resolve({ status, body }));
    });

    req.on("error", (err) => {
      finish(() => reject(err));
    });

    req.end(request.body, "utf8");
  });
}

function parseApnsReason(body: string): string | undefined {
  if (!body.trim()) return undefined;
  try {
    const parsed = JSON.parse(body) as { reason?: unknown };
    return typeof parsed.reason === "string" && parsed.reason.trim().length > 0 ? parsed.reason.trim() : undefined;
  } catch {
    return undefined;
  }
}

export async function sendApnsPushNotification(
  token: StoredPushDeviceToken,
  message: PushNotificationMessage,
  config: ApnsConfig,
  opts?: { apnsTransport?: ApnsTransport; timeoutMs?: number; nowMs?: number },
): Promise<PushProviderSendResult> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const nowMs = opts?.nowMs ?? Date.now();
  const transport = opts?.apnsTransport ?? defaultApnsTransport;

  const useSandbox = token.apnsEnvironment ? token.apnsEnvironment === "sandbox" : config.useSandbox;
  const host = useSandbox ? "api.sandbox.push.apple.com" : "api.push.apple.com";

  try {
    const jwt = getOrCreateApnsJwt(config, nowMs);
    const payload = JSON.stringify({
      aps: {
        alert: {
          title: message.title,
          body: message.body,
        },
        sound: "default",
      },
      body: message.data,
    });

    const response = await transport({
      host,
      path: `/3/device/${encodeURIComponent(token.token)}`,
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": config.bundleId,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "content-type": "application/json",
      },
      body: payload,
      timeoutMs,
    });

    if (response.status >= 200 && response.status < 300) {
      return { ok: true, invalidToken: false, status: response.status };
    }

    const reason = parseApnsReason(response.body);
    const invalidToken = response.status === 410 || (reason !== undefined && APNS_INVALID_TOKEN_REASONS.has(reason));

    return {
      ok: false,
      invalidToken,
      status: response.status,
      ...(reason !== undefined ? { reason } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      invalidToken: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function createFcmOAuthAssertion(config: FcmConfig, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;
  const headerB64 = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" }), "utf8").toString("base64url");
  const payloadB64 = Buffer.from(
    JSON.stringify({
      iss: config.clientEmail,
      scope: FCM_SCOPE,
      aud: FCM_OAUTH_TOKEN_URL,
      iat,
      exp,
    }),
    "utf8",
  ).toString("base64url");
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto
    .sign("RSA-SHA256", Buffer.from(signingInput, "utf8"), config.privateKeyPem)
    .toString("base64url");
  return `${signingInput}.${signature}`;
}

export async function getOrCreateFcmAccessToken(
  config: FcmConfig,
  opts?: { fetchImpl?: typeof fetch; timeoutMs?: number; nowMs?: number },
): Promise<string> {
  const nowMs = opts?.nowMs ?? Date.now();
  const cacheKey = `${config.projectId}:${config.clientEmail}:${hashCachePart(config.privateKeyPem)}`;
  if (cachedFcmAccessToken && cachedFcmAccessToken.cacheKey === cacheKey && cachedFcmAccessToken.expiresAtMs > nowMs) {
    return cachedFcmAccessToken.token;
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const assertion = createFcmOAuthAssertion(config, nowMs);
  const formBody = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const response = await fetchImpl(FCM_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formBody.toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`FCM OAuth2 token exchange failed with status ${response.status}`);
  }

  const parsed = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  const accessToken = typeof parsed.access_token === "string" ? parsed.access_token.trim() : "";
  if (!accessToken) {
    throw new Error("FCM OAuth2 token response missing access_token");
  }

  const expiresInSec =
    typeof parsed.expires_in === "number" && Number.isFinite(parsed.expires_in) && parsed.expires_in > 0
      ? parsed.expires_in
      : 3600;
  const expiresAtMs = nowMs + Math.max(0, expiresInSec * 1000 - FCM_TOKEN_REFRESH_BUFFER_MS);

  cachedFcmAccessToken = {
    cacheKey,
    token: accessToken,
    expiresAtMs,
  };
  return accessToken;
}

function stringifyPushData(data: RemotePushPayloadData): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      result[key] = String(value);
    }
  }
  return result;
}

function classifyFcmError(status: number, bodyText: string): { invalidToken: boolean; reason?: string } {
  let errorStatus: string | undefined;
  let fcmErrorCode: string | undefined;
  let errorMessage: string | undefined;

  if (bodyText.trim().length > 0) {
    try {
      const parsed = JSON.parse(bodyText) as {
        error?: {
          status?: unknown;
          message?: unknown;
          details?: Array<{ errorCode?: unknown }>;
        };
      };
      if (typeof parsed.error?.status === "string") {
        errorStatus = parsed.error.status.trim();
      }
      if (typeof parsed.error?.message === "string") {
        errorMessage = parsed.error.message.trim();
      }
      if (Array.isArray(parsed.error?.details)) {
        for (const detail of parsed.error.details) {
          if (typeof detail?.errorCode === "string" && detail.errorCode.trim().length > 0) {
            fcmErrorCode = detail.errorCode.trim();
            break;
          }
        }
      }
    } catch {
      // Ignore malformed JSON error body
    }
  }

  const reason = fcmErrorCode ?? errorStatus;
  const isUnregistered = fcmErrorCode === "UNREGISTERED";
  const isInvalidTokenArgument =
    (fcmErrorCode === "INVALID_ARGUMENT" || errorStatus === "INVALID_ARGUMENT") &&
    errorMessage !== undefined &&
    FCM_INVALID_TOKEN_MESSAGE_RE.test(errorMessage);

  return {
    invalidToken: isUnregistered || isInvalidTokenArgument,
    ...(reason !== undefined ? { reason } : {}),
  };
}

export async function sendFcmPushNotification(
  token: StoredPushDeviceToken,
  message: PushNotificationMessage,
  config: FcmConfig,
  opts?: { fetchImpl?: typeof fetch; timeoutMs?: number; nowMs?: number },
): Promise<PushProviderSendResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  try {
    const accessToken = await getOrCreateFcmAccessToken(config, opts);
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;

    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: {
          token: token.token,
          notification: {
            title: message.title,
            body: message.body,
          },
          data: stringifyPushData(message.data),
          android: {
            priority: "HIGH",
            notification: {
              channel_id: SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID,
              sound: "default",
            },
          },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      return { ok: true, invalidToken: false, status: response.status };
    }

    const bodyText = await response.text();
    const classified = classifyFcmError(response.status, bodyText);
    return {
      ok: false,
      invalidToken: classified.invalidToken,
      status: response.status,
      ...(classified.reason !== undefined ? { reason: classified.reason } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      invalidToken: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function sanitizeFailureReason(status: number | undefined, reason: string | undefined): string {
  const safeReason = reason && SAFE_REASON_CODE_RE.test(reason) ? reason : undefined;
  if (status !== undefined && safeReason !== undefined) {
    return `${status}:${safeReason}`;
  }
  if (status !== undefined) {
    return String(status);
  }
  return safeReason ?? "transport_error";
}

export async function sendPushNotificationToOwner(
  client: Client,
  recipientOwnerId: string,
  message: PushNotificationMessage,
  opts?: PushDeliveryOptions,
): Promise<PushOwnerDeliverySummary> {
  const tokens = await listPushDeviceTokensForOwner(client, recipientOwnerId);
  if (tokens.length === 0) {
    return { attempted: 0, delivered: 0, failed: 0, pruned: 0, skippedUnconfigured: 0 };
  }

  const env = opts?.env ?? process.env;
  const apnsConfig = opts?.apnsConfig !== undefined ? opts.apnsConfig : loadApnsConfigFromEnv(env);
  const fcmConfig = opts?.fcmConfig !== undefined ? opts.fcmConfig : loadFcmConfigFromEnv(env);

  let attempted = 0;
  let delivered = 0;
  let failed = 0;
  let skippedUnconfigured = 0;
  const invalidTokens: string[] = [];
  const failureReasons = new Set<string>();

  const sendJobs: Array<Promise<{ token: string; result: PushProviderSendResult }>> = [];

  for (const deviceToken of tokens) {
    switch (deviceToken.platform) {
      case "ios": {
        if (!apnsConfig) {
          skippedUnconfigured += 1;
          continue;
        }
        attempted += 1;
        sendJobs.push(
          sendApnsPushNotification(deviceToken, message, apnsConfig, opts).then((result) => ({
            token: deviceToken.token,
            result,
          })),
        );
        break;
      }
      case "android": {
        if (!fcmConfig) {
          skippedUnconfigured += 1;
          continue;
        }
        attempted += 1;
        sendJobs.push(
          sendFcmPushNotification(deviceToken, message, fcmConfig, opts).then((result) => ({
            token: deviceToken.token,
            result,
          })),
        );
        break;
      }
    }
  }

  const settled = await Promise.allSettled(sendJobs);
  for (const entry of settled) {
    if (entry.status === "fulfilled") {
      if (entry.value.result.ok) {
        delivered += 1;
      } else {
        failed += 1;
        failureReasons.add(sanitizeFailureReason(entry.value.result.status, entry.value.result.reason));
        if (entry.value.result.invalidToken) {
          invalidTokens.push(entry.value.token);
        }
      }
    } else {
      failed += 1;
      failureReasons.add("unexpected_rejection");
    }
  }

  let pruned = 0;
  if (invalidTokens.length > 0) {
    try {
      pruned = await deletePushDeviceTokensByTokens(client, invalidTokens);
    } catch {
      // Best-effort cleanup; ignore DB pruning failures
    }
  }

  if (failed > 0) {
    console.warn("[push] delivery partial failure", {
      attempted,
      sent: delivered,
      failed,
      pruned,
      reasons: Array.from(failureReasons),
    });
  }

  return {
    attempted,
    delivered,
    failed,
    pruned,
    skippedUnconfigured,
  };
}

export function schedulePushDispatch(
  task: () => Promise<void>,
  context?: { kind?: RemotePushPayloadData["kind"] },
): void {
  const safeTask = async () => {
    try {
      await task();
    } catch {
      console.warn("[push] dispatch unexpected error", context?.kind ? { kind: context.kind } : {});
    }
  };
  try {
    after(safeTask);
  } catch {
    // Fallback when invoked outside a Next.js request scope (e.g. unit tests).
    void safeTask();
  }
}

export async function runPushNotificationBestEffort(
  client: Client,
  recipientOwnerId: string,
  message: PushNotificationMessage,
  opts?: PushDeliveryOptions,
): Promise<void> {
  const targetOwnerId = recipientOwnerId.trim();
  if (!targetOwnerId) {
    return;
  }

  try {
    const runner = pushDispatcherOverrideForTests ?? sendPushNotificationToOwner;
    await runner(client, targetOwnerId, message, opts);
  } catch {
    console.warn("[push] dispatch unexpected error", { kind: message.data.kind });
  }
}

export function dispatchPushNotificationBestEffort(
  client: Client,
  recipientOwnerId: string,
  message: PushNotificationMessage,
  opts?: PushDeliveryOptions,
): void {
  const targetOwnerId = recipientOwnerId.trim();
  if (!targetOwnerId) {
    return;
  }

  schedulePushDispatch(() => runPushNotificationBestEffort(client, targetOwnerId, message, opts), {
    kind: message.data.kind,
  });
}
