import {
  RegisterPushTokenRequestSchema,
  RegisterPushTokenResponseSchema,
  UnregisterPushTokenRequestSchema,
  UnregisterPushTokenResponseSchema,
} from "@diana/contracts";
import { readBoundedJsonBody, requireAuthSession } from "@/lib/authedRoute";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { deletePushDeviceToken, upsertPushDeviceToken } from "@/lib/pushTokensDb";

const PUSH_TOKEN_MAX_BODY_BYTES = 8 * 1024;
const UNAVAILABLE_MESSAGE = "Push notification service temporarily unavailable";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/push/tokens", request, async (_trace, addAttrs) => {
    const auth = await requireAuthSession(request, "push", UNAVAILABLE_MESSAGE);
    if (!auth.ok) {
      return auth.response;
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      PUSH_TOKEN_MAX_BODY_BYTES,
      RegisterPushTokenRequestSchema,
      "Invalid push token registration payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      await upsertPushDeviceToken(auth.client, auth.session.ownerId, bodyResult.data);
      addAttrs({ "push.platform": bodyResult.data.platform });
      return jsonNoStore(RegisterPushTokenResponseSchema.parse({ ok: true }), 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: UNAVAILABLE_MESSAGE }, 503, request);
    }
  });
}

export async function DELETE(request: Request) {
  return withOtelRoute("DELETE /api/push/tokens", request, async () => {
    const auth = await requireAuthSession(request, "push", UNAVAILABLE_MESSAGE);
    if (!auth.ok) {
      return auth.response;
    }

    const bodyResult = await readBoundedJsonBody(
      request,
      PUSH_TOKEN_MAX_BODY_BYTES,
      UnregisterPushTokenRequestSchema,
      "Invalid push token unregistration payload",
    );
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    try {
      await deletePushDeviceToken(auth.client, auth.session.ownerId, bodyResult.data.token);
      return jsonNoStore(UnregisterPushTokenResponseSchema.parse({ ok: true }), 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: UNAVAILABLE_MESSAGE }, 503, request);
    }
  });
}
