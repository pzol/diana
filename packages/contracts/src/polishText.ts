import type { FoodItem } from "./schemas";

const POLISH_CHAR_MAP: Readonly<Record<string, string>> = {
  "ą": "a",
  "ć": "c",
  "ę": "e",
  "ł": "l",
  "ń": "n",
  "ó": "o",
  "ś": "s",
  "ź": "z",
  "ż": "z",
  "Ą": "a",
  "Ć": "c",
  "Ę": "e",
  "Ł": "l",
  "Ń": "n",
  "Ó": "o",
  "Ś": "s",
  "Ź": "z",
  "Ż": "z",
};

/**
 * Normalizes Polish diacritics and accents so "twarog" matches "Twaróg półtłusty"
 * and "zolty" matches "Ser żółty Gouda".
 */
export function normalizePolish(input: string): string {
  let mapped = "";
  for (const ch of input) {
    mapped += POLISH_CHAR_MAP[ch] ?? ch;
  }
  return mapped
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s%]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type CachedNorm = {
  // Raw values the entry was built from; a mismatch means the item was mutated in place.
  nameRef: FoodItem["name"];
  brandRef: FoodItem["brand"];
  categoryRef: FoodItem["category"];
  aliasesRef: FoodItem["aliases"];
  /** Copy of the alias elements, since `aliases.push(...)` leaves `aliasesRef` unchanged. */
  aliasesSnapshot: ReadonlyArray<string>;
  name: string;
  nameTokens: ReadonlyArray<string>;
  brand: string;
  aliases: ReadonlyArray<string>;
  aliasTokens: ReadonlyArray<string>;
  haystack: string;
};

const normCache = new WeakMap<FoodItem, CachedNorm>();

function isFresh(cached: CachedNorm, item: FoodItem): boolean {
  if (
    cached.nameRef !== item.name ||
    cached.brandRef !== item.brand ||
    cached.categoryRef !== item.category ||
    cached.aliasesRef !== item.aliases
  ) {
    return false;
  }
  const aliases = item.aliases;
  if (!aliases) return true;
  const snapshot = cached.aliasesSnapshot;
  return aliases.length === snapshot.length && aliases.every((alias, i) => alias === snapshot[i]);
}

function getNormalizedFields(item: FoodItem): CachedNorm {
  const cached = normCache.get(item);
  if (cached && isFresh(cached, item)) return cached;

  const name = normalizePolish(item.name);
  const brand = item.brand ? normalizePolish(item.brand) : "";
  const category = item.category ? normalizePolish(item.category) : "";
  const aliases = (item.aliases ?? []).map(normalizePolish);
  const entry: CachedNorm = {
    nameRef: item.name,
    brandRef: item.brand,
    categoryRef: item.category,
    aliasesRef: item.aliases,
    aliasesSnapshot: [...(item.aliases ?? [])],
    name,
    nameTokens: name.split(" "),
    brand,
    aliases,
    aliasTokens: aliases.flatMap((alias) => alias.split(" ")).filter(Boolean),
    haystack: [name, brand, category, ...aliases].filter(Boolean).join(" "),
  };
  normCache.set(item, entry);
  return entry;
}

type PreparedQuery = { raw: string; normalized: string; tokens: ReadonlyArray<string> };

function prepareQuery(rawQuery: string): PreparedQuery {
  const normalized = normalizePolish(rawQuery);
  return { raw: rawQuery.trim(), normalized, tokens: normalized.split(" ").filter(Boolean) };
}

function scorePrepared(item: FoodItem, { raw, normalized, tokens }: PreparedQuery): number {
  if (!normalized) return 1;

  const barcode = item.barcode?.trim() ?? "";
  if (barcode && barcode === raw) return 200;

  const { name, nameTokens, brand, aliases, aliasTokens, haystack } = getNormalizedFields(item);
  if (name === normalized) return 150;
  if (name.startsWith(normalized)) return 120;

  const allMatch = tokens.every((token) => haystack.includes(token));
  if (!allMatch) return 0;

  let score = 50;
  for (const token of tokens) {
    if (nameTokens.some((nt) => nt.startsWith(token))) score += 20;
    else if (name.includes(token)) score += 10;
    else if (aliases.some((alias) => alias === token)) score += 16;
    else if (aliasTokens.some((at) => at.startsWith(token))) score += 10;
    else if (brand.includes(token)) score += 6;
    else if (aliases.some((alias) => alias.includes(token))) score += 4;
  }
  return score;
}

export function scoreFoodMatch(item: FoodItem, rawQuery: string): number {
  return scorePrepared(item, prepareQuery(rawQuery));
}

export function searchFoodsLocally(items: ReadonlyArray<FoodItem>, query: string, limit = 30): FoodItem[] {
  const trimmed = query.trim();
  if (!trimmed) return items.slice(0, limit);

  const prepared = prepareQuery(trimmed);
  return items
    .map((item) => ({ item, score: scorePrepared(item, prepared) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, "pl"))
    .slice(0, limit)
    .map((hit) => hit.item);
}
