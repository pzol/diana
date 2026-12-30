import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SharedShoppingSnapshotPayload } from "@diana/contracts";
import {
  inviteShoppingMember,
  listSharedShoppingLists,
  mutateSharedShoppingList,
  publishSharedShoppingSnapshot,
  respondShoppingInvite,
  revokeShoppingMember,
  SharedShoppingApiError,
} from "./sharedShoppingClient";

function makeEmptySnapshot(): SharedShoppingSnapshotPayload {
  return {
    weekKey: "2026-05-04",
    rangeStart: "2026-05-04",
    rangeEnd: "2026-05-10",
    ownerName: "Piotr",
    items: [],
    noLongerNeeded: [],
    mealGroups: [],
    hiddenItems: [],
    recipeBatches: [],
    addedMeals: [],
    manualItems: [],
    acquiredByKey: {},
    dismissedByKey: {},
    aisleOverrides: {},
  };
}

describe("sharedShoppingClient", () => {
  it("lists shared shopping lists with cursor and weekKey query params and parses response", async () => {
    let capturedUrl = "";
    let capturedAuth: string | null = null;
    const res = await listSharedShoppingLists({
      apiUrl: "https://sync.example.test///",
      bearerToken: "tok-123",
      cursor: "cur-abc-4",
      weekKey: "2026-05-04",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedAuth = new Headers(init?.headers).get("authorization");
        return Response.json({
          ok: true,
          unchanged: true,
          cursor: "cur-abc-4",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [],
          lists: [],
        });
      },
    });

    assert.equal(
      capturedUrl,
      "https://sync.example.test/api/shopping-lists/shared?cursor=cur-abc-4&weekKey=2026-05-04",
    );
    assert.equal(capturedAuth, "Bearer tok-123");
    assert.equal(res.unchanged, true);
    assert.equal(res.cursor, "cur-abc-4");
  });

  it("invites, responds to invites, and revokes members with proper HTTP methods and paths", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url: String(url), body });

      if (method === "POST" && String(url).endsWith("/members")) {
        return Response.json({
          ok: true,
          status: "invited",
          member: {
            shareId: "share-1",
            ownerId: "owner-1",
            memberOwnerId: "owner-2",
            memberEmailMasked: "a•••@example.com",
            memberName: "Anna",
            status: "pending",
            createdAt: "2026-05-04T10:00:00.000Z",
          },
        });
      }
      if (method === "PATCH") {
        return Response.json({ ok: true, status: "accepted", shareId: "share-1" });
      }
      if (method === "DELETE") {
        return Response.json({ ok: true });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    };

    const invited = await inviteShoppingMember({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      email: "  anna@example.com ",
      fetchImpl,
    });
    assert.equal(invited.status, "invited");
    assert.equal(invited.member?.shareId, "share-1");

    const responded = await respondShoppingInvite({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      shareId: "share-1",
      action: "accept",
      fetchImpl,
    });
    assert.equal(responded.status, "accepted");

    const revoked = await revokeShoppingMember({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      shareId: "share-1",
      fetchImpl,
    });
    assert.equal(revoked.ok, true);

    assert.deepEqual(calls, [
      {
        method: "POST",
        url: "https://sync.example.test/api/shopping-lists/shared/members",
        body: { email: "anna@example.com" },
      },
      {
        method: "PATCH",
        url: "https://sync.example.test/api/shopping-lists/shared/members/share-1",
        body: { action: "accept" },
      },
      {
        method: "DELETE",
        url: "https://sync.example.test/api/shopping-lists/shared/members/share-1",
        body: undefined,
      },
    ]);
  });

  it("invites a friend by trimmed friendOwnerId", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedBody: unknown;

    const invited = await inviteShoppingMember({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      friendOwnerId: "  owner-friend-2  ",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedMethod = init?.method ?? "GET";
        capturedBody = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        return Response.json({
          ok: true,
          status: "invited",
          member: {
            shareId: "share-friend-1",
            ownerId: "owner-1",
            memberOwnerId: "owner-friend-2",
            memberEmailMasked: "m•••@example.com",
            memberName: "Marek",
            status: "pending",
            createdAt: "2026-05-04T10:00:00.000Z",
          },
        });
      },
    });

    assert.equal(capturedMethod, "POST");
    assert.equal(capturedUrl, "https://sync.example.test/api/shopping-lists/shared/members");
    assert.deepEqual(capturedBody, { friendOwnerId: "owner-friend-2" });
    assert.equal(invited.status, "invited");
    assert.equal(invited.member?.memberOwnerId, "owner-friend-2");
    assert.equal(invited.member?.memberName, "Marek");
  });

  it("publishes snapshots and submits mutations", async () => {
    const snap = makeEmptySnapshot();
    const pub = await publishSharedShoppingSnapshot({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      ownerId: "owner-1",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      snapshot: snap,
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "https://sync.example.test/api/shopping-lists/shared/owner-1/snapshot");
        assert.equal(init?.method, "PUT");
        return Response.json({ ok: true, rev: 7, updatedAt: "2026-05-04T11:00:00.000Z", snapshot: snap });
      },
    });
    assert.equal(pub.rev, 7);
    assert.equal(pub.snapshot.weekKey, "2026-05-04");

    const mut = await mutateSharedShoppingList({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      ownerId: "owner-1",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      mutation: {
        type: "reset-checks",
        updatedAt: "2026-05-04T11:05:00.000Z",
      },
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "https://sync.example.test/api/shopping-lists/shared/owner-1/mutate");
        assert.equal(init?.method, "POST");
        return Response.json({
          ok: true,
          rev: 8,
          updatedAt: "2026-05-04T11:05:00.000Z",
          snapshot: snap,
        });
      },
    });
    assert.equal(mut.rev, 8);
  });

  it("throws typed SharedShoppingApiError with HTTP status for 401/403/429/503 and propagates network errors", async () => {
    for (const status of [401, 403, 429, 503]) {
      await assert.rejects(
        () =>
          listSharedShoppingLists({
            apiUrl: "https://sync.example.test",
            bearerToken: "tok",
            fetchImpl: async () => Response.json({ error: `err-${status}` }, { status }),
          }),
        (err: unknown) => {
          assert.ok(err instanceof SharedShoppingApiError);
          assert.equal(err.status, status);
          assert.equal(err.detail, `err-${status}`);
          return true;
        },
      );
    }

    await assert.rejects(
      () =>
        listSharedShoppingLists({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          fetchImpl: async () => {
            throw new TypeError("Network request failed");
          },
        }),
      (err: unknown) => {
        assert.equal(err instanceof SharedShoppingApiError, false);
        assert.ok(err instanceof TypeError);
        return true;
      },
    );
  });
});
