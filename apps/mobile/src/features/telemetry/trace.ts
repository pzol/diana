import { looksLikePii } from "@diana/contracts";

const UUID_SEG_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BARCODE_SEG_RE = /^\d{8,14}$/;
const NUMERIC_SEG_RE = /^\d+$/;
const LONG_HEX_SEG_RE = /^[0-9a-f]{16,}$/i;

export type RandomBytesFn = (length: number) => Uint8Array;

function defaultRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoObj = globalThis.crypto as { getRandomValues?: (arr: Uint8Array) => Uint8Array } | undefined;
  if (typeof cryptoObj?.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

function isAllZero(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

/** Generates a 32-character lowercase W3C trace ID (16 bytes, guaranteed non-zero). */
export function generateTraceId(randomBytes: RandomBytesFn = defaultRandomBytes): string {
  const bytes = randomBytes(16);
  if (isAllZero(bytes)) {
    bytes[15] = 1;
  }
  return bytesToHex(bytes);
}

/** Generates a 16-character lowercase W3C span ID (8 bytes, guaranteed non-zero). */
export function generateSpanId(randomBytes: RandomBytesFn = defaultRandomBytes): string {
  const bytes = randomBytes(8);
  if (isAllZero(bytes)) {
    bytes[7] = 1;
  }
  return bytesToHex(bytes);
}

/** Formats a W3C Trace Context `traceparent` header value. */
export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  return `00-${traceId.toLowerCase()}-${spanId.toLowerCase()}-${sampled ? "01" : "00"}`;
}

/**
 * Redacts dynamic identifiers (UUIDs, EAN/UPC barcodes, numeric IDs, hex IDs, PII)
 * and strips query strings / fragments from an API path or full URL.
 */
export function redactApiPath(rawPath: string): string {
  if (!rawPath) return "/";
  let path = rawPath.trim();

  // Strip scheme + authority if a full URL was passed.
  const schemeIdx = path.indexOf("://");
  if (schemeIdx !== -1) {
    const slashAfterHost = path.indexOf("/", schemeIdx + 3);
    path = slashAfterHost === -1 ? "/" : path.slice(slashAfterHost);
  }

  // Strip query string and hash fragment.
  const qIdx = path.indexOf("?");
  if (qIdx !== -1) path = path.slice(0, qIdx);
  const hIdx = path.indexOf("#");
  if (hIdx !== -1) path = path.slice(0, hIdx);

  if (!path.startsWith("/")) {
    path = `/${path}`;
  }

  const segments = path.split("/").map((seg) => {
    if (!seg) return "";
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      decoded = seg;
    }
    if (UUID_SEG_RE.test(decoded)) return ":id";
    if (BARCODE_SEG_RE.test(decoded)) return ":barcode";
    if (NUMERIC_SEG_RE.test(decoded)) return ":id";
    if (LONG_HEX_SEG_RE.test(decoded)) return ":id";
    if (looksLikePii(decoded)) return ":redacted";
    return seg;
  });

  const joined = segments.join("/").replace(/\/{2,}/g, "/");
  return joined || "/";
}
