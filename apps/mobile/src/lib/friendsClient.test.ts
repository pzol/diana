import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendFoodLogEntry, FriendInvite, FriendMember } from "@diana/contracts";
import {
  FriendsApiError,
  acceptFriendInviteLink,
  createFriendInviteLink,
  getFriendFoodLog,
  getFriendInviteLink,
  inviteFriend,
  listFriends,
  removeFriend,
  respondToFriendInvite,
  updateFriendSharing,
} from "./friendsClient";

function makeFriendMember(overrides: Partial<FriendMember> = {}): FriendMember {
  return {
    friendshipId: "fr-1",
    friendOwnerId: "owner-anna",
    friendEmailMasked: "a•••@example.com",
    friendName: "Anna K.",
    canViewMyLog: true,
    canViewTheirLog: true,
    createdAt: "2026-12-30T08:00:00.000Z",
    acceptedAt: "2026-12-30T08:05:00.000Z",
    ...overrides,
  };
}

function makeFriendInvite(overrides: Partial<FriendInvite> = {}): FriendInvite {
  return {
    friendshipId: "inv-1",
    direction: "outgoing",
    otherEmailMasked: "m•••@example.com",
    requesterSharesLog: true,
    createdAt: "2026-12-30T09:00:00.000Z",
    ...overrides,
  };
}

function makeFoodLogEntry(overrides: Partial<FriendFoodLogEntry> = {}): FriendFoodLogEntry {
  return {
    id: "entry-1",
    date: "2026-12-30",
    hour: 8,
    status: "eaten",
    foodId: "food-oats",
    name: "Owsianka z borówkami",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 320,
    totalGrams: 320,
    kcal: 340,
    protein: 14,
    fat: 8,
    carbs: 52,
    fiber: 6,
    loggedAt: "2026-12-30T08:15:00.000Z",
    ...overrides,
  };
}

describe("friendsClient", () => {
  it("lists friends and invites via GET /api/friends", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;

    const friend = makeFriendMember();
    const incoming = makeFriendInvite({ friendshipId: "inv-in", direction: "incoming", otherName: "Marek Z." });
    const outgoing = makeFriendInvite({ friendshipId: "inv-out", direction: "outgoing" });

    const res = await listFriends({
      apiUrl: "https://sync.example.test///",
      bearerToken: "tok-123",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedMethod = init?.method ?? "";
        capturedAuth = new Headers(init?.headers).get("authorization");
        return Response.json({
          ok: true,
          friends: [friend],
          incomingInvites: [incoming],
          outgoingInvites: [outgoing],
        });
      },
    });

    assert.equal(capturedUrl, "https://sync.example.test/api/friends");
    assert.equal(capturedMethod, "GET");
    assert.equal(capturedAuth, "Bearer tok-123");
    assert.equal(res.friends.length, 1);
    assert.equal(res.friends[0]?.friendName, "Anna K.");
    assert.equal(res.incomingInvites.length, 1);
    assert.equal(res.outgoingInvites.length, 1);
  });

  it("calls invite, respond, updateSharing, remove, and getFriendFoodLog with exact methods, paths, and bodies", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const friend = makeFriendMember({ friendshipId: "fr/1", canViewMyLog: false });
    const invite = makeFriendInvite({ friendshipId: "inv-2" });
    const entry = makeFoodLogEntry();

    const fetchImpl: typeof fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url: String(url), body });

      if (method === "POST" && String(url).endsWith("/api/friends/invite")) {
        return Response.json({ ok: true, status: "invited", invite, emailMasked: "m•••@example.com" });
      }
      if (method === "POST" && String(url).endsWith("/respond")) {
        return Response.json({ ok: true, status: "accepted", friend });
      }
      if (method === "PATCH" && String(url).endsWith("/sharing")) {
        return Response.json({ ok: true, friend });
      }
      if (method === "DELETE") {
        return Response.json({ ok: true });
      }
      if (method === "GET" && String(url).includes("/food-log?")) {
        return Response.json({
          ok: true,
          friendOwnerId: "owner/anna",
          friendName: "Anna K.",
          friendEmailMasked: "a•••@example.com",
          date: "2026-12-30",
          entries: [entry],
          fetchedAt: "2026-12-30T12:00:00.000Z",
        });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    };

    const invited = await inviteFriend({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      email: "  marek@example.com ",
      shareMyLog: false,
      fetchImpl,
    });
    assert.equal(invited.status, "invited");
    assert.equal(invited.invite?.friendshipId, "inv-2");

    const responded = await respondToFriendInvite({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      friendshipId: "fr/1",
      action: "accept",
      shareMyLog: true,
      fetchImpl,
    });
    assert.equal(responded.status, "accepted");
    assert.equal(responded.friend?.friendshipId, "fr/1");

    const updated = await updateFriendSharing({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      friendshipId: "fr/1",
      canViewMyLog: false,
      fetchImpl,
    });
    assert.equal(updated.friend.canViewMyLog, false);

    const removed = await removeFriend({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      friendshipId: "fr/1",
      fetchImpl,
    });
    assert.equal(removed.ok, true);

    const foodLog = await getFriendFoodLog({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok",
      friendOwnerId: "owner/anna",
      date: "2026-12-30",
      fetchImpl,
    });
    assert.equal(foodLog.entries.length, 1);
    assert.equal(foodLog.entries[0]?.name, "Owsianka z borówkami");

    assert.deepEqual(calls, [
      {
        method: "POST",
        url: "https://sync.example.test/api/friends/invite",
        body: { email: "marek@example.com", shareMyLog: false },
      },
      {
        method: "POST",
        url: "https://sync.example.test/api/friends/fr%2F1/respond",
        body: { action: "accept", shareMyLog: true },
      },
      {
        method: "PATCH",
        url: "https://sync.example.test/api/friends/fr%2F1/sharing",
        body: { canViewMyLog: false },
      },
      {
        method: "DELETE",
        url: "https://sync.example.test/api/friends/fr%2F1",
        body: undefined,
      },
      {
        method: "GET",
        url: "https://sync.example.test/api/friends/owner%2Fanna/food-log?date=2026-12-30",
        body: undefined,
      },
    ]);
  });

  it("maps 401, 403, and 429 (with Retry-After header) to FriendsApiError", async () => {
    await assert.rejects(
      () =>
        listFriends({
          apiUrl: "https://sync.example.test",
          bearerToken: "   ",
          fetchImpl: async () => Response.json({ ok: true }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.equal(err.status, 401);
        return true;
      },
    );

    await assert.rejects(
      () =>
        getFriendFoodLog({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          friendOwnerId: "owner-anna",
          date: "2026-12-30",
          fetchImpl: async () => Response.json({ error: "Access removed" }, { status: 403 }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.equal(err.status, 403);
        assert.equal(err.detail, "Access removed");
        assert.equal(err.retryAfterSec, undefined);
        return true;
      },
    );

    await assert.rejects(
      () =>
        inviteFriend({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          email: "anna@example.com",
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: "Too many invites" }), {
              status: 429,
              headers: {
                "Content-Type": "application/json",
                "Retry-After": "45",
              },
            }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.equal(err.status, 429);
        assert.equal(err.detail, "Too many invites");
        assert.equal(err.retryAfterSec, 45);
        return true;
      },
    );
  });

  it("throws FriendsApiError on invalid JSON or unexpected schema, and propagates network errors", async () => {
    await assert.rejects(
      () =>
        listFriends({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          fetchImpl: async () => new Response("<html>not json</html>", { status: 200 }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.match(err.message, /Invalid JSON response/);
        return true;
      },
    );

    await assert.rejects(
      () =>
        listFriends({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          fetchImpl: async () => Response.json({ ok: true, friends: "bad" }, { status: 200 }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.match(err.message, /Unexpected response format/);
        return true;
      },
    );

    await assert.rejects(
      () =>
        listFriends({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok",
          fetchImpl: async () => {
            throw new TypeError("Network request failed");
          },
        }),
      (err: unknown) => {
        assert.equal(err instanceof FriendsApiError, false);
        assert.ok(err instanceof TypeError);
        return true;
      },
    );
  });

  it("creates, previews (without bearer token), and accepts friend invite links", async () => {
    const token = "AbCdEfGhIjKlMnOpQrStUvWx";
    const friend = makeFriendMember({ friendshipId: "fr-link-1", friendName: "Piotr" });
    const calls: { method: string; url: string; auth: string | null; body?: unknown }[] = [];

    const fetchImpl: typeof fetch = async (url, init) => {
      const method = init?.method ?? "GET";
      const auth = new Headers(init?.headers).get("authorization");
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url: String(url), auth, body });

      if (method === "POST" && String(url).endsWith("/api/friends/invite-link")) {
        return Response.json({
          ok: true,
          token,
          deepLinkUrl: `diana://friends/invite/${token}`,
          shareUrl: `https://sync.example.test/friends/invite/${token}`,
          expiresAt: "2027-01-06T12:00:00.000Z",
          creatorSharesLog: false,
        });
      }
      if (method === "GET" && String(url).endsWith(`/api/friends/invite-link/${token}`)) {
        return Response.json({
          ok: true,
          status: "active",
          inviterName: "Piotr",
          inviterEmailMasked: "p•••@example.com",
          creatorSharesLog: true,
          expiresAt: "2027-01-06T12:00:00.000Z",
        });
      }
      if (method === "POST" && String(url).endsWith(`/api/friends/invite-link/${token}/accept`)) {
        return Response.json({
          ok: true,
          status: "accepted",
          friend,
        });
      }
      return Response.json({ error: "Not found" }, { status: 404 });
    };

    const created = await createFriendInviteLink({
      apiUrl: "https://sync.example.test///",
      bearerToken: "tok-creator",
      shareMyLog: false,
      fetchImpl,
    });
    assert.equal(created.token, token);
    assert.equal(created.creatorSharesLog, false);

    const preview = await getFriendInviteLink({
      apiUrl: "https://sync.example.test///",
      token,
      fetchImpl,
    });
    assert.equal(preview.status, "active");
    assert.equal(preview.inviterName, "Piotr");
    assert.equal(preview.creatorSharesLog, true);

    const accepted = await acceptFriendInviteLink({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok-recipient",
      token,
      shareMyLog: true,
      fetchImpl,
    });
    assert.equal(accepted.status, "accepted");
    assert.equal(accepted.friend.friendshipId, "fr-link-1");

    assert.deepEqual(calls, [
      {
        method: "POST",
        url: "https://sync.example.test/api/friends/invite-link",
        auth: "Bearer tok-creator",
        body: { shareMyLog: false },
      },
      {
        method: "GET",
        url: `https://sync.example.test/api/friends/invite-link/${token}`,
        auth: null,
        body: undefined,
      },
      {
        method: "POST",
        url: `https://sync.example.test/api/friends/invite-link/${token}/accept`,
        auth: "Bearer tok-recipient",
        body: { shareMyLog: true },
      },
    ]);
  });

  it("sanitizes HTML error pages in getFriendInviteLink", async () => {
    await assert.rejects(
      () =>
        getFriendInviteLink({
          apiUrl: "https://sync.example.test",
          token: "AbCdEfGhIjKlMnOpQrStUvWx",
          fetchImpl: async () =>
            new Response("<!DOCTYPE html><html><body>404</body></html>", {
              status: 404,
              headers: { "Content-Type": "text/html" },
            }),
        }),
      (err: unknown) => {
        assert.ok(err instanceof FriendsApiError);
        assert.equal(err.status, 404);
        assert.equal(err.detail, "Server endpoint not found (HTTP 404). Make sure the server is up to date.");
        return true;
      },
    );
  });
});
