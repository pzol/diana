import {
  PublishSharedShoppingSnapshotRequestSchema,
  PublishSharedShoppingSnapshotResponseSchema,
} from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { MAX_SERIALIZED_SNAPSHOT_BYTES, publishOwnerShoppingListSnapshot } from "@/lib/sharedShoppingDb";
import { mapSharedShoppingError, readBoundedJsonBody, requireSharedShoppingSession } from "@/lib/sharedShoppingRoute";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function PUT(request: Request, context: { params: Promise<{ ownerId: string }> }) {
  return withOtelRoute("PUT /api/shopping-lists/shared/[ownerId]/snapshot", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "share");
    if (!auth.ok) {
      return auth.response;
    }

    const { ownerId } = await context.params;
    const trimmedOwnerId = ownerId?.trim() ?? "";
    if (trimmedOwnerId.length === 0) {
      return jsonNoStore({ ok: false, error: "Invalid ownerId" }, 400, request);
    }

    if (auth.session.ownerId !== trimmedOwnerId) {
      return jsonNoStore({ ok: false, error: "Only the list owner can publish snapshots" }, 403, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      MAX_SERIALIZED_SNAPSHOT_BYTES,
      PublishSharedShoppingSnapshotRequestSchema,
      "Invalid shopping list snapshot payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await publishOwnerShoppingListSnapshot(auth.client, {
        ownerId: auth.session.ownerId,
        ...(auth.session.name !== undefined ? { ownerName: auth.session.name } : {}),
        weekKey: bodyResult.data.weekKey,
        rangeStart: bodyResult.data.rangeStart,
        rangeEnd: bodyResult.data.rangeEnd,
        snapshot: bodyResult.data.snapshot,
      });

      const validated = PublishSharedShoppingSnapshotResponseSchema.parse({
        ok: true,
        rev: result.rev,
        updatedAt: result.updatedAt,
        snapshot: result.snapshot,
      });
      addAttrs({
        "shared_shopping.rev": validated.rev,
        "shared_shopping.items": validated.snapshot.items.length,
      });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}
