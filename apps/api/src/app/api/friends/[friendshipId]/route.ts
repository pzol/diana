import { RemoveFriendResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { removeFriendship } from "@/lib/friendsDb";
import { mapFriendsError, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

const MAX_FRIENDSHIP_ID_LENGTH = 128;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function DELETE(request: Request, context: { params: Promise<{ friendshipId: string }> }) {
  return withOtelRoute("DELETE /api/friends/[friendshipId]", request, async () => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const { friendshipId } = await context.params;
    const trimmedFriendshipId = friendshipId?.trim() ?? "";
    if (trimmedFriendshipId.length === 0 || trimmedFriendshipId.length > MAX_FRIENDSHIP_ID_LENGTH) {
      return jsonNoStore({ ok: false, error: "Invalid friendshipId" }, 400, request);
    }

    try {
      const result = await removeFriendship(auth.client, auth.session.ownerId, trimmedFriendshipId);
      const validated = RemoveFriendResponseSchema.parse(result);
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
