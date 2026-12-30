import { CreateFriendInviteLinkRequestSchema, CreateFriendInviteLinkResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { createFriendInviteLink } from "@/lib/friendsDb";
import { mapFriendsError, readBoundedJsonBody, requireFriendsSession } from "@/lib/friendsRoute";
import { resolvePublicOrigin } from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimitByKey, rateLimitedResponse } from "@/lib/rateLimit";

const INVITE_LINK_MAX_BODY_BYTES = 8 * 1024;
const INVITE_LINK_OWNER_RATE_LIMIT = { maxRequests: 10, windowMs: 15 * 60_000 } as const;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/friends/invite-link", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const ownerRl = checkRateLimitByKey(`friend-invite-link:${auth.session.ownerId}`, INVITE_LINK_OWNER_RATE_LIMIT);
    if (!ownerRl.allowed) {
      return rateLimitedResponse(ownerRl.retryAfterSec, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      INVITE_LINK_MAX_BODY_BYTES,
      CreateFriendInviteLinkRequestSchema,
      "Invalid invite link request",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const publicOrigin = resolvePublicOrigin(request);
      const result = await createFriendInviteLink(auth.client, auth.session, bodyResult.data.shareMyLog, publicOrigin);
      const validated = CreateFriendInviteLinkResponseSchema.parse(result);
      addAttrs({ "friends.invite_link_shares_log": validated.creatorSharesLog });
      return jsonNoStore(validated, 201, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
