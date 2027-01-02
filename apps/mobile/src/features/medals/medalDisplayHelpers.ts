import {
  buildMealSlotKey,
  type DateKey,
  type FoodEntry,
  type Hour,
  type MealMedalAward,
  type MedalTier,
  type SeasonPatinaId,
} from "@diana/contracts";
import { medalColors } from "../../ui/tokens";

export type MedalTierPalette = {
  fillStart: string;
  fillMid: string;
  fillEnd: string;
  rimStart: string;
  rimEnd: string;
  innerStroke: string;
  sheen: string;
  textColor: string;
  badgeBg: string;
  badgeText: string;
  patinaAccent: string;
};

export function getMedalTierPalette(
  tier: MedalTier | null | undefined,
  patina?: SeasonPatinaId | null,
  locked = false,
): MedalTierPalette {
  if (locked || !tier) {
    return medalColors.locked;
  }
  const base = medalColors.tiers[tier];
  const patinaAccent = patina ? medalColors.patinaAccents[patina] : base.rimStart;
  return {
    ...base,
    patinaAccent,
  };
}

export function formatXpLabel(xp: number, options?: { signed?: boolean }): string {
  const safe = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  const formatted = safe.toLocaleString("en-US");
  if (options?.signed) {
    return `+${formatted} XP`;
  }
  return `${formatted} XP`;
}

export function formatCompactXp(xp: number): string {
  const safe = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  if (safe >= 10_000) {
    return `${(safe / 1000).toFixed(1).replace(/\.0$/, "")}k XP`;
  }
  return `${safe.toLocaleString("en-US")} XP`;
}

export function formatTierLabel(tier: MedalTier): string {
  switch (tier) {
    case "bronze":
      return "Bronze";
    case "silver":
      return "Silver";
    case "gold":
      return "Gold";
    case "prismatic":
      return "Prismatic Foil";
  }
}

export function findMealMedalAwardForSlot(
  awards: readonly MealMedalAward[],
  date: DateKey,
  hour: Hour,
  aiMealGroupId?: string | null,
): MealMedalAward | null {
  if (awards.length === 0) return null;

  if (aiMealGroupId && aiMealGroupId.trim().length > 0) {
    const expectedAiKey = buildMealSlotKey(date, hour, aiMealGroupId);
    let aiMatch: MealMedalAward | null = null;
    for (const award of awards) {
      if (award.slotKey === expectedAiKey) {
        if (!aiMatch || award.awardedAt > aiMatch.awardedAt) {
          aiMatch = award;
        }
      }
    }
    if (aiMatch) return aiMatch;
  }

  const expectedHourKey = buildMealSlotKey(date, hour);
  let exactHourMatch: MealMedalAward | null = null;
  let fallbackDateHourMatch: MealMedalAward | null = null;

  for (const award of awards) {
    if (award.slotKey === expectedHourKey) {
      if (!exactHourMatch || award.awardedAt > exactHourMatch.awardedAt) {
        exactHourMatch = award;
      }
    } else if (award.date === date && award.hour === hour) {
      if (!fallbackDateHourMatch || award.awardedAt > fallbackDateHourMatch.awardedAt) {
        fallbackDateHourMatch = award;
      }
    }
  }

  return exactHourMatch ?? fallbackDateHourMatch;
}

export function buildShareableEntriesForAward(entries: readonly FoodEntry[], award: MealMedalAward): FoodEntry[] {
  const eatenOnDate = entries.filter((entry) => entry.date === award.date && entry.status !== "planned");
  if (eatenOnDate.length === 0) return [];

  if (award.slotKey.startsWith("ai:")) {
    const aiGroupId = award.slotKey.slice(3).trim();
    if (aiGroupId.length > 0) {
      const matchedByGroup = eatenOnDate.filter((entry) => entry.mealId === aiGroupId || entry.photoId === aiGroupId);
      if (matchedByGroup.length > 0) {
        return matchedByGroup;
      }
    }
  }

  return eatenOnDate.filter((entry) => entry.hour === award.hour);
}
