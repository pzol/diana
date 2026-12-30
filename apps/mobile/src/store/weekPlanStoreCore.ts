import {
  DateKeySchema,
  DeletedWeekPlanEntrySchema,
  getWeekStartDateKey,
  isDeletedPlanExpired,
  sumMacros,
  WeekPlanSchema,
  type DateKey,
  type DeletedWeekPlanEntry,
  type DeletedWeekPlanReason,
  type FoodEntry,
  type Hour,
  type WeekPlan,
  type WeekPlanDayOverride,
  type WeekPlanMealItemSnapshot,
  type WeekPlanMealSnapshot,
  type WeekPlanSlot,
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
  committedDraft?: WeekPlan;
  replacedDeletedId?: string;
};

export type WeekPlanStoreSnapshot = {
  hydrated: boolean;
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  deletedPlans: DeletedWeekPlanEntry[];
  hasSeenPostCommitOnboarding: boolean;
  lastApplyUndo: WeekPlanUndoToken | null;
  mutationVersion: number;
};

export type RestoreDeletedPlanResult =
  { status: "restored"; plan: WeekPlan } | { status: "conflict"; existingWeekKey: DateKey } | { status: "not-found" };

export type WeekPlanStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?(key: string): Promise<void>;
};

export type CreateWeekPlanStoreOptions = {
  now?: () => string;
};

type PersistedWeekPlansPayload = {
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  deletedPlans: DeletedWeekPlanEntry[];
  hasSeenPostCommitOnboarding: boolean;
};

function createEmptyPersistedPayload(): PersistedWeekPlansPayload {
  return {
    plans: {},
    drafts: {},
    deletedPlans: [],
    hasSeenPostCommitOnboarding: false,
  };
}

function pruneDeletedPlans(entries: readonly DeletedWeekPlanEntry[], nowIso: string): DeletedWeekPlanEntry[] {
  return entries.filter((entry) => !isDeletedPlanExpired(entry, nowIso));
}

function parseDeletedPlansList(raw: unknown, nowIso: string): DeletedWeekPlanEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: DeletedWeekPlanEntry[] = [];
  for (const item of raw) {
    const parsed = DeletedWeekPlanEntrySchema.safeParse(item);
    if (!parsed.success) continue;
    if (isDeletedPlanExpired(parsed.data, nowIso)) continue;
    result.push(parsed.data);
  }
  return result;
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
function parsePersistedWeekPlans(raw: string | null, nowIso: string): PersistedWeekPlansPayload {
  if (!raw) return createEmptyPersistedPayload();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return createEmptyPersistedPayload();
    }
    const obj = parsed as Record<string, unknown>;
    const plans = parseWeekPlanRecord(obj.plans);
    const drafts = parseWeekPlanRecord(obj.drafts);
    const deletedPlans = parseDeletedPlansList(obj.deletedPlans, nowIso);
    const hasSeenPostCommitOnboarding =
      typeof obj.hasSeenPostCommitOnboarding === "boolean"
        ? obj.hasSeenPostCommitOnboarding
        : Object.keys(plans).length > 0;
    return {
      plans,
      drafts,
      deletedPlans,
      hasSeenPostCommitOnboarding,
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

function cloneMealItemSnapshot(item: WeekPlanMealItemSnapshot): WeekPlanMealItemSnapshot {
  return {
    ...item,
    ...(item.allergens !== undefined ? { allergens: [...item.allergens] } : {}),
    ...(item.traces !== undefined ? { traces: [...item.traces] } : {}),
    ...(item.dietaryTags !== undefined ? { dietaryTags: [...item.dietaryTags] } : {}),
  };
}

function cloneMealSnapshot(meal: WeekPlanMealSnapshot): WeekPlanMealSnapshot {
  return {
    ...meal,
    items: meal.items.map(cloneMealItemSnapshot),
  };
}

function cloneDayOverride(override: WeekPlanDayOverride): WeekPlanDayOverride {
  switch (override.kind) {
    case "skip":
      return override.preAdd !== undefined ? { kind: "skip", preAdd: override.preAdd } : { kind: "skip" };
    case "replace":
      return {
        ...override,
        meal: cloneMealSnapshot(override.meal),
        ...(override.scaledItems !== undefined ? { scaledItems: override.scaledItems.map(cloneMealItemSnapshot) } : {}),
      };
    case "scale":
      return {
        ...override,
        scaledItems: override.scaledItems.map(cloneMealItemSnapshot),
      };
  }
}

function cloneSlots(slots: readonly WeekPlanSlot[]): WeekPlanSlot[] {
  return slots.map((slot) => {
    const clonedOverrides: Record<DateKey, WeekPlanDayOverride> = {};
    for (const [dateKey, override] of Object.entries(slot.overrides)) {
      clonedOverrides[dateKey] = cloneDayOverride(override);
    }
    return {
      ...slot,
      rules: slot.rules.map((rule) => ({
        id: rule.id,
        meal: cloneMealSnapshot(rule.meal),
        days: [...rule.days],
      })),
      overrides: clonedOverrides,
    };
  });
}

function stampPreAddOnOverrides(plan: WeekPlan): WeekPlan {
  let anyChanged = false;
  const nextSlots = plan.slots.map((slot) => {
    const entries = Object.entries(slot.overrides);
    if (entries.length === 0) return slot;
    let slotChanged = false;
    const nextOverrides: Record<DateKey, WeekPlanDayOverride> = {};
    for (const [dateKey, override] of entries) {
      if (override.preAdd === true || override.preAdd === false) {
        nextOverrides[dateKey] = override;
      } else {
        slotChanged = true;
        nextOverrides[dateKey] = { ...override, preAdd: true };
      }
    }
    if (!slotChanged) return slot;
    anyChanged = true;
    return {
      ...slot,
      overrides: nextOverrides,
    };
  });
  return anyChanged ? { ...plan, slots: nextSlots } : plan;
}

function applyPlanTitle(plan: WeekPlan, trimmedTitle: string, nowIso: string): WeekPlan | null {
  const { title: _oldTitle, ...rest } = plan;
  void _oldTitle;
  const candidate: WeekPlan = {
    ...rest,
    ...(trimmedTitle.length > 0 ? { title: trimmedTitle.slice(0, 80) } : {}),
    updatedAt: nowIso,
  };
  const parsed = WeekPlanSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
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

export function createWeekPlanStore(storage: WeekPlanStorageLike, options?: CreateWeekPlanStoreOptions) {
  const getNowIso = options?.now ?? (() => new Date().toISOString());
  let deletedIdCounter = 0;

  let snapshot: WeekPlanStoreSnapshot = {
    hydrated: false,
    plans: {},
    drafts: {},
    deletedPlans: [],
    hasSeenPostCommitOnboarding: false,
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

  function makeDeletedEntry(plan: WeekPlan, reason: DeletedWeekPlanReason, nowIso: string): DeletedWeekPlanEntry {
    const ts = Date.parse(nowIso);
    const stamp = Number.isFinite(ts) ? ts : Date.now();
    deletedIdCounter += 1;
    return {
      id: `del:${stamp}:${deletedIdCounter}`,
      plan,
      deletedAt: nowIso,
      reason,
    };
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
    extra?: {
      deletedPlans?: DeletedWeekPlanEntry[];
      hasSeenPostCommitOnboarding?: boolean;
    },
  ): Promise<void> {
    const nowIso = getNowIso();
    const prunedDeleted = pruneDeletedPlans(extra?.deletedPlans ?? snapshot.deletedPlans, nowIso);
    const nextHasSeenOnboarding = extra?.hasSeenPostCommitOnboarding ?? snapshot.hasSeenPostCommitOnboarding;
    snapshot = {
      hydrated: true,
      plans: nextPlans,
      drafts: nextDrafts,
      deletedPlans: prunedDeleted,
      hasSeenPostCommitOnboarding: nextHasSeenOnboarding,
      lastApplyUndo: nextUndo,
      mutationVersion: snapshot.mutationVersion + 1,
    };
    emit();
    if (loadFailed) return;
    const payload: PersistedWeekPlansPayload = {
      plans: nextPlans,
      drafts: nextDrafts,
      deletedPlans: prunedDeleted,
      hasSeenPostCommitOnboarding: nextHasSeenOnboarding,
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
        persisted = parsePersistedWeekPlans(await storage.getItem(WEEK_PLAN_STORAGE_KEY), getNowIso());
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
        deletedPlans: persisted.deletedPlans,
        hasSeenPostCommitOnboarding: persisted.hasSeenPostCommitOnboarding,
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
    saveDraft: async (draft: WeekPlan, saveOptions?: { archiveExistingDraft?: boolean }): Promise<boolean> => {
      const parsed = WeekPlanSchema.safeParse({
        ...draft,
        isDraft: true,
      });
      if (!parsed.success) return false;
      if (!snapshot.hydrated) await hydrate();
      const existingDraft = snapshot.drafts[parsed.data.weekKey];
      const nextDeletedPlans =
        saveOptions?.archiveExistingDraft === true && existingDraft
          ? [makeDeletedEntry(existingDraft, "replaced", getNowIso()), ...snapshot.deletedPlans]
          : snapshot.deletedPlans;
      const nextDrafts: Record<DateKey, WeekPlan> = {
        ...snapshot.drafts,
        [parsed.data.weekKey]: parsed.data,
      };
      await persist(snapshot.plans, nextDrafts, snapshot.lastApplyUndo, { deletedPlans: nextDeletedPlans });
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
      const stampedPlan = stampPreAddOnOverrides(stripDraftFlag(plan));
      const parsed = WeekPlanSchema.safeParse({
        ...stampedPlan,
        committedSlots: cloneSlots(stampedPlan.slots),
      });
      if (!parsed.success) return false;
      if (!snapshot.hydrated) await hydrate();
      const wk = parsed.data.weekKey;
      const previousPlan = snapshot.plans[wk];
      const existingDraft = snapshot.drafts[wk];
      const nowIso = getNowIso();
      const replacedEntry = previousPlan ? makeDeletedEntry(previousPlan, "replaced", nowIso) : null;
      const nextDeletedPlans = replacedEntry ? [replacedEntry, ...snapshot.deletedPlans] : snapshot.deletedPlans;
      const nextPlans: Record<DateKey, WeekPlan> = {
        ...snapshot.plans,
        [wk]: parsed.data,
      };
      const nextDrafts: Record<DateKey, WeekPlan> = { ...snapshot.drafts };
      delete nextDrafts[wk];

      let nextUndo: WeekPlanUndoToken | null = undoToken;
      if (undoToken !== null) {
        const draftToRestore =
          undoToken.committedDraft ?? existingDraft ?? (plan.isDraft === true ? { ...plan, isDraft: true } : undefined);
        nextUndo = {
          ...undoToken,
          ...(draftToRestore !== undefined ? { committedDraft: draftToRestore } : {}),
          ...(replacedEntry !== null ? { replacedDeletedId: replacedEntry.id } : {}),
        };
      }

      await persist(nextPlans, nextDrafts, nextUndo, { deletedPlans: nextDeletedPlans });
      return true;
    },
    undoLastApply: async (): Promise<WeekPlanUndoToken | null> => {
      if (!snapshot.hydrated) await hydrate();
      const token = snapshot.lastApplyUndo;
      if (token === null) return null;
      const wk = normalizeWeekKey(token.weekKey);
      if (!wk) return null;

      const nextPlans: Record<DateKey, WeekPlan> = { ...snapshot.plans };
      if (token.previousPlan) {
        nextPlans[wk] = token.previousPlan;
      } else {
        delete nextPlans[wk];
      }

      const nextDrafts: Record<DateKey, WeekPlan> = { ...snapshot.drafts };
      if (token.committedDraft) {
        const parsedDraft = WeekPlanSchema.safeParse({
          ...token.committedDraft,
          isDraft: true,
        });
        if (parsedDraft.success) {
          nextDrafts[wk] = parsedDraft.data;
        }
      }

      const nextDeletedPlans = token.replacedDeletedId
        ? snapshot.deletedPlans.filter((entry) => entry.id !== token.replacedDeletedId)
        : snapshot.deletedPlans;

      await persist(nextPlans, nextDrafts, null, { deletedPlans: nextDeletedPlans });
      return token;
    },
    markPostCommitOnboardingSeen: async (): Promise<void> => {
      if (!snapshot.hydrated) await hydrate();
      if (snapshot.hasSeenPostCommitOnboarding) return;
      await persist(snapshot.plans, snapshot.drafts, snapshot.lastApplyUndo, {
        hasSeenPostCommitOnboarding: true,
      });
    },
    renamePlan: async (weekKey: DateKey, title: string): Promise<boolean> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized) return false;
      const livePlan = snapshot.plans[normalized];
      const draftPlan = snapshot.drafts[normalized];
      if (!livePlan && !draftPlan) return false;

      const trimmed = title.trim();
      const nowIso = getNowIso();
      const updatedLive = livePlan ? applyPlanTitle(livePlan, trimmed, nowIso) : null;
      const updatedDraft = draftPlan ? applyPlanTitle(draftPlan, trimmed, nowIso) : null;
      if (!updatedLive && !updatedDraft) return false;

      const nextPlans = updatedLive ? { ...snapshot.plans, [normalized]: updatedLive } : snapshot.plans;
      const nextDrafts = updatedDraft ? { ...snapshot.drafts, [normalized]: updatedDraft } : snapshot.drafts;
      await persist(nextPlans, nextDrafts, null);
      return true;
    },
    removePlanFromFoodLog: async (weekKey: DateKey): Promise<WeekPlan | null> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized) return null;
      const livePlan = snapshot.plans[normalized];
      if (!livePlan) return null;

      const nowIso = getNowIso();
      const demoted = WeekPlanSchema.safeParse({
        ...livePlan,
        isDraft: true,
        updatedAt: nowIso,
      });
      if (!demoted.success) return null;

      const existingDraft = snapshot.drafts[normalized];
      const nextDeletedPlans = existingDraft
        ? [makeDeletedEntry(existingDraft, "replaced", nowIso), ...snapshot.deletedPlans]
        : snapshot.deletedPlans;

      const nextPlans: Record<DateKey, WeekPlan> = { ...snapshot.plans };
      delete nextPlans[normalized];
      const nextDrafts: Record<DateKey, WeekPlan> = {
        ...snapshot.drafts,
        [normalized]: demoted.data,
      };
      await persist(nextPlans, nextDrafts, null, { deletedPlans: nextDeletedPlans });
      return demoted.data;
    },
    deletePlan: async (
      weekKey: DateKey,
      deleteOptions?: { reason?: DeletedWeekPlanReason },
    ): Promise<DeletedWeekPlanEntry | null> => {
      if (!snapshot.hydrated) await hydrate();
      const normalized = normalizeWeekKey(weekKey);
      if (!normalized) return null;
      const livePlan = snapshot.plans[normalized];
      const draftPlan = snapshot.drafts[normalized];
      const archivedPlan = livePlan ?? draftPlan;
      if (!archivedPlan) return null;

      const nowIso = getNowIso();
      const reason = deleteOptions?.reason ?? "deleted";
      const primaryEntry = makeDeletedEntry(archivedPlan, reason, nowIso);
      const secondaryDraftEntry = livePlan && draftPlan ? makeDeletedEntry(draftPlan, reason, nowIso) : null;
      const nextPlans: Record<DateKey, WeekPlan> = { ...snapshot.plans };
      delete nextPlans[normalized];
      const nextDrafts: Record<DateKey, WeekPlan> = { ...snapshot.drafts };
      delete nextDrafts[normalized];
      const nextDeletedPlans = secondaryDraftEntry
        ? [primaryEntry, secondaryDraftEntry, ...snapshot.deletedPlans]
        : [primaryEntry, ...snapshot.deletedPlans];
      await persist(nextPlans, nextDrafts, null, { deletedPlans: nextDeletedPlans });
      return primaryEntry;
    },
    restoreDeletedPlan: async (
      deletedId: string,
      restoreOptions?: { overwriteTarget?: boolean },
    ): Promise<RestoreDeletedPlanResult> => {
      if (!snapshot.hydrated) await hydrate();
      const nowIso = getNowIso();
      const targetEntry = snapshot.deletedPlans.find((item) => item.id === deletedId);
      if (!targetEntry || isDeletedPlanExpired(targetEntry, nowIso)) {
        return { status: "not-found" };
      }

      const targetWeekKey = targetEntry.plan.weekKey;
      const existingLive = snapshot.plans[targetWeekKey];
      const existingDraft = snapshot.drafts[targetWeekKey];
      if ((existingLive || existingDraft) && !restoreOptions?.overwriteTarget) {
        return { status: "conflict", existingWeekKey: targetWeekKey };
      }

      const restoredParsed = WeekPlanSchema.safeParse({
        ...targetEntry.plan,
        isDraft: true,
        updatedAt: nowIso,
      });
      if (!restoredParsed.success) {
        return { status: "not-found" };
      }

      const nextPlans: Record<DateKey, WeekPlan> = { ...snapshot.plans };
      let nextDeletedPlans = snapshot.deletedPlans.filter((item) => item.id !== deletedId);
      if (restoreOptions?.overwriteTarget) {
        if (existingLive) {
          delete nextPlans[targetWeekKey];
          nextDeletedPlans = [makeDeletedEntry(existingLive, "replaced", nowIso), ...nextDeletedPlans];
        }
        if (existingDraft) {
          nextDeletedPlans = [makeDeletedEntry(existingDraft, "replaced", nowIso), ...nextDeletedPlans];
        }
      }

      const nextDrafts: Record<DateKey, WeekPlan> = {
        ...snapshot.drafts,
        [targetWeekKey]: restoredParsed.data,
      };
      await persist(nextPlans, nextDrafts, null, { deletedPlans: nextDeletedPlans });
      return { status: "restored", plan: restoredParsed.data };
    },
    undoDeletePlan: async (deletedId: string, wasLive: boolean): Promise<boolean> => {
      if (!snapshot.hydrated) await hydrate();
      const targetEntry = snapshot.deletedPlans.find((item) => item.id === deletedId);
      if (!targetEntry) return false;

      const nextDeletedPlans = snapshot.deletedPlans.filter((item) => item.id !== deletedId);
      if (wasLive) {
        const parsed = WeekPlanSchema.safeParse(stripDraftFlag(targetEntry.plan));
        if (!parsed.success) return false;
        const nextPlans: Record<DateKey, WeekPlan> = {
          ...snapshot.plans,
          [parsed.data.weekKey]: parsed.data,
        };
        await persist(nextPlans, snapshot.drafts, null, { deletedPlans: nextDeletedPlans });
        return true;
      }

      const parsed = WeekPlanSchema.safeParse({
        ...targetEntry.plan,
        isDraft: true,
      });
      if (!parsed.success) return false;
      const nextDrafts: Record<DateKey, WeekPlan> = {
        ...snapshot.drafts,
        [parsed.data.weekKey]: parsed.data,
      };
      await persist(snapshot.plans, nextDrafts, null, { deletedPlans: nextDeletedPlans });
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
    clear: async (clearOptions?: { throwOnError?: boolean }): Promise<void> => {
      clearedBeforeHydrate = true;
      loadFailed = false;
      deletedOverrideSnapshots.clear();
      snapshot = {
        hydrated: true,
        plans: {},
        drafts: {},
        deletedPlans: [],
        hasSeenPostCommitOnboarding: false,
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
