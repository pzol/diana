import { NextResponse } from "next/server";
import {
  buildOAuthBindCookie,
  handleGoogleOAuthCallback,
  OAUTH_BIND_COOKIE_NAME,
  OAuthError,
  parseCookie,
  resolvePublicOrigin,
} from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export async function GET(request: Request): Promise<NextResponse> {
  return withOtelRoute("GET /api/oauth/callback", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const url = new URL(request.url);
    const origin = resolvePublicOrigin(request);
    const browserToken = parseCookie(request, OAUTH_BIND_COOKIE_NAME);

    try {
      const { client } = getDefaultSyncDb();
      const { redirectUrl } = await handleGoogleOAuthCallback(client, {
        code: url.searchParams.get("code"),
        state: url.searchParams.get("state"),
        error: url.searchParams.get("error"),
        errorDescription: url.searchParams.get("error_description"),
        browserToken,
        publicOrigin: origin,
      });

      return NextResponse.redirect(redirectUrl, {
        status: 302,
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie": buildOAuthBindCookie("", origin, 0),
        },
      });
    } catch (err) {
      if (err instanceof OAuthError) {
        return NextResponse.json(
          { error: err.code, error_description: err.message },
          { status: err.status, headers: { "Cache-Control": "no-store" } },
        );
      }
      throw err;
    }
  });
}
