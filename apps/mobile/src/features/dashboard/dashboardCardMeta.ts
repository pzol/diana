import type { DashboardCardId } from "@diana/contracts";

export type DashboardCardMeta = {
  title: string;
  description: string;
};

export const DASHBOARD_CARD_META: Record<DashboardCardId, DashboardCardMeta> = {
  today_macros: {
    title: "Today's Macros",
    description: "Calories, protein, fat, carbs & fiber",
  },
  weekly_review: {
    title: "Weekly Review & Focus",
    description: "Weekly recap & active focus goal",
  },
  weight_trend: {
    title: "Weight Trend",
    description: "Scale & trend weight + body comp",
  },
  activity: {
    title: "Activity",
    description: "Steps & active calories",
  },
  dynamic_tdee: {
    title: "Dynamic TDEE",
    description: "Adaptive expenditure & target",
  },
  goal_plan: {
    title: "Calorie & Weight Goal Plan",
    description: "Goal progress, pace & timeline",
  },
  calorie_ema: {
    title: "Calorie EMA Chart",
    description: "7d / 30d / 90d intake trend",
  },
  weekly_macros: {
    title: "Weekly Macros & Compliance",
    description: "7-day compliance & macro bars",
  },
  alcohol_trend: {
    title: "Alcohol Trend",
    description: "Drinks, streak & heatmap",
  },
  bowel_trend: {
    title: "Bowel Trend",
    description: "Bristol scale & correlation",
  },
};

export function getDashboardCardGateBadge(
  cardId: DashboardCardId,
  prefs: { showAlcohol: boolean; showBowelTracking: boolean },
): string | null {
  switch (cardId) {
    case "activity":
      return "When data exists";
    case "alcohol_trend":
      return !prefs.showAlcohol ? "Off in Optional Trackers" : null;
    case "bowel_trend":
      return !prefs.showBowelTracking ? "Off in Optional Trackers" : null;
    case "today_macros":
    case "weekly_review":
    case "weight_trend":
    case "dynamic_tdee":
    case "goal_plan":
    case "calorie_ema":
    case "weekly_macros":
      return null;
  }
}
