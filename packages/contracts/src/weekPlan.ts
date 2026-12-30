import { z } from "zod";
import { weekdayIndexFromDateKey } from "./dayBudgets";
import type { WeekdayIndex } from "./dayBudgets";
import {
  computeEntryNutrition,
  roundKcal,
  roundMacro,
  scaleExtendedNutrients,
  shiftDateKey,
  sumMacros,
} from "./nutrition";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import {
  AllergenIdSchema,
  DateKeySchema,
  DietaryTagSchema,
  FoodSourceSchema,
  GlycemicIndexSchema,
  HourSchema,
  IngredientMetadataSourceSchema,
  NovaGroupSchema,
} from "./schemas";
import type { DateKey, FoodEntry, FoodItem, Hour, Macros } from "./schemas";

// ---------------------------------------------------------------------------
// Schemas & Types
// ---------------------------------------------------------------------------

export const WeekdayIndexSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);

export const WeekPlanMealItemSnapshotSchema = z.object({
  foodId: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1).optional(),
  source: FoodSourceSchema,
  servingId: z.string().min(1),
  servingLabel: z.string().min(1),
  servingGrams: z.number().positive(),
  amount: z.number().positive(),
  totalGrams: z.number().positive(),
  kcal: z.number().min(0),
  protein: z.number().min(0),
  fat: z.number().min(0),
  carbs: z.number().min(0),
  fiber: z.number().min(0).optional(),
  sugars: z.number().min(0).optional(),
  saturatedFat: z.number().min(0).optional(),
  salt: z.number().min(0).optional(),
  alcohol: z.number().min(0).optional(),
  glycemicIndex: GlycemicIndexSchema.optional(),
  novaGroup: NovaGroupSchema.optional(),
  allergens: z.array(AllergenIdSchema).optional(),
  traces: z.array(AllergenIdSchema).optional(),
  dietaryTags: z.array(DietaryTagSchema).optional(),
  ingredientMetadataSource: IngredientMetadataSourceSchema.optional(),
  aiRecognized: z.boolean().optional(),
  /** True for discrete items (eggs, scoops, slices, packs) kept fixed/whole during scaling. */
  countable: z.boolean().optional(),
});
export type WeekPlanMealItemSnapshot = z.infer<typeof WeekPlanMealItemSnapshotSchema>;

export const WeekPlanMealSourceKindSchema = z.enum(["saved-meal", "frequent-meal", "recipe", "logged-meal", "starter"]);
export type WeekPlanMealSourceKind = z.infer<typeof WeekPlanMealSourceKindSchema>;

export const WeekPlanMealSnapshotSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  sourceKind: WeekPlanMealSourceKindSchema,
  sourceId: z.string().min(1).optional(),
  recipeServingsTotal: z.number().positive().optional(),
  recipePlannedServings: z.number().positive().optional(),
  items: z.array(WeekPlanMealItemSnapshotSchema).min(1),
  baseKcal: z.number().min(0),
  baseProtein: z.number().min(0),
  baseFat: z.number().min(0),
  baseCarbs: z.number().min(0),
});
export type WeekPlanMealSnapshot = z.infer<typeof WeekPlanMealSnapshotSchema>;

function deduplicateSortedDays(days: readonly WeekdayIndex[]): WeekdayIndex[] {
  return Array.from(new Set(days)).sort((a, b) => a - b) as WeekdayIndex[];
}

export const WeekPlanRepeatRuleSchema = z.object({
  id: z.string().min(1),
  meal: WeekPlanMealSnapshotSchema,
  days: z.array(WeekdayIndexSchema).transform((days) => deduplicateSortedDays(days)),
});
export type WeekPlanRepeatRule = z.infer<typeof WeekPlanRepeatRuleSchema>;

export const WeekPlanDayOverrideSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("replace"),
    meal: WeekPlanMealSnapshotSchema,
    scaleFactor: z.number().positive().optional(),
    scaledItems: z.array(WeekPlanMealItemSnapshotSchema).min(1).optional(),
    locked: z.boolean().optional(),
    handEdited: z.boolean().optional(),
    fromFitToGoal: z.boolean().optional(),
    preAdd: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("skip"),
    preAdd: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("scale"),
    sourceMealId: z.string().min(1).optional(),
    scaleFactor: z.number().positive(),
    scaledItems: z.array(WeekPlanMealItemSnapshotSchema).min(1),
    locked: z.boolean().optional(),
    handEdited: z.boolean().optional(),
    fromFitToGoal: z.boolean().optional(),
    preAdd: z.boolean().optional(),
  }),
]);
export type WeekPlanDayOverride = z.infer<typeof WeekPlanDayOverrideSchema>;

export const WeekPlanSlotSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    hour: HourSchema,
    lockedByDefault: z.boolean().optional(),
    optionalDays: z.boolean().optional(),
    rules: z.array(WeekPlanRepeatRuleSchema).max(7),
    overrides: z.record(DateKeySchema, WeekPlanDayOverrideSchema),
  })
  .refine(
    (slot) => {
      const seen = new Set<WeekdayIndex>();
      for (const rule of slot.rules) {
        for (const day of rule.days) {
          if (seen.has(day)) return false;
          seen.add(day);
        }
      }
      return true;
    },
    { message: "Slot repeat rules must have exclusive day ownership" },
  );
export type WeekPlanSlot = z.infer<typeof WeekPlanSlotSchema>;

export const WeekPlanManualReplacementSchema = z.object({
  date: DateKeySchema,
  slotId: z.string().min(1),
  hours: z.array(HourSchema).min(1),
});
export type WeekPlanManualReplacement = z.infer<typeof WeekPlanManualReplacementSchema>;

export const WeekPlanSchema = z.object({
  weekKey: DateKeySchema.refine((key) => weekdayIndexFromDateKey(key) === 0, {
    message: "weekKey must be a Monday date key",
  }),
  title: z.string().min(1).max(80).optional(),
  updatedAt: z.string().min(1),
  createdAt: z.string().min(1),
  isDraft: z.boolean().optional(),
  fittedTargetKcal: z.number().min(0).optional(),
  pendingManualReplacements: z.array(WeekPlanManualReplacementSchema).optional(),
  slots: z.array(WeekPlanSlotSchema),
  committedSlots: z.array(WeekPlanSlotSchema).optional(),
});
export type WeekPlan = z.infer<typeof WeekPlanSchema>;

export const DeletedWeekPlanReasonSchema = z.enum(["deleted", "replaced"]);
export type DeletedWeekPlanReason = z.infer<typeof DeletedWeekPlanReasonSchema>;

export const DeletedWeekPlanEntrySchema = z.object({
  id: z.string().min(1),
  plan: WeekPlanSchema,
  deletedAt: z.string().min(1),
  reason: DeletedWeekPlanReasonSchema,
});
export type DeletedWeekPlanEntry = z.infer<typeof DeletedWeekPlanEntrySchema>;

export const DELETED_WEEK_PLAN_TTL_DAYS = 7;

/** Returns true when a recently-deleted week plan has exceeded its retention TTL. */
export function isDeletedPlanExpired(
  entry: DeletedWeekPlanEntry,
  nowIso: string,
  ttlDays: number = DELETED_WEEK_PLAN_TTL_DAYS,
): boolean {
  const deletedMs = Date.parse(entry.deletedAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(deletedMs)) return true;
  if (!Number.isFinite(nowMs)) return false;
  const ttlMs = Math.max(0, ttlDays) * 24 * 60 * 60 * 1000;
  return nowMs - deletedMs >= ttlMs;
}

// ---------------------------------------------------------------------------
// Week Date Helpers
// ---------------------------------------------------------------------------

export type WeekDateKeys = readonly [DateKey, DateKey, DateKey, DateKey, DateKey, DateKey, DateKey];

const ALL_WEEKDAYS: readonly WeekdayIndex[] = [0, 1, 2, 3, 4, 5, 6];

/** Returns the Monday DateKey of the ISO week containing `dateKey`. */
export function getWeekStartDateKey(dateKey: DateKey): DateKey {
  const offset = weekdayIndexFromDateKey(dateKey);
  return offset === 0 ? dateKey : shiftDateKey(dateKey, -offset);
}

/** Returns all 7 DateKeys (Mon..Sun) for the week containing `weekKey`. */
export function getWeekDateKeys(weekKey: DateKey): WeekDateKeys {
  const monday = getWeekStartDateKey(weekKey);
  return [
    monday,
    shiftDateKey(monday, 1),
    shiftDateKey(monday, 2),
    shiftDateKey(monday, 3),
    shiftDateKey(monday, 4),
    shiftDateKey(monday, 5),
    shiftDateKey(monday, 6),
  ] as const;
}

// ---------------------------------------------------------------------------
// Plan Creation & Slot Day Ownership
// ---------------------------------------------------------------------------

/** Creates an empty week plan seeded with Breakfast (08:00, locked), Lunch (13:00), and Dinner (18:00). */
export function createEmptyWeekPlan(weekKey: DateKey, nowIso?: string): WeekPlan {
  const monday = getWeekStartDateKey(weekKey);
  const timestamp = nowIso ?? new Date().toISOString();
  return {
    weekKey: monday,
    createdAt: timestamp,
    updatedAt: timestamp,
    slots: [
      {
        id: "breakfast",
        label: "Breakfast",
        hour: 8,
        lockedByDefault: true,
        rules: [],
        overrides: {},
      },
      {
        id: "lunch",
        label: "Lunch",
        hour: 13,
        rules: [],
        overrides: {},
      },
      {
        id: "dinner",
        label: "Dinner",
        hour: 18,
        rules: [],
        overrides: {},
      },
    ],
  };
}

/**
 * Drops any `scale` override on a date whose current rule meal ID does not match
 * `override.sourceMealId`, or if the date no longer has a matching repeat rule.
 */
export function pruneStaleScaleOverrides(slot: WeekPlanSlot): WeekPlanSlot {
  let changed = false;
  const nextOverrides: Record<DateKey, WeekPlanDayOverride> = {};

  for (const [dateKey, override] of Object.entries(slot.overrides)) {
    if (override.kind === "scale") {
      const weekday = weekdayIndexFromDateKey(dateKey);
      const matchedRule = slot.rules.find((rule) => rule.days.includes(weekday));
      if (!matchedRule) {
        changed = true;
        continue;
      }
      if (override.sourceMealId !== undefined && override.sourceMealId !== matchedRule.meal.id) {
        changed = true;
        continue;
      }
    }
    nextOverrides[dateKey] = override;
  }

  if (!changed) return slot;
  return {
    ...slot,
    overrides: nextOverrides,
  };
}

/**
 * Sets the repeat days for `ruleId` within `slot`, enforcing exclusive day ownership
 * across up to 2 rules in the slot (any day assigned to `ruleId` is removed from other rules),
 * and prunes any stale `scale` overrides affected by the rule change.
 */
export function setSlotMealDays(slot: WeekPlanSlot, ruleId: string, days: readonly WeekdayIndex[]): WeekPlanSlot {
  const targetExists = slot.rules.some((rule) => rule.id === ruleId);
  if (!targetExists) return slot;

  const nextDays = deduplicateSortedDays(days);
  const nextDaysSet = new Set<WeekdayIndex>(nextDays);

  const updatedSlot: WeekPlanSlot = {
    ...slot,
    rules: slot.rules.map((rule) => {
      if (rule.id === ruleId) {
        return {
          ...rule,
          days: nextDays,
        };
      }
      return {
        ...rule,
        days: rule.days.filter((day) => !nextDaysSet.has(day)),
      };
    }),
  };

  return pruneStaleScaleOverrides(updatedSlot);
}

// ---------------------------------------------------------------------------
// Day Resolution
// ---------------------------------------------------------------------------

export type ResolvedWeekDayMealStatus = "planned" | "empty" | "skipped";

export type ResolvedWeekDayMeal = {
  slotId: string;
  label: string;
  hour: Hour;
  status: ResolvedWeekDayMealStatus;
  meal?: WeekPlanMealSnapshot;
  items?: WeekPlanMealItemSnapshot[];
  totals?: Macros;
  scaleFactor: number;
  isException: boolean;
  isLocked: boolean;
};

function scaleMealItemSnapshot(item: WeekPlanMealItemSnapshot, scaleFactor: number): WeekPlanMealItemSnapshot {
  const safeFactor = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  if (safeFactor === 1) return { ...item };

  const scaledExtended = scaleExtendedNutrients(item, safeFactor);
  return {
    ...item,
    amount: Math.max(0.01, roundMacro(item.amount * safeFactor)),
    totalGrams: Math.max(0.1, roundMacro(item.totalGrams * safeFactor)),
    kcal: roundKcal(item.kcal * safeFactor),
    protein: roundMacro(item.protein * safeFactor),
    fat: roundMacro(item.fat * safeFactor),
    carbs: roundMacro(item.carbs * safeFactor),
    ...(scaledExtended.fiber !== undefined ? { fiber: scaledExtended.fiber } : {}),
    ...(scaledExtended.sugars !== undefined ? { sugars: scaledExtended.sugars } : {}),
    ...(scaledExtended.saturatedFat !== undefined ? { saturatedFat: scaledExtended.saturatedFat } : {}),
    ...(scaledExtended.salt !== undefined ? { salt: scaledExtended.salt } : {}),
    ...(scaledExtended.alcohol !== undefined ? { alcohol: scaledExtended.alcohol } : {}),
  };
}

/** Resolves every slot in `plan` for a single `dateKey`. */
export function resolveWeekDayMeals(plan: WeekPlan, dateKey: DateKey): ResolvedWeekDayMeal[] {
  const weekday = weekdayIndexFromDateKey(dateKey);

  return plan.slots.map((slot): ResolvedWeekDayMeal => {
    const matchedRule = slot.rules.find((rule) => rule.days.includes(weekday));
    const override = slot.overrides[dateKey];

    if (override) {
      switch (override.kind) {
        case "skip": {
          return {
            slotId: slot.id,
            label: slot.label,
            hour: slot.hour,
            status: "skipped",
            scaleFactor: 1,
            isException: false,
            isLocked: false,
          };
        }
        case "replace": {
          const scaleFactor = override.scaleFactor ?? 1;
          const items =
            override.scaledItems !== undefined
              ? override.scaledItems.map((item) => ({ ...item }))
              : scaleFactor === 1
                ? override.meal.items.map((item) => ({ ...item }))
                : override.meal.items.map((item) => scaleMealItemSnapshot(item, scaleFactor));
          const isException = override.fromFitToGoal === true ? false : override.handEdited !== false;
          const isLocked = override.locked ?? Boolean(override.handEdited || slot.lockedByDefault);
          return {
            slotId: slot.id,
            label: slot.label,
            hour: slot.hour,
            status: "planned",
            meal: override.meal,
            items,
            totals: sumMacros(items),
            scaleFactor,
            isException,
            isLocked,
          };
        }
        case "scale": {
          if (!matchedRule) {
            return {
              slotId: slot.id,
              label: slot.label,
              hour: slot.hour,
              status: slot.optionalDays === true ? "skipped" : "empty",
              scaleFactor: 1,
              isException: false,
              isLocked: false,
            };
          }
          if (override.sourceMealId !== undefined && override.sourceMealId !== matchedRule.meal.id) {
            const items = matchedRule.meal.items.map((item) => ({ ...item }));
            return {
              slotId: slot.id,
              label: slot.label,
              hour: slot.hour,
              status: "planned",
              meal: matchedRule.meal,
              items,
              totals: sumMacros(items),
              scaleFactor: 1,
              isException: false,
              isLocked: Boolean(slot.lockedByDefault),
            };
          }
          const items = override.scaledItems.map((item) => ({ ...item }));
          const isException = override.fromFitToGoal === true ? false : Boolean(override.handEdited);
          const isLocked = override.locked ?? Boolean(override.handEdited || slot.lockedByDefault);
          return {
            slotId: slot.id,
            label: slot.label,
            hour: slot.hour,
            status: "planned",
            meal: matchedRule.meal,
            items,
            totals: sumMacros(items),
            scaleFactor: override.scaleFactor,
            isException,
            isLocked,
          };
        }
      }
    }

    if (matchedRule) {
      const items = matchedRule.meal.items.map((item) => ({ ...item }));
      return {
        slotId: slot.id,
        label: slot.label,
        hour: slot.hour,
        status: "planned",
        meal: matchedRule.meal,
        items,
        totals: sumMacros(items),
        scaleFactor: 1,
        isException: false,
        isLocked: Boolean(slot.lockedByDefault),
      };
    }

    return {
      slotId: slot.id,
      label: slot.label,
      hour: slot.hour,
      status: slot.optionalDays === true ? "skipped" : "empty",
      scaleFactor: 1,
      isException: false,
      isLocked: false,
    };
  });
}

// ---------------------------------------------------------------------------
// Seeding Helpers
// ---------------------------------------------------------------------------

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

type DefaultSlotId = "breakfast" | "lunch" | "dinner";

function slotIdForHourWindow(hour: number): DefaultSlotId {
  if (hour < 11) return "breakfast";
  if (hour <= 14) return "lunch";
  return "dinner";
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

function buildLoggedMealTitle(entries: readonly FoodEntry[]): string {
  const labeled = entries.find((e) => e.mealLabel && e.mealLabel.trim().length > 0);
  if (labeled?.mealLabel) return labeled.mealLabel.trim();

  const distinctNames: string[] = [];
  for (const entry of entries) {
    if (!distinctNames.includes(entry.name)) {
      distinctNames.push(entry.name);
    }
    if (distinctNames.length >= 2) break;
  }
  return distinctNames.join(" + ") || "Meal";
}

/**
 * Seeds a draft week plan for `targetWeekKey` by grouping logged entries from `sourceWeekKey`
 * by time window (morning <11 -> 08:00, midday 11-14 -> 13:00, evening >=15 -> 18:00).
 */
export function seedWeekPlanFromLoggedWeek(
  entries: readonly FoodEntry[],
  sourceWeekKey: DateKey,
  targetWeekKey: DateKey,
  nowIso?: string,
): WeekPlan {
  const sourceDates = getWeekDateKeys(sourceWeekKey);
  const sourceDateSet = new Set<DateKey>(sourceDates);
  const targetMonday = getWeekStartDateKey(targetWeekKey);

  const plan = createEmptyWeekPlan(targetMonday, nowIso);
  plan.isDraft = true;

  // Group logged (non-planned) entries by slotId -> targetDateKey
  const grouped = new Map<DefaultSlotId, Map<DateKey, FoodEntry[]>>();
  grouped.set("breakfast", new Map());
  grouped.set("lunch", new Map());
  grouped.set("dinner", new Map());

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (!sourceDateSet.has(entry.date)) continue;

    const slotId = slotIdForHourWindow(entry.hour);
    const weekday = weekdayIndexFromDateKey(entry.date);
    const targetDateKey = shiftDateKey(targetMonday, weekday);

    const byDate = grouped.get(slotId)!;
    const bucket = byDate.get(targetDateKey);
    if (bucket) {
      bucket.push(entry);
    } else {
      byDate.set(targetDateKey, [entry]);
    }
  }

  for (const slot of plan.slots) {
    const byDate = grouped.get(slot.id as DefaultSlotId);
    if (!byDate) continue;

    for (const [targetDateKey, dayEntries] of byDate.entries()) {
      if (dayEntries.length === 0) continue;
      const items = dayEntries.map(foodEntryToMealItemSnapshot);
      const totals = sumMacros(items);
      const meal: WeekPlanMealSnapshot = {
        id: `logged:${targetDateKey}:${slot.id}`,
        title: buildLoggedMealTitle(dayEntries),
        sourceKind: "logged-meal",
        items,
        baseKcal: totals.kcal,
        baseProtein: totals.protein,
        baseFat: totals.fat,
        baseCarbs: totals.carbs,
      };
      slot.overrides[targetDateKey] = {
        kind: "replace",
        meal,
        handEdited: false,
      };
    }
  }

  return plan;
}

export type FrequentMealSeedBundle = {
  id: string;
  title: string;
  typicalHour: number;
  timesLogged: number;
  savedMealId?: string;
  items: readonly WeekPlanMealItemSnapshot[];
};

/**
 * Seeds a draft week plan from frequent meals ranked strictly by `timesLogged` descending
 * within each time window (morning <11, midday 11-14, evening >=15), assigning the top meal
 * per slot across all 7 days.
 */
export function seedWeekPlanFromFrequentMeals(
  bundles: readonly FrequentMealSeedBundle[],
  targetWeekKey: DateKey,
  nowIso?: string,
): WeekPlan {
  const targetMonday = getWeekStartDateKey(targetWeekKey);
  const plan = createEmptyWeekPlan(targetMonday, nowIso);
  plan.isDraft = true;

  const bestBySlot = new Map<DefaultSlotId, FrequentMealSeedBundle>();

  for (const bundle of bundles) {
    if (bundle.items.length === 0 || bundle.timesLogged <= 0) continue;
    const slotId = slotIdForHourWindow(bundle.typicalHour);
    const currentBest = bestBySlot.get(slotId);
    if (!currentBest || bundle.timesLogged > currentBest.timesLogged) {
      bestBySlot.set(slotId, bundle);
    }
  }

  for (const slot of plan.slots) {
    const winner = bestBySlot.get(slot.id as DefaultSlotId);
    if (!winner) continue;

    const items = winner.items.map(cloneMealItemSnapshot);
    const totals = sumMacros(items);
    const meal: WeekPlanMealSnapshot = {
      id: winner.id,
      title: winner.title,
      sourceKind: "frequent-meal",
      sourceId: winner.savedMealId ?? winner.id,
      items,
      baseKcal: totals.kcal,
      baseProtein: totals.protein,
      baseFat: totals.fat,
      baseCarbs: totals.carbs,
    };

    slot.rules.push({
      id: `rule:${slot.id}:${winner.id}`,
      meal,
      days: [...ALL_WEEKDAYS],
    });
  }

  return plan;
}

// ---------------------------------------------------------------------------
// Plan Ownership & Safe Food Log Apply Diff
// ---------------------------------------------------------------------------

/** Returns true when `entry` is owned by the given `(weekKey, slotId)` plan slot. */
export function isEntryOwnedByPlanSlot(
  entry: Pick<FoodEntry, "planWeekKey" | "planSlotId">,
  weekKey: DateKey,
  slotId: string,
): boolean {
  return entry.planWeekKey === weekKey && entry.planSlotId === slotId;
}

/**
 * Returns true when `(weekKey, slotId)` on `dateKey` has already been fulfilled by an eaten
 * (non-planned) entry linked to that plan slot.
 */
export function isSlotFulfilledByEatenEntry(
  entries: readonly FoodEntry[],
  weekKey: DateKey,
  slotId: string,
  dateKey: DateKey,
): boolean {
  return entries.some(
    (entry) => entry.date === dateKey && entry.status !== "planned" && isEntryOwnedByPlanSlot(entry, weekKey, slotId),
  );
}

export type WeekPlanApplyDiffOptions = {
  replaceManualPlanned?: boolean;
  replaceManualPlannedFor?: readonly { date: DateKey; hour: Hour; slotId?: string }[];
};

export type WeekPlanEntryDraft = Omit<FoodEntry, "id" | "loggedAt">;

export type WeekPlanApplyDiff = {
  adds: number;
  replaces: number;
  keepsLogged: number;
  keepsManualPlanned: number;
  entriesToRemoveIds: string[];
  entriesToAdd: WeekPlanEntryDraft[];
};

function buildPlannedEntryDraft(
  weekKey: DateKey,
  date: DateKey,
  slotId: string,
  hour: Hour,
  mealTitle: string,
  item: WeekPlanMealItemSnapshot,
): WeekPlanEntryDraft {
  return {
    date,
    hour,
    status: "planned",
    mealId: `plan:${weekKey}:${slotId}:${date}`,
    mealLabel: mealTitle,
    planWeekKey: weekKey,
    planSlotId: slotId,
    foodId: item.foodId,
    name: item.name,
    ...(item.brand !== undefined ? { brand: item.brand } : {}),
    source: item.source,
    servingId: item.servingId,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
    totalGrams: item.totalGrams,
    kcal: item.kcal,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
    ...(item.sugars !== undefined ? { sugars: item.sugars } : {}),
    ...(item.saturatedFat !== undefined ? { saturatedFat: item.saturatedFat } : {}),
    ...(item.salt !== undefined ? { salt: item.salt } : {}),
    ...(item.alcohol !== undefined ? { alcohol: item.alcohol } : {}),
    ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
    ...(item.novaGroup !== undefined ? { novaGroup: item.novaGroup } : {}),
    ...(item.allergens !== undefined ? { allergens: [...item.allergens] } : {}),
    ...(item.traces !== undefined ? { traces: [...item.traces] } : {}),
    ...(item.dietaryTags !== undefined ? { dietaryTags: [...item.dietaryTags] } : {}),
    ...(item.ingredientMetadataSource !== undefined ? { ingredientMetadataSource: item.ingredientMetadataSource } : {}),
    ...(item.aiRecognized !== undefined ? { aiRecognized: item.aiRecognized } : {}),
  };
}

/**
 * Computes the safe diff for applying `plan` onto `existingEntries`.
 * - Matches plan-owned entries strictly by `planWeekKey` + `planSlotId` (never by hour).
 * - Skips past days (`date < todayDateKey`).
 * - Never touches eaten entries (`status !== "planned"`).
 * - Preserves manual planned entries unless `options.replaceManualPlanned` is true.
 */
export function computeWeekPlanApplyDiff(
  plan: WeekPlan,
  existingEntries: readonly FoodEntry[],
  todayDateKey: DateKey,
  options?: WeekPlanApplyDiffOptions,
): WeekPlanApplyDiff {
  const weekDates = getWeekDateKeys(plan.weekKey);
  const weekDateSet = new Set<DateKey>(weekDates);
  const replaceManualPlanned = options?.replaceManualPlanned ?? false;
  const replaceManualPlannedForUnscoped = new Set<string>();
  const replaceHoursByDateSlot = new Map<string, Set<Hour>>();
  const addReplaceHourForSlot = (date: DateKey, slotId: string, hour: Hour) => {
    const key = `${date}:${slotId}`;
    const existing = replaceHoursByDateSlot.get(key);
    if (existing) {
      existing.add(hour);
    } else {
      replaceHoursByDateSlot.set(key, new Set([hour]));
    }
  };
  for (const pending of plan.pendingManualReplacements ?? []) {
    for (const hour of pending.hours) {
      addReplaceHourForSlot(pending.date, pending.slotId, hour);
    }
  }
  for (const target of options?.replaceManualPlannedFor ?? []) {
    if (target.slotId) {
      addReplaceHourForSlot(target.date, target.slotId, target.hour);
    } else {
      replaceManualPlannedForUnscoped.add(`${target.date}:${target.hour}`);
    }
  }
  const activeSlotIds = new Set<string>(plan.slots.map((slot) => slot.id));

  let adds = 0;
  let replaces = 0;
  let keepsLogged = 0;
  let keepsManualPlanned = 0;

  const removeIdSet = new Set<string>();
  const entriesToRemoveIds: string[] = [];
  const entriesToAdd: WeekPlanEntryDraft[] = [];

  const queueRemoval = (id: string) => {
    if (!removeIdSet.has(id)) {
      removeIdSet.add(id);
      entriesToRemoveIds.push(id);
    }
  };

  // Partition existing entries within the target week by date.
  const entriesByDate = new Map<DateKey, FoodEntry[]>();
  const manualPlannedInWeek: FoodEntry[] = [];

  for (const entry of existingEntries) {
    if (!weekDateSet.has(entry.date)) continue;

    if (entry.status !== "planned") {
      keepsLogged += 1;
      continue;
    }

    const isPlanOwned = entry.planWeekKey === plan.weekKey && entry.planSlotId !== undefined;
    if (!isPlanOwned) {
      manualPlannedInWeek.push(entry);
    }

    const bucket = entriesByDate.get(entry.date);
    if (bucket) {
      bucket.push(entry);
    } else {
      entriesByDate.set(entry.date, [entry]);
    }
  }

  for (const date of weekDates) {
    // Past days are strictly read-only.
    if (date < todayDateKey) continue;

    const dayPlannedEntries = entriesByDate.get(date) ?? [];
    const resolvedSlots = resolveWeekDayMeals(plan, date);

    // Remove orphaned plan-owned entries whose slot was removed from the plan.
    for (const entry of dayPlannedEntries) {
      if (
        entry.planWeekKey === plan.weekKey &&
        entry.planSlotId !== undefined &&
        !activeSlotIds.has(entry.planSlotId)
      ) {
        queueRemoval(entry.id);
      }
    }

    for (const resolved of resolvedSlots) {
      const planOwnedForSlot = dayPlannedEntries.filter((entry) =>
        isEntryOwnedByPlanSlot(entry, plan.weekKey, resolved.slotId),
      );

      if (resolved.status !== "planned" || !resolved.meal || !resolved.items) {
        // Skipped or empty slot: remove any previously applied plan-owned entries for this slot.
        for (const entry of planOwnedForSlot) {
          queueRemoval(entry.id);
        }
        continue;
      }

      // If this slot was already eaten (fully or partially) on this date, keep any remaining
      // planned entries for the slot untouched and never duplicate it as a planned meal
      // (its eaten entry is already counted in `keepsLogged`).
      if (isSlotFulfilledByEatenEntry(existingEntries, plan.weekKey, resolved.slotId, date)) {
        continue;
      }

      const hoursToReplace = new Set<Hour>();
      if (replaceManualPlanned || replaceManualPlannedForUnscoped.has(`${date}:${resolved.hour}`)) {
        hoursToReplace.add(resolved.hour);
      }
      const slotReplaceHours = replaceHoursByDateSlot.get(`${date}:${resolved.slotId}`);
      if (slotReplaceHours) {
        for (const h of slotReplaceHours) {
          hoursToReplace.add(h);
        }
      }
      const manualAtHour =
        hoursToReplace.size > 0
          ? dayPlannedEntries.filter(
              (entry) =>
                !(entry.planWeekKey === plan.weekKey && entry.planSlotId !== undefined) &&
                hoursToReplace.has(entry.hour),
            )
          : [];

      const hasReplacement = planOwnedForSlot.length > 0 || manualAtHour.length > 0;
      for (const entry of planOwnedForSlot) {
        queueRemoval(entry.id);
      }
      for (const entry of manualAtHour) {
        queueRemoval(entry.id);
      }

      for (const item of resolved.items) {
        entriesToAdd.push(
          buildPlannedEntryDraft(plan.weekKey, date, resolved.slotId, resolved.hour, resolved.meal.title, item),
        );
      }

      if (hasReplacement) {
        replaces += 1;
      } else {
        adds += 1;
      }
    }
  }

  for (const entry of manualPlannedInWeek) {
    if (!removeIdSet.has(entry.id)) {
      keepsManualPlanned += 1;
    }
  }

  return {
    adds,
    replaces,
    keepsLogged,
    keepsManualPlanned,
    entriesToRemoveIds,
    entriesToAdd,
  };
}

// ---------------------------------------------------------------------------
// Clean Reuse ("Use again")
// ---------------------------------------------------------------------------

export type OmittedReusableSwap = {
  slotId: string;
  slotLabel: string;
  targetDate: DateKey;
  weekday: WeekdayIndex;
  meal: WeekPlanMealSnapshot;
};

/**
 * Clones `sourcePlan` onto `targetWeekKey` as a clean draft:
 * - For uncommitted drafts (`isDraft === true`): copies all slots, repeat rules, and overrides
 *   (shifted to `targetWeekKey`), dropping only explicit starter past-day skips (`preAdd === false`)
 *   and stale `scale` overrides.
 * - For committed live plans (`isDraft !== true`):
 *   - Copies `slot.rules` (preserving later "all days" edits).
 *   - Uses `committedSlots` snapshot (when present) so post-add skips/edits never leave holes in
 *     reused weeks, copying pre-add overrides (except `kind === "skip" && preAdd === false` and
 *     stale `scale` overrides) marked with `preAdd: true`.
 *   - Surfaces post-add `replace` overrides that differ from the committed snapshot in `omittedSwaps`
 *     so the UI can offer a 1-tap restore pill.
 *   - For pre-0145 legacy committed plans (`committedSlots === undefined`), preserves `replace`
 *     overrides on days without a repeat rule so day-by-day plans do not lose meals.
 */
export function cloneWeekPlanForCleanReuse(
  sourcePlan: WeekPlan,
  targetWeekKey: DateKey,
  nowIso: string,
): { plan: WeekPlan; omittedSwaps: OmittedReusableSwap[] } {
  const sourceMonday = getWeekStartDateKey(sourcePlan.weekKey);
  const targetMonday = getWeekStartDateKey(targetWeekKey);
  const targetDates = getWeekDateKeys(targetMonday);
  const omittedSwaps: OmittedReusableSwap[] = [];

  const isScaleOverrideValid = (
    override: Extract<WeekPlanDayOverride, { kind: "scale" }>,
    clonedRules: readonly WeekPlanRepeatRule[],
    weekday: WeekdayIndex,
  ): boolean => {
    const matchedRule = clonedRules.find((rule) => rule.days.includes(weekday));
    if (!matchedRule) return false;
    if (override.sourceMealId !== undefined && override.sourceMealId !== matchedRule.meal.id) return false;
    return true;
  };

  if (sourcePlan.isDraft === true && sourcePlan.committedSlots === undefined) {
    const slots: WeekPlanSlot[] = sourcePlan.slots.map((slot) => {
      const clonedRules: WeekPlanRepeatRule[] = slot.rules.map((rule) => ({
        id: rule.id,
        meal: cloneMealSnapshot(rule.meal),
        days: [...rule.days],
      }));
      const nextOverrides: Record<DateKey, WeekPlanDayOverride> = {};

      for (const [sourceDate, override] of Object.entries(slot.overrides)) {
        if (getWeekStartDateKey(sourceDate) !== sourceMonday) continue;
        if (override.kind === "skip" && override.preAdd === false) continue;
        const weekday = weekdayIndexFromDateKey(sourceDate);
        if (override.kind === "scale" && !isScaleOverrideValid(override, clonedRules, weekday)) continue;
        const targetDate = targetDates[weekday];
        nextOverrides[targetDate] = cloneDayOverride(override);
      }

      return {
        ...slot,
        rules: clonedRules,
        overrides: nextOverrides,
      };
    });

    const plan: WeekPlan = {
      weekKey: targetMonday,
      ...(sourcePlan.title !== undefined ? { title: sourcePlan.title } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
      isDraft: true,
      slots,
    };

    return { plan, omittedSwaps };
  }

  const hasCommittedSnapshot = sourcePlan.committedSlots !== undefined;
  const baseSlots = sourcePlan.committedSlots ?? sourcePlan.slots;

  const slots: WeekPlanSlot[] = sourcePlan.slots.map((slot) => {
    const baseSlot = baseSlots.find((s) => s.id === slot.id) ?? (hasCommittedSnapshot ? undefined : slot);
    const clonedRules: WeekPlanRepeatRule[] = slot.rules.map((rule) => ({
      id: rule.id,
      meal: cloneMealSnapshot(rule.meal),
      days: [...rule.days],
    }));

    const nextOverrides: Record<DateKey, WeekPlanDayOverride> = {};

    if (hasCommittedSnapshot) {
      // Committed snapshot exists: baseSlot.overrides represents the committed pre-add state.
      if (baseSlot) {
        for (const [sourceDate, override] of Object.entries(baseSlot.overrides)) {
          if (getWeekStartDateKey(sourceDate) !== sourceMonday) continue;
          if (override.kind === "skip" && override.preAdd === false) continue;
          const weekday = weekdayIndexFromDateKey(sourceDate);
          if (override.kind === "scale" && !isScaleOverrideValid(override, clonedRules, weekday)) continue;
          const targetDate = targetDates[weekday];
          const cloned = cloneDayOverride(override);
          nextOverrides[targetDate] =
            cloned.kind === "replace" || cloned.kind === "skip" ? { ...cloned, preAdd: true } : cloned;
        }
      }

      // Inspect live slot overrides for post-add swaps not already in the committed snapshot.
      for (const [sourceDate, override] of Object.entries(slot.overrides)) {
        if (getWeekStartDateKey(sourceDate) !== sourceMonday) continue;
        if (override.kind !== "replace") continue;
        const baseOv = baseSlot?.overrides[sourceDate];
        if (baseOv?.kind === "replace" && baseOv.meal.id === override.meal.id) continue;
        const weekday = weekdayIndexFromDateKey(sourceDate);
        const targetDate = targetDates[weekday];
        omittedSwaps.push({
          slotId: slot.id,
          slotLabel: slot.label,
          targetDate,
          weekday,
          meal: cloneMealSnapshot(override.meal),
        });
      }
    } else {
      // Pre-0145 legacy committed plan (no committedSlots snapshot).
      for (const [sourceDate, override] of Object.entries(slot.overrides)) {
        if (getWeekStartDateKey(sourceDate) !== sourceMonday) continue;
        if (override.kind === "skip" && override.preAdd === false) continue;
        const weekday = weekdayIndexFromDateKey(sourceDate);
        const targetDate = targetDates[weekday];

        if (override.preAdd === true) {
          if (override.kind === "scale" && !isScaleOverrideValid(override, clonedRules, weekday)) continue;
          const cloned = cloneDayOverride(override);
          nextOverrides[targetDate] =
            cloned.kind === "replace" || cloned.kind === "skip" ? { ...cloned, preAdd: true } : cloned;
          continue;
        }

        if (override.kind === "replace") {
          const hasRuleForWeekday = clonedRules.some((rule) => rule.days.includes(weekday));
          if (!hasRuleForWeekday) {
            // Legacy day-by-day plan with no repeat rule for this weekday: preserve the meal.
            nextOverrides[targetDate] = { ...cloneDayOverride(override), preAdd: true };
          } else {
            omittedSwaps.push({
              slotId: slot.id,
              slotLabel: slot.label,
              targetDate,
              weekday,
              meal: cloneMealSnapshot(override.meal),
            });
          }
        }
        // Post-add `skip` and `scale` overrides are intentionally omitted.
      }
    }

    return {
      ...slot,
      rules: clonedRules,
      overrides: nextOverrides,
    };
  });

  const plan: WeekPlan = {
    weekKey: targetMonday,
    ...(sourcePlan.title !== undefined ? { title: sourcePlan.title } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
    isDraft: true,
    slots,
  };

  return { plan, omittedSwaps };
}

// ---------------------------------------------------------------------------
// Display Title & Average Kcal
// ---------------------------------------------------------------------------

/** Returns the plan's explicit title, or derives one from up to 2 primary meal titles. */
export function formatWeekPlanDisplayTitle(plan: WeekPlan): string {
  const explicit = plan.title?.trim();
  if (explicit) return explicit;

  const titles: string[] = [];
  const seenLower = new Set<string>();

  const tryAddTitle = (rawTitle: string) => {
    const trimmed = rawTitle.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (seenLower.has(lower)) return;
    seenLower.add(lower);
    titles.push(trimmed);
  };

  for (const slot of plan.slots) {
    for (const rule of slot.rules) {
      if (rule.days.length === 0) continue;
      tryAddTitle(rule.meal.title);
      if (titles.length >= 2) return titles.join(" · ");
    }
  }

  for (const slot of plan.slots) {
    for (const override of Object.values(slot.overrides)) {
      if (override.kind !== "replace") continue;
      tryAddTitle(override.meal.title);
      if (titles.length >= 2) return titles.join(" · ");
    }
  }

  return titles.length > 0 ? titles.join(" · ") : "Weekly meal plan";
}

/** Computes the rounded average daily kcal across days in `plan.weekKey` that have >= 1 planned meal. */
export function computeWeekPlanAverageKcal(plan: WeekPlan): number {
  const weekDates = getWeekDateKeys(plan.weekKey);
  let totalKcal = 0;
  let plannedDays = 0;

  for (const date of weekDates) {
    const resolved = resolveWeekDayMeals(plan, date);
    let dayKcal = 0;
    let hasPlannedMeal = false;

    for (const slot of resolved) {
      if (slot.status === "planned" && slot.totals) {
        dayKcal += slot.totals.kcal;
        hasPlannedMeal = true;
      }
    }

    if (hasPlannedMeal) {
      totalKcal += dayKcal;
      plannedDays += 1;
    }
  }

  if (plannedDays === 0) return 0;
  return roundKcal(totalKcal / plannedDays);
}

// ---------------------------------------------------------------------------
// Complete Multi-Tier Starter Week
// ---------------------------------------------------------------------------

type StarterIngredientSpec = {
  foodId: string;
  grams: number;
  countable?: boolean;
};

type StarterMealSpec = {
  id: string;
  slotId: DefaultSlotId;
  title: string;
  ingredients: readonly StarterIngredientSpec[];
};

const STARTER_TIERS: Record<"low" | "medium" | "high", readonly StarterMealSpec[]> = {
  // ~1,645 kcal base (targetKcal < 1850)
  low: [
    {
      id: "starter-low-breakfast",
      slotId: "breakfast",
      title: "Skyr & Oats",
      ingredients: [
        { foodId: "pl-skyr-naturalny", grams: 180 },
        { foodId: "pl-platki-owsiane", grams: 60 },
        { foodId: "pl-borowki", grams: 60 },
        { foodId: "pl-maslo-orzechowe", grams: 10 },
      ],
    },
    {
      id: "starter-low-lunch",
      slotId: "lunch",
      title: "Chicken & Rice Bowl",
      ingredients: [
        { foodId: "pl-piers-kurczaka-pieczona", grams: 150 },
        { foodId: "pl-ryz-ugotowany", grams: 200 },
        { foodId: "pl-brokuly", grams: 140 },
        { foodId: "pl-oliwa-z-oliwek", grams: 8 },
      ],
    },
    {
      id: "starter-low-dinner",
      slotId: "dinner",
      title: "Turkey Sandwich & Veggies",
      ingredients: [
        { foodId: "pl-chleb-zytni", grams: 130 },
        { foodId: "pl-szynka-indyk", grams: 120 },
        { foodId: "pl-awokado", grams: 100 },
        { foodId: "pl-pomidor", grams: 150 },
        { foodId: "pl-ogorek-zielony", grams: 100 },
      ],
    },
  ],
  // ~2,160 kcal base (1850 <= targetKcal <= 2450)
  medium: [
    {
      id: "starter-med-breakfast",
      slotId: "breakfast",
      title: "Skyr, Oats & Blueberries",
      ingredients: [
        { foodId: "pl-skyr-naturalny", grams: 220 },
        { foodId: "pl-platki-owsiane", grams: 75 },
        { foodId: "pl-borowki", grams: 80 },
        { foodId: "pl-maslo-orzechowe", grams: 15 },
      ],
    },
    {
      id: "starter-med-lunch",
      slotId: "lunch",
      title: "Chicken, Rice & Broccoli",
      ingredients: [
        { foodId: "pl-piers-kurczaka-pieczona", grams: 200 },
        { foodId: "pl-ryz-ugotowany", grams: 270 },
        { foodId: "pl-brokuly", grams: 160 },
        { foodId: "pl-oliwa-z-oliwek", grams: 12 },
      ],
    },
    {
      id: "starter-med-dinner",
      slotId: "dinner",
      title: "Salmon, Rye Bread & Salad",
      ingredients: [
        { foodId: "pl-losos-swiezy", grams: 170 },
        { foodId: "pl-chleb-zytni", grams: 150 },
        { foodId: "pl-awokado", grams: 50 },
        { foodId: "pl-pomidor", grams: 150 },
        { foodId: "pl-ogorek-zielony", grams: 100 },
      ],
    },
  ],
  // ~2,760 kcal base (targetKcal > 2450)
  high: [
    {
      id: "starter-high-breakfast",
      slotId: "breakfast",
      title: "Hearty Skyr & Oats Bowl",
      ingredients: [
        { foodId: "pl-skyr-naturalny", grams: 250 },
        { foodId: "pl-platki-owsiane", grams: 95 },
        { foodId: "pl-banan", grams: 120 },
        { foodId: "pl-maslo-orzechowe", grams: 15 },
      ],
    },
    {
      id: "starter-high-lunch",
      slotId: "lunch",
      title: "Large Chicken & Rice Bowl",
      ingredients: [
        { foodId: "pl-piers-kurczaka-pieczona", grams: 250 },
        { foodId: "pl-ryz-ugotowany", grams: 360 },
        { foodId: "pl-brokuly", grams: 180 },
        { foodId: "pl-oliwa-z-oliwek", grams: 16 },
      ],
    },
    {
      id: "starter-high-dinner",
      slotId: "dinner",
      title: "Salmon, Rye Bread & Avocado",
      ingredients: [
        { foodId: "pl-losos-swiezy", grams: 210 },
        { foodId: "pl-chleb-zytni", grams: 190 },
        { foodId: "pl-awokado", grams: 75 },
        { foodId: "pl-pomidor", grams: 150 },
        { foodId: "pl-ogorek-zielony", grams: 100 },
      ],
    },
  ],
};

let polishFoodByIdCache: Map<string, FoodItem> | undefined;

function getPolishFoodById(foodId: string): FoodItem {
  if (!polishFoodByIdCache) {
    polishFoodByIdCache = new Map(POLISH_FOOD_STAPLES.map((food) => [food.id, food]));
  }
  const food = polishFoodByIdCache.get(foodId);
  if (!food) {
    throw new Error(`Missing Polish food staple for starter meal: ${foodId}`);
  }
  return food;
}

function buildStarterMealItem(spec: StarterIngredientSpec, scaleFactor: number): WeekPlanMealItemSnapshot {
  const food = getPolishFoodById(spec.foodId);
  const finalGrams = spec.countable
    ? spec.grams
    : spec.grams <= 20
      ? Math.max(5, Math.round(spec.grams * scaleFactor))
      : Math.max(5, Math.round((spec.grams * scaleFactor) / 5) * 5);
  const nutrition = computeEntryNutrition(food.per100g, finalGrams);

  return {
    foodId: food.id,
    name: food.name,
    ...(food.brand !== undefined ? { brand: food.brand } : {}),
    source: food.source,
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: finalGrams,
    totalGrams: finalGrams,
    kcal: nutrition.kcal,
    protein: nutrition.protein,
    fat: nutrition.fat,
    carbs: nutrition.carbs,
    ...(nutrition.fiber !== undefined ? { fiber: nutrition.fiber } : {}),
    ...(nutrition.sugars !== undefined ? { sugars: nutrition.sugars } : {}),
    ...(nutrition.saturatedFat !== undefined ? { saturatedFat: nutrition.saturatedFat } : {}),
    ...(nutrition.salt !== undefined ? { salt: nutrition.salt } : {}),
    ...(nutrition.alcohol !== undefined ? { alcohol: nutrition.alcohol } : {}),
    ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
    ...(food.novaGroup !== undefined ? { novaGroup: food.novaGroup } : {}),
    ...(food.allergens !== undefined ? { allergens: [...food.allergens] } : {}),
    ...(food.traces !== undefined ? { traces: [...food.traces] } : {}),
    ...(food.dietaryTags !== undefined ? { dietaryTags: [...food.dietaryTags] } : {}),
    ...(food.ingredientMetadataSource !== undefined ? { ingredientMetadataSource: food.ingredientMetadataSource } : {}),
    ...(spec.countable ? { countable: true } : {}),
  };
}

/**
 * Returns the default starter week Monday:
 * - Mon–Thu (`weekdayIndex <= 3`): current week's Monday.
 * - Fri–Sun (`weekdayIndex >= 4`): next week's Monday.
 */
export function getDefaultStarterWeekKey(todayDateKey: DateKey): DateKey {
  const weekday = weekdayIndexFromDateKey(todayDateKey);
  const thisMonday = getWeekStartDateKey(todayDateKey);
  return weekday <= 3 ? thisMonday : shiftDateKey(thisMonday, 7);
}

export type BuildCompleteStarterWeekPlanInput = {
  weekKey: DateKey;
  todayDateKey: DateKey;
  currentHour?: Hour;
  targetKcal: number;
  nowIso: string;
};

/**
 * Builds a complete, realistic 3-meal-per-day starter week sized to `targetKcal` using
 * Polish staples across 3 calorie tiers. Keeps all 7 days on every slot rule and on the
 * current week marks past days (< `todayDateKey`) and past mealtimes on `todayDateKey` as
 * `preAdd: false` skips so preview counts match the exact planned meals added while reusing
 * the plan for a future week yields all 21 meals.
 */
export function buildCompleteStarterWeekPlan(input: BuildCompleteStarterWeekPlanInput): WeekPlan {
  const targetKcal = Number.isFinite(input.targetKcal) && input.targetKcal > 0 ? input.targetKcal : 2000;
  const tierKey = targetKcal < 1850 ? "low" : targetKcal <= 2450 ? "medium" : "high";
  const mealSpecs = STARTER_TIERS[tierKey];

  let tierBaseKcal = 0;
  for (const mealSpec of mealSpecs) {
    for (const ingredient of mealSpec.ingredients) {
      const food = getPolishFoodById(ingredient.foodId);
      tierBaseKcal += computeEntryNutrition(food.per100g, ingredient.grams).kcal;
    }
  }

  const rawFactor = tierBaseKcal > 0 ? targetKcal / tierBaseKcal : 1;
  const scaleFactor = Math.min(1.2, Math.max(0.85, rawFactor));

  const normalizedWeekKey = getWeekStartDateKey(input.weekKey);
  const todayMonday = getWeekStartDateKey(input.todayDateKey);
  const isCurrentWeek = normalizedWeekKey === todayMonday;
  const weekDates = getWeekDateKeys(normalizedWeekKey);

  const plan = createEmptyWeekPlan(normalizedWeekKey, input.nowIso);
  plan.isDraft = true;
  plan.title = "Starter week";

  for (const mealSpec of mealSpecs) {
    const slot = plan.slots.find((s) => s.id === mealSpec.slotId);
    if (!slot) continue;

    const items = mealSpec.ingredients.map((ingredient) => buildStarterMealItem(ingredient, scaleFactor));
    const totals = sumMacros(items);
    const meal: WeekPlanMealSnapshot = {
      id: mealSpec.id,
      title: mealSpec.title,
      sourceKind: "starter",
      items,
      baseKcal: totals.kcal,
      baseProtein: totals.protein,
      baseFat: totals.fat,
      baseCarbs: totals.carbs,
    };

    slot.rules.push({
      id: `rule:${slot.id}:${mealSpec.id}`,
      meal,
      days: [...ALL_WEEKDAYS],
    });

    if (isCurrentWeek) {
      for (const date of weekDates) {
        if (date < input.todayDateKey) {
          slot.overrides[date] = { kind: "skip", preAdd: false };
        } else if (date === input.todayDateKey && input.currentHour !== undefined && slot.hour < input.currentHour) {
          slot.overrides[date] = { kind: "skip", preAdd: false };
        }
      }
    }
  }

  return plan;
}

// ---------------------------------------------------------------------------
// Safe Plan Removal Helper
// ---------------------------------------------------------------------------

/**
 * Partitions all Food Log entries owned by `weekKey` into uneaten (`status === "planned"`,
 * including missed past planned entries) and eaten (`status !== "planned"`), returning both
 * entry-level counts/IDs and distinct meal (`date:slotId`) counts.
 */
export function computeWeekPlanRemovalEntries(
  entries: readonly FoodEntry[],
  weekKey: DateKey,
): {
  uneatenPlanEntryIds: string[];
  uneatenMealCount: number;
  eatenPlanEntryCount: number;
  eatenMealCount: number;
} {
  const normalizedWeekKey = getWeekStartDateKey(weekKey);
  const uneatenPlanEntryIds: string[] = [];
  const uneatenMealKeys = new Set<string>();
  const eatenMealKeys = new Set<string>();
  let eatenPlanEntryCount = 0;

  for (const entry of entries) {
    if (entry.planWeekKey !== normalizedWeekKey || !entry.planSlotId) continue;
    const mealKey = `${entry.date}:${entry.planSlotId}`;
    if (entry.status === "planned") {
      uneatenPlanEntryIds.push(entry.id);
      uneatenMealKeys.add(mealKey);
    } else {
      eatenPlanEntryCount += 1;
      eatenMealKeys.add(mealKey);
    }
  }

  return {
    uneatenPlanEntryIds,
    uneatenMealCount: uneatenMealKeys.size,
    eatenPlanEntryCount,
    eatenMealCount: eatenMealKeys.size,
  };
}
