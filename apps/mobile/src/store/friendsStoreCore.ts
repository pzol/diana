import type {
  AcceptFriendInviteLinkResponse,
  CreateFriendInviteLinkResponse,
  DateKey,
  FriendFoodLogEntry,
  FriendInvite,
  FriendMember,
  InviteFriendResponse,
  RemoveFriendResponse,
  RespondFriendInviteAction,
  RespondFriendInviteResponse,
  UpdateFriendSharingResponse,
} from "@diana/contracts";
import {
  FriendsApiError,
  acceptFriendInviteLink,
  createFriendInviteLink,
  getFriendFoodLog,
  inviteFriend,
  listFriends,
  removeFriend,
  respondToFriendInvite,
  updateFriendSharing,
} from "../lib/friendsClient";

const DEFAULT_LOG_CACHE_TTL_MS = 30_000;

export type FriendLogCacheStatus = "loading" | "ready" | "forbidden" | "offline" | "error";

export type FriendLogCacheEntry = {
  status: FriendLogCacheStatus;
  entries: FriendFoodLogEntry[];
  friendName?: string;
  friendEmailMasked?: string;
  fetchedAt?: string;
  error?: string;
};

export type FriendsStoreState = {
  friends: FriendMember[];
  incomingInvites: FriendInvite[];
  outgoingInvites: FriendInvite[];
  loading: boolean;
  error: string | null;
  lastFetchedAt: string | null;
  friendLogsByKey: Record<string, FriendLogCacheEntry>;
};

export type FriendsSessionContext = {
  apiUrl: string;
  bearerToken: string;
  fetchImpl?: typeof fetch;
};

export type FriendsStoreClient = {
  listFriends: typeof listFriends;
  inviteFriend: typeof inviteFriend;
  respondToFriendInvite: typeof respondToFriendInvite;
  updateFriendSharing: typeof updateFriendSharing;
  removeFriend: typeof removeFriend;
  getFriendFoodLog: typeof getFriendFoodLog;
  createFriendInviteLink: typeof createFriendInviteLink;
  acceptFriendInviteLink: typeof acceptFriendInviteLink;
};

export type FriendsStoreDeps = {
  getSession: () => FriendsSessionContext | null;
  client?: Partial<FriendsStoreClient>;
  nowMs?: () => number;
  nowIso?: () => string;
  logCacheTtlMs?: number;
};

export function friendLogCacheKey(friendOwnerId: string, date: DateKey): string {
  return `${friendOwnerId}:${date}`;
}

export function getViewableFriends(state: FriendsStoreState): FriendMember[] {
  return state.friends.filter((friend) => friend.canViewTheirLog);
}

function createInitialState(): FriendsStoreState {
  return {
    friends: [],
    incomingInvites: [],
    outgoingInvites: [],
    loading: false,
    error: null,
    lastFetchedAt: null,
    friendLogsByKey: {},
  };
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof FriendsApiError) {
    return err.detail ?? err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return fallback;
}

function upsertByFriendshipId<T extends { friendshipId: string }>(items: readonly T[], nextItem: T): T[] {
  const index = items.findIndex((item) => item.friendshipId === nextItem.friendshipId);
  if (index === -1) {
    return [...items, nextItem];
  }
  return items.map((item, i) => (i === index ? nextItem : item));
}

export function createFriendsStore(deps: FriendsStoreDeps) {
  let state: FriendsStoreState = createInitialState();
  let sessionGeneration = 0;
  let mutationEpoch = 0;

  const logFetchedAtMsByKey = new Map<string, number>();
  const logReqSeqByKey = new Map<string, number>();
  const inFlightLogByKey = new Map<string, Promise<FriendLogCacheEntry>>();
  const listeners = new Set<() => void>();

  const client: FriendsStoreClient = {
    listFriends: deps.client?.listFriends ?? listFriends,
    inviteFriend: deps.client?.inviteFriend ?? inviteFriend,
    respondToFriendInvite: deps.client?.respondToFriendInvite ?? respondToFriendInvite,
    updateFriendSharing: deps.client?.updateFriendSharing ?? updateFriendSharing,
    removeFriend: deps.client?.removeFriend ?? removeFriend,
    getFriendFoodLog: deps.client?.getFriendFoodLog ?? getFriendFoodLog,
    createFriendInviteLink: deps.client?.createFriendInviteLink ?? createFriendInviteLink,
    acceptFriendInviteLink: deps.client?.acceptFriendInviteLink ?? acceptFriendInviteLink,
  };

  const getNowMs = deps.nowMs ?? (() => Date.now());
  const getNowIso = deps.nowIso ?? (() => new Date(getNowMs()).toISOString());
  const logCacheTtlMs = deps.logCacheTtlMs ?? DEFAULT_LOG_CACHE_TTL_MS;

  function emit(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(next: FriendsStoreState): void {
    state = next;
    emit();
  }

  function requireSession(actionLabel: string): FriendsSessionContext {
    const session = deps.getSession();
    if (!session || !session.bearerToken.trim()) {
      throw new FriendsApiError(401, `Sign in is required to ${actionLabel}.`);
    }
    return session;
  }

  return {
    getSnapshot: (): FriendsStoreState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    refreshFriends: async (): Promise<void> => {
      const session = deps.getSession();
      if (!session || !session.bearerToken.trim()) {
        if (state.loading || state.error !== null) {
          setState({ ...state, loading: false, error: null });
        }
        return;
      }

      const gen = sessionGeneration;
      const startEpoch = mutationEpoch;
      setState({ ...state, loading: true, error: null });

      try {
        const res = await client.listFriends({
          apiUrl: session.apiUrl,
          bearerToken: session.bearerToken,
          fetchImpl: session.fetchImpl,
        });
        if (gen !== sessionGeneration) return;
        if (mutationEpoch !== startEpoch) {
          if (state.loading) {
            setState({ ...state, loading: false });
          }
          return;
        }

        setState({
          ...state,
          friends: res.friends,
          incomingInvites: res.incomingInvites,
          outgoingInvites: res.outgoingInvites,
          loading: false,
          error: null,
          lastFetchedAt: getNowIso(),
        });
      } catch (err) {
        if (gen !== sessionGeneration) return;
        if (mutationEpoch !== startEpoch) {
          if (state.loading) {
            setState({ ...state, loading: false });
          }
          return;
        }
        setState({
          ...state,
          loading: false,
          error: formatErrorMessage(err, "Failed to load friends."),
        });
      }
    },

    inviteFriend: async (email: string, shareMyLog = true): Promise<InviteFriendResponse> => {
      const session = requireSession("invite friends");
      const gen = sessionGeneration;

      const res = await client.inviteFriend({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        email,
        shareMyLog,
      });

      if (gen !== sessionGeneration) return res;

      mutationEpoch += 1;
      let nextFriends = state.friends;
      let nextIncoming = state.incomingInvites;
      let nextOutgoing = state.outgoingInvites;

      if (res.invite) {
        nextOutgoing = upsertByFriendshipId(nextOutgoing, res.invite);
      }
      if (res.friend) {
        nextFriends = upsertByFriendshipId(nextFriends, res.friend);
        nextIncoming = nextIncoming.filter((inv) => inv.friendshipId !== res.friend!.friendshipId);
        nextOutgoing = nextOutgoing.filter((inv) => inv.friendshipId !== res.friend!.friendshipId);
      }

      setState({
        ...state,
        friends: nextFriends,
        incomingInvites: nextIncoming,
        outgoingInvites: nextOutgoing,
        error: null,
      });

      return res;
    },

    createInviteLink: async (shareMyLog = true): Promise<CreateFriendInviteLinkResponse> => {
      const session = requireSession("create a friend invite link");
      return client.createFriendInviteLink({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        shareMyLog,
      });
    },

    acceptInviteLink: async (token: string, shareMyLog = true): Promise<AcceptFriendInviteLinkResponse> => {
      const session = requireSession("accept a friend invite link");
      const gen = sessionGeneration;

      const res = await client.acceptFriendInviteLink({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        token,
        shareMyLog,
      });

      if (gen !== sessionGeneration) return res;

      mutationEpoch += 1;
      const nextFriends = upsertByFriendshipId(state.friends, res.friend);
      const nextIncoming = state.incomingInvites.filter((inv) => inv.friendshipId !== res.friend.friendshipId);
      const nextOutgoing = state.outgoingInvites.filter((inv) => inv.friendshipId !== res.friend.friendshipId);

      setState({
        ...state,
        friends: nextFriends,
        incomingInvites: nextIncoming,
        outgoingInvites: nextOutgoing,
        error: null,
      });

      return res;
    },

    respondToInvite: async (
      friendshipId: string,
      action: RespondFriendInviteAction,
      shareMyLog = true,
    ): Promise<RespondFriendInviteResponse> => {
      const session = requireSession("respond to friend invites");
      const gen = sessionGeneration;

      const res = await client.respondToFriendInvite({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        friendshipId,
        action,
        shareMyLog,
      });

      if (gen !== sessionGeneration) return res;

      mutationEpoch += 1;
      const nextIncoming = state.incomingInvites.filter((inv) => inv.friendshipId !== friendshipId);
      const nextFriends =
        res.status === "accepted" && res.friend ? upsertByFriendshipId(state.friends, res.friend) : state.friends;

      setState({
        ...state,
        friends: nextFriends,
        incomingInvites: nextIncoming,
        error: null,
      });

      return res;
    },

    toggleShareMyLog: async (friendshipId: string, canViewMyLog: boolean): Promise<UpdateFriendSharingResponse> => {
      const session = requireSession("update food log sharing");
      const gen = sessionGeneration;

      const existing = state.friends.find((friend) => friend.friendshipId === friendshipId);
      const previousCanViewMyLog = existing?.canViewMyLog;

      if (existing) {
        mutationEpoch += 1;
        setState({
          ...state,
          friends: state.friends.map((friend) =>
            friend.friendshipId === friendshipId ? { ...friend, canViewMyLog } : friend,
          ),
          error: null,
        });
      }

      try {
        const res = await client.updateFriendSharing({
          apiUrl: session.apiUrl,
          bearerToken: session.bearerToken,
          fetchImpl: session.fetchImpl,
          friendshipId,
          canViewMyLog,
        });

        if (gen !== sessionGeneration) return res;

        mutationEpoch += 1;
        setState({
          ...state,
          friends: upsertByFriendshipId(state.friends, res.friend),
          error: null,
        });

        return res;
      } catch (err) {
        if (gen === sessionGeneration) {
          mutationEpoch += 1;
          setState({
            ...state,
            friends:
              previousCanViewMyLog !== undefined
                ? state.friends.map((friend) =>
                    friend.friendshipId === friendshipId ? { ...friend, canViewMyLog: previousCanViewMyLog } : friend,
                  )
                : state.friends,
            error: formatErrorMessage(err, "Failed to update sharing preference."),
          });
        }
        throw err;
      }
    },

    removeFriend: async (friendshipId: string): Promise<RemoveFriendResponse> => {
      const session = requireSession("remove friends");
      const gen = sessionGeneration;

      const res = await client.removeFriend({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        friendshipId,
      });

      if (gen !== sessionGeneration) return res;

      mutationEpoch += 1;
      const removedFriend = state.friends.find((friend) => friend.friendshipId === friendshipId);
      const nextLogs = { ...state.friendLogsByKey };
      if (removedFriend) {
        const prefix = `${removedFriend.friendOwnerId}:`;
        for (const key of Object.keys(nextLogs)) {
          if (key.startsWith(prefix)) {
            delete nextLogs[key];
            logFetchedAtMsByKey.delete(key);
            logReqSeqByKey.delete(key);
            inFlightLogByKey.delete(key);
          }
        }
      }

      setState({
        ...state,
        friends: state.friends.filter((friend) => friend.friendshipId !== friendshipId),
        incomingInvites: state.incomingInvites.filter((inv) => inv.friendshipId !== friendshipId),
        outgoingInvites: state.outgoingInvites.filter((inv) => inv.friendshipId !== friendshipId),
        friendLogsByKey: nextLogs,
        error: null,
      });

      return res;
    },

    fetchFriendFoodLog: async (
      friendOwnerId: string,
      date: DateKey,
      options?: { force?: boolean },
    ): Promise<FriendLogCacheEntry> => {
      const key = friendLogCacheKey(friendOwnerId, date);
      const existing = Object.hasOwn(state.friendLogsByKey, key) ? state.friendLogsByKey[key] : undefined;
      const cachedAtMs = logFetchedAtMsByKey.get(key);

      if (
        !options?.force &&
        existing &&
        existing.status === "ready" &&
        cachedAtMs !== undefined &&
        getNowMs() - cachedAtMs < logCacheTtlMs
      ) {
        return existing;
      }

      if (!options?.force) {
        const inFlight = inFlightLogByKey.get(key);
        if (inFlight) {
          return inFlight;
        }
      }

      const session = deps.getSession();
      if (!session || !session.bearerToken.trim()) {
        const unauthEntry: FriendLogCacheEntry = {
          status: "error",
          entries: [],
          error: "Sign in is required to view a friend's food log.",
        };
        setState({
          ...state,
          friendLogsByKey: {
            ...state.friendLogsByKey,
            [key]: unauthEntry,
          },
        });
        return unauthEntry;
      }

      const gen = sessionGeneration;
      const reqSeq = (logReqSeqByKey.get(key) ?? 0) + 1;
      logReqSeqByKey.set(key, reqSeq);

      const loadingEntry: FriendLogCacheEntry = {
        status: "loading",
        entries: existing?.entries ?? [],
        ...(existing?.friendName !== undefined ? { friendName: existing.friendName } : {}),
        ...(existing?.friendEmailMasked !== undefined ? { friendEmailMasked: existing.friendEmailMasked } : {}),
        ...(existing?.fetchedAt !== undefined ? { fetchedAt: existing.fetchedAt } : {}),
      };
      setState({
        ...state,
        friendLogsByKey: {
          ...state.friendLogsByKey,
          [key]: loadingEntry,
        },
      });

      const requestPromise = (async (): Promise<FriendLogCacheEntry> => {
        try {
          const res = await client.getFriendFoodLog({
            apiUrl: session.apiUrl,
            bearerToken: session.bearerToken,
            fetchImpl: session.fetchImpl,
            friendOwnerId,
            date,
          });

          if (gen !== sessionGeneration || logReqSeqByKey.get(key) !== reqSeq) {
            return Object.hasOwn(state.friendLogsByKey, key) ? state.friendLogsByKey[key]! : loadingEntry;
          }

          const readyEntry: FriendLogCacheEntry = {
            status: "ready",
            entries: res.entries,
            ...(res.friendName !== undefined ? { friendName: res.friendName } : {}),
            friendEmailMasked: res.friendEmailMasked,
            fetchedAt: res.fetchedAt,
          };
          logFetchedAtMsByKey.set(key, getNowMs());
          setState({
            ...state,
            friendLogsByKey: {
              ...state.friendLogsByKey,
              [key]: readyEntry,
            },
          });
          return readyEntry;
        } catch (err) {
          if (gen !== sessionGeneration || logReqSeqByKey.get(key) !== reqSeq) {
            return Object.hasOwn(state.friendLogsByKey, key) ? state.friendLogsByKey[key]! : loadingEntry;
          }

          logFetchedAtMsByKey.delete(key);

          let failedEntry: FriendLogCacheEntry;
          if (err instanceof FriendsApiError) {
            if (err.status === 403) {
              failedEntry = {
                status: "forbidden",
                entries: [],
                error: err.detail ?? "Access removed",
              };
            } else {
              failedEntry = {
                status: "error",
                entries: existing?.entries ?? [],
                ...(existing?.friendName !== undefined ? { friendName: existing.friendName } : {}),
                ...(existing?.friendEmailMasked !== undefined ? { friendEmailMasked: existing.friendEmailMasked } : {}),
                ...(existing?.fetchedAt !== undefined ? { fetchedAt: existing.fetchedAt } : {}),
                error: err.detail ?? err.message,
              };
            }
          } else {
            failedEntry = {
              status: "offline",
              entries: existing?.entries ?? [],
              ...(existing?.friendName !== undefined ? { friendName: existing.friendName } : {}),
              ...(existing?.friendEmailMasked !== undefined ? { friendEmailMasked: existing.friendEmailMasked } : {}),
              ...(existing?.fetchedAt !== undefined ? { fetchedAt: existing.fetchedAt } : {}),
              error: err instanceof Error && err.message.trim() ? err.message.trim() : "Offline",
            };
          }

          setState({
            ...state,
            friendLogsByKey: {
              ...state.friendLogsByKey,
              [key]: failedEntry,
            },
          });
          return failedEntry;
        } finally {
          if (gen === sessionGeneration && logReqSeqByKey.get(key) === reqSeq) {
            inFlightLogByKey.delete(key);
          }
        }
      })();

      inFlightLogByKey.set(key, requestPromise);
      return requestPromise;
    },

    reset: (): void => {
      sessionGeneration += 1;
      mutationEpoch += 1;
      logFetchedAtMsByKey.clear();
      logReqSeqByKey.clear();
      inFlightLogByKey.clear();
      setState(createInitialState());
    },
  };
}
