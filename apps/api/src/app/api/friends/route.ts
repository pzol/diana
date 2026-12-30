import { ListFriendsResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { listFriendsForUser } from "@/lib/friendsDb";
import { mapFriendsError, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/friends", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    try {
      const result = await listFriendsForUser(auth.client, auth.session.ownerId);
      const validated = ListFriendsResponseSchema.parse(result);
      addAttrs({
        "friends.count": validated.friends.length,
        "friends.incoming_invites": validated.incomingInvites.length,
        "friends.outgoing_invites": validated.outgoingInvites.length,
      });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
