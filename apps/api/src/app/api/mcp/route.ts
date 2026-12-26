import { NextResponse } from "next/server";
import { authorizeSyncRequest } from "@/lib/authDb";
import { corsHeadersForRequest } from "@/lib/cors";
import { buildWwwAuthenticateHeader, resolvePublicOrigin } from "@/lib/mcpOAuth";
import { handleMcpRpc, type JsonRpcRequest } from "@/lib/mcpServer";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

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
    const auth = await authorizeSyncRequest(client, request);
    if (!auth.ok || auth.mode === "anonymous") {
      const origin = resolvePublicOrigin(request);
      const status = !auth.ok ? auth.status : 401;
      const errorMsg = !auth.ok ? auth.error : "Authentication required for MCP";
      return NextResponse.json(
        { error: errorMsg },
        {
          status,
          headers: {
            ...headers,
            ...(status === 401 ? { "WWW-Authenticate": buildWwwAuthenticateHeader(origin) } : {}),
          },
        },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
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
      ...(toolName ? { "mcp.tool": toolName } : {}),
    });

    const response = await handleMcpRpc(client, driver, rpc, new Date(), {
      mode: auth.mode,
      ...(auth.ownerId ? { ownerId: auth.ownerId } : {}),
    });

    if (response === null) {
      return new NextResponse(null, { status: 202, headers });
    }

    return NextResponse.json(response, { status: 200, headers });
  });
}
