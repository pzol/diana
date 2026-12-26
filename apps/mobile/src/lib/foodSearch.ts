import Constants from "expo-constants";
import { Platform } from "react-native";
import {
  BarcodeLookupResponseSchema,
  FoodSearchResponseSchema,
  POLISH_FOOD_STAPLES,
  buildOffBroadTokenQuery,
  buildOffSearchQuery,
  extractOffBrandOrStore,
  matchesOffProductQuery,
  rankOffHitsPolishFirst,
  roundKcal,
  roundMacro,
  searchFoodsLocally,
  splitOffSearchTokens,
  type FoodItem,
  type RemoteSourceStatus,
  type ServingOption,
} from "@diana/contracts";
import { findCustomFoodByBarcode } from "./customBarcodeMatch";
import { getLocalSqliteFoodStats, lookupLocalSqliteBarcode, searchLocalSqliteFoods } from "./localSqliteFoods";

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const OFF_SEARCH_BASE = "https://search.openfoodfacts.org/search";
const USER_AGENT = "DianaCalorieTracker/1.0 (Expo Mobile)";

export function resolveApiBaseUrl(): string {
  const configured =
    process.env.EXPO_PUBLIC_API_URL?.trim() ||
    (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl?.trim() ||
    "https://mini2.tail5a0500.ts.net:10000";

  if (Platform.OS === "android" && configured.includes("localhost")) {
    return configured.replace("localhost", "10.0.2.2");
  }
  return configured.replace(/\/+$/, "");
}

function shouldSkipLocalBff(apiBase: string): boolean {
  if (Platform.OS !== "web") return false;
  const loc = (globalThis as { location?: { protocol?: string } }).location;
  // Static HTTPS hosts (e.g. GitHub Pages) cannot call http://localhost BFF due to mixed-content blocking.
  return loc?.protocol === "https:" && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(apiBase);
}

type OffProduct = {
  code?: unknown;
  product_name_pl?: unknown;
  product_name?: unknown;
  brands?: unknown;
  stores?: unknown;
  countries?: unknown;
  lang?: unknown;
  serving_size?: unknown;
  serving_quantity?: unknown;
  nutriments?: Record<string, unknown>;
};

const OFF_SEARCH_FIELDS =
  "code,product_name,product_name_pl,brands,stores,countries,lang,nutriments,serving_size,serving_quantity";

function toNum(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(",", "."));
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function parseServingQuantity(product: OffProduct): number | null {
  const direct = toNum(product.serving_quantity);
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

function mapOffProduct(product: OffProduct): FoodItem | null {
  const name =
    (typeof product.product_name_pl === "string" && product.product_name_pl.trim()) ||
    (typeof product.product_name === "string" && product.product_name.trim()) ||
    "";
  if (!name) return null;

  const nut = product.nutriments ?? {};
  const kcalDirect = toNum(nut["energy-kcal_100g"]) ?? toNum(nut["energy-kcal"]);
  const kj = toNum(nut["energy-kj_100g"]) ?? toNum(nut["energy_100g"]);
  const kcal = kcalDirect ?? (kj !== null ? kj / 4.184 : null);
  if (kcal === null || kcal > 1000) return null;

  const protein = toNum(nut["proteins_100g"]) ?? 0;
  const fat = toNum(nut["fat_100g"]) ?? 0;
  const carbs = toNum(nut["carbohydrates_100g"]) ?? 0;
  const code = typeof product.code === "string" && product.code.trim() ? product.code.trim() : undefined;
  const brand = extractOffBrandOrStore(product.brands, product.stores, name);

  const servings: ServingOption[] = [{ id: "g", label: "g", grams: 1 }];
  const servingQty = parseServingQuantity(product);
  if (servingQty) {
    servings.push({ id: "porcja", label: `porcja (${servingQty} g)`, grams: servingQty });
  }

  return {
    id: code ? `off-${code}` : `off-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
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
    defaultServingId: servings.length > 1 ? "porcja" : "g",
    defaultAmount: servings.length > 1 ? 1 : 100,
  };
}

function offRequestHeaders(): Record<string, string> {
  // Browsers forbid overriding User-Agent and sending it triggers unnecessary CORS preflights.
  if (Platform.OS === "web") {
    return { Accept: "application/json" };
  }
  return { "User-Agent": USER_AGENT, Accept: "application/json" };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchRemotePolishFoods(
  query: string,
  options?: { enabled?: boolean; limit?: number },
): Promise<{ items: FoodItem[]; status: RemoteSourceStatus }> {
  const trimmed = query.trim();
  const onlineEnabled = options?.enabled ?? true;
  if (trimmed.length < 2) {
    return { items: [], status: "skipped" };
  }
  const limit = options?.limit ?? 20;

  // 1. On native APK (Android/iOS), ALWAYS query the bundled offline on-device SQLite Polish DB first (~5ms),
  // even if online Open Food Facts lookups are disabled in Settings.
  if (Platform.OS !== "web") {
    try {
      const localHits = await searchLocalSqliteFoods(trimmed, limit);
      if (localHits.length > 0) {
        return { items: localHits, status: "ok" };
      }
    } catch {
      // Fall through to BFF / online Open Food Facts if enabled.
    }
  }

  if (!onlineEnabled) {
    return { items: [], status: "skipped" };
  }

  // 2. Try @diana/api BFF if reachable (local dev / self-hosted server).
  const apiBase = resolveApiBaseUrl();
  if (!shouldSkipLocalBff(apiBase)) {
    try {
      const raw = await fetchJsonWithTimeout(
        `${apiBase}/api/foods/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
        1800,
      );
      const parsed = FoodSearchResponseSchema.safeParse(raw);
      if (parsed.success) {
        const remoteOnly = parsed.data.items.filter((i) => i.source === "openfoodfacts-pl");
        return { items: remoteOnly, status: parsed.data.sources.remoteStatus };
      }
    } catch {
      // BFF not running; fall through directly to Open Food Facts Search-a-licious.
    }
  }

  // 3. Direct Open Food Facts Search-a-licious API (supports multi-word + manufacturer/store queries)
  const fetchOffHits = async (luceneQuery: string, pageSize: number): Promise<OffProduct[]> => {
    const params = new URLSearchParams({
      q: luceneQuery,
      page_size: String(pageSize),
      fields: OFF_SEARCH_FIELDS,
    });
    const payload = (await fetchJsonWithTimeout(
      `${OFF_SEARCH_BASE}?${params.toString()}`,
      5500,
      offRequestHeaders(),
    )) as { hits?: OffProduct[]; products?: OffProduct[] };
    return payload.hits ?? payload.products ?? [];
  };

  try {
    const tokens = splitOffSearchTokens(trimmed);
    const luceneQuery = buildOffSearchQuery(trimmed);
    if (!luceneQuery) return { items: [], status: "ok" };

    const collected: OffProduct[] = await fetchOffHits(luceneQuery, Math.max(limit, 20));

    // For multi-word queries where a brand/store uses Polish diacritics omitted by the user
    // (e.g. "twarog piatnica" or "skyr piatnica"), broaden on primary tokens & filter diacritic-insensitively.
    if (tokens.length >= 2 && collected.length < 5) {
      const first = tokens[0];
      const last = tokens[tokens.length - 1];
      const candidateTokens = first && last && first !== last ? [first, last] : first ? [first] : [];
      for (const tok of candidateTokens) {
        const broadQuery = buildOffBroadTokenQuery(tok);
        if (!broadQuery) continue;
        try {
          const broadHits = await fetchOffHits(broadQuery, 60);
          for (const hit of broadHits) {
            if (matchesOffProductQuery(hit, trimmed)) {
              collected.push(hit);
            }
          }
        } catch {
          // Ignore fallback timeout if primary query succeeded.
        }
        if (collected.length >= 6) break;
      }
    }

    const ranked = rankOffHitsPolishFirst(collected);
    const items = ranked
      .map(mapOffProduct)
      .filter((x): x is FoodItem => x !== null)
      .slice(0, limit);
    return { items, status: "ok" };
  } catch {
    return { items: [], status: "degraded" };
  }
}

export async function lookupBarcodePolish(
  barcode: string,
  options?: { customFoods?: readonly FoodItem[] },
): Promise<{ item: FoodItem | null; status: RemoteSourceStatus }> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return { item: null, status: "skipped" };

  if (options?.customFoods && options.customFoods.length > 0) {
    const customHit = findCustomFoodByBarcode(clean, options.customFoods);
    if (customHit) {
      return { item: customHit, status: "ok" };
    }
  }

  if (Platform.OS !== "web") {
    try {
      const localHit = await lookupLocalSqliteBarcode(clean);
      if (localHit) {
        return { item: localHit, status: "ok" };
      }
    } catch {
      // Fall through to BFF / direct Open Food Facts lookup.
    }
  }

  const apiBase = resolveApiBaseUrl();
  if (!shouldSkipLocalBff(apiBase)) {
    try {
      const raw = await fetchJsonWithTimeout(`${apiBase}/api/foods/barcode/${encodeURIComponent(clean)}`, 1800);
      const parsed = BarcodeLookupResponseSchema.safeParse(raw);
      if (parsed.success) {
        return { item: parsed.data.item, status: parsed.data.remoteStatus };
      }
    } catch {
      // Direct fallback below.
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const fields = "code,product_name,product_name_pl,brands,stores,nutriments,serving_size,serving_quantity";
    const res = await fetch(`${OFF_PL_BASE}/api/v2/product/${encodeURIComponent(clean)}.json?fields=${fields}`, {
      signal: controller.signal,
      headers: offRequestHeaders(),
    });
    if (res.status === 404) {
      return { item: null, status: "ok" };
    }
    if (!res.ok) {
      return { item: null, status: "degraded" };
    }
    const payload = (await res.json()) as { status?: number; product?: OffProduct };
    const item = payload.status === 1 && payload.product ? mapOffProduct(payload.product) : null;
    return { item, status: "ok" };
  } catch {
    return { item: null, status: "degraded" };
  } finally {
    clearTimeout(timer);
  }
}

export function searchLocalPolishCatalog(query: string, customFoods: readonly FoodItem[], limit = 30): FoodItem[] {
  return searchFoodsLocally([...customFoods, ...POLISH_FOOD_STAPLES], query, limit);
}

export type FoodDatabaseStatus = {
  source: "device-sqlite" | "bff-sqlite" | "online-off" | "staples-only";
  productCount: number;
  isCountExact: boolean;
  staplesCount: number;
  updatedAt: string | null;
  checkedAt: string;
  onlineReachable: boolean;
};

export async function getPolishFoodDatabaseStats(options?: {
  forceRefresh?: boolean;
  onlineEnabled?: boolean;
}): Promise<FoodDatabaseStatus> {
  const checkedAt = new Date().toISOString();
  const staplesCount = POLISH_FOOD_STAPLES.length;
  const forceRefresh = Boolean(options?.forceRefresh);
  const onlineEnabled = options?.onlineEnabled ?? true;

  if (Platform.OS !== "web") {
    try {
      const stats = await getLocalSqliteFoodStats(forceRefresh);
      if (stats.available) {
        return {
          source: "device-sqlite",
          productCount: stats.productCount,
          isCountExact: true,
          staplesCount,
          updatedAt: stats.updatedAt,
          checkedAt,
          onlineReachable: onlineEnabled,
        };
      }
    } catch {
      // Fall through to BFF / live OFF check.
    }
  }

  const apiBase = resolveApiBaseUrl();
  if (onlineEnabled && !shouldSkipLocalBff(apiBase)) {
    try {
      const raw = (await fetchJsonWithTimeout(`${apiBase}/api/health`, 1800)) as {
        ok?: boolean;
        sqlite?: { available?: boolean; productCount?: number; importedAt?: string | null };
      };
      if (raw.ok && raw.sqlite?.available) {
        return {
          source: "bff-sqlite",
          productCount: typeof raw.sqlite.productCount === "number" ? raw.sqlite.productCount : 0,
          isCountExact: true,
          staplesCount,
          updatedAt: raw.sqlite.importedAt ?? null,
          checkedAt,
          onlineReachable: true,
        };
      }
    } catch {
      // BFF not reachable locally; continue to live OFF check.
    }
  }

  // 3. Check live Open Food Facts Poland Search-a-licious reachability & catalog count (Web PWA & online fallback).
  if (onlineEnabled) {
    try {
      const params = new URLSearchParams({
        q: 'countries:"en:poland"',
        page_size: "1",
        fields: "code",
      });
      const payload = (await fetchJsonWithTimeout(
        `${OFF_SEARCH_BASE}?${params.toString()}`,
        4500,
        offRequestHeaders(),
      )) as { count?: unknown; is_count_exact?: unknown };
      const count = typeof payload.count === "number" && Number.isFinite(payload.count) ? payload.count : 0;
      const isCountExact = payload.is_count_exact === true;
      return {
        source: "online-off",
        productCount: count,
        isCountExact,
        staplesCount,
        updatedAt: checkedAt,
        checkedAt,
        onlineReachable: true,
      };
    } catch {
      // Offline — staples only.
    }
  }

  return {
    source: "staples-only",
    productCount: 0,
    isCountExact: true,
    staplesCount,
    updatedAt: null,
    checkedAt,
    onlineReachable: false,
  };
}
