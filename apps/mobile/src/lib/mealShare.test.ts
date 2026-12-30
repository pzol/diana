import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FrequentMealBundle } from "../store/foodLogEngine";
import { MealShareApiError, sendMealToFriendRequest } from "./mealShareClient";

function makeBundle(): FrequentMealBundle {
  return {
    id: "bundle-1",
    signature: "sig-1",
    title: "Owsianka z borówkami",
    typicalHour: 8,
    timesLogged: 5,
    lastLoggedDate: "2026-12-30",
    saved: true,
    items: [
      {
        foodId: "pl-oats",
        name: "Płatki owsiane",
        source: "polish-staples",
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 60,
        totalGrams: 60,
        kcal: 220,
        protein: 8,
        fat: 4,
        carbs: 38,
      },
    ],
    totals: { kcal: 220, protein: 8, fat: 4, carbs: 38 },
  };
}

describe("mealShareClient (sendMealToFriend)", () => {
  it("posts the shared meal payload with bearer auth and returns the validated response", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;
    let capturedBody = "";

    const res = await sendMealToFriendRequest({
      apiUrl: "https://sync.example.test///",
      bearerToken: "diana_sess_123",
      bundle: makeBundle(),
      friendOwnerId: "  friend-owner-42  ",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedMethod = init?.method ?? "";
        capturedAuth = new Headers(init?.headers).get("authorization");
        capturedBody = typeof init?.body === "string" ? init.body : "";
        return Response.json({
          ok: true,
          notificationId: "notif-meal-42",
          shareId: "AbCdEfGhIjKlMnOpQrStUv",
          createdAt: "2026-12-30T10:00:00.000Z",
        });
      },
    });

    assert.equal(capturedUrl, "https://sync.example.test/api/shares/send-to-friend");
    assert.equal(capturedMethod, "POST");
    assert.equal(capturedAuth, "Bearer diana_sess_123");
    const parsedBody = JSON.parse(capturedBody) as { friendOwnerId: string; meal: { title: string } };
    assert.equal(parsedBody.friendOwnerId, "friend-owner-42");
    assert.equal(parsedBody.meal.title, "Owsianka z borówkami");
    assert.equal(res.ok, true);
    assert.equal(res.notificationId, "notif-meal-42");
    assert.equal(res.shareId, "AbCdEfGhIjKlMnOpQrStUv");
  });

  it("throws 401 MealShareApiError without calling fetch when bearerToken is blank", async () => {
    let called = false;
    await assert.rejects(
      () =>
        sendMealToFriendRequest({
          apiUrl: "https://sync.example.test",
          bearerToken: "   ",
          bundle: makeBundle(),
          friendOwnerId: "friend-owner-42",
          fetchImpl: async () => {
            called = true;
            return Response.json({ ok: true });
          },
        }),
      (err: unknown) => err instanceof MealShareApiError && err.status === 401,
    );
    assert.equal(called, false);
  });

  it("surfaces 403 and 404 API errors as MealShareApiError with server message", async () => {
    await assert.rejects(
      () =>
        sendMealToFriendRequest({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-1",
          bundle: makeBundle(),
          friendOwnerId: "friend-owner-42",
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: "You are not friends with this user." }), {
              status: 403,
              headers: { "content-type": "application/json" },
            }),
        }),
      (err: unknown) =>
        err instanceof MealShareApiError && err.status === 403 && err.message === "You are not friends with this user.",
    );

    await assert.rejects(
      () =>
        sendMealToFriendRequest({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-1",
          bundle: makeBundle(),
          friendOwnerId: "friend-missing",
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: "Friend not found." }), {
              status: 404,
              headers: { "content-type": "application/json" },
            }),
        }),
      (err: unknown) => err instanceof MealShareApiError && err.status === 404 && err.message === "Friend not found.",
    );
  });

  it("throws MealShareApiError on invalid JSON or invalid response payload", async () => {
    await assert.rejects(
      () =>
        sendMealToFriendRequest({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-1",
          bundle: makeBundle(),
          friendOwnerId: "friend-owner-42",
          fetchImpl: async () => new Response("not-json", { status: 200 }),
        }),
      (err: unknown) => err instanceof MealShareApiError && err.status === 200,
    );

    await assert.rejects(
      () =>
        sendMealToFriendRequest({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-1",
          bundle: makeBundle(),
          friendOwnerId: "friend-owner-42",
          fetchImpl: async () => Response.json({ ok: true, shareId: "bad" }),
        }),
      (err: unknown) => err instanceof MealShareApiError && err.status === 200,
    );
  });
});
