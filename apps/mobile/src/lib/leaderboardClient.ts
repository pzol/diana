import {
  LeaderboardResponseSchema,
  LeaderboardUpsertRequestSchema,
  type DateKey,
  type LeaderboardBoard,
  type LeaderboardResponse,
  type LeaderboardUpsertRequest,
} from "@diana/contracts";
import { startBridgedApiSpan } from "../features/telemetry/apiSpanBridge";
import { dianaApiFetch, isApiVersionUnsupportedError } from "./dianaApiFetch";

const DEFAULT_LEADERBOARD_TIMEOUT_MS = 12_000;

export type LeaderboardClientDeps = {
  baseUrl?: string;
  sessionToken?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type FetchLeaderboardOptions = {
  weekKey: DateKey;
  board: LeaderboardBoard;
} & LeaderboardClientDeps;

export type LeaderboardMutationResult = {
  ok: boolean;
  error?: string;
};

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

async function resolveSessionToken(explicitToken: string | null | undefined): Promise<string | null> {
  if (explicitToken !== undefined) {
    const trimmed = explicitToken?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : null;
  }
  try {
    const { getAuthSessionSnapshot } = await import("./auth/authStore");
    const token = getAuthSessionSnapshot().sessionToken?.trim() ?? "";
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function resolveBaseUrl(explicitBaseUrl: string | undefined): Promise<string | null> {
  if (explicitBaseUrl !== undefined) {
    const normalized = normalizeBaseUrl(explicitBaseUrl);
    return normalized.length > 0 ? normalized : null;
  }
  try {
    const { getSyncApiUrl } = await import("./runtimeInfo");
    const normalized = normalizeBaseUrl(getSyncApiUrl());
    return normalized.length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

function parseErrorMessage(bodyText: string): string | undefined {
  const trimmed = bodyText.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim()) {
      return obj.message.trim().slice(0, 200);
    }
    if (typeof obj.error === "string" && obj.error.trim()) {
      return obj.error.trim().slice(0, 200);
    }
  } catch {
    // Non-JSON error body.
  }
  return undefined;
}

async function fetchWithSpanAndTimeout(
  method: "GET" | "PUT" | "DELETE",
  baseUrl: string,
  path: "/api/leaderboard" | "/api/leaderboard/me",
  init: {
    query?: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    timeoutMs: number;
    fetchImpl: typeof fetch;
  },
): Promise<{ ok: true; response: Response } | { ok: false; timedOut: boolean; error?: string }> {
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
    const response = await dianaApiFetch(requestUrl, {
      method,
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: controller.signal,
      fetchImpl: init.fetchImpl,
    });
    span.end({ statusCode: response.status });
    return { ok: true, response };
  } catch (err) {
    if (isApiVersionUnsupportedError(err)) {
      span.end({ statusCode: 426, error: err });
      return { ok: false, timedOut: false, error: err.message };
    }
    span.end({ error: err });
    return { ok: false, timedOut };
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", onCallerAbort);
  }
}

export async function fetchLeaderboard(options: FetchLeaderboardOptions): Promise<LeaderboardResponse | null> {
  try {
    const token = await resolveSessionToken(options.sessionToken);
    if (!token) return null;

    const baseUrl = await resolveBaseUrl(options.baseUrl);
    if (!baseUrl) return null;

    const query = `weekKey=${encodeURIComponent(options.weekKey)}&board=${encodeURIComponent(options.board)}`;
    const result = await fetchWithSpanAndTimeout("GET", baseUrl, "/api/leaderboard", {
      query,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      ...(options.signal ? { signal: options.signal } : {}),
      timeoutMs: options.timeoutMs ?? DEFAULT_LEADERBOARD_TIMEOUT_MS,
      fetchImpl: options.fetchImpl ?? fetch,
    });

    if (!result.ok || !result.response.ok) return null;

    let json: unknown;
    try {
      json = await result.response.json();
    } catch {
      return null;
    }

    const parsed = LeaderboardResponseSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function syncLeaderboardMe(
  payload: LeaderboardUpsertRequest,
  deps?: LeaderboardClientDeps,
): Promise<LeaderboardMutationResult> {
  try {
    const validated = LeaderboardUpsertRequestSchema.safeParse(payload);
    if (!validated.success) {
      return {
        ok: false,
        error: validated.error.issues[0]?.message ?? "Invalid leaderboard entry.",
      };
    }

    const token = await resolveSessionToken(deps?.sessionToken);
    if (!token) {
      return { ok: false, error: "Sign in to join the global consistency board." };
    }

    const baseUrl = await resolveBaseUrl(deps?.baseUrl);
    if (!baseUrl) {
      return { ok: false, error: "Leaderboard server URL is not configured." };
    }

    const result = await fetchWithSpanAndTimeout("PUT", baseUrl, "/api/leaderboard/me", {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(validated.data),
      ...(deps?.signal ? { signal: deps.signal } : {}),
      timeoutMs: deps?.timeoutMs ?? DEFAULT_LEADERBOARD_TIMEOUT_MS,
      fetchImpl: deps?.fetchImpl ?? fetch,
    });

    if (!result.ok) {
      return {
        ok: false,
        error:
          result.error ??
          (result.timedOut
            ? "Request timed out while updating the leaderboard."
            : "Could not reach the leaderboard server."),
      };
    }

    if (!result.response.ok) {
      const bodyText = await result.response.text().catch(() => "");
      const serverMsg = parseErrorMessage(bodyText);
      if (result.response.status === 401) {
        return { ok: false, error: serverMsg ?? "Please sign in to join the global consistency board." };
      }
      return {
        ok: false,
        error: serverMsg ?? `Could not update leaderboard (HTTP ${result.response.status}).`,
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: "Could not update leaderboard." };
  }
}

export async function optOutLeaderboard(deps?: LeaderboardClientDeps): Promise<LeaderboardMutationResult> {
  try {
    const token = await resolveSessionToken(deps?.sessionToken);
    if (!token) {
      return { ok: false, error: "Sign in to update leaderboard settings." };
    }

    const baseUrl = await resolveBaseUrl(deps?.baseUrl);
    if (!baseUrl) {
      return { ok: false, error: "Leaderboard server URL is not configured." };
    }

    const result = await fetchWithSpanAndTimeout("DELETE", baseUrl, "/api/leaderboard/me", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      ...(deps?.signal ? { signal: deps.signal } : {}),
      timeoutMs: deps?.timeoutMs ?? DEFAULT_LEADERBOARD_TIMEOUT_MS,
      fetchImpl: deps?.fetchImpl ?? fetch,
    });

    if (!result.ok) {
      return {
        ok: false,
        error:
          result.error ??
          (result.timedOut
            ? "Request timed out while opting out of the leaderboard."
            : "Could not reach the leaderboard server."),
      };
    }

    if (!result.response.ok) {
      const bodyText = await result.response.text().catch(() => "");
      const serverMsg = parseErrorMessage(bodyText);
      if (result.response.status === 401) {
        return { ok: false, error: serverMsg ?? "Please sign in to update leaderboard settings." };
      }
      return {
        ok: false,
        error: serverMsg ?? `Could not opt out of leaderboard (HTTP ${result.response.status}).`,
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: "Could not opt out of leaderboard." };
  }
}
