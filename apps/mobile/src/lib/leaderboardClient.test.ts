import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { LeaderboardResponse, LeaderboardUpsertRequest } from "@diana/contracts";
import { fetchLeaderboard, optOutLeaderboard, syncLeaderboardMe } from "./leaderboardClient";

const BASE_URL = "https://api.example.test";
const TOKEN = "diana-session-token-123";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_RESPONSE: LeaderboardResponse = {
  board: "streak",
  weekKey: "2026-12-21",
  totalParticipants: 1420,
  myRank: 3,
  myPercentile: 1,
  rows: [
    {
      rank: 1,
      alias: "kasia_fit",
      currentStreak: 1512,
      weeklyCompliancePct: 94,
      loggedDays: 7,
      perfectWeeksStreak: 42,
      isMe: false,
    },
    {
      rank: 3,
      alias: "pzol",
      currentStreak: 1303,
      weeklyCompliancePct: 86,
      loggedDays: 7,
      perfectWeeksStreak: 18,
      isMe: true,
    },
  ],
};

const SAMPLE_UPSERT: LeaderboardUpsertRequest = {
  alias: "pzol",
  weekKey: "2026-12-21",
  currentStreak: 1303,
  weeklyCompliancePct: 86,
  loggedDays: 7,
  perfectWeeksStreak: 18,
};

describe("leaderboardClient", () => {
  describe("fetchLeaderboard", () => {
    it("fetches and validates leaderboard snapshot with Bearer auth", async () => {
      let seenUrl = "";
      let seenAuth = "";
      let seenMethod = "";
      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        return jsonResponse(SAMPLE_RESPONSE);
      };

      const res = await fetchLeaderboard({
        weekKey: "2026-12-21",
        board: "streak",
        baseUrl: `${BASE_URL}/`,
        sessionToken: TOKEN,
        fetchImpl: fakeFetch,
      });

      assert.equal(seenMethod, "GET");
      assert.equal(seenUrl, `${BASE_URL}/api/leaderboard?weekKey=2026-12-21&board=streak`);
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.deepEqual(res, SAMPLE_RESPONSE);
    });

    it("returns null gracefully when unauthenticated without calling fetch", async () => {
      let called = false;
      const fakeFetch: typeof fetch = async () => {
        called = true;
        return jsonResponse(SAMPLE_RESPONSE);
      };

      const res = await fetchLeaderboard({
        weekKey: "2026-12-21",
        board: "compliance",
        baseUrl: BASE_URL,
        sessionToken: null,
        fetchImpl: fakeFetch,
      });

      assert.equal(res, null);
      assert.equal(called, false);
    });

    it("returns null gracefully on HTTP error, malformed JSON, schema mismatch, or network failure", async () => {
      const httpErr = await fetchLeaderboard({
        weekKey: "2026-12-21",
        board: "weeks",
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => jsonResponse({ error: "Server busy" }, 503),
      });
      assert.equal(httpErr, null);

      const invalidSchema = await fetchLeaderboard({
        weekKey: "2026-12-21",
        board: "weeks",
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => jsonResponse({ unexpected: true }),
      });
      assert.equal(invalidSchema, null);

      const networkErr = await fetchLeaderboard({
        weekKey: "2026-12-21",
        board: "weeks",
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => {
          throw new Error("Offline");
        },
      });
      assert.equal(networkErr, null);
    });
  });

  describe("syncLeaderboardMe", () => {
    it("sends PUT /api/leaderboard/me with validated payload and Bearer auth", async () => {
      let seenUrl = "";
      let seenMethod = "";
      let seenAuth = "";
      let seenBody = "";
      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse({ ok: true });
      };

      const res = await syncLeaderboardMe(SAMPLE_UPSERT, {
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: fakeFetch,
      });

      assert.deepEqual(res, { ok: true });
      assert.equal(seenMethod, "PUT");
      assert.equal(seenUrl, `${BASE_URL}/api/leaderboard/me`);
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.deepEqual(JSON.parse(seenBody), SAMPLE_UPSERT);
    });

    it("rejects invalid alias locally without calling fetch", async () => {
      let called = false;
      const res = await syncLeaderboardMe(
        { ...SAMPLE_UPSERT, alias: "bad alias!" },
        {
          baseUrl: BASE_URL,
          sessionToken: TOKEN,
          fetchImpl: async () => {
            called = true;
            return jsonResponse({ ok: true });
          },
        },
      );

      assert.equal(res.ok, false);
      assert.ok(res.error);
      assert.equal(called, false);
    });

    it("returns structured error on unauthenticated, HTTP error, or network failure", async () => {
      const unauth = await syncLeaderboardMe(SAMPLE_UPSERT, {
        baseUrl: BASE_URL,
        sessionToken: null,
      });
      assert.equal(unauth.ok, false);
      assert.ok(unauth.error);

      const serverErr = await syncLeaderboardMe(SAMPLE_UPSERT, {
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => jsonResponse({ error: "Alias already taken" }, 409),
      });
      assert.deepEqual(serverErr, { ok: false, error: "Alias already taken" });

      const offline = await syncLeaderboardMe(SAMPLE_UPSERT, {
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => {
          throw new Error("Network down");
        },
      });
      assert.equal(offline.ok, false);
      assert.ok(offline.error);
    });
  });

  describe("optOutLeaderboard", () => {
    it("sends DELETE /api/leaderboard/me with Bearer auth", async () => {
      let seenUrl = "";
      let seenMethod = "";
      let seenAuth = "";
      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        return jsonResponse({ ok: true });
      };

      const res = await optOutLeaderboard({
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: fakeFetch,
      });

      assert.deepEqual(res, { ok: true });
      assert.equal(seenMethod, "DELETE");
      assert.equal(seenUrl, `${BASE_URL}/api/leaderboard/me`);
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
    });

    it("returns structured error when unauthenticated or on HTTP/network failure", async () => {
      const unauth = await optOutLeaderboard({ baseUrl: BASE_URL, sessionToken: null });
      assert.equal(unauth.ok, false);

      const serverErr = await optOutLeaderboard({
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => jsonResponse({ message: "Unauthorized" }, 401),
      });
      assert.deepEqual(serverErr, { ok: false, error: "Unauthorized" });

      const offline = await optOutLeaderboard({
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () => {
          throw new Error("Offline");
        },
      });
      assert.equal(offline.ok, false);

      const upgradeRequired = await optOutLeaderboard({
        baseUrl: BASE_URL,
        sessionToken: TOKEN,
        fetchImpl: async () =>
          jsonResponse({ ok: false, code: "api_version_unsupported", error: "Server update required." }, 426),
      });
      assert.deepEqual(upgradeRequired, { ok: false, error: "Server update required." });
    });
  });
});
