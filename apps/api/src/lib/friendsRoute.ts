import { NextResponse } from "next/server";
import { requireAuthSession, type AuthedRouteResult } from "./authedRoute";
import { corsHeadersForRequest, jsonNoStore } from "./cors";
import {
  ForbiddenFriendError,
  FriendInviteCooldownError,
  InviteLinkUnavailableError,
  NotFoundFriendError,
  SelfFriendError,
} from "./friendsDb";
import type { RateLimitBucket } from "./rateLimit";

export { readBoundedJsonBody, type BoundedJsonResult } from "./authedRoute";

export type FriendsAuthResult = AuthedRouteResult;

export async function requireFriendsSession(
  request: Request,
  bucket: RateLimitBucket = "friends",
): Promise<FriendsAuthResult> {
  return requireAuthSession(request, bucket, "Friends service temporarily unavailable");
}

export function mapFriendsError(error: unknown, request: Request): NextResponse {
  if (error instanceof SelfFriendError) {
    return jsonNoStore({ ok: false, error: error.message }, 400, request);
  }
  if (error instanceof ForbiddenFriendError) {
    return jsonNoStore({ ok: false, error: error.message }, 403, request);
  }
  if (error instanceof NotFoundFriendError) {
    return jsonNoStore({ ok: false, error: error.message }, 404, request);
  }
  if (error instanceof InviteLinkUnavailableError) {
    return jsonNoStore({ ok: false, error: error.message }, 410, request);
  }
  if (error instanceof FriendInviteCooldownError) {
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
  return jsonNoStore({ ok: false, error: "Friends service temporarily unavailable" }, 503, request);
}
