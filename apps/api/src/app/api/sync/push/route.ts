import {
  FoodPhotoSchema,
  MealMedalSyncPayloadSchema,
  SYNC_MAX_BATCH_BYTES,
  SyncPushRequestSchema,
  SyncPushResponseSchema,
  type SyncPushRequest,
} from "@diana/contracts";
import { authorizeSyncRequest } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { applySyncPush, DeletedOwnerError, getDefaultSyncDb } from "@/lib/syncDb";

interface SyncPayloadValidationIssue {
  path: Array<string | number>;
  message: string;
}

function validateFoodPhotoUpserts(records: SyncPushRequest["records"]): SyncPayloadValidationIssue[] {
  const issues: SyncPayloadValidationIssue[] = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || rec.entityType !== "food_photo" || rec.op !== "upsert") {
      continue;
    }

    const photoParsed = FoodPhotoSchema.safeParse(rec.payload);
    if (!photoParsed.success) {
      for (const issue of photoParsed.error.issues) {
        issues.push({
          path: [
            "records",
            i,
            "payload",
            ...issue.path.map((segment) => (typeof segment === "symbol" ? String(segment) : segment)),
          ],
          message: issue.message,
        });
      }
      continue;
    }

    if (photoParsed.data.id !== rec.recordId) {
      issues.push({
        path: ["records", i, "payload", "id"],
        message: "Food photo payload id must match recordId",
      });
    }

    if (rec.dateKey !== undefined && rec.dateKey !== photoParsed.data.date) {
      issues.push({
        path: ["records", i, "dateKey"],
        message: "Food photo record dateKey must match payload date",
      });
    }
  }

  return issues;
}

function validateMealMedalUpserts(records: SyncPushRequest["records"]): SyncPayloadValidationIssue[] {
  const issues: SyncPayloadValidationIssue[] = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || rec.entityType !== "meal_medal" || rec.op !== "upsert") {
      continue;
    }

    const medalParsed = MealMedalSyncPayloadSchema.safeParse(rec.payload);
    if (!medalParsed.success) {
      for (const issue of medalParsed.error.issues) {
        issues.push({
          path: [
            "records",
            i,
            "payload",
            ...issue.path.map((segment) => (typeof segment === "symbol" ? String(segment) : segment)),
          ],
          message: issue.message,
        });
      }
    }
  }

  return issues;
}

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/sync/push", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "sync");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > SYNC_MAX_BATCH_BYTES) {
      return jsonWithCors({ ok: false, error: `Sync batch exceeds ${SYNC_MAX_BATCH_BYTES} byte limit` }, 413, request);
    }

    let rawText = "";
    let body: unknown;
    let jsonInvalid = false;
    try {
      rawText = await request.text();
    } catch {
      jsonInvalid = true;
    }

    if (!jsonInvalid && Buffer.byteLength(rawText, "utf8") > SYNC_MAX_BATCH_BYTES) {
      return jsonWithCors({ ok: false, error: `Sync batch exceeds ${SYNC_MAX_BATCH_BYTES} byte limit` }, 413, request);
    }

    if (!jsonInvalid) {
      try {
        body = JSON.parse(rawText);
      } catch {
        jsonInvalid = true;
      }
    }

    const parsed = jsonInvalid ? null : SyncPushRequestSchema.safeParse(body);
    const targetOwnerId = parsed?.success ? parsed.data.ownerId : undefined;

    try {
      const { client } = getDefaultSyncDb();
      const auth = await authorizeSyncRequest(client, request, targetOwnerId);
      if (!auth.ok) {
        return jsonWithCors({ ok: false, error: auth.error }, auth.status, request);
      }
      addAttrs({ "auth.mode": auth.mode });

      if (jsonInvalid) {
        return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400, request);
      }
      if (!parsed || !parsed.success) {
        return jsonWithCors(
          {
            ok: false,
            error: "Invalid sync push payload",
            issues: parsed?.error.issues ?? [],
          },
          400,
          request,
        );
      }

      const foodPhotoIssues = validateFoodPhotoUpserts(parsed.data.records);
      if (foodPhotoIssues.length > 0) {
        return jsonWithCors(
          {
            ok: false,
            error: "Invalid food_photo payload",
            issues: foodPhotoIssues,
          },
          400,
          request,
        );
      }

      const mealMedalIssues = validateMealMedalUpserts(parsed.data.records);
      if (mealMedalIssues.length > 0) {
        return jsonWithCors(
          {
            ok: false,
            error: "Invalid meal_medal payload",
            issues: mealMedalIssues,
          },
          400,
          request,
        );
      }

      addAttrs({
        "sync.owner_id": parsed.data.ownerId,
        "sync.device_id": parsed.data.deviceId,
        "sync.platform": parsed.data.platform,
        "sync.records_in": parsed.data.records.length,
      });

      const result = await applySyncPush(client, parsed.data);
      const validated = SyncPushResponseSchema.parse(result);
      addAttrs({
        "sync.applied": validated.applied,
        "sync.ignored_stale": validated.ignoredStale,
        "sync.server_seq": validated.serverSeq,
      });
      return jsonWithCors(validated, 200, request);
    } catch (error) {
      if (error instanceof DeletedOwnerError) {
        return jsonWithCors({ ok: false, error: "Account has been deleted" }, 401, request);
      }
      return jsonWithCors({ ok: false, error: "Sync database temporarily unavailable" }, 503, request);
    }
  });
}
