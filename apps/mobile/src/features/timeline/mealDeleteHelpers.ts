import { formatHour, formatKcal, type FoodEntry, type FoodPhoto, type Hour } from "@diana/contracts";
import { findOrphanFoodPhotoIds } from "../../store/foodLogEngine";

export function prepareDeleteSnapshot(
  allEntries: readonly FoodEntry[],
  allPhotos: readonly FoodPhoto[],
  entryIds: readonly string[],
): { entries: FoodEntry[]; photos: FoodPhoto[] } {
  if (entryIds.length === 0) return { entries: [], photos: [] };
  const targetIds = new Set(entryIds);
  const liveEntries: FoodEntry[] = [];
  const remainingEntries: FoodEntry[] = [];
  const candidatePhotoIds = new Set<string>();

  for (const entry of allEntries) {
    if (targetIds.has(entry.id)) {
      liveEntries.push(entry);
      if (entry.photoId) candidatePhotoIds.add(entry.photoId);
    } else {
      remainingEntries.push(entry);
    }
  }

  if (liveEntries.length === 0) return { entries: [], photos: [] };

  const orphanPhotoIds = findOrphanFoodPhotoIds(remainingEntries, candidatePhotoIds);
  const photos = orphanPhotoIds.size > 0 ? allPhotos.filter((photo) => orphanPhotoIds.has(photo.id)) : [];
  return { entries: liveEntries, photos };
}

export function buildDeleteMealConfirmation({
  hour,
  items,
  totalKcal,
  mealLabel,
}: {
  hour: Hour;
  items: readonly FoodEntry[];
  totalKcal: number;
  mealLabel?: string;
}): { title: string; message: string; confirmLabel: string } {
  const formattedHour = formatHour(hour);
  const trimmedLabel = mealLabel?.trim();
  const title = trimmedLabel ? `Delete ${trimmedLabel} (${formattedHour})?` : `Delete ${formattedHour} meal?`;
  const message = `Remove all ${items.length} items (${formatKcal(totalKcal)} kcal)?`;

  return {
    title,
    message,
    confirmLabel: "Delete meal",
  };
}

export function formatDeleteUndoLabel(entries: readonly FoodEntry[], hour?: Hour): string {
  const first = entries[0];
  if (entries.length === 1 && first) {
    return `Deleted ${first.name}`;
  }
  return hour !== undefined
    ? `Deleted ${entries.length} items from ${formatHour(hour)}`
    : `Deleted ${entries.length} items`;
}
