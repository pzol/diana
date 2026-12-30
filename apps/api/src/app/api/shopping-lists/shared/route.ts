import { DateKeySchema, ListSharedShoppingListsResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { listSharedShoppingListsForUser } from "@/lib/sharedShoppingDb";
import { mapSharedShoppingError, requireSharedShoppingSession } from "@/lib/sharedShoppingRoute";

const MAX_CURSOR_LENGTH = 500;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/shopping-lists/shared", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "share");
    if (!auth.ok) {
      return auth.response;
    }

    const url = new URL(request.url);
    const cursorParam = url.searchParams.get("cursor");
    let cursor: string | undefined;
    if (cursorParam !== null && cursorParam.trim().length > 0) {
      const trimmed = cursorParam.trim();
      if (trimmed.length > MAX_CURSOR_LENGTH) {
        return jsonNoStore({ ok: false, error: "Invalid cursor query parameter" }, 400, request);
      }
      cursor = trimmed;
    }

    const weekKeyParam = url.searchParams.get("weekKey");
    let weekKey: string | undefined;
    if (weekKeyParam !== null && weekKeyParam.trim().length > 0) {
      const parsedWeek = DateKeySchema.safeParse(weekKeyParam.trim());
      if (!parsedWeek.success) {
        return jsonNoStore({ ok: false, error: "Invalid weekKey query parameter" }, 400, request);
      }
      weekKey = parsedWeek.data;
    }

    try {
      const result = await listSharedShoppingListsForUser(auth.client, {
        ownerId: auth.session.ownerId,
        ...(cursor !== undefined ? { cursor } : {}),
        ...(weekKey !== undefined ? { weekKey } : {}),
      });

      const validated = ListSharedShoppingListsResponseSchema.parse(result);
      addAttrs({
        "shared_shopping.lists": validated.lists.length,
        "shared_shopping.unchanged": validated.unchanged === true,
      });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}
