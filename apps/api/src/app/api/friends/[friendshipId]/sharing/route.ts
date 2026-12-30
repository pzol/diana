import { UpdateFriendSharingRequestSchema, UpdateFriendSharingResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { updateFriendLogSharing } from "@/lib/friendsDb";
import { mapFriendsError, readBoundedJsonBody, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

const SHARING_MAX_BODY_BYTES = 4 * 1024;
const MAX_FRIENDSHIP_ID_LENGTH = 128;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function PATCH(request: Request, context: { params: Promise<{ friendshipId: string }> }) {
  return withOtelRoute("PATCH /api/friends/[friendshipId]/sharing", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const { friendshipId } = await context.params;
    const trimmedFriendshipId = friendshipId?.trim() ?? "";
    if (trimmedFriendshipId.length === 0 || trimmedFriendshipId.length > MAX_FRIENDSHIP_ID_LENGTH) {
      return jsonNoStore({ ok: false, error: "Invalid friendshipId" }, 400, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      SHARING_MAX_BODY_BYTES,
      UpdateFriendSharingRequestSchema,
      "Invalid sharing settings",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await updateFriendLogSharing(
        auth.client,
        auth.session.ownerId,
        trimmedFriendshipId,
        bodyResult.data.canViewMyLog,
      );
      const validated = UpdateFriendSharingResponseSchema.parse(result);
      addAttrs({ "friends.can_view_my_log": validated.friend.canViewMyLog });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
