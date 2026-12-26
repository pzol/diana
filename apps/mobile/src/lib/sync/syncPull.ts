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

function upsertById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [...list, item];
  const next = [...list];
  next[idx] = item;
  return next;
}

function deleteById<T extends { id: string }>(list: readonly T[], id: string): T[] {
  const next = list.filter((x) => x.id !== id);
  return next.length === list.length ? [...list] : next;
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

  let entries: FoodEntry[] = prev.entries;
  let weightEntries: WeightEntry[] = prev.weightEntries;
  let bodyFatEntries: BodyFatEntry[] = prev.bodyFatEntries;
  let leanBodyMassEntries: LeanBodyMassEntry[] = prev.leanBodyMassEntries;
  let savedMeals: SavedMeal[] = prev.savedMeals;
  let customFoods: FoodItem[] = prev.customFoods;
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
          entries = deleteById(entries, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            entries = upsertById(entries, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "weight_entry": {
        if (rec.op === "delete") {
          weightEntries = deleteById(weightEntries, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = WeightEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            weightEntries = upsertById(weightEntries, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "body_fat_entry": {
        if (rec.op === "delete") {
          bodyFatEntries = deleteById(bodyFatEntries, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = BodyFatEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            bodyFatEntries = upsertById(bodyFatEntries, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "lean_body_mass_entry": {
        if (rec.op === "delete") {
          leanBodyMassEntries = deleteById(leanBodyMassEntries, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = LeanBodyMassEntrySchema.safeParse(rec.payload);
          if (parsed.success) {
            leanBodyMassEntries = upsertById(leanBodyMassEntries, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "saved_meal": {
        if (rec.op === "delete") {
          savedMeals = deleteById(savedMeals, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = SavedMealSchema.safeParse(rec.payload);
          if (parsed.success) {
            savedMeals = upsertById(savedMeals, parsed.data);
            appliedCount += 1;
          }
        }
        break;
      }
      case "custom_food": {
        if (rec.op === "delete") {
          customFoods = deleteById(customFoods, rec.recordId);
          appliedCount += 1;
        } else if (rec.payload) {
          const parsed = FoodItemSchema.safeParse(rec.payload);
          if (parsed.success) {
            customFoods = upsertById(customFoods, parsed.data);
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
    entries,
    weightEntries: [...weightEntries].sort((a, b) => a.date.localeCompare(b.date)),
    bodyFatEntries: [...bodyFatEntries].sort((a, b) => a.date.localeCompare(b.date)),
    leanBodyMassEntries: [...leanBodyMassEntries].sort((a, b) => a.date.localeCompare(b.date)),
    savedMeals,
    customFoods,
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
