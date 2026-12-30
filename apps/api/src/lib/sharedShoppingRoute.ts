import { NextResponse } from "next/server";
import { requireAuthSession, type AuthedRouteResult } from "./authedRoute";
import { corsHeadersForRequest, jsonNoStore } from "./cors";
import type { RateLimitBucket } from "./rateLimit";
import {
  ForbiddenShareError,
  InviteCooldownError,
  NotFoundShareError,
  PayloadTooLargeShareError,
  RangeMismatchShareError,
  SelfShareError,
} from "./sharedShoppingDb";

export { readBoundedJsonBody, type BoundedJsonResult } from "./authedRoute";

export type SharedShoppingAuthResult = AuthedRouteResult;

export async function requireSharedShoppingSession(
  request: Request,
  bucket: RateLimitBucket = "share",
): Promise<SharedShoppingAuthResult> {
  return requireAuthSession(request, bucket, "Shared shopping service temporarily unavailable");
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
