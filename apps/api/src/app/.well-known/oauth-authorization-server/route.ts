import { NextResponse } from "next/server";
import { buildAuthorizationServerMetadata, resolvePublicOrigin } from "@/lib/mcpOAuth";

const OAUTH_META_CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: OAUTH_META_CORS });
}

export function GET(request: Request): NextResponse {
  const origin = resolvePublicOrigin(request);
  return NextResponse.json(buildAuthorizationServerMetadata(origin), {
    status: 200,
    headers: {
      ...OAUTH_META_CORS,
      "Cache-Control": "public, max-age=300",
    },
  });
}
