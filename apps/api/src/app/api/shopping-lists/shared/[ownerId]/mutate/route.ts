import { MutateSharedShoppingListRequestSchema, MutateSharedShoppingListResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { applySharedShoppingMutation } from "@/lib/sharedShoppingDb";
import { mapSharedShoppingError, readBoundedJsonBody, requireSharedShoppingSession } from "@/lib/sharedShoppingRoute";

const MUTATE_MAX_BODY_BYTES = 64 * 1024;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request, context: { params: Promise<{ ownerId: string }> }) {
  return withOtelRoute("POST /api/shopping-lists/shared/[ownerId]/mutate", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "share");
    if (!auth.ok) {
      return auth.response;
    }

    const { ownerId } = await context.params;
    const trimmedOwnerId = ownerId?.trim() ?? "";
    if (trimmedOwnerId.length === 0) {
      return jsonNoStore({ ok: false, error: "Invalid ownerId" }, 400, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      MUTATE_MAX_BODY_BYTES,
      MutateSharedShoppingListRequestSchema,
      "Invalid shopping list mutation payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await applySharedShoppingMutation(auth.client, {
        listOwnerId: trimmedOwnerId,
        actorOwnerId: auth.session.ownerId,
        ...(auth.session.name !== undefined ? { actorName: auth.session.name } : {}),
        weekKey: bodyResult.data.weekKey,
        rangeStart: bodyResult.data.rangeStart,
        rangeEnd: bodyResult.data.rangeEnd,
        mutation: bodyResult.data.mutation,
      });

      const validated = MutateSharedShoppingListResponseSchema.parse(result);
      addAttrs({
        "shared_shopping.mutation_type": bodyResult.data.mutation.type,
        "shared_shopping.rev": validated.rev,
      });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}
