import { AuthMeResponseSchema } from "@diana/contracts";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS() {
  return optionsCors();
}

export async function GET(request: Request) {
  return withOtelRoute("GET /api/auth/me", request, async (_trace, addAttrs) => {
    const token = extractBearerToken(request);
    if (!token) {
      addAttrs({ "auth.authenticated": false });
      return jsonWithCors(AuthMeResponseSchema.parse({ authenticated: false, user: null }));
    }

    try {
      const { client } = getDefaultSyncDb();
      const user = await getAuthSessionByToken(client, token);
      if (!user) {
        addAttrs({ "auth.authenticated": false });
        return jsonWithCors(AuthMeResponseSchema.parse({ authenticated: false, user: null }));
      }
      addAttrs({ "auth.authenticated": true, "auth.owner_id": user.ownerId });
      return jsonWithCors(AuthMeResponseSchema.parse({ authenticated: true, user }));
    } catch {
      return jsonWithCors({ ok: false, error: "Auth database temporarily unavailable" }, 503);
    }
  });
}
