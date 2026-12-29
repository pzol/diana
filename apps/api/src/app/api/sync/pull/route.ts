import { DateKeySchema, SyncEntityTypeSchema, SyncPullResponseSchema, type SyncEntityType } from "@diana/contracts";
import { authorizeSyncRequest } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb, pullSyncRecords } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/sync/pull", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "sync");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }
    const { searchParams } = new URL(request.url);
    const ownerId = searchParams.get("ownerId")?.trim() || undefined;

    try {
      const { client } = getDefaultSyncDb();
      const auth = await authorizeSyncRequest(client, request, ownerId);
      if (!auth.ok) {
        return jsonWithCors({ ok: false, error: auth.error }, auth.status);
      }
      addAttrs({ "auth.mode": auth.mode });

      if (!ownerId) {
        return jsonWithCors({ ok: false, error: "Missing required query parameter: ownerId" }, 400);
      }

      const rawSinceSeq = searchParams.get("sinceSeq");
      let sinceSeq: number | undefined;
      if (rawSinceSeq !== null && rawSinceSeq.trim() !== "") {
        const parsedSeq = Number(rawSinceSeq);
        if (!Number.isFinite(parsedSeq) || parsedSeq < 0) {
          return jsonWithCors({ ok: false, error: "Invalid sinceSeq query parameter" }, 400);
        }
        sinceSeq = Math.floor(parsedSeq);
      }

      const rawEntityType = searchParams.get("entityType")?.trim();
      let entityType: ReturnType<typeof SyncEntityTypeSchema.parse> | undefined;
      if (rawEntityType) {
        const parsedType = SyncEntityTypeSchema.safeParse(rawEntityType);
        if (!parsedType.success) {
          return jsonWithCors({ ok: false, error: "Invalid entityType query parameter" }, 400);
        }
        entityType = parsedType.data;
      }

      const rawDateFrom = searchParams.get("dateFrom")?.trim();
      let dateFrom: string | undefined;
      if (rawDateFrom) {
        const parsedFrom = DateKeySchema.safeParse(rawDateFrom);
        if (!parsedFrom.success) {
          return jsonWithCors({ ok: false, error: "Invalid dateFrom query parameter" }, 400);
        }
        dateFrom = parsedFrom.data;
      }

      const rawDateTo = searchParams.get("dateTo")?.trim();
      let dateTo: string | undefined;
      if (rawDateTo) {
        const parsedTo = DateKeySchema.safeParse(rawDateTo);
        if (!parsedTo.success) {
          return jsonWithCors({ ok: false, error: "Invalid dateTo query parameter" }, 400);
        }
        dateTo = parsedTo.data;
      }

      const rawLimit = searchParams.get("limit");
      let limit: number | undefined;
      if (rawLimit !== null && rawLimit.trim() !== "") {
        const parsedLimit = Number(rawLimit);
        if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) {
          return jsonWithCors({ ok: false, error: "Invalid limit query parameter" }, 400);
        }
        limit = Math.floor(parsedLimit);
      }

      const rawSyncCaps = searchParams.get("syncCaps");
      const syncCaps = new Set(
        (rawSyncCaps ?? "")
          .split(",")
          .map((cap) => cap.trim().toLowerCase())
          .filter(Boolean),
      );
      const excluded: SyncEntityType[] = [];
      if (entityType !== "recipe" && !syncCaps.has("recipe")) {
        excluded.push("recipe");
      }
      if (entityType !== "bowel_entry" && !syncCaps.has("bowel_entry")) {
        excluded.push("bowel_entry");
      }
      if (entityType !== "food_photo" && !syncCaps.has("food_photo")) {
        excluded.push("food_photo");
      }
      const excludeEntityTypes: SyncEntityType[] | undefined = excluded.length > 0 ? excluded : undefined;

      addAttrs({ "sync.owner_id": ownerId, "sync.since_seq": sinceSeq ?? 0 });

      const result = await pullSyncRecords(client, {
        ownerId,
        sinceSeq,
        entityType,
        excludeEntityTypes,
        dateFrom,
        dateTo,
        limit,
      });
      const validated = SyncPullResponseSchema.parse(result);
      addAttrs({
        "sync.records_out": validated.records.length,
        "sync.server_seq": validated.serverSeq,
        "sync.has_more": validated.hasMore,
      });
      return jsonWithCors(validated);
    } catch {
      return jsonWithCors({ ok: false, error: "Sync database temporarily unavailable" }, 503);
    }
  });
}
