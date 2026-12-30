import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InviteFriendResponseSchema,
  ListFriendsResponseSchema,
  RemoveFriendResponseSchema,
  RespondFriendInviteResponseSchema,
  UpdateFriendSharingResponseSchema,
} from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { setPushDispatcherForTests, type PushNotificationMessage } from "@/lib/pushDelivery";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as friendsGet, OPTIONS as friendsOptions } from "./route";
import { OPTIONS as inviteOptions, POST as invitePost } from "./invite/route";
import { DELETE as friendshipDelete, OPTIONS as friendshipOptions } from "./[friendshipId]/route";
import { OPTIONS as respondOptions, POST as respondPost } from "./[friendshipId]/respond/route";
import { OPTIONS as sharingOptions, PATCH as sharingPatch } from "./[friendshipId]/sharing/route";

describe("/api/friends routes", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    setPushDispatcherForTests(null);
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("handles OPTIONS CORS preflight including PATCH and DELETE", () => {
    expect(friendsOptions(new Request("http://localhost:8000/api/friends", { method: "OPTIONS" })).status).toBe(204);
    expect(inviteOptions(new Request("http://localhost:8000/api/friends/invite", { method: "OPTIONS" })).status).toBe(
      204,
    );
    const delPre = friendshipOptions(new Request("http://localhost:8000/api/friends/f1", { method: "OPTIONS" }));
    expect(delPre.status).toBe(204);
    expect(delPre.headers.get("Access-Control-Allow-Methods")).toContain("DELETE");

    expect(
      respondOptions(new Request("http://localhost:8000/api/friends/f1/respond", { method: "OPTIONS" })).status,
    ).toBe(204);

    const patchPre = sharingOptions(new Request("http://localhost:8000/api/friends/f1/sharing", { method: "OPTIONS" }));
    expect(patchPre.status).toBe(204);
    expect(patchPre.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
  });

  it("returns 401 when unauthenticated", async () => {
    expect((await friendsGet(new Request("http://localhost:8000/api/friends"))).status).toBe(401);
    expect(
      (
        await invitePost(
          new Request("http://localhost:8000/api/friends/invite", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "anna@example.com" }),
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await respondPost(
          new Request("http://localhost:8000/api/friends/f1/respond", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "accept" }),
          }),
          { params: Promise.resolve({ friendshipId: "f1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await sharingPatch(
          new Request("http://localhost:8000/api/friends/f1/sharing", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ canViewMyLog: false }),
          }),
          { params: Promise.resolve({ friendshipId: "f1" }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await friendshipDelete(new Request("http://localhost:8000/api/friends/f1", { method: "DELETE" }), {
          params: Promise.resolve({ friendshipId: "f1" }),
        })
      ).status,
    ).toBe(401);
  });

  it("supports full lifecycle: invite, list, accept, toggle sharing, decline cooldown, and remove", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna K." },
      { currentOwnerId: "owner-anna" },
    );
    const marek = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek Z." },
      { currentOwnerId: "owner-marek" },
    );

    // Self-invite returns 400.
    const selfRes = await invitePost(
      new Request("http://localhost:8000/api/friends/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "piotr@example.com" }),
      }),
    );
    expect(selfRes.status).toBe(400);

    // Invite Anna.
    const invRes = await invitePost(
      new Request("http://localhost:8000/api/friends/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "anna@example.com", shareMyLog: true }),
      }),
    );
    expect(invRes.status).toBe(200);
    expect(invRes.headers.get("Cache-Control")).toBe("no-store");
    const invBody = InviteFriendResponseSchema.parse(await invRes.json());
    expect(invBody.status).toBe("invited");
    expect(invBody.invite?.otherName).toBeUndefined();
    const friendshipId = invBody.invite!.friendshipId;

    // Anna lists incoming invites.
    const annaListRes = await friendsGet(
      new Request("http://localhost:8000/api/friends", {
        headers: { Authorization: `Bearer ${anna.sessionToken}` },
      }),
    );
    expect(annaListRes.status).toBe(200);
    const annaList = ListFriendsResponseSchema.parse(await annaListRes.json());
    expect(annaList.incomingInvites).toHaveLength(1);
    expect(annaList.incomingInvites[0]?.otherName).toBe("Piotr");

    // Anna accepts & shares her log.
    const acceptRes = await respondPost(
      new Request(`http://localhost:8000/api/friends/${friendshipId}/respond`, {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept", shareMyLog: true }),
      }),
      { params: Promise.resolve({ friendshipId }) },
    );
    expect(acceptRes.status).toBe(200);
    const acceptBody = RespondFriendInviteResponseSchema.parse(await acceptRes.json());
    expect(acceptBody.status).toBe("accepted");
    expect(acceptBody.friend?.canViewMyLog).toBe(true);
    expect(acceptBody.friend?.canViewTheirLog).toBe(true);

    // Piotr toggles his log sharing OFF.
    const toggleRes = await sharingPatch(
      new Request(`http://localhost:8000/api/friends/${friendshipId}/sharing`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ canViewMyLog: false }),
      }),
      { params: Promise.resolve({ friendshipId }) },
    );
    expect(toggleRes.status).toBe(200);
    const toggleBody = UpdateFriendSharingResponseSchema.parse(await toggleRes.json());
    expect(toggleBody.friend.canViewMyLog).toBe(false);
    expect(toggleBody.friend.canViewTheirLog).toBe(true);

    // Marek (unrelated) cannot remove Piotr & Anna's friendship -> 403.
    const forbiddenDel = await friendshipDelete(
      new Request(`http://localhost:8000/api/friends/${friendshipId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${marek.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId }) },
    );
    expect(forbiddenDel.status).toBe(403);

    // Piotr removes friendship -> 200.
    const delRes = await friendshipDelete(
      new Request(`http://localhost:8000/api/friends/${friendshipId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId }) },
    );
    expect(delRes.status).toBe(200);
    expect(RemoveFriendResponseSchema.parse(await delRes.json())).toEqual({ ok: true });

    // Decline cooldown returns 429 with Retry-After header.
    const marekInvRes = await invitePost(
      new Request("http://localhost:8000/api/friends/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "marek@example.com" }),
      }),
    );
    const marekInv = InviteFriendResponseSchema.parse(await marekInvRes.json());
    const declineRes = await respondPost(
      new Request(`http://localhost:8000/api/friends/${marekInv.invite!.friendshipId}/respond`, {
        method: "POST",
        headers: { Authorization: `Bearer ${marek.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "decline" }),
      }),
      { params: Promise.resolve({ friendshipId: marekInv.invite!.friendshipId }) },
    );
    expect(declineRes.status).toBe(200);

    const cooldownRes = await invitePost(
      new Request("http://localhost:8000/api/friends/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "marek@example.com" }),
      }),
    );
    expect(cooldownRes.status).toBe(429);
    expect(Number(cooldownRes.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("dispatches a best-effort friend_invite push notification and never fails if dispatch throws", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna K." },
      { currentOwnerId: "owner-anna" },
    );

    const dispatched: Array<{ ownerId: string; message: PushNotificationMessage }> = [];
    const dispatcher = vi.fn((_client, ownerId: string, message: PushNotificationMessage) => {
      dispatched.push({ ownerId, message });
      throw new Error("simulated push provider failure");
    });
    setPushDispatcherForTests(dispatcher);

    const invRes = await invitePost(
      new Request("http://localhost:8000/api/friends/invite", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: "anna@example.com", shareMyLog: true }),
      }),
    );
    expect(invRes.status).toBe(200);
    const invBody = InviteFriendResponseSchema.parse(await invRes.json());
    expect(invBody.status).toBe("invited");
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    expect(dispatched[0]).toEqual({
      ownerId: "owner-anna",
      message: {
        title: "Friend invite",
        body: "Piotr wants to be friends on Diana",
        data: {
          kind: "friend_invite",
          friendshipId: invBody.invite!.friendshipId,
        },
      },
    });
  });
});
