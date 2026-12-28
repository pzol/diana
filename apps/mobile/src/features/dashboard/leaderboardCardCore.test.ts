import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAutoSyncLeaderboard,
  DEFAULT_LEADERBOARD_OPT_OUT_ERROR,
  isLeaderboardOptedInForOwner,
  resolveLeaderboardOptOutResult,
} from "./leaderboardCardCore";

describe("leaderboardCardCore", () => {
  it("allows auto-sync only when weekOffset is 0, opted in, alias is present, and owner matches", () => {
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-1",
        weekOffset: 0,
      }),
      true,
    );
  });

  it("blocks auto-sync on owner mismatch or missing ownerId", () => {
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-2",
        weekOffset: 0,
      }),
      false,
    );
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: undefined,
        currentOwnerId: "owner-1",
        weekOffset: 0,
      }),
      false,
    );
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: null,
        weekOffset: 0,
      }),
      false,
    );
  });

  it("blocks auto-sync when viewing historical weeks (weekOffset > 0)", () => {
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-1",
        weekOffset: 1,
      }),
      false,
    );
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-1",
        weekOffset: 4,
      }),
      false,
    );
  });

  it("blocks auto-sync when opted out or alias is empty", () => {
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: false,
        alias: "pzol_1300",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-1",
        weekOffset: 0,
      }),
      false,
    );
    assert.equal(
      canAutoSyncLeaderboard({
        optIn: true,
        alias: "   ",
        storedOwnerId: "owner-1",
        currentOwnerId: "owner-1",
        weekOffset: 0,
      }),
      false,
    );
  });

  it("treats local opt-in as inactive when storedOwnerId does not match currentOwnerId", () => {
    assert.equal(
      isLeaderboardOptedInForOwner({ optIn: true, storedOwnerId: "owner-1", currentOwnerId: "owner-1" }),
      true,
    );
    assert.equal(
      isLeaderboardOptedInForOwner({ optIn: true, storedOwnerId: "owner-1", currentOwnerId: "owner-2" }),
      false,
    );
    assert.equal(isLeaderboardOptedInForOwner({ optIn: true, storedOwnerId: "owner-1", currentOwnerId: null }), false);
    assert.equal(
      isLeaderboardOptedInForOwner({ optIn: true, storedOwnerId: undefined, currentOwnerId: "owner-1" }),
      false,
    );
  });

  it("keeps local opt-in intact and returns an error when opt-out API call fails", () => {
    assert.deepEqual(resolveLeaderboardOptOutResult({ ok: true }), {
      shouldClearLocalOptIn: true,
      errorMessage: null,
    });

    assert.deepEqual(resolveLeaderboardOptOutResult({ ok: false, error: "Could not reach the leaderboard server." }), {
      shouldClearLocalOptIn: false,
      errorMessage: "Could not reach the leaderboard server.",
    });

    assert.deepEqual(resolveLeaderboardOptOutResult({ ok: false }), {
      shouldClearLocalOptIn: false,
      errorMessage: DEFAULT_LEADERBOARD_OPT_OUT_ERROR,
    });
  });
});
