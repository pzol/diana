import { LeaderboardUpsertRequestSchema, shiftDateKey, toDateKey, weekdayIndexFromDateKey } from "@diana/contracts";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { deleteLeaderboardEntry, upsertLeaderboardEntry } from "@/lib/leaderboardDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const LEADERBOARD_MAX_BODY_BYTES = 8 * 1024;

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function PUT(request: Request) {
  return withOtelRoute("PUT /api/leaderboard/me", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "leaderboard");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const token = extractBearerToken(request);
    if (!token) {
      addAttrs({ "auth.authenticated": false });
      return jsonNoStore({ ok: false, error: "Unauthorized" }, 401, request);
    }

    let ownerId: string;
    let client;
    try {
      ({ client } = getDefaultSyncDb());
      const session = await getAuthSessionByToken(client, token);
      if (!session) {
        addAttrs({ "auth.authenticated": false });
        return jsonNoStore({ ok: false, error: "Unauthorized" }, 401, request);
      }
      ownerId = session.ownerId;
    } catch {
      return jsonNoStore({ ok: false, error: "Leaderboard database temporarily unavailable" }, 503, request);
    }

    let rawBody: string;
    try {
      rawBody = await readBoundedText(request, LEADERBOARD_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonNoStore({ ok: false, error: error.message }, 413, request);
      }
      return jsonNoStore({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonNoStore({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    const parsed = LeaderboardUpsertRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { ok: false, error: "Invalid leaderboard payload", issues: parsed.error.issues },
        400,
        request,
      );
    }

    const todayKey = toDateKey(new Date());
    const currentMonday = shiftDateKey(todayKey, -weekdayIndexFromDateKey(todayKey));
    if (parsed.data.weekKey > currentMonday) {
      return jsonNoStore({ ok: false, error: "weekKey cannot be in the future" }, 400, request);
    }

    try {
      await upsertLeaderboardEntry(client, ownerId, parsed.data);
      addAttrs({
        "auth.authenticated": true,
        "auth.owner_id": ownerId,
        "leaderboard.week_key": parsed.data.weekKey,
      });
      return jsonNoStore({ ok: true }, 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: "Leaderboard database temporarily unavailable" }, 503, request);
    }
  });
}

export async function DELETE(request: Request) {
  return withOtelRoute("DELETE /api/leaderboard/me", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "leaderboard");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const token = extractBearerToken(request);
    if (!token) {
      addAttrs({ "auth.authenticated": false });
      return jsonNoStore({ ok: false, error: "Unauthorized" }, 401, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const session = await getAuthSessionByToken(client, token);
      if (!session) {
        addAttrs({ "auth.authenticated": false });
        return jsonNoStore({ ok: false, error: "Unauthorized" }, 401, request);
      }

      const deleted = await deleteLeaderboardEntry(client, session.ownerId);
      addAttrs({
        "auth.authenticated": true,
        "auth.owner_id": session.ownerId,
        "leaderboard.deleted": deleted,
      });
      return jsonNoStore({ ok: true, deleted }, 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: "Leaderboard database temporarily unavailable" }, 503, request);
    }
  });
}
