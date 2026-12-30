import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { CuratedFoodCatalogResponseSchema, FoodItemSchema, type FoodItem } from "@diana/contracts";
import { resolveApiBaseUrl, shouldSkipLocalBff } from "./apiBaseUrl";
import { findCustomFoodByBarcode } from "./customBarcodeMatch";
import { dianaApiFetch } from "./dianaApiFetch";

export const CURATED_FOODS_STORAGE_KEY = "diana.curatedFoodsOverlay.v1";
export const CURATED_FOODS_REFRESH_TTL_MS = 15 * 60 * 1000;
const CURATED_FOODS_TIMEOUT_MS = 5000;

export type CuratedFoodsSnapshot = {
  items: readonly FoodItem[];
  updatedAt: string | null;
  count: number;
};

export type RefreshCuratedFoodsOptions = {
  force?: boolean;
  onlineEnabled?: boolean;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: number;
};

export type RefreshCuratedFoodsResult = {
  items: FoodItem[];
  updatedAt: string | null;
  status: "ok" | "not-modified" | "skipped" | "error";
};

const StoredCuratedFoodsSchema = z.object({
  items: z.array(FoodItemSchema),
  etag: z.string().nullable(),
  updatedAt: z.string().nullable(),
  fetchedAt: z.number().finite().nonnegative(),
});

type CuratedFoodsCacheState = {
  items: FoodItem[];
  etag: string | null;
  updatedAt: string | null;
  fetchedAt: number;
};

let cacheState: CuratedFoodsCacheState = {
  items: [],
  etag: null,
  updatedAt: null,
  fetchedAt: 0,
};

let snapshot: CuratedFoodsSnapshot = {
  items: cacheState.items,
  updatedAt: null,
  count: 0,
};

let hydrated = false;
let hydratePromise: Promise<FoodItem[]> | null = null;
let inFlightRefresh: Promise<RefreshCuratedFoodsResult> | null = null;
let inFlightIsForced = false;
const listeners = new Set<() => void>();

function currentResult(status: RefreshCuratedFoodsResult["status"]): RefreshCuratedFoodsResult {
  return {
    items: [...cacheState.items],
    updatedAt: cacheState.updatedAt,
    status,
  };
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateSnapshot(): void {
  snapshot = {
    items: cacheState.items,
    updatedAt: cacheState.updatedAt,
    count: cacheState.items.length,
  };
  notifyListeners();
}

function subscribeCuratedFoods(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function persistCacheState(state: CuratedFoodsCacheState): Promise<void> {
  try {
    await AsyncStorage.setItem(CURATED_FOODS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal: keep in-memory cache working even if AsyncStorage fails.
  }
}

export async function hydrateCuratedFoodsCache(): Promise<FoodItem[]> {
  if (hydrated) return [...cacheState.items];
  if (hydratePromise) return hydratePromise;

  const task = (async (): Promise<FoodItem[]> => {
    try {
      const raw = await AsyncStorage.getItem(CURATED_FOODS_STORAGE_KEY);
      if (raw) {
        const json: unknown = JSON.parse(raw);
        const parsed = StoredCuratedFoodsSchema.safeParse(json);
        if (parsed.success && cacheState.fetchedAt === 0 && !hydrated) {
          cacheState = {
            items: parsed.data.items,
            etag: parsed.data.etag,
            updatedAt: parsed.data.updatedAt,
            fetchedAt: parsed.data.fetchedAt,
          };
          updateSnapshot();
        }
      }
    } catch {
      // Ignore corrupt or unreadable cache safely.
    } finally {
      hydrated = true;
    }
    return [...cacheState.items];
  })();

  hydratePromise = task;
  void task.finally(() => {
    if (hydratePromise === task) {
      hydratePromise = null;
    }
  });
  return task;
}

export async function refreshCuratedFoodsCache(
  options?: RefreshCuratedFoodsOptions,
): Promise<RefreshCuratedFoodsResult> {
  const onlineEnabled = options?.onlineEnabled ?? true;
  if (!onlineEnabled) {
    return currentResult("skipped");
  }

  const baseUrl = (options?.apiBaseUrl ?? resolveApiBaseUrl()).replace(/\/+$/, "");
  if (!baseUrl || shouldSkipLocalBff(baseUrl)) {
    return currentResult("skipped");
  }

  const now = options?.now ?? Date.now();
  const force = Boolean(options?.force);
  if (!force && cacheState.fetchedAt > 0 && now - cacheState.fetchedAt < CURATED_FOODS_REFRESH_TTL_MS) {
    return currentResult("skipped");
  }

  if (inFlightRefresh && (!force || inFlightIsForced)) {
    return inFlightRefresh;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const task = (async (): Promise<RefreshCuratedFoodsResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CURATED_FOODS_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (cacheState.etag) {
        headers["If-None-Match"] = cacheState.etag;
      }
      const res = await dianaApiFetch(`${baseUrl}/api/foods/curated`, {
        headers,
        signal: controller.signal,
        ...(force ? { cache: "no-store" as const } : {}),
        fetchImpl,
      });

      if (res.status === 304) {
        const responseEtag = res.headers?.get("etag") ?? cacheState.etag;
        cacheState = {
          ...cacheState,
          etag: responseEtag,
          fetchedAt: now,
        };
        hydrated = true;
        await persistCacheState(cacheState);
        return currentResult("not-modified");
      }

      if (!res.ok) {
        return currentResult("error");
      }

      const raw: unknown = await res.json();
      const parsed = CuratedFoodCatalogResponseSchema.safeParse(raw);
      if (!parsed.success) {
        return currentResult("error");
      }

      const responseEtag = res.headers?.get("etag") ?? null;
      cacheState = {
        items: parsed.data.items,
        etag: responseEtag,
        updatedAt: parsed.data.updatedAt,
        fetchedAt: now,
      };
      hydrated = true;
      updateSnapshot();
      await persistCacheState(cacheState);
      return currentResult("ok");
    } catch {
      return currentResult("error");
    } finally {
      clearTimeout(timer);
    }
  })();

  inFlightRefresh = task;
  inFlightIsForced = force;
  void task.finally(() => {
    if (inFlightRefresh === task) {
      inFlightRefresh = null;
      inFlightIsForced = false;
    }
  });
  return task;
}

export function getCuratedFoodsSnapshot(): CuratedFoodsSnapshot {
  return snapshot;
}

export function useCuratedFoodsOverlay(): CuratedFoodsSnapshot {
  return useSyncExternalStore(subscribeCuratedFoods, getCuratedFoodsSnapshot, getCuratedFoodsSnapshot);
}

export function findCuratedFoodByBarcode(barcode: string, items?: readonly FoodItem[]): FoodItem | null {
  return findCustomFoodByBarcode(barcode, items ?? cacheState.items);
}

export function setCuratedFoodsForTests(
  items: FoodItem[],
  meta?: { etag?: string | null; updatedAt?: string | null; fetchedAt?: number },
): void {
  cacheState = {
    items: [...items],
    etag: meta?.etag ?? null,
    updatedAt: meta?.updatedAt ?? null,
    fetchedAt: meta?.fetchedAt ?? 0,
  };
  hydrated = true;
  updateSnapshot();
}

export function clearCuratedFoodsCacheForTests(): void {
  cacheState = {
    items: [],
    etag: null,
    updatedAt: null,
    fetchedAt: 0,
  };
  hydrated = false;
  hydratePromise = null;
  inFlightRefresh = null;
  inFlightIsForced = false;
  updateSnapshot();
}
