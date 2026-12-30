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
