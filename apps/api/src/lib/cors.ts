import { NextResponse } from "next/server";

const DEFAULT_STRICT_ORIGINS = ["http://localhost:8081", "http://127.0.0.1:8081"];

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, traceparent, If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
};

function resolveAllowedOrigins(): string[] | "*" {
  const configured = process.env.DIANA_ALLOWED_ORIGINS?.trim();
  if (configured) {
    if (configured === "*") return "*";
    return configured
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }
  if (process.env.DIANA_REQUIRE_AUTH === "true") {
    return DEFAULT_STRICT_ORIGINS;
  }
  return "*";
}

export function corsHeadersForRequest(request?: Request): Record<string, string> {
  const allowed = resolveAllowedOrigins();
  if (allowed === "*") {
    return CORS_HEADERS;
  }

  const origin = request?.headers.get("origin")?.trim();
  const base: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, traceparent, If-None-Match",
    "Access-Control-Expose-Headers": "ETag",
    Vary: "Origin",
  };
  if (origin && allowed.includes(origin)) {
    base["Access-Control-Allow-Origin"] = origin;
  }
  return base;
}

export function jsonWithCors(data: unknown, status = 200, request?: Request): NextResponse {
  return NextResponse.json(data, { status, headers: corsHeadersForRequest(request) });
}

export function jsonNoStore(data: unknown, status = 200, request?: Request): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      ...corsHeadersForRequest(request),
      "Cache-Control": "no-store",
    },
  });
}

export function optionsCors(request?: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: corsHeadersForRequest(request) });
}
