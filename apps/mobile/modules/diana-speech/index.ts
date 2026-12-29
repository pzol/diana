import { requireOptionalNativeModule } from "expo";

export type SpeechEvent =
  | { type: "start" }
  | { type: "result"; transcript: string; isFinal: boolean }
  | { type: "end" }
  | { type: "error"; code: string; message?: string };

export type SpeechPermissionResult = {
  granted: boolean;
  canAskAgain: boolean;
};

export type StartSpeechOptions = {
  locale?: string;
};

type RawSpeechEvent = {
  type?: unknown;
  transcript?: unknown;
  isFinal?: unknown;
  code?: unknown;
  message?: unknown;
};

type RawPermissionResult = {
  granted?: unknown;
  canAskAgain?: unknown;
};

type NativeSubscription = {
  remove(): void;
};

type DianaSpeechNativeModule = {
  isSupported?: () => boolean;
  getPermissions?: () => Promise<RawPermissionResult>;
  requestPermissions(): Promise<RawPermissionResult>;
  start(locale: string | null): Promise<void>;
  stop(): Promise<void>;
  abort(): Promise<void>;
  addListener(eventName: "onSpeechEvent", listener: (event: RawSpeechEvent) => void): NativeSubscription;
};

const nativeModule = requireOptionalNativeModule<DianaSpeechNativeModule>("DianaSpeech");

export function isSpeechRecognitionSupported(): boolean {
  if (!nativeModule) return false;
  try {
    return Boolean(nativeModule.isSupported?.());
  } catch {
    return false;
  }
}

export async function getSpeechPermissions(): Promise<SpeechPermissionResult> {
  if (!nativeModule || typeof nativeModule.getPermissions !== "function") {
    return { granted: false, canAskAgain: false };
  }
  const raw = await nativeModule.getPermissions();
  return {
    granted: Boolean(raw?.granted),
    canAskAgain: Boolean(raw?.canAskAgain),
  };
}

export async function requestSpeechPermissions(): Promise<SpeechPermissionResult> {
  if (!nativeModule) {
    return { granted: false, canAskAgain: false };
  }
  const raw = await nativeModule.requestPermissions();
  return {
    granted: Boolean(raw?.granted),
    canAskAgain: Boolean(raw?.canAskAgain),
  };
}

export async function startSpeechRecognition(options?: StartSpeechOptions): Promise<void> {
  if (!nativeModule) {
    throw Object.assign(new Error("Speech recognition is not supported on this device."), {
      code: "service-not-allowed",
    });
  }
  const trimmedLocale = options?.locale?.trim();
  await nativeModule.start(trimmedLocale && trimmedLocale.length > 0 ? trimmedLocale : null);
}

export async function stopSpeechRecognition(): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.stop();
}

export async function abortSpeechRecognition(): Promise<void> {
  if (!nativeModule) return;
  await nativeModule.abort();
}

function normalizeSpeechEvent(raw: RawSpeechEvent | null | undefined): SpeechEvent | null {
  if (!raw || typeof raw !== "object") return null;
  switch (raw.type) {
    case "start":
      return { type: "start" };
    case "end":
      return { type: "end" };
    case "result":
      return {
        type: "result",
        transcript: typeof raw.transcript === "string" ? raw.transcript : "",
        isFinal: Boolean(raw.isFinal),
      };
    case "error": {
      const code = typeof raw.code === "string" && raw.code.length > 0 ? raw.code : "unknown";
      const message = typeof raw.message === "string" && raw.message.length > 0 ? raw.message : undefined;
      return message ? { type: "error", code, message } : { type: "error", code };
    }
    default:
      return null;
  }
}

export function addSpeechEventListener(listener: (event: SpeechEvent) => void): () => void {
  if (!nativeModule) {
    return () => {};
  }
  const subscription = nativeModule.addListener("onSpeechEvent", (raw) => {
    const normalized = normalizeSpeechEvent(raw);
    if (normalized) {
      listener(normalized);
    }
  });
  return () => {
    subscription.remove();
  };
}
