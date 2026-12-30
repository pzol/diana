import { FriendInviteTokenSchema, GetFriendInviteLinkResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { getFriendInviteLinkInfo } from "@/lib/friendsDb";
import { mapFriendsError } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request, context: { params: Promise<{ token: string }> }) {
  return withOtelRoute("GET /api/friends/invite-link/[token]", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "friends");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const { token } = await context.params;
    const parsedToken = FriendInviteTokenSchema.safeParse(token);
    if (!parsedToken.success) {
      return jsonNoStore({ ok: false, error: "Invite link not found" }, 404, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const result = await getFriendInviteLinkInfo(client, parsedToken.data);
      const validated = GetFriendInviteLinkResponseSchema.parse(result);
      addAttrs({ "friends.invite_link_status": validated.status });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
