import { NextResponse } from "next/server";
import { DiagnosticsAiCreditRequestActionSchema } from "@diana/contracts";
import { resolveAiCreditRequest } from "@/lib/aiCreditsDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { isInternalOrAuthorizedRequest } from "@/lib/internalAccess";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;
const MAX_BODY_BYTES = 4096;

function isJsonContentType(request: Request): boolean {
  const raw = request.headers.get("content-type");
  if (!raw) return false;
  const mediaType = raw.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

function isSameOriginBrowserRequest(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("origin")?.trim();
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return false;
    }

    const expectedHost = (
      request.headers.get("x-forwarded-host")?.split(",", 1)[0]?.trim() ||
      request.headers.get("host")?.trim() ||
      new URL(request.url).host
    ).toLowerCase();

    if (!expectedHost || originHost !== expectedHost) {
      return false;
    }
  }

  return true;
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/diagnostics/ai-credit-requests", request, async (_trace, addAttrs) => {
    if (!isInternalOrAuthorizedRequest(request)) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403, headers: NO_STORE_HEADERS });
    }

    if (!isSameOriginBrowserRequest(request)) {
      return NextResponse.json(
        { ok: false, error: "Cross-origin request forbidden" },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    if (!isJsonContentType(request)) {
      return NextResponse.json(
        { ok: false, error: "Content-Type must be application/json" },
        { status: 415, headers: NO_STORE_HEADERS },
      );
    }

    const rl = checkRateLimit(request, "diagnostics");
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many requests. Please slow down and try again." },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(rl.retryAfterSec),
          },
        },
      );
    }

    let rawText: string;
    try {
      rawText = await readBoundedText(request, MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return NextResponse.json(
          { ok: false, error: "Request body too large" },
          { status: 413, headers: NO_STORE_HEADERS },
        );
      }
      return NextResponse.json(
        { ok: false, error: "Invalid request body" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers: NO_STORE_HEADERS });
    }

    const parsed = DiagnosticsAiCreditRequestActionSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid credit request action payload" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    addAttrs({ "diagnostics.credit_request_action": parsed.data.action });

    try {
      const { client } = getDefaultSyncDb();
      const opts =
        parsed.data.action === "approve" && parsed.data.grantAmount !== undefined
          ? { grantAmount: parsed.data.grantAmount }
          : undefined;
      const result = await resolveAiCreditRequest(client, parsed.data.requestId, parsed.data.action, opts);

      if (!result.ok) {
        if (result.reason === "not_found") {
          return NextResponse.json(
            { ok: false, error: "Credit request not found" },
            { status: 404, headers: NO_STORE_HEADERS },
          );
        }
        return NextResponse.json(
          { ok: false, error: "Credit request is already resolved", status: result.status },
          { status: 409, headers: NO_STORE_HEADERS },
        );
      }

      addAttrs({
        "diagnostics.credit_request_status": result.status,
        ...(result.status === "approved" ? { "diagnostics.credit_request_granted": result.grantedAmount } : {}),
      });

      return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
    } catch {
      return NextResponse.json(
        { ok: false, error: "Diagnostics database temporarily unavailable" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
  });
}
