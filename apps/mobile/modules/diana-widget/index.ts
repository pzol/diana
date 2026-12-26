import { requireOptionalNativeModule } from "expo";

type DianaWidgetNativeModule = {
  syncWidgetSnapshot(json: string): boolean;
  reloadWidgets(): boolean;
  isLiveActivitySupported?(): boolean;
  isLiveActivityActive?(): boolean;
  startLiveActivity?(json: string): Promise<boolean>;
  updateLiveActivity?(json: string): Promise<boolean>;
  endLiveActivity?(): Promise<boolean>;
};

const nativeModule = requireOptionalNativeModule<DianaWidgetNativeModule>("DianaWidget");

export function syncWidgetSnapshot(json: string): boolean {
  if (!nativeModule) return false;
  try {
    return nativeModule.syncWidgetSnapshot(json);
  } catch {
    return false;
  }
}

export function reloadWidgets(): boolean {
  if (!nativeModule) return false;
  try {
    return nativeModule.reloadWidgets();
  } catch {
    return false;
  }
}

export function isLiveActivitySupported(): boolean {
  if (!nativeModule?.isLiveActivitySupported) return false;
  try {
    return nativeModule.isLiveActivitySupported();
  } catch {
    return false;
  }
}

export function isLiveActivityActive(): boolean {
  if (!nativeModule?.isLiveActivityActive) return false;
  try {
    return nativeModule.isLiveActivityActive();
  } catch {
    return false;
  }
}

export async function startLiveActivity(json: string): Promise<boolean> {
  if (!nativeModule?.startLiveActivity) return false;
  try {
    return await nativeModule.startLiveActivity(json);
  } catch {
    return false;
  }
}

export async function updateLiveActivity(json: string): Promise<boolean> {
  if (!nativeModule?.updateLiveActivity) return false;
  try {
    return await nativeModule.updateLiveActivity(json);
  } catch {
    return false;
  }
}

export async function endLiveActivity(): Promise<boolean> {
  if (!nativeModule?.endLiveActivity) return false;
  try {
    return await nativeModule.endLiveActivity();
  } catch {
    return false;
  }
}
