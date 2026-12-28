import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LeaderboardResponseSchema, shiftDateKey, toDateKey, weekdayIndexFromDateKey } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as leaderboardGet, OPTIONS as leaderboardOptions } from "./route";
import { DELETE as leaderboardMeDelete, OPTIONS as leaderboardMeOptions, PUT as leaderboardMePut } from "./me/route";

describe("/api/leaderboard routes", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("handles OPTIONS CORS preflight allowing GET, PUT, and DELETE", () => {
    const getPreflight = leaderboardOptions(
      new Request("http://localhost:8000/api/leaderboard", { method: "OPTIONS" }),
    );
    expect(getPreflight.status).toBe(204);
    expect(getPreflight.headers.get("Access-Control-Allow-Methods")).toContain("GET");

    const mePreflight = leaderboardMeOptions(
      new Request("http://localhost:8000/api/leaderboard/me", { method: "OPTIONS" }),
    );
    expect(mePreflight.status).toBe(204);
    expect(mePreflight.headers.get("Access-Control-Allow-Methods")).toContain("PUT");
    expect(mePreflight.headers.get("Access-Control-Allow-Methods")).toContain("DELETE");
  });

  it("returns 401 when unauthenticated or given an invalid bearer token", async () => {
    const getNoAuth = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21&board=streak"),
    );
    expect(getNoAuth.status).toBe(401);

    const getBadAuth = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21&board=streak", {
        headers: { Authorization: "Bearer diana_sess_invalid" },
      }),
    );
    expect(getBadAuth.status).toBe(401);

    const putNoAuth = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          alias: "alice",
          weekKey: "2026-12-21",
          currentStreak: 10,
          weeklyCompliancePct: 90,
          loggedDays: 7,
          perfectWeeksStreak: 2,
        }),
      }),
    );
    expect(putNoAuth.status).toBe(401);

    const delNoAuth = await leaderboardMeDelete(
      new Request("http://localhost:8000/api/leaderboard/me", { method: "DELETE" }),
    );
    expect(delNoAuth.status).toBe(401);
  });

  it("validates query params on GET and body payload + size limit on PUT", async () => {
    const { client } = getDefaultSyncDb();
    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com" },
      { currentOwnerId: "owner-alice" },
    );

    const missingWeek = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?board=streak", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(missingWeek.status).toBe(400);

    const badBoard = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21&board=weight", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(badBoard.status).toBe(400);

    const badJson = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: "{not-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badPayload = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: JSON.stringify({
          alias: "bad alias!",
          weekKey: "2026-12-21",
          currentStreak: 10,
          weeklyCompliancePct: 90,
          loggedDays: 8,
          perfectWeeksStreak: 1,
        }),
      }),
    );
    expect(badPayload.status).toBe(400);

    const oversized = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: JSON.stringify({ alias: "a".repeat(10_000) }),
      }),
    );
    expect(oversized.status).toBe(413);

    // L5: Non-Monday weekKey rejected on GET and PUT
    const nonMondayGet = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-22&board=streak", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(nonMondayGet.status).toBe(400);

    const nonMondayPut = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: JSON.stringify({
          alias: "alice_fit",
          weekKey: "2026-12-22",
          currentStreak: 10,
          weeklyCompliancePct: 90,
          loggedDays: 7,
          perfectWeeksStreak: 1,
        }),
      }),
    );
    expect(nonMondayPut.status).toBe(400);

    // L5: Future Monday weekKey rejected on PUT
    const todayKey = toDateKey(new Date());
    const nextMonday = shiftDateKey(todayKey, -weekdayIndexFromDateKey(todayKey) + 7);
    const futureMondayPut = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: JSON.stringify({
          alias: "alice_fit",
          weekKey: nextMonday,
          currentStreak: 10,
          weeklyCompliancePct: 90,
          loggedDays: 7,
          perfectWeeksStreak: 1,
        }),
      }),
    );
    expect(futureMondayPut.status).toBe(400);
  });

  it("supports PUT upsert, GET across boards, and DELETE opt-out end-to-end", async () => {
    const { client } = getDefaultSyncDb();
    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com" },
      { currentOwnerId: "owner-alice" },
    );
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com" },
      { currentOwnerId: "owner-bob" },
    );

    const alicePut = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${alice.sessionToken}`,
        },
        body: JSON.stringify({
          alias: "alice_fit",
          weekKey: "2026-12-21",
          currentStreak: 120,
          weeklyCompliancePct: 92,
          loggedDays: 7,
          perfectWeeksStreak: 10,
        }),
      }),
    );
    expect(alicePut.status).toBe(200);
    expect(await alicePut.json()).toEqual({ ok: true });

    const bobPut = await leaderboardMePut(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bob.sessionToken}`,
        },
        body: JSON.stringify({
          alias: "bob_runs",
          weekKey: "2026-12-21",
          currentStreak: 300,
          weeklyCompliancePct: 84,
          loggedDays: 6,
          perfectWeeksStreak: 4,
        }),
      }),
    );
    expect(bobPut.status).toBe(200);

    // Default board is "streak"
    const streakRes = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(streakRes.status).toBe(200);
    expect(streakRes.headers.get("Cache-Control")).toBe("no-store");
    const streakBody = LeaderboardResponseSchema.parse(await streakRes.json());
    expect(streakBody.board).toBe("streak");
    expect(streakBody.totalParticipants).toBe(2);
    expect(streakBody.myRank).toBe(2);
    expect(streakBody.myPercentile).toBeNull();
    expect(streakBody.rows.map((r) => [r.rank, r.alias, r.isMe])).toEqual([
      [1, "bob_runs", false],
      [2, "alice_fit", true],
    ]);

    // Compliance board puts Alice #1
    const complianceRes = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21&board=compliance", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(complianceRes.status).toBe(200);
    const complianceBody = LeaderboardResponseSchema.parse(await complianceRes.json());
    expect(complianceBody.myRank).toBe(1);
    expect(complianceBody.myPercentile).toBeNull();

    // Alice opts out via DELETE /api/leaderboard/me
    const delRes = await leaderboardMeDelete(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true, deleted: true });

    // Second delete reports deleted: false
    const delAgainRes = await leaderboardMeDelete(
      new Request("http://localhost:8000/api/leaderboard/me", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(delAgainRes.status).toBe(200);
    expect(await delAgainRes.json()).toEqual({ ok: true, deleted: false });

    // After opt-out, Alice is no longer ranked but still sees #1
    const afterOptOutRes = await leaderboardGet(
      new Request("http://localhost:8000/api/leaderboard?weekKey=2026-12-21&board=streak", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(afterOptOutRes.status).toBe(200);
    const afterOptOutBody = LeaderboardResponseSchema.parse(await afterOptOutRes.json());
    expect(afterOptOutBody.totalParticipants).toBe(1);
    expect(afterOptOutBody.myRank).toBeNull();
    expect(afterOptOutBody.myPercentile).toBeNull();
    expect(afterOptOutBody.rows).toHaveLength(1);
    expect(afterOptOutBody.rows[0]?.alias).toBe("bob_runs");
    expect(afterOptOutBody.rows[0]?.isMe).toBe(false);
  });
});
