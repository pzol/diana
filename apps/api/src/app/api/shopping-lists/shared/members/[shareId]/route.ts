import { RespondShoppingInviteRequestSchema, RespondShoppingInviteResponseSchema } from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { respondToShoppingListInvite, revokeShoppingListMember } from "@/lib/sharedShoppingDb";
import { mapSharedShoppingError, readBoundedJsonBody, requireSharedShoppingSession } from "@/lib/sharedShoppingRoute";

const RESPOND_MAX_BODY_BYTES = 4 * 1024;
const MAX_SHARE_ID_LENGTH = 128;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function PATCH(request: Request, context: { params: Promise<{ shareId: string }> }) {
  return withOtelRoute("PATCH /api/shopping-lists/shared/members/[shareId]", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "share");
    if (!auth.ok) {
      return auth.response;
    }

    const { shareId } = await context.params;
    const trimmedShareId = shareId?.trim() ?? "";
    if (trimmedShareId.length === 0 || trimmedShareId.length > MAX_SHARE_ID_LENGTH) {
      return jsonNoStore({ ok: false, error: "Invalid shareId" }, 400, request);
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      RESPOND_MAX_BODY_BYTES,
      RespondShoppingInviteRequestSchema,
      "Invalid invite action",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      const result = await respondToShoppingListInvite(auth.client, {
        shareId: trimmedShareId,
        memberOwnerId: auth.session.ownerId,
        action: bodyResult.data.action,
      });

      const validated = RespondShoppingInviteResponseSchema.parse(result);
      addAttrs({ "shared_shopping.invite_response": validated.status });
      return jsonNoStore(validated, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ shareId: string }> }) {
  return withOtelRoute("DELETE /api/shopping-lists/shared/members/[shareId]", request, async (_trace, addAttrs) => {
    const auth = await requireSharedShoppingSession(request, "share");
    if (!auth.ok) {
      return auth.response;
    }

    const { shareId } = await context.params;
    const trimmedShareId = shareId?.trim() ?? "";
    if (trimmedShareId.length === 0 || trimmedShareId.length > MAX_SHARE_ID_LENGTH) {
      return jsonNoStore({ ok: false, error: "Invalid shareId" }, 400, request);
    }

    try {
      const result = await revokeShoppingListMember(auth.client, {
        shareId: trimmedShareId,
        actorOwnerId: auth.session.ownerId,
      });

      addAttrs({ "shared_shopping.removed": result.removed });
      return jsonNoStore(result, 200, request);
    } catch (error) {
      return mapSharedShoppingError(error, request);
    }
  });
}
