import { normalizePolish } from "./polishText";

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
export function buildOffSearchQuery(rawQuery: string): string {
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

  return clauses.join(" AND ");
}

/**
 * Builds a broader single-token Search-a-licious query used as a fallback for
 * multi-word searches when the brand/store contains Polish diacritics omitted
 * by the user (e.g., "twarog piatnica" -> fetches fuzzy "twarog~1" candidates
 * and filters diacritic-insensitively client-side).
 */
export function buildOffBroadTokenQuery(token: string): string {
  const clean = sanitizeOffToken(token);
  if (!clean) return "";
  const lower = clean.toLowerCase();
  const ascii = normalizePolish(clean).replace(/\s+/g, "");
  const parts = uniqueStrings([lower, ascii]);
  if (ascii.length >= 5) {
    parts.push(`${ascii}~1`);
  }
  return parts.length === 1 ? (parts[0] ?? "") : `(${parts.join(" OR ")})`;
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

export function rankOffHitsPolishFirst<T extends OffSearchHitLike>(hits: ReadonlyArray<T>): T[] {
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
  return unique.sort((a, b) => Number(isPolishOffHit(b)) - Number(isPolishOffHit(a)));
}
