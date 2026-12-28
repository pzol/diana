import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import {
  deleteLeaderboardEntry,
  ensureLeaderboardSchema,
  getLeaderboardSnapshot,
  upsertLeaderboardEntry,
} from "./leaderboardDb";
import { createSyncDbClient } from "./syncDb";

describe("leaderboardDb", () => {
  let client: Client;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("initializes schema idempotently and supports upsert + delete", async () => {
    await ensureLeaderboardSchema(client);
    await ensureLeaderboardSchema(client);

    await upsertLeaderboardEntry(
      client,
      "owner-alice",
      {
        alias: "alice_fit",
        weekKey: "2026-12-21",
        currentStreak: 42,
        weeklyCompliancePct: 88,
        loggedDays: 7,
        perfectWeeksStreak: 6,
      },
      "2026-12-28T08:00:00.000Z",
    );

    // Update existing row on conflict
    await upsertLeaderboardEntry(
      client,
      "owner-alice",
      {
        alias: "alice_pro",
        weekKey: "2026-12-21",
        currentStreak: 49,
        weeklyCompliancePct: 94,
        loggedDays: 7,
        perfectWeeksStreak: 7,
      },
      "2026-12-28T09:00:00.000Z",
    );

    const snap = await getLeaderboardSnapshot(client, "owner-alice", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(snap.totalParticipants).toBe(1);
    expect(snap.myRank).toBe(1);
    expect(snap.myPercentile).toBeNull();
    expect(snap.rows).toEqual([
      {
        rank: 1,
        alias: "alice_pro",
        currentStreak: 49,
        weeklyCompliancePct: 94,
        loggedDays: 7,
        perfectWeeksStreak: 7,
        isMe: true,
      },
    ]);

    expect(await deleteLeaderboardEntry(client, "owner-alice")).toBe(true);
    expect(await deleteLeaderboardEntry(client, "owner-alice")).toBe(false);

    const emptySnap = await getLeaderboardSnapshot(client, "owner-alice", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(emptySnap).toEqual({
      board: "streak",
      weekKey: "2026-12-21",
      totalParticipants: 0,
      myRank: null,
      myPercentile: null,
      rows: [],
    });
  });

  it("ranks streak, weeks, and compliance boards accurately and enforces logged_days >= 5 on compliance", async () => {
    const participants = [
      {
        ownerId: "owner-1",
        alias: "kasia_fit",
        weekKey: "2026-12-21",
        currentStreak: 1500,
        weeklyCompliancePct: 86,
        loggedDays: 7,
        perfectWeeksStreak: 20,
      },
      {
        ownerId: "owner-2",
        alias: "pzol",
        weekKey: "2026-12-21",
        currentStreak: 1300,
        weeklyCompliancePct: 95,
        loggedDays: 6,
        perfectWeeksStreak: 12,
      },
      {
        ownerId: "owner-3",
        alias: "marek",
        weekKey: "2026-12-21",
        currentStreak: 200,
        weeklyCompliancePct: 100, // ineligible on compliance board (<5 logged days)
        loggedDays: 4,
        perfectWeeksStreak: 30,
      },
      {
        ownerId: "owner-4",
        alias: "ola_oldweek",
        weekKey: "2026-12-14", // different week -> excluded from 2026-12-21 compliance board
        currentStreak: 500,
        weeklyCompliancePct: 99,
        loggedDays: 7,
        perfectWeeksStreak: 8,
      },
      {
        ownerId: "owner-5",
        alias: "tomek_null",
        weekKey: "2026-12-21",
        currentStreak: 100,
        weeklyCompliancePct: null, // null compliance -> excluded from compliance board
        loggedDays: 7,
        perfectWeeksStreak: 2,
      },
      {
        ownerId: "owner-6",
        alias: "ania",
        weekKey: "2026-12-21",
        currentStreak: 50,
        weeklyCompliancePct: 91,
        loggedDays: 5, // exactly 5 logged days -> eligible
        perfectWeeksStreak: 1,
      },
    ];

    for (const p of participants) {
      await upsertLeaderboardEntry(client, p.ownerId, {
        alias: p.alias,
        weekKey: p.weekKey,
        currentStreak: p.currentStreak,
        weeklyCompliancePct: p.weeklyCompliancePct,
        loggedDays: p.loggedDays,
        perfectWeeksStreak: p.perfectWeeksStreak,
      });
    }

    // Streak board: owner-1 (1500), owner-2 (1300), owner-4 (500), owner-3 (200), owner-5 (100), owner-6 (50)
    const streakForOwner5 = await getLeaderboardSnapshot(client, "owner-5", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(streakForOwner5.totalParticipants).toBe(6);
    expect(streakForOwner5.myRank).toBe(5);
    expect(streakForOwner5.myPercentile).toBe(Math.ceil((5 / 6) * 100)); // 84
    // Compact window: #1 + neighbors (#4, #5, #6)
    expect(streakForOwner5.rows.map((r) => [r.rank, r.alias, r.isMe])).toEqual([
      [1, "kasia_fit", false],
      [4, "marek", false],
      [5, "tomek_null", true],
      [6, "ania", false],
    ]);

    // Weeks board: owner-3 (30), owner-1 (20), owner-2 (12), owner-4 (8), owner-5 (2), owner-6 (1)
    const weeksForOwner2 = await getLeaderboardSnapshot(client, "owner-2", {
      board: "weeks",
      weekKey: "2026-12-21",
    });
    expect(weeksForOwner2.totalParticipants).toBe(6);
    expect(weeksForOwner2.myRank).toBe(3);
    expect(weeksForOwner2.myPercentile).toBe(50);
    expect(weeksForOwner2.rows.map((r) => [r.rank, r.alias, r.isMe])).toEqual([
      [1, "marek", false],
      [2, "kasia_fit", false],
      [3, "pzol", true],
      [4, "ola_oldweek", false],
    ]);

    // Compliance board for 2026-12-21: only owner-2 (95, 6d), owner-6 (91, 5d), owner-1 (86, 7d) qualify
    const complianceForOwner6 = await getLeaderboardSnapshot(client, "owner-6", {
      board: "compliance",
      weekKey: "2026-12-21",
    });
    expect(complianceForOwner6.totalParticipants).toBe(3);
    expect(complianceForOwner6.myRank).toBe(2);
    expect(complianceForOwner6.myPercentile).toBeNull();
    expect(complianceForOwner6.rows.map((r) => [r.rank, r.alias, r.weeklyCompliancePct, r.isMe])).toEqual([
      [1, "pzol", 95, false],
      [2, "ania", 91, true],
      [3, "kasia_fit", 86, false],
    ]);

    // Ineligible caller on compliance board (<5 days) sees top 3 with myRank=null, myPercentile=null
    const complianceForIneligible = await getLeaderboardSnapshot(client, "owner-3", {
      board: "compliance",
      weekKey: "2026-12-21",
    });
    expect(complianceForIneligible.totalParticipants).toBe(3);
    expect(complianceForIneligible.myRank).toBeNull();
    expect(complianceForIneligible.myPercentile).toBeNull();
    expect(complianceForIneligible.rows.every((r) => !r.isMe)).toBe(true);
    expect(complianceForIneligible.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("deduplicates #1 + neighbor window when caller is rank 1 or 2 and never leaks ownerId", async () => {
    for (let i = 1; i <= 5; i++) {
      await upsertLeaderboardEntry(client, `secret-owner-${i}`, {
        alias: `user_${i}`,
        weekKey: "2026-12-21",
        currentStreak: 100 - i * 10,
        weeklyCompliancePct: 90,
        loggedDays: 7,
        perfectWeeksStreak: 5,
      });
    }

    // Rank 1 caller -> ranks [1, 2] only, no duplicate #1
    const rank1 = await getLeaderboardSnapshot(client, "secret-owner-1", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(rank1.myRank).toBe(1);
    expect(rank1.myPercentile).toBe(20);
    expect(rank1.rows.map((r) => r.rank)).toEqual([1, 2]);

    // Rank 2 caller -> ranks [1, 2, 3] only, no duplicate #1
    const rank2 = await getLeaderboardSnapshot(client, "secret-owner-2", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(rank2.myRank).toBe(2);
    expect(rank2.myPercentile).toBe(40);
    expect(rank2.rows.map((r) => r.rank)).toEqual([1, 2, 3]);

    // Unenrolled caller -> top 3 [1, 2, 3]
    const unenrolled = await getLeaderboardSnapshot(client, "secret-owner-none", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(unenrolled.myRank).toBeNull();
    expect(unenrolled.myPercentile).toBeNull();
    expect(unenrolled.rows.map((r) => r.rank)).toEqual([1, 2, 3]);

    // Verify no ownerId or owner_id is leaked anywhere in the serialized response
    const serialized = JSON.stringify(rank1);
    expect(serialized).not.toContain("secret-owner");
    expect(serialized).not.toContain("ownerId");
    expect(serialized).not.toContain("owner_id");
  });

  it("ignores older weekKey upserts so historical weeks cannot overwrite live rows (H2)", async () => {
    await upsertLeaderboardEntry(client, "owner-alice", {
      alias: "alice_live",
      weekKey: "2026-12-21",
      currentStreak: 100,
      weeklyCompliancePct: 92,
      loggedDays: 7,
      perfectWeeksStreak: 14,
    });

    // Older weekKey must be ignored
    await upsertLeaderboardEntry(client, "owner-alice", {
      alias: "alice_stale",
      weekKey: "2026-12-14",
      currentStreak: 93,
      weeklyCompliancePct: 70,
      loggedDays: 5,
      perfectWeeksStreak: 13,
    });

    const snap = await getLeaderboardSnapshot(client, "owner-alice", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(snap.rows[0]).toMatchObject({
      alias: "alice_live",
      currentStreak: 100,
      weeklyCompliancePct: 92,
      perfectWeeksStreak: 14,
    });
  });

  it("excludes stale rows older than 2 completed weeks from streak and weeks boards (H5)", async () => {
    await upsertLeaderboardEntry(client, "owner-active", {
      alias: "active_user",
      weekKey: "2026-12-21",
      currentStreak: 50,
      weeklyCompliancePct: 90,
      loggedDays: 7,
      perfectWeeksStreak: 5,
    });
    await upsertLeaderboardEntry(client, "owner-stale", {
      alias: "stale_quitter",
      weekKey: "2026-11-23", // 4 weeks older than 2026-12-21
      currentStreak: 9999,
      weeklyCompliancePct: 99,
      loggedDays: 7,
      perfectWeeksStreak: 500,
    });

    const streakSnap = await getLeaderboardSnapshot(client, "owner-active", {
      board: "streak",
      weekKey: "2026-12-21",
    });
    expect(streakSnap.totalParticipants).toBe(1);
    expect(streakSnap.rows.map((r) => r.alias)).toEqual(["active_user"]);

    const weeksSnap = await getLeaderboardSnapshot(client, "owner-active", {
      board: "weeks",
      weekKey: "2026-12-21",
    });
    expect(weeksSnap.totalParticipants).toBe(1);
    expect(weeksSnap.rows.map((r) => r.alias)).toEqual(["active_user"]);
  });
});
