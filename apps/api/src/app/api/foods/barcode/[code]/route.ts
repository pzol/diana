import { BarcodeLookupResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { lookupPolishBarcode } from "@/lib/openFoodFacts";

export function OPTIONS() {
  return optionsCors();
}

export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const result = await lookupPolishBarcode(code);
  const validated = BarcodeLookupResponseSchema.parse(result);
  return jsonWithCors(validated);
}
