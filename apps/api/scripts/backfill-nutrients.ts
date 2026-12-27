import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { backfillExtendedNutrients, parseBackfillArgs } from "../src/lib/nutrientBackfill";
import { closeSqliteCaches } from "../src/lib/sqliteFoods";
import { getDefaultSyncDb, type SyncDbDriver } from "../src/lib/syncDb";

function loadApiEnvLocal(): void {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const envLocalPath = path.resolve(scriptDir, "..", ".env.local");
  if (fs.existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

function formatSanitizedDbTarget(driver: SyncDbDriver, url: string): string {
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

async function main(): Promise<void> {
  loadApiEnvLocal();
  const args = parseBackfillArgs(process.argv.slice(2));
  const db = getDefaultSyncDb();

  try {
    const summary = await backfillExtendedNutrients(db.client, {
      apply: args.apply,
      remoteOff: args.remoteOff,
      ...(args.ownerId !== undefined ? { ownerId: args.ownerId } : {}),
    });

    console.log(
      JSON.stringify(
        {
          mode: args.apply ? "apply" : "dry-run",
          driver: db.driver,
          target: formatSanitizedDbTarget(db.driver, db.url),
          remoteOff: args.remoteOff,
          ...(args.ownerId !== undefined ? { ownerId: args.ownerId } : {}),
          ...summary,
        },
        null,
        2,
      ),
    );
  } finally {
    db.client.close();
    closeSqliteCaches();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`backfill-nutrients error: ${message}`);
  process.exitCode = 1;
});
