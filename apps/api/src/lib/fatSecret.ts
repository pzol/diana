import {
  mapFatSecretFoodToFoodItem,
  type FatSecretFoodDetail,
  type FatSecretFoodSummary,
  type FoodItem,
} from "@diana/contracts";
import { coalesce, getCached, setCached, type CacheEntry, type FetchLike, type InflightEntry } from "./ttlCache";

const FATSECRET_TOKEN_URL = "https://oauth.fatsecret.com/connect/token";
const FATSECRET_SEARCH_V1_URL = "https://platform.fatsecret.com/rest/server.api";
const FATSECRET_SEARCH_V3_URL = "https://platform.fatsecret.com/rest/foods/search/v3";
const FATSECRET_FOOD_V4_URL = "https://platform.fatsecret.com/rest/food/v4";
const FATSECRET_BARCODE_V3_URL = "https://platform.fatsecret.com/rest/food/barcode/find-by-id/v3";

const DEFAULT_TIMEOUT_MS = 4000;
const MIN_REQUEST_TIMEOUT_MS = 50;
const TOKEN_SAFETY_MARGIN_SEC = 60;
const TOKEN_MIN_TTL_SEC = 10;
const TOKEN_FALLBACK_TTL_SEC = 3600;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 250;
const FOOD_DETAIL_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_FOOD_DETAIL_CACHE_ENTRIES = 500;
const BARCODE_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_BARCODE_CACHE_ENTRIES = 250;
const MAX_BASIC_HYDRATE_COUNT = 8;
const DEFAULT_DAILY_CALL_BUDGET = 4500;
const FATSECRET_ERROR_INVALID_TOKEN = 13;
const FATSECRET_ERROR_BARCODE_NOT_FOUND = 211;

export type FatSecretEnv = Record<string, string | undefined>;

export type FatSecretSearchResult = {
  items: FoodItem[];
  remoteStatus: "ok" | "degraded" | "skipped";
};

export type FatSecretBarcodeResult = {
  item: FoodItem | null;
  remoteStatus: "ok" | "degraded" | "skipped";
};

type FatSecretConfig = {
  clientId: string;
  clientSecret: string;
  scope: string;
  scopes: ReadonlySet<string>;
  region?: string;
  language?: string;
};

type RequestContext = {
  fetchImpl: FetchLike;
  timeoutMs: number;
  now: number;
  deadline: number;
  env?: FatSecretEnv;
};

type FatSecretJsonResult = { ok: true; data: Record<string, unknown> } | { ok: false; errorCode?: number };

type SearchAttemptResult = {
  items: FoodItem[];
  degraded: boolean;
};

const tokenCache = new Map<string, CacheEntry<string>>();
const inflightTokens = new Map<string, InflightEntry<string | null>>();

const searchCache = new Map<string, CacheEntry<FoodItem[]>>();
const inflightSearches = new Map<string, InflightEntry<SearchAttemptResult | null>>();

const foodDetailCache = new Map<string, CacheEntry<FatSecretFoodDetail>>();
const inflightFoodDetails = new Map<string, InflightEntry<FatSecretFoodDetail | null>>();

const barcodeCache = new Map<string, CacheEntry<FoodItem | null>>();
const inflightBarcodes = new Map<string, InflightEntry<FatSecretBarcodeResult>>();

let dailyCallDate = "";
let dailyCallCount = 0;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function resolveDailyCallBudget(env?: FatSecretEnv): number {
  const source = env ?? process.env;
  const raw = source.FATSECRET_DAILY_CALL_BUDGET;
  if (raw === undefined || raw.trim() === "") return DEFAULT_DAILY_CALL_BUDGET;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_DAILY_CALL_BUDGET;
  return Math.floor(parsed);
}

function tryConsumeDailyCallBudget(ctx: RequestContext): boolean {
  const today = utcDateKey(ctx.now);
  if (dailyCallDate !== today) {
    dailyCallDate = today;
    dailyCallCount = 0;
  }
  const budget = resolveDailyCallBudget(ctx.env);
  if (dailyCallCount >= budget) {
    return false;
  }
  dailyCallCount += 1;
  return true;
}

function remainingTimeoutMs(ctx: RequestContext): number | null {
  const remaining = ctx.deadline - Date.now();
  if (remaining <= 0) return null;
  return Math.max(MIN_REQUEST_TIMEOUT_MS, remaining);
}

function extractFoodId(raw: unknown): string {
  const value = isPlainRecord(raw) && "value" in raw ? raw.value : raw;
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function resolveFatSecretConfig(env?: FatSecretEnv): FatSecretConfig | null {
  const source = env ?? process.env;
  const clientId = (source.FATSECRET_CLIENT_ID ?? "").trim();
  const clientSecret = (source.FATSECRET_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return null;

  const rawScopes = (source.FATSECRET_SCOPE ?? "")
    .trim()
    .split(/\s+/)
    .map((s) => s.toLowerCase())
    .filter(Boolean);
  const uniqueScopes = rawScopes.length > 0 ? Array.from(new Set(rawScopes)) : ["basic"];
  const region = (source.FATSECRET_REGION ?? "").trim() || undefined;
  const language = (source.FATSECRET_LANGUAGE ?? "").trim() || undefined;

  return {
    clientId,
    clientSecret,
    scope: uniqueScopes.join(" "),
    scopes: new Set(uniqueScopes),
    ...(region ? { region } : {}),
    ...(language ? { language } : {}),
  };
}

export function isFatSecretConfigured(env?: FatSecretEnv): boolean {
  return resolveFatSecretConfig(env) !== null;
}

export function clearFatSecretCaches(): void {
  tokenCache.clear();
  inflightTokens.clear();
  searchCache.clear();
  inflightSearches.clear();
  foodDetailCache.clear();
  inflightFoodDetails.clear();
  barcodeCache.clear();
  inflightBarcodes.clear();
  dailyCallDate = "";
  dailyCallCount = 0;
}

function tokenCacheKey(config: FatSecretConfig): string {
  return `${config.clientId}\0${config.scope}`;
}

function localizationKey(config: FatSecretConfig): string {
  if (!config.scopes.has("localization")) return "";
  return `${config.region ?? ""}:${config.language ?? ""}`;
}

function appendLocalizationParams(params: URLSearchParams, config: FatSecretConfig): void {
  if (!config.scopes.has("localization")) return;
  if (config.region) params.set("region", config.region);
  if (config.language) params.set("language", config.language);
}

async function fetchAccessToken(config: FatSecretConfig, ctx: RequestContext): Promise<string | null> {
  const timeoutMs = remainingTimeoutMs(ctx);
  if (timeoutMs === null) return null;
  if (!tryConsumeDailyCallBudget(ctx)) return null;

  const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: config.scope,
  }).toString();

  try {
    const res = await ctx.fetchImpl(FATSECRET_TOKEN_URL, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;

    const payload: unknown = await res.json();
    if (!isPlainRecord(payload)) return null;
    if (payload.error !== undefined && payload.error !== null) return null;
    if (typeof payload.access_token !== "string" || payload.access_token.trim().length === 0) {
      return null;
    }

    const token = payload.access_token.trim();
    const parsedExpiresIn = Number(payload.expires_in);
    const expiresInSec =
      Number.isFinite(parsedExpiresIn) && parsedExpiresIn > 0 ? parsedExpiresIn : TOKEN_FALLBACK_TTL_SEC;
    const ttlMs = Math.max(expiresInSec - TOKEN_SAFETY_MARGIN_SEC, TOKEN_MIN_TTL_SEC) * 1000;

    setCached(tokenCache, tokenCacheKey(config), token, ttlMs, 50, ctx.now);
    return token;
  } catch {
    return null;
  }
}

async function getAccessToken(
  config: FatSecretConfig,
  ctx: RequestContext,
  options?: { forceRefresh?: boolean },
): Promise<string | null> {
  const key = tokenCacheKey(config);
  if (!options?.forceRefresh) {
    const cached = getCached(tokenCache, key, ctx.now);
    if (cached !== undefined) return cached;
  }

  return coalesce(inflightTokens, key, ctx.fetchImpl, ctx.timeoutMs, () => fetchAccessToken(config, ctx));
}

function getFatSecretErrorCode(payload: Record<string, unknown>): number | null {
  if (!("error" in payload)) {
    return null;
  }
  const errorField = payload.error;
  if (errorField === undefined || errorField === null) return null;
  if (isPlainRecord(errorField) && "code" in errorField) {
    const code = Number(errorField.code);
    return Number.isFinite(code) ? code : -1;
  }
  return -1;
}

async function fatSecretGetJson(
  url: string,
  config: FatSecretConfig,
  ctx: RequestContext,
): Promise<FatSecretJsonResult> {
  const key = tokenCacheKey(config);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (remainingTimeoutMs(ctx) === null) return { ok: false };

    const token = await getAccessToken(config, ctx, { forceRefresh: attempt > 0 });
    if (!token) return { ok: false };

    const timeoutMs = remainingTimeoutMs(ctx);
    if (timeoutMs === null) return { ok: false };
    if (!tryConsumeDailyCallBudget(ctx)) return { ok: false };

    try {
      const res = await ctx.fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 401) {
        if (tokenCache.get(key)?.value === token) {
          tokenCache.delete(key);
        }
        if (attempt === 0) continue;
        return { ok: false };
      }

      if (!res.ok) return { ok: false };

      const payload: unknown = await res.json();
      if (!isPlainRecord(payload)) return { ok: false };

      const errorCode = getFatSecretErrorCode(payload);
      if (errorCode !== null) {
        if (errorCode === FATSECRET_ERROR_INVALID_TOKEN && attempt === 0) {
          if (tokenCache.get(key)?.value === token) {
            tokenCache.delete(key);
          }
          continue;
        }
        return { ok: false, errorCode };
      }

      return { ok: true, data: payload };
    } catch {
      return { ok: false };
    }
  }

  return { ok: false };
}

function toArray<T>(value: unknown): T[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) {
    return value.filter((entry): entry is T => isPlainRecord(entry));
  }
  if (isPlainRecord(value)) return [value as T];
  return [];
}

async function getFatSecretFoodById(
  foodId: string,
  config: FatSecretConfig,
  ctx: RequestContext,
): Promise<FatSecretFoodDetail | null> {
  const cleanId = foodId.trim();
  if (!cleanId) return null;

  const loc = localizationKey(config);
  const cacheKey = `${loc}:${cleanId}`;
  const cached = getCached(foodDetailCache, cacheKey, ctx.now);
  if (cached !== undefined) return cached;

  return coalesce(inflightFoodDetails, cacheKey, ctx.fetchImpl, ctx.timeoutMs, async () => {
    const params = new URLSearchParams({
      food_id: cleanId,
      format: "json",
    });
    appendLocalizationParams(params, config);

    const res = await fatSecretGetJson(`${FATSECRET_FOOD_V4_URL}?${params.toString()}`, config, ctx);
    if (!res.ok || !isPlainRecord(res.data.food)) return null;

    const food = res.data.food as FatSecretFoodDetail;
    setCached(foodDetailCache, cacheKey, food, FOOD_DETAIL_CACHE_TTL_MS, MAX_FOOD_DETAIL_CACHE_ENTRIES, ctx.now);
    return food;
  });
}

async function searchPremierFoods(
  trimmed: string,
  maxResults: number,
  config: FatSecretConfig,
  ctx: RequestContext,
): Promise<SearchAttemptResult | null> {
  const params = new URLSearchParams({
    search_expression: trimmed,
    max_results: String(maxResults),
    format: "json",
  });
  appendLocalizationParams(params, config);

  const res = await fatSecretGetJson(`${FATSECRET_SEARCH_V3_URL}?${params.toString()}`, config, ctx);
  if (!res.ok) return null;

  const foodsSearch = isPlainRecord(res.data.foods_search) ? res.data.foods_search : null;
  const results = foodsSearch && isPlainRecord(foodsSearch.results) ? foodsSearch.results : null;
  const foods = toArray<FatSecretFoodDetail>(results?.food);
  const mapped: FoodItem[] = [];
  for (const food of foods) {
    const item = mapFatSecretFoodToFoodItem(food);
    if (item) mapped.push(item);
  }
  return { items: mapped, degraded: false };
}

async function searchBasicFoods(
  trimmed: string,
  maxResults: number,
  maxHydrate: number,
  config: FatSecretConfig,
  ctx: RequestContext,
): Promise<SearchAttemptResult | null> {
  const params = new URLSearchParams({
    method: "foods.search",
    search_expression: trimmed,
    max_results: String(maxResults),
    format: "json",
  });

  const res = await fatSecretGetJson(`${FATSECRET_SEARCH_V1_URL}?${params.toString()}`, config, ctx);
  if (!res.ok) return null;

  const foodsWrapper = isPlainRecord(res.data.foods) ? res.data.foods : null;
  const candidates = toArray<FatSecretFoodSummary>(foodsWrapper?.food);
  const selected = candidates.slice(0, Math.min(candidates.length, maxHydrate));

  const hydrated = await Promise.all(
    selected.map(async (summary): Promise<{ item: FoodItem | null; hydrationFailed: boolean }> => {
      const foodId = extractFoodId(summary.food_id);

      if (foodId) {
        const detail = await getFatSecretFoodById(foodId, config, ctx);
        if (detail) {
          const mappedDetail = mapFatSecretFoodToFoodItem(detail);
          if (mappedDetail) return { item: mappedDetail, hydrationFailed: false };
          return { item: mapFatSecretFoodToFoodItem(summary), hydrationFailed: false };
        }
        const fallback = mapFatSecretFoodToFoodItem(summary);
        return { item: fallback, hydrationFailed: fallback === null };
      }

      return { item: mapFatSecretFoodToFoodItem(summary), hydrationFailed: false };
    }),
  );

  const items: FoodItem[] = [];
  let hadHydrationFailure = false;
  for (const entry of hydrated) {
    if (entry.item !== null) items.push(entry.item);
    if (entry.hydrationFailed) hadHydrationFailure = true;
  }

  return { items, degraded: hadHydrationFailure };
}

export async function searchFatSecretFoods(
  query: string,
  options?: {
    limit?: number;
    maxHydrate?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: number;
    env?: FatSecretEnv;
  },
): Promise<FatSecretSearchResult> {
  try {
    const config = resolveFatSecretConfig(options?.env);
    if (!config) {
      return { items: [], remoteStatus: "skipped" };
    }

    const trimmed = query.trim();
    if (trimmed.length < 2) {
      return { items: [], remoteStatus: "skipped" };
    }

    const limit = Math.max(1, Math.min(50, options?.limit ?? 15));
    const maxHydrate = Math.max(1, Math.min(MAX_BASIC_HYDRATE_COUNT, options?.maxHydrate ?? MAX_BASIC_HYDRATE_COUNT));
    const now = options?.now ?? Date.now();
    const fetchImpl = options?.fetchImpl ?? fetch;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const ctx: RequestContext = {
      fetchImpl,
      timeoutMs,
      now,
      deadline: Date.now() + timeoutMs,
      env: options?.env,
    };

    const isPremier = config.scopes.has("premier");
    const effectiveMaxResults = isPremier ? Math.min(50, Math.max(limit, 20)) : Math.min(50, Math.max(limit, 10));
    const effectiveMaxHydrate = isPremier ? 0 : Math.min(limit, maxHydrate);
    const cacheKey = `${trimmed.toLowerCase()}|${config.scope}|${localizationKey(config)}|${effectiveMaxResults}|${effectiveMaxHydrate}`;

    const cached = getCached(searchCache, cacheKey, now);
    if (cached !== undefined) {
      return { items: cached.slice(0, limit), remoteStatus: "ok" };
    }

    const runSearch = async (): Promise<SearchAttemptResult | null> => {
      const result = isPremier
        ? await searchPremierFoods(trimmed, effectiveMaxResults, config, ctx)
        : await searchBasicFoods(trimmed, effectiveMaxResults, effectiveMaxHydrate, config, ctx);
      if (result !== null && !result.degraded) {
        setCached(searchCache, cacheKey, result.items, SEARCH_CACHE_TTL_MS, MAX_SEARCH_CACHE_ENTRIES, now);
      }
      return result;
    };

    const result =
      options?.now === undefined
        ? await coalesce(inflightSearches, cacheKey, fetchImpl, timeoutMs, runSearch)
        : await runSearch();

    if (result === null) {
      return { items: [], remoteStatus: "degraded" };
    }

    return {
      items: result.items.slice(0, limit),
      remoteStatus: result.degraded ? "degraded" : "ok",
    };
  } catch {
    return { items: [], remoteStatus: "degraded" };
  }
}

export async function lookupFatSecretBarcode(
  barcode: string,
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    now?: number;
    env?: FatSecretEnv;
  },
): Promise<FatSecretBarcodeResult> {
  try {
    const config = resolveFatSecretConfig(options?.env);
    if (!config || !config.scopes.has("barcode")) {
      return { item: null, remoteStatus: "skipped" };
    }

    const digits = barcode.replace(/\D/g, "");
    if (digits.length < 4) {
      return { item: null, remoteStatus: "skipped" };
    }

    const gtin13 = digits.padStart(13, "0");
    const now = options?.now ?? Date.now();
    const fetchImpl = options?.fetchImpl ?? fetch;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const ctx: RequestContext = {
      fetchImpl,
      timeoutMs,
      now,
      deadline: Date.now() + timeoutMs,
      env: options?.env,
    };
    const cacheKey = `${localizationKey(config)}:${gtin13}`;

    const cached = getCached(barcodeCache, cacheKey, now);
    if (cached !== undefined) {
      return { item: cached, remoteStatus: "ok" };
    }

    const runLookup = async (): Promise<FatSecretBarcodeResult> => {
      const params = new URLSearchParams({
        barcode: gtin13,
        format: "json",
      });
      appendLocalizationParams(params, config);

      const barcodeRes = await fatSecretGetJson(`${FATSECRET_BARCODE_V3_URL}?${params.toString()}`, config, ctx);

      if (!barcodeRes.ok) {
        if (barcodeRes.errorCode === FATSECRET_ERROR_BARCODE_NOT_FOUND) {
          setCached(barcodeCache, cacheKey, null, BARCODE_CACHE_TTL_MS, MAX_BARCODE_CACHE_ENTRIES, now);
          return { item: null, remoteStatus: "ok" };
        }
        return { item: null, remoteStatus: "degraded" };
      }

      if (isPlainRecord(barcodeRes.data.food)) {
        const item = mapFatSecretFoodToFoodItem(barcodeRes.data.food as FatSecretFoodDetail, { barcode: digits });
        setCached(barcodeCache, cacheKey, item, BARCODE_CACHE_TTL_MS, MAX_BARCODE_CACHE_ENTRIES, now);
        return { item, remoteStatus: "ok" };
      }

      const foodId = extractFoodId(barcodeRes.data.food_id);
      if (!foodId || foodId === "0") {
        setCached(barcodeCache, cacheKey, null, BARCODE_CACHE_TTL_MS, MAX_BARCODE_CACHE_ENTRIES, now);
        return { item: null, remoteStatus: "ok" };
      }

      const detail = await getFatSecretFoodById(foodId, config, ctx);
      if (!detail) {
        return { item: null, remoteStatus: "degraded" };
      }

      const item = mapFatSecretFoodToFoodItem(detail, { barcode: digits });
      setCached(barcodeCache, cacheKey, item, BARCODE_CACHE_TTL_MS, MAX_BARCODE_CACHE_ENTRIES, now);
      return { item, remoteStatus: "ok" };
    };

    return options?.now === undefined
      ? await coalesce(inflightBarcodes, cacheKey, fetchImpl, timeoutMs, runLookup)
      : await runLookup();
  } catch {
    return { item: null, remoteStatus: "degraded" };
  }
}
