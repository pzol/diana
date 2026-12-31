import { Platform } from "react-native";
import {
  BarcodeLookupResponseSchema,
  FoodSearchResponseSchema,
  OFF_BARCODE_FIELDS,
  OFF_SEARCH_FIELDS,
  POLISH_FOOD_STAPLES,
  buildOffBroadTokenQuery,
  buildOffSearchQuery,
  dedupeAgainstCurated,
  dedupeOffHitsByCode,
  getBarcodeLookupCandidates,
  getOffFallbackBroadTokens,
  mapOffProductToFoodItem,
  matchesOffProductQuery,
  mergeCuratedWithStaples,
  mergeUniqueFoods,
  rankOffHitsPolishFirst,
  resolveOffProductRegion,
  searchFoodsLocally,
  splitOffSearchTokens,
  type FoodItem,
  type OffProduct,
  type OffRegion,
  type RemoteSourceStatus,
} from "@diana/contracts";
import { startBridgedApiSpan } from "../features/telemetry/apiSpanBridge";
import { resolveApiBaseUrl, shouldSkipLocalBff } from "./apiBaseUrl";
import { findCuratedFoodByBarcode, getCuratedFoodsSnapshot, refreshCuratedFoodsCache } from "./curatedFoodsCache";
import { findCustomFoodByBarcode } from "./customBarcodeMatch";
import { dianaApiFetch } from "./dianaApiFetch";
import { getLocalSqliteFoodStats, lookupLocalSqliteBarcode, searchLocalSqliteFoods } from "./localSqliteFoods";

export { resolveApiBaseUrl } from "./apiBaseUrl";

const BUNDLED_STAPLE_IDS = new Set(POLISH_FOOD_STAPLES.map((f) => f.id));

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const OFF_US_BASE = "https://us.openfoodfacts.org";
const OFF_SEARCH_BASE = "https://search.openfoodfacts.org/search";
const USER_AGENT = "DianaCalorieTracker/1.0 (Expo Mobile)";

const RESULT_CACHE_MAX_ENTRIES = 50;
const RESULT_CACHE_TTL_MS = 5 * 60 * 1000;
const US_DIRECT_SEARCH_BUDGET_MS = 3500;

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

type FetchJsonOptions = {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onResponseStatus?: (status: number) => void;
  useDianaApi?: boolean;
};

async function fetchJsonWithTimeout(url: string, timeoutMs: number, options?: FetchJsonOptions): Promise<unknown> {
  const { headers, signal, onResponseStatus, useDianaApi = false } = options ?? {};
  if (signal?.aborted) throw new Error("Request aborted");
  // Linked by hand because React Native's AbortSignal does not reliably provide `any` / `timeout`.
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = useDianaApi
      ? await dianaApiFetch(url, { signal: controller.signal, headers })
      : // eslint-disable-next-line no-restricted-syntax -- third-party Open Food Facts call, not apps/api
        await fetch(url, { signal: controller.signal, headers });
    onResponseStatus?.(res.status);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

function createTimeoutController(
  timeoutMs: number,
  parentSignal?: AbortSignal,
): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  if (parentSignal?.aborted) {
    controller.abort();
  } else {
    parentSignal?.addEventListener("abort", abortFromParent);
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", abortFromParent);
    },
  };
}

/**
 * Never rejects. Aborting `options.signal` cancels the in-flight request and resolves with an uncached
 * `"skipped"` result.
 */
export async function searchRemotePolishFoods(
  query: string,
  options?: {
    enabled?: boolean;
    usEnabled?: boolean;
    fatSecretEnabled?: boolean;
    limit?: number;
    signal?: AbortSignal;
  },
): Promise<RemoteSearchResult> {
  const trimmed = query.trim();
  const onlineEnabled = options?.enabled ?? true;
  const usEnabled = options?.usEnabled ?? false;
  const fatSecretEnabled = options?.fatSecretEnabled ?? false;
  if (trimmed.length < 2) {
    return { items: [], status: "skipped" };
  }
  const limit = options?.limit ?? 20;
  const signal = options?.signal;
  if (signal?.aborted) return { items: [], status: "skipped" };

  const key = `${onlineEnabled ? 1 : 0}|${usEnabled ? 1 : 0}|${fatSecretEnabled ? 1 : 0}|${limit}|${trimmed}`;
  const cached = readCache(searchCache, key);
  if (cached) {
    const curated = getCuratedFoodsSnapshot().items;
    return curated.length > 0 ? { ...cached, items: dedupeAgainstCurated(cached.items, curated) } : cached;
  }

  const load = async (): Promise<RemoteSearchResult> => {
    const { partial, ...result } = await loadRemotePolishFoods(
      trimmed,
      onlineEnabled,
      usEnabled,
      fatSecretEnabled,
      limit,
      signal,
    );
    if (!partial) writeCache(searchCache, key, result);
    return result;
  };
  // Abortable calls own their request, so one caller's abort can never cancel a request someone else awaits.
  return signal ? load() : dedupeInFlight(searchInFlight, key, load);
}

function filterUniqueSecondary(primary: readonly FoodItem[], candidates: readonly FoodItem[]): FoodItem[] {
  const seenIds = new Set<string>();
  const seenBarcodes = new Set<string>();
  const markSeen = (item: FoodItem): void => {
    seenIds.add(item.id);
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        seenBarcodes.add(candidate);
      }
    }
  };
  const hasSeen = (item: FoodItem): boolean => {
    if (seenIds.has(item.id)) return true;
    if (item.barcode) {
      for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
        if (seenBarcodes.has(candidate)) return true;
      }
    }
    return false;
  };
  for (const item of primary) markSeen(item);
  const unique: FoodItem[] = [];
  for (const item of candidates) {
    if (hasSeen(item)) continue;
    markSeen(item);
    unique.push(item);
  }
  return unique;
}

async function loadRemotePolishFoods(
  trimmed: string,
  onlineEnabled: boolean,
  usEnabled: boolean,
  fatSecretEnabled: boolean,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<RemoteSearchResult & { partial?: boolean }> {
  // 1. On native APK (Android/iOS), ALWAYS query the bundled offline on-device SQLite Polish DB first (~5ms),
  // even if online Open Food Facts lookups are disabled in Settings.
  let localHits: FoodItem[] = [];
  if (Platform.OS !== "web") {
    try {
      localHits = dedupeAgainstCurated(await searchLocalSqliteFoods(trimmed, limit), getCuratedFoodsSnapshot().items);
      if (localHits.length > 0 && !usEnabled && !fatSecretEnabled) {
        return { items: localHits, status: "ok" };
      }
    } catch {
      // Fall through to BFF / online Open Food Facts if enabled.
    }
  }

  if ((!onlineEnabled && !usEnabled && !fatSecretEnabled) || signal?.aborted) {
    return { items: [], status: "skipped" };
  }

  // 2. Try @diana/api BFF if reachable (local dev / self-hosted server).
  const apiBase = resolveApiBaseUrl();
  if (!shouldSkipLocalBff(apiBase)) {
    const span = startBridgedApiSpan("GET", "/api/foods/search");
    let statusCode: number | undefined;
    try {
      const searchParams = new URLSearchParams({
        q: trimmed,
        limit: String(limit),
      });
      if (!onlineEnabled) searchParams.set("pl", "0");
      if (usEnabled) searchParams.set("us", "1");
      if (fatSecretEnabled) searchParams.set("fs", "1");
      const raw = await fetchJsonWithTimeout(`${apiBase}/api/foods/search?${searchParams.toString()}`, 1800, {
        headers: span.traceparent ? { traceparent: span.traceparent } : undefined,
        signal,
        onResponseStatus: (status) => {
          statusCode = status;
        },
        useDianaApi: true,
      });
      span.end({ statusCode: statusCode ?? 200 });
      const parsed = FoodSearchResponseSchema.safeParse(raw);
      if (parsed.success) {
        const remoteOnly = dedupeAgainstCurated(
          parsed.data.items.filter(
            (i) =>
              i.source === "openfoodfacts-pl" ||
              i.source === "openfoodfacts-us" ||
              i.source === "fatsecret" ||
              !BUNDLED_STAPLE_IDS.has(i.id),
          ),
          getCuratedFoodsSnapshot().items,
        );
        const bffReserve = usEnabled || fatSecretEnabled ? Math.min(5, Math.floor(limit / 3)) : 0;
        let items: FoodItem[];
        if (localHits.length > 0) {
          const remoteNonSecondary = remoteOnly.filter(
            (i) => i.source !== "openfoodfacts-us" && i.source !== "fatsecret",
          );
          const remoteUs = usEnabled ? remoteOnly.filter((i) => i.source === "openfoodfacts-us") : [];
          const remoteFs = fatSecretEnabled ? remoteOnly.filter((i) => i.source === "fatsecret") : [];
          const mergedPrimary = mergeUniqueFoods(localHits, remoteNonSecondary, limit);
          const uniqueUs = filterUniqueSecondary(mergedPrimary, remoteUs);
          const uniqueFs = filterUniqueSecondary([...mergedPrimary, ...uniqueUs], remoteFs);
          if (uniqueUs.length > 0 && uniqueFs.length > 0) {
            const fsReserve = bffReserve > 1 ? Math.min(uniqueFs.length, Math.floor(bffReserve / 2)) : 0;
            const usReserve = Math.min(uniqueUs.length, bffReserve - fsReserve);
            const withUs = mergeUniqueFoods(mergedPrimary, uniqueUs, Math.max(0, limit - fsReserve), {
              secondaryReserve: usReserve,
            });
            items = mergeUniqueFoods(withUs, uniqueFs, limit, { secondaryReserve: fsReserve });
          } else if (uniqueUs.length > 0) {
            items = mergeUniqueFoods(mergedPrimary, uniqueUs, limit, { secondaryReserve: bffReserve });
          } else if (uniqueFs.length > 0) {
            items = mergeUniqueFoods(mergedPrimary, uniqueFs, limit, { secondaryReserve: bffReserve });
          } else {
            items = mergedPrimary;
          }
        } else {
          items = remoteOnly;
        }
        return { items, status: parsed.data.sources.remoteStatus };
      }
    } catch (err) {
      span.end({ ...(statusCode !== undefined ? { statusCode } : {}), error: err });
      // BFF not running; fall through directly to Open Food Facts Search-a-licious.
    }
    if (signal?.aborted) return { items: [], status: "skipped" };
  }

  // FatSecret is strictly BFF-only (credentials live exclusively on the server); never make direct mobile-to-FatSecret calls.
  if (!onlineEnabled && !usEnabled) {
    return { items: localHits, status: "degraded", partial: true };
  }

  // 3. Direct Open Food Facts Search-a-licious API (supports multi-word + manufacturer/store queries)
  const fetchOffHits = async (
    luceneQuery: string,
    pageSize: number,
    requestSignal: AbortSignal | undefined,
  ): Promise<OffProduct[]> => {
    const params = new URLSearchParams({
      q: luceneQuery,
      page_size: String(pageSize),
      fields: OFF_SEARCH_FIELDS,
    });
    const payload = (await fetchJsonWithTimeout(`${OFF_SEARCH_BASE}?${params.toString()}`, 5500, {
      headers: offRequestHeaders(),
      signal: requestSignal,
    })) as { hits?: OffProduct[]; products?: OffProduct[] };
    return payload.hits ?? payload.products ?? [];
  };

  const fetchRegionItems = async (
    region: OffRegion,
    regionSignal: AbortSignal | undefined,
  ): Promise<{ items: FoodItem[]; usItems: FoodItem[]; ok: boolean; partial: boolean; aborted: boolean }> => {
    try {
      const tokens = splitOffSearchTokens(trimmed);
      const luceneQuery = buildOffSearchQuery(trimmed, region);
      if (!luceneQuery) return { items: [], usItems: [], ok: true, partial: false, aborted: false };

      let partial = false;
      const collected: OffProduct[] = await fetchOffHits(luceneQuery, Math.max(limit, 20), regionSignal);

      // For multi-word queries where a brand/store uses diacritics omitted by the user
      // (e.g. "twarog piatnica" or "skyr piatnica"), broaden on primary tokens & filter diacritic-insensitively.
      if (collected.length < 5) {
        for (const tok of getOffFallbackBroadTokens(tokens)) {
          if (regionSignal?.aborted) {
            if (signal?.aborted) return { items: [], usItems: [], ok: false, partial: true, aborted: true };
            partial = true;
            break;
          }
          const broadQuery = buildOffBroadTokenQuery(tok, region);
          if (!broadQuery) continue;
          try {
            const broadHits = await fetchOffHits(broadQuery, 60, regionSignal);
            for (const hit of broadHits) {
              if (matchesOffProductQuery(hit, trimmed)) {
                collected.push(hit);
              }
            }
          } catch {
            // Ignore fallback timeout if primary query succeeded, but don't cache the incomplete list.
            if (signal?.aborted) return { items: [], usItems: [], ok: false, partial: true, aborted: true };
            partial = true;
          }
          if (collected.length >= 6) break;
        }
      }

      if (region === "us") {
        const mapped = dedupeOffHitsByCode(collected)
          .map((hit) => mapOffProductToFoodItem(hit, "us"))
          .filter((x): x is FoodItem => x !== null);
        return { items: [], usItems: mapped, ok: true, partial, aborted: false };
      }

      const ranked = rankOffHitsPolishFirst(collected);
      const plMapped: FoodItem[] = [];
      const reclassifiedUs: FoodItem[] = [];
      for (const hit of ranked) {
        const resolvedRegion = resolveOffProductRegion(hit, usEnabled);
        const mapped = mapOffProductToFoodItem(hit, resolvedRegion);
        if (!mapped) continue;
        if (resolvedRegion === "us") {
          reclassifiedUs.push(mapped);
        } else {
          plMapped.push(mapped);
        }
      }
      return { items: plMapped, usItems: reclassifiedUs, ok: true, partial, aborted: false };
    } catch {
      return { items: [], usItems: [], ok: false, partial: true, aborted: Boolean(signal?.aborted) };
    }
  };

  const needPl = onlineEnabled && localHits.length === 0;
  const needUs = usEnabled;

  // Cap the entire direct US search (primary + broadening fallbacks) to a single shared timeout budget
  // so native SQLite hits are never stalled by chained remote timeouts.
  const usBudget = needUs ? createTimeoutController(US_DIRECT_SEARCH_BUDGET_MS, signal) : null;
  let plRes: { items: FoodItem[]; usItems: FoodItem[]; ok: boolean; partial: boolean; aborted: boolean } | null = null;
  let usRes: { items: FoodItem[]; usItems: FoodItem[]; ok: boolean; partial: boolean; aborted: boolean } | null = null;
  try {
    [plRes, usRes] = await Promise.all([
      needPl ? fetchRegionItems("pl", signal) : Promise.resolve(null),
      needUs ? fetchRegionItems("us", usBudget?.controller.signal) : Promise.resolve(null),
    ]);
  } finally {
    usBudget?.cleanup();
  }

  if (plRes?.aborted || usRes?.aborted || signal?.aborted) {
    return { items: [], status: "skipped" };
  }

  const curated = getCuratedFoodsSnapshot().items;
  const plItems = localHits.length > 0 ? localHits : dedupeAgainstCurated(plRes?.items ?? [], curated);
  const usItems = dedupeAgainstCurated([...(usRes?.usItems ?? []), ...(plRes?.usItems ?? [])], curated);
  const usReserve = onlineEnabled || localHits.length > 0 ? Math.min(5, Math.floor(limit / 3)) : limit;
  const items = mergeUniqueFoods(plItems, usItems, limit, { secondaryReserve: usReserve });

  const anyFailed = (plRes !== null && !plRes.ok) || (usRes !== null && !usRes.ok) || fatSecretEnabled;
  const anyPartial = Boolean(plRes?.partial || usRes?.partial);

  if (anyFailed) {
    return { items, status: "degraded", partial: true };
  }
  return { items, status: "ok", partial: anyPartial };
}

export async function lookupBarcodePolish(
  barcode: string,
  options?: {
    customFoods?: readonly FoodItem[];
    onlineEnabled?: boolean;
    usEnabled?: boolean;
    fatSecretEnabled?: boolean;
  },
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

  const onlineEnabled = options?.onlineEnabled ?? true;
  const usEnabled = options?.usEnabled ?? false;
  const fatSecretEnabled = options?.fatSecretEnabled ?? false;
  const cacheKey = `${onlineEnabled ? 1 : 0}|${usEnabled ? 1 : 0}|${fatSecretEnabled ? 1 : 0}|${clean}`;

  // Custom and curated foods are matched above, outside the cache, so a cached miss never hides them.
  const cached = readCache(barcodeCache, cacheKey);
  if (cached) return cached;
  return dedupeInFlight(barcodeInFlight, cacheKey, async () => {
    const result = await loadBarcodePolish(clean, onlineEnabled, usEnabled, fatSecretEnabled);
    writeCache(barcodeCache, cacheKey, result);
    return result;
  });
}

async function fetchDirectOffBarcode(
  baseUrl: string,
  code: string,
  defaultRegion: OffRegion,
  usEnabled: boolean,
): Promise<BarcodeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    // eslint-disable-next-line no-restricted-syntax -- third-party Open Food Facts call, not apps/api
    const res = await fetch(`${baseUrl}/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_BARCODE_FIELDS}`, {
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
    if (payload.status === 1 && payload.product) {
      const region: OffRegion = defaultRegion === "us" ? "us" : resolveOffProductRegion(payload.product, usEnabled);
      return { item: mapOffProductToFoodItem(payload.product, region), status: "ok" };
    }
    return { item: null, status: "ok" };
  } catch {
    return { item: null, status: "degraded" };
  } finally {
    clearTimeout(timer);
  }
}

async function loadBarcodePolish(
  clean: string,
  onlineEnabled: boolean,
  usEnabled: boolean,
  fatSecretEnabled: boolean,
): Promise<BarcodeResult> {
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

  if (!onlineEnabled && !usEnabled && !fatSecretEnabled) {
    return { item: null, status: "skipped" };
  }

  const apiBase = resolveApiBaseUrl();
  if (!shouldSkipLocalBff(apiBase)) {
    const barcodePath = `/api/foods/barcode/${encodeURIComponent(clean)}`;
    const barcodeParams = new URLSearchParams();
    if (!onlineEnabled) barcodeParams.set("pl", "0");
    if (usEnabled) barcodeParams.set("us", "1");
    if (fatSecretEnabled) barcodeParams.set("fs", "1");
    const querySuffix = barcodeParams.size > 0 ? `?${barcodeParams.toString()}` : "";
    const span = startBridgedApiSpan("GET", barcodePath);
    let statusCode: number | undefined;
    try {
      const raw = await fetchJsonWithTimeout(`${apiBase}${barcodePath}${querySuffix}`, 1800, {
        headers: span.traceparent ? { traceparent: span.traceparent } : undefined,
        onResponseStatus: (status) => {
          statusCode = status;
        },
        useDianaApi: true,
      });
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

  // FatSecret is strictly BFF-only; never make direct mobile-to-FatSecret calls.
  if (!onlineEnabled && !usEnabled) {
    return { item: null, status: "degraded" };
  }

  let plDegraded = false;
  if (onlineEnabled) {
    const plResult = await fetchDirectOffBarcode(OFF_PL_BASE, clean, "pl", usEnabled);
    if (plResult.item) {
      return plResult;
    }
    if (!usEnabled) {
      return fatSecretEnabled ? { item: null, status: "degraded" } : plResult;
    }
    plDegraded = plResult.status !== "ok";
  }

  for (const candidate of getBarcodeLookupCandidates(clean)) {
    const usResult = await fetchDirectOffBarcode(OFF_US_BASE, candidate, "us", usEnabled);
    if (usResult.item || usResult.status !== "ok") {
      return usResult;
    }
  }
  return { item: null, status: plDegraded || fatSecretEnabled ? "degraded" : "ok" };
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
  curatedRefreshStatus?: "ok" | "not-modified" | "skipped" | "error";
};

export async function getPolishFoodDatabaseStats(options?: {
  forceRefresh?: boolean;
  onlineEnabled?: boolean;
}): Promise<FoodDatabaseStatus> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const onlineEnabled = options?.onlineEnabled ?? true;

  let curatedRefreshStatus: FoodDatabaseStatus["curatedRefreshStatus"];
  if (forceRefresh) {
    // A refresh can reload the on-device DB, so it outdates both entries and any check still in flight.
    statsCache.clear();
    statsGeneration += 1;
    if (onlineEnabled) {
      const curatedResult = await refreshCuratedFoodsCache({
        force: true,
        onlineEnabled,
        apiBaseUrl: resolveApiBaseUrl(),
      });
      curatedRefreshStatus = curatedResult.status;
    } else {
      curatedRefreshStatus = "skipped";
    }
  } else {
    const cached = statsCache.get(onlineEnabled);
    if (cached) return cached;
  }

  const generation = statsGeneration;
  const loaded = await loadPolishFoodDatabaseStats(forceRefresh, onlineEnabled);
  const status: FoodDatabaseStatus = curatedRefreshStatus !== undefined ? { ...loaded, curatedRefreshStatus } : loaded;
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
      const raw = (await fetchJsonWithTimeout(`${apiBase}/api/health`, 1800, { useDianaApi: true })) as {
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
      const payload = (await fetchJsonWithTimeout(`${OFF_SEARCH_BASE}?${params.toString()}`, 4500, {
        headers: offRequestHeaders(),
      })) as { count?: unknown; is_count_exact?: unknown };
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
