import { z } from "zod";
import { DateKeySchema } from "./schemas";

export const SYNC_SCHEMA_VERSION = 1;
export const SYNC_MAX_BATCH_RECORDS = 500;
export const SYNC_MAX_BATCH_BYTES = 1024 * 1024;

export const SyncEntityTypeSchema = z.enum([
  "food_entry",
  "food_photo",
  "weight_entry",
  "body_fat_entry",
  "lean_body_mass_entry",
  "bowel_entry",
  "saved_meal",
  "custom_food",
  "recipe",
  "daily_targets",
  "goal_plan",
  "preferences",
  "meal_medal",
]);
export type SyncEntityType = z.infer<typeof SyncEntityTypeSchema>;

/**
 * The `syncCaps` value a client must advertise before `GET /api/sync/pull` sends it this entity type.
 * `null` means every released client already understands the type; a new type always needs a capability.
 */
export const SYNC_ENTITY_CAPS = {
  food_entry: null,
  food_photo: "food_photo",
  weight_entry: null,
  body_fat_entry: null,
  lean_body_mass_entry: null,
  bowel_entry: "bowel_entry",
  saved_meal: null,
  custom_food: null,
  recipe: "recipe",
  daily_targets: null,
  goal_plan: null,
  preferences: null,
  meal_medal: "meal_medal",
} as const satisfies Record<SyncEntityType, string | null>;

export const SyncOperationSchema = z.enum(["upsert", "delete"]);
export type SyncOperation = z.infer<typeof SyncOperationSchema>;

export const SyncPlatformSchema = z.enum(["android", "ios", "web"]);
export type SyncPlatform = z.infer<typeof SyncPlatformSchema>;

export const SyncRecordEnvelopeSchema = z
  .object({
    mutationId: z.string().min(1).max(128),
    ownerId: z.string().min(1).max(128),
    entityType: SyncEntityTypeSchema,
    recordId: z.string().min(1).max(160),
    op: SyncOperationSchema,
    updatedAt: z.string().min(1).max(64),
    dateKey: DateKeySchema.optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.op === "upsert" && val.payload === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payload"],
        message: "Upsert record must include payload",
      });
    }
    if (Number.isNaN(Date.parse(val.updatedAt))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["updatedAt"],
        message: "updatedAt must be a valid ISO timestamp",
      });
    }
  });
export type SyncRecordEnvelope = z.infer<typeof SyncRecordEnvelopeSchema>;

export const SyncPushRequestSchema = z
  .object({
    schemaVersion: z.literal(SYNC_SCHEMA_VERSION),
    ownerId: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(128),
    platform: SyncPlatformSchema,
    appVersion: z.string().min(1).max(32).optional(),
    build: z.number().int().positive().optional(),
    records: z.array(SyncRecordEnvelopeSchema).min(1).max(SYNC_MAX_BATCH_RECORDS),
  })
  .superRefine((val, ctx) => {
    for (let i = 0; i < val.records.length; i += 1) {
      const rec = val.records[i]!;
      if (rec.ownerId !== val.ownerId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["records", i, "ownerId"],
          message: "Record ownerId must match request ownerId",
        });
      }
    }
  });
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const SyncPushResponseSchema = z.object({
  ok: z.literal(true),
  ownerId: z.string().min(1),
  serverSeq: z.number().int().min(0),
  applied: z.number().int().min(0),
  ignoredStale: z.number().int().min(0),
  ackedMutationIds: z.array(z.string().min(1)),
  serverTime: z.string().min(1),
});
export type SyncPushResponse = z.infer<typeof SyncPushResponseSchema>;

export const SyncServerRecordSchema = z.object({
  ownerId: z.string().min(1),
  entityType: SyncEntityTypeSchema,
  recordId: z.string().min(1),
  op: SyncOperationSchema,
  dateKey: DateKeySchema.nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  clientUpdatedAt: z.string().min(1),
  serverSeq: z.number().int().min(0),
  deviceId: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type SyncServerRecord = z.infer<typeof SyncServerRecordSchema>;

export const SyncPullResponseSchema = z.object({
  ownerId: z.string().min(1),
  serverSeq: z.number().int().min(0),
  hasMore: z.boolean(),
  records: z.array(SyncServerRecordSchema),
});
export type SyncPullResponse = z.infer<typeof SyncPullResponseSchema>;

export const SyncStatusResponseSchema = z.object({
  ok: z.literal(true),
  driver: z.enum(["sqlite", "turso"]),
  ownerId: z.string().min(1).optional(),
  serverSeq: z.number().int().min(0),
  totalRecords: z.number().int().min(0),
  countsByType: z.record(z.string(), z.number().int().min(0)),
  lastSyncAt: z.string().nullable(),
});
export type SyncStatusResponse = z.infer<typeof SyncStatusResponseSchema>;
