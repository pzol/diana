import { z } from "zod";
import { getBarcodeLookupCandidates } from "./offSearch";
import { normalizePolish } from "./polishText";
import { FoodItemSchema, GlycemicIndexSchema, ServingOptionSchema, type FoodItem, type ServingOption } from "./schemas";

const BASE_GRAM_SERVING: ServingOption = { id: "g", label: "g", grams: 1 };

const CuratedMacrosSchema = z
  .object({
    kcal: z.number().finite().min(0).max(950),
    protein: z.number().finite().min(0).max(100),
    fat: z.number().finite().min(0).max(100),
    carbs: z.number().finite().min(0).max(100),
    fiber: z.number().finite().min(0).max(100).optional(),
    sugars: z.number().finite().min(0).max(100).optional(),
    saturatedFat: z.number().finite().min(0).max(100).optional(),
    salt: z.number().finite().min(0).max(100).optional(),
    alcohol: z.number().finite().min(0).max(100).optional(),
  })
  .strict();

export const CuratedFoodUpsertInputSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9._-]+$/, "id must contain only letters, digits, dots, underscores, or hyphens"),
    name: z.string().trim().min(1).max(200),
    brand: z.string().trim().min(1).max(120).optional(),
    category: z.string().trim().min(1).max(120).optional(),
    barcode: z
      .string()
      .trim()
      .regex(/^\d{4,32}$/, "barcode must be 4–32 digits")
      .optional(),
    aliases: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
    per100g: CuratedMacrosSchema,
    glycemicIndex: GlycemicIndexSchema.optional(),
    servings: z.array(ServingOptionSchema).max(20).optional(),
    defaultServingId: z.string().trim().min(1).max(60).optional(),
    defaultAmount: z.number().finite().positive().max(10_000).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const { carbs, fat, sugars, saturatedFat } = val.per100g;
    if (sugars !== undefined && sugars > carbs + 0.01) {
      ctx.addIssue({
        code: "custom",
        path: ["per100g", "sugars"],
        message: `sugars (${sugars}) cannot exceed carbs (${carbs})`,
      });
    }
    if (saturatedFat !== undefined && saturatedFat > fat + 0.01) {
      ctx.addIssue({
        code: "custom",
        path: ["per100g", "saturatedFat"],
        message: `saturatedFat (${saturatedFat}) cannot exceed fat (${fat})`,
      });
    }
    const servingIds = new Set<string>(["g"]);
    for (const s of val.servings ?? []) {
      servingIds.add(s.id);
    }
    const defaultServingId = val.defaultServingId ?? "g";
    if (!servingIds.has(defaultServingId)) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultServingId"],
        message: `defaultServingId "${defaultServingId}" is not in servings`,
      });
    }
  });
export type CuratedFoodUpsertInput = z.infer<typeof CuratedFoodUpsertInputSchema>;

export const CuratedFoodCatalogResponseSchema = z.object({
  items: z.array(FoodItemSchema),
  updatedAt: z.string().nullable(),
  count: z.number().int().min(0),
});
export type CuratedFoodCatalogResponse = z.infer<typeof CuratedFoodCatalogResponseSchema>;

export function normalizeCuratedFoodItem(raw: CuratedFoodUpsertInput): FoodItem {
  const parsed = CuratedFoodUpsertInputSchema.parse(raw);
  const extraServings = (parsed.servings ?? []).filter((s) => s.id !== "g");
  const seenServingIds = new Set<string>(["g"]);
  const servings: ServingOption[] = [BASE_GRAM_SERVING];
  for (const s of extraServings) {
    if (seenServingIds.has(s.id)) continue;
    seenServingIds.add(s.id);
    servings.push(s);
  }

  const aliases = parsed.aliases && parsed.aliases.length > 0 ? Array.from(new Set(parsed.aliases)) : undefined;

  return FoodItemSchema.parse({
    id: parsed.id,
    name: parsed.name,
    ...(parsed.brand ? { brand: parsed.brand } : {}),
    ...(parsed.barcode ? { barcode: parsed.barcode } : {}),
    source: "polish-staples",
    ...(parsed.category ? { category: parsed.category } : {}),
    ...(aliases ? { aliases } : {}),
    per100g: parsed.per100g,
    ...(parsed.glycemicIndex !== undefined ? { glycemicIndex: parsed.glycemicIndex } : {}),
    servings,
    defaultServingId: parsed.defaultServingId ?? "g",
    defaultAmount: parsed.defaultAmount ?? 100,
  });
}

export function buildCuratedFoodSearchText(item: Pick<FoodItem, "name" | "brand" | "category" | "aliases">): string {
  return normalizePolish([item.name, item.brand ?? "", item.category ?? "", ...(item.aliases ?? [])].join(" "));
}

function normalizedNameBrandKey(item: Pick<FoodItem, "name" | "brand">): string {
  return `${normalizePolish(item.name)}|${normalizePolish(item.brand ?? "")}`;
}

/**
 * Merges Diana curated overlay foods ahead of bundled staples, suppressing any staple whose `id`
 * is overridden by a curated overlay item.
 */
export function mergeCuratedWithStaples(
  curated: ReadonlyArray<FoodItem>,
  staples: ReadonlyArray<FoodItem>,
): FoodItem[] {
  if (curated.length === 0) return [...staples];
  const curatedIds = new Set(curated.map((item) => item.id));
  const merged: FoodItem[] = [...curated];
  for (const staple of staples) {
    if (!curatedIds.has(staple.id)) {
      merged.push(staple);
    }
  }
  return merged;
}

/**
 * Removes lower-precedence items (e.g. Open Food Facts hits) that duplicate a higher-precedence
 * curated overlay item by `id`, equivalent `barcode` (including UPC-A / 0-prefixed EAN-13),
 * or normalized `name|brand`.
 */
export function dedupeAgainstCurated(items: ReadonlyArray<FoodItem>, curated: ReadonlyArray<FoodItem>): FoodItem[] {
  if (curated.length === 0 || items.length === 0) return [...items];
  const curatedIds = new Set<string>();
  const curatedBarcodes = new Set<string>();
  const curatedNameBrands = new Set<string>();
  for (const item of curated) {
    curatedIds.add(item.id);
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        curatedBarcodes.add(candidate);
      }
    }
    curatedNameBrands.add(normalizedNameBrandKey(item));
  }
  return items.filter((item) => {
    if (curatedIds.has(item.id)) return false;
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        if (curatedBarcodes.has(candidate)) return false;
      }
    }
    if (curatedNameBrands.has(normalizedNameBrandKey(item))) return false;
    return true;
  });
}
