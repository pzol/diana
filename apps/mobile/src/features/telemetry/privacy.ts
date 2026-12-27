import { looksLikePii, sanitizeTelemetryText, TELEMETRY_ATTR_ALLOWLIST, type OtlpKeyValue } from "@diana/contracts";

export const TELEMETRY_ERROR_BODY_MAX_CHARS = 512;
const ERROR_TYPE_MAX_CHARS = 80;

function scrubText(raw: string): string {
  const cleaned = sanitizeTelemetryText(raw, TELEMETRY_ERROR_BODY_MAX_CHARS);
  if (looksLikePii(cleaned)) {
    return "[redacted]";
  }
  return cleaned;
}

export function sanitizeErrorForLog(err: unknown): { type: string; body: string } {
  let rawType = "Error";
  let rawBody = "Unknown error";

  if (err instanceof Error) {
    rawType = err.name || "Error";
    rawBody = err.message || err.name || "Error";
  } else if (typeof err === "string") {
    rawType = "Error";
    rawBody = err;
  } else if (typeof err === "object" && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.name === "string" && rec.name.trim()) {
      rawType = rec.name.trim();
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      rawBody = rec.message;
    } else if (typeof rec.code === "string" && rec.code.trim()) {
      rawBody = rec.code;
    } else {
      rawBody = "Unknown object error";
    }
  } else if (err !== undefined && err !== null) {
    rawBody = String(err);
  }

  const safeType = looksLikePii(rawType)
    ? "Error"
    : rawType.replace(/\s+/g, " ").trim().slice(0, ERROR_TYPE_MAX_CHARS) || "Error";
  const safeBody = scrubText(rawBody) || safeType;

  return { type: safeType, body: safeBody };
}

export function toSanitizedOtlpAttrs(
  attrs: Record<string, string | number | boolean | undefined | null>,
): OtlpKeyValue[] {
  const out: OtlpKeyValue[] = [];
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue;
    if (!TELEMETRY_ATTR_ALLOWLIST.has(key)) continue;

    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) continue;
      if (looksLikePii(trimmed)) continue;
      out.push({
        key,
        value: { stringValue: trimmed.slice(0, TELEMETRY_ERROR_BODY_MAX_CHARS) },
      });
    } else if (typeof value === "boolean") {
      out.push({ key, value: { boolValue: value } });
    } else if (typeof value === "number" && Number.isFinite(value)) {
      if (Number.isInteger(value)) {
        out.push({ key, value: { intValue: value } });
      } else {
        out.push({ key, value: { doubleValue: value } });
      }
    }
  }
  return out;
}
