import {
  computeRangeCarryOver,
  DateKeySchema,
  enumerateShoppingDateRange,
  getWeekDateKeys,
  getWeekStartDateKey,
  makeShoppingRangeKey,
  ShoppingAcquiredRecordSchema,
  ShoppingAisleSchema,
  ShoppingManualItemSchema,
  type DateKey,
  type FoodEntry,
  type ShoppingAcquiredRecord,
  type ShoppingAisle,
  type ShoppingListRecord,
  type ShoppingManualItem,
  type ShoppingTripRecord,
  type WeekPlan,
} from "@diana/contracts";

export const SHOPPING_LIST_STORAGE_KEY = "diana.shoppingLists.v1";

export type ShoppingListStoreSnapshot = {
  hydrated: boolean;
  listsByWeek: Record<DateKey, ShoppingListRecord>;
  aisleOverridesByKey: Record<string, ShoppingAisle>;
};

export type ShoppingListStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

export type SetItemAcquiredInput = {
  grams: number;
  count?: number;
  name: string;
  aisle?: ShoppingAisle;
};

export type ShoppingTripRange = {
  rangeStart: DateKey;
  rangeEnd: DateKey;
};

export type ShoppingTripStartContext = ShoppingTripRange & {
  eatenBeforeStartKeys?: readonly string[];
  countedManualEntryIds?: readonly string[];
};

export type ShoppingRangeCarryContext = {
  plan: WeekPlan | null;
  entries: readonly FoodEntry[];
};

export type AddManualShoppingItemInput = {
  name: string;
  quantityLabel?: string;
  aisle: ShoppingAisle;
};

export type ShoppingListStoreOptions = {
  nowIso?: () => string;
};

type ParsedShoppingListState = {
  listsByWeek: Record<DateKey, ShoppingListRecord>;
  aisleOverridesByKey: Record<string, ShoppingAisle>;
};

type PersistedShoppingListPayload = {
  listsByWeek: Record<DateKey, ShoppingListRecord>;
  aisleOverrides: Record<string, ShoppingAisle>;
};

function createEmptyParsedState(): ParsedShoppingListState {
  return {
    listsByWeek: {},
    aisleOverridesByKey: {},
  };
}

function createEmptyPersistedPayload(): PersistedShoppingListPayload {
  return {
    listsByWeek: {},
    aisleOverrides: {},
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseNonEmptyStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string" && entry.length > 0) {
      items.push(entry);
    }
  }
  return items;
}

function parseAcquiredByKey(raw: unknown): Record<string, ShoppingAcquiredRecord> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, ShoppingAcquiredRecord> = {};
  for (const [itemKey, itemValue] of Object.entries(raw)) {
    const trimmedKey = itemKey.trim();
    if (!trimmedKey) continue;
    const parsedItem = ShoppingAcquiredRecordSchema.safeParse(itemValue);
    if (!parsedItem.success) continue;
    result[trimmedKey] = parsedItem.data;
  }
  return result;
}

function parseManualItems(raw: unknown): ShoppingManualItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ShoppingManualItem[] = [];
  for (const entry of raw) {
    const parsedItem = ShoppingManualItemSchema.safeParse(entry);
    if (parsedItem.success) {
      items.push(parsedItem.data);
    }
  }
  return items;
}

function parseDateKeyArray(raw: unknown): DateKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const dates: DateKey[] = [];
  for (const entry of raw) {
    const parsed = DateKeySchema.safeParse(entry);
    if (parsed.success) {
      dates.push(parsed.data);
    }
  }
  return dates;
}

function parseTripsByRange(raw: unknown): Record<string, ShoppingTripRecord> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const result: Record<string, ShoppingTripRecord> = {};
  for (const [rangeKey, tripValue] of Object.entries(raw)) {
    const trimmedKey = rangeKey.trim();
    if (!trimmedKey || !isPlainObject(tripValue)) continue;

    const parsedStart = DateKeySchema.safeParse(tripValue.rangeStart);
    const parsedEnd = DateKeySchema.safeParse(tripValue.rangeEnd);
    const updatedAt =
      typeof tripValue.updatedAt === "string" && tripValue.updatedAt.length > 0 ? tripValue.updatedAt : null;
    if (!parsedStart.success || !parsedEnd.success || !updatedAt) continue;

    const listStartedAt =
      typeof tripValue.listStartedAt === "string" && tripValue.listStartedAt.length > 0
        ? tripValue.listStartedAt
        : undefined;
    const eatenBeforeStartKeys = parseNonEmptyStringArray(tripValue.eatenBeforeStartKeys);
    const countedManualEntryIds = parseNonEmptyStringArray(tripValue.countedManualEntryIds);
    const droppedCoveredDates = parseDateKeyArray(tripValue.droppedCoveredDates);

    result[trimmedKey] = {
      rangeStart: parsedStart.data,
      rangeEnd: parsedEnd.data,
      ...(listStartedAt !== undefined ? { listStartedAt } : {}),
      ...(eatenBeforeStartKeys !== undefined ? { eatenBeforeStartKeys } : {}),
      ...(countedManualEntryIds !== undefined ? { countedManualEntryIds } : {}),
      ...(droppedCoveredDates !== undefined && droppedCoveredDates.length > 0 ? { droppedCoveredDates } : {}),
      acquiredByKey: parseAcquiredByKey(tripValue.acquiredByKey),
      updatedAt,
    };
  }
  return result;
}

/**
 * Parses each persisted week record field-by-field and entry-by-entry so a single
 * malformed acquired item, manual item, or trip never wipes the rest of the week.
 */
function parseListsByWeek(raw: unknown): Record<DateKey, ShoppingListRecord> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const result: Record<DateKey, ShoppingListRecord> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsedKey = DateKeySchema.safeParse(key);
    if (!parsedKey.success || !isPlainObject(value)) continue;

    const parsedWeekKey = DateKeySchema.safeParse(value.weekKey);
    if (!parsedWeekKey.success || parsedWeekKey.data !== parsedKey.data) continue;

    const updatedAt = typeof value.updatedAt === "string" && value.updatedAt.length > 0 ? value.updatedAt : null;
    if (!updatedAt) continue;

    const parsedStart = DateKeySchema.safeParse(value.rangeStart);
    const parsedEnd = DateKeySchema.safeParse(value.rangeEnd);
    const hasValidRange = parsedStart.success && parsedEnd.success && parsedStart.data <= parsedEnd.data;

    const listStartedAt =
      typeof value.listStartedAt === "string" && value.listStartedAt.length > 0 ? value.listStartedAt : undefined;
    const eatenBeforeStartKeys = parseNonEmptyStringArray(value.eatenBeforeStartKeys);
    const countedManualEntryIds = parseNonEmptyStringArray(value.countedManualEntryIds);
    const tripsByRange = parseTripsByRange(value.tripsByRange);
    const roundUpRecipeIds = parseNonEmptyStringArray(value.roundUpRecipeIds) ?? [];

    result[parsedKey.data] = {
      weekKey: parsedWeekKey.data,
      ...(hasValidRange ? { rangeStart: parsedStart.data, rangeEnd: parsedEnd.data } : {}),
      ...(listStartedAt !== undefined ? { listStartedAt } : {}),
      ...(eatenBeforeStartKeys !== undefined ? { eatenBeforeStartKeys } : {}),
      ...(countedManualEntryIds !== undefined ? { countedManualEntryIds } : {}),
      acquiredByKey: parseAcquiredByKey(value.acquiredByKey),
      ...(tripsByRange !== undefined ? { tripsByRange } : {}),
      roundUpRecipeIds,
      manualItems: parseManualItems(value.manualItems),
      updatedAt,
    };
  }
  return result;
}

function parseAisleOverrides(raw: unknown): Record<string, ShoppingAisle> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const result: Record<string, ShoppingAisle> = {};
  for (const [key, value] of Object.entries(raw)) {
    const trimmedKey = key.trim();
    if (!trimmedKey) continue;
    const parsedAisle = ShoppingAisleSchema.safeParse(value);
    if (!parsedAisle.success) continue;
    result[trimmedKey] = parsedAisle.data;
  }
  return result;
}

/**
 * Parses persisted shopping lists defensively per week and per aisle override so
 * a single malformed entry never wipes the rest of the user's shopping state.
 */
function parsePersistedShoppingLists(raw: string | null): ParsedShoppingListState {
  if (!raw) return createEmptyParsedState();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed)) {
      return createEmptyParsedState();
    }
    return {
      listsByWeek: parseListsByWeek(parsed.listsByWeek),
      aisleOverridesByKey: parseAisleOverrides(parsed.aisleOverrides),
    };
  } catch {
    return createEmptyParsedState();
  }
}

function normalizeWeekKey(weekKey: DateKey): DateKey | null {
  const parsed = DateKeySchema.safeParse(weekKey);
  if (!parsed.success) return null;
  return getWeekStartDateKey(parsed.data);
}

function getOrCreateWeekRecord(
  listsByWeek: Record<DateKey, ShoppingListRecord>,
  weekKey: DateKey,
  nowIso: string,
): ShoppingListRecord {
  const existing = Object.hasOwn(listsByWeek, weekKey) ? listsByWeek[weekKey] : undefined;
  if (existing) return existing;
  return {
    weekKey,
    acquiredByKey: {},
    roundUpRecipeIds: [],
    manualItems: [],
    updatedAt: nowIso,
  };
}

function resolveTripRange(
  normalizedWeekKey: DateKey,
  current: ShoppingListRecord,
  range?: ShoppingTripRange,
): { rangeStart: DateKey; rangeEnd: DateKey; rangeKey: string } {
  let rawStart: DateKey;
  let rawEnd: DateKey;

  const parsedRangeStart = range ? DateKeySchema.safeParse(range.rangeStart) : null;
  const parsedRangeEnd = range ? DateKeySchema.safeParse(range.rangeEnd) : null;
  if (parsedRangeStart?.success && parsedRangeEnd?.success) {
    rawStart = parsedRangeStart.data;
    rawEnd = parsedRangeEnd.data;
  } else if (current.rangeStart && current.rangeEnd) {
    rawStart = current.rangeStart;
    rawEnd = current.rangeEnd;
  } else {
    const weekDates = getWeekDateKeys(normalizedWeekKey);
    rawStart = weekDates[0];
    rawEnd = weekDates[6];
  }

  const rangeStart = rawStart <= rawEnd ? rawStart : rawEnd;
  const rangeEnd = rawStart <= rawEnd ? rawEnd : rawStart;
  return {
    rangeStart,
    rangeEnd,
    rangeKey: makeShoppingRangeKey(rangeStart, rangeEnd),
  };
}

function getOrCreateTrip(
  current: ShoppingListRecord,
  rangeKey: string,
  rangeStart: DateKey,
  rangeEnd: DateKey,
  nowIso: string,
): ShoppingTripRecord {
  if (current.tripsByRange && Object.hasOwn(current.tripsByRange, rangeKey)) {
    const existingTrip = current.tripsByRange[rangeKey];
    if (existingTrip) return existingTrip;
  }

  // Migrate legacy week-level acquired data into the first range trip when `tripsByRange` is absent.
  if (
    current.tripsByRange === undefined &&
    (Object.keys(current.acquiredByKey).length > 0 || current.listStartedAt !== undefined)
  ) {
    return {
      rangeStart,
      rangeEnd,
      ...(current.listStartedAt !== undefined ? { listStartedAt: current.listStartedAt } : {}),
      ...(current.eatenBeforeStartKeys !== undefined
        ? { eatenBeforeStartKeys: [...current.eatenBeforeStartKeys] }
        : {}),
      ...(current.countedManualEntryIds !== undefined
        ? { countedManualEntryIds: [...current.countedManualEntryIds] }
        : {}),
      acquiredByKey: { ...current.acquiredByKey },
      updatedAt: nowIso,
    };
  }

  return {
    rangeStart,
    rangeEnd,
    acquiredByKey: {},
    updatedAt: nowIso,
  };
}

function stripTripStartMetadata(trip: ShoppingTripRecord, nowIso: string): ShoppingTripRecord {
  return {
    rangeStart: trip.rangeStart,
    rangeEnd: trip.rangeEnd,
    acquiredByKey: trip.acquiredByKey,
    updatedAt: nowIso,
  };
}

function mergeUniqueStrings(
  existing: readonly string[] | undefined,
  incoming: readonly string[] | undefined,
): string[] {
  const seen = new Set<string>(existing ?? []);
  if (incoming) {
    for (const item of incoming) {
      if (item.length > 0) seen.add(item);
    }
  }
  return Array.from(seen);
}

function cleanupEmptyStartedTrips(
  tripsByRange: Record<string, ShoppingTripRecord> | undefined,
  hasAnyCheckedManual: boolean,
  nowIso: string,
): Record<string, ShoppingTripRecord> | undefined {
  if (!tripsByRange || hasAnyCheckedManual) return tripsByRange;
  let changed = false;
  const next: Record<string, ShoppingTripRecord> = {};
  for (const [key, trip] of Object.entries(tripsByRange)) {
    if (Object.keys(trip.acquiredByKey).length === 0 && trip.listStartedAt !== undefined) {
      next[key] = stripTripStartMetadata(trip, nowIso);
      changed = true;
    } else {
      next[key] = trip;
    }
  }
  return changed ? next : tripsByRange;
}

function findAnyStartedTripTimestamp(
  tripsByRange: Readonly<Record<string, ShoppingTripRecord>> | undefined,
): string | undefined {
  if (!tripsByRange) return undefined;
  for (const trip of Object.values(tripsByRange)) {
    if (trip.listStartedAt) return trip.listStartedAt;
  }
  return undefined;
}

export function createShoppingListStore(storage: ShoppingListStorageLike, options?: ShoppingListStoreOptions) {
  let snapshot: ShoppingListStoreSnapshot = {
    hydrated: false,
    listsByWeek: {},
    aisleOverridesByKey: {},
  };
  let hydratePromise: Promise<void> | null = null;
  let clearedBeforeHydrate = false;
  let loadFailed = false;
  let manualIdCounter = 0;
  const listeners = new Set<() => void>();
  const getNowIso = options?.nowIso ?? (() => new Date().toISOString());

  function emit(): void {
    for (const listener of listeners) listener();
  }

  async function persist(
    nextListsByWeek: Record<DateKey, ShoppingListRecord>,
    nextAisleOverridesByKey: Record<string, ShoppingAisle>,
  ): Promise<void> {
    snapshot = {
      hydrated: true,
      listsByWeek: nextListsByWeek,
      aisleOverridesByKey: nextAisleOverridesByKey,
    };
    emit();
    if (loadFailed) return;
    const payload: PersistedShoppingListPayload = {
      listsByWeek: nextListsByWeek,
      aisleOverrides: nextAisleOverridesByKey,
    };
    try {
      await storage.setItem(SHOPPING_LIST_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Persistence errors should not block UI state updates.
    }
  }

  async function hydrate(): Promise<void> {
    if (clearedBeforeHydrate || snapshot.hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      let persisted = createEmptyParsedState();
      try {
        persisted = parsePersistedShoppingLists(await storage.getItem(SHOPPING_LIST_STORAGE_KEY));
        loadFailed = false;
      } catch {
        loadFailed = true;
        persisted = createEmptyParsedState();
      }
      if (clearedBeforeHydrate) return;
      snapshot = {
        hydrated: true,
        listsByWeek: persisted.listsByWeek,
        aisleOverridesByKey: persisted.aisleOverridesByKey,
      };
      emit();
    })();
    try {
      await hydratePromise;
    } finally {
      hydratePromise = null;
    }
  }

  return {
    getSnapshot: (): ShoppingListStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    setItemAcquired: async (
      weekKey: DateKey,
      itemKey: string,
      acquired: SetItemAcquiredInput,
      tripContext?: ShoppingTripStartContext,
    ): Promise<void> => {
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedItemKey = itemKey.trim();
      const trimmedName = acquired.name.trim();
      if (!normalizedWeekKey || !trimmedItemKey || !trimmedName) return;

      const nowIso = getNowIso();
      if (!snapshot.hydrated) await hydrate();
      const current = getOrCreateWeekRecord(snapshot.listsByWeek, normalizedWeekKey, nowIso);
      const { rangeStart, rangeEnd, rangeKey } = resolveTripRange(normalizedWeekKey, current, tripContext);
      const existingTrip = getOrCreateTrip(current, rangeKey, rangeStart, rangeEnd, nowIso);

      const rangeDates = enumerateShoppingDateRange(rangeStart, rangeEnd);
      const existingAcq = Object.hasOwn(existingTrip.acquiredByKey, trimmedItemKey)
        ? existingTrip.acquiredByKey[trimmedItemKey]
        : undefined;
      const nextCoveredDates = existingAcq
        ? Array.from(
            new Set<DateKey>([
              ...(existingAcq.coveredDates ??
                enumerateShoppingDateRange(existingTrip.rangeStart, existingTrip.rangeEnd)),
              ...rangeDates,
            ]),
          ).sort()
        : rangeDates;

      const parsedAcquired = ShoppingAcquiredRecordSchema.safeParse({
        grams: acquired.grams,
        ...(acquired.count !== undefined ? { count: acquired.count } : {}),
        name: trimmedName,
        ...(acquired.aisle !== undefined ? { aisle: acquired.aisle } : {}),
        coveredDates: nextCoveredDates,
        updatedAt: nowIso,
      });
      if (!parsedAcquired.success) return;

      const tripWasStarted = Boolean(existingTrip.listStartedAt);
      const updatedTrip: ShoppingTripRecord = {
        rangeStart,
        rangeEnd,
        listStartedAt: existingTrip.listStartedAt ?? nowIso,
        eatenBeforeStartKeys: tripWasStarted
          ? (existingTrip.eatenBeforeStartKeys ?? [])
          : [...(tripContext?.eatenBeforeStartKeys ?? [])],
        countedManualEntryIds: tripWasStarted
          ? mergeUniqueStrings(existingTrip.countedManualEntryIds, tripContext?.countedManualEntryIds)
          : mergeUniqueStrings(undefined, tripContext?.countedManualEntryIds),
        ...(tripWasStarted &&
        existingTrip.droppedCoveredDates !== undefined &&
        existingTrip.droppedCoveredDates.length > 0
          ? { droppedCoveredDates: existingTrip.droppedCoveredDates }
          : {}),
        acquiredByKey: {
          ...existingTrip.acquiredByKey,
          [trimmedItemKey]: parsedAcquired.data,
        },
        updatedAt: nowIso,
      };

      const nextTripsByRange: Record<string, ShoppingTripRecord> = {
        ...(current.tripsByRange ?? {}),
        [rangeKey]: updatedTrip,
      };

      const updatedRecord: ShoppingListRecord = {
        ...current,
        rangeStart,
        rangeEnd,
        listStartedAt: updatedTrip.listStartedAt,
        acquiredByKey: updatedTrip.acquiredByKey,
        tripsByRange: nextTripsByRange,
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    unacquireItem: async (weekKey: DateKey, itemKey: string, range?: ShoppingTripRange): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedItemKey = itemKey.trim();
      if (!normalizedWeekKey || !trimmedItemKey) return;

      const existing = Object.hasOwn(snapshot.listsByWeek, normalizedWeekKey)
        ? snapshot.listsByWeek[normalizedWeekKey]
        : undefined;
      if (!existing) return;

      const nowIso = getNowIso();
      const { rangeStart, rangeEnd, rangeKey } = resolveTripRange(normalizedWeekKey, existing, range);
      const existingTrip =
        existing.tripsByRange && Object.hasOwn(existing.tripsByRange, rangeKey)
          ? existing.tripsByRange[rangeKey]
          : undefined;
      const inTrip = Boolean(existingTrip && Object.hasOwn(existingTrip.acquiredByKey, trimmedItemKey));
      const inTopLevel = Object.hasOwn(existing.acquiredByKey, trimmedItemKey);
      if (!inTrip && !inTopLevel) return;

      const hasCheckedManual = existing.manualItems.some((item) => item.checked);

      let nextTripsByRange = existing.tripsByRange ? { ...existing.tripsByRange } : undefined;
      let nextTopLevelAcquired = { ...existing.acquiredByKey };

      if (inTopLevel) {
        delete nextTopLevelAcquired[trimmedItemKey];
      }

      if (existingTrip) {
        const nextTripAcquired = { ...existingTrip.acquiredByKey };
        delete nextTripAcquired[trimmedItemKey];
        const updatedTrip: ShoppingTripRecord = {
          ...existingTrip,
          acquiredByKey: nextTripAcquired,
          updatedAt: nowIso,
        };

        nextTripsByRange = {
          ...(nextTripsByRange ?? {}),
          [rangeKey]: updatedTrip,
        };
        if (existing.rangeStart === rangeStart && existing.rangeEnd === rangeEnd) {
          nextTopLevelAcquired = nextTripAcquired;
        }
      }

      nextTripsByRange = cleanupEmptyStartedTrips(nextTripsByRange, hasCheckedManual, nowIso);

      const anyTripStarted = findAnyStartedTripTimestamp(nextTripsByRange);
      const shouldKeepTopLevelStart =
        anyTripStarted !== undefined ||
        hasCheckedManual ||
        (!existingTrip && Object.keys(nextTopLevelAcquired).length > 0);

      const {
        listStartedAt: _listStartedAt,
        eatenBeforeStartKeys: _eatenBeforeStartKeys,
        countedManualEntryIds: _countedManualEntryIds,
        ...rest
      } = existing;
      void _listStartedAt;
      void _eatenBeforeStartKeys;
      void _countedManualEntryIds;

      const updatedRecord: ShoppingListRecord = {
        ...rest,
        ...(shouldKeepTopLevelStart ? { listStartedAt: anyTripStarted ?? existing.listStartedAt } : {}),
        acquiredByKey: nextTopLevelAcquired,
        ...(nextTripsByRange !== undefined ? { tripsByRange: nextTripsByRange } : {}),
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    toggleRecipeBatchRoundUp: async (weekKey: DateKey, recipeKey: string): Promise<void> => {
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedRecipeKey = recipeKey.trim();
      if (!normalizedWeekKey || !trimmedRecipeKey) return;

      if (!snapshot.hydrated) await hydrate();
      const nowIso = getNowIso();
      const current = getOrCreateWeekRecord(snapshot.listsByWeek, normalizedWeekKey, nowIso);
      const exists = current.roundUpRecipeIds.includes(trimmedRecipeKey);
      const nextRoundUpRecipeIds = exists
        ? current.roundUpRecipeIds.filter((id) => id !== trimmedRecipeKey)
        : [...current.roundUpRecipeIds, trimmedRecipeKey];

      const updatedRecord: ShoppingListRecord = {
        ...current,
        roundUpRecipeIds: nextRoundUpRecipeIds,
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    addManualItem: async (weekKey: DateKey, input: AddManualShoppingItemInput): Promise<ShoppingManualItem | null> => {
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedName = input.name.trim();
      const trimmedQty = input.quantityLabel?.trim();
      if (!normalizedWeekKey || !trimmedName) return null;

      const nowIso = getNowIso();
      manualIdCounter += 1;
      const parsedItem = ShoppingManualItemSchema.safeParse({
        id: `manual:${Date.now()}:${manualIdCounter}`,
        name: trimmedName,
        ...(trimmedQty ? { quantityLabel: trimmedQty } : {}),
        aisle: input.aisle,
        checked: false,
        createdAt: nowIso,
      });
      if (!parsedItem.success) return null;

      if (!snapshot.hydrated) await hydrate();
      const current = getOrCreateWeekRecord(snapshot.listsByWeek, normalizedWeekKey, nowIso);
      const updatedRecord: ShoppingListRecord = {
        ...current,
        manualItems: [...current.manualItems, parsedItem.data],
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
      return parsedItem.data;
    },
    toggleManualItem: async (
      weekKey: DateKey,
      manualItemId: string,
      tripContext?: ShoppingTripStartContext,
    ): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedId = manualItemId.trim();
      if (!normalizedWeekKey || !trimmedId) return;

      const current = Object.hasOwn(snapshot.listsByWeek, normalizedWeekKey)
        ? snapshot.listsByWeek[normalizedWeekKey]
        : undefined;
      if (!current) return;
      const target = current.manualItems.find((item) => item.id === trimmedId);
      if (!target) return;

      const nowIso = getNowIso();
      const nextChecked = !target.checked;
      const nextManualItems = current.manualItems.map((item) =>
        item.id === trimmedId ? { ...item, checked: nextChecked } : item,
      );
      const { rangeStart, rangeEnd, rangeKey } = resolveTripRange(normalizedWeekKey, current, tripContext);
      const existingTrip = getOrCreateTrip(current, rangeKey, rangeStart, rangeEnd, nowIso);

      if (nextChecked) {
        const tripWasStarted = Boolean(existingTrip.listStartedAt);
        const updatedTrip: ShoppingTripRecord = {
          rangeStart,
          rangeEnd,
          listStartedAt: existingTrip.listStartedAt ?? nowIso,
          eatenBeforeStartKeys: tripWasStarted
            ? (existingTrip.eatenBeforeStartKeys ?? [])
            : [...(tripContext?.eatenBeforeStartKeys ?? [])],
          countedManualEntryIds: tripWasStarted
            ? mergeUniqueStrings(existingTrip.countedManualEntryIds, tripContext?.countedManualEntryIds)
            : mergeUniqueStrings(undefined, tripContext?.countedManualEntryIds),
          ...(tripWasStarted &&
          existingTrip.droppedCoveredDates !== undefined &&
          existingTrip.droppedCoveredDates.length > 0
            ? { droppedCoveredDates: existingTrip.droppedCoveredDates }
            : {}),
          acquiredByKey: existingTrip.acquiredByKey,
          updatedAt: nowIso,
        };
        const nextTripsByRange: Record<string, ShoppingTripRecord> = {
          ...(current.tripsByRange ?? {}),
          [rangeKey]: updatedTrip,
        };
        const updatedRecord: ShoppingListRecord = {
          ...current,
          rangeStart,
          rangeEnd,
          listStartedAt: updatedTrip.listStartedAt,
          tripsByRange: nextTripsByRange,
          manualItems: nextManualItems,
          updatedAt: nowIso,
        };
        await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
        return;
      }

      const anyManualChecked = nextManualItems.some((item) => item.checked);
      const nextTripsByRange = cleanupEmptyStartedTrips(current.tripsByRange, anyManualChecked, nowIso);

      const anyTripStarted = findAnyStartedTripTimestamp(nextTripsByRange);
      const shouldKeepTopLevelStart =
        anyTripStarted !== undefined ||
        anyManualChecked ||
        (nextTripsByRange === undefined && Object.keys(current.acquiredByKey).length > 0);

      const {
        listStartedAt: _listStartedAt,
        eatenBeforeStartKeys: _eatenBeforeStartKeys,
        countedManualEntryIds: _countedManualEntryIds,
        ...rest
      } = current;
      void _listStartedAt;
      void _eatenBeforeStartKeys;
      void _countedManualEntryIds;

      const updatedRecord: ShoppingListRecord = {
        ...rest,
        ...(shouldKeepTopLevelStart ? { listStartedAt: anyTripStarted ?? current.listStartedAt } : {}),
        ...(nextTripsByRange !== undefined ? { tripsByRange: nextTripsByRange } : {}),
        manualItems: nextManualItems,
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    removeManualItem: async (weekKey: DateKey, manualItemId: string): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const trimmedId = manualItemId.trim();
      if (!normalizedWeekKey || !trimmedId) return;

      const current = Object.hasOwn(snapshot.listsByWeek, normalizedWeekKey)
        ? snapshot.listsByWeek[normalizedWeekKey]
        : undefined;
      if (!current) return;
      if (!current.manualItems.some((item) => item.id === trimmedId)) return;

      const nowIso = getNowIso();
      const nextManualItems = current.manualItems.filter((item) => item.id !== trimmedId);
      const anyManualChecked = nextManualItems.some((item) => item.checked);
      const nextTripsByRange = cleanupEmptyStartedTrips(current.tripsByRange, anyManualChecked, nowIso);

      const anyTripStarted = findAnyStartedTripTimestamp(nextTripsByRange);
      const shouldKeepTopLevelStart =
        anyTripStarted !== undefined ||
        anyManualChecked ||
        (nextTripsByRange === undefined && Object.keys(current.acquiredByKey).length > 0);

      const {
        listStartedAt: _listStartedAt,
        eatenBeforeStartKeys: _eatenBeforeStartKeys,
        countedManualEntryIds: _countedManualEntryIds,
        ...rest
      } = current;
      void _listStartedAt;
      void _eatenBeforeStartKeys;
      void _countedManualEntryIds;

      const updatedRecord: ShoppingListRecord = {
        ...rest,
        ...(shouldKeepTopLevelStart ? { listStartedAt: anyTripStarted ?? current.listStartedAt } : {}),
        ...(nextTripsByRange !== undefined ? { tripsByRange: nextTripsByRange } : {}),
        manualItems: nextManualItems,
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    setDateRange: async (
      weekKey: DateKey,
      rangeStart: DateKey,
      rangeEnd: DateKey,
      carryContext?: ShoppingRangeCarryContext,
    ): Promise<boolean> => {
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const parsedStart = DateKeySchema.safeParse(rangeStart);
      const parsedEnd = DateKeySchema.safeParse(rangeEnd);
      if (!normalizedWeekKey || !parsedStart.success || !parsedEnd.success) return false;
      if (parsedStart.data > parsedEnd.data) return false;

      if (!snapshot.hydrated) await hydrate();
      const nowIso = getNowIso();
      const newStart = parsedStart.data;
      const newEnd = parsedEnd.data;
      const newRangeKey = makeShoppingRangeKey(newStart, newEnd);
      const current = getOrCreateWeekRecord(snapshot.listsByWeek, normalizedWeekKey, nowIso);
      const existingTrips = current.tripsByRange ?? {};
      const hasStartedTrips = Object.values(existingTrips).some((trip) => Boolean(trip.listStartedAt));

      if (carryContext !== undefined || hasStartedTrips) {
        const { overlappingTripKeys, carriedTrip } = computeRangeCarryOver({
          plan: carryContext?.plan ?? null,
          entries: carryContext?.entries ?? [],
          tripsByRange: existingTrips,
          targetRangeStart: newStart,
          targetRangeEnd: newEnd,
          nowIso,
        });

        if (carriedTrip !== null) {
          const nextTripsByRange: Record<string, ShoppingTripRecord> = { ...existingTrips };
          for (const key of overlappingTripKeys) {
            delete nextTripsByRange[key];
          }
          nextTripsByRange[newRangeKey] = carriedTrip;

          const updatedRecord: ShoppingListRecord = {
            ...current,
            rangeStart: newStart,
            rangeEnd: newEnd,
            listStartedAt: carriedTrip.listStartedAt,
            acquiredByKey: carriedTrip.acquiredByKey,
            tripsByRange: nextTripsByRange,
            updatedAt: nowIso,
          };
          await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
          return true;
        }
      }

      const updatedRecord: ShoppingListRecord = {
        ...current,
        rangeStart: newStart,
        rangeEnd: newEnd,
        updatedAt: nowIso,
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
      return true;
    },
    setAisleOverride: async (overrideKey: string, aisle: ShoppingAisle): Promise<void> => {
      const trimmedKey = overrideKey.trim();
      const parsedAisle = ShoppingAisleSchema.safeParse(aisle);
      if (!trimmedKey || !parsedAisle.success) return;

      if (!snapshot.hydrated) await hydrate();
      if (
        Object.hasOwn(snapshot.aisleOverridesByKey, trimmedKey) &&
        snapshot.aisleOverridesByKey[trimmedKey] === parsedAisle.data
      ) {
        return;
      }

      await persist(snapshot.listsByWeek, {
        ...snapshot.aisleOverridesByKey,
        [trimmedKey]: parsedAisle.data,
      });
    },
    resetWeekList: async (weekKey: DateKey): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      if (!normalizedWeekKey) return;

      const current = Object.hasOwn(snapshot.listsByWeek, normalizedWeekKey)
        ? snapshot.listsByWeek[normalizedWeekKey]
        : undefined;
      if (!current) return;

      const {
        rangeStart: _rangeStart,
        rangeEnd: _rangeEnd,
        listStartedAt: _listStartedAt,
        eatenBeforeStartKeys: _eatenBeforeStartKeys,
        countedManualEntryIds: _countedManualEntryIds,
        tripsByRange: _tripsByRange,
        ...rest
      } = current;
      void _rangeStart;
      void _rangeEnd;
      void _listStartedAt;
      void _eatenBeforeStartKeys;
      void _countedManualEntryIds;
      void _tripsByRange;

      const updatedRecord: ShoppingListRecord = {
        ...rest,
        acquiredByKey: {},
        manualItems: current.manualItems.map((item) => (item.checked ? { ...item, checked: false } : item)),
        updatedAt: getNowIso(),
      };
      await persist({ ...snapshot.listsByWeek, [normalizedWeekKey]: updatedRecord }, snapshot.aisleOverridesByKey);
    },
    clear: async (clearOptions?: { throwOnError?: boolean }): Promise<void> => {
      clearedBeforeHydrate = true;
      loadFailed = false;
      snapshot = {
        hydrated: true,
        listsByWeek: {},
        aisleOverridesByKey: {},
      };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(SHOPPING_LIST_STORAGE_KEY);
        } else {
          await storage.setItem(SHOPPING_LIST_STORAGE_KEY, JSON.stringify(createEmptyPersistedPayload()));
        }
      } catch (err) {
        if (clearOptions?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
