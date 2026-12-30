import { InviteFriendRequestSchema, InviteFriendResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { getFriendshipRecipientOwnerId, inviteFriendByEmail, maskOptionalEmail } from "@/lib/friendsDb";
import { mapFriendsError, readBoundedJsonBody, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";
import { buildFriendInvitePushMessage, runPushNotificationBestEffort, schedulePushDispatch } from "@/lib/pushDelivery";
import { checkRateLimitByKey, rateLimitedResponse } from "@/lib/rateLimit";

const INVITE_MAX_BODY_BYTES = 8 * 1024;
const INVITE_OWNER_RATE_LIMIT = { maxRequests: 10, windowMs: 15 * 60_000 } as const;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/friends/invite", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const ownerRl = checkRateLimitByKey(`friend-invite:${auth.session.ownerId}`, INVITE_OWNER_RATE_LIMIT);
    if (!ownerRl.allowed) {
      return rateLimitedResponse(ownerRl.retryAfterSec, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      INVITE_MAX_BODY_BYTES,
      InviteFriendRequestSchema,
      "Invalid email address",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await inviteFriendByEmail(
        auth.client,
        auth.session,
        bodyResult.data.email,
        bodyResult.data.shareMyLog,
      );
      const validated = InviteFriendResponseSchema.parse(result);
      addAttrs({ "friends.invite_status": validated.status });
      if (validated.status === "invited" && validated.invite) {
        const friendshipId = validated.invite.friendshipId;
        schedulePushDispatch(
          async () => {
            const recipientOwnerId = await getFriendshipRecipientOwnerId(auth.client, friendshipId);
            if (recipientOwnerId) {
              await runPushNotificationBestEffort(
                auth.client,
                recipientOwnerId,
                buildFriendInvitePushMessage({
                  ...(auth.session.name !== undefined ? { senderName: auth.session.name } : {}),
                  senderEmailMasked: maskOptionalEmail(auth.session.email),
                  friendshipId,
                }),
              );
            }
          },
          { kind: "friend_invite" },
        );
      }
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
