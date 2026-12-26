import { NextResponse } from "next/server";
import { authorizeSyncRequest, extractBearerToken } from "@/lib/authDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { corsHeadersForRequest } from "@/lib/cors";
import {
  buildWwwAuthenticateHeader,
  getMcpAccessTokenSession,
  MCP_ACCESS_TOKEN_PREFIX,
  resolvePublicOrigin,
} from "@/lib/mcpOAuth";
import { handleMcpRpc, type JsonRpcRequest, type McpAuthContext } from "@/lib/mcpServer";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const MCP_MAX_BODY_BYTES = 64 * 1024;

function mcpCorsHeaders(request?: Request): Record<string, string> {
  return {
    ...corsHeadersForRequest(request),
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id",
    "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
  };
}

export function OPTIONS(request?: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: mcpCorsHeaders(request) });
}

export function GET(request?: Request): NextResponse {
  return NextResponse.json(
    {
      name: "diana-mcp",
      transport: "streamable-http",
      endpoint: "/api/mcp",
      hint: "Send MCP JSON-RPC 2.0 requests via HTTP POST.",
    },
    { status: 200, headers: mcpCorsHeaders(request) },
  );
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/mcp", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "mcp");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const headers = mcpCorsHeaders(request);
    const { client, driver } = getDefaultSyncDb();
    const origin = resolvePublicOrigin(request);

    const unauthorized = (message: string, status: 401 | 403 = 401) =>
      NextResponse.json(
        { error: message },
        {
          status,
          headers: {
            ...headers,
            ...(status === 401 ? { "WWW-Authenticate": buildWwwAuthenticateHeader(origin) } : {}),
          },
        },
      );

    let mcpAuth: McpAuthContext;
    const bearer = extractBearerToken(request);
    if (bearer && bearer.startsWith(MCP_ACCESS_TOKEN_PREFIX)) {
      const mcpSession = await getMcpAccessTokenSession(client, bearer);
      if (!mcpSession) {
        return unauthorized("Invalid or expired MCP access token", 401);
      }
      mcpAuth = { mode: "session", ownerId: mcpSession.ownerId };
    } else {
      const auth = await authorizeSyncRequest(client, request);
      if (!auth.ok || auth.mode === "anonymous") {
        return unauthorized(!auth.ok ? auth.error : "Authentication required for MCP", !auth.ok ? auth.status : 401);
      }
      if (auth.mode === "admin" && process.env.DIANA_MCP_ALLOW_ADMIN_TOKEN === "false") {
        return unauthorized("Admin token access is disabled for MCP; sign in with Google OAuth", 401);
      }
      mcpAuth = {
        mode: auth.mode,
        ...(auth.ownerId ? { ownerId: auth.ownerId } : {}),
      };
    }

    let rawBody: string;
    try {
      rawBody = await readBoundedText(request, MCP_MAX_BODY_BYTES);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return NextResponse.json(
          { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request body too large" } },
          { status: 413, headers },
        );
      }
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: unable to read body" } },
        { status: 400, headers },
      );
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } },
        { status: 400, headers },
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      (body as Record<string, unknown>).jsonrpc !== "2.0" ||
      typeof (body as Record<string, unknown>).method !== "string"
    ) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } },
        { status: 400, headers },
      );
    }

    const rpc = body as JsonRpcRequest;
    const toolName = rpc.method === "tools/call" && typeof rpc.params?.name === "string" ? rpc.params.name : undefined;
    addAttrs({
      "mcp.method": rpc.method,
      "auth.mode": mcpAuth.mode,
      ...(toolName ? { "mcp.tool": toolName } : {}),
    });

    const response = await handleMcpRpc(client, driver, rpc, new Date(), mcpAuth);

    if (response === null) {
      return new NextResponse(null, { status: 202, headers });
    }

    return NextResponse.json(response, { status: 200, headers });
  });
}
