import { DeleteAccountResponseSchema } from "@diana/contracts";
import { deleteAccountByOwnerId, extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

function noStoreJson(data: unknown, status: number, request: Request) {
  const response = jsonWithCors(data, status, request);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function DELETE(request: Request) {
  return withOtelRoute("DELETE /api/auth/account", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const token = extractBearerToken(request);
    if (!token) {
      addAttrs({ "auth.authenticated": false });
      return noStoreJson({ error: "Unauthorized" }, 401, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const session = await getAuthSessionByToken(client, token);
      if (!session) {
        addAttrs({ "auth.authenticated": false });
        return noStoreJson({ error: "Unauthorized" }, 401, request);
      }

      const result = await deleteAccountByOwnerId(client, session.ownerId);
      const validated = DeleteAccountResponseSchema.parse(result);

      addAttrs({
        "auth.authenticated": true,
        "auth.owner_id": validated.deletedOwnerId,
        "account.deleted_sync_records": validated.deleted.syncRecords,
        "account.deleted_sync_devices": validated.deleted.syncDevices,
        "account.deleted_auth_sessions": validated.deleted.authSessions,
        "account.deleted_oauth_grants": validated.deleted.oauthTokens,
        "account.deleted_shared_meals": validated.deleted.sharedMeals,
      });

      return noStoreJson(validated, 200, request);
    } catch {
      return noStoreJson({ error: "Auth database temporarily unavailable" }, 503, request);
    }
  });
}
