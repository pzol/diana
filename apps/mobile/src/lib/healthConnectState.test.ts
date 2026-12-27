import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getAutoSyncControlState,
  isHealthConnectConnected,
  shouldDisableAutoSyncForStatus,
  type HealthConnectionStatus,
} from "./healthConnectState";

function makeStatus(overrides: Partial<HealthConnectionStatus> = {}): HealthConnectionStatus {
  return {
    isSupportedPlatform: true,
    moduleAvailable: true,
    sdkStatus: "available",
    permissions: { read: true },
    ...overrides,
  };
}

describe("isHealthConnectConnected", () => {
  it("returns true when native health SDK is available and read permission is granted", () => {
    assert.equal(isHealthConnectConnected(makeStatus()), true);
  });

  it("returns false when status is null or read permission is missing", () => {
    assert.equal(isHealthConnectConnected(null), false);
    assert.equal(isHealthConnectConnected(makeStatus({ permissions: { read: false } })), false);
  });

  it("returns false when platform, module, or SDK is unavailable", () => {
    assert.equal(isHealthConnectConnected(makeStatus({ isSupportedPlatform: false })), false);
    assert.equal(isHealthConnectConnected(makeStatus({ moduleAvailable: false })), false);
    assert.equal(isHealthConnectConnected(makeStatus({ sdkStatus: "unavailable" })), false);
    assert.equal(isHealthConnectConnected(makeStatus({ sdkStatus: "update_required" })), false);
  });
});

describe("getAutoSyncControlState", () => {
  it("disables and turns off auto-sync when Health Connect / Apple Health is not connected", () => {
    const disconnected = makeStatus({ permissions: { read: false } });
    assert.deepEqual(getAutoSyncControlState({ status: disconnected, healthConnectEnabled: true, busy: false }), {
      connected: false,
      value: false,
      disabled: true,
    });
    assert.deepEqual(getAutoSyncControlState({ status: disconnected, healthConnectEnabled: false, busy: false }), {
      connected: false,
      value: false,
      disabled: true,
    });
    assert.deepEqual(getAutoSyncControlState({ status: null, healthConnectEnabled: true, busy: false }), {
      connected: false,
      value: false,
      disabled: true,
    });
  });

  it("enables the toggle when connected and reflects persisted state and busy flag", () => {
    const connected = makeStatus();
    assert.deepEqual(getAutoSyncControlState({ status: connected, healthConnectEnabled: true, busy: false }), {
      connected: true,
      value: true,
      disabled: false,
    });
    assert.deepEqual(getAutoSyncControlState({ status: connected, healthConnectEnabled: false, busy: false }), {
      connected: true,
      value: false,
      disabled: false,
    });
    assert.deepEqual(getAutoSyncControlState({ status: connected, healthConnectEnabled: true, busy: true }), {
      connected: true,
      value: true,
      disabled: true,
    });
  });
});

describe("shouldDisableAutoSyncForStatus", () => {
  it("returns true when enabled on native but disconnected", () => {
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false } }), true), true);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ sdkStatus: "unavailable" }), true), true);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ sdkStatus: "update_required" }), true), true);
  });

  it("returns false when already disabled, still loading, check failed, connected, or on unsupported/web platforms", () => {
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false } }), false), false);
    assert.equal(shouldDisableAutoSyncForStatus(null, true), false);
    assert.equal(
      shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false }, checkFailed: true }), true),
      false,
    );
    assert.equal(
      shouldDisableAutoSyncForStatus(makeStatus({ sdkStatus: "unavailable", checkFailed: true }), true),
      false,
    );
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus(), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ isSupportedPlatform: false }), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ moduleAvailable: false }), true), false);
  });
});
