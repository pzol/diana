import { openDatabaseAsync, type SQLiteDatabase } from "expo-sqlite";
import {
  createSqliteFoodLogPersistence,
  type FoodLogPersistenceDriver,
  type LegacyAsyncStorageBridge,
  type SqlBindValue,
  type SqliteAdapter,
} from "./foodLogSqliteCore";

const FOOD_LOG_DB_NAME = "diana-foodlog.sqlite";

export type { FoodLogPersistenceDriver };

function createExpoSqliteAdapter(): SqliteAdapter {
  let dbPromise: Promise<SQLiteDatabase> | null = null;

  function getDb(): Promise<SQLiteDatabase> {
    if (!dbPromise) {
      dbPromise = openDatabaseAsync(FOOD_LOG_DB_NAME).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  }

  return {
    async exec(sql: string) {
      const db = await getDb();
      await db.execAsync(sql);
    },
    async run(sql: string, params: readonly SqlBindValue[] = []) {
      const db = await getDb();
      await db.runAsync(sql, [...params]);
    },
    async getFirst<T>(sql: string, params: readonly SqlBindValue[] = []) {
      const db = await getDb();
      return db.getFirstAsync<T>(sql, [...params]);
    },
    async getAll<T>(sql: string, params: readonly SqlBindValue[] = []) {
      const db = await getDb();
      return db.getAllAsync<T>(sql, [...params]);
    },
    async prepare(sql: string) {
      const db = await getDb();
      const stmt = await db.prepareAsync(sql);
      return {
        async run(params: readonly SqlBindValue[]) {
          await stmt.executeAsync([...params]);
        },
        async finalize() {
          await stmt.finalizeAsync();
        },
      };
    },
    async withTransaction(fn: () => Promise<void>) {
      const db = await getDb();
      await db.withTransactionAsync(fn);
    },
  };
}

/**
 * Native (iOS & Android) SQLite persistence driver for the food log.
 * Automatically migrates legacy `AsyncStorage` data once on first open.
 */
export function createNativeFoodLogPersistence(legacy: LegacyAsyncStorageBridge): FoodLogPersistenceDriver | null {
  return createSqliteFoodLogPersistence(createExpoSqliteAdapter(), legacy);
}
