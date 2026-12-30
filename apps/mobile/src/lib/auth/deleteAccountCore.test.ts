import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DeleteAccountResponse } from "@diana/contracts";
import {
  AccountLocalWipeError,
  DeleteAccountAmbiguousError,
  executeDeleteAccount,
  runAccountDeletionWipe,
  type DeleteAccountDeps,
} from "./deleteAccountCore";

function makeValidDeleteResponse(ownerId = "owner-abc"): DeleteAccountResponse {
  return {
    ok: true,
    deletedOwnerId: ownerId,
    deleted: {
      syncRecords: 12,
      syncDevices: 2,
      authSessions: 1,
      oauthTokens: 0,
      sharedMeals: 3,
    },
  };
}

function makeDeps(overrides: Partial<DeleteAccountDeps> = {}): {
  deps: DeleteAccountDeps;
  events: string[];
  state: { deleteAttempted: boolean; pendingWipe: boolean };
} {
  const events: string[] = [];
  const state = { deleteAttempted: false, pendingWipe: false };
  const deps: DeleteAccountDeps = {
    sessionToken: "diana_sess_valid_token_123456",
    apiUrl: "https://sync.example.test",
    wasDeleteAttempted: async () => state.deleteAttempted,
    markDeleteAttempted: async () => {
      state.deleteAttempted = true;
      events.push("markDeleteAttempted");
    },
    markPendingWipe: async () => {
      state.pendingWipe = true;
      events.push("markPendingWipe");
    },
    clearAuthSession: async () => {
      events.push("clearAuthSession");
    },
    resetSync: async () => {
      events.push("resetSync");
    },
    resetFoodLog: async () => {
      events.push("resetFoodLog");
    },
    resetLegacyWeekPlans: async () => {
      events.push("resetLegacyWeekPlans");
    },
    resetShoppingLists: async () => {
      events.push("resetShoppingLists");
    },
    resetSharedShopping: async () => {
      events.push("resetSharedShopping");
    },
    resetFriends: async () => {
      events.push("resetFriends");
    },
    resetActivity: async () => {
      events.push("resetActivity");
    },
    resetWeeklyCheckIn: async () => {
      events.push("resetWeeklyCheckIn");
    },
    resetReminders: async () => {
      events.push("resetReminders");
    },
    resetAiCredits: async () => {
      events.push("resetAiCredits");
    },
    clearDeleteAttempted: async () => {
      state.deleteAttempted = false;
      events.push("clearDeleteAttempted");
    },
    clearPendingWipe: async () => {
      state.pendingWipe = false;
      events.push("clearPendingWipe");
    },
    ...overrides,
  };
  return { deps, events, state };
}

describe("executeDeleteAccount", () => {
  it("clears deleteAttempted marker and surfaces clean ApiVersionUnsupportedError on HTTP 426", async () => {
    const { deps, state } = makeDeps({
      fetchFn: async () =>
        Response.json(
          { ok: false, code: "api_version_unsupported", error: "Server update required." },
          { status: 426 },
        ),
    });

    await assert.rejects(
      () => executeDeleteAccount(deps),
      (err: unknown) => err instanceof Error && err.message === "Server update required.",
    );
    assert.equal(state.deleteAttempted, false);
    assert.equal(state.pendingWipe, false);
  });

  it("calls DELETE /api/auth/account with Bearer header and runs pending-wipe-guarded cleanup in order on HTTP 200", async () => {
    let requestedUrl = "";
    let requestedMethod = "";
    let requestedAuth: string | null = null;

    const payload = makeValidDeleteResponse("owner-123");
    const { deps, events, state } = makeDeps({
      apiUrl: "https://sync.example.test///",
      fetchFn: async (url, init) => {
        requestedUrl = String(url);
        requestedMethod = init?.method ?? "";
        requestedAuth = new Headers(init?.headers).get("authorization");
        events.push("fetch");
        return Response.json(payload, { status: 200 });
      },
    });

    const result = await executeDeleteAccount(deps);

    assert.equal(requestedUrl, "https://sync.example.test/api/auth/account");
    assert.equal(requestedMethod, "DELETE");
    assert.equal(requestedAuth, "Bearer diana_sess_valid_token_123456");
    assert.deepEqual(result, payload);
    assert.equal(state.deleteAttempted, false);
    assert.equal(state.pendingWipe, false);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "fetch",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
      "resetSharedShopping",
      "resetFriends",
      "resetActivity",
      "resetWeeklyCheckIn",
      "resetReminders",
      "resetAiCredits",
      "clearDeleteAttempted",
      "clearPendingWipe",
    ]);
  });

  it("throws without calling fetch or local cleanup when no session token is present", async () => {
    let fetchCalled = false;
    const { deps, events } = makeDeps({
      sessionToken: null,
      fetchFn: async () => {
        fetchCalled = true;
        return Response.json(makeValidDeleteResponse());
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), /No signed-in account to delete/);

    assert.equal(fetchCalled, false);
    assert.deepEqual(events, []);
  });

  it("throws a normal session-expired error on HTTP 401 without prior attempt and does not offer local erase", async () => {
    const { deps, events, state } = makeDeps({
      sessionToken: "diana_sess_expired_token_1234",
      fetchFn: async () => Response.json({ error: "Unauthorized" }, { status: 401 }),
    });

    await assert.rejects(
      () => executeDeleteAccount(deps),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err instanceof DeleteAccountAmbiguousError, false);
        assert.match(err.message, /session has expired/i);
        return true;
      },
    );

    assert.equal(state.pendingWipe, false);
    assert.equal(state.deleteAttempted, false);
    assert.deepEqual(events, ["markDeleteAttempted", "clearDeleteAttempted"]);
  });

  it("throws DeleteAccountAmbiguousError on HTTP 401 after a prior delete attempt", async () => {
    const { deps, events, state } = makeDeps({
      sessionToken: "diana_sess_maybe_deleted_1234",
      fetchFn: async () => Response.json({ error: "Unauthorized" }, { status: 401 }),
    });
    state.deleteAttempted = true;

    await assert.rejects(
      () => executeDeleteAccount(deps),
      (err: unknown) => {
        assert.ok(err instanceof DeleteAccountAmbiguousError);
        assert.match(err.message, /already deleted on the server/i);
        return true;
      },
    );

    assert.equal(state.pendingWipe, false);
    assert.deepEqual(events, ["markDeleteAttempted"]);
  });

  it("throws with server error detail on HTTP 500 and never wipes local state", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json({ error: "Database unavailable" }, { status: 500 }),
    });

    await assert.rejects(() => executeDeleteAccount(deps), /Account deletion failed \(500\): Database unavailable/);

    assert.equal(state.pendingWipe, false);
    assert.deepEqual(events, ["markDeleteAttempted"]);
  });

  it("throws on invalid 200 payload and never wipes local state", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json({ ok: true, missingFields: true }, { status: 200 }),
    });

    await assert.rejects(() => executeDeleteAccount(deps), /Unexpected account deletion response format/);

    assert.equal(state.pendingWipe, false);
    assert.deepEqual(events, ["markDeleteAttempted"]);
  });

  it("throws on network error and fetch timeout without wiping local state", async () => {
    const net = makeDeps({
      fetchFn: async () => {
        throw new TypeError("Network request failed");
      },
    });
    await assert.rejects(() => executeDeleteAccount(net.deps), /Unable to reach server.*Network request failed/);
    assert.equal(net.state.pendingWipe, false);
    assert.equal(net.state.deleteAttempted, true);

    const timeout = makeDeps({
      timeoutMs: 15,
      fetchFn: async (_url, init) =>
        await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    });
    await assert.rejects(() => executeDeleteAccount(timeout.deps), /timed out/i);
    assert.equal(timeout.state.pendingWipe, false);
    assert.equal(timeout.state.deleteAttempted, true);
  });

  it("times out cleanly when response headers arrive but response body stalls", async () => {
    const { deps, events, state } = makeDeps({
      timeoutMs: 20,
      fetchFn: async () =>
        ({
          ok: true,
          status: 200,
          text: () => new Promise<string>(() => {}),
        }) as unknown as Response,
    });

    await assert.rejects(() => executeDeleteAccount(deps), /timed out/i);
    assert.equal(state.pendingWipe, false);
    assert.deepEqual(events, ["markDeleteAttempted"]);
  });

  it("leaves pendingWipe set when a wipe step fails so startup recovery can finish wiping", async () => {
    let failFoodLogReset = true;
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-interrupted"), { status: 200 }),
      resetFoodLog: async () => {
        events.push("resetFoodLog");
        if (failFoodLogReset) {
          failFoodLogReset = false;
          throw new Error("Simulated SQLite disk error mid-wipe");
        }
      },
    });

    await assert.rejects(
      () => executeDeleteAccount(deps),
      (err: unknown) => {
        assert.ok(err instanceof AccountLocalWipeError);
        assert.match(err.message, /Tap Erase This Device/i);
        return true;
      },
    );
    assert.equal(state.pendingWipe, true, "pendingWipe must remain set after interrupted wipe");
    assert.equal(state.deleteAttempted, true, "deleteAttempted stays set until wipe completes");

    // Simulated next startup detects pendingWipe and re-runs the wipe cleanly.
    events.length = 0;
    await runAccountDeletionWipe(deps);
    assert.equal(state.pendingWipe, false, "pendingWipe must clear only after full recovery succeeds");
    assert.equal(state.deleteAttempted, false);
    assert.deepEqual(events, [
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
      "resetSharedShopping",
      "resetFriends",
      "resetActivity",
      "resetWeeklyCheckIn",
      "resetReminders",
      "resetAiCredits",
      "clearDeleteAttempted",
      "clearPendingWipe",
    ]);
  });

  it("propagates resetActivity errors before clearPendingWipe so activity wipe is retried", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-activity-err"), { status: 200 }),
      resetActivity: async () => {
        events.push("resetActivity");
        throw new Error("AsyncStorage removeItem failed");
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), AccountLocalWipeError);
    assert.equal(state.pendingWipe, true);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
      "resetSharedShopping",
      "resetFriends",
      "resetActivity",
    ]);
  });

  it("propagates resetLegacyWeekPlans errors before clearPendingWipe so week plan wipe is retried", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-weekplan-err"), { status: 200 }),
      resetLegacyWeekPlans: async () => {
        events.push("resetLegacyWeekPlans");
        throw new Error("AsyncStorage removeItem failed for week plans");
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), AccountLocalWipeError);
    assert.equal(state.pendingWipe, true);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
    ]);
  });

  it("propagates resetShoppingLists errors before clearPendingWipe so shopping list wipe is retried", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-shopping-err"), { status: 200 }),
      resetShoppingLists: async () => {
        events.push("resetShoppingLists");
        throw new Error("AsyncStorage removeItem failed for shopping lists");
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), AccountLocalWipeError);
    assert.equal(state.pendingWipe, true);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
    ]);
  });

  it("propagates resetSharedShopping errors before clearPendingWipe so shared shopping wipe is retried", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-shared-shopping-err"), { status: 200 }),
      resetSharedShopping: async () => {
        events.push("resetSharedShopping");
        throw new Error("AsyncStorage removeItem failed for shared shopping");
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), AccountLocalWipeError);
    assert.equal(state.pendingWipe, true);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
      "resetSharedShopping",
    ]);
  });

  it("propagates resetFriends errors before clearPendingWipe so friends wipe is retried", async () => {
    const { deps, events, state } = makeDeps({
      fetchFn: async () => Response.json(makeValidDeleteResponse("owner-friends-err"), { status: 200 }),
      resetFriends: async () => {
        events.push("resetFriends");
        throw new Error("Failed to reset friends state");
      },
    });

    await assert.rejects(() => executeDeleteAccount(deps), AccountLocalWipeError);
    assert.equal(state.pendingWipe, true);
    assert.deepEqual(events, [
      "markDeleteAttempted",
      "markPendingWipe",
      "clearAuthSession",
      "resetSync",
      "resetFoodLog",
      "resetLegacyWeekPlans",
      "resetShoppingLists",
      "resetSharedShopping",
      "resetFriends",
    ]);
  });
});
