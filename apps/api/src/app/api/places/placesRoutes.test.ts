import { DIANA_API_VERSION } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as nearbyPost } from "./nearby/route";
import { POST as searchPost } from "./search/route";
import { resetGooglePlacesCacheForTests } from "@/lib/googlePlaces";
import { resetRateLimiterForTests } from "@/lib/rateLimit";

describe("POST /api/places/nearby and /api/places/search routes", () => {
  beforeEach(() => {
    resetRateLimiterForTests();
    resetGooglePlacesCacheForTests();
  });

  afterEach(() => {
    resetRateLimiterForTests();
    resetGooglePlacesCacheForTests();
  });

  it("returns 401 when Authorization header is missing", async () => {
    const reqNearby = new Request("http://localhost:8000/api/places/nearby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: 52.2297, lng: 21.0122 }),
    });
    const resNearby = await nearbyPost(reqNearby);
    expect(resNearby.status).toBe(401);
    expect(resNearby.headers.get("X-Diana-Api-Version")).toBe(String(DIANA_API_VERSION));

    const reqSearch = new Request("http://localhost:8000/api/places/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "Pizzeria Napoli" }),
    });
    const resSearch = await searchPost(reqSearch);
    expect(resSearch.status).toBe(401);
    expect(resSearch.headers.get("X-Diana-Api-Version")).toBe(String(DIANA_API_VERSION));
  });

  it("returns 429 after exceeding the places rate limit", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 61; i += 1) {
      const req = new Request("http://localhost:8000/api/places/nearby", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Real-IP": "198.51.100.42",
        },
        body: JSON.stringify({ lat: 52.2297, lng: 21.0122 }),
      });
      const res = await nearbyPost(req);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});
