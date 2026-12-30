import { DateKeySchema, FriendFoodLogResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { getFriendFoodLogForDate } from "@/lib/friendsDb";
import { mapFriendsError, requireFriendsSession } from "@/lib/friendsRoute";
import { withOtelRoute } from "@/lib/otel";

const MAX_OWNER_ID_LENGTH = 200;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

/**
 * Serves `GET /api/friends/:friendOwnerId/food-log?date=YYYY-MM-DD`.
 * Nested under `[friendshipId]` because Next.js App Router requires a single dynamic
 * segment slug name at each directory level.
 */
export async function GET(request: Request, context: { params: Promise<{ friendshipId: string }> }) {
  return withOtelRoute("GET /api/friends/[friendOwnerId]/food-log", request, async (_trace, addAttrs) => {
    const auth = await requireFriendsSession(request, "friends");
    if (!auth.ok) {
      return auth.response;
    }

    const { friendshipId: rawFriendOwnerId } = await context.params;
    const friendOwnerId = rawFriendOwnerId?.trim() ?? "";
    if (friendOwnerId.length === 0 || friendOwnerId.length > MAX_OWNER_ID_LENGTH) {
      return jsonNoStore({ ok: false, error: "Invalid friendOwnerId" }, 400, request);
    }

    const url = new URL(request.url);
    const dateParam = url.searchParams.get("date")?.trim() ?? "";
    const parsedDate = DateKeySchema.safeParse(dateParam);
    if (!parsedDate.success) {
      return jsonNoStore({ ok: false, error: "Invalid date query parameter (expected YYYY-MM-DD)" }, 400, request);
    }

    try {
      const result = await getFriendFoodLogForDate(auth.client, auth.session.ownerId, friendOwnerId, parsedDate.data);
      const validated = FriendFoodLogResponseSchema.parse(result);
      addAttrs({
        "friends.food_log_entries": validated.entries.length,
        "friends.food_log_date": validated.date,
      });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapFriendsError(error, request);
    }
  });
}
