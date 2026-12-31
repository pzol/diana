import type { DateKey, FoodEntryLocation } from "@diana/contracts";

export type ResolveInitialAddFoodLocationToggleInput = {
  logFoodLocation: boolean;
  targetDate: DateKey;
  todayDateKey: DateKey;
};

/**
 * Defaults the per-entry "Log place" toggle in AddFoodSheet ON only when the global
 * `logFoodLocation` preference is enabled and the user is logging to today's date.
 */
export function resolveInitialAddFoodLocationToggle(input: ResolveInitialAddFoodLocationToggleInput): boolean {
  return input.logFoodLocation && input.targetDate === input.todayDateKey;
}

export type FormatAddFoodLocationSubtitleInput = {
  enabled: boolean;
  location: FoodEntryLocation | null;
  loading: boolean;
  permissionMissing: boolean;
};

/**
 * Formats the subtitle shown inside the inline "Log place" card in AddFoodSheet's Portion view.
 */
export function formatAddFoodLocationSubtitle(input: FormatAddFoodLocationSubtitleInput): string {
  if (!input.enabled) {
    return "Not logging place for this item";
  }
  if (input.location) {
    return `${input.location.name} · Change`;
  }
  if (input.loading) {
    return "Finding place…";
  }
  if (input.permissionMissing) {
    return "Location off · Choose place";
  }
  return "Choose place";
}

export type ShouldRunAddFoodLocationLookupInput = {
  hasSelectedFood: boolean;
  enabled: boolean;
  isToday: boolean;
  hasSelectedLocation: boolean;
  lookupAttempted: boolean;
  permissionRequestInFlight: boolean;
};

/**
 * Pure decision gate for AddFoodSheet's single nearby-place lookup effect.
 * Ensures quantity/serving edits never re-trigger GPS/Places after an attempt or manual pick,
 * and never collides with an in-flight foreground permission request.
 */
export function shouldRunAddFoodLocationLookup(input: ShouldRunAddFoodLocationLookupInput): boolean {
  return (
    input.hasSelectedFood &&
    input.enabled &&
    input.isToday &&
    !input.hasSelectedLocation &&
    !input.lookupAttempted &&
    !input.permissionRequestInFlight
  );
}
