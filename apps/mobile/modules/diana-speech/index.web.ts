import type { SpeechEvent, SpeechPermissionResult, StartSpeechOptions } from "./index";

export type { SpeechEvent, SpeechPermissionResult, StartSpeechOptions };

type WebSpeechRecognitionAlternative = {
  readonly transcript?: string;
};

type WebSpeechRecognitionResult = {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: WebSpeechRecognitionAlternative | undefined;
};

type WebSpeechRecognitionResultList = {
  readonly length: number;
  readonly [index: number]: WebSpeechRecognitionResult | undefined;
};

type WebSpeechRecognitionEvent = {
  readonly results?: WebSpeechRecognitionResultList;
};

type WebSpeechRecognitionErrorEvent = {
  readonly error?: string;
  readonly message?: string;
};

type WebSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: WebSpeechRecognitionEvent) => void) | null;
  onerror: ((event: WebSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type WebSpeechRecognitionConstructor = new () => WebSpeechRecognition;

type WebSpeechGlobal = {
  SpeechRecognition?: WebSpeechRecognitionConstructor;
  webkitSpeechRecognition?: WebSpeechRecognitionConstructor;
};

const listeners = new Set<(event: SpeechEvent) => void>();
let activeRecognition: WebSpeechRecognition | null = null;

function getSpeechRecognitionConstructor(): WebSpeechRecognitionConstructor | null {
  const g = globalThis as unknown as WebSpeechGlobal;
  if (typeof g.SpeechRecognition === "function") {
    return g.SpeechRecognition;
  }
  if (typeof g.webkitSpeechRecognition === "function") {
    return g.webkitSpeechRecognition;
  }
  return null;
}

function emitSpeechEvent(event: SpeechEvent): void {
  for (const listener of listeners) {
    listener(event);
  }
}

function clearHandlers(recognition: WebSpeechRecognition): void {
  recognition.onstart = null;
  recognition.onresult = null;
  recognition.onerror = null;
  recognition.onend = null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export async function getSpeechPermissions(): Promise<SpeechPermissionResult> {
  try {
    const permissions = globalThis.navigator?.permissions;
    if (!permissions || typeof permissions.query !== "function") {
      return { granted: false, canAskAgain: true };
    }
    const status = await permissions.query({ name: "microphone" as PermissionName });
    if (status.state === "granted") {
      return { granted: true, canAskAgain: true };
    }
    if (status.state === "denied") {
      return { granted: false, canAskAgain: false };
    }
    return { granted: false, canAskAgain: true };
  } catch {
    return { granted: false, canAskAgain: true };
  }
}

export async function requestSpeechPermissions(): Promise<SpeechPermissionResult> {
  if (!isSpeechRecognitionSupported()) {
    return { granted: false, canAskAgain: false };
  }
  return { granted: true, canAskAgain: true };
}

export async function startSpeechRecognition(options?: StartSpeechOptions): Promise<void> {
  const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
  if (!SpeechRecognitionCtor) {
    throw Object.assign(new Error("Speech recognition is not supported in this browser."), {
      code: "service-not-allowed",
    });
  }

  if (activeRecognition) {
    const previous = activeRecognition;
    activeRecognition = null;
    clearHandlers(previous);
    try {
      previous.abort();
    } catch {
      // Ignore errors when aborting a previous recognition session.
    }
  }

  const recognition = new SpeechRecognitionCtor();
  recognition.interimResults = true;
  recognition.continuous = false;

  const trimmedLocale = options?.locale?.trim();
  if (trimmedLocale) {
    recognition.lang = trimmedLocale;
  }

  activeRecognition = recognition;

  recognition.onstart = () => {
    if (activeRecognition !== recognition) return;
    emitSpeechEvent({ type: "start" });
  };

  recognition.onresult = (event) => {
    if (activeRecognition !== recognition) return;
    const results = event.results;
    if (!results || results.length === 0) return;

    const segments: string[] = [];
    let isFinal = false;
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const alternative = result?.[0];
      if (alternative?.transcript) {
        segments.push(alternative.transcript);
      }
      if (i === results.length - 1) {
        isFinal = Boolean(result?.isFinal);
      }
    }

    const transcript = segments.join("").trim();
    if (transcript.length > 0) {
      emitSpeechEvent({ type: "result", transcript, isFinal });
    }
  };

  recognition.onerror = (event) => {
    if (activeRecognition !== recognition) return;
    const code = typeof event.error === "string" && event.error.length > 0 ? event.error : "unknown";
    const message = typeof event.message === "string" && event.message.length > 0 ? event.message : undefined;
    emitSpeechEvent(message ? { type: "error", code, message } : { type: "error", code });
  };

  recognition.onend = () => {
    if (activeRecognition !== recognition) return;
    activeRecognition = null;
    clearHandlers(recognition);
    emitSpeechEvent({ type: "end" });
  };

  try {
    recognition.start();
  } catch (err) {
    if (activeRecognition === recognition) {
      activeRecognition = null;
      clearHandlers(recognition);
    }
    if (err instanceof Error) {
      const existingCode = (err as Error & { code?: unknown }).code;
      if (typeof existingCode !== "string" || existingCode.length === 0) {
        const code = err.name === "NotAllowedError" ? "not-allowed" : "audio-capture";
        throw Object.assign(err, { code });
      }
      throw err;
    }
    throw Object.assign(new Error("Failed to start speech recognition."), { code: "audio-capture" });
  }
}

export async function stopSpeechRecognition(): Promise<void> {
  if (!activeRecognition) return;
  const current = activeRecognition;
  try {
    current.stop();
  } catch {
    activeRecognition = null;
    clearHandlers(current);
    try {
      current.abort();
    } catch {
      // Ignore abort failures during fallback cleanup.
    }
    emitSpeechEvent({ type: "end" });
  }
}

export async function abortSpeechRecognition(): Promise<void> {
  if (!activeRecognition) return;
  const current = activeRecognition;
  activeRecognition = null;
  clearHandlers(current);
  try {
    current.abort();
  } catch {
    // Ignore abort failures during immediate teardown.
  }
  emitSpeechEvent({ type: "end" });
}

export function addSpeechEventListener(listener: (event: SpeechEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
