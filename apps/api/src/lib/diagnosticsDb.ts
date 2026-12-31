import crypto from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import {
  AI_DEFAULT_CREDIT_PRICE_USD,
  AI_DEFAULT_PAYMENT_FEE_RATE,
  APP_ANALYTICS_ALLOWED_PARAMS,
  APP_ANALYTICS_EVENT_SCHEMAS,
  APP_ANALYTICS_FEATURE_CATALOGUE,
  APP_ANALYTICS_MAX_EVENT_AGE_MS,
  AuthProviderSchema,
  DiagnosticsSummaryResponseSchema,
  TELEMETRY_ATTR_ALLOWLIST,
  computeAiProfitSummary,
  deriveAnalyticsFeatureKey,
  getBarcodeLookupCandidates,
  isKnownAppAnalyticsEventId,
  looksLikePii,
  sanitizeTelemetryText,
  type AiUsageFeatureBreakdown,
  type AiUsageModelBreakdown,
  type AiUsageSummary,
  type AppAnalyticsBatchRequest,
  type AppAnalyticsBatchResponse,
  type DiagnosticsDailyActiveRow,
  type DiagnosticsErrorLogRow,
  type DiagnosticsFeatureUsageRow,
  type DiagnosticsRecentActiveUserRow,
  type DiagnosticsSessionPatternRow,
  type DiagnosticsSessionPatternStep,
  type DiagnosticsSlowSpanRow,
  type DiagnosticsSummaryResponse,
  type DiagnosticsSummaryWindow,
  type DiagnosticsUnrecognisedBarcodeRow,
  type DiagnosticsUnrecognisedBarcodesSummary,
  type OtlpAnyValue,
  type OtlpKeyValue,
  type OtlpTelemetryRequest,
  type TelemetryIntakeResponse,
} from "@diana/contracts";
import { ensureAiCreditsSchema } from "./aiCreditsDb";
import { parseNonNegativeFloatEnv } from "./aiGateway";
import { ensureAuthSchema } from "./authDb";
import { ensureCuratedFoodsSchema } from "./curatedFoodsDb";
import { ensureLocalSqlitePragmas, ensureSyncSchema } from "./syncDb";

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_THROTTLE_MS = 10 * 60 * 1000;
const PRUNE_ROW_THRESHOLD = 2_000;
const DEFAULT_ANALYTICS_RETENTION_DAYS = 100;
const DEFAULT_DIAGNOSTICS_RETENTION_DAYS = 30;
const DEFAULT_TELEMETRY_MAX_ROWS = 100_000;
const DEFAULT_UNRECOGNISED_BARCODES_MAX_ROWS = 10_000;
const UNRECOGNISED_BARCODES_SUMMARY_LIMIT = 100;
const MAX_LOG_BODY_CHARS = 512;
const SESSION_PATTERN_MAX_STEPS = 8;
const SESSION_PATTERN_TOP_LIMIT = 10;
const SESSION_PATTERN_MAX_DURATION_MS = 30 * 60 * 1000;
const SESSION_PATTERN_EXCLUDED_EVENTS: ReadonlySet<string> = new Set(["app_open", "sync_complete", "sync_error"]);

const SCREEN_LABEL_MAP: ReadonlyMap<string, string> = new Map<string, string>([
  ["dashboard", "Dashboard"],
  ["timeline", "Timeline"],
  ["plan", "Plan"],
  ["more", "More"],
  ["calendar", "Calendar"],
  ["goal_plan", "Goal Plan"],
  ["add_food", "Add Food"],
  ["shared_meal", "Shared Meal"],
  ["friend_invite_accept", "Friend Invite"],
  ["settings_sync", "Settings: Sync"],
  ["settings_friends", "Settings: Friends"],
  ["settings_ai_credits", "Settings: AI Credits"],
  ["settings_weight", "Settings: Weight"],
  ["settings_appearance", "Settings: Appearance"],
  ["settings_dashboard", "Settings: Dashboard"],
  ["settings_preferences", "Settings: Preferences"],
  ["settings_health_profiles", "Settings: Health Profiles"],
  ["settings_food_database", "Settings: Food Database"],
  ["settings_data", "Settings: Data"],
  ["settings_privacy", "Settings: Privacy"],
  ["settings_reminders", "Settings: Reminders"],
  ["other", "Other"],
  ["unknown", "Unknown"],
]);

const FEATURE_LABEL_MAP: ReadonlyMap<string, string> = new Map<string, string>([
  ...APP_ANALYTICS_FEATURE_CATALOGUE.map((f) => [f.key, f.label] as const),
  ["auth_sign_out", "Account Sign-Out"],
  ["error_shown", "Error Shown"],
]);

const DIAGNOSTICS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS analytics_events (
    event_id TEXT PRIMARY KEY,
    install_id TEXT NOT NULL,
    session_id INTEGER NOT NULL,
    sequence_index INTEGER,
    predecessor_event TEXT,
    elapsed_ms_since_prev INTEGER,
    network_state TEXT,
    event_name TEXT NOT NULL,
    feature_key TEXT NOT NULL,
    screen TEXT,
    engagement_time_msec INTEGER NOT NULL,
    event_ts_ms INTEGER NOT NULL,
    platform TEXT NOT NULL,
    app_version TEXT NOT NULL,
    build_number INTEGER NOT NULL,
    logged_in INTEGER NOT NULL,
    params_json TEXT NOT NULL,
    received_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_ts ON analytics_events (event_ts_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_install_ts ON analytics_events (install_id, event_ts_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_analytics_events_feature_ts ON analytics_events (feature_key, event_ts_ms)`,
  `CREATE TABLE IF NOT EXISTS diagnostics_spans (
    id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    span_id TEXT NOT NULL,
    parent_span_id TEXT,
    name TEXT NOT NULL,
    kind INTEGER,
    start_time_ns TEXT NOT NULL,
    end_time_ns TEXT NOT NULL,
    duration_ms REAL NOT NULL,
    status_code INTEGER NOT NULL,
    service_name TEXT NOT NULL,
    platform TEXT,
    app_version TEXT,
    build_number INTEGER,
    attrs_json TEXT NOT NULL,
    received_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_diagnostics_spans_received ON diagnostics_spans (received_at)`,
  `CREATE INDEX IF NOT EXISTS idx_diagnostics_spans_name_received ON diagnostics_spans (name, received_at)`,
  `CREATE TABLE IF NOT EXISTS diagnostics_logs (
    id TEXT PRIMARY KEY,
    trace_id TEXT,
    span_id TEXT,
    severity_number INTEGER NOT NULL,
    severity_text TEXT NOT NULL,
    body TEXT NOT NULL,
    error_type TEXT,
    screen_id TEXT,
    service_name TEXT NOT NULL,
    platform TEXT,
    app_version TEXT,
    build_number INTEGER,
    attrs_json TEXT NOT NULL,
    time_ns TEXT,
    received_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_diagnostics_logs_received ON diagnostics_logs (received_at)`,
  `CREATE TABLE IF NOT EXISTS ai_usage_events (
    id TEXT PRIMARY KEY,
    feature TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cached_tokens INTEGER NOT NULL,
    estimated_cost_usd REAL NOT NULL,
    duration_ms INTEGER NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_events_created ON ai_usage_events (created_at)`,
  `CREATE TABLE IF NOT EXISTS unrecognised_barcodes (
    barcode TEXT PRIMARY KEY,
    miss_count INTEGER NOT NULL,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_unrecognised_barcodes_rank ON unrecognised_barcodes (miss_count DESC, last_seen_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_unrecognised_barcodes_last_seen ON unrecognised_barcodes (last_seen_at DESC)`,
] as const;

const initializedDiagnosticsClients = new WeakMap<Client, Promise<void>>();
const lastPrunedAtByClient = new WeakMap<Client, number>();
const insertedRowsSincePruneByClient = new WeakMap<Client, number>();

const ANALYTICS_MIGRATION_COLUMNS = [
  { name: "sequence_index", ddl: "ALTER TABLE analytics_events ADD COLUMN sequence_index INTEGER" },
  { name: "predecessor_event", ddl: "ALTER TABLE analytics_events ADD COLUMN predecessor_event TEXT" },
  { name: "elapsed_ms_since_prev", ddl: "ALTER TABLE analytics_events ADD COLUMN elapsed_ms_since_prev INTEGER" },
  { name: "network_state", ddl: "ALTER TABLE analytics_events ADD COLUMN network_state TEXT" },
] as const;

export async function ensureDiagnosticsSchema(client: Client): Promise<void> {
  let initPromise = initializedDiagnosticsClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        DIAGNOSTICS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
      const colInfo = await client.execute(`SELECT name FROM pragma_table_info('analytics_events')`);
      const existingCols = new Set(colInfo.rows.map((r) => String(r.name ?? "")));
      for (const col of ANALYTICS_MIGRATION_COLUMNS) {
        if (!existingCols.has(col.name)) {
          try {
            await client.execute(col.ddl);
          } catch (error) {
            if (!/duplicate column/i.test(String(error))) {
              throw error;
            }
          }
        }
      }
    })();
    initializedDiagnosticsClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedDiagnosticsClients.delete(client);
    });
  }
  await initPromise;
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface PruneDiagnosticsOptions {
  analyticsRetentionDays?: number;
  diagnosticsRetentionDays?: number;
  maxRows?: number;
}

export interface PruneDiagnosticsResult {
  analyticsDeleted: number;
  spansDeleted: number;
  logsDeleted: number;
}

export async function pruneDiagnosticsTables(
  client: Client,
  nowMs?: number,
  opts?: PruneDiagnosticsOptions,
): Promise<PruneDiagnosticsResult> {
  await ensureDiagnosticsSchema(client);

  const now = nowMs ?? Date.now();
  const analyticsRetentionDays =
    opts?.analyticsRetentionDays ??
    parsePositiveIntEnv("DIANA_ANALYTICS_RETENTION_DAYS", DEFAULT_ANALYTICS_RETENTION_DAYS);
  const diagnosticsRetentionDays =
    opts?.diagnosticsRetentionDays ??
    parsePositiveIntEnv("DIANA_DIAGNOSTICS_RETENTION_DAYS", DEFAULT_DIAGNOSTICS_RETENTION_DAYS);
  const maxRows = opts?.maxRows ?? parsePositiveIntEnv("DIANA_TELEMETRY_MAX_ROWS", DEFAULT_TELEMETRY_MAX_ROWS);

  const analyticsCutoffMs = now - analyticsRetentionDays * DAY_MS;
  const analyticsCutoffIso = new Date(analyticsCutoffMs).toISOString();
  const diagnosticsCutoffIso = new Date(now - diagnosticsRetentionDays * DAY_MS).toISOString();

  const results = await client.batch(
    [
      { sql: `DELETE FROM analytics_events WHERE event_ts_ms < ?`, args: [analyticsCutoffMs] },
      {
        sql: `DELETE FROM analytics_events WHERE event_id IN (
          SELECT event_id FROM analytics_events ORDER BY event_ts_ms DESC, rowid DESC LIMIT -1 OFFSET ?
        )`,
        args: [maxRows],
      },
      { sql: `DELETE FROM diagnostics_spans WHERE received_at < ?`, args: [diagnosticsCutoffIso] },
      {
        sql: `DELETE FROM diagnostics_spans WHERE id IN (
          SELECT id FROM diagnostics_spans ORDER BY received_at DESC, rowid DESC LIMIT -1 OFFSET ?
        )`,
        args: [maxRows],
      },
      { sql: `DELETE FROM diagnostics_logs WHERE received_at < ?`, args: [diagnosticsCutoffIso] },
      {
        sql: `DELETE FROM diagnostics_logs WHERE id IN (
          SELECT id FROM diagnostics_logs ORDER BY received_at DESC, rowid DESC LIMIT -1 OFFSET ?
        )`,
        args: [maxRows],
      },
      { sql: `DELETE FROM ai_usage_events WHERE created_at < ?`, args: [analyticsCutoffIso] },
      {
        sql: `DELETE FROM ai_usage_events WHERE id IN (
          SELECT id FROM ai_usage_events ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
        )`,
        args: [maxRows],
      },
    ],
    "write",
  );

  lastPrunedAtByClient.set(client, now);
  insertedRowsSincePruneByClient.set(client, 0);

  return {
    analyticsDeleted: (results[0]?.rowsAffected ?? 0) + (results[1]?.rowsAffected ?? 0),
    spansDeleted: (results[2]?.rowsAffected ?? 0) + (results[3]?.rowsAffected ?? 0),
    logsDeleted: (results[4]?.rowsAffected ?? 0) + (results[5]?.rowsAffected ?? 0),
  };
}

async function maybePruneDiagnosticsTables(client: Client, nowMs: number, insertedRows: number): Promise<void> {
  const rowsSincePrune = (insertedRowsSincePruneByClient.get(client) ?? 0) + insertedRows;
  insertedRowsSincePruneByClient.set(client, rowsSincePrune);

  const lastPruned = lastPrunedAtByClient.get(client);
  const timeElapsed = lastPruned === undefined || nowMs - lastPruned >= PRUNE_THROTTLE_MS;
  if (!timeElapsed && rowsSincePrune < PRUNE_ROW_THRESHOLD) {
    return;
  }

  lastPrunedAtByClient.set(client, nowMs);
  insertedRowsSincePruneByClient.set(client, 0);
  try {
    await pruneDiagnosticsTables(client, nowMs);
  } catch {
    // Pruning is opportunistic; ingestion must not fail if a prune pass encounters transient lock contention.
  }
}

function hasPiiInRecord(record: Record<string, unknown>): boolean {
  for (const value of Object.values(record)) {
    if (typeof value === "string" && looksLikePii(value)) {
      return true;
    }
  }
  return false;
}

export async function ingestAnalyticsBatch(
  client: Client,
  batch: AppAnalyticsBatchRequest,
  nowMs?: number,
): Promise<AppAnalyticsBatchResponse> {
  await ensureDiagnosticsSchema(client);

  const now = nowMs ?? Date.now();
  const receivedAt = new Date(now).toISOString();
  const userProps = batch.user_properties;

  let dropped = 0;
  const statements: InStatement[] = [];

  for (const ev of batch.events) {
    if (!isKnownAppAnalyticsEventId(ev.id)) {
      dropped += 1;
      continue;
    }

    if (now - ev.timestamp > APP_ANALYTICS_MAX_EVENT_AGE_MS || ev.timestamp - now > MAX_FUTURE_SKEW_MS) {
      dropped += 1;
      continue;
    }

    if (ev.screen !== undefined && looksLikePii(ev.screen)) {
      dropped += 1;
      continue;
    }

    if (ev.predecessor_event !== undefined && looksLikePii(ev.predecessor_event)) {
      dropped += 1;
      continue;
    }

    const allowedParams = APP_ANALYTICS_ALLOWED_PARAMS[ev.id];
    const strippedParams: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(ev.params ?? {})) {
      if (allowedParams.has(key)) {
        strippedParams[key] = value;
      }
    }

    const parsedParams = APP_ANALYTICS_EVENT_SCHEMAS[ev.id].safeParse(strippedParams);
    if (!parsedParams.success) {
      dropped += 1;
      continue;
    }

    const validParams = parsedParams.data as Record<string, unknown>;
    if (hasPiiInRecord(validParams)) {
      dropped += 1;
      continue;
    }

    const featureKey = deriveAnalyticsFeatureKey(ev.id, validParams);

    statements.push({
      sql: `INSERT OR IGNORE INTO analytics_events (
              event_id, install_id, session_id, sequence_index, predecessor_event,
              elapsed_ms_since_prev, network_state, event_name, feature_key, screen,
              engagement_time_msec, event_ts_ms, platform, app_version, build_number,
              logged_in, params_json, received_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ev.event_id,
        batch.install_id,
        ev.session_id,
        ev.sequence_index ?? null,
        ev.predecessor_event ?? null,
        ev.elapsed_ms_since_prev ?? null,
        ev.network_state ?? null,
        ev.id,
        featureKey,
        ev.screen ?? null,
        ev.engagement_time_msec,
        ev.timestamp,
        userProps.platform,
        userProps.app_version,
        userProps.build,
        userProps.logged_in ? 1 : 0,
        JSON.stringify(validParams),
        receivedAt,
      ],
    });
  }

  let accepted = 0;
  if (statements.length > 0) {
    const results = await client.batch(statements, "write");
    for (const res of results) {
      if (res.rowsAffected > 0) {
        accepted += 1;
      } else {
        dropped += 1;
      }
    }
  }

  await maybePruneDiagnosticsTables(client, now, accepted);

  return {
    ok: true,
    accepted,
    dropped,
  };
}

function extractOtlpPrimitive(value: OtlpAnyValue): string | number | boolean | undefined {
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.intValue !== undefined) {
    if (typeof value.intValue === "number") return value.intValue;
    const parsed = Number.parseInt(value.intValue, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (value.doubleValue !== undefined) {
    return Number.isFinite(value.doubleValue) ? value.doubleValue : undefined;
  }
  if (value.boolValue !== undefined) return value.boolValue;
  return undefined;
}

function sanitizeOtlpAttrs(
  resourceAttrs?: readonly OtlpKeyValue[],
  itemAttrs?: readonly OtlpKeyValue[],
): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};

  const applyList = (list?: readonly OtlpKeyValue[]) => {
    if (!list) return;
    for (const kv of list) {
      if (!TELEMETRY_ATTR_ALLOWLIST.has(kv.key)) continue;
      const primitive = extractOtlpPrimitive(kv.value);
      if (primitive === undefined) continue;
      if (typeof primitive === "string" && looksLikePii(primitive)) {
        continue;
      }
      clean[kv.key] = primitive;
    }
  };

  applyList(resourceAttrs);
  applyList(itemAttrs);

  clean["service.name"] = "diana-mobile";
  clean["diana.origin"] = "app";

  return clean;
}

function sanitizeLogBody(raw: string | undefined): string {
  if (!raw) return "";
  const cleaned = sanitizeTelemetryText(raw, MAX_LOG_BODY_CHARS);
  return looksLikePii(cleaned) ? "[redacted]" : cleaned;
}

function computeSpanDurationMs(
  startTimeUnixNano: string | number,
  endTimeUnixNano: string | number,
  attrs: Record<string, string | number | boolean>,
): number {
  try {
    const startNs = BigInt(String(startTimeUnixNano));
    const endNs = BigInt(String(endTimeUnixNano));
    if (endNs >= startNs) {
      const diffMs = Number(endNs - startNs) / 1_000_000;
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        return Math.round(diffMs * 100) / 100;
      }
    }
  } catch {
    // Fall through to duration_ms attribute fallback.
  }
  const attrDuration = attrs["duration_ms"];
  if (typeof attrDuration === "number" && Number.isFinite(attrDuration) && attrDuration >= 0) {
    return Math.round(attrDuration * 100) / 100;
  }
  return 0;
}

function severityNumberToText(num: number): string {
  if (num >= 21) return "FATAL";
  if (num >= 17) return "ERROR";
  if (num >= 13) return "WARN";
  if (num >= 9) return "INFO";
  return "DEBUG";
}

function extractCommonMetadata(attrs: Record<string, string | number | boolean>): {
  platform: string | null;
  appVersion: string | null;
  buildNumber: number | null;
} {
  const platform = typeof attrs["app.platform"] === "string" ? attrs["app.platform"] : null;
  const appVersion =
    typeof attrs["app.version"] === "string"
      ? attrs["app.version"]
      : typeof attrs["service.version"] === "string"
        ? attrs["service.version"]
        : null;
  const rawBuild = attrs["app.build"];
  let buildNumber: number | null = null;
  if (typeof rawBuild === "number" && Number.isInteger(rawBuild)) {
    buildNumber = rawBuild;
  } else if (typeof rawBuild === "string" && /^\d+$/.test(rawBuild)) {
    buildNumber = Number.parseInt(rawBuild, 10);
  }
  return { platform, appVersion, buildNumber };
}

export async function ingestTelemetryBatch(
  client: Client,
  payload: OtlpTelemetryRequest,
  nowMs?: number,
): Promise<TelemetryIntakeResponse> {
  await ensureDiagnosticsSchema(client);

  const now = nowMs ?? Date.now();
  const receivedAt = new Date(now).toISOString();

  const spanStatements: InStatement[] = [];
  const logStatements: InStatement[] = [];
  let droppedSpans = 0;
  let droppedLogs = 0;

  for (const resourceSpan of payload.resourceSpans ?? []) {
    const resourceAttrs = resourceSpan.resource?.attributes;
    for (const scopeSpan of resourceSpan.scopeSpans) {
      for (const span of scopeSpan.spans) {
        if (looksLikePii(span.name)) {
          droppedSpans += 1;
          continue;
        }
        const attrs = sanitizeOtlpAttrs(resourceAttrs, span.attributes);
        const { platform, appVersion, buildNumber } = extractCommonMetadata(attrs);
        const durationMs = computeSpanDurationMs(span.startTimeUnixNano, span.endTimeUnixNano, attrs);
        const statusCode = span.status?.code ?? 0;
        const id = `${span.traceId.toLowerCase()}:${span.spanId.toLowerCase()}`;

        spanStatements.push({
          sql: `INSERT OR IGNORE INTO diagnostics_spans (
                  id, trace_id, span_id, parent_span_id, name, kind,
                  start_time_ns, end_time_ns, duration_ms, status_code,
                  service_name, platform, app_version, build_number, attrs_json, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            id,
            span.traceId.toLowerCase(),
            span.spanId.toLowerCase(),
            span.parentSpanId ? span.parentSpanId.toLowerCase() : null,
            span.name,
            span.kind ?? null,
            String(span.startTimeUnixNano),
            String(span.endTimeUnixNano),
            durationMs,
            statusCode,
            "diana-mobile",
            platform,
            appVersion,
            buildNumber,
            JSON.stringify(attrs),
            receivedAt,
          ],
        });
      }
    }
  }

  for (const resourceLog of payload.resourceLogs ?? []) {
    const resourceAttrs = resourceLog.resource?.attributes;
    for (const scopeLog of resourceLog.scopeLogs) {
      for (const log of scopeLog.logRecords) {
        const attrs = sanitizeOtlpAttrs(resourceAttrs, log.attributes);
        const { platform, appVersion, buildNumber } = extractCommonMetadata(attrs);
        const rawBody = log.body ? extractOtlpPrimitive(log.body) : undefined;
        const bodyText = sanitizeLogBody(rawBody !== undefined ? String(rawBody) : undefined);
        const severityNumber = log.severityNumber ?? 17;
        const severityText = severityNumberToText(severityNumber);
        const errorType = typeof attrs["error.type"] === "string" ? attrs["error.type"] : null;
        const screenId =
          typeof attrs["screen.id"] === "string"
            ? attrs["screen.id"]
            : typeof attrs["screen.name"] === "string"
              ? attrs["screen.name"]
              : null;

        if (!bodyText && !errorType) {
          droppedLogs += 1;
          continue;
        }

        logStatements.push({
          sql: `INSERT INTO diagnostics_logs (
                  id, trace_id, span_id, severity_number, severity_text, body,
                  error_type, screen_id, service_name, platform, app_version,
                  build_number, attrs_json, time_ns, received_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            crypto.randomUUID(),
            log.traceId ? log.traceId.toLowerCase() : null,
            log.spanId ? log.spanId.toLowerCase() : null,
            severityNumber,
            severityText,
            bodyText,
            errorType,
            screenId,
            "diana-mobile",
            platform,
            appVersion,
            buildNumber,
            JSON.stringify(attrs),
            log.timeUnixNano !== undefined ? String(log.timeUnixNano) : null,
            receivedAt,
          ],
        });
      }
    }
  }

  let acceptedSpans = 0;
  let acceptedLogs = 0;

  const allStatements = [...spanStatements, ...logStatements];
  if (allStatements.length > 0) {
    const results = await client.batch(allStatements, "write");
    for (let i = 0; i < spanStatements.length; i++) {
      const res = results[i];
      if (res && res.rowsAffected > 0) {
        acceptedSpans += 1;
      } else {
        droppedSpans += 1;
      }
    }
    for (let i = spanStatements.length; i < allStatements.length; i++) {
      const res = results[i];
      if (res && res.rowsAffected > 0) {
        acceptedLogs += 1;
      } else {
        droppedLogs += 1;
      }
    }
  }

  await maybePruneDiagnosticsTables(client, now, acceptedSpans + acceptedLogs);

  return {
    ok: true,
    accepted: { spans: acceptedSpans, logs: acceptedLogs },
    dropped: { spans: droppedSpans, logs: droppedLogs },
  };
}

export type AiUsageEventStatus = "success" | "error" | "insufficient_credits";

export interface RecordAiUsageEventInput {
  feature: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
  durationMs: number;
  status: AiUsageEventStatus;
}

export async function recordAiUsageEvent(
  client: Client,
  event: RecordAiUsageEventInput,
  nowMs?: number,
): Promise<void> {
  await ensureDiagnosticsSchema(client);

  const now = nowMs ?? Date.now();
  const createdAt = new Date(now).toISOString();

  await client.execute({
    sql: `INSERT INTO ai_usage_events (
            id, feature, model, input_tokens, output_tokens, cached_tokens,
            estimated_cost_usd, duration_ms, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      crypto.randomUUID(),
      event.feature,
      event.model,
      Math.max(0, Math.floor(event.inputTokens)),
      Math.max(0, Math.floor(event.outputTokens)),
      Math.max(0, Math.floor(event.cachedTokens)),
      Number.isFinite(event.estimatedCostUsd) && event.estimatedCostUsd > 0 ? event.estimatedCostUsd : 0,
      Math.max(0, Math.round(event.durationMs)),
      event.status,
      createdAt,
    ],
  });

  await maybePruneDiagnosticsTables(client, now, 1);
}

function normalizeUnrecognisedBarcode(raw: string): string | null {
  const clean = raw.replace(/\D/g, "");
  if (clean.length < 4 || clean.length > 32) {
    return null;
  }
  // Canonicalize 12-digit UPC-A to 0-prefixed 13-digit EAN-13 so equivalent scans share one backlog row.
  return clean.length === 12 ? `0${clean}` : clean;
}

export async function recordUnrecognisedBarcode(
  client: Client,
  barcode: string,
  nowMs?: number,
  maxRows?: number,
): Promise<boolean> {
  const canonical = normalizeUnrecognisedBarcode(barcode);
  if (!canonical) {
    return false;
  }

  await ensureDiagnosticsSchema(client);

  const seenAt = new Date(nowMs ?? Date.now()).toISOString();
  const cap =
    maxRows !== undefined && Number.isFinite(maxRows) && maxRows >= 1
      ? Math.floor(maxRows)
      : DEFAULT_UNRECOGNISED_BARCODES_MAX_ROWS;

  const [, countResult] = await client.batch(
    [
      {
        sql: `INSERT INTO unrecognised_barcodes (barcode, miss_count, first_seen_at, last_seen_at)
              VALUES (?, 1, ?, ?)
              ON CONFLICT(barcode) DO UPDATE SET
                miss_count = miss_count + 1,
                last_seen_at = excluded.last_seen_at`,
        args: [canonical, seenAt, seenAt],
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM unrecognised_barcodes`,
        args: [],
      },
    ],
    "write",
  );

  const totalRows = Number(countResult?.rows[0]?.cnt ?? 0);
  if (totalRows > cap) {
    const excess = totalRows - cap;
    await client.execute({
      sql: `DELETE FROM unrecognised_barcodes
            WHERE barcode IN (
              SELECT barcode FROM unrecognised_barcodes
              WHERE barcode != ?
              ORDER BY miss_count ASC, last_seen_at ASC, rowid ASC
              LIMIT ?
            )`,
      args: [canonical, excess],
    });
  }

  return true;
}

export async function resolveUnrecognisedBarcode(client: Client, barcode: string): Promise<number> {
  const canonical = normalizeUnrecognisedBarcode(barcode);
  if (!canonical) {
    return 0;
  }

  await ensureDiagnosticsSchema(client);

  const candidates = getBarcodeLookupCandidates(canonical);
  const placeholders = candidates.map(() => "?").join(", ");

  // Check read-only first so normal barcode hits (nothing to clear) avoid taking a SQLite write lock.
  const existing = await client.execute({
    sql: `SELECT 1 FROM unrecognised_barcodes WHERE barcode IN (${placeholders}) LIMIT 1`,
    args: candidates,
  });
  if (existing.rows.length === 0) {
    return 0;
  }

  const result = await client.execute({
    sql: `DELETE FROM unrecognised_barcodes WHERE barcode IN (${placeholders})`,
    args: candidates,
  });

  return result.rowsAffected;
}

function percentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
  const value = sortedAsc[idx] ?? 0;
  return Math.round(value * 100) / 100;
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatTitleCase(raw: string, separatorRe: RegExp): string {
  const words = raw
    .split(separatorRe)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  return words.length > 0 ? words.join(" ") : raw;
}

function extractScreenIdFromEvent(paramsJson: unknown, screenCol: unknown): string {
  if (typeof paramsJson === "string" && paramsJson.length > 0) {
    try {
      const parsed = JSON.parse(paramsJson) as Record<string, unknown> | null;
      if (parsed && typeof parsed === "object" && typeof parsed.screen_id === "string") {
        const trimmed = parsed.screen_id.trim();
        if (trimmed.length > 0) {
          return trimmed;
        }
      }
    } catch {
      // Ignore malformed params_json and fall back to the screen column.
    }
  }
  if (typeof screenCol === "string") {
    const trimmed = screenCol.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return "unknown";
}

function clampSessionDurationMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.min(SESSION_PATTERN_MAX_DURATION_MS, Math.round(ms));
}

function computeMedianInt(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Math.round(sorted[mid] ?? 0);
  }
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

function computeMeanInt(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) {
    sum += v;
  }
  return Math.round(sum / values.length);
}

interface CollapsedSessionStep {
  key: string;
  label: string;
  kind: "screen" | "action";
  startTsMs: number;
  endTsMs: number;
}

interface SessionPatternAccumulator {
  installIds: Set<string>;
  sessionCount: number;
  totalDurationsMs: number[];
  stepMeta: Array<{ key: string; label: string; kind: "screen" | "action" }>;
  stepDurationsMs: number[][];
}

function aggregateTopSessionPatterns(rows: ReadonlyArray<Record<string, unknown>>): DiagnosticsSessionPatternRow[] {
  const sessions = new Map<string, { installId: string; steps: CollapsedSessionStep[] }>();

  for (const row of rows) {
    const eventName = String(row.event_name ?? "");
    if (SESSION_PATTERN_EXCLUDED_EVENTS.has(eventName)) {
      continue;
    }

    const installId = String(row.install_id ?? "");
    const sessionId = String(row.session_id ?? "");
    const sessionKey = `${installId}\0${sessionId}`;
    const eventTsMs = Number(row.event_ts_ms ?? 0);

    let key: string;
    let label: string;
    let kind: "screen" | "action";

    if (eventName === "screen_view") {
      const screenId = extractScreenIdFromEvent(row.params_json, row.screen);
      key = `screen:${screenId}`;
      label = SCREEN_LABEL_MAP.get(screenId) ?? formatTitleCase(screenId, /_+/g);
      kind = "screen";
    } else {
      const rawFeatureKey = typeof row.feature_key === "string" ? row.feature_key.trim() : "";
      key = rawFeatureKey.length > 0 ? rawFeatureKey : eventName;
      label = FEATURE_LABEL_MAP.get(key) ?? formatTitleCase(key, /[:_]+/g);
      kind = "action";
    }

    let session = sessions.get(sessionKey);
    if (!session) {
      session = { installId, steps: [] };
      sessions.set(sessionKey, session);
    }

    const lastStep = session.steps[session.steps.length - 1];
    if (lastStep && lastStep.key === key) {
      lastStep.endTsMs = eventTsMs;
    } else {
      session.steps.push({
        key,
        label,
        kind,
        startTsMs: eventTsMs,
        endTsMs: eventTsMs,
      });
    }
  }

  const totalAnalyzedSessions = sessions.size;
  if (totalAnalyzedSessions === 0) {
    return [];
  }

  const patternsByKey = new Map<string, SessionPatternAccumulator>();

  for (const session of sessions.values()) {
    const keptSteps = session.steps.slice(0, SESSION_PATTERN_MAX_STEPS);

    // JSON-encode step keys so arbitrary client screen_ids (e.g. containing ">") cannot collide.
    const patternKey = JSON.stringify(keptSteps.map((s) => s.key));
    let acc = patternsByKey.get(patternKey);
    if (!acc) {
      acc = {
        installIds: new Set<string>(),
        sessionCount: 0,
        totalDurationsMs: [],
        stepMeta: keptSteps.map((s) => ({ key: s.key, label: s.label, kind: s.kind })),
        stepDurationsMs: keptSteps.map(() => []),
      };
      patternsByKey.set(patternKey, acc);
    }

    acc.installIds.add(session.installId);
    acc.sessionCount += 1;

    const firstStep = keptSteps[0]!;
    const lastStep = keptSteps[keptSteps.length - 1]!;
    acc.totalDurationsMs.push(clampSessionDurationMs(lastStep.endTsMs - firstStep.startTsMs));

    for (let i = 0; i < keptSteps.length; i++) {
      const step = keptSteps[i]!;
      // Look up the next step in the un-truncated session so a capped 8th step still uses step 9's start time.
      const nextStep = session.steps[i + 1];
      let durationMs: number | null;
      if (nextStep) {
        durationMs = clampSessionDurationMs(nextStep.startTsMs - step.startTsMs);
      } else if (step.endTsMs > step.startTsMs) {
        durationMs = clampSessionDurationMs(step.endTsMs - step.startTsMs);
      } else {
        durationMs = null;
      }

      if (durationMs !== null) {
        acc.stepDurationsMs[i]!.push(durationMs);
      }
    }
  }

  const patterns: DiagnosticsSessionPatternRow[] = [];
  for (const [patternKey, acc] of patternsByKey.entries()) {
    const pctOfSessions = Math.min(
      100,
      Math.max(0, Math.round((acc.sessionCount / totalAnalyzedSessions) * 1000) / 10),
    );
    const steps: DiagnosticsSessionPatternStep[] = acc.stepMeta.map((meta, idx) => {
      const durations = acc.stepDurationsMs[idx] ?? [];
      return {
        key: meta.key,
        label: meta.label,
        kind: meta.kind,
        medianDurationMs: durations.length > 0 ? computeMedianInt(durations) : null,
        avgDurationMs: durations.length > 0 ? computeMeanInt(durations) : null,
      };
    });

    patterns.push({
      patternKey,
      uniqueUsers: acc.installIds.size,
      sessionCount: acc.sessionCount,
      pctOfSessions,
      medianTotalDurationMs: computeMedianInt(acc.totalDurationsMs),
      steps,
    });
  }

  patterns.sort((a, b) => {
    if (b.uniqueUsers !== a.uniqueUsers) return b.uniqueUsers - a.uniqueUsers;
    if (b.sessionCount !== a.sessionCount) return b.sessionCount - a.sessionCount;
    return a.patternKey.localeCompare(b.patternKey);
  });

  return patterns.slice(0, SESSION_PATTERN_TOP_LIMIT);
}

export async function getDiagnosticsSummary(
  client: Client,
  window: DiagnosticsSummaryWindow,
  nowMs?: number,
): Promise<DiagnosticsSummaryResponse> {
  await ensureDiagnosticsSchema(client);
  await ensureAuthSchema(client);
  await ensureSyncSchema(client);
  await ensureAiCreditsSchema(client);
  await ensureCuratedFoodsSchema(client);

  const now = nowMs ?? Date.now();
  const generatedAt = new Date(now).toISOString();

  const cutoff24hMs = now - DAY_MS;
  const cutoff30dMs = now - 30 * DAY_MS;
  const cutoff90dMs = now - 90 * DAY_MS;
  const windowCutoffMs = window === "24h" ? cutoff24hMs : window === "90d" ? cutoff90dMs : cutoff30dMs;
  const windowCutoffIso = new Date(windowCutoffMs).toISOString();

  const cutoff24hIso = new Date(cutoff24hMs).toISOString();
  const cutoff30dIso = new Date(cutoff30dMs).toISOString();
  const cutoff90dIso = new Date(cutoff90dMs).toISOString();
  const cutoff7dIso = new Date(now - 7 * DAY_MS).toISOString();

  const nowDate = new Date(now);
  const todayUtcStartMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
  const seriesStartMs = todayUtcStartMs - 29 * DAY_MS;

  const [
    activeInstallsResult,
    signedInUsersResult,
    anonymousInstallsResult,
    anonymousSyncOwnersResult,
    windowTotalsResult,
    errors24hResult,
    spans24hResult,
    dailySeriesResult,
    featureUsageResult,
    recentErrorsResult,
    slowSpansResult,
    recentOwnerUsersResult,
    recentAnonymousInstallsResult,
    aiUsageByModelResult,
    aiUsageByFeatureResult,
    aiInsufficientResult,
    aiLedgerWindowResult,
    unrecognisedBarcodesResult,
    activeCuratedBarcodesResult,
    sessionEventsResult,
  ] = await client.batch(
    [
      {
        sql: `SELECT
                COUNT(DISTINCT CASE WHEN event_ts_ms >= ? THEN install_id END) AS active_24h,
                COUNT(DISTINCT CASE WHEN event_ts_ms >= ? THEN install_id END) AS active_30d,
                COUNT(DISTINCT CASE WHEN event_ts_ms >= ? THEN install_id END) AS active_90d
              FROM analytics_events
              WHERE event_ts_ms >= ?`,
        args: [cutoff24hMs, cutoff30dMs, cutoff90dMs, cutoff90dMs],
      },
      {
        sql: `SELECT
                COUNT(DISTINCT CASE WHEN activity_at >= ? THEN owner_id END) AS active_24h,
                COUNT(DISTINCT CASE WHEN activity_at >= ? THEN owner_id END) AS active_30d,
                COUNT(DISTINCT CASE WHEN activity_at >= ? THEN owner_id END) AS active_90d
              FROM (
                SELECT owner_id, last_used_at AS activity_at
                FROM auth_sessions
                UNION ALL
                SELECT owner_id, last_sync_at AS activity_at
                FROM sync_devices
              )
              WHERE activity_at >= ?
                AND owner_id IN (SELECT owner_id FROM owner_identities)`,
        args: [cutoff24hIso, cutoff30dIso, cutoff90dIso, cutoff90dIso],
      },
      {
        sql: `SELECT
                COALESCE(SUM(CASE WHEN max_logged_in_24h = 0 THEN 1 ELSE 0 END), 0) AS anon_24h,
                COALESCE(SUM(CASE WHEN max_logged_in_30d = 0 THEN 1 ELSE 0 END), 0) AS anon_30d,
                COALESCE(SUM(CASE WHEN max_logged_in_90d = 0 THEN 1 ELSE 0 END), 0) AS anon_90d
              FROM (
                SELECT
                  install_id,
                  MAX(CASE WHEN event_ts_ms >= ? THEN logged_in END) AS max_logged_in_24h,
                  MAX(CASE WHEN event_ts_ms >= ? THEN logged_in END) AS max_logged_in_30d,
                  MAX(CASE WHEN event_ts_ms >= ? THEN logged_in END) AS max_logged_in_90d
                FROM analytics_events
                WHERE event_ts_ms >= ?
                GROUP BY install_id
              )`,
        args: [cutoff24hMs, cutoff30dMs, cutoff90dMs, cutoff90dMs],
      },
      {
        sql: `SELECT
                COUNT(DISTINCT CASE WHEN sd.last_sync_at >= ? THEN sd.owner_id END) AS anon_24h,
                COUNT(DISTINCT CASE WHEN sd.last_sync_at >= ? THEN sd.owner_id END) AS anon_30d,
                COUNT(DISTINCT CASE WHEN sd.last_sync_at >= ? THEN sd.owner_id END) AS anon_90d
              FROM sync_devices sd
              WHERE sd.last_sync_at >= ?
                AND NOT EXISTS (SELECT 1 FROM owner_identities oi WHERE oi.owner_id = sd.owner_id)`,
        args: [cutoff24hIso, cutoff30dIso, cutoff90dIso, cutoff90dIso],
      },
      {
        sql: `SELECT
                COUNT(*) AS events_in_window,
                COUNT(DISTINCT install_id || ':' || session_id) AS sessions_in_window
              FROM analytics_events
              WHERE event_ts_ms >= ?`,
        args: [windowCutoffMs],
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM diagnostics_logs WHERE received_at >= ? AND severity_number >= 17`,
        args: [cutoff24hIso],
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM diagnostics_spans WHERE received_at >= ?`,
        args: [cutoff24hIso],
      },
      {
        sql: `SELECT
                strftime('%Y-%m-%d', event_ts_ms / 1000, 'unixepoch') AS day,
                COUNT(DISTINCT install_id) AS active_installs,
                COUNT(*) AS events
              FROM analytics_events
              WHERE event_ts_ms >= ? AND event_ts_ms <= ?
              GROUP BY day
              ORDER BY day ASC`,
        args: [seriesStartMs, now],
      },
      {
        sql: `SELECT
                feature_key,
                COUNT(*) AS events,
                COUNT(DISTINCT install_id) AS unique_installs
              FROM analytics_events
              WHERE event_ts_ms >= ?
              GROUP BY feature_key`,
        args: [windowCutoffMs],
      },
      {
        sql: `WITH ranked AS (
                SELECT
                  id,
                  received_at,
                  severity_text,
                  error_type,
                  screen_id,
                  body,
                  platform,
                  app_version,
                  COUNT(*) OVER (PARTITION BY error_type, screen_id, body) AS occurrence_count,
                  ROW_NUMBER() OVER (
                    PARTITION BY error_type, screen_id, body
                    ORDER BY received_at DESC, rowid DESC
                  ) AS rn
                FROM diagnostics_logs
                WHERE severity_number >= 17
              )
              SELECT id, received_at, severity_text, error_type, screen_id, body, platform, app_version, occurrence_count
              FROM ranked
              WHERE rn = 1
              ORDER BY received_at DESC
              LIMIT 25`,
        args: [],
      },
      {
        sql: `SELECT name, duration_ms, status_code
              FROM diagnostics_spans
              WHERE received_at >= ?`,
        args: [cutoff7dIso],
      },
      {
        sql: `WITH owner_activity AS (
                SELECT owner_id, MAX(activity_at) AS last_active_at
                FROM (
                  SELECT owner_id, last_used_at AS activity_at
                  FROM auth_sessions
                  UNION ALL
                  SELECT owner_id, last_sync_at AS activity_at
                  FROM sync_devices
                )
                GROUP BY owner_id
              ),
              ranked_identities AS (
                SELECT
                  owner_id,
                  CASE WHEN email IS NOT NULL AND TRIM(email) != '' THEN TRIM(email) ELSE NULL END AS email,
                  provider,
                  ROW_NUMBER() OVER (
                    PARTITION BY owner_id
                    ORDER BY
                      CASE WHEN email IS NOT NULL AND TRIM(email) != '' THEN 0 ELSE 1 END ASC,
                      updated_at DESC,
                      created_at DESC,
                      provider ASC
                  ) AS rn
                FROM owner_identities
              )
              SELECT
                oa.owner_id AS user_id,
                ri.email AS email,
                COALESCE(ri.provider, 'anonymous') AS provider,
                oa.last_active_at AS last_active_at
              FROM owner_activity oa
              LEFT JOIN ranked_identities ri
                ON ri.owner_id = oa.owner_id AND ri.rn = 1
              WHERE ri.owner_id IS NOT NULL
                 OR EXISTS (SELECT 1 FROM sync_devices sd WHERE sd.owner_id = oa.owner_id)
              ORDER BY oa.last_active_at DESC, oa.owner_id ASC
              LIMIT 10`,
        args: [],
      },
      {
        sql: `SELECT
                install_id AS user_id,
                MAX(event_ts_ms) AS last_active_ts_ms
              FROM analytics_events
              GROUP BY install_id
              HAVING MAX(logged_in) = 0
              ORDER BY last_active_ts_ms DESC, install_id ASC
              LIMIT 10`,
        args: [],
      },
      {
        sql: `SELECT
                model,
                COUNT(*) AS requests,
                SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd
              FROM ai_usage_events
              WHERE created_at >= ? AND status != 'insufficient_credits'
              GROUP BY model
              ORDER BY estimated_cost_usd DESC, requests DESC, model ASC`,
        args: [windowCutoffIso],
      },
      {
        sql: `SELECT
                feature,
                COUNT(*) AS requests,
                SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_count,
                SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS error_count,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd
              FROM ai_usage_events
              WHERE created_at >= ? AND status != 'insufficient_credits'
              GROUP BY feature
              ORDER BY estimated_cost_usd DESC, requests DESC, feature ASC`,
        args: [windowCutoffIso],
      },
      {
        sql: `SELECT COUNT(*) AS cnt
              FROM ai_usage_events
              WHERE created_at >= ? AND status = 'insufficient_credits'`,
        args: [windowCutoffIso],
      },
      {
        sql: `SELECT
                MAX(
                  0,
                  COALESCE(
                    SUM(
                      CASE
                        WHEN reason = 'food_photo_snap' THEN -delta
                        WHEN reason = 'refund_upstream_error' THEN -delta
                        ELSE 0
                      END
                    ),
                    0
                  )
                ) AS credits_spent,
                COALESCE(SUM(CASE WHEN revenue_usd > 0 THEN revenue_usd ELSE 0 END), 0) AS gross_revenue_usd
              FROM ai_credit_ledger
              WHERE created_at >= ?`,
        args: [windowCutoffIso],
      },
      {
        sql: `SELECT barcode, miss_count, first_seen_at, last_seen_at
              FROM unrecognised_barcodes
              ORDER BY miss_count DESC, last_seen_at DESC`,
        args: [],
      },
      {
        sql: `SELECT barcode
              FROM curated_foods
              WHERE archived = 0 AND barcode IS NOT NULL AND TRIM(barcode) != ''`,
        args: [],
      },
      {
        sql: `SELECT
                install_id,
                session_id,
                event_name,
                feature_key,
                screen,
                params_json,
                event_ts_ms
              FROM analytics_events
              WHERE event_ts_ms >= ?
                AND event_name NOT IN ('app_open', 'sync_complete', 'sync_error')
              ORDER BY
                install_id ASC,
                session_id ASC,
                sequence_index IS NULL ASC,
                sequence_index ASC,
                event_ts_ms ASC,
                rowid ASC`,
        args: [windowCutoffMs],
      },
    ],
    "read",
  );

  const activeInstallsRow = activeInstallsResult?.rows[0];
  const activeInstalls24h = Number(activeInstallsRow?.active_24h ?? 0);
  const activeInstalls30d = Number(activeInstallsRow?.active_30d ?? 0);
  const activeInstalls90d = Number(activeInstallsRow?.active_90d ?? 0);
  const activeInstallsInWindow =
    window === "24h" ? activeInstalls24h : window === "90d" ? activeInstalls90d : activeInstalls30d;

  const signedInUsersRow = signedInUsersResult?.rows[0];
  const signedInUsers24h = Number(signedInUsersRow?.active_24h ?? 0);
  const signedInUsers30d = Number(signedInUsersRow?.active_30d ?? 0);
  const signedInUsers90d = Number(signedInUsersRow?.active_90d ?? 0);

  const anonymousInstallsRow = anonymousInstallsResult?.rows[0];
  const anonymousSyncOwnersRow = anonymousSyncOwnersResult?.rows[0];
  const anonymousUsers24h = Number(anonymousInstallsRow?.anon_24h ?? 0) + Number(anonymousSyncOwnersRow?.anon_24h ?? 0);
  const anonymousUsers30d = Number(anonymousInstallsRow?.anon_30d ?? 0) + Number(anonymousSyncOwnersRow?.anon_30d ?? 0);
  const anonymousUsers90d = Number(anonymousInstallsRow?.anon_90d ?? 0) + Number(anonymousSyncOwnersRow?.anon_90d ?? 0);

  const activeUsers24h = signedInUsers24h + anonymousUsers24h;
  const activeUsers30d = signedInUsers30d + anonymousUsers30d;
  const activeUsers90d = signedInUsers90d + anonymousUsers90d;

  const totalsRow = windowTotalsResult?.rows[0];
  const eventsInWindow = Number(totalsRow?.events_in_window ?? 0);
  const sessionsInWindow = Number(totalsRow?.sessions_in_window ?? 0);
  const errorsLast24h = Number(errors24hResult?.rows[0]?.cnt ?? 0);
  const spansLast24h = Number(spans24hResult?.rows[0]?.cnt ?? 0);

  // Zero-fill last 30 UTC days
  const dailyMap = new Map<string, { activeInstalls: number; events: number }>();
  for (const row of dailySeriesResult?.rows ?? []) {
    const day = String(row.day);
    dailyMap.set(day, {
      activeInstalls: Number(row.active_installs ?? 0),
      events: Number(row.events ?? 0),
    });
  }
  const dailyActive30d: DiagnosticsDailyActiveRow[] = [];
  for (let i = 0; i < 30; i++) {
    const date = formatUtcDate(seriesStartMs + i * DAY_MS);
    const entry = dailyMap.get(date);
    dailyActive30d.push({
      date,
      activeInstalls: entry?.activeInstalls ?? 0,
      events: entry?.events ?? 0,
    });
  }

  // Feature usage vs unused catalogue
  const featureStatsMap = new Map<string, { events: number; uniqueInstalls: number }>();
  for (const row of featureUsageResult?.rows ?? []) {
    featureStatsMap.set(String(row.feature_key), {
      events: Number(row.events ?? 0),
      uniqueInstalls: Number(row.unique_installs ?? 0),
    });
  }

  const mostUsedFeatures: DiagnosticsFeatureUsageRow[] = [];
  const unusedFeatures: Array<{ key: string; label: string; category: string }> = [];

  for (const def of APP_ANALYTICS_FEATURE_CATALOGUE) {
    const stat = featureStatsMap.get(def.key);
    if (stat && stat.events > 0) {
      const rawPct =
        activeInstallsInWindow > 0 ? Math.round((stat.uniqueInstalls / activeInstallsInWindow) * 1000) / 10 : 0;
      const pctOfActiveInstalls = Math.min(100, Math.max(0, rawPct));
      mostUsedFeatures.push({
        key: def.key,
        label: def.label,
        category: def.category,
        events: stat.events,
        uniqueInstalls: stat.uniqueInstalls,
        pctOfActiveInstalls,
      });
    } else {
      unusedFeatures.push({
        key: def.key,
        label: def.label,
        category: def.category,
      });
    }
  }

  mostUsedFeatures.sort((a, b) => {
    if (b.events !== a.events) return b.events - a.events;
    if (b.uniqueInstalls !== a.uniqueInstalls) return b.uniqueInstalls - a.uniqueInstalls;
    return a.key.localeCompare(b.key);
  });

  const recentErrors: DiagnosticsErrorLogRow[] = (recentErrorsResult?.rows ?? []).map((row) => ({
    id: String(row.id),
    receivedAt: String(row.received_at),
    severity: String(row.severity_text),
    errorType: row.error_type == null ? null : String(row.error_type),
    screenId: row.screen_id == null ? null : String(row.screen_id),
    body: String(row.body),
    platform: row.platform == null ? null : String(row.platform),
    appVersion: row.app_version == null ? null : String(row.app_version),
    count: Math.max(1, Number(row.occurrence_count ?? 1)),
  }));

  // Group spans by name over last 7d and compute p50 / p95 / max
  const spansByName = new Map<string, { durations: number[]; errorCount: number }>();
  for (const row of slowSpansResult?.rows ?? []) {
    const name = String(row.name);
    const durationMs = Math.max(0, Number(row.duration_ms ?? 0));
    const statusCode = Number(row.status_code ?? 0);
    let bucket = spansByName.get(name);
    if (!bucket) {
      bucket = { durations: [], errorCount: 0 };
      spansByName.set(name, bucket);
    }
    bucket.durations.push(durationMs);
    if (statusCode === 2) {
      bucket.errorCount += 1;
    }
  }

  const slowSpans: DiagnosticsSlowSpanRow[] = [];
  for (const [name, bucket] of spansByName.entries()) {
    bucket.durations.sort((a, b) => a - b);
    const maxVal = bucket.durations[bucket.durations.length - 1] ?? 0;
    slowSpans.push({
      name,
      count: bucket.durations.length,
      errorCount: bucket.errorCount,
      p50Ms: percentile(bucket.durations, 50),
      p95Ms: percentile(bucket.durations, 95),
      maxMs: Math.round(maxVal * 100) / 100,
    });
  }

  slowSpans.sort((a, b) => {
    if (b.p95Ms !== a.p95Ms) return b.p95Ms - a.p95Ms;
    if (b.maxMs !== a.maxMs) return b.maxMs - a.maxMs;
    return a.name.localeCompare(b.name);
  });

  const recentActiveCandidates: DiagnosticsRecentActiveUserRow[] = [];

  for (const row of recentOwnerUsersResult?.rows ?? []) {
    const rawProvider = String(row.provider ?? "");
    const provider = rawProvider === "anonymous" ? "anonymous" : AuthProviderSchema.safeParse(rawProvider).data;
    if (!provider) continue;

    const userId = String(row.user_id ?? "").trim();
    const email = row.email == null ? null : String(row.email);
    const lastActiveAt = String(row.last_active_at ?? "");
    if (!userId || !lastActiveAt) continue;

    recentActiveCandidates.push({
      email,
      userId,
      lastActiveAt,
      provider,
    });
  }

  for (const row of recentAnonymousInstallsResult?.rows ?? []) {
    const userId = String(row.user_id ?? "").trim();
    const tsMs = Number(row.last_active_ts_ms);
    if (!userId || !Number.isFinite(tsMs)) continue;

    recentActiveCandidates.push({
      email: null,
      userId,
      lastActiveAt: new Date(tsMs).toISOString(),
      provider: "anonymous",
    });
  }

  const recentActiveUsers = recentActiveCandidates
    .sort((a, b) => {
      const aTs = Date.parse(a.lastActiveAt);
      const bTs = Date.parse(b.lastActiveAt);
      if (Number.isFinite(aTs) && Number.isFinite(bTs) && bTs !== aTs) {
        return bTs - aTs;
      }
      if (b.lastActiveAt !== a.lastActiveAt) {
        return b.lastActiveAt > a.lastActiveAt ? 1 : -1;
      }
      const aId = a.userId ?? a.email ?? "";
      const bId = b.userId ?? b.email ?? "";
      return aId.localeCompare(bId);
    })
    .slice(0, 10);

  let aiRequests = 0;
  let aiSuccessCount = 0;
  let aiErrorCount = 0;
  let aiInputTokens = 0;
  let aiOutputTokens = 0;
  let aiCachedTokens = 0;
  let aiEstimatedCostUsd = 0;

  const byModel: AiUsageModelBreakdown[] = (aiUsageByModelResult?.rows ?? []).map((row) => {
    const requests = Number(row.requests ?? 0);
    const successCount = Number(row.success_count ?? 0);
    const errorCount = Number(row.error_count ?? 0);
    const inputTokens = Number(row.input_tokens ?? 0);
    const outputTokens = Number(row.output_tokens ?? 0);
    const cachedTokens = Number(row.cached_tokens ?? 0);
    const estimatedCostUsd = Math.round(Math.max(0, Number(row.estimated_cost_usd ?? 0)) * 1_000_000) / 1_000_000;

    aiRequests += requests;
    aiSuccessCount += successCount;
    aiErrorCount += errorCount;
    aiInputTokens += inputTokens;
    aiOutputTokens += outputTokens;
    aiCachedTokens += cachedTokens;
    aiEstimatedCostUsd += estimatedCostUsd;

    return {
      model: String(row.model),
      requests,
      successCount,
      errorCount,
      inputTokens,
      outputTokens,
      cachedTokens,
      estimatedCostUsd,
    };
  });

  aiEstimatedCostUsd = Math.round(aiEstimatedCostUsd * 1_000_000) / 1_000_000;
  const byFeature: AiUsageFeatureBreakdown[] = (aiUsageByFeatureResult?.rows ?? []).map((row) => ({
    feature: String(row.feature),
    requests: Number(row.requests ?? 0),
    successCount: Number(row.success_count ?? 0),
    errorCount: Number(row.error_count ?? 0),
    inputTokens: Number(row.input_tokens ?? 0),
    outputTokens: Number(row.output_tokens ?? 0),
    cachedTokens: Number(row.cached_tokens ?? 0),
    estimatedCostUsd: Math.round(Math.max(0, Number(row.estimated_cost_usd ?? 0)) * 1_000_000) / 1_000_000,
  }));

  const insufficientCreditsCount = Number(aiInsufficientResult?.rows[0]?.cnt ?? 0);
  const aiLedgerRow = aiLedgerWindowResult?.rows[0];
  const creditsSpent = Number(aiLedgerRow?.credits_spent ?? 0);
  const grossRevenueUsd = Math.round(Math.max(0, Number(aiLedgerRow?.gross_revenue_usd ?? 0)) * 1_000_000) / 1_000_000;

  const creditPriceUsd = parseNonNegativeFloatEnv("DIANA_AI_CREDIT_PRICE_USD") ?? AI_DEFAULT_CREDIT_PRICE_USD;
  const paymentFeeRate = Math.min(
    1,
    Math.max(0, parseNonNegativeFloatEnv("DIANA_AI_PAYMENT_FEE_RATE") ?? AI_DEFAULT_PAYMENT_FEE_RATE),
  );

  // Total net profit reflects all AI spend (including free nutrition-label fallbacks),
  // while paid-snap unit economics are computed strictly from paid `food_photo` usage.
  const totalProfit = computeAiProfitSummary({
    requests: aiRequests,
    successCount: aiSuccessCount,
    estimatedCostUsd: aiEstimatedCostUsd,
    grossRevenueUsd,
    creditPriceUsd,
    paymentFeeRate,
  });

  const paidFeature = byFeature.find((row) => row.feature === "food_photo");
  const paidUnitProfit = computeAiProfitSummary({
    requests: paidFeature?.requests ?? 0,
    successCount: paidFeature?.successCount ?? 0,
    estimatedCostUsd: paidFeature?.estimatedCostUsd ?? 0,
    grossRevenueUsd,
    creditPriceUsd,
    paymentFeeRate,
  });

  const aiUsage: AiUsageSummary = {
    requests: aiRequests,
    successCount: aiSuccessCount,
    errorCount: aiErrorCount,
    insufficientCreditsCount,
    creditsSpent,
    inputTokens: aiInputTokens,
    outputTokens: aiOutputTokens,
    cachedTokens: aiCachedTokens,
    estimatedCostUsd: aiEstimatedCostUsd,
    avgCostPerRequestUsd: paidUnitProfit.avgCostPerRequestUsd,
    grossRevenueUsd,
    netRevenueUsd: totalProfit.netRevenueUsd,
    netProfitUsd: totalProfit.netProfitUsd,
    creditPriceUsd,
    paymentFeeRate,
    unitNetRevenueUsd: paidUnitProfit.unitNetRevenueUsd,
    unitProfitUsd: paidUnitProfit.unitProfitUsd,
    unitMarginPct: paidUnitProfit.unitMarginPct,
    byModel,
    byFeature,
  };

  const activeCuratedBarcodes = new Set<string>();
  for (const row of activeCuratedBarcodesResult?.rows ?? []) {
    const rawBarcode = String(row.barcode ?? "");
    for (const candidate of getBarcodeLookupCandidates(rawBarcode)) {
      activeCuratedBarcodes.add(candidate);
    }
  }

  let unrecognisedUniqueCount = 0;
  let unrecognisedTotalMisses = 0;
  let unrecognisedSeenInWindowCount = 0;
  const unrecognisedItems: DiagnosticsUnrecognisedBarcodeRow[] = [];

  for (const row of unrecognisedBarcodesResult?.rows ?? []) {
    const barcode = String(row.barcode ?? "");
    if (activeCuratedBarcodes.has(barcode)) {
      continue;
    }

    const missCount = Math.floor(Number(row.miss_count ?? 0));
    const firstSeenAt = String(row.first_seen_at);
    const lastSeenAt = String(row.last_seen_at);

    unrecognisedUniqueCount += 1;
    unrecognisedTotalMisses += missCount;
    if (lastSeenAt >= windowCutoffIso) {
      unrecognisedSeenInWindowCount += 1;
    }
    if (unrecognisedItems.length < UNRECOGNISED_BARCODES_SUMMARY_LIMIT) {
      unrecognisedItems.push({
        barcode,
        missCount,
        firstSeenAt,
        lastSeenAt,
      });
    }
  }

  const unrecognisedBarcodes: DiagnosticsUnrecognisedBarcodesSummary = {
    uniqueCount: unrecognisedUniqueCount,
    totalMisses: unrecognisedTotalMisses,
    seenInWindowCount: unrecognisedSeenInWindowCount,
    items: unrecognisedItems,
  };

  const topSessionPatterns = aggregateTopSessionPatterns(
    (sessionEventsResult?.rows ?? []) as unknown as ReadonlyArray<Record<string, unknown>>,
  );

  const summary: DiagnosticsSummaryResponse = {
    ok: true,
    window,
    generatedAt,
    activeUsers: {
      last24h: activeUsers24h,
      last30d: activeUsers30d,
      last90d: activeUsers90d,
    },
    anonymousUsers: {
      last24h: anonymousUsers24h,
      last30d: anonymousUsers30d,
      last90d: anonymousUsers90d,
    },
    activeInstalls: {
      last24h: activeInstalls24h,
      last30d: activeInstalls30d,
      last90d: activeInstalls90d,
    },
    recentActiveUsers,
    totals: {
      eventsInWindow,
      sessionsInWindow,
      errorsLast24h,
      spansLast24h,
    },
    dailyActive30d,
    mostUsedFeatures,
    unusedFeatures,
    recentErrors,
    slowSpans: slowSpans.slice(0, 15),
    unrecognisedBarcodes,
    topSessionPatterns,
    aiUsage,
  };

  return DiagnosticsSummaryResponseSchema.parse(summary);
}
