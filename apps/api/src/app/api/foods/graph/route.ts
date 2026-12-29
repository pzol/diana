import { NextResponse } from "next/server";
import { corsHeadersForRequest, jsonWithCors, optionsCors } from "@/lib/cors";
import { matchesIfNoneMatch } from "@/lib/etag";
import { getFoodGraphSnapshot } from "@/lib/foodGraphDb";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const FOOD_GRAPH_CACHE_CONTROL = "public, no-cache";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  const rl = checkRateLimit(request, "foods");
  if (!rl.allowed) {
    return rateLimitedResponse(rl.retryAfterSec, request);
  }

  const { client } = getDefaultSyncDb();
  const { snapshot, etag } = await getFoodGraphSnapshot(client);

  if (matchesIfNoneMatch(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ...corsHeadersForRequest(request),
        ETag: etag,
        "Cache-Control": FOOD_GRAPH_CACHE_CONTROL,
      },
    });
  }

  const response = jsonWithCors(snapshot, 200, request);
  response.headers.set("ETag", etag);
  response.headers.set("Cache-Control", FOOD_GRAPH_CACHE_CONTROL);
  return response;
}
