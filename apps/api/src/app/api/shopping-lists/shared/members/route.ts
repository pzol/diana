import { InviteShoppingMemberRequestSchema, InviteShoppingMemberResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { maskOptionalEmail } from "@/lib/friendsDb";
import { withOtelRoute } from "@/lib/otel";
import {
  buildShoppingListInvitePushMessage,
  runPushNotificationBestEffort,
  schedulePushDispatch,
} from "@/lib/pushDelivery";
import { checkRateLimitByKey, rateLimitedResponse } from "@/lib/rateLimit";
import { getShoppingShareMemberOwnerId, inviteShoppingListMember } from "@/lib/sharedShoppingDb";
import { mapSharedShoppingError, readBoundedJsonBody, requireSharedShoppingSession } from "@/lib/sharedShoppingRoute";

const INVITE_MAX_BODY_BYTES = 8 * 1024;
const INVITE_OWNER_RATE_LIMIT = { maxRequests: 10, windowMs: 15 * 60_000 } as const;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/shopping-lists/shared/members", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "auth");
    if (!auth.ok) {
      return auth.response;
    }

    const ownerRl = checkRateLimitByKey(`shopping-invite:${auth.session.ownerId}`, INVITE_OWNER_RATE_LIMIT);
    if (!ownerRl.allowed) {
      return rateLimitedResponse(ownerRl.retryAfterSec, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      INVITE_MAX_BODY_BYTES,
      InviteShoppingMemberRequestSchema,
      "Invalid invite request",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const target =
        bodyResult.data.friendOwnerId !== undefined
          ? { friendOwnerId: bodyResult.data.friendOwnerId }
          : { targetEmail: bodyResult.data.email };
      const result = await inviteShoppingListMember(auth.client, {
        ownerId: auth.session.ownerId,
        ...(auth.session.name !== undefined ? { ownerName: auth.session.name } : {}),
        ...(auth.session.email !== undefined ? { ownerEmail: auth.session.email } : {}),
        ...target,
      });

      const validated = InviteShoppingMemberResponseSchema.parse(result);
      addAttrs({ "shared_shopping.invite_status": validated.status });
      if (validated.status === "invited" && validated.member) {
        const shareId = validated.member.shareId;
        const knownMemberOwnerId = validated.member.memberOwnerId;
        schedulePushDispatch(
          async () => {
            const recipientOwnerId = knownMemberOwnerId ?? (await getShoppingShareMemberOwnerId(auth.client, shareId));
            if (recipientOwnerId) {
              await runPushNotificationBestEffort(
                auth.client,
                recipientOwnerId,
                buildShoppingListInvitePushMessage({
                  ...(auth.session.name !== undefined ? { senderName: auth.session.name } : {}),
                  senderEmailMasked: maskOptionalEmail(auth.session.email),
                  shareId,
                  ownerId: auth.session.ownerId,
                }),
              );
            }
          },
          { kind: "shopping_list_invite" },
        );
      }
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}
