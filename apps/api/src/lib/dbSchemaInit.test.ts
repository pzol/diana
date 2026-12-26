import type { Client, InStatement } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureAuthSchema } from "./authDb";
import { ensureMcpOAuthSchema } from "./mcpOAuth";
import {
  closeSyncDbForTests,
  createSyncDbClient,
  ensureSyncSchema,
  getDefaultSyncDb,
  getSyncDbClientDriver,
} from "./syncDb";

const recorder = vi.hoisted(() => ({
  statements: [] as string[],
  failed: [] as string[],
  roundTrips: 0,
  rejectSql: null as RegExp | null,
}));

// Every client is backed by in-memory SQLite, whatever its URL, so Turso-flagged clients never use the network.
vi.mock("@libsql/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@libsql/client")>();
  const sqlOf = (stmt: InStatement): string => (typeof stmt === "string" ? stmt : stmt.sql);
  return {
    ...actual,
    createClient: (): Client => {
      const client = actual.createClient({ url: ":memory:" });
      const execute = client.execute.bind(client) as (stmt: InStatement) => ReturnType<Client["execute"]>;
      const batch = client.batch.bind(client);
      client.execute = (async (stmt: InStatement) => {
        const sql = sqlOf(stmt);
        recorder.roundTrips += 1;
        recorder.statements.push(sql);
        try {
          if (recorder.rejectSql?.test(sql)) throw new Error("SQL not allowed");
          return await execute(stmt);
        } catch (error) {
          recorder.failed.push(sql);
          throw error;
        }
      }) as Client["execute"];
      client.batch = (async (stmts: InStatement[], mode?: "write" | "read" | "deferred") => {
        recorder.roundTrips += 1;
        recorder.statements.push(...stmts.map(sqlOf));
        return batch(stmts, mode);
      }) as Client["batch"];
      return client;
    },
  };
});

const TURSO_URL = "libsql://diana-test.turso.io";

function resetRecorder(): void {
  recorder.statements = [];
  recorder.failed = [];
  recorder.roundTrips = 0;
  recorder.rejectSql = null;
}

function countStatements(pattern: RegExp): number {
  return recorder.statements.filter((sql) => pattern.test(sql)).length;
}

async function createLegacyAuthRequests(client: Client): Promise<void> {
  await client.execute(`CREATE TABLE oauth_auth_requests (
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
  await client.execute(
    `INSERT INTO oauth_auth_requests VALUES ('s1', 'c1', 'https://x/cb', 'ch', 'S256', NULL, 'diana:mcp', 'n', '2026', '2026')`,
  );
}

describe("database schema init", () => {
  let client: Client;
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    resetRecorder();
    client = createSyncDbClient(TURSO_URL);
  });

  afterEach(() => {
    client.close();
    closeSyncDbForTests();
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
  });

  it("skips local pragmas on Turso clients and initializes in 4 round-trips without failures", async () => {
    await ensureSyncSchema(client);
    await ensureMcpOAuthSchema(client);

    expect(getSyncDbClientDriver(client)).toBe("turso");
    expect(countStatements(/PRAGMA (busy_timeout|journal_mode)/)).toBe(0);
    expect(recorder.failed).toEqual([]);
    // sync batch + auth batch + OAuth batch + table_info lookup
    expect(recorder.roundTrips).toBe(4);
  });

  it("tracks the driver of clients configured through DIANA_SYNC_DB_URL", async () => {
    process.env.DIANA_SYNC_DB_URL = TURSO_URL;
    const fromEnv = createSyncDbClient();
    const { client: defaultClient } = getDefaultSyncDb();

    for (const envClient of [fromEnv, defaultClient]) {
      expect(getSyncDbClientDriver(envClient)).toBe("turso");
      await ensureAuthSchema(envClient);
      await ensureSyncSchema(envClient);
    }
    expect(countStatements(/PRAGMA/)).toBe(0);
    fromEnv.close();
  });

  it.each([
    ["sync first", [ensureSyncSchema, ensureAuthSchema]],
    ["auth first", [ensureAuthSchema, ensureSyncSchema]],
  ])("runs each pragma exactly once per SQLite client (%s)", async (_label, initializers) => {
    const local = createSyncDbClient(":memory:");
    for (const init of initializers) await init(local);

    expect(getSyncDbClientDriver(local)).toBe("sqlite");
    expect(countStatements(/PRAGMA busy_timeout/)).toBe(1);
    expect(countStatements(/PRAGMA journal_mode/)).toBe(1);
    local.close();
  });

  it("shares one pragma run between concurrent initializers", async () => {
    const local = createSyncDbClient(":memory:");
    await Promise.all([ensureSyncSchema(local), ensureAuthSchema(local)]);
    expect(countStatements(/PRAGMA (busy_timeout|journal_mode)/)).toBe(2);
    local.close();
  });

  it("does not issue an ALTER TABLE when browser_token_hash already exists", async () => {
    await ensureMcpOAuthSchema(client);
    expect(countStatements(/ALTER TABLE/)).toBe(0);
    expect(recorder.failed).toEqual([]);
  });

  it("migrates legacy oauth_auth_requests tables missing browser_token_hash", async () => {
    await createLegacyAuthRequests(client);
    await ensureMcpOAuthSchema(client);

    expect(countStatements(/ALTER TABLE/)).toBe(1);
    expect(recorder.failed).toEqual([]);
    const res = await client.execute("SELECT state_id, browser_token_hash FROM oauth_auth_requests");
    expect(res.rows.map((row) => [row.state_id, row.browser_token_hash])).toEqual([["s1", ""]]);
  });

  it("falls back to a tolerated ALTER TABLE when the column lookup is rejected", async () => {
    recorder.rejectSql = /table_info/;
    await expect(ensureMcpOAuthSchema(client)).resolves.toBeUndefined();
    expect(countStatements(/ALTER TABLE/)).toBe(1);
  });

  it("surfaces a real migration failure and retries on the next call", async () => {
    await createLegacyAuthRequests(client);
    recorder.rejectSql = /ALTER TABLE/;
    await expect(ensureMcpOAuthSchema(client)).rejects.toThrow("SQL not allowed");

    recorder.rejectSql = null;
    await ensureMcpOAuthSchema(client);
    const res = await client.execute("SELECT browser_token_hash FROM oauth_auth_requests");
    expect(res.rows).toHaveLength(1);
  });

  it.each([
    ["oauth_auth_requests", "idx_oauth_auth_requests_expires"],
    ["oauth_auth_codes", "idx_oauth_auth_codes_expires"],
  ])("uses the expires_at index for the %s cleanup delete", async (table, index) => {
    await ensureMcpOAuthSchema(client);
    const plan = await client.execute({
      sql: `EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE expires_at <= ?`,
      args: ["2026-12-26T00:00:00.000Z"],
    });
    const detail = plan.rows.map((row) => String(row.detail)).join("\n");
    expect(detail).toMatch(new RegExp(`SEARCH ${table} USING .*INDEX ${index}\\b`));
  });
});
