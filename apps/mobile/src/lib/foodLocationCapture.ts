import {
  placeCandidateToFoodEntryLocation,
  type DateKey,
  type FoodEntry,
  type FoodEntryLocation,
  type Hour,
  type NearbyPlacesRequest,
  type NearbyPlacesResponse,
} from "@diana/contracts";
import { fetchNearbyPlaces, type PlacesClientResult } from "./placesClient";

export const MEAL_LOCATION_REUSE_WINDOW_MS = 20 * 60 * 1000;
export const LOCATION_LAST_KNOWN_MAX_AGE_MS = 2 * 60 * 1000;
export const LOCATION_CURRENT_POSITION_TIMEOUT_MS = 4_000;

export type LocationCoords = {
  lat: number;
  lng: number;
  timestamp?: number;
};

export type FoodLocationCaptureDeps = {
  nowMs?: () => number;
  getForegroundPermissions?: () => Promise<{ granted: boolean } | null>;
  getLastKnownPosition?: (maxAgeMs: number) => Promise<LocationCoords | null>;
  getCurrentPosition?: (timeoutMs: number) => Promise<LocationCoords | null>;
  lookupNearby?: (req: NearbyPlacesRequest) => Promise<PlacesClientResult<NearbyPlacesResponse>>;
};

export type ShouldCaptureLocationInput = {
  logFoodLocation: boolean;
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
};

/**
 * Returns the IDs of newly added entries eligible for automatic location tagging:
 * only when `logFoodLocation` is enabled, the entry is for today's local date,
 * its status is `"eaten"` (or omitted), and it does not already have a `location`.
 */
export function shouldCaptureLocationForEntries(input: ShouldCaptureLocationInput): string[] {
  if (!input.logFoodLocation || input.entries.length === 0) {
    return [];
  }
  const eligibleIds: string[] = [];
  for (const entry of input.entries) {
    if (entry.date !== input.todayDateKey) continue;
    if ((entry.status ?? "eaten") !== "eaten") continue;
    if (entry.location !== undefined) continue;
    eligibleIds.push(entry.id);
  }
  return eligibleIds;
}

/**
 * Reuses an already-resolved `FoodEntryLocation` from the same date & hour if an eaten
 * entry was logged within the last 20 minutes, avoiding redundant GPS and Google Places calls
 * when logging multiple items during the same meal.
 */
export function findReusableMealLocation(
  existingEntries: readonly FoodEntry[],
  date: DateKey,
  hour: Hour,
  nowMs: number,
): FoodEntryLocation | null {
  let bestLocation: FoodEntryLocation | null = null;
  let bestLoggedAtMs = -Infinity;

  for (const entry of existingEntries) {
    if (entry.date !== date || entry.hour !== hour) continue;
    if ((entry.status ?? "eaten") !== "eaten") continue;
    if (!entry.location) continue;

    const loggedAtMs = Date.parse(entry.loggedAt);
    if (!Number.isFinite(loggedAtMs)) continue;

    const ageMs = nowMs - loggedAtMs;
    if (ageMs < -60_000 || ageMs > MEAL_LOCATION_REUSE_WINDOW_MS) continue;

    if (loggedAtMs > bestLoggedAtMs) {
      bestLoggedAtMs = loggedAtMs;
      bestLocation = entry.location;
    }
  }

  return bestLocation;
}

async function loadExpoLocation(): Promise<typeof import("expo-location") | null> {
  try {
    return await import("expo-location");
  } catch {
    return null;
  }
}

async function defaultGetForegroundPermissions(): Promise<{ granted: boolean } | null> {
  const Location = await loadExpoLocation();
  if (!Location || typeof Location.getForegroundPermissionsAsync !== "function") {
    return null;
  }
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    return { granted: perm.granted === true };
  } catch {
    return null;
  }
}

async function defaultGetLastKnownPosition(maxAgeMs: number): Promise<LocationCoords | null> {
  const Location = await loadExpoLocation();
  if (!Location || typeof Location.getLastKnownPositionAsync !== "function") {
    return null;
  }
  try {
    const pos = await Location.getLastKnownPositionAsync({ maxAge: maxAgeMs });
    if (!pos?.coords) return null;
    const { latitude, longitude } = pos.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return {
      lat: latitude,
      lng: longitude,
      ...(typeof pos.timestamp === "number" && Number.isFinite(pos.timestamp) ? { timestamp: pos.timestamp } : {}),
    };
  } catch {
    return null;
  }
}

async function defaultGetCurrentPosition(timeoutMs: number): Promise<LocationCoords | null> {
  const Location = await loadExpoLocation();
  if (!Location || typeof Location.getCurrentPositionAsync !== "function") {
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const positionPromise = Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const pos = await Promise.race([positionPromise, timeoutPromise]);
    if (!pos?.coords) return null;
    const { latitude, longitude } = pos.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    return {
      lat: latitude,
      lng: longitude,
      ...(typeof pos.timestamp === "number" && Number.isFinite(pos.timestamp) ? { timestamp: pos.timestamp } : {}),
    };
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Reads foreground GPS coordinates only if foreground location permission is already granted
 * (never prompts). Reuses a fresh last-known fix (< 2 min) before requesting a balanced fix.
 */
export async function readGrantedForegroundCoords(
  nowMs: () => number = () => Date.now(),
): Promise<{ lat: number; lng: number } | null> {
  const perm = await defaultGetForegroundPermissions();
  if (!perm?.granted) return null;

  const currentNowMs = nowMs();
  let coords = await defaultGetLastKnownPosition(LOCATION_LAST_KNOWN_MAX_AGE_MS);
  if (coords && coords.timestamp !== undefined && currentNowMs - coords.timestamp > LOCATION_LAST_KNOWN_MAX_AGE_MS) {
    coords = null;
  }
  if (!coords) {
    coords = await defaultGetCurrentPosition(LOCATION_CURRENT_POSITION_TIMEOUT_MS);
  }
  return coords ? { lat: coords.lat, lng: coords.lng } : null;
}

export type CaptureAndAttachFoodLocationInput = {
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
  existingEntries: readonly FoodEntry[];
  logFoodLocation: boolean;
  onAttach: (entryIds: string[], location: FoodEntryLocation) => void;
  deps?: FoodLocationCaptureDeps;
};

/**
 * Non-blocking location capture for newly logged food entries.
 * - Never prompts for location permission mid-logging (only checks existing foreground grant).
 * - Reuses an already-resolved place from the same meal/hour logged within 20 minutes.
 * - Falls back to last-known position (< 2 min) or balanced current position (~4 s timeout),
 *   then resolves via `POST /api/places/nearby`.
 * - Silently no-ops on any error, offline state, unauthenticated session, or older server.
 */
export async function captureAndAttachFoodLocation(
  input: CaptureAndAttachFoodLocationInput,
): Promise<FoodEntryLocation | null> {
  try {
    const eligibleIdSet = new Set(
      shouldCaptureLocationForEntries({
        logFoodLocation: input.logFoodLocation,
        entries: input.entries,
        todayDateKey: input.todayDateKey,
      }),
    );
    if (eligibleIdSet.size === 0) return null;

    const nowMs = input.deps?.nowMs ?? (() => Date.now());
    const currentNowMs = nowMs();

    // Group eligible entries by hour so we can reuse recent meal locations per hour.
    const byHour = new Map<Hour, string[]>();
    for (const entry of input.entries) {
      if (!eligibleIdSet.has(entry.id)) continue;
      const list = byHour.get(entry.hour);
      if (list) {
        list.push(entry.id);
      } else {
        byHour.set(entry.hour, [entry.id]);
      }
    }

    const remainingIds: string[] = [];
    let lastAttached: FoodEntryLocation | null = null;

    for (const [hour, ids] of byHour.entries()) {
      const reusable = findReusableMealLocation(input.existingEntries, input.todayDateKey, hour, currentNowMs);
      if (reusable) {
        input.onAttach(ids, reusable);
        lastAttached = reusable;
      } else {
        remainingIds.push(...ids);
      }
    }

    if (remainingIds.length === 0) {
      return lastAttached;
    }

    const getPerms = input.deps?.getForegroundPermissions ?? defaultGetForegroundPermissions;
    const perm = await getPerms();
    if (!perm?.granted) {
      return lastAttached;
    }

    const getLastKnown = input.deps?.getLastKnownPosition ?? defaultGetLastKnownPosition;
    const getCurrent = input.deps?.getCurrentPosition ?? defaultGetCurrentPosition;

    let coords = await getLastKnown(LOCATION_LAST_KNOWN_MAX_AGE_MS);
    if (coords && coords.timestamp !== undefined && currentNowMs - coords.timestamp > LOCATION_LAST_KNOWN_MAX_AGE_MS) {
      coords = null;
    }
    if (!coords) {
      coords = await getCurrent(LOCATION_CURRENT_POSITION_TIMEOUT_MS);
    }
    if (!coords) {
      return lastAttached;
    }

    const lookupNearby = input.deps?.lookupNearby ?? ((req: NearbyPlacesRequest) => fetchNearbyPlaces(req));
    const result = await lookupNearby({ lat: coords.lat, lng: coords.lng });
    if (!result.ok || !result.data.bestMatch) {
      return lastAttached;
    }

    const location = placeCandidateToFoodEntryLocation(result.data.bestMatch, new Date(nowMs()).toISOString());
    input.onAttach(remainingIds, location);
    return location;
  } catch {
    return null;
  }
}
