import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client, InStatement, ResultSet, TransactionMode } from "@libsql/client";
import {
  computeDynamicTdee,
  computeDynamicTdeeHistory,
  computeMacroCompliance,
  shiftDateKey,
  sumMacros,
  SYNC_SCHEMA_VERSION,
  type BodyFatEntry,
  type DailyTargets,
  type FoodEntry,
  type GoalPlan,
  type LeanBodyMassEntry,
  type WeightEntry,
} from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "./authDb";
import { handleMcpRpc, MCP_TOOLS } from "./mcpServer";
import { applySyncPush, createSyncDbClient, ensureSyncSchema } from "./syncDb";

describe("Diana MCP server", () => {
  let client: Client;
  const fixedNow = new Date("2026-12-25T10:30:00.000Z");

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("handles initialize, ping, and tools/list", async () => {
    const init = await handleMcpRpc(client, "sqlite", { jsonrpc: "2.0", id: 1, method: "initialize" }, fixedNow);
    expect(init?.error).toBeUndefined();
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe("diana-mcp");

    const list = await handleMcpRpc(client, "sqlite", { jsonrpc: "2.0", id: 2, method: "tools/list" }, fixedNow);
    const tools = (list?.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools.length).toBe(MCP_TOOLS.length);
    expect(tools.some((t) => t.name === "get_day_summary")).toBe(true);
    expect(tools.some((t) => t.name === "quick_add_calories")).toBe(true);

    const notif = await handleMcpRpc(
      client,
      "sqlite",
      { jsonrpc: "2.0", method: "notifications/initialized" },
      fixedNow,
    );
    expect(notif).toBeNull();
  });

  it("supports quick_add_calories, get_day_summary, log_weight, list_owners, and delete_food_entry", async () => {
    const addRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "quick_add_calories",
          arguments: {
            ownerId: "owner-1",
            date: "2026-12-25",
            hour: 9,
            kcal: 520,
            protein: 42,
            fat: 14,
            carbs: 55,
            name: "Oatmeal & whey",
          },
        },
      },
      fixedNow,
      { mode: "admin" },
    );
    const added = (addRes?.result as { structuredContent: { entry: { id: string }; serverSeq: number } })
      .structuredContent;
    expect(added.serverSeq).toBe(1);

    // Single owner auto-resolves without passing ownerId!
    const summaryRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    const summary = (
      summaryRes?.result as {
        structuredContent: { ownerId: string; eaten: { kcal: number; protein: number }; entryCount: number };
      }
    ).structuredContent;
    expect(summary.ownerId).toBe("owner-1");
    expect(summary.eaten.kcal).toBe(520);
    expect(summary.eaten.protein).toBe(42);
    expect(summary.entryCount).toBe(1);

    const weightRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "log_weight", arguments: { weightKg: 84.6, date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((weightRes?.result as { isError: boolean }).isError).toBe(false);

    const compRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_weight_and_body_composition", arguments: { days: 30 } },
      },
      fixedNow,
      { mode: "admin" },
    );
    const comp = (compRes?.result as { structuredContent: { latestWeight: { weightKg: number } } }).structuredContent;
    expect(comp.latestWeight.weightKg).toBe(84.6);

    const delRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "delete_food_entry", arguments: { entryId: added.entry.id } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((delRes?.result as { isError: boolean }).isError).toBe(false);

    const afterDel = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((afterDel?.result as { structuredContent: { entryCount: number } }).structuredContent.entryCount).toBe(0);
  });

  it("searches curated Polish staples via search_foods", async () => {
    const res = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "search_foods", arguments: { query: "twarog", limit: 5 } },
      },
      fixedNow,
    );
    const content = (res?.result as { structuredContent: { count: number; items: Array<{ name: string }> } })
      .structuredContent;
    expect(content.count).toBeGreaterThan(0);
  });

  it("blocks anonymous MCP access to Google-bound owners and pins session callers to their own ownerId", async () => {
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bound", email: "bound@example.com" },
      { currentOwnerId: "bound-owner-1" },
    );

    // Anonymous caller cannot access bound owner
    const anonRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { ownerId: "bound-owner-1", date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "anonymous" },
    );
    expect((anonRes?.result as { isError: boolean }).isError).toBe(true);

    // Session caller can access its own bound owner, and cannot target another owner
    const ownSessionRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "session", ownerId: "bound-owner-1" },
    );
    expect((ownSessionRes?.result as { isError: boolean }).isError).toBe(false);

    const crossSessionRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { ownerId: "other-owner", date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "session", ownerId: "bound-owner-1" },
    );
    expect((crossSessionRes?.result as { isError: boolean }).isError).toBe(true);
  });

  it("produces exact parity with full-dataset analytics and dramatically reduces rows read and DB round-trips", async () => {
    const ownerId = "parity-owner";
    const todayKey = "2026-12-25";
    const nowIso = "2026-12-25T10:30:00.000Z";
    const auth = { mode: "session" as const, ownerId };

    // Build a realistic multi-month dataset (200 days: 600 food entries, 100 weight entries,
    // body fat, lean mass, settings, preferences with dayFlags, plus tombstones and a NULL date_key row).
    const allFoodEntries: FoodEntry[] = [];
    const allWeightEntries: WeightEntry[] = [];
    const allBodyFatEntries: BodyFatEntry[] = [];
    const allLeanMassEntries: LeanBodyMassEntry[] = [];

    type PushRecord = Parameters<typeof applySyncPush>[1]["records"][number];
    const pushRecords: PushRecord[] = [];

    for (let dayOffset = -199; dayOffset <= 0; dayOffset += 1) {
      const date = shiftDateKey(todayKey, dayOffset);
      for (let meal = 0; meal < 3; meal += 1) {
        const id = `food-${dayOffset}-${meal}`;
        const hour = (8 + meal * 5) as FoodEntry["hour"];
        const entry: FoodEntry = {
          id,
          date,
          hour,
          foodId: `staple-${meal}`,
          name: `Meal ${meal}`,
          source: "polish-staples",
          servingId: "g100",
          servingLabel: "100 g",
          servingGrams: 100,
          amount: 1,
          totalGrams: 100,
          kcal: 650 + meal * 100,
          protein: 45 + meal * 5,
          fat: 20 + meal * 2,
          carbs: 70 + meal * 10,
          status: dayOffset === 0 && meal === 2 ? "planned" : "eaten",
          loggedAt: `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`,
        };
        allFoodEntries.push(entry);
        pushRecords.push({
          mutationId: `mut-${id}`,
          ownerId,
          entityType: "food_entry",
          recordId: id,
          op: "upsert",
          updatedAt: nowIso,
          // Deliberately leave dateKey omitted on one today entry to test `date_key IS NULL` fallback
          ...(dayOffset === 0 && meal === 0 ? {} : { dateKey: date }),
          payload: entry as unknown as Record<string, unknown>,
        });
      }
    }

    // Add a food entry on today that is subsequently deleted (tombstone must not reappear)
    const deletedFoodId = "food-deleted-today";
    const deletedFood: FoodEntry = {
      id: deletedFoodId,
      date: todayKey,
      hour: 12,
      foodId: "staple-del",
      name: "Deleted Meal",
      source: "quick-add",
      servingId: "serving",
      servingLabel: "Quick Add",
      servingGrams: 1,
      amount: 1,
      totalGrams: 1,
      kcal: 999,
      protein: 50,
      fat: 30,
      carbs: 100,
      status: "eaten",
      loggedAt: `${todayKey}T12:00:00.000Z`,
    };
    pushRecords.push({
      mutationId: "mut-del-upsert",
      ownerId,
      entityType: "food_entry",
      recordId: deletedFoodId,
      op: "upsert",
      updatedAt: "2026-12-25T09:00:00.000Z",
      dateKey: todayKey,
      payload: deletedFood as unknown as Record<string, unknown>,
    });

    // 100 weight entries spanning 200 days (every 2 days) so 7d EMA warmup depends on early history
    for (let i = 0; i < 100; i += 1) {
      const dayOffset = -(198 - i * 2);
      const date = shiftDateKey(todayKey, dayOffset);
      const id = `weight-${i}`;
      const entry: WeightEntry = {
        id,
        date,
        recordedAt: `${date}T07:00:00.000Z`,
        weightKg: Math.round((86 - i * 0.05 + Math.sin(i) * 0.25) * 100) / 100,
        source: "manual",
      };
      allWeightEntries.push(entry);
      pushRecords.push({
        mutationId: `mut-${id}`,
        ownerId,
        entityType: "weight_entry",
        recordId: id,
        op: "upsert",
        updatedAt: nowIso,
        dateKey: date,
        payload: entry as unknown as Record<string, unknown>,
      });
    }

    // Body fat and lean body mass entries
    for (let i = 0; i < 10; i += 1) {
      const date = shiftDateKey(todayKey, -i * 5);
      const bf: BodyFatEntry = {
        id: `bf-${i}`,
        date,
        recordedAt: `${date}T07:05:00.000Z`,
        percentage: 18 - i * 0.1,
        source: "health-connect",
      };
      const lbm: LeanBodyMassEntry = {
        id: `lbm-${i}`,
        date,
        recordedAt: `${date}T07:05:00.000Z`,
        massKg: 66 + i * 0.05,
        source: "health-connect",
      };
      allBodyFatEntries.push(bf);
      allLeanMassEntries.push(lbm);
      pushRecords.push(
        {
          mutationId: `mut-${bf.id}`,
          ownerId,
          entityType: "body_fat_entry",
          recordId: bf.id,
          op: "upsert",
          updatedAt: nowIso,
          dateKey: date,
          payload: bf as unknown as Record<string, unknown>,
        },
        {
          mutationId: `mut-${lbm.id}`,
          ownerId,
          entityType: "lean_body_mass_entry",
          recordId: lbm.id,
          op: "upsert",
          updatedAt: nowIso,
          dateKey: date,
          payload: lbm as unknown as Record<string, unknown>,
        },
      );
    }

    const targets: DailyTargets = { kcal: 2300, protein: 165, fat: 70, carbs: 245 };
    const goalPlan: GoalPlan = {
      currentWeightKg: 81.0,
      targetWeightKg: 77.0,
      targetDate: shiftDateKey(todayKey, 80),
      priority: "high-protein",
      activityLevel: "moderate",
      estimatedMaintenanceKcal: 2650,
      weeklyRateKg: -0.35,
      dailyDeltaKcal: -385,
      plannedTargets: targets,
      updatedAt: nowIso,
    };

    pushRecords.push(
      {
        mutationId: "mut-targets",
        ownerId,
        entityType: "daily_targets",
        recordId: "singleton",
        op: "upsert",
        updatedAt: nowIso,
        payload: targets as unknown as Record<string, unknown>,
      },
      {
        mutationId: "mut-goal",
        ownerId,
        entityType: "goal_plan",
        recordId: "singleton",
        op: "upsert",
        updatedAt: nowIso,
        payload: goalPlan as unknown as Record<string, unknown>,
      },
      {
        mutationId: "mut-prefs",
        ownerId,
        entityType: "preferences",
        recordId: "singleton",
        op: "upsert",
        updatedAt: nowIso,
        payload: {
          timelineStartHour: 6,
          timelineEndHour: 22,
          dayFlags: { [shiftDateKey(todayKey, -1)]: "partial" },
        },
      },
    );

    for (let i = 0; i < pushRecords.length; i += 100) {
      await applySyncPush(client, {
        schemaVersion: SYNC_SCHEMA_VERSION,
        ownerId,
        deviceId: "test-device",
        platform: "ios",
        records: pushRecords.slice(i, i + 100),
      });
    }

    // Delete the tombstone record in a subsequent push
    await applySyncPush(client, {
      schemaVersion: SYNC_SCHEMA_VERSION,
      ownerId,
      deviceId: "test-device",
      platform: "ios",
      records: [
        {
          mutationId: "mut-del-tombstone",
          ownerId,
          entityType: "food_entry",
          recordId: deletedFoodId,
          op: "delete",
          updatedAt: "2026-12-25T10:00:00.000Z",
        },
      ],
    });

    // Sort reference arrays identically to the old full-dataset loader
    allFoodEntries.sort(
      (a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt),
    );
    allWeightEntries.sort((a, b) => a.date.localeCompare(b.date));
    allBodyFatEntries.sort((a, b) => a.date.localeCompare(b.date));
    allLeanMassEntries.sort((a, b) => a.date.localeCompare(b.date));

    // Instrument client to measure DB round-trips and rows read per tool
    const metrics = { roundTrips: 0, rowsRead: 0 };
    const meteredClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return async (stmt: InStatement): Promise<ResultSet> => {
            const res = await target.execute(stmt);
            metrics.roundTrips += 1;
            metrics.rowsRead += res.rows.length;
            return res;
          };
        }
        if (prop === "batch") {
          return async (stmts: InStatement[], mode?: TransactionMode): Promise<ResultSet[]> => {
            const results = await target.batch(stmts, mode);
            metrics.roundTrips += 1;
            for (const r of results) metrics.rowsRead += r.rows.length;
            return results;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    await ensureSyncSchema(meteredClient);

    const callTool = async <T>(name: string, args: Record<string, unknown>) => {
      metrics.roundTrips = 0;
      metrics.rowsRead = 0;
      const res = await handleMcpRpc(
        meteredClient,
        "sqlite",
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        fixedNow,
        auth,
      );
      const result = res?.result as { isError: boolean; structuredContent: T };
      expect(result.isError).toBe(false);
      return {
        data: result.structuredContent,
        roundTrips: metrics.roundTrips,
        rowsRead: metrics.rowsRead,
      };
    };

    // 1. get_goal_plan: 1 round-trip, 2 rows (daily_targets + goal_plan)
    const goalRes = await callTool<{ ownerId: string; targets: DailyTargets; goalPlan: GoalPlan | null }>(
      "get_goal_plan",
      {},
    );
    expect(goalRes.roundTrips).toBe(1);
    expect(goalRes.rowsRead).toBe(2);
    expect(goalRes.data).toEqual({ ownerId, targets, goalPlan });

    // 2. get_day_summary: 1 round-trip, only today's 3 entries (incl. NULL date_key) + daily_targets, no tombstone
    const todayEntries = allFoodEntries.filter((e) => e.date === todayKey);
    const dayRes = await callTool<{
      ownerId: string;
      date: string;
      targets: DailyTargets;
      eaten: ReturnType<typeof sumMacros>;
      planned: ReturnType<typeof sumMacros>;
      remainingKcal: number;
      entryCount: number;
      entries: Array<{ id: string }>;
    }>("get_day_summary", { date: todayKey });
    expect(dayRes.roundTrips).toBe(1);
    expect(dayRes.rowsRead).toBe(4); // 3 today food entries + 1 daily_targets
    expect(dayRes.data.entryCount).toBe(3);
    expect(dayRes.data.entries.map((e) => e.id)).toEqual(todayEntries.map((e) => e.id));
    expect(dayRes.data.eaten).toEqual(sumMacros(todayEntries.filter((e) => e.status !== "planned")));
    expect(dayRes.data.planned).toEqual(sumMacros(todayEntries.filter((e) => e.status === "planned")));

    // 3. get_food_log (7d): 1 round-trip, only 21 food rows (7 days * 3 meals)
    const dateFrom7 = shiftDateKey(todayKey, -6);
    const logRes = await callTool<{
      ownerId: string;
      dateFrom: string;
      dateTo: string;
      count: number;
      entries: FoodEntry[];
    }>("get_food_log", { dateFrom: dateFrom7, dateTo: todayKey });
    const expectedLog = allFoodEntries.filter((e) => e.date >= dateFrom7 && e.date <= todayKey);
    expect(logRes.roundTrips).toBe(1);
    expect(logRes.rowsRead).toBe(expectedLog.length);
    expect(logRes.data.entries).toEqual(expectedLog);

    // 4. get_macro_compliance (7d): 1 round-trip, exact parity with full-dataset computeMacroCompliance
    const comp7Res = await callTool<{
      ownerId: string;
      date: string;
      compliance: ReturnType<typeof computeMacroCompliance>;
    }>("get_macro_compliance", { windowDays: 7, date: todayKey });
    expect(comp7Res.roundTrips).toBe(1);
    expect(comp7Res.rowsRead).toBeLessThan(40); // ~10 days * 3 meals + 1 daily_targets
    expect(comp7Res.data.compliance).toEqual(computeMacroCompliance(allFoodEntries, targets, todayKey, 7));

    // 5. get_weight_and_body_composition (30d): 1 round-trip, skips all 600 food entries and pre-cutoff history
    const cutoff30 = shiftDateKey(todayKey, -29);
    const bodyRes = await callTool<{
      ownerId: string;
      days: number;
      latestWeight: WeightEntry | null;
      latestBodyFat: BodyFatEntry | null;
      latestLeanBodyMass: LeanBodyMassEntry | null;
      weightEntries: WeightEntry[];
      bodyFatEntries: BodyFatEntry[];
      leanBodyMassEntries: LeanBodyMassEntry[];
    }>("get_weight_and_body_composition", { days: 30 });
    expect(bodyRes.roundTrips).toBe(1);
    expect(bodyRes.rowsRead).toBe(
      [...allWeightEntries, ...allBodyFatEntries, ...allLeanMassEntries].filter((e) => e.date >= cutoff30).length,
    );
    expect(bodyRes.data.weightEntries).toEqual(allWeightEntries.filter((w) => w.date >= cutoff30));
    expect(bodyRes.data.bodyFatEntries).toEqual(allBodyFatEntries.filter((b) => b.date >= cutoff30));
    expect(bodyRes.data.leanBodyMassEntries).toEqual(allLeanMassEntries.filter((m) => m.date >= cutoff30));

    // 6. get_dynamic_tdee: 1 round-trip, exact EMA warmup & history parity with full-dataset computation
    const tdeeRes = await callTool<{
      ownerId: string;
      date: string;
      estimate: ReturnType<typeof computeDynamicTdee>;
      history: ReturnType<typeof computeDynamicTdeeHistory>;
    }>("get_dynamic_tdee", { date: todayKey });
    const expectedEstimate = computeDynamicTdee({
      entries: allFoodEntries,
      weightEntries: allWeightEntries,
      todayKey,
      goalPlan,
      targets,
    });
    const expectedHistory = computeDynamicTdeeHistory({
      entries: allFoodEntries,
      weightEntries: allWeightEntries,
      todayKey,
      goalPlan,
      targets,
      maxDays: 90,
    });
    expect(tdeeRes.roundTrips).toBe(1);
    // All food and weights up to `date` (the window follows the last weigh-in, however old) + goal_plan + daily_targets
    expect(tdeeRes.rowsRead).toBe(allFoodEntries.length + allWeightEntries.length + 2);
    expect(tdeeRes.data.estimate).toEqual(expectedEstimate);
    expect(tdeeRes.data.history).toEqual(expectedHistory);
  });

  describe("get_dynamic_tdee targeted loading edge cases", () => {
    const ownerId = "tdee-owner";
    const date = "2026-12-25";
    const auth = { mode: "session" as const, ownerId };
    type PushRecord = Parameters<typeof applySyncPush>[1]["records"][number];

    const makeWeight = (id: string, daysBefore: number, weightKg: number): WeightEntry => {
      const day = shiftDateKey(date, -daysBefore);
      return { id, date: day, recordedAt: `${day}T07:00:00.000Z`, weightKg, source: "manual" };
    };

    // One entry per day with calories that differ every day, so averaging over a truncated window changes the result.
    const makeVaryingFood = (oldestDaysBefore: number): FoodEntry[] =>
      Array.from({ length: oldestDaysBefore + 1 }, (_, i) => {
        const daysBefore = oldestDaysBefore - i;
        const day = shiftDateKey(date, -daysBefore);
        return {
          id: `food-${daysBefore}`,
          date: day,
          hour: 12,
          foodId: "staple",
          name: "Meal",
          source: "polish-staples",
          servingId: "g100",
          servingLabel: "100 g",
          servingGrams: 100,
          amount: 1,
          totalGrams: 100,
          kcal: 1500 + daysBefore * 9 + (daysBefore % 5) * 40,
          protein: 100,
          fat: 60,
          carbs: 200,
          status: "eaten",
          loggedAt: `${day}T12:00:00.000Z`,
        };
      });

    const toRecord = (
      entityType: "food_entry" | "weight_entry",
      entry: FoodEntry | WeightEntry,
      updatedAt = "2026-12-25T08:00:00.000Z",
    ): PushRecord => ({
      mutationId: `mut-${entry.id}-${updatedAt}`,
      ownerId,
      entityType,
      recordId: entry.id,
      op: "upsert",
      updatedAt,
      dateKey: entry.date,
      payload: entry as unknown as Record<string, unknown>,
    });

    const push = async (records: PushRecord[]) => {
      for (let i = 0; i < records.length; i += 100) {
        await applySyncPush(client, {
          schemaVersion: SYNC_SCHEMA_VERSION,
          ownerId,
          deviceId: "test-device",
          platform: "ios",
          records: records.slice(i, i + 100),
        });
      }
    };

    const callTool = async <T>(name: string, args: Record<string, unknown>, target: Client = client): Promise<T> => {
      const res = await handleMcpRpc(
        target,
        "sqlite",
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        fixedNow,
        auth,
      );
      const result = res?.result as { isError: boolean; structuredContent: T };
      expect(result.isError).toBe(false);
      return result.structuredContent;
    };

    type TdeeResult = {
      estimate: ReturnType<typeof computeDynamicTdee>;
      history: ReturnType<typeof computeDynamicTdeeHistory>;
    };

    const expectTdeeParity = async (entries: FoodEntry[], weightEntries: WeightEntry[]): Promise<TdeeResult> => {
      const actual = await callTool<TdeeResult>("get_dynamic_tdee", { date });
      const input = { entries, weightEntries, todayKey: date };
      expect(actual.estimate).toEqual(computeDynamicTdee(input));
      expect(actual.history).toEqual(computeDynamicTdeeHistory({ ...input, maxDays: 90 }));
      return actual;
    };

    it("stays ready with exact parity when the last weigh-in is months old", async () => {
      const food = makeVaryingFood(160);
      const weights = [makeWeight("w-150", 150, 84), makeWeight("w-143", 143, 83.6), makeWeight("w-136", 136, 83.1)];
      await push([...food.map((f) => toRecord("food_entry", f)), ...weights.map((w) => toRecord("weight_entry", w))]);

      const { estimate } = await expectTdeeParity(food, weights);
      expect(estimate).toMatchObject({
        status: "ready",
        windowStartDate: shiftDateKey(date, -150),
        windowEndDate: shiftDateKey(date, -136),
        trackedFoodDays: 14,
        daysSinceLastWeighIn: 136,
      });
    });

    it("keeps exact history parity when a weigh-in gap precedes the 90-day history start", async () => {
      const food = makeVaryingFood(160);
      const weights = [
        makeWeight("w-150", 150, 85),
        makeWeight("w-120", 120, 83.8),
        makeWeight("w-20", 20, 81),
        makeWeight("w-10", 10, 80.6),
        makeWeight("w-1", 1, 80.1),
      ];
      await push([...food.map((f) => toRecord("food_entry", f)), ...weights.map((w) => toRecord("weight_entry", w))]);

      const { estimate, history } = await expectTdeeParity(food, weights);
      expect(estimate.status).toBe("ready");
      // The first history point still uses the 150 -> 120 days-ago weigh-in window.
      expect(history.points[0]?.date).toBe(shiftDateKey(date, -89));
    });

    it("breaks same-day weigh-in ties by server_seq when readings are edited out of order", async () => {
      const food = makeVaryingFood(30);
      const start = makeWeight("w-start", 14, 82);
      const first = makeWeight("w-first", 0, 81);
      const second = makeWeight("w-second", 0, 80);
      const editedFirst: WeightEntry = { ...first, weightKg: 81.5 };
      await push([
        ...food.map((f) => toRecord("food_entry", f)),
        toRecord("weight_entry", start),
        toRecord("weight_entry", first),
        toRecord("weight_entry", second),
      ]);
      // Editing the first reading gives it the highest server_seq while it keeps its original rowid.
      await push([toRecord("weight_entry", editedFirst, "2026-12-25T09:00:00.000Z")]);

      const seqOrder = [start, second, editedFirst];
      const body = await callTool<{ latestWeight: WeightEntry | null; weightEntries: WeightEntry[] }>(
        "get_weight_and_body_composition",
        { days: 30 },
      );
      expect(body.weightEntries).toEqual(seqOrder);
      expect(body.latestWeight).toEqual(editedFirst);

      const { estimate } = await expectTdeeParity(food, seqOrder);
      expect(estimate.status).toBe("ready");
    });

    it("keeps every targeted query on the owner/type/date index", async () => {
      await ensureSyncSchema(client);
      const statements: InStatement[] = [];
      const recordingClient = new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "batch") {
            return (stmts: InStatement[], mode?: TransactionMode) => {
              statements.push(...stmts);
              return target.batch(stmts, mode);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      await ensureSyncSchema(recordingClient);
      statements.length = 0;

      for (const name of [
        "get_goal_plan",
        "get_day_summary",
        "get_food_log",
        "get_weight_and_body_composition",
        "get_macro_compliance",
        "get_dynamic_tdee",
      ]) {
        await callTool(name, {}, recordingClient);
      }

      expect(statements.length).toBeGreaterThan(0);
      for (const stmt of statements) {
        if (typeof stmt === "string") throw new Error("Expected a parameterized statement");
        const plan = await client.execute({ ...stmt, sql: `EXPLAIN QUERY PLAN ${stmt.sql}` });
        expect(plan.rows.map((row) => String(row.detail)).join("\n")).toContain("idx_sync_records_owner_type_date");
      }
    });
  });

  describe("get_weight_and_body_composition date-bounded loading", () => {
    const ownerId = "body-owner";
    const today = "2026-12-25";
    type PushRecord = Parameters<typeof applySyncPush>[1]["records"][number];
    type BodyComp = {
      days: number;
      latestWeight: WeightEntry | null;
      latestBodyFat: BodyFatEntry | null;
      latestLeanBodyMass: LeanBodyMassEntry | null;
      weightEntries: WeightEntry[];
      bodyFatEntries: BodyFatEntry[];
      leanBodyMassEntries: LeanBodyMassEntry[];
    };
    type Seeded = { weights: WeightEntry[]; bodyFat: BodyFatEntry[]; leanMass: LeanBodyMassEntry[] };

    /** Seeds one weight, body fat and lean mass reading per day for each `daysBefore` offset. */
    const seed = async (offsets: number[], nullDateKeyOffsets: number[] = []): Promise<Seeded> => {
      const seeded: Seeded = { weights: [], bodyFat: [], leanMass: [] };
      const records: PushRecord[] = [];
      const toRecord = (
        entityType: PushRecord["entityType"],
        entry: { id: string; date: string },
        nullDateKey: boolean,
      ): PushRecord => ({
        mutationId: `mut-${entry.id}`,
        ownerId,
        entityType,
        recordId: entry.id,
        op: "upsert",
        updatedAt: "2026-12-25T08:00:00.000Z",
        ...(nullDateKey ? {} : { dateKey: entry.date }),
        payload: entry as unknown as Record<string, unknown>,
      });
      const rows = [
        ...offsets.map((d) => ({ d, nullDateKey: false })),
        ...nullDateKeyOffsets.map((d) => ({ d, nullDateKey: true })),
      ];
      for (const { d, nullDateKey } of rows) {
        const suffix = nullDateKey ? `legacy-${d}` : `${d}`;
        const date = shiftDateKey(today, -d);
        const recordedAt = `${date}T07:00:00.000Z`;
        const w: WeightEntry = { id: `w-${suffix}`, date, recordedAt, weightKg: 80 + d * 0.01, source: "manual" };
        const bf: BodyFatEntry = { id: `bf-${suffix}`, date, recordedAt, percentage: 18 + d * 0.01, source: "manual" };
        const lbm: LeanBodyMassEntry = {
          id: `lbm-${suffix}`,
          date,
          recordedAt,
          massKg: 66 - d * 0.01,
          source: "manual",
        };
        seeded.weights.push(w);
        seeded.bodyFat.push(bf);
        seeded.leanMass.push(lbm);
        records.push(
          toRecord("weight_entry", w, nullDateKey),
          toRecord("body_fat_entry", bf, nullDateKey),
          toRecord("lean_body_mass_entry", lbm, nullDateKey),
        );
      }
      for (let i = 0; i < records.length; i += 100) {
        await applySyncPush(client, {
          schemaVersion: SYNC_SCHEMA_VERSION,
          ownerId,
          deviceId: "test-device",
          platform: "ios",
          records: records.slice(i, i + 100),
        });
      }
      const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
      seeded.weights.sort(byDate);
      seeded.bodyFat.sort(byDate);
      seeded.leanMass.sort(byDate);
      return seeded;
    };

    /** Reference result: the old behaviour of loading every row and filtering in JS. */
    const expected = (seeded: Seeded, days: number): BodyComp => {
      const cutoff = shiftDateKey(today, -(days - 1));
      const weightEntries = seeded.weights.filter((e) => e.date >= cutoff);
      const bodyFatEntries = seeded.bodyFat.filter((e) => e.date >= cutoff);
      const leanBodyMassEntries = seeded.leanMass.filter((e) => e.date >= cutoff);
      return {
        days,
        latestWeight: weightEntries[weightEntries.length - 1] ?? null,
        latestBodyFat: bodyFatEntries[bodyFatEntries.length - 1] ?? null,
        latestLeanBodyMass: leanBodyMassEntries[leanBodyMassEntries.length - 1] ?? null,
        weightEntries,
        bodyFatEntries,
        leanBodyMassEntries,
      };
    };

    const callBodyComp = async (days: number) => {
      const statements: InStatement[] = [];
      let rowsRead = 0;
      const metered = new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "batch") {
            return async (stmts: InStatement[], mode?: TransactionMode) => {
              statements.push(...stmts);
              const results = await target.batch(stmts, mode);
              for (const r of results) rowsRead += r.rows.length;
              return results;
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      // Schema setup is memoised per client object, so run it on the proxy first and only count the tool's reads.
      await ensureSyncSchema(metered);
      statements.length = 0;
      rowsRead = 0;
      const res = await handleMcpRpc(
        metered,
        "sqlite",
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_weight_and_body_composition", arguments: { days } },
        },
        fixedNow,
        { mode: "session", ownerId },
      );
      const result = res?.result as { isError: boolean; structuredContent: BodyComp & { ownerId: string } };
      expect(result.isError).toBe(false);
      const { ownerId: returnedOwner, ...data } = result.structuredContent;
      expect(returnedOwner).toBe(ownerId);
      return { data, rowsRead, statements };
    };

    const year = Array.from({ length: 365 }, (_, i) => i);

    it("keeps exact parity for days=30 over a year of history, including legacy NULL date_key rows", async () => {
      // Legacy rows without a date_key: one inside the window (must be returned), one far outside (must be dropped).
      const seeded = await seed(year, [3, 200]);
      const { data, rowsRead } = await callBodyComp(30);
      expect(data).toEqual(expected(seeded, 30));
      expect(data.weightEntries).toHaveLength(31);
      expect(data.latestWeight?.date).toBe(today);
      // 30 days x 3 types, plus the 2 x 3 NULL date_key rows the SQL bound must still include.
      expect(rowsRead).toBe(30 * 3 + 2 * 3);
    });

    it("returns empty arrays and null latest values when every reading predates the window", async () => {
      const seeded = await seed(Array.from({ length: 100 }, (_, i) => 60 + i));
      const { data, rowsRead } = await callBodyComp(30);
      expect(data).toEqual(expected(seeded, 30));
      expect(data).toMatchObject({
        latestWeight: null,
        latestBodyFat: null,
        latestLeanBodyMass: null,
        weightEntries: [],
        bodyFatEntries: [],
        leanBodyMassEntries: [],
      });
      expect(rowsRead).toBe(0);
    });

    it("reads rows in proportion to days on the owner/type/date index", async () => {
      const seeded = await seed(year);
      for (const days of [1, 7, 30, 90, 365]) {
        const { data, rowsRead, statements } = await callBodyComp(days);
        expect(data).toEqual(expected(seeded, days));
        expect(rowsRead).toBe(days * 3);
        expect(statements).toHaveLength(3);
        for (const stmt of statements) {
          if (typeof stmt === "string") throw new Error("Expected a parameterized statement");
          expect(stmt.sql).toContain("date_key >= ?");
          const plan = await client.execute({ ...stmt, sql: `EXPLAIN QUERY PLAN ${stmt.sql}` });
          expect(plan.rows.map((row) => String(row.detail)).join("\n")).toContain("idx_sync_records_owner_type_date");
        }
      }
    });
  });

  describe("compact output, owner filtering and food log limits", () => {
    type PushRecord = Parameters<typeof applySyncPush>[1]["records"][number];
    type CallResult<T> = { isError: boolean; content: Array<{ type: string; text: string }>; structuredContent: T };

    const makeFood = (id: string, date: string, hour: number): FoodEntry => ({
      id,
      date,
      hour: hour as FoodEntry["hour"],
      foodId: "staple",
      name: "Twaróg",
      source: "polish-staples",
      servingId: "g100",
      servingLabel: "100 g",
      servingGrams: 100,
      amount: 1,
      totalGrams: 100,
      kcal: 160,
      protein: 18,
      fat: 5,
      carbs: 4,
      status: "eaten",
      loggedAt: `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`,
    });

    const seedFood = async (ownerId: string, entries: FoodEntry[]) => {
      const records: PushRecord[] = entries.map((e) => ({
        mutationId: `mut-${ownerId}-${e.id}`,
        ownerId,
        entityType: "food_entry",
        recordId: e.id,
        op: "upsert",
        updatedAt: "2026-12-25T08:00:00.000Z",
        dateKey: e.date,
        payload: e as unknown as Record<string, unknown>,
      }));
      for (let i = 0; i < records.length; i += 100) {
        await applySyncPush(client, {
          schemaVersion: SYNC_SCHEMA_VERSION,
          ownerId,
          deviceId: "test-device",
          platform: "ios",
          records: records.slice(i, i + 100),
        });
      }
    };

    // 7 days x 24 hours = 168 entries, all inside the default 7-day window.
    const weekOfFood = (): FoodEntry[] =>
      Array.from({ length: 7 * 24 }, (_, i) =>
        makeFood(`f-${i}`, shiftDateKey("2026-12-25", -Math.floor(i / 24)), i % 24),
      );

    const callTool = async <T>(
      name: string,
      args: Record<string, unknown>,
      ownerId: string,
    ): Promise<CallResult<T>> => {
      const res = await handleMcpRpc(
        client,
        "sqlite",
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        fixedNow,
        { mode: "session", ownerId },
      );
      const result = res?.result as CallResult<T>;
      expect(result.isError).toBe(false);
      return result;
    };

    it("filters session-mode list_owners in SQL on the owner index", async () => {
      for (let o = 0; o < 5; o += 1) {
        await seedFood(
          `owner-${o}`,
          Array.from({ length: 20 }, (_, i) => makeFood(`f-${i}`, shiftDateKey("2026-12-25", -i), 12)),
        );
      }

      const executed: InStatement[] = [];
      const recordingClient = new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "execute") {
            return (stmt: InStatement) => {
              executed.push(stmt);
              return target.execute(stmt);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      const res = await handleMcpRpc(
        recordingClient,
        "sqlite",
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_owners", arguments: {} } },
        fixedNow,
        { mode: "session", ownerId: "owner-3" },
      );
      const owners = (res?.result as CallResult<{ owners: Array<{ ownerId: string; recordCount: number }> }>)
        .structuredContent.owners;
      expect(owners).toEqual([expect.objectContaining({ ownerId: "owner-3", recordCount: 20 })]);

      const ownerQuery = executed.find(
        (stmt): stmt is Exclude<InStatement, string> =>
          typeof stmt !== "string" && stmt.sql.includes("GROUP BY owner_id"),
      );
      expect(ownerQuery).toBeDefined();
      expect(ownerQuery!.sql).toContain("WHERE owner_id = ?");
      expect(ownerQuery!.args).toEqual(["owner-3"]);

      const plan = await client.execute({ ...ownerQuery!, sql: `EXPLAIN QUERY PLAN ${ownerQuery!.sql}` });
      const detail = plan.rows.map((row) => String(row.detail)).join("\n");
      expect(detail).toMatch(/SEARCH sync_records USING (COVERING )?INDEX \S+ \(owner_id=\?\)/);
      expect(detail).not.toMatch(/SCAN sync_records/);
    });

    it("returns compact JSON text that parses identically to structuredContent", async () => {
      await seedFood("owner-a", weekOfFood().slice(0, 10));
      for (const name of ["get_food_log", "get_day_summary", "get_dynamic_tdee", "list_owners"]) {
        const result = await callTool<unknown>(name, {}, "owner-a");
        const text = result.content[0]!.text;
        expect(text).not.toContain("\n");
        expect(text).not.toMatch(/[{[,]\s{2}/);
        expect(text).toBe(JSON.stringify(result.structuredContent));
        expect(JSON.parse(text)).toEqual(result.structuredContent);
      }
    });

    type FoodLog = { count: number; totalCount: number; truncated: boolean; entries: FoodEntry[] };

    it("caps get_food_log at limit, keeping the most recent entries and flagging truncation", async () => {
      const all = weekOfFood();
      await seedFood("owner-b", all);
      const chronological = [...all].sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour);

      const limited = (await callTool<FoodLog>("get_food_log", { limit: 50 }, "owner-b")).structuredContent;
      expect(limited.truncated).toBe(true);
      expect(limited.totalCount).toBe(168);
      expect(limited.count).toBe(50);
      expect(limited.entries.map((e) => e.id)).toEqual(chronological.slice(-50).map((e) => e.id));

      const full = (await callTool<FoodLog>("get_food_log", {}, "owner-b")).structuredContent;
      expect(full.truncated).toBe(false);
      expect(full.totalCount).toBe(168);
      expect(full.count).toBe(168);
      expect(full.entries).toHaveLength(168);

      const exact = (await callTool<FoodLog>("get_food_log", { limit: 168 }, "owner-b")).structuredContent;
      expect(exact.truncated).toBe(false);
      expect(exact.count).toBe(168);
    });

    it("clamps get_food_log limit into 1..500 and defaults to 200", async () => {
      const many = Array.from({ length: 600 }, (_, i) =>
        makeFood(`m-${i}`, shiftDateKey("2026-12-25", -Math.floor(i / 100)), i % 24),
      );
      await seedFood("owner-c", many);

      const cases: Array<[unknown, number]> = [
        [undefined, 200],
        [10_000, 500],
        [0, 1],
        [-5, 200],
        [12.9, 12],
        ["abc", 200],
      ];
      for (const [limit, expected] of cases) {
        const args = limit === undefined ? {} : { limit };
        const log = (await callTool<FoodLog>("get_food_log", args, "owner-c")).structuredContent;
        expect(log.count).toBe(expected);
        expect(log.entries).toHaveLength(expected);
        expect(log.totalCount).toBe(600);
        expect(log.truncated).toBe(true);
      }
    });
  });
});
