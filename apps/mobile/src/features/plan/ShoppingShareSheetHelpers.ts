import type { FriendMember, SharedShoppingMember } from "@diana/contracts";
import { formatFriendDisplayName } from "../timeline/friendCopyHelpers";

/**
 * Returns active Diana friends who are not already present in `members`
 * (matching by `member.memberOwnerId === friend.friendOwnerId`), sorted
 * deterministically by display name (falling back to masked email).
 */
export function filterSuggestedFriendsForShoppingShare(
  friends: readonly FriendMember[],
  members: readonly SharedShoppingMember[],
): FriendMember[] {
  if (friends.length === 0) return [];

  const existingMemberOwnerIds = new Set<string>();
  for (const member of members) {
    if (member.memberOwnerId) {
      existingMemberOwnerIds.add(member.memberOwnerId);
    }
  }

  return friends
    .filter((friend) => !existingMemberOwnerIds.has(friend.friendOwnerId))
    .sort((a, b) => {
      const nameCompare = formatFriendDisplayName(a).localeCompare(formatFriendDisplayName(b), undefined, {
        sensitivity: "base",
      });
      if (nameCompare !== 0) return nameCompare;
      return a.friendOwnerId.localeCompare(b.friendOwnerId);
    });
}
