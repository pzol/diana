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

const DEFAULT_TIMEOUT_MS = 15_000;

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

export type SharedShoppingClientBaseOptions = {
  apiUrl: string;
  bearerToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type ListSharedShoppingListsOptions = SharedShoppingClientBaseOptions & {
  cursor?: string | null;
  weekKey?: DateKey;
};

export type InviteShoppingMemberOptions = SharedShoppingClientBaseOptions & {
  email: string;
};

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

function parseErrorDetail(bodyText: string): string | undefined {
  const trimmed = bodyText.trim();
  if (!trimmed) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
      if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
    }
  } catch {
    // Plain text error body.
  }
  return trimmed.slice(0, 200);
}

async function requestJson<T>(
  options: SharedShoppingClientBaseOptions,
  path: string,
  init: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown },
  schema: z.ZodType<T>,
): Promise<T> {
  const token = options.bearerToken.trim();
  if (!token) {
    throw new SharedShoppingApiError(401, "Sign in is required to use shared shopping lists.");
  }

  const baseUrl = options.apiUrl.replace(/\/+$/, "");
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  let bodyText = "";
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    res = await fetchFn(`${baseUrl}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
    });
    bodyText = await res.text();
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const detail = parseErrorDetail(bodyText);
    const message = detail
      ? `Shared shopping request failed (${res.status}): ${detail}`
      : `Shared shopping request failed (HTTP ${res.status})`;
    throw new SharedShoppingApiError(res.status, message, detail);
  }

  let json: unknown;
  try {
    json = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    throw new SharedShoppingApiError(res.status, "Invalid JSON response from shared shopping API.");
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new SharedShoppingApiError(res.status, "Unexpected response format from shared shopping API.");
  }

  return parsed.data;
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
  return requestJson(
    options,
    "/api/shopping-lists/shared/members",
    { method: "POST", body: { email: options.email.trim() } },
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
