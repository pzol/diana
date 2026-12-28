import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { SYNC_SCHEMA_VERSION, type FoodItem, type SyncPushRequest } from "@diana/contracts";
import {
  BACKFILL_DEVICE_ID,
  backfillExtendedNutrients,
  extractBarcodeFromFoodRef,
  parseBackfillArgs,
} from "./nutrientBackfill";
import { META_LAST_SERVER_SEQ_KEY, applySyncPush, ensureSyncSchema, pullSyncRecords } from "./syncDb";

function makePushRequest(
  ownerId: string,
  records: SyncPushRequest["records"],
  overrides?: Partial<Omit<SyncPushRequest, "ownerId" | "records">>,
): SyncPushRequest {
  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    ownerId,
    deviceId: overrides?.deviceId ?? "device-1",
    platform: overrides?.platform ?? "android",
    appVersion: overrides?.appVersion ?? "1.0.0",
    build: overrides?.build ?? 48,
    records,
  };
}

function makeOffFoodItem(barcode: string, overrides?: Partial<FoodItem["per100g"]>): FoodItem {
  return {
    id: `off-${barcode}`,
    name: `Produkt ${barcode}`,
    brand: "TestBrand",
    barcode,
    source: "openfoodfacts-pl",
    per100g: {
      kcal: 250,
      protein: 10,
      fat: 8,
      carbs: 34,
      fiber: 4.5,
      sugars: 6.2,
      saturatedFat: 2.1,
      salt: 1.15,
      ...overrides,
    },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
}

describe("extractBarcodeFromFoodRef", () => {
  it("prefers a valid explicit barcode over foodId", () => {
    expect(extractBarcodeFromFoodRef("off-5900000000001", " 5901234567890 ")).toBe("5901234567890");
  });

  it("extracts EAN barcode from off-<barcode> foodId", () => {
    expect(extractBarcodeFromFoodRef("off-5901234567890")).toBe("5901234567890");
    expect(extractBarcodeFromFoodRef("off-12345678")).toBe("12345678");
    expect(extractBarcodeFromFoodRef("off-12345678901234")).toBe("12345678901234");
  });

  it("returns null for invalid barcodes and non-OFF foodIds", () => {
    expect(extractBarcodeFromFoodRef("pl-jajko-kurze")).toBeNull();
    expect(extractBarcodeFromFoodRef("off-1234567")).toBeNull();
    expect(extractBarcodeFromFoodRef("off-123456789012345")).toBeNull();
    expect(extractBarcodeFromFoodRef("off-abc12345678")).toBeNull();
    expect(extractBarcodeFromFoodRef(undefined, "abc")).toBeNull();
    expect(extractBarcodeFromFoodRef(undefined, "1234567")).toBeNull();
  });
});

describe("parseBackfillArgs", () => {
  it("defaults to dry-run without remote OFF or owner filter", () => {
    expect(parseBackfillArgs([])).toEqual({
      apply: false,
      remoteOff: false,
    });
  });

  it("parses --dry-run, --apply, --remote-off, and --owner forms", () => {
    expect(parseBackfillArgs(["--dry-run", "--owner", "owner-1"])).toEqual({
      apply: false,
      remoteOff: false,
      ownerId: "owner-1",
    });

    expect(parseBackfillArgs(["--apply", "--remote-off", "--owner=owner-2"])).toEqual({
      apply: true,
      remoteOff: true,
      ownerId: "owner-2",
    });
  });

  it("rejects conflicting flags, missing owner value, and unknown flags", () => {
    expect(() => parseBackfillArgs(["--apply", "--dry-run"])).toThrow(/Cannot combine --apply and --dry-run/);
    expect(() => parseBackfillArgs(["--owner"])).toThrow(/Missing value for --owner/);
    expect(() => parseBackfillArgs(["--owner", "--apply"])).toThrow(/Missing value for --owner/);
    expect(() => parseBackfillArgs(["--owner="])).toThrow(/Missing value for --owner/);
    expect(() => parseBackfillArgs(["--bogus"])).toThrow(/Unknown argument: --bogus/);
  });
});

describe("backfillExtendedNutrients", () => {
  let client: Client;

  beforeEach(() => {
    client = createClient({ url: ":memory:" });
  });

  afterEach(() => {
    client.close();
  });

  it("backfills food_entry, saved_meal, and custom_food from POLISH_FOOD_STAPLES with accurate scaling", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-entry",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-1",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-1",
            date: "2026-12-20",
            hour: 8,
            foodId: "pl-jajko-kurze",
            name: "Jajko kurze (klasa M)",
            source: "polish-staples",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 150,
            totalGrams: 150,
            kcal: 215,
            protein: 18.9,
            fat: 14.3,
            carbs: 1.1,
            loggedAt: "2026-12-20T08:00:00.000Z",
          },
        },
        {
          mutationId: "m-meal",
          ownerId: "owner-a",
          entityType: "saved_meal",
          recordId: "meal-1",
          op: "upsert",
          updatedAt: "2026-12-20T08:05:00.000Z",
          payload: {
            id: "meal-1",
            title: "Śniadanie",
            typicalHour: 8,
            updatedAt: "2026-12-20T08:05:00.000Z",
            items: [
              {
                id: "item-1",
                foodId: "pl-jajko-kurze",
                name: "Jajko kurze (klasa M)",
                source: "polish-staples",
                servingId: "g",
                servingLabel: "g",
                servingGrams: 1,
                amount: 150,
                totalGrams: 150,
                kcal: 215,
                protein: 18.9,
                fat: 14.3,
                carbs: 1.1,
              },
            ],
          },
        },
        {
          mutationId: "m-custom",
          ownerId: "owner-a",
          entityType: "custom_food",
          recordId: "custom-1",
          op: "upsert",
          updatedAt: "2026-12-20T08:10:00.000Z",
          payload: {
            id: "pl-jajko-kurze",
            name: "Moje jajko",
            source: "custom",
            per100g: {
              kcal: 143,
              protein: 12.6,
              fat: 9.5,
              carbs: 0.7,
            },
            servings: [{ id: "g", label: "g", grams: 1 }],
            defaultServingId: "g",
            defaultAmount: 100,
          },
        },
      ]),
    );

    const beforeSeq = pushRes.serverSeq;
    const nowIso = "2026-12-27T12:00:00.000Z";

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso,
      lookupLocalBarcode: () => null,
    });

    expect(summary).toEqual({
      apply: true,
      scanned: 3,
      updated: 3,
      unchanged: 0,
      skippedInvalid: 0,
      skippedConflict: 0,
      remoteFailed: 0,
      byEntityType: {
        food_entry: 1,
        saved_meal: 1,
        custom_food: 1,
      },
      bySource: {
        staples: 3,
        localSqlite: 0,
        remoteOff: 0,
        alcoholEstimate: 0,
      },
      ownersAffected: 1,
      lastServerSeq: beforeSeq + 3,
    });

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: beforeSeq });
    expect(pulled.records).toHaveLength(3);
    expect(pulled.serverSeq).toBe(beforeSeq + 3);

    const byId = new Map(pulled.records.map((r) => [r.recordId, r]));

    const entry = byId.get("entry-1");
    expect(entry?.deviceId).toBe(BACKFILL_DEVICE_ID);
    expect(entry?.clientUpdatedAt).toBe("2026-12-20T08:00:00.001Z");
    expect(entry?.updatedAt).toBe(nowIso);
    expect(entry?.payload).toMatchObject({
      fiber: 0,
      sugars: 0.6,
      saturatedFat: 4.7,
      salt: 0.54,
    });

    const meal = byId.get("meal-1");
    expect(meal?.deviceId).toBe(BACKFILL_DEVICE_ID);
    const mealItems = (meal?.payload?.items ?? []) as Array<Record<string, unknown>>;
    expect(mealItems[0]).toMatchObject({
      fiber: 0,
      sugars: 0.6,
      saturatedFat: 4.7,
      salt: 0.54,
    });

    const custom = byId.get("custom-1");
    expect(custom?.deviceId).toBe(BACKFILL_DEVICE_ID);
    expect(custom?.payload?.per100g).toMatchObject({
      fiber: 0,
      sugars: 0.4,
      saturatedFat: 3.1,
      salt: 0.36,
    });

    // Idempotent second run updates 0 records and does not advance server_seq.
    const secondRun = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:05:00.000Z",
      lookupLocalBarcode: () => null,
    });
    expect(secondRun.updated).toBe(0);
    expect(secondRun.unchanged).toBe(3);
    expect(secondRun.lastServerSeq).toBe(beforeSeq + 3);
  });

  it("matches custom_food by explicit barcode field at 1x per100g scale", async () => {
    const barcode = "5904444444444";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-custom-barcode",
          ownerId: "owner-a",
          entityType: "custom_food",
          recordId: "custom-bar-1",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          payload: {
            id: "custom-protein-bar",
            name: "Baton białkowy",
            barcode,
            source: "custom",
            per100g: {
              kcal: 380,
              protein: 30,
              fat: 12,
              carbs: 38,
            },
            servings: [{ id: "g", label: "g", grams: 1 }],
            defaultServingId: "g",
            defaultAmount: 50,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: (code) =>
        code === barcode ? makeOffFoodItem(barcode, { fiber: 8.5, sugars: 3.2, saturatedFat: 4.1, salt: 0.65 }) : null,
    });

    expect(summary.updated).toBe(1);
    expect(summary.byEntityType.custom_food).toBe(1);
    expect(summary.bySource.localSqlite).toBe(1);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 1 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.payload?.per100g).toMatchObject({
      fiber: 8.5,
      sugars: 3.2,
      saturatedFat: 4.1,
      salt: 0.65,
    });
  });

  it("uses local SQLite barcode lookup first and deduplicates remote OFF calls across repeated entries", async () => {
    const localBarcode = "5901111111111";
    const remoteBarcode = "5902222222222";

    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-local",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-local",
          op: "upsert",
          updatedAt: "2026-12-20T09:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-local",
            foodId: `off-${localBarcode}`,
            totalGrams: 100,
            kcal: 250,
            protein: 10,
            fat: 8,
            carbs: 34,
          },
        },
        ...Array.from({ length: 5 }, (_, idx) => ({
          mutationId: `m-remote-${idx}`,
          ownerId: "owner-a",
          entityType: "food_entry" as const,
          recordId: `entry-remote-${idx}`,
          op: "upsert" as const,
          updatedAt: "2026-12-20T10:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: `entry-remote-${idx}`,
            foodId: `off-${remoteBarcode}`,
            totalGrams: 50,
            kcal: 125,
            protein: 5,
            fat: 4,
            carbs: 17,
          },
        })),
      ]),
    );

    const lookupLocalBarcode = vi.fn((barcode: string): FoodItem | null => {
      if (barcode === localBarcode) {
        return makeOffFoodItem(localBarcode, { fiber: 5, sugars: 2, saturatedFat: 1.5, salt: 0.85 });
      }
      // Simulate local SQLite row without extended nutrients for remoteBarcode.
      if (barcode === remoteBarcode) {
        return {
          ...makeOffFoodItem(remoteBarcode),
          per100g: { kcal: 250, protein: 10, fat: 8, carbs: 34 },
        };
      }
      return null;
    });

    const lookupRemoteBarcode = vi.fn(async (barcode: string): Promise<FoodItem | null> => {
      if (barcode === remoteBarcode) {
        return makeOffFoodItem(remoteBarcode, { fiber: 3.2, sugars: 8.4, saturatedFat: 2.2, salt: 1.24 });
      }
      return null;
    });

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode,
      lookupRemoteBarcode,
    });

    expect(summary.updated).toBe(6);
    expect(summary.bySource).toEqual({
      staples: 0,
      localSqlite: 1,
      remoteOff: 5,
      alcoholEstimate: 0,
    });
    expect(lookupLocalBarcode).toHaveBeenCalledTimes(2);
    expect(lookupRemoteBarcode).toHaveBeenCalledTimes(1);
    expect(lookupRemoteBarcode).toHaveBeenCalledWith(remoteBarcode);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 6 });
    expect(pulled.records).toHaveLength(6);
    const remoteEntry = pulled.records.find((r) => r.recordId === "entry-remote-0");
    expect(remoteEntry?.payload).toMatchObject({
      fiber: 1.6,
      sugars: 4.2,
      saturatedFat: 1.1,
      salt: 0.62,
    });
  });

  it("cascades from partial local SQLite match to remote OFF to fill remaining missing nutrients", async () => {
    const barcode = "5905555555555";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-cascade",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-cascade",
          op: "upsert",
          updatedAt: "2026-12-20T09:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-cascade",
            foodId: `off-${barcode}`,
            totalGrams: 100,
            kcal: 250,
            protein: 10,
            fat: 8,
            carbs: 34,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => ({
        ...makeOffFoodItem(barcode),
        per100g: { kcal: 250, protein: 10, fat: 8, carbs: 34, salt: 0.42 },
      }),
      lookupRemoteBarcode: async () =>
        makeOffFoodItem(barcode, { fiber: 5.5, sugars: 7.1, saturatedFat: 1.9, salt: 0.99 }),
    });

    expect(summary.updated).toBe(1);
    expect(summary.bySource).toEqual({
      staples: 0,
      localSqlite: 1,
      remoteOff: 1,
      alcoholEstimate: 0,
    });

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 1 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.payload).toMatchObject({
      fiber: 5.5,
      sugars: 7.1,
      saturatedFat: 1.9,
      salt: 0.42,
    });
  });

  it("tracks remoteFailed when remote barcode lookup is degraded or throws", async () => {
    const degradedBarcode = "5906666666666";
    const throwingBarcode = "5907777777777";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-degraded",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-degraded",
          op: "upsert",
          updatedAt: "2026-12-20T09:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-degraded",
            foodId: `off-${degradedBarcode}`,
            totalGrams: 100,
            kcal: 200,
            protein: 8,
            fat: 5,
            carbs: 30,
          },
        },
        {
          mutationId: "m-throws",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-throws",
          op: "upsert",
          updatedAt: "2026-12-20T09:05:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-throws",
            foodId: `off-${throwingBarcode}`,
            totalGrams: 100,
            kcal: 200,
            protein: 8,
            fat: 5,
            carbs: 30,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
      lookupRemoteBarcode: async (barcode) => {
        if (barcode === degradedBarcode) {
          return { item: null, remoteStatus: "degraded" };
        }
        throw new Error("OFF upstream timeout");
      },
    });

    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(2);
    expect(summary.remoteFailed).toBe(2);
  });

  it("never overwrites existing numeric extended nutrients including 0", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-partial",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-partial",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-partial",
            foodId: "off-5903333333333",
            totalGrams: 100,
            kcal: 250,
            protein: 10,
            fat: 8,
            carbs: 34,
            fiber: 0,
            sugars: 9.9,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () =>
        makeOffFoodItem("5903333333333", { fiber: 7.5, sugars: 1.1, saturatedFat: 2.3, salt: 0.77 }),
    });

    expect(summary.updated).toBe(1);
    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 1 });
    expect(pulled.records[0]?.payload).toMatchObject({
      fiber: 0,
      sugars: 9.9,
      saturatedFat: 2.3,
      salt: 0.77,
    });
  });

  it("does not mutate sync_records or server_seq during dry-run", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-dry",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-dry",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-dry",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: false,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.apply).toBe(false);
    expect(summary.updated).toBe(1);
    expect(summary.skippedConflict).toBe(0);
    expect(summary.lastServerSeq).toBe(pushRes.serverSeq);

    const pulledAfter = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: pushRes.serverSeq });
    expect(pulledAfter.records).toHaveLength(0);

    const allPulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 0 });
    expect(allPulled.records[0]?.payload?.salt).toBeUndefined();
    expect(allPulled.records[0]?.deviceId).toBe("device-1");
  });

  it("handles future-dated client_updated_at by stamping existing + 1ms", async () => {
    const futureTs = "2026-12-30T15:00:00.500Z";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-future",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-future",
          op: "upsert",
          updatedAt: futureTs,
          dateKey: "2026-12-20",
          payload: {
            id: "entry-future",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );

    await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 1 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.clientUpdatedAt).toBe("2026-12-30T15:00:00.501Z");
    expect(Date.parse(pulled.records[0]!.clientUpdatedAt)).toBeGreaterThan(Date.parse(futureTs));
  });

  it("preserves unsynced offline client edits timestamped between original write and backfill time", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-orig",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-offline",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-offline",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );

    const backfillNow = "2026-12-27T12:00:00.000Z";
    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: backfillNow,
      lookupLocalBarcode: () => null,
    });
    expect(summary.updated).toBe(1);

    // A device that was offline edits the entry on Dec 25 (after Dec 20, before Dec 27 backfill) and pushes later.
    const offlinePush = await applySyncPush(
      client,
      makePushRequest(
        "owner-a",
        [
          {
            mutationId: "m-offline-edit",
            ownerId: "owner-a",
            entityType: "food_entry",
            recordId: "entry-offline",
            op: "upsert",
            updatedAt: "2026-12-25T10:00:00.000Z",
            dateKey: "2026-12-20",
            payload: {
              id: "entry-offline",
              foodId: "pl-jajko-kurze",
              totalGrams: 200,
              kcal: 286,
              protein: 25.2,
              fat: 19,
              carbs: 1.4,
            },
          },
        ],
        { deviceId: "offline-device" },
      ),
    );

    expect(offlinePush.applied).toBe(1);
    expect(offlinePush.ignoredStale).toBe(0);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: summary.lastServerSeq });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.payload?.totalGrams).toBe(200);
    expect(pulled.records[0]?.deviceId).toBe("offline-device");
  });

  it("does not overwrite a concurrent edit that lands mid-run and reports skippedConflict", async () => {
    const barcode = "5908888888888";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-race-init",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-race-edit",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-race-edit",
            foodId: `off-${barcode}`,
            totalGrams: 100,
            kcal: 250,
            protein: 10,
            fat: 8,
            carbs: 34,
          },
        },
      ]),
    );

    let concurrentSeq = 0;
    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
      lookupRemoteBarcode: async (code) => {
        // Simulate a user editing the record while the backfill is waiting on remote OFF.
        const concurrentPush = await applySyncPush(
          client,
          makePushRequest("owner-a", [
            {
              mutationId: "m-race-concurrent",
              ownerId: "owner-a",
              entityType: "food_entry",
              recordId: "entry-race-edit",
              op: "upsert",
              updatedAt: "2026-12-27T11:59:00.000Z",
              dateKey: "2026-12-20",
              payload: {
                id: "entry-race-edit",
                foodId: `off-${barcode}`,
                totalGrams: 250,
                kcal: 625,
                protein: 25,
                fat: 20,
                carbs: 85,
              },
            },
          ]),
        );
        concurrentSeq = concurrentPush.serverSeq;
        return makeOffFoodItem(code);
      },
    });

    expect(summary.updated).toBe(0);
    expect(summary.skippedConflict).toBe(1);
    expect(summary.lastServerSeq).toBe(concurrentSeq);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 0 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.payload?.totalGrams).toBe(250);
    expect(pulled.records[0]?.deviceId).toBe("device-1");
  });

  it("does not resurrect or overwrite a concurrent delete that lands mid-run", async () => {
    const barcode = "5909999999999";
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-del-init",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-race-delete",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-race-delete",
            foodId: `off-${barcode}`,
            totalGrams: 100,
            kcal: 250,
            protein: 10,
            fat: 8,
            carbs: 34,
          },
        },
      ]),
    );

    let deleteSeq = 0;
    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
      lookupRemoteBarcode: async (code) => {
        const delPush = await applySyncPush(
          client,
          makePushRequest("owner-a", [
            {
              mutationId: "m-del-concurrent",
              ownerId: "owner-a",
              entityType: "food_entry",
              recordId: "entry-race-delete",
              op: "delete",
              updatedAt: "2026-12-27T11:59:00.000Z",
              dateKey: "2026-12-20",
            },
          ]),
        );
        deleteSeq = delPush.serverSeq;
        return makeOffFoodItem(code);
      },
    });

    expect(summary.updated).toBe(0);
    expect(summary.skippedConflict).toBe(1);
    expect(summary.lastServerSeq).toBe(deleteSeq);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 0 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.op).toBe("delete");
    expect(pulled.records[0]?.payload).toBeNull();
  });

  it("handles >200 updates across batch boundaries and advances sync_meta.last_server_seq cleanly", async () => {
    const count = 205;
    const initialPush = await applySyncPush(
      client,
      makePushRequest(
        "owner-batch",
        Array.from({ length: count }, (_, idx) => ({
          mutationId: `m-batch-${idx}`,
          ownerId: "owner-batch",
          entityType: "food_entry" as const,
          recordId: `entry-batch-${idx}`,
          op: "upsert" as const,
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: `entry-batch-${idx}`,
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        })),
      ),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.scanned).toBe(count);
    expect(summary.updated).toBe(count);
    expect(summary.skippedConflict).toBe(0);
    expect(summary.lastServerSeq).toBe(initialPush.serverSeq + count);

    // Verify sync_meta.last_server_seq directly.
    const metaRow = await client.execute({
      sql: "SELECT value FROM sync_meta WHERE key = ?",
      args: [META_LAST_SERVER_SEQ_KEY],
    });
    expect(Number.parseInt(String(metaRow.rows[0]?.value), 10)).toBe(summary.lastServerSeq);

    // Verify a subsequent normal sync push allocates serverSeq = lastServerSeq + 1 without collision.
    const nextPush = await applySyncPush(
      client,
      makePushRequest("owner-batch", [
        {
          mutationId: "m-after-batch",
          ownerId: "owner-batch",
          entityType: "food_entry",
          recordId: "entry-after-batch",
          op: "upsert",
          updatedAt: "2026-12-27T13:00:00.000Z",
          dateKey: "2026-12-27",
          payload: {
            id: "entry-after-batch",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );
    expect(nextPush.applied).toBe(1);
    expect(nextPush.serverSeq).toBe(summary.lastServerSeq + 1);

    const pulledBackfilled = await pullSyncRecords(client, {
      ownerId: "owner-batch",
      sinceSeq: initialPush.serverSeq,
      limit: 500,
    });
    expect(pulledBackfilled.records).toHaveLength(count + 1);
    expect(pulledBackfilled.records[0]?.payload?.salt).toBe(0.36);
    expect(pulledBackfilled.records[count - 1]?.payload?.salt).toBe(0.36);
  });

  it("respects ownerId filter without touching other owners", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-a",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "entry-a",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-a",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );
    await applySyncPush(
      client,
      makePushRequest("owner-b", [
        {
          mutationId: "m-b",
          ownerId: "owner-b",
          entityType: "food_entry",
          recordId: "entry-b",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-b",
            foodId: "pl-jajko-kurze",
            totalGrams: 100,
            kcal: 143,
            protein: 12.6,
            fat: 9.5,
            carbs: 0.7,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      ownerId: "owner-a",
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.scanned).toBe(1);
    expect(summary.updated).toBe(1);
    expect(summary.ownersAffected).toBe(1);

    const pulledA = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 2 });
    expect(pulledA.records).toHaveLength(1);
    expect(pulledA.records[0]?.payload?.salt).toBe(0.36);

    const pulledB = await pullSyncRecords(client, { ownerId: "owner-b", sinceSeq: 0 });
    expect(pulledB.records).toHaveLength(1);
    expect(pulledB.records[0]?.payload?.salt).toBeUndefined();
  });

  it("skips malformed JSON payloads safely and increments skippedInvalid", async () => {
    await ensureSyncSchema(client);
    await client.execute({
      sql: `INSERT INTO sync_records (
              owner_id, entity_type, record_id, op, date_key, payload_json,
              client_updated_at, server_seq, device_id, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        "owner-a",
        "food_entry",
        "bad-json-1",
        "upsert",
        "2026-12-20",
        "{not-valid-json",
        "2026-12-20T08:00:00.000Z",
        1,
        "device-1",
        "2026-12-20T08:00:00.000Z",
      ],
    });

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.scanned).toBe(1);
    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(0);
    expect(summary.skippedInvalid).toBe(1);
    expect(summary.lastServerSeq).toBe(1);
  });

  it("backfills alcohol from Polish staples on legacy beer entries that already have all 4 label nutrients without triggering remote OFF for non-alcoholic foods", async () => {
    const nonAlcBarcode = "5901234567890";
    await applySyncPush(
      client,
      makePushRequest("owner-beer", [
        {
          mutationId: "m-legacy-beer",
          ownerId: "owner-beer",
          entityType: "food_entry",
          recordId: "entry-legacy-beer",
          op: "upsert",
          updatedAt: "2026-12-20T19:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-legacy-beer",
            date: "2026-12-20",
            hour: 19,
            foodId: "pl-piwo-jasne",
            name: "Piwo jasne pełne (5%)",
            source: "polish-staples",
            servingId: "butelka",
            servingLabel: "butelka / puszka (500 ml)",
            servingGrams: 500,
            amount: 1,
            totalGrams: 500,
            kcal: 215,
            protein: 2.5,
            fat: 0,
            carbs: 18,
            fiber: 0,
            sugars: 0.5,
            saturatedFat: 0,
            salt: 0.05,
            loggedAt: "2026-12-20T19:00:00.000Z",
          },
        },
        {
          mutationId: "m-nonalc-off",
          ownerId: "owner-beer",
          entityType: "food_entry",
          recordId: "entry-nonalc-off",
          op: "upsert",
          updatedAt: "2026-12-20T12:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-nonalc-off",
            date: "2026-12-20",
            hour: 12,
            foodId: `off-${nonAlcBarcode}`,
            name: "Jogurt naturalny",
            source: "openfoodfacts-pl",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 150,
            totalGrams: 150,
            kcal: 90,
            protein: 6,
            fat: 3,
            carbs: 9,
            fiber: 0,
            sugars: 6,
            saturatedFat: 1.5,
            salt: 0.2,
            loggedAt: "2026-12-20T12:00:00.000Z",
          },
        },
      ]),
    );

    const lookupRemoteBarcode = vi.fn(async () => makeOffFoodItem(nonAlcBarcode));
    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      remoteOff: true,
      nowIso: "2026-12-27T12:00:00.000Z",
      lookupLocalBarcode: () => null,
      lookupRemoteBarcode,
    });

    expect(summary.updated).toBe(1);
    expect(summary.unchanged).toBe(1);
    expect(summary.bySource).toEqual({ staples: 1, localSqlite: 0, remoteOff: 0, alcoholEstimate: 0 });
    expect(lookupRemoteBarcode).not.toHaveBeenCalled();

    const pulled = await pullSyncRecords(client, { ownerId: "owner-beer", sinceSeq: 2 });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.recordId).toBe("entry-legacy-beer");
    expect(pulled.records[0]?.payload).toMatchObject({
      fiber: 0,
      sugars: 0.5,
      saturatedFat: 0,
      salt: 0.05,
      alcohol: 19.5,
    });
  });

  it("estimates and backfills alcohol on MacroFactor alcoholic food_entry records and entries without foodId idempotently", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-mf", [
        {
          mutationId: "m-mf-ipa",
          ownerId: "owner-mf",
          entityType: "food_entry",
          recordId: "entry-mf-ipa",
          op: "upsert",
          updatedAt: "2026-12-20T20:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-mf-ipa",
            date: "2026-12-20",
            hour: 20,
            foodId: "mf-ipa",
            name: "Ipa",
            source: "custom",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 1000,
            totalGrams: 1000,
            kcal: 430,
            protein: 5,
            fat: 0,
            carbs: 36,
            loggedAt: "2026-12-20T20:00:00.000Z",
          },
        },
        {
          mutationId: "m-mf-negroni",
          ownerId: "owner-mf",
          entityType: "food_entry",
          recordId: "entry-mf-negroni",
          op: "upsert",
          updatedAt: "2026-12-20T21:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-mf-negroni",
            date: "2026-12-20",
            hour: 21,
            foodId: "mf-negroni-cocktail",
            name: "Negroni Cocktail",
            source: "custom",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 300,
            totalGrams: 300,
            kcal: 567,
            protein: 0,
            fat: 0,
            carbs: 36,
            loggedAt: "2026-12-20T21:00:00.000Z",
          },
        },
        {
          mutationId: "m-mf-sambuca",
          ownerId: "owner-mf",
          entityType: "food_entry",
          recordId: "entry-mf-sambuca",
          op: "upsert",
          updatedAt: "2026-12-20T22:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-mf-sambuca",
            date: "2026-12-20",
            hour: 22,
            foodId: "mf-sambuca",
            name: "Sambuca",
            source: "custom",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 90.9,
            totalGrams: 90.9,
            kcal: 300,
            protein: 0,
            fat: 0,
            carbs: 30,
            loggedAt: "2026-12-20T22:00:00.000Z",
          },
        },
        {
          mutationId: "m-mf-beer",
          ownerId: "owner-mf",
          entityType: "food_entry",
          recordId: "entry-mf-beer",
          op: "upsert",
          updatedAt: "2026-12-20T22:30:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-mf-beer",
            date: "2026-12-20",
            hour: 22,
            foodId: "mf-beer",
            name: "Beer",
            source: "custom",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 350,
            totalGrams: 350,
            kcal: 151,
            protein: 2,
            fat: 0,
            carbs: 12,
            loggedAt: "2026-12-20T22:30:00.000Z",
          },
        },
        {
          mutationId: "m-quick-wine",
          ownerId: "owner-mf",
          entityType: "food_entry",
          recordId: "entry-quick-wine",
          op: "upsert",
          updatedAt: "2026-12-20T23:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-quick-wine",
            date: "2026-12-20",
            hour: 23,
            name: "Red Wine",
            totalGrams: 150,
            kcal: 128,
            protein: 0.1,
            fat: 0,
            carbs: 3.9,
            loggedAt: "2026-12-20T23:00:00.000Z",
          },
        },
      ]),
    );

    const beforeSeq = pushRes.serverSeq;
    const nowIso = "2026-12-28T10:00:00.000Z";
    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso,
      lookupLocalBarcode: () => null,
    });

    expect(summary).toEqual({
      apply: true,
      scanned: 5,
      updated: 5,
      unchanged: 0,
      skippedInvalid: 0,
      skippedConflict: 0,
      remoteFailed: 0,
      byEntityType: {
        food_entry: 5,
        saved_meal: 0,
        custom_food: 0,
      },
      bySource: {
        staples: 0,
        localSqlite: 0,
        remoteOff: 0,
        alcoholEstimate: 5,
      },
      ownersAffected: 1,
      lastServerSeq: beforeSeq + 5,
    });

    const pulled = await pullSyncRecords(client, { ownerId: "owner-mf", sinceSeq: beforeSeq });
    expect(pulled.records).toHaveLength(5);
    const byId = new Map(pulled.records.map((r) => [r.recordId, r]));

    expect(byId.get("entry-mf-ipa")?.deviceId).toBe(BACKFILL_DEVICE_ID);
    expect(byId.get("entry-mf-ipa")?.clientUpdatedAt).toBe("2026-12-20T20:00:00.001Z");
    expect(byId.get("entry-mf-ipa")?.payload?.alcohol).toBe(38);

    expect(byId.get("entry-mf-negroni")?.payload?.alcohol).toBe(60.3);
    expect(byId.get("entry-mf-sambuca")?.payload?.alcohol).toBe(25.7);
    expect(byId.get("entry-mf-beer")?.payload?.alcohol).toBe(13.7);
    expect(byId.get("entry-quick-wine")?.payload?.alcohol).toBe(16);

    const secondRun = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:05:00.000Z",
      lookupLocalBarcode: () => null,
    });
    expect(secondRun.updated).toBe(0);
    expect(secondRun.unchanged).toBe(5);
    expect(secondRun.lastServerSeq).toBe(beforeSeq + 5);
  });

  it("estimates alcohol on alcoholic saved_meal items and custom_food records including 0% non-alcoholic beer", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-alc-entities", [
        {
          mutationId: "m-alc-meal",
          ownerId: "owner-alc-entities",
          entityType: "saved_meal",
          recordId: "meal-friday",
          op: "upsert",
          updatedAt: "2026-12-20T19:00:00.000Z",
          payload: {
            id: "meal-friday",
            title: "Piątkowy wieczór",
            typicalHour: 20,
            updatedAt: "2026-12-20T19:00:00.000Z",
            items: [
              {
                id: "item-ipa",
                foodId: "custom-defender-ipa",
                name: "Defender IPA",
                brand: "Brooklyn Brewery",
                totalGrams: 330,
                kcal: 151.8,
                protein: 1.32,
                fat: 0.33,
                carbs: 11.88,
              },
              {
                id: "item-zero",
                foodId: "custom-lomza-0",
                name: "Łomża piwo bezalkoholowe 0%",
                totalGrams: 500,
                kcal: 115,
                protein: 1.5,
                fat: 0,
                carbs: 26,
              },
            ],
          },
        },
        {
          mutationId: "m-alc-custom",
          ownerId: "owner-alc-entities",
          entityType: "custom_food",
          recordId: "custom-negroni",
          op: "upsert",
          updatedAt: "2026-12-20T19:05:00.000Z",
          payload: {
            id: "custom-negroni",
            name: "Negroni Cocktail",
            source: "custom",
            per100g: {
              kcal: 189,
              protein: 0,
              fat: 0,
              carbs: 12,
            },
            servings: [{ id: "g", label: "g", grams: 1 }],
            defaultServingId: "g",
            defaultAmount: 100,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.updated).toBe(2);
    expect(summary.byEntityType).toEqual({
      food_entry: 0,
      saved_meal: 1,
      custom_food: 1,
    });
    expect(summary.bySource).toEqual({
      staples: 0,
      localSqlite: 0,
      remoteOff: 0,
      alcoholEstimate: 3,
    });

    const pulled = await pullSyncRecords(client, { ownerId: "owner-alc-entities", sinceSeq: pushRes.serverSeq });
    expect(pulled.records).toHaveLength(2);
    const byId = new Map(pulled.records.map((r) => [r.recordId, r]));

    const mealItems = (byId.get("meal-friday")?.payload?.items ?? []) as Array<Record<string, unknown>>;
    expect(mealItems[0]?.alcohol).toBe(13.9);
    expect(mealItems[1]?.alcohol).toBe(0);

    expect(byId.get("custom-negroni")?.payload?.per100g).toMatchObject({
      alcohol: 20.1,
    });

    const secondRun = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:05:00.000Z",
      lookupLocalBarcode: () => null,
    });
    expect(secondRun.updated).toBe(0);
    expect(secondRun.unchanged).toBe(2);
  });

  it("never overwrites existing alcohol values including 0 across food_entry, saved_meal, and custom_food", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-preserve-alc", [
        {
          mutationId: "m-zero-alc-entry",
          ownerId: "owner-preserve-alc",
          entityType: "food_entry",
          recordId: "entry-zero-alc",
          op: "upsert",
          updatedAt: "2026-12-20T20:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-zero-alc",
            foodId: "mf-ipa",
            name: "Ipa",
            totalGrams: 500,
            kcal: 215,
            protein: 2.5,
            fat: 0,
            carbs: 18,
            alcohol: 0,
          },
        },
        {
          mutationId: "m-pos-alc-entry",
          ownerId: "owner-preserve-alc",
          entityType: "food_entry",
          recordId: "entry-pos-alc",
          op: "upsert",
          updatedAt: "2026-12-20T20:05:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-pos-alc",
            foodId: "mf-negroni-cocktail",
            name: "Negroni Cocktail",
            totalGrams: 300,
            kcal: 567,
            protein: 0,
            fat: 0,
            carbs: 36,
            alcohol: 42.5,
          },
        },
        {
          mutationId: "m-existing-alc-custom",
          ownerId: "owner-preserve-alc",
          entityType: "custom_food",
          recordId: "custom-existing-alc",
          op: "upsert",
          updatedAt: "2026-12-20T20:10:00.000Z",
          payload: {
            id: "custom-existing-alc",
            name: "Negroni Cocktail",
            source: "custom",
            per100g: {
              kcal: 189,
              protein: 0,
              fat: 0,
              carbs: 12,
              alcohol: 15.5,
            },
            servings: [{ id: "g", label: "g", grams: 1 }],
            defaultServingId: "g",
            defaultAmount: 100,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(3);
    expect(summary.bySource.alcoholEstimate).toBe(0);
    expect(summary.lastServerSeq).toBe(pushRes.serverSeq);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-preserve-alc", sinceSeq: 0 });
    const byId = new Map(pulled.records.map((r) => [r.recordId, r]));
    expect(byId.get("entry-zero-alc")?.payload?.alcohol).toBe(0);
    expect(byId.get("entry-pos-alc")?.payload?.alcohol).toBe(42.5);
    expect(byId.get("custom-existing-alc")?.payload?.per100g).toMatchObject({ alcohol: 15.5 });
  });

  it("does not estimate alcohol for non-alcoholic foods", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-nonalc", [
        {
          mutationId: "m-psyllium",
          ownerId: "owner-nonalc",
          entityType: "food_entry",
          recordId: "entry-psyllium",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-psyllium",
            foodId: "mf-psyllium",
            name: "Łuski psyllium",
            totalGrams: 10,
            kcal: 20,
            protein: 0.2,
            fat: 0,
            carbs: 0.5,
          },
        },
        {
          mutationId: "m-olive-oil",
          ownerId: "owner-nonalc",
          entityType: "food_entry",
          recordId: "entry-olive-oil",
          op: "upsert",
          updatedAt: "2026-12-20T12:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-olive-oil",
            foodId: "mf-olive-oil",
            name: "Oliwa z oliwek",
            totalGrams: 15,
            kcal: 135,
            protein: 0,
            fat: 15,
            carbs: 0,
          },
        },
        {
          mutationId: "m-patatas",
          ownerId: "owner-nonalc",
          entityType: "food_entry",
          recordId: "entry-patatas",
          op: "upsert",
          updatedAt: "2026-12-20T18:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-patatas",
            foodId: "mf-patatas",
            name: "Tapas patatas bravas",
            totalGrams: 200,
            kcal: 360,
            protein: 6,
            fat: 14,
            carbs: 40,
          },
        },
        {
          mutationId: "m-vinegar",
          ownerId: "owner-nonalc",
          entityType: "food_entry",
          recordId: "entry-vinegar",
          op: "upsert",
          updatedAt: "2026-12-20T19:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-vinegar",
            foodId: "mf-vinegar",
            name: "Apple cider vinegar",
            totalGrams: 100,
            kcal: 22,
            protein: 0,
            fat: 0,
            carbs: 0.9,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(4);
    expect(summary.bySource.alcoholEstimate).toBe(0);
    expect(summary.lastServerSeq).toBe(pushRes.serverSeq);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-nonalc", sinceSeq: 0 });
    for (const record of pulled.records) {
      expect(record.payload?.alcohol).toBeUndefined();
    }
  });

  it("skips quick-add entries with synthetic placeholder weights (100g app / 1g MCP)", async () => {
    const pushRes = await applySyncPush(
      client,
      makePushRequest("owner-quickadd", [
        {
          mutationId: "m-qa-wine",
          ownerId: "owner-quickadd",
          entityType: "food_entry",
          recordId: "entry-qa-wine",
          op: "upsert",
          updatedAt: "2026-12-20T20:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-qa-wine",
            name: "Wino 2 kieliszki",
            source: "quick-add",
            totalGrams: 100,
            kcal: 250,
            protein: 0,
            fat: 0,
            carbs: 5,
          },
        },
        {
          mutationId: "m-qa-mcp-beer",
          ownerId: "owner-quickadd",
          entityType: "food_entry",
          recordId: "entry-qa-mcp-beer",
          op: "upsert",
          updatedAt: "2026-12-20T21:00:00.000Z",
          dateKey: "2026-12-20",
          payload: {
            id: "entry-qa-mcp-beer",
            name: "Beer",
            source: "quick-add",
            totalGrams: 1,
            kcal: 150,
            protein: 1,
            fat: 0,
            carbs: 12,
          },
        },
      ]),
    );

    const summary = await backfillExtendedNutrients(client, {
      apply: true,
      nowIso: "2026-12-28T10:00:00.000Z",
      lookupLocalBarcode: () => null,
    });

    expect(summary.updated).toBe(0);
    expect(summary.unchanged).toBe(2);
    expect(summary.bySource.alcoholEstimate).toBe(0);
    expect(summary.lastServerSeq).toBe(pushRes.serverSeq);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-quickadd", sinceSeq: 0 });
    for (const record of pulled.records) {
      expect(record.payload?.alcohol).toBeUndefined();
    }
  });
});
