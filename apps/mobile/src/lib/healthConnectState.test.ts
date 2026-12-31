import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTO_HEALTH_SYNC_MIN_INTERVAL_MS,
  executeManualWeightAndSync,
  formatMissingHealthPermissionsPromptBody,
  getAutoSyncControlState,
  getMissingHealthPermissionLabels,
  getUnpromptedMissingPermissions,
  isHealthConnectConnected,
  mergeDismissedPermissionLabels,
  normalizePlatformHealthPermissions,
  parseDismissedPermissionLabels,
  shouldDisableAutoSyncForStatus,
  shouldRunAutoHealthSync,
  type HealthConnectionStatus,
  type ManualWeightSyncDeps,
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

  it("returns true when weight read is granted even if optional steps and active calories permissions are denied", () => {
    const status = makeStatus({
      permissions: { read: true, write: false, readSteps: false, readActiveCalories: false },
    });
    assert.equal(isHealthConnectConnected(status), true);
    assert.equal(shouldDisableAutoSyncForStatus(status, true), false);
    assert.deepEqual(getAutoSyncControlState({ status, healthConnectEnabled: true, busy: false }), {
      connected: true,
      value: true,
      disabled: false,
    });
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
  it("returns true when enabled on native with an available SDK and confirmed missing read permission", () => {
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false } }), true), true);
  });

  it("returns false when already disabled, still loading, check failed, SDK unavailable, connected, or on unsupported/web platforms", () => {
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false } }), false), false);
    assert.equal(shouldDisableAutoSyncForStatus(null, true), false);
    assert.equal(
      shouldDisableAutoSyncForStatus(makeStatus({ permissions: { read: false }, checkFailed: true }), true),
      false,
    );
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ sdkStatus: "unavailable" }), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ sdkStatus: "update_required" }), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus(), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ isSupportedPlatform: false }), true), false);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ moduleAvailable: false }), true), false);
  });
});

describe("normalizePlatformHealthPermissions", () => {
  it("treats iOS write-authorized HealthKit as readable/connected while keeping Android read strict", () => {
    const writeOnly = {
      read: false,
      write: true,
      readBodyFat: false,
      readLeanBodyMass: false,
      readSteps: false,
      readActiveCalories: false,
    };
    const normalizedIos = normalizePlatformHealthPermissions(writeOnly, true);
    assert.deepEqual(normalizedIos, {
      read: true,
      write: true,
      readBodyFat: false,
      readLeanBodyMass: false,
      readSteps: false,
      readActiveCalories: false,
    });
    assert.deepEqual(normalizePlatformHealthPermissions(writeOnly, false), writeOnly);
    assert.equal(shouldDisableAutoSyncForStatus(makeStatus({ permissions: normalizedIos }), true), false);

    const none = {
      read: false,
      write: false,
      readBodyFat: false,
      readLeanBodyMass: false,
      readSteps: false,
      readActiveCalories: false,
    };
    assert.deepEqual(normalizePlatformHealthPermissions(none, true), none);

    const readOnly = {
      read: true,
      write: false,
      readBodyFat: false,
      readLeanBodyMass: false,
      readSteps: false,
      readActiveCalories: false,
    };
    assert.deepEqual(normalizePlatformHealthPermissions(readOnly, true), readOnly);
  });
});

describe("getMissingHealthPermissionLabels", () => {
  it("returns an empty list when all permissions are granted", () => {
    const allGranted = makeStatus({
      permissions: {
        read: true,
        write: true,
        readBodyFat: true,
        readLeanBodyMass: true,
        readSteps: true,
        readActiveCalories: true,
      },
    });
    assert.deepEqual(getMissingHealthPermissionLabels(allGranted, false), []);
    assert.deepEqual(getMissingHealthPermissionLabels(allGranted, true), []);
  });

  it("reports missing Steps and Active Calories", () => {
    const status = makeStatus({
      permissions: {
        read: true,
        write: true,
        readBodyFat: true,
        readLeanBodyMass: true,
        readSteps: false,
        readActiveCalories: false,
      },
    });
    assert.deepEqual(getMissingHealthPermissionLabels(status, false), ["Steps", "Active Calories"]);
    assert.deepEqual(getMissingHealthPermissionLabels(status, true), ["Steps", "Active Calories"]);
  });

  it("does not require write permission on iOS but does on Android", () => {
    const noWrite = makeStatus({
      permissions: {
        read: true,
        write: false,
        readBodyFat: true,
        readLeanBodyMass: true,
        readSteps: true,
        readActiveCalories: true,
      },
    });
    assert.deepEqual(getMissingHealthPermissionLabels(noWrite, true), []);
    assert.deepEqual(getMissingHealthPermissionLabels(noWrite, false), ["Write Weight"]);
  });

  it("returns an empty list when status is null, check failed, or SDK/platform is unavailable", () => {
    const missingAll = {
      read: false,
      write: false,
      readBodyFat: false,
      readLeanBodyMass: false,
      readSteps: false,
      readActiveCalories: false,
    };
    assert.deepEqual(getMissingHealthPermissionLabels(null, false), []);
    assert.deepEqual(
      getMissingHealthPermissionLabels(makeStatus({ permissions: missingAll, checkFailed: true }), false),
      [],
    );
    assert.deepEqual(
      getMissingHealthPermissionLabels(makeStatus({ permissions: missingAll, isSupportedPlatform: false }), false),
      [],
    );
    assert.deepEqual(
      getMissingHealthPermissionLabels(makeStatus({ permissions: missingAll, moduleAvailable: false }), false),
      [],
    );
    assert.deepEqual(
      getMissingHealthPermissionLabels(makeStatus({ permissions: missingAll, sdkStatus: "unavailable" }), false),
      [],
    );
    assert.deepEqual(
      getMissingHealthPermissionLabels(makeStatus({ permissions: missingAll, sdkStatus: "update_required" }), false),
      [],
    );
  });

  it("parses, merges, and filters dismissed permission labels without re-nagging after partial grants", () => {
    assert.deepEqual(parseDismissedPermissionLabels(null), []);
    assert.deepEqual(parseDismissedPermissionLabels("not-json"), []);
    assert.deepEqual(parseDismissedPermissionLabels("{}"), []);
    assert.deepEqual(parseDismissedPermissionLabels(JSON.stringify(["Steps", "Active Calories", "Steps", "", 123])), [
      "Steps",
      "Active Calories",
    ]);

    const merged = mergeDismissedPermissionLabels(["Steps"], ["Active Calories", "Steps"]);
    assert.deepEqual(merged, ["Active Calories", "Steps"]);

    // After dismissing Steps & Active Calories, granting Steps later must not re-prompt for Active Calories.
    assert.deepEqual(getUnpromptedMissingPermissions(["Active Calories"], merged), []);
    // A brand-new missing permission not previously dismissed should be prompted.
    assert.deepEqual(getUnpromptedMissingPermissions(["Active Calories", "Body Fat"], merged), ["Body Fat"]);
  });

  it("formats accurate prompt body wording for activity, body composition, and Write Weight permissions", () => {
    const activityOnly = formatMissingHealthPermissionsPromptBody(["Steps", "Active Calories"], "Health Connect");
    assert.match(activityOnly, /read Steps and Active Calories from Health Connect/);
    assert.match(activityOnly, /Activity chart/);

    const writeOnly = formatMissingHealthPermissionsPromptBody(["Write Weight"], "Health Connect");
    assert.doesNotMatch(writeOnly, /read Write Weight/i);
    assert.doesNotMatch(writeOnly, /Activity chart/i);
    assert.match(writeOnly, /save manual weigh-ins to Health Connect \(Write Weight\)/);

    const bodyAndWrite = formatMissingHealthPermissionsPromptBody(["Body Fat", "Write Weight"], "Health Connect");
    assert.doesNotMatch(bodyAndWrite, /read Write Weight/i);
    assert.doesNotMatch(bodyAndWrite, /Activity chart/i);
    assert.match(bodyAndWrite, /read Body Fat and save manual weigh-ins \(Write Weight\) with Health Connect/);

    const mixedIos = formatMissingHealthPermissionsPromptBody(["Body Fat", "Steps", "Active Calories"], "Apple Health");
    assert.match(mixedIos, /read Body Fat, Steps, and Active Calories from Apple Health/);
    assert.match(mixedIos, /body trends, Activity chart, and Goal Plan/);
  });
});

describe("shouldRunAutoHealthSync", () => {
  it("runs on initial app open when supported, active, and enabled", () => {
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "active",
        healthConnectEnabled: true,
        nowMs: 1_000,
        lastAttemptMs: 0,
      }),
      true,
    );
  });

  it("skips when unsupported, disabled, or not active (unless assumeActive is set)", () => {
    assert.equal(
      shouldRunAutoHealthSync({
        supported: false,
        appState: "active",
        healthConnectEnabled: true,
        nowMs: 1_000,
        lastAttemptMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "active",
        healthConnectEnabled: false,
        nowMs: 1_000,
        lastAttemptMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "background",
        healthConnectEnabled: true,
        nowMs: 1_000,
        lastAttemptMs: 0,
      }),
      false,
    );
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "inactive",
        assumeActive: true,
        healthConnectEnabled: true,
        nowMs: 1_000,
        lastAttemptMs: 0,
      }),
      true,
    );
  });

  it("respects the short foreground cooldown window", () => {
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "active",
        healthConnectEnabled: true,
        nowMs: 10_000 + AUTO_HEALTH_SYNC_MIN_INTERVAL_MS - 1,
        lastAttemptMs: 10_000,
      }),
      false,
    );
    assert.equal(
      shouldRunAutoHealthSync({
        supported: true,
        appState: "active",
        healthConnectEnabled: true,
        nowMs: 10_000 + AUTO_HEALTH_SYNC_MIN_INTERVAL_MS,
        lastAttemptMs: 10_000,
      }),
      true,
    );
  });
});

describe("executeManualWeightAndSync", () => {
  function makeDeps(overrides: Partial<ManualWeightSyncDeps> = {}) {
    const calls = {
      bodyFatInputs: [] as { percentage: number; date: string; recordedAt: string }[],
      mergedWeights: [] as unknown[],
      errors: [] as unknown[],
    };
    const deps: ManualWeightSyncDeps = {
      logManualWeight: ({ weightKg }) => ({
        id: "w-manual-1",
        date: "2026-12-31",
        recordedAt: "2026-12-31T08:15:00.000Z",
        weightKg,
        source: "manual",
      }),
      logManualBodyFat: ({ percentage, date, recordedAt }) => {
        calls.bodyFatInputs.push({ percentage, date, recordedAt });
        return {
          id: "bf-manual-1",
          date,
          recordedAt,
          percentage,
          source: "manual",
        };
      },
      isNativeHealthSyncSupported: () => true,
      isHealthConnectEnabled: () => true,
      hasWritePermission: async () => true,
      writeWeightRecord: async (weightKg, recordedAt) => ({
        id: "hc-weight-1",
        date: "2026-12-31",
        recordedAt,
        weightKg,
      }),
      mergeWeightEntries: (entries) => {
        calls.mergedWeights.push(entries);
      },
      recordError: (err) => {
        calls.errors.push(err);
      },
      ...overrides,
    };
    return { deps, calls };
  }

  it("logs weight only when bodyFatPct is omitted or null", async () => {
    const { deps, calls } = makeDeps({ isNativeHealthSyncSupported: () => false });
    const res = await executeManualWeightAndSync(78.4, { bodyFatPct: null }, deps);
    assert.equal(res.entry.weightKg, 78.4);
    assert.equal(res.bodyFatEntry, null);
    assert.equal(res.syncedToHealthConnect, false);
    assert.equal(calls.bodyFatInputs.length, 0);
  });

  it("logs body fat with matching date and recordedAt and preserves it across Health Connect write", async () => {
    const { deps, calls } = makeDeps();
    const res = await executeManualWeightAndSync(78.4, { bodyFatPct: 18.2 }, deps);

    assert.equal(calls.bodyFatInputs.length, 1);
    assert.deepEqual(calls.bodyFatInputs[0], {
      percentage: 18.2,
      date: "2026-12-31",
      recordedAt: "2026-12-31T08:15:00.000Z",
    });
    assert.equal(res.syncedToHealthConnect, true);
    assert.equal(res.entry.id, "hc-weight-1");
    assert.equal(res.entry.source, "health-connect");
    assert.equal(res.bodyFatEntry?.percentage, 18.2);
    assert.equal(res.bodyFatEntry?.date, "2026-12-31");
    assert.equal(res.bodyFatEntry?.recordedAt, "2026-12-31T08:15:00.000Z");
    assert.equal(calls.mergedWeights.length, 1);
  });

  it("returns bodyFatEntry when Health Connect is disabled, lacks write permission, or throws", async () => {
    const disabled = makeDeps({ isHealthConnectEnabled: () => false });
    const resDisabled = await executeManualWeightAndSync(78.4, { bodyFatPct: 17.5 }, disabled.deps);
    assert.equal(resDisabled.syncedToHealthConnect, false);
    assert.equal(resDisabled.bodyFatEntry?.percentage, 17.5);

    const noPerm = makeDeps({ hasWritePermission: async () => false });
    const resNoPerm = await executeManualWeightAndSync(78.4, { bodyFatPct: 17.5 }, noPerm.deps);
    assert.equal(resNoPerm.syncedToHealthConnect, false);
    assert.equal(resNoPerm.bodyFatEntry?.percentage, 17.5);

    const errored = makeDeps({
      writeWeightRecord: async () => {
        throw new Error("HC write failed");
      },
    });
    const resErr = await executeManualWeightAndSync(78.4, { bodyFatPct: 17.5 }, errored.deps);
    assert.equal(resErr.syncedToHealthConnect, false);
    assert.equal(resErr.bodyFatEntry?.percentage, 17.5);
    assert.equal(errored.calls.errors.length, 1);
  });
});
