import { z } from "zod";
import { weekdayIndexFromDateKey } from "./dayBudgets";
import type { WeekdayIndex } from "./dayBudgets";
import { roundKcal, roundMacro, scaleExtendedNutrients, shiftDateKey, sumMacros } from "./nutrition";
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
import type { DateKey, FoodEntry, Hour, Macros } from "./schemas";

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
  }),
  z.object({
    kind: z.literal("skip"),
  }),
  z.object({
    kind: z.literal("scale"),
    sourceMealId: z.string().min(1).optional(),
    scaleFactor: z.number().positive(),
    scaledItems: z.array(WeekPlanMealItemSnapshotSchema).min(1),
    locked: z.boolean().optional(),
    handEdited: z.boolean().optional(),
    fromFitToGoal: z.boolean().optional(),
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
  updatedAt: z.string().min(1),
  createdAt: z.string().min(1),
  isDraft: z.boolean().optional(),
  fittedTargetKcal: z.number().min(0).optional(),
  pendingManualReplacements: z.array(WeekPlanManualReplacementSchema).optional(),
  slots: z.array(WeekPlanSlotSchema),
});
export type WeekPlan = z.infer<typeof WeekPlanSchema>;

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
      return { kind: "skip" };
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

/**
 * Copies slots and repeat rules from `previousPlan` to `targetWeekKey` as a draft,
 * shifting per-day overrides by their weekday offset onto `targetWeekKey`.
 */
export function seedWeekPlanFromPreviousPlan(
  previousPlan: WeekPlan,
  targetWeekKey: DateKey,
  nowIso?: string,
): WeekPlan {
  const prevMonday = getWeekStartDateKey(previousPlan.weekKey);
  const targetMonday = getWeekStartDateKey(targetWeekKey);
  const timestamp = nowIso ?? new Date().toISOString();

  const slots: WeekPlanSlot[] = previousPlan.slots.map((slot) => {
    const shiftedOverrides: Record<DateKey, WeekPlanDayOverride> = {};
    for (const [dateKey, override] of Object.entries(slot.overrides)) {
      if (getWeekStartDateKey(dateKey) !== prevMonday) continue;
      const weekday = weekdayIndexFromDateKey(dateKey);
      const targetDateKey = shiftDateKey(targetMonday, weekday);
      shiftedOverrides[targetDateKey] = cloneDayOverride(override);
    }

    return {
      ...slot,
      rules: slot.rules.map((rule) => ({
        id: rule.id,
        meal: cloneMealSnapshot(rule.meal),
        days: [...rule.days],
      })),
      overrides: shiftedOverrides,
    };
  });

  return {
    weekKey: targetMonday,
    createdAt: timestamp,
    updatedAt: timestamp,
    isDraft: true,
    slots,
  };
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
