import type { Client } from "@libsql/client";
import { NextResponse } from "next/server";
import type { z } from "zod";
import type { AuthUser } from "@diana/contracts";
import { extractBearerToken, getAuthSessionByToken } from "./authDb";
import { PayloadTooLargeError, readBoundedText } from "./bodyLimit";
import { corsHeadersForRequest, jsonNoStore } from "./cors";
import { checkRateLimit, rateLimitedResponse, type RateLimitBucket } from "./rateLimit";
import {
  ForbiddenShareError,
  InviteCooldownError,
  NotFoundShareError,
  PayloadTooLargeShareError,
  RangeMismatchShareError,
  SelfShareError,
} from "./sharedShoppingDb";
import { getDefaultSyncDb } from "./syncDb";

export type SharedShoppingAuthResult =
  { ok: true; client: Client; session: AuthUser } | { ok: false; response: NextResponse };

export async function requireSharedShoppingSession(
  request: Request,
  bucket: RateLimitBucket = "share",
): Promise<SharedShoppingAuthResult> {
  const rl = checkRateLimit(request, bucket);
  if (!rl.allowed) {
    return { ok: false, response: rateLimitedResponse(rl.retryAfterSec, request) };
  }

  const bearerToken = extractBearerToken(request);
  if (!bearerToken) {
    return {
      ok: false,
      response: jsonNoStore({ ok: false, error: "Authentication required" }, 401, request),
    };
  }

  try {
    const { client } = getDefaultSyncDb();
    const session = await getAuthSessionByToken(client, bearerToken);
    if (!session) {
      return {
        ok: false,
        response: jsonNoStore({ ok: false, error: "Invalid or expired session token" }, 401, request),
      };
    }
    return { ok: true, client, session };
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ ok: false, error: "Shared shopping service temporarily unavailable" }, 503, request),
    };
  }
}

export type BoundedJsonResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

export async function readBoundedJsonBody<T extends z.ZodTypeAny>(
  request: Request,
  maxBytes: number,
  schema: T,
  invalidPayloadMessage: string,
): Promise<BoundedJsonResult<z.infer<T>>> {
  let rawText = "";
  try {
    rawText = await readBoundedText(request, maxBytes);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return { ok: false, response: jsonNoStore({ ok: false, error: error.message }, 413, request) };
    }
    return { ok: false, response: jsonNoStore({ ok: false, error: "Invalid request body" }, 400, request) };
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return { ok: false, response: jsonNoStore({ ok: false, error: "Invalid JSON body" }, 400, request) };
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: jsonNoStore({ ok: false, error: invalidPayloadMessage, issues: parsed.error.issues }, 400, request),
    };
  }

  return { ok: true, data: parsed.data };
}

export function mapSharedShoppingError(error: unknown, request: Request): NextResponse {
  if (error instanceof SelfShareError) {
    return jsonNoStore({ ok: false, error: error.message }, 400, request);
  }
  if (error instanceof ForbiddenShareError) {
    return jsonNoStore({ ok: false, error: error.message }, 403, request);
  }
  if (error instanceof NotFoundShareError) {
    return jsonNoStore({ ok: false, error: error.message }, 404, request);
  }
  if (error instanceof RangeMismatchShareError) {
    return jsonNoStore({ ok: false, error: error.message }, 409, request);
  }
  if (error instanceof PayloadTooLargeShareError) {
    return jsonNoStore({ ok: false, error: error.message }, 413, request);
  }
  if (error instanceof InviteCooldownError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      {
        status: 429,
        headers: {
          ...corsHeadersForRequest(request),
          "Cache-Control": "no-store",
          "Retry-After": String(error.retryAfterSec),
        },
      },
    );
  }
  return jsonNoStore({ ok: false, error: "Shared shopping service temporarily unavailable" }, 503, request);
}
