import { BarcodeLookupResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { lookupPolishBarcode } from "@/lib/openFoodFacts";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";

const OK_CACHE_CONTROL = "public, max-age=1800, s-maxage=1800";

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
  const { code } = await context.params;
  const result = await lookupPolishBarcode(code, { includePl, includeUs });
  const validated = BarcodeLookupResponseSchema.parse(result);
  const response = jsonWithCors(validated, 200, request);
  response.headers.set("Cache-Control", validated.remoteStatus === "ok" ? OK_CACHE_CONTROL : "no-store");
  return response;
}
