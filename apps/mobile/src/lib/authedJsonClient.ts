import type { z } from "zod";
import { dianaApiFetch, isApiVersionUnsupportedError } from "./dianaApiFetch";

export const DEFAULT_AUTHED_JSON_TIMEOUT_MS = 15_000;

export type PublicJsonClientBaseOptions = {
  apiUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  requiredApiVersion?: number;
};

export type AuthedJsonClientBaseOptions = PublicJsonClientBaseOptions & {
  bearerToken: string;
};

export type JsonErrorFactory<E extends Error> = {
  httpError: (params: { status: number; detail: string | undefined; res: Response; bodyText: string }) => E;
  invalidJson: (status: number) => E;
  invalidSchema: (status: number) => E;
};

export type AuthedJsonErrorFactory<E extends Error> = JsonErrorFactory<E> & {
  unauthenticated: () => E;
};

export function parseErrorDetail(bodyText: string, contentType?: string | null, status?: number): string | undefined {
  const trimmed = bodyText.trim();
  const isHtmlContentType = typeof contentType === "string" && contentType.toLowerCase().includes("text/html");
  const isHtmlBody = /^<!doctype\b|^<html\b/i.test(trimmed);
  if (isHtmlContentType || isHtmlBody) {
    if (status === 404) {
      return "Server endpoint not found (HTTP 404). Make sure the server is up to date.";
    }
    if (status !== undefined && status >= 500) {
      return `Server temporarily unavailable (HTTP ${status}).`;
    }
    return `Server returned an unexpected HTML response${status ? ` (HTTP ${status})` : ""}.`;
  }
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
      if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
    }
  } catch {
    // Plain text error body.
  }
  return trimmed.slice(0, 200);
}

export async function requestJson<T, E extends Error>(
  options: PublicJsonClientBaseOptions & { bearerToken?: string },
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; requiredApiVersion?: number },
  schema: z.ZodType<T>,
  errors: JsonErrorFactory<E>,
): Promise<T> {
  const token = options.bearerToken?.trim();
  const baseUrl = options.apiUrl.replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_AUTHED_JSON_TIMEOUT_MS;
  const requiredApiVersion = init.requiredApiVersion ?? options.requiredApiVersion;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  let bodyText = "";
  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    res = await dianaApiFetch(`${baseUrl}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(requiredApiVersion !== undefined ? { requiredApiVersion } : {}),
    });
    bodyText = await res.text();
  } catch (err) {
    if (isApiVersionUnsupportedError(err)) {
      throw errors.httpError({
        status: 426,
        detail: err.message,
        res: new Response(null, { status: 426 }),
        bodyText: "",
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = parseErrorDetail(bodyText, res.headers?.get?.("content-type"), res.status);
    throw errors.httpError({ status: res.status, detail, res, bodyText });
  }

  let json: unknown;
  try {
    json = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    throw errors.invalidJson(res.status);
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw errors.invalidSchema(res.status);
  }

  return parsed.data;
}

export async function requestAuthedJson<T, E extends Error>(
  options: AuthedJsonClientBaseOptions,
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; requiredApiVersion?: number },
  schema: z.ZodType<T>,
  errors: AuthedJsonErrorFactory<E>,
): Promise<T> {
  const token = options.bearerToken.trim();
  if (!token) {
    throw errors.unauthenticated();
  }
  return requestJson({ ...options, bearerToken: token }, path, init, schema, errors);
}
