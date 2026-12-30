import {
  DateKeySchema,
  getWeekStartDateKey,
  sumMacros,
  WeekPlanSchema,
  type DateKey,
  type FoodEntry,
  type Hour,
  type WeekPlan,
  type WeekPlanDayOverride,
  type WeekPlanMealItemSnapshot,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";

export const WEEK_PLAN_STORAGE_KEY = "diana.weekPlans.v1";

export type AppliedEntryFingerprint = {
  id: string;
  totalGrams: number;
  kcal: number;
  date: DateKey;
  hour: Hour;
};

export type WeekPlanUndoToken = {
  weekKey: DateKey;
  appliedAt: string;
  addedEntryIds: string[];
  removedEntries: FoodEntry[];
  appliedFingerprints?: AppliedEntryFingerprint[];
  previousPlan: WeekPlan | null;
};

export type WeekPlanStoreSnapshot = {
  hydrated: boolean;
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  lastApplyUndo: WeekPlanUndoToken | null;
  mutationVersion: number;
};

export type WeekPlanStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

type PersistedWeekPlansPayload = {
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
};

function createEmptyPersistedPayload(): PersistedWeekPlansPayload {
  return {
    plans: {},
    drafts: {},
  };
}

function parseWeekPlanRecord(raw: unknown): Record<DateKey, WeekPlan> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<DateKey, WeekPlan> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsedKey = DateKeySchema.safeParse(key);
    if (!parsedKey.success) continue;
    const parsedPlan = WeekPlanSchema.safeParse(value);
    if (!parsedPlan.success) continue;
    if (parsedPlan.data.weekKey !== parsedKey.data) continue;
    result[parsedKey.data] = parsedPlan.data;
  }
  return result;
}

/**
 * Parses persisted week plans defensively per week entry so a single malformed plan or draft
 * never wipes the rest of the user's weekly plans.
 */
function parsePersistedWeekPlans(raw: string | null): PersistedWeekPlansPayload {
  if (!raw) return createEmptyPersistedPayload();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return createEmptyPersistedPayload();
    }
    const obj = parsed as Record<string, unknown>;
    return {
      plans: parseWeekPlanRecord(obj.plans),
      drafts: parseWeekPlanRecord(obj.drafts),
    };
  } catch {
    return createEmptyPersistedPayload();
  }
}

function stripDraftFlag(plan: WeekPlan): WeekPlan {
  const { isDraft: _isDraft, pendingManualReplacements: _pending, ...rest } = plan;
  void _isDraft;
  void _pending;
  return rest;
}

function normalizeWeekKey(weekKey: DateKey): DateKey | null {
  const parsed = DateKeySchema.safeParse(weekKey);
  if (!parsed.success) return null;
  return getWeekStartDateKey(parsed.data);
}

function foodEntryToMealItemSnapshot(entry: FoodEntry): WeekPlanMealItemSnapshot {
  return {
    foodId: entry.foodId,
    name: entry.name,
    ...(entry.brand !== undefined ? { brand: entry.brand } : {}),
    source: entry.source,
    servingId: entry.servingId,
    servingLabel: entry.servingLabel,
    servingGrams: entry.servingGrams,
    amount: entry.amount,
    totalGrams: entry.totalGrams,
    kcal: entry.kcal,
    protein: entry.protein,
    fat: entry.fat,
    carbs: entry.carbs,
    ...(entry.fiber !== undefined ? { fiber: entry.fiber } : {}),
    ...(entry.sugars !== undefined ? { sugars: entry.sugars } : {}),
    ...(entry.saturatedFat !== undefined ? { saturatedFat: entry.saturatedFat } : {}),
    ...(entry.salt !== undefined ? { salt: entry.salt } : {}),
    ...(entry.alcohol !== undefined ? { alcohol: entry.alcohol } : {}),
    ...(entry.glycemicIndex !== undefined ? { glycemicIndex: entry.glycemicIndex } : {}),
    ...(entry.novaGroup !== undefined ? { novaGroup: entry.novaGroup } : {}),
    ...(entry.allergens !== undefined ? { allergens: [...entry.allergens] } : {}),
    ...(entry.traces !== undefined ? { traces: [...entry.traces] } : {}),
    ...(entry.dietaryTags !== undefined ? { dietaryTags: [...entry.dietaryTags] } : {}),
    ...(entry.ingredientMetadataSource !== undefined
      ? { ingredientMetadataSource: entry.ingredientMetadataSource }
      : {}),
    ...(entry.aiRecognized !== undefined ? { aiRecognized: entry.aiRecognized } : {}),
  };
}

function buildHandEditedMealTitle(entries: readonly FoodEntry[], fallbackLabel: string): string {
  const labeled = entries.find((e) => e.mealLabel && e.mealLabel.trim().length > 0);
  if (labeled?.mealLabel) return labeled.mealLabel.trim();
  const distinctNames: string[] = [];
  for (const entry of entries) {
    if (!distinctNames.includes(entry.name)) {
      distinctNames.push(entry.name);
    }
    if (distinctNames.length >= 2) break;
  }
  return distinctNames.join(" + ") || fallbackLabel;
}

function applySlotSkipToPlan(plan: WeekPlan, slotId: string, dateKey: DateKey, nowIso: string): WeekPlan | null {
  const targetSlot = plan.slots.find((slot) => slot.id === slotId);
  if (!targetSlot) return null;
  if (targetSlot.overrides[dateKey]?.kind === "skip") return null;

  const updatedPlan: WeekPlan = {
    ...plan,
    updatedAt: nowIso,
    slots: plan.slots.map((slot) => {
      if (slot.id !== slotId) return slot;
      return {
        ...slot,
        overrides: {
          ...slot.overrides,
          [dateKey]: { kind: "skip" },
        },
      };
    }),
  };
  const parsed = WeekPlanSchema.safeParse(updatedPlan);
  return parsed.success ? parsed.data : null;
}

function clearSlotSkipOnPlan(plan: WeekPlan, slotId: string, dateKey: DateKey, nowIso: string): WeekPlan | null {
  const targetSlot = plan.slots.find((slot) => slot.id === slotId);
  if (!targetSlot) return null;
  if (targetSlot.overrides[dateKey]?.kind !== "skip") return null;

  const updatedPlan: WeekPlan = {
    ...plan,
    updatedAt: nowIso,
    slots: plan.slots.map((slot) => {
      if (slot.id !== slotId) return slot;
      const nextOverrides = { ...slot.overrides };
      delete nextOverrides[dateKey];
      return {
        ...slot,
        overrides: nextOverrides,
      };
    }),
  };
  const parsed = WeekPlanSchema.safeParse(updatedPlan);
  return parsed.success ? parsed.data : null;
}

function applySlotHandEditToPlan(
  plan: WeekPlan,
  slotId: string,
  dateKey: DateKey,
  entries: readonly FoodEntry[],
  nowIso: string,
): WeekPlan | null {
  if (entries.length === 0) return null;
  const targetSlot = plan.slots.find((slot) => slot.id === slotId);
  if (!targetSlot) return null;

  const items = entries.map(foodEntryToMealItemSnapshot);
  const totals = sumMacros(items);
  const meal: WeekPlanMealSnapshot = {
    id: `hand-edit:${dateKey}:${slotId}`,
    title: buildHandEditedMealTitle(entries, targetSlot.label),
    sourceKind: "logged-meal",
    items,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };

  const updatedPlan: WeekPlan = {
    ...plan,
    updatedAt: nowIso,
    slots: plan.slots.map((slot) => {
      if (slot.id !== slotId) return slot;
      return {
        ...slot,
        overrides: {
          ...slot.overrides,
          [dateKey]: {
            kind: "replace",
            meal,
            handEdited: true,
            locked: true,
          },
        },
      };
    }),
  };
  const parsed = WeekPlanSchema.safeParse(updatedPlan);
  return parsed.success ? parsed.data : null;
}

function restoreSlotOverrideOnPlan(
  plan: WeekPlan,
  slotId: string,
  dateKey: DateKey,
  previousOverride: WeekPlanDayOverride | undefined,
  nowIso: string,
): WeekPlan | null {
  const targetSlot = plan.slots.find((slot) => slot.id === slotId);
  if (!targetSlot) return null;

  const updatedPlan: WeekPlan = {
    ...plan,
    updatedAt: nowIso,
    slots: plan.slots.map((slot) => {
      if (slot.id !== slotId) return slot;
      const nextOverrides = { ...slot.overrides };
      if (previousOverride === undefined) {
        delete nextOverrides[dateKey];
      } else {
        nextOverrides[dateKey] = previousOverride;
      }
      return {
        ...slot,
        overrides: nextOverrides,
      };
    }),
  };
  const parsed = WeekPlanSchema.safeParse(updatedPlan);
  return parsed.success ? parsed.data : null;
}

type DeletedOverrideSnapshot = {
  hadLiveSlot: boolean;
  live?: WeekPlanDayOverride;
  hadDraftSlot: boolean;
  draft?: WeekPlanDayOverride;
};

export function createWeekPlanStore(storage: WeekPlanStorageLike) {
  let snapshot: WeekPlanStoreSnapshot = {
    hydrated: false,
    plans: {},
    drafts: {},
    lastApplyUndo: null,
    mutationVersion: 0,
  };
  let hydratePromise: Promise<void> | null = null;
  let clearedBeforeHydrate = false;
  let loadFailed = false;
  const listeners = new Set<() => void>();
  const deletedOverrideSnapshots = new Map<string, DeletedOverrideSnapshot>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function invalidateUndoOnExternalMutation() {
    if (snapshot.lastApplyUndo === null) return;
    snapshot = {
      ...snapshot,
      lastApplyUndo: null,
      mutationVersion: snapshot.mutationVersion + 1,
    };
    emit();
  }

  async function persist(
    nextPlans: Record<DateKey, WeekPlan>,
    nextDrafts: Record<DateKey, WeekPlan>,
    nextUndo: WeekPlanUndoToken | null = snapshot.lastApplyUndo,
  ): Promise<void> {
    snapshot = {
      hydrated: true,
      plans: nextPlans,
      drafts: nextDrafts,
      lastApplyUndo: nextUndo,
      mutationVersion: snapshot.mutationVersion + 1,
    };
    emit();
    if (loadFailed) return;
    const payload: PersistedWeekPlansPayload = {
      plans: nextPlans,
      drafts: nextDrafts,
    };
    try {
      await storage.setItem(WEEK_PLAN_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Persistence errors should not block UI state updates.
    }
  }

  async function hydrate(): Promise<void> {
    if (clearedBeforeHydrate || snapshot.hydrated) return;
    if (hydratePromise) return hydratePromise;
    hydratePromise = (async () => {
      let persisted = createEmptyPersistedPayload();
      try {
        persisted = parsePersistedWeekPlans(await storage.getItem(WEEK_PLAN_STORAGE_KEY));
        loadFailed = false;
      } catch {
        loadFailed = true;
        persisted = createEmptyPersistedPayload();
      }
      if (clearedBeforeHydrate) return;
      snapshot = {
        hydrated: true,
        plans: persisted.plans,
        drafts: persisted.drafts,
        lastApplyUndo: snapshot.lastApplyUndo,
        mutationVersion: snapshot.mutationVersion,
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
    getSnapshot: (): WeekPlanStoreSnapshot => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    saveDraft: async (draft: WeekPlan): Promise<boolean> => {
      const parsed = WeekPlanSchema.safeParse({
        ...draft,
        isDraft: true,
      });
      if (!parsed.success) return false;
      if (!snapshot.hydrated) await hydrate();
      const nextDrafts: Record<DateKey, WeekPlan> = {
        ...snapshot.drafts,
        [parsed.data.weekKey]: parsed.data,
      };
      await persist(snapshot.plans, nextDrafts);
      return true;
    },
    discardDraft: async (weekKey: DateKey): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized || !(normalized in snapshot.drafts)) return;
      const nextDrafts: Record<DateKey, WeekPlan> = { ...snapshot.drafts };
      delete nextDrafts[normalized];
      await persist(snapshot.plans, nextDrafts);
    },
    commitPlan: async (plan: WeekPlan, undoToken: WeekPlanUndoToken | null): Promise<boolean> => {
      const parsed = WeekPlanSchema.safeParse(stripDraftFlag(plan));
      if (!parsed.success) return false;
      if (!snapshot.hydrated) await hydrate();
      const nextPlans: Record<DateKey, WeekPlan> = {
        ...snapshot.plans,
        [parsed.data.weekKey]: parsed.data,
      };
      const nextDrafts: Record<DateKey, WeekPlan> = { ...snapshot.drafts };
      delete nextDrafts[parsed.data.weekKey];
      await persist(nextPlans, nextDrafts, undoToken);
      return true;
    },
    updateLivePlan: async (plan: WeekPlan): Promise<boolean> => {
      const parsed = WeekPlanSchema.safeParse(stripDraftFlag(plan));
      if (!parsed.success) return false;
      if (!snapshot.hydrated) await hydrate();
      const nextPlans: Record<DateKey, WeekPlan> = {
        ...snapshot.plans,
        [parsed.data.weekKey]: parsed.data,
      };
      await persist(nextPlans, snapshot.drafts);
      return true;
    },
    removeLivePlan: async (weekKey: DateKey): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized || !(normalized in snapshot.plans)) return;
      const nextPlans: Record<DateKey, WeekPlan> = { ...snapshot.plans };
      delete nextPlans[normalized];
      await persist(nextPlans, snapshot.drafts);
    },
    recordPlanSlotSkip: async (
      weekKey: DateKey,
      slotId: string,
      dateKey: DateKey,
      options?: { captureUndoSnapshot?: boolean },
    ): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const parsedDateKey = DateKeySchema.safeParse(dateKey);
      if (!normalizedWeekKey || !parsedDateKey.success) {
        invalidateUndoOnExternalMutation();
        return;
      }

      const nowIso = new Date().toISOString();
      const livePlan = snapshot.plans[normalizedWeekKey];
      const draftPlan = snapshot.drafts[normalizedWeekKey];
      const updatedLive = livePlan ? applySlotSkipToPlan(livePlan, slotId, parsedDateKey.data, nowIso) : null;
      const updatedDraft = draftPlan ? applySlotSkipToPlan(draftPlan, slotId, parsedDateKey.data, nowIso) : null;
      if (!updatedLive && !updatedDraft) {
        invalidateUndoOnExternalMutation();
        return;
      }

      if (options?.captureUndoSnapshot) {
        const snapshotKey = `${normalizedWeekKey}|${slotId}|${parsedDateKey.data}`;
        const liveSlot = livePlan?.slots.find((slot) => slot.id === slotId);
        const draftSlot = draftPlan?.slots.find((slot) => slot.id === slotId);
        deletedOverrideSnapshots.set(snapshotKey, {
          hadLiveSlot: Boolean(liveSlot),
          live: liveSlot?.overrides[parsedDateKey.data],
          hadDraftSlot: Boolean(draftSlot),
          draft: draftSlot?.overrides[parsedDateKey.data],
        });
      }

      const nextPlans = updatedLive ? { ...snapshot.plans, [normalizedWeekKey]: updatedLive } : snapshot.plans;
      const nextDrafts = updatedDraft ? { ...snapshot.drafts, [normalizedWeekKey]: updatedDraft } : snapshot.drafts;
      await persist(nextPlans, nextDrafts, null);
    },
    clearPlanSlotSkip: async (weekKey: DateKey, slotId: string, dateKey: DateKey): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const parsedDateKey = DateKeySchema.safeParse(dateKey);
      if (!normalizedWeekKey || !parsedDateKey.success) return;

      const nowIso = new Date().toISOString();
      const livePlan = snapshot.plans[normalizedWeekKey];
      const draftPlan = snapshot.drafts[normalizedWeekKey];
      const updatedLive = livePlan ? clearSlotSkipOnPlan(livePlan, slotId, parsedDateKey.data, nowIso) : null;
      const updatedDraft = draftPlan ? clearSlotSkipOnPlan(draftPlan, slotId, parsedDateKey.data, nowIso) : null;
      if (!updatedLive && !updatedDraft) return;

      const nextPlans = updatedLive ? { ...snapshot.plans, [normalizedWeekKey]: updatedLive } : snapshot.plans;
      const nextDrafts = updatedDraft ? { ...snapshot.drafts, [normalizedWeekKey]: updatedDraft } : snapshot.drafts;
      await persist(nextPlans, nextDrafts, null);
    },
    recordPlanSlotHandEdit: async (
      weekKey: DateKey,
      slotId: string,
      dateKey: DateKey,
      remainingSlotEntries: readonly FoodEntry[],
      options?: { captureUndoSnapshot?: boolean },
    ): Promise<void> => {
      if (remainingSlotEntries.length === 0) return;
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const parsedDateKey = DateKeySchema.safeParse(dateKey);
      if (!normalizedWeekKey || !parsedDateKey.success) {
        invalidateUndoOnExternalMutation();
        return;
      }

      const nowIso = new Date().toISOString();
      const livePlan = snapshot.plans[normalizedWeekKey];
      const draftPlan = snapshot.drafts[normalizedWeekKey];
      const updatedLive = livePlan
        ? applySlotHandEditToPlan(livePlan, slotId, parsedDateKey.data, remainingSlotEntries, nowIso)
        : null;
      const updatedDraft = draftPlan
        ? applySlotHandEditToPlan(draftPlan, slotId, parsedDateKey.data, remainingSlotEntries, nowIso)
        : null;
      if (!updatedLive && !updatedDraft) {
        invalidateUndoOnExternalMutation();
        return;
      }

      if (options?.captureUndoSnapshot) {
        const snapshotKey = `${normalizedWeekKey}|${slotId}|${parsedDateKey.data}`;
        const liveSlot = livePlan?.slots.find((slot) => slot.id === slotId);
        const draftSlot = draftPlan?.slots.find((slot) => slot.id === slotId);
        deletedOverrideSnapshots.set(snapshotKey, {
          hadLiveSlot: Boolean(liveSlot),
          live: liveSlot?.overrides[parsedDateKey.data],
          hadDraftSlot: Boolean(draftSlot),
          draft: draftSlot?.overrides[parsedDateKey.data],
        });
      }

      const nextPlans = updatedLive ? { ...snapshot.plans, [normalizedWeekKey]: updatedLive } : snapshot.plans;
      const nextDrafts = updatedDraft ? { ...snapshot.drafts, [normalizedWeekKey]: updatedDraft } : snapshot.drafts;
      await persist(nextPlans, nextDrafts, null);
    },
    restorePlanSlotAfterEntryRestore: async (
      weekKey: DateKey,
      slotId: string,
      dateKey: DateKey,
      restoredSlotEntries: readonly FoodEntry[],
    ): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      const normalizedWeekKey = normalizeWeekKey(weekKey);
      const parsedDateKey = DateKeySchema.safeParse(dateKey);
      if (!normalizedWeekKey || !parsedDateKey.success) {
        invalidateUndoOnExternalMutation();
        return;
      }

      const snapshotKey = `${normalizedWeekKey}|${slotId}|${parsedDateKey.data}`;
      const captured = deletedOverrideSnapshots.get(snapshotKey);
      const nowIso = new Date().toISOString();
      const livePlan = snapshot.plans[normalizedWeekKey];
      const draftPlan = snapshot.drafts[normalizedWeekKey];

      let updatedLive: WeekPlan | null = null;
      let updatedDraft: WeekPlan | null = null;

      if (captured) {
        deletedOverrideSnapshots.delete(snapshotKey);
        if (livePlan && captured.hadLiveSlot) {
          updatedLive = restoreSlotOverrideOnPlan(livePlan, slotId, parsedDateKey.data, captured.live, nowIso);
        }
        if (draftPlan && captured.hadDraftSlot) {
          updatedDraft = restoreSlotOverrideOnPlan(draftPlan, slotId, parsedDateKey.data, captured.draft, nowIso);
        }
      } else if (restoredSlotEntries.length > 0) {
        if (livePlan) {
          const slot = livePlan.slots.find((s) => s.id === slotId);
          if (slot?.overrides[parsedDateKey.data]?.kind === "skip") {
            updatedLive = clearSlotSkipOnPlan(livePlan, slotId, parsedDateKey.data, nowIso);
          } else {
            updatedLive = applySlotHandEditToPlan(livePlan, slotId, parsedDateKey.data, restoredSlotEntries, nowIso);
          }
        }
        if (draftPlan) {
          const slot = draftPlan.slots.find((s) => s.id === slotId);
          if (slot?.overrides[parsedDateKey.data]?.kind === "skip") {
            updatedDraft = clearSlotSkipOnPlan(draftPlan, slotId, parsedDateKey.data, nowIso);
          } else {
            updatedDraft = applySlotHandEditToPlan(draftPlan, slotId, parsedDateKey.data, restoredSlotEntries, nowIso);
          }
        }
      }

      if (!updatedLive && !updatedDraft) {
        invalidateUndoOnExternalMutation();
        return;
      }

      const nextPlans = updatedLive ? { ...snapshot.plans, [normalizedWeekKey]: updatedLive } : snapshot.plans;
      const nextDrafts = updatedDraft ? { ...snapshot.drafts, [normalizedWeekKey]: updatedDraft } : snapshot.drafts;
      await persist(nextPlans, nextDrafts, null);
    },
    clearUndo: (): void => {
      if (snapshot.lastApplyUndo === null) return;
      snapshot = {
        ...snapshot,
        lastApplyUndo: null,
      };
      emit();
    },
    consumeUndo: (): WeekPlanUndoToken | null => {
      const token = snapshot.lastApplyUndo;
      if (token === null) return null;
      snapshot = {
        ...snapshot,
        lastApplyUndo: null,
      };
      emit();
      return token;
    },
    getLatestLivePlanBefore: (weekKey: DateKey): WeekPlan | null => {
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized) return null;
      let latest: WeekPlan | null = null;
      for (const plan of Object.values(snapshot.plans)) {
        if (plan.weekKey < normalized && (latest === null || plan.weekKey > latest.weekKey)) {
          latest = plan;
        }
      }
      return latest;
    },
    clear: async (clearOptions?: { throwOnError?: boolean }): Promise<void> => {
      clearedBeforeHydrate = true;
      loadFailed = false;
      deletedOverrideSnapshots.clear();
      snapshot = {
        hydrated: true,
        plans: {},
        drafts: {},
        lastApplyUndo: null,
        mutationVersion: snapshot.mutationVersion + 1,
      };
      emit();
      try {
        if (storage.removeItem) {
          await storage.removeItem(WEEK_PLAN_STORAGE_KEY);
        } else {
          await storage.setItem(WEEK_PLAN_STORAGE_KEY, JSON.stringify(createEmptyPersistedPayload()));
        }
      } catch (err) {
        if (clearOptions?.throwOnError) {
          throw err;
        }
      }
    },
  };
}
