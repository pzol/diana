import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendMember, SharedShoppingMember } from "@diana/contracts";
import { filterSuggestedFriendsForShoppingShare } from "./ShoppingShareSheetHelpers";

function makeFriend(overrides: Partial<FriendMember> & { friendOwnerId: string }): FriendMember {
  return {
    friendshipId: `friendship-${overrides.friendOwnerId}`,
    friendEmailMasked: `${overrides.friendOwnerId}@example.com`,
    canViewMyLog: true,
    canViewTheirLog: true,
    createdAt: "2026-05-01T10:00:00.000Z",
    acceptedAt: "2026-05-01T10:05:00.000Z",
    ...overrides,
  };
}

function makeMember(overrides: Partial<SharedShoppingMember> & { shareId: string }): SharedShoppingMember {
  return {
    ownerId: "owner-me",
    memberEmailMasked: "m***@example.com",
    status: "active",
    createdAt: "2026-05-02T10:00:00.000Z",
    ...overrides,
  };
}

describe("filterSuggestedFriendsForShoppingShare", () => {
  it("returns empty array when friends list is empty", () => {
    const members = [makeMember({ shareId: "s1", memberOwnerId: "owner-anna" })];
    assert.deepEqual(filterSuggestedFriendsForShoppingShare([], members), []);
    assert.deepEqual(filterSuggestedFriendsForShoppingShare([], []), []);
  });

  it("keeps all friends when members list is empty and sorts alphabetically by display name", () => {
    const marek = makeFriend({
      friendOwnerId: "owner-marek",
      friendName: "Marek Z.",
      friendEmailMasked: "m***@icloud.com",
    });
    const anna = makeFriend({
      friendOwnerId: "owner-anna",
      friendName: "Anna K.",
      friendEmailMasked: "a***@gmail.com",
    });
    const emailOnly = makeFriend({
      friendOwnerId: "owner-basia",
      friendEmailMasked: "b***@gmail.com",
    });

    const result = filterSuggestedFriendsForShoppingShare([marek, emailOnly, anna], []);
    assert.deepEqual(
      result.map((f) => f.friendOwnerId),
      ["owner-anna", "owner-basia", "owner-marek"],
    );
  });

  it("excludes active members and pending members that have memberOwnerId", () => {
    const anna = makeFriend({
      friendOwnerId: "owner-anna",
      friendName: "Anna K.",
      friendEmailMasked: "a***@gmail.com",
    });
    const marek = makeFriend({
      friendOwnerId: "owner-marek",
      friendName: "Marek Z.",
      friendEmailMasked: "m***@icloud.com",
    });
    const kasia = makeFriend({
      friendOwnerId: "owner-kasia",
      friendName: "Kasia",
      friendEmailMasked: "k***@gmail.com",
    });

    const members: SharedShoppingMember[] = [
      makeMember({
        shareId: "share-active",
        memberOwnerId: "owner-anna",
        memberName: "Anna K.",
        status: "active",
      }),
      makeMember({
        shareId: "share-pending-friend",
        memberOwnerId: "owner-marek",
        memberName: "Marek Z.",
        status: "pending",
      }),
      // Non-friend pending email invite without memberOwnerId should not affect friends.
      makeMember({
        shareId: "share-pending-nonfriend",
        memberEmailMasked: "stranger***@example.com",
        status: "pending",
      }),
    ];

    const result = filterSuggestedFriendsForShoppingShare([anna, marek, kasia], members);
    assert.deepEqual(
      result.map((f) => f.friendOwnerId),
      ["owner-kasia"],
    );
  });

  it("returns empty array when every friend is already active or pending", () => {
    const anna = makeFriend({ friendOwnerId: "owner-anna", friendName: "Anna" });
    const members = [makeMember({ shareId: "s1", memberOwnerId: "owner-anna", status: "pending" })];
    assert.deepEqual(filterSuggestedFriendsForShoppingShare([anna], members), []);
  });

  it("breaks display-name ties deterministically by friendOwnerId", () => {
    const f2 = makeFriend({ friendOwnerId: "owner-2", friendName: "Alex" });
    const f1 = makeFriend({ friendOwnerId: "owner-1", friendName: "alex" });
    const result = filterSuggestedFriendsForShoppingShare([f2, f1], []);
    assert.deepEqual(
      result.map((f) => f.friendOwnerId),
      ["owner-1", "owner-2"],
    );
  });
});
