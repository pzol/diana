import crypto from "node:crypto";
import type { Client, InStatement, InValue } from "@libsql/client";
import {
  alcoholGramsToStandardDrinks,
  BodyFatEntrySchema,
  computeDynamicTdee,
  computeDynamicTdeeHistory,
  computeMacroCompliance,
  DailyTargetsSchema,
  dedupeAgainstCurated,
  DEFAULT_DAILY_TARGETS,
  DEFAULT_STANDARD_DRINK_GRAMS,
  FoodEntrySchema,
  getTargetsForDate,
  GoalPlanSchema,
  LeanBodyMassEntrySchema,
  mergeCuratedWithStaples,
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  searchFoodsLocally,
  shiftDateKey,
  StandardDrinkGramsSchema,
  sumMacros,
  SYNC_SCHEMA_VERSION,
  toDateKey,
  WeightEntrySchema,
  type BodyFatEntry,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type GoalPlan,
  type Hour,
  type LeanBodyMassEntry,
  type StandardDrinkGrams,
  type SyncEntityType,
  type WeightEntry,
} from "@diana/contracts";
import { isOwnerBound } from "./authDb";
import { loadActiveCuratedFoodsCached } from "./curatedFoodsDb";
import { searchSqliteFoods } from "./sqliteFoods";
import { applySyncPush, ensureSyncSchema, getSyncStatus, type SyncDbDriver } from "./syncDb";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = {
  name: "diana-mcp",
  version: "1.0.0",
};

export type JsonRpcId = string | number | null;

export type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const FOOD_LOG_DEFAULT_LIMIT = 200;
const FOOD_LOG_MAX_LIMIT = 500;

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "list_owners",
    description:
      "List all synced Diana owner IDs stored on the server with record counts and last sync time. Use this first if you don't know the ownerId.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_sync_status",
    description: "Get server sync status, database driver (sqlite/turso), serverSeq, and record counts.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Optional owner ID to scope counts." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_day_summary",
    description:
      "Get calorie and macro totals (eaten & planned), targets, remaining calories, and entries for a specific date.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        date: { type: "string", description: "Calendar date YYYY-MM-DD (defaults to today)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_food_log",
    description:
      "Get logged food entries across a date range (defaults to the last 7 days). Returns at most `limit` of the most recent entries; when `truncated` is true, `totalCount` entries exist in the range, so narrow the dates before summing intake.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        dateFrom: { type: "string", description: "Start date YYYY-MM-DD (inclusive)." },
        dateTo: { type: "string", description: "End date YYYY-MM-DD (inclusive, defaults to today)." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: FOOD_LOG_MAX_LIMIT,
          description: `Max entries to return, most recent first kept (default ${FOOD_LOG_DEFAULT_LIMIT}).`,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_weight_and_body_composition",
    description: "Get synced scale weight, body fat %, and muscle / lean body mass entries over recent days.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        days: { type: "integer", minimum: 1, maximum: 365, description: "Lookback days (default 30)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_dynamic_tdee",
    description:
      "Compute current Estimated Expenditure (Dynamic TDEE) and recent expenditure history from logged intake and weight trend.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        date: { type: "string", description: "Reference date YYYY-MM-DD (defaults to today)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_macro_compliance",
    description: "Compute 7-day or 30-day calorie and macro compliance against daily targets.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        windowDays: { type: "integer", enum: [7, 30], description: "7 or 30 days (default 7)." },
        date: { type: "string", description: "End date YYYY-MM-DD (defaults to today)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_goal_plan",
    description: "Get the user's current calorie/weight Goal Plan and daily macro targets.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_foods",
    description: "Search Diana's curated Polish food staples and local Polish Open Food Facts SQLite catalog.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (Polish or English)." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max results (default 15)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "quick_add_calories",
    description:
      "Log a quick calorie/macro food entry for an owner. Advances serverSeq so the mobile app pulls it on next activation.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        date: { type: "string", description: "Calendar date YYYY-MM-DD (defaults to today)." },
        hour: {
          type: "integer",
          minimum: 0,
          maximum: 23,
          description: "Hour of day 0..23 (defaults to current hour).",
        },
        kcal: { type: "number", minimum: 0, description: "Calories (kcal)." },
        protein: { type: "number", minimum: 0, description: "Protein grams (default 0)." },
        fat: { type: "number", minimum: 0, description: "Fat grams (default 0)." },
        carbs: { type: "number", minimum: 0, description: "Carbs grams (default 0)." },
        name: { type: "string", description: "Entry label (default 'Quick Add')." },
      },
      required: ["kcal"],
      additionalProperties: false,
    },
  },
  {
    name: "log_weight",
    description:
      "Log a body weight reading (kg) for an owner. Advances serverSeq so the mobile app pulls it on next activation.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        weightKg: { type: "number", minimum: 20, maximum: 400, description: "Weight in kilograms." },
        date: { type: "string", description: "Calendar date YYYY-MM-DD (defaults to today)." },
      },
      required: ["weightKg"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_food_entry",
    description: "Delete a food entry by its recordId (writes a tombstone so the mobile app removes it on next pull).",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner ID (auto-resolved if only one owner exists)." },
        entryId: { type: "string", description: "FoodEntry record ID to delete." },
      },
      required: ["entryId"],
      additionalProperties: false,
    },
  },
];

type OwnerDataset = {
  ownerId: string;
  entries: FoodEntry[];
  weightEntries: WeightEntry[];
  bodyFatEntries: BodyFatEntry[];
  leanBodyMassEntries: LeanBodyMassEntry[];
  targets: DailyTargets;
  goalPlan?: GoalPlan;
  standardDrinkGrams: StandardDrinkGrams;
};

/**
 * Lists owners with record counts. Passing `ownerId` filters in SQL so the query seeks the owner's index prefix
 * instead of scanning every tenant's rows.
 */
async function listKnownOwners(
  client: Client,
  ownerId?: string,
): Promise<Array<{ ownerId: string; recordCount: number; lastSyncAt: string | null }>> {
  await ensureSyncSchema(client);
  const where = ownerId === undefined ? "" : "WHERE owner_id = ?";
  const res = await client.execute({
    sql: `SELECT owner_id, COUNT(*) AS cnt, MAX(updated_at) AS last_sync_at
          FROM sync_records
          ${where}
          GROUP BY owner_id
          ORDER BY last_sync_at DESC`,
    args: ownerId === undefined ? [] : [ownerId],
  });
  return res.rows.map((row) => ({
    ownerId: String(row.owner_id),
    recordCount: Number(row.cnt),
    lastSyncAt: row.last_sync_at == null ? null : String(row.last_sync_at),
  }));
}

export type McpAuthContext = {
  mode: "session" | "admin" | "anonymous";
  ownerId?: string;
};

async function resolveOwnerId(client: Client, explicit: unknown, auth: McpAuthContext): Promise<string> {
  if (auth.mode === "session") {
    if (!auth.ownerId) {
      throw new Error("Authenticated session is missing ownerId.");
    }
    if (typeof explicit === "string" && explicit.trim().length > 0 && explicit.trim() !== auth.ownerId) {
      throw new Error("Forbidden: session cannot access another owner's data.");
    }
    return auth.ownerId;
  }

  let resolved: string;
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    resolved = explicit.trim();
  } else {
    const owners = await listKnownOwners(client);
    if (owners.length === 1) {
      resolved = owners[0]!.ownerId;
    } else if (owners.length === 0) {
      throw new Error("No synced owners found yet. Sync from the Diana mobile app first or pass ownerId explicitly.");
    } else {
      throw new Error(
        `Multiple owners exist (${owners.map((o) => o.ownerId).join(", ")}). Pass ownerId explicitly or call list_owners.`,
      );
    }
  }

  if (auth.mode === "anonymous" && (await isOwnerBound(client, resolved))) {
    throw new Error("Unauthorized: authentication required for Google-bound owner.");
  }

  return resolved;
}

type EntityQuerySpec = {
  entityType: SyncEntityType;
  /** Exact date match: `(date_key = ? OR date_key IS NULL)`. */
  dateEquals?: DateKey;
  /** Inclusive lower bound on `date_key` (always includes `date_key IS NULL`). */
  dateFrom?: DateKey;
  /** Inclusive upper bound on `date_key` (always includes `date_key IS NULL`). */
  dateTo?: DateKey;
};

function buildTargetedEntityStatement(ownerId: string, spec: EntityQuerySpec): InStatement {
  const conditions: string[] = ["owner_id = ?", "entity_type = ?", "op = 'upsert'", "payload_json IS NOT NULL"];
  const args: InValue[] = [ownerId, spec.entityType];

  if (spec.dateEquals !== undefined) {
    conditions.push("(date_key = ? OR date_key IS NULL)");
    args.push(spec.dateEquals);
  } else if (spec.dateFrom !== undefined && spec.dateTo !== undefined) {
    conditions.push("(date_key IS NULL OR (date_key >= ? AND date_key <= ?))");
    args.push(spec.dateFrom, spec.dateTo);
  } else if (spec.dateFrom !== undefined) {
    conditions.push("(date_key IS NULL OR date_key >= ?)");
    args.push(spec.dateFrom);
  } else if (spec.dateTo !== undefined) {
    conditions.push("(date_key IS NULL OR date_key <= ?)");
    args.push(spec.dateTo);
  }

  // `server_seq` order decides same-day ties and lets later singleton upserts win. The unary `+` stops SQLite from
  // picking `idx_sync_records_owner_seq` to avoid the sort, which would scan the owner's entire history.
  return {
    sql: `SELECT entity_type, payload_json FROM sync_records WHERE ${conditions.join(" AND ")} ORDER BY +server_seq ASC`,
    args,
  };
}

function parsePayloadJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Loads only the requested entity slices for an owner in a single read-only batch round-trip.
 * Safe against tombstones because `sync_records` stores one latest row per `(owner_id, entity_type, record_id)`
 * where deletes overwrite upserts in place with `op = 'delete'`.
 */
async function loadTargetedOwnerData(
  client: Client,
  ownerId: string,
  specs: readonly EntityQuerySpec[],
): Promise<OwnerDataset> {
  await ensureSyncSchema(client);

  const entries: FoodEntry[] = [];
  const weightEntries: WeightEntry[] = [];
  const bodyFatEntries: BodyFatEntry[] = [];
  const leanBodyMassEntries: LeanBodyMassEntry[] = [];
  let targets: DailyTargets = { ...DEFAULT_DAILY_TARGETS };
  let goalPlan: GoalPlan | undefined;
  let standardDrinkGrams: StandardDrinkGrams = DEFAULT_STANDARD_DRINK_GRAMS;

  if (specs.length > 0) {
    const statements = specs.map((spec) => buildTargetedEntityStatement(ownerId, spec));
    const results = await client.batch(statements, "read");

    for (const res of results) {
      for (const row of res.rows) {
        const entityType = String(row.entity_type);
        const payload = parsePayloadJson(row.payload_json);
        if (!payload) continue;

        switch (entityType) {
          case "food_entry": {
            const parsed = FoodEntrySchema.safeParse(payload);
            if (parsed.success) entries.push(parsed.data);
            break;
          }
          case "weight_entry": {
            const parsed = WeightEntrySchema.safeParse(payload);
            if (parsed.success) weightEntries.push(parsed.data);
            break;
          }
          case "body_fat_entry": {
            const parsed = BodyFatEntrySchema.safeParse(payload);
            if (parsed.success) bodyFatEntries.push(parsed.data);
            break;
          }
          case "lean_body_mass_entry": {
            const parsed = LeanBodyMassEntrySchema.safeParse(payload);
            if (parsed.success) leanBodyMassEntries.push(parsed.data);
            break;
          }
          case "daily_targets": {
            const parsed = DailyTargetsSchema.safeParse(payload);
            if (parsed.success) targets = parsed.data;
            break;
          }
          case "goal_plan": {
            const parsed = GoalPlanSchema.safeParse(payload);
            if (parsed.success) goalPlan = parsed.data;
            break;
          }
          case "preferences": {
            const parsed = StandardDrinkGramsSchema.safeParse(payload.standardDrinkGrams);
            if (parsed.success) standardDrinkGrams = parsed.data;
            break;
          }
          default:
            break;
        }
      }
    }
  }

  entries.sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt));
  weightEntries.sort((a, b) => a.date.localeCompare(b.date));
  bodyFatEntries.sort((a, b) => a.date.localeCompare(b.date));
  leanBodyMassEntries.sort((a, b) => a.date.localeCompare(b.date));

  return {
    ownerId,
    entries,
    weightEntries,
    bodyFatEntries,
    leanBodyMassEntries,
    targets,
    ...(goalPlan ? { goalPlan } : {}),
    standardDrinkGrams,
  };
}

function asDateKey(val: unknown, fallback: DateKey): DateKey {
  if (typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

function asNonNegNumber(val: unknown, fallback = 0): number {
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

async function executeTool(
  client: Client,
  driver: SyncDbDriver,
  name: string,
  args: Record<string, unknown>,
  now: Date,
  auth: McpAuthContext,
): Promise<unknown> {
  const todayKey = toDateKey(now);

  switch (name) {
    case "list_owners": {
      if (auth.mode === "session") {
        if (!auth.ownerId) {
          throw new Error("Authenticated session is missing ownerId.");
        }
        const owners = await listKnownOwners(client, auth.ownerId);
        return { owners };
      }
      const owners = await listKnownOwners(client);
      if (auth.mode === "anonymous") {
        const visible: typeof owners = [];
        for (const owner of owners) {
          if (!(await isOwnerBound(client, owner.ownerId))) {
            visible.push(owner);
          }
        }
        return { owners: visible };
      }
      return { owners };
    }

    case "get_sync_status": {
      const explicitOwner = typeof args.ownerId === "string" && args.ownerId.trim() ? args.ownerId.trim() : undefined;
      const ownerId = auth.mode === "session" ? await resolveOwnerId(client, explicitOwner, auth) : explicitOwner;
      if (auth.mode === "anonymous" && ownerId && (await isOwnerBound(client, ownerId))) {
        throw new Error("Unauthorized: authentication required for Google-bound owner.");
      }
      return getSyncStatus(client, driver, ownerId);
    }

    case "get_day_summary": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const date = asDateKey(args.date, todayKey);
      const data = await loadTargetedOwnerData(client, ownerId, [
        { entityType: "food_entry", dateEquals: date },
        { entityType: "daily_targets" },
        { entityType: "preferences" },
      ]);
      const dayEntries = data.entries.filter((e) => e.date === date);
      const eatenEntries = dayEntries.filter((e) => e.status !== "planned");
      const plannedEntries = dayEntries.filter((e) => e.status === "planned");
      const eatenTotals = sumMacros(eatenEntries);
      const plannedTotals = sumMacros(plannedEntries);
      const eaten =
        eatenTotals.alcohol !== undefined
          ? {
              ...eatenTotals,
              standardDrinks: alcoholGramsToStandardDrinks(eatenTotals.alcohol, data.standardDrinkGrams),
              standardDrinkGrams: data.standardDrinkGrams,
            }
          : eatenTotals;
      const planned =
        plannedTotals.alcohol !== undefined
          ? {
              ...plannedTotals,
              standardDrinks: alcoholGramsToStandardDrinks(plannedTotals.alcohol, data.standardDrinkGrams),
              standardDrinkGrams: data.standardDrinkGrams,
            }
          : plannedTotals;
      const dayTargets = getTargetsForDate(date, data.targets);
      return {
        ownerId,
        date,
        targets: dayTargets,
        eaten,
        planned,
        remainingKcal: Math.round(dayTargets.kcal - eaten.kcal - planned.kcal),
        entryCount: dayEntries.length,
        entries: dayEntries.map((e) => ({
          id: e.id,
          hour: e.hour,
          name: e.name,
          brand: e.brand,
          totalGrams: e.totalGrams,
          kcal: e.kcal,
          protein: e.protein,
          fat: e.fat,
          carbs: e.carbs,
          ...(e.alcohol !== undefined ? { alcohol: e.alcohol } : {}),
          status: e.status ?? "eaten",
        })),
      };
    }

    case "get_food_log": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const dateTo = asDateKey(args.dateTo, todayKey);
      const dateFrom = asDateKey(args.dateFrom, shiftDateKey(dateTo, -6));
      const data = await loadTargetedOwnerData(client, ownerId, [{ entityType: "food_entry", dateFrom, dateTo }]);
      const filtered = data.entries.filter((e) => e.date >= dateFrom && e.date <= dateTo);
      const limit = Math.max(
        1,
        Math.min(FOOD_LOG_MAX_LIMIT, Math.floor(asNonNegNumber(args.limit, FOOD_LOG_DEFAULT_LIMIT)) || 1),
      );
      const truncated = filtered.length > limit;
      // Entries are chronological; keep the most recent `limit` so the latest days stay complete.
      const entries = truncated ? filtered.slice(filtered.length - limit) : filtered;
      return {
        ownerId,
        dateFrom,
        dateTo,
        count: entries.length,
        totalCount: filtered.length,
        truncated,
        entries,
      };
    }

    case "get_weight_and_body_composition": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const days = Math.max(1, Math.min(365, Math.floor(asNonNegNumber(args.days, 30)) || 30));
      const cutoff = shiftDateKey(todayKey, -(days - 1));
      const data = await loadTargetedOwnerData(client, ownerId, [
        { entityType: "weight_entry" },
        { entityType: "body_fat_entry" },
        { entityType: "lean_body_mass_entry" },
      ]);
      const weights = data.weightEntries.filter((w) => w.date >= cutoff);
      const bodyFat = data.bodyFatEntries.filter((b) => b.date >= cutoff);
      const leanMass = data.leanBodyMassEntries.filter((m) => m.date >= cutoff);
      return {
        ownerId,
        days,
        latestWeight: weights[weights.length - 1] ?? null,
        latestBodyFat: bodyFat[bodyFat.length - 1] ?? null,
        latestLeanBodyMass: leanMass[leanMass.length - 1] ?? null,
        weightEntries: weights,
        bodyFatEntries: bodyFat,
        leanBodyMassEntries: leanMass,
      };
    }

    case "get_dynamic_tdee": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const date = asDateKey(args.date, todayKey);
      const data = await loadTargetedOwnerData(client, ownerId, [
        // No lower bound: the TDEE window is anchored on the last weigh-in, however old that is.
        { entityType: "food_entry", dateTo: date },
        { entityType: "weight_entry", dateTo: date },
        { entityType: "goal_plan" },
        { entityType: "daily_targets" },
      ]);
      const estimate = computeDynamicTdee({
        entries: data.entries,
        weightEntries: data.weightEntries,
        todayKey: date,
        goalPlan: data.goalPlan,
      });
      const history = computeDynamicTdeeHistory({
        entries: data.entries,
        weightEntries: data.weightEntries,
        todayKey: date,
        goalPlan: data.goalPlan,
        maxDays: 90,
      });
      return { ownerId, date, estimate, history };
    }

    case "get_macro_compliance": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const date = asDateKey(args.date, todayKey);
      const windowDays: 7 | 30 = args.windowDays === 30 ? 30 : 7;
      const foodFrom = shiftDateKey(date, -(windowDays + 2));
      const data = await loadTargetedOwnerData(client, ownerId, [
        { entityType: "food_entry", dateFrom: foodFrom, dateTo: date },
        { entityType: "daily_targets" },
      ]);
      return {
        ownerId,
        date,
        compliance: computeMacroCompliance(data.entries, data.targets, date, windowDays),
      };
    }

    case "get_goal_plan": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const data = await loadTargetedOwnerData(client, ownerId, [
        { entityType: "daily_targets" },
        { entityType: "goal_plan" },
      ]);
      return {
        ownerId,
        targets: data.targets,
        goalPlan: data.goalPlan ?? null,
      };
    }

    case "search_foods": {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query) throw new Error("query is required");
      const limit = Math.max(1, Math.min(50, Math.floor(asNonNegNumber(args.limit, 15)) || 15));
      let activeOverlay: FoodItem[] = [];
      try {
        activeOverlay = await loadActiveCuratedFoodsCached(client);
      } catch {
        activeOverlay = [];
      }
      const mergedCatalog = mergeCuratedWithStaples(activeOverlay, POLISH_FOOD_STAPLES);
      const localHits = searchFoodsLocally(mergedCatalog, query, limit);
      const sqliteRes = searchSqliteFoods(query, limit);
      const sqliteHits = dedupeAgainstCurated(sqliteRes.items, activeOverlay);
      const seen = new Set(localHits.map((f) => f.id));
      const merged = [...localHits];
      for (const item of sqliteHits) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          merged.push(item);
        }
        if (merged.length >= limit) break;
      }
      return { query, count: merged.length, items: merged.slice(0, limit) };
    }

    case "quick_add_calories": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const kcal = roundKcal(asNonNegNumber(args.kcal, -1));
      if (kcal < 0) throw new Error("kcal must be a non-negative number");
      const protein = roundMacro(asNonNegNumber(args.protein, 0));
      const fat = roundMacro(asNonNegNumber(args.fat, 0));
      const carbs = roundMacro(asNonNegNumber(args.carbs, 0));
      const date = asDateKey(args.date, todayKey);
      const rawHour = args.hour !== undefined ? Math.floor(asNonNegNumber(args.hour, now.getHours())) : now.getHours();
      const hour = Math.max(0, Math.min(23, rawHour)) as Hour;
      const name = typeof args.name === "string" && args.name.trim() ? args.name.trim() : "Quick Add";
      const nowIso = now.toISOString();
      const id = `mcp-entry-${crypto.randomUUID()}`;
      const entry: FoodEntry = {
        id,
        date,
        hour,
        foodId: `quick-${id}`,
        name,
        source: "quick-add",
        servingId: "serving",
        servingLabel: "Quick Add",
        servingGrams: 1,
        amount: 1,
        totalGrams: 1,
        kcal,
        protein,
        fat,
        carbs,
        status: "eaten",
        loggedAt: nowIso,
      };
      const pushRes = await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId,
        deviceId: "diana-mcp",
        platform: "web",
        records: [
          {
            mutationId: `mcp-${crypto.randomUUID()}`,
            ownerId,
            entityType: "food_entry",
            recordId: id,
            op: "upsert",
            updatedAt: nowIso,
            dateKey: date,
            payload: entry as unknown as Record<string, unknown>,
          },
        ],
      });
      return { ok: true, entry, serverSeq: pushRes.serverSeq };
    }

    case "log_weight": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const weightKg = Math.round(asNonNegNumber(args.weightKg, -1) * 100) / 100;
      if (weightKg < 20 || weightKg > 400) throw new Error("weightKg must be between 20 and 400");
      const date = asDateKey(args.date, todayKey);
      const nowIso = now.toISOString();
      const id = `mcp-weight-${crypto.randomUUID()}`;
      const entry: WeightEntry = {
        id,
        date,
        recordedAt: nowIso,
        weightKg,
        source: "manual",
      };
      const pushRes = await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId,
        deviceId: "diana-mcp",
        platform: "web",
        records: [
          {
            mutationId: `mcp-${crypto.randomUUID()}`,
            ownerId,
            entityType: "weight_entry",
            recordId: id,
            op: "upsert",
            updatedAt: nowIso,
            dateKey: date,
            payload: entry as unknown as Record<string, unknown>,
          },
        ],
      });
      return { ok: true, entry, serverSeq: pushRes.serverSeq };
    }

    case "delete_food_entry": {
      const ownerId = await resolveOwnerId(client, args.ownerId, auth);
      const entryId = typeof args.entryId === "string" ? args.entryId.trim() : "";
      if (!entryId) throw new Error("entryId is required");
      await ensureSyncSchema(client);

      const existingEntryRes = await client.execute({
        sql: `SELECT payload_json FROM sync_records
              WHERE owner_id = ? AND entity_type = 'food_entry' AND record_id = ? AND op != 'delete'
              LIMIT 1`,
        args: [ownerId, entryId],
      });
      let photoId: string | null = null;
      const rawExistingPayload = existingEntryRes.rows[0]?.payload_json;
      if (rawExistingPayload != null) {
        try {
          const parsed: unknown = JSON.parse(String(rawExistingPayload));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const candidate = (parsed as Record<string, unknown>).photoId;
            if (typeof candidate === "string" && candidate.trim().length > 0) {
              photoId = candidate.trim();
            }
          }
        } catch {
          // Ignore malformed payload JSON.
        }
      }

      const nowIso = now.toISOString();
      let pushRes = await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId,
        deviceId: "diana-mcp",
        platform: "web",
        records: [
          {
            mutationId: `mcp-${crypto.randomUUID()}`,
            ownerId,
            entityType: "food_entry",
            recordId: entryId,
            op: "delete",
            updatedAt: nowIso,
          },
        ],
      });

      if (photoId) {
        const remainingEntries = await client.execute({
          sql: `SELECT payload_json FROM sync_records
                WHERE owner_id = ? AND entity_type = 'food_entry' AND op != 'delete' AND payload_json LIKE ?`,
          args: [ownerId, `%${JSON.stringify(photoId)}%`],
        });
        let stillReferenced = false;
        for (const row of remainingEntries.rows) {
          if (row.payload_json == null) continue;
          try {
            const parsed: unknown = JSON.parse(String(row.payload_json));
            if (
              parsed &&
              typeof parsed === "object" &&
              !Array.isArray(parsed) &&
              (parsed as Record<string, unknown>).photoId === photoId
            ) {
              stillReferenced = true;
              break;
            }
          } catch {
            // Ignore malformed payload JSON.
          }
        }

        if (!stillReferenced) {
          pushRes = await applySyncPush(client, {
            schemaVersion: SYNC_SCHEMA_VERSION,
            ownerId,
            deviceId: "diana-mcp",
            platform: "web",
            records: [
              {
                mutationId: `mcp-${crypto.randomUUID()}`,
                ownerId,
                entityType: "food_photo",
                recordId: photoId,
                op: "delete",
                updatedAt: nowIso,
              },
            ],
          });
        }
      }

      return { ok: true, deletedEntryId: entryId, serverSeq: pushRes.serverSeq };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleMcpRpc(
  client: Client,
  driver: SyncDbDriver,
  rpc: JsonRpcRequest,
  now: Date = new Date(),
  auth: McpAuthContext = { mode: "session" },
): Promise<JsonRpcResponse | null> {
  const isNotification = rpc.id === undefined;
  const id: JsonRpcId = rpc.id ?? null;

  switch (rpc.method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
        },
      };

    case "notifications/initialized":
      return isNotification ? null : { jsonrpc: "2.0", id, result: {} };

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      };

    case "tools/call": {
      const params = rpc.params ?? {};
      const toolName = typeof params.name === "string" ? params.name : "";
      const rawArgs = params.arguments;
      const toolArgs =
        rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};

      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing tool name" },
        };
      }

      try {
        const output = await executeTool(client, driver, toolName, toolArgs, now, auth);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(output) }],
            structuredContent: output,
            isError: false,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Tool execution failed";
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: message }],
            isError: true,
          },
        };
      }
    }

    default:
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${rpc.method}` },
      };
  }
}
