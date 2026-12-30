import { NextResponse, type NextRequest } from "next/server";
import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
  parseApiVersionHeader,
} from "@diana/contracts";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { isInternalOrAuthorizedRequest } from "@/lib/internalAccess";

const REQUIRED_API_VERSION_HEADER_LOWER = DIANA_REQUIRED_API_VERSION_HEADER.toLowerCase();

function requestsDianaVersionHeader(request: NextRequest): boolean {
  const requested = request.headers.get("access-control-request-headers");
  if (!requested) return false;
  return requested.split(",").some((header) => header.trim().toLowerCase() === REQUIRED_API_VERSION_HEADER_LOWER);
}

export function proxy(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname;

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    if (request.method === "OPTIONS") {
      if (requestsDianaVersionHeader(request)) {
        return optionsCors(request);
      }
      return NextResponse.next();
    }

    const requiredApiVersion = parseApiVersionHeader(request.headers.get(DIANA_REQUIRED_API_VERSION_HEADER));
    if (requiredApiVersion !== null && requiredApiVersion > DIANA_API_VERSION) {
      return jsonNoStore(
        {
          ok: false,
          code: API_VERSION_UNSUPPORTED_CODE,
          error: API_VERSION_UNSUPPORTED_MESSAGE,
          apiVersion: DIANA_API_VERSION,
          requiredApiVersion,
        },
        426,
        request,
      );
    }

    const res = NextResponse.next();
    res.headers.set(DIANA_API_VERSION_HEADER, String(DIANA_API_VERSION));
    return res;
  }

  // Default: fail closed for /diagnostics and any non-/api matched path (including encoded variants).
  if (!isInternalOrAuthorizedRequest(request)) {
    return new NextResponse("Forbidden", {
      status: 403,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/diagnostics", "/diagnostics/:path*", "/api/:path*"],
};
