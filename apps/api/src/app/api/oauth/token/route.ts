import { NextResponse } from "next/server";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { exchangeOAuthToken, OAuthError, type TokenRequestParams } from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const OAUTH_MAX_BODY_BYTES = 16 * 1024;

const OAUTH_TOKEN_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: OAUTH_TOKEN_HEADERS });
}

async function parseTokenBody(request: Request): Promise<Record<string, string>> {
  let text: string;
  try {
    text = await readBoundedText(request, OAUTH_MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      throw new OAuthError("invalid_request", "Request body too large", 413);
    }
    throw new OAuthError("invalid_request", "Unable to read request body", 400);
  }
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    const raw: unknown = JSON.parse(text);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new OAuthError("invalid_request", "Invalid JSON token request", 400);
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }

  const params = new URLSearchParams(text);
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    out[k] = v;
  }
  return out;
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/oauth/token", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let fields: Record<string, string>;
    try {
      fields = await parseTokenBody(request);
    } catch (err) {
      if (err instanceof OAuthError) {
        return NextResponse.json(
          { error: err.code, error_description: err.message },
          { status: err.status, headers: OAUTH_TOKEN_HEADERS },
        );
      }
      return NextResponse.json(
        { error: "invalid_request", error_description: "Malformed request body" },
        { status: 400, headers: OAUTH_TOKEN_HEADERS },
      );
    }

    const tokenParams: TokenRequestParams = {
      grantType: fields.grant_type ?? "",
      ...(fields.client_id ? { clientId: fields.client_id } : {}),
      ...(fields.client_secret ? { clientSecret: fields.client_secret } : {}),
      ...(fields.code ? { code: fields.code } : {}),
      ...(fields.redirect_uri ? { redirectUri: fields.redirect_uri } : {}),
      ...(fields.code_verifier ? { codeVerifier: fields.code_verifier } : {}),
      ...(fields.refresh_token ? { refreshToken: fields.refresh_token } : {}),
    };

    try {
      const { client } = getDefaultSyncDb();
      const tokenResponse = await exchangeOAuthToken(client, tokenParams);
      return NextResponse.json(tokenResponse, { status: 200, headers: OAUTH_TOKEN_HEADERS });
    } catch (err) {
      if (err instanceof OAuthError) {
        return NextResponse.json(
          { error: err.code, error_description: err.message },
          { status: err.status, headers: OAUTH_TOKEN_HEADERS },
        );
      }
      throw err;
    }
  });
}
