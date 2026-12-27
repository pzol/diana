import { after } from "next/server";
import { BarcodeLookupResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { recordUnrecognisedBarcode, resolveUnrecognisedBarcode } from "@/lib/diagnosticsDb";
import { lookupPolishBarcode } from "@/lib/openFoodFacts";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const OK_CACHE_CONTROL = "public, max-age=1800, s-maxage=1800";

function schedulePostResponse(task: () => Promise<void>): void {
  const safeTask = async () => {
    try {
      await task();
    } catch {
      // Best-effort diagnostics write must never fail barcode lookup responses.
    }
  };
  try {
    after(safeTask);
  } catch {
    // Fallback when invoked outside a Next.js request scope (e.g. unit tests).
    void safeTask();
  }
}

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  const rl = checkRateLimit(request, "foods");
  if (!rl.allowed) {
    return rateLimitedResponse(rl.retryAfterSec, request);
  }

  const { searchParams } = new URL(request.url);
  const includePl = searchParams.get("pl") !== "0";
  const includeUs = searchParams.get("us") === "1";
  const includeFatSecret = searchParams.get("fs") === "1";

  if (includeFatSecret) {
    const fsRl = checkRateLimit(request, "foods-fatsecret");
    if (!fsRl.allowed) {
      return rateLimitedResponse(fsRl.retryAfterSec, request);
    }
  }

  const { code } = await context.params;
  const result = await lookupPolishBarcode(code, { includePl, includeUs, includeFatSecret });
  const validated = BarcodeLookupResponseSchema.parse(result);

  if (validated.item === null && validated.remoteStatus === "ok" && includePl) {
    schedulePostResponse(async () => {
      await recordUnrecognisedBarcode(getDefaultSyncDb().client, validated.barcode);
    });
  } else if (validated.item !== null) {
    schedulePostResponse(async () => {
      await resolveUnrecognisedBarcode(getDefaultSyncDb().client, validated.barcode);
    });
  }

  const response = jsonWithCors(validated, 200, request);
  response.headers.set("Cache-Control", validated.remoteStatus === "ok" ? OK_CACHE_CONTROL : "no-store");
  return response;
}
