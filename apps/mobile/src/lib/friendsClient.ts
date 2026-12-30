import type { z } from "zod";
import {
  FriendFoodLogResponseSchema,
  InviteFriendResponseSchema,
  ListFriendsResponseSchema,
  RemoveFriendResponseSchema,
  RespondFriendInviteResponseSchema,
  UpdateFriendSharingResponseSchema,
  type DateKey,
  type FriendFoodLogResponse,
  type InviteFriendResponse,
  type ListFriendsResponse,
  type RemoveFriendResponse,
  type RespondFriendInviteAction,
  type RespondFriendInviteResponse,
  type UpdateFriendSharingResponse,
} from "@diana/contracts";
import { requestAuthedJson, type AuthedJsonClientBaseOptions } from "./authedJsonClient";

export class FriendsApiError extends Error {
  readonly status: number;
  readonly detail: string | undefined;
  readonly retryAfterSec: number | undefined;

  constructor(status: number, message: string, detail?: string, retryAfterSec?: number) {
    super(message);
    this.name = "FriendsApiError";
    this.status = status;
    this.detail = detail;
    this.retryAfterSec = retryAfterSec;
  }
}

export type FriendsClientBaseOptions = AuthedJsonClientBaseOptions;

export type InviteFriendOptions = FriendsClientBaseOptions & {
  email: string;
  shareMyLog?: boolean;
};

export type RespondToFriendInviteOptions = FriendsClientBaseOptions & {
  friendshipId: string;
  action: RespondFriendInviteAction;
  shareMyLog?: boolean;
};

export type UpdateFriendSharingOptions = FriendsClientBaseOptions & {
  friendshipId: string;
  canViewMyLog: boolean;
};

export type RemoveFriendOptions = FriendsClientBaseOptions & {
  friendshipId: string;
};

export type GetFriendFoodLogOptions = FriendsClientBaseOptions & {
  friendOwnerId: string;
  date: DateKey;
};

function parseRetryAfterSec(res: Response, bodyText: string): number | undefined {
  const headerVal = res.headers?.get?.("retry-after")?.trim();
  if (headerVal) {
    const numeric = Number(headerVal);
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.ceil(numeric);
    }
    const parsedDate = Date.parse(headerVal);
    if (Number.isFinite(parsedDate)) {
      const deltaSec = Math.ceil((parsedDate - Date.now()) / 1000);
      if (deltaSec > 0) return deltaSec;
    }
  }
  if (bodyText.trim()) {
    try {
      const parsed: unknown = JSON.parse(bodyText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if (
          typeof record.retryAfterSec === "number" &&
          Number.isFinite(record.retryAfterSec) &&
          record.retryAfterSec > 0
        ) {
          return Math.ceil(record.retryAfterSec);
        }
      }
    } catch {
      // Ignore non-JSON body.
    }
  }
  return undefined;
}

const FRIENDS_ERROR_FACTORY = {
  unauthenticated: () => new FriendsApiError(401, "Sign in is required to use Friends."),
  httpError: ({
    status,
    detail,
    res,
    bodyText,
  }: {
    status: number;
    detail: string | undefined;
    res: Response;
    bodyText: string;
  }) => {
    const retryAfterSec = status === 429 ? parseRetryAfterSec(res, bodyText) : undefined;
    const message = detail
      ? `Friends request failed (${status}): ${detail}`
      : `Friends request failed (HTTP ${status})`;
    return new FriendsApiError(status, message, detail, retryAfterSec);
  },
  invalidJson: (status: number) => new FriendsApiError(status, "Invalid JSON response from Friends API."),
  invalidSchema: (status: number) => new FriendsApiError(status, "Unexpected response format from Friends API."),
};

async function requestJson<T>(
  options: FriendsClientBaseOptions,
  path: string,
  init: { method: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown },
  schema: z.ZodType<T>,
): Promise<T> {
  return requestAuthedJson(options, path, init, schema, FRIENDS_ERROR_FACTORY);
}

export async function listFriends(options: FriendsClientBaseOptions): Promise<ListFriendsResponse> {
  return requestJson(options, "/api/friends", { method: "GET" }, ListFriendsResponseSchema);
}

export async function inviteFriend(options: InviteFriendOptions): Promise<InviteFriendResponse> {
  return requestJson(
    options,
    "/api/friends/invite",
    {
      method: "POST",
      body: {
        email: options.email.trim(),
        shareMyLog: options.shareMyLog ?? true,
      },
    },
    InviteFriendResponseSchema,
  );
}

export async function respondToFriendInvite(
  options: RespondToFriendInviteOptions,
): Promise<RespondFriendInviteResponse> {
  return requestJson(
    options,
    `/api/friends/${encodeURIComponent(options.friendshipId)}/respond`,
    {
      method: "POST",
      body: {
        action: options.action,
        shareMyLog: options.shareMyLog ?? true,
      },
    },
    RespondFriendInviteResponseSchema,
  );
}

export async function updateFriendSharing(options: UpdateFriendSharingOptions): Promise<UpdateFriendSharingResponse> {
  return requestJson(
    options,
    `/api/friends/${encodeURIComponent(options.friendshipId)}/sharing`,
    {
      method: "PATCH",
      body: {
        canViewMyLog: options.canViewMyLog,
      },
    },
    UpdateFriendSharingResponseSchema,
  );
}

export async function removeFriend(options: RemoveFriendOptions): Promise<RemoveFriendResponse> {
  return requestJson(
    options,
    `/api/friends/${encodeURIComponent(options.friendshipId)}`,
    { method: "DELETE" },
    RemoveFriendResponseSchema,
  );
}

export async function getFriendFoodLog(options: GetFriendFoodLogOptions): Promise<FriendFoodLogResponse> {
  return requestJson(
    options,
    `/api/friends/${encodeURIComponent(options.friendOwnerId)}/food-log?date=${encodeURIComponent(options.date)}`,
    { method: "GET" },
    FriendFoodLogResponseSchema,
  );
}
