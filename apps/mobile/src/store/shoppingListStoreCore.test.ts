import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildWeeklyShoppingList, makeShoppingRangeKey, type DateKey, type ShoppingListRecord } from "@diana/contracts";
import {
  createShoppingListStore,
  SHOPPING_LIST_STORAGE_KEY,
  type ShoppingListStorageLike,
} from "./shoppingListStoreCore";

function makeMemoryStorage(initial?: Record<string, string>): ShoppingListStorageLike & {
  data: Map<string, string>;
  setItemCalls: number;
  removeItemCalls: number;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  const storage = {
    data,
    setItemCalls: 0,
    removeItemCalls: 0,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.setItemCalls += 1;
      data.set(key, value);
    },
    removeItem: async (key: string) => {
      storage.removeItemCalls += 1;
      data.delete(key);
    },
  };
  return storage;
}

function makeValidRecord(weekKey: DateKey): ShoppingListRecord {
  return {
    weekKey,
    listStartedAt: "2026-05-04T09:00:00.000Z",
    acquiredByKey: {
      "food-chicken:raw": {
        grams: 900,
        name: "Pierś z kurczaka",
        aisle: "meat-fish",
        updatedAt: "2026-05-04T09:00:00.000Z",
      },
    },
    roundUpRecipeIds: ["recipe-pasta"],
    manualItems: [
      {
        id: "manual-1",
        name: "Paper towels",
        quantityLabel: "2 rolls",
        aisle: "other",
        checked: false,
        createdAt: "2026-05-04T08:00:00.000Z",
      },
    ],
    updatedAt: "2026-05-04T09:00:00.000Z",
  };
}

describe("shoppingListStoreCore", () => {
  it("hydrates defensively on empty, corrupt, and partially malformed storage", async () => {
    const emptyStorage = makeMemoryStorage();
    const store1 = createShoppingListStore(emptyStorage);
    assert.equal(store1.getSnapshot().hydrated, false);
    await store1.hydrate();
    assert.equal(store1.getSnapshot().hydrated, true);
    assert.deepEqual(store1.getSnapshot().listsByWeek, {});
    assert.deepEqual(store1.getSnapshot().aisleOverridesByKey, {});

    const corruptStorage = makeMemoryStorage({ [SHOPPING_LIST_STORAGE_KEY]: "{not-valid-json" });
    const store2 = createShoppingListStore(corruptStorage);
    await store2.hydrate();
    assert.equal(store2.getSnapshot().hydrated, true);
    assert.deepEqual(store2.getSnapshot().listsByWeek, {});
    assert.deepEqual(store2.getSnapshot().aisleOverridesByKey, {});

    const validRecord = makeValidRecord("2026-05-04");
    const partialPayload = {
      listsByWeek: {
        "2026-05-04": validRecord,
        "2026-05-11": {
          weekKey: "2026-05-18",
          acquiredByKey: {},
          roundUpRecipeIds: [],
          manualItems: [],
          updatedAt: "2026-05-11T00:00:00.000Z",
        },
        "not-a-date": validRecord,
        "2026-05-18": { malformed: true },
      },
      aisleOverrides: {
        "food-chicken": "meat-fish",
        "food-bad": "not-an-aisle",
        "   ": "produce",
      },
    };
    const partialStorage = makeMemoryStorage({
      [SHOPPING_LIST_STORAGE_KEY]: JSON.stringify(partialPayload),
    });
    const store3 = createShoppingListStore(partialStorage);
    await store3.hydrate();
    assert.deepEqual(Object.keys(store3.getSnapshot().listsByWeek), ["2026-05-04"]);
    assert.deepEqual(store3.getSnapshot().listsByWeek["2026-05-04"], validRecord);
    assert.deepEqual(store3.getSnapshot().aisleOverridesByKey, { "food-chicken": "meat-fish" });
  });

  it("preserves valid rows in a week when one acquiredByKey or manualItems row is corrupted", async () => {
    const storage = makeMemoryStorage({
      [SHOPPING_LIST_STORAGE_KEY]: JSON.stringify({
        listsByWeek: {
          "2026-05-04": {
            weekKey: "2026-05-04",
            rangeStart: "2026-05-04",
            rangeEnd: "2026-05-10",
            listStartedAt: "2026-05-04T09:00:00.000Z",
            acquiredByKey: {
              "food-chicken:raw": {
                grams: 900,
                name: "Pierś z kurczaka",
                aisle: "meat-fish",
                updatedAt: "2026-05-04T09:00:00.000Z",
              },
              "food-corrupt:raw": {
                grams: -50,
                name: "",
                aisle: "not-an-aisle",
              },
            },
            tripsByRange: {
              "2026-05-04:2026-05-10": {
                rangeStart: "2026-05-04",
                rangeEnd: "2026-05-10",
                listStartedAt: "2026-05-04T09:00:00.000Z",
                acquiredByKey: {
                  "food-chicken:raw": {
                    grams: 900,
                    name: "Pierś z kurczaka",
                    aisle: "meat-fish",
                    updatedAt: "2026-05-04T09:00:00.000Z",
                  },
                  "food-corrupt:raw": { broken: true },
                },
                updatedAt: "2026-05-04T09:00:00.000Z",
              },
            },
            roundUpRecipeIds: ["recipe-pasta", 123, ""],
            manualItems: [
              {
                id: "manual-good",
                name: "Paper towels",
                aisle: "other",
                checked: false,
                createdAt: "2026-05-04T08:00:00.000Z",
              },
              {
                id: "manual-bad",
                name: "",
                aisle: "invalid",
                checked: "yes",
              },
            ],
            updatedAt: "2026-05-04T09:00:00.000Z",
          },
        },
        aisleOverrides: {},
      }),
    });

    const store = createShoppingListStore(storage);
    await store.hydrate();

    const week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.ok(week, "week must not be wiped by a single malformed row");
    assert.deepEqual(Object.keys(week.acquiredByKey), ["food-chicken:raw"]);
    assert.deepEqual(Object.keys(week.tripsByRange?.["2026-05-04:2026-05-10"]?.acquiredByKey ?? {}), [
      "food-chicken:raw",
    ]);
    assert.deepEqual(week.roundUpRecipeIds, ["recipe-pasta"]);
    assert.equal(week.manualItems.length, 1);
    assert.equal(week.manualItems[0]?.id, "manual-good");
  });

  it("guards against overwriting persisted storage when initial hydrate read fails, and resets guard on clear()", async () => {
    let shouldFailRead = true;
    let writes = 0;
    let removes = 0;
    const storage: ShoppingListStorageLike = {
      getItem: async () => {
        if (shouldFailRead) throw new Error("Simulated AsyncStorage read error");
        return null;
      },
      setItem: async () => {
        writes += 1;
      },
      removeItem: async () => {
        removes += 1;
      },
    };

    const store = createShoppingListStore(storage);
    await store.hydrate();
    assert.equal(store.getSnapshot().hydrated, true);

    await store.setItemAcquired("2026-05-04", "food-chicken:raw", {
      grams: 500,
      name: "Chicken",
      aisle: "meat-fish",
    });
    assert.equal(writes, 0, "must not overwrite persisted storage after read failure");
    assert.equal(store.getSnapshot().listsByWeek["2026-05-04"]?.acquiredByKey["food-chicken:raw"]?.grams, 500);

    await store.clear();
    assert.equal(removes, 1);
    shouldFailRead = false;

    await store.setAisleOverride("food-chicken", "meat-fish");
    assert.equal(writes, 1, "writes resume after explicit clear()");
  });

  it("hydrates before mutating when an action is called pre-hydration", async () => {
    const existingRecord = makeValidRecord("2026-05-04");
    const storage = makeMemoryStorage({
      [SHOPPING_LIST_STORAGE_KEY]: JSON.stringify({
        listsByWeek: { "2026-05-04": existingRecord },
        aisleOverrides: { "food-skyr": "dairy-eggs" },
      }),
    });

    const store = createShoppingListStore(storage);
    await store.setAisleOverride("food-oats", "pantry-dry");

    assert.equal(store.getSnapshot().hydrated, true);
    assert.ok(store.getSnapshot().listsByWeek["2026-05-04"]);
    assert.deepEqual(store.getSnapshot().aisleOverridesByKey, {
      "food-skyr": "dairy-eggs",
      "food-oats": "pantry-dry",
    });
  });

  it("stamps listStartedAt once on first setItemAcquired and clears it when last item is unacquired", async () => {
    const timestamps = [
      "2026-05-04T09:00:00.000Z",
      "2026-05-04T09:15:00.000Z",
      "2026-05-04T09:30:00.000Z",
      "2026-05-04T09:45:00.000Z",
    ];
    let idx = 0;
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => timestamps[Math.min(idx++, timestamps.length - 1)]!,
    });

    // Passing Wednesday normalizes to Monday 2026-05-04.
    await store.setItemAcquired("2026-05-06", "food-chicken:raw", {
      grams: 900,
      name: "Pierś z kurczaka",
      aisle: "meat-fish",
    });

    let week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.ok(week);
    assert.equal(week.listStartedAt, "2026-05-04T09:00:00.000Z");
    assert.equal(week.acquiredByKey["food-chicken:raw"]?.grams, 900);

    await store.setItemAcquired("2026-05-04", "food-eggs:raw", {
      grams: 220,
      count: 4,
      name: "Jaja kurze (L)",
      aisle: "dairy-eggs",
    });

    week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.equal(week?.listStartedAt, "2026-05-04T09:00:00.000Z", "listStartedAt must not be overwritten");
    assert.equal(week?.acquiredByKey["food-eggs:raw"]?.count, 4);

    await store.unacquireItem("2026-05-04", "food-eggs:raw");
    week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.equal(week?.acquiredByKey["food-eggs:raw"], undefined);
    assert.ok(week?.acquiredByKey["food-chicken:raw"]);
    assert.equal(week?.listStartedAt, "2026-05-04T09:00:00.000Z");

    await store.unacquireItem("2026-05-04", "food-chicken:raw");
    week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.equal(week?.acquiredByKey["food-chicken:raw"], undefined);
    assert.equal(week?.listStartedAt, undefined, "unticking the last item clears listStartedAt");
    const tripKey = makeShoppingRangeKey("2026-05-04", "2026-05-10");
    assert.equal(week?.tripsByRange?.[tripKey]?.listStartedAt, undefined);
  });

  it("freezes rangeStart and rangeEnd on first acquired check so Today->Sun does not slide on subsequent days", async () => {
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-06T10:00:00.000Z",
    });

    await store.addMealToShoppingList("2026-05-04", {
      sourceKind: "recipe",
      sourceId: "recipe-chicken",
      title: "Chicken meal",
      multiplierLabel: "1 batch",
      ingredients: [{ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 900, aisle: "meat-fish" }],
    });

    // Wednesday 2026-05-06: default range is Wed..Sun.
    const wedView = buildWeeklyShoppingList({
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek["2026-05-04"] ?? null,
      weekKey: "2026-05-04",
    });
    assert.equal(wedView.rangeStart, "2026-05-06");
    assert.equal(wedView.rangeEnd, "2026-05-10");

    const chicken = wedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(chicken.requiredGrams, 900);

    await store.setItemAcquired(
      "2026-05-04",
      chicken.key,
      { grams: chicken.requiredGrams, name: chicken.name, aisle: chicken.aisle },
      { rangeStart: wedView.rangeStart, rangeEnd: wedView.rangeEnd },
    );

    const record = store.getSnapshot().listsByWeek["2026-05-04"]!;
    assert.equal(record.rangeStart, "2026-05-06");
    assert.equal(record.rangeEnd, "2026-05-10");

    // Next day (Thursday 2026-05-07): range remains frozen at Wed..Sun so chicken stays 900g acquired with 0 spare.
    const thuView = buildWeeklyShoppingList({
      todayDateKey: "2026-05-07",
      record,
      weekKey: "2026-05-04",
    });
    assert.equal(thuView.rangeStart, "2026-05-06");
    assert.equal(thuView.rangeEnd, "2026-05-10");
    const thuChicken = thuView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(thuChicken.status, "acquired");
    assert.equal(thuChicken.requiredGrams, 900);
    assert.equal(thuChicken.spareGrams, undefined);
  });

  it("isolates shopping trips per date range (Mon-Wed vs Thu-Sun) and preserves both when switching back", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    await store.addMealToShoppingList(weekKey, {
      sourceKind: "recipe",
      sourceId: "recipe-chicken",
      title: "Chicken meal",
      multiplierLabel: "1 batch",
      ingredients: [{ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 540, aisle: "meat-fish" }],
    });

    // Trip 1: Mon-Wed -> buy 540g.
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 540, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );

    const monWedView1 = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const monWedChicken1 = monWedView1.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(monWedChicken1.status, "acquired");
    assert.equal(monWedChicken1.requiredGrams, 540);
    assert.equal(monWedChicken1.acquiredGrams, 540);

    // Switch to disjoint Trip 2: Thu-Sun -> fresh trip, 540g to buy.
    await store.setDateRange(weekKey, "2026-05-07", "2026-05-10");
    const thuSunView = buildWeeklyShoppingList({
      todayDateKey: "2026-05-07",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const thuSunChicken = thuSunView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(thuSunChicken.status, "to-buy");
    assert.equal(thuSunChicken.requiredGrams, 540);
    assert.equal(thuSunChicken.acquiredGrams, 0);

    // Switch back to Mon-Wed -> 540g bought is still preserved!
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    const monWedView2 = buildWeeklyShoppingList({
      todayDateKey: "2026-05-07",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const monWedChicken2 = monWedView2.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(monWedChicken2.status, "acquired");
    assert.equal(monWedChicken2.requiredGrams, 540);
    assert.equal(monWedChicken2.acquiredGrams, 540);
  });

  it("supports manual items CRUD and stamps/clears listStartedAt on check/uncheck", async () => {
    const timestamps = [
      "2026-05-04T08:00:00.000Z",
      "2026-05-04T08:30:00.000Z",
      "2026-05-04T08:45:00.000Z",
      "2026-05-04T09:00:00.000Z",
    ];
    let idx = 0;
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => timestamps[Math.min(idx++, timestamps.length - 1)]!,
    });

    const created = await store.addManualItem("2026-05-04", {
      name: "  Olive oil  ",
      quantityLabel: " 1 bottle ",
      aisle: "pantry-dry",
    });
    assert.ok(created);
    assert.equal(created.name, "Olive oil");
    assert.equal(created.quantityLabel, "1 bottle");
    assert.equal(created.checked, false);
    assert.equal(store.getSnapshot().listsByWeek["2026-05-04"]?.listStartedAt, undefined);

    await store.toggleManualItem("2026-05-04", created.id);
    let week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.equal(week?.manualItems[0]?.checked, true);
    assert.equal(week?.listStartedAt, "2026-05-04T08:30:00.000Z");

    await store.toggleManualItem("2026-05-04", created.id);
    week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.equal(week?.manualItems[0]?.checked, false);
    assert.equal(week?.listStartedAt, undefined, "unchecking the only checked item clears listStartedAt");

    await store.removeManualItem("2026-05-04", created.id);
    week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.deepEqual(week?.manualItems, []);
  });

  it("validates and persists custom setDateRange", async () => {
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage);

    const invalidReversed = await store.setDateRange("2026-05-04", "2026-05-08", "2026-05-06");
    assert.equal(invalidReversed, false);
    assert.equal(store.getSnapshot().listsByWeek["2026-05-04"], undefined);

    const invalidFormat = await store.setDateRange("2026-05-04", "bad-date" as DateKey, "2026-05-06");
    assert.equal(invalidFormat, false);

    const ok = await store.setDateRange("2026-05-04", "2026-05-04", "2026-05-06");
    assert.equal(ok, true);
    assert.equal(store.getSnapshot().listsByWeek["2026-05-04"]?.rangeStart, "2026-05-04");
    assert.equal(store.getSnapshot().listsByWeek["2026-05-04"]?.rangeEnd, "2026-05-06");
  });

  it("persists global setAisleOverride across store reloads", async () => {
    const storage = makeMemoryStorage();
    const store1 = createShoppingListStore(storage);

    await store1.setAisleOverride("food-tofu", "produce");
    assert.equal(store1.getSnapshot().aisleOverridesByKey["food-tofu"], "produce");

    const store2 = createShoppingListStore(storage);
    await store2.hydrate();
    assert.equal(store2.getSnapshot().aisleOverridesByKey["food-tofu"], "produce");
  });

  it("resetWeekList clears acquired checks, trips, manual checkmarks, range pin, and listStartedAt while preserving other week settings", async () => {
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage);

    await store.setDateRange("2026-05-04", "2026-05-04", "2026-05-06");
    await store.setItemAcquired("2026-05-04", "food-chicken:raw", {
      grams: 900,
      name: "Chicken",
      aisle: "meat-fish",
    });
    const manual = await store.addManualItem("2026-05-04", { name: "Soap", aisle: "other" });
    assert.ok(manual);
    await store.toggleManualItem("2026-05-04", manual.id);

    await store.resetWeekList("2026-05-04");
    const week = store.getSnapshot().listsByWeek["2026-05-04"];
    assert.ok(week);
    assert.deepEqual(week.acquiredByKey, {});
    assert.equal(week.tripsByRange, undefined);
    assert.equal(week.listStartedAt, undefined);
    assert.equal(week.manualItems.length, 1);
    assert.equal(week.manualItems[0]?.checked, false);
    assert.equal(week.rangeStart, undefined);
    assert.equal(week.rangeEnd, undefined);
  });

  it("clear() wipes memory and storage and propagates storage errors when throwOnError is true", async () => {
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage);

    await store.setItemAcquired("2026-05-04", "food-chicken:raw", {
      grams: 500,
      name: "Chicken",
    });
    await store.setAisleOverride("food-chicken", "meat-fish");
    assert.ok(storage.data.has(SHOPPING_LIST_STORAGE_KEY));

    await store.clear();
    assert.deepEqual(store.getSnapshot().listsByWeek, {});
    assert.deepEqual(store.getSnapshot().aisleOverridesByKey, {});
    assert.equal(storage.data.has(SHOPPING_LIST_STORAGE_KEY), false);

    const failingStorage: ShoppingListStorageLike = {
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {
        throw new Error("Simulated remove failure");
      },
    };
    const failingStore = createShoppingListStore(failingStorage);
    await failingStore.clear(); // default swallows error
    await assert.rejects(() => failingStore.clear({ throwOnError: true }), /Simulated remove failure/);
  });

  it("H2: overlapping range changes carry over active started trip while disjoint switches isolate trips", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    await store.addMealToShoppingList(weekKey, {
      sourceKind: "recipe",
      sourceId: "recipe-chicken",
      title: "Chicken meal",
      multiplierLabel: "1 batch",
      ingredients: [{ foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 720, aisle: "meat-fish" }],
    });

    // Buy 540 g on Mon-Wed, then extend to Mon-Thu -> purchases carry over as need-more (+180 g).
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 540, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-07");
    const extendedView = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const extendedChicken = extendedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(extendedChicken.status, "need-more");
    assert.equal(extendedChicken.requiredGrams, 720);
    assert.equal(extendedChicken.acquiredGrams, 540);
    assert.equal(extendedChicken.deltaGrams, 180);
  });

  it("M2: removing the only checked manual item clears listStartedAt on empty started trips", async () => {
    const weekKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    const manual = await store.addManualItem(weekKey, { name: "Paper towels", aisle: "other" });
    assert.ok(manual);
    await store.toggleManualItem(weekKey, manual.id, {
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });

    const rangeKey = makeShoppingRangeKey("2026-05-04", "2026-05-10");
    let week = store.getSnapshot().listsByWeek[weekKey];
    assert.equal(week?.listStartedAt, "2026-05-04T09:00:00.000Z");
    assert.equal(week?.tripsByRange?.[rangeKey]?.listStartedAt, "2026-05-04T09:00:00.000Z");

    await store.removeManualItem(weekKey, manual.id);
    week = store.getSnapshot().listsByWeek[weekKey];
    assert.equal(week?.manualItems.length, 0);
    assert.equal(week?.listStartedAt, undefined);
    assert.equal(week?.tripsByRange?.[rangeKey]?.listStartedAt, undefined);
  });

  it("persists viewMode across reloads and resets to aisle on clear", async () => {
    const storage = makeMemoryStorage();
    const store1 = createShoppingListStore(storage);
    await store1.hydrate();
    assert.equal(store1.getSnapshot().viewMode, "aisle");

    await store1.setViewMode("meal");
    assert.equal(store1.getSnapshot().viewMode, "meal");

    const store2 = createShoppingListStore(storage);
    await store2.hydrate();
    assert.equal(store2.getSnapshot().viewMode, "meal");

    await store2.clear();
    assert.equal(store2.getSnapshot().viewMode, "aisle");
  });

  it("supports food-search item add, quantity editing, and actor attribution on check-off", async () => {
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    const added = await store.addManualItem("2026-05-04", {
      name: "Skyr naturalny",
      foodId: "food-skyr",
      grams: 450,
      count: 3,
      unitLabel: "tubs",
      quantityLabel: "3 tubs · 450 g",
      aisle: "dairy-eggs",
      addedByOwnerId: "owner-anna",
      addedByName: "Anna",
    });
    assert.ok(added);
    assert.equal(added.foodId, "food-skyr");
    assert.equal(added.grams, 450);
    assert.equal(added.count, 3);
    assert.equal(added.addedByName, "Anna");

    const edited = await store.updateManualItemQuantity("2026-05-04", added.id, {
      grams: 600,
      count: 4,
      quantityLabel: "4 tubs · 600 g",
      aisle: "dairy-eggs",
    });
    assert.ok(edited);
    assert.equal(edited.grams, 600);
    assert.equal(edited.count, 4);
    assert.equal(edited.quantityLabel, "4 tubs · 600 g");

    await store.toggleManualItem(
      "2026-05-04",
      added.id,
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
      { ownerId: "owner-piotr", name: "Piotr" },
    );
    const checkedItem = store.getSnapshot().listsByWeek["2026-05-04"]?.manualItems[0];
    assert.equal(checkedItem?.checked, true);
    assert.equal(checkedItem?.checkedByOwnerId, "owner-piotr");
    assert.equal(checkedItem?.checkedByName, "Piotr");

    await store.setItemAcquired(
      "2026-05-04",
      "food-chicken:raw",
      {
        grams: 500,
        name: "Kurczak",
        aisle: "meat-fish",
        checkedByOwnerId: "owner-anna",
        checkedByName: "Anna",
      },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );
    const acq = store.getSnapshot().listsByWeek["2026-05-04"]?.acquiredByKey["food-chicken:raw"];
    assert.equal(acq?.checkedByOwnerId, "owner-anna");
    assert.equal(acq?.checkedByName, "Anna");
  });

  it("adds and removes meals cleanly without surfacing orphaned acquired items in noLongerNeeded", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    const meal = await store.addMealToShoppingList(weekKey, {
      sourceKind: "recipe",
      sourceId: "recipe-turkey-pasta",
      title: "Makaron z indykiem",
      multiplierLabel: "2 batches = 8 servings",
      batches: 2,
      servings: 8,
      ingredients: [
        { foodId: "food-tomato", name: "Pomidory krojone", grams: 400, aisle: "produce" },
        { foodId: "food-pasta", name: "Makaron", grams: 300, aisle: "pantry-dry" },
      ],
    });
    assert.ok(meal);
    assert.equal(store.getSnapshot().listsByWeek[weekKey]?.addedMeals?.length, 1);

    await store.setItemAcquired(
      weekKey,
      "food-tomato:raw",
      { grams: 400, name: "Pomidory krojone", aisle: "produce" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );

    await store.removeAddedMeal(weekKey, meal.id);
    assert.equal(store.getSnapshot().listsByWeek[weekKey]?.addedMeals, undefined);

    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.noLongerNeeded.length, 0);
    assert.equal(view.summary.noLongerNeededCount, 0);
  });

  it("dismisses and restores items per trip and removes added portions cleanly with zero leftovers", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    const range = { rangeStart: "2026-05-04" as DateKey, rangeEnd: "2026-05-10" as DateKey };

    await store.addMealToShoppingList(weekKey, {
      sourceKind: "saved-meal",
      sourceId: "saved-1",
      title: "Extra chicken bowl",
      multiplierLabel: "1 meal",
      ingredients: [
        { foodId: "food-chicken", name: "Pierś z kurczaka bez skóry", grams: 300, aisle: "meat-fish" },
        { foodId: "food-rice", name: "Ryż", grams: 150, aisle: "pantry-dry" },
      ],
    });

    await store.dismissItem(
      weekKey,
      {
        key: "food-chicken:raw",
        name: "Pierś z kurczaka bez skóry",
        aisle: "meat-fish",
        dismissedRequiredGrams: 300,
        reason: "already-have",
        dismissedByOwnerId: "owner-piotr",
        dismissedByName: "Piotr",
      },
      range,
    );

    let view = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.hiddenItems.length, 1);
    assert.equal(view.hiddenItems[0]?.key, "food-chicken:raw");

    await store.restoreDismissedItem(weekKey, "food-chicken:raw", range);
    view = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.hiddenItems.length, 0);

    await store.removeAddedPortionOfItem(weekKey, "food-chicken:raw");

    const updatedAddedMeals = store.getSnapshot().listsByWeek[weekKey]?.addedMeals ?? [];
    assert.equal(updatedAddedMeals.length, 1);
    assert.deepEqual(
      updatedAddedMeals[0]?.ingredients.map((i) => i.foodId),
      ["food-rice"],
    );

    // Removing the last remaining ingredient removes the empty added meal too.
    await store.removeAddedPortionOfItem(weekKey, "food-rice:raw");
    assert.equal(store.getSnapshot().listsByWeek[weekKey]?.addedMeals, undefined);
  });

  it("removeAddedPortionOfItem clears acquiredByKey and dismissedByKey across top-level and all tripsByRange with zero leftovers", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    const fullWeekRange = { rangeStart: "2026-05-04" as DateKey, rangeEnd: "2026-05-10" as DateKey };
    const monWedRange = { rangeStart: "2026-05-04" as DateKey, rangeEnd: "2026-05-06" as DateKey };

    // Add a foldable food-search item and check it off on two different trips, plus dismiss it on one.
    const added = await store.addManualItem(weekKey, {
      name: "Skyr naturalny",
      foodId: "food-skyr",
      grams: 300,
      aisle: "dairy-eggs",
    });
    assert.ok(added);

    await store.setItemAcquired(
      weekKey,
      "food-skyr:raw",
      { grams: 300, name: "Skyr naturalny", aisle: "dairy-eggs" },
      fullWeekRange,
    );
    await store.setItemAcquired(
      weekKey,
      "food-skyr:raw",
      { grams: 300, name: "Skyr naturalny", aisle: "dairy-eggs" },
      monWedRange,
    );
    await store.dismissItem(
      weekKey,
      {
        key: "food-skyr:raw",
        name: "Skyr naturalny",
        aisle: "dairy-eggs",
        dismissedRequiredGrams: 300,
        reason: "already-have",
      },
      fullWeekRange,
    );

    await store.removeAddedPortionOfItem(weekKey, "food-skyr:raw");

    const week = store.getSnapshot().listsByWeek[weekKey];
    assert.ok(week);
    assert.deepEqual(week.manualItems, []);
    assert.equal(week.acquiredByKey["food-skyr:raw"], undefined);
    assert.equal(week.dismissedByKey, undefined);
    assert.equal(week.listStartedAt, undefined);
    for (const trip of Object.values(week.tripsByRange ?? {})) {
      assert.equal(trip.acquiredByKey["food-skyr:raw"], undefined);
      assert.equal(trip.dismissedByKey, undefined);
      assert.equal(trip.listStartedAt, undefined);
    }

    const view = buildWeeklyShoppingList({
      todayDateKey: "2026-05-04",
      record: week,
      weekKey,
    });
    assert.equal(view.aisleGroups.length, 0);
    assert.equal(view.noLongerNeeded.length, 0);
    assert.equal(view.hiddenItems.length, 0);
  });

  it("reconciles remote collaborator snapshot into local ShoppingListRecord via applySharedSnapshotToLocal", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T11:00:00.000Z",
    });

    await store.applySharedSnapshotToLocal(weekKey, {
      weekKey,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      ownerName: "Piotr",
      items: [],
      noLongerNeeded: [],
      mealGroups: [],
      hiddenItems: [],
      recipeBatches: [],
      addedMeals: [],
      manualItems: [
        {
          id: "m-partner-1",
          name: "Banany",
          aisle: "produce",
          checked: true,
          addedByOwnerId: "owner-anna",
          addedByName: "Anna",
          checkedByOwnerId: "owner-anna",
          checkedByName: "Anna",
          createdAt: "2026-05-04T10:30:00.000Z",
        },
      ],
      acquiredByKey: {
        "food-chicken:raw": {
          grams: 900,
          name: "Kurczak",
          aisle: "meat-fish",
          checkedByOwnerId: "owner-anna",
          checkedByName: "Anna",
          updatedAt: "2026-05-04T10:35:00.000Z",
        },
      },
      dismissedByKey: {},
      aisleOverrides: {
        "food-tofu": "produce",
      },
    });

    const record = store.getSnapshot().listsByWeek[weekKey];
    assert.ok(record);
    assert.equal(record.acquiredByKey["food-chicken:raw"]?.checkedByName, "Anna");
    assert.equal(record.manualItems.length, 1);
    assert.equal(record.manualItems[0]?.name, "Banany");
    assert.equal(store.getSnapshot().aisleOverridesByKey["food-tofu"], "produce");
  });

  it("tracks per-meal acquiredByMealSource on setItemAcquired and preserves coveredDates/acquiredByMealSource on applySharedSnapshotToLocal", async () => {
    const weekKey: DateKey = "2026-05-04";
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T11:00:00.000Z",
    });
    const range = { rangeStart: "2026-05-04" as DateKey, rangeEnd: "2026-05-10" as DateKey };

    // Tick Meal A (200 g) then Meal B (300 g -> total 500 g).
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 200, name: "Kurczak", aisle: "meat-fish", mealSourceKey: "week-plan:meal-a" },
      range,
    );
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 500, name: "Kurczak", aisle: "meat-fish", mealSourceKey: "week-plan:meal-b" },
      range,
    );

    let acq = store.getSnapshot().listsByWeek[weekKey]?.acquiredByKey["food-chicken:raw"];
    assert.equal(acq?.grams, 500);
    assert.deepEqual(acq?.acquiredByMealSource, {
      "week-plan:meal-a": 200,
      "week-plan:meal-b": 300,
    });

    // Untick Meal A (remaining 300 g) -> Meal B stays checked in acquiredByMealSource.
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 300, name: "Kurczak", aisle: "meat-fish", mealSourceKey: "week-plan:meal-a" },
      range,
    );
    acq = store.getSnapshot().listsByWeek[weekKey]?.acquiredByKey["food-chicken:raw"];
    assert.equal(acq?.grams, 300);
    assert.deepEqual(acq?.acquiredByMealSource, {
      "week-plan:meal-b": 300,
    });

    // Reconcile snapshot without coveredDates -> preserves local coveredDates and incoming acquiredByMealSource.
    await store.applySharedSnapshotToLocal(weekKey, {
      weekKey,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      items: [],
      noLongerNeeded: [],
      mealGroups: [],
      hiddenItems: [],
      recipeBatches: [],
      addedMeals: [],
      manualItems: [],
      acquiredByKey: {
        "food-chicken:raw": {
          grams: 300,
          name: "Kurczak",
          aisle: "meat-fish",
          acquiredByMealSource: { "week-plan:meal-b": 300 },
          updatedAt: "2026-05-04T11:05:00.000Z",
        },
      },
      dismissedByKey: {},
      aisleOverrides: {},
    });
    acq = store.getSnapshot().listsByWeek[weekKey]?.acquiredByKey["food-chicken:raw"];
    assert.deepEqual(acq?.acquiredByMealSource, { "week-plan:meal-b": 300 });
    assert.equal(acq?.coveredDates?.length, 7);
  });
});
