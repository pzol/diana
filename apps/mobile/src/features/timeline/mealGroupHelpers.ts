import type { Hour } from "@diana/contracts";
import { defaultMealTitleForHour } from "../../store/foodLogEngine";

export interface MealLabelGroup<T> {
  key: string;
  mealLabel?: string;
  entries: T[];
}

/**
 * Groups an hour's entries by their trimmed `mealLabel` so each meal label is
 * rendered once on top of its entries instead of repeated on every entry card.
 * Preserves first-seen order of labeled meals and keeps unlabeled runs in place.
 */
export function groupHourEntriesByMealLabel<T extends { mealLabel?: string }>(
  items: readonly T[],
): MealLabelGroup<T>[] {
  const groups: MealLabelGroup<T>[] = [];
  const byLabel = new Map<string, MealLabelGroup<T>>();

  for (const entry of items) {
    const label = entry.mealLabel?.trim() || undefined;
    if (label) {
      const existing = byLabel.get(label);
      if (existing) {
        existing.entries.push(entry);
      } else {
        const group: MealLabelGroup<T> = {
          key: `label:${label}`,
          mealLabel: label,
          entries: [entry],
        };
        byLabel.set(label, group);
        groups.push(group);
      }
      continue;
    }

    const last = groups[groups.length - 1];
    if (last && last.mealLabel === undefined) {
      last.entries.push(entry);
    } else {
      groups.push({
        key: `unlabeled:${groups.length}`,
        entries: [entry],
      });
    }
  }

  return groups;
}

/**
 * Collects all distinct `hourPhotos` referenced by any entry's `photoId` within
 * each labeled meal group, preserving `hourPhotos` order. Groups without a
 * non-empty trimmed `mealLabel` or without matching photos are omitted.
 */
export function groupHourPhotosByMealGroup<
  P extends { id: string },
  T extends { photoId?: string } = { photoId?: string },
>(groups: readonly MealLabelGroup<T>[], hourPhotos: readonly P[]): Record<string, P[]> {
  const photosByGroupKey: Record<string, P[]> = {};
  if (hourPhotos.length === 0) {
    return photosByGroupKey;
  }

  for (const group of groups) {
    if (!group.mealLabel?.trim()) continue;

    const groupPhotoIds = new Set<string>();
    for (const entry of group.entries) {
      if (entry.photoId) groupPhotoIds.add(entry.photoId);
    }
    if (groupPhotoIds.size === 0) continue;

    const seen = new Set<string>();
    const matched: P[] = [];
    for (const photo of hourPhotos) {
      if (groupPhotoIds.has(photo.id) && !seen.has(photo.id)) {
        seen.add(photo.id);
        matched.push(photo);
      }
    }

    if (matched.length > 0) {
      photosByGroupKey[group.key] = matched;
    }
  }

  return photosByGroupKey;
}

export const SHARE_TITLE_MAX_LENGTH = 120;

export function clampShareTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed.length <= SHARE_TITLE_MAX_LENGTH) return trimmed;
  return trimmed.slice(0, SHARE_TITLE_MAX_LENGTH).trimEnd();
}

/**
 * Resolves a human-readable share title for a multi-select entry subset:
 * - Empty selection -> default meal title for `fallbackHour`
 * - All selected entries share the same non-empty trimmed `mealLabel` -> that label
 * - Single selected entry with a non-empty trimmed `name` -> that entry's name
 * - Otherwise -> default meal title for the earliest selected entry's hour
 * Always bounded to `SHARE_TITLE_MAX_LENGTH` (120 chars) to satisfy `SharedMealPayloadSchema`.
 */
export function resolveSelectionShareTitle(
  entries: readonly { name: string; mealLabel?: string; hour: Hour }[],
  fallbackHour: Hour,
): string {
  if (entries.length === 0) {
    return clampShareTitle(defaultMealTitleForHour(fallbackHour));
  }

  const firstLabel = entries[0]?.mealLabel?.trim() || "";
  if (firstLabel && entries.every((entry) => (entry.mealLabel?.trim() || "") === firstLabel)) {
    return clampShareTitle(firstLabel);
  }

  if (entries.length === 1) {
    const singleName = entries[0]?.name.trim();
    if (singleName) return clampShareTitle(singleName);
  }

  const earliestHour = entries.reduce<Hour>((min, entry) => (entry.hour < min ? entry.hour : min), entries[0]!.hour);
  return clampShareTitle(defaultMealTitleForHour(earliestHour));
}
