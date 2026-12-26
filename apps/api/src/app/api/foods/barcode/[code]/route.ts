import { BarcodeLookupResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { lookupPolishBarcode } from "@/lib/openFoodFacts";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  const rl = checkRateLimit(request, "foods");
  if (!rl.allowed) {
    return rateLimitedResponse(rl.retryAfterSec, request);
  }

  const { code } = await context.params;
  const result = await lookupPolishBarcode(code);
  const validated = BarcodeLookupResponseSchema.parse(result);
  return jsonWithCors(validated, 200, request);
}
