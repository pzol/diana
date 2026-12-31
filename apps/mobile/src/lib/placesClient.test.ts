import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION_HEADER,
  DIANA_REQUIRED_API_VERSION_HEADER,
  PLACES_REQUIRED_API_VERSION,
} from "@diana/contracts";
import { fetchNearbyPlaces, searchPlaces } from "./placesClient";

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

describe("placesClient", () => {
  it("fetchNearbyPlaces sends POST /api/places/nearby with bearer token and requiredApiVersion header", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth = "";
    let capturedRequiredVersion = "";
    let capturedBody: unknown = null;

    const fetchImpl: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? "";
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get("Authorization") ?? "";
      capturedRequiredVersion = headers.get(DIANA_REQUIRED_API_VERSION_HEADER) ?? "";
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;

      return makeJsonResponse(
        {
          ok: true,
          status: "ok",
          bestMatch: {
            placeId: "place-1",
            name: "Pizzeria Napoli",
            address: "ul. Marszałkowska 10, Warszawa",
            category: "restaurant",
            lat: 52.2297,
            lng: 21.0122,
            distanceMeters: 18,
          },
          candidates: [
            {
              placeId: "place-1",
              name: "Pizzeria Napoli",
              address: "ul. Marszałkowska 10, Warszawa",
              category: "restaurant",
              lat: 52.2297,
              lng: 21.0122,
              distanceMeters: 18,
            },
          ],
        },
        200,
        { [DIANA_API_VERSION_HEADER]: String(PLACES_REQUIRED_API_VERSION) },
      );
    };

    const res = await fetchNearbyPlaces(
      { lat: 52.2297, lng: 21.0122, languageCode: "pl" },
      { apiUrl: "https://api.example.test///", bearerToken: "tok-123", fetchImpl },
    );

    assert.equal(capturedUrl, "https://api.example.test/api/places/nearby");
    assert.equal(capturedMethod, "POST");
    assert.equal(capturedAuth, "Bearer tok-123");
    assert.equal(capturedRequiredVersion, String(PLACES_REQUIRED_API_VERSION));
    assert.deepEqual(capturedBody, { lat: 52.2297, lng: 21.0122, languageCode: "pl" });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.status, "ok");
      assert.equal(res.data.bestMatch?.name, "Pizzeria Napoli");
      assert.equal(res.data.candidates.length, 1);
    }
  });

  it("searchPlaces sends POST /api/places/search with requiredApiVersion and parses candidates", async () => {
    let capturedUrl = "";
    let capturedBody: unknown = null;

    const fetchImpl: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;

      return makeJsonResponse(
        {
          ok: true,
          status: "ok",
          candidates: [
            {
              placeId: "place-2",
              name: "Starbucks",
              address: "ul. Nowy Świat 5",
              category: "cafe",
            },
          ],
        },
        200,
        { [DIANA_API_VERSION_HEADER]: String(PLACES_REQUIRED_API_VERSION) },
      );
    };

    const res = await searchPlaces(
      { query: "Starbucks", lat: 52.23, lng: 21.01 },
      { apiUrl: "https://api.example.test", bearerToken: "tok-123", fetchImpl },
    );

    assert.equal(capturedUrl, "https://api.example.test/api/places/search");
    assert.deepEqual(capturedBody, { query: "Starbucks", lat: 52.23, lng: 21.01 });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.candidates[0]?.name, "Starbucks");
    }
  });

  it("returns api_version_unsupported when older server omits X-Diana-Api-Version header", async () => {
    const fetchImpl: typeof fetch = async () => makeJsonResponse({ error: "Not Found" }, 404);

    const res = await fetchNearbyPlaces(
      { lat: 52.23, lng: 21.01 },
      { apiUrl: "https://old-api.example.test", bearerToken: "tok-123", fetchImpl },
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "api_version_unsupported");
      assert.equal(res.message, API_VERSION_UNSUPPORTED_MESSAGE);
    }
  });

  it("returns api_version_unsupported when older server returns lower X-Diana-Api-Version or HTTP 426", async () => {
    const lowerVersionFetch: typeof fetch = async () =>
      makeJsonResponse({ error: "Not Found" }, 404, { [DIANA_API_VERSION_HEADER]: "2" });

    const resLower = await searchPlaces(
      { query: "Cafe" },
      { apiUrl: "https://old-api.example.test", bearerToken: "tok-123", fetchImpl: lowerVersionFetch },
    );

    assert.equal(resLower.ok, false);
    if (!resLower.ok) {
      assert.equal(resLower.code, "api_version_unsupported");
      assert.equal(resLower.message, API_VERSION_UNSUPPORTED_MESSAGE);
    }

    const http426Fetch: typeof fetch = async () =>
      makeJsonResponse({ error: API_VERSION_UNSUPPORTED_MESSAGE }, 426, { [DIANA_API_VERSION_HEADER]: "2" });

    const res426 = await searchPlaces(
      { query: "Cafe" },
      { apiUrl: "https://old-api.example.test", bearerToken: "tok-123", fetchImpl: http426Fetch },
    );

    assert.equal(res426.ok, false);
    if (!res426.ok) {
      assert.equal(res426.code, "api_version_unsupported");
      assert.equal(res426.message, API_VERSION_UNSUPPORTED_MESSAGE);
    }
  });

  it("returns unauthenticated when bearerToken is empty without calling fetch", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return makeJsonResponse({}, 200);
    };

    const res = await fetchNearbyPlaces(
      { lat: 52.23, lng: 21.01 },
      { apiUrl: "https://api.example.test", bearerToken: "   ", fetchImpl },
    );

    assert.equal(called, false);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "unauthenticated");
    }
  });

  it("returns network error on fetch failure", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("Network request failed");
    };

    const res = await fetchNearbyPlaces(
      { lat: 52.23, lng: 21.01 },
      { apiUrl: "https://api.example.test", bearerToken: "tok-123", fetchImpl },
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, "network");
    }
  });
});
