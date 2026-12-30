import type { DateKey, FriendMember } from "@diana/contracts";
import type { IconName } from "@/ui";
import { formatFriendLogLabel } from "./friendCopyHelpers";

type BuildDayActionItemsInput = {
  hasEntriesToday: boolean;
  selectedDate: DateKey;
  showBowelTracking: boolean;
  viewableFriends: readonly FriendMember[];
};

type DayActionBase = {
  icon: IconName;
  title: string;
  subtitle: string;
};

export type DayActionItem =
  | (DayActionBase & { id: "macro-gap" | "select" | "copy-day" | "bowel" })
  | (DayActionBase & { id: "switch-log"; mode: "direct"; friendOwnerId: string })
  | (DayActionBase & { id: "switch-log"; mode: "picker" });

export function canSwitchFromFriendLog(
  viewableFriends: readonly FriendMember[],
  selectedFriendOwnerId: string,
): boolean {
  return viewableFriends.some((friend) => friend.friendOwnerId !== selectedFriendOwnerId);
}

export function buildDayActionItems(input: BuildDayActionItemsInput): DayActionItem[] {
  const { hasEntriesToday, selectedDate, showBowelTracking, viewableFriends } = input;
  const items: DayActionItem[] = [
    {
      id: "macro-gap",
      icon: "sparkle",
      title: "What should I eat?",
      subtitle: "Find foods that fit your remaining macros",
    },
  ];

  if (hasEntriesToday) {
    items.push(
      {
        id: "select",
        icon: "checkCircle",
        title: "Select entries",
        subtitle: "Bulk copy, move, or delete items",
      },
      {
        id: "copy-day",
        icon: "copy",
        title: "Copy entire day",
        subtitle: `Copy all items from ${selectedDate}`,
      },
    );
  }

  if (showBowelTracking) {
    items.push({
      id: "bowel",
      icon: "plus",
      title: "Log bowel movement",
      subtitle: "Add a Bristol scale entry",
    });
  }

  if (viewableFriends.length === 1) {
    const onlyFriend = viewableFriends[0];
    if (onlyFriend) {
      items.push({
        id: "switch-log",
        icon: "users",
        title: `View ${formatFriendLogLabel(onlyFriend)}`,
        subtitle: "Switch to read-only friend log",
        mode: "direct",
        friendOwnerId: onlyFriend.friendOwnerId,
      });
    }
  } else if (viewableFriends.length > 1) {
    items.push({
      id: "switch-log",
      icon: "users",
      title: "Switch food log",
      subtitle: `Choose from ${viewableFriends.length} friends`,
      mode: "picker",
    });
  }

  return items;
}
