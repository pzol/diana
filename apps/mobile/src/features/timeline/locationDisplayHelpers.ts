import type { FoodEntry, FoodEntryLocation } from "@diana/contracts";

export type HourLocationDisplay = {
  headerLocation: FoodEntryLocation | null;
  showPerEntryLocation: boolean;
};

/**
 * Compares two FoodEntryLocation values by canonical place identity:
 * - Matching trimmed `placeId` when both locations have a non-empty `placeId`.
 * - Otherwise, case-insensitive trimmed `name`.
 */
export function areSameFoodEntryLocation(a: FoodEntryLocation, b: FoodEntryLocation): boolean {
  const aPlaceId = a.placeId?.trim();
  const bPlaceId = b.placeId?.trim();
  if (aPlaceId && bPlaceId) {
    return aPlaceId === bPlaceId;
  }
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

/**
 * Resolves whether an hour group's location should be hoisted to the hour header
 * or shown per entry row:
 * - No entries have `location`: `{ headerLocation: null, showPerEntryLocation: false }`
 * - All entries have `location` and share the same canonical place:
 *   `{ headerLocation: entries[0].location, showPerEntryLocation: false }`
 * - Mixed places or only a subset of entries have `location`:
 *   `{ headerLocation: null, showPerEntryLocation: true }`
 */
export function resolveHourLocationDisplay(entries: readonly FoodEntry[]): HourLocationDisplay {
  if (entries.length === 0) {
    return { headerLocation: null, showPerEntryLocation: false };
  }

  let firstLocation: FoodEntryLocation | null = null;
  let missingAny = false;
  let hasDifferent = false;

  for (const entry of entries) {
    if (!entry.location) {
      missingAny = true;
      continue;
    }
    if (!firstLocation) {
      firstLocation = entry.location;
    } else if (!areSameFoodEntryLocation(firstLocation, entry.location)) {
      hasDifferent = true;
    }
  }

  if (!firstLocation) {
    return { headerLocation: null, showPerEntryLocation: false };
  }

  if (!missingAny && !hasDifferent) {
    return { headerLocation: firstLocation, showPerEntryLocation: false };
  }

  return { headerLocation: null, showPerEntryLocation: true };
}

/**
 * Formats a distance in meters into a concise human-readable string (e.g., `"12 m"`, `"1.2 km"`).
 * Returns `null` for missing, negative, or non-finite values.
 */
export function formatDistanceMeters(meters?: number): string | null {
  if (meters === undefined || !Number.isFinite(meters) || meters < 0) {
    return null;
  }
  const roundedMeters = Math.round(meters);
  if (roundedMeters < 1000) {
    return `${roundedMeters} m`;
  }
  const km = meters / 1000;
  if (km >= 10) {
    return `${Math.round(km)} km`;
  }
  return `${km.toFixed(1)} km`;
}

/**
 * Converts a Google Places primaryType slug (e.g. `"grocery_store"`) into a readable label.
 */
export function formatPlaceCategory(category?: string): string | null {
  const trimmed = category?.trim();
  if (!trimmed) return null;
  const words = trimmed.replace(/_/g, " ").replace(/\s+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Builds a Google Maps search/place deep-link URL for a FoodEntryLocation, or returns `null`
 * for bare custom labels (like `"Home"` / `"Office"`) that have no `placeId`, valid coordinates,
 * or street address.
 */
export function buildGoogleMapsLocationUrl(location: FoodEntryLocation | null | undefined): string | null {
  if (!location) return null;

  const placeId = location.placeId?.trim();
  const name = location.name.trim();
  const address = location.address?.trim();

  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name || "Place")}&query_place_id=${encodeURIComponent(placeId)}`;
  }

  if (
    typeof location.lat === "number" &&
    Number.isFinite(location.lat) &&
    typeof location.lng === "number" &&
    Number.isFinite(location.lng)
  ) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location.lat},${location.lng}`)}`;
  }

  if (address) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name ? `${name}, ${address}` : address)}`;
  }

  return null;
}
