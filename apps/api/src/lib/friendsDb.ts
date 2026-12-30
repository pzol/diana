import crypto from "node:crypto";
import type { Client, Row } from "@libsql/client";
import {
  maskEmailForDisplay,
  sanitizeFoodEntryForFriendLog,
  type AuthUser,
  type DateKey,
  type FriendFoodLogEntry,
  type FriendFoodLogResponse,
  type FriendInvite,
  type FriendMember,
  type InviteFriendResponse,
  type ListFriendsResponse,
  type RemoveFriendResponse,
  type RespondFriendInviteAction,
  type RespondFriendInviteResponse,
  type UpdateFriendSharingResponse,
} from "@diana/contracts";
import { ensureAuthSchema } from "./authDb";
import { INVITE_DECLINE_COOLDOWN_MS } from "./sharedShoppingDb";
import { ensureLocalSqlitePragmas, ensureSyncSchema, hashOwnerId } from "./syncDb";

export class SelfFriendError extends Error {
  readonly status = 400 as const;

  constructor(message = "You cannot add yourself as a friend") {
    super(message);
    this.name = "SelfFriendError";
  }
}

export class ForbiddenFriendError extends Error {
  readonly status = 403 as const;

  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenFriendError";
  }
}

export class NotFoundFriendError extends Error {
  readonly status = 404 as const;

  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundFriendError";
  }
}

export class FriendInviteCooldownError extends Error {
  readonly status = 429 as const;
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number, message = "This user recently declined an invite. Please try again later.") {
    super(message);
    this.name = "FriendInviteCooldownError";
    this.retryAfterSec = Math.max(1, Math.ceil(retryAfterSec));
  }
}

const FRIENDS_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS friendships (
    friendship_id TEXT PRIMARY KEY,
    pair_key TEXT NOT NULL UNIQUE,
    requester_owner_id TEXT NOT NULL,
    recipient_owner_id TEXT NOT NULL,
    requester_email TEXT NOT NULL,
    requester_name TEXT,
    recipient_email TEXT NOT NULL,
    recipient_name TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    requester_shares_log INTEGER NOT NULL DEFAULT 1,
    recipient_shares_log INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    accepted_at TEXT,
    declined_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friendships_requester ON friendships (requester_owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_friendships_recipient ON friendships (recipient_owner_id)`,
] as const;

const initializedFriendsClients = new WeakMap<Client, Promise<void>>();

export async function ensureFriendsSchema(client: Client): Promise<void> {
  let pending = initializedFriendsClients.get(client);
  if (!pending) {
    pending = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        FRIENDS_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedFriendsClients.set(client, pending);
    pending.catch(() => {
      initializedFriendsClients.delete(client);
    });
  }
  await pending;
}

function generateFriendshipId(): string {
  return crypto.randomBytes(16).toString("base64url");
}

export function makeFriendshipPairKey(ownerA: string, ownerB: string): string {
  const [a, b] = ownerA <= ownerB ? [ownerA, ownerB] : [ownerB, ownerA];
  return `${encodeURIComponent(a)}|${encodeURIComponent(b)}`;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (value == null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function maskOptionalEmail(value: unknown): string {
  const email = optionalNonEmptyString(value);
  return email ? maskEmailForDisplay(email) : "•••";
}

function rowToFriendMember(row: Row, viewerOwnerId: string): FriendMember {
  const isRequester = String(row.requester_owner_id) === viewerOwnerId;
  const friendOwnerId = isRequester ? String(row.recipient_owner_id) : String(row.requester_owner_id);
  const friendEmailMasked = maskOptionalEmail(isRequester ? row.recipient_email : row.requester_email);
  const friendName = optionalNonEmptyString(isRequester ? row.recipient_name : row.requester_name);
  const canViewMyLog = isRequester ? Number(row.requester_shares_log) === 1 : Number(row.recipient_shares_log) === 1;
  const canViewTheirLog = isRequester ? Number(row.recipient_shares_log) === 1 : Number(row.requester_shares_log) === 1;
  const acceptedAt = optionalNonEmptyString(row.accepted_at);

  return {
    friendshipId: String(row.friendship_id),
    friendOwnerId,
    friendEmailMasked,
    ...(friendName !== undefined ? { friendName } : {}),
    canViewMyLog,
    canViewTheirLog,
    createdAt: String(row.created_at),
    ...(acceptedAt !== undefined ? { acceptedAt } : {}),
  };
}

function rowToFriendInvite(row: Row, direction: "incoming" | "outgoing"): FriendInvite {
  const isIncoming = direction === "incoming";
  const otherEmailMasked = maskOptionalEmail(isIncoming ? row.requester_email : row.recipient_email);
  // Omit recipient display name on outgoing pending invites to prevent user enumeration.
  const otherName = isIncoming ? optionalNonEmptyString(row.requester_name) : undefined;

  return {
    friendshipId: String(row.friendship_id),
    direction,
    otherEmailMasked,
    ...(otherName !== undefined ? { otherName } : {}),
    requesterSharesLog: Number(row.requester_shares_log) === 1,
    createdAt: String(row.created_at),
  };
}

const SELECT_FRIENDSHIP_COLUMNS = `
  friendship_id, pair_key, requester_owner_id, recipient_owner_id,
  requester_email, requester_name, recipient_email, recipient_name,
  status, requester_shares_log, recipient_shares_log,
  created_at, accepted_at, declined_at, updated_at
`;

export async function listFriendsForUser(client: Client, ownerId: string): Promise<ListFriendsResponse> {
  await ensureFriendsSchema(client);

  const result = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE (requester_owner_id = ? OR recipient_owner_id = ?)
            AND status IN ('pending', 'active')
          ORDER BY created_at ASC, friendship_id ASC`,
    args: [ownerId, ownerId],
  });

  const friends: FriendMember[] = [];
  const incomingInvites: FriendInvite[] = [];
  const outgoingInvites: FriendInvite[] = [];

  for (const row of result.rows) {
    const status = String(row.status);
    if (status === "active") {
      friends.push(rowToFriendMember(row, ownerId));
    } else if (status === "pending") {
      if (String(row.recipient_owner_id) === ownerId) {
        incomingInvites.push(rowToFriendInvite(row, "incoming"));
      } else if (String(row.requester_owner_id) === ownerId) {
        outgoingInvites.push(rowToFriendInvite(row, "outgoing"));
      }
    }
  }

  return {
    ok: true,
    friends,
    incomingInvites,
    outgoingInvites,
  };
}

function enforceDeclineCooldownIfRequester(row: Row, requesterOwnerId: string, nowMs: number): void {
  if (String(row.requester_owner_id) !== requesterOwnerId) {
    return;
  }
  const declinedAtRaw =
    optionalNonEmptyString(row.declined_at) ?? optionalNonEmptyString(row.updated_at) ?? String(row.created_at);
  const declinedMs = Date.parse(declinedAtRaw);
  if (Number.isFinite(nowMs) && Number.isFinite(declinedMs)) {
    const elapsedMs = nowMs - declinedMs;
    if (elapsedMs < INVITE_DECLINE_COOLDOWN_MS) {
      const retryAfterSec = Math.max(1, Math.ceil((INVITE_DECLINE_COOLDOWN_MS - elapsedMs) / 1000));
      throw new FriendInviteCooldownError(retryAfterSec);
    }
  }
}

async function autoAcceptMutualInvite(
  client: Client,
  existingRow: Row,
  accepter: AuthUser,
  shareMyLog: boolean,
  nowIso: string,
  emailMasked: string,
): Promise<InviteFriendResponse | null> {
  const friendshipId = String(existingRow.friendship_id);
  const recipientSharesFlag = shareMyLog ? 1 : 0;
  const accepterEmail = optionalNonEmptyString(accepter.email)?.toLowerCase() ?? String(existingRow.recipient_email);
  const accepterName = optionalNonEmptyString(accepter.name) ?? optionalNonEmptyString(existingRow.recipient_name);

  const updateRes = await client.execute({
    sql: `UPDATE friendships
          SET status = 'active',
              recipient_shares_log = ?,
              recipient_email = ?,
              recipient_name = ?,
              accepted_at = ?,
              declined_at = NULL,
              updated_at = ?
          WHERE friendship_id = ? AND status = 'pending'`,
    args: [recipientSharesFlag, accepterEmail, accepterName ?? null, nowIso, nowIso, friendshipId],
  });

  if (updateRes.rowsAffected === 0) {
    return null;
  }

  const updated = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE friendship_id = ?
          LIMIT 1`,
    args: [friendshipId],
  });

  const row = updated.rows[0] ?? existingRow;
  return {
    ok: true,
    status: "accepted",
    friend: rowToFriendMember(row, accepter.ownerId),
    emailMasked,
  };
}

async function resolveConcurrentPairRow(
  client: Client,
  pairKey: string,
  requester: AuthUser,
  shareMyLog: boolean,
  effectiveNowIso: string,
  emailMasked: string,
  allowAutoAccept: boolean,
): Promise<InviteFriendResponse | null> {
  const refetched = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE pair_key = ?
          LIMIT 1`,
    args: [pairKey],
  });
  const row = refetched.rows[0];
  if (!row) {
    return null;
  }

  const status = String(row.status);
  if (status === "active") {
    return {
      ok: true,
      status: "already-friends",
      friend: rowToFriendMember(row, requester.ownerId),
      emailMasked,
    };
  }
  if (status === "pending") {
    if (String(row.recipient_owner_id) === requester.ownerId) {
      if (allowAutoAccept) {
        const accepted = await autoAcceptMutualInvite(client, row, requester, shareMyLog, effectiveNowIso, emailMasked);
        if (accepted) {
          return accepted;
        }
        return resolveConcurrentPairRow(client, pairKey, requester, shareMyLog, effectiveNowIso, emailMasked, false);
      }
      return {
        ok: true,
        status: "already-invited",
        invite: rowToFriendInvite(row, "incoming"),
        emailMasked,
      };
    }
    return {
      ok: true,
      status: "already-invited",
      invite: rowToFriendInvite(row, "outgoing"),
      emailMasked,
    };
  }
  if (status === "declined") {
    enforceDeclineCooldownIfRequester(row, requester.ownerId, Date.parse(effectiveNowIso));
  }
  return null;
}

export async function inviteFriendByEmail(
  client: Client,
  requester: AuthUser,
  email: string,
  shareMyLog = true,
  nowIso?: string,
): Promise<InviteFriendResponse> {
  await Promise.all([ensureFriendsSchema(client), ensureAuthSchema(client)]);

  const normalizedEmail = email.trim().toLowerCase();
  const emailMasked = maskEmailForDisplay(normalizedEmail);

  if (requester.email && requester.email.trim().toLowerCase() === normalizedEmail) {
    throw new SelfFriendError();
  }

  const candidates = await client.execute({
    sql: `SELECT owner_id, email, name
          FROM owner_identities
          WHERE LOWER(email) = ?
          ORDER BY updated_at DESC
          LIMIT 10`,
    args: [normalizedEmail],
  });

  let targetRow: Row | undefined;
  for (const candidate of candidates.rows) {
    const candidateOwnerId = String(candidate.owner_id);
    const deletedCheck = await client.execute({
      sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
      args: [hashOwnerId(candidateOwnerId)],
    });
    if (deletedCheck.rows.length === 0) {
      targetRow = candidate;
      break;
    }
  }

  if (!targetRow) {
    return {
      ok: true,
      status: "not-registered",
      emailMasked,
    };
  }

  const recipientOwnerId = String(targetRow.owner_id);
  if (recipientOwnerId === requester.ownerId) {
    throw new SelfFriendError();
  }

  const pairKey = makeFriendshipPairKey(requester.ownerId, recipientOwnerId);
  const effectiveNowIso = nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(effectiveNowIso);
  const requesterEmail = optionalNonEmptyString(requester.email)?.toLowerCase() ?? "";
  const requesterName = optionalNonEmptyString(requester.name);
  const recipientName = optionalNonEmptyString(targetRow.name);
  const requesterSharesFlag = shareMyLog ? 1 : 0;

  const existing = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE pair_key = ?
          LIMIT 1`,
    args: [pairKey],
  });

  const existingRow = existing.rows[0];
  if (existingRow) {
    const existingStatus = String(existingRow.status);
    if (existingStatus === "active") {
      return {
        ok: true,
        status: "already-friends",
        friend: rowToFriendMember(existingRow, requester.ownerId),
        emailMasked,
      };
    }

    if (existingStatus === "pending") {
      if (String(existingRow.recipient_owner_id) === requester.ownerId) {
        const accepted = await autoAcceptMutualInvite(
          client,
          existingRow,
          requester,
          shareMyLog,
          effectiveNowIso,
          emailMasked,
        );
        if (accepted) {
          return accepted;
        }
        const resolved = await resolveConcurrentPairRow(
          client,
          pairKey,
          requester,
          shareMyLog,
          effectiveNowIso,
          emailMasked,
          false,
        );
        if (resolved) {
          return resolved;
        }
      } else {
        return {
          ok: true,
          status: "already-invited",
          invite: rowToFriendInvite(existingRow, "outgoing"),
          emailMasked,
        };
      }
    }

    if (existingStatus === "declined") {
      enforceDeclineCooldownIfRequester(existingRow, requester.ownerId, nowMs);

      const freshFriendshipId = generateFriendshipId();
      const reinviteRes = await client.execute({
        sql: `UPDATE friendships
              SET friendship_id = ?,
                  requester_owner_id = ?,
                  recipient_owner_id = ?,
                  requester_email = ?,
                  requester_name = ?,
                  recipient_email = ?,
                  recipient_name = ?,
                  status = 'pending',
                  requester_shares_log = ?,
                  recipient_shares_log = 1,
                  created_at = ?,
                  accepted_at = NULL,
                  declined_at = NULL,
                  updated_at = ?
              WHERE pair_key = ? AND status = 'declined'`,
        args: [
          freshFriendshipId,
          requester.ownerId,
          recipientOwnerId,
          requesterEmail,
          requesterName ?? null,
          normalizedEmail,
          recipientName ?? null,
          requesterSharesFlag,
          effectiveNowIso,
          effectiveNowIso,
          pairKey,
        ],
      });

      if (reinviteRes.rowsAffected === 0) {
        const resolved = await resolveConcurrentPairRow(
          client,
          pairKey,
          requester,
          shareMyLog,
          effectiveNowIso,
          emailMasked,
          true,
        );
        if (resolved) {
          return resolved;
        }
      } else {
        const invite: FriendInvite = {
          friendshipId: freshFriendshipId,
          direction: "outgoing",
          otherEmailMasked: emailMasked,
          requesterSharesLog: shareMyLog,
          createdAt: effectiveNowIso,
        };
        return {
          ok: true,
          status: "invited",
          invite,
          emailMasked,
        };
      }
    }
  }

  const friendshipId = generateFriendshipId();
  try {
    await client.execute({
      sql: `INSERT INTO friendships (
              friendship_id, pair_key, requester_owner_id, recipient_owner_id,
              requester_email, requester_name, recipient_email, recipient_name,
              status, requester_shares_log, recipient_shares_log,
              created_at, accepted_at, declined_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 1, ?, NULL, NULL, ?)`,
      args: [
        friendshipId,
        pairKey,
        requester.ownerId,
        recipientOwnerId,
        requesterEmail,
        requesterName ?? null,
        normalizedEmail,
        recipientName ?? null,
        requesterSharesFlag,
        effectiveNowIso,
        effectiveNowIso,
      ],
    });
  } catch (error) {
    if (/unique/i.test(String(error))) {
      const resolved = await resolveConcurrentPairRow(
        client,
        pairKey,
        requester,
        shareMyLog,
        effectiveNowIso,
        emailMasked,
        true,
      );
      if (resolved) {
        return resolved;
      }
    }
    throw error;
  }

  // Omit recipient display name on outgoing pending invites to prevent user enumeration.
  const invite: FriendInvite = {
    friendshipId,
    direction: "outgoing",
    otherEmailMasked: emailMasked,
    requesterSharesLog: shareMyLog,
    createdAt: effectiveNowIso,
  };

  return {
    ok: true,
    status: "invited",
    invite,
    emailMasked,
  };
}

export async function respondToFriendInvite(
  client: Client,
  responderOwnerId: string,
  friendshipId: string,
  action: RespondFriendInviteAction,
  shareMyLog = true,
  nowIso?: string,
): Promise<RespondFriendInviteResponse> {
  await ensureFriendsSchema(client);

  const existing = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE friendship_id = ?
          LIMIT 1`,
    args: [friendshipId],
  });

  const row = existing.rows[0];
  if (!row) {
    throw new NotFoundFriendError("Invite not found");
  }
  if (String(row.recipient_owner_id) !== responderOwnerId) {
    throw new ForbiddenFriendError("Invite does not belong to this user");
  }
  if (String(row.status) !== "pending") {
    throw new NotFoundFriendError("Invite is no longer pending");
  }

  const effectiveNowIso = nowIso ?? new Date().toISOString();

  if (action === "accept") {
    const recipientSharesFlag = shareMyLog ? 1 : 0;
    const acceptRes = await client.execute({
      sql: `UPDATE friendships
            SET status = 'active',
                recipient_shares_log = ?,
                accepted_at = ?,
                declined_at = NULL,
                updated_at = ?
            WHERE friendship_id = ? AND recipient_owner_id = ? AND status = 'pending'`,
      args: [recipientSharesFlag, effectiveNowIso, effectiveNowIso, friendshipId, responderOwnerId],
    });

    if (acceptRes.rowsAffected === 0) {
      const refetched = await client.execute({
        sql: `SELECT status FROM friendships WHERE friendship_id = ? LIMIT 1`,
        args: [friendshipId],
      });
      if (refetched.rows.length === 0) {
        throw new NotFoundFriendError("Invite not found");
      }
      throw new NotFoundFriendError("Invite is no longer pending");
    }

    const friend = rowToFriendMember(
      {
        ...row,
        status: "active",
        recipient_shares_log: recipientSharesFlag,
        accepted_at: effectiveNowIso,
        declined_at: null,
        updated_at: effectiveNowIso,
      },
      responderOwnerId,
    );

    return {
      ok: true,
      status: "accepted",
      friend,
    };
  }

  const declineRes = await client.execute({
    sql: `UPDATE friendships
          SET status = 'declined',
              declined_at = ?,
              updated_at = ?
          WHERE friendship_id = ? AND recipient_owner_id = ? AND status = 'pending'`,
    args: [effectiveNowIso, effectiveNowIso, friendshipId, responderOwnerId],
  });

  if (declineRes.rowsAffected === 0) {
    const refetched = await client.execute({
      sql: `SELECT status FROM friendships WHERE friendship_id = ? LIMIT 1`,
      args: [friendshipId],
    });
    if (refetched.rows.length === 0) {
      throw new NotFoundFriendError("Invite not found");
    }
    throw new NotFoundFriendError("Invite is no longer pending");
  }

  return {
    ok: true,
    status: "declined",
  };
}

export async function updateFriendLogSharing(
  client: Client,
  ownerId: string,
  friendshipId: string,
  canViewMyLog: boolean,
  nowIso?: string,
): Promise<UpdateFriendSharingResponse> {
  await ensureFriendsSchema(client);

  const existing = await client.execute({
    sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
          FROM friendships
          WHERE friendship_id = ?
          LIMIT 1`,
    args: [friendshipId],
  });

  const row = existing.rows[0];
  if (!row) {
    throw new NotFoundFriendError("Friendship not found");
  }

  const isRequester = String(row.requester_owner_id) === ownerId;
  const isRecipient = String(row.recipient_owner_id) === ownerId;
  if (!isRequester && !isRecipient) {
    throw new ForbiddenFriendError("Not authorized to update this friendship");
  }
  if (String(row.status) !== "active") {
    throw new NotFoundFriendError("Friendship is not active");
  }

  const effectiveNowIso = nowIso ?? new Date().toISOString();
  const flag = canViewMyLog ? 1 : 0;

  const updateRes = isRequester
    ? await client.execute({
        sql: `UPDATE friendships
              SET requester_shares_log = ?, updated_at = ?
              WHERE friendship_id = ? AND requester_owner_id = ? AND status = 'active'`,
        args: [flag, effectiveNowIso, friendshipId, ownerId],
      })
    : await client.execute({
        sql: `UPDATE friendships
              SET recipient_shares_log = ?, updated_at = ?
              WHERE friendship_id = ? AND recipient_owner_id = ? AND status = 'active'`,
        args: [flag, effectiveNowIso, friendshipId, ownerId],
      });

  if (updateRes.rowsAffected === 0) {
    throw new NotFoundFriendError("Friendship is no longer active");
  }

  const friend = rowToFriendMember(
    {
      ...row,
      ...(isRequester ? { requester_shares_log: flag } : { recipient_shares_log: flag }),
      updated_at: effectiveNowIso,
    },
    ownerId,
  );

  return {
    ok: true,
    friend,
  };
}

export async function removeFriendship(
  client: Client,
  ownerId: string,
  friendshipId: string,
): Promise<RemoveFriendResponse> {
  await ensureFriendsSchema(client);

  const existing = await client.execute({
    sql: `SELECT friendship_id, requester_owner_id, recipient_owner_id, status
          FROM friendships
          WHERE friendship_id = ?
          LIMIT 1`,
    args: [friendshipId],
  });

  const row = existing.rows[0];
  if (!row) {
    return { ok: true };
  }

  const isRequester = String(row.requester_owner_id) === ownerId;
  const isRecipient = String(row.recipient_owner_id) === ownerId;
  if (!isRequester && !isRecipient) {
    throw new ForbiddenFriendError("Not authorized to remove this friendship");
  }

  // Never delete declined rows so decline cooldowns remain enforced.
  if (String(row.status) === "declined") {
    return { ok: true };
  }

  await client.execute({
    sql: `DELETE FROM friendships
          WHERE friendship_id = ?
            AND status IN ('pending', 'active')
            AND (requester_owner_id = ? OR recipient_owner_id = ?)`,
    args: [friendshipId, ownerId, ownerId],
  });

  return { ok: true };
}

export async function getFriendFoodLogForDate(
  client: Client,
  viewerOwnerId: string,
  friendOwnerId: string,
  date: DateKey,
  nowIso?: string,
): Promise<FriendFoodLogResponse> {
  await Promise.all([ensureFriendsSchema(client), ensureAuthSchema(client), ensureSyncSchema(client)]);

  if (viewerOwnerId === friendOwnerId) {
    throw new ForbiddenFriendError("You do not have access to this food log");
  }

  const pairKey = makeFriendshipPairKey(viewerOwnerId, friendOwnerId);
  const [deletedRes, friendshipRes] = await client.batch(
    [
      {
        sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
        args: [hashOwnerId(friendOwnerId)],
      },
      {
        sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
              FROM friendships
              WHERE pair_key = ?
              LIMIT 1`,
        args: [pairKey],
      },
    ],
    "read",
  );

  if ((deletedRes?.rows.length ?? 0) > 0) {
    throw new ForbiddenFriendError("You do not have access to this food log");
  }

  const row = friendshipRes?.rows[0];
  if (!row || String(row.status) !== "active") {
    throw new ForbiddenFriendError("You do not have access to this food log");
  }

  const viewerIsRequester = String(row.requester_owner_id) === viewerOwnerId;
  const friendSharesLog = viewerIsRequester
    ? Number(row.recipient_shares_log) === 1
    : Number(row.requester_shares_log) === 1;

  if (!friendSharesLog) {
    throw new ForbiddenFriendError("You do not have access to this food log");
  }

  const recordsRes = await client.execute({
    sql: `SELECT payload_json
          FROM sync_records
          WHERE owner_id = ? AND entity_type = 'food_entry' AND date_key = ? AND op = 'upsert'`,
    args: [friendOwnerId, date],
  });

  const entries: FriendFoodLogEntry[] = [];
  for (const recordRow of recordsRes.rows) {
    if (recordRow.payload_json == null) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(recordRow.payload_json));
    } catch {
      continue;
    }
    const sanitized = sanitizeFoodEntryForFriendLog(parsed);
    if (sanitized !== null && sanitized.date === date) {
      entries.push(sanitized);
    }
  }

  entries.sort((a, b) => {
    if (a.hour !== b.hour) return a.hour - b.hour;
    const loggedCmp = a.loggedAt.localeCompare(b.loggedAt);
    if (loggedCmp !== 0) return loggedCmp;
    return a.id.localeCompare(b.id);
  });

  const friendName = optionalNonEmptyString(viewerIsRequester ? row.recipient_name : row.requester_name);
  const friendEmailMasked = maskOptionalEmail(viewerIsRequester ? row.recipient_email : row.requester_email);

  return {
    ok: true,
    friendOwnerId,
    ...(friendName !== undefined ? { friendName } : {}),
    friendEmailMasked,
    date,
    entries,
    fetchedAt: nowIso ?? new Date().toISOString(),
  };
}
