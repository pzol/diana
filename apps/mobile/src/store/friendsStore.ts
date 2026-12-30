import { useSyncExternalStore } from "react";
import { getAuthSessionSnapshot } from "@/lib/auth/authStore";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import {
  createFriendsStore,
  friendLogCacheKey,
  getViewableFriends,
  type FriendLogCacheEntry,
  type FriendsStoreState,
} from "./friendsStoreCore";

const store = createFriendsStore({
  getSession: () => {
    const token = getAuthSessionSnapshot().sessionToken?.trim() ?? "";
    if (!token) return null;
    return {
      apiUrl: getSyncApiUrl(),
      bearerToken: token,
    };
  },
});

export function useFriendsStore(): FriendsStoreState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export async function resetFriendsState(): Promise<void> {
  store.reset();
}

export const friendsActions = {
  refreshFriends: store.refreshFriends,
  inviteFriend: store.inviteFriend,
  createInviteLink: store.createInviteLink,
  acceptInviteLink: store.acceptInviteLink,
  respondToInvite: store.respondToInvite,
  toggleShareMyLog: store.toggleShareMyLog,
  removeFriend: store.removeFriend,
  fetchFriendFoodLog: store.fetchFriendFoodLog,
};

export { friendLogCacheKey, getViewableFriends };
export type { FriendLogCacheEntry };
