import {
  BodyFatEntrySchema,
  DailyTargetsSchema,
  DayLogFlagsMapSchema,
  FoodEntrySchema,
  FoodItemSchema,
  GoalPlanSchema,
  LeanBodyMassEntrySchema,
  SavedMealSchema,
  WeightEntrySchema,
  type BodyFatEntry,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type LeanBodyMassEntry,
  type SavedMeal,
  type SyncServerRecord,
  type WeightEntry,
} from "@diana/contracts";
import { z } from "zod";
import type { FoodLogState } from "../../store/foodLogEngine";

const PreferencesPayloadSchema = z.object({
  timelineStartHour: z.number().int().min(0).max(23).optional(),
  timelineEndHour: z.number().int().min(0).max(23).optional(),
  showAllHours: z.boolean().optional(),
  onlineFoodDbEnabled: z.boolean().optional(),
  hiddenMealSignatures: z.array(z.string()).optional(),
  dayFlags: DayLogFlagsMapSchema.optional(),
});

function toIdMap<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of list) map.set(item.id, item);
  return map;
}

/**
 * Pure reducer that applies server-pulled `SyncServerRecord[]` into local `FoodLogState`.
 * - Skips any `(entityType, recordId)` currently queued in `pendingKeys` so unsent local edits
 *   are never overwritten by older server state.
 * - Validates every upsert payload with its Zod schema before applying.
 * - Applies delete tombstones cleanly across all collections and `goal_plan`.
 */
export function applyServerSyncRecords(
  prev: FoodLogState,
  serverRecords: readonly SyncServerRecord[],
  pendingKeys: ReadonlySet<string> = new Set(),
): { state: FoodLogState; appliedCount: number } {
  if (serverRecords.length === 0) {
    return { state: prev, appliedCount: 0 };
  }

  let entriesMap: Map<string, FoodEntry> | null = null;
  let weightMap: Map<string, WeightEntry> | null = null;
  let bodyFatMap: Map<string, BodyFatEntry> | null = null;
  let leanMassMap: Map<string, LeanBodyMassEntry> | null = null;
  let savedMealsMap: Map<string, SavedMeal> | null = null;
  let customFoodsMap: Map<string, FoodItem> | null = null;
  let targets = prev.targets;
  let goalPlan = prev.goalPlan;
  let timelineStartHour = prev.timelineStartHour;
  let timelineEndHour = prev.timelineEndHour;
  let showAllHours = prev.showAllHours;
  let onlineFoodDbEnabled = prev.onlineFoodDbEnabled;
  let hiddenMealSignatures = prev.hiddenMealSignatures;
  let dayFlags = prev.dayFlags;

  let appliedCount = 0;

  for (const rec of serverRecords) {
    const key = `${rec.entityType}:${rec.recordId}`;
    if (pendingKeys.has(key)) continue;

    switch (rec.entityType) {
      case "food_entry": {
        if (rec.op === "delete") {
          entriesMap ??= toIdMap(prev.entries);
          entriesMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            entriesMap ??= toIdMap(prev.entries);
            entriesMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "weight_entry": {
        if (rec.op === "delete") {
          weightMap ??= toIdMap(prev.weightEntries);
          weightMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = WeightEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            weightMap ??= toIdMap(prev.weightEntries);
            weightMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "body_fat_entry": {
        if (rec.op === "delete") {
          bodyFatMap ??= toIdMap(prev.bodyFatEntries);
          bodyFatMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = BodyFatEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            bodyFatMap ??= toIdMap(prev.bodyFatEntries);
            bodyFatMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "lean_body_mass_entry": {
        if (rec.op === "delete") {
          leanMassMap ??= toIdMap(prev.leanBodyMassEntries);
          leanMassMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = LeanBodyMassEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            leanMassMap ??= toIdMap(prev.leanBodyMassEntries);
            leanMassMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "saved_meal": {
        if (rec.op === "delete") {
          savedMealsMap ??= toIdMap(prev.savedMeals);
          savedMealsMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = SavedMealSchema.safeParse(rec.payload);
          if (parsed.success) {
            savedMealsMap ??= toIdMap(prev.savedMeals);
            savedMealsMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "custom_food": {
        if (rec.op === "delete") {
          customFoodsMap ??= toIdMap(prev.customFoods);
          customFoodsMap.delete(rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodItemSchema.safeParse(rec.payload);
          if (parsed.success) {
            customFoodsMap ??= toIdMap(prev.customFoods);
            customFoodsMap.set(parsed.data.id, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "daily_targets": {
        if (rec.op === "upsert" && rec.payload) {
          const parsed = DailyTargetsSchema.safeParse(rec.payload);
          if (parsed.success) {
            targets = parsed.data;
            appliedCount += 1;
          }
        }
        break;
      }
      case "goal_plan": {
        if (rec.op === "delete") {
          goalPlan = undefined;
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = GoalPlanSchema.safeParse(rec.payload);
          if (parsed.success) {
            goalPlan = parsed.data;
            appliedCount += 1;
          }
        }
        break;
      }
      case "preferences": {
        if (rec.op === "upsert" && rec.payload) {
          const parsed = PreferencesPayloadSchema.safeParse(rec.payload);
          if (parsed.success) {
            if (parsed.data.timelineStartHour !== undefined) {
              timelineStartHour = parsed.data.timelineStartHour as Hour;
            }
            if (parsed.data.timelineEndHour !== undefined) {
              timelineEndHour = parsed.data.timelineEndHour as Hour;
            }
            if (parsed.data.showAllHours !== undefined) {
              showAllHours = parsed.data.showAllHours;
            }
            if (parsed.data.onlineFoodDbEnabled !== undefined) {
              onlineFoodDbEnabled = parsed.data.onlineFoodDbEnabled;
            }
            if (parsed.data.hiddenMealSignatures !== undefined) {
              hiddenMealSignatures = parsed.data.hiddenMealSignatures;
            }
            if (parsed.data.dayFlags !== undefined) {
              dayFlags = parsed.data.dayFlags;
            }
            appliedCount += 1;
          }
        }
        break;
      }
    }
  }

  if (appliedCount === 0) {
    return { state: prev, appliedCount: 0 };
  }

  const nextState: FoodLogState = {
    ...prev,
    entries: entriesMap ? [...entriesMap.values()] : prev.entries,
    weightEntries: weightMap
      ? [...weightMap.values()].sort((a, b) => a.date.localeCompare(b.date))
      : prev.weightEntries,
    bodyFatEntries: bodyFatMap
      ? [...bodyFatMap.values()].sort((a, b) => a.date.localeCompare(b.date))
      : prev.bodyFatEntries,
    leanBodyMassEntries: leanMassMap
      ? [...leanMassMap.values()].sort((a, b) => a.date.localeCompare(b.date))
      : prev.leanBodyMassEntries,
    savedMeals: savedMealsMap ? [...savedMealsMap.values()] : prev.savedMeals,
    customFoods: customFoodsMap ? [...customFoodsMap.values()] : prev.customFoods,
    targets,
    timelineStartHour,
    timelineEndHour,
    showAllHours,
    onlineFoodDbEnabled,
    hiddenMealSignatures,
    dayFlags,
  };
  if (goalPlan) {
    nextState.goalPlan = goalPlan;
  } else {
    delete nextState.goalPlan;
  }

  return { state: nextState, appliedCount };
}
