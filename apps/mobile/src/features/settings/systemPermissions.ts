import { Camera } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { Linking, Platform } from "react-native";
import { getMissingHealthPermissionLabels } from "@/lib/healthConnectState";
import {
  getHealthConnectStatus,
  openHealthConnectSettings,
  requestAndSyncHealthConnect,
} from "@/lib/healthConnectSync";
import {
  getExactAlarmPermissionStatus,
  getNotificationPermissionStatus,
  requestExactAlarmPermission,
  requestNotificationPermission,
} from "@/lib/localReminders";
import { DEFAULT_HEALTH_CONNECT_SYNC_DAYS } from "@/lib/weightSync";
import {
  getSpeechPermissions,
  isSpeechRecognitionSupported,
  requestSpeechPermissions,
} from "../../../modules/diana-speech";
import {
  mapExpoPermissionStatus,
  resolvePermissionAction,
  type SystemPermissionId,
  type SystemPermissionItem,
  type SystemPermissionStatus,
} from "./systemPermissionsCore";

const canOpenSettings = Platform.OS !== "web";

async function probeCameraPermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "camera" as const,
    title: "Camera",
    description: "Barcodes, nutrition label OCR, and AI meal photos",
  };
  try {
    const perm = await Camera.getCameraPermissionsAsync();
    const mapped = mapExpoPermissionStatus(perm.status, perm.granted, perm.canAskAgain);
    return {
      ...base,
      status: mapped.status,
      canAskAgain: mapped.canAskAgain,
      action: resolvePermissionAction(mapped.status, mapped.canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probePhotoLibraryPermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "photos" as const,
    title: "Photo Library",
    description: "Picking meal photos from your gallery",
  };
  try {
    const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
    const mapped = mapExpoPermissionStatus(perm.status, perm.granted, perm.canAskAgain, perm.accessPrivileges);
    return {
      ...base,
      status: mapped.status,
      detail: mapped.status === "partial" ? "Limited photo library access" : undefined,
      canAskAgain: mapped.canAskAgain,
      action: resolvePermissionAction(mapped.status, mapped.canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probeMicrophonePermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "microphone" as const,
    title: "Microphone & Speech Recognition",
    description: "Voice dictation for food search and AI notes",
  };
  if (!isSpeechRecognitionSupported()) {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
  try {
    const perm = await getSpeechPermissions();
    const mapped = mapExpoPermissionStatus(undefined, perm.granted, perm.canAskAgain);
    return {
      ...base,
      status: mapped.status,
      canAskAgain: mapped.canAskAgain,
      action: resolvePermissionAction(mapped.status, mapped.canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probeLocationPermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "location" as const,
    title: "Location (When In Use)",
    description: "Tagging restaurants and places when logging food",
  };
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    const mapped = mapExpoPermissionStatus(perm.status, perm.granted, perm.canAskAgain);
    return {
      ...base,
      status: mapped.status,
      canAskAgain: mapped.canAskAgain,
      action: resolvePermissionAction(mapped.status, mapped.canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probeNotificationsPermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "notifications" as const,
    title: "Notifications",
    description: "Meal, weigh-in, and weekly review reminders",
  };
  try {
    const raw = await getNotificationPermissionStatus();
    let status: SystemPermissionStatus;
    let canAskAgain: boolean;
    switch (raw) {
      case "granted":
        status = "granted";
        canAskAgain = true;
        break;
      case "undetermined":
        status = "missing";
        canAskAgain = true;
        break;
      case "denied":
        status = "denied";
        canAskAgain = false;
        break;
      case "unavailable":
        status = "unavailable";
        canAskAgain = false;
        break;
    }
    return {
      ...base,
      status,
      canAskAgain,
      action: resolvePermissionAction(status, canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probeExactAlarmsPermission(): Promise<SystemPermissionItem> {
  const base = {
    id: "exact_alarms" as const,
    title: "Exact Alarms",
    description: "Android 12+ on-time reminder delivery",
  };
  try {
    const raw = await getExactAlarmPermissionStatus();
    const status: SystemPermissionStatus = raw === "granted" ? "granted" : "missing";
    const canAskAgain = true;
    return {
      ...base,
      status,
      canAskAgain,
      action: resolvePermissionAction(status, canAskAgain, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

async function probeHealthPermission(): Promise<SystemPermissionItem> {
  const isIos = Platform.OS === "ios";
  const base = {
    id: "health" as const,
    title: isIos ? "Apple Health" : "Health Connect",
    description: "Weight, body composition, steps, and active calories",
  };
  try {
    const hcStatus = await getHealthConnectStatus();
    if (hcStatus.isSupportedPlatform && hcStatus.moduleAvailable && hcStatus.sdkStatus === "update_required") {
      return {
        ...base,
        status: "missing",
        detail: "Health Connect update required",
        canAskAgain: false,
        action: resolvePermissionAction("missing", false, canOpenSettings),
      };
    }

    if (!hcStatus.isSupportedPlatform || !hcStatus.moduleAvailable || hcStatus.sdkStatus !== "available") {
      return {
        ...base,
        status: "unavailable",
        canAskAgain: false,
        action: null,
      };
    }

    if (hcStatus.checkFailed) {
      return {
        ...base,
        status: "missing",
        canAskAgain: true,
        action: resolvePermissionAction("missing", true, canOpenSettings),
      };
    }

    const perms = hcStatus.permissions;
    const missingLabels = getMissingHealthPermissionLabels(hcStatus, isIos);
    const hasAnyGranted =
      perms.read ||
      (!isIos && perms.write) ||
      perms.readBodyFat ||
      perms.readLeanBodyMass ||
      perms.readSteps ||
      perms.readActiveCalories;

    if (missingLabels.length === 0) {
      return {
        ...base,
        status: "granted",
        canAskAgain: true,
        action: null,
      };
    }

    if (hasAnyGranted) {
      return {
        ...base,
        status: "partial",
        detail: `Missing: ${missingLabels.join(", ")}`,
        canAskAgain: true,
        action: resolvePermissionAction("partial", true, canOpenSettings),
      };
    }

    return {
      ...base,
      status: "missing",
      canAskAgain: true,
      action: resolvePermissionAction("missing", true, canOpenSettings),
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      canAskAgain: false,
      action: null,
    };
  }
}

function probeSystemPermissionById(id: SystemPermissionId): Promise<SystemPermissionItem> {
  switch (id) {
    case "camera":
      return probeCameraPermission();
    case "photos":
      return probePhotoLibraryPermission();
    case "microphone":
      return probeMicrophonePermission();
    case "location":
      return probeLocationPermission();
    case "notifications":
      return probeNotificationsPermission();
    case "exact_alarms":
      return probeExactAlarmsPermission();
    case "health":
      return probeHealthPermission();
  }
}

export async function loadAllSystemPermissions(): Promise<SystemPermissionItem[]> {
  const probes: Promise<SystemPermissionItem>[] = [
    probeCameraPermission(),
    probePhotoLibraryPermission(),
    probeMicrophonePermission(),
    probeLocationPermission(),
    probeNotificationsPermission(),
  ];

  if (Platform.OS === "android") {
    probes.push(probeExactAlarmsPermission());
  }

  if (Platform.OS === "android" || Platform.OS === "ios") {
    probes.push(probeHealthPermission());
  }

  return Promise.all(probes);
}

export async function probeSystemPermissions(ids: readonly SystemPermissionId[]): Promise<SystemPermissionItem[]> {
  return Promise.all(ids.map((id) => probeSystemPermissionById(id)));
}

async function openOsSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // Ignore if system settings cannot be opened on this platform.
  }
}

async function performSystemPermissionRequest(id: SystemPermissionId, openSettingsFallback: boolean): Promise<void> {
  switch (id) {
    case "camera":
      await Camera.requestCameraPermissionsAsync();
      return;
    case "photos":
      await ImagePicker.requestMediaLibraryPermissionsAsync();
      return;
    case "microphone":
      await requestSpeechPermissions();
      return;
    case "location":
      await Location.requestForegroundPermissionsAsync();
      return;
    case "notifications":
      await requestNotificationPermission();
      return;
    case "exact_alarms": {
      const res = await requestExactAlarmPermission();
      if (!res.ok && openSettingsFallback) {
        await openOsSettings();
      }
      return;
    }
    case "health": {
      await requestAndSyncHealthConnect(DEFAULT_HEALTH_CONNECT_SYNC_DAYS);
      if (openSettingsFallback) {
        const after = await getHealthConnectStatus();
        if (getMissingHealthPermissionLabels(after, after.isIos).length > 0) {
          const opened = await openHealthConnectSettings();
          if (!opened) {
            await openOsSettings();
          }
        }
      }
      return;
    }
  }
}

export async function requestSystemPermission(id: SystemPermissionId): Promise<SystemPermissionStatus> {
  try {
    await performSystemPermissionRequest(id, false);
  } catch {
    // Non-fatal: probe current status below.
  }
  const probed = await probeSystemPermissionById(id);
  return probed.status;
}

export async function handleSystemPermissionAction(item: SystemPermissionItem): Promise<void> {
  if (!item.action) return;

  if (item.action.kind === "settings") {
    if (item.id === "health") {
      const opened = await openHealthConnectSettings();
      if (opened) return;
    }
    await openOsSettings();
    return;
  }

  try {
    await performSystemPermissionRequest(item.id, true);
  } catch {
    // Non-fatal: caller refreshes permission statuses right after.
  }
}
