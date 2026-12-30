import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendMember, SharedShoppingMember } from "@diana/contracts";
import { filterSuggestedFriendsForShoppingShare, formatShoppingShareStatusSummary } from "./ShoppingShareSheetHelpers";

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

describe("formatShoppingShareStatusSummary", () => {
  it("returns null when there are no active or pending members", () => {
    assert.equal(formatShoppingShareStatusSummary([]), null);
  });

  it("shows member name for a single active share and falls back to masked email", () => {
    assert.deepEqual(
      formatShoppingShareStatusSummary([makeMember({ shareId: "s1", memberName: "Anna", status: "active" })]),
      {
        label: "Shared with Anna",
        tone: "primary",
        activeCount: 1,
        pendingCount: 0,
      },
    );

    assert.deepEqual(
      formatShoppingShareStatusSummary([
        makeMember({ shareId: "s2", memberName: "   ", memberEmailMasked: "a***@example.com", status: "active" }),
      ]),
      {
        label: "Shared with a***@example.com",
        tone: "primary",
        activeCount: 1,
        pendingCount: 0,
      },
    );
  });

  it("shows count for multiple active shares and appends pending count when mixed", () => {
    assert.deepEqual(
      formatShoppingShareStatusSummary([
        makeMember({ shareId: "s1", memberName: "Anna", status: "active" }),
        makeMember({ shareId: "s2", memberName: "Bob", status: "active" }),
      ]),
      {
        label: "Shared with 2 people",
        tone: "primary",
        activeCount: 2,
        pendingCount: 0,
      },
    );

    assert.deepEqual(
      formatShoppingShareStatusSummary([
        makeMember({ shareId: "s1", memberName: "Anna", status: "active" }),
        makeMember({ shareId: "s2", memberName: "Bob", status: "pending" }),
      ]),
      {
        label: "Shared with Anna (+1 pending)",
        tone: "primary",
        activeCount: 1,
        pendingCount: 1,
      },
    );

    assert.deepEqual(
      formatShoppingShareStatusSummary([
        makeMember({ shareId: "s1", memberName: "Anna", status: "active" }),
        makeMember({ shareId: "s2", memberName: "Bob", status: "active" }),
        makeMember({ shareId: "s3", memberName: "Cara", status: "pending" }),
      ]),
      {
        label: "Shared with 2 (+1 pending)",
        tone: "primary",
        activeCount: 2,
        pendingCount: 1,
      },
    );
  });

  it("shows warning summary when only pending invites exist", () => {
    assert.deepEqual(
      formatShoppingShareStatusSummary([makeMember({ shareId: "s1", memberName: "Anna", status: "pending" })]),
      {
        label: "Shared · pending Anna",
        tone: "warning",
        activeCount: 0,
        pendingCount: 1,
      },
    );

    assert.deepEqual(
      formatShoppingShareStatusSummary([
        makeMember({ shareId: "s1", memberName: "Anna", status: "pending" }),
        makeMember({ shareId: "s2", memberEmailMasked: "b***@example.com", status: "pending" }),
      ]),
      {
        label: "Shared · 2 pending",
        tone: "warning",
        activeCount: 0,
        pendingCount: 2,
      },
    );
  });
});
