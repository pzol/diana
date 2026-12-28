import { estimateAlcoholPer100g } from "./alcoholEstimation";
import { classifyOffHealthMetadata, pickFoodHealthMetadata } from "./healthProfiles";
import { abvToAlcoholGramsPer100ml, roundKcal, roundMacro, roundSalt } from "./nutrition";
import { normalizePolish } from "./polishText";
import type { FoodItem, ServingOption } from "./schemas";

export const OFF_SEARCH_FIELDS =
  "code,product_name,product_name_pl,brands,stores,countries,lang,nutriments,serving_size,serving_quantity,nova_group,allergens_tags,traces_tags,ingredients_text_pl,ingredients_text";

export const OFF_BARCODE_FIELDS = OFF_SEARCH_FIELDS;

export type OffRegion = "pl" | "us";

const OFF_US_COUNTRY_CLAUSE = 'countries:"en:united-states"';

export type OffNutriments = {
  "energy-kcal_100g"?: unknown;
  "energy-kcal"?: unknown;
  "energy-kj_100g"?: unknown;
  "energy_100g"?: unknown;
  "proteins_100g"?: unknown;
  "fat_100g"?: unknown;
  "carbohydrates_100g"?: unknown;
  "fiber_100g"?: unknown;
  "sugars_100g"?: unknown;
  "saturated-fat_100g"?: unknown;
  "salt_100g"?: unknown;
  "sodium_100g"?: unknown;
  "alcohol_100g"?: unknown;
  "alcohol"?: unknown;
  "alcohol_unit"?: unknown;
};

export type OffProduct = {
  code?: unknown;
  product_name_pl?: unknown;
  product_name?: unknown;
  brands?: unknown;
  stores?: unknown;
  countries?: unknown;
  lang?: unknown;
  serving_size?: unknown;
  serving_quantity?: unknown;
  nutriments?: OffNutriments;
  nova_group?: unknown;
  allergens_tags?: unknown;
  traces_tags?: unknown;
  ingredients_text_pl?: unknown;
  ingredients_text?: unknown;
};

export type OffSearchHitLike = {
  code?: unknown;
  product_name_pl?: unknown;
  product_name?: unknown;
  brands?: unknown;
  stores?: unknown;
  countries?: unknown;
  lang?: unknown;
};

/**
 * Strips Lucene query syntax characters so user input cannot break or inject
 * into Open Food Facts Search-a-licious queries, while preserving Polish letters.
 */
export function sanitizeOffToken(token: string): string {
  return token.replace(/["():*+?~^[\]{}\\/!&|<>]/g, "").trim();
}

export function splitOffSearchTokens(rawQuery: string): string[] {
  return rawQuery
    .trim()
    .split(/\s+/)
    .map(sanitizeOffToken)
    .filter((token) => token.length > 0);
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function uniqueStrings(values: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/**
 * Builds a Search-a-licious Lucene query where EVERY token matches across
 * product name (with ASCII/fuzzy folding for Polish diacritics), manufacturer
 * (`brands`), OR retailer (`stores`), joined with `AND`.
 *
 * Examples:
 * - "twaróg Piątnica" -> matches Twaróg products with brand Piątnica
 * - "ciabatta lidl"   -> matches Ciabatta products sold at Lidl or Lidl brand
 */
export function buildOffSearchQuery(rawQuery: string, region: OffRegion = "pl"): string {
  const tokens = splitOffSearchTokens(rawQuery);
  if (tokens.length === 0) return "";

  const clauses = tokens.map((raw) => {
    const lower = raw.toLowerCase();
    const ascii = normalizePolish(raw).replace(/\s+/g, "");
    const variants = uniqueStrings([raw, lower, capitalize(lower), ascii, capitalize(ascii)]);

    const parts: string[] = [];
    for (const term of uniqueStrings([lower, ascii])) {
      parts.push(term);
    }
    if (ascii.length >= 5) {
      parts.push(`${ascii}~1`);
    }
    for (const variant of variants) {
      parts.push(`brands:"xx:${variant}"`);
      parts.push(`stores:"${variant}"`);
    }
    if (ascii.length >= 3) {
      parts.push(`brands:*${ascii}*`);
    }
    return `(${parts.join(" OR ")})`;
  });

  const base = clauses.join(" AND ");
  return region === "us" ? `${base} AND ${OFF_US_COUNTRY_CLAUSE}` : base;
}

/**
 * Builds a broader single-token Search-a-licious query used as a fallback for
 * multi-word searches when the brand/store contains Polish diacritics omitted
 * by the user (e.g., "twarog piatnica" -> fetches fuzzy "twarog~1" candidates
 * and filters diacritic-insensitively client-side).
 */
export function buildOffBroadTokenQuery(token: string, region: OffRegion = "pl"): string {
  const clean = sanitizeOffToken(token);
  if (!clean) return "";
  const lower = clean.toLowerCase();
  const ascii = normalizePolish(clean).replace(/\s+/g, "");
  const parts = uniqueStrings([lower, ascii]);
  if (ascii.length >= 5) {
    parts.push(`${ascii}~1`);
  }
  const base = parts.length === 1 ? (parts[0] ?? "") : `(${parts.join(" OR ")})`;
  if (!base) return "";
  return region === "us" ? `${base} AND ${OFF_US_COUNTRY_CLAUSE}` : base;
}

function collectStringList(raw: unknown): string[] {
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const entry of raw) {
      if (typeof entry === "string" && entry.trim()) {
        out.push(entry.trim());
      }
    }
    return out;
  }
  return [];
}

function cleanTaxonomyLabel(value: string): string {
  return value.trim().replace(/^[a-z]{2}:/i, "");
}

/**
 * Extracts a human-readable manufacturer/brand label, falling back to store name
 * (e.g. "Lidl", "Biedronka") when brand is absent or duplicates the product name.
 */
export function extractOffBrandOrStore(brands: unknown, stores: unknown, productName?: string): string | undefined {
  const cleanBrands = collectStringList(brands).map(cleanTaxonomyLabel).filter(Boolean);
  const cleanStores = collectStringList(stores).map(cleanTaxonomyLabel).filter(Boolean);
  const normName = productName ? normalizePolish(productName) : "";

  const usefulBrand = cleanBrands.find((b) => !normName || normalizePolish(b) !== normName);
  const primaryStore = cleanStores[0];

  if (usefulBrand && primaryStore && normalizePolish(usefulBrand) !== normalizePolish(primaryStore)) {
    return `${usefulBrand} · ${primaryStore}`;
  }
  return usefulBrand ?? primaryStore ?? cleanBrands[0];
}

/**
 * Diacritic-insensitive multi-word match across product name, brand, and store.
 */
export function matchesOffProductQuery(hit: OffSearchHitLike, rawQuery: string): boolean {
  const normTokens = splitOffSearchTokens(rawQuery)
    .map((t) => normalizePolish(t))
    .filter(Boolean);
  if (normTokens.length === 0) return true;

  const haystack = normalizePolish(
    [
      typeof hit.product_name_pl === "string" ? hit.product_name_pl : "",
      typeof hit.product_name === "string" ? hit.product_name : "",
      ...collectStringList(hit.brands).map(cleanTaxonomyLabel),
      ...collectStringList(hit.stores).map(cleanTaxonomyLabel),
    ].join(" "),
  );

  return normTokens.every((token) => haystack.includes(token));
}

export function isPolishOffHit(hit: OffSearchHitLike): boolean {
  if (hit.lang === "pl") return true;
  if (typeof hit.product_name_pl === "string" && hit.product_name_pl.trim().length > 0) return true;
  const countries = collectStringList(hit.countries).map((c) => c.toLowerCase());
  return countries.some((c) => c.includes("poland") || c === "pl");
}

export function isUsOffHit(hit: OffSearchHitLike): boolean {
  const countries = collectStringList(hit.countries).map((c) => c.toLowerCase());
  return countries.some(
    (c) => c === "us" || c === "en:us" || c.includes("united-states") || c.includes("united states"),
  );
}

export function resolveOffProductRegion(hit: OffSearchHitLike, usEnabled: boolean): OffRegion {
  return usEnabled && isUsOffHit(hit) && !isPolishOffHit(hit) ? "us" : "pl";
}

export function dedupeOffHitsByCode<T extends OffSearchHitLike>(hits: ReadonlyArray<T>): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const hit of hits) {
    const code = typeof hit.code === "string" ? hit.code.trim() : "";
    if (code) {
      if (seen.has(code)) continue;
      seen.add(code);
    }
    unique.push(hit);
  }
  return unique;
}

export function rankOffHitsPolishFirst<T extends OffSearchHitLike>(hits: ReadonlyArray<T>): T[] {
  return dedupeOffHitsByCode(hits).sort((a, b) => Number(isPolishOffHit(b)) - Number(isPolishOffHit(a)));
}

/**
 * Merges two prioritized lists of `FoodItem`s up to `limit`, deduplicating by ID,
 * normalized barcode/UPC-EAN candidates, and optionally `name|brand`.
 * When `secondaryReserve` > 0 and `secondary` contains unique items, reserves up to
 * that many slots for `secondary` so `primary` cannot crowd out all secondary results.
 */
export function mergeUniqueFoods(
  primary: ReadonlyArray<FoodItem>,
  secondary: ReadonlyArray<FoodItem>,
  limit: number,
  options?: { matchByNameBrand?: boolean; secondaryReserve?: number },
): FoodItem[] {
  if (limit <= 0) return [];
  const matchByNameBrand = options?.matchByNameBrand ?? false;
  const seenIds = new Set<string>();
  const seenBarcodes = new Set<string>();
  const seenNameBrands = new Set<string>();

  const hasSeen = (item: FoodItem): boolean => {
    if (seenIds.has(item.id)) return true;
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        if (seenBarcodes.has(candidate)) return true;
      }
    }
    if (matchByNameBrand) {
      const nb = `${item.name.toLowerCase()}|${(item.brand ?? "").toLowerCase()}`;
      if (seenNameBrands.has(nb)) return true;
    }
    return false;
  };

  const markSeen = (item: FoodItem): void => {
    seenIds.add(item.id);
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        seenBarcodes.add(candidate);
      }
    }
    if (matchByNameBrand) {
      seenNameBrands.add(`${item.name.toLowerCase()}|${(item.brand ?? "").toLowerCase()}`);
    }
  };

  const uniquePrimary: FoodItem[] = [];
  for (const item of primary) {
    if (hasSeen(item)) continue;
    markSeen(item);
    uniquePrimary.push(item);
  }

  const uniqueSecondary: FoodItem[] = [];
  for (const item of secondary) {
    if (hasSeen(item)) continue;
    markSeen(item);
    uniqueSecondary.push(item);
  }

  const reserve = Math.max(0, Math.min(options?.secondaryReserve ?? 0, uniqueSecondary.length, limit));
  const primaryCap = Math.min(uniquePrimary.length, limit - reserve);
  const secondaryCap = Math.min(uniqueSecondary.length, limit - primaryCap);
  return [...uniquePrimary.slice(0, primaryCap), ...uniqueSecondary.slice(0, secondaryCap)];
}

/**
 * Returns the deduplicated boundary tokens (first and last) used to broaden
 * multi-word Open Food Facts queries when the strict AND query returns too few hits.
 */
export function getOffFallbackBroadTokens(tokens: readonly string[]): string[] {
  if (tokens.length < 2) return [];
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  if (!first) return [];
  return last && last !== first ? [first, last] : [first];
}

/**
 * Expands a numeric barcode into lookup candidates covering both 12-digit UPC-A
 * and 0-prefixed 13-digit EAN-13 variants stored in Open Food Facts.
 * Returns an empty array when fewer than 4 digits remain.
 */
export function getBarcodeLookupCandidates(code: string): string[] {
  const clean = code.replace(/\D/g, "");
  if (clean.length < 4) return [];
  const candidates = [clean];
  if (clean.length === 12) {
    candidates.push(`0${clean}`);
  } else if (clean.length === 13 && clean.startsWith("0")) {
    candidates.push(clean.slice(1));
  }
  return candidates;
}

export function toNonNegativeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.trim().replace(",", "."));
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function parseOffServingQuantity(product: OffProduct): number | null {
  const direct = toNonNegativeNumber(product.serving_quantity);
  if (direct && direct >= 5 && direct <= 1500) return Math.round(direct);
  if (typeof product.serving_size === "string") {
    const match = /(\d+(?:[.,]\d+)?)\s*(?:g|ml)\b/i.exec(product.serving_size);
    if (match?.[1]) {
      const parsed = Number(match[1].replace(",", "."));
      if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 1500) return Math.round(parsed);
    }
  }
  return null;
}

export function mapOffProductToFoodItem(product: OffProduct, region: OffRegion = "pl"): FoodItem | null {
  const namePl = typeof product.product_name_pl === "string" ? product.product_name_pl.trim() : "";
  const nameDefault = typeof product.product_name === "string" ? product.product_name.trim() : "";
  const rawName = region === "us" ? nameDefault || namePl : namePl || nameDefault;
  if (!rawName) return null;

  const nutriments = product.nutriments ?? {};
  const kcalDirect =
    toNonNegativeNumber(nutriments["energy-kcal_100g"]) ?? toNonNegativeNumber(nutriments["energy-kcal"]);
  const kj = toNonNegativeNumber(nutriments["energy-kj_100g"]) ?? toNonNegativeNumber(nutriments["energy_100g"]);
  const kcal = kcalDirect ?? (kj !== null ? kj / 4.184 : null);
  if (kcal === null || kcal > 1000) return null;

  const protein = toNonNegativeNumber(nutriments["proteins_100g"]) ?? 0;
  const fat = toNonNegativeNumber(nutriments["fat_100g"]) ?? 0;
  const carbs = toNonNegativeNumber(nutriments["carbohydrates_100g"]) ?? 0;
  const fiber = toNonNegativeNumber(nutriments["fiber_100g"]);
  const sugars = toNonNegativeNumber(nutriments["sugars_100g"]);
  const saturatedFat = toNonNegativeNumber(nutriments["saturated-fat_100g"]);
  const saltDirect = toNonNegativeNumber(nutriments["salt_100g"]);
  const sodium = toNonNegativeNumber(nutriments["sodium_100g"]);
  const salt = saltDirect !== null ? saltDirect : sodium !== null ? sodium * 2.5 : null;
  const code = typeof product.code === "string" && product.code.trim() ? product.code.trim() : undefined;
  const brand = extractOffBrandOrStore(product.brands, product.stores, rawName);
  const alcoholRaw = toNonNegativeNumber(nutriments["alcohol_100g"]) ?? toNonNegativeNumber(nutriments["alcohol"]);
  const alcoholUnit =
    typeof nutriments["alcohol_unit"] === "string" ? nutriments["alcohol_unit"].trim().toLowerCase() : "";
  const explicitAlcohol =
    alcoholRaw !== null && alcoholRaw <= 100
      ? alcoholUnit === "g"
        ? roundMacro(alcoholRaw)
        : abvToAlcoholGramsPer100ml(alcoholRaw)
      : null;
  const alcohol =
    explicitAlcohol !== null
      ? explicitAlcohol
      : estimateAlcoholPer100g({ name: rawName, brand, kcal, protein, fat, carbs });

  const servingId = region === "us" ? "serving" : "porcja";
  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  const servingQty = parseOffServingQuantity(product);
  if (servingQty) {
    servings.push({
      id: servingId,
      label: region === "us" ? `serving (${servingQty} g)` : `porcja (${servingQty} g)`,
      grams: servingQty,
    });
  }

  const ingredientsText =
    region === "us"
      ? typeof product.ingredients_text === "string" && product.ingredients_text.trim().length > 0
        ? product.ingredients_text
        : product.ingredients_text_pl
      : typeof product.ingredients_text_pl === "string" && product.ingredients_text_pl.trim().length > 0
        ? product.ingredients_text_pl
        : product.ingredients_text;

  const healthMeta = classifyOffHealthMetadata({
    novaGroup: product.nova_group,
    allergensTags: product.allergens_tags,
    tracesTags: product.traces_tags,
    ingredientsText,
    name: rawName,
  });

  return {
    id: code ? `off-${code}` : `off-${rawName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: rawName,
    ...(brand ? { brand } : {}),
    ...(code ? { barcode: code } : {}),
    source: region === "us" ? "openfoodfacts-us" : "openfoodfacts-pl",
    per100g: {
      kcal: roundKcal(kcal),
      protein: roundMacro(protein),
      fat: roundMacro(fat),
      carbs: roundMacro(carbs),
      ...(fiber !== null ? { fiber: roundMacro(fiber) } : {}),
      ...(sugars !== null ? { sugars: roundMacro(sugars) } : {}),
      ...(saturatedFat !== null ? { saturatedFat: roundMacro(saturatedFat) } : {}),
      ...(salt !== null ? { salt: roundSalt(salt) } : {}),
      ...(alcohol !== null ? { alcohol } : {}),
    },
    ...pickFoodHealthMetadata(healthMeta),
    servings,
    defaultServingId: servingQty ? servingId : "g",
    defaultAmount: servingQty ? 1 : 100,
  };
}
