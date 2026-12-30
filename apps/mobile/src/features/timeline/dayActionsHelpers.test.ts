import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendMember } from "@diana/contracts";
import { buildDayActionItems, canSwitchFromFriendLog } from "./dayActionsHelpers";

function makeFriend(overrides: Partial<FriendMember> = {}): FriendMember {
  return {
    friendshipId: "fs-1",
    friendOwnerId: "owner-alex",
    friendEmailMasked: "a•••@example.com",
    friendName: "Alex",
    canViewMyLog: true,
    canViewTheirLog: true,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("buildDayActionItems", () => {
  it("returns only macro-gap on an empty day with bowel off and no viewable friends", () => {
    const items = buildDayActionItems({
      hasEntriesToday: false,
      selectedDate: "2026-12-30",
      showBowelTracking: false,
      viewableFriends: [],
    });

    assert.deepEqual(items, [
      {
        id: "macro-gap",
        icon: "sparkle",
        title: "What should I eat?",
        subtitle: "Find foods that fit your remaining macros",
      },
    ]);
  });

  it("includes select and copy-day when the day has entries", () => {
    const items = buildDayActionItems({
      hasEntriesToday: true,
      selectedDate: "2026-12-28",
      showBowelTracking: false,
      viewableFriends: [],
    });

    assert.deepEqual(
      items.map((item) => item.id),
      ["macro-gap", "select", "copy-day"],
    );
    assert.deepEqual(items[1], {
      id: "select",
      icon: "checkCircle",
      title: "Select entries",
      subtitle: "Bulk copy, move, or delete items",
    });
    assert.deepEqual(items[2], {
      id: "copy-day",
      icon: "copy",
      title: "Copy entire day",
      subtitle: "Copy all items from 2026-12-28",
    });
  });

  it("includes bowel action when showBowelTracking is enabled", () => {
    const items = buildDayActionItems({
      hasEntriesToday: false,
      selectedDate: "2026-12-30",
      showBowelTracking: true,
      viewableFriends: [],
    });

    assert.deepEqual(
      items.map((item) => item.id),
      ["macro-gap", "bowel"],
    );
    assert.deepEqual(items[1], {
      id: "bowel",
      icon: "plus",
      title: "Log bowel movement",
      subtitle: "Add a Bristol scale entry",
    });
  });

  it("uses direct switch-log mode when exactly 1 viewable friend exists", () => {
    const alex = makeFriend({ friendOwnerId: "owner-alex", friendName: "Alex" });
    const items = buildDayActionItems({
      hasEntriesToday: false,
      selectedDate: "2026-12-30",
      showBowelTracking: false,
      viewableFriends: [alex],
    });

    assert.deepEqual(items[1], {
      id: "switch-log",
      icon: "users",
      title: "View Alex's log",
      subtitle: "Switch to read-only friend log",
      mode: "direct",
      friendOwnerId: "owner-alex",
    });
  });

  it("falls back to masked email in direct switch-log title when friendName is blank", () => {
    const anon = makeFriend({
      friendOwnerId: "owner-anon",
      friendName: "   ",
      friendEmailMasked: "m•••@example.com",
    });
    const items = buildDayActionItems({
      hasEntriesToday: false,
      selectedDate: "2026-12-30",
      showBowelTracking: false,
      viewableFriends: [anon],
    });

    assert.deepEqual(items[1], {
      id: "switch-log",
      icon: "users",
      title: "View m•••@example.com's log",
      subtitle: "Switch to read-only friend log",
      mode: "direct",
      friendOwnerId: "owner-anon",
    });
  });

  it("uses picker switch-log mode when 2+ viewable friends exist and preserves canonical order", () => {
    const friends = [
      makeFriend({ friendshipId: "fs-1", friendOwnerId: "owner-alex", friendName: "Alex" }),
      makeFriend({ friendshipId: "fs-2", friendOwnerId: "owner-maya", friendName: "Maya" }),
      makeFriend({ friendshipId: "fs-3", friendOwnerId: "owner-jan", friendName: "Jan" }),
    ];
    const items = buildDayActionItems({
      hasEntriesToday: true,
      selectedDate: "2026-12-30",
      showBowelTracking: true,
      viewableFriends: friends,
    });

    assert.deepEqual(
      items.map((item) => item.id),
      ["macro-gap", "select", "copy-day", "bowel", "switch-log"],
    );
    assert.deepEqual(items[4], {
      id: "switch-log",
      icon: "users",
      title: "Switch food log",
      subtitle: "Choose from 3 friends",
      mode: "picker",
    });
  });
});

describe("canSwitchFromFriendLog", () => {
  it("returns false when no other viewable friend exists", () => {
    const alex = makeFriend({ friendOwnerId: "owner-alex", friendName: "Alex" });
    assert.equal(canSwitchFromFriendLog([], "owner-alex"), false);
    assert.equal(canSwitchFromFriendLog([alex], "owner-alex"), false);
  });

  it("returns true when another viewable friend exists, including after current friend revokes access", () => {
    const alex = makeFriend({ friendOwnerId: "owner-alex", friendName: "Alex" });
    const maya = makeFriend({ friendshipId: "fs-2", friendOwnerId: "owner-maya", friendName: "Maya" });
    assert.equal(canSwitchFromFriendLog([alex, maya], "owner-alex"), true);
    assert.equal(canSwitchFromFriendLog([maya], "owner-alex"), true);
  });
});
