import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  InviteShoppingMemberRequestSchema,
  InviteShoppingMemberResponseSchema,
  ListSharedShoppingListsResponseSchema,
  MutateSharedShoppingListRequestSchema,
  PublishSharedShoppingSnapshotRequestSchema,
  PublishSharedShoppingSnapshotResponseSchema,
  RespondShoppingInviteRequestSchema,
  SharedShoppingMemberSchema,
  SharedShoppingSnapshotPayloadSchema,
  applySharedShoppingMutationToSnapshot,
  maskEmailForDisplay,
  stripTombstonedAddedMealIngredients,
} from "./sharedShoppingList";
import type { SharedShoppingActor, SharedShoppingSnapshotPayload } from "./sharedShoppingList";

function makeBaseSnapshot(overrides: Partial<SharedShoppingSnapshotPayload> = {}): SharedShoppingSnapshotPayload {
  return {
    weekKey: "2026-01-05",
    rangeStart: "2026-01-05",
    rangeEnd: "2026-01-11",
    ownerName: "Piotr",
    items: [
      {
        key: "food-tomatoes:raw",
        foodId: "food-tomatoes",
        name: "Pomidory krojone",
        aisle: "produce",
        requiredGrams: 500,
        requiredLabel: "500 g",
        hasMixedUnknownUnits: false,
        isCooked: false,
        mealCount: 5,
        plannedGrams: 500,
        addedMealGrams: 0,
        addedMealCount: 0,
        mealContributions: [
          {
            sourceKind: "week-plan",
            sourceId: "meal-1",
            title: "Kurczak w sosie",
            mealCount: 5,
            grams: 500,
          },
        ],
        acquiredGrams: 0,
        status: "to-buy",
      },
    ],
    noLongerNeeded: [],
    mealGroups: [
      {
        id: "week-plan:meal-1",
        sourceKind: "week-plan",
        sourceId: "meal-1",
        title: "Kurczak w sosie",
        subtitle: "5 meals",
        items: [
          {
            key: "food-tomatoes:raw",
            foodId: "food-tomatoes",
            name: "Pomidory krojone",
            aisle: "produce",
            grams: 500,
            requiredLabel: "500 g",
            totalRequiredGrams: 500,
            acquiredGrams: 0,
            checked: false,
            status: "to-buy",
            isCooked: false,
          },
        ],
        totalItems: 1,
        boughtCount: 0,
        toBuyCount: 1,
      },
    ],
    hiddenItems: [],
    recipeBatches: [],
    addedMeals: [],
    manualItems: [],
    acquiredByKey: {},
    dismissedByKey: {},
    aisleOverrides: {},
    ...overrides,
  };
}

const ANNA: SharedShoppingActor = { ownerId: "owner-anna", name: "Anna" };
const PIOTR: SharedShoppingActor = { ownerId: "owner-piotr", name: "Piotr" };

describe("maskEmailForDisplay", () => {
  it("masks standard emails while preserving first character and domain", () => {
    assert.equal(maskEmailForDisplay("anna@example.com"), "a•••@example.com");
    assert.equal(maskEmailForDisplay("  Piotr.K@gmail.com  "), "P•••@gmail.com");
    assert.equal(maskEmailForDisplay("a@b.co"), "a•••@b.co");
    assert.equal(maskEmailForDisplay("not-an-email"), "•••");
    assert.equal(maskEmailForDisplay("@example.com"), "•••");
  });
});

describe("sharedShoppingList schemas", () => {
  it("validates request/response envelopes and snapshots", () => {
    const emailInvite = InviteShoppingMemberRequestSchema.parse({ email: "anna@example.com" });
    assert.equal(emailInvite.email, "anna@example.com");
    assert.equal(emailInvite.friendOwnerId, undefined);

    const friendInvite = InviteShoppingMemberRequestSchema.parse({ friendOwnerId: "  owner-anna  " });
    assert.equal(friendInvite.friendOwnerId, "owner-anna");
    assert.equal(friendInvite.email, undefined);

    // Extra unknown keys are ignored (non-strict for backwards/forwards compatibility)
    const emailInviteWithExtra = InviteShoppingMemberRequestSchema.parse({
      email: "anna@example.com",
      legacyField: "ignored",
    });
    assert.equal(emailInviteWithExtra.email, "anna@example.com");

    const friendInviteWithExtra = InviteShoppingMemberRequestSchema.parse({
      friendOwnerId: "owner-anna",
      futureField: true,
    });
    assert.equal(friendInviteWithExtra.friendOwnerId, "owner-anna");

    // Rejects neither, both, and blank friendOwnerId
    assert.throws(() => InviteShoppingMemberRequestSchema.parse({}));
    assert.throws(() =>
      InviteShoppingMemberRequestSchema.parse({ email: "anna@example.com", friendOwnerId: "owner-anna" }),
    );
    assert.throws(() => InviteShoppingMemberRequestSchema.parse({ friendOwnerId: "   " }));
    assert.throws(() => InviteShoppingMemberRequestSchema.parse({ friendOwnerId: "x".repeat(201) }));
    assert.equal(
      InviteShoppingMemberResponseSchema.parse({
        ok: true,
        status: "not-registered",
        emailMasked: "a•••@example.com",
      }).status,
      "not-registered",
    );
    assert.equal(RespondShoppingInviteRequestSchema.parse({ action: "accept" }).action, "accept");

    const snapshot = SharedShoppingSnapshotPayloadSchema.parse(makeBaseSnapshot());
    assert.equal(snapshot.items.length, 1);

    const publishReq = PublishSharedShoppingSnapshotRequestSchema.parse({
      weekKey: "2026-01-05",
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      snapshot,
    });
    assert.equal(publishReq.weekKey, "2026-01-05");

    const mutateReq = MutateSharedShoppingListRequestSchema.parse({
      weekKey: "2026-01-05",
      rangeStart: "2026-01-05",
      rangeEnd: "2026-01-11",
      mutation: {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
    });
    assert.equal(mutateReq.mutation.type, "set-acquired");

    const listResp = ListSharedShoppingListsResponseSchema.parse({
      ok: true,
      cursor: "v1:3:0:0",
      maxRev: 3,
      ownedMembers: [
        {
          shareId: "share-pending-1",
          ownerId: "owner-piotr",
          memberEmailMasked: "a•••@example.com",
          status: "pending",
          createdAt: "2026-01-05T09:00:00.000Z",
        },
      ],
      pendingInvites: [],
      activeMemberships: [
        {
          shareId: "share-active-1",
          ownerId: "owner-anna",
          ownerName: "Anna",
          ownerEmailMasked: "a•••@example.com",
          status: "active",
          createdAt: "2026-01-05T09:00:00.000Z",
        },
      ],
      lists: [
        {
          ownerId: "owner-piotr",
          ownerName: "Piotr",
          role: "owner",
          weekKey: "2026-01-05",
          rangeStart: "2026-01-05",
          rangeEnd: "2026-01-11",
          rev: 3,
          updatedAt: "2026-01-05T10:00:00.000Z",
          snapshot,
          recentActivity: [],
        },
      ],
    });
    assert.equal(listResp.lists.length, 1);
    assert.equal(listResp.cursor, "v1:3:0:0");
    assert.equal(listResp.activeMemberships.length, 1);
    assert.equal(listResp.ownedMembers[0]?.memberOwnerId, undefined);

    // Pending SharedShoppingMember omits memberOwnerId and memberName
    const pendingMember = SharedShoppingMemberSchema.parse({
      shareId: "share-pending-2",
      ownerId: "owner-piotr",
      memberEmailMasked: "k•••@example.com",
      status: "pending",
      createdAt: "2026-01-05T09:00:00.000Z",
    });
    assert.equal(pendingMember.memberOwnerId, undefined);

    const publishResp = PublishSharedShoppingSnapshotResponseSchema.parse({
      ok: true,
      rev: 4,
      updatedAt: "2026-01-05T10:05:00.000Z",
      snapshot,
    });
    assert.equal(publishResp.snapshot.items.length, 1);

    // Rejects non-ISO timestamps in mutations (P1 #15)
    assert.throws(() =>
      MutateSharedShoppingListRequestSchema.parse({
        weekKey: "2026-01-05",
        rangeStart: "2026-01-05",
        rangeEnd: "2026-01-11",
        mutation: {
          type: "unacquire",
          itemKey: "food-tomatoes:raw",
          updatedAt: "not-a-timestamp",
        },
      }),
    );

    // Rejects oversized itemKey (P1 #15)
    assert.throws(() =>
      MutateSharedShoppingListRequestSchema.parse({
        weekKey: "2026-01-05",
        rangeStart: "2026-01-05",
        rangeEnd: "2026-01-11",
        mutation: {
          type: "unacquire",
          itemKey: "x".repeat(201),
          updatedAt: "2026-01-05T10:00:00.000Z",
        },
      }),
    );
  });
});

describe("applySharedShoppingMutationToSnapshot", () => {
  it("handles set-acquired, unacquire, and LWW timestamp guards", () => {
    const base = makeBaseSnapshot();

    const checked = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        aisle: "produce",
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );

    assert.equal(checked.applied, true);
    assert.equal(checked.snapshot.items[0]?.status, "acquired");
    assert.equal(checked.snapshot.items[0]?.checkedByOwnerId, "owner-anna");
    assert.equal(checked.snapshot.items[0]?.checkedByName, "Anna");
    assert.equal(checked.snapshot.mealGroups[0]?.boughtCount, 1);
    assert.equal(checked.activityEvent?.kind, "checked");
    assert.equal(checked.activityEvent?.actorName, "Anna");

    // Stale unacquire timestamp must be ignored by LWW guard
    const staleUnacquire = applySharedShoppingMutationToSnapshot(
      checked.snapshot,
      {
        type: "unacquire",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T09:59:00.000Z",
      },
      PIOTR,
    );
    assert.equal(staleUnacquire.applied, false);
    assert.equal(staleUnacquire.snapshot.items[0]?.status, "acquired");

    // Newer unacquire succeeds
    const validUnacquire = applySharedShoppingMutationToSnapshot(
      checked.snapshot,
      {
        type: "unacquire",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T10:05:00.000Z",
      },
      PIOTR,
    );
    assert.equal(validUnacquire.applied, true);
    assert.equal(validUnacquire.snapshot.items[0]?.status, "to-buy");
    assert.equal(validUnacquire.snapshot.mealGroups[0]?.boughtCount, 0);
    assert.equal(validUnacquire.activityEvent?.kind, "unchecked");
  });

  it("handles add-manual-item, toggle-manual-item, update-manual-item, and remove-manual-item", () => {
    const base = makeBaseSnapshot();

    const added = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "add-manual-item",
        item: {
          id: "m-1",
          name: "Skyr naturalny",
          foodId: "food-skyr",
          grams: 450,
          quantityLabel: "450 g",
          aisle: "dairy-eggs",
          checked: false,
          createdAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );
    assert.equal(added.applied, true);
    assert.equal(added.snapshot.manualItems.length, 1);
    assert.equal(added.snapshot.manualItems[0]?.addedByName, "Anna");

    const updated = applySharedShoppingMutationToSnapshot(
      added.snapshot,
      {
        type: "update-manual-item",
        itemId: "m-1",
        grams: 600,
        quantityLabel: "600 g",
        aisle: "dairy-eggs",
        updatedAt: "2026-01-05T10:02:00.000Z",
      },
      PIOTR,
    );
    assert.equal(updated.applied, true);
    assert.equal(updated.snapshot.manualItems[0]?.grams, 600);
    assert.equal(updated.snapshot.manualItems[0]?.quantityLabel, "600 g");

    // Stale toggle rejected
    const staleToggle = applySharedShoppingMutationToSnapshot(
      updated.snapshot,
      {
        type: "toggle-manual-item",
        itemId: "m-1",
        checked: true,
        updatedAt: "2026-01-05T10:01:00.000Z",
      },
      ANNA,
    );
    assert.equal(staleToggle.applied, false);

    const toggled = applySharedShoppingMutationToSnapshot(
      updated.snapshot,
      {
        type: "toggle-manual-item",
        itemId: "m-1",
        checked: true,
        updatedAt: "2026-01-05T10:03:00.000Z",
      },
      ANNA,
    );
    assert.equal(toggled.applied, true);
    assert.equal(toggled.snapshot.manualItems[0]?.checked, true);
    assert.equal(toggled.snapshot.manualItems[0]?.checkedByName, "Anna");

    const removed = applySharedShoppingMutationToSnapshot(
      toggled.snapshot,
      {
        type: "remove-manual-item",
        itemId: "m-1",
        updatedAt: "2026-01-05T10:04:00.000Z",
      },
      PIOTR,
    );
    assert.equal(removed.applied, true);
    assert.equal(removed.snapshot.manualItems.length, 0);
  });

  it("handles add-meal reopening checked items and remove-meal moving exclusive bought items to noLongerNeeded", () => {
    const base = makeBaseSnapshot();
    const boughtTomatoes = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T09:00:00.000Z",
      },
      ANNA,
    ).snapshot;

    const addedMeal = applySharedShoppingMutationToSnapshot(
      boughtTomatoes,
      {
        type: "add-meal",
        meal: {
          id: "am-1",
          sourceKind: "recipe",
          sourceId: "recipe-pasta",
          title: "Makaron z indykiem",
          multiplierLabel: "2 batches = 8 servings",
          ingredients: [
            { foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400 },
            { foodId: "food-turkey", name: "Indyk mielony", grams: 600 },
          ],
          createdAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );

    assert.equal(addedMeal.applied, true);
    assert.equal(addedMeal.activityEvent?.kind, "added-meal");
    assert.equal(addedMeal.activityEvent?.needsMore, true);

    const tomatoes = addedMeal.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.ok(tomatoes);
    assert.equal(tomatoes.requiredGrams, 900);
    assert.equal(tomatoes.status, "need-more");
    assert.equal(tomatoes.deltaGrams, 400);
    assert.equal(addedMeal.snapshot.mealGroups.length, 2);

    // Buy the turkey, then remove the added meal -> turkey moves to noLongerNeeded, tomatoes returns to 500g acquired
    const boughtTurkey = applySharedShoppingMutationToSnapshot(
      addedMeal.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-turkey:raw",
        grams: 600,
        name: "Indyk mielony",
        updatedAt: "2026-01-05T10:05:00.000Z",
      },
      PIOTR,
    ).snapshot;

    const removedMeal = applySharedShoppingMutationToSnapshot(
      boughtTurkey,
      {
        type: "remove-meal",
        mealId: "am-1",
        updatedAt: "2026-01-05T10:10:00.000Z",
      },
      PIOTR,
    );

    assert.equal(removedMeal.applied, true);
    assert.equal(removedMeal.snapshot.addedMeals.length, 0);
    assert.equal(
      removedMeal.snapshot.items.find((i) => i.key === "food-turkey:raw"),
      undefined,
    );
    assert.equal(removedMeal.snapshot.noLongerNeeded.length, 1);
    assert.equal(removedMeal.snapshot.noLongerNeeded[0]?.key, "food-turkey:raw");

    const restoredTomatoes = removedMeal.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(restoredTomatoes?.requiredGrams, 500);
    assert.equal(restoredTomatoes?.status, "acquired");
  });

  it("handles dismiss-item, restore-item, set-aisle-override, and reset-checks", () => {
    const base = makeBaseSnapshot();

    const dismissed = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "dismiss-item",
        record: {
          key: "food-tomatoes:raw",
          name: "Pomidory krojone",
          aisle: "produce",
          dismissedRequiredGrams: 500,
          reason: "already-have",
          dismissedAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );
    assert.equal(dismissed.applied, true);
    assert.equal(dismissed.snapshot.items.length, 0);
    assert.equal(dismissed.snapshot.hiddenItems?.length, 1);
    assert.equal(dismissed.snapshot.mealGroups.length, 0);

    // Stale restore ignored
    const staleRestore = applySharedShoppingMutationToSnapshot(
      dismissed.snapshot,
      {
        type: "restore-item",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T09:50:00.000Z",
      },
      PIOTR,
    );
    assert.equal(staleRestore.applied, false);

    const restored = applySharedShoppingMutationToSnapshot(
      dismissed.snapshot,
      {
        type: "restore-item",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T10:05:00.000Z",
      },
      PIOTR,
    );
    assert.equal(restored.applied, true);
    assert.equal(restored.snapshot.items.length, 1);
    assert.equal(restored.snapshot.hiddenItems?.length, 0);

    const movedAisle = applySharedShoppingMutationToSnapshot(
      restored.snapshot,
      {
        type: "set-aisle-override",
        overrideKey: "food-tomatoes",
        aisle: "pantry-dry",
        updatedAt: "2026-01-05T10:06:00.000Z",
      },
      PIOTR,
    );
    assert.equal(movedAisle.applied, true);
    assert.equal(movedAisle.snapshot.items[0]?.aisle, "pantry-dry");
    assert.equal(movedAisle.snapshot.aisleOverrides["food-tomatoes"], "pantry-dry");

    // Acquire and add checked manual item, then reset-checks
    const checked = applySharedShoppingMutationToSnapshot(
      movedAisle.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T10:07:00.000Z",
      },
      ANNA,
    ).snapshot;

    const withManual = applySharedShoppingMutationToSnapshot(
      checked,
      {
        type: "add-manual-item",
        item: {
          id: "m-2",
          name: "Paper towels",
          aisle: "other",
          checked: true,
          createdAt: "2026-01-05T10:08:00.000Z",
        },
        updatedAt: "2026-01-05T10:08:00.000Z",
      },
      ANNA,
    ).snapshot;

    const reset = applySharedShoppingMutationToSnapshot(
      withManual,
      {
        type: "reset-checks",
        updatedAt: "2026-01-05T10:10:00.000Z",
      },
      PIOTR,
    );
    assert.equal(reset.applied, true);
    assert.equal(Object.keys(reset.snapshot.acquiredByKey).length, 0);
    assert.equal(reset.snapshot.items[0]?.status, "to-buy");
    assert.equal(reset.snapshot.manualItems[0]?.checked, false);
    assert.equal(reset.activityEvent?.kind, "reset");
    assert.equal(reset.snapshot.tombstones?.unacquiredAtByKey?.["food-tomatoes:raw"], "2026-01-05T10:10:00.000Z");
  });

  it("P0 #5 & P2 #19: ticking Meal B first checks Meal B ONLY (400 g), leaves Meal A unchecked, unticking restores 0 g, and preserves piece labels", () => {
    const base = makeBaseSnapshot({
      items: [
        {
          key: "food-tomatoes:raw",
          foodId: "food-tomatoes",
          name: "Pomidory krojone",
          aisle: "produce",
          requiredGrams: 900,
          requiredLabel: "900 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 2,
          plannedGrams: 500,
          addedMealGrams: 400,
          addedMealCount: 1,
          mealContributions: [
            {
              sourceKind: "week-plan",
              sourceId: "meal-a",
              title: "Meal A",
              mealCount: 1,
              grams: 500,
            },
            {
              sourceKind: "added-meal",
              sourceId: "meal-b",
              title: "Meal B",
              mealCount: 1,
              grams: 400,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
        {
          key: "food-eggs:raw",
          foodId: "food-eggs",
          name: "Jajka",
          aisle: "dairy-eggs",
          requiredGrams: 180,
          requiredLabel: "3 pcs (~180 g)",
          countablePieces: 3,
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 1,
          plannedGrams: 180,
          addedMealGrams: 0,
          addedMealCount: 0,
          mealContributions: [
            {
              sourceKind: "week-plan",
              sourceId: "meal-a",
              title: "Meal A",
              mealCount: 1,
              grams: 180,
              count: 3,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
      ],
      addedMeals: [
        {
          id: "meal-b",
          sourceKind: "recipe",
          sourceId: "recipe-b",
          title: "Meal B",
          multiplierLabel: "1 batch",
          ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 400 }],
          createdAt: "2026-01-05T09:00:00.000Z",
        },
      ],
      mealGroups: [],
    });

    // Tick Meal B ONLY (400 g)
    const tickedB = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 400,
        mealSourceKey: "added-meal:meal-b",
        name: "Pomidory krojone",
        aisle: "produce",
        coveredDates: ["2026-01-05", "2026-01-06"],
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );
    assert.equal(tickedB.applied, true);

    const tomatoesByAisle = tickedB.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(tomatoesByAisle?.acquiredGrams, 400);
    assert.equal(tomatoesByAisle?.status, "need-more");
    assert.equal(tomatoesByAisle?.statusNote, "Bought 400 g · Need +500 g more");

    const mealAGroup = tickedB.snapshot.mealGroups.find((g) => g.sourceId === "meal-a");
    const mealBGroup = tickedB.snapshot.mealGroups.find((g) => g.sourceId === "meal-b");
    assert.ok(mealAGroup);
    assert.ok(mealBGroup);

    const tomatoesInA = mealAGroup.items.find((i) => i.key === "food-tomatoes:raw");
    const tomatoesInB = mealBGroup.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(tomatoesInB?.checked, true);
    assert.equal(tomatoesInB?.acquiredGrams, 400);
    assert.equal(tomatoesInA?.checked, false);
    assert.equal(tomatoesInA?.acquiredGrams, 0);
    assert.equal(tomatoesInA?.partialAcquiredGrams, undefined);

    // Piece label preserved in meal group (P2 #19)
    const eggsInA = mealAGroup.items.find((i) => i.key === "food-eggs:raw");
    assert.equal(eggsInA?.requiredLabel, "3 pcs (~180 g)");

    // Untick Meal B -> restores 0 g and to-buy
    const untickedB = applySharedShoppingMutationToSnapshot(
      tickedB.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 0,
        mealSourceKey: "added-meal:meal-b",
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T10:02:00.000Z",
      },
      ANNA,
    );
    assert.equal(untickedB.applied, true);
    const tomatoesAfterUntick = untickedB.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(tomatoesAfterUntick?.acquiredGrams, 0);
    assert.equal(tomatoesAfterUntick?.status, "to-buy");
    assert.equal(untickedB.snapshot.acquiredByKey["food-tomatoes:raw"], undefined);
    const mealBAfterUntick = untickedB.snapshot.mealGroups.find((g) => g.sourceId === "meal-b");
    assert.equal(mealBAfterUntick?.items[0]?.checked, false);
  });

  it("P1 #7 & P1 #6: folds food-search manual items into ingredient buckets and supports remove-added-portion without dropping other added-meal ingredients", () => {
    const base = makeBaseSnapshot();
    const bought = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T09:00:00.000Z",
      },
      ANNA,
    ).snapshot;

    // Add food-search manual item matching already-bought tomatoes -> folds & reopens to need-more
    const folded = applySharedShoppingMutationToSnapshot(
      bought,
      {
        type: "add-manual-item",
        item: {
          id: "manual-search-1",
          name: "Pomidory krojone",
          foodId: "food-tomatoes",
          grams: 300,
          quantityLabel: "300 g",
          aisle: "produce",
          checked: false,
          createdAt: "2026-01-05T09:30:00.000Z",
        },
        updatedAt: "2026-01-05T09:30:00.000Z",
      },
      PIOTR,
    );
    assert.equal(folded.applied, true);
    assert.equal(folded.activityEvent?.needsMore, true);
    const tomatoes = folded.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(tomatoes?.requiredGrams, 800);
    assert.equal(tomatoes?.addedMealGrams, 300);
    assert.equal(tomatoes?.manualAddedGrams, 300);
    assert.equal(tomatoes?.status, "need-more");
    assert.equal(tomatoes?.deltaGrams, 300);

    // Also add an addedMeal containing both tomatoes (200 g) and turkey (600 g)
    const withMeal = applySharedShoppingMutationToSnapshot(
      folded.snapshot,
      {
        type: "add-meal",
        meal: {
          id: "am-shared",
          sourceKind: "recipe",
          sourceId: "r-1",
          title: "Makaron z indykiem",
          multiplierLabel: "1 batch",
          ingredients: [
            { foodId: "food-tomatoes", name: "Pomidory krojone", grams: 200 },
            { foodId: "food-turkey", name: "Indyk mielony", grams: 600 },
          ],
          createdAt: "2026-01-05T09:40:00.000Z",
        },
        updatedAt: "2026-01-05T09:40:00.000Z",
      },
      ANNA,
    ).snapshot;

    assert.equal(withMeal.items.find((i) => i.key === "food-tomatoes:raw")?.requiredGrams, 1000);

    // remove-added-portion for tomatoes removes ONLY tomatoes from am-shared and removes manual-search-1,
    // leaving turkey intact in am-shared!
    const trimmed = applySharedShoppingMutationToSnapshot(
      withMeal,
      {
        type: "remove-added-portion",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      PIOTR,
    );
    assert.equal(trimmed.applied, true);

    const restoredTomatoes = trimmed.snapshot.items.find((i) => i.key === "food-tomatoes:raw");
    assert.equal(restoredTomatoes?.requiredGrams, 500);
    assert.equal(restoredTomatoes?.addedMealGrams, 0);
    assert.equal(restoredTomatoes?.status, "acquired");

    const turkey = trimmed.snapshot.items.find((i) => i.key === "food-turkey:raw");
    assert.equal(turkey?.requiredGrams, 600);
    assert.equal(trimmed.snapshot.addedMeals.length, 1);
    assert.equal(trimmed.snapshot.addedMeals[0]?.ingredients.length, 1);
    assert.equal(trimmed.snapshot.addedMeals[0]?.ingredients[0]?.foodId, "food-turkey");
    assert.equal(trimmed.snapshot.manualItems.length, 0);
    assert.equal(trimmed.snapshot.tombstones?.removedManualItemIds?.["manual-search-1"], "2026-01-05T10:00:00.000Z");
  });

  it("P1 #9, #11, #13, #15 & P2 #17: enforces actor attribution, tombstones, coveredDates union, future clamping, and duplicate add-manual-item idempotency", () => {
    const base = makeBaseSnapshot();

    // Actor enforcement (P1 #13): spoofed addedByOwnerId/addedByName in payload must be overwritten by actor
    const added = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "add-manual-item",
        item: {
          id: "m-spoof",
          name: "Paper towels",
          aisle: "other",
          checked: false,
          addedByOwnerId: "spoofed-owner",
          addedByName: "Spoofed",
          createdAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );
    assert.equal(added.applied, true);
    assert.equal(added.snapshot.manualItems[0]?.addedByOwnerId, ANNA.ownerId);
    assert.equal(added.snapshot.manualItems[0]?.addedByName, ANNA.name);

    // Duplicate retry with same or older updatedAt is ignored (P2 #17)
    const dupRetry = applySharedShoppingMutationToSnapshot(
      added.snapshot,
      {
        type: "add-manual-item",
        item: {
          id: "m-spoof",
          name: "Paper towels",
          aisle: "other",
          checked: false,
          createdAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      ANNA,
    );
    assert.equal(dupRetry.applied, false);

    // coveredDates union on set-acquired (P1 #11) + future timestamp clamping (P1 #15)
    const futureCheck = applySharedShoppingMutationToSnapshot(
      added.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 250,
        name: "Pomidory krojone",
        coveredDates: ["2026-01-05"],
        updatedAt: "2099-01-01T00:00:00.000Z",
      },
      ANNA,
      { nowIso: "2026-01-05T10:05:00.000Z" },
    );
    assert.equal(futureCheck.applied, true);
    assert.equal(futureCheck.snapshot.acquiredByKey["food-tomatoes:raw"]?.updatedAt, "2026-01-05T10:05:00.000Z");

    // Subsequent edit at 10:06 succeeds because 2099 was clamped to 10:05, and coveredDates unioned
    const nextCheck = applySharedShoppingMutationToSnapshot(
      futureCheck.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        coveredDates: ["2026-01-06", "2026-01-07"],
        updatedAt: "2026-01-05T10:06:00.000Z",
      },
      PIOTR,
      { nowIso: "2026-01-05T10:06:00.000Z" },
    );
    assert.equal(nextCheck.applied, true);
    assert.deepEqual(nextCheck.snapshot.acquiredByKey["food-tomatoes:raw"]?.coveredDates, [
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
    ]);

    // Unacquire records tombstone and blocks stale set-acquired (P1 #9)
    const unacq = applySharedShoppingMutationToSnapshot(
      nextCheck.snapshot,
      {
        type: "unacquire",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T10:10:00.000Z",
      },
      PIOTR,
    );
    assert.equal(unacq.applied, true);
    assert.equal(unacq.snapshot.tombstones?.unacquiredAtByKey?.["food-tomatoes:raw"], "2026-01-05T10:10:00.000Z");

    const staleCheck = applySharedShoppingMutationToSnapshot(
      unacq.snapshot,
      {
        type: "set-acquired",
        itemKey: "food-tomatoes:raw",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-01-05T10:09:00.000Z",
      },
      ANNA,
    );
    assert.equal(staleCheck.applied, false);
  });

  it("P2 #18: preserves meal links on dismiss-item, restores By meal immediately on restore-item, and updates hiddenItems on remove-meal", () => {
    const base = makeBaseSnapshot();
    const withAdded = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "add-meal",
        meal: {
          id: "am-hidden",
          sourceKind: "recipe",
          sourceId: "r-hidden",
          title: "Zupa pomidorowa",
          multiplierLabel: "1 batch",
          ingredients: [{ foodId: "food-tomatoes", name: "Pomidory krojone", grams: 300 }],
          createdAt: "2026-01-05T09:00:00.000Z",
        },
        updatedAt: "2026-01-05T09:00:00.000Z",
      },
      ANNA,
    ).snapshot;

    const dismissed = applySharedShoppingMutationToSnapshot(
      withAdded,
      {
        type: "dismiss-item",
        record: {
          key: "food-tomatoes:raw",
          name: "Pomidory krojone",
          aisle: "produce",
          dismissedRequiredGrams: 800,
          reason: "already-have",
          dismissedByOwnerId: "spoofed",
          dismissedByName: "Spoofed",
          dismissedAt: "2026-01-05T10:00:00.000Z",
        },
        updatedAt: "2026-01-05T10:00:00.000Z",
      },
      PIOTR,
    );
    assert.equal(dismissed.applied, true);
    const hidden = dismissed.snapshot.hiddenItems?.[0];
    assert.ok(hidden);
    assert.equal(hidden.dismissedByOwnerId, PIOTR.ownerId);
    assert.equal(hidden.dismissedByName, PIOTR.name);
    assert.equal(hidden.plannedGrams, 500);
    assert.equal(hidden.addedMealGrams, 300);
    assert.equal(hidden.mealContributions?.length, 2);

    // Removing the added meal updates the hidden item (800 g -> 500 g, 1 contribution left)
    const afterRemoveMeal = applySharedShoppingMutationToSnapshot(
      dismissed.snapshot,
      {
        type: "remove-meal",
        mealId: "am-hidden",
        updatedAt: "2026-01-05T10:05:00.000Z",
      },
      ANNA,
    );
    assert.equal(afterRemoveMeal.applied, true);
    assert.equal(afterRemoveMeal.snapshot.hiddenItems?.[0]?.requiredGrams, 500);
    assert.equal(afterRemoveMeal.snapshot.hiddenItems?.[0]?.mealContributions?.length, 1);

    // Restoring immediately restores full By meal links without owner republish
    const restored = applySharedShoppingMutationToSnapshot(
      afterRemoveMeal.snapshot,
      {
        type: "restore-item",
        itemKey: "food-tomatoes:raw",
        updatedAt: "2026-01-05T10:10:00.000Z",
      },
      PIOTR,
    );
    assert.equal(restored.applied, true);
    assert.equal(restored.snapshot.items.length, 1);
    assert.equal(restored.snapshot.items[0]?.mealContributions.length, 1);
    assert.equal(restored.snapshot.mealGroups.length, 1);
    assert.equal(restored.snapshot.mealGroups[0]?.title, "Kurczak w sosie");
    assert.equal(restored.snapshot.tombstones?.restoredItemKeys?.["food-tomatoes:raw"], "2026-01-05T10:10:00.000Z");
  });

  it("records removedAddedMealIngredients tombstone on partial remove-added-portion and strips tombstoned ingredients", () => {
    const base = makeBaseSnapshot();
    const withMeal = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "add-meal",
        meal: {
          id: "am-multi",
          sourceKind: "recipe",
          sourceId: "rec-multi",
          title: "Kurczak z ryzem",
          multiplierLabel: "2x",
          ingredients: [
            { foodId: "food-chicken", name: "Piers z kurczaka", grams: 400, aisle: "meat-fish" },
            { foodId: "food-rice", name: "Ryz bialy", grams: 200, aisle: "pantry-dry" },
          ],
          createdAt: "2026-01-05T09:00:00.000Z",
        },
        updatedAt: "2026-01-05T09:00:00.000Z",
      },
      ANNA,
    ).snapshot;

    const afterPartial = applySharedShoppingMutationToSnapshot(
      withMeal,
      {
        type: "remove-added-portion",
        itemKey: "food-chicken:raw",
        updatedAt: "2026-01-05T09:10:00.000Z",
      },
      PIOTR,
    );
    assert.equal(afterPartial.applied, true);
    assert.equal(afterPartial.snapshot.addedMeals.length, 1);
    assert.equal(afterPartial.snapshot.addedMeals[0]?.ingredients.length, 1);
    assert.equal(afterPartial.snapshot.addedMeals[0]?.ingredients[0]?.foodId, "food-rice");
    assert.equal(
      afterPartial.snapshot.tombstones?.removedAddedMealIngredients?.["am-multi::food-chicken:raw"],
      "2026-01-05T09:10:00.000Z",
    );
    assert.equal(afterPartial.snapshot.tombstones?.removedMealIds?.["am-multi"], undefined);

    // Stripping tombstoned ingredients from the stale `withMeal` snapshot removes only chicken
    const stripped = stripTombstonedAddedMealIngredients(
      withMeal,
      afterPartial.snapshot.tombstones?.removedAddedMealIngredients ?? {},
    );
    assert.equal(stripped.addedMeals.length, 1);
    assert.equal(stripped.addedMeals[0]?.ingredients.length, 1);
    assert.equal(stripped.addedMeals[0]?.ingredients[0]?.foodId, "food-rice");
    assert.equal(
      stripped.items.some((i) => i.key === "food-chicken:raw"),
      false,
    );
    assert.equal(
      stripped.items.some((i) => i.key === "food-rice:raw"),
      true,
    );
  });

  it("clamps future timestamps on add-meal and add-manual-item to options.nowIso", () => {
    const base = makeBaseSnapshot();
    const nowIso = "2026-01-05T10:00:00.000Z";
    const futureIso = "2026-01-05T10:15:00.000Z";

    const mealRes = applySharedShoppingMutationToSnapshot(
      base,
      {
        type: "add-meal",
        meal: {
          id: "am-future",
          sourceKind: "recipe",
          sourceId: "rec-future",
          title: "Future Meal",
          multiplierLabel: "1x",
          ingredients: [{ foodId: "food-oats", name: "Oats", grams: 100, aisle: "pantry-dry" }],
          createdAt: futureIso,
        },
        updatedAt: futureIso,
      },
      ANNA,
      { nowIso },
    );
    assert.equal(mealRes.applied, true);
    assert.equal(mealRes.snapshot.addedMeals[0]?.createdAt, nowIso);

    const manualRes = applySharedShoppingMutationToSnapshot(
      mealRes.snapshot,
      {
        type: "add-manual-item",
        item: {
          id: "manual-future",
          name: "Paper towels",
          aisle: "other",
          checked: false,
          createdAt: futureIso,
          updatedAt: futureIso,
        },
        updatedAt: futureIso,
      },
      ANNA,
      { nowIso },
    );
    assert.equal(manualRes.applied, true);
    assert.equal(manualRes.snapshot.manualItems[0]?.createdAt, nowIso);
    assert.equal(manualRes.snapshot.manualItems[0]?.updatedAt, nowIso);
  });

  it("remove-added-portion completely deletes checked-off added items and added-meal ingredients with no noLongerNeeded or hiddenItems residue", () => {
    const emptyBase = makeBaseSnapshot({
      items: [],
      mealGroups: [],
      addedMeals: [],
      manualItems: [],
      acquiredByKey: {},
      dismissedByKey: {},
      hiddenItems: [],
      noLongerNeeded: [],
    });

    // 1. Add a food-search manual item and an added-meal, then check off both items
    const withSearchItem = applySharedShoppingMutationToSnapshot(
      emptyBase,
      {
        type: "add-manual-item",
        item: {
          id: "manual-skyr",
          name: "Skyr naturalny",
          foodId: "food-skyr",
          grams: 300,
          quantityLabel: "300 g",
          aisle: "dairy-eggs",
          checked: false,
          createdAt: "2026-01-05T09:00:00.000Z",
        },
        updatedAt: "2026-01-05T09:00:00.000Z",
      },
      ANNA,
    ).snapshot;

    const withMeal = applySharedShoppingMutationToSnapshot(
      withSearchItem,
      {
        type: "add-meal",
        meal: {
          id: "am-oats",
          sourceKind: "saved-meal",
          sourceId: "saved-oats",
          title: "Owsianka",
          multiplierLabel: "1x",
          ingredients: [
            { foodId: "food-oats", name: "Płatki owsiane", grams: 80, aisle: "pantry-dry" },
            { foodId: "food-banana", name: "Banan", grams: 120, aisle: "produce" },
          ],
          createdAt: "2026-01-05T09:05:00.000Z",
        },
        updatedAt: "2026-01-05T09:05:00.000Z",
      },
      ANNA,
    ).snapshot;

    const checkedSkyr = applySharedShoppingMutationToSnapshot(
      withMeal,
      {
        type: "set-acquired",
        itemKey: "food-skyr:raw",
        grams: 300,
        name: "Skyr naturalny",
        aisle: "dairy-eggs",
        updatedAt: "2026-01-05T09:10:00.000Z",
      },
      PIOTR,
    ).snapshot;

    const checkedBoth = applySharedShoppingMutationToSnapshot(
      checkedSkyr,
      {
        type: "set-acquired",
        itemKey: "food-oats:raw",
        grams: 80,
        name: "Płatki owsiane",
        aisle: "pantry-dry",
        updatedAt: "2026-01-05T09:11:00.000Z",
      },
      PIOTR,
    ).snapshot;

    assert.equal(checkedBoth.items.find((i) => i.key === "food-skyr:raw")?.status, "acquired");
    assert.equal(checkedBoth.items.find((i) => i.key === "food-oats:raw")?.status, "acquired");

    // 2. Delete checked-off food-search manual item via remove-added-portion
    const deletedSkyr = applySharedShoppingMutationToSnapshot(
      checkedBoth,
      {
        type: "remove-added-portion",
        itemKey: "food-skyr:raw",
        updatedAt: "2026-01-05T09:15:00.000Z",
      },
      PIOTR,
    );
    assert.equal(deletedSkyr.applied, true);
    assert.equal(
      deletedSkyr.snapshot.items.some((i) => i.key === "food-skyr:raw"),
      false,
    );
    assert.equal(deletedSkyr.snapshot.noLongerNeeded.length, 0);
    assert.equal(deletedSkyr.snapshot.hiddenItems?.length, 0);
    assert.equal(deletedSkyr.snapshot.acquiredByKey["food-skyr:raw"], undefined);
    assert.equal(deletedSkyr.snapshot.dismissedByKey["food-skyr:raw"], undefined);
    assert.equal(deletedSkyr.snapshot.manualItems.length, 0);
    assert.equal(deletedSkyr.snapshot.tombstones?.unacquiredAtByKey?.["food-skyr:raw"], "2026-01-05T09:15:00.000Z");

    // 3. Delete checked-off added-meal ingredient via remove-added-portion (banana stays intact)
    const deletedOats = applySharedShoppingMutationToSnapshot(
      deletedSkyr.snapshot,
      {
        type: "remove-added-portion",
        itemKey: "food-oats:raw",
        updatedAt: "2026-01-05T09:16:00.000Z",
      },
      PIOTR,
    );
    assert.equal(deletedOats.applied, true);
    assert.equal(
      deletedOats.snapshot.items.some((i) => i.key === "food-oats:raw"),
      false,
    );
    assert.equal(deletedOats.snapshot.noLongerNeeded.length, 0);
    assert.equal(deletedOats.snapshot.hiddenItems?.length, 0);
    assert.equal(deletedOats.snapshot.acquiredByKey["food-oats:raw"], undefined);
    assert.equal(deletedOats.snapshot.addedMeals.length, 1);
    assert.equal(deletedOats.snapshot.addedMeals[0]?.ingredients.length, 1);
    assert.equal(deletedOats.snapshot.addedMeals[0]?.ingredients[0]?.foodId, "food-banana");
    assert.equal(deletedOats.snapshot.tombstones?.unacquiredAtByKey?.["food-oats:raw"], "2026-01-05T09:16:00.000Z");
  });
});
