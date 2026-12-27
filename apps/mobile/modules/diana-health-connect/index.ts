import { requireOptionalNativeModule } from "expo";

export type HealthConnectSdkStatus = "available" | "unavailable" | "update_required";

export type HealthConnectPermissions = {
  read: boolean;
  write: boolean;
  readBodyFat: boolean;
  readLeanBodyMass: boolean;
  readSteps: boolean;
  readActiveCalories: boolean;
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

export type HealthConnectDailyStepsRecord = {
  date: string;
  steps: number;
};

export type HealthConnectDailyActiveCaloriesRecord = {
  date: string;
  activeKcal: number;
};

const EMPTY_PERMISSIONS: HealthConnectPermissions = {
  read: false,
  write: false,
  readBodyFat: false,
  readLeanBodyMass: false,
  readSteps: false,
  readActiveCalories: false,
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
  readDailyStepTotals?: (days: number) => Promise<HealthConnectDailyStepsRecord[]>;
  readDailyActiveCalories?: (days: number) => Promise<HealthConnectDailyActiveCaloriesRecord[]>;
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

function normalizePermissions(raw: Partial<HealthConnectPermissions> | null | undefined): HealthConnectPermissions {
  return {
    read: Boolean(raw?.read),
    write: Boolean(raw?.write),
    readBodyFat: Boolean(raw?.readBodyFat),
    readLeanBodyMass: Boolean(raw?.readLeanBodyMass),
    readSteps: Boolean(raw?.readSteps),
    readActiveCalories: Boolean(raw?.readActiveCalories),
  };
}

export async function hasWeightPermissions(): Promise<HealthConnectPermissions> {
  if (!nativeModule) return { ...EMPTY_PERMISSIONS };
  return normalizePermissions(await nativeModule.hasWeightPermissions());
}

export async function requestWeightPermissions(): Promise<HealthConnectPermissions> {
  if (!nativeModule) return { ...EMPTY_PERMISSIONS };
  return normalizePermissions(await nativeModule.requestWeightPermissions());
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

export async function readDailyStepTotals(days = 90): Promise<HealthConnectDailyStepsRecord[]> {
  if (!nativeModule || typeof nativeModule.readDailyStepTotals !== "function") return [];
  return nativeModule.readDailyStepTotals(days);
}

export async function readDailyActiveCalories(days = 90): Promise<HealthConnectDailyActiveCaloriesRecord[]> {
  if (!nativeModule || typeof nativeModule.readDailyActiveCalories !== "function") return [];
  return nativeModule.readDailyActiveCalories(days);
}
