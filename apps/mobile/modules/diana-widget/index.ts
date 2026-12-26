import { requireOptionalNativeModule } from "expo";

type DianaWidgetNativeModule = {
  syncWidgetSnapshot(json: string): boolean;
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
