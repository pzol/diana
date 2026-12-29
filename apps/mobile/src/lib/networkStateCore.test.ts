import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BACK_ONLINE_BANNER_DURATION_MS,
  nextBannerPhase,
  resolveIsOnline,
  type RawNetworkState,
} from "./networkStateCore";

describe("resolveIsOnline", () => {
  it("returns false whenever isConnected is false regardless of isInternetReachable", () => {
    const reachabilities: (boolean | null | undefined)[] = [true, false, null, undefined];
    for (const isInternetReachable of reachabilities) {
      assert.equal(resolveIsOnline({ isConnected: false, isInternetReachable }), false);
    }
  });

  it("returns false whenever isInternetReachable is false regardless of isConnected", () => {
    const connectedValues: (boolean | null | undefined)[] = [true, false, null, undefined];
    for (const isConnected of connectedValues) {
      assert.equal(resolveIsOnline({ isConnected, isInternetReachable: false }), false);
    }
  });

  it("returns true for all non-false combinations of isConnected and isInternetReachable", () => {
    const cases: RawNetworkState[] = [
      {},
      { isConnected: true, isInternetReachable: true },
      { isConnected: true, isInternetReachable: null },
      { isConnected: true, isInternetReachable: undefined },
      { isConnected: null, isInternetReachable: true },
      { isConnected: null, isInternetReachable: null },
      { isConnected: null, isInternetReachable: undefined },
      { isConnected: undefined, isInternetReachable: true },
      { isConnected: undefined, isInternetReachable: null },
      { isConnected: undefined, isInternetReachable: undefined },
    ];
    for (const raw of cases) {
      assert.equal(resolveIsOnline(raw), true);
    }
  });
});

describe("nextBannerPhase", () => {
  it("keeps banner hidden on startup when online", () => {
    assert.equal(nextBannerPhase("hidden", true, true), "hidden");
  });

  it("transitions to offline when connectivity is lost and stays offline on repeat offline events", () => {
    assert.equal(nextBannerPhase("hidden", true, false), "offline");
    assert.equal(nextBannerPhase("offline", false, false), "offline");
    assert.equal(nextBannerPhase("back-online", true, false), "offline");
  });

  it("transitions to back-online when recovering from offline", () => {
    assert.equal(nextBannerPhase("offline", false, true), "back-online");
    assert.equal(nextBannerPhase("hidden", false, true), "back-online");
    assert.equal(nextBannerPhase("offline", true, true), "back-online");
  });

  it("preserves back-online on subsequent online events until timer dismisses it", () => {
    assert.equal(nextBannerPhase("back-online", true, true), "back-online");
  });

  it("uses a 3-second duration for the back-online banner", () => {
    assert.equal(BACK_ONLINE_BANNER_DURATION_MS, 3000);
  });
});
