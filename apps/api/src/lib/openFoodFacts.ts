import type { Client } from "@libsql/client";
import {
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
  type BarcodeLookupResponse,
  type FoodItem,
  type FoodSearchResponse,
  type OffProduct,
  type OffRegion,
} from "@diana/contracts";
import { loadActiveCuratedFoodsCached } from "./curatedFoodsDb";
import {
  clearFatSecretCaches,
  isFatSecretConfigured,
  lookupFatSecretBarcode,
  searchFatSecretFoods,
  type FatSecretEnv,
  type FatSecretSearchResult,
} from "./fatSecret";
import { lookupSqliteBarcode, searchSqliteFoods } from "./sqliteFoods";
import { getDefaultSyncDb } from "./syncDb";
import { coalesce, getCached, setCached, type CacheEntry, type FetchLike, type InflightEntry } from "./ttlCache";

export { mapOffProductToFoodItem };

const OFF_PL_BASE = "https://pl.openfoodfacts.org";
const OFF_US_BASE = "https://us.openfoodfacts.org";
const OFF_SEARCH_BASE = "https://search.openfoodfacts.org/search";
const USER_AGENT = "DianaCalorieTracker/1.0 (Polish food search BFF)";
const DEFAULT_TIMEOUT_MS = 4000;
const COMBINED_FATSECRET_SOFT_TIMEOUT_MS = 1300;
const COMBINED_FATSECRET_MAX_HYDRATE = 5;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const BARCODE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

type RemoteBarcodeResult = { product: OffProduct | null; remoteStatus: "ok" | "degraded" };

const searchCache = new Map<string, CacheEntry<OffProduct[]>>();
const barcodeCache = new Map<string, CacheEntry<OffProduct | null>>();

// A null search result means the upstream request failed (degraded).
const inflightSearches = new Map<string, InflightEntry<OffProduct[] | null>>();
const inflightBarcodes = new Map<string, InflightEntry<RemoteBarcodeResult>>();

export function clearFoodCaches(): void {
  searchCache.clear();
  barcodeCache.clear();
  inflightSearches.clear();
  inflightBarcodes.clear();
  clearFatSecretCaches();
}

type BuildSearchResponseParams = {
  query: string;
  localHits: ReadonlyArray<FoodItem>;
  plHits: ReadonlyArray<FoodItem>;
  usHits: ReadonlyArray<FoodItem>;
  fsHits: ReadonlyArray<FoodItem>;
  curatedHits: ReadonlyArray<FoodItem>;
  limit: number;
  remoteStatus: FoodSearchResponse["sources"]["remoteStatus"];
  includePl: boolean;
  includeUs: boolean;
  includeFatSecret: boolean;
};

function buildSearchResponse({
  query,
  localHits,
  plHits,
  usHits,
  fsHits,
  curatedHits,
  limit,
  remoteStatus,
  includePl,
  includeUs,
  includeFatSecret,
}: BuildSearchResponseParams): FoodSearchResponse {
  const dedupedPl = dedupeAgainstCurated(plHits, curatedHits);
  const dedupedUs = includeUs ? dedupeAgainstCurated(usHits, curatedHits) : [];
  const dedupedFs = includeFatSecret ? dedupeAgainstCurated(fsHits, curatedHits) : [];

  const primary = mergeUniqueFoods(localHits, dedupedPl, limit, { matchByNameBrand: true });

  let uniqueFs: ReadonlyArray<FoodItem> = dedupedFs;
  if (includeFatSecret && dedupedFs.length > 0 && (includePl || includeUs)) {
    const primaryIds = new Set<string>();
    const primaryBarcodes = new Set<string>();
    const registerPrimary = (items: ReadonlyArray<FoodItem>) => {
      for (const item of items) {
        primaryIds.add(item.id);
        if (item.barcode) {
          for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
            primaryBarcodes.add(candidate);
          }
        }
      }
    };
    registerPrimary(localHits);
    registerPrimary(dedupedPl);
    registerPrimary(dedupedUs);

    uniqueFs = dedupedFs.filter((item) => {
      if (primaryIds.has(item.id)) return false;
      if (item.barcode) {
        for (const candidate of getBarcodeLookupCandidates(item.barcode)) {
          if (primaryBarcodes.has(candidate)) return false;
        }
      }
      return true;
    });
  }

  const fsReserve =
    includeFatSecret && uniqueFs.length > 0
      ? includePl || includeUs
        ? Math.min(5, Math.floor(limit / 3), uniqueFs.length)
        : limit
      : 0;
  const preFsLimit = includeUs && fsReserve > 0 ? Math.max(1, limit - fsReserve) : limit;
  const withUs = includeUs
    ? mergeUniqueFoods(primary, dedupedUs, preFsLimit, {
        matchByNameBrand: true,
        secondaryReserve: includePl ? Math.min(5, Math.floor(preFsLimit / 3)) : preFsLimit,
      })
    : primary;
  const merged = includeFatSecret
    ? mergeUniqueFoods(withUs, uniqueFs, limit, {
        matchByNameBrand: true,
        secondaryReserve: fsReserve,
      })
    : withUs;
  return {
    query,
    items: merged,
    sources: {
      localCount: localHits.length,
      remoteCount: Math.max(0, merged.length - localHits.length),
      remoteStatus,
    },
  };
}

function resolveCuratedClient(options?: { curatedClient?: Client; skipCurated?: boolean }): Client | null {
  if (options?.skipCurated) return null;
  if (options?.curatedClient) return options.curatedClient;
  try {
    return getDefaultSyncDb().client;
  } catch {
    return null;
  }
}

export async function searchPolishFoods(
  query: string,
  options?: {
    limit?: number;
    fetchImpl?: typeof fetch;
    now?: number;
    timeoutMs?: number;
    skipSqlite?: boolean;
    curatedClient?: Client;
    skipCurated?: boolean;
    includePl?: boolean;
    includeUs?: boolean;
    includeFatSecret?: boolean;
    fatSecretEnv?: FatSecretEnv;
  },
): Promise<FoodSearchResponse> {
  const trimmed = query.trim();
  const limit = Math.max(1, Math.min(50, options?.limit ?? 25));
  const now = options?.now ?? Date.now();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const includePl = options?.includePl ?? true;
  const includeUs = options?.includeUs ?? false;
  const includeFatSecret = options?.includeFatSecret ?? false;

  const curatedClient = resolveCuratedClient(options);
  const activeOverlay = curatedClient ? await loadActiveCuratedFoodsCached(curatedClient) : [];
  const mergedCatalog = mergeCuratedWithStaples(activeOverlay, POLISH_FOOD_STAPLES);
  const localHits = searchFoodsLocally(mergedCatalog, trimmed, limit);
  if (trimmed.length < 2 || (!includePl && !includeUs && !includeFatSecret)) {
    return {
      query: trimmed,
      items: localHits.slice(0, limit),
      sources: { localCount: localHits.length, remoteCount: 0, remoteStatus: "skipped" },
    };
  }

  // Primary source: local SQLite FTS5 mirror imported from Open Food Facts Poland.
  // If SQLite returns 0 hits (e.g. retailer/store query like "ciabatta lidl"), fall through to Search-a-licious.
  let sqliteHits: FoodItem[] | null = null;
  if (includePl && !options?.skipSqlite && !options?.fetchImpl) {
    const sqliteRes = searchSqliteFoods(trimmed, limit);
    if (sqliteRes.available && sqliteRes.items.length > 0) {
      if (!includeUs && !includeFatSecret) {
        return buildSearchResponse({
          query: trimmed,
          localHits,
          plHits: sqliteRes.items,
          usHits: [],
          fsHits: [],
          curatedHits: activeOverlay,
          limit,
          remoteStatus: "ok",
          includePl: true,
          includeUs: false,
          includeFatSecret: false,
        });
      }
      sqliteHits = sqliteRes.items;
    }
  }

  const fetchRegion = (region: OffRegion): Promise<OffProduct[] | null> => {
    const cacheKey = `${region}:${trimmed.toLowerCase()}`;
    const cached = getCached(searchCache, cacheKey, now);
    if (cached !== undefined) return Promise.resolve(cached);

    const fetchRemote = () => fetchRemoteFoods(trimmed, region, { limit, fetchImpl, timeoutMs, now });
    // Like the cache, the key ignores `limit`; each caller merges and truncates its own response below.
    // An injected clock bypasses sharing, because the first caller's `now` would decide the cache expiry.
    return options?.now === undefined
      ? coalesce(inflightSearches, cacheKey, fetchImpl, timeoutMs, fetchRemote)
      : fetchRemote();
  };

  const hasPrimaryRemote = includePl || includeUs;
  const fatSecretConfigured = includeFatSecret && isFatSecretConfigured(options?.fatSecretEnv);

  const [plRaw, usRaw, fsRes] = await Promise.all([
    includePl && sqliteHits === null ? fetchRegion("pl") : Promise.resolve<OffProduct[] | null>([]),
    includeUs ? fetchRegion("us") : Promise.resolve<OffProduct[] | null>([]),
    fatSecretConfigured
      ? searchFatSecretFoods(trimmed, {
          limit,
          fetchImpl,
          timeoutMs: hasPrimaryRemote ? Math.min(timeoutMs, COMBINED_FATSECRET_SOFT_TIMEOUT_MS) : timeoutMs,
          ...(hasPrimaryRemote ? { maxHydrate: COMBINED_FATSECRET_MAX_HYDRATE } : {}),
          now: options?.now,
          env: options?.fatSecretEnv,
        })
      : Promise.resolve<FatSecretSearchResult>({ items: [], remoteStatus: "skipped" }),
  ]);

  const plDegraded = includePl && sqliteHits === null && plRaw === null;
  const usDegraded = includeUs && usRaw === null;
  const fsDegraded =
    includeFatSecret &&
    (fsRes.remoteStatus === "degraded" || (!includePl && !includeUs && fsRes.remoteStatus === "skipped"));
  const degraded = plDegraded || usDegraded || fsDegraded;
  const remoteStatus: FoodSearchResponse["sources"]["remoteStatus"] = degraded ? "degraded" : "ok";

  const plItems: FoodItem[] = sqliteHits !== null ? [...sqliteHits] : [];
  const usItems: FoodItem[] = [];

  if (plRaw !== null) {
    for (const hit of plRaw) {
      const region = resolveOffProductRegion(hit, includeUs);
      const mapped = mapOffProductToFoodItem(hit, region);
      if (!mapped) continue;
      if (region === "us") {
        usItems.push(mapped);
      } else {
        plItems.push(mapped);
      }
    }
  }

  if (usRaw !== null) {
    for (const hit of usRaw) {
      const mapped = mapOffProductToFoodItem(hit, "us");
      if (mapped) usItems.push(mapped);
    }
  }

  return buildSearchResponse({
    query: trimmed,
    localHits,
    plHits: plItems,
    usHits: usItems,
    fsHits: fsRes.items,
    curatedHits: activeOverlay,
    limit,
    remoteStatus,
    includePl,
    includeUs,
    includeFatSecret,
  });
}

type RemoteRequest = { fetchImpl: FetchLike; timeoutMs: number; now: number };

/** Fetches and caches raw Search-a-licious hits; returns null when the upstream request fails. */
async function fetchRemoteFoods(
  trimmed: string,
  region: OffRegion,
  { limit, fetchImpl, timeoutMs, now }: RemoteRequest & { limit: number },
): Promise<OffProduct[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fetchOffHits = async (luceneQuery: string, pageSize: number): Promise<OffProduct[] | null> => {
    const params = new URLSearchParams({
      q: luceneQuery,
      page_size: String(pageSize),
      fields: OFF_SEARCH_FIELDS,
    });
    const res = await fetchImpl(`${OFF_SEARCH_BASE}?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { hits?: OffProduct[]; products?: OffProduct[] };
    return payload.hits ?? payload.products ?? [];
  };

  try {
    const tokens = splitOffSearchTokens(trimmed);
    const luceneQuery = buildOffSearchQuery(trimmed, region);
    const primaryHits = luceneQuery ? await fetchOffHits(luceneQuery, Math.min(25, Math.max(limit, 20))) : [];
    if (primaryHits === null) {
      return null;
    }

    const collected: OffProduct[] = [...primaryHits];
    if (collected.length < 5) {
      for (const tok of getOffFallbackBroadTokens(tokens)) {
        const broadQuery = buildOffBroadTokenQuery(tok, region);
        if (!broadQuery) continue;
        try {
          const broadHits = await fetchOffHits(broadQuery, 60);
          if (broadHits) {
            for (const hit of broadHits) {
              if (matchesOffProductQuery(hit, trimmed)) {
                collected.push(hit);
              }
            }
          }
        } catch {
          // Keep primary hits if fallback broadening times out or fails.
        }
        if (collected.length >= 6) break;
      }
    }

    const ranked = region === "us" ? dedupeOffHitsByCode(collected) : rankOffHitsPolishFirst(collected);
    setCached(searchCache, `${region}:${trimmed.toLowerCase()}`, ranked, SEARCH_CACHE_TTL_MS, MAX_CACHE_ENTRIES, now);
    return ranked;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupPolishBarcode(
  barcode: string,
  options?: {
    fetchImpl?: typeof fetch;
    now?: number;
    timeoutMs?: number;
    skipSqlite?: boolean;
    curatedClient?: Client;
    skipCurated?: boolean;
    includePl?: boolean;
    includeUs?: boolean;
    includeFatSecret?: boolean;
    fatSecretEnv?: FatSecretEnv;
  },
): Promise<BarcodeLookupResponse> {
  const cleanCode = barcode.replace(/\D/g, "");
  if (cleanCode.length < 4) {
    return { barcode: cleanCode || barcode, item: null, remoteStatus: "skipped" };
  }

  const includePl = options?.includePl ?? true;
  const includeUs = options?.includeUs ?? false;
  const includeFatSecret = options?.includeFatSecret ?? false;

  // Highest precedence: Diana curated SQL overlay (cached in-process with short timeout).
  const curatedClient = resolveCuratedClient(options);
  if (curatedClient) {
    const activeOverlay = await loadActiveCuratedFoodsCached(curatedClient);
    const candidates = getBarcodeLookupCandidates(cleanCode);
    for (const candidate of candidates) {
      const match = activeOverlay.find(
        (item) => item.barcode !== undefined && getBarcodeLookupCandidates(item.barcode).includes(candidate),
      );
      if (match) {
        return { barcode: cleanCode, item: match, remoteStatus: "ok" };
      }
    }
  }

  if (!includePl && !includeUs && !includeFatSecret) {
    return { barcode: cleanCode, item: null, remoteStatus: "skipped" };
  }

  // Primary source: exact EAN index lookup in local SQLite.
  if (includePl && !options?.skipSqlite && !options?.fetchImpl) {
    const sqliteRes = lookupSqliteBarcode(cleanCode);
    if (sqliteRes.available && sqliteRes.item) {
      return { barcode: cleanCode, item: sqliteRes.item, remoteStatus: "ok" };
    }
  }

  const now = options?.now ?? Date.now();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const lookupRegion = (region: OffRegion): Promise<RemoteBarcodeResult> => {
    const cacheKey = `${region}:${cleanCode}`;
    const cached = getCached(barcodeCache, cacheKey, now);
    if (cached !== undefined) {
      return Promise.resolve({ product: cached, remoteStatus: "ok" });
    }
    const fetchRemote = () => fetchRemoteBarcode(cleanCode, region, { fetchImpl, timeoutMs, now });
    return options?.now === undefined
      ? coalesce(inflightBarcodes, cacheKey, fetchImpl, timeoutMs, fetchRemote)
      : fetchRemote();
  };

  let plDegraded = false;
  if (includePl) {
    const plRes = await lookupRegion("pl");
    if (plRes.product !== null) {
      const region = resolveOffProductRegion(plRes.product, includeUs);
      const item = mapOffProductToFoodItem(plRes.product, region);
      if (item !== null) {
        return { barcode: cleanCode, item, remoteStatus: "ok" };
      }
    }
    plDegraded = plRes.remoteStatus === "degraded";
  }

  let usDegraded = false;
  if (includeUs) {
    const usRes = await lookupRegion("us");
    if (usRes.product !== null) {
      const item = mapOffProductToFoodItem(usRes.product, "us");
      if (item !== null) {
        return { barcode: cleanCode, item, remoteStatus: "ok" };
      }
    }
    usDegraded = usRes.remoteStatus === "degraded";
  }

  let fsDegraded = false;
  let fsSkippedOnly = false;
  if (includeFatSecret) {
    if (isFatSecretConfigured(options?.fatSecretEnv)) {
      const fsRes = await lookupFatSecretBarcode(cleanCode, {
        fetchImpl,
        timeoutMs,
        now: options?.now,
        env: options?.fatSecretEnv,
      });
      if (fsRes.item !== null) {
        return { barcode: cleanCode, item: fsRes.item, remoteStatus: "ok" };
      }
      fsDegraded = fsRes.remoteStatus === "degraded";
      fsSkippedOnly = !includePl && !includeUs && fsRes.remoteStatus === "skipped";
    } else {
      fsSkippedOnly = !includePl && !includeUs;
    }
  }

  const remoteStatus: BarcodeLookupResponse["remoteStatus"] =
    plDegraded || usDegraded || fsDegraded ? "degraded" : fsSkippedOnly ? "skipped" : "ok";

  return {
    barcode: cleanCode,
    item: null,
    remoteStatus,
  };
}

async function fetchRemoteBarcode(
  cleanCode: string,
  region: OffRegion,
  { fetchImpl, timeoutMs, now }: RemoteRequest,
): Promise<RemoteBarcodeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const baseUrl = region === "us" ? OFF_US_BASE : OFF_PL_BASE;
  const candidates = region === "us" ? getBarcodeLookupCandidates(cleanCode) : [cleanCode];
  const cacheKey = `${region}:${cleanCode}`;

  try {
    for (const candidate of candidates) {
      const res = await fetchImpl(
        `${baseUrl}/api/v2/product/${encodeURIComponent(candidate)}.json?fields=${OFF_BARCODE_FIELDS}`,
        {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          signal: controller.signal,
        },
      );
      if (res.status === 404) {
        continue;
      }
      if (!res.ok) {
        return { product: null, remoteStatus: "degraded" };
      }
      const payload = (await res.json()) as { status?: number; product?: OffProduct };
      if (payload.status === 1 && payload.product) {
        setCached(barcodeCache, cacheKey, payload.product, BARCODE_CACHE_TTL_MS, MAX_CACHE_ENTRIES, now);
        return { product: payload.product, remoteStatus: "ok" };
      }
    }

    setCached(barcodeCache, cacheKey, null, BARCODE_CACHE_TTL_MS, MAX_CACHE_ENTRIES, now);
    return { product: null, remoteStatus: "ok" };
  } catch {
    return { product: null, remoteStatus: "degraded" };
  } finally {
    clearTimeout(timer);
  }
}
