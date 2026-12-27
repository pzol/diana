import { recordErrorLog } from "./client";

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;

type ErrorUtilsLike = {
  getGlobalHandler?: () => GlobalErrorHandler | undefined;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
};

type HermesInternalLike = {
  enablePromiseRejectionTracker?: (opts: {
    allRejections?: boolean;
    onUnhandled?: (id: number, error: unknown) => void;
    onHandled?: (id: number) => void;
  }) => void;
  disablePromiseRejectionTracker?: () => void;
};

/**
 * Hooks React Native's `ErrorUtils` global handler (preserving and delegating to the previous handler),
 * Hermes native promise rejection tracking, and web `error` + `unhandledrejection` listeners.
 * Returns an idempotent cleanup function.
 */
export function installGlobalErrorHandlers(): () => void {
  const cleanups: (() => void)[] = [];

  const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (typeof errorUtils?.getGlobalHandler === "function" && typeof errorUtils?.setGlobalHandler === "function") {
    const previousHandler = errorUtils.getGlobalHandler();
    const wrappedHandler: GlobalErrorHandler = (error, isFatal) => {
      try {
        recordErrorLog(error, { isFatal: Boolean(isFatal) });
      } catch {
        // Never throw from a global error handler.
      }
      previousHandler?.(error, isFatal);
    };
    errorUtils.setGlobalHandler(wrappedHandler);
    cleanups.push(() => {
      try {
        if (errorUtils.getGlobalHandler?.() === wrappedHandler && previousHandler) {
          errorUtils.setGlobalHandler?.(previousHandler);
        }
      } catch {
        // Ignore teardown failures.
      }
    });
  }

  const hermes = (globalThis as { HermesInternal?: HermesInternalLike }).HermesInternal;
  if (typeof hermes?.enablePromiseRejectionTracker === "function") {
    try {
      hermes.enablePromiseRejectionTracker({
        allRejections: true,
        onUnhandled: (_id, err) => {
          try {
            recordErrorLog(err ?? new Error("Unhandled promise rejection"), { isFatal: false });
          } catch {
            // Never throw from a global error handler.
          }
        },
      });
      cleanups.push(() => {
        try {
          hermes.disablePromiseRejectionTracker?.();
        } catch {
          // Ignore teardown failures.
        }
      });
    } catch {
      // Ignore tracker setup failures on unsupported engines.
    }
  }

  if (typeof globalThis.addEventListener === "function" && typeof globalThis.removeEventListener === "function") {
    const onUnhandledRejection = (event: unknown) => {
      const reason =
        typeof event === "object" && event !== null && "reason" in event
          ? (event as { reason?: unknown }).reason
          : event;
      try {
        recordErrorLog(reason ?? new Error("Unhandled promise rejection"), { isFatal: false });
      } catch {
        // Never throw from a global error handler.
      }
    };
    const onWindowError = (event: unknown) => {
      let err: unknown = event;
      if (typeof event === "object" && event !== null) {
        const rec = event as { error?: unknown; message?: unknown };
        err = rec.error ?? (typeof rec.message === "string" && rec.message ? new Error(rec.message) : event);
      }
      try {
        recordErrorLog(err ?? new Error("Uncaught error"), { isFatal: false });
      } catch {
        // Never throw from a global error handler.
      }
    };
    globalThis.addEventListener("unhandledrejection", onUnhandledRejection);
    globalThis.addEventListener("error", onWindowError);
    cleanups.push(() => {
      try {
        globalThis.removeEventListener("unhandledrejection", onUnhandledRejection);
        globalThis.removeEventListener("error", onWindowError);
      } catch {
        // Ignore teardown failures.
      }
    });
  }

  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    for (const fn of cleanups) {
      fn();
    }
  };
}
