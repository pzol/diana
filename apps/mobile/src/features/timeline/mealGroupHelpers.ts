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
 * Partitions an hour's photos into a single inline header photo per labeled
 * meal group (first matching photo in `hourPhotos` order) and `ungroupedPhotos`
 * (photos not shown on any meal group header, including photos 2–5 of a
 * multi-photo meal), so every photo remains tappable without duplicating
 * header thumbnails in the hour strip.
 */
export function partitionHourPhotosByMealGroup<
  P extends { id: string },
  T extends { photoId?: string } = { photoId?: string },
>(
  groups: readonly MealLabelGroup<T>[],
  hourPhotos: readonly P[],
): { headerPhotoByGroupKey: Record<string, P>; ungroupedPhotos: P[] } {
  const headerPhotoByGroupKey: Record<string, P> = {};
  if (hourPhotos.length === 0) {
    return { headerPhotoByGroupKey, ungroupedPhotos: [] };
  }

  const attachedPhotoIds = new Set<string>();

  for (const group of groups) {
    if (!group.mealLabel?.trim()) continue;

    const groupPhotoIds = new Set<string>();
    for (const entry of group.entries) {
      if (entry.photoId) groupPhotoIds.add(entry.photoId);
    }
    if (groupPhotoIds.size === 0) continue;

    const firstMatch = hourPhotos.find((photo) => groupPhotoIds.has(photo.id));
    if (firstMatch) {
      headerPhotoByGroupKey[group.key] = firstMatch;
      attachedPhotoIds.add(firstMatch.id);
    }
  }

  const ungroupedPhotos = hourPhotos.filter((photo) => !attachedPhotoIds.has(photo.id));
  return { headerPhotoByGroupKey, ungroupedPhotos };
}
