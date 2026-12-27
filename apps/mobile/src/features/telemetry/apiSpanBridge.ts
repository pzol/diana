import type { ApiSpanHandle } from "./core";

export type ApiSpanStarter = (
  method: string,
  rawPath: string,
  opts?: { screenId?: string; detached?: boolean },
) => ApiSpanHandle;

const NOOP_SPAN_HANDLE: ApiSpanHandle = {
  traceId: null,
  spanId: null,
  traceparent: null,
  end: () => {},
};

let registeredStarter: ApiSpanStarter | null = null;

export function registerApiSpanStarter(starter: ApiSpanStarter): void {
  registeredStarter = starter;
}

export function startBridgedApiSpan(
  method: string,
  rawPath: string,
  opts?: { screenId?: string; detached?: boolean },
): ApiSpanHandle {
  if (!registeredStarter) return NOOP_SPAN_HANDLE;
  return registeredStarter(method, rawPath, opts);
}
