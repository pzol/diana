import { LeaderboardBoardSchema, LeaderboardWeekKeySchema } from "@diana/contracts";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { getLeaderboardSnapshot } from "@/lib/leaderboardDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/leaderboard", request, async (_trace, addAttrs) => {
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

    const url = new URL(request.url);
    const rawWeekKey = url.searchParams.get("weekKey");
    const parsedWeekKey = LeaderboardWeekKeySchema.safeParse(rawWeekKey);
    if (!parsedWeekKey.success) {
      return jsonNoStore(
        { ok: false, error: "Invalid or missing weekKey query parameter", issues: parsedWeekKey.error.issues },
        400,
        request,
      );
    }

    const rawBoard = url.searchParams.get("board") ?? "streak";
    const parsedBoard = LeaderboardBoardSchema.safeParse(rawBoard);
    if (!parsedBoard.success) {
      return jsonNoStore(
        { ok: false, error: "Invalid board query parameter", issues: parsedBoard.error.issues },
        400,
        request,
      );
    }

    try {
      const snapshot = await getLeaderboardSnapshot(client, ownerId, {
        board: parsedBoard.data,
        weekKey: parsedWeekKey.data,
      });
      addAttrs({
        "auth.authenticated": true,
        "auth.owner_id": ownerId,
        "leaderboard.board": snapshot.board,
        "leaderboard.total_participants": snapshot.totalParticipants,
      });
      return jsonNoStore(snapshot, 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: "Leaderboard database temporarily unavailable" }, 503, request);
    }
  });
}
