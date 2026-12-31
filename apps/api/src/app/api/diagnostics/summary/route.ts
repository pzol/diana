import { NextResponse } from "next/server";
import { DiagnosticsSummaryWindowSchema } from "@diana/contracts";
import { getDiagnosticsSummary } from "@/lib/diagnosticsDb";
import { isInternalOrAuthorizedRequest } from "@/lib/internalAccess";
import { withOtelRoute } from "@/lib/otel";
import { getDefaultSyncDb } from "@/lib/syncDb";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request) {
  return withOtelRoute("GET /api/diagnostics/summary", request, async (_trace, addAttrs) => {
    if (!isInternalOrAuthorizedRequest(request)) {
      return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403, headers: NO_STORE_HEADERS });
    }

    const { searchParams } = new URL(request.url);
    const rawWindow = searchParams.get("window")?.trim() || "30d";
    const parsedWindow = DiagnosticsSummaryWindowSchema.safeParse(rawWindow);
    if (!parsedWindow.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid window parameter; expected 24h, 30d, or 90d" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    addAttrs({ "diagnostics.window": parsedWindow.data });

    try {
      const { client } = getDefaultSyncDb();
      const summary = await getDiagnosticsSummary(client, parsedWindow.data);
      addAttrs({
        "diagnostics.active_24h": summary.activeUsers.last24h,
        "diagnostics.active_30d": summary.activeUsers.last30d,
        ...(summary.anonymousUsers
          ? {
              "diagnostics.anonymous_24h": summary.anonymousUsers.last24h,
              "diagnostics.anonymous_30d": summary.anonymousUsers.last30d,
            }
          : {}),
        "diagnostics.active_installs_24h": summary.activeInstalls.last24h,
        "diagnostics.active_installs_30d": summary.activeInstalls.last30d,
        "diagnostics.errors_24h": summary.totals.errorsLast24h,
      });
      return NextResponse.json(summary, { status: 200, headers: NO_STORE_HEADERS });
    } catch {
      return NextResponse.json(
        { ok: false, error: "Diagnostics database temporarily unavailable" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
  });
}
