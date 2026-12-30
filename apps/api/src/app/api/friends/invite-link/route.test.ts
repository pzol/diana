import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AcceptFriendInviteLinkResponseSchema,
  CreateFriendInviteLinkResponseSchema,
  GetFriendInviteLinkResponseSchema,
} from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { OPTIONS as createOptions, POST as createPost } from "./route";
import { GET as previewGet, OPTIONS as previewOptions } from "./[token]/route";
import { OPTIONS as acceptOptions, POST as acceptPost } from "./[token]/accept/route";

describe("/api/friends/invite-link routes", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalPublicOrigin = process.env.DIANA_PUBLIC_ORIGIN;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_PUBLIC_ORIGIN;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
    if (originalPublicOrigin === undefined) {
      delete process.env.DIANA_PUBLIC_ORIGIN;
    } else {
      process.env.DIANA_PUBLIC_ORIGIN = originalPublicOrigin;
    }
  });

  it("handles OPTIONS CORS preflight on create, preview, and accept routes", () => {
    expect(
      createOptions(new Request("http://localhost:8000/api/friends/invite-link", { method: "OPTIONS" })).status,
    ).toBe(204);
    expect(
      previewOptions(new Request("http://localhost:8000/api/friends/invite-link/tok", { method: "OPTIONS" })).status,
    ).toBe(204);
    expect(
      acceptOptions(new Request("http://localhost:8000/api/friends/invite-link/tok/accept", { method: "OPTIONS" }))
        .status,
    ).toBe(204);
  });

  it("requires authentication for create and accept, but allows unauthenticated preview", async () => {
    expect(
      (
        await createPost(
          new Request("http://localhost:8000/api/friends/invite-link", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ shareMyLog: true }),
          }),
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await acceptPost(
          new Request("http://localhost:8000/api/friends/invite-link/valid_token_12345678/accept", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ shareMyLog: true }),
          }),
          { params: Promise.resolve({ token: "valid_token_12345678" }) },
        )
      ).status,
    ).toBe(401);

    // Unauthenticated preview returns 404 (not 401) for unknown/malformed tokens.
    expect(
      (
        await previewGet(new Request("http://localhost:8000/api/friends/invite-link/bad"), {
          params: Promise.resolve({ token: "bad" }),
        })
      ).status,
    ).toBe(404);
  });

  it("supports create (with forwarded host), unauthenticated preview, self-accept 400, accept 200, and reuse 410", async () => {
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

    const createRes = await createPost(
      new Request("http://127.0.0.1:8000/api/friends/invite-link", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${piotr.sessionToken}`,
          "Content-Type": "application/json",
          "x-forwarded-proto": "https",
          "x-forwarded-host": "diana.tailnet.ts.net",
        },
        body: JSON.stringify({ shareMyLog: true }),
      }),
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("Cache-Control")).toBe("no-store");
    const created = CreateFriendInviteLinkResponseSchema.parse(await createRes.json());
    expect(created.shareUrl).toBe(`https://diana.tailnet.ts.net/friends/invite/${created.token}`);
    expect(created.deepLinkUrl).toBe(`diana://friends/invite/${created.token}`);
    expect(created.creatorSharesLog).toBe(true);

    // Public unauthenticated preview succeeds with Cache-Control: no-store.
    const previewRes = await previewGet(new Request(`http://localhost:8000/api/friends/invite-link/${created.token}`), {
      params: Promise.resolve({ token: created.token }),
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("Cache-Control")).toBe("no-store");
    const preview = GetFriendInviteLinkResponseSchema.parse(await previewRes.json());
    expect(preview.status).toBe("active");
    expect(preview.inviterName).toBe("Piotr");
    expect(preview.inviterEmailMasked).toBe("p•••@example.com");
    expect(preview.creatorSharesLog).toBe(true);

    // Self-accept returns 400.
    const selfRes = await acceptPost(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ shareMyLog: true }),
      }),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(selfRes.status).toBe(400);

    // Anna accepts with shareMyLog = false.
    const acceptRes = await acceptPost(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ shareMyLog: false }),
      }),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.headers.get("Cache-Control")).toBe("no-store");
    const accepted = AcceptFriendInviteLinkResponseSchema.parse(await acceptRes.json());
    expect(accepted.status).toBe("accepted");
    expect(accepted.friend.friendOwnerId).toBe(piotr.user.ownerId);
    expect(accepted.friend.canViewMyLog).toBe(false);
    expect(accepted.friend.canViewTheirLog).toBe(true);

    // Preview now reports status: "used" with no PII.
    const usedPreviewRes = await previewGet(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}`),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(usedPreviewRes.status).toBe(200);
    const usedPreview = GetFriendInviteLinkResponseSchema.parse(await usedPreviewRes.json());
    expect(usedPreview).toEqual({ ok: true, status: "used" });

    // Marek trying to accept the already-used link gets 410 Gone.
    const reuseRes = await acceptPost(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${marek.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ shareMyLog: true }),
      }),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(reuseRes.status).toBe(410);
  });

  it("enforces per-owner rate limit on POST /api/friends/invite-link", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );

    for (let i = 0; i < 10; i++) {
      const res = await createPost(
        new Request("http://localhost:8000/api/friends/invite-link", {
          method: "POST",
          headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ shareMyLog: true }),
        }),
      );
      expect(res.status).toBe(201);
    }

    const throttled = await createPost(
      new Request("http://localhost:8000/api/friends/invite-link", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ shareMyLog: true }),
      }),
    );
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("rejects invalid JSON (400) and oversized bodies >8 KB (413) on create and accept routes", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: "owner-anna" },
    );

    const oversizedBody = JSON.stringify({ shareMyLog: true, pad: "x".repeat(9 * 1024) });

    // POST /api/friends/invite-link: invalid JSON -> 400
    const createInvalidRes = await createPost(
      new Request("http://localhost:8000/api/friends/invite-link", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(createInvalidRes.status).toBe(400);

    // POST /api/friends/invite-link: oversized body (>8 KB) -> 413
    const createOversizedRes = await createPost(
      new Request("http://localhost:8000/api/friends/invite-link", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: oversizedBody,
      }),
    );
    expect(createOversizedRes.status).toBe(413);

    // Create a valid link so accept route reaches body parsing.
    const createRes = await createPost(
      new Request("http://localhost:8000/api/friends/invite-link", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ shareMyLog: true }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = CreateFriendInviteLinkResponseSchema.parse(await createRes.json());

    // POST /api/friends/invite-link/[token]/accept: invalid JSON -> 400
    const acceptInvalidRes = await acceptPost(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: "{not-json",
      }),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(acceptInvalidRes.status).toBe(400);

    // POST /api/friends/invite-link/[token]/accept: oversized body (>8 KB) -> 413
    const acceptOversizedRes = await acceptPost(
      new Request(`http://localhost:8000/api/friends/invite-link/${created.token}/accept`, {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: oversizedBody,
      }),
      { params: Promise.resolve({ token: created.token }) },
    );
    expect(acceptOversizedRes.status).toBe(413);
  });
});
