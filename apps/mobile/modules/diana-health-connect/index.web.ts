import type {
  HealthConnectBodyFatRecord,
  HealthConnectDailyActiveCaloriesRecord,
  HealthConnectDailyStepsRecord,
  HealthConnectLeanBodyMassRecord,
  HealthConnectPermissions,
  HealthConnectSdkStatus,
  HealthConnectWeightRecord,
} from "./index";

export type {
  HealthConnectBodyFatRecord,
  HealthConnectDailyActiveCaloriesRecord,
  HealthConnectDailyStepsRecord,
  HealthConnectLeanBodyMassRecord,
  HealthConnectPermissions,
  HealthConnectSdkStatus,
  HealthConnectWeightRecord,
};

export function isHealthConnectModuleAvailable(): boolean {
  return false;
}

export async function getSdkStatus(): Promise<HealthConnectSdkStatus> {
  return "unavailable";
}

export async function hasWeightPermissions(): Promise<HealthConnectPermissions> {
  return {
    read: false,
    write: false,
    readBodyFat: false,
    readLeanBodyMass: false,
    readSteps: false,
    readActiveCalories: false,
  };
}

export async function requestWeightPermissions(): Promise<HealthConnectPermissions> {
  return {
    read: false,
    write: false,
    readBodyFat: false,
    readLeanBodyMass: false,
    readSteps: false,
    readActiveCalories: false,
  };
}

export async function openHealthConnectSettings(): Promise<boolean> {
  return false;
}

export async function readWeightRecords(_days = 30): Promise<HealthConnectWeightRecord[]> {
  return [];
}

export async function writeWeightRecord(
  _weightKg: number,
  _recordedAtIso?: string,
): Promise<HealthConnectWeightRecord | null> {
  return null;
}

export async function readBodyFatRecords(_days = 30): Promise<HealthConnectBodyFatRecord[]> {
  return [];
}

export async function readLeanBodyMassRecords(_days = 30): Promise<HealthConnectLeanBodyMassRecord[]> {
  return [];
}

export async function readDailyStepTotals(_days = 90): Promise<HealthConnectDailyStepsRecord[]> {
  return [];
}

export async function readDailyActiveCalories(_days = 90): Promise<HealthConnectDailyActiveCaloriesRecord[]> {
  return [];
}
