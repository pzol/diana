export function getSelectedDayIds(dayEntryIds: readonly string[], selectedIds: ReadonlySet<string>): string[] {
  return dayEntryIds.filter((id) => selectedIds.has(id));
}

export function areAllDayEntriesSelected(dayEntryIds: readonly string[], selectedIds: ReadonlySet<string>): boolean {
  return dayEntryIds.length > 0 && dayEntryIds.every((id) => selectedIds.has(id));
}

export function toggleSelectAllDayEntries(
  dayEntryIds: readonly string[],
  selectedIds: ReadonlySet<string>,
): Set<string> {
  if (areAllDayEntriesSelected(dayEntryIds, selectedIds)) {
    return new Set();
  }
  return new Set(dayEntryIds);
}
