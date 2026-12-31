import type { SystemPermissionId, SystemPermissionItem } from "@/features/settings/systemPermissionsCore";
import type { OnboardingOutcome } from "@/lib/onboardingState";
import type { IconName } from "@/ui/Icon";

export const PERMISSION_ONBOARDING_STORAGE_KEY = "diana.permissionOnboardingPrompted.v1";

export type PermissionOnboardingStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type GrantedPermissionCallbacks = {
  enableLogFoodLocation: () => void;
};

export type LaunchPromptPermissionConfig = {
  strategy: "launch_prompt";
  id: SystemPermissionId;
  title: string;
  description: string;
  privacyNote: string;
  enableLabel: string;
  icon: IconName;
};

export type OnDemandPermissionConfig = {
  strategy: "on_demand";
  id: SystemPermissionId;
  reason: string;
};

export type PermissionOnboardingConfig = LaunchPromptPermissionConfig | OnDemandPermissionConfig;

export const PERMISSION_ONBOARDING_REGISTRY: Record<SystemPermissionId, PermissionOnboardingConfig> = {
  location: {
    strategy: "launch_prompt",
    id: "location",
    title: "Location (When In Use)",
    description: "Automatically tag today's meals with the restaurant, cafe, or shop name on your Food Log.",
    privacyNote: "Foreground-only · Never shared with friends",
    enableLabel: "Enable Location Tagging",
    icon: "location",
  },
  camera: {
    strategy: "on_demand",
    id: "camera",
    reason: "Requested inline when scanning a barcode, nutrition label, or taking an AI meal photo.",
  },
  photos: {
    strategy: "on_demand",
    id: "photos",
    reason: "Requested inline when picking a meal photo from the photo library.",
  },
  microphone: {
    strategy: "on_demand",
    id: "microphone",
    reason: "Requested inline when starting voice dictation for food search or AI notes.",
  },
  notifications: {
    strategy: "on_demand",
    id: "notifications",
    reason: "Handled by Guided Onboarding Step 4 (Smart Reminders) and Reminders settings.",
  },
  exact_alarms: {
    strategy: "on_demand",
    id: "exact_alarms",
    reason: "Requested on Android when configuring exact-time reminders in Reminders settings.",
  },
  health: {
    strategy: "on_demand",
    id: "health",
    reason: "Handled by Guided Onboarding Step 4 and the dedicated Apple Health / Health Connect launch prompt.",
  },
};

function isKnownPermissionId(value: unknown): value is SystemPermissionId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PERMISSION_ONBOARDING_REGISTRY, value);
}

export function getLaunchPromptConfigs(
  registry: Record<SystemPermissionId, PermissionOnboardingConfig> = PERMISSION_ONBOARDING_REGISTRY,
): LaunchPromptPermissionConfig[] {
  return (Object.values(registry) as PermissionOnboardingConfig[]).filter(
    (entry): entry is LaunchPromptPermissionConfig => entry.strategy === "launch_prompt",
  );
}

export function getLaunchPromptPermissionIds(): SystemPermissionId[] {
  return getLaunchPromptConfigs().map((entry) => entry.id);
}

export function shouldStampPermissionsForOnboardingOutcome(outcome: OnboardingOutcome): boolean {
  return outcome === "completed" || outcome === "skipped";
}

export function shouldShowPermissionOnboardingSheet(input: {
  pendingCount: number;
  whatsNewSuppressed: boolean;
  addFoodModalVisible: boolean;
}): boolean {
  return input.pendingCount > 0 && !input.whatsNewSuppressed && !input.addFoodModalVisible;
}

export function activateGrantedPermission(id: SystemPermissionId, callbacks: GrantedPermissionCallbacks): void {
  switch (id) {
    case "location":
      callbacks.enableLogFoodLocation();
      return;
    case "camera":
    case "photos":
    case "microphone":
    case "notifications":
    case "exact_alarms":
    case "health":
      return;
    default: {
      const exhaustive: never = id;
      return exhaustive;
    }
  }
}

export function parsePromptedPermissionIds(raw: string | null): SystemPermissionId[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<SystemPermissionId>();
    const result: SystemPermissionId[] = [];
    for (const item of parsed) {
      if (isKnownPermissionId(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function mergePromptedPermissionIds(
  existing: readonly SystemPermissionId[],
  added: readonly SystemPermissionId[],
): SystemPermissionId[] {
  return [...new Set([...existing, ...added])];
}

export async function recordPromptedPermissionIds(
  storage: PermissionOnboardingStorage,
  idsToAdd: readonly SystemPermissionId[],
): Promise<SystemPermissionId[]> {
  if (idsToAdd.length === 0) return [];
  const existingRaw = await storage.getItem(PERMISSION_ONBOARDING_STORAGE_KEY).catch(() => null);
  const merged = mergePromptedPermissionIds(parsePromptedPermissionIds(existingRaw), idsToAdd);
  await storage.setItem(PERMISSION_ONBOARDING_STORAGE_KEY, JSON.stringify(merged)).catch(() => {});
  return merged;
}

export function selectPendingPermissionPrompts(
  probedItems: readonly SystemPermissionItem[],
  promptedIds: readonly SystemPermissionId[],
  registry: Record<SystemPermissionId, PermissionOnboardingConfig> = PERMISSION_ONBOARDING_REGISTRY,
): { pending: LaunchPromptPermissionConfig[]; autoSettleIds: SystemPermissionId[] } {
  const promptedSet = new Set(promptedIds);
  const probedById = new Map<SystemPermissionId, SystemPermissionItem>();
  for (const item of probedItems) {
    probedById.set(item.id, item);
  }

  const pending: LaunchPromptPermissionConfig[] = [];
  const autoSettleIds: SystemPermissionId[] = [];

  for (const config of getLaunchPromptConfigs(registry)) {
    if (promptedSet.has(config.id)) continue;
    const probed = probedById.get(config.id);
    if (!probed) continue;

    if (probed.status === "missing" && probed.canAskAgain) {
      pending.push(config);
    } else {
      autoSettleIds.push(config.id);
    }
  }

  return { pending, autoSettleIds };
}
