import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDictationSessionController,
  extractDictationErrorCode,
  formatDictationError,
  mergeDictationTranscript,
  resolveDictationLocale,
  type DictationMergeMode,
  type DictationPermissionResult,
  type DictationPhase,
} from "./dictationHelpers";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe("mergeDictationTranscript", () => {
  it("replaces text and collapses whitespace in replace mode", () => {
    assert.equal(mergeDictationTranscript("old query", "  twaróg   półtłusty \n ", "replace"), "twaróg półtłusty");
  });

  it("preserves baseText in replace mode when transcript is empty or whitespace-only", () => {
    assert.equal(mergeDictationTranscript("kurczak", "", "replace"), "kurczak");
    assert.equal(mergeDictationTranscript("kurczak", "   \t\n ", "replace"), "kurczak");
    assert.equal(mergeDictationTranscript("kurczak długi", "", "replace", 7), "kurczak");
  });

  it("caps output to maxLength in replace mode", () => {
    assert.equal(mergeDictationTranscript("", "pierś z kurczaka", "replace", 10), "pierś z ku");
    assert.equal(mergeDictationTranscript("", "kurczak", "replace", 0), "kurczak");
    assert.equal(mergeDictationTranscript("", "kurczak", "replace", -5), "kurczak");
  });

  it("appends with a single space and trims trailing whitespace on baseText in append mode", () => {
    assert.equal(
      mergeDictationTranscript("grilled chicken   ", "  with   olive oil ", "append"),
      "grilled chicken with olive oil",
    );
  });

  it("returns normalized transcript when baseText is empty or whitespace-only in append mode", () => {
    assert.equal(mergeDictationTranscript("", "  no sugar  ", "append"), "no sugar");
    assert.equal(mergeDictationTranscript("   ", "no sugar", "append"), "no sugar");
  });

  it("preserves baseText in append mode when transcript is empty or whitespace-only", () => {
    assert.equal(mergeDictationTranscript("no sugar", "", "append"), "no sugar");
    assert.equal(mergeDictationTranscript("no sugar", "   ", "append"), "no sugar");
    assert.equal(mergeDictationTranscript("no sugar added", " ", "append", 8), "no sugar");
  });

  it("supports evolving partial-to-final updates without duplicating words", () => {
    const base = "180g chicken";
    const partial1 = mergeDictationTranscript(base, "cooked", "append");
    const partial2 = mergeDictationTranscript(base, "cooked in olive", "append");
    const final1 = mergeDictationTranscript(base, "cooked in olive oil", "append");

    assert.equal(partial1, "180g chicken cooked");
    assert.equal(partial2, "180g chicken cooked in olive");
    assert.equal(final1, "180g chicken cooked in olive oil");

    // Next utterance uses finalized text as new base
    const final2 = mergeDictationTranscript(final1, "no sugar", "append");
    assert.equal(final2, "180g chicken cooked in olive oil no sugar");
  });

  it("caps output to maxLength in append mode", () => {
    assert.equal(mergeDictationTranscript("olive oil", "and lemon juice", "append", 15), "olive oil and l");
  });
});

describe("resolveDictationLocale", () => {
  it("normalizes underscores to hyphens and accepts valid BCP-47 tags", () => {
    assert.equal(resolveDictationLocale("pl"), "pl");
    assert.equal(resolveDictationLocale("pl_PL"), "pl-PL");
    assert.equal(resolveDictationLocale(" en_US "), "en-US");
    assert.equal(resolveDictationLocale("zh-Hans-CN"), "zh-Hans-CN");
    assert.equal(resolveDictationLocale("es-419"), "es-419");
    assert.equal(resolveDictationLocale("en-US-u-hc-h23"), "en-US");
  });

  it("returns undefined for invalid or empty locale candidates", () => {
    assert.equal(resolveDictationLocale(""), undefined);
    assert.equal(resolveDictationLocale("   "), undefined);
    assert.equal(resolveDictationLocale("C"), undefined);
    assert.equal(resolveDictationLocale("POSIX"), undefined);
    assert.equal(resolveDictationLocale("123"), undefined);
    assert.equal(resolveDictationLocale("pl--PL"), undefined);
    assert.equal(resolveDictationLocale("not a locale"), undefined);
    assert.equal(resolveDictationLocale("en_US.UTF-8"), undefined);
  });

  it("reads Intl locale when candidate is omitted or null", () => {
    const resolvedDefault = resolveDictationLocale();
    const resolvedNull = resolveDictationLocale(null);
    assert.equal(resolvedDefault, resolvedNull);
    if (resolvedDefault !== undefined) {
      assert.match(resolvedDefault, /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{4})?(?:-(?:[a-zA-Z]{2}|\d{3}))?/);
    }
  });
});

describe("extractDictationErrorCode", () => {
  it("prefers typed error.code over message", () => {
    assert.equal(extractDictationErrorCode({ code: "audio-capture", message: "network issue" }), "audio-capture");
    assert.equal(extractDictationErrorCode({ code: "  BUSY  " }), "busy");
  });

  it("extracts known codes from Error messages and strings", () => {
    assert.equal(extractDictationErrorCode(new Error("Recognizer failed: service-not-allowed")), "service-not-allowed");
    assert.equal(extractDictationErrorCode(new Error("language-not-supported on device")), "language-not-supported");
    assert.equal(
      extractDictationErrorCode(new Error("Speech recognition is not supported on this device.")),
      "unsupported",
    );
    assert.equal(extractDictationErrorCode("audio-capture failure"), "audio-capture");
  });

  it("defaults to unknown for unrecognized errors", () => {
    assert.equal(extractDictationErrorCode(new Error("something weird happened")), "unknown");
    assert.equal(extractDictationErrorCode(null), "unknown");
    assert.equal(extractDictationErrorCode(42), "unknown");
  });
});

describe("formatDictationError", () => {
  it("returns null for benign cancellations", () => {
    assert.equal(formatDictationError("aborted"), null);
    assert.equal(formatDictationError("cancelled"), null);
    assert.equal(formatDictationError("canceled"), null);
    assert.equal(formatDictationError("  CANCELLED "), null);
  });

  it("formats permission errors based on canAskAgain", () => {
    for (const code of ["not-allowed", "permission-denied"]) {
      assert.equal(formatDictationError(code), "Microphone permission is required for voice dictation.");
      assert.equal(formatDictationError(code, true), "Microphone permission is required for voice dictation.");
      assert.equal(formatDictationError(code, false), "Microphone permission denied. Enable it in system settings.");
    }
  });

  it("maps known speech recognition error codes to concise user messages", () => {
    assert.equal(formatDictationError("service-not-allowed"), "Speech recognition service is unavailable right now.");
    assert.equal(
      formatDictationError("language-not-supported"),
      "Speech recognition isn't available for your device language.",
    );
    assert.equal(formatDictationError("no-speech"), "Didn't catch that. Tap the mic and try again.");
    assert.equal(formatDictationError("audio-capture"), "Microphone unavailable right now.");
    assert.equal(formatDictationError("audio"), "Microphone unavailable right now.");
    assert.equal(formatDictationError("network"), "Speech recognition needs a connection right now.");
    assert.equal(formatDictationError("busy"), "Speech recognition is busy. Try again in a moment.");
    assert.equal(formatDictationError("unsupported"), "Voice dictation isn't available on this device.");
  });

  it("returns fallback message for unknown errors", () => {
    assert.equal(formatDictationError("something-else"), "Voice dictation stopped unexpectedly. Try again.");
    assert.equal(formatDictationError(""), "Voice dictation stopped unexpectedly. Try again.");
  });
});

describe("createDictationSessionController", () => {
  function setup(options?: {
    mode?: DictationMergeMode;
    initialValue?: string;
    maxLength?: number;
    requestPermissions?: () => Promise<DictationPermissionResult>;
    startNative?: () => Promise<void>;
  }) {
    let value = options?.initialValue ?? "";
    let disabled = false;
    let error: string | null = null;
    const phases: DictationPhase[] = [];
    let startCalls = 0;
    let stopCalls = 0;
    let abortCalls = 0;
    let hapticCalls = 0;

    const controller = createDictationSessionController({
      isSupported: () => true,
      isDisabled: () => disabled,
      getValue: () => value,
      getMode: () => options?.mode ?? "replace",
      getMaxLength: () => options?.maxLength,
      onChangeText: (next) => {
        value = next;
      },
      requestPermissions: options?.requestPermissions ?? (async () => ({ granted: true, canAskAgain: true })),
      startNative:
        options?.startNative ??
        (async () => {
          startCalls += 1;
        }),
      stopNative: async () => {
        stopCalls += 1;
      },
      abortNative: async () => {
        abortCalls += 1;
      },
      onPhaseChange: (p) => {
        phases.push(p);
      },
      onErrorChange: (e) => {
        error = e;
      },
      onStartHaptic: () => {
        hapticCalls += 1;
      },
    });

    return {
      controller,
      getValue: () => value,
      setValue: (next: string) => {
        value = next;
      },
      setDisabled: (next: boolean) => {
        disabled = next;
      },
      getError: () => error,
      phases,
      getCounts: () => ({ startCalls, stopCalls, abortCalls, hapticCalls }),
    };
  }

  it("aborts session on user edit/clear and ignores subsequent partial results", async () => {
    const h = setup({ mode: "replace", initialValue: "" });

    h.controller.toggle();
    await flushMicrotasks();
    h.controller.handleSpeechEvent({ type: "start" });
    assert.equal(h.controller.getPhase(), "listening");

    h.controller.handleSpeechEvent({ type: "result", transcript: "twaróg", isFinal: false });
    assert.equal(h.getValue(), "twaróg");

    // User types or clears the field mid-dictation
    h.controller.handleUserEdit();
    h.setValue("jogurt");
    assert.equal(h.controller.getPhase(), "idle");
    assert.equal(h.getCounts().abortCalls, 1);

    // Late partial/final events from the aborted session must be ignored
    h.controller.handleSpeechEvent({ type: "result", transcript: "twaróg półtłusty", isFinal: true });
    assert.equal(h.getValue(), "jogurt");
  });

  it("performs graceful stop on toggle while listening, keeping session alive for trailing final result", async () => {
    const h = setup({ mode: "append", initialValue: "chicken" });

    h.controller.toggle();
    await flushMicrotasks();
    h.controller.handleSpeechEvent({ type: "start" });
    assert.equal(h.controller.getPhase(), "listening");

    // User taps stop button -> transitions to stopping and calls stopNative (not abortNative)
    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "stopping");
    assert.equal(h.getCounts().stopCalls, 1);
    assert.equal(h.getCounts().abortCalls, 0);

    // Trailing final transcript still merges into value
    h.controller.handleSpeechEvent({ type: "result", transcript: "with olive oil", isFinal: true });
    assert.equal(h.getValue(), "chicken with olive oil");
    assert.equal(h.controller.getPhase(), "stopping");

    // End event returns session to idle
    h.controller.handleSpeechEvent({ type: "end" });
    assert.equal(h.controller.getPhase(), "idle");
  });

  it("surfaces formatted message when startNative rejects with a typed code", async () => {
    const h = setup({
      startNative: async () => {
        const err = new Error("Audio session busy") as Error & { code?: string };
        err.code = "audio-capture";
        throw err;
      },
    });

    h.controller.toggle();
    await flushMicrotasks();

    assert.equal(h.controller.getPhase(), "idle");
    assert.equal(h.getError(), "Microphone unavailable right now.");
  });

  it("prevents stale async start from hijacking or stopping a newer session across toggle -> abort -> toggle", async () => {
    const perm1 = createDeferred<DictationPermissionResult>();
    const perm2 = createDeferred<DictationPermissionResult>();
    let permCall = 0;
    let nativeStarts = 0;

    const h = setup({
      requestPermissions: () => {
        permCall += 1;
        return permCall === 1 ? perm1.promise : perm2.promise;
      },
      startNative: async () => {
        nativeStarts += 1;
      },
    });

    // Attempt 1 starts (pending permission)
    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "starting");

    // User aborts attempt 1
    h.controller.abort();
    assert.equal(h.controller.getPhase(), "idle");
    assert.equal(h.getCounts().abortCalls, 1);

    // Attempt 2 starts (pending permission)
    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "starting");

    // Now stale permission 1 resolves — must NOT call startNative or abortNative!
    perm1.resolve({ granted: true, canAskAgain: true });
    await flushMicrotasks();
    assert.equal(nativeStarts, 0);
    assert.equal(h.getCounts().abortCalls, 1);
    assert.equal(h.controller.getPhase(), "starting");

    // Now permission 2 resolves — attempt 2 starts cleanly
    perm2.resolve({ granted: true, canAskAgain: true });
    await flushMicrotasks();
    assert.equal(nativeStarts, 1);
    assert.equal(h.controller.getPhase(), "listening");
    assert.equal(h.getCounts().abortCalls, 1);
  });

  it("formats permission denied with canAskAgain false vs true", async () => {
    const hPermanent = setup({
      requestPermissions: async () => ({ granted: false, canAskAgain: false }),
    });
    hPermanent.controller.toggle();
    await flushMicrotasks();
    assert.equal(hPermanent.controller.getPhase(), "idle");
    assert.equal(hPermanent.getError(), "Microphone permission denied. Enable it in system settings.");

    const hAskAgain = setup({
      requestPermissions: async () => ({ granted: false, canAskAgain: true }),
    });
    hAskAgain.controller.toggle();
    await flushMicrotasks();
    assert.equal(hAskAgain.controller.getPhase(), "idle");
    assert.equal(hAskAgain.getError(), "Microphone permission is required for voice dictation.");
  });

  it("ignores delayed native end events from an aborted session while a new session is starting", async () => {
    const abortGate = createDeferred<void>();
    const perm2 = createDeferred<DictationPermissionResult>();
    let permCalls = 0;
    let startCalls = 0;
    let value = "photo 1";
    const phases: DictationPhase[] = [];

    const controller = createDictationSessionController({
      isSupported: () => true,
      isDisabled: () => false,
      getValue: () => value,
      getMode: () => "append",
      getMaxLength: () => undefined,
      onChangeText: (next) => {
        value = next;
      },
      requestPermissions: () => {
        permCalls += 1;
        return permCalls === 1 ? Promise.resolve({ granted: true, canAskAgain: true }) : perm2.promise;
      },
      startNative: async () => {
        startCalls += 1;
      },
      stopNative: async () => {},
      abortNative: () => abortGate.promise,
      onPhaseChange: (p) => phases.push(p),
      onErrorChange: () => {},
    });

    // Photo 1 starts and enters listening
    controller.toggle();
    await flushMicrotasks();
    assert.equal(controller.getPhase(), "listening");
    assert.equal(startCalls, 1);

    // Switch to photo 2: abort photo 1 and immediately start photo 2
    controller.abort();
    value = "";
    controller.toggle();
    assert.equal(controller.getPhase(), "starting");

    // Delayed native "end" from photo 1 arrives while photo 2 is starting — must be ignored!
    controller.handleSpeechEvent({ type: "end" });
    assert.equal(controller.getPhase(), "starting");

    // Photo 2 waits for photo 1's abortNative before starting native recording
    perm2.resolve({ granted: true, canAskAgain: true });
    await flushMicrotasks();
    assert.equal(startCalls, 1);

    abortGate.resolve();
    await flushMicrotasks(8);
    assert.equal(startCalls, 2);
    assert.equal(controller.getPhase(), "listening");

    // Photo 2 receives speech results cleanly
    controller.handleSpeechEvent({ type: "result", transcript: "olive oil", isFinal: true });
    assert.equal(value, "olive oil");
  });

  it("cancels a starting session and cleanly starts a new session on immediate switch", async () => {
    const perm1 = createDeferred<DictationPermissionResult>();
    const perm2 = createDeferred<DictationPermissionResult>();
    let permCalls = 0;
    let startCalls = 0;

    const h = setup({
      requestPermissions: () => {
        permCalls += 1;
        return permCalls === 1 ? perm1.promise : perm2.promise;
      },
      startNative: async () => {
        startCalls += 1;
      },
    });

    // Photo 1 is still starting (awaiting permission)
    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "starting");

    // Switch to photo 2: always abort then start photo 2
    h.controller.abort();
    assert.equal(h.controller.getPhase(), "idle");
    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "starting");

    perm1.resolve({ granted: true, canAskAgain: true });
    perm2.resolve({ granted: true, canAskAgain: true });
    await flushMicrotasks(8);

    assert.equal(startCalls, 1);
    assert.equal(h.controller.getPhase(), "listening");
  });

  it("does not abort while starting when AppState backgrounds for Android permission dialog", async () => {
    const perm = createDeferred<DictationPermissionResult>();

    const h = setup({
      requestPermissions: () => perm.promise,
    });

    h.controller.toggle();
    assert.equal(h.controller.getPhase(), "starting");

    // Android permission dialog pauses MainActivity and emits AppState "background"
    h.controller.handleAppBackground();
    assert.equal(h.controller.getPhase(), "starting");
    assert.equal(h.getCounts().abortCalls, 0);

    // User grants permission -> native recognition must still start
    perm.resolve({ granted: true, canAskAgain: true });
    await flushMicrotasks(8);
    assert.equal(h.getCounts().startCalls, 1);
    assert.equal(h.controller.getPhase(), "listening");

    // Backgrounding while actively listening still aborts cleanly
    h.controller.handleAppBackground();
    assert.equal(h.controller.getPhase(), "idle");
    assert.equal(h.getCounts().abortCalls, 1);
  });
});
