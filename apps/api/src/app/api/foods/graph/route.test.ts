import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUNDLED_FOOD_GRAPH_SNAPSHOT, FoodGraphSnapshotSchema } from "@diana/contracts";
import { resetFoodGraphCacheForTests, upsertFoodConcept, upsertFoodGraphEdge } from "@/lib/foodGraphDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET, OPTIONS } from "./route";

describe("GET /api/foods/graph", () => {
  const prevSyncUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetFoodGraphCacheForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    closeSyncDbForTests();
    if (prevSyncUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = prevSyncUrl;
    }
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = OPTIONS(new Request("http://localhost:8000/api/foods/graph", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBeTruthy();
  });

  it("returns merged food graph snapshot with ETag and Cache-Control, and 304 on matching If-None-Match", async () => {
    const { client } = getDefaultSyncDb();
    await upsertFoodConcept(
      client,
      {
        id: "veg.asparagus",
        label: "Asparagus",
        mealRole: "vegetable",
        flavorProfile: "savory",
        representativeFoodId: "pl-brokuly",
        typicalPortionGrams: 140,
        imageKey: "broccoli",
      },
      "2026-12-29T10:00:00.000Z",
    );
    await upsertFoodGraphEdge(
      client,
      {
        sourceConceptId: "poultry.lean",
        targetConceptId: "veg.asparagus",
        relation: "PAIRS_WITH",
        weight: 0.85,
      },
      "2026-12-29T10:01:00.000Z",
    );

    const res = await GET(new Request("http://localhost:8000/api/foods/graph"));
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^W\/"[a-f0-9]{16}"$/);
    expect(res.headers.get("cache-control")).toBe("public, no-cache");
    expect(res.headers.get("access-control-allow-origin")).toBeTruthy();

    const body = FoodGraphSnapshotSchema.parse(await res.json());
    expect(body.version).toBe(BUNDLED_FOOD_GRAPH_SNAPSHOT.version);
    expect(body.updatedAt).toBe("2026-12-29T10:01:00.000Z");
    expect(body.concepts.some((c) => c.id === "veg.asparagus")).toBe(true);
    expect(
      body.edges.some(
        (e) =>
          e.sourceConceptId === "poultry.lean" &&
          e.targetConceptId === "veg.asparagus" &&
          e.relation === "PAIRS_WITH" &&
          e.weight === 0.85,
      ),
    ).toBe(true);

    // Exact weak ETag match -> 304
    const notMod = await GET(
      new Request("http://localhost:8000/api/foods/graph", {
        headers: { "If-None-Match": etag! },
      }),
    );
    expect(notMod.status).toBe(304);
    expect(notMod.headers.get("etag")).toBe(etag);
    expect(notMod.headers.get("cache-control")).toBe("public, no-cache");
    expect(notMod.headers.get("access-control-allow-origin")).toBeTruthy();
    expect(await notMod.text()).toBe("");

    // Comma-separated If-None-Match with strong equivalent -> 304
    const strongEquivalent = etag!.slice(2);
    const notModMulti = await GET(
      new Request("http://localhost:8000/api/foods/graph", {
        headers: { "If-None-Match": `"other", ${strongEquivalent}` },
      }),
    );
    expect(notModMulti.status).toBe(304);

    // Non-matching ETag -> 200
    const changed = await GET(
      new Request("http://localhost:8000/api/foods/graph", {
        headers: { "If-None-Match": 'W/"0000000000000000"' },
      }),
    );
    expect(changed.status).toBe(200);
  });
});
