import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapExpoPermissionStatus,
  resolvePermissionAction,
  summarizeSystemPermissions,
  type SystemPermissionItem,
} from "./systemPermissionsCore";

describe("mapExpoPermissionStatus", () => {
  it("maps granted flag or status to granted", () => {
    assert.deepEqual(mapExpoPermissionStatus("granted", true, true), {
      status: "granted",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus(undefined, true, false), {
      status: "granted",
      canAskAgain: false,
    });
    assert.deepEqual(mapExpoPermissionStatus("granted", false, undefined), {
      status: "granted",
      canAskAgain: true,
    });
  });

  it("maps undetermined status to missing with default canAskAgain=true", () => {
    assert.deepEqual(mapExpoPermissionStatus("undetermined", false, true), {
      status: "missing",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus("undetermined", false, undefined), {
      status: "missing",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus("undetermined", false, false), {
      status: "missing",
      canAskAgain: false,
    });
  });

  it("maps limited status or iOS accessPrivileges='limited' to partial", () => {
    assert.deepEqual(mapExpoPermissionStatus("limited", false, true), {
      status: "partial",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus("limited", false, undefined), {
      status: "partial",
      canAskAgain: false,
    });
    assert.deepEqual(mapExpoPermissionStatus("granted", true, true, "limited"), {
      status: "partial",
      canAskAgain: false,
    });
    assert.deepEqual(mapExpoPermissionStatus("granted", true, true, "all"), {
      status: "granted",
      canAskAgain: true,
    });
  });

  it("maps denied status preserving canAskAgain", () => {
    assert.deepEqual(mapExpoPermissionStatus("denied", false, true), {
      status: "denied",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus("denied", false, false), {
      status: "denied",
      canAskAgain: false,
    });
    assert.deepEqual(mapExpoPermissionStatus("denied", false, undefined), {
      status: "denied",
      canAskAgain: false,
    });
  });

  it("maps status-less responses (e.g. diana-speech) based on granted and canAskAgain", () => {
    assert.deepEqual(mapExpoPermissionStatus(undefined, false, true), {
      status: "missing",
      canAskAgain: true,
    });
    assert.deepEqual(mapExpoPermissionStatus(undefined, false, false), {
      status: "denied",
      canAskAgain: false,
    });
    assert.deepEqual(mapExpoPermissionStatus(undefined, undefined, undefined), {
      status: "denied",
      canAskAgain: false,
    });
  });
});

describe("resolvePermissionAction", () => {
  it("returns null for granted and unavailable permissions", () => {
    assert.equal(resolvePermissionAction("granted", true), null);
    assert.equal(resolvePermissionAction("granted", false), null);
    assert.equal(resolvePermissionAction("unavailable", true), null);
    assert.equal(resolvePermissionAction("unavailable", false), null);
  });

  it("returns Allow for missing when canAskAgain is true", () => {
    assert.deepEqual(resolvePermissionAction("missing", true), {
      kind: "request",
      label: "Allow",
    });
  });

  it("returns Re-request for partial or denied when canAskAgain is true", () => {
    assert.deepEqual(resolvePermissionAction("partial", true), {
      kind: "request",
      label: "Re-request",
    });
    assert.deepEqual(resolvePermissionAction("denied", true), {
      kind: "request",
      label: "Re-request",
    });
  });

  it("returns Open Settings when canAskAgain is false for non-granted statuses", () => {
    assert.deepEqual(resolvePermissionAction("missing", false), {
      kind: "settings",
      label: "Open Settings",
    });
    assert.deepEqual(resolvePermissionAction("partial", false), {
      kind: "settings",
      label: "Open Settings",
    });
    assert.deepEqual(resolvePermissionAction("denied", false), {
      kind: "settings",
      label: "Open Settings",
    });
  });

  it("returns null instead of Open Settings when canOpenSettings is false", () => {
    assert.equal(resolvePermissionAction("missing", false, false), null);
    assert.equal(resolvePermissionAction("partial", false, false), null);
    assert.equal(resolvePermissionAction("denied", false, false), null);
    assert.deepEqual(resolvePermissionAction("missing", true, false), {
      kind: "request",
      label: "Allow",
    });
    assert.deepEqual(resolvePermissionAction("denied", true, false), {
      kind: "request",
      label: "Re-request",
    });
  });
});

describe("summarizeSystemPermissions", () => {
  const makeItem = (id: SystemPermissionItem["id"], status: SystemPermissionItem["status"]): SystemPermissionItem => ({
    id,
    title: id,
    description: id,
    status,
    canAskAgain: status !== "denied",
    action: resolvePermissionAction(status, status !== "denied"),
  });

  it("returns Unavailable neutral summary when no applicable permissions exist", () => {
    assert.deepEqual(summarizeSystemPermissions([]), {
      grantedCount: 0,
      missingCount: 0,
      totalApplicable: 0,
      badgeLabel: "Unavailable",
      badgeTone: "neutral",
    });
    assert.deepEqual(summarizeSystemPermissions([makeItem("microphone", "unavailable")]), {
      grantedCount: 0,
      missingCount: 0,
      totalApplicable: 0,
      badgeLabel: "Unavailable",
      badgeTone: "neutral",
    });
  });

  it("returns All Granted success summary when every applicable permission is granted", () => {
    const items = [makeItem("camera", "granted"), makeItem("photos", "granted"), makeItem("microphone", "unavailable")];
    assert.deepEqual(summarizeSystemPermissions(items), {
      grantedCount: 2,
      missingCount: 0,
      totalApplicable: 2,
      badgeLabel: "All Granted",
      badgeTone: "success",
    });
  });

  it("counts missing, partial, and denied permissions together in warning summary", () => {
    const items = [
      makeItem("camera", "granted"),
      makeItem("photos", "missing"),
      makeItem("notifications", "denied"),
      makeItem("health", "partial"),
      makeItem("microphone", "unavailable"),
    ];
    assert.deepEqual(summarizeSystemPermissions(items), {
      grantedCount: 1,
      missingCount: 3,
      totalApplicable: 4,
      badgeLabel: "3 Missing",
      badgeTone: "warning",
    });
  });
});
