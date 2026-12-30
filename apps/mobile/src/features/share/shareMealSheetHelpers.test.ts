import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendMember } from "@diana/contracts";
import type { FrequentMealBundle, FrequentMealItemSnapshot } from "../../store/foodLogEngine";
import { formatShareMealSummary, shouldOpenShareMealSheet, sortFriendsForMealShare } from "./shareMealSheetHelpers";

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

function makeItem(name: string, kcal: number): FrequentMealItemSnapshot {
  return {
    foodId: `food-${name}`,
    name,
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal,
    protein: 10,
    fat: 5,
    carbs: 20,
  };
}

function makeBundle(overrides?: Partial<FrequentMealBundle>): FrequentMealBundle {
  const items = overrides?.items ?? [makeItem("Płatki owsiane", 300), makeItem("Borówki", 180)];
  return {
    id: "bundle-1",
    signature: "sig-1",
    title: "Owsianka z borówkami",
    typicalHour: 8,
    timesLogged: 3,
    lastLoggedDate: "2026-05-01",
    saved: true,
    items,
    totals: { kcal: 480, protein: 20, fat: 10, carbs: 60 },
    ...overrides,
  };
}

describe("shouldOpenShareMealSheet", () => {
  it("returns true only when signed in and at least one friend exists", () => {
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: true, friendsCount: 1 }), true);
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: true, friendsCount: 5 }), true);
  });

  it("returns false when signed out or friendsCount is zero", () => {
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: false, friendsCount: 0 }), false);
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: false, friendsCount: 3 }), false);
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: true, friendsCount: 0 }), false);
    assert.equal(shouldOpenShareMealSheet({ isSignedIn: true, friendsCount: -1 }), false);
  });
});

describe("formatShareMealSummary", () => {
  it("formats plural item count with Polish title and kcal", () => {
    const bundle = makeBundle();
    assert.equal(formatShareMealSummary(bundle), "Owsianka z borówkami · 2 items · 480 kcal");
  });

  it("formats singular item count", () => {
    const bundle = makeBundle({
      title: "Espresso",
      items: [makeItem("Espresso", 5)],
      totals: { kcal: 5, protein: 0, fat: 0, carbs: 1 },
    });
    assert.equal(formatShareMealSummary(bundle), "Espresso · 1 item · 5 kcal");
  });

  it("rounds fractional kcal and trims blank title fallback", () => {
    const bundle = makeBundle({
      title: "   ",
      items: [makeItem("A", 100), makeItem("B", 100), makeItem("C", 100.4)],
      totals: { kcal: 300.4, protein: 15, fat: 8, carbs: 30 },
    });
    assert.equal(formatShareMealSummary(bundle), "Meal · 3 items · 300 kcal");
  });
});

describe("sortFriendsForMealShare", () => {
  it("returns empty array for empty input", () => {
    assert.deepEqual(sortFriendsForMealShare([]), []);
  });

  it("sorts alphabetically by display name with masked email fallback without mutating input", () => {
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
    const whitespaceName = makeFriend({
      friendOwnerId: "owner-celina",
      friendName: "   ",
      friendEmailMasked: "c***@gmail.com",
    });

    const input = [marek, whitespaceName, emailOnly, anna];
    const result = sortFriendsForMealShare(input);

    assert.deepEqual(
      result.map((f) => f.friendOwnerId),
      ["owner-anna", "owner-basia", "owner-celina", "owner-marek"],
    );
    // Input array order is preserved.
    assert.deepEqual(
      input.map((f) => f.friendOwnerId),
      ["owner-marek", "owner-celina", "owner-basia", "owner-anna"],
    );
  });

  it("breaks display-name ties deterministically by friendOwnerId", () => {
    const f2 = makeFriend({ friendOwnerId: "owner-2", friendName: "Alex" });
    const f1 = makeFriend({ friendOwnerId: "owner-1", friendName: "alex" });
    const result = sortFriendsForMealShare([f2, f1]);
    assert.deepEqual(
      result.map((f) => f.friendOwnerId),
      ["owner-1", "owner-2"],
    );
  });
});
