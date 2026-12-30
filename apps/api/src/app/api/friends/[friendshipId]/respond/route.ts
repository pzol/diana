import { RespondFriendInviteRequestSchema, RespondFriendInviteResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { respondToFriendInvite } from "@/lib/friendsDb";
import { mapFriendsError, readBoundedJsonBody, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

const RESPOND_MAX_BODY_BYTES = 4 * 1024;
const MAX_FRIENDSHIP_ID_LENGTH = 128;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request, context: { params: Promise<{ friendshipId: string }> }) {
  return withOtelRoute("POST /api/friends/[friendshipId]/respond", request, async (_trace, addAttrs) => {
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
      RESPOND_MAX_BODY_BYTES,
      RespondFriendInviteRequestSchema,
      "Invalid invite response",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await respondToFriendInvite(
        auth.client,
        auth.session.ownerId,
        trimmedFriendshipId,
        bodyResult.data.action,
        bodyResult.data.shareMyLog,
      );
      const validated = RespondFriendInviteResponseSchema.parse(result);
      addAttrs({ "friends.invite_response": validated.status });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
