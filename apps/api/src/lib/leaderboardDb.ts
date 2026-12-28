import type { Client, InValue } from "@libsql/client";
import {
  LEADERBOARD_MIN_COMPLIANCE_DAYS,
  LEADERBOARD_MIN_PERCENTILE_PARTICIPANTS,
  LeaderboardResponseSchema,
  LeaderboardUpsertRequestSchema,
  shiftDateKey,
  type DateKey,
  type LeaderboardBoard,
  type LeaderboardResponse,
  type LeaderboardRow,
  type LeaderboardUpsertRequest,
} from "@diana/contracts";
import { ensureLocalSqlitePragmas } from "./syncDb";

const LEADERBOARD_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS leaderboard_entries (
    owner_id TEXT PRIMARY KEY,
    alias TEXT NOT NULL,
    week_key TEXT NOT NULL,
    current_streak INTEGER NOT NULL,
    weekly_compliance_pct INTEGER,
    logged_days INTEGER NOT NULL,
    perfect_weeks_streak INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_leaderboard_streak ON leaderboard_entries (current_streak DESC, owner_id ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_leaderboard_compliance ON leaderboard_entries (week_key, weekly_compliance_pct DESC, owner_id ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_leaderboard_weeks ON leaderboard_entries (perfect_weeks_streak DESC, owner_id ASC)`,
] as const;

const initializedLeaderboardClients = new WeakMap<Client, Promise<void>>();

export async function ensureLeaderboardSchema(client: Client): Promise<void> {
  let initPromise = initializedLeaderboardClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        LEADERBOARD_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedLeaderboardClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedLeaderboardClients.delete(client);
    });
  }
  await initPromise;
}

export async function upsertLeaderboardEntry(
  client: Client,
  ownerId: string,
  payload: LeaderboardUpsertRequest,
  nowIso?: string,
): Promise<void> {
  await ensureLeaderboardSchema(client);
  const validated = LeaderboardUpsertRequestSchema.parse(payload);
  const updatedAt = nowIso ?? new Date().toISOString();

  await client.execute({
    sql: `INSERT INTO leaderboard_entries (
            owner_id, alias, week_key, current_streak, weekly_compliance_pct,
            logged_days, perfect_weeks_streak, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (owner_id) DO UPDATE SET
            alias = excluded.alias,
            week_key = excluded.week_key,
            current_streak = excluded.current_streak,
            weekly_compliance_pct = excluded.weekly_compliance_pct,
            logged_days = excluded.logged_days,
            perfect_weeks_streak = excluded.perfect_weeks_streak,
            updated_at = excluded.updated_at
          WHERE excluded.week_key >= leaderboard_entries.week_key`,
    args: [
      ownerId,
      validated.alias,
      validated.weekKey,
      validated.currentStreak,
      validated.weeklyCompliancePct,
      validated.loggedDays,
      validated.perfectWeeksStreak,
      updatedAt,
    ],
  });
}

export async function deleteLeaderboardEntry(client: Client, ownerId: string): Promise<boolean> {
  await ensureLeaderboardSchema(client);
  const result = await client.execute({
    sql: `DELETE FROM leaderboard_entries WHERE owner_id = ?`,
    args: [ownerId],
  });
  return result.rowsAffected > 0;
}

export interface LeaderboardSnapshotOptions {
  board: LeaderboardBoard;
  weekKey: DateKey;
}

function getBoardQuerySpec(
  board: LeaderboardBoard,
  weekKey: DateKey,
): { whereClause: string; orderBy: string; filterArgs: InValue[] } {
  switch (board) {
    case "streak":
      return {
        whereClause: "WHERE week_key >= ?",
        orderBy: "current_streak DESC, perfect_weeks_streak DESC, owner_id ASC",
        filterArgs: [shiftDateKey(weekKey, -14)],
      };
    case "weeks":
      return {
        whereClause: "WHERE week_key >= ?",
        orderBy: "perfect_weeks_streak DESC, current_streak DESC, owner_id ASC",
        filterArgs: [shiftDateKey(weekKey, -14)],
      };
    case "compliance":
      return {
        whereClause: "WHERE week_key = ? AND logged_days >= ? AND weekly_compliance_pct IS NOT NULL",
        orderBy: "weekly_compliance_pct DESC, logged_days DESC, current_streak DESC, owner_id ASC",
        filterArgs: [weekKey, LEADERBOARD_MIN_COMPLIANCE_DAYS],
      };
  }
}

export async function getLeaderboardSnapshot(
  client: Client,
  ownerId: string,
  options: LeaderboardSnapshotOptions,
): Promise<LeaderboardResponse> {
  await ensureLeaderboardSchema(client);

  const { whereClause, orderBy, filterArgs } = getBoardQuerySpec(options.board, options.weekKey);

  const result = await client.execute({
    sql: `WITH ranked AS (
            SELECT
              owner_id,
              alias,
              current_streak,
              weekly_compliance_pct,
              logged_days,
              perfect_weeks_streak,
              ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS rank
            FROM leaderboard_entries
            ${whereClause}
          ),
          stats AS (
            SELECT
              COUNT(*) AS total_participants,
              (SELECT rank FROM ranked WHERE owner_id = ?) AS my_rank
            FROM ranked
          )
          SELECT
            r.owner_id,
            r.alias,
            r.current_streak,
            r.weekly_compliance_pct,
            r.logged_days,
            r.perfect_weeks_streak,
            r.rank,
            s.total_participants,
            s.my_rank
          FROM ranked r
          CROSS JOIN stats s
          WHERE (
            s.my_rank IS NOT NULL
            AND (r.rank = 1 OR r.rank BETWEEN s.my_rank - 1 AND s.my_rank + 1)
          ) OR (
            s.my_rank IS NULL
            AND r.rank <= 3
          )
          ORDER BY r.rank ASC`,
    args: [...filterArgs, ownerId],
  });

  const firstRow = result.rows[0];
  const totalParticipants = firstRow ? Number(firstRow.total_participants) : 0;
  const myRank = firstRow && firstRow.my_rank != null ? Number(firstRow.my_rank) : null;
  const myPercentile =
    myRank !== null && totalParticipants >= LEADERBOARD_MIN_PERCENTILE_PARTICIPANTS
      ? Math.max(1, Math.min(100, Math.ceil((myRank / totalParticipants) * 100)))
      : null;

  const rows: LeaderboardRow[] = result.rows.map((row) => ({
    rank: Number(row.rank),
    alias: String(row.alias),
    currentStreak: Number(row.current_streak),
    weeklyCompliancePct: row.weekly_compliance_pct == null ? null : Number(row.weekly_compliance_pct),
    loggedDays: Number(row.logged_days),
    perfectWeeksStreak: Number(row.perfect_weeks_streak),
    isMe: String(row.owner_id) === ownerId,
  }));

  return LeaderboardResponseSchema.parse({
    board: options.board,
    weekKey: options.weekKey,
    totalParticipants,
    myRank,
    myPercentile,
    rows,
  });
}
