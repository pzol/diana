import crypto from "node:crypto";
import type { Client, Row } from "@libsql/client";
import {
  FriendInviteTokenSchema,
  maskEmailForDisplay,
  sanitizeFoodEntryForFriendLog,
  type AcceptFriendInviteLinkResponse,
  type AuthUser,
  type CreateFriendInviteLinkResponse,
  type DateKey,
  type FriendFoodLogEntry,
  type FriendFoodLogResponse,
  type FriendInvite,
  type FriendMember,
  type GetFriendInviteLinkResponse,
  type InviteFriendResponse,
  type ListFriendsResponse,
  type RemoveFriendResponse,
  type RespondFriendInviteAction,
  type RespondFriendInviteResponse,
  type UpdateFriendSharingResponse,
} from "@diana/contracts";
import { ensureAuthSchema } from "./authDb";
import { INVITE_DECLINE_COOLDOWN_MS } from "./inviteConstants";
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

export class InviteLinkUnavailableError extends Error {
  readonly status = 410 as const;

  constructor(message = "This invite link is no longer available") {
    super(message);
    this.name = "InviteLinkUnavailableError";
  }
}

export const FRIEND_INVITE_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_ACTIVE_INVITE_LINKS_PER_USER = 5;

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
  `CREATE TABLE IF NOT EXISTS friend_invite_links (
    token TEXT PRIMARY KEY,
    creator_owner_id TEXT NOT NULL,
    creator_email TEXT NOT NULL,
    creator_name TEXT,
    creator_shares_log INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    used_by_owner_id TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_friend_invite_links_creator ON friend_invite_links (creator_owner_id)`,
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

export async function isActiveFriendPair(client: Client, ownerA: string, ownerB: string): Promise<boolean> {
  await ensureFriendsSchema(client);
  const pairKey = makeFriendshipPairKey(ownerA, ownerB);
  const res = await client.execute({
    sql: `SELECT 1 FROM friendships WHERE pair_key = ? AND status = 'active' LIMIT 1`,
    args: [pairKey],
  });
  return res.rows.length > 0;
}

export async function listActiveFriendOwnerIds(client: Client, ownerId: string): Promise<Set<string>> {
  await ensureFriendsSchema(client);
  const res = await client.execute({
    sql: `SELECT requester_owner_id, recipient_owner_id
          FROM friendships
          WHERE (requester_owner_id = ? OR recipient_owner_id = ?) AND status = 'active'`,
    args: [ownerId, ownerId],
  });
  const ids = new Set<string>();
  for (const row of res.rows) {
    const requesterId = String(row.requester_owner_id);
    const recipientId = String(row.recipient_owner_id);
    ids.add(requesterId === ownerId ? recipientId : requesterId);
  }
  return ids;
}

export function optionalNonEmptyString(value: unknown): string | undefined {
  if (value == null) return undefined;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function maskOptionalEmail(value: unknown): string {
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

  const requesterOwnerId = String(row.requester_owner_id);
  const recipientOwnerId = String(row.recipient_owner_id);

  await client.execute({
    sql: `DELETE FROM friendships
          WHERE friendship_id = ?
            AND status IN ('pending', 'active')
            AND (requester_owner_id = ? OR recipient_owner_id = ?)`,
    args: [friendshipId, ownerId, ownerId],
  });

  const notificationsTable = await client.execute({
    sql: `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'in_app_notifications' LIMIT 1`,
    args: [],
  });
  if (notificationsTable.rows.length > 0) {
    await client.execute({
      sql: `DELETE FROM in_app_notifications
            WHERE (recipient_owner_id = ? AND sender_owner_id = ?)
               OR (recipient_owner_id = ? AND sender_owner_id = ?)`,
      args: [requesterOwnerId, recipientOwnerId, recipientOwnerId, requesterOwnerId],
    });
  }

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

// ---------------------------------------------------------------------------
// Shareable Friend Invite Links
// ---------------------------------------------------------------------------

function generateFriendInviteToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

const SELECT_INVITE_LINK_COLUMNS = `
  token, creator_owner_id, creator_email, creator_name,
  creator_shares_log, created_at, expires_at, used_at, used_by_owner_id
`;

export async function createFriendInviteLink(
  client: Client,
  creator: AuthUser,
  shareMyLog: boolean,
  baseShareUrlOrigin: string,
  nowIso?: string,
): Promise<CreateFriendInviteLinkResponse> {
  await ensureFriendsSchema(client);

  const effectiveNowIso = nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(effectiveNowIso);
  const expiresAt = new Date(nowMs + FRIEND_INVITE_LINK_TTL_MS).toISOString();
  const token = generateFriendInviteToken();
  const creatorEmail = optionalNonEmptyString(creator.email)?.toLowerCase() ?? "";
  const creatorName = optionalNonEmptyString(creator.name);
  const creatorSharesFlag = shareMyLog ? 1 : 0;

  await client.batch(
    [
      {
        sql: `DELETE FROM friend_invite_links
              WHERE creator_owner_id = ? AND used_at IS NULL AND expires_at <= ?`,
        args: [creator.ownerId, effectiveNowIso],
      },
      {
        sql: `INSERT INTO friend_invite_links (
                token, creator_owner_id, creator_email, creator_name,
                creator_shares_log, created_at, expires_at, used_at, used_by_owner_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        args: [
          token,
          creator.ownerId,
          creatorEmail,
          creatorName ?? null,
          creatorSharesFlag,
          effectiveNowIso,
          expiresAt,
        ],
      },
      {
        sql: `DELETE FROM friend_invite_links
              WHERE token IN (
                SELECT token FROM friend_invite_links
                WHERE creator_owner_id = ? AND used_at IS NULL AND expires_at > ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT -1 OFFSET ?
              )`,
        args: [creator.ownerId, effectiveNowIso, MAX_ACTIVE_INVITE_LINKS_PER_USER],
      },
    ],
    "write",
  );

  const normalizedOrigin = baseShareUrlOrigin.replace(/\/+$/, "");
  return {
    ok: true,
    token,
    deepLinkUrl: `diana://friends/invite/${token}`,
    shareUrl: `${normalizedOrigin}/friends/invite/${token}`,
    expiresAt,
    creatorSharesLog: shareMyLog,
  };
}

export async function getFriendInviteLinkInfo(
  client: Client,
  token: string,
  nowIso?: string,
): Promise<GetFriendInviteLinkResponse> {
  const parsedToken = FriendInviteTokenSchema.safeParse(token);
  if (!parsedToken.success) {
    throw new NotFoundFriendError("Invite link not found");
  }

  await Promise.all([ensureFriendsSchema(client), ensureAuthSchema(client)]);

  const result = await client.execute({
    sql: `SELECT ${SELECT_INVITE_LINK_COLUMNS}
          FROM friend_invite_links
          WHERE token = ?
          LIMIT 1`,
    args: [parsedToken.data],
  });

  const row = result.rows[0];
  if (!row) {
    throw new NotFoundFriendError("Invite link not found");
  }

  const creatorOwnerId = String(row.creator_owner_id);
  const deletedCheck = await client.execute({
    sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
    args: [hashOwnerId(creatorOwnerId)],
  });
  if (deletedCheck.rows.length > 0) {
    throw new NotFoundFriendError("Invite link not found");
  }

  if (optionalNonEmptyString(row.used_at) !== undefined) {
    return { ok: true, status: "used" };
  }

  const effectiveNowIso = nowIso ?? new Date().toISOString();
  const expiresAt = String(row.expires_at);
  if (Date.parse(expiresAt) <= Date.parse(effectiveNowIso)) {
    return { ok: true, status: "expired" };
  }

  const inviterName = optionalNonEmptyString(row.creator_name);
  const inviterEmailMasked = maskOptionalEmail(row.creator_email);

  return {
    ok: true,
    status: "active",
    ...(inviterName !== undefined ? { inviterName } : {}),
    inviterEmailMasked,
    creatorSharesLog: Number(row.creator_shares_log) === 1,
    expiresAt,
  };
}

export async function acceptFriendInviteLink(
  client: Client,
  accepter: AuthUser,
  token: string,
  shareMyLog = true,
  nowIso?: string,
): Promise<AcceptFriendInviteLinkResponse> {
  const parsedToken = FriendInviteTokenSchema.safeParse(token);
  if (!parsedToken.success) {
    throw new NotFoundFriendError("Invite link not found");
  }

  await Promise.all([ensureFriendsSchema(client), ensureAuthSchema(client)]);

  const effectiveNowIso = nowIso ?? new Date().toISOString();
  const tx = await client.transaction("write");
  try {
    const linkRes = await tx.execute({
      sql: `SELECT ${SELECT_INVITE_LINK_COLUMNS}
            FROM friend_invite_links
            WHERE token = ?
            LIMIT 1`,
      args: [parsedToken.data],
    });

    const linkRow = linkRes.rows[0];
    if (!linkRow) {
      throw new NotFoundFriendError("Invite link not found");
    }

    const creatorOwnerId = String(linkRow.creator_owner_id);
    const deletedCheck = await tx.execute({
      sql: `SELECT 1 FROM deleted_owners WHERE owner_id_hash = ? LIMIT 1`,
      args: [hashOwnerId(creatorOwnerId)],
    });
    if (deletedCheck.rows.length > 0) {
      throw new NotFoundFriendError("Invite link not found");
    }

    if (creatorOwnerId === accepter.ownerId) {
      throw new SelfFriendError("You cannot accept your own friend invite link");
    }

    const pairKey = makeFriendshipPairKey(creatorOwnerId, accepter.ownerId);

    if (optionalNonEmptyString(linkRow.used_at) !== undefined) {
      if (optionalNonEmptyString(linkRow.used_by_owner_id) === accepter.ownerId) {
        const existingActiveRes = await tx.execute({
          sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
                FROM friendships
                WHERE pair_key = ?
                LIMIT 1`,
          args: [pairKey],
        });
        const existingActiveRow = existingActiveRes.rows[0];
        if (existingActiveRow && String(existingActiveRow.status) === "active") {
          await tx.commit();
          return {
            ok: true,
            status: "already-friends",
            friend: rowToFriendMember(existingActiveRow, accepter.ownerId),
          };
        }
      }
      throw new InviteLinkUnavailableError("This invite link has already been used");
    }

    const expiresAt = String(linkRow.expires_at);
    if (Date.parse(expiresAt) <= Date.parse(effectiveNowIso)) {
      throw new InviteLinkUnavailableError("This invite link has expired");
    }

    // Atomically claim the single-use invite link inside the transaction so a failed
    // friendship write rolls back the claim and concurrent acceptors cannot both succeed.
    const claimRes = await tx.execute({
      sql: `UPDATE friend_invite_links
            SET used_at = ?, used_by_owner_id = ?
            WHERE token = ? AND used_at IS NULL AND expires_at > ?`,
      args: [effectiveNowIso, accepter.ownerId, parsedToken.data, effectiveNowIso],
    });

    if (claimRes.rowsAffected === 0) {
      throw new InviteLinkUnavailableError("This invite link is no longer available");
    }

    const creatorEmail = optionalNonEmptyString(linkRow.creator_email)?.toLowerCase() ?? "";
    const creatorName = optionalNonEmptyString(linkRow.creator_name);
    const creatorSharesFlag = Number(linkRow.creator_shares_log) === 1 ? 1 : 0;
    const accepterEmail = optionalNonEmptyString(accepter.email)?.toLowerCase() ?? "";
    const accepterName = optionalNonEmptyString(accepter.name);
    const accepterSharesFlag = shareMyLog ? 1 : 0;

    const existingRes = await tx.execute({
      sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
            FROM friendships
            WHERE pair_key = ?
            LIMIT 1`,
      args: [pairKey],
    });

    const existingRow = existingRes.rows[0];
    if (existingRow) {
      const existingStatus = String(existingRow.status);
      if (existingStatus === "active") {
        await tx.commit();
        return {
          ok: true,
          status: "already-friends",
          friend: rowToFriendMember(existingRow, accepter.ownerId),
        };
      }

      const upgradeRes = await tx.execute({
        sql: `UPDATE friendships
              SET requester_owner_id = ?,
                  recipient_owner_id = ?,
                  requester_email = ?,
                  requester_name = ?,
                  recipient_email = ?,
                  recipient_name = ?,
                  status = 'active',
                  requester_shares_log = ?,
                  recipient_shares_log = ?,
                  accepted_at = ?,
                  declined_at = NULL,
                  updated_at = ?
              WHERE pair_key = ? AND status IN ('pending', 'declined')`,
        args: [
          creatorOwnerId,
          accepter.ownerId,
          creatorEmail,
          creatorName ?? null,
          accepterEmail,
          accepterName ?? null,
          creatorSharesFlag,
          accepterSharesFlag,
          effectiveNowIso,
          effectiveNowIso,
          pairKey,
        ],
      });

      if (upgradeRes.rowsAffected > 0) {
        const updatedRes = await tx.execute({
          sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
                FROM friendships
                WHERE pair_key = ?
                LIMIT 1`,
          args: [pairKey],
        });
        const updatedRow = updatedRes.rows[0];
        if (!updatedRow) {
          throw new Error("Updated friendship row missing");
        }
        await tx.commit();
        return {
          ok: true,
          status: "accepted",
          friend: rowToFriendMember(updatedRow, accepter.ownerId),
        };
      }

      const refetched = await tx.execute({
        sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
              FROM friendships
              WHERE pair_key = ?
              LIMIT 1`,
        args: [pairKey],
      });
      const refetchedRow = refetched.rows[0];
      if (refetchedRow && String(refetchedRow.status) === "active") {
        await tx.commit();
        return {
          ok: true,
          status: "already-friends",
          friend: rowToFriendMember(refetchedRow, accepter.ownerId),
        };
      }
    }

    const friendshipId = generateFriendshipId();
    try {
      await tx.execute({
        sql: `INSERT INTO friendships (
                friendship_id, pair_key, requester_owner_id, recipient_owner_id,
                requester_email, requester_name, recipient_email, recipient_name,
                status, requester_shares_log, recipient_shares_log,
                created_at, accepted_at, declined_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, ?)`,
        args: [
          friendshipId,
          pairKey,
          creatorOwnerId,
          accepter.ownerId,
          creatorEmail,
          creatorName ?? null,
          accepterEmail,
          accepterName ?? null,
          creatorSharesFlag,
          accepterSharesFlag,
          effectiveNowIso,
          effectiveNowIso,
          effectiveNowIso,
        ],
      });
    } catch (error) {
      if (/unique/i.test(String(error))) {
        const refetched = await tx.execute({
          sql: `SELECT ${SELECT_FRIENDSHIP_COLUMNS}
                FROM friendships
                WHERE pair_key = ?
                LIMIT 1`,
          args: [pairKey],
        });
        const refetchedRow = refetched.rows[0];
        if (refetchedRow && String(refetchedRow.status) === "active") {
          await tx.commit();
          return {
            ok: true,
            status: "already-friends",
            friend: rowToFriendMember(refetchedRow, accepter.ownerId),
          };
        }
      }
      throw error;
    }

    await tx.commit();

    const friend: FriendMember = {
      friendshipId,
      friendOwnerId: creatorOwnerId,
      friendEmailMasked: maskOptionalEmail(creatorEmail),
      ...(creatorName !== undefined ? { friendName: creatorName } : {}),
      canViewMyLog: shareMyLog,
      canViewTheirLog: creatorSharesFlag === 1,
      createdAt: effectiveNowIso,
      acceptedAt: effectiveNowIso,
    };

    return {
      ok: true,
      status: "accepted",
      friend,
    };
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

export async function getFriendshipRecipientOwnerId(client: Client, friendshipId: string): Promise<string | null> {
  await ensureFriendsSchema(client);
  const res = await client.execute({
    sql: `SELECT recipient_owner_id FROM friendships WHERE friendship_id = ? LIMIT 1`,
    args: [friendshipId],
  });
  const ownerId = optionalNonEmptyString(res.rows[0]?.recipient_owner_id);
  return ownerId ?? null;
}
