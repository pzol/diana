import { NextResponse } from "next/server";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import {
  buildOAuthBindCookie,
  completeConsentAndBuildGoogleUrl,
  OAUTH_BIND_COOKIE_NAME,
  OAuthError,
  parseCookie,
  prepareGoogleOAuthConsent,
  resolvePublicOrigin,
} from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderConsentHtml(params: {
  stateId: string;
  clientName: string;
  redirectHost: string;
  scope: string;
}): string {
  const clientName = escapeHtml(params.clientName);
  const redirectHost = escapeHtml(params.redirectHost);
  const scope = escapeHtml(params.scope);
  const stateId = escapeHtml(params.stateId);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize Diana MCP</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1419; color: #f3f4f6; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 20px; }
    .card { width: 100%; max-width: 420px; background: #182026; border: 1px solid #2b3640; border-radius: 16px; padding: 24px; box-sizing: border-box; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0 0 16px; color: #9ca3af; font-size: 14px; line-height: 1.5; }
    .box { background: #11171c; border: 1px solid #242f38; border-radius: 10px; padding: 12px 14px; margin-bottom: 18px; font-size: 13px; }
    .label { color: #9ca3af; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
    .val { color: #f3f4f6; word-break: break-all; margin-bottom: 10px; }
    .val:last-child { margin-bottom: 0; }
    .actions { display: flex; gap: 10px; }
    button { flex: 1; padding: 11px 14px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; }
    .allow { background: #22c55e; color: #052e16; }
    .deny { background: #27323b; color: #e5e7eb; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize ${clientName}</h1>
    <p>This MCP client is requesting access to your personal Diana nutrition and body-tracking data via Google Sign-In.</p>
    <div class="box">
      <div class="label">Client</div>
      <div class="val">${clientName}</div>
      <div class="label">Redirect destination</div>
      <div class="val">${redirectHost}</div>
      <div class="label">Permissions (${scope})</div>
      <div class="val">Read and log your own food entries, macros, and weight data only.</div>
    </div>
    <form method="POST" action="/api/oauth/authorize" class="actions">
      <input type="hidden" name="state_id" value="${stateId}" />
      <button type="submit" name="decision" value="deny" class="deny">Cancel</button>
      <button type="submit" name="decision" value="allow" class="allow">Continue with Google</button>
    </form>
  </div>
</body>
</html>`;
}

export async function GET(request: Request): Promise<NextResponse> {
  return withOtelRoute("GET /api/oauth/authorize", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const url = new URL(request.url);
    const clientId = url.searchParams.get("client_id")?.trim() ?? "";
    const redirectUri = url.searchParams.get("redirect_uri")?.trim() ?? "";
    const responseType = url.searchParams.get("response_type")?.trim() ?? "";
    const codeChallenge = url.searchParams.get("code_challenge")?.trim() ?? "";
    const codeChallengeMethod = url.searchParams.get("code_challenge_method")?.trim() ?? "";
    const state = url.searchParams.get("state") ?? undefined;
    const scope = url.searchParams.get("scope") ?? undefined;

    try {
      const { client } = getDefaultSyncDb();
      const consent = await prepareGoogleOAuthConsent(client, {
        clientId,
        redirectUri,
        responseType,
        codeChallenge,
        codeChallengeMethod,
        ...(state ? { state } : {}),
        ...(scope ? { scope } : {}),
      });

      const origin = resolvePublicOrigin(request);
      const html = renderConsentHtml(consent);
      return new NextResponse(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Frame-Options": "DENY",
          "Content-Security-Policy":
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
          "Set-Cookie": buildOAuthBindCookie(consent.browserToken, origin, 600),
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

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/oauth/authorize", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let text: string;
    try {
      text = await readBoundedText(request, 16 * 1024);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return NextResponse.json(
          { error: "invalid_request", error_description: "Request body too large" },
          { status: 413, headers: { "Cache-Control": "no-store" } },
        );
      }
      return NextResponse.json(
        { error: "invalid_request", error_description: "Unable to read request body" },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
    const form = new URLSearchParams(text);
    const stateId = form.get("state_id")?.trim() ?? "";
    const decision = form.get("decision")?.trim() ?? "";
    const browserToken = parseCookie(request, OAUTH_BIND_COOKIE_NAME);

    try {
      const { client } = getDefaultSyncDb();
      const { redirectUrl } = await completeConsentAndBuildGoogleUrl(client, {
        stateId,
        browserToken,
        approved: decision === "allow",
        publicOrigin: resolvePublicOrigin(request),
      });

      return NextResponse.redirect(redirectUrl, {
        status: 302,
        headers: { "Cache-Control": "no-store" },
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
