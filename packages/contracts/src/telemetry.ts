import { z } from "zod";
import { AuthProviderSchema } from "./auth";
import { AiUsageSummarySchema } from "./aiFoodRecognition";

/**
 * Append-only app analytics & OTLP diagnostics contracts shared by @diana/mobile and @diana/api (Spec 0205).
 * Kept separate from packages/contracts/src/analytics.ts (nutrition trend math).
 */
export const APP_ANALYTICS_SCHEMA_VERSION = 1;
export const APP_ANALYTICS_MAX_BATCH_EVENTS = 25;
export const APP_ANALYTICS_MAX_EVENT_AGE_MS = 72 * 3600 * 1000;
export const APP_ANALYTICS_MAX_BODY_BYTES = 64 * 1024;

export const TELEMETRY_MAX_BODY_BYTES = 64 * 1024;
export const TELEMETRY_MAX_SPANS_PER_SCOPE = 50;
export const TELEMETRY_MAX_LOGS_PER_SCOPE = 50;
export const TELEMETRY_MAX_SPANS_PER_REQUEST = 50;
export const TELEMETRY_MAX_LOGS_PER_REQUEST = 50;

export const AppAnalyticsPlatformSchema = z.enum(["ios", "android", "web"]);
export type AppAnalyticsPlatform = z.infer<typeof AppAnalyticsPlatformSchema>;

export const AppAnalyticsNetworkStateSchema = z.enum(["wifi", "cellular", "offline"]);
export type AppAnalyticsNetworkState = z.infer<typeof AppAnalyticsNetworkStateSchema>;

export const AppAnalyticsCountBucketSchema = z.enum(["0", "1", "2-5", "6-10", "11+"]);
export type AppAnalyticsCountBucket = z.infer<typeof AppAnalyticsCountBucketSchema>;

export function toAnalyticsCountBucket(count: number): AppAnalyticsCountBucket {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count === 1) return "1";
  if (count <= 5) return "2-5";
  if (count <= 10) return "6-10";
  return "11+";
}

export const FoodEntrySourceSchema = z.enum([
  "recents",
  "search",
  "barcode",
  "ocr",
  "ai_photo",
  "custom",
  "quick_add",
  "frequent_meal",
  "repeat_day",
  "shared_meal",
  "plan",
]);
export type FoodEntrySource = z.infer<typeof FoodEntrySourceSchema>;

export const AppAnalyticsErrorCodeSchema = z.enum([
  "network_error",
  "timeout",
  "server_error",
  "auth_error",
  "sync_error",
  "ocr_failed",
  "barcode_failed",
  "csv_import_failed",
  "render_error",
  "unknown",
]);
export type AppAnalyticsErrorCode = z.infer<typeof AppAnalyticsErrorCodeSchema>;

/**
 * Append-only Diana mobile event catalogue.
 * Strictly no food names, meal titles, free-text notes, weights, calorie values, emails, or ownerIds.
 */
export const APP_ANALYTICS_EVENT_SCHEMAS = {
  app_open: z.object({
    source: z.enum(["icon", "deep_link", "widget"]).optional(),
  }),
  screen_view: z.object({
    screen_id: z.string().min(1).max(120),
    previous_screen_id: z.string().min(1).max(120).optional(),
  }),
  food_entry_add: z.object({
    source: FoodEntrySourceSchema,
    item_count: z.number().int().min(1).max(100).optional(),
  }),
  food_entry_edit: z.object({}),
  food_entry_delete: z.object({
    count: z.number().int().min(1).max(100).optional(),
  }),
  food_entry_copy_move: z.object({
    action: z.enum(["copy", "move"]),
    count: z.number().int().min(1).max(100),
    cross_day: z.boolean().optional(),
  }),
  food_search: z.object({
    online_enabled: z.boolean(),
    result_count_bucket: AppAnalyticsCountBucketSchema,
  }),
  barcode_scan: z.object({
    result: z.enum(["hit", "miss", "error"]),
  }),
  nutrition_label_ocr: z.object({
    result: z.enum(["success", "error", "ai_fallback_offered", "ai_fallback_success", "ai_fallback_error"]),
  }),
  ai_photo_scan: z.object({
    result: z.enum(["success", "empty", "insufficient_credits", "auth_required", "error"]),
    item_count_bucket: AppAnalyticsCountBucketSchema.optional(),
  }),
  weight_log: z.object({
    source: z.enum(["manual", "health_connect"]),
  }),
  goal_plan_save: z.object({
    direction: z.enum(["lose", "maintain", "gain"]),
  }),
  targets_update: z.object({}),
  csv_export: z.object({
    range: z.enum(["7d", "30d", "all"]),
  }),
  csv_import: z.object({
    result: z.enum(["success", "error"]),
  }),
  sync_complete: z.object({
    direction: z.enum(["push", "pull"]),
    record_count_bucket: AppAnalyticsCountBucketSchema,
  }),
  sync_error: z.object({
    error_code: AppAnalyticsErrorCodeSchema,
  }),
  auth_sign_in: z.object({
    provider: z.enum(["google", "apple"]),
  }),
  auth_sign_out: z.object({}),
  error_shown: z.object({
    screen: z.string().min(1).max(120),
    error_code: AppAnalyticsErrorCodeSchema,
  }),
} as const;

export type AppAnalyticsEventId = keyof typeof APP_ANALYTICS_EVENT_SCHEMAS;
export type AppAnalyticsEventParamsMap = {
  [K in AppAnalyticsEventId]: z.infer<(typeof APP_ANALYTICS_EVENT_SCHEMAS)[K]>;
};

export const APP_ANALYTICS_EVENT_IDS = Object.keys(APP_ANALYTICS_EVENT_SCHEMAS) as AppAnalyticsEventId[];

export function isKnownAppAnalyticsEventId(id: string): id is AppAnalyticsEventId {
  return Object.prototype.hasOwnProperty.call(APP_ANALYTICS_EVENT_SCHEMAS, id);
}

/** Fast-path whitelist of parameter keys per event id (for synchronous production `track()`). */
export const APP_ANALYTICS_ALLOWED_PARAMS: Record<AppAnalyticsEventId, ReadonlySet<string>> = Object.fromEntries(
  APP_ANALYTICS_EVENT_IDS.map((id) => [id, new Set(Object.keys(APP_ANALYTICS_EVENT_SCHEMAS[id].shape))]),
) as unknown as Record<AppAnalyticsEventId, ReadonlySet<string>>;

export interface AnalyticsFeatureDefinition {
  key: string;
  label: string;
  category: "Food Entry" | "Timeline & Tools" | "Health & Goals" | "Data & Sync";
}

/**
 * Canonical Diana feature catalogue used by the internal usage dashboard to rank
 * most-used features and highlight unused (0-event) features across 24h / 30d / 90d windows.
 */
export const APP_ANALYTICS_FEATURE_CATALOGUE: readonly AnalyticsFeatureDefinition[] = [
  { key: "food_entry_add:recents", label: "Add Food (Recents)", category: "Food Entry" },
  { key: "food_entry_add:search", label: "Add Food (Search)", category: "Food Entry" },
  { key: "food_entry_add:barcode", label: "Add Food (Barcode)", category: "Food Entry" },
  { key: "food_entry_add:ocr", label: "Add Food (Label OCR)", category: "Food Entry" },
  { key: "food_entry_add:ai_photo", label: "Add Food (AI Photo)", category: "Food Entry" },
  { key: "food_entry_add:custom", label: "Add Food (Custom)", category: "Food Entry" },
  { key: "food_entry_add:quick_add", label: "Add Food (Quick Add)", category: "Food Entry" },
  { key: "food_entry_add:frequent_meal", label: "Add Food (Frequent Meal)", category: "Food Entry" },
  { key: "food_entry_add:repeat_day", label: "Add Food (Repeat Day)", category: "Food Entry" },
  { key: "food_entry_add:shared_meal", label: "Add Food (Shared Meal)", category: "Food Entry" },
  { key: "food_entry_add:plan", label: "Add Food (Meal Plan)", category: "Food Entry" },
  { key: "food_entry_edit", label: "Edit Food Entry", category: "Timeline & Tools" },
  { key: "food_entry_delete", label: "Delete Food Entry", category: "Timeline & Tools" },
  { key: "food_entry_copy_move", label: "Copy / Move Entries", category: "Timeline & Tools" },
  { key: "food_search", label: "Polish Food Search", category: "Timeline & Tools" },
  { key: "barcode_scan", label: "Barcode Scanner", category: "Timeline & Tools" },
  { key: "nutrition_label_ocr", label: "Nutrition Label OCR", category: "Timeline & Tools" },
  { key: "ai_photo_scan", label: "AI Food Photo Scan", category: "Timeline & Tools" },
  { key: "weight_log", label: "Weight Logging", category: "Health & Goals" },
  { key: "goal_plan_save", label: "Goal Planner", category: "Health & Goals" },
  { key: "targets_update", label: "Macro Targets", category: "Health & Goals" },
  { key: "csv_export", label: "CSV Export", category: "Data & Sync" },
  { key: "csv_import", label: "CSV Import", category: "Data & Sync" },
  { key: "sync_complete", label: "Server Sync", category: "Data & Sync" },
  { key: "auth_sign_in", label: "Account Sign-In", category: "Data & Sync" },
];

export function deriveAnalyticsFeatureKey(eventName: string, params?: Record<string, unknown>): string {
  if (eventName === "food_entry_add" && typeof params?.source === "string" && params.source.length > 0) {
    return `food_entry_add:${params.source}`;
  }
  return eventName;
}

export const AppAnalyticsUserPropertiesSchema = z.object({
  platform: AppAnalyticsPlatformSchema,
  app_version: z.string().min(1).max(40),
  build: z.number().int().nonnegative(),
  logged_in: z.boolean(),
  device_brand: z.string().max(80).optional(),
  device_model: z.string().max(80).optional(),
  os_version: z.string().max(40).optional(),
});
export type AppAnalyticsUserProperties = z.infer<typeof AppAnalyticsUserPropertiesSchema>;

export const AppAnalyticsEventEnvelopeSchema = z.object({
  /** Internal event id; validated per-event against the catalogue so unknown ids are dropped rather than failing the whole batch. */
  id: z.string().min(1).max(64),
  /** Per-event UUID set at track time for collector deduplication. */
  event_id: z.uuid(),
  /** Event timestamp in epoch milliseconds. */
  timestamp: z.number().int().positive(),
  /** Session start in epoch seconds (integer). */
  session_id: z.number().int().positive(),
  /** Monotonic 0-based sequence index within the current session (optional for backwards compatibility). */
  sequence_index: z.number().int().nonnegative().optional(),
  /** Exact event id of the immediately preceding event in the session, or "session_start". */
  predecessor_event: z.string().min(1).max(64).optional(),
  /** Milliseconds elapsed since the predecessor event (or session start for sequence_index 0). */
  elapsed_ms_since_prev: z.number().int().nonnegative().optional(),
  /** Coarse network connectivity state when the event fired. */
  network_state: AppAnalyticsNetworkStateSchema.optional(),
  /** Foreground engagement time in milliseconds. */
  engagement_time_msec: z.number().int().nonnegative(),
  /** Stable screen id active when the event fired. */
  screen: z.string().max(120).optional(),
  /** Event parameters; unknown keys are stripped by the collector. */
  params: z.record(z.string(), z.unknown()).default({}),
});
export type AppAnalyticsEventEnvelope = z.infer<typeof AppAnalyticsEventEnvelopeSchema>;

export const AppAnalyticsBatchRequestSchema = z.object({
  schemaVersion: z.number().int().min(1),
  install_id: z.uuid(),
  consent: z.object({
    analytics: z.boolean(),
    version: z.number().int().min(1),
  }),
  user_properties: AppAnalyticsUserPropertiesSchema,
  events: z.array(AppAnalyticsEventEnvelopeSchema).min(1).max(APP_ANALYTICS_MAX_BATCH_EVENTS),
});
export type AppAnalyticsBatchRequest = z.infer<typeof AppAnalyticsBatchRequestSchema>;

export const AppAnalyticsBatchResponseSchema = z.object({
  ok: z.literal(true),
  accepted: z.number().int().nonnegative(),
  dropped: z.number().int().nonnegative(),
});
export type AppAnalyticsBatchResponse = z.infer<typeof AppAnalyticsBatchResponseSchema>;

/**
 * Explicit allow-list of attribute keys accepted from app OTLP/JSON telemetry batches.
 * Shared by the mobile exporter (client-side filtering) and the API intake (server-side enforcement).
 */
export const TELEMETRY_ATTR_ALLOWLIST: ReadonlySet<string> = new Set([
  "service.name",
  "service.version",
  "app.version",
  "app.build",
  "app.platform",
  "os.name",
  "os.version",
  "device.model.name",
  "screen.name",
  "screen.id",
  "screen.interrupted",
  "diana.origin",
  "http.route",
  "http.request.method",
  "http.response.status_code",
  "error.type",
  "error.message",
  "duration_ms",
]);

const UUID_ANY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_ID_RE = /^[0-9a-f]{16,64}$/i;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const EMAIL_GLOBAL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/;
const IPV4_GLOBAL_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const IPV6_RE =
  /(?:^|[\s[\]()/,;:])(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}(?:$|[\s[\]()/,;:])|::ffff:(?:\d{1,3}\.){3}\d{1,3}|(?:^|\s)::[0-9a-f]{1,4}(?:$|\s)/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const PHONE_CANDIDATE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}/g;
const BEARER_TOKEN_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/i;
const BEARER_TOKEN_GLOBAL_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/;
const JWT_GLOBAL_RE = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g;
const SECRET_PARAM_RE =
  /\b(?:access_token|refresh_token|id_token|api[-_]?key|token|secret|password)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{6,}["']?/i;
const SECRET_PARAM_GLOBAL_RE =
  /\b(access_token|refresh_token|id_token|api[-_]?key|token|secret|password)\s*([:=])\s*["']?[A-Za-z0-9._~+/=-]{6,}["']?/gi;
const URL_QUERY_RE = /\?[A-Za-z0-9_%-]+=[^\s#]*/;
const URL_QUERY_GLOBAL_RE = /\?[^\s#]+/g;

/**
 * Detects email addresses, IPv4/IPv6 addresses, phone-like digit sequences, bearer/JWT tokens,
 * credential key-value pairs, or URL query strings.
 * Exempts UUIDs, hex IDs, and ISO dates from the phone-number heuristic.
 */
export function looksLikePii(value: string): boolean {
  if (!value) return false;
  if (EMAIL_RE.test(value)) return true;
  if (IPV4_RE.test(value)) return true;
  if (IPV6_RE.test(value)) return true;
  if (BEARER_TOKEN_RE.test(value)) return true;
  if (JWT_RE.test(value)) return true;
  if (SECRET_PARAM_RE.test(value)) return true;
  if (URL_QUERY_RE.test(value)) return true;

  const trimmed = value.trim();
  if (ISO_DATE_RE.test(trimmed) || UUID_ANY_RE.test(trimmed) || HEX_ID_RE.test(trimmed)) {
    return false;
  }

  const matches = value.match(PHONE_CANDIDATE_RE);
  if (matches) {
    for (const m of matches) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(m.trim())) continue;
      const digits = m.replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15) {
        if (/^[\s+().0-9-]+$/.test(m) && (m.includes("+") || /[\s.-]/.test(m) || digits.length >= 9)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Shared scrubber for error messages and log bodies across @diana/mobile and @diana/api.
 * Redacts tokens, JWTs, query strings, emails, IPs, and phone-like sequences, and truncates.
 */
export function sanitizeTelemetryText(input: string, maxLength = 512): string {
  const cleaned = input
    .replace(BEARER_TOKEN_GLOBAL_RE, "Bearer [redacted]")
    .replace(JWT_GLOBAL_RE, "[jwt]")
    .replace(SECRET_PARAM_GLOBAL_RE, "$1$2[redacted]")
    .replace(URL_QUERY_GLOBAL_RE, "")
    .replace(EMAIL_GLOBAL_RE, "[email]")
    .replace(IPV4_GLOBAL_RE, "[ip]")
    .replace(PHONE_CANDIDATE_RE, (m) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(m.trim())) return m;
      const digits = m.replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15 && (m.includes("+") || /[\s.-]/.test(m) || digits.length >= 9)) {
        return "[phone]";
      }
      return m;
    })
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 1))}…`;
}

const TraceIdHex = z.string().regex(/^[0-9a-f]{32}$/i, "traceId must be 32 hex chars");
const SpanIdHex = z.string().regex(/^[0-9a-f]{16}$/i, "spanId must be 16 hex chars");
const MAX_UNIX_NANO = 9_999_999_999_999_999_000;
const UnixNano = z.union([
  z.string().regex(/^\d{1,19}$/, "timestamp must be 1-19 digits"),
  z.number().int().nonnegative().max(MAX_UNIX_NANO),
]);

export const OtlpAnyValueSchema = z.object({
  stringValue: z.string().max(1024).optional(),
  intValue: z.union([z.string().regex(/^-?\d+$/), z.number().int()]).optional(),
  doubleValue: z.number().finite().optional(),
  boolValue: z.boolean().optional(),
});
export type OtlpAnyValue = z.infer<typeof OtlpAnyValueSchema>;

export const OtlpKeyValueSchema = z.object({
  key: z.string().min(1).max(128),
  value: OtlpAnyValueSchema,
});
export type OtlpKeyValue = z.infer<typeof OtlpKeyValueSchema>;

export const OtlpResourceSchema = z.object({
  attributes: z.array(OtlpKeyValueSchema).max(32).optional(),
});

export const OtlpScopeSchema = z.object({
  name: z.string().max(120).optional(),
  version: z.string().max(40).optional(),
});

export const OtlpSpanSchema = z.object({
  traceId: TraceIdHex,
  spanId: SpanIdHex,
  parentSpanId: SpanIdHex.optional(),
  name: z.string().min(1).max(160),
  kind: z.number().int().min(0).max(5).optional(),
  startTimeUnixNano: UnixNano,
  endTimeUnixNano: UnixNano,
  attributes: z.array(OtlpKeyValueSchema).max(64).optional(),
  status: z
    .object({
      code: z.number().int().min(0).max(2).optional(),
      message: z.string().max(200).optional(),
    })
    .optional(),
});
export type OtlpSpan = z.infer<typeof OtlpSpanSchema>;

export const OtlpLogRecordSchema = z.object({
  timeUnixNano: UnixNano.optional(),
  severityNumber: z.number().int().min(0).max(24).optional(),
  severityText: z.string().max(16).optional(),
  body: OtlpAnyValueSchema.optional(),
  attributes: z.array(OtlpKeyValueSchema).max(64).optional(),
  traceId: TraceIdHex.optional(),
  spanId: SpanIdHex.optional(),
});
export type OtlpLogRecord = z.infer<typeof OtlpLogRecordSchema>;

export const OtlpResourceSpansSchema = z.object({
  resource: OtlpResourceSchema.optional(),
  scopeSpans: z
    .array(
      z.object({
        scope: OtlpScopeSchema.optional(),
        spans: z.array(OtlpSpanSchema).max(TELEMETRY_MAX_SPANS_PER_SCOPE),
      }),
    )
    .max(20),
});

export const OtlpResourceLogsSchema = z.object({
  resource: OtlpResourceSchema.optional(),
  scopeLogs: z
    .array(
      z.object({
        scope: OtlpScopeSchema.optional(),
        logRecords: z.array(OtlpLogRecordSchema).max(TELEMETRY_MAX_LOGS_PER_SCOPE),
      }),
    )
    .max(20),
});

export const OtlpTelemetryRequestSchema = z
  .object({
    resourceSpans: z.array(OtlpResourceSpansSchema).max(10).optional(),
    resourceLogs: z.array(OtlpResourceLogsSchema).max(10).optional(),
  })
  .refine(
    (v) => (v.resourceSpans?.length ?? 0) > 0 || (v.resourceLogs?.length ?? 0) > 0,
    "at least one of resourceSpans or resourceLogs is required",
  )
  .refine((v) => {
    let totalSpans = 0;
    for (const rs of v.resourceSpans ?? []) {
      for (const ss of rs.scopeSpans) totalSpans += ss.spans.length;
    }
    return totalSpans <= TELEMETRY_MAX_SPANS_PER_REQUEST;
  }, `at most ${TELEMETRY_MAX_SPANS_PER_REQUEST} spans per request`)
  .refine((v) => {
    let totalLogs = 0;
    for (const rl of v.resourceLogs ?? []) {
      for (const sl of rl.scopeLogs) totalLogs += sl.logRecords.length;
    }
    return totalLogs <= TELEMETRY_MAX_LOGS_PER_REQUEST;
  }, `at most ${TELEMETRY_MAX_LOGS_PER_REQUEST} logs per request`);
export type OtlpTelemetryRequest = z.infer<typeof OtlpTelemetryRequestSchema>;

export const TelemetryIntakeResponseSchema = z.object({
  ok: z.literal(true),
  accepted: z.object({
    spans: z.number().int().nonnegative(),
    logs: z.number().int().nonnegative(),
  }),
  dropped: z.object({
    spans: z.number().int().nonnegative(),
    logs: z.number().int().nonnegative(),
  }),
});
export type TelemetryIntakeResponse = z.infer<typeof TelemetryIntakeResponseSchema>;

export const DiagnosticsSummaryWindowSchema = z.enum(["24h", "30d", "90d"]);
export type DiagnosticsSummaryWindow = z.infer<typeof DiagnosticsSummaryWindowSchema>;

export const DiagnosticsFeatureUsageRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  category: z.string(),
  events: z.number().int().nonnegative(),
  uniqueInstalls: z.number().int().nonnegative(),
  pctOfActiveInstalls: z.number().min(0).max(100),
});
export type DiagnosticsFeatureUsageRow = z.infer<typeof DiagnosticsFeatureUsageRowSchema>;

export const DiagnosticsDailyActiveRowSchema = z.object({
  date: z.string(),
  activeInstalls: z.number().int().nonnegative(),
  events: z.number().int().nonnegative(),
});
export type DiagnosticsDailyActiveRow = z.infer<typeof DiagnosticsDailyActiveRowSchema>;

export const DiagnosticsErrorLogRowSchema = z.object({
  id: z.string(),
  receivedAt: z.string(),
  severity: z.string(),
  errorType: z.string().nullable(),
  screenId: z.string().nullable(),
  body: z.string(),
  platform: z.string().nullable(),
  appVersion: z.string().nullable(),
  count: z.number().int().min(1).optional(),
});
export type DiagnosticsErrorLogRow = z.infer<typeof DiagnosticsErrorLogRowSchema>;

export const DiagnosticsSlowSpanRowSchema = z.object({
  name: z.string(),
  count: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  p50Ms: z.number().nonnegative(),
  p95Ms: z.number().nonnegative(),
  maxMs: z.number().nonnegative(),
});
export type DiagnosticsSlowSpanRow = z.infer<typeof DiagnosticsSlowSpanRowSchema>;

export const DiagnosticsRecentActiveUserRowSchema = z
  .object({
    email: z.string().min(1).nullable(),
    userId: z.string().min(1).optional(),
    lastActiveAt: z.string(),
    provider: z.union([AuthProviderSchema, z.literal("anonymous")]),
  })
  .refine((row) => row.email !== null || row.userId !== undefined, {
    message: "At least one of email or userId must be provided",
  });
export type DiagnosticsRecentActiveUserRow = z.infer<typeof DiagnosticsRecentActiveUserRowSchema>;

export const DiagnosticsUnrecognisedBarcodeRowSchema = z.object({
  barcode: z.string().regex(/^\d{4,32}$/),
  missCount: z.number().int().min(1),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
});
export type DiagnosticsUnrecognisedBarcodeRow = z.infer<typeof DiagnosticsUnrecognisedBarcodeRowSchema>;

export const DiagnosticsUnrecognisedBarcodesSummarySchema = z.object({
  uniqueCount: z.number().int().nonnegative(),
  totalMisses: z.number().int().nonnegative(),
  seenInWindowCount: z.number().int().nonnegative(),
  items: z.array(DiagnosticsUnrecognisedBarcodeRowSchema).max(100),
});
export type DiagnosticsUnrecognisedBarcodesSummary = z.infer<typeof DiagnosticsUnrecognisedBarcodesSummarySchema>;

export const DiagnosticsSessionPatternStepSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(["screen", "action"]),
  medianDurationMs: z.number().nonnegative().nullable(),
  avgDurationMs: z.number().nonnegative().nullable(),
});
export type DiagnosticsSessionPatternStep = z.infer<typeof DiagnosticsSessionPatternStepSchema>;

export const DiagnosticsSessionPatternRowSchema = z.object({
  patternKey: z.string().min(1),
  uniqueUsers: z.number().int().min(1),
  sessionCount: z.number().int().min(1),
  pctOfSessions: z.number().min(0).max(100),
  medianTotalDurationMs: z.number().nonnegative(),
  steps: z.array(DiagnosticsSessionPatternStepSchema).min(1).max(8),
});
export type DiagnosticsSessionPatternRow = z.infer<typeof DiagnosticsSessionPatternRowSchema>;

export const DiagnosticsSummaryResponseSchema = z.object({
  ok: z.literal(true),
  window: DiagnosticsSummaryWindowSchema,
  generatedAt: z.string(),
  activeUsers: z.object({
    last24h: z.number().int().nonnegative(),
    last30d: z.number().int().nonnegative(),
    last90d: z.number().int().nonnegative(),
  }),
  anonymousUsers: z
    .object({
      last24h: z.number().int().nonnegative(),
      last30d: z.number().int().nonnegative(),
      last90d: z.number().int().nonnegative(),
    })
    .optional(),
  activeInstalls: z.object({
    last24h: z.number().int().nonnegative(),
    last30d: z.number().int().nonnegative(),
    last90d: z.number().int().nonnegative(),
  }),
  recentActiveUsers: z.array(DiagnosticsRecentActiveUserRowSchema).max(10),
  totals: z.object({
    eventsInWindow: z.number().int().nonnegative(),
    sessionsInWindow: z.number().int().nonnegative(),
    errorsLast24h: z.number().int().nonnegative(),
    spansLast24h: z.number().int().nonnegative(),
  }),
  dailyActive30d: z.array(DiagnosticsDailyActiveRowSchema),
  mostUsedFeatures: z.array(DiagnosticsFeatureUsageRowSchema),
  unusedFeatures: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      category: z.string(),
    }),
  ),
  recentErrors: z.array(DiagnosticsErrorLogRowSchema),
  slowSpans: z.array(DiagnosticsSlowSpanRowSchema),
  unrecognisedBarcodes: DiagnosticsUnrecognisedBarcodesSummarySchema,
  topSessionPatterns: z.array(DiagnosticsSessionPatternRowSchema).max(10).optional(),
  aiUsage: AiUsageSummarySchema.optional(),
});
export type DiagnosticsSummaryResponse = z.infer<typeof DiagnosticsSummaryResponseSchema>;
