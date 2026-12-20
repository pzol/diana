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

export function scoreFoodMatch(item: FoodItem, rawQuery: string): number {
  const query = normalizePolish(rawQuery);
  if (!query) return 1;

  const name = normalizePolish(item.name);
  const brand = item.brand ? normalizePolish(item.brand) : "";
  const category = item.category ? normalizePolish(item.category) : "";
  const aliases = (item.aliases ?? []).map(normalizePolish);
  const barcode = item.barcode?.trim() ?? "";

  if (barcode && barcode === rawQuery.trim()) return 200;
  if (name === query) return 150;
  if (name.startsWith(query)) return 120;

  const tokens = query.split(" ").filter(Boolean);
  const haystack = [name, brand, category, ...aliases].filter(Boolean).join(" ");
  const allMatch = tokens.every((token) => haystack.includes(token));
  if (!allMatch) return 0;

  let score = 50;
  const nameTokens = name.split(" ");
  for (const token of tokens) {
    if (nameTokens.some((nt) => nt.startsWith(token))) score += 20;
    else if (name.includes(token)) score += 10;
    else if (brand.includes(token)) score += 6;
    else if (aliases.some((alias) => alias.includes(token))) score += 8;
  }
  return score;
}

export function searchFoodsLocally(items: ReadonlyArray<FoodItem>, query: string, limit = 30): FoodItem[] {
  const trimmed = query.trim();
  if (!trimmed) return items.slice(0, limit);

  return items
    .map((item) => ({ item, score: scoreFoodMatch(item, trimmed) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, "pl"))
    .slice(0, limit)
    .map((hit) => hit.item);
}
