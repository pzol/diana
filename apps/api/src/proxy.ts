import { NextResponse, type NextRequest } from "next/server";
import { isInternalOrAuthorizedRequest } from "@/lib/internalAccess";

export function proxy(request: NextRequest): NextResponse {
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
  matcher: ["/diagnostics", "/diagnostics/:path*"],
};
