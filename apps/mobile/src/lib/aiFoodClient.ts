import {
  AiCreditRequestCreateResponseSchema,
  AiCreditsBalanceResponseSchema,
  AiFoodPhotoResponseSchema,
  AiNutritionLabelResponseSchema,
  clampTzOffsetMinutes,
  type AiCreditRequestAmount,
  type AiCreditRequestCreateResponse,
  type AiCreditsBalanceResponse,
  type AiFoodPhotoResponse,
  type AiNutritionLabelResponse,
  type AiPendingCreditRequest,
  type AiPhotoMimeType,
} from "@diana/contracts";
import { startBridgedApiSpan } from "../features/telemetry/apiSpanBridge";

const DEFAULT_CREDITS_TIMEOUT_MS = 12_000;
const DEFAULT_RECOGNIZE_TIMEOUT_MS = 45_000;
const DEFAULT_CREDITS_MAX_AGE_MS = 30_000;

export interface CachedAiCreditsState {
  balance: number | null;
  snapshot: AiCreditsBalanceResponse | null;
  pendingRequest: AiPendingCreditRequest | null;
  fetchedAtMs: number | null;
}

const aiCreditsCacheByOwner = new Map<string, CachedAiCreditsState>();
const inFlightAiCreditsByKey = new Map<string, Promise<AiCreditsBalanceResponse>>();
const pendingRequestSeqByOwner = new Map<string, number>();
const aiCreditsCacheListeners = new Set<() => void>();

function notifyAiCreditsCacheListeners(): void {
  for (const listener of aiCreditsCacheListeners) {
    listener();
  }
}

export function getCachedAiCredits(ownerId: string): CachedAiCreditsState | null {
  return aiCreditsCacheByOwner.get(ownerId) ?? null;
}

export function setCachedAiCredits(ownerId: string, credits: AiCreditsBalanceResponse): void {
  aiCreditsCacheByOwner.set(ownerId, {
    balance: credits.balance,
    snapshot: credits,
    pendingRequest: credits.pendingRequest ?? null,
    fetchedAtMs: Date.now(),
  });
  notifyAiCreditsCacheListeners();
}

export function setCachedAiCreditsPendingRequest(ownerId: string, pendingRequest: AiPendingCreditRequest | null): void {
  pendingRequestSeqByOwner.set(ownerId, (pendingRequestSeqByOwner.get(ownerId) ?? 0) + 1);
  const existing = aiCreditsCacheByOwner.get(ownerId);
  if (existing) {
    aiCreditsCacheByOwner.set(ownerId, {
      ...existing,
      pendingRequest,
      snapshot: existing.snapshot ? { ...existing.snapshot, pendingRequest } : null,
    });
  } else {
    aiCreditsCacheByOwner.set(ownerId, {
      balance: null,
      snapshot: null,
      pendingRequest,
      fetchedAtMs: null,
    });
  }
  notifyAiCreditsCacheListeners();
}

export function updateCachedAiCreditsBalance(ownerId: string, balance: number): void {
  const safeBalance = Number.isFinite(balance) && balance >= 0 ? Math.floor(balance) : 0;
  const existing = aiCreditsCacheByOwner.get(ownerId);
  if (existing && existing.balance === safeBalance) {
    return;
  }
  aiCreditsCacheByOwner.set(ownerId, {
    balance: safeBalance,
    snapshot: null,
    pendingRequest: existing?.pendingRequest ?? null,
    fetchedAtMs: null,
  });
  notifyAiCreditsCacheListeners();
}

export function subscribeAiCreditsCache(listener: () => void): () => void {
  aiCreditsCacheListeners.add(listener);
  return () => {
    aiCreditsCacheListeners.delete(listener);
  };
}

export type FetchAndCacheAiCreditsOptions = {
  ownerId: string;
  sessionToken: string;
  baseUrl: string;
  force?: boolean;
  maxAgeMs?: number;
  tzOffsetMinutes?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export async function fetchAndCacheAiCredits(
  options: FetchAndCacheAiCreditsOptions,
): Promise<AiCreditsBalanceResponse> {
  const cached = aiCreditsCacheByOwner.get(options.ownerId);
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_CREDITS_MAX_AGE_MS;
  if (!options.force && cached?.snapshot && cached.fetchedAtMs !== null && Date.now() - cached.fetchedAtMs < maxAgeMs) {
    return cached.snapshot;
  }

  const key = `${options.ownerId}:${options.sessionToken.trim()}`;
  const existingInFlight = inFlightAiCreditsByKey.get(key);
  if (existingInFlight) {
    return existingInFlight;
  }

  const startPendingSeq = pendingRequestSeqByOwner.get(options.ownerId) ?? 0;

  const promise = fetchAiCredits({
    sessionToken: options.sessionToken,
    baseUrl: options.baseUrl,
    ...(options.tzOffsetMinutes !== undefined ? { tzOffsetMinutes: options.tzOffsetMinutes } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  }).then((res) => {
    const currentPendingSeq = pendingRequestSeqByOwner.get(options.ownerId) ?? 0;
    const latestCached = aiCreditsCacheByOwner.get(options.ownerId);
    if (currentPendingSeq !== startPendingSeq && !res.pendingRequest && latestCached?.pendingRequest) {
      const merged: AiCreditsBalanceResponse = {
        ...res,
        pendingRequest: latestCached.pendingRequest,
      };
      setCachedAiCredits(options.ownerId, merged);
      return merged;
    }
    setCachedAiCredits(options.ownerId, res);
    return res;
  });

  inFlightAiCreditsByKey.set(key, promise);
  void promise.finally(() => {
    if (inFlightAiCreditsByKey.get(key) === promise) {
      inFlightAiCreditsByKey.delete(key);
    }
  });
  return promise;
}

function resolveTzOffsetMinutes(raw?: number): number {
  return clampTzOffsetMinutes(raw ?? -new Date().getTimezoneOffset());
}

export type AiFoodClientErrorCode =
  | "AUTH_REQUIRED"
  | "INSUFFICIENT_CREDITS"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED"
  | "NETWORK_ERROR"
  | "SERVER_ERROR";

export class AiFoodClientError extends Error {
  readonly code: AiFoodClientErrorCode;
  readonly status: number;
  readonly creditsRemaining?: number;

  constructor(code: AiFoodClientErrorCode, status: number, message: string, options?: { creditsRemaining?: number }) {
    super(message);
    this.name = "AiFoodClientError";
    this.code = code;
    this.status = status;
    if (options?.creditsRemaining !== undefined) {
      this.creditsRemaining = options.creditsRemaining;
    }
  }
}

export type FetchAiCreditsOptions = {
  sessionToken: string;
  baseUrl: string;
  tzOffsetMinutes?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type RequestAiCreditsOptions = {
  ownerId?: string;
  sessionToken: string;
  requestedAmount: AiCreditRequestAmount;
  note?: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type RecognizeFoodPhotoOptions = {
  sessionToken: string;
  imageBase64: string;
  mimeType: AiPhotoMimeType;
  note?: string;
  locale?: "pl" | "en";
  baseUrl: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type RecognizeNutritionLabelOptions = {
  sessionToken: string;
  imageBase64: string;
  mimeType: AiPhotoMimeType;
  locale?: "pl" | "en";
  baseUrl: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
};

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractServerMessage(payload: Record<string, unknown> | null): string | undefined {
  if (!payload) return undefined;
  if (typeof payload.message === "string" && payload.message.trim()) {
    return payload.message.trim().slice(0, 200);
  }
  if (typeof payload.error === "string" && payload.error.trim()) {
    return payload.error.trim().slice(0, 200);
  }
  return undefined;
}

function mapHttpError(status: number, bodyText: string): AiFoodClientError {
  const payload = parseJsonSafe(bodyText);
  const serverMessage = extractServerMessage(payload);

  if (status === 401) {
    return new AiFoodClientError("AUTH_REQUIRED", 401, serverMessage ?? "Please sign in to use AI food recognition.");
  }

  if (status === 402) {
    const rawRemaining = payload?.creditsRemaining;
    const creditsRemaining =
      typeof rawRemaining === "number" && Number.isFinite(rawRemaining) && rawRemaining >= 0
        ? Math.floor(rawRemaining)
        : 0;
    return new AiFoodClientError("INSUFFICIENT_CREDITS", 402, serverMessage ?? "You have 0 AI credits remaining.", {
      creditsRemaining,
    });
  }

  if (status === 413) {
    return new AiFoodClientError(
      "PAYLOAD_TOO_LARGE",
      413,
      serverMessage ?? "Photo is too large to analyze. Please retake the photo.",
    );
  }

  if (status === 429) {
    return new AiFoodClientError(
      "RATE_LIMITED",
      429,
      serverMessage ?? "Too many photo analyses in a short time. Please wait a moment and try again.",
    );
  }

  if (status === 503) {
    return new AiFoodClientError(
      "NOT_CONFIGURED",
      503,
      serverMessage ?? "AI food recognition is temporarily unavailable on the server.",
    );
  }

  return new AiFoodClientError(
    "SERVER_ERROR",
    status,
    serverMessage ?? `AI food recognition failed (HTTP ${status}). Please try again.`,
  );
}

async function fetchWithSpanAndTimeout(
  method: "GET" | "POST",
  baseUrl: string,
  path: "/api/ai/credits" | "/api/ai/credits/request" | "/api/ai/recognize-food" | "/api/ai/recognize-nutrition-label",
  init: {
    query?: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    timeoutMs: number;
    fetchImpl: typeof fetch;
  },
): Promise<Response> {
  const span = startBridgedApiSpan(method, path, { detached: true });
  const headers: Record<string, string> = { ...init.headers };
  if (span.traceparent) {
    headers.traceparent = span.traceparent;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, init.timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (init.signal) {
    if (init.signal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      init.signal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const requestUrl = init.query ? `${baseUrl}${path}?${init.query}` : `${baseUrl}${path}`;

  try {
    const res = await init.fetchImpl(requestUrl, {
      method,
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: controller.signal,
    });
    span.end({ statusCode: res.status });
    return res;
  } catch (err) {
    span.end({ error: err });
    if (timedOut) {
      throw new AiFoodClientError(
        "NETWORK_ERROR",
        0,
        "Request timed out while contacting the AI server. Please try again.",
      );
    }
    throw new AiFoodClientError(
      "NETWORK_ERROR",
      0,
      "Could not reach the AI server. Check your internet connection and try again.",
    );
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onCallerAbort);
  }
}

export async function fetchAiCredits(options: FetchAiCreditsOptions): Promise<AiCreditsBalanceResponse> {
  const token = options.sessionToken.trim();
  if (!token) {
    throw new AiFoodClientError("AUTH_REQUIRED", 401, "Sign in to view your AI credits.");
  }

  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const tzOffsetMinutes = resolveTzOffsetMinutes(options.tzOffsetMinutes);

  const res = await fetchWithSpanAndTimeout("GET", baseUrl, "/api/ai/credits", {
    query: `tzOffsetMinutes=${tzOffsetMinutes}`,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? DEFAULT_CREDITS_TIMEOUT_MS,
    fetchImpl,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw mapHttpError(res.status, bodyText);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Invalid AI credits response from server.");
  }

  const parsed = AiCreditsBalanceResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Unexpected AI credits response format from server.");
  }

  return parsed.data;
}

export async function requestAiCredits(options: RequestAiCreditsOptions): Promise<AiCreditRequestCreateResponse> {
  const token = options.sessionToken.trim();
  if (!token) {
    throw new AiFoodClientError("AUTH_REQUIRED", 401, "Sign in to request AI credits.");
  }

  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const trimmedNote = options.note?.trim();

  const payload = {
    requestedAmount: options.requestedAmount,
    ...(trimmedNote ? { note: trimmedNote } : {}),
  };

  const res = await fetchWithSpanAndTimeout("POST", baseUrl, "/api/ai/credits/request", {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? DEFAULT_CREDITS_TIMEOUT_MS,
    fetchImpl,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw mapHttpError(res.status, bodyText);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Invalid AI credit request response from server.");
  }

  const parsed = AiCreditRequestCreateResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AiFoodClientError(
      "SERVER_ERROR",
      res.status,
      "Unexpected AI credit request response format from server.",
    );
  }

  if (options.ownerId) {
    setCachedAiCreditsPendingRequest(options.ownerId, parsed.data.request);
  }

  return parsed.data;
}

export async function recognizeFoodPhoto(options: RecognizeFoodPhotoOptions): Promise<AiFoodPhotoResponse> {
  const token = options.sessionToken.trim();
  if (!token) {
    throw new AiFoodClientError("AUTH_REQUIRED", 401, "Sign in to analyze food photos.");
  }

  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const trimmedNote = options.note?.trim();

  const payload = {
    imageBase64: options.imageBase64,
    mimeType: options.mimeType,
    ...(trimmedNote ? { note: trimmedNote } : {}),
    ...(options.locale ? { locale: options.locale } : {}),
  };

  const res = await fetchWithSpanAndTimeout("POST", baseUrl, "/api/ai/recognize-food", {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? DEFAULT_RECOGNIZE_TIMEOUT_MS,
    fetchImpl,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw mapHttpError(res.status, bodyText);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Invalid AI recognition response from server.");
  }

  const parsed = AiFoodPhotoResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Unexpected AI recognition response format from server.");
  }

  return parsed.data;
}

export async function recognizeNutritionLabel(
  options: RecognizeNutritionLabelOptions,
): Promise<AiNutritionLabelResponse> {
  const token = options.sessionToken.trim();
  if (!token) {
    throw new AiFoodClientError("AUTH_REQUIRED", 401, "Sign in to read nutrition labels with AI.");
  }

  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? fetch;

  const payload = {
    imageBase64: options.imageBase64,
    mimeType: options.mimeType,
    ...(options.locale ? { locale: options.locale } : {}),
  };

  const res = await fetchWithSpanAndTimeout("POST", baseUrl, "/api/ai/recognize-nutrition-label", {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? DEFAULT_RECOGNIZE_TIMEOUT_MS,
    fetchImpl,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw mapHttpError(res.status, bodyText);
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new AiFoodClientError("SERVER_ERROR", res.status, "Invalid AI nutrition label response from server.");
  }

  const parsed = AiNutritionLabelResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AiFoodClientError(
      "SERVER_ERROR",
      res.status,
      "Unexpected AI nutrition label response format from server.",
    );
  }

  return parsed.data;
}
