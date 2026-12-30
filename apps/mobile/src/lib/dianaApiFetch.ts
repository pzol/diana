import {
  API_VERSION_UNSUPPORTED_CODE,
  API_VERSION_UNSUPPORTED_MESSAGE,
  DIANA_API_VERSION_HEADER,
  DIANA_MIN_API_VERSION,
  DIANA_REQUIRED_API_VERSION_HEADER,
  isApiVersionUnsupported,
  parseApiVersionHeader,
} from "@diana/contracts";

export class ApiVersionUnsupportedError extends Error {
  readonly code = API_VERSION_UNSUPPORTED_CODE;
  readonly status = 426;
  readonly requiredApiVersion: number;
  readonly serverApiVersion: number | null;

  constructor(params: { requiredApiVersion: number; serverApiVersion: number | null; message?: string }) {
    super(params.message?.trim() || API_VERSION_UNSUPPORTED_MESSAGE);
    this.name = "ApiVersionUnsupportedError";
    this.requiredApiVersion = params.requiredApiVersion;
    this.serverApiVersion = params.serverApiVersion;
  }
}

export function isApiVersionUnsupportedError(err: unknown): err is ApiVersionUnsupportedError {
  return (
    err instanceof ApiVersionUnsupportedError ||
    (err instanceof Error && "code" in err && (err as { code?: unknown }).code === API_VERSION_UNSUPPORTED_CODE)
  );
}

export type DianaApiFetchInit = RequestInit & {
  requiredApiVersion?: number;
  fetchImpl?: typeof fetch;
  /** Override web detection (defaults to `typeof document !== "undefined"`). */
  isWeb?: boolean;
};

function mergeRequiredApiVersionHeader(headers: HeadersInit | undefined, requiredApiVersion: number): HeadersInit {
  const versionValue = String(requiredApiVersion);
  const headerLower = DIANA_REQUIRED_API_VERSION_HEADER.toLowerCase();

  if (headers instanceof Headers) {
    const next = new Headers(headers);
    next.set(DIANA_REQUIRED_API_VERSION_HEADER, versionValue);
    return next;
  }

  if (Array.isArray(headers)) {
    const filtered = headers.filter(([key]) => key.toLowerCase() !== headerLower);
    return [...filtered, [DIANA_REQUIRED_API_VERSION_HEADER, versionValue]];
  }

  const next: Record<string, string> = {};
  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== headerLower) {
        next[key] = value;
      }
    }
  }
  next[DIANA_REQUIRED_API_VERSION_HEADER] = versionValue;
  return next;
}

async function tryReadUnsupportedErrorMessage(res: Response): Promise<string | undefined> {
  if (typeof res.text !== "function") {
    return undefined;
  }
  try {
    const text = (await res.text()).trim();
    if (!text) return undefined;
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return undefined;
    }
    const record = parsed as Record<string, unknown>;
    return typeof record.error === "string" && record.error.trim() ? record.error.trim() : undefined;
  } catch {
    return undefined;
  }
}

export async function dianaApiFetch(input: RequestInfo | URL, init?: DianaApiFetchInit): Promise<Response> {
  const {
    requiredApiVersion = DIANA_MIN_API_VERSION,
    fetchImpl,
    isWeb = typeof document !== "undefined",
    headers,
    ...restInit
  } = init ?? {};

  // On web, omit the custom header for baseline v1 calls so simple GETs avoid extra CORS
  // preflights and remain compatible with older API deployments that do not allow the header yet.
  const shouldSendHeader = !isWeb || requiredApiVersion > DIANA_MIN_API_VERSION;
  const fetchInit: RequestInit = {
    ...restInit,
    ...(shouldSendHeader
      ? { headers: mergeRequiredApiVersionHeader(headers, requiredApiVersion) }
      : headers !== undefined
        ? { headers }
        : {}),
  };

  const fetchFn = fetchImpl ?? fetch;
  const res = await fetchFn(input, fetchInit);
  const serverApiVersion = parseApiVersionHeader(res.headers?.get?.(DIANA_API_VERSION_HEADER));

  if (res.status === 426) {
    const message = await tryReadUnsupportedErrorMessage(typeof res.clone === "function" ? res.clone() : res);
    throw new ApiVersionUnsupportedError({
      requiredApiVersion,
      serverApiVersion,
      message,
    });
  }

  if (isApiVersionUnsupported(requiredApiVersion, serverApiVersion)) {
    throw new ApiVersionUnsupportedError({
      requiredApiVersion,
      serverApiVersion,
    });
  }

  return res;
}
