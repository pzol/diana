import { z } from "zod";
import {
  InviteShoppingMemberResponseSchema,
  ListSharedShoppingListsResponseSchema,
  MutateSharedShoppingListResponseSchema,
  PublishSharedShoppingSnapshotResponseSchema,
  RespondShoppingInviteResponseSchema,
  type DateKey,
  type InviteShoppingMemberResponse,
  type ListSharedShoppingListsResponse,
  type MutateSharedShoppingListResponse,
  type PublishSharedShoppingSnapshotResponse,
  type RespondShoppingInviteResponse,
  type SharedShoppingMutation,
  type SharedShoppingSnapshotPayload,
} from "@diana/contracts";
import { requestAuthedJson, type AuthedJsonClientBaseOptions } from "./authedJsonClient";

const RevokeShoppingMemberResponseSchema = z.object({
  ok: z.boolean(),
});
export type RevokeShoppingMemberResponse = z.infer<typeof RevokeShoppingMemberResponseSchema>;

export class SharedShoppingApiError extends Error {
  readonly status: number;
  readonly detail: string | undefined;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "SharedShoppingApiError";
    this.status = status;
    this.detail = detail;
  }
}

export type SharedShoppingClientBaseOptions = AuthedJsonClientBaseOptions;

export type ListSharedShoppingListsOptions = SharedShoppingClientBaseOptions & {
  cursor?: string | null;
  weekKey?: DateKey;
};

export type InviteShoppingMemberOptions = SharedShoppingClientBaseOptions &
  ({ email: string; friendOwnerId?: never } | { friendOwnerId: string; email?: never });

export type RespondShoppingInviteOptions = SharedShoppingClientBaseOptions & {
  shareId: string;
  action: "accept" | "decline";
};

export type RevokeShoppingMemberOptions = SharedShoppingClientBaseOptions & {
  shareId: string;
};

export type PublishSharedShoppingSnapshotOptions = SharedShoppingClientBaseOptions & {
  ownerId: string;
  weekKey: DateKey;
  rangeStart: DateKey;
  rangeEnd: DateKey;
  snapshot: SharedShoppingSnapshotPayload;
};

export type MutateSharedShoppingListOptions = SharedShoppingClientBaseOptions & {
  ownerId: string;
  weekKey: DateKey;
  rangeStart: DateKey;
  rangeEnd: DateKey;
  mutation: SharedShoppingMutation;
};

const SHARED_SHOPPING_ERROR_FACTORY = {
  unauthenticated: () => new SharedShoppingApiError(401, "Sign in is required to use shared shopping lists."),
  httpError: ({ status, detail }: { status: number; detail: string | undefined }) => {
    const message = detail
      ? `Shared shopping request failed (${status}): ${detail}`
      : `Shared shopping request failed (HTTP ${status})`;
    return new SharedShoppingApiError(status, message, detail);
  },
  invalidJson: (status: number) =>
    new SharedShoppingApiError(status, "Invalid JSON response from shared shopping API."),
  invalidSchema: (status: number) =>
    new SharedShoppingApiError(status, "Unexpected response format from shared shopping API."),
};

async function requestJson<T>(
  options: SharedShoppingClientBaseOptions,
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown },
  schema: z.ZodType<T>,
): Promise<T> {
  return requestAuthedJson(options, path, init, schema, SHARED_SHOPPING_ERROR_FACTORY);
}

export async function listSharedShoppingLists(
  options: ListSharedShoppingListsOptions,
): Promise<ListSharedShoppingListsResponse> {
  const params = new URLSearchParams();
  const trimmedCursor = options.cursor?.trim();
  if (trimmedCursor) {
    params.set("cursor", trimmedCursor);
  }
  if (options.weekKey) {
    params.set("weekKey", options.weekKey);
  }
  const qs = params.toString();
  const path = qs ? `/api/shopping-lists/shared?${qs}` : "/api/shopping-lists/shared";
  return requestJson(options, path, { method: "GET" }, ListSharedShoppingListsResponseSchema);
}

export async function inviteShoppingMember(
  options: InviteShoppingMemberOptions,
): Promise<InviteShoppingMemberResponse> {
  const body =
    options.friendOwnerId !== undefined
      ? { friendOwnerId: options.friendOwnerId.trim() }
      : { email: options.email.trim() };
  return requestJson(
    options,
    "/api/shopping-lists/shared/members",
    { method: "POST", body },
    InviteShoppingMemberResponseSchema,
  );
}

export async function respondShoppingInvite(
  options: RespondShoppingInviteOptions,
): Promise<RespondShoppingInviteResponse> {
  return requestJson(
    options,
    `/api/shopping-lists/shared/members/${encodeURIComponent(options.shareId)}`,
    { method: "PATCH", body: { action: options.action } },
    RespondShoppingInviteResponseSchema,
  );
}

export async function revokeShoppingMember(
  options: RevokeShoppingMemberOptions,
): Promise<RevokeShoppingMemberResponse> {
  return requestJson(
    options,
    `/api/shopping-lists/shared/members/${encodeURIComponent(options.shareId)}`,
    { method: "DELETE" },
    RevokeShoppingMemberResponseSchema,
  );
}

export async function publishSharedShoppingSnapshot(
  options: PublishSharedShoppingSnapshotOptions,
): Promise<PublishSharedShoppingSnapshotResponse> {
  return requestJson(
    options,
    `/api/shopping-lists/shared/${encodeURIComponent(options.ownerId)}/snapshot`,
    {
      method: "PUT",
      body: {
        weekKey: options.weekKey,
        rangeStart: options.rangeStart,
        rangeEnd: options.rangeEnd,
        snapshot: options.snapshot,
      },
    },
    PublishSharedShoppingSnapshotResponseSchema,
  );
}

export async function mutateSharedShoppingList(
  options: MutateSharedShoppingListOptions,
): Promise<MutateSharedShoppingListResponse> {
  return requestJson(
    options,
    `/api/shopping-lists/shared/${encodeURIComponent(options.ownerId)}/mutate`,
    {
      method: "POST",
      body: {
        weekKey: options.weekKey,
        rangeStart: options.rangeStart,
        rangeEnd: options.rangeEnd,
        mutation: options.mutation,
      },
    },
    MutateSharedShoppingListResponseSchema,
  );
}
