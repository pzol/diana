import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWeeklyShoppingList,
  captureShoppingStartSnapshot,
  getWeekDateKeys,
  makeShoppingRangeKey,
  type DateKey,
  type FoodEntry,
  type ShoppingListRecord,
} from "@diana/contracts";
import { confirmEntriesEaten, createInitialFoodLogState } from "./foodLogEngine";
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

function makeDailyChickenEntries(weekKey: DateKey, gramsPerDay = 180): FoodEntry[] {
  return getWeekDateKeys(weekKey).map((date, idx) => ({
    id: `planned-chicken-${date}`,
    date,
    hour: 13,
    status: "planned" as const,
    foodId: "food-chicken",
    name: "Pierś z kurczaka bez skóry",
    source: "polish-staples" as const,
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: gramsPerDay,
    totalGrams: gramsPerDay,
    kcal: 200,
    protein: 40,
    fat: 2,
    carbs: 0,
    loggedAt: `2026-05-04T07:0${idx}:00.000Z`,
  }));
}

function makeDailyMilkEntries(
  weekKey: DateKey,
  gramsPerDay = 200,
  options?: { hour?: number; servingId?: string; servingLabel?: string },
): FoodEntry[] {
  return getWeekDateKeys(weekKey).map((date, idx) => ({
    id: `planned-milk-${date}`,
    date,
    hour: options?.hour ?? 13,
    status: "planned" as const,
    foodId: "food-milk",
    name: "Mleko 2%",
    source: "polish-staples" as const,
    servingId: options?.servingId ?? "g",
    servingLabel: options?.servingLabel ?? "g",
    servingGrams: 1,
    amount: gramsPerDay,
    totalGrams: gramsPerDay,
    kcal: 100,
    protein: 6,
    fat: 4,
    carbs: 10,
    loggedAt: `2026-05-04T07:1${idx}:00.000Z`,
  }));
}

function makeDailyAvocadoEntries(weekKey: DateKey): FoodEntry[] {
  return getWeekDateKeys(weekKey).map((date, idx) => ({
    id: `planned-avocado-${date}`,
    date,
    hour: 13,
    status: "planned" as const,
    foodId: "food-avocado",
    name: "Awokado",
    source: "polish-staples" as const,
    servingId: "szt",
    servingLabel: "szt",
    servingGrams: 1,
    amount: 1,
    totalGrams: 1,
    kcal: 160,
    protein: 2,
    fat: 15,
    carbs: 9,
    loggedAt: `2026-05-04T07:2${idx}:00.000Z`,
  }));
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
    const entries = makeDailyChickenEntries("2026-05-04");
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-06T10:00:00.000Z",
    });

    // Wednesday 2026-05-06: default range is Wed..Sun (5 days x 180g = 900g).
    const wedView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-06",
      record: null,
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
      entries,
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

  it("integrates with confirmEntriesEaten so eating after shopping creates 0 spare and preserves planned entries", async () => {
    const weekKey: DateKey = "2026-05-04";
    const chickenEntries = makeDailyChickenEntries(weekKey);
    const manualPlannedOats: FoodEntry = {
      id: "manual-oats-wed",
      date: "2026-05-06",
      hour: 8,
      status: "planned",
      foodId: "food-oats",
      name: "Płatki owsiane",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
      kcal: 370,
      protein: 13,
      fat: 7,
      carbs: 62,
      loggedAt: "2026-05-04T07:30:00.000Z",
    };
    const stateBeforeShopping = {
      ...createInitialFoodLogState(),
      entries: [...chickenEntries, manualPlannedOats],
    };

    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T10:00:00.000Z",
    });

    const snapshot = captureShoppingStartSnapshot({
      entries: stateBeforeShopping.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    assert.deepEqual(snapshot.eatenBeforeStartKeys, []);
    assert.ok(snapshot.countedManualEntryIds.includes("manual-oats-wed"));

    const preShopView = buildWeeklyShoppingList({
      entries: stateBeforeShopping.entries,
      todayDateKey: "2026-05-04",
      record: null,
      weekKey,
    });
    const preItems = preShopView.aisleGroups.flatMap((g) => g.items);
    const chicken = preItems.find((i) => i.foodId === "food-chicken")!;
    const oats = preItems.find((i) => i.foodId === "food-oats")!;
    assert.equal(chicken.requiredGrams, 1260);
    assert.equal(oats.requiredGrams, 100);

    // Shop both items on Monday at 10:00.
    await store.setItemAcquired(
      weekKey,
      chicken.key,
      { grams: chicken.requiredGrams, name: chicken.name, aisle: chicken.aisle },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...snapshot },
    );
    await store.setItemAcquired(
      weekKey,
      oats.key,
      { grams: oats.requiredGrams, name: oats.name, aisle: oats.aisle },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );

    // Later that week, user confirms Monday & Tuesday planned chicken lunches + Wednesday manual oats as eaten.
    const monTueChickenEntryIds = stateBeforeShopping.entries
      .filter((e) => e.foodId === "food-chicken" && (e.date === "2026-05-04" || e.date === "2026-05-05"))
      .map((e) => e.id);
    assert.equal(monTueChickenEntryIds.length, 2);

    const stateAfterEating = confirmEntriesEaten(stateBeforeShopping, [...monTueChickenEntryIds, "manual-oats-wed"]);

    const postEatView = buildWeeklyShoppingList({
      entries: stateAfterEating.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const postItems = postEatView.aisleGroups.flatMap((g) => g.items);
    const postChicken = postItems.find((i) => i.foodId === "food-chicken")!;
    const postOats = postItems.find((i) => i.foodId === "food-oats")!;

    assert.equal(postChicken.status, "acquired");
    assert.equal(postChicken.requiredGrams, 1260);
    assert.equal(postChicken.spareGrams, undefined, "eating a shopped meal must not create false spare");

    assert.equal(postOats.status, "acquired");
    assert.equal(postOats.requiredGrams, 100, "eaten manual planned entry must stay counted");
    assert.equal(postEatView.noLongerNeeded.length, 0);
  });

  it("isolates shopping trips per date range (Mon-Wed vs Thu-Sun) and preserves both when switching back", async () => {
    const weekKey: DateKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey);
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    // Trip 1: Mon-Wed (3 days x 180g = 540g) -> buy 540g.
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 540, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );

    const monWedView1 = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const monWedChicken1 = monWedView1.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(monWedChicken1.status, "acquired");
    assert.equal(monWedChicken1.requiredGrams, 540);
    assert.equal(monWedChicken1.acquiredGrams, 540);

    // Switch to Trip 2: Thu-Sun (4 days x 180g = 720g) -> fresh trip, 720g to buy.
    await store.setDateRange(weekKey, "2026-05-07", "2026-05-10");
    const thuSunView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-07",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const thuSunChicken = thuSunView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(thuSunChicken.status, "to-buy");
    assert.equal(thuSunChicken.requiredGrams, 720);
    assert.equal(thuSunChicken.acquiredGrams, 0);

    // Switch back to Mon-Wed -> 540g bought is still preserved!
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    const monWedView2 = buildWeeklyShoppingList({
      entries,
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

  it("H1: manual entry planned after shopping starts stays counted once eaten", async () => {
    const weekKey = "2026-05-04";
    const plannedRice: FoodEntry = {
      id: "planned-mon-rice",
      date: "2026-05-04",
      hour: 13,
      loggedAt: "2026-05-04T07:00:00.000Z",
      status: "planned",
      foodId: "food-rice",
      name: "Ryż basmati",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 100,
      totalGrams: 100,
      kcal: 350,
      protein: 7,
      fat: 1,
      carbs: 78,
    };

    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    // 1. Check off rice -> starts the trip with rice counted.
    const startSnap = captureShoppingStartSnapshot({
      entries: [plannedRice],
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await store.setItemAcquired(
      weekKey,
      "food-rice:raw",
      { grams: 100, name: "Ryż basmati", aisle: "pantry-dry" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
    );

    // 2. Manually plan 180 g chicken for Wed (after trip already started).
    const manualChicken: FoodEntry = {
      id: "manual-wed-chicken",
      date: "2026-05-06",
      hour: 13,
      loggedAt: "2026-05-04T10:00:00.000Z",
      status: "planned",
      foodId: "food-chicken",
      name: "Pierś z kurczaka bez skóry",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 180,
      totalGrams: 180,
      kcal: 216,
      protein: 42,
      fat: 4.5,
      carbs: 0,
    };

    // 3. Check off chicken while trip is already started -> merges countedManualEntryIds.
    const laterSnap = captureShoppingStartSnapshot({
      entries: [plannedRice, manualChicken],
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 180, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      {
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
        countedManualEntryIds: laterSnap.countedManualEntryIds,
      },
    );

    // 4. Mark chicken eaten via confirmEntriesEaten.
    const logState = createInitialFoodLogState();
    logState.entries = [plannedRice, manualChicken];
    const afterEaten = confirmEntriesEaten(logState, ["manual-wed-chicken"]);

    const view = buildWeeklyShoppingList({
      entries: afterEaten.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });

    const chicken = view.aisleGroups.flatMap((g) => g.items).find((i) => i.key === "food-chicken:raw");
    assert.ok(chicken, "chicken should remain in the shopping list after being eaten");
    assert.equal(chicken.status, "acquired");
    assert.equal(chicken.spareGrams, undefined);
    assert.equal(
      view.noLongerNeeded.some((i) => i.key === "food-chicken:raw"),
      false,
    );
  });

  it("H2: overlapping range changes carry over active started trip while disjoint switches isolate trips", async () => {
    const weekKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey); // Mon..Sun 180g/day
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    // 1. Buy Mon-Wed (540 g), then extend to Mon-Thu (720 g) -> purchases carry over as need-more (+180 g).
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 540, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );

    await store.setDateRange(weekKey, "2026-05-04", "2026-05-07");
    const extendedView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const extendedChicken = extendedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(extendedChicken.status, "need-more");
    assert.equal(extendedChicken.requiredGrams, 720);
    assert.equal(extendedChicken.acquiredGrams, 540);
    assert.equal(extendedChicken.deltaGrams, 180);

    // 2. Buy Mon-Sun (1260 g), then narrow to Wed-Sun (900 g) -> purchases carry over as acquired.
    const store2 = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    await store2.setDateRange(weekKey, "2026-05-04", "2026-05-10");
    await store2.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 1260, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );
    await store2.setDateRange(weekKey, "2026-05-06", "2026-05-10");
    const narrowedView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-06",
      record: store2.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const narrowedChicken = narrowedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(narrowedChicken.status, "acquired");
    assert.equal(narrowedChicken.acquiredGrams, 1260);
    assert.equal(narrowedChicken.requiredGrams, 900);

    // 3. Buy Mon-Wed (540 g), switch to disjoint Thu-Sun -> Thu-Sun starts fresh (to-buy);
    // switching back to Mon-Wed preserves Mon-Wed purchases.
    const store3 = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    await store3.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    await store3.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 540, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );
    await store3.setDateRange(weekKey, "2026-05-07", "2026-05-10");
    const disjointView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-07",
      record: store3.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const disjointChicken = disjointView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(disjointChicken.status, "to-buy");
    assert.equal(disjointChicken.acquiredGrams, 0);
    assert.equal(disjointChicken.requiredGrams, 720);

    await store3.setDateRange(weekKey, "2026-05-04", "2026-05-06");
    const restoredView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-07",
      record: store3.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const restoredChicken = restoredView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(restoredChicken.status, "acquired");
    assert.equal(restoredChicken.acquiredGrams, 540);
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

  it("H2a-1: Buy Mon-Wed (300 g) -> tap Thu-Sun (buy nothing) -> tap Full week (Mon-Sun) -> 300 g acquired, Need +400 g more", async () => {
    const weekKey: DateKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey, 100); // 100 g/day -> Mon-Wed 300 g, Full week 700 g
    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06", { entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 300, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );

    // Tap Thu-Sun (buy nothing)
    await store.setDateRange(weekKey, "2026-05-07", "2026-05-10", { entries });
    // Tap Full week (Mon-Sun)
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries });

    const view = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const chicken = view.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(chicken.status, "need-more");
    assert.equal(chicken.acquiredGrams, 300);
    assert.equal(chicken.requiredGrams, 700);
    assert.equal(chicken.deltaGrams, 400);
    assert.equal(chicken.statusNote, "Bought 300 g · Need +400 g more");
  });

  it("H2a-2: Buy Mon-Wed (300 g) -> buy Thu-Sun (400 g) -> tap Full week (Mon-Sun) -> 700 of 700 g acquired", async () => {
    const weekKey: DateKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey, 100);
    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06", { entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 300, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06" },
    );

    await store.setDateRange(weekKey, "2026-05-07", "2026-05-10", { entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 400, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-07", rangeEnd: "2026-05-10" },
    );

    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries });
    const view = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const chicken = view.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(chicken.status, "acquired");
    assert.equal(chicken.acquiredGrams, 700);
    assert.equal(chicken.requiredGrams, 700);
    assert.equal(chicken.spareGrams, undefined);
  });

  it("H2b-1: Buy Mon-Wed (300 g), eat Mon & Tue, switch to Wed-Sun -> 100 g acquired, Need +400 g more, and stays excluded if widened back to Mon-Sun", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: makeDailyChickenEntries(weekKey, 100),
    };

    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    const startSnap = captureShoppingStartSnapshot({
      entries: initialState.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-06",
    });
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06", { entries: initialState.entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 300, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-06", ...startSnap },
    );

    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    assert.equal(monTueIds.length, 2);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    // On Wed, tap Today -> Sun (Wed-Sun)
    await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: afterEating.entries });
    const wedSunView = buildWeeklyShoppingList({
      entries: afterEating.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const wedSunChicken = wedSunView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(wedSunChicken.status, "need-more");
    assert.equal(wedSunChicken.acquiredGrams, 100);
    assert.equal(wedSunChicken.requiredGrams, 500);
    assert.equal(wedSunChicken.deltaGrams, 400);
    assert.equal(wedSunChicken.statusNote, "Bought 100 g · Need +400 g more");

    // Widening back to Mon-Sun restores full week totals non-destructively (700 g req, 300 g acq, +400 g more)
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: afterEating.entries });
    const widenedView = buildWeeklyShoppingList({
      entries: afterEating.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const widenedChicken = widenedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(widenedChicken.status, "need-more");
    assert.equal(widenedChicken.acquiredGrams, 300);
    assert.equal(widenedChicken.requiredGrams, 700);
    assert.equal(widenedChicken.deltaGrams, 400);
    assert.equal(widenedChicken.statusNote, "Bought 300 g · Need +400 g more");
  });

  it("H2b-2: Buy Full week (700 g), eat Mon & Tue, switch to Wed-Sun, add 150 g meal on Thu -> Need +150 g more", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: makeDailyChickenEntries(weekKey, 100),
    };

    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    const startSnap = captureShoppingStartSnapshot({
      entries: initialState.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: initialState.entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 700, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
    );

    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    // On Wed, tap Today -> Sun (Wed-Sun)
    await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: afterEating.entries });

    // Add a 150 g chicken meal on Thu
    const extraThuChicken: FoodEntry = {
      id: "manual-thu-chicken-extra",
      date: "2026-05-07",
      hour: 19,
      loggedAt: "2026-05-06T12:00:00.000Z",
      status: "planned",
      foodId: "food-chicken",
      name: "Pierś z kurczaka bez skóry",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 150,
      totalGrams: 150,
      kcal: 180,
      protein: 35,
      fat: 3,
      carbs: 0,
    };

    const view = buildWeeklyShoppingList({
      entries: [...afterEating.entries, extraThuChicken],
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const chicken = view.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(chicken.status, "need-more");
    assert.equal(chicken.acquiredGrams, 500);
    assert.equal(chicken.requiredGrams, 650);
    assert.equal(chicken.deltaGrams, 150);
    assert.equal(chicken.statusNote, "Bought 500 g · Need +150 g more");
  });

  it("H2b-2 reordered (order-independent): Buy Full week (700 g) -> switch to Wed-Sun -> mark Mon & Tue eaten -> add 150 g Thu -> check off & widen back to Mon-Sun", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: makeDailyChickenEntries(weekKey, 100),
    };

    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    // 1. Buy full week (Mon-Sun, 700 g) -> req 700, acq 700
    const startSnap = captureShoppingStartSnapshot({
      entries: initialState.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: initialState.entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 700, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
    );

    const fullWeekView = buildWeeklyShoppingList({
      entries: initialState.entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const fullWeekChicken = fullWeekView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(fullWeekChicken.requiredGrams, 700);
    assert.equal(fullWeekChicken.acquiredGrams, 700);
    assert.equal(fullWeekChicken.status, "acquired");

    // 2. Switch to Wed-Sun BEFORE marking Mon & Tue eaten -> req 500, acq 700 (200 g spare)
    await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: initialState.entries });
    const beforeEatView = buildWeeklyShoppingList({
      entries: initialState.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const beforeEatChicken = beforeEatView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(beforeEatChicken.requiredGrams, 500);
    assert.equal(beforeEatChicken.acquiredGrams, 700);
    assert.equal(beforeEatChicken.spareGrams, 200);
    assert.equal(beforeEatChicken.status, "acquired");

    // 3. Mark Mon & Tue eaten -> req 500, acq 500 (acquired, 0 spare)
    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    const afterEatView = buildWeeklyShoppingList({
      entries: afterEating.entries,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const afterEatChicken = afterEatView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(afterEatChicken.requiredGrams, 500);
    assert.equal(afterEatChicken.acquiredGrams, 500);
    assert.equal(afterEatChicken.droppedEatenGrams, 200);
    assert.equal(afterEatChicken.spareGrams, undefined);
    assert.equal(afterEatChicken.status, "acquired");

    // 4. Add 150 g meal on Thu -> req 650, acq 500, status: need-more, deltaGrams: 150
    const extraThuChicken: FoodEntry = {
      id: "manual-thu-chicken-reordered",
      date: "2026-05-07",
      hour: 19,
      loggedAt: "2026-05-06T12:00:00.000Z",
      status: "planned",
      foodId: "food-chicken",
      name: "Pierś z kurczaka bez skóry",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 150,
      totalGrams: 150,
      kcal: 180,
      protein: 35,
      fat: 3,
      carbs: 0,
    };
    const entriesWithExtra = [...afterEating.entries, extraThuChicken];

    const needMoreView = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const needMoreChicken = needMoreView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(needMoreChicken.requiredGrams, 650);
    assert.equal(needMoreChicken.acquiredGrams, 500);
    assert.equal(needMoreChicken.droppedEatenGrams, 200);
    assert.equal(needMoreChicken.status, "need-more");
    assert.equal(needMoreChicken.deltaGrams, 150);

    // 5. Widen back to Mon-Sun -> req 850, acq 700, status: need-more, deltaGrams: 150
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: entriesWithExtra });
    const widenedView = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const widenedChicken = widenedView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(widenedChicken.requiredGrams, 850);
    assert.equal(widenedChicken.acquiredGrams, 700);
    assert.equal(widenedChicken.status, "need-more");
    assert.equal(widenedChicken.deltaGrams, 150);

    // 6. Narrow back to Wed-Sun and check off using requiredGrams + droppedEatenGrams -> acquired on both Wed-Sun and Mon-Sun
    await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: entriesWithExtra });
    const beforeCheckOff = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    }).aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(beforeCheckOff.droppedEatenGrams, 200);

    await store.setItemAcquired(
      weekKey,
      beforeCheckOff.key,
      {
        grams: Math.round((beforeCheckOff.requiredGrams + (beforeCheckOff.droppedEatenGrams ?? 0)) * 100) / 100,
        name: beforeCheckOff.name,
        aisle: beforeCheckOff.aisle,
      },
      { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
    );

    const checkedWedSun = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    }).aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(checkedWedSun.status, "acquired");
    assert.equal(checkedWedSun.requiredGrams, 650);
    assert.equal(checkedWedSun.acquiredGrams, 650);
    assert.equal(checkedWedSun.spareGrams, undefined);

    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: entriesWithExtra });
    const checkedMonSun = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    }).aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(checkedMonSun.status, "acquired");
    assert.equal(checkedMonSun.requiredGrams, 850);
    assert.equal(checkedMonSun.acquiredGrams, 850);
    assert.equal(checkedMonSun.spareGrams, undefined);
  });

  it("Full week -> Mon-Wed -> Thu-Sun preserves full-week coverage so Thu-Sun stays acquired", async () => {
    const weekKey: DateKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey, 100);
    const store = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });

    // 1. Buy full week (Mon-Sun, 700 g)
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries });
    await store.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 700, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );

    // 2. Switch to Mon-Wed, then switch to Thu-Sun
    await store.setDateRange(weekKey, "2026-05-04", "2026-05-06", { entries });
    await store.setDateRange(weekKey, "2026-05-07", "2026-05-10", { entries });

    const thuSunView = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-07",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    const thuSunChicken = thuSunView.aisleGroups.flatMap((g) => g.items)[0]!;
    assert.equal(thuSunChicken.status, "acquired");
    assert.equal(thuSunChicken.requiredGrams, 400);
    assert.equal(thuSunChicken.acquiredGrams, 700);
  });

  it("Repro A (order-independent): ticking an item on narrowed Wed-Sun stays 500/500 acquired on Wed-Sun and widened Mon-Sun in both tick->eat and eat->tick orders", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: [...makeDailyChickenEntries(weekKey, 100), ...makeDailyMilkEntries(weekKey, 200)],
    };
    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    const runOrder = async (order: "tick-then-eat" | "eat-then-tick") => {
      const store = createShoppingListStore(makeMemoryStorage(), {
        nowIso: () => "2026-05-04T09:00:00.000Z",
      });

      // 1. On Mon-Sun, tick only milk (1400 g).
      const startSnap = captureShoppingStartSnapshot({
        entries: initialState.entries,
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
      });
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: initialState.entries });
      await store.setItemAcquired(
        weekKey,
        "food-milk:raw",
        { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
      );

      // 2. Narrow to Wed-Sun.
      await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: initialState.entries });

      const entriesAtChickenTick = order === "tick-then-eat" ? initialState.entries : afterEating.entries;
      const beforeChickenTick = buildWeeklyShoppingList({
        entries: entriesAtChickenTick,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;

      // Tick chicken using the same targetGrams formula as ShoppingListView.
      await store.setItemAcquired(
        weekKey,
        beforeChickenTick.key,
        {
          grams: Math.round((beforeChickenTick.requiredGrams + (beforeChickenTick.droppedEatenGrams ?? 0)) * 100) / 100,
          name: beforeChickenTick.name,
          aisle: beforeChickenTick.aisle,
        },
        { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
      );

      // 3. Evaluate on Wed-Sun after Mon & Tue are eaten.
      const wedSunView = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      });
      const wedSunChicken = wedSunView.aisleGroups.flatMap((g) => g.items).find((i) => i.key === "food-chicken:raw")!;
      const wedSunMilk = wedSunView.aisleGroups.flatMap((g) => g.items).find((i) => i.key === "food-milk:raw")!;

      // 4. Widen back to Mon-Sun.
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: afterEating.entries });
      const monSunView = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      });
      const monSunChicken = monSunView.aisleGroups.flatMap((g) => g.items).find((i) => i.key === "food-chicken:raw")!;
      const monSunMilk = monSunView.aisleGroups.flatMap((g) => g.items).find((i) => i.key === "food-milk:raw")!;

      return { wedSunChicken, wedSunMilk, monSunChicken, monSunMilk };
    };

    const order1 = await runOrder("tick-then-eat");
    const order2 = await runOrder("eat-then-tick");

    for (const res of [order1, order2]) {
      assert.equal(res.wedSunChicken.status, "acquired");
      assert.equal(res.wedSunChicken.requiredGrams, 500);
      assert.equal(res.wedSunChicken.acquiredGrams, 500);
      assert.equal(res.wedSunChicken.droppedEatenGrams, undefined);

      assert.equal(res.monSunChicken.status, "acquired");
      assert.equal(res.monSunChicken.requiredGrams, 500);
      assert.equal(res.monSunChicken.acquiredGrams, 500);
      assert.equal(res.monSunChicken.deltaGrams, undefined);

      // Milk WAS bought on Mon-Sun, so Mon & Tue eaten milk is deducted on Wed-Sun (1400 - 400 = 1000).
      assert.equal(res.wedSunMilk.status, "acquired");
      assert.equal(res.wedSunMilk.requiredGrams, 1000);
      assert.equal(res.wedSunMilk.acquiredGrams, 1000);
      assert.equal(res.monSunMilk.status, "acquired");
      assert.equal(res.monSunMilk.requiredGrams, 1400);
      assert.equal(res.monSunMilk.acquiredGrams, 1400);
    }

    assert.deepEqual(order1.wedSunChicken, order2.wedSunChicken);
    assert.deepEqual(order1.monSunChicken, order2.monSunChicken);
  });

  it("Repro B (order-independent): unticking and re-ticking chicken on narrowed Wed-Sun stays 500/500 acquired on Wed-Sun and Mon-Sun in both orders", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: [...makeDailyChickenEntries(weekKey, 100), ...makeDailyMilkEntries(weekKey, 200)],
    };
    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    const runOrder = async (order: "retick-then-eat" | "eat-then-retick") => {
      const store = createShoppingListStore(makeMemoryStorage(), {
        nowIso: () => "2026-05-04T09:00:00.000Z",
      });

      // 1. On Mon-Sun, tick both chicken (700 g) and milk (1400 g).
      const startSnap = captureShoppingStartSnapshot({
        entries: initialState.entries,
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
      });
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: initialState.entries });
      await store.setItemAcquired(
        weekKey,
        "food-chicken:raw",
        { grams: 700, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
      );
      await store.setItemAcquired(
        weekKey,
        "food-milk:raw",
        { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
      );

      // 2. Narrow to Wed-Sun.
      await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", { entries: initialState.entries });

      // 3. Untick and re-tick chicken either before or after eating Mon & Tue.
      await store.unacquireItem(weekKey, "food-chicken:raw", {
        rangeStart: "2026-05-06",
        rangeEnd: "2026-05-10",
      });

      const entriesAtRetick = order === "retick-then-eat" ? initialState.entries : afterEating.entries;
      const beforeRetick = buildWeeklyShoppingList({
        entries: entriesAtRetick,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;

      await store.setItemAcquired(
        weekKey,
        beforeRetick.key,
        {
          grams: Math.round((beforeRetick.requiredGrams + (beforeRetick.droppedEatenGrams ?? 0)) * 100) / 100,
          name: beforeRetick.name,
          aisle: beforeRetick.aisle,
        },
        { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
      );

      // 4. Evaluate on Wed-Sun after Mon & Tue are eaten.
      const wedSunChicken = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;

      // 5. Widen back to Mon-Sun.
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", { entries: afterEating.entries });
      const monSunChicken = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;

      return { wedSunChicken, monSunChicken };
    };

    const order1 = await runOrder("retick-then-eat");
    const order2 = await runOrder("eat-then-retick");

    for (const res of [order1, order2]) {
      assert.equal(res.wedSunChicken.status, "acquired");
      assert.equal(res.wedSunChicken.requiredGrams, 500);
      assert.equal(res.wedSunChicken.acquiredGrams, 500);
      assert.equal(res.wedSunChicken.droppedEatenGrams, undefined);

      assert.equal(res.monSunChicken.status, "acquired");
      assert.equal(res.monSunChicken.requiredGrams, 500);
      assert.equal(res.monSunChicken.acquiredGrams, 500);
      assert.equal(res.monSunChicken.deltaGrams, undefined);
    }

    assert.deepEqual(order1.wedSunChicken, order2.wedSunChicken);
    assert.deepEqual(order1.monSunChicken, order2.monSunChicken);
  });

  it("Repro A piece-count variant (unknown piece weight): stays acquired on Wed-Sun and widened Mon-Sun in both orders", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: [...makeDailyAvocadoEntries(weekKey), ...makeDailyMilkEntries(weekKey, 200)],
    };
    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterEating = confirmEntriesEaten(initialState, monTueIds);

    const runOrder = async (order: "tick-then-eat" | "eat-then-tick") => {
      const store = createShoppingListStore(makeMemoryStorage(), {
        nowIso: () => "2026-05-04T09:00:00.000Z",
      });

      const startSnap = captureShoppingStartSnapshot({
        entries: initialState.entries,
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
      });
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
        entries: initialState.entries,
      });
      await store.setItemAcquired(
        weekKey,
        "food-milk:raw",
        { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
      );

      await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", {
        entries: initialState.entries,
      });

      const entriesAtTick = order === "tick-then-eat" ? initialState.entries : afterEating.entries;
      const beforeTick = buildWeeklyShoppingList({
        entries: entriesAtTick,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-avocado:raw")!;

      const targetGrams = Math.round((beforeTick.requiredGrams + (beforeTick.droppedEatenGrams ?? 0)) * 100) / 100;
      const targetCount =
        beforeTick.countablePieces !== undefined
          ? Math.round((beforeTick.countablePieces + (beforeTick.droppedEatenCount ?? 0)) * 100) / 100
          : undefined;
      await store.setItemAcquired(
        weekKey,
        beforeTick.key,
        {
          grams: targetGrams,
          ...(targetCount !== undefined ? { count: targetCount } : {}),
          name: beforeTick.name,
          aisle: beforeTick.aisle,
        },
        { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
      );

      const wedSunAvocado = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-avocado:raw")!;

      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
        entries: afterEating.entries,
      });
      const monSunAvocado = buildWeeklyShoppingList({
        entries: afterEating.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-avocado:raw")!;

      return { wedSunAvocado, monSunAvocado };
    };

    const order1 = await runOrder("tick-then-eat");
    const order2 = await runOrder("eat-then-tick");

    for (const res of [order1, order2]) {
      assert.equal(res.wedSunAvocado.status, "acquired");
      assert.equal(res.wedSunAvocado.countablePieces, 5);
      assert.equal(res.wedSunAvocado.acquiredCount, 5);
      assert.equal(res.wedSunAvocado.droppedEatenCount, undefined);

      assert.equal(res.monSunAvocado.status, "acquired");
      assert.equal(res.monSunAvocado.countablePieces, 5);
      assert.equal(res.monSunAvocado.acquiredCount, 5);
    }

    assert.deepEqual(order1.wedSunAvocado, order2.wedSunAvocado);
    assert.deepEqual(order1.monSunAvocado, order2.monSunAvocado);
  });

  it("Top-up after widening past eaten days sticks in one tick (grams, both orders, piece-count, and extra meal)", async () => {
    const weekKey: DateKey = "2026-05-04";
    const initialState = {
      ...createInitialFoodLogState(),
      entries: [
        ...makeDailyChickenEntries(weekKey, 100),
        ...makeDailyMilkEntries(weekKey, 200, { hour: 8, servingId: "ml", servingLabel: "ml" }),
      ],
    };

    const monIds = initialState.entries.filter((e) => e.date === "2026-05-04").map((e) => e.id);
    const monTueIds = initialState.entries
      .filter((e) => e.date === "2026-05-04" || e.date === "2026-05-05")
      .map((e) => e.id);
    const afterMonEaten = confirmEntriesEaten(initialState, monIds);
    const afterMonTueEaten = confirmEntriesEaten(initialState, monTueIds);

    const runTopUp = async (order: "eat-then-widen" | "widen-then-eat") => {
      const store = createShoppingListStore(makeMemoryStorage(), {
        nowIso: () => "2026-05-04T09:00:00.000Z",
      });
      const startSnap = captureShoppingStartSnapshot({
        entries: initialState.entries,
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
      });
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
        entries: initialState.entries,
      });
      await store.setItemAcquired(
        weekKey,
        "food-milk:raw",
        { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...startSnap },
      );

      // Narrow to Wed-Sun and tick chicken (500 g)
      await store.setDateRange(weekKey, "2026-05-06", "2026-05-10", {
        entries: initialState.entries,
      });
      await store.setItemAcquired(
        weekKey,
        "food-chicken:raw",
        { grams: 500, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
        { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
      );

      // Widen back to Mon-Sun (before or after eating Mon)
      await store.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
        entries: order === "eat-then-widen" ? afterMonEaten.entries : initialState.entries,
      });

      const beforeTopUp = buildWeeklyShoppingList({
        entries: afterMonEaten.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;

      assert.equal(beforeTopUp.status, "need-more");
      assert.equal(beforeTopUp.requiredGrams, 600);
      assert.equal(beforeTopUp.acquiredGrams, 500);
      assert.equal(beforeTopUp.deltaGrams, 100);
      assert.equal(beforeTopUp.uncoveredEatenGrams, 100);

      // One top-up tick (matches ShoppingListView.handleTogglePlanItem formula)
      const targetGrams =
        Math.round(
          (beforeTopUp.requiredGrams + (beforeTopUp.droppedEatenGrams ?? 0) + (beforeTopUp.uncoveredEatenGrams ?? 0)) *
            100,
        ) / 100;
      await store.setItemAcquired(
        weekKey,
        beforeTopUp.key,
        { grams: targetGrams, name: beforeTopUp.name, aisle: beforeTopUp.aisle },
        { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
      );

      return buildWeeklyShoppingList({
        entries: afterMonEaten.entries,
        todayDateKey: "2026-05-06",
        record: store.getSnapshot().listsByWeek[weekKey] ?? null,
        weekKey,
      })
        .aisleGroups.flatMap((g) => g.items)
        .find((i) => i.key === "food-chicken:raw")!;
    };

    const eatThenWiden = await runTopUp("eat-then-widen");
    const widenThenEat = await runTopUp("widen-then-eat");
    for (const res of [eatThenWiden, widenThenEat]) {
      assert.equal(res.status, "acquired");
      assert.equal(res.requiredGrams, 700);
      assert.equal(res.acquiredGrams, 700);
    }

    // Extra 150 g meal added after Mon & Tue eaten + widen
    const extraStore = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    const extraSnap = captureShoppingStartSnapshot({
      entries: initialState.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await extraStore.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
      entries: initialState.entries,
    });
    await extraStore.setItemAcquired(
      weekKey,
      "food-milk:raw",
      { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...extraSnap },
    );
    await extraStore.setDateRange(weekKey, "2026-05-06", "2026-05-10", {
      entries: initialState.entries,
    });
    await extraStore.setItemAcquired(
      weekKey,
      "food-chicken:raw",
      { grams: 500, name: "Pierś z kurczaka bez skóry", aisle: "meat-fish" },
      { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
    );
    await extraStore.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
      entries: afterMonTueEaten.entries,
    });
    const extraMeal: FoodEntry = {
      id: "manual-extra-150",
      date: "2026-05-07",
      hour: 19,
      loggedAt: "2026-05-06T12:00:00.000Z",
      status: "planned",
      foodId: "food-chicken",
      name: "Pierś z kurczaka bez skóry",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 150,
      totalGrams: 150,
      kcal: 180,
      protein: 35,
      fat: 3,
      carbs: 0,
    };
    const entriesWithExtra = [...afterMonTueEaten.entries, extraMeal];
    const beforeExtraTick = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: extraStore.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    })
      .aisleGroups.flatMap((g) => g.items)
      .find((i) => i.key === "food-chicken:raw")!;
    assert.equal(beforeExtraTick.status, "need-more");
    assert.equal(beforeExtraTick.deltaGrams, 150);
    assert.equal(beforeExtraTick.uncoveredEatenGrams, 200);

    const extraTargetGrams =
      Math.round(
        (beforeExtraTick.requiredGrams +
          (beforeExtraTick.droppedEatenGrams ?? 0) +
          (beforeExtraTick.uncoveredEatenGrams ?? 0)) *
          100,
      ) / 100;
    await extraStore.setItemAcquired(
      weekKey,
      beforeExtraTick.key,
      { grams: extraTargetGrams, name: beforeExtraTick.name, aisle: beforeExtraTick.aisle },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );
    const afterExtraTick = buildWeeklyShoppingList({
      entries: entriesWithExtra,
      todayDateKey: "2026-05-06",
      record: extraStore.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    })
      .aisleGroups.flatMap((g) => g.items)
      .find((i) => i.key === "food-chicken:raw")!;
    assert.equal(afterExtraTick.status, "acquired");
    assert.equal(afterExtraTick.requiredGrams, 850);
    assert.equal(afterExtraTick.acquiredGrams, 850);

    // Piece-count variant: top-up after widening past eaten Monday sticks in 1 tick
    const pieceInitialState = {
      ...createInitialFoodLogState(),
      entries: [
        ...makeDailyAvocadoEntries(weekKey),
        ...makeDailyMilkEntries(weekKey, 200, { hour: 8, servingId: "ml", servingLabel: "ml" }),
      ],
    };
    const pieceMonIds = pieceInitialState.entries.filter((e) => e.date === "2026-05-04").map((e) => e.id);
    const pieceAfterMon = confirmEntriesEaten(pieceInitialState, pieceMonIds);

    const pieceStore = createShoppingListStore(makeMemoryStorage(), {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    const pieceSnap = captureShoppingStartSnapshot({
      entries: pieceInitialState.entries,
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
    });
    await pieceStore.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
      entries: pieceInitialState.entries,
    });
    await pieceStore.setItemAcquired(
      weekKey,
      "food-milk:raw",
      { grams: 1400, name: "Mleko 2%", aisle: "dairy-eggs" },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10", ...pieceSnap },
    );
    await pieceStore.setDateRange(weekKey, "2026-05-06", "2026-05-10", {
      entries: pieceInitialState.entries,
    });
    await pieceStore.setItemAcquired(
      weekKey,
      "food-avocado:raw",
      { grams: 5, count: 5, name: "Awokado", aisle: "produce" },
      { rangeStart: "2026-05-06", rangeEnd: "2026-05-10" },
    );
    await pieceStore.setDateRange(weekKey, "2026-05-04", "2026-05-10", {
      entries: pieceAfterMon.entries,
    });
    const beforePieceTick = buildWeeklyShoppingList({
      entries: pieceAfterMon.entries,
      todayDateKey: "2026-05-06",
      record: pieceStore.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    })
      .aisleGroups.flatMap((g) => g.items)
      .find((i) => i.key === "food-avocado:raw")!;
    assert.equal(beforePieceTick.status, "need-more");
    assert.equal(beforePieceTick.countablePieces, 6);
    assert.equal(beforePieceTick.acquiredCount, 5);
    assert.equal(beforePieceTick.uncoveredEatenCount, 1);

    await pieceStore.setItemAcquired(
      weekKey,
      beforePieceTick.key,
      {
        grams:
          Math.round(
            (beforePieceTick.requiredGrams +
              (beforePieceTick.droppedEatenGrams ?? 0) +
              (beforePieceTick.uncoveredEatenGrams ?? 0)) *
              100,
          ) / 100,
        count:
          Math.round(
            ((beforePieceTick.countablePieces ?? 0) +
              (beforePieceTick.droppedEatenCount ?? 0) +
              (beforePieceTick.uncoveredEatenCount ?? 0)) *
              100,
          ) / 100,
        name: beforePieceTick.name,
        aisle: beforePieceTick.aisle,
      },
      { rangeStart: "2026-05-04", rangeEnd: "2026-05-10" },
    );
    const afterPieceTick = buildWeeklyShoppingList({
      entries: pieceAfterMon.entries,
      todayDateKey: "2026-05-06",
      record: pieceStore.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    })
      .aisleGroups.flatMap((g) => g.items)
      .find((i) => i.key === "food-avocado:raw")!;
    assert.equal(afterPieceTick.status, "acquired");
    assert.equal(afterPieceTick.countablePieces, 7);
    assert.equal(afterPieceTick.acquiredCount, 7);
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

  it("adds and removes meals while preserving acquired items so bought-only ingredients move to noLongerNeeded", async () => {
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
      entries: [],
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.noLongerNeeded.length, 1);
    assert.equal(view.noLongerNeeded[0]?.key, "food-tomato:raw");
  });

  it("dismisses and restores items per trip and removes only added portion of merged items", async () => {
    const weekKey: DateKey = "2026-05-04";
    const entries = makeDailyChickenEntries(weekKey, 200);
    const storage = makeMemoryStorage();
    const store = createShoppingListStore(storage, {
      nowIso: () => "2026-05-04T09:00:00.000Z",
    });
    const range = { rangeStart: "2026-05-04" as DateKey, rangeEnd: "2026-05-10" as DateKey };

    await store.dismissItem(
      weekKey,
      {
        key: "food-chicken:raw",
        name: "Pierś z kurczaka bez skóry",
        aisle: "meat-fish",
        dismissedRequiredGrams: 1400,
        reason: "already-have",
        dismissedByOwnerId: "owner-piotr",
        dismissedByName: "Piotr",
      },
      range,
    );

    let view = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.hiddenItems.length, 1);
    assert.equal(view.hiddenItems[0]?.key, "food-chicken:raw");

    await store.restoreDismissedItem(weekKey, "food-chicken:raw", range);
    view = buildWeeklyShoppingList({
      entries,
      todayDateKey: "2026-05-04",
      record: store.getSnapshot().listsByWeek[weekKey] ?? null,
      weekKey,
    });
    assert.equal(view.hiddenItems.length, 0);

    // Add meal that also includes food-chicken + food-pasta, then remove ONLY added portion of food-chicken.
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
