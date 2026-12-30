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

export type ShoppingShareStatusSummary = {
  label: string;
  tone: "primary" | "warning";
  activeCount: number;
  pendingCount: number;
};

function formatMemberDisplayName(member: SharedShoppingMember): string {
  const trimmed = member.memberName?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : member.memberEmailMasked;
}

/**
 * Summarizes the owner's current shopping-list share state (active and/or pending members)
 * for display on the Shopping header card. Returns `null` when the list is not shared.
 */
export function formatShoppingShareStatusSummary(
  members: readonly SharedShoppingMember[],
): ShoppingShareStatusSummary | null {
  const active = members.filter((m) => m.status === "active");
  const pending = members.filter((m) => m.status === "pending");

  if (active.length === 0 && pending.length === 0) return null;

  if (active.length === 1) {
    const name = formatMemberDisplayName(active[0]!);
    const label = pending.length > 0 ? `Shared with ${name} (+${pending.length} pending)` : `Shared with ${name}`;
    return {
      label,
      tone: "primary",
      activeCount: active.length,
      pendingCount: pending.length,
    };
  }

  if (active.length >= 2) {
    const label =
      pending.length > 0
        ? `Shared with ${active.length} (+${pending.length} pending)`
        : `Shared with ${active.length} people`;
    return {
      label,
      tone: "primary",
      activeCount: active.length,
      pendingCount: pending.length,
    };
  }

  // Only pending invites exist.
  const label =
    pending.length === 1
      ? `Shared · pending ${formatMemberDisplayName(pending[0]!)}`
      : `Shared · ${pending.length} pending`;
  return {
    label,
    tone: "warning",
    activeCount: 0,
    pendingCount: pending.length,
  };
}
