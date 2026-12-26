import { NextResponse } from "next/server";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { OAuthError, registerOAuthClient, type RegisterClientInput } from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const OAUTH_MAX_BODY_BYTES = 16 * 1024;

const OAUTH_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: OAUTH_CORS });
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/oauth/register", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let rawText: string;
    try {
      rawText = await readBoundedText(request, OAUTH_MAX_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return NextResponse.json(
          { error: "invalid_client_metadata", error_description: "Request body too large" },
          { status: 413, headers: OAUTH_CORS },
        );
      }
      return NextResponse.json(
        { error: "invalid_client_metadata", error_description: "Unable to read request body" },
        { status: 400, headers: OAUTH_CORS },
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { error: "invalid_client_metadata", error_description: "Invalid JSON body" },
        { status: 400, headers: OAUTH_CORS },
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "invalid_client_metadata", error_description: "Request body must be a JSON object" },
        { status: 400, headers: OAUTH_CORS },
      );
    }

    try {
      const { client } = getDefaultSyncDb();
      const registered = await registerOAuthClient(client, body as RegisterClientInput);
      return NextResponse.json(registered, {
        status: 201,
        headers: {
          ...OAUTH_CORS,
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      if (err instanceof OAuthError) {
        return NextResponse.json(
          { error: err.code, error_description: err.message },
          { status: err.status, headers: OAUTH_CORS },
        );
      }
      throw err;
    }
  });
}
