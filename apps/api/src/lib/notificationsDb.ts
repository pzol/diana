import crypto from "node:crypto";
import type { Client, Row } from "@libsql/client";
import {
  DismissNotificationResponseSchema,
  InAppNotificationSchema,
  ListNotificationsResponseSchema,
  MealShareNotificationSchema,
  roundKcal,
  SendMealToFriendResponseSchema,
  SharedMealPayloadSchema,
  sumMacros,
  type DismissNotificationResponse,
  type InAppNotification,
  type ListNotificationsResponse,
  type SendMealToFriendResponse,
  type SharedMealPayload,
} from "@diana/contracts";
import { ensureAuthSchema } from "./authDb";
import {
  ensureFriendsSchema,
  listActiveFriendOwnerIds,
  makeFriendshipPairKey,
  maskOptionalEmail,
  optionalNonEmptyString,
} from "./friendsDb";
import { buildInsertSharedMealStatement, ensureShareSchema, generateOpaqueShareId } from "./shareDb";
import { ensureSharedShoppingSchema } from "./sharedShoppingDb";
import { ensureLocalSqlitePragmas, hashOwnerId } from "./syncDb";

const MEAL_SHARE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MEAL_SHARE_LIST_LIMIT = 50;
export const MAX_UNDISMISSED_MEAL_SHARES_PER_PAIR = 10;

export class NotificationNotFoundError extends Error {
  readonly status = 404 as const;

  constructor(message = "Notification not found") {
    super(message);
    this.name = "NotificationNotFoundError";
  }
}

export class SelfMealShareError extends Error {
  readonly status = 400 as const;

  constructor(message = "You cannot share a meal with yourself") {
    super(message);
    this.name = "SelfMealShareError";
  }
}

export class NotFriendsError extends Error {
  readonly status = 403 as const;

  constructor(message = "You can only send meals to active friends") {
    super(message);
    this.name = "NotFriendsError";
  }
}

export class FriendAccountUnavailableError extends Error {
  readonly status = 404 as const;

  constructor(message = "This friend account is no longer available") {
    super(message);
    this.name = "FriendAccountUnavailableError";
  }
}

const NOTIFICATIONS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS in_app_notifications (
    id TEXT PRIMARY KEY,
    recipient_owner_id TEXT NOT NULL,
    sender_owner_id TEXT NOT NULL,
    sender_name TEXT,
    sender_email_masked TEXT NOT NULL,
    kind TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    title TEXT NOT NULL,
    meal_kcal REAL NOT NULL DEFAULT 0,
    item_count INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    dismissed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_in_app_notifications_recipient_created
    ON in_app_notifications (recipient_owner_id, dismissed_at, created_at DESC)`,
] as const;

const initializedNotificationClients = new WeakMap<Client, Promise<void>>();

export async function ensureNotificationsSchema(client: Client): Promise<void> {
  let pending = initializedNotificationClients.get(client);
  if (!pending) {
    pending = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        NOTIFICATIONS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedNotificationClients.set(client, pending);
    pending.catch(() => {
      initializedNotificationClients.delete(client);
    });
  }
  await pending;
}

async function fetchDeletedOwnerIds(client: Client, candidateOwnerIds: readonly string[]): Promise<Set<string>> {
  const hashToOwnerId = new Map<string, string>();
  for (const ownerId of candidateOwnerIds) {
    if (ownerId.length > 0) {
      hashToOwnerId.set(hashOwnerId(ownerId), ownerId);
    }
  }
  if (hashToOwnerId.size === 0) {
    return new Set();
  }

  const hashes = Array.from(hashToOwnerId.keys());
  const placeholders = hashes.map(() => "?").join(", ");
  const res = await client.execute({
    sql: `SELECT owner_id_hash FROM deleted_owners WHERE owner_id_hash IN (${placeholders})`,
    args: hashes,
  });

  const deleted = new Set<string>();
  for (const row of res.rows) {
    const ownerId = hashToOwnerId.get(String(row.owner_id_hash));
    if (ownerId !== undefined) {
      deleted.add(ownerId);
    }
  }
  return deleted;
}

function compareNotificationsNewestFirst(a: InAppNotification, b: InAppNotification): number {
  const aMs = Date.parse(a.createdAt);
  const bMs = Date.parse(b.createdAt);
  if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) {
    return bMs - aMs;
  }
  if (a.createdAt !== b.createdAt) {
    return b.createdAt.localeCompare(a.createdAt);
  }
  return a.id.localeCompare(b.id);
}

export async function listInAppNotifications(
  client: Client,
  ownerId: string,
  opts?: { nowIso?: string },
): Promise<ListNotificationsResponse> {
  await Promise.all([
    ensureNotificationsSchema(client),
    ensureFriendsSchema(client),
    ensureSharedShoppingSchema(client),
    ensureAuthSchema(client),
  ]);

  const nowIso = opts?.nowIso ?? new Date().toISOString();
  const parsedNowMs = Date.parse(nowIso);
  const nowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  const cutoffIso = new Date(nowMs - MEAL_SHARE_WINDOW_MS).toISOString();

  const [friendRes, shoppingRes, mealShareRes] = await Promise.all([
    client.execute({
      sql: `SELECT friendship_id, requester_owner_id, requester_email, requester_name,
                   requester_shares_log, created_at
            FROM friendships
            WHERE recipient_owner_id = ? AND status = 'pending'
            ORDER BY created_at DESC, friendship_id DESC`,
      args: [ownerId],
    }),
    client.execute({
      sql: `SELECT s.share_id, s.owner_id, s.owner_name, s.owner_email, s.created_at,
                   (SELECT oi.name FROM owner_identities oi
                    WHERE oi.owner_id = s.owner_id
                    ORDER BY oi.updated_at DESC
                    LIMIT 1) AS identity_name,
                   (SELECT oi.email FROM owner_identities oi
                    WHERE oi.owner_id = s.owner_id
                    ORDER BY oi.updated_at DESC
                    LIMIT 1) AS identity_email
            FROM shopping_list_shares s
            WHERE s.member_owner_id = ? AND s.status = 'pending'
            ORDER BY s.created_at DESC, s.share_id DESC`,
      args: [ownerId],
    }),
    client.execute({
      sql: `SELECT id, sender_owner_id, sender_name, sender_email_masked, ref_id,
                   title, meal_kcal, item_count, created_at
            FROM in_app_notifications
            WHERE recipient_owner_id = ?
              AND kind = 'meal_share'
              AND dismissed_at IS NULL
              AND created_at >= ?
            ORDER BY created_at DESC, id DESC
            LIMIT ?`,
      args: [ownerId, cutoffIso, MEAL_SHARE_LIST_LIMIT],
    }),
  ]);

  const senderIds: string[] = [];
  for (const row of friendRes.rows) {
    senderIds.push(String(row.requester_owner_id));
  }
  for (const row of shoppingRes.rows) {
    senderIds.push(String(row.owner_id));
  }
  for (const row of mealShareRes.rows) {
    senderIds.push(String(row.sender_owner_id));
  }

  const [deletedSenderIds, activeFriendIds] = await Promise.all([
    fetchDeletedOwnerIds(client, senderIds),
    mealShareRes.rows.length > 0 ? listActiveFriendOwnerIds(client, ownerId) : Promise.resolve(new Set<string>()),
  ]);

  const notifications: InAppNotification[] = [];
  const pushValidNotification = (candidate: unknown) => {
    const parsed = InAppNotificationSchema.safeParse(candidate);
    if (parsed.success) {
      notifications.push(parsed.data);
    }
  };

  for (const row of friendRes.rows) {
    const senderOwnerId = String(row.requester_owner_id);
    if (deletedSenderIds.has(senderOwnerId)) continue;
    const friendshipId = String(row.friendship_id);
    const senderName = optionalNonEmptyString(row.requester_name);
    pushValidNotification({
      id: `friend_invite:${friendshipId}`,
      kind: "friend_invite",
      friendshipId,
      ...(senderName !== undefined ? { senderName } : {}),
      senderEmailMasked: maskOptionalEmail(row.requester_email),
      requesterSharesLog: Number(row.requester_shares_log) === 1,
      createdAt: String(row.created_at),
    });
  }

  for (const row of shoppingRes.rows) {
    const senderOwnerId = String(row.owner_id);
    if (deletedSenderIds.has(senderOwnerId)) continue;
    const shareId = String(row.share_id);
    const senderName = optionalNonEmptyString(row.owner_name) ?? optionalNonEmptyString(row.identity_name);
    const rawEmail = optionalNonEmptyString(row.owner_email) ?? optionalNonEmptyString(row.identity_email);
    pushValidNotification({
      id: `shopping_list_invite:${shareId}`,
      kind: "shopping_list_invite",
      shareId,
      ownerId: senderOwnerId,
      ...(senderName !== undefined ? { senderName } : {}),
      senderEmailMasked: maskOptionalEmail(rawEmail),
      createdAt: String(row.created_at),
    });
  }

  for (const row of mealShareRes.rows) {
    const senderOwnerId = String(row.sender_owner_id);
    if (deletedSenderIds.has(senderOwnerId) || !activeFriendIds.has(senderOwnerId)) continue;
    const senderName = optionalNonEmptyString(row.sender_name);
    pushValidNotification({
      id: String(row.id),
      kind: "meal_share",
      shareId: String(row.ref_id),
      ...(senderName !== undefined ? { senderName } : {}),
      senderEmailMasked: optionalNonEmptyString(row.sender_email_masked) ?? "•••",
      mealTitle: String(row.title),
      mealKcal: Number(row.meal_kcal),
      itemCount: Number(row.item_count),
      createdAt: String(row.created_at),
    });
  }

  notifications.sort(compareNotificationsNewestFirst);

  return ListNotificationsResponseSchema.parse({
    ok: true,
    notifications,
  });
}

export async function dismissInAppNotification(
  client: Client,
  ownerId: string,
  notificationId: string,
  opts?: { nowIso?: string },
): Promise<DismissNotificationResponse> {
  await ensureNotificationsSchema(client);

  const nowIso = opts?.nowIso ?? new Date().toISOString();
  const res = await client.execute({
    sql: `UPDATE in_app_notifications
          SET dismissed_at = COALESCE(dismissed_at, ?)
          WHERE id = ? AND recipient_owner_id = ?`,
    args: [nowIso, notificationId, ownerId],
  });

  if (res.rowsAffected === 0) {
    throw new NotificationNotFoundError();
  }

  return DismissNotificationResponseSchema.parse({ ok: true });
}

async function resolveSenderProfile(
  client: Client,
  sender: { ownerId: string; email?: string; name?: string },
): Promise<{ senderName?: string; senderEmailMasked: string }> {
  const providedName = optionalNonEmptyString(sender.name);
  const providedEmail = optionalNonEmptyString(sender.email);

  let identityRow: Row | undefined;
  if (!providedName || !providedEmail) {
    const identityRes = await client.execute({
      sql: `SELECT email, name
            FROM owner_identities
            WHERE owner_id = ?
            ORDER BY updated_at DESC
            LIMIT 1`,
      args: [sender.ownerId],
    });
    identityRow = identityRes.rows[0];
  }

  const senderName = providedName ?? optionalNonEmptyString(identityRow?.name);
  const rawEmail = providedEmail ?? optionalNonEmptyString(identityRow?.email);

  return {
    ...(senderName !== undefined ? { senderName } : {}),
    senderEmailMasked: maskOptionalEmail(rawEmail),
  };
}

export interface SendMealShareResultWithMeta {
  response: SendMealToFriendResponse;
  meta: {
    senderName?: string;
    senderEmailMasked: string;
    mealTitle: string;
    mealKcal: number;
  };
}

export async function sendMealShareToFriendWithMeta(
  client: Client,
  sender: { ownerId: string; email?: string; name?: string },
  friendOwnerId: string,
  rawMeal: SharedMealPayload,
  opts?: { nowIso?: string },
): Promise<SendMealShareResultWithMeta> {
  const targetFriendOwnerId = friendOwnerId.trim();
  if (sender.ownerId === targetFriendOwnerId) {
    throw new SelfMealShareError();
  }

  const meal = SharedMealPayloadSchema.parse(rawMeal);

  await Promise.all([
    ensureAuthSchema(client),
    ensureFriendsSchema(client),
    ensureShareSchema(client),
    ensureNotificationsSchema(client),
  ]);

  const mealKcal = roundKcal(sumMacros(meal.items).kcal);
  const itemCount = meal.items.length;
  const senderProfile = await resolveSenderProfile(client, sender);
  const shareId = generateOpaqueShareId();
  const notificationId = crypto.randomUUID();
  const createdAt = opts?.nowIso ?? new Date().toISOString();

  const validatedNotification = MealShareNotificationSchema.parse({
    id: notificationId,
    kind: "meal_share",
    shareId,
    ...(senderProfile.senderName !== undefined ? { senderName: senderProfile.senderName } : {}),
    senderEmailMasked: senderProfile.senderEmailMasked,
    mealTitle: meal.title,
    mealKcal,
    itemCount,
    createdAt,
  });

  const pairKey = makeFriendshipPairKey(sender.ownerId, targetFriendOwnerId);
  const tx = await client.transaction("write");
  try {
    const friendshipCheck = await tx.execute({
      sql: `SELECT 1 FROM friendships WHERE pair_key = ? AND status = 'active' LIMIT 1`,
      args: [pairKey],
    });
    if (friendshipCheck.rows.length === 0) {
      throw new NotFriendsError();
    }

    const deletedCheck = await tx.execute({
      sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
      args: [hashOwnerId(targetFriendOwnerId)],
    });
    if (deletedCheck.rows.length > 0) {
      throw new FriendAccountUnavailableError();
    }

    const recipientIdentity = await tx.execute({
      sql: `SELECT 1 FROM owner_identities WHERE owner_id = ? LIMIT 1`,
      args: [targetFriendOwnerId],
    });
    if (recipientIdentity.rows.length === 0) {
      throw new FriendAccountUnavailableError();
    }

    await tx.batch([
      buildInsertSharedMealStatement({
        shareId: validatedNotification.shareId,
        meal,
        createdByOwnerId: sender.ownerId,
        createdAt: validatedNotification.createdAt,
      }),
      {
        sql: `INSERT INTO in_app_notifications (
                id, recipient_owner_id, sender_owner_id, sender_name, sender_email_masked,
                kind, ref_id, title, meal_kcal, item_count, created_at, dismissed_at
              ) VALUES (?, ?, ?, ?, ?, 'meal_share', ?, ?, ?, ?, ?, NULL)`,
        args: [
          validatedNotification.id,
          targetFriendOwnerId,
          sender.ownerId,
          validatedNotification.senderName ?? null,
          validatedNotification.senderEmailMasked,
          validatedNotification.shareId,
          validatedNotification.mealTitle,
          validatedNotification.mealKcal,
          validatedNotification.itemCount,
          validatedNotification.createdAt,
        ],
      },
      {
        sql: `DELETE FROM in_app_notifications
              WHERE id IN (
                SELECT id FROM in_app_notifications
                WHERE recipient_owner_id = ?
                  AND sender_owner_id = ?
                  AND kind = 'meal_share'
                  AND dismissed_at IS NULL
                ORDER BY created_at DESC, id DESC
                LIMIT -1 OFFSET ?
              )`,
        args: [targetFriendOwnerId, sender.ownerId, MAX_UNDISMISSED_MEAL_SHARES_PER_PAIR],
      },
    ]);
    await tx.commit();
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }

  const response = SendMealToFriendResponseSchema.parse({
    ok: true,
    notificationId: validatedNotification.id,
    shareId: validatedNotification.shareId,
    createdAt: validatedNotification.createdAt,
  });

  return {
    response,
    meta: {
      ...(validatedNotification.senderName !== undefined ? { senderName: validatedNotification.senderName } : {}),
      senderEmailMasked: validatedNotification.senderEmailMasked,
      mealTitle: validatedNotification.mealTitle,
      mealKcal: validatedNotification.mealKcal,
    },
  };
}

export async function sendMealShareToFriend(
  client: Client,
  sender: { ownerId: string; email?: string; name?: string },
  friendOwnerId: string,
  rawMeal: SharedMealPayload,
  opts?: { nowIso?: string },
): Promise<SendMealToFriendResponse> {
  const { response } = await sendMealShareToFriendWithMeta(client, sender, friendOwnerId, rawMeal, opts);
  return response;
}
