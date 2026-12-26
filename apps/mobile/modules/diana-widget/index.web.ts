export function syncWidgetSnapshot(_json: string): boolean {
  return false;
}

export function reloadWidgets(): boolean {
  return false;
}

export function isLiveActivitySupported(): boolean {
  return false;
}

export function isLiveActivityActive(): boolean {
  return false;
}

export async function startLiveActivity(_json: string): Promise<boolean> {
  return false;
}

export async function updateLiveActivity(_json: string): Promise<boolean> {
  return false;
}

export async function endLiveActivity(): Promise<boolean> {
  return false;
}
