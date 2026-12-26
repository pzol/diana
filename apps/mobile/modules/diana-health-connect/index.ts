import { requireOptionalNativeModule } from "expo";

export type HealthConnectSdkStatus = "available" | "unavailable" | "update_required";

export type HealthConnectPermissions = {
  read: boolean;
  write: boolean;
  readBodyFat: boolean;
  readLeanBodyMass: boolean;
};

export type HealthConnectWeightRecord = {
  id: string;
  date: string;
  recordedAt: string;
  weightKg: number;
};

export type HealthConnectBodyFatRecord = {
  id: string;
  date: string;
  recordedAt: string;
  percentage: number;
};

export type HealthConnectLeanBodyMassRecord = {
  id: string;
  date: string;
  recordedAt: string;
  massKg: number;
};

const EMPTY_PERMISSIONS: HealthConnectPermissions = {
  read: false,
  write: false,
  readBodyFat: false,
  readLeanBodyMass: false,
};

type DianaHealthConnectNativeModule = {
  getSdkStatus(): Promise<HealthConnectSdkStatus>;
  hasWeightPermissions(): Promise<HealthConnectPermissions>;
  requestWeightPermissions(): Promise<HealthConnectPermissions>;
  openHealthConnectSettings(): Promise<boolean>;
  readWeightRecords(days: number): Promise<HealthConnectWeightRecord[]>;
  writeWeightRecord(weightKg: number, recordedAtIso: string | null): Promise<HealthConnectWeightRecord>;
  readBodyFatRecords(days: number): Promise<HealthConnectBodyFatRecord[]>;
  readLeanBodyMassRecords(days: number): Promise<HealthConnectLeanBodyMassRecord[]>;
};

const nativeModule = requireOptionalNativeModule<DianaHealthConnectNativeModule>("DianaHealthConnect");

export function isHealthConnectModuleAvailable(): boolean {
  return nativeModule !== null;
}

export async function getSdkStatus(): Promise<HealthConnectSdkStatus> {
  if (!nativeModule) return "unavailable";
  try {
    return await nativeModule.getSdkStatus();
  } catch {
    return "unavailable";
  }
}

export async function hasWeightPermissions(): Promise<HealthConnectPermissions> {
  if (!nativeModule) return { ...EMPTY_PERMISSIONS };
  const raw = await nativeModule.hasWeightPermissions();
  return {
    read: Boolean(raw.read),
    write: Boolean(raw.write),
    readBodyFat: Boolean(raw.readBodyFat),
    readLeanBodyMass: Boolean(raw.readLeanBodyMass),
  };
}

export async function requestWeightPermissions(): Promise<HealthConnectPermissions> {
  if (!nativeModule) return { ...EMPTY_PERMISSIONS };
  try {
    const raw = await nativeModule.requestWeightPermissions();
    return {
      read: Boolean(raw.read),
      write: Boolean(raw.write),
      readBodyFat: Boolean(raw.readBodyFat),
      readLeanBodyMass: Boolean(raw.readLeanBodyMass),
    };
  } catch {
    return { ...EMPTY_PERMISSIONS };
  }
}

export async function openHealthConnectSettings(): Promise<boolean> {
  if (!nativeModule) return false;
  try {
    return await nativeModule.openHealthConnectSettings();
  } catch {
    return false;
  }
}

/**
 * Reads weight records from Health Connect. Errors (e.g. SecurityException when
 * permission is revoked mid-session or rate limits) are propagated so callers
 * can surface a real sync error instead of treating a failed read as empty.
 */
export async function readWeightRecords(days = 30): Promise<HealthConnectWeightRecord[]> {
  if (!nativeModule) return [];
  return nativeModule.readWeightRecords(days);
}

export async function writeWeightRecord(
  weightKg: number,
  recordedAtIso?: string,
): Promise<HealthConnectWeightRecord | null> {
  if (!nativeModule) return null;
  try {
    return await nativeModule.writeWeightRecord(weightKg, recordedAtIso ?? null);
  } catch {
    return null;
  }
}

export async function readBodyFatRecords(days = 30): Promise<HealthConnectBodyFatRecord[]> {
  if (!nativeModule) return [];
  return nativeModule.readBodyFatRecords(days);
}

export async function readLeanBodyMassRecords(days = 30): Promise<HealthConnectLeanBodyMassRecord[]> {
  if (!nativeModule) return [];
  return nativeModule.readLeanBodyMassRecords(days);
}
