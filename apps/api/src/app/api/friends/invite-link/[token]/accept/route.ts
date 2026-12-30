import {
  AcceptFriendInviteLinkRequestSchema,
  AcceptFriendInviteLinkResponseSchema,
  FriendInviteTokenSchema,
} from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { acceptFriendInviteLink } from "@/lib/friendsDb";
import { mapFriendsError, readBoundedJsonBody, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

const ACCEPT_INVITE_LINK_MAX_BODY_BYTES = 8 * 1024;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  return withOtelRoute("POST /api/friends/invite-link/[token]/accept", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const { token } = await context.params;
    const parsedToken = FriendInviteTokenSchema.safeParse(token);
    if (!parsedToken.success) {
      return jsonNoStore({ ok: false, error: "Invite link not found" }, 404, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      ACCEPT_INVITE_LINK_MAX_BODY_BYTES,
      AcceptFriendInviteLinkRequestSchema,
      "Invalid accept invite request",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await acceptFriendInviteLink(
        auth.client,
        auth.session,
        parsedToken.data,
        bodyResult.data.shareMyLog,
      );
      const validated = AcceptFriendInviteLinkResponseSchema.parse(result);
      addAttrs({ "friends.invite_link_accept_status": validated.status });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
