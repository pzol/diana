import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_PLACES_FIELD_MASK,
  lookupNearbyPlaces,
  resetGooglePlacesCacheForTests,
  searchPlacesByText,
} from "./googlePlaces";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("googlePlaces", () => {
  beforeEach(() => {
    resetGooglePlacesCacheForTests();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", "");
  });

  afterEach(() => {
    resetGooglePlacesCacheForTests();
    vi.unstubAllEnvs();
  });

  it("returns unavailable when GOOGLE_PLACES_API_KEY is missing", async () => {
    const fetchMock = vi.fn();

    const nearby = await lookupNearbyPlaces(
      { lat: 52.2297, lng: 21.0122 },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(nearby).toEqual({
      ok: true,
      status: "unavailable",
      bestMatch: null,
      candidates: [],
    });

    const search = await searchPlacesByText(
      { query: "Pizzeria Napoli" },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(search).toEqual({
      ok: true,
      status: "unavailable",
      candidates: [],
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries searchNearby with minimal field mask, computes distanceMeters, deduplicates, and returns bestMatch", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      makeJsonResponse({
        places: [
          {
            id: "place-1",
            displayName: { text: "Pizzeria Napoli" },
            shortFormattedAddress: "ul. Marszałkowska 10, Warszawa",
            primaryType: "Restaurant",
            location: { latitude: 52.2299, longitude: 21.0122 },
          },
          {
            // Duplicate placeId should be skipped.
            id: "place-1",
            displayName: { text: "Pizzeria Napoli Duplicate" },
            location: { latitude: 52.2299, longitude: 21.0122 },
          },
          {
            id: "place-2",
            displayName: { text: "Kawiarnia Kawa" },
            shortFormattedAddress: "ul. Mokotowska 1",
            primaryType: "cafe",
            location: { latitude: 52.2302, longitude: 21.0122 },
          },
        ],
      }),
    );

    const res = await lookupNearbyPlaces(
      { lat: 52.2297, lng: 21.0122, languageCode: "pl" },
      { apiKey: "test-key-123", fetchImpl: fetchMock as unknown as typeof fetch },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://places.googleapis.com/v1/places:searchNearby");
    expect(init?.method).toBe("POST");
    const headers = init?.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("test-key-123");
    expect(headers["X-Goog-FieldMask"]).toBe(GOOGLE_PLACES_FIELD_MASK);

    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sentBody.rankPreference).toBe("DISTANCE");
    expect(sentBody.maxResultCount).toBe(6);
    expect(sentBody.languageCode).toBe("pl");
    expect(sentBody.includedTypes).toContain("restaurant");
    expect(sentBody.includedTypes).toContain("cafe");
    expect(sentBody.locationRestriction).toEqual({
      circle: { center: { latitude: 52.2297, longitude: 21.0122 }, radius: 120 },
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe("ok");
    expect(res.candidates).toHaveLength(2);
    expect(res.bestMatch).toEqual(res.candidates[0]);
    expect(res.candidates[0]).toMatchObject({
      placeId: "place-1",
      name: "Pizzeria Napoli",
      address: "ul. Marszałkowska 10, Warszawa",
      category: "restaurant",
      lat: 52.2299,
      lng: 21.0122,
    });
    // ~0.0002 deg lat is ~22 m
    expect(res.candidates[0]?.distanceMeters).toBeGreaterThan(15);
    expect(res.candidates[0]?.distanceMeters).toBeLessThan(35);
    expect(res.candidates[1]?.distanceMeters).toBeGreaterThan(res.candidates[0]!.distanceMeters!);
  });

  it("reuses ~50m spatial grid cache and coalesces concurrent inflight nearby requests", async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const now = 1_700_000_000_000;
    // Both coordinates round to the same 1/2000-degree (~50m) grid cell: 52.2300, 21.0120.
    const p1 = lookupNearbyPlaces(
      { lat: 52.23001, lng: 21.01201, languageCode: "pl" },
      { apiKey: "key", fetchImpl: fetchMock as unknown as typeof fetch, nowMs: () => now },
    );
    const p2 = lookupNearbyPlaces(
      { lat: 52.23009, lng: 21.01208, languageCode: "PL" },
      { apiKey: "key", fetchImpl: fetchMock as unknown as typeof fetch, nowMs: () => now },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      makeJsonResponse({
        places: [
          {
            id: "place-cached",
            displayName: { text: "Bistro Central" },
            primaryType: "restaurant",
            location: { latitude: 52.23, longitude: 21.012 },
          },
        ],
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe("ok");
    expect(r2.status).toBe("ok");
    expect(r1.bestMatch?.placeId).toBe("place-cached");
    expect(r2.bestMatch?.placeId).toBe("place-cached");

    // Subsequent call within 15 min TTL hits the spatial cache without calling fetch again.
    const r3 = await lookupNearbyPlaces(
      { lat: 52.23005, lng: 21.01205, languageCode: "pl" },
      { apiKey: "key", fetchImpl: fetchMock as unknown as typeof fetch, nowMs: () => now + 60_000 },
    );
    expect(r3.status).toBe("ok");
    expect(r3.bestMatch?.placeId).toBe("place-cached");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 15 min TTL expires, a new upstream request is issued.
    const fetchMock2 = vi.fn(async () => makeJsonResponse({ places: [] }));
    const r4 = await lookupNearbyPlaces(
      { lat: 52.23005, lng: 21.01205, languageCode: "pl" },
      { apiKey: "key", fetchImpl: fetchMock2 as unknown as typeof fetch, nowMs: () => now + 16 * 60_000 },
    );
    expect(r4.status).toBe("ok");
    expect(r4.bestMatch).toBeNull();
    expect(fetchMock2).toHaveBeenCalledTimes(1);
  });

  it("degrades gracefully on upstream 500 or timeout without caching the failure", async () => {
    const errorFetch = vi.fn(async () => new Response("Internal error", { status: 500 }));

    const degraded500 = await lookupNearbyPlaces(
      { lat: 52.2297, lng: 21.0122 },
      { apiKey: "key", fetchImpl: errorFetch as unknown as typeof fetch },
    );
    expect(degraded500).toEqual({
      ok: true,
      status: "degraded",
      bestMatch: null,
      candidates: [],
    });

    // Timeout via AbortController also degrades cleanly.
    const slowFetch = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    const degradedTimeout = await lookupNearbyPlaces(
      { lat: 52.2297, lng: 21.0122 },
      { apiKey: "key", fetchImpl: slowFetch as unknown as typeof fetch, timeoutMs: 25 },
    );
    expect(degradedTimeout).toEqual({
      ok: true,
      status: "degraded",
      bestMatch: null,
      candidates: [],
    });

    // Because failures are not cached, a subsequent healthy request succeeds.
    const healthyFetch = vi.fn(async () =>
      makeJsonResponse({
        places: [{ id: "p-ok", displayName: { text: "Recovered Cafe" } }],
      }),
    );
    const recovered = await lookupNearbyPlaces(
      { lat: 52.2297, lng: 21.0122 },
      { apiKey: "key", fetchImpl: healthyFetch as unknown as typeof fetch },
    );
    expect(recovered.status).toBe("ok");
    expect(recovered.bestMatch?.name).toBe("Recovered Cafe");
  });

  it("supports text search with and without locationBias and degrades on upstream errors", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      makeJsonResponse({
        places: [
          {
            id: "starbucks-1",
            displayName: { text: "Starbucks" },
            shortFormattedAddress: "ul. Nowy Świat 50",
            primaryType: "coffee_shop",
            location: { latitude: 52.231, longitude: 21.018 },
          },
        ],
      }),
    );

    // Without lat/lng: no locationBias, no distanceMeters.
    const withoutBias = await searchPlacesByText(
      { query: "Starbucks" },
      { apiKey: "key-search", fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(withoutBias.status).toBe("ok");
    expect(withoutBias.candidates).toHaveLength(1);
    expect(withoutBias.candidates[0]?.distanceMeters).toBeUndefined();

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(firstBody.textQuery).toBe("Starbucks");
    expect(firstBody.pageSize).toBe(6);
    expect(firstBody.locationBias).toBeUndefined();

    // With lat/lng: sends locationBias and computes distanceMeters.
    const withBias = await searchPlacesByText(
      { query: "Starbucks", lat: 52.23, lng: 21.015, languageCode: "pl" },
      { apiKey: "key-search", fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(withBias.status).toBe("ok");
    expect(withBias.candidates[0]?.distanceMeters).toBeTypeOf("number");

    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>;
    expect(secondBody.languageCode).toBe("pl");
    expect(secondBody.locationBias).toEqual({
      circle: { center: { latitude: 52.23, longitude: 21.015 }, radius: 5000 },
    });

    // Degraded fallback on network error.
    const failingFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    const degraded = await searchPlacesByText(
      { query: "Biedronka" },
      { apiKey: "key-search", fetchImpl: failingFetch as unknown as typeof fetch },
    );
    expect(degraded).toEqual({
      ok: true,
      status: "degraded",
      candidates: [],
    });
  });
});
