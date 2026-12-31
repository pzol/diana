import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Each table as first released. Append new tables; to change a released one, add an ALTER TABLE migration instead.
const releasedSchema = JSON.parse(
  readFileSync(join(import.meta.dirname, "releasedSchema.fixture.json"), "utf8"),
) as string[];

type EnsureSchema = (client: Client) => Promise<void>;

const SRC_DIR = join(import.meta.dirname, "..");
const sourceFiles = readdirSync(SRC_DIR, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts"))
  .map((file) => ({
    file,
    // Drop comment lines so prose about SQL is not read as SQL.
    code: readFileSync(join(SRC_DIR, file), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, ""),
  }));

function matches(pattern: RegExp): string[] {
  return sourceFiles.flatMap(({ file, code }) => [...code.matchAll(pattern)].map((m) => `${file}: ${m[0]}`));
}

async function loadEnsureSchemas(): Promise<Array<[string, EnsureSchema]>> {
  const found: Array<[string, EnsureSchema]> = [];
  for (const { file, code } of sourceFiles) {
    if (!/export async function ensure\w+Schema\b/.test(code)) continue;
    const mod = (await import(/* @vite-ignore */ join(SRC_DIR, file))) as Record<string, unknown>;
    for (const [name, value] of Object.entries(mod)) {
      if (/^ensure\w+Schema$/.test(name) && typeof value === "function") found.push([name, value as EnsureSchema]);
    }
  }
  return found;
}

describe("database schema changes", () => {
  let dir: string;
  let clients: Client[];

  function open(): Client {
    const client = createClient({ url: `file:${join(dir, "schema.sqlite")}` });
    clients.push(client);
    return client;
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "diana-schema-"));
    clients = [];
  });

  afterEach(() => {
    for (const client of clients) client.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates database objects only with IF NOT EXISTS", () => {
    expect(
      matches(/\bCREATE\s+(?:UNIQUE\s+|VIRTUAL\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(?!IF\s+NOT\s+EXISTS\b)\S+/gi),
    ).toEqual([]);
  });

  it("never drops or renames, and only adds nullable or defaulted columns", () => {
    expect(matches(/\bDROP\s+(?:TABLE|INDEX|COLUMN|VIEW|TRIGGER)\b/gi)).toEqual([]);
    expect(matches(/\bALTER\s+TABLE\s+\S+\s+(?!ADD\s+COLUMN\b)\w+/gi)).toEqual([]);
    const requiredColumns = matches(/\bADD\s+COLUMN\b[^`;]*/gi).filter(
      (sql) => /\bNOT\s+NULL\b/i.test(sql) && !/\bDEFAULT\s+(?!NULL\b)/i.test(sql),
    );
    expect(requiredColumns).toEqual([]);
  });

  it("brings a released database to the same columns as a new one", async () => {
    const ensureSchemas = await loadEnsureSchemas();
    const columns = async (client: Client) => {
      const { rows } = await client.execute(
        `SELECT m.name || '.' || c.name AS col FROM sqlite_master m, pragma_table_info(m.name) c
         WHERE m.type = 'table' ORDER BY col`,
      );
      return rows.map((row) => String(row.col));
    };

    const released = open();
    for (const sql of releasedSchema) await released.execute(sql);
    for (const [, ensure] of ensureSchemas) await ensure(released);

    const fresh = createClient({ url: ":memory:" });
    clients.push(fresh);
    for (const [, ensure] of ensureSchemas) await ensure(fresh);
    const upgraded = new Set(await columns(released));
    expect((await columns(fresh)).filter((column) => !upgraded.has(column))).toEqual([]);

    const releasedTables = releasedSchema.map((sql) => /^CREATE TABLE (\w+)/.exec(sql)?.[1]);
    const freshTables = new Set((await columns(fresh)).map((column) => column.split(".")[0]));
    expect(
      [...freshTables].filter((table) => !releasedTables.includes(table)),
      "Append the CREATE TABLE of each new table to releasedSchema.fixture.json",
    ).toEqual([]);
  });

  it("runs every ensure*Schema again on an existing database without changing it", async () => {
    const ensureSchemas = await loadEnsureSchemas();
    expect(ensureSchemas.length).toBeGreaterThanOrEqual(13);

    const dump = async (client: Client) =>
      (await client.execute("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")).rows.map((r) => ({
        ...r,
      }));

    // Each ensure function runs once per client, so a second client stands in for the next cold start.
    const first = open();
    for (const [, ensure] of ensureSchemas) await ensure(first);
    const before = await dump(first);

    const second = open();
    for (const [name, ensure] of ensureSchemas) await expect(ensure(second), name).resolves.toBeUndefined();
    expect(await dump(second)).toEqual(before);
  });
});
