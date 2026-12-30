import { SendMealToFriendRequestSchema, SendMealToFriendResponseSchema, SHARE_MAX_BODY_BYTES } from "@diana/contracts";
import { readBoundedJsonBody, requireAuthSession } from "@/lib/authedRoute";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import {
  FriendAccountUnavailableError,
  NotFriendsError,
  SelfMealShareError,
  sendMealShareToFriendWithMeta,
} from "@/lib/notificationsDb";
import { withOtelRoute } from "@/lib/otel";
import { buildMealSharePushMessage, dispatchPushNotificationBestEffort } from "@/lib/pushDelivery";

const SEND_MEAL_TO_FRIEND_MAX_BODY_BYTES = SHARE_MAX_BODY_BYTES + 4096;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/shares/send-to-friend", request, async (_trace, addAttrs) => {
    const auth = await requireAuthSession(request, "share", "Share service temporarily unavailable");
    if (!auth.ok) {
      return auth.response;
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      SEND_MEAL_TO_FRIEND_MAX_BODY_BYTES,
      SendMealToFriendRequestSchema,
      "Invalid send-meal-to-friend payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await sendMealShareToFriendWithMeta(
        auth.client,
        {
          ownerId: auth.session.ownerId,
          ...(auth.session.email !== undefined ? { email: auth.session.email } : {}),
          ...(auth.session.name !== undefined ? { name: auth.session.name } : {}),
        },
        bodyResult.data.friendOwnerId,
        bodyResult.data.meal,
      );
      const validated = SendMealToFriendResponseSchema.parse(result.response);
      addAttrs({ "share.items": bodyResult.data.meal.items.length });
      dispatchPushNotificationBestEffort(
        auth.client,
        bodyResult.data.friendOwnerId,
        buildMealSharePushMessage({
          ...(result.meta.senderName !== undefined ? { senderName: result.meta.senderName } : {}),
          senderEmailMasked: result.meta.senderEmailMasked,
          shareId: validated.shareId,
          notificationId: validated.notificationId,
          mealTitle: result.meta.mealTitle,
          mealKcal: result.meta.mealKcal,
        }),
      );
      return jsonNoStore(validated, 201, request);
    } catch (error) {
      if (error instanceof SelfMealShareError) {
        return jsonNoStore({ ok: false, error: error.message }, 400, request);
      }
      if (error instanceof NotFriendsError) {
        return jsonNoStore({ ok: false, error: error.message }, 403, request);
      }
      if (error instanceof FriendAccountUnavailableError) {
        return jsonNoStore({ ok: false, error: error.message }, 404, request);
      }
      return jsonNoStore({ ok: false, error: "Share service temporarily unavailable" }, 503, request);
    }
  });
}
