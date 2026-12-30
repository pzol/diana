import assert from "node:assert/strict";
import test from "node:test";
import type { FriendFoodLogEntry, Hour } from "@diana/contracts";
import {
  buildFriendCopiedEntries,
  filterEatenFriendEntries,
  formatFriendCopyToast,
  formatFriendDisplayName,
  formatFriendLogLabel,
  groupFriendEntriesByHour,
  previewScaledFriendEntry,
  sumFriendEntriesMacros,
} from "./friendCopyHelpers";

function makeEntry(overrides: Partial<FriendFoodLogEntry> = {}): FriendFoodLogEntry {
  return {
    id: "friend-entry-1",
    date: "2026-12-30",
    hour: 8 as Hour,
    status: "eaten",
    foodId: "food-oats",
    name: "Owsianka z borówkami",
    brand: "Domowa",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 200,
    totalGrams: 200,
    kcal: 300,
    protein: 12.4,
    fat: 6.2,
    carbs: 48.6,
    fiber: 7.5,
    loggedAt: "2026-12-30T08:05:00.000Z",
    ...overrides,
  };
}

test("sumFriendEntriesMacros sums only eaten entries (ignoring planned) and filterEatenFriendEntries filters them", () => {
  const entries = [
    makeEntry({ id: "e1", status: "eaten", kcal: 300, protein: 12.4, fat: 6.2, carbs: 48.6, fiber: 7.5 }),
    makeEntry({ id: "e2", status: undefined, kcal: 140, protein: 15.1, fat: 0.4, carbs: 6.1, fiber: undefined }),
    makeEntry({ id: "p1", status: "planned", kcal: 500, protein: 30, fat: 20, carbs: 50, fiber: 10 }),
  ];

  assert.deepEqual(
    filterEatenFriendEntries(entries).map((e) => e.id),
    ["e1", "e2"],
  );

  const totals = sumFriendEntriesMacros(entries);
  assert.deepEqual(totals, {
    kcal: 440,
    protein: 27.5,
    carbs: 54.7,
    fat: 6.6,
    fiber: 7.5,
  });
});

test("groupFriendEntriesByHour groups entries by hour in ascending order with eaten-only per-hour totals", () => {
  const entries = [
    makeEntry({
      id: "lunch-1",
      hour: 13 as Hour,
      status: "eaten",
      kcal: 690,
      protein: 45,
      fat: 18,
      carbs: 72,
      fiber: 8,
    }),
    makeEntry({
      id: "lunch-planned",
      hour: 13 as Hour,
      status: "planned",
      kcal: 250,
      protein: 10,
      fat: 10,
      carbs: 30,
      fiber: 3,
    }),
    makeEntry({ id: "bk-1", hour: 8 as Hour, status: "eaten", kcal: 300, protein: 12, fat: 6, carbs: 48, fiber: 7 }),
    makeEntry({ id: "bk-2", hour: 8 as Hour, status: "eaten", kcal: 140, protein: 15, fat: 0, carbs: 6, fiber: 0 }),
    makeEntry({
      id: "dinner-planned",
      hour: 19 as Hour,
      status: "planned",
      kcal: 600,
      protein: 40,
      fat: 15,
      carbs: 60,
      fiber: 6,
    }),
  ];

  const groups = groupFriendEntriesByHour(entries);
  assert.equal(groups.length, 3);
  assert.equal(groups[0]?.hour, 8);
  assert.equal(groups[0]?.entries.length, 2);
  assert.deepEqual(groups[0]?.totals, { kcal: 440, protein: 27, carbs: 54, fat: 6, fiber: 7 });

  assert.equal(groups[1]?.hour, 13);
  assert.equal(groups[1]?.entries.length, 2);
  assert.deepEqual(groups[1]?.totals, { kcal: 690, protein: 45, carbs: 72, fat: 18, fiber: 8 });

  assert.equal(groups[2]?.hour, 19);
  assert.equal(groups[2]?.entries.length, 1);
  assert.deepEqual(groups[2]?.totals, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
});

test("formatFriendDisplayName and formatFriendLogLabel handle names and masked email fallback", () => {
  assert.equal(formatFriendDisplayName({ friendName: "Anna", friendEmailMasked: "a•••@example.com" }), "Anna");
  assert.equal(formatFriendLogLabel({ friendName: "Anna", friendEmailMasked: "a•••@example.com" }), "Anna's log");
  assert.equal(
    formatFriendLogLabel({ friendName: "   ", friendEmailMasked: "a•••@example.com" }),
    "a•••@example.com's log",
  );
  assert.equal(formatFriendLogLabel({ friendEmailMasked: "m•••@example.com" }), "m•••@example.com's log");
});

test("previewScaledFriendEntry scales macros for valid overrideGrams and preserves original when invalid", () => {
  const entry = makeEntry({ totalGrams: 200, kcal: 300, protein: 12, fat: 6, carbs: 48, fiber: 8 });

  assert.deepEqual(previewScaledFriendEntry(entry, 100), {
    totalGrams: 100,
    kcal: 150,
    protein: 6,
    carbs: 24,
    fat: 3,
    fiber: 4,
  });

  assert.deepEqual(previewScaledFriendEntry(entry, 0), {
    totalGrams: 200,
    kcal: 300,
    protein: 12,
    carbs: 48,
    fat: 6,
    fiber: 8,
  });
});

test("buildFriendCopiedEntries supports item mode with gram override", () => {
  let seq = 0;
  const entry = makeEntry({
    id: "orig-1",
    date: "2026-12-29",
    hour: 8 as Hour,
    status: "planned",
    totalGrams: 200,
    kcal: 300,
    protein: 12,
    fat: 6,
    carbs: 48,
    fiber: 8,
  });

  const copied = buildFriendCopiedEntries({
    request: { kind: "item", entry, sourceDate: "2026-12-29" },
    targetDate: "2026-12-30",
    targetHour: 10 as Hour,
    overrideGrams: 100,
    makeId: () => `local-${++seq}`,
    nowIso: "2026-12-30T10:00:00.000Z",
  });

  assert.equal(copied.length, 1);
  assert.equal(copied[0]?.id, "local-1");
  assert.equal(copied[0]?.date, "2026-12-30");
  assert.equal(copied[0]?.hour, 10);
  assert.equal(copied[0]?.status, "eaten");
  assert.equal(copied[0]?.totalGrams, 100);
  assert.equal(copied[0]?.kcal, 150);
  assert.equal(copied[0]?.protein, 6);
  assert.equal(copied[0]?.fiber, 4);
  assert.equal(copied[0]?.loggedAt, "2026-12-30T10:00:00.000Z");
});

test("buildFriendCopiedEntries supports meal mode (targetDate + targetHour)", () => {
  let seq = 0;
  const entries = [
    makeEntry({ id: "a", hour: 8 as Hour, name: "Oats" }),
    makeEntry({ id: "b", hour: 8 as Hour, name: "Skyr" }),
  ];

  const copied = buildFriendCopiedEntries({
    request: { kind: "meal", entries, sourceDate: "2026-12-29", sourceHour: 8 as Hour },
    targetDate: "2026-12-30",
    targetHour: 13 as Hour,
    makeId: () => `meal-copy-${++seq}`,
    nowIso: "2026-12-30T12:00:00.000Z",
  });

  assert.equal(copied.length, 2);
  assert.deepEqual(
    copied.map((e) => ({ id: e.id, date: e.date, hour: e.hour, status: e.status })),
    [
      { id: "meal-copy-1", date: "2026-12-30", hour: 13, status: "eaten" },
      { id: "meal-copy-2", date: "2026-12-30", hour: 13, status: "eaten" },
    ],
  );
});

test("buildFriendCopiedEntries supports day mode preserving each entry hour", () => {
  let seq = 0;
  const entries = [
    makeEntry({ id: "a", hour: 8 as Hour }),
    makeEntry({ id: "b", hour: 13 as Hour }),
    makeEntry({ id: "c", hour: 19 as Hour }),
  ];

  const copied = buildFriendCopiedEntries({
    request: { kind: "day", entries, sourceDate: "2026-12-29" },
    targetDate: "2026-12-30",
    makeId: () => `day-copy-${++seq}`,
    nowIso: "2026-12-30T12:00:00.000Z",
  });

  assert.equal(copied.length, 3);
  assert.deepEqual(
    copied.map((e) => ({ date: e.date, hour: e.hour, status: e.status })),
    [
      { date: "2026-12-30", hour: 8, status: "eaten" },
      { date: "2026-12-30", hour: 13, status: "eaten" },
      { date: "2026-12-30", hour: 19, status: "eaten" },
    ],
  );
});

test("buildFriendCopiedEntries marks future target dates as planned and today/past dates as eaten", () => {
  let seq = 0;
  const entry = makeEntry({ id: "a", hour: 8 as Hour });
  const nowIso = "2026-12-30T12:00:00.000Z";
  const todayDate = "2026-12-30";

  const futureItem = buildFriendCopiedEntries({
    request: { kind: "item", entry, sourceDate: "2026-12-29" },
    targetDate: "2026-12-31",
    todayDate,
    targetHour: 9 as Hour,
    makeId: () => `f-${++seq}`,
    nowIso,
  });
  assert.equal(futureItem[0]?.status, "planned");

  const futureDay = buildFriendCopiedEntries({
    request: { kind: "day", entries: [entry], sourceDate: "2026-12-29" },
    targetDate: "2027-01-02",
    todayDate,
    makeId: () => `f-${++seq}`,
    nowIso,
  });
  assert.equal(futureDay[0]?.status, "planned");

  const todayMeal = buildFriendCopiedEntries({
    request: { kind: "meal", entries: [entry], sourceDate: "2026-12-29", sourceHour: 8 as Hour },
    targetDate: "2026-12-30",
    todayDate,
    targetHour: 8 as Hour,
    makeId: () => `t-${++seq}`,
    nowIso,
  });
  assert.equal(todayMeal[0]?.status, "eaten");

  const pastItem = buildFriendCopiedEntries({
    request: { kind: "item", entry, sourceDate: "2026-12-29" },
    targetDate: "2026-12-28",
    todayDate,
    targetHour: 8 as Hour,
    makeId: () => `p-${++seq}`,
    nowIso,
  });
  assert.equal(pastItem[0]?.status, "eaten");
});

test("formatFriendCopyToast formats singular/plural, relative dates, and optional hour", () => {
  assert.equal(
    formatFriendCopyToast({
      count: 1,
      targetDate: "2026-12-30",
      todayDate: "2026-12-30",
      targetHour: 8 as Hour,
    }),
    "Copied 1 item to Today 08:00",
  );
  assert.equal(
    formatFriendCopyToast({
      count: 3,
      targetDate: "2026-12-30",
      todayDate: "2026-12-30",
      targetHour: 13 as Hour,
    }),
    "Copied 3 items to Today 13:00",
  );
  assert.equal(
    formatFriendCopyToast({
      count: 5,
      targetDate: "2026-12-29",
      todayDate: "2026-12-30",
    }),
    "Copied 5 items to Yesterday",
  );
  assert.equal(
    formatFriendCopyToast({
      count: 4,
      targetDate: "2026-12-26",
      todayDate: "2026-12-30",
    }),
    "Copied 4 items to Sat, Dec 26",
  );
});
