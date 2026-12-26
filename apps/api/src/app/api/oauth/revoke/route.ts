import { NextResponse } from "next/server";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { revokeOAuthToken } from "@/lib/mcpOAuth";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const OAUTH_MAX_BODY_BYTES = 16 * 1024;

const OAUTH_REVOKE_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: OAUTH_REVOKE_HEADERS });
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/oauth/revoke", request, async () => {
    const rl = checkRateLimit(request, "auth");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let raw: string;
    try {
      raw = await readBoundedText(request, OAUTH_MAX_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return NextResponse.json(
          { error: "invalid_request", error_description: "Request body too large" },
          { status: 413, headers: OAUTH_REVOKE_HEADERS },
        );
      }
      return NextResponse.json(
        { error: "invalid_request", error_description: "Unable to read request body" },
        { status: 400, headers: OAUTH_REVOKE_HEADERS },
      );
    }

    let token = "";
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("application/json")) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && typeof (parsed as { token?: unknown }).token === "string") {
          token = (parsed as { token: string }).token;
        }
      } catch {
        return NextResponse.json(
          { error: "invalid_request", error_description: "Invalid JSON body" },
          { status: 400, headers: OAUTH_REVOKE_HEADERS },
        );
      }
    } else {
      const form = new URLSearchParams(raw);
      token = form.get("token") ?? "";
    }

    if (token.trim().length > 0) {
      const { client } = getDefaultSyncDb();
      await revokeOAuthToken(client, token);
    }

    // Per RFC 7009 §2.2, always respond 200 OK regardless of whether the token existed.
    return NextResponse.json({ ok: true }, { status: 200, headers: OAUTH_REVOKE_HEADERS });
  });
}
