import { formatKcal, type FriendMember } from "@diana/contracts";
import { formatFriendDisplayName } from "../timeline/friendCopyHelpers";
import type { FrequentMealBundle } from "../../store/foodLogEngine";

export function shouldOpenShareMealSheet({
  isSignedIn,
  friendsCount,
}: {
  isSignedIn: boolean;
  friendsCount: number;
}): boolean {
  return isSignedIn && friendsCount > 0;
}

export function formatShareMealSummary(bundle: Pick<FrequentMealBundle, "title" | "items" | "totals">): string {
  const title = bundle.title.trim() || "Meal";
  const count = bundle.items.length;
  const itemLabel = count === 1 ? "1 item" : `${count} items`;
  return `${title} · ${itemLabel} · ${formatKcal(bundle.totals.kcal)} kcal`;
}

export function sortFriendsForMealShare(friends: readonly FriendMember[]): FriendMember[] {
  if (friends.length === 0) return [];
  return [...friends].sort((a, b) => {
    const nameCompare = formatFriendDisplayName(a).localeCompare(formatFriendDisplayName(b), undefined, {
      sensitivity: "base",
    });
    if (nameCompare !== 0) return nameCompare;
    return a.friendOwnerId.localeCompare(b.friendOwnerId);
  });
}
