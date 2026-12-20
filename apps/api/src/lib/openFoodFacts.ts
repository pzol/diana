import {
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  searchFoodsLocally,
  type BarcodeLookupResponse,
  type FoodItem,
  type FoodSearchResponse,
  type ServingOption,
} from "@diana/contracts";
import { lookupSqliteBarcode, searchSqliteFoods } from "./sqliteFoods";

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const USER_AGENT = "DianaCalorieTracker/1.0 (Polish food search BFF)";
const DEFAULT_TIMEOUT_MS = 4000;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const BARCODE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

type CacheEntry<T> = { value: T; expiresAt: number };

const searchCache = new Map<string, CacheEntry<FoodItem[]>>();
const barcodeCache = new Map<string, CacheEntry<FoodItem | null>>();

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string, now: number): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= now) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number, now: number): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: now + ttlMs });
}

export function clearFoodCaches(): void {
  searchCache.clear();
  barcodeCache.clear();
}

type OffNutriments = {
  "energy-kcal_100g"?: unknown;
  "energy-kcal"?: unknown;
  "energy_100g"?: unknown;
  "proteins_100g"?: unknown;
  "fat_100g"?: unknown;
  "carbohydrates_100g"?: unknown;
};

type OffProduct = {
  code?: unknown;
  product_name_pl?: unknown;
  product_name?: unknown;
  brands?: unknown;
  serving_size?: unknown;
  serving_quantity?: unknown;
  nutriments?: OffNutriments;
};

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value.replace(",", "."));
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function parseServingQuantity(product: OffProduct): number | null {
  const direct = toNumber(product.serving_quantity);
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

export function mapOffProductToFoodItem(product: OffProduct): FoodItem | null {
  const rawName =
    (typeof product.product_name_pl === "string" && product.product_name_pl.trim()) ||
    (typeof product.product_name === "string" && product.product_name.trim()) ||
    "";
  if (!rawName) return null;

  const nutriments = product.nutriments ?? {};
  const kcalDirect = toNumber(nutriments["energy-kcal_100g"]) ?? toNumber(nutriments["energy-kcal"]);
  const kj = toNumber(nutriments["energy_100g"]);
  const kcal = kcalDirect ?? (kj !== null ? kj / 4.184 : null);
  if (kcal === null || kcal > 1000) return null;

  const protein = toNumber(nutriments["proteins_100g"]) ?? 0;
  const fat = toNumber(nutriments["fat_100g"]) ?? 0;
  const carbs = toNumber(nutriments["carbohydrates_100g"]) ?? 0;
  const code = typeof product.code === "string" && product.code.trim() ? product.code.trim() : undefined;
  const brand =
    typeof product.brands === "string" && product.brands.trim()
      ? product.brands.split(",")[0]?.trim() || undefined
      : undefined;

  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  const servingQty = parseServingQuantity(product);
  if (servingQty) {
    servings.push({ id: "porcja", label: `porcja (${servingQty} g)`, grams: servingQty });
  }

  return {
    id: code ? `off-${code}` : `off-${rawName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name: rawName,
    ...(brand ? { brand } : {}),
    ...(code ? { barcode: code } : {}),
    source: "openfoodfacts-pl",
    per100g: {
      kcal: roundKcal(kcal),
      protein: roundMacro(protein),
      fat: roundMacro(fat),
      carbs: roundMacro(carbs),
    },
    servings,
    defaultServingId: servingQty ? "porcja" : "g",
    defaultAmount: servingQty ? 1 : 100,
  };
}

export type FetchLike = typeof fetch;

export async function searchPolishFoods(
  query: string,
  options?: { limit?: number; fetchImpl?: FetchLike; now?: number; timeoutMs?: number; skipSqlite?: boolean },
): Promise<FoodSearchResponse> {
  const trimmed = query.trim();
  const limit = Math.max(1, Math.min(50, options?.limit ?? 25));
  const now = options?.now ?? Date.now();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const localHits = searchFoodsLocally(POLISH_FOOD_STAPLES, trimmed, limit);
  if (trimmed.length < 2) {
    return {
      query: trimmed,
      items: localHits.slice(0, limit),
      sources: { localCount: localHits.length, remoteCount: 0, remoteStatus: "skipped" },
    };
  }

  // Primary source: local SQLite FTS5 mirror imported from Hugging Face Open Food Facts Parquet.
  if (!options?.skipSqlite && !options?.fetchImpl) {
    const sqliteRes = searchSqliteFoods(trimmed, limit);
    if (sqliteRes.available) {
      const merged = mergeUniqueFoods(localHits, sqliteRes.items, limit);
      return {
        query: trimmed,
        items: merged,
        sources: {
          localCount: localHits.length,
          remoteCount: Math.max(0, merged.length - localHits.length),
          remoteStatus: "ok",
        },
      };
    }
  }

  const cacheKey = trimmed.toLowerCase();
  const cached = getCached(searchCache, cacheKey, now);
  if (cached !== undefined) {
    const merged = mergeUniqueFoods(localHits, cached, limit);
    return {
      query: trimmed,
      items: merged,
      sources: {
        localCount: localHits.length,
        remoteCount: Math.max(0, merged.length - localHits.length),
        remoteStatus: "ok",
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const params = new URLSearchParams({
      search_terms: trimmed,
      search_simple: "1",
      action: "process",
      json: "1",
      page_size: String(Math.min(20, limit)),
      fields: "code,product_name,product_name_pl,brands,nutriments,serving_size,serving_quantity",
    });
    const res = await fetchImpl(`${OFF_PL_BASE}/cgi/search.pl?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        query: trimmed,
        items: localHits.slice(0, limit),
        sources: { localCount: localHits.length, remoteCount: 0, remoteStatus: "degraded" },
      };
    }
    const payload = (await res.json()) as { products?: OffProduct[] };
    const remoteItems = (payload.products ?? [])
      .map(mapOffProductToFoodItem)
      .filter((item): item is FoodItem => item !== null);
    setCached(searchCache, cacheKey, remoteItems, SEARCH_CACHE_TTL_MS, now);

    const merged = mergeUniqueFoods(localHits, remoteItems, limit);
    return {
      query: trimmed,
      items: merged,
      sources: {
        localCount: localHits.length,
        remoteCount: Math.max(0, merged.length - localHits.length),
        remoteStatus: "ok",
      },
    };
  } catch {
    return {
      query: trimmed,
      items: localHits.slice(0, limit),
      sources: { localCount: localHits.length, remoteCount: 0, remoteStatus: "degraded" },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupPolishBarcode(
  barcode: string,
  options?: { fetchImpl?: FetchLike; now?: number; timeoutMs?: number; skipSqlite?: boolean },
): Promise<BarcodeLookupResponse> {
  const cleanCode = barcode.replace(/\D/g, "");
  if (cleanCode.length < 4) {
    return { barcode: cleanCode || barcode, item: null, remoteStatus: "skipped" };
  }

  // Primary source: exact EAN index lookup in local SQLite.
  if (!options?.skipSqlite && !options?.fetchImpl) {
    const sqliteRes = lookupSqliteBarcode(cleanCode);
    if (sqliteRes.available && sqliteRes.item) {
      return { barcode: cleanCode, item: sqliteRes.item, remoteStatus: "ok" };
    }
  }

  const now = options?.now ?? Date.now();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const cached = getCached(barcodeCache, cleanCode, now);
  if (cached !== undefined) {
    return { barcode: cleanCode, item: cached, remoteStatus: "ok" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fields = "code,product_name,product_name_pl,brands,nutriments,serving_size,serving_quantity";
    const res = await fetchImpl(
      `${OFF_PL_BASE}/api/v2/product/${encodeURIComponent(cleanCode)}.json?fields=${fields}`,
      {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      return { barcode: cleanCode, item: null, remoteStatus: "degraded" };
    }
    const payload = (await res.json()) as { status?: number; product?: OffProduct };
    const item = payload.status === 1 && payload.product ? mapOffProductToFoodItem(payload.product) : null;
    setCached(barcodeCache, cleanCode, item, BARCODE_CACHE_TTL_MS, now);
    return { barcode: cleanCode, item, remoteStatus: "ok" };
  } catch {
    return { barcode: cleanCode, item: null, remoteStatus: "degraded" };
  } finally {
    clearTimeout(timer);
  }
}

function mergeUniqueFoods(local: ReadonlyArray<FoodItem>, remote: ReadonlyArray<FoodItem>, limit: number): FoodItem[] {
  const seen = new Set<string>();
  const merged: FoodItem[] = [];
  for (const item of [...local, ...remote]) {
    const key = `${item.name.toLowerCase()}|${(item.brand ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= limit) break;
  }
  return merged;
}
