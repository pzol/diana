import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "@libsql/client";
import { CuratedFoodUpsertInputSchema } from "@diana/contracts";
import {
  archiveCuratedFood,
  deleteCuratedFood,
  listCuratedFoods,
  upsertCuratedFoodsBatch,
} from "../src/lib/curatedFoodsDb";
import { getDefaultSyncDb, type SyncDbDriver } from "../src/lib/syncDb";

export interface CliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  readFile?: (filePath: string) => string;
}

const DEFAULT_IO: CliIo = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  readFile: (filePath) => fs.readFileSync(filePath, "utf8"),
};

const USAGE = `Usage:
  npm run db:curated-foods -- list [--all]
  npm run db:curated-foods -- upsert --file <path>
  npm run db:curated-foods -- upsert --json <json>
  npm run db:curated-foods -- archive <id>
  npm run db:curated-foods -- delete <id>`;

function loadApiEnvLocal(): void {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const envLocalPath = path.resolve(scriptDir, "..", ".env.local");
  if (fs.existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

export function formatSanitizedDbTarget(driver: SyncDbDriver, url: string): string {
  if (driver === "turso") {
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return "(invalid remote url)";
    }
  }
  return url.split("?")[0] ?? url;
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === flag) {
      return args[i + 1];
    }
    if (arg !== undefined && arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

export async function runCuratedFoodsCli(
  argv: readonly string[],
  client: Client,
  io: CliIo = DEFAULT_IO,
): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || command === "help") {
    io.stdout(USAGE);
    return command ? 0 : 1;
  }

  const readFile = io.readFile ?? DEFAULT_IO.readFile!;

  switch (command) {
    case "list": {
      const includeArchived = rest.includes("--all");
      const records = await listCuratedFoods(client, { includeArchived });
      io.stdout(
        JSON.stringify(
          {
            count: records.length,
            includeArchived,
            items: records.map((r) => ({
              id: r.item.id,
              name: r.item.name,
              ...(r.item.brand ? { brand: r.item.brand } : {}),
              ...(r.item.barcode ? { barcode: r.item.barcode } : {}),
              ...(r.item.category ? { category: r.item.category } : {}),
              per100g: r.item.per100g,
              archived: r.archived,
              updatedAt: r.updatedAt,
            })),
          },
          null,
          2,
        ),
      );
      return 0;
    }

    case "upsert": {
      const filePath = getFlagValue(rest, "--file");
      const rawJsonArg = getFlagValue(rest, "--json");
      if ((!filePath && !rawJsonArg) || (filePath && rawJsonArg)) {
        io.stderr("upsert requires exactly one of --file <path> or --json <json>");
        return 1;
      }

      let rawText: string;
      try {
        rawText = filePath ? readFile(filePath) : rawJsonArg!;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        io.stderr(`Failed to read input: ${message}`);
        return 1;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        io.stderr(`Invalid JSON: ${message}`);
        return 1;
      }

      const rawItems = Array.isArray(parsedJson) ? parsedJson : [parsedJson];
      if (rawItems.length === 0) {
        io.stderr("Input array is empty; nothing to upsert.");
        return 1;
      }

      const validatedInputs = [];
      for (let i = 0; i < rawItems.length; i += 1) {
        const result = CuratedFoodUpsertInputSchema.safeParse(rawItems[i]);
        if (!result.success) {
          const details = result.error.issues
            .map((iss) => (iss.path.length > 0 ? `${iss.path.join(".")}: ${iss.message}` : iss.message))
            .join("; ");
          io.stderr(`Validation failed for item[${i}]: ${details}`);
          return 1;
        }
        validatedInputs.push(result.data);
      }

      try {
        const records = await upsertCuratedFoodsBatch(client, validatedInputs);
        const ids = records.map((record) => record.item.id);
        io.stdout(JSON.stringify({ ok: true, upserted: ids.length, ids }, null, 2));
        return 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        io.stderr(`Upsert failed: ${message}`);
        return 1;
      }
    }

    case "archive": {
      const id = rest[0]?.trim();
      if (!id) {
        io.stderr("archive requires an <id> argument");
        return 1;
      }
      const archived = await archiveCuratedFood(client, id);
      if (!archived) {
        io.stderr(`Curated food not found: ${id}`);
        return 1;
      }
      io.stdout(JSON.stringify({ ok: true, id, archived: true }, null, 2));
      return 0;
    }

    case "delete": {
      const id = rest[0]?.trim();
      if (!id) {
        io.stderr("delete requires an <id> argument");
        return 1;
      }
      const deleted = await deleteCuratedFood(client, id);
      if (!deleted) {
        io.stderr(`Curated food not found: ${id}`);
        return 1;
      }
      io.stdout(JSON.stringify({ ok: true, id, deleted: true }, null, 2));
      return 0;
    }

    default: {
      io.stderr(`Unknown command: ${command}\n\n${USAGE}`);
      return 1;
    }
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  loadApiEnvLocal();
  const db = getDefaultSyncDb();
  console.error(`[curated-foods] driver=${db.driver} target=${formatSanitizedDbTarget(db.driver, db.url)}`);
  runCuratedFoodsCli(process.argv.slice(2), db.client)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`curated-foods error: ${message}`);
      process.exitCode = 1;
    })
    .finally(() => {
      db.client.close();
    });
}
