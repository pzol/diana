import { CreateShareRequestSchema, CreateShareResponseSchema, SHARE_MAX_BODY_BYTES } from "@diana/contracts";
import { authorizeSyncRequest } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { createSharedMeal } from "@/lib/shareDb";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/shares", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "share");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > SHARE_MAX_BODY_BYTES) {
      return jsonWithCors(
        { ok: false, error: `Share payload exceeds ${SHARE_MAX_BODY_BYTES} byte limit` },
        413,
        request,
      );
    }

    let rawText = "";
    let body: unknown;
    let jsonInvalid = false;
    try {
      rawText = await request.text();
    } catch {
      jsonInvalid = true;
    }

    if (!jsonInvalid && Buffer.byteLength(rawText, "utf8") > SHARE_MAX_BODY_BYTES) {
      return jsonWithCors(
        { ok: false, error: `Share payload exceeds ${SHARE_MAX_BODY_BYTES} byte limit` },
        413,
        request,
      );
    }

    if (!jsonInvalid) {
      try {
        body = JSON.parse(rawText);
      } catch {
        jsonInvalid = true;
      }
    }

    try {
      const { client } = getDefaultSyncDb();
      const auth = await authorizeSyncRequest(client, request);
      if (!auth.ok) {
        return jsonWithCors({ ok: false, error: auth.error }, auth.status, request);
      }
      addAttrs({ "auth.mode": auth.mode });

      if (jsonInvalid) {
        return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400, request);
      }

      const parsed = CreateShareRequestSchema.safeParse(body);
      if (!parsed.success) {
        return jsonWithCors(
          { ok: false, error: "Invalid shared meal payload", issues: parsed.error.issues },
          400,
          request,
        );
      }

      const created = await createSharedMeal(client, parsed.data, {
        ...(auth.ownerId ? { createdByOwnerId: auth.ownerId } : {}),
      });
      const validated = CreateShareResponseSchema.parse({ ok: true, ...created });
      addAttrs({ "share.items": parsed.data.items.length });
      return jsonWithCors(validated, 201, request);
    } catch {
      return jsonWithCors({ ok: false, error: "Share service temporarily unavailable" }, 503, request);
    }
  });
}
