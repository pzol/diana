import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient, type Client, type InStatement } from "@libsql/client";
import { ensureAuthSchema } from "./authDb";
import { ensureMcpOAuthSchema } from "./mcpOAuth";
import { createSyncDbClient, ensureSyncSchema, getSyncDbClientDriver, markSyncDbClientDriver } from "./syncDb";

interface StatementLog {
  sql: string[];
  failed: string[];
}

function sqlOf(stmt: InStatement): string {
  return typeof stmt === "string" ? stmt : stmt.sql;
}

/** Wraps a real in-memory client and records every SQL statement sent through execute/batch. */
function recordingClient(inner: Client): { client: Client; log: StatementLog } {
  const log: StatementLog = { sql: [], failed: [] };
  const client = new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === "execute") {
        return async (stmt: InStatement) => {
          log.sql.push(sqlOf(stmt));
          try {
            return await target.execute(stmt);
          } catch (error) {
            log.failed.push(sqlOf(stmt));
            throw error;
          }
        };
      }
      if (prop === "batch") {
        return async (stmts: InStatement[], mode?: "write" | "read" | "deferred") => {
          log.sql.push(...stmts.map(sqlOf));
          return target.batch(stmts, mode);
        };
      }
      return Reflect.get(target, prop, receiver) as unknown;
    },
  });
  return { client, log };
}

const isLocalPragma = (sql: string) => /PRAGMA\s+(busy_timeout|journal_mode)/i.test(sql);

describe("schema init cold-start statements", () => {
  let inner: Client;

  beforeEach(() => {
    inner = createClient({ url: ":memory:" });
  });

  afterEach(() => {
    inner.close();
  });

  it("records the driver for clients created via createSyncDbClient", () => {
    const local = createSyncDbClient(":memory:");
    try {
      expect(getSyncDbClientDriver(local)).toBe("sqlite");
    } finally {
      local.close();
    }
    expect(getSyncDbClientDriver(inner)).toBeUndefined();
  });

  it("skips local SQLite PRAGMAs for Turso-flagged clients", async () => {
    const { client, log } = recordingClient(inner);
    markSyncDbClientDriver(client, "turso");

    await ensureSyncSchema(client);
    await ensureAuthSchema(client);
    await ensureMcpOAuthSchema(client);

    expect(log.sql.filter(isLocalPragma)).toEqual([]);
    expect(log.failed).toEqual([]);
  });

  it("runs local SQLite PRAGMAs once per client across sync and auth schema init", async () => {
    const { client, log } = recordingClient(inner);
    markSyncDbClientDriver(client, "sqlite");

    await ensureSyncSchema(client);
    await ensureMcpOAuthSchema(client);

    expect(log.sql.filter(isLocalPragma)).toEqual(["PRAGMA busy_timeout = 5000", "PRAGMA journal_mode = WAL"]);
  });

  it("does not issue ALTER TABLE when browser_token_hash already exists", async () => {
    const { client, log } = recordingClient(inner);
    markSyncDbClientDriver(client, "turso");

    await ensureMcpOAuthSchema(client);

    expect(log.sql.some((sql) => /^\s*ALTER TABLE/i.test(sql))).toBe(false);
    expect(log.failed).toEqual([]);
  });

  it("still migrates legacy oauth_auth_requests tables missing browser_token_hash", async () => {
    await inner.execute(`CREATE TABLE oauth_auth_requests (
      state_id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      code_challenge_method TEXT NOT NULL,
      client_state TEXT,
      scope TEXT NOT NULL,
      nonce TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`);
    const { client, log } = recordingClient(inner);

    await ensureMcpOAuthSchema(client);

    expect(log.sql.filter((sql) => /^\s*ALTER TABLE/i.test(sql))).toHaveLength(1);
    expect(log.failed).toEqual([]);
    const columns = await inner.execute(`PRAGMA table_info(oauth_auth_requests)`);
    expect(columns.rows.map((row) => String(row.name))).toContain("browser_token_hash");
  });

  it.each([
    ["oauth_auth_requests", "idx_oauth_auth_requests_expires"],
    ["oauth_auth_codes", "idx_oauth_auth_codes_expires"],
  ])("uses the expires_at index for %s cleanup deletes", async (table, index) => {
    await ensureMcpOAuthSchema(inner);

    const plan = await inner.execute({
      sql: `EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE expires_at <= ?`,
      args: [new Date().toISOString()],
    });
    const details = plan.rows.map((row) => String(row.detail)).join("\n");

    expect(details).toContain(index);
    expect(details).not.toMatch(new RegExp(`^SCAN ${table}$`, "m"));
  });
});
