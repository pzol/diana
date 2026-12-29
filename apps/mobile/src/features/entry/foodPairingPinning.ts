import type { FoodPairingSuggestion } from "@diana/contracts";

export type PinnedPairingEntry = {
  suggestion: FoodPairingSuggestion;
  slotIndex: number;
};

export type PairingGridPins = {
  oftenWith: PinnedPairingEntry[];
  nutriBoosters: PinnedPairingEntry[];
};

export const EMPTY_PAIRING_GRID_PINS: PairingGridPins = {
  oftenWith: [],
  nutriBoosters: [],
};

export function pinPairingSuggestion(
  pinned: readonly PinnedPairingEntry[],
  suggestion: FoodPairingSuggestion,
  displayedSuggestions: readonly FoodPairingSuggestion[],
): PinnedPairingEntry[] {
  if (pinned.some((entry) => entry.suggestion.food.id === suggestion.food.id)) {
    return [...pinned];
  }
  const displayedIndex = displayedSuggestions.findIndex((item) => item.food.id === suggestion.food.id);
  const slotIndex = displayedIndex >= 0 ? displayedIndex : displayedSuggestions.length;
  return [...pinned, { suggestion, slotIndex }];
}

export function mergePinnedPairingSuggestions(
  liveSuggestions: readonly FoodPairingSuggestion[],
  pinned: readonly PinnedPairingEntry[],
  maxCount?: number,
): FoodPairingSuggestion[] {
  if (pinned.length === 0) {
    return maxCount !== undefined ? liveSuggestions.slice(0, maxCount) : [...liveSuggestions];
  }

  const pinnedIds = new Set(pinned.map((entry) => entry.suggestion.food.id));
  const liveRemaining = liveSuggestions.filter((item) => !pinnedIds.has(item.food.id));

  const highestPinnedSlot = pinned.reduce((max, entry) => Math.max(max, entry.slotIndex), -1);
  const uncappedLength = Math.max(highestPinnedSlot + 1, liveRemaining.length + pinned.length);
  const slots: (FoodPairingSuggestion | undefined)[] = Array.from({ length: uncappedLength });

  const sortedPinned = [...pinned].sort((a, b) => a.slotIndex - b.slotIndex);
  const overflowPinned: FoodPairingSuggestion[] = [];

  for (const entry of sortedPinned) {
    if (entry.slotIndex >= 0 && entry.slotIndex < slots.length && slots[entry.slotIndex] === undefined) {
      slots[entry.slotIndex] = entry.suggestion;
    } else {
      overflowPinned.push(entry.suggestion);
    }
  }

  let liveCursor = 0;
  for (let i = 0; i < slots.length && liveCursor < liveRemaining.length; i += 1) {
    if (slots[i] === undefined) {
      slots[i] = liveRemaining[liveCursor];
      liveCursor += 1;
    }
  }

  const merged: FoodPairingSuggestion[] = [];
  for (const item of slots) {
    if (item !== undefined) {
      merged.push(item);
    }
  }
  for (const item of overflowPinned) {
    merged.push(item);
  }

  return maxCount !== undefined ? merged.slice(0, maxCount) : merged;
}
