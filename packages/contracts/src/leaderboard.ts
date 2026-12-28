import { z } from "zod";
import { weekdayIndexFromDateKey } from "./dayBudgets";
import { DateKeySchema } from "./schemas";

export const LeaderboardBoardSchema = z.enum(["streak", "compliance", "weeks"]);
export type LeaderboardBoard = z.infer<typeof LeaderboardBoardSchema>;

export const LeaderboardWeekKeySchema = DateKeySchema.refine(
  (val) => weekdayIndexFromDateKey(val) === 0,
  "weekKey must be a Monday (YYYY-MM-DD)",
);

export const LeaderboardAliasSchema = z
  .string()
  .trim()
  .min(2, "Alias must be 2–24 characters")
  .max(24, "Alias must be 2–24 characters")
  .regex(/^[a-zA-Z0-9_-]+$/, "Alias may only contain letters, numbers, underscores, and hyphens");
export type LeaderboardAlias = z.infer<typeof LeaderboardAliasSchema>;

export const LEADERBOARD_MIN_COMPLIANCE_DAYS = 5;
export const LEADERBOARD_MIN_PERCENTILE_PARTICIPANTS = 5;

export const LeaderboardUpsertRequestSchema = z.object({
  alias: LeaderboardAliasSchema,
  weekKey: LeaderboardWeekKeySchema,
  currentStreak: z.number().int().min(0).max(20000),
  weeklyCompliancePct: z.number().int().min(0).max(100).nullable(),
  loggedDays: z.number().int().min(0).max(7),
  perfectWeeksStreak: z.number().int().min(0).max(3000),
});
export type LeaderboardUpsertRequest = z.infer<typeof LeaderboardUpsertRequestSchema>;

export const LeaderboardRowSchema = z.object({
  rank: z.number().int().min(1),
  alias: z.string(),
  currentStreak: z.number().int().min(0),
  weeklyCompliancePct: z.number().int().min(0).max(100).nullable(),
  loggedDays: z.number().int().min(0).max(7),
  perfectWeeksStreak: z.number().int().min(0),
  isMe: z.boolean(),
});
export type LeaderboardRow = z.infer<typeof LeaderboardRowSchema>;

export const LeaderboardResponseSchema = z.object({
  board: LeaderboardBoardSchema,
  weekKey: LeaderboardWeekKeySchema,
  totalParticipants: z.number().int().min(0),
  myRank: z.number().int().min(1).nullable(),
  myPercentile: z.number().int().min(1).max(100).nullable(),
  rows: z.array(LeaderboardRowSchema),
});
export type LeaderboardResponse = z.infer<typeof LeaderboardResponseSchema>;
