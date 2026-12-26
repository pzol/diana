import { GoogleAuthExchangeRequestSchema, GoogleAuthExchangeResponseSchema } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { GoogleAuthError, verifyGoogleIdToken } from "@/lib/googleAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/auth/google", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400);
    }

    const parsed = GoogleAuthExchangeRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonWithCors(
        {
          ok: false,
          error: "Invalid Google auth payload",
          issues: parsed.error.issues,
        },
        400,
      );
    }

    if (parsed.data.platform) {
      addAttrs({ "auth.platform": parsed.data.platform });
    }

    let identity;
    try {
      identity = await verifyGoogleIdToken(parsed.data.idToken);
    } catch (error) {
      if (error instanceof GoogleAuthError) {
        return jsonWithCors({ ok: false, error: error.message }, error.status);
      }
      return jsonWithCors({ ok: false, error: "Google token verification failed" }, 401);
    }

    try {
      const { client } = getDefaultSyncDb();
      const result = await bindGoogleAccountAndCreateSession(client, identity, {
        currentOwnerId: parsed.data.currentOwnerId,
        deviceId: parsed.data.deviceId,
      });
      const validated = GoogleAuthExchangeResponseSchema.parse(result);
      addAttrs({
        "auth.owner_id": validated.user.ownerId,
        "auth.adopted_existing_owner": validated.adoptedExistingOwner,
      });
      return jsonWithCors(validated);
    } catch {
      return jsonWithCors({ ok: false, error: "Auth database temporarily unavailable" }, 503);
    }
  });
}
