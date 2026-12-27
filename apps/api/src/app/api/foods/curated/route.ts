import { NextResponse } from "next/server";
import { corsHeadersForRequest, jsonWithCors, optionsCors } from "@/lib/cors";
import { getCuratedFoodsCatalog } from "@/lib/curatedFoodsDb";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const CURATED_CACHE_CONTROL = "public, no-cache";

function normalizeEtagValue(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("W/") || trimmed.startsWith("w/") ? trimmed.slice(2).trim() : trimmed;
}

function matchesIfNoneMatch(ifNoneMatch: string | null, currentEtag: string): boolean {
  if (!ifNoneMatch) return false;
  const target = normalizeEtagValue(currentEtag);
  for (const part of ifNoneMatch.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === "*") return true;
    if (normalizeEtagValue(trimmed) === target) return true;
  }
  return false;
}

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  const rl = checkRateLimit(request, "foods");
  if (!rl.allowed) {
    return rateLimitedResponse(rl.retryAfterSec, request);
  }

  const { client } = getDefaultSyncDb();
  const { catalog, etag } = await getCuratedFoodsCatalog(client);

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ...corsHeadersForRequest(request),
        ETag: etag,
        "Cache-Control": CURATED_CACHE_CONTROL,
      },
    });
  }

  const response = jsonWithCors(catalog, 200, request);
  response.headers.set("ETag", etag);
  response.headers.set("Cache-Control", CURATED_CACHE_CONTROL);
  return response;
}
