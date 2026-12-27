import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listCuratedFoods } from "../src/lib/curatedFoodsDb";
import { createSyncDbClient } from "../src/lib/syncDb";
import { formatSanitizedDbTarget, runCuratedFoodsCli, type CliIo } from "./curated-foods";

function createTestIo(files: Record<string, string> = {}): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      readFile: (filePath) => {
        const content = files[filePath];
        if (content === undefined) throw new Error(`ENOENT: ${filePath}`);
        return content;
      },
    },
  };
}

describe("curated-foods CLI", () => {
  let client: Client;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("supports upsert --json, upsert --file (array), list, list --all, archive, and delete", async () => {
    const singleJson = JSON.stringify({
      id: "diana-mandarynka",
      name: "Mandarynka",
      category: "Owoce",
      per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
    });

    const io1 = createTestIo();
    expect(await runCuratedFoodsCli(["upsert", "--json", singleJson], client, io1.io)).toBe(0);
    expect(JSON.parse(io1.out[0] ?? "{}")).toMatchObject({ ok: true, upserted: 1, ids: ["diana-mandarynka"] });

    const batchFile = JSON.stringify([
      {
        id: "diana-pomelo",
        name: "Pomelo",
        per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
      },
      {
        id: "diana-liczi",
        name: "Liczi",
        per100g: { kcal: 66, protein: 0.8, fat: 0.4, carbs: 16.5 },
      },
    ]);
    const io2 = createTestIo({ "/tmp/foods.json": batchFile });
    expect(await runCuratedFoodsCli(["upsert", "--file", "/tmp/foods.json"], client, io2.io)).toBe(0);
    expect(JSON.parse(io2.out[0] ?? "{}")).toMatchObject({
      ok: true,
      upserted: 2,
      ids: ["diana-pomelo", "diana-liczi"],
    });

    const io3 = createTestIo();
    expect(await runCuratedFoodsCli(["list"], client, io3.io)).toBe(0);
    expect(JSON.parse(io3.out[0] ?? "{}")).toMatchObject({ count: 3, includeArchived: false });

    const io4 = createTestIo();
    expect(await runCuratedFoodsCli(["archive", "diana-liczi"], client, io4.io)).toBe(0);
    expect(JSON.parse(io4.out[0] ?? "{}")).toMatchObject({ ok: true, id: "diana-liczi", archived: true });

    const io5 = createTestIo();
    expect(await runCuratedFoodsCli(["list"], client, io5.io)).toBe(0);
    expect(JSON.parse(io5.out[0] ?? "{}")).toMatchObject({ count: 2 });

    const io6 = createTestIo();
    expect(await runCuratedFoodsCli(["list", "--all"], client, io6.io)).toBe(0);
    expect(JSON.parse(io6.out[0] ?? "{}")).toMatchObject({ count: 3, includeArchived: true });

    const io7 = createTestIo();
    expect(await runCuratedFoodsCli(["delete", "diana-liczi"], client, io7.io)).toBe(0);
    expect(JSON.parse(io7.out[0] ?? "{}")).toMatchObject({ ok: true, id: "diana-liczi", deleted: true });
    expect(await listCuratedFoods(client, { includeArchived: true })).toHaveLength(2);
  });

  it("rejects invalid payloads with path-annotated errors, enforces atomic batch upserts, and formats sanitized targets", async () => {
    const badJson = JSON.stringify({
      id: "bad id with spaces",
      name: "Bad",
      per100g: { kcal: 100, protein: 10, fat: 5, carbs: 10 },
    });
    const io1 = createTestIo();
    expect(await runCuratedFoodsCli(["upsert", "--json", badJson], client, io1.io)).toBe(1);
    expect(io1.err.join("\n")).toContain("Validation failed for item[0]: id:");

    // Atomic batch: duplicate barcode across two items in the same batch writes 0 rows
    const conflictingBatch = JSON.stringify([
      {
        id: "diana-a",
        name: "Produkt A",
        barcode: "5900000111222",
        per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15 },
      },
      {
        id: "diana-b",
        name: "Produkt B",
        barcode: "5900000111222",
        per100g: { kcal: 110, protein: 5, fat: 2, carbs: 16 },
      },
    ]);
    const ioConflict = createTestIo();
    expect(await runCuratedFoodsCli(["upsert", "--json", conflictingBatch], client, ioConflict.io)).toBe(1);
    expect(ioConflict.err.join("\n")).toContain("Duplicate active barcode");
    expect(await listCuratedFoods(client, { includeArchived: true })).toHaveLength(0);

    const io2 = createTestIo();
    expect(await runCuratedFoodsCli(["archive", "nonexistent"], client, io2.io)).toBe(1);
    expect(io2.err.join("\n")).toContain("not found");

    const io3 = createTestIo();
    expect(await runCuratedFoodsCli(["delete", "nonexistent"], client, io3.io)).toBe(1);
    expect(io3.err.join("\n")).toContain("not found");

    expect(formatSanitizedDbTarget("turso", "libsql://user:secret@diana-prod.turso.io?authToken=abc")).toBe(
      "libsql://diana-prod.turso.io",
    );
    expect(formatSanitizedDbTarget("sqlite", "file:/tmp/diana.sqlite?mode=rwc")).toBe("file:/tmp/diana.sqlite");
  });
});
