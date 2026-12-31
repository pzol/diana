import { formatHour, type Hour } from "@diana/contracts";
import type { IconName } from "@/ui";

type HourActionTone = "default" | "danger";

type HourActionBase = {
  icon: IconName;
  title: string;
  subtitle: string;
  tone: HourActionTone;
};

export type HourActionItem =
  | (HourActionBase & { id: "share" | "save-meal" | "copy-move" | "delete" })
  | (HourActionBase & { id: "insights"; initialTab: "primary" | "health" });

type BuildHourActionItemsInput = {
  hour: Hour;
  itemCount: number;
  isSavedMeal: boolean;
  hasInsights: boolean;
  insightsTab?: "primary" | "health";
};

export function buildHourActionItems(input: BuildHourActionItemsInput): HourActionItem[] {
  const { hour, itemCount, isSavedMeal, hasInsights, insightsTab } = input;
  const hourLabel = formatHour(hour);
  const itemLabel = itemCount === 1 ? "item" : "items";

  const items: HourActionItem[] = [
    {
      id: "share",
      icon: "share",
      title: "Share meal",
      subtitle: `Share ${hourLabel} meal`,
      tone: "default",
    },
    {
      id: "save-meal",
      icon: isSavedMeal ? "bookmarkCheck" : "bookmark",
      title: isSavedMeal ? "Edit saved meal" : "Save as meal",
      subtitle: isSavedMeal ? "Update this saved meal in My Meals" : `Save ${hourLabel} to My Meals`,
      tone: "default",
    },
    {
      id: "copy-move",
      icon: "copy",
      title: "Copy or move meal",
      subtitle: `Copy or move ${itemCount} ${itemLabel}`,
      tone: "default",
    },
  ];

  if (hasInsights) {
    items.push({
      id: "insights",
      icon: "sparkle",
      title: "Meal insights",
      subtitle: "Nutri-Score, glycemic load & health",
      tone: "default",
      initialTab: insightsTab ?? "primary",
    });
  }

  items.push({
    id: "delete",
    icon: "trash",
    title: "Delete meal",
    subtitle: itemCount === 1 ? `Remove 1 item from ${hourLabel}` : `Remove all ${itemCount} items from ${hourLabel}`,
    tone: "danger",
  });

  return items;
}
