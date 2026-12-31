import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  SystemPermissionId,
  SystemPermissionItem,
  SystemPermissionStatus,
} from "@/features/settings/systemPermissionsCore";
import {
  activateGrantedPermission,
  getLaunchPromptConfigs,
  getLaunchPromptPermissionIds,
  mergePromptedPermissionIds,
  parsePromptedPermissionIds,
  PERMISSION_ONBOARDING_REGISTRY,
  PERMISSION_ONBOARDING_STORAGE_KEY,
  recordPromptedPermissionIds,
  selectPendingPermissionPrompts,
  shouldShowPermissionOnboardingSheet,
  shouldStampPermissionsForOnboardingOutcome,
  type PermissionOnboardingConfig,
} from "./permissionOnboarding";

const ALL_PERMISSION_IDS: readonly SystemPermissionId[] = [
  "camera",
  "photos",
  "microphone",
  "location",
  "notifications",
  "exact_alarms",
  "health",
];

function makeProbedItem(
  id: SystemPermissionId,
  status: SystemPermissionStatus,
  canAskAgain = true,
): SystemPermissionItem {
  return {
    id,
    title: id,
    description: id,
    status,
    canAskAgain,
    action: null,
  };
}

describe("PERMISSION_ONBOARDING_REGISTRY", () => {
  it("exhaustively covers every SystemPermissionId with valid strategy and non-empty copy", () => {
    const keys = Object.keys(PERMISSION_ONBOARDING_REGISTRY).sort();
    assert.deepEqual(keys, [...ALL_PERMISSION_IDS].sort());

    for (const id of ALL_PERMISSION_IDS) {
      const entry = PERMISSION_ONBOARDING_REGISTRY[id];
      assert.ok(entry, `Missing registry entry for ${id}`);
      assert.equal(entry.id, id);

      if (entry.strategy === "launch_prompt") {
        assert.ok(entry.title.trim().length > 0, `Empty title for ${id}`);
        assert.ok(entry.description.trim().length > 0, `Empty description for ${id}`);
        assert.ok(entry.privacyNote.trim().length > 0, `Empty privacyNote for ${id}`);
        assert.ok(entry.enableLabel.trim().length > 0, `Empty enableLabel for ${id}`);
        assert.ok(entry.icon.trim().length > 0, `Empty icon for ${id}`);
      } else {
        assert.equal(entry.strategy, "on_demand");
        assert.ok(entry.reason.trim().length > 0, `Empty reason for ${id}`);
      }
    }
  });

  it("configures location as a launch_prompt permission", () => {
    assert.equal(PERMISSION_ONBOARDING_REGISTRY.location.strategy, "launch_prompt");
    const launchIds = getLaunchPromptPermissionIds();
    assert.ok(launchIds.includes("location"));
    assert.ok(getLaunchPromptConfigs().some((entry) => entry.id === "location"));
  });
});

describe("parsePromptedPermissionIds", () => {
  it("returns empty array for null, empty, invalid JSON, or non-array payloads", () => {
    assert.deepEqual(parsePromptedPermissionIds(null), []);
    assert.deepEqual(parsePromptedPermissionIds(""), []);
    assert.deepEqual(parsePromptedPermissionIds("{bad-json"), []);
    assert.deepEqual(parsePromptedPermissionIds(JSON.stringify({ id: "location" })), []);
  });

  it("filters unknown/non-string entries and deduplicates while preserving order", () => {
    const raw = JSON.stringify(["location", "unknown_perm", 42, "camera", "location", null]);
    assert.deepEqual(parsePromptedPermissionIds(raw), ["location", "camera"]);
  });
});

describe("mergePromptedPermissionIds", () => {
  it("merges existing and added IDs without duplicates in stable order", () => {
    assert.deepEqual(mergePromptedPermissionIds(["camera", "location"], ["location", "health", "camera"]), [
      "camera",
      "location",
      "health",
    ]);
  });
});

describe("selectPendingPermissionPrompts", () => {
  it("includes missing + canAskAgain launch_prompt permissions that have not been prompted", () => {
    const result = selectPendingPermissionPrompts([makeProbedItem("location", "missing", true)], []);
    assert.equal(result.pending.length, 1);
    assert.equal(result.pending[0]?.id, "location");
    assert.deepEqual(result.autoSettleIds, []);
  });

  it("skips permissions already recorded as prompted", () => {
    const result = selectPendingPermissionPrompts([makeProbedItem("location", "missing", true)], ["location"]);
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.autoSettleIds, []);
  });

  it("auto-settles launch_prompt permissions that are already granted without prompting", () => {
    const result = selectPendingPermissionPrompts([makeProbedItem("location", "granted", true)], []);
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.autoSettleIds, ["location"]);
  });

  it("auto-settles denied, unavailable, partial, or non-askable missing permissions without prompting", () => {
    for (const [status, canAskAgain] of [
      ["denied", false],
      ["denied", true],
      ["unavailable", false],
      ["partial", true],
      ["missing", false],
    ] as const) {
      const result = selectPendingPermissionPrompts([makeProbedItem("location", status, canAskAgain)], []);
      assert.deepEqual(result.pending, [], `Expected no pending prompt for ${status}/${canAskAgain}`);
      assert.deepEqual(result.autoSettleIds, ["location"], `Expected autoSettle for ${status}/${canAskAgain}`);
    }
  });

  it("ignores on_demand permissions even when missing and unprompted", () => {
    const result = selectPendingPermissionPrompts(
      [makeProbedItem("camera", "missing", true), makeProbedItem("photos", "missing", true)],
      [],
    );
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.autoSettleIds, []);
  });

  it("returns multiple pending prompts and auto-settles handled ones in the same pass", () => {
    const customRegistry: Record<SystemPermissionId, PermissionOnboardingConfig> = {
      ...PERMISSION_ONBOARDING_REGISTRY,
      camera: {
        strategy: "launch_prompt",
        id: "camera",
        title: "Camera",
        description: "Scan barcodes and snap meals.",
        privacyNote: "On-device until you upload",
        enableLabel: "Enable Camera",
        icon: "camera",
      },
      microphone: {
        strategy: "launch_prompt",
        id: "microphone",
        title: "Microphone",
        description: "Voice dictation for food search.",
        privacyNote: "Only while recording",
        enableLabel: "Enable Microphone",
        icon: "microphone",
      },
    };

    const result = selectPendingPermissionPrompts(
      [
        makeProbedItem("location", "missing", true),
        makeProbedItem("camera", "missing", true),
        makeProbedItem("microphone", "granted", true),
      ],
      [],
      customRegistry,
    );

    assert.deepEqual(
      result.pending.map((item) => item.id),
      ["location", "camera"],
    );
    assert.deepEqual(result.autoSettleIds, ["microphone"]);
  });
});

describe("shouldStampPermissionsForOnboardingOutcome", () => {
  it("stamps permissions only for completed or skipped onboarding", () => {
    assert.equal(shouldStampPermissionsForOnboardingOutcome("completed"), true);
    assert.equal(shouldStampPermissionsForOnboardingOutcome("skipped"), true);
    assert.equal(shouldStampPermissionsForOnboardingOutcome("restored"), false);
    assert.equal(shouldStampPermissionsForOnboardingOutcome("existing-user"), false);
  });
});

describe("shouldShowPermissionOnboardingSheet", () => {
  it("shows only when there are pending prompts and neither What's New suppression nor Add Food modal is active", () => {
    assert.equal(
      shouldShowPermissionOnboardingSheet({
        pendingCount: 1,
        whatsNewSuppressed: false,
        addFoodModalVisible: false,
      }),
      true,
    );
    assert.equal(
      shouldShowPermissionOnboardingSheet({
        pendingCount: 0,
        whatsNewSuppressed: false,
        addFoodModalVisible: false,
      }),
      false,
    );
    assert.equal(
      shouldShowPermissionOnboardingSheet({
        pendingCount: 1,
        whatsNewSuppressed: true,
        addFoodModalVisible: false,
      }),
      false,
    );
    assert.equal(
      shouldShowPermissionOnboardingSheet({
        pendingCount: 1,
        whatsNewSuppressed: false,
        addFoodModalVisible: true,
      }),
      false,
    );
  });
});

describe("activateGrantedPermission", () => {
  it("activates logFoodLocation for location and is a no-op for other permissions", () => {
    let locationEnabled = 0;
    const callbacks = {
      enableLogFoodLocation: () => {
        locationEnabled += 1;
      },
    };

    activateGrantedPermission("location", callbacks);
    assert.equal(locationEnabled, 1);

    for (const id of ALL_PERMISSION_IDS) {
      if (id === "location") continue;
      activateGrantedPermission(id, callbacks);
    }
    assert.equal(locationEnabled, 1);
  });
});

describe("recordPromptedPermissionIds", () => {
  it("reads, merges, and persists prompted permission IDs without duplicates", async () => {
    const store = new Map<string, string>([[PERMISSION_ONBOARDING_STORAGE_KEY, JSON.stringify(["camera"])]]);
    const storage = {
      getItem: async (key: string) => store.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        store.set(key, value);
      },
    };

    const merged = await recordPromptedPermissionIds(storage, ["location", "camera"]);
    assert.deepEqual(merged, ["camera", "location"]);
    assert.equal(store.get(PERMISSION_ONBOARDING_STORAGE_KEY), JSON.stringify(["camera", "location"]));

    const noop = await recordPromptedPermissionIds(storage, []);
    assert.deepEqual(noop, []);
  });
});
