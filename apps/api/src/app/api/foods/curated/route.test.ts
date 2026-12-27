import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CuratedFoodCatalogResponseSchema } from "@diana/contracts";
import { upsertCuratedFood } from "@/lib/curatedFoodsDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET, OPTIONS } from "./route";

describe("GET /api/foods/curated", () => {
  const prevSyncUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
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
    const res = OPTIONS(new Request("http://localhost:8000/api/foods/curated", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBeTruthy();
  });

  it("returns active curated catalog with ETag and Cache-Control, and 304 on matching If-None-Match", async () => {
    const { client } = getDefaultSyncDb();
    await upsertCuratedFood(
      client,
      {
        id: "diana-mandarynka",
        name: "Mandarynka",
        category: "Owoce",
        per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
      },
      "2026-12-27T10:00:00.000Z",
    );

    const res = await GET(new Request("http://localhost:8000/api/foods/curated"));
    expect(res.status).toBe(200);
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^W\/"[a-f0-9]{16}"$/);
    expect(res.headers.get("cache-control")).toBe("public, no-cache");

    const body = CuratedFoodCatalogResponseSchema.parse(await res.json());
    expect(body.count).toBe(1);
    expect(body.items[0]?.id).toBe("diana-mandarynka");
    expect(body.updatedAt).toBe("2026-12-27T10:00:00.000Z");

    // Exact weak ETag match -> 304
    const notMod = await GET(
      new Request("http://localhost:8000/api/foods/curated", {
        headers: { "If-None-Match": etag! },
      }),
    );
    expect(notMod.status).toBe(304);
    expect(notMod.headers.get("etag")).toBe(etag);
    expect(notMod.headers.get("cache-control")).toBe("public, no-cache");
    expect(await notMod.text()).toBe("");

    // Comma-separated If-None-Match with strong equivalent -> 304
    const strongEquivalent = etag!.slice(2);
    const notModMulti = await GET(
      new Request("http://localhost:8000/api/foods/curated", {
        headers: { "If-None-Match": `"other", ${strongEquivalent}` },
      }),
    );
    expect(notModMulti.status).toBe(304);

    // Non-matching ETag -> 200
    const changed = await GET(
      new Request("http://localhost:8000/api/foods/curated", {
        headers: { "If-None-Match": 'W/"0000000000000000"' },
      }),
    );
    expect(changed.status).toBe(200);
  });
});
