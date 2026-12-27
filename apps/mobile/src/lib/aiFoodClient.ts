import {
  AiCreditsBalanceResponseSchema,
  AiFoodPhotoResponseSchema,
  AiNutritionLabelResponseSchema,
  type AiCreditsBalanceResponse,
  type AiFoodPhotoResponse,
  type AiNutritionLabelResponse,
  type AiPhotoMimeType,
} from "@diana/contracts";
import { startBridgedApiSpan } from "../features/telemetry/apiSpanBridge";

const DEFAULT_CREDITS_TIMEOUT_MS = 12_000;
const DEFAULT_RECOGNIZE_TIMEOUT_MS = 45_000;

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
  path: "/api/ai/credits" | "/api/ai/recognize-food" | "/api/ai/recognize-nutrition-label",
  init: {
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

  try {
    const res = await init.fetchImpl(`${baseUrl}${path}`, {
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

  const res = await fetchWithSpanAndTimeout("GET", baseUrl, "/api/ai/credits", {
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
