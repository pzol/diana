export type DictationMergeMode = "append" | "replace";

export type DictationPhase = "idle" | "starting" | "listening" | "stopping";

export type DictationSpeechEvent =
  | { type: "start" }
  | { type: "result"; transcript: string; isFinal: boolean }
  | { type: "end" }
  | { type: "error"; code: string; message?: string };

export type DictationPermissionResult = {
  granted: boolean;
  canAskAgain: boolean;
};

export type DictationSessionDeps = {
  isSupported: () => boolean;
  isDisabled: () => boolean;
  getValue: () => string;
  getMode: () => DictationMergeMode;
  getMaxLength: () => number | undefined;
  onChangeText: (next: string) => void;
  requestPermissions: () => Promise<DictationPermissionResult>;
  startNative: () => Promise<void>;
  stopNative: () => Promise<void>;
  abortNative: () => Promise<void>;
  onPhaseChange: (phase: DictationPhase) => void;
  onErrorChange: (error: string | null) => void;
  onStartHaptic?: () => void;
};

export type DictationSessionController = {
  getPhase: () => DictationPhase;
  toggle: () => void;
  abort: () => void;
  handleAppBackground: () => void;
  handleUserEdit: () => void;
  clearError: () => void;
  handleSpeechEvent: (event: DictationSpeechEvent) => void;
};

const BCP47_LOCALE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{4})?(?:-(?:[a-zA-Z]{2}|\d{3}))?(?:-[a-zA-Z0-9]{5,8})*$/;

const KNOWN_ERROR_CODES = [
  "service-not-allowed",
  "language-not-supported",
  "permission-denied",
  "not-allowed",
  "audio-capture",
  "no-speech",
  "unsupported",
  "cancelled",
  "canceled",
  "aborted",
  "network",
  "busy",
] as const;

function capLength(text: string, maxLength?: number): string {
  if (typeof maxLength === "number" && Number.isFinite(maxLength) && maxLength > 0) {
    return text.slice(0, Math.floor(maxLength));
  }
  return text;
}

export function mergeDictationTranscript(
  baseText: string,
  transcript: string,
  mode: DictationMergeMode,
  maxLength?: number,
): string {
  const normalized = transcript.replace(/\s+/g, " ").trim();

  switch (mode) {
    case "replace": {
      if (normalized.length === 0) {
        return capLength(baseText, maxLength);
      }
      return capLength(normalized, maxLength);
    }
    case "append": {
      if (normalized.length === 0) {
        return capLength(baseText, maxLength);
      }
      if (baseText.trim().length === 0) {
        return capLength(normalized, maxLength);
      }
      return capLength(`${baseText.trimEnd()} ${normalized}`, maxLength);
    }
  }
}

export function resolveDictationLocale(candidate?: string | null): string | undefined {
  let raw = candidate;
  if (raw === undefined || raw === null) {
    try {
      raw = Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      return undefined;
    }
  }

  const normalized = raw.trim().replace(/_/g, "-");
  if (normalized.length === 0) {
    return undefined;
  }

  // Strip Unicode locale extensions (e.g. "en-US-u-hc-h23" -> "en-US") if present.
  const baseTag = normalized.split(/-u-/i)[0] ?? "";
  if (!BCP47_LOCALE_RE.test(baseTag)) {
    return undefined;
  }

  return baseTag;
}

export function extractDictationErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code.trim().length > 0) {
      return code.trim().toLowerCase();
    }
  }

  let message = "";
  if (err instanceof Error) {
    message = err.message;
  } else if (typeof err === "string") {
    message = err;
  } else if (err && typeof err === "object" && "message" in err) {
    const rawMessage = (err as { message?: unknown }).message;
    if (typeof rawMessage === "string") {
      message = rawMessage;
    }
  }

  const lower = message.trim().toLowerCase();
  if (lower.length > 0) {
    for (const known of KNOWN_ERROR_CODES) {
      if (lower.includes(known)) {
        return known;
      }
    }
    if (lower.includes("not supported")) {
      return "unsupported";
    }
  }

  return "unknown";
}

export function formatDictationError(code: string, canAskAgain?: boolean): string | null {
  const normalized = code.trim().toLowerCase();

  switch (normalized) {
    case "aborted":
    case "cancelled":
    case "canceled":
      return null;
    case "not-allowed":
    case "permission-denied":
      return canAskAgain === false
        ? "Microphone permission denied. Enable it in system settings."
        : "Microphone permission is required for voice dictation.";
    case "service-not-allowed":
      return "Speech recognition service is unavailable right now.";
    case "language-not-supported":
      return "Speech recognition isn't available for your device language.";
    case "no-speech":
      return "Didn't catch that. Tap the mic and try again.";
    case "audio-capture":
    case "audio":
      return "Microphone unavailable right now.";
    case "network":
      return "Speech recognition needs a connection right now.";
    case "busy":
      return "Speech recognition is busy. Try again in a moment.";
    case "unsupported":
      return "Voice dictation isn't available on this device.";
    default:
      return "Voice dictation stopped unexpectedly. Try again.";
  }
}

export function createDictationSessionController(deps: DictationSessionDeps): DictationSessionController {
  let phase: DictationPhase = "idle";
  let generation = 0;
  let nativeStartGeneration = 0;
  let pendingAbortPromise: Promise<void> | null = null;
  let baseText = "";

  const getPhase = (): DictationPhase => phase;

  const setPhase = (next: DictationPhase) => {
    if (phase === next) return;
    phase = next;
    deps.onPhaseChange(next);
  };

  const clearError = () => {
    deps.onErrorChange(null);
  };

  const abort = () => {
    const wasActive = phase !== "idle";
    generation += 1;
    setPhase("idle");
    if (wasActive) {
      const abortOp = deps
        .abortNative()
        .catch(() => {})
        .finally(() => {
          if (pendingAbortPromise === abortOp) {
            pendingAbortPromise = null;
          }
        });
      pendingAbortPromise = abortOp;
    }
  };

  const handleAppBackground = () => {
    // On Android, the system runtime permission dialog pauses the host activity
    // and emits AppState "background" while phase is still "starting". Only abort
    // once native listening/stopping has actually begun.
    if (phase === "listening" || phase === "stopping") {
      abort();
    }
  };

  const handleUserEdit = () => {
    deps.onErrorChange(null);
    if (phase !== "idle") {
      abort();
    }
  };

  const toggle = () => {
    if (phase === "listening") {
      setPhase("stopping");
      void deps.stopNative().catch(() => {});
      return;
    }
    if (phase === "starting" || phase === "stopping") {
      abort();
      return;
    }
    if (!deps.isSupported() || deps.isDisabled()) {
      return;
    }

    const gen = ++generation;
    baseText = deps.getValue();
    deps.onErrorChange(null);
    setPhase("starting");

    void (async () => {
      try {
        const permission = await deps.requestPermissions();
        if (gen !== generation || deps.isDisabled()) {
          if (gen === generation) {
            setPhase("idle");
          }
          return;
        }
        if (!permission.granted) {
          setPhase("idle");
          const formatted = formatDictationError("permission-denied", permission.canAskAgain);
          if (formatted) {
            deps.onErrorChange(formatted);
          }
          return;
        }

        if (pendingAbortPromise) {
          await pendingAbortPromise;
          if (gen !== generation || deps.isDisabled()) {
            if (gen === generation) {
              setPhase("idle");
            }
            return;
          }
        }

        deps.onStartHaptic?.();
        nativeStartGeneration = gen;
        await deps.startNative();

        if (gen !== generation) {
          if (getPhase() === "idle") {
            void deps.abortNative().catch(() => {});
          }
          return;
        }

        if (getPhase() === "starting") {
          setPhase("listening");
        }
      } catch (err) {
        if (gen !== generation) {
          return;
        }
        setPhase("idle");
        const formatted = formatDictationError(extractDictationErrorCode(err));
        if (formatted) {
          deps.onErrorChange(formatted);
        }
      }
    })();
  };

  const handleSpeechEvent = (event: DictationSpeechEvent) => {
    if (phase === "idle" || nativeStartGeneration !== generation) return;

    switch (event.type) {
      case "start":
        setPhase("listening");
        deps.onErrorChange(null);
        break;
      case "result": {
        const next = mergeDictationTranscript(baseText, event.transcript, deps.getMode(), deps.getMaxLength());
        deps.onChangeText(next);
        if (event.isFinal) {
          baseText = next;
        }
        break;
      }
      case "error": {
        const formatted = formatDictationError(event.code);
        if (formatted) {
          deps.onErrorChange(formatted);
        }
        setPhase("idle");
        break;
      }
      case "end":
        setPhase("idle");
        break;
    }
  };

  return {
    getPhase,
    toggle,
    abort,
    handleAppBackground,
    handleUserEdit,
    clearError,
    handleSpeechEvent,
  };
}
