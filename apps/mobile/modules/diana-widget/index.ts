import { requireOptionalNativeModule } from "expo";

type DianaWidgetNativeModule = {
  syncWidgetSnapshot(json: string): boolean;
  reloadWidgets(): boolean;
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
