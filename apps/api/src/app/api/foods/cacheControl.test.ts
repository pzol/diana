import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@libsql/client";
import type { FoodItem } from "@diana/contracts";
import { recordUnrecognisedBarcode, resolveUnrecognisedBarcode } from "@/lib/diagnosticsDb";
import { lookupPolishBarcode, searchPolishFoods } from "@/lib/openFoodFacts";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";
import { GET as getBarcode } from "./barcode/[code]/route";
import { GET as getSearch } from "./search/route";

const mockSyncClient = {} as Client;

vi.mock("@/lib/openFoodFacts", () => ({ searchPolishFoods: vi.fn(), lookupPolishBarcode: vi.fn() }));
vi.mock("@/lib/diagnosticsDb", () => ({
  recordUnrecognisedBarcode: vi.fn(),
  resolveUnrecognisedBarcode: vi.fn(),
}));
vi.mock("@/lib/syncDb", () => ({
  getDefaultSyncDb: vi.fn(() => ({ client: mockSyncClient, driver: "sqlite", url: ":memory:" })),
}));

const SAMPLE_FOOD_ITEM: FoodItem = {
  id: "off-5900512320105",
  name: "Skyr naturalny",
  brand: "Piątnica",
  barcode: "5900512320105",
  source: "openfoodfacts-pl",
  per100g: { kcal: 64, protein: 12, fat: 0.2, carbs: 4.1 },
  servings: [{ id: "g", label: "g", grams: 1 }],
  defaultServingId: "g",
  defaultAmount: 100,
};

describe("foods Cache-Control headers & barcode diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimiterForTests();
    vi.mocked(recordUnrecognisedBarcode).mockResolvedValue(true);
    vi.mocked(resolveUnrecognisedBarcode).mockResolvedValue(0);
    vi.mocked(getDefaultSyncDb).mockReturnValue({ client: mockSyncClient, driver: "sqlite", url: ":memory:" });
  });

  it.each([
    ["ok", "public, max-age=300, s-maxage=300, stale-while-revalidate=600"],
    ["degraded", "no-store"],
    ["skipped", "no-store"],
  ] as const)("search with remoteStatus %s sends %s", async (remoteStatus, expected) => {
    vi.mocked(searchPolishFoods).mockResolvedValue({
      query: "skyr",
      items: [],
      sources: { localCount: 0, remoteCount: 0, remoteStatus },
    });
    const res = await getSearch(new Request("http://localhost/api/foods/search?q=skyr"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(expected);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it.each([
    ["ok", "public, max-age=1800, s-maxage=1800"],
    ["degraded", "no-store"],
    ["skipped", "no-store"],
  ] as const)("barcode with remoteStatus %s sends %s", async (remoteStatus, expected) => {
    vi.mocked(lookupPolishBarcode).mockResolvedValue({ barcode: "5900512320105", item: null, remoteStatus });
    const res = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(expected);
  });

  it("records unrecognised barcode on genuine miss (item === null && remoteStatus === 'ok')", async () => {
    vi.mocked(lookupPolishBarcode).mockResolvedValue({ barcode: "5900512320105", item: null, remoteStatus: "ok" });
    const res = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(res.status).toBe(200);
    expect(recordUnrecognisedBarcode).toHaveBeenCalledTimes(1);
    expect(recordUnrecognisedBarcode).toHaveBeenCalledWith(mockSyncClient, "5900512320105");
    expect(resolveUnrecognisedBarcode).not.toHaveBeenCalled();
  });

  it("resolves unrecognised barcode on hit (item !== null)", async () => {
    vi.mocked(lookupPolishBarcode).mockResolvedValue({
      barcode: "5900512320105",
      item: SAMPLE_FOOD_ITEM,
      remoteStatus: "ok",
    });
    const res = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(res.status).toBe(200);
    expect(resolveUnrecognisedBarcode).toHaveBeenCalledTimes(1);
    expect(resolveUnrecognisedBarcode).toHaveBeenCalledWith(mockSyncClient, "5900512320105");
    expect(recordUnrecognisedBarcode).not.toHaveBeenCalled();
  });

  it.each(["degraded", "skipped"] as const)(
    "does not record or resolve on miss when remoteStatus is %s",
    async (remoteStatus) => {
      vi.mocked(lookupPolishBarcode).mockResolvedValue({ barcode: "5900512320105", item: null, remoteStatus });
      const res = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
        params: Promise.resolve({ code: "5900512320105" }),
      });
      expect(res.status).toBe(200);
      expect(recordUnrecognisedBarcode).not.toHaveBeenCalled();
      expect(resolveUnrecognisedBarcode).not.toHaveBeenCalled();
    },
  );

  it("still returns 200 with payload when diagnostics DB write rejects", async () => {
    vi.mocked(lookupPolishBarcode).mockResolvedValue({ barcode: "5900512320105", item: null, remoteStatus: "ok" });
    vi.mocked(recordUnrecognisedBarcode).mockRejectedValueOnce(new Error("SQLITE_BUSY"));

    const missRes = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(missRes.status).toBe(200);
    expect(await missRes.json()).toEqual({ barcode: "5900512320105", item: null, remoteStatus: "ok" });

    vi.mocked(lookupPolishBarcode).mockResolvedValue({
      barcode: "5900512320105",
      item: SAMPLE_FOOD_ITEM,
      remoteStatus: "ok",
    });
    vi.mocked(resolveUnrecognisedBarcode).mockRejectedValueOnce(new Error("SQLITE_BUSY"));

    const hitRes = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(hitRes.status).toBe(200);
    expect(await hitRes.json()).toEqual({
      barcode: "5900512320105",
      item: SAMPLE_FOOD_ITEM,
      remoteStatus: "ok",
    });
  });

  it("does not block the barcode response when diagnostics DB writes stall", async () => {
    vi.mocked(lookupPolishBarcode).mockResolvedValue({ barcode: "5900512320105", item: null, remoteStatus: "ok" });
    vi.mocked(recordUnrecognisedBarcode).mockImplementationOnce(() => new Promise(() => {}));

    const missRes = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(missRes.status).toBe(200);
    expect(recordUnrecognisedBarcode).toHaveBeenCalledTimes(1);

    vi.mocked(lookupPolishBarcode).mockResolvedValue({
      barcode: "5900512320105",
      item: SAMPLE_FOOD_ITEM,
      remoteStatus: "ok",
    });
    vi.mocked(resolveUnrecognisedBarcode).mockImplementationOnce(() => new Promise(() => {}));

    const hitRes = await getBarcode(new Request("http://localhost/api/foods/barcode/5900512320105"), {
      params: Promise.resolve({ code: "5900512320105" }),
    });
    expect(hitRes.status).toBe(200);
    expect(resolveUnrecognisedBarcode).toHaveBeenCalledTimes(1);
  });
});
