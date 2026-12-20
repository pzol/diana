import { FoodSearchResponseSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { searchPolishFoods } from "@/lib/openFoodFacts";

export function OPTIONS() {
  return optionsCors();
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get("q") ?? "";
  const rawLimit = Number(searchParams.get("limit") ?? "25");
  const limit = Number.isFinite(rawLimit) ? rawLimit : 25;

  const result = await searchPolishFoods(query, { limit });
  const validated = FoodSearchResponseSchema.parse(result);
  return jsonWithCors(validated);
}
