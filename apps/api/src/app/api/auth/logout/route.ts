import { extractBearerToken, revokeAuthSession } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS() {
  return optionsCors();
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/auth/logout", request, async (_trace, addAttrs) => {
    const token = extractBearerToken(request);
    if (!token) {
      addAttrs({ "auth.revoked": false });
      return jsonWithCors({ ok: true, revoked: false });
    }

    try {
      const { client } = getDefaultSyncDb();
      const revoked = await revokeAuthSession(client, token);
      addAttrs({ "auth.revoked": revoked });
      return jsonWithCors({ ok: true, revoked });
    } catch {
      return jsonWithCors({ ok: false, error: "Auth database temporarily unavailable" }, 503);
    }
  });
}
