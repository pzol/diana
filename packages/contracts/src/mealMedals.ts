import { z } from "zod";
import { parseDateKey, shiftDateKey } from "./nutrition";
import {
  DateKeySchema,
  HourSchema,
  NutriScoreGradeSchema,
  type DateKey,
  type Hour,
  type NutriScoreGrade,
} from "./schemas";

// ---------------------------------------------------------------------------
// Seasons, Patinas & Material Tiers
// ---------------------------------------------------------------------------

export const SeasonQuarterSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type SeasonQuarter = z.infer<typeof SeasonQuarterSchema>;

export const SeasonKeySchema = z.string().regex(/^\d{4}-Q[1-4]$/, "Expected YYYY-Q1..YYYY-Q4 season key");
export type SeasonKey = z.infer<typeof SeasonKeySchema>;

export const SeasonPatinaIdSchema = z.enum(["frost", "verdant", "solar", "ember"]);
export type SeasonPatinaId = z.infer<typeof SeasonPatinaIdSchema>;

export type SeasonPatina = {
  id: SeasonPatinaId;
  quarter: SeasonQuarter;
  label: string;
  shortLabel: string;
  accentHex: string;
  secondaryHex: string;
  tintHex: string;
};

const SEASON_PATINAS: Readonly<Record<SeasonQuarter, SeasonPatina>> = {
  1: {
    id: "frost",
    quarter: 1,
    label: "Q1 Frost",
    shortLabel: "Frost",
    accentHex: "#60A5FA",
    secondaryHex: "#93C5FD",
    tintHex: "#E0F2FE",
  },
  2: {
    id: "verdant",
    quarter: 2,
    label: "Q2 Verdant",
    shortLabel: "Verdant",
    accentHex: "#34D399",
    secondaryHex: "#6EE7B7",
    tintHex: "#DCFCE7",
  },
  3: {
    id: "solar",
    quarter: 3,
    label: "Q3 Solar",
    shortLabel: "Solar",
    accentHex: "#FBBF24",
    secondaryHex: "#FDE68A",
    tintHex: "#FEF3C7",
  },
  4: {
    id: "ember",
    quarter: 4,
    label: "Q4 Ember",
    shortLabel: "Ember",
    accentHex: "#F97316",
    secondaryHex: "#FDBA74",
    tintHex: "#FFEDD5",
  },
};

export function getSeasonKey(dateKey: DateKey): SeasonKey {
  const year = dateKey.slice(0, 4);
  const month = Number(dateKey.slice(5, 7));
  const quarter: SeasonQuarter = month <= 3 ? 1 : month <= 6 ? 2 : month <= 9 ? 3 : 4;
  return `${year}-Q${quarter}`;
}

export function getSeasonQuarter(seasonKey: SeasonKey): SeasonQuarter {
  const q = Number(seasonKey.slice(6, 7));
  if (q === 1 || q === 2 || q === 3 || q === 4) {
    return q;
  }
  return 1;
}

export function getSeasonPatina(seasonKey: SeasonKey): SeasonPatina {
  return SEASON_PATINAS[getSeasonQuarter(seasonKey)];
}

export function formatSeasonLabel(seasonKey: SeasonKey): string {
  const shortYear = seasonKey.slice(2, 4);
  const quarter = getSeasonQuarter(seasonKey);
  return `Q${quarter} '${shortYear}`;
}

export const MedalTierSchema = z.enum(["bronze", "silver", "gold", "prismatic"]);
export type MedalTier = z.infer<typeof MedalTierSchema>;

export const MEDAL_TIER_THRESHOLDS = {
  bronze: 1,
  silver: 3,
  gold: 7,
  prismatic: 12,
} as const;

export const PRESTIGE_STAR_INTERVAL = 25;

export function getMedalTier(seasonCount: number): MedalTier | null {
  if (!Number.isFinite(seasonCount) || seasonCount < MEDAL_TIER_THRESHOLDS.bronze) {
    return null;
  }
  if (seasonCount >= MEDAL_TIER_THRESHOLDS.prismatic) return "prismatic";
  if (seasonCount >= MEDAL_TIER_THRESHOLDS.gold) return "gold";
  if (seasonCount >= MEDAL_TIER_THRESHOLDS.silver) return "silver";
  return "bronze";
}

export function getNextMedalTierThreshold(
  seasonCount: number,
): { nextTier: MedalTier; targetCount: number; remaining: number } | null {
  const count = Math.max(0, Math.floor(seasonCount));
  if (count < MEDAL_TIER_THRESHOLDS.bronze) {
    return {
      nextTier: "bronze",
      targetCount: MEDAL_TIER_THRESHOLDS.bronze,
      remaining: MEDAL_TIER_THRESHOLDS.bronze - count,
    };
  }
  if (count < MEDAL_TIER_THRESHOLDS.silver) {
    return {
      nextTier: "silver",
      targetCount: MEDAL_TIER_THRESHOLDS.silver,
      remaining: MEDAL_TIER_THRESHOLDS.silver - count,
    };
  }
  if (count < MEDAL_TIER_THRESHOLDS.gold) {
    return {
      nextTier: "gold",
      targetCount: MEDAL_TIER_THRESHOLDS.gold,
      remaining: MEDAL_TIER_THRESHOLDS.gold - count,
    };
  }
  if (count < MEDAL_TIER_THRESHOLDS.prismatic) {
    return {
      nextTier: "prismatic",
      targetCount: MEDAL_TIER_THRESHOLDS.prismatic,
      remaining: MEDAL_TIER_THRESHOLDS.prismatic - count,
    };
  }
  return null;
}

export function getPrestigeStars(lifetimeCount: number): number {
  if (!Number.isFinite(lifetimeCount) || lifetimeCount <= 0) return 0;
  return Math.floor(lifetimeCount / PRESTIGE_STAR_INTERVAL);
}

// ---------------------------------------------------------------------------
// Medal Catalog (1 Starter + 20 Seasonal Medals across 4 Sets)
// ---------------------------------------------------------------------------

export const MedalSetIdSchema = z.enum([
  "starter",
  "macro-mastery",
  "kitchen-craft",
  "time-and-place",
  "wildcards-rare",
]);
export type MedalSetId = z.infer<typeof MedalSetIdSchema>;

export const MedalShapeSchema = z.enum(["coin", "scalloped-crest", "hexagon-pin", "classic-coin", "starburst"]);
export type MedalShape = z.infer<typeof MedalShapeSchema>;

export const MedalRaritySchema = z.enum(["starter", "common", "rare"]);
export type MedalRarity = z.infer<typeof MedalRaritySchema>;

export const MedalIdSchema = z.enum([
  // Starter
  "first-plate",
  // Set 1: Macro Mastery (scalloped-crest)
  "protein-anchor",
  "fiber-rich",
  "green-plate",
  "steady-fuel",
  "balanced-trio",
  // Set 2: Kitchen Craft (hexagon-pin)
  "photo-chef",
  "home-cook",
  "color-palette",
  "signature-dish",
  "seasonal-special",
  // Set 3: Time & Place (classic-coin)
  "early-bird",
  "midday-reset",
  "day-closer",
  "explorer",
  "weekend-table",
  // Set 4: Wildcards & Rare Finds (starburst)
  "golden-fork",
  "chefs-kiss",
  "golden-whisk",
  "midnight-legend",
  "four-leaf-plate",
]);
export type MedalId = z.infer<typeof MedalIdSchema>;

export type MedalDefinition = {
  id: MedalId;
  name: string;
  description: string;
  hint: string;
  set: MedalSetId;
  shape: MedalShape;
  rarity: MedalRarity;
  icon: string;
  seasonal: boolean;
};

export const MEAL_MEDAL_CATALOG: readonly MedalDefinition[] = [
  // Day-1 Starter
  {
    id: "first-plate",
    name: "First Plate",
    description: "Your very first logged meal in Diana — welcome to the table.",
    hint: "Log your first eaten food entry.",
    set: "starter",
    shape: "coin",
    rarity: "starter",
    icon: "🍽️",
    seasonal: false,
  },
  // Set 1: Macro Mastery
  {
    id: "protein-anchor",
    name: "Protein Anchor",
    description: "A powerhouse plate packing at least 35 g of protein.",
    hint: "Log a meal with 35g+ protein.",
    set: "macro-mastery",
    shape: "scalloped-crest",
    rarity: "common",
    icon: "⚓",
    seasonal: true,
  },
  {
    id: "fiber-rich",
    name: "Fiber Rich",
    description: "A gut-friendly meal delivering at least 10 g of dietary fiber.",
    hint: "Log a meal with 10g+ fiber.",
    set: "macro-mastery",
    shape: "scalloped-crest",
    rarity: "common",
    icon: "🌾",
    seasonal: true,
  },
  {
    id: "green-plate",
    name: "Green Plate",
    description: "A clean, nutrient-dense plate earning Nutri-Score A or B.",
    hint: "Log a Nutri-Score A or B meal.",
    set: "macro-mastery",
    shape: "scalloped-crest",
    rarity: "common",
    icon: "🥗",
    seasonal: true,
  },
  {
    id: "steady-fuel",
    name: "Steady Fuel",
    description: "Sustained energy with a low Glycemic Load (≤ 10) and ≥ 200 kcal.",
    hint: "Log a 200+ kcal meal with Glycemic Load ≤ 10.",
    set: "macro-mastery",
    shape: "scalloped-crest",
    rarity: "common",
    icon: "🔋",
    seasonal: true,
  },
  {
    id: "balanced-trio",
    name: "Balanced Trio",
    description: "Protein, fat, and carbs each contributing 15–55% of meal calories.",
    hint: "Log a meal with P/F/C each 15–55% of kcal.",
    set: "macro-mastery",
    shape: "scalloped-crest",
    rarity: "common",
    icon: "⚖️",
    seasonal: true,
  },
  // Set 2: Kitchen Craft
  {
    id: "photo-chef",
    name: "Photo Chef",
    description: "Captured via AI Food Photo or built from 3+ items logged together.",
    hint: "Log an AI photo meal or 3+ items together.",
    set: "kitchen-craft",
    shape: "hexagon-pin",
    rarity: "common",
    icon: "📷",
    seasonal: true,
  },
  {
    id: "home-cook",
    name: "Home Cook",
    description: "Crafted from a custom recipe or 4+ distinct raw ingredients.",
    hint: "Log a custom recipe or 4+ raw ingredients.",
    set: "kitchen-craft",
    shape: "hexagon-pin",
    rarity: "common",
    icon: "🍳",
    seasonal: true,
  },
  {
    id: "color-palette",
    name: "Color Palette",
    description: "A varied plate combining 4 or more distinct food items.",
    hint: "Log a meal with 4+ distinct food items.",
    set: "kitchen-craft",
    shape: "hexagon-pin",
    rarity: "common",
    icon: "🎨",
    seasonal: true,
  },
  {
    id: "signature-dish",
    name: "Signature Dish",
    description: "A trusty repeat meal combo from your personal rotation.",
    hint: "Log a favorite meal combo again.",
    set: "kitchen-craft",
    shape: "hexagon-pin",
    rarity: "common",
    icon: "⭐",
    seasonal: true,
  },
  {
    id: "seasonal-special",
    name: "Seasonal Special",
    description: "A limited-edition quarterly mint celebrating the current season.",
    hint: "Log whole meals during this quarter.",
    set: "kitchen-craft",
    shape: "hexagon-pin",
    rarity: "common",
    icon: "✨",
    seasonal: true,
  },
  // Set 3: Time & Place
  {
    id: "early-bird",
    name: "Early Bird",
    description: "Fueling up early with a morning meal logged before 08:30.",
    hint: "Log a whole meal before 08:30.",
    set: "time-and-place",
    shape: "classic-coin",
    rarity: "common",
    icon: "🌅",
    seasonal: true,
  },
  {
    id: "midday-reset",
    name: "Midday Reset",
    description: "A steady midday lunch logged between 11:00 and 14:59.",
    hint: "Log a whole meal during lunch hours (11–14).",
    set: "time-and-place",
    shape: "classic-coin",
    rarity: "common",
    icon: "☀️",
    seasonal: true,
  },
  {
    id: "day-closer",
    name: "Day Closer",
    description: "Wrapping up the day with your 3rd+ whole meal at 18:00 or later.",
    hint: "Log your 3rd+ whole meal of the day at 18:00 or later.",
    set: "time-and-place",
    shape: "classic-coin",
    rarity: "common",
    icon: "🌙",
    seasonal: true,
  },
  {
    id: "explorer",
    name: "Explorer",
    description: "Tagged a new venue or tried a food not logged in the past 30 days.",
    hint: "Tag a venue or log a food new to the last 30 days.",
    set: "time-and-place",
    shape: "classic-coin",
    rarity: "common",
    icon: "🧭",
    seasonal: true,
  },
  {
    id: "weekend-table",
    name: "Weekend Table",
    description: "A hearty Saturday or Sunday meal of at least 500 kcal.",
    hint: "Log a 500+ kcal meal on Saturday or Sunday.",
    set: "time-and-place",
    shape: "classic-coin",
    rarity: "common",
    icon: "🥂",
    seasonal: true,
  },
  // Set 4: Wildcards & Rare Finds
  {
    id: "golden-fork",
    name: "Golden Fork",
    description: "An honest everyday meal rewarded by pure serendipity.",
    hint: "Any whole meal can unlock this wildcard.",
    set: "wildcards-rare",
    shape: "starburst",
    rarity: "common",
    icon: "🍴",
    seasonal: true,
  },
  {
    id: "chefs-kiss",
    name: "Chef's Kiss",
    description: "A generous, satisfying feast of 600 kcal or more.",
    hint: "Log any whole meal of 600+ kcal.",
    set: "wildcards-rare",
    shape: "starburst",
    rarity: "common",
    icon: "👨‍🍳",
    seasonal: true,
  },
  {
    id: "golden-whisk",
    name: "Golden Whisk",
    description: "A rare culinary find struck on a lucky 6% roll.",
    hint: "Rare drop (6% chance on any winning meal).",
    set: "wildcards-rare",
    shape: "starburst",
    rarity: "rare",
    icon: "✨",
    seasonal: true,
  },
  {
    id: "midnight-legend",
    name: "Midnight Legend",
    description: "An elusive mythic medallion struck on a lucky 6% roll.",
    hint: "Rare drop (6% chance on any winning meal).",
    set: "wildcards-rare",
    shape: "starburst",
    rarity: "rare",
    icon: "🌌",
    seasonal: true,
  },
  {
    id: "four-leaf-plate",
    name: "Four-Leaf Plate",
    description: "A lucky charm struck on a rare 6% roll.",
    hint: "Rare drop (6% chance on any winning meal).",
    set: "wildcards-rare",
    shape: "starburst",
    rarity: "rare",
    icon: "🍀",
    seasonal: true,
  },
] as const;

const MEDAL_BY_ID: ReadonlyMap<MedalId, MedalDefinition> = new Map(MEAL_MEDAL_CATALOG.map((m) => [m.id, m]));

export const SEASONAL_MEDAL_IDS: readonly MedalId[] = MEAL_MEDAL_CATALOG.filter((m) => m.seasonal).map((m) => m.id);
export const SEASONAL_MEDAL_COUNT = 20;
export const SEASON_GOLD_SEAL_THRESHOLD = 18;
export const SEASON_PERFECT_SWEEP_THRESHOLD = 20;

export const RARE_MEDAL_IDS: readonly MedalId[] = ["golden-whisk", "midnight-legend", "four-leaf-plate"] as const;

export function getMedalDefinition(medalId: MedalId): MedalDefinition {
  const def = MEDAL_BY_ID.get(medalId);
  if (!def) {
    throw new Error(`Unknown meal medal id: ${medalId}`);
  }
  return def;
}

const SEASONAL_SPECIAL_DISPLAY: Readonly<
  Record<SeasonQuarter, { name: string; description: string; hint: string; icon: string }>
> = {
  1: {
    name: "Winter Warmth",
    description: "A cozy Q1 seasonal plate minted in Frost patina.",
    hint: "Log whole meals during Q1.",
    icon: "❄️",
  },
  2: {
    name: "Spring Greens",
    description: "A fresh Q2 seasonal plate minted in Verdant patina.",
    hint: "Log whole meals during Q2.",
    icon: "🌱",
  },
  3: {
    name: "Summer Harvest",
    description: "A bright Q3 seasonal plate minted in Solar patina.",
    hint: "Log whole meals during Q3.",
    icon: "🌻",
  },
  4: {
    name: "Autumn Spice",
    description: "A rich Q4 seasonal plate minted in Ember patina.",
    hint: "Log whole meals during Q4.",
    icon: "🍂",
  },
};

export function getSeasonalMedalDisplay(
  medalId: MedalId,
  seasonKey: SeasonKey,
): { name: string; description: string; hint: string; icon: string } {
  if (medalId === "seasonal-special") {
    return SEASONAL_SPECIAL_DISPLAY[getSeasonQuarter(seasonKey)];
  }
  const def = getMedalDefinition(medalId);
  return {
    name: def.name,
    description: def.description,
    hint: def.hint,
    icon: def.icon,
  };
}

// ---------------------------------------------------------------------------
// 15 Hidden Named Leagues + Endless Ascendant Prestige
// ---------------------------------------------------------------------------

export type MedalLeagueDefinition = {
  index: number;
  id: string;
  name: string;
  minXp: number;
};

export const MEDAL_LEAGUES: readonly MedalLeagueDefinition[] = [
  { index: 1, id: "taster", name: "Taster", minXp: 0 },
  { index: 2, id: "home-regular", name: "Home Regular", minXp: 500 },
  { index: 3, id: "line-cook", name: "Line Cook", minXp: 1500 },
  { index: 4, id: "sous-chef", name: "Sous Chef", minXp: 3000 },
  { index: 5, id: "chef-de-partie", name: "Chef de Partie", minXp: 6500 },
  { index: 6, id: "head-chef", name: "Head Chef", minXp: 10000 },
  { index: 7, id: "executive-chef", name: "Executive Chef", minXp: 13500 },
  { index: 8, id: "maitre", name: "Maître", minXp: 17000 },
  { index: 9, id: "artisan", name: "Artisan", minXp: 20500 },
  { index: 10, id: "atelier", name: "Atelier", minXp: 24000 },
  { index: 11, id: "sommelier", name: "Sommelier", minXp: 27500 },
  { index: 12, id: "culinary-master", name: "Culinary Master", minXp: 31000 },
  { index: 13, id: "grandmaster", name: "Grandmaster", minXp: 34500 },
  { index: 14, id: "alchemist", name: "Alchemist", minXp: 38250 },
  { index: 15, id: "celestial", name: "Celestial", minXp: 42000 },
] as const;

export const PRESTIGE_LEAGUE_STEP_XP = 3800;
const LAST_NAMED_LEAGUE = MEDAL_LEAGUES[MEDAL_LEAGUES.length - 1]!;
export const FIRST_PRESTIGE_LEAGUE_XP = LAST_NAMED_LEAGUE.minXp + PRESTIGE_LEAGUE_STEP_XP; // 45,800

export type LeagueProgress = {
  index: number;
  id: string;
  name: string;
  minXp: number;
  nextLeagueMinXp: number;
  xpIntoLeague: number;
  xpToNextLeague: number;
  progressRatio: number;
  isHidden: boolean;
  isPrestige: boolean;
  prestigeRank: number;
};

export function toRomanNumeral(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return "";
  let remaining = Math.floor(num);
  const numerals: ReadonlyArray<readonly [number, string]> = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let out = "";
  for (const [value, symbol] of numerals) {
    while (remaining >= value) {
      out += symbol;
      remaining -= value;
    }
  }
  return out;
}

export function getLeagueForXp(totalXp: number): LeagueProgress {
  const safeXp = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;

  if (safeXp >= FIRST_PRESTIGE_LEAGUE_XP) {
    const prestigeRank = Math.floor((safeXp - FIRST_PRESTIGE_LEAGUE_XP) / PRESTIGE_LEAGUE_STEP_XP) + 1;
    const minXp = FIRST_PRESTIGE_LEAGUE_XP + (prestigeRank - 1) * PRESTIGE_LEAGUE_STEP_XP;
    const nextLeagueMinXp = minXp + PRESTIGE_LEAGUE_STEP_XP;
    const xpIntoLeague = safeXp - minXp;
    const xpToNextLeague = nextLeagueMinXp - safeXp;
    return {
      index: MEDAL_LEAGUES.length + prestigeRank,
      id: `ascendant-${prestigeRank}`,
      name: `Ascendant ${toRomanNumeral(prestigeRank)}`,
      minXp,
      nextLeagueMinXp,
      xpIntoLeague,
      xpToNextLeague,
      progressRatio: Math.max(0, Math.min(1, xpIntoLeague / PRESTIGE_LEAGUE_STEP_XP)),
      isHidden: true,
      isPrestige: true,
      prestigeRank,
    };
  }

  let current = MEDAL_LEAGUES[0]!;
  let nextMinXp = MEDAL_LEAGUES[1]!.minXp;

  for (let i = 0; i < MEDAL_LEAGUES.length; i += 1) {
    const league = MEDAL_LEAGUES[i]!;
    if (safeXp >= league.minXp) {
      current = league;
      const next = MEDAL_LEAGUES[i + 1];
      nextMinXp = next ? next.minXp : FIRST_PRESTIGE_LEAGUE_XP;
    } else {
      break;
    }
  }

  const span = Math.max(1, nextMinXp - current.minXp);
  const xpIntoLeague = safeXp - current.minXp;
  const xpToNextLeague = Math.max(0, nextMinXp - safeXp);

  return {
    index: current.index,
    id: current.id,
    name: current.name,
    minXp: current.minXp,
    nextLeagueMinXp: nextMinXp,
    xpIntoLeague,
    xpToNextLeague,
    progressRatio: Math.max(0, Math.min(1, xpIntoLeague / span)),
    isHidden: current.index > 1,
    isPrestige: false,
    prestigeRank: 0,
  };
}

// ---------------------------------------------------------------------------
// Pity Curve, XP Constants & Schemas
// ---------------------------------------------------------------------------

export const MEDAL_PITY_CURVE = [0, 0.08, 0.16, 0.25, 0.4, 0.65, 1.0] as const;
export const MAX_DAILY_SURPRISE_MEDALS = 2;
export const RARE_MEDAL_DROP_RATE = 0.06;
export const WHOLE_MEAL_MIN_KCAL = 200;
export const WHOLE_MEAL_MIN_DISTINCT_ITEMS = 2;
export const CLEAN_EATING_MIN_KCAL = 300;
export const DEFAULT_FIBER_BONUS_MIN_GRAMS = 25;

export const MEAL_MEDAL_XP = {
  commonMedal: 10,
  rareMedal: 30,
  newDiscovery: 20,
  tierUp: 50,
  prestigeStar: 80,
  seasonGoldSeal: 100,
  seasonPerfectSweep: 150,
  cleanEatingA: 10,
  cleanEatingB: 5,
  dailyFiber: 10,
  activityActive: 10,
  activityHigh: 20,
  activityEpic: 35,
  alcoholPersonalBest: 50,
  alcoholPostYearStep: 250,
} as const;

export const XpBreakdownReasonSchema = z.enum([
  "medal-common",
  "medal-rare",
  "new-discovery",
  "tier-up",
  "prestige-star",
  "season-gold-seal",
  "season-perfect-sweep",
  "clean-eating-a",
  "clean-eating-b",
  "daily-fiber",
  "daily-activity",
  "alcohol-milestone",
  "alcohol-personal-best",
]);
export type XpBreakdownReason = z.infer<typeof XpBreakdownReasonSchema>;

export const XpBreakdownItemSchema = z.object({
  reason: XpBreakdownReasonSchema,
  label: z.string().min(1).max(120),
  xp: z.number().int().positive(),
});
export type XpBreakdownItem = z.infer<typeof XpBreakdownItemSchema>;

export const MealMedalAwardSchema = z.object({
  id: z.string().min(1).max(160),
  medalId: MedalIdSchema,
  seasonKey: SeasonKeySchema,
  date: DateKeySchema,
  hour: HourSchema,
  slotKey: z.string().min(1).max(160),
  rarity: MedalRaritySchema,
  tier: MedalTierSchema,
  previousTier: MedalTierSchema.nullable(),
  seasonCount: z.number().int().positive(),
  lifetimeCount: z.number().int().positive(),
  prestigeStars: z.number().int().min(0),
  isNewSeasonDiscovery: z.boolean(),
  xpAwarded: z.number().int().min(0),
  xpBreakdown: z.array(XpBreakdownItemSchema),
  mealKcal: z.number().min(0),
  mealLabel: z.string().max(160).optional(),
  nutriScoreGrade: NutriScoreGradeSchema.optional(),
  reasonDetail: z.string().max(240),
  awardedAt: z.string().min(1).max(64),
  seenAt: z.string().min(1).max(64).nullable().default(null),
});
export type MealMedalAward = z.infer<typeof MealMedalAwardSchema>;

export const DailyActivityBonusTierSchema = z.enum(["none", "active", "high", "epic"]);
export type DailyActivityBonusTier = z.infer<typeof DailyActivityBonusTierSchema>;

export const LegacyFounderSealSchema = z.object({
  historicalLoggedDays: z.number().int().positive(),
  tierLabel: z.string().min(1).max(80),
  grantedAt: z.string().min(1).max(64),
});
export type LegacyFounderSeal = z.infer<typeof LegacyFounderSealSchema>;

export const SeasonAlbumSchema = z.object({
  seasonKey: SeasonKeySchema,
  medalCounts: z.record(z.string(), z.number().int().positive()),
  goldSealAwarded: z.boolean().default(false),
  perfectSweepAwarded: z.boolean().default(false),
});
export type SeasonAlbum = z.infer<typeof SeasonAlbumSchema>;

export const MealMedalStateSchema = z.object({
  version: z.literal(1).default(1),
  totalXp: z.number().int().min(0).default(0),
  mealsSinceLastWin: z.number().int().min(0).default(0),
  starterClaimed: z.boolean().default(false),
  founderSealChecked: z.boolean().default(false),
  activatedAtDate: DateKeySchema.nullable().default(null),
  rolledSlotKeys: z.array(z.string().min(1).max(160)).default([]),
  awards: z.array(MealMedalAwardSchema).default([]),
  seasonAlbums: z.record(z.string(), SeasonAlbumSchema).default({}),
  lifetimeCounts: z.record(z.string(), z.number().int().positive()).default({}),
  dailySurpriseCounts: z.record(z.string(), z.number().int().min(0)).default({}),
  fiberBonusDates: z.array(DateKeySchema).default([]),
  activityBonusByDate: z.record(z.string(), DailyActivityBonusTierSchema).default({}),
  alcoholQuarterlyClaims: z.array(z.string().min(1).max(64)).default([]),
  alcoholRunClaims: z.array(z.string().min(1).max(64)).default([]),
  alcoholCurrentRunId: z.string().min(1).max(64).nullable().default(null),
  legacyFounderSeal: LegacyFounderSealSchema.nullable().default(null),
  updatedAt: z.string().min(1).max(64).nullable().default(null),
});
export type MealMedalState = z.infer<typeof MealMedalStateSchema>;

export const MealMedalSyncRecordSchema = MealMedalStateSchema;
export type MealMedalSyncRecord = MealMedalState;

export const MealMedalSyncPayloadSchema = MealMedalSyncRecordSchema;
export type MealMedalSyncPayload = MealMedalSyncRecord;

export const MEAL_MEDAL_SYNC_RECORD_ID = "state";

export function createInitialMealMedalState(): MealMedalState {
  return {
    version: 1,
    totalXp: 0,
    mealsSinceLastWin: 0,
    starterClaimed: false,
    founderSealChecked: false,
    activatedAtDate: null,
    rolledSlotKeys: [],
    awards: [],
    seasonAlbums: {},
    lifetimeCounts: {},
    dailySurpriseCounts: {},
    fiberBonusDates: [],
    activityBonusByDate: {},
    alcoholQuarterlyClaims: [],
    alcoholRunClaims: [],
    alcoholCurrentRunId: null,
    legacyFounderSeal: null,
    updatedAt: null,
  };
}

const NonNegativeIntSchema = z.number().int().min(0);
const PositiveIntSchema = z.number().int().positive();
const SlotKeySchema = z.string().min(1).max(160);
const ShortKeySchema = z.string().min(1).max(64);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

/**
 * Defensively parses a persisted `MealMedalState` field-by-field and validates each item
 * in `awards` individually so a single malformed award never wipes the rest of the medal state.
 */
export function parseMealMedalStateDefensive(raw: unknown): MealMedalState {
  if (!isPlainRecord(raw)) {
    return createInitialMealMedalState();
  }
  const full = MealMedalStateSchema.safeParse(raw);
  if (full.success) {
    return full.data;
  }

  const base = createInitialMealMedalState();

  const totalXp = NonNegativeIntSchema.safeParse(raw.totalXp);
  if (totalXp.success) base.totalXp = totalXp.data;

  const mealsSinceLastWin = NonNegativeIntSchema.safeParse(raw.mealsSinceLastWin);
  if (mealsSinceLastWin.success) base.mealsSinceLastWin = mealsSinceLastWin.data;

  if (typeof raw.starterClaimed === "boolean") base.starterClaimed = raw.starterClaimed;
  if (typeof raw.founderSealChecked === "boolean") base.founderSealChecked = raw.founderSealChecked;

  const activatedAtDate = DateKeySchema.nullable().safeParse(raw.activatedAtDate);
  if (activatedAtDate.success) base.activatedAtDate = activatedAtDate.data;

  if (Array.isArray(raw.rolledSlotKeys)) {
    for (const key of raw.rolledSlotKeys) {
      const parsed = SlotKeySchema.safeParse(key);
      if (parsed.success) base.rolledSlotKeys.push(parsed.data);
    }
  }

  if (Array.isArray(raw.awards)) {
    for (const item of raw.awards) {
      const parsed = MealMedalAwardSchema.safeParse(item);
      if (parsed.success) base.awards.push(parsed.data);
    }
  }

  if (isPlainRecord(raw.seasonAlbums)) {
    for (const [key, val] of Object.entries(raw.seasonAlbums)) {
      const parsed = SeasonAlbumSchema.safeParse(val);
      if (parsed.success) base.seasonAlbums[key] = parsed.data;
    }
  }

  if (isPlainRecord(raw.lifetimeCounts)) {
    for (const [key, val] of Object.entries(raw.lifetimeCounts)) {
      const parsed = PositiveIntSchema.safeParse(val);
      if (parsed.success) base.lifetimeCounts[key] = parsed.data;
    }
  }

  if (isPlainRecord(raw.dailySurpriseCounts)) {
    for (const [key, val] of Object.entries(raw.dailySurpriseCounts)) {
      const parsed = NonNegativeIntSchema.safeParse(val);
      if (parsed.success) base.dailySurpriseCounts[key] = parsed.data;
    }
  }

  if (Array.isArray(raw.fiberBonusDates)) {
    for (const date of raw.fiberBonusDates) {
      const parsed = DateKeySchema.safeParse(date);
      if (parsed.success) base.fiberBonusDates.push(parsed.data);
    }
  }

  if (isPlainRecord(raw.activityBonusByDate)) {
    for (const [key, val] of Object.entries(raw.activityBonusByDate)) {
      const parsed = DailyActivityBonusTierSchema.safeParse(val);
      if (parsed.success) base.activityBonusByDate[key] = parsed.data;
    }
  }

  if (Array.isArray(raw.alcoholQuarterlyClaims)) {
    for (const claim of raw.alcoholQuarterlyClaims) {
      const parsed = ShortKeySchema.safeParse(claim);
      if (parsed.success) base.alcoholQuarterlyClaims.push(parsed.data);
    }
  }

  if (Array.isArray(raw.alcoholRunClaims)) {
    for (const claim of raw.alcoholRunClaims) {
      const parsed = ShortKeySchema.safeParse(claim);
      if (parsed.success) base.alcoholRunClaims.push(parsed.data);
    }
  }

  const alcoholCurrentRunId = ShortKeySchema.nullable().safeParse(raw.alcoholCurrentRunId);
  if (alcoholCurrentRunId.success) base.alcoholCurrentRunId = alcoholCurrentRunId.data;

  const legacyFounderSeal = LegacyFounderSealSchema.nullable().safeParse(raw.legacyFounderSeal);
  if (legacyFounderSeal.success) base.legacyFounderSeal = legacyFounderSeal.data;

  const updatedAt = ShortKeySchema.nullable().safeParse(raw.updatedAt);
  if (updatedAt.success) base.updatedAt = updatedAt.data;

  return base;
}

// ---------------------------------------------------------------------------
// Whole-Meal Drop Engine
// ---------------------------------------------------------------------------

export type EvaluateMealMedalRollInput = {
  state: MealMedalState;
  date: DateKey;
  hour: Hour;
  slotKey?: string;
  aiMealGroupId?: string | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
  distinctItemCount: number;
  rawIngredientCount?: number;
  isAiPhoto?: boolean;
  isCustomRecipe?: boolean;
  hasLocation?: boolean;
  hasNovelFood30d?: boolean;
  isSignatureDish?: boolean;
  wholeMealsTodayCount?: number;
  nutriScoreGrade?: NutriScoreGrade | null;
  glycemicLoad?: number | null;
  mealLabel?: string;
  loggedAtIso: string;
  randomFn?: () => number;
};

export type EvaluateMealMedalRollResult = {
  state: MealMedalState;
  award: MealMedalAward | null;
  xpGained: number;
  leaguePromoted: LeagueProgress | null;
};

function parseMinuteFromIso(iso: string): number {
  const match = /T\d{2}:(\d{2})/.exec(iso);
  if (match && match[1]) {
    const mins = Number(match[1]);
    if (Number.isInteger(mins) && mins >= 0 && mins <= 59) return mins;
  }
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getMinutes();
}

function isWeekendDateKey(dateKey: DateKey): boolean {
  const day = parseDateKey(dateKey).getDay();
  return day === 0 || day === 6;
}

function isBalancedTrio(protein: number, fat: number, carbs: number): boolean {
  const pKcal = Math.max(0, protein) * 4;
  const fKcal = Math.max(0, fat) * 9;
  const cKcal = Math.max(0, carbs) * 4;
  const total = pKcal + fKcal + cKcal;
  if (total <= 0) return false;
  const pShare = pKcal / total;
  const fShare = fKcal / total;
  const cShare = cKcal / total;
  return pShare >= 0.15 && pShare <= 0.55 && fShare >= 0.15 && fShare <= 0.55 && cShare >= 0.15 && cShare <= 0.55;
}

export function buildMealSlotKey(date: DateKey, hour: Hour, aiMealGroupId?: string | null): string {
  if (aiMealGroupId && aiMealGroupId.trim().length > 0) {
    return `ai:${aiMealGroupId.trim()}`;
  }
  return `${date}:${String(hour).padStart(2, "0")}`;
}

export function isWholeMealEligible(input: { kcal: number; distinctItemCount: number; isAiPhoto?: boolean }): boolean {
  return (
    input.kcal >= WHOLE_MEAL_MIN_KCAL ||
    input.distinctItemCount >= WHOLE_MEAL_MIN_DISTINCT_ITEMS ||
    input.isAiPhoto === true
  );
}

function pickWeighted<T>(items: readonly { item: T; weight: number }[], rand: () => number): T {
  let totalWeight = 0;
  for (const entry of items) {
    totalWeight += Math.max(0, entry.weight);
  }
  if (totalWeight <= 0) {
    return items[0]!.item;
  }
  const target = rand() * totalWeight;
  let cumulative = 0;
  for (const entry of items) {
    cumulative += Math.max(0, entry.weight);
    if (target < cumulative) {
      return entry.item;
    }
  }
  return items[items.length - 1]!.item;
}

function describeAwardReason(medalId: MedalId, input: EvaluateMealMedalRollInput, seasonKey: SeasonKey): string {
  const hourStr = `${String(input.hour).padStart(2, "0")}:00`;
  switch (medalId) {
    case "first-plate":
      return `First meal logged at ${hourStr}`;
    case "protein-anchor":
      return `${Math.round(input.protein)}g protein at ${hourStr}`;
    case "fiber-rich":
      return `${Math.round(input.fiber ?? 0)}g fiber at ${hourStr}`;
    case "green-plate":
      return `Nutri-Score ${input.nutriScoreGrade ?? "A"} plate at ${hourStr}`;
    case "steady-fuel":
      return `Low Glycemic Load (${Math.round(input.glycemicLoad ?? 0)}) at ${hourStr}`;
    case "balanced-trio":
      return `Balanced P/F/C macros at ${hourStr}`;
    case "photo-chef":
      return input.isAiPhoto ? `AI photo meal at ${hourStr}` : `${input.distinctItemCount} items logged together`;
    case "home-cook":
      return input.isCustomRecipe
        ? `Custom recipe logged at ${hourStr}`
        : `${input.rawIngredientCount ?? input.distinctItemCount} ingredients at ${hourStr}`;
    case "color-palette":
      return `${input.distinctItemCount} distinct items on one plate`;
    case "signature-dish":
      return `Repeat favorite meal at ${hourStr}`;
    case "seasonal-special":
      return `${getSeasonalMedalDisplay("seasonal-special", seasonKey).name} (${formatSeasonLabel(seasonKey)})`;
    case "early-bird":
      return `Morning meal logged before 08:30`;
    case "midday-reset":
      return `Midday meal logged at ${hourStr}`;
    case "day-closer":
      return `3rd+ whole meal of the day at ${hourStr}`;
    case "explorer":
      return input.hasLocation ? `Logged with a tagged venue` : `Tried a food new to the past 30 days`;
    case "weekend-table":
      return `Weekend meal (${Math.round(input.kcal)} kcal)`;
    case "chefs-kiss":
      return `Hearty ${Math.round(input.kcal)} kcal feast`;
    case "golden-fork":
      return `Surprise drop on your ${hourStr} meal`;
    case "golden-whisk":
    case "midnight-legend":
    case "four-leaf-plate":
      return `Rare 6% drop at ${hourStr}!`;
  }
}

function getContextualMatches(input: EvaluateMealMedalRollInput): MedalId[] {
  const matches: MedalId[] = [];
  if (input.protein >= 35) matches.push("protein-anchor");
  if ((input.fiber ?? 0) >= 10) matches.push("fiber-rich");
  if (input.nutriScoreGrade === "A" || input.nutriScoreGrade === "B") matches.push("green-plate");
  if (
    input.glycemicLoad != null &&
    Number.isFinite(input.glycemicLoad) &&
    input.glycemicLoad <= 10 &&
    input.kcal >= 200
  ) {
    matches.push("steady-fuel");
  }
  if (isBalancedTrio(input.protein, input.fat, input.carbs)) matches.push("balanced-trio");
  if (input.isAiPhoto === true || input.distinctItemCount >= 3) matches.push("photo-chef");
  if (input.isCustomRecipe === true || (input.rawIngredientCount ?? input.distinctItemCount) >= 4) {
    matches.push("home-cook");
  }
  if (input.distinctItemCount >= 4) matches.push("color-palette");
  if (input.isSignatureDish === true) matches.push("signature-dish");
  if (input.hour < 8 || (input.hour === 8 && parseMinuteFromIso(input.loggedAtIso) < 30)) {
    matches.push("early-bird");
  }
  if (input.hour >= 11 && input.hour <= 14) matches.push("midday-reset");
  if (input.hour >= 18 && (input.wholeMealsTodayCount ?? 0) >= 3) matches.push("day-closer");
  if (input.hasLocation === true || input.hasNovelFood30d === true) matches.push("explorer");
  if (isWeekendDateKey(input.date) && input.kcal >= 500) matches.push("weekend-table");
  return matches;
}

function buildCleanEatingBreakdown(kcal: number, nutriScoreGrade?: NutriScoreGrade | null): XpBreakdownItem | null {
  if (kcal < CLEAN_EATING_MIN_KCAL) return null;
  if (nutriScoreGrade === "A") {
    return {
      reason: "clean-eating-a",
      label: "Nutri-Score A (300+ kcal)",
      xp: MEAL_MEDAL_XP.cleanEatingA,
    };
  }
  if (nutriScoreGrade === "B") {
    return {
      reason: "clean-eating-b",
      label: "Nutri-Score B (300+ kcal)",
      xp: MEAL_MEDAL_XP.cleanEatingB,
    };
  }
  return null;
}

const MAX_MEAL_LABEL_LEN = 120;
const MAX_REASON_DETAIL_LEN = 160;

function truncateMedalText(raw: string, maxLen: number): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

export function evaluateMealMedalRoll(input: EvaluateMealMedalRollInput): EvaluateMealMedalRollResult {
  const { state, date, hour, loggedAtIso } = input;
  const rand = input.randomFn ?? Math.random;

  const hourSlotKey = buildMealSlotKey(date, hour);
  const groupSlotKey =
    input.aiMealGroupId && input.aiMealGroupId.trim().length > 0
      ? buildMealSlotKey(date, hour, input.aiMealGroupId)
      : null;
  const explicitSlotKey = input.slotKey?.trim() || null;
  const slotKey = explicitSlotKey ?? groupSlotKey ?? hourSlotKey;

  const slotKeysForRoll = Array.from(
    new Set([hourSlotKey, ...(groupSlotKey ? [groupSlotKey] : []), ...(explicitSlotKey ? [explicitSlotKey] : [])]),
  );

  // Anti-farm guard: each meal slot is rolled at most once across both hour and batch group keys.
  if (slotKeysForRoll.some((key) => state.rolledSlotKeys.includes(key))) {
    return { state, award: null, xpGained: 0, leaguePromoted: null };
  }

  const nextRolledSlotKeys = [...state.rolledSlotKeys, ...slotKeysForRoll];
  const safeMealLabel = input.mealLabel ? truncateMedalText(input.mealLabel, MAX_MEAL_LABEL_LEN) : "";
  const seasonKey = getSeasonKey(date);
  const prevLeague = getLeagueForXp(state.totalXp);

  // 1. Guaranteed Day-1 Starter Medal on the user's very first saved eaten entry.
  if (!state.starterClaimed) {
    const xpBreakdown: XpBreakdownItem[] = [
      { reason: "medal-common", label: "First Plate medal", xp: MEAL_MEDAL_XP.commonMedal },
      { reason: "new-discovery", label: "First-time discovery", xp: MEAL_MEDAL_XP.newDiscovery },
    ];
    const cleanBonus = buildCleanEatingBreakdown(input.kcal, input.nutriScoreGrade);
    if (cleanBonus) xpBreakdown.push(cleanBonus);

    const xpAwarded = xpBreakdown.reduce((sum, item) => sum + item.xp, 0);
    const lifetimeCount = (state.lifetimeCounts["first-plate"] ?? 0) + 1;
    const award: MealMedalAward = {
      id: `medal:${slotKey}:first-plate`,
      medalId: "first-plate",
      seasonKey,
      date,
      hour,
      slotKey,
      rarity: "starter",
      tier: "bronze",
      previousTier: null,
      seasonCount: 1,
      lifetimeCount,
      prestigeStars: getPrestigeStars(lifetimeCount),
      isNewSeasonDiscovery: true,
      xpAwarded,
      xpBreakdown,
      mealKcal: Math.max(0, Math.round(input.kcal)),
      ...(safeMealLabel ? { mealLabel: safeMealLabel } : {}),
      ...(input.nutriScoreGrade ? { nutriScoreGrade: input.nutriScoreGrade } : {}),
      reasonDetail: truncateMedalText(describeAwardReason("first-plate", input, seasonKey), MAX_REASON_DETAIL_LEN),
      awardedAt: loggedAtIso,
      seenAt: null,
    };

    const nextTotalXp = state.totalXp + xpAwarded;
    const nextLeague = getLeagueForXp(nextTotalXp);
    const nextState: MealMedalState = {
      ...state,
      totalXp: nextTotalXp,
      mealsSinceLastWin: 0,
      starterClaimed: true,
      rolledSlotKeys: nextRolledSlotKeys,
      awards: [...state.awards, award],
      lifetimeCounts: {
        ...state.lifetimeCounts,
        "first-plate": lifetimeCount,
      },
      dailySurpriseCounts: {
        ...state.dailySurpriseCounts,
        [date]: (state.dailySurpriseCounts[date] ?? 0) + 1,
      },
      updatedAt: loggedAtIso,
    };

    return {
      state: nextState,
      award,
      xpGained: xpAwarded,
      leaguePromoted: nextLeague.index > prevLeague.index ? nextLeague : null,
    };
  }

  // 2. Whole-meal eligibility gate for subsequent meals.
  if (!isWholeMealEligible(input)) {
    return { state, award: null, xpGained: 0, leaguePromoted: null };
  }

  // 3. Daily cap (max 2 surprise medals per calendar day).
  const dailyWins = state.dailySurpriseCounts[date] ?? 0;
  if (dailyWins >= MAX_DAILY_SURPRISE_MEDALS) {
    const nextState: MealMedalState = {
      ...state,
      rolledSlotKeys: nextRolledSlotKeys,
      updatedAt: loggedAtIso,
    };
    return { state: nextState, award: null, xpGained: 0, leaguePromoted: null };
  }

  // 4. Pity curve roll.
  const pityIndex = Math.min(Math.max(0, state.mealsSinceLastWin), MEDAL_PITY_CURVE.length - 1);
  const winProbability = MEDAL_PITY_CURVE[pityIndex] ?? 1.0;
  const roll = rand();

  if (roll >= winProbability) {
    const nextState: MealMedalState = {
      ...state,
      mealsSinceLastWin: state.mealsSinceLastWin + 1,
      rolledSlotKeys: nextRolledSlotKeys,
      updatedAt: loggedAtIso,
    };
    return { state: nextState, award: null, xpGained: 0, leaguePromoted: null };
  }

  // 5. Winning meal: check 6% rare roll, otherwise contextual selection with 3x undiscovered weight.
  const existingAlbum: SeasonAlbum = state.seasonAlbums[seasonKey] ?? {
    seasonKey,
    medalCounts: {},
    goldSealAwarded: false,
    perfectSweepAwarded: false,
  };

  let chosenMedalId: MedalId;
  const rareRoll = rand();
  if (rareRoll < RARE_MEDAL_DROP_RATE) {
    const undiscoveredRares = RARE_MEDAL_IDS.filter((id) => (existingAlbum.medalCounts[id] ?? 0) === 0);
    const rarePool = undiscoveredRares.length > 0 ? undiscoveredRares : RARE_MEDAL_IDS;
    const pickedIdx = Math.min(rarePool.length - 1, Math.floor(rand() * rarePool.length));
    chosenMedalId = rarePool[pickedIdx]!;
  } else {
    const contextual = getContextualMatches(input);
    const candidates = new Set<MedalId>(contextual);

    if ((existingAlbum.medalCounts["seasonal-special"] ?? 0) === 0) {
      candidates.add("seasonal-special");
    }
    if (input.kcal >= 600 && ((existingAlbum.medalCounts["chefs-kiss"] ?? 0) === 0 || candidates.size === 0)) {
      candidates.add("chefs-kiss");
    }
    if ((existingAlbum.medalCounts["golden-fork"] ?? 0) === 0 || candidates.size === 0) {
      candidates.add("golden-fork");
    }

    const weighted = Array.from(candidates).map((medalId) => ({
      item: medalId,
      weight: (existingAlbum.medalCounts[medalId] ?? 0) === 0 ? 3 : 1,
    }));
    chosenMedalId = pickWeighted(weighted, rand);
  }

  const def = getMedalDefinition(chosenMedalId);
  const prevSeasonCount = existingAlbum.medalCounts[chosenMedalId] ?? 0;
  const newSeasonCount = prevSeasonCount + 1;
  const previousTier = getMedalTier(prevSeasonCount);
  const newTier = getMedalTier(newSeasonCount)!;
  const isNewSeasonDiscovery = prevSeasonCount === 0;

  const prevLifetimeCount = state.lifetimeCounts[chosenMedalId] ?? 0;
  const newLifetimeCount = prevLifetimeCount + 1;
  const prevStars = getPrestigeStars(prevLifetimeCount);
  const newStars = getPrestigeStars(newLifetimeCount);

  const updatedMedalCounts: Record<string, number> = {
    ...existingAlbum.medalCounts,
    [chosenMedalId]: newSeasonCount,
  };
  const uniqueSeasonalCount = SEASONAL_MEDAL_IDS.filter((id) => (updatedMedalCounts[id] ?? 0) > 0).length;

  const xpBreakdown: XpBreakdownItem[] = [
    def.rarity === "rare"
      ? { reason: "medal-rare", label: "Rare Medal", xp: MEAL_MEDAL_XP.rareMedal }
      : { reason: "medal-common", label: "Meal Medal", xp: MEAL_MEDAL_XP.commonMedal },
  ];

  if (isNewSeasonDiscovery) {
    xpBreakdown.push({
      reason: "new-discovery",
      label: `New ${formatSeasonLabel(seasonKey)} discovery`,
      xp: MEAL_MEDAL_XP.newDiscovery,
    });
  }

  if (previousTier !== null && previousTier !== newTier) {
    const tierLabel = newTier.charAt(0).toUpperCase() + newTier.slice(1);
    xpBreakdown.push({
      reason: "tier-up",
      label: `${tierLabel} Tier-Up`,
      xp: MEAL_MEDAL_XP.tierUp,
    });
  }

  if (newStars > prevStars) {
    xpBreakdown.push({
      reason: "prestige-star",
      label: `Lifetime ★${newStars} Prestige Star`,
      xp: MEAL_MEDAL_XP.prestigeStar,
    });
  }

  const cleanBonus = buildCleanEatingBreakdown(input.kcal, input.nutriScoreGrade);
  if (cleanBonus) {
    xpBreakdown.push(cleanBonus);
  }

  let goldSealAwarded = existingAlbum.goldSealAwarded;
  if (!goldSealAwarded && uniqueSeasonalCount >= SEASON_GOLD_SEAL_THRESHOLD) {
    goldSealAwarded = true;
    xpBreakdown.push({
      reason: "season-gold-seal",
      label: `${formatSeasonLabel(seasonKey)} Gold Seal (18/20)`,
      xp: MEAL_MEDAL_XP.seasonGoldSeal,
    });
  }

  let perfectSweepAwarded = existingAlbum.perfectSweepAwarded;
  if (!perfectSweepAwarded && uniqueSeasonalCount >= SEASON_PERFECT_SWEEP_THRESHOLD) {
    perfectSweepAwarded = true;
    xpBreakdown.push({
      reason: "season-perfect-sweep",
      label: `${formatSeasonLabel(seasonKey)} Perfect Sweep (20/20)`,
      xp: MEAL_MEDAL_XP.seasonPerfectSweep,
    });
  }

  const xpAwarded = xpBreakdown.reduce((sum, item) => sum + item.xp, 0);
  const award: MealMedalAward = {
    id: `medal:${slotKey}:${chosenMedalId}`,
    medalId: chosenMedalId,
    seasonKey,
    date,
    hour,
    slotKey,
    rarity: def.rarity,
    tier: newTier,
    previousTier,
    seasonCount: newSeasonCount,
    lifetimeCount: newLifetimeCount,
    prestigeStars: newStars,
    isNewSeasonDiscovery,
    xpAwarded,
    xpBreakdown,
    mealKcal: Math.max(0, Math.round(input.kcal)),
    ...(safeMealLabel ? { mealLabel: safeMealLabel } : {}),
    ...(input.nutriScoreGrade ? { nutriScoreGrade: input.nutriScoreGrade } : {}),
    reasonDetail: truncateMedalText(describeAwardReason(chosenMedalId, input, seasonKey), MAX_REASON_DETAIL_LEN),
    awardedAt: loggedAtIso,
    seenAt: null,
  };

  const nextTotalXp = state.totalXp + xpAwarded;
  const nextLeague = getLeagueForXp(nextTotalXp);

  const nextState: MealMedalState = {
    ...state,
    totalXp: nextTotalXp,
    mealsSinceLastWin: 0,
    rolledSlotKeys: nextRolledSlotKeys,
    awards: [...state.awards, award],
    seasonAlbums: {
      ...state.seasonAlbums,
      [seasonKey]: {
        seasonKey,
        medalCounts: updatedMedalCounts,
        goldSealAwarded,
        perfectSweepAwarded,
      },
    },
    lifetimeCounts: {
      ...state.lifetimeCounts,
      [chosenMedalId]: newLifetimeCount,
    },
    dailySurpriseCounts: {
      ...state.dailySurpriseCounts,
      [date]: dailyWins + 1,
    },
    updatedAt: loggedAtIso,
  };

  return {
    state: nextState,
    award,
    xpGained: xpAwarded,
    leaguePromoted: nextLeague.index > prevLeague.index ? nextLeague : null,
  };
}

// ---------------------------------------------------------------------------
// 5-Pillar Habit XP Evaluators
// ---------------------------------------------------------------------------

export type EvaluateDailyFiberXpInput = {
  date: DateKey;
  totalFiberGrams: number;
  fiberGoalGrams?: number | null;
  nowIso: string;
};

export type EvaluateDailyFiberXpResult = {
  state: MealMedalState;
  xpGained: number;
  leaguePromoted: LeagueProgress | null;
};

export function evaluateDailyFiberXp(
  state: MealMedalState,
  input: EvaluateDailyFiberXpInput,
): EvaluateDailyFiberXpResult {
  const goal = Math.max(DEFAULT_FIBER_BONUS_MIN_GRAMS, input.fiberGoalGrams ?? DEFAULT_FIBER_BONUS_MIN_GRAMS);
  if (!Number.isFinite(input.totalFiberGrams) || input.totalFiberGrams < goal) {
    return { state, xpGained: 0, leaguePromoted: null };
  }
  if (state.fiberBonusDates.includes(input.date)) {
    return { state, xpGained: 0, leaguePromoted: null };
  }

  const prevLeague = getLeagueForXp(state.totalXp);
  const xpGained = MEAL_MEDAL_XP.dailyFiber;
  const nextTotalXp = state.totalXp + xpGained;
  const nextLeague = getLeagueForXp(nextTotalXp);

  const nextState: MealMedalState = {
    ...state,
    totalXp: nextTotalXp,
    fiberBonusDates: [...state.fiberBonusDates, input.date],
    updatedAt: input.nowIso,
  };

  return {
    state: nextState,
    xpGained,
    leaguePromoted: nextLeague.index > prevLeague.index ? nextLeague : null,
  };
}

export const ACTIVITY_BONUS_THRESHOLDS = {
  active: { steps: 8_000, activeKcal: 400, xp: MEAL_MEDAL_XP.activityActive },
  high: { steps: 12_000, activeKcal: 650, xp: MEAL_MEDAL_XP.activityHigh },
  epic: { steps: 18_000, activeKcal: 1_000, xp: MEAL_MEDAL_XP.activityEpic },
} as const;

const ACTIVITY_TIER_RANK: Readonly<Record<DailyActivityBonusTier, number>> = {
  none: 0,
  active: 1,
  high: 2,
  epic: 3,
};

const ACTIVITY_TIER_XP: Readonly<Record<DailyActivityBonusTier, number>> = {
  none: 0,
  active: MEAL_MEDAL_XP.activityActive,
  high: MEAL_MEDAL_XP.activityHigh,
  epic: MEAL_MEDAL_XP.activityEpic,
};

export function resolveDailyActivityBonusTier(
  steps?: number | null,
  activeKcal?: number | null,
): DailyActivityBonusTier {
  const s = steps != null && Number.isFinite(steps) ? steps : 0;
  const kcal = activeKcal != null && Number.isFinite(activeKcal) ? activeKcal : 0;
  if (s >= ACTIVITY_BONUS_THRESHOLDS.epic.steps || kcal >= ACTIVITY_BONUS_THRESHOLDS.epic.activeKcal) {
    return "epic";
  }
  if (s >= ACTIVITY_BONUS_THRESHOLDS.high.steps || kcal >= ACTIVITY_BONUS_THRESHOLDS.high.activeKcal) {
    return "high";
  }
  if (s >= ACTIVITY_BONUS_THRESHOLDS.active.steps || kcal >= ACTIVITY_BONUS_THRESHOLDS.active.activeKcal) {
    return "active";
  }
  return "none";
}

export type EvaluateDailyActivityXpInput = {
  date: DateKey;
  steps?: number | null;
  activeKcal?: number | null;
  nowIso: string;
};

export type EvaluateDailyActivityXpResult = {
  state: MealMedalState;
  tier: DailyActivityBonusTier;
  xpGained: number;
  leaguePromoted: LeagueProgress | null;
};

export function evaluateDailyActivityXp(
  state: MealMedalState,
  input: EvaluateDailyActivityXpInput,
): EvaluateDailyActivityXpResult {
  const prevTier: DailyActivityBonusTier = state.activityBonusByDate[input.date] ?? "none";
  if (state.activatedAtDate !== null && input.date < state.activatedAtDate) {
    return { state, tier: prevTier, xpGained: 0, leaguePromoted: null };
  }

  const achievedTier = resolveDailyActivityBonusTier(input.steps, input.activeKcal);

  if (ACTIVITY_TIER_RANK[achievedTier] <= ACTIVITY_TIER_RANK[prevTier]) {
    return { state, tier: prevTier, xpGained: 0, leaguePromoted: null };
  }

  const xpGained = ACTIVITY_TIER_XP[achievedTier] - ACTIVITY_TIER_XP[prevTier];
  const prevLeague = getLeagueForXp(state.totalXp);
  const nextTotalXp = state.totalXp + xpGained;
  const nextLeague = getLeagueForXp(nextTotalXp);

  const nextState: MealMedalState = {
    ...state,
    totalXp: nextTotalXp,
    activityBonusByDate: {
      ...state.activityBonusByDate,
      [input.date]: achievedTier,
    },
    updatedAt: input.nowIso,
  };

  return {
    state: nextState,
    tier: achievedTier,
    xpGained,
    leaguePromoted: nextLeague.index > prevLeague.index ? nextLeague : null,
  };
}

export const ALCOHOL_QUARTERLY_MILESTONES: ReadonlyArray<{ days: number; xp: number }> = [
  { days: 3, xp: 15 },
  { days: 7, xp: 30 },
  { days: 14, xp: 50 },
  { days: 30, xp: 100 },
] as const;

export const ALCOHOL_RUN_MILESTONES: ReadonlyArray<{ days: number; xp: number }> = [
  { days: 60, xp: 150 },
  { days: 90, xp: 200 },
  { days: 180, xp: 350 },
  { days: 365, xp: 600 },
] as const;

export const ALCOHOL_POST_YEAR_STEP_DAYS = 90;
export const ALCOHOL_PERSONAL_BEST_MIN_DAYS = 7;

export type EvaluateAlcoholStreakXpInput = {
  date: DateKey;
  currentStreak: number;
  previousLongestStreak: number;
  seasonKey: SeasonKey;
  showAlcohol: boolean;
  nowIso: string;
  streakStartDate?: DateKey | null;
};

export type EvaluateAlcoholStreakXpResult = {
  state: MealMedalState;
  xpGained: number;
  breakdown: XpBreakdownItem[];
  leaguePromoted: LeagueProgress | null;
};

export function evaluateAlcoholStreakXp(
  state: MealMedalState,
  input: EvaluateAlcoholStreakXpInput,
): EvaluateAlcoholStreakXpResult {
  if (!input.showAlcohol) {
    return { state, xpGained: 0, breakdown: [], leaguePromoted: null };
  }

  if (!Number.isFinite(input.currentStreak) || input.currentStreak <= 0) {
    if (state.alcoholCurrentRunId === null) {
      return { state, xpGained: 0, breakdown: [], leaguePromoted: null };
    }
    // Never wipe an active run when evaluating a historical date earlier than the current run.
    if (state.alcoholCurrentRunId.startsWith("run:")) {
      const currentRunStart = state.alcoholCurrentRunId.slice(4);
      if (input.date < currentRunStart) {
        return { state, xpGained: 0, breakdown: [], leaguePromoted: null };
      }
    }
    return {
      state: { ...state, alcoholCurrentRunId: null, updatedAt: input.nowIso },
      xpGained: 0,
      breakdown: [],
      leaguePromoted: null,
    };
  }

  const streakDays = Math.floor(input.currentStreak);
  const streakStartDate: DateKey = input.streakStartDate ?? shiftDateKey(input.date, -(streakDays - 1));
  const runId = `run:${streakStartDate}`;
  const nextCurrentRunId =
    state.alcoholCurrentRunId !== null && state.alcoholCurrentRunId > runId ? state.alcoholCurrentRunId : runId;
  const quarterlySet = new Set(state.alcoholQuarterlyClaims);
  const runSet = new Set(state.alcoholRunClaims);
  const breakdown: XpBreakdownItem[] = [];

  for (const milestone of ALCOHOL_QUARTERLY_MILESTONES) {
    if (streakDays >= milestone.days) {
      const claimKey = `${input.seasonKey}:${milestone.days}`;
      if (!quarterlySet.has(claimKey)) {
        quarterlySet.add(claimKey);
        breakdown.push({
          reason: "alcohol-milestone",
          label: `${milestone.days}-day alcohol-free milestone`,
          xp: milestone.xp,
        });
      }
    }
  }

  for (const milestone of ALCOHOL_RUN_MILESTONES) {
    if (streakDays >= milestone.days) {
      const claimKey = `${runId}:${milestone.days}`;
      if (!runSet.has(claimKey) && !runSet.has(`${claimKey}d`)) {
        runSet.add(claimKey);
        breakdown.push({
          reason: "alcohol-milestone",
          label: `${milestone.days}-day alcohol-free milestone`,
          xp: milestone.xp,
        });
      }
    }
  }

  if (streakDays >= 365 + ALCOHOL_POST_YEAR_STEP_DAYS) {
    for (let days = 365 + ALCOHOL_POST_YEAR_STEP_DAYS; days <= streakDays; days += ALCOHOL_POST_YEAR_STEP_DAYS) {
      const claimKey = `${runId}:${days}`;
      if (!runSet.has(claimKey) && !runSet.has(`${claimKey}d`)) {
        runSet.add(claimKey);
        breakdown.push({
          reason: "alcohol-milestone",
          label: `${days}-day alcohol-free milestone`,
          xp: MEAL_MEDAL_XP.alcoholPostYearStep,
        });
      }
    }
  }

  // Personal Best: strictly once per streak run when exceeding previous longest streak (>= 7d).
  if (streakDays >= ALCOHOL_PERSONAL_BEST_MIN_DAYS && streakDays > input.previousLongestStreak) {
    const pbKey = `${runId}:pb`;
    if (!runSet.has(pbKey)) {
      runSet.add(pbKey);
      breakdown.push({
        reason: "alcohol-personal-best",
        label: `New alcohol-free personal best (${streakDays}d)`,
        xp: MEAL_MEDAL_XP.alcoholPersonalBest,
      });
    }
  }

  const xpGained = breakdown.reduce((sum, item) => sum + item.xp, 0);
  if (xpGained === 0 && state.alcoholCurrentRunId === nextCurrentRunId) {
    return { state, xpGained: 0, breakdown: [], leaguePromoted: null };
  }

  const prevLeague = getLeagueForXp(state.totalXp);
  const nextTotalXp = state.totalXp + xpGained;
  const nextLeague = getLeagueForXp(nextTotalXp);

  const nextState: MealMedalState = {
    ...state,
    totalXp: nextTotalXp,
    alcoholQuarterlyClaims: Array.from(quarterlySet),
    alcoholRunClaims: Array.from(runSet),
    alcoholCurrentRunId: nextCurrentRunId,
    updatedAt: input.nowIso,
  };

  return {
    state: nextState,
    xpGained,
    breakdown,
    leaguePromoted: nextLeague.index > prevLeague.index ? nextLeague : null,
  };
}

// ---------------------------------------------------------------------------
// Legacy Founder Seal
// ---------------------------------------------------------------------------

export function computeLegacyFounderSeal(historicalLoggedDays: number, nowIso: string): LegacyFounderSeal | null {
  if (!Number.isFinite(historicalLoggedDays) || historicalLoggedDays < 1) {
    return null;
  }
  const days = Math.floor(historicalLoggedDays);
  const tierLabel =
    days >= 1000
      ? "Millennium Founder"
      : days >= 365
        ? "Year-One Founder"
        : days >= 90
          ? "Seasoned Founder"
          : days >= 30
            ? "Founding Logger"
            : "Early Founder";
  return {
    historicalLoggedDays: days,
    tierLabel,
    grantedAt: nowIso,
  };
}

export function ensureLegacyFounderSeal(
  state: MealMedalState,
  historicalLoggedDays: number,
  nowIso: string,
  todayDateKey?: DateKey,
): MealMedalState {
  if (state.founderSealChecked) {
    return state;
  }
  const activatedAtDate: DateKey = state.activatedAtDate ?? todayDateKey ?? (nowIso.slice(0, 10) as DateKey);
  if (state.legacyFounderSeal !== null) {
    return {
      ...state,
      founderSealChecked: true,
      activatedAtDate,
    };
  }
  const seal = computeLegacyFounderSeal(historicalLoggedDays, nowIso);
  return {
    ...state,
    founderSealChecked: true,
    activatedAtDate,
    ...(seal ? { legacyFounderSeal: seal } : {}),
    updatedAt: nowIso,
  };
}

// ---------------------------------------------------------------------------
// Live "Fastest Ways to Earn XP" Coach
// ---------------------------------------------------------------------------

export type NextBonusCoachKind = "fiber" | "clean-meal" | "activity" | "alcohol" | "season-discovery";

export type NextBonusCoachItem = {
  id: string;
  kind: NextBonusCoachKind;
  title: string;
  subtitle: string;
  xpReward: number;
  progressRatio: number;
};

export type ComputeNextBonusCoachInput = {
  state: MealMedalState;
  todayDate: DateKey;
  todayFiberGrams: number;
  fiberGoalGrams?: number | null;
  todaySteps?: number | null;
  todayActiveKcal?: number | null;
  showAlcohol?: boolean;
  alcoholCurrentStreak?: number;
  alcoholCurrentStreakStart?: DateKey | null;
};

export function computeNextBonusCoachItems(input: ComputeNextBonusCoachInput): NextBonusCoachItem[] {
  const { state, todayDate } = input;
  const items: NextBonusCoachItem[] = [];

  // 1. High-Fiber Day bonus
  if (!state.fiberBonusDates.includes(todayDate)) {
    const target = Math.max(DEFAULT_FIBER_BONUS_MIN_GRAMS, input.fiberGoalGrams ?? DEFAULT_FIBER_BONUS_MIN_GRAMS);
    const current = Math.max(0, input.todayFiberGrams);
    const remaining = Math.max(0, Math.ceil(target - current));
    items.push({
      id: "coach-fiber",
      kind: "fiber",
      title: remaining > 0 ? `${remaining}g fiber to daily bonus` : "Fiber target reached",
      subtitle: `${Math.round(current)} / ${Math.round(target)}g fiber today`,
      xpReward: MEAL_MEDAL_XP.dailyFiber,
      progressRatio: Math.max(0, Math.min(1, current / target)),
    });
  }

  // 2. Tiered Activity / Steps bonus
  const currentActivityTier: DailyActivityBonusTier = state.activityBonusByDate[todayDate] ?? "none";
  if (currentActivityTier !== "epic" && (input.todaySteps != null || input.todayActiveKcal != null)) {
    const nextTierKey = currentActivityTier === "none" ? "active" : currentActivityTier === "active" ? "high" : "epic";
    const threshold = ACTIVITY_BONUS_THRESHOLDS[nextTierKey];
    const deltaXp = ACTIVITY_TIER_XP[nextTierKey] - ACTIVITY_TIER_XP[currentActivityTier];
    const steps = Math.max(0, input.todaySteps ?? 0);
    const activeKcal = Math.max(0, input.todayActiveKcal ?? 0);
    const stepsRatio = steps / threshold.steps;
    const kcalRatio = activeKcal / threshold.activeKcal;

    if (stepsRatio >= kcalRatio) {
      const remSteps = Math.max(0, Math.ceil(threshold.steps - steps));
      const remLabel = remSteps >= 1000 ? `${(remSteps / 1000).toFixed(1)}k` : String(remSteps);
      items.push({
        id: `coach-activity-${nextTierKey}`,
        kind: "activity",
        title: `${remLabel} steps to ${nextTierKey === "active" ? "Active" : nextTierKey === "high" ? "High-Activity" : "Epic"} Day`,
        subtitle: `${steps.toLocaleString("en-US")} / ${threshold.steps.toLocaleString("en-US")} steps`,
        xpReward: deltaXp,
        progressRatio: Math.max(0, Math.min(1, stepsRatio)),
      });
    } else {
      const remKcal = Math.max(0, Math.ceil(threshold.activeKcal - activeKcal));
      items.push({
        id: `coach-activity-${nextTierKey}`,
        kind: "activity",
        title: `${remKcal} active kcal to ${nextTierKey === "active" ? "Active" : nextTierKey === "high" ? "High-Activity" : "Epic"} Day`,
        subtitle: `${Math.round(activeKcal)} / ${threshold.activeKcal} active kcal`,
        xpReward: deltaXp,
        progressRatio: Math.max(0, Math.min(1, kcalRatio)),
      });
    }
  }

  // 3. Alcohol-free streak milestone (only when alcohol tracking is enabled)
  const seasonKey = getSeasonKey(todayDate);
  if (input.showAlcohol === true) {
    const streak = Math.max(0, Math.floor(input.alcoholCurrentStreak ?? 0));
    const quarterlySet = new Set(state.alcoholQuarterlyClaims);
    const runSet = new Set(state.alcoholRunClaims);
    const currentRunId =
      streak > 0 && input.alcoholCurrentStreakStart
        ? `run:${input.alcoholCurrentStreakStart}`
        : streak > 0
          ? `run:${shiftDateKey(todayDate, -(streak - 1))}`
          : state.alcoholCurrentRunId;

    let nextMilestone: { days: number; xp: number } | undefined = ALCOHOL_QUARTERLY_MILESTONES.find(
      (m) => m.days > streak && !quarterlySet.has(`${seasonKey}:${m.days}`),
    );
    if (!nextMilestone) {
      nextMilestone = ALCOHOL_RUN_MILESTONES.find(
        (m) =>
          m.days > streak &&
          (currentRunId === null ||
            (!runSet.has(`${currentRunId}:${m.days}`) && !runSet.has(`${currentRunId}:${m.days}d`))),
      );
    }
    if (!nextMilestone) {
      let step = Math.floor(Math.max(0, streak - 365) / ALCOHOL_POST_YEAR_STEP_DAYS) + 1;
      while (true) {
        const candidateDays = 365 + step * ALCOHOL_POST_YEAR_STEP_DAYS;
        const alreadyClaimed =
          currentRunId !== null &&
          (runSet.has(`${currentRunId}:${candidateDays}`) || runSet.has(`${currentRunId}:${candidateDays}d`));
        if (!alreadyClaimed) {
          nextMilestone = {
            days: candidateDays,
            xp: MEAL_MEDAL_XP.alcoholPostYearStep,
          };
          break;
        }
        step += 1;
      }
    }
    const remainingDays = Math.max(1, nextMilestone.days - streak);
    items.push({
      id: `coach-alcohol-${nextMilestone.days}`,
      kind: "alcohol",
      title: `${remainingDays}d alcohol-free to ${nextMilestone.days}d milestone`,
      subtitle: `${streak} / ${nextMilestone.days} days`,
      xpReward: nextMilestone.xp,
      progressRatio: Math.max(0, Math.min(1, streak / nextMilestone.days)),
    });
  }

  // 4. Clean Eating bonus on winning meal
  const dailyWins = state.dailySurpriseCounts[todayDate] ?? 0;
  if (dailyWins < MAX_DAILY_SURPRISE_MEDALS) {
    items.push({
      id: "coach-clean-meal",
      kind: "clean-meal",
      title: "Log a Nutri-Score A/B whole meal",
      subtitle: "300+ kcal winning meals stack Clean Eating XP",
      xpReward: MEAL_MEDAL_XP.cleanEatingA,
      progressRatio: Math.min(1, state.mealsSinceLastWin / (MEDAL_PITY_CURVE.length - 1)),
    });
  }

  // 5. Undiscovered season silhouettes
  const album = state.seasonAlbums[seasonKey];
  const discoveredCount = album ? SEASONAL_MEDAL_IDS.filter((id) => (album.medalCounts[id] ?? 0) > 0).length : 0;
  const undiscoveredCount = SEASONAL_MEDAL_COUNT - discoveredCount;
  if (undiscoveredCount > 0) {
    items.push({
      id: `coach-season-${seasonKey}`,
      kind: "season-discovery",
      title: `${undiscoveredCount} undiscovered ${formatSeasonLabel(seasonKey)} ${undiscoveredCount === 1 ? "medal" : "medals"}`,
      subtitle: `${discoveredCount}/${SEASONAL_MEDAL_COUNT} collected this quarter`,
      xpReward: MEAL_MEDAL_XP.newDiscovery,
      progressRatio: discoveredCount / SEASONAL_MEDAL_COUNT,
    });
  }

  return items;
}

// ---------------------------------------------------------------------------
// Reveal Card Same-Save Habit XP Helper & Weekly Review Summary Tie-In
// ---------------------------------------------------------------------------

const HABIT_CLAIM_XP_REASONS = new Set<XpBreakdownReason>([
  "daily-fiber",
  "daily-activity",
  "alcohol-milestone",
  "alcohol-personal-best",
]);

function getAwardNonHabitXp(award: MealMedalAward): number {
  if (award.xpBreakdown.length === 0) {
    return award.xpAwarded;
  }
  return award.xpBreakdown.reduce((sum, item) => (HABIT_CLAIM_XP_REASONS.has(item.reason) ? sum : sum + item.xp), 0);
}

/**
 * Attaches same-save habit XP breakdown pills (e.g. High-Fiber Day or Alcohol-Free milestone)
 * to a newly created `MealMedalAward` so they display on the Reveal Card.
 * Does NOT modify `state.totalXp` because the habit evaluators already credited `totalXp`.
 */
export function appendHabitXpToAward(
  state: MealMedalState,
  awardId: string,
  extraItems: ReadonlyArray<XpBreakdownItem>,
): MealMedalState {
  if (extraItems.length === 0) return state;
  const idx = state.awards.findIndex((a) => a.id === awardId);
  if (idx === -1) return state;

  const existing = state.awards[idx]!;
  const existingKeys = new Set(existing.xpBreakdown.map((item) => `${item.reason}:${item.label}`));
  const toAdd = extraItems.filter((item) => !existingKeys.has(`${item.reason}:${item.label}`));
  if (toAdd.length === 0) return state;

  const addedXp = toAdd.reduce((sum, item) => sum + item.xp, 0);
  const updatedAward: MealMedalAward = {
    ...existing,
    xpAwarded: existing.xpAwarded + addedXp,
    xpBreakdown: [...existing.xpBreakdown, ...toAdd],
  };

  const nextAwards = [...state.awards];
  nextAwards[idx] = updatedAward;
  return {
    ...state,
    awards: nextAwards,
  };
}

export type WeeklyMedalSummary = {
  medalsWon: number;
  xpEarned: number;
  unseenCount: number;
  latestAward: MealMedalAward | null;
};

export function computeWeeklyMedalSummary(
  state: MealMedalState,
  weekStartDate: DateKey,
  weekEndDate: DateKey,
): WeeklyMedalSummary {
  const inWeek = state.awards.filter((a) => a.date >= weekStartDate && a.date <= weekEndDate);
  let xpEarned = 0;
  let unseenCount = 0;
  let latestAward: MealMedalAward | null = null;

  for (const award of inWeek) {
    if (award.xpBreakdown.length === 0) {
      xpEarned += award.xpAwarded;
    } else {
      // Exclude daily-fiber and daily-activity pills here since they are summed directly from
      // fiberBonusDates and activityBonusByDate below (avoiding double-counting).
      for (const item of award.xpBreakdown) {
        if (item.reason !== "daily-fiber" && item.reason !== "daily-activity") {
          xpEarned += item.xp;
        }
      }
    }
    if (award.seenAt === null) {
      unseenCount += 1;
    }
    if (!latestAward || award.awardedAt > latestAward.awardedAt) {
      latestAward = award;
    }
  }

  for (const date of state.fiberBonusDates) {
    if (date >= weekStartDate && date <= weekEndDate) {
      xpEarned += MEAL_MEDAL_XP.dailyFiber;
    }
  }

  for (const [date, tier] of Object.entries(state.activityBonusByDate)) {
    if (date >= weekStartDate && date <= weekEndDate) {
      xpEarned += ACTIVITY_TIER_XP[tier];
    }
  }

  return {
    medalsWon: inWeek.length,
    xpEarned,
    unseenCount,
    latestAward,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Multi-Device State Merge
// ---------------------------------------------------------------------------

function getAlcoholQuarterlyClaimXp(claimKey: string): number {
  const lastColon = claimKey.lastIndexOf(":");
  if (lastColon === -1) return 0;
  const days = Number(claimKey.slice(lastColon + 1).replace(/d$/, ""));
  const milestone = ALCOHOL_QUARTERLY_MILESTONES.find((m) => m.days === days);
  return milestone ? milestone.xp : 0;
}

function getAlcoholRunClaimXp(claimKey: string): number {
  const lastColon = claimKey.lastIndexOf(":");
  if (lastColon === -1) return 0;
  const suffix = claimKey.slice(lastColon + 1);
  if (suffix === "pb") {
    return MEAL_MEDAL_XP.alcoholPersonalBest;
  }
  const days = Number(suffix.replace(/d$/, ""));
  if (!Number.isInteger(days) || days <= 0) return 0;
  const milestone = ALCOHOL_RUN_MILESTONES.find((m) => m.days === days);
  if (milestone) return milestone.xp;
  if (days >= 365 + ALCOHOL_POST_YEAR_STEP_DAYS && (days - 365) % ALCOHOL_POST_YEAR_STEP_DAYS === 0) {
    return MEAL_MEDAL_XP.alcoholPostYearStep;
  }
  return 0;
}

export function mergeMealMedalStates(local: MealMedalState, incoming: MealMedalState): MealMedalState {
  // 1. Awards union by id (keep seenAt if either side marked it seen; merge extra breakdown pills)
  const awardsMap = new Map<string, MealMedalAward>();
  for (const award of local.awards) {
    awardsMap.set(award.id, award);
  }
  for (const award of incoming.awards) {
    const existing = awardsMap.get(award.id);
    if (!existing) {
      awardsMap.set(award.id, award);
    } else {
      const seenAt =
        existing.seenAt === null
          ? award.seenAt
          : award.seenAt === null
            ? existing.seenAt
            : award.seenAt > existing.seenAt
              ? award.seenAt
              : existing.seenAt;
      const mergedBreakdown = [...existing.xpBreakdown];
      const existingKeys = new Set(mergedBreakdown.map((item) => `${item.reason}:${item.label}`));
      for (const item of award.xpBreakdown) {
        if (!existingKeys.has(`${item.reason}:${item.label}`)) {
          existingKeys.add(`${item.reason}:${item.label}`);
          mergedBreakdown.push(item);
        }
      }
      const mergedXpAwarded =
        mergedBreakdown.length > 0
          ? mergedBreakdown.reduce((sum, item) => sum + item.xp, 0)
          : Math.max(existing.xpAwarded, award.xpAwarded);
      awardsMap.set(award.id, {
        ...existing,
        seenAt,
        xpBreakdown: mergedBreakdown,
        xpAwarded: mergedXpAwarded,
      });
    }
  }
  const mergedAwards = Array.from(awardsMap.values()).sort((a, b) => {
    if (a.awardedAt !== b.awardedAt) return a.awardedAt < b.awardedAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  // 2. Rolled slot keys union
  const rolledSlotKeys = Array.from(new Set([...local.rolledSlotKeys, ...incoming.rolledSlotKeys])).sort();

  // 3. Habit claims union / per-date max
  const fiberBonusDates = Array.from(new Set([...local.fiberBonusDates, ...incoming.fiberBonusDates])).sort();

  const activityBonusByDate: Record<string, DailyActivityBonusTier> = { ...local.activityBonusByDate };
  for (const [dateKey, tier] of Object.entries(incoming.activityBonusByDate)) {
    const existing = activityBonusByDate[dateKey] ?? "none";
    activityBonusByDate[dateKey] = ACTIVITY_TIER_RANK[tier] > ACTIVITY_TIER_RANK[existing] ? tier : existing;
  }

  const alcoholQuarterlyClaims = Array.from(
    new Set([...local.alcoholQuarterlyClaims, ...incoming.alcoholQuarterlyClaims]),
  ).sort();
  const alcoholRunClaims = Array.from(new Set([...local.alcoholRunClaims, ...incoming.alcoholRunClaims])).sort();

  // 4. Deterministically recalculate seasonAlbums, lifetimeCounts, dailySurpriseCounts, and totalXp
  const seasonAlbums: Record<string, SeasonAlbum> = {};
  const lifetimeCounts: Record<string, number> = {};
  const dailySurpriseCounts: Record<string, number> = {};
  let totalXp = 0;

  for (const award of mergedAwards) {
    lifetimeCounts[award.medalId] = (lifetimeCounts[award.medalId] ?? 0) + 1;
    dailySurpriseCounts[award.date] = (dailySurpriseCounts[award.date] ?? 0) + 1;
    totalXp += getAwardNonHabitXp(award);

    if (getMedalDefinition(award.medalId).seasonal) {
      const album = seasonAlbums[award.seasonKey] ?? {
        seasonKey: award.seasonKey,
        medalCounts: {},
        goldSealAwarded: false,
        perfectSweepAwarded: false,
      };
      album.medalCounts[award.medalId] = (album.medalCounts[award.medalId] ?? 0) + 1;
      seasonAlbums[award.seasonKey] = album;
    }
  }

  for (const [seasonKey, album] of Object.entries(seasonAlbums)) {
    const uniqueSeasonalCount = SEASONAL_MEDAL_IDS.filter((id) => (album.medalCounts[id] ?? 0) > 0).length;
    album.goldSealAwarded =
      uniqueSeasonalCount >= SEASON_GOLD_SEAL_THRESHOLD ||
      Boolean(local.seasonAlbums[seasonKey]?.goldSealAwarded || incoming.seasonAlbums[seasonKey]?.goldSealAwarded);
    album.perfectSweepAwarded =
      uniqueSeasonalCount >= SEASON_PERFECT_SWEEP_THRESHOLD ||
      Boolean(
        local.seasonAlbums[seasonKey]?.perfectSweepAwarded || incoming.seasonAlbums[seasonKey]?.perfectSweepAwarded,
      );
  }

  totalXp += fiberBonusDates.length * MEAL_MEDAL_XP.dailyFiber;
  for (const tier of Object.values(activityBonusByDate)) {
    totalXp += ACTIVITY_TIER_XP[tier];
  }
  for (const claim of alcoholQuarterlyClaims) {
    totalXp += getAlcoholQuarterlyClaimXp(claim);
  }
  for (const claim of alcoholRunClaims) {
    totalXp += getAlcoholRunClaimXp(claim);
  }

  // 5. Scalar & activation fields
  const incomingIsNewer =
    incoming.updatedAt !== null && (local.updatedAt === null || incoming.updatedAt > local.updatedAt);

  const alcoholCurrentRunId = incomingIsNewer
    ? (incoming.alcoholCurrentRunId ?? local.alcoholCurrentRunId)
    : (local.alcoholCurrentRunId ?? incoming.alcoholCurrentRunId);

  const legacyFounderSeal =
    local.legacyFounderSeal && incoming.legacyFounderSeal
      ? incoming.legacyFounderSeal.historicalLoggedDays > local.legacyFounderSeal.historicalLoggedDays
        ? incoming.legacyFounderSeal
        : local.legacyFounderSeal
      : (local.legacyFounderSeal ?? incoming.legacyFounderSeal);

  const activatedAtDate =
    local.activatedAtDate && incoming.activatedAtDate
      ? local.activatedAtDate <= incoming.activatedAtDate
        ? local.activatedAtDate
        : incoming.activatedAtDate
      : (local.activatedAtDate ?? incoming.activatedAtDate);

  const founderSealChecked = local.founderSealChecked || incoming.founderSealChecked;
  const starterClaimed =
    local.starterClaimed || incoming.starterClaimed || mergedAwards.some((a) => a.medalId === "first-plate");

  const updatedAt = incomingIsNewer ? incoming.updatedAt : local.updatedAt;

  return {
    version: 1,
    totalXp,
    mealsSinceLastWin: incomingIsNewer ? incoming.mealsSinceLastWin : local.mealsSinceLastWin,
    starterClaimed,
    founderSealChecked,
    activatedAtDate,
    rolledSlotKeys,
    awards: mergedAwards,
    seasonAlbums,
    lifetimeCounts,
    dailySurpriseCounts,
    fiberBonusDates,
    activityBonusByDate,
    alcoholQuarterlyClaims,
    alcoholRunClaims,
    alcoholCurrentRunId,
    legacyFounderSeal,
    updatedAt,
  };
}
