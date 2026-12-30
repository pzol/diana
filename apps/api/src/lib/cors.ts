import { NextResponse } from "next/server";
import { DIANA_API_VERSION, DIANA_API_VERSION_HEADER, DIANA_REQUIRED_API_VERSION_HEADER } from "@diana/contracts";

const DEFAULT_STRICT_ORIGINS = ["http://localhost:8081", "http://127.0.0.1:8081"];
const ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOW_HEADERS = `Content-Type, Authorization, traceparent, If-None-Match, ${DIANA_REQUIRED_API_VERSION_HEADER}`;
const EXPOSE_HEADERS = `ETag, ${DIANA_API_VERSION_HEADER}`;
const API_VERSION_VALUE = String(DIANA_API_VERSION);

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": ALLOW_METHODS,
  "Access-Control-Allow-Headers": ALLOW_HEADERS,
  "Access-Control-Expose-Headers": EXPOSE_HEADERS,
  [DIANA_API_VERSION_HEADER]: API_VERSION_VALUE,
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
    "Access-Control-Allow-Methods": ALLOW_METHODS,
    "Access-Control-Allow-Headers": ALLOW_HEADERS,
    "Access-Control-Expose-Headers": EXPOSE_HEADERS,
    [DIANA_API_VERSION_HEADER]: API_VERSION_VALUE,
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
