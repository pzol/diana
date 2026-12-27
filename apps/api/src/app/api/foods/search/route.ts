import { FoodSearchResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { searchPolishFoods } from "@/lib/openFoodFacts";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";

const OK_CACHE_CONTROL = "public, max-age=300, s-maxage=300, stale-while-revalidate=600";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request) {
  const rl = checkRateLimit(request, "foods");
  if (!rl.allowed) {
    return rateLimitedResponse(rl.retryAfterSec, request);
  }

  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q") ?? "";
  const rawLimit = Number(searchParams.get("limit") ?? "25");
  const limit = Number.isFinite(rawLimit) ? rawLimit : 25;
  const includePl = searchParams.get("pl") !== "0";
  const includeUs = searchParams.get("us") === "1";
  const includeFatSecret = searchParams.get("fs") === "1";

  if (includeFatSecret) {
    const fsRl = checkRateLimit(request, "foods-fatsecret");
    if (!fsRl.allowed) {
      return rateLimitedResponse(fsRl.retryAfterSec, request);
    }
  }

  const result = await searchPolishFoods(query, { limit, includePl, includeUs, includeFatSecret });
  const validated = FoodSearchResponseSchema.parse(result);
  const response = jsonWithCors(validated, 200, request);
  response.headers.set("Cache-Control", validated.sources.remoteStatus === "ok" ? OK_CACHE_CONTROL : "no-store");
  return response;
}
