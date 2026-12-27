import { beforeEach, describe, expect, it, vi } from "vitest";
import { lookupPolishBarcode, searchPolishFoods } from "@/lib/openFoodFacts";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { GET as getBarcode } from "./barcode/[code]/route";
import { GET as getSearch } from "./search/route";

vi.mock("@/lib/openFoodFacts", () => ({ searchPolishFoods: vi.fn(), lookupPolishBarcode: vi.fn() }));

describe("foods Cache-Control headers", () => {
  beforeEach(() => {
    resetRateLimiterForTests();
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
});
