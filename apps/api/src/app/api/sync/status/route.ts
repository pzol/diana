import { SyncStatusResponseSchema } from "@diana/contracts";
import { authorizeSyncRequest } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb, getSyncStatus } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/sync/status", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "sync");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }
    const { searchParams } = new URL(request.url);
    const ownerId = searchParams.get("ownerId")?.trim() || undefined;

    try {
      const { client, driver } = getDefaultSyncDb();
      const auth = await authorizeSyncRequest(client, request, ownerId);
      if (!auth.ok) {
        return jsonWithCors({ ok: false, error: auth.error }, auth.status);
      }
      addAttrs({ "auth.mode": auth.mode });

      const effectiveOwnerId = ownerId ?? (auth.mode === "session" ? auth.ownerId : undefined);
      if (effectiveOwnerId) addAttrs({ "sync.owner_id": effectiveOwnerId });

      const result = await getSyncStatus(client, driver, effectiveOwnerId);
      const validated = SyncStatusResponseSchema.parse(result);
      addAttrs({
        "sync.driver": validated.driver,
        "sync.server_seq": validated.serverSeq,
        "sync.total_records": validated.totalRecords,
      });
      return jsonWithCors(validated);
    } catch {
      return jsonWithCors({ ok: false, error: "Sync database temporarily unavailable" }, 503);
    }
  });
}
