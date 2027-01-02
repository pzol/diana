import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type Client, type InStatement, type InValue, type Row } from "@libsql/client";
import {
  MealMedalSyncPayloadSchema,
  SyncEntityTypeSchema,
  SyncOperationSchema,
  mergeMealMedalStates,
  type SyncEntityType,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  type SyncServerRecord,
  type SyncStatusResponse,
} from "@diana/contracts";

export type SyncDbDriver = "sqlite" | "turso";

export interface SyncDbConfig {
  url: string;
  authToken?: string;
  driver: SyncDbDriver;
}

export interface DefaultSyncDb {
  client: Client;
  driver: SyncDbDriver;
  url: string;
}

export interface PullSyncOptions {
  ownerId: string;
  sinceSeq?: number;
  entityType?: SyncEntityType;
  excludeEntityTypes?: readonly SyncEntityType[];
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  maxBytes?: number;
}

const DEFAULT_PULL_LIMIT = 500;
const MAX_PULL_LIMIT = 1000;
export const MAX_PULL_PAGE_BYTES = 2 * 1024 * 1024;
export const META_LAST_SERVER_SEQ_KEY = "last_server_seq";
const PREFETCH_KEY_CHUNK_SIZE = 200;
const LOCAL_SQLITE_BUSY_TIMEOUT_MS = 5000;

interface ExistingSyncRow {
  clientUpdatedAt: string;
  op: string;
  dateKey: string | null;
  payloadJson: string | null;
}

export class DeletedOwnerError extends Error {
  constructor(ownerId: string) {
    super(`Account has been deleted for owner ${ownerId}`);
    this.name = "DeletedOwnerError";
  }
}

export function hashOwnerId(ownerId: string): string {
  return crypto.createHash("sha256").update(ownerId, "utf8").digest("hex");
}

function syncRecordKey(entityType: string, recordId: string): string {
  return `${entityType}\0${recordId}`;
}

export const DELETED_OWNERS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS deleted_owners (
    owner_id_hash TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL
  )`;

const SCHEMA_STATEMENTS = [
  DELETED_OWNERS_SCHEMA_SQL,
  `CREATE TABLE IF NOT EXISTS sync_records (
    owner_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    record_id TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    date_key TEXT,
    payload_json TEXT,
    client_updated_at TEXT NOT NULL,
    server_seq INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (owner_id, entity_type, record_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sync_records_owner_seq ON sync_records (owner_id, server_seq)`,
  `CREATE INDEX IF NOT EXISTS idx_sync_records_owner_type_date ON sync_records (owner_id, entity_type, date_key)`,
  `CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sync_devices (
    owner_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    app_version TEXT,
    build_number INTEGER,
    last_sync_at TEXT NOT NULL,
    last_server_seq INTEGER NOT NULL,
    PRIMARY KEY (owner_id, device_id)
  )`,
] as const;

const initializedClients = new WeakMap<Client, Promise<void>>();
const clientDrivers = new WeakMap<Client, SyncDbDriver>();
const localPragmaClients = new WeakMap<Client, Promise<void>>();
let cachedDefaultSyncDb: DefaultSyncDb | null = null;

export function detectSyncDbDriver(url: string): SyncDbDriver {
  if (url.startsWith("libsql://") || url.startsWith("https://")) {
    return "turso";
  }
  return "sqlite";
}

function ensureLocalSqliteDir(url: string): void {
  if (url === ":memory:" || url.startsWith("file::memory:")) {
    return;
  }
  if (!url.startsWith("file:")) {
    return;
  }
  const withoutQuery = url.split("?")[0] ?? url;
  const rawPath = withoutQuery.startsWith("file://")
    ? withoutQuery.slice("file://".length)
    : withoutQuery.slice("file:".length);
  if (!rawPath || rawPath === ":memory:") {
    return;
  }
  const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
}

export function resolveSyncDbConfig(): SyncDbConfig {
  const envUrl = process.env.DIANA_SYNC_DB_URL?.trim();
  const url = envUrl && envUrl.length > 0 ? envUrl : `file:${path.join(process.cwd(), "data", "diana-sync.sqlite")}`;
  const envToken = process.env.DIANA_SYNC_AUTH_TOKEN?.trim();
  const authToken = envToken && envToken.length > 0 ? envToken : undefined;
  const driver = detectSyncDbDriver(url);

  if (driver === "sqlite") {
    ensureLocalSqliteDir(url);
  }

  return authToken ? { url, authToken, driver } : { url, driver };
}

/** Records which backend a client talks to, so schema init can skip local-only SQLite PRAGMAs on Turso. */
export function markSyncDbClientDriver(client: Client, driver: SyncDbDriver): void {
  clientDrivers.set(client, driver);
}

/** Driver recorded for a client created by `createSyncDbClient` / `getDefaultSyncDb`, if known. */
export function getSyncDbClientDriver(client: Client): SyncDbDriver | undefined {
  return clientDrivers.get(client);
}

/**
 * Applies local SQLite connection PRAGMAs (`busy_timeout`, WAL) at most once per client. Skipped for
 * clients known to target Turso, where they are pointless remote round trips. Never rejects.
 */
export function ensureLocalSqlitePragmas(client: Client): Promise<void> {
  if (clientDrivers.get(client) === "turso") {
    return Promise.resolve();
  }
  let pragmaPromise = localPragmaClients.get(client);
  if (!pragmaPromise) {
    pragmaPromise = (async () => {
      try {
        await client.execute("PRAGMA busy_timeout = 5000");
        await client.execute("PRAGMA journal_mode = WAL");
      } catch {
        // Remote libSQL HTTP endpoints of unknown driver may ignore or reject local SQLite pragmas.
      }
    })();
    localPragmaClients.set(client, pragmaPromise);
  }
  return pragmaPromise;
}

export function createSyncDbClient(url?: string, authToken?: string): Client {
  if (url !== undefined) {
    const driver = detectSyncDbDriver(url);
    if (driver === "sqlite") {
      ensureLocalSqliteDir(url);
    }
    const client = createClient({
      url,
      ...(authToken ? { authToken } : {}),
      ...(driver === "sqlite" ? { timeout: LOCAL_SQLITE_BUSY_TIMEOUT_MS } : {}),
    });
    markSyncDbClientDriver(client, driver);
    return client;
  }
  const config = resolveSyncDbConfig();
  const client = createClient({
    url: config.url,
    ...(config.authToken ? { authToken: config.authToken } : {}),
    ...(config.driver === "sqlite" ? { timeout: LOCAL_SQLITE_BUSY_TIMEOUT_MS } : {}),
  });
  markSyncDbClientDriver(client, config.driver);
  return client;
}

export function getDefaultSyncDb(): DefaultSyncDb {
  if (cachedDefaultSyncDb) {
    return cachedDefaultSyncDb;
  }
  const config = resolveSyncDbConfig();
  const client = createClient({
    url: config.url,
    ...(config.authToken ? { authToken: config.authToken } : {}),
    ...(config.driver === "sqlite" ? { timeout: LOCAL_SQLITE_BUSY_TIMEOUT_MS } : {}),
  });
  markSyncDbClientDriver(client, config.driver);
  cachedDefaultSyncDb = {
    client,
    driver: config.driver,
    url: config.url,
  };
  return cachedDefaultSyncDb;
}

export function closeSyncDbForTests(): void {
  if (cachedDefaultSyncDb) {
    cachedDefaultSyncDb.client.close();
    cachedDefaultSyncDb = null;
  }
}

export async function ensureSyncSchema(client: Client): Promise<void> {
  let initPromise = initializedClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedClients.delete(client);
    });
  }
  await initPromise;
}

export function verifySyncAuth(request: Request): boolean {
  const expected = process.env.DIANA_SYNC_TOKEN?.trim();
  if (!expected) {
    return true;
  }

  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const provided = match?.[1]?.trim();
  if (!provided) {
    return false;
  }

  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

function compareTimestamps(existingIso: string, incomingIso: string): number {
  const existingTs = Date.parse(existingIso);
  const incomingTs = Date.parse(incomingIso);
  if (!Number.isNaN(existingTs) && !Number.isNaN(incomingTs)) {
    return existingTs - incomingTs;
  }
  if (existingIso > incomingIso) return 1;
  if (existingIso < incomingIso) return -1;
  return 0;
}

function parsePayloadJson(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return {};
}

function rowToServerRecord(row: Row): SyncServerRecord {
  const payloadRaw = row.payload_json;
  const dateKeyRaw = row.date_key;
  return {
    ownerId: String(row.owner_id),
    entityType: SyncEntityTypeSchema.parse(String(row.entity_type)),
    recordId: String(row.record_id),
    op: SyncOperationSchema.parse(String(row.op)),
    dateKey: dateKeyRaw == null ? null : String(dateKeyRaw),
    payload: payloadRaw == null ? null : parsePayloadJson(String(payloadRaw)),
    clientUpdatedAt: String(row.client_updated_at),
    serverSeq: Number(row.server_seq),
    deviceId: String(row.device_id),
    updatedAt: String(row.updated_at),
  };
}

export async function applySyncPush(client: Client, req: SyncPushRequest): Promise<SyncPushResponse> {
  await ensureSyncSchema(client);

  const tx = await client.transaction("write");
  try {
    // All reads (deleted_owners check + sync_meta seq + chunked prefetch of existing rows) go in one batch: 1 round-trip.
    const readStatements: InStatement[] = [
      {
        sql: "SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1",
        args: [hashOwnerId(req.ownerId)],
      },
      {
        sql: "SELECT value FROM sync_meta WHERE key = ?",
        args: [META_LAST_SERVER_SEQ_KEY],
      },
    ];

    if (req.records.length > 0) {
      const uniqueKeys: Array<{ entityType: string; recordId: string }> = [];
      const seenKeys = new Set<string>();
      for (const record of req.records) {
        const key = syncRecordKey(record.entityType, record.recordId);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          uniqueKeys.push({ entityType: record.entityType, recordId: record.recordId });
        }
      }

      for (let offset = 0; offset < uniqueKeys.length; offset += PREFETCH_KEY_CHUNK_SIZE) {
        const chunk = uniqueKeys.slice(offset, offset + PREFETCH_KEY_CHUNK_SIZE);
        const valueTuples = chunk.map(() => "(?, ?)").join(", ");
        const args: InValue[] = [req.ownerId];
        for (const item of chunk) {
          args.push(item.entityType, item.recordId);
        }
        readStatements.push({
          sql: `SELECT entity_type, record_id, client_updated_at, op, date_key, payload_json
                FROM sync_records
                WHERE owner_id = ? AND (entity_type, record_id) IN (VALUES ${valueTuples})`,
          args,
        });
      }
    }

    const [deletedResult, seqResult, ...prefetchResults] = await tx.batch(readStatements);
    if ((deletedResult?.rows.length ?? 0) > 0) {
      throw new DeletedOwnerError(req.ownerId);
    }

    const seqRow = seqResult?.rows[0];
    let serverSeq = seqRow ? Number.parseInt(String(seqRow.value), 10) : 0;
    if (!Number.isFinite(serverSeq) || serverSeq < 0) {
      serverSeq = 0;
    }

    const serverTime = new Date().toISOString();
    let applied = 0;
    let ignoredStale = 0;
    const ackedMutationIds: string[] = [];

    const existingRows = new Map<string, ExistingSyncRow>();
    for (const existingResult of prefetchResults) {
      for (const row of existingResult.rows) {
        existingRows.set(syncRecordKey(String(row.entity_type), String(row.record_id)), {
          clientUpdatedAt: String(row.client_updated_at),
          op: String(row.op),
          dateKey: row.date_key == null ? null : String(row.date_key),
          payloadJson: row.payload_json == null ? null : String(row.payload_json),
        });
      }
    }

    const writeStatements: InStatement[] = [];

    for (const record of req.records) {
      const key = syncRecordKey(record.entityType, record.recordId);
      const existingRow = existingRows.get(key);
      let effectivePayload = record.op === "delete" ? null : (record.payload ?? {});
      let mergedMealMedal = false;
      if (
        record.op === "upsert" &&
        record.entityType === "preferences" &&
        effectivePayload !== null &&
        existingRow &&
        existingRow.op !== "delete" &&
        existingRow.payloadJson !== null
      ) {
        const needsAiPhotoPref = typeof effectivePayload.storeAiFoodPhotos !== "boolean";
        const needsLocationPref = typeof effectivePayload.logFoodLocation !== "boolean";
        const needsMealMedalsPref = typeof effectivePayload.showMealMedals !== "boolean";
        if (needsAiPhotoPref || needsLocationPref || needsMealMedalsPref) {
          const existingPayload = parsePayloadJson(existingRow.payloadJson);
          const preserved: Record<string, unknown> = {};
          if (needsAiPhotoPref && typeof existingPayload.storeAiFoodPhotos === "boolean") {
            preserved.storeAiFoodPhotos = existingPayload.storeAiFoodPhotos;
          }
          if (needsLocationPref && typeof existingPayload.logFoodLocation === "boolean") {
            preserved.logFoodLocation = existingPayload.logFoodLocation;
          }
          if (needsMealMedalsPref && typeof existingPayload.showMealMedals === "boolean") {
            preserved.showMealMedals = existingPayload.showMealMedals;
          }
          if (Object.keys(preserved).length > 0) {
            effectivePayload = {
              ...effectivePayload,
              ...preserved,
            };
          }
        }
      } else if (
        record.op === "upsert" &&
        record.entityType === "meal_medal" &&
        effectivePayload !== null &&
        existingRow &&
        existingRow.op !== "delete" &&
        existingRow.payloadJson !== null
      ) {
        const existingParsed = MealMedalSyncPayloadSchema.safeParse(parsePayloadJson(existingRow.payloadJson));
        const incomingParsed = MealMedalSyncPayloadSchema.safeParse(effectivePayload);
        if (existingParsed.success && incomingParsed.success) {
          effectivePayload = mergeMealMedalStates(existingParsed.data, incomingParsed.data);
          mergedMealMedal = true;
        }
      }
      const payloadJson = effectivePayload === null ? null : JSON.stringify(effectivePayload);
      const dateKey = record.dateKey ?? null;
      let effectiveClientUpdatedAt = record.updatedAt;

      if (existingRow) {
        const cmp = compareTimestamps(existingRow.clientUpdatedAt, record.updatedAt);
        if (cmp > 0) {
          if (mergedMealMedal && payloadJson !== existingRow.payloadJson) {
            effectiveClientUpdatedAt = existingRow.clientUpdatedAt;
          } else {
            ignoredStale += 1;
            ackedMutationIds.push(record.mutationId);
            continue;
          }
        }
        if (
          cmp === 0 &&
          existingRow.op === record.op &&
          existingRow.dateKey === dateKey &&
          existingRow.payloadJson === payloadJson
        ) {
          // Exact duplicate retry: acknowledge idempotently without bumping server_seq.
          ackedMutationIds.push(record.mutationId);
          continue;
        }
      }

      serverSeq += 1;

      writeStatements.push({
        sql: `INSERT INTO sync_records (
                owner_id, entity_type, record_id, op, date_key, payload_json,
                client_updated_at, server_seq, device_id, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (owner_id, entity_type, record_id) DO UPDATE SET
                op = excluded.op,
                date_key = excluded.date_key,
                payload_json = excluded.payload_json,
                client_updated_at = excluded.client_updated_at,
                server_seq = excluded.server_seq,
                device_id = excluded.device_id,
                updated_at = excluded.updated_at`,
        args: [
          req.ownerId,
          record.entityType,
          record.recordId,
          record.op,
          dateKey,
          payloadJson,
          effectiveClientUpdatedAt,
          serverSeq,
          req.deviceId,
          serverTime,
        ],
      });

      existingRows.set(key, {
        clientUpdatedAt: effectiveClientUpdatedAt,
        op: record.op,
        dateKey,
        payloadJson,
      });

      applied += 1;
      ackedMutationIds.push(record.mutationId);
    }

    if (applied > 0) {
      writeStatements.push({
        sql: `INSERT INTO sync_meta (key, value) VALUES (?, ?)
              ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        args: [META_LAST_SERVER_SEQ_KEY, String(serverSeq)],
      });
    }

    writeStatements.push({
      sql: `INSERT INTO sync_devices (
              owner_id, device_id, platform, app_version, build_number, last_sync_at, last_server_seq
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (owner_id, device_id) DO UPDATE SET
              platform = excluded.platform,
              app_version = excluded.app_version,
              build_number = excluded.build_number,
              last_sync_at = excluded.last_sync_at,
              last_server_seq = excluded.last_server_seq`,
      args: [req.ownerId, req.deviceId, req.platform, req.appVersion ?? null, req.build ?? null, serverTime, serverSeq],
    });

    await tx.batch(writeStatements);

    await tx.commit();

    return {
      ok: true,
      ownerId: req.ownerId,
      serverSeq,
      applied,
      ignoredStale,
      ackedMutationIds,
      serverTime,
    };
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function pullSyncRecords(client: Client, opts: PullSyncOptions): Promise<SyncPullResponse> {
  await ensureSyncSchema(client);

  const sinceSeq =
    opts.sinceSeq !== undefined && Number.isFinite(opts.sinceSeq) ? Math.max(0, Math.floor(opts.sinceSeq)) : 0;
  const rawLimit =
    opts.limit !== undefined && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : DEFAULT_PULL_LIMIT;
  const limit = Math.min(MAX_PULL_LIMIT, Math.max(1, rawLimit));
  const maxBytes =
    opts.maxBytes !== undefined && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.floor(opts.maxBytes)
      : MAX_PULL_PAGE_BYTES;

  const filterConditions: string[] = [];
  const filterArgs: InValue[] = [];

  if (opts.entityType !== undefined) {
    filterConditions.push("entity_type = ?");
    filterArgs.push(opts.entityType);
  }
  if (opts.excludeEntityTypes && opts.excludeEntityTypes.length > 0) {
    const placeholders = opts.excludeEntityTypes.map(() => "?").join(", ");
    filterConditions.push(`entity_type NOT IN (${placeholders})`);
    filterArgs.push(...opts.excludeEntityTypes);
  }
  if (opts.dateFrom !== undefined) {
    filterConditions.push("date_key IS NOT NULL AND date_key >= ?");
    filterArgs.push(opts.dateFrom);
  }
  if (opts.dateTo !== undefined) {
    filterConditions.push("date_key IS NOT NULL AND date_key <= ?");
    filterArgs.push(opts.dateTo);
  }

  // Step 1: fetch only server_seq and UTF-8 byte lengths so remote libSQL/Turso never transfers
  // oversized payload_json blobs for rows that will be trimmed by maxBytes.
  const sizeWhere = ["owner_id = ?", "server_seq > ?", ...filterConditions].join(" AND ");
  const sizeResult = await client.execute({
    sql: `SELECT server_seq, LENGTH(CAST(COALESCE(payload_json, '') AS BLOB)) AS payload_bytes
          FROM sync_records
          WHERE ${sizeWhere}
          ORDER BY server_seq ASC
          LIMIT ?`,
    args: [opts.ownerId, sinceSeq, ...filterArgs, limit + 1],
  });

  let hasMore = sizeResult.rows.length > limit;
  const candidateRows = hasMore ? sizeResult.rows.slice(0, limit) : sizeResult.rows;
  const selectedSeqs: number[] = [];
  let cumulativeBytes = 0;

  for (const row of candidateRows) {
    const rowBytes = Number(row.payload_bytes ?? 0);
    if (selectedSeqs.length > 0 && cumulativeBytes + rowBytes > maxBytes) {
      hasMore = true;
      break;
    }
    selectedSeqs.push(Number(row.server_seq));
    cumulativeBytes += rowBytes;
  }

  const firstSeq = selectedSeqs[0];
  const lastSeq = selectedSeqs[selectedSeqs.length - 1];
  if (firstSeq === undefined || lastSeq === undefined) {
    return {
      ownerId: opts.ownerId,
      serverSeq: sinceSeq,
      hasMore: false,
      records: [],
    };
  }

  // Step 2: fetch full rows (including payload_json) only for the byte-bounded page range.
  const pageWhere = ["owner_id = ?", "server_seq >= ?", "server_seq <= ?", ...filterConditions].join(" AND ");
  const pageResult = await client.execute({
    sql: `SELECT owner_id, entity_type, record_id, op, date_key, payload_json,
                 client_updated_at, server_seq, device_id, updated_at
          FROM sync_records
          WHERE ${pageWhere}
          ORDER BY server_seq ASC
          LIMIT ?`,
    args: [opts.ownerId, firstSeq, lastSeq, ...filterArgs, selectedSeqs.length],
  });

  const records = pageResult.rows.map(rowToServerRecord);

  // Derive cursor strictly from the fetched page so concurrent pushes after the query are never skipped.
  const lastRecord = records[records.length - 1];
  const serverSeq = lastRecord ? lastRecord.serverSeq : sinceSeq;

  return {
    ownerId: opts.ownerId,
    serverSeq,
    hasMore,
    records,
  };
}

export async function getSyncStatus(
  client: Client,
  driver: SyncDbDriver,
  ownerId?: string,
): Promise<SyncStatusResponse> {
  await ensureSyncSchema(client);

  // The reads are independent, so one read batch costs a single round-trip on remote libSQL and sees one snapshot.
  const [countsResult, seqResult, lastSyncResult] = await client.batch(
    ownerId
      ? [
          {
            sql: "SELECT entity_type, COUNT(*) AS cnt FROM sync_records WHERE owner_id = ? GROUP BY entity_type",
            args: [ownerId],
          },
          {
            sql: "SELECT COALESCE(MAX(server_seq), 0) AS seq FROM sync_records WHERE owner_id = ?",
            args: [ownerId],
          },
          {
            sql: "SELECT MAX(last_sync_at) AS last_sync_at FROM sync_devices WHERE owner_id = ?",
            args: [ownerId],
          },
        ]
      : [
          "SELECT entity_type, COUNT(*) AS cnt FROM sync_records GROUP BY entity_type",
          { sql: "SELECT value AS seq FROM sync_meta WHERE key = ?", args: [META_LAST_SERVER_SEQ_KEY] },
          "SELECT MAX(last_sync_at) AS last_sync_at FROM sync_devices",
        ],
    "read",
  );

  const countsByType: Record<string, number> = {};
  let totalRecords = 0;
  for (const row of countsResult?.rows ?? []) {
    const entityType = String(row.entity_type);
    const count = Number(row.cnt);
    countsByType[entityType] = count;
    totalRecords += count;
  }

  // sync_meta has no row until the first push, and stores its value as text.
  const parsedSeq = Number.parseInt(String(seqResult?.rows[0]?.seq ?? 0), 10);
  const serverSeq = Number.isFinite(parsedSeq) && parsedSeq >= 0 ? parsedSeq : 0;

  const lastSyncValue = lastSyncResult?.rows[0]?.last_sync_at;
  const lastSyncAt = lastSyncValue != null ? String(lastSyncValue) : null;

  return {
    ok: true,
    driver,
    ...(ownerId ? { ownerId } : {}),
    serverSeq,
    totalRecords,
    countsByType,
    lastSyncAt,
  };
}
