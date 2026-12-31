import {
  PlaceCandidateSchema,
  type NearbyPlacesRequest,
  type NearbyPlacesResponse,
  type PlaceCandidate,
  type SearchPlacesRequest,
  type SearchPlacesResponse,
} from "@diana/contracts";
import { coalesce, getCached, setCached, type CacheEntry, type FetchLike, type InflightEntry } from "./ttlCache";

const GOOGLE_PLACES_NEARBY_URL = "https://places.googleapis.com/v1/places:searchNearby";
const GOOGLE_PLACES_SEARCH_TEXT_URL = "https://places.googleapis.com/v1/places:searchText";

export const GOOGLE_PLACES_FIELD_MASK =
  "places.id,places.displayName,places.shortFormattedAddress,places.primaryType,places.location";

const NEARBY_INCLUDED_TYPES = [
  "restaurant",
  "cafe",
  "bakery",
  "bar",
  "fast_food_restaurant",
  "coffee_shop",
  "meal_takeaway",
  "supermarket",
  "grocery_store",
  "food_store",
] as const;

const NEARBY_RADIUS_METERS = 120;
const SEARCH_BIAS_RADIUS_METERS = 5000;
const MAX_RESULT_COUNT = 6;
const DEFAULT_TIMEOUT_MS = 4000;

const NEARBY_CACHE_TTL_MS = 15 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const EARTH_RADIUS_METERS = 6_371_000;

type UpstreamResult = { ok: true; candidates: PlaceCandidate[] } | { ok: false };

const nearbyCache = new Map<string, CacheEntry<PlaceCandidate[]>>();
const searchCache = new Map<string, CacheEntry<PlaceCandidate[]>>();
const inflightNearby = new Map<string, InflightEntry<UpstreamResult>>();
const inflightSearch = new Map<string, InflightEntry<UpstreamResult>>();

export type GooglePlacesLookupOptions = {
  apiKey?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  nowMs?: () => number;
};

export function resetGooglePlacesCacheForTests(): void {
  nearbyCache.clear();
  searchCache.clear();
  inflightNearby.clear();
  inflightSearch.clear();
}

function resolveApiKey(opts?: GooglePlacesLookupOptions): string {
  if (opts?.apiKey !== undefined) {
    return opts.apiKey.trim();
  }
  return process.env.GOOGLE_PLACES_API_KEY?.trim() ?? "";
}

function normalizeLanguageCode(languageCode?: string): string {
  return languageCode?.trim().toLowerCase() ?? "";
}

function buildNearbyCacheKey(req: NearbyPlacesRequest): string {
  const cellLat = Math.round(req.lat * 2000) / 2000;
  const cellLng = Math.round(req.lng * 2000) / 2000;
  return `${cellLat.toFixed(4)},${cellLng.toFixed(4)}|${normalizeLanguageCode(req.languageCode)}`;
}

function buildSearchCacheKey(req: SearchPlacesRequest): string {
  const normalizedQuery = req.query.trim().toLowerCase().replace(/\s+/g, " ");
  let cellKey = "";
  if (req.lat !== undefined && req.lng !== undefined) {
    const cellLat = Math.round(req.lat * 400) / 400;
    const cellLng = Math.round(req.lng * 400) / 400;
    cellKey = `${cellLat.toFixed(4)},${cellLng.toFixed(4)}`;
  }
  return `${normalizedQuery}|${cellKey}|${normalizeLanguageCode(req.languageCode)}`;
}

function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);
  const a = sinHalfLat * sinHalfLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinHalfLng * sinHalfLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return Math.min(100_000, Math.max(0, Math.round(EARTH_RADIUS_METERS * c)));
}

function normalizePrimaryType(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return undefined;
  return trimmed.slice(0, 80);
}

type GooglePlaceRaw = {
  id?: unknown;
  displayName?: { text?: unknown } | null;
  shortFormattedAddress?: unknown;
  primaryType?: unknown;
  location?: { latitude?: unknown; longitude?: unknown } | null;
};

function mapGooglePlacesResponse(rawBody: unknown, origin?: { lat: number; lng: number }): PlaceCandidate[] {
  if (typeof rawBody !== "object" || rawBody === null) return [];
  const places = (rawBody as { places?: unknown }).places;
  if (!Array.isArray(places)) return [];

  const seen = new Set<string>();
  const candidates: PlaceCandidate[] = [];

  for (const item of places) {
    if (typeof item !== "object" || item === null) continue;
    const raw = item as GooglePlaceRaw;

    const placeId = typeof raw.id === "string" ? raw.id.trim().slice(0, 256) : "";
    const name =
      raw.displayName && typeof raw.displayName.text === "string" ? raw.displayName.text.trim().slice(0, 160) : "";
    if (!placeId || !name || seen.has(placeId)) continue;

    const address =
      typeof raw.shortFormattedAddress === "string" && raw.shortFormattedAddress.trim().length > 0
        ? raw.shortFormattedAddress.trim().slice(0, 240)
        : undefined;
    const category = normalizePrimaryType(raw.primaryType);

    const rawLat = raw.location?.latitude;
    const rawLng = raw.location?.longitude;
    const hasValidCoords =
      typeof rawLat === "number" &&
      Number.isFinite(rawLat) &&
      rawLat >= -90 &&
      rawLat <= 90 &&
      typeof rawLng === "number" &&
      Number.isFinite(rawLng) &&
      rawLng >= -180 &&
      rawLng <= 180;

    const lat = hasValidCoords ? rawLat : undefined;
    const lng = hasValidCoords ? rawLng : undefined;
    const distanceMeters =
      origin !== undefined && lat !== undefined && lng !== undefined
        ? haversineDistanceMeters(origin.lat, origin.lng, lat, lng)
        : undefined;

    const parsed = PlaceCandidateSchema.safeParse({
      placeId,
      name,
      ...(address !== undefined ? { address } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(lat !== undefined ? { lat } : {}),
      ...(lng !== undefined ? { lng } : {}),
      ...(distanceMeters !== undefined ? { distanceMeters } : {}),
    });

    if (parsed.success) {
      seen.add(placeId);
      candidates.push(parsed.data);
      if (candidates.length >= MAX_RESULT_COUNT) break;
    }
  }

  return candidates;
}

function attachDistancesFromOrigin(
  candidates: readonly PlaceCandidate[],
  origin?: { lat: number; lng: number },
): PlaceCandidate[] {
  if (!origin) return [...candidates];
  return candidates.map((candidate) => {
    if (candidate.lat === undefined || candidate.lng === undefined) {
      return candidate;
    }
    return {
      ...candidate,
      distanceMeters: haversineDistanceMeters(origin.lat, origin.lng, candidate.lat, candidate.lng),
    };
  });
}

async function postGooglePlaces(
  url: string,
  body: Record<string, unknown>,
  apiKey: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
  origin?: { lat: number; lng: number },
): Promise<UpstreamResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": GOOGLE_PLACES_FIELD_MASK,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false };
    }
    const json: unknown = await response.json();
    return { ok: true, candidates: mapGooglePlacesResponse(json, origin) };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupNearbyPlaces(
  req: NearbyPlacesRequest,
  opts?: GooglePlacesLookupOptions,
): Promise<NearbyPlacesResponse> {
  const apiKey = resolveApiKey(opts);
  if (!apiKey) {
    return { ok: true, status: "unavailable", bestMatch: null, candidates: [] };
  }

  const now = (opts?.nowMs ?? Date.now)();
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheKey = buildNearbyCacheKey(req);
  const origin = { lat: req.lat, lng: req.lng };

  const cached = getCached(nearbyCache, cacheKey, now);
  if (cached !== undefined) {
    const candidates = attachDistancesFromOrigin(cached, origin);
    return {
      ok: true,
      status: "ok",
      bestMatch: candidates[0] ?? null,
      candidates,
    };
  }

  const result = await coalesce(inflightNearby, cacheKey, fetchImpl, timeoutMs, () => {
    const payload: Record<string, unknown> = {
      includedTypes: [...NEARBY_INCLUDED_TYPES],
      maxResultCount: MAX_RESULT_COUNT,
      rankPreference: "DISTANCE",
      locationRestriction: {
        circle: {
          center: { latitude: req.lat, longitude: req.lng },
          radius: NEARBY_RADIUS_METERS,
        },
      },
      ...(req.languageCode ? { languageCode: req.languageCode } : {}),
    };
    return postGooglePlaces(GOOGLE_PLACES_NEARBY_URL, payload, apiKey, fetchImpl, timeoutMs, origin);
  });

  if (!result.ok) {
    return { ok: true, status: "degraded", bestMatch: null, candidates: [] };
  }

  setCached(nearbyCache, cacheKey, result.candidates, NEARBY_CACHE_TTL_MS, MAX_CACHE_ENTRIES, now);
  const candidates = attachDistancesFromOrigin(result.candidates, origin);
  return {
    ok: true,
    status: "ok",
    bestMatch: candidates[0] ?? null,
    candidates,
  };
}

export async function searchPlacesByText(
  req: SearchPlacesRequest,
  opts?: GooglePlacesLookupOptions,
): Promise<SearchPlacesResponse> {
  const apiKey = resolveApiKey(opts);
  if (!apiKey) {
    return { ok: true, status: "unavailable", candidates: [] };
  }

  const now = (opts?.nowMs ?? Date.now)();
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheKey = buildSearchCacheKey(req);
  const origin = req.lat !== undefined && req.lng !== undefined ? { lat: req.lat, lng: req.lng } : undefined;

  const cached = getCached(searchCache, cacheKey, now);
  if (cached !== undefined) {
    return {
      ok: true,
      status: "ok",
      candidates: attachDistancesFromOrigin(cached, origin),
    };
  }

  const result = await coalesce(inflightSearch, cacheKey, fetchImpl, timeoutMs, () => {
    const payload: Record<string, unknown> = {
      textQuery: req.query,
      pageSize: MAX_RESULT_COUNT,
      ...(origin
        ? {
            locationBias: {
              circle: {
                center: { latitude: origin.lat, longitude: origin.lng },
                radius: SEARCH_BIAS_RADIUS_METERS,
              },
            },
          }
        : {}),
      ...(req.languageCode ? { languageCode: req.languageCode } : {}),
    };
    return postGooglePlaces(GOOGLE_PLACES_SEARCH_TEXT_URL, payload, apiKey, fetchImpl, timeoutMs, origin);
  });

  if (!result.ok) {
    return { ok: true, status: "degraded", candidates: [] };
  }

  setCached(searchCache, cacheKey, result.candidates, SEARCH_CACHE_TTL_MS, MAX_CACHE_ENTRIES, now);
  return {
    ok: true,
    status: "ok",
    candidates: attachDistancesFromOrigin(result.candidates, origin),
  };
}
