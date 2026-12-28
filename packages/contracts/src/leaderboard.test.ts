import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  LEADERBOARD_MIN_COMPLIANCE_DAYS,
  LeaderboardAliasSchema,
  LeaderboardBoardSchema,
  LeaderboardResponseSchema,
  LeaderboardUpsertRequestSchema,
} from "./leaderboard";

describe("leaderboard contracts", () => {
  test("LeaderboardBoardSchema accepts streak, compliance, weeks and rejects others", () => {
    assert.equal(LeaderboardBoardSchema.parse("streak"), "streak");
    assert.equal(LeaderboardBoardSchema.parse("compliance"), "compliance");
    assert.equal(LeaderboardBoardSchema.parse("weeks"), "weeks");
    assert.throws(() => LeaderboardBoardSchema.parse("weight"));
    assert.throws(() => LeaderboardBoardSchema.parse("calories"));
  });

  test("LeaderboardAliasSchema trims valid aliases and rejects invalid characters or lengths", () => {
    assert.equal(LeaderboardAliasSchema.parse("  pzol_99  "), "pzol_99");
    assert.equal(LeaderboardAliasSchema.parse("ab"), "ab");
    assert.equal(LeaderboardAliasSchema.parse("kasia-fit_2026"), "kasia-fit_2026");

    assert.throws(() => LeaderboardAliasSchema.parse("a"));
    assert.throws(() => LeaderboardAliasSchema.parse("   "));
    assert.throws(() => LeaderboardAliasSchema.parse("a".repeat(25)));
    assert.throws(() => LeaderboardAliasSchema.parse("bad alias"));
    assert.throws(() => LeaderboardAliasSchema.parse("bad@alias"));
  });

  test("LeaderboardUpsertRequestSchema validates bounds and nullable compliance", () => {
    assert.equal(LEADERBOARD_MIN_COMPLIANCE_DAYS, 5);

    const valid = LeaderboardUpsertRequestSchema.parse({
      alias: "pzol",
      weekKey: "2026-12-21",
      currentStreak: 1303,
      weeklyCompliancePct: 86,
      loggedDays: 7,
      perfectWeeksStreak: 12,
    });
    assert.equal(valid.alias, "pzol");
    assert.equal(valid.weeklyCompliancePct, 86);

    const nullableCompliance = LeaderboardUpsertRequestSchema.parse({
      alias: "new_user",
      weekKey: "2026-12-21",
      currentStreak: 0,
      weeklyCompliancePct: null,
      loggedDays: 0,
      perfectWeeksStreak: 0,
    });
    assert.equal(nullableCompliance.weeklyCompliancePct, null);

    assert.throws(() =>
      LeaderboardUpsertRequestSchema.parse({
        alias: "pzol",
        weekKey: "2026-12-21",
        currentStreak: -1,
        weeklyCompliancePct: 86,
        loggedDays: 7,
        perfectWeeksStreak: 1,
      }),
    );
    assert.throws(() =>
      LeaderboardUpsertRequestSchema.parse({
        alias: "pzol",
        weekKey: "2026-12-21",
        currentStreak: 10,
        weeklyCompliancePct: 101,
        loggedDays: 7,
        perfectWeeksStreak: 1,
      }),
    );
    assert.throws(() =>
      LeaderboardUpsertRequestSchema.parse({
        alias: "pzol",
        weekKey: "2026-12-21",
        currentStreak: 10,
        weeklyCompliancePct: 80,
        loggedDays: 8,
        perfectWeeksStreak: 1,
      }),
    );
  });

  test("LeaderboardResponseSchema validates compact response shape", () => {
    const parsed = LeaderboardResponseSchema.parse({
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
          weeklyCompliancePct: 92,
          loggedDays: 7,
          perfectWeeksStreak: 20,
          isMe: false,
        },
        {
          rank: 3,
          alias: "pzol",
          currentStreak: 1303,
          weeklyCompliancePct: 86,
          loggedDays: 7,
          perfectWeeksStreak: 14,
          isMe: true,
        },
      ],
    });
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.myPercentile, 1);

    const unranked = LeaderboardResponseSchema.parse({
      board: "compliance",
      weekKey: "2026-12-21",
      totalParticipants: 0,
      myRank: null,
      myPercentile: null,
      rows: [],
    });
    assert.equal(unranked.myRank, null);
  });
});
