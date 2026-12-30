import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { z } from "zod";
import { BUNDLED_FOOD_GRAPH_SNAPSHOT, FoodGraphSnapshotSchema, type FoodGraphSnapshot } from "@diana/contracts";
import { resolveApiBaseUrl, shouldSkipLocalBff } from "./apiBaseUrl";
import { dianaApiFetch } from "./dianaApiFetch";

export const FOOD_GRAPH_STORAGE_KEY = "diana.foodGraphOverlay.v1";
export const FOOD_GRAPH_REFRESH_TTL_MS = 30 * 60 * 1000;
const FOOD_GRAPH_TIMEOUT_MS = 5000;

export type RefreshFoodGraphOptions = {
  force?: boolean;
  onlineEnabled?: boolean;
  apiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: number;
};

export type RefreshFoodGraphResult = {
  snapshot: FoodGraphSnapshot;
  status: "ok" | "not-modified" | "skipped" | "error";
};

const StoredFoodGraphSchema = z.object({
  snapshot: FoodGraphSnapshotSchema,
  etag: z.string().nullable(),
  fetchedAt: z.number().finite().nonnegative(),
});

type FoodGraphCacheState = {
  snapshot: FoodGraphSnapshot;
  etag: string | null;
  fetchedAt: number;
};

let cacheState: FoodGraphCacheState = {
  snapshot: BUNDLED_FOOD_GRAPH_SNAPSHOT,
  etag: null,
  fetchedAt: 0,
};

let currentSnapshot: FoodGraphSnapshot = cacheState.snapshot;

let hydrated = false;
let hydratePromise: Promise<FoodGraphSnapshot> | null = null;
let inFlightRefresh: Promise<RefreshFoodGraphResult> | null = null;
let inFlightIsForced = false;
const listeners = new Set<() => void>();

function currentResult(status: RefreshFoodGraphResult["status"]): RefreshFoodGraphResult {
  return {
    snapshot: cacheState.snapshot,
    status,
  };
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateSnapshot(): void {
  currentSnapshot = cacheState.snapshot;
  notifyListeners();
}

function subscribeFoodGraph(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function persistCacheState(state: FoodGraphCacheState): Promise<void> {
  try {
    await AsyncStorage.setItem(FOOD_GRAPH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal: keep in-memory cache working even if AsyncStorage fails.
  }
}

export async function hydrateFoodGraphCache(): Promise<FoodGraphSnapshot> {
  if (hydrated) return cacheState.snapshot;
  if (hydratePromise) return hydratePromise;

  const task = (async (): Promise<FoodGraphSnapshot> => {
    try {
      const raw = await AsyncStorage.getItem(FOOD_GRAPH_STORAGE_KEY);
      if (raw) {
        const json: unknown = JSON.parse(raw);
        const parsed = StoredFoodGraphSchema.safeParse(json);
        if (
          parsed.success &&
          parsed.data.snapshot.version >= BUNDLED_FOOD_GRAPH_SNAPSHOT.version &&
          cacheState.fetchedAt === 0 &&
          !hydrated
        ) {
          cacheState = {
            snapshot: parsed.data.snapshot,
            etag: parsed.data.etag,
            fetchedAt: parsed.data.fetchedAt,
          };
          updateSnapshot();
        }
      }
    } catch {
      // Ignore corrupt or unreadable cache safely; keep bundled snapshot.
    } finally {
      hydrated = true;
    }
    return cacheState.snapshot;
  })();

  hydratePromise = task;
  void task.finally(() => {
    if (hydratePromise === task) {
      hydratePromise = null;
    }
  });
  return task;
}

export async function refreshFoodGraph(options?: RefreshFoodGraphOptions): Promise<RefreshFoodGraphResult> {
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
  if (!force && cacheState.fetchedAt > 0 && now - cacheState.fetchedAt < FOOD_GRAPH_REFRESH_TTL_MS) {
    return currentResult("skipped");
  }

  if (inFlightRefresh && (!force || inFlightIsForced)) {
    return inFlightRefresh;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const task = (async (): Promise<RefreshFoodGraphResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FOOD_GRAPH_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (cacheState.etag) {
        headers["If-None-Match"] = cacheState.etag;
      }
      const res = await dianaApiFetch(`${baseUrl}/api/foods/graph`, {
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
      const parsed = FoodGraphSnapshotSchema.safeParse(raw);
      if (!parsed.success) {
        return currentResult("error");
      }
      if (parsed.data.version < BUNDLED_FOOD_GRAPH_SNAPSHOT.version) {
        return currentResult("skipped");
      }

      const responseEtag = res.headers?.get("etag") ?? null;
      cacheState = {
        snapshot: parsed.data,
        etag: responseEtag,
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

export function getFoodGraphSnapshot(): FoodGraphSnapshot {
  return currentSnapshot;
}

export function useFoodGraphSnapshot(): FoodGraphSnapshot {
  return useSyncExternalStore(subscribeFoodGraph, getFoodGraphSnapshot, getFoodGraphSnapshot);
}

export function resetFoodGraphCacheForTests(): void {
  cacheState = {
    snapshot: BUNDLED_FOOD_GRAPH_SNAPSHOT,
    etag: null,
    fetchedAt: 0,
  };
  hydrated = false;
  hydratePromise = null;
  inFlightRefresh = null;
  inFlightIsForced = false;
  updateSnapshot();
}
