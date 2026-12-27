import { createClient } from "@libsql/client";
import { SHARE_ID_REGEX, type SharedMealPayload } from "@diana/contracts";
import { describe, expect, it } from "vitest";
import { createSharedMeal, getSharedMeal } from "./shareDb";

const SAMPLE_MEAL: SharedMealPayload = {
  title: "PZO PSY Breakfast",
  typicalHour: 8,
  items: [
    {
      foodId: "pl-skyr",
      name: "Skyr naturalny",
      source: "polish-staples",
      servingId: "g150",
      servingLabel: "150 g",
      servingGrams: 150,
      amount: 1,
      totalGrams: 150,
      kcal: 95,
      protein: 18,
      fat: 0,
      carbs: 6,
    },
  ],
};

describe("shareDb", () => {
  it("creates an opaque unguessable share ID and returns the immutable meal without owner PII", async () => {
    const client = createClient({ url: ":memory:" });
    const created = await createSharedMeal(client, SAMPLE_MEAL, {
      createdByOwnerId: "owner-secret-123",
      nowIso: "2026-12-26T14:00:00.000Z",
    });

    expect(created.shareId).toMatch(SHARE_ID_REGEX);
    expect(created.shareId.length).toBe(22);
    expect(created.url).toBe(`diana://share/${created.shareId}`);

    const fetched = await getSharedMeal(client, created.shareId);
    expect(fetched).toEqual({
      shareId: created.shareId,
      meal: SAMPLE_MEAL,
      createdAt: "2026-12-26T14:00:00.000Z",
    });
    expect("createdByOwnerId" in (fetched ?? {})).toBe(false);
  });

  it("generates distinct share IDs even for identical meal payloads", async () => {
    const client = createClient({ url: ":memory:" });
    const first = await createSharedMeal(client, SAMPLE_MEAL);
    const second = await createSharedMeal(client, SAMPLE_MEAL);
    expect(first.shareId).not.toBe(second.shareId);
  });

  it("rejects malformed or missing share IDs cleanly", async () => {
    const client = createClient({ url: ":memory:" });
    expect(await getSharedMeal(client, "short")).toBeNull();
    expect(await getSharedMeal(client, "../etc/passwd123456")).toBeNull();
    expect(await getSharedMeal(client, "AbCdEf0123456789_-xyZw")).toBeNull();
  });
});
