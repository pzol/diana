import { Platform } from "react-native";
import {
  BarcodeLookupResponseSchema,
  FoodSearchResponseSchema,
  OFF_SEARCH_FIELDS,
  POLISH_FOOD_STAPLES,
  buildOffBroadTokenQuery,
  buildOffSearchQuery,
  dedupeAgainstCurated,
  getOffFallbackBroadTokens,
  mapOffProductToFoodItem,
  matchesOffProductQuery,
  mergeCuratedWithStaples,
  rankOffHitsPolishFirst,
  searchFoodsLocally,
  splitOffSearchTokens,
  type FoodItem,
  type OffProduct,
  type RemoteSourceStatus,
} from "@diana/contracts";
import { startBridgedApiSpan } from "../features/telemetry/apiSpanBridge";
import { resolveApiBaseUrl, shouldSkipLocalBff } from "./apiBaseUrl";
import { findCuratedFoodByBarcode, getCuratedFoodsSnapshot, refreshCuratedFoodsCache } from "./curatedFoodsCache";
import { findCustomFoodByBarcode } from "./customBarcodeMatch";
import { getLocalSqliteFoodStats, lookupLocalSqliteBarcode, searchLocalSqliteFoods } from "./localSqliteFoods";

export { resolveApiBaseUrl } from "./apiBaseUrl";

const BUNDLED_STAPLE_IDS = new Set(POLISH_FOOD_STAPLES.map((f) => f.id));

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const OFF_SEARCH_BASE = "https://search.openfoodfacts.org/search";
const USER_AGENT = "DianaCalorieTracker/1.0 (Expo Mobile)";

const RESULT_CACHE_MAX_ENTRIES = 50;
const RESULT_CACHE_TTL_MS = 5 * 60 * 1000;

type RemoteSearchResult = { items: FoodItem[]; status: RemoteSourceStatus };
type BarcodeResult = { item: FoodItem | null; status: RemoteSourceStatus };
type CacheEntry<T> = { value: T; expiresAt: number };

// Maps iterate in insertion order, so the first key is always the least recently used one.
const searchCache = new Map<string, CacheEntry<RemoteSearchResult>>();
const barcodeCache = new Map<string, CacheEntry<BarcodeResult>>();
const searchInFlight = new Map<string, Promise<RemoteSearchResult>>();
const barcodeInFlight = new Map<string, Promise<BarcodeResult>>();
const statsCache = new Map<boolean, FoodDatabaseStatus>();
let statsGeneration = 0;

function readCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  if (entry.expiresAt <= Date.now()) return null;
  cache.set(key, entry);
  return entry.value;
}

/** Only complete `"ok"` answers may be stored; degraded or skipped ones must be retried next time. */
function writeCache<T extends { status: RemoteSourceStatus }>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
): void {
  if (value.status !== "ok") return;
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + RESULT_CACHE_TTL_MS });
  while (cache.size > RESULT_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

function dedupeInFlight<T>(inFlight: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  const pending = inFlight.get(key);
  if (pending) return pending;
  const next = load().finally(() => {
    if (inFlight.get(key) === next) inFlight.delete(key);
  });
  inFlight.set(key, next);
  return next;
}

/** Drops every cached search, barcode and database-status answer (used by tests). */
export function clearFoodSearchCaches(): void {
  searchCache.clear();
  barcodeCache.clear();
  searchInFlight.clear();
  barcodeInFlight.clear();
  statsCache.clear();
  statsGeneration += 1;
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
  signal?: AbortSignal,
  onResponseStatus?: (status: number) => void,
): Promise<unknown> {
  if (signal?.aborted) throw new Error("Request aborted");
  // Linked by hand because React Native's AbortSignal does not reliably provide `any` / `timeout`.
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    onResponseStatus?.(res.status);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

/**
 * Never rejects. Aborting `options.signal` cancels the in-flight request and resolves with an uncached
 * `"skipped"` result.
 */
export async function searchRemotePolishFoods(
  query: string,
  options?: { enabled?: boolean; limit?: number; signal?: AbortSignal },
): Promise<RemoteSearchResult> {
  const trimmed = query.trim();
  const onlineEnabled = options?.enabled ?? true;
  if (trimmed.length < 2) {
    return { items: [], status: "skipped" };
  }
  const limit = options?.limit ?? 20;
  const signal = options?.signal;
  if (signal?.aborted) return { items: [], status: "skipped" };

  const key = `${onlineEnabled ? 1 : 0}|${limit}|${trimmed}`;
  const cached = readCache(searchCache, key);
  if (cached) {
    const curated = getCuratedFoodsSnapshot().items;
    return curated.length > 0 ? { ...cached, items: dedupeAgainstCurated(cached.items, curated) } : cached;
  }

  const load = async (): Promise<RemoteSearchResult> => {
    const { partial, ...result } = await loadRemotePolishFoods(trimmed, onlineEnabled, limit, signal);
    if (!partial) writeCache(searchCache, key, result);
    return result;
  };
  // Abortable calls own their request, so one caller's abort can never cancel a request someone else awaits.
  return signal ? load() : dedupeInFlight(searchInFlight, key, load);
}

async function loadRemotePolishFoods(
  trimmed: string,
  onlineEnabled: boolean,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<RemoteSearchResult & { partial?: boolean }> {
  // 1. On native APK (Android/iOS), ALWAYS query the bundled offline on-device SQLite Polish DB first (~5ms),
  // even if online Open Food Facts lookups are disabled in Settings.
  if (Platform.OS !== "web") {
    try {
      const localHits = dedupeAgainstCurated(
        await searchLocalSqliteFoods(trimmed, limit),
        getCuratedFoodsSnapshot().items,
      );
      if (localHits.length > 0) {
        return { items: localHits, status: "ok" };
      }
    } catch {
      // Fall through to BFF / online Open Food Facts if enabled.
    }
  }

  if (!onlineEnabled || signal?.aborted) {
    return { items: [], status: "skipped" };
  }

  // 2. Try @diana/api BFF if reachable (local dev / self-hosted server).
  const apiBase = resolveApiBaseUrl();
  if (!shouldSkipLocalBff(apiBase)) {
    const span = startBridgedApiSpan("GET", "/api/foods/search");
    let statusCode: number | undefined;
    try {
      const raw = await fetchJsonWithTimeout(
        `${apiBase}/api/foods/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
        1800,
        span.traceparent ? { traceparent: span.traceparent } : undefined,
        signal,
        (status) => {
          statusCode = status;
        },
      );
      span.end({ statusCode: statusCode ?? 200 });
      const parsed = FoodSearchResponseSchema.safeParse(raw);
      if (parsed.success) {
        const remoteOnly = dedupeAgainstCurated(
          parsed.data.items.filter((i) => i.source === "openfoodfacts-pl" || !BUNDLED_STAPLE_IDS.has(i.id)),
          getCuratedFoodsSnapshot().items,
        );
        return { items: remoteOnly, status: parsed.data.sources.remoteStatus };
      }
    } catch (err) {
      span.end({ ...(statusCode !== undefined ? { statusCode } : {}), error: err });
      // BFF not running; fall through directly to Open Food Facts Search-a-licious.
    }
    if (signal?.aborted) return { items: [], status: "skipped" };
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
      signal,
    )) as { hits?: OffProduct[]; products?: OffProduct[] };
    return payload.hits ?? payload.products ?? [];
  };

  try {
    const tokens = splitOffSearchTokens(trimmed);
    const luceneQuery = buildOffSearchQuery(trimmed);
    if (!luceneQuery) return { items: [], status: "ok" };

    let partial = false;
    const collected: OffProduct[] = await fetchOffHits(luceneQuery, Math.max(limit, 20));

    // For multi-word queries where a brand/store uses Polish diacritics omitted by the user
    // (e.g. "twarog piatnica" or "skyr piatnica"), broaden on primary tokens & filter diacritic-insensitively.
    if (collected.length < 5) {
      for (const tok of getOffFallbackBroadTokens(tokens)) {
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
          // Ignore fallback timeout if primary query succeeded, but don't cache the incomplete list.
          if (signal?.aborted) return { items: [], status: "skipped" };
          partial = true;
        }
        if (collected.length >= 6) break;
      }
    }

    const ranked = rankOffHitsPolishFirst(collected);
    const items = dedupeAgainstCurated(
      ranked.map(mapOffProductToFoodItem).filter((x): x is FoodItem => x !== null),
      getCuratedFoodsSnapshot().items,
    ).slice(0, limit);
    return { items, status: "ok", partial };
  } catch {
    return { items: [], status: signal?.aborted ? "skipped" : "degraded" };
  }
}

export async function lookupBarcodePolish(
  barcode: string,
  options?: { customFoods?: readonly FoodItem[] },
): Promise<BarcodeResult> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4) return { item: null, status: "skipped" };

  if (options?.customFoods && options.customFoods.length > 0) {
    const customHit = findCustomFoodByBarcode(clean, options.customFoods);
    if (customHit) {
      return { item: customHit, status: "ok" };
    }
  }

  // Curated overlay foods are matched outside the remote cache so a refreshed overlay immediately takes effect.
  const curatedHit = findCuratedFoodByBarcode(clean);
  if (curatedHit) {
    return { item: curatedHit, status: "ok" };
  }

  // Custom and curated foods are matched above, outside the cache, so a cached miss never hides them.
  const cached = readCache(barcodeCache, clean);
  if (cached) return cached;
  return dedupeInFlight(barcodeInFlight, clean, async () => {
    const result = await loadBarcodePolish(clean);
    writeCache(barcodeCache, clean, result);
    return result;
  });
}

async function loadBarcodePolish(clean: string): Promise<BarcodeResult> {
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
    const barcodePath = `/api/foods/barcode/${encodeURIComponent(clean)}`;
    const span = startBridgedApiSpan("GET", barcodePath);
    let statusCode: number | undefined;
    try {
      const raw = await fetchJsonWithTimeout(
        `${apiBase}${barcodePath}`,
        1800,
        span.traceparent ? { traceparent: span.traceparent } : undefined,
        undefined,
        (status) => {
          statusCode = status;
        },
      );
      span.end({ statusCode: statusCode ?? 200 });
      const parsed = BarcodeLookupResponseSchema.safeParse(raw);
      if (parsed.success) {
        return { item: parsed.data.item, status: parsed.data.remoteStatus };
      }
    } catch (err) {
      span.end({ ...(statusCode !== undefined ? { statusCode } : {}), error: err });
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
    const item = payload.status === 1 && payload.product ? mapOffProductToFoodItem(payload.product) : null;
    return { item, status: "ok" };
  } catch {
    return { item: null, status: "degraded" };
  } finally {
    clearTimeout(timer);
  }
}

export function searchLocalPolishCatalog(query: string, customFoods: readonly FoodItem[], limit = 30): FoodItem[] {
  const mergedCatalog = mergeCuratedWithStaples(getCuratedFoodsSnapshot().items, POLISH_FOOD_STAPLES);
  return searchFoodsLocally([...customFoods, ...mergedCatalog], query, limit);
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
  const forceRefresh = Boolean(options?.forceRefresh);
  const onlineEnabled = options?.onlineEnabled ?? true;

  if (forceRefresh) {
    // A refresh can reload the on-device DB, so it outdates both entries and any check still in flight.
    statsCache.clear();
    statsGeneration += 1;
    if (onlineEnabled) {
      await refreshCuratedFoodsCache({
        force: true,
        onlineEnabled,
        apiBaseUrl: resolveApiBaseUrl(),
      });
    }
  } else {
    const cached = statsCache.get(onlineEnabled);
    if (cached) return cached;
  }

  const generation = statsGeneration;
  const status = await loadPolishFoodDatabaseStats(forceRefresh, onlineEnabled);
  // "staples-only" means nothing was reachable; keep retrying instead of remembering the failure.
  if (status.source !== "staples-only" && generation === statsGeneration) {
    statsCache.set(onlineEnabled, status);
  }
  return status;
}

async function loadPolishFoodDatabaseStats(forceRefresh: boolean, onlineEnabled: boolean): Promise<FoodDatabaseStatus> {
  const checkedAt = new Date().toISOString();
  const staplesCount = POLISH_FOOD_STAPLES.length;

  // 1. On native APK (Android/iOS), inspect the bundled on-device SQLite database first.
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
