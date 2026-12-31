import {
  API_VERSION_UNSUPPORTED_MESSAGE,
  NearbyPlacesResponseSchema,
  PLACES_REQUIRED_API_VERSION,
  SearchPlacesResponseSchema,
  type NearbyPlacesRequest,
  type NearbyPlacesResponse,
  type SearchPlacesRequest,
  type SearchPlacesResponse,
} from "@diana/contracts";
import type { z } from "zod";
import { requestAuthedJson } from "./authedJsonClient";
import { isApiVersionUnsupportedError } from "./dianaApiFetch";

export const DEFAULT_PLACES_TIMEOUT_MS = 6_000;

export type PlacesClientErrorCode = "unauthenticated" | "api_version_unsupported" | "network" | "error";

export type PlacesClientResult<T> = { ok: true; data: T } | { ok: false; code: PlacesClientErrorCode; message: string };

export type PlacesClientOptions = {
  apiUrl?: string;
  bearerToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

class PlacesClientError extends Error {
  readonly status: number;
  readonly code: PlacesClientErrorCode;
  readonly detail: string | undefined;

  constructor(status: number, code: PlacesClientErrorCode, message: string, detail?: string) {
    super(message);
    this.name = "PlacesClientError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

const PLACES_ERROR_FACTORY = {
  unauthenticated: () => new PlacesClientError(401, "unauthenticated", "Sign in is required to look up nearby places."),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) => {
    if (status === 426) {
      return new PlacesClientError(426, "api_version_unsupported", detail || API_VERSION_UNSUPPORTED_MESSAGE, detail);
    }
    if (status === 401) {
      return new PlacesClientError(
        401,
        "unauthenticated",
        detail || "Sign in is required to look up nearby places.",
        detail,
      );
    }
    const message = detail ? `Places request failed (${status}): ${detail}` : `Places request failed (HTTP ${status})`;
    return new PlacesClientError(status, "error", message, detail);
  },
  invalidJson: (status: number) => new PlacesClientError(status, "error", "Invalid JSON response from Places API."),
  invalidSchema: (status: number) =>
    new PlacesClientError(status, "error", "Unexpected response format from Places API."),
};

async function resolveCredentials(opts?: PlacesClientOptions): Promise<{ apiUrl: string; bearerToken: string }> {
  let apiUrl = opts?.apiUrl?.trim() ?? "";
  let bearerToken = opts?.bearerToken?.trim() ?? "";

  if (!apiUrl) {
    try {
      const runtimeInfo = await import("./runtimeInfo");
      apiUrl = runtimeInfo.getSyncApiUrl();
    } catch {
      apiUrl = "";
    }
  }

  if (opts?.bearerToken === undefined) {
    try {
      const authStore = await import("./auth/authStore");
      bearerToken = authStore.getAuthSessionSnapshot().sessionToken?.trim() ?? "";
    } catch {
      bearerToken = "";
    }
  }

  return { apiUrl, bearerToken };
}

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError") return true;
  if (err instanceof TypeError) return true;
  return /network|failed to fetch|fetch failed|econnrefused|enotfound|timed out/i.test(err.message);
}

async function callPlacesEndpoint<T>(
  path: "/api/places/nearby" | "/api/places/search",
  body: unknown,
  schema: z.ZodType<T>,
  opts?: PlacesClientOptions,
): Promise<PlacesClientResult<T>> {
  const { apiUrl, bearerToken } = await resolveCredentials(opts);
  if (!bearerToken) {
    return {
      ok: false,
      code: "unauthenticated",
      message: "Sign in is required to look up nearby places.",
    };
  }
  if (!apiUrl) {
    return {
      ok: false,
      code: "error",
      message: "Diana API URL is not configured.",
    };
  }

  try {
    const data = await requestAuthedJson(
      {
        apiUrl,
        bearerToken,
        timeoutMs: opts?.timeoutMs ?? DEFAULT_PLACES_TIMEOUT_MS,
        ...(opts?.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
      },
      path,
      {
        method: "POST",
        body,
        requiredApiVersion: PLACES_REQUIRED_API_VERSION,
      },
      schema,
      PLACES_ERROR_FACTORY,
    );
    return { ok: true, data };
  } catch (err) {
    if (err instanceof PlacesClientError) {
      return { ok: false, code: err.code, message: err.message };
    }
    if (isApiVersionUnsupportedError(err)) {
      return {
        ok: false,
        code: "api_version_unsupported",
        message: err.message || API_VERSION_UNSUPPORTED_MESSAGE,
      };
    }
    if (isNetworkError(err)) {
      return {
        ok: false,
        code: "network",
        message: err instanceof Error && err.message ? err.message : "Network error while contacting Places API.",
      };
    }
    return {
      ok: false,
      code: "error",
      message: err instanceof Error && err.message ? err.message : "Unexpected error while contacting Places API.",
    };
  }
}

export async function fetchNearbyPlaces(
  req: NearbyPlacesRequest,
  opts?: PlacesClientOptions,
): Promise<PlacesClientResult<NearbyPlacesResponse>> {
  return callPlacesEndpoint("/api/places/nearby", req, NearbyPlacesResponseSchema, opts);
}

export async function searchPlaces(
  req: SearchPlacesRequest,
  opts?: PlacesClientOptions,
): Promise<PlacesClientResult<SearchPlacesResponse>> {
  return callPlacesEndpoint("/api/places/search", req, SearchPlacesResponseSchema, opts);
}
