import { normalizePolish } from "./polishText";
import type { FoodSource, GlycemicBand, Macros } from "./schemas";

export interface GlycemicIndexEstimateInput {
  name: string;
  category?: string;
  glycemicIndex?: number;
  per100g: Pick<Macros, "carbs" | "fiber" | "sugars"> & Partial<Pick<Macros, "kcal" | "protein" | "fat">>;
  source?: FoodSource;
}

export interface GlycemicIndexEstimate {
  gi: number;
  isEstimated: boolean;
}

export interface GlycemicMealItemInput {
  name: string;
  totalGrams: number;
  carbs: number;
  fiber?: number;
  sugars?: number;
  kcal?: number;
  protein?: number;
  fat?: number;
  source?: FoodSource;
  category?: string;
  glycemicIndex?: number;
}

export interface MealGlycemicItemBreakdown {
  name: string;
  totalGrams: number;
  availableCarbs: number;
  gi: number | null;
  gl: number | null;
  giBand: GlycemicBand | null;
  glBand: GlycemicBand | null;
  isEstimated: boolean;
  carbSharePct: number;
}

export interface MealGlycemicSummary {
  mealGI: number;
  mealGL: number;
  giBand: GlycemicBand;
  glBand: GlycemicBand;
  totalAvailableCarbs: number;
  coveredAvailableCarbs: number;
  carbCoveragePct: number;
  isEstimated: boolean;
  items: MealGlycemicItemBreakdown[];
}

export interface DailyGlycemicSummary {
  dailyGL: number;
  glBand: GlycemicBand;
  totalAvailableCarbs: number;
  coveredAvailableCarbs: number;
  carbCoveragePct: number;
  isEstimated: boolean;
}

function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Computes available carbohydrates in grams.
 * US Nutrition Facts (`openfoodfacts-us`, `fatsecret`) include dietary fiber in total carbohydrates;
 * EU/Polish labels report available carbohydrates separately from fiber.
 */
export function computeAvailableCarbs(carbs: number, fiber?: number, source?: FoodSource): number {
  const safeCarbs = Number.isFinite(carbs) ? Math.max(0, carbs) : 0;
  if (source === "openfoodfacts-us" || source === "fatsecret") {
    const safeFiber = fiber !== undefined && Number.isFinite(fiber) ? Math.max(0, fiber) : 0;
    return Math.max(0, safeCarbs - safeFiber);
  }
  return safeCarbs;
}

/**
 * Classifies Glycemic Index (0–100) into standard clinical bands:
 * Low (<= 55), Medium (56–69), High (>= 70).
 */
export function classifyGiBand(gi: number): GlycemicBand {
  if (gi <= 55) return "low";
  if (gi < 70) return "medium";
  return "high";
}

/**
 * Classifies single-food or single-meal Glycemic Load into standard clinical bands:
 * Low (<= 10), Medium (10.1–19.9), High (>= 20).
 */
export function classifyFoodGlBand(gl: number): GlycemicBand {
  if (gl <= 10) return "low";
  if (gl < 20) return "medium";
  return "high";
}

/**
 * Classifies total daily Glycemic Load into standard clinical bands:
 * Low (< 80), Medium (80–119.9), High (>= 120).
 */
export function classifyDailyGlBand(gl: number): GlycemicBand {
  if (gl < 80) return "low";
  if (gl < 120) return "medium";
  return "high";
}

/**
 * Computes single-food Glycemic Load: round1((GI * availableCarbs) / 100).
 */
export function computeFoodGlycemicLoad(gi: number, availableCarbs: number): number {
  const safeGi = Number.isFinite(gi) ? Math.max(0, gi) : 0;
  const safeCarbs = Number.isFinite(availableCarbs) ? Math.max(0, availableCarbs) : 0;
  return round1((safeGi * safeCarbs) / 100);
}

/**
 * Validates and rounds a Glycemic Index value into an integer in 0..100, or returns `undefined`.
 */
export function normalizeGlycemicIndex(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
    return undefined;
  }
  return Math.round(value);
}

interface GiPatternRule {
  pattern: RegExp;
  baseGi: number;
  excludeSugarFree?: boolean;
}

const SUGAR_FREE_RE = /\b(sugar free|bez cukru|zero cukru)\b/;

/**
 * Overly broad categories that mix low- and high-GI foods and must never be used as a fallback
 * when the food's own name has no pattern match.
 */
const BROAD_MIXED_CATEGORIES = new Set([
  "pieczywo i zboza",
  "produkty zbozowe",
  "dania gotowe",
  "przekaski",
  "przekaski i napoje",
  "inne",
]);

/**
 * Curated Polish + English food-category GI lookup table (Atkinson et al. 2021 / Polish IŻŻ).
 * Ordered strictly specific-before-general so e.g. beverages/plant milks match ahead of fruits,
 * vegetables, grains, and soy; Polish `pasta` spreads match ahead of Italian pasta; `cheesecake`/
 * `sernik` match ahead of `cheese`/`ser`; `chleb zytni` matches before `chleb`; and `ryz basmati`
 * matches before `ryz`.
 */
const GI_PATTERN_TABLE: ReadonlyArray<GiPatternRule> = [
  // Beverages, juices & plant milks (ahead of fruits, vegetables, grains, and soy)
  { pattern: /\b(napoj ryzow|mleko ryzow|rice milk)/, baseGi: 82 },
  { pattern: /\b(napoj owsian|mleko owsian|oat milk)/, baseGi: 60 },
  { pattern: /\b(napoj sojow|mleko sojow|soy milk|napoj migdal|mleko migdal|almond milk)/, baseGi: 32 },
  {
    pattern:
      /\b(dr pepper|cola|pepsi|sprite|fanta|oranzad|napoj gazow|lemoniad|soda|energy drink|energetyk|izotonik|isoton)/,
    baseGi: 63,
    excludeSugarFree: true,
  },
  { pattern: /\b(sok\b|soki\b|juice|smoothie|nektar\b|nektary\b|nektaru\b)/, baseGi: 52 },
  { pattern: /\b(napoj\b|napoje\b)/, baseGi: 60, excludeSugarFree: true },
  { pattern: /\b(piwo|piwa|beer|lager|ipa\b)/, baseGi: 66 },
  { pattern: /\b(wino\b|wina\b|wine\b)/, baseGi: 15 },

  // Breads & bakery (specific before general)
  { pattern: /\b(pumpernikiel|pumpernickel)\b/, baseGi: 46 },
  {
    pattern: /\b(chleb\w*.*(zytn|razow|pelnoziarn|graham|orkisz|na zakwas)|rye bread|whole\s*grain bread|sourdough)/,
    baseGi: 50,
  },
  { pattern: /\b(bulk\w*.*graham|grahamk|whole\s*wheat roll)/, baseGi: 55 },
  { pattern: /\b(pieczywo chrupkie|wasa|crispbread)\b/, baseGi: 64 },
  { pattern: /\b(tortill\w*.*pelnoziarn|whole\s*wheat tortilla)/, baseGi: 52 },
  { pattern: /\b(tortill\w*|wrap\b|wraps\b|pita\b|lavash\b)/, baseGi: 62 },
  { pattern: /\b(bagietk|baguette)/, baseGi: 85 },
  { pattern: /\b(kajzerk|bulk[aiye]|buleczk|kaiser roll|bread roll|ciabatta|croissant|rogalik)/, baseGi: 73 },
  { pattern: /\b(chleb|pieczywo|tost|toast|bread)/, baseGi: 71 },

  // Grains, cereals, rice, groats & pasta (specific before general; Polish spreads before Italian pasta)
  { pattern: /\b(wafle ryzow|wafel ryzow|rice cake)/, baseGi: 82 },
  { pattern: /\b(platki kukurydz|corn\s*flakes)/, baseGi: 81 },
  { pattern: /\b(platki owsian|owsiank|oatmeal|rolled oats|porridge|oats\b)/, baseGi: 55 },
  { pattern: /\b(musli|muesli|granola)\b/, baseGi: 58 },
  { pattern: /\b(ryz\w*.*(brazow|dziki|czarn|czerwon)|brown rice|wild rice)/, baseGi: 50 },
  { pattern: /\b(ryz\w*.*(basmati|parboiled)|basmati|parboiled rice)/, baseGi: 56 },
  { pattern: /\b(ryz\w*.*jasmin|jasmine rice)/, baseGi: 80 },
  { pattern: /\b(ryz\b|ryzu\b|rice\b)/, baseGi: 73 },
  { pattern: /\b(kasz\w*.*gryczan|gryczan|buckwheat)/, baseGi: 54 },
  { pattern: /\b(kasz\w*.*bulgur|bulgur\b)/, baseGi: 48 },
  { pattern: /\b(kasz\w*.*(peczak|jeczmien)|barley\b|peczak\b)/, baseGi: 35 },
  { pattern: /\b(komos|quinoa)/, baseGi: 53 },
  { pattern: /\b(kasz\w*.*jaglan|millet\b)/, baseGi: 71 },
  { pattern: /\b(kasz\w*.*kuskus|kuskus\b|couscous\b)/, baseGi: 65 },
  { pattern: /\b(kasz\w*.*mann|semolina\b)/, baseGi: 66 },
  // Polish savory spreads ("pasta jajeczna", "pasta z makreli", etc.) BEFORE Italian pasta
  { pattern: /\bpasta\s+(jajeczn|z\s|rybn|makrel|warzywn|kanapkow|twarog)/, baseGi: 25 },
  {
    pattern:
      /\b(makaron\w*.*(pelnoziarn|razow|zytn|soczewic|ciecierzyc|groch)|whole\s*wheat pasta|whole\s*grain pasta)/,
    baseGi: 42,
  },
  { pattern: /\b(makaron\w*.*ryzow|rice noodle)/, baseGi: 58 },
  {
    pattern: /\b(makaron\w*|spaghetti\b|penne\b|fusilli\b|tagliatelle\b|lasagne\b|lasagna\b|pasta\b|noodles\b)/,
    baseGi: 50,
  },
  { pattern: /\b(pierog|klusk|kopytk|gnocchi|dumpling)/, baseGi: 60 },
  { pattern: /\b(nalesnik|pancake|gofr|waffle)/, baseGi: 66 },
  { pattern: /\b(pizza)\b/, baseGi: 60 },

  // Potatoes & starchy vegetables (specific before general)
  { pattern: /\b(frytk|french fries|chipsy|potato chips)/, baseGi: 63 },
  { pattern: /\b(placki ziemniacz|plack\w* ziemniacz)/, baseGi: 65 },
  { pattern: /\b(batat|sweet potato)/, baseGi: 61 },
  { pattern: /\b(ziemniak|kartof|puree|potato)/, baseGi: 78 },
  { pattern: /\b(kukurydz|sweet\s*corn|corn\b)/, baseGi: 54 },
  { pattern: /\b(pestk\w*.*dyni|pumpkin\s*seeds?)/, baseGi: 20 },
  { pattern: /\b(dyni|pumpkin)/, baseGi: 64 },
  { pattern: /\b(burak|beetroot|beets\b)/, baseGi: 64 },
  { pattern: /\b(marchew|carrot)/, baseGi: 35 },

  // Legumes (green beans before dry beans)
  { pattern: /\b(fasolk\w*.*szparag|green beans?\b)/, baseGi: 15 },
  { pattern: /\b(soczewic|lentil)/, baseGi: 32 },
  { pattern: /\b(ciecierzyc|hummus|chickpea)/, baseGi: 28 },
  { pattern: /\b(fasol|kidney bean|black bean|white bean|beans\b)/, baseGi: 30 },
  { pattern: /\b(groch|groszek|green pea|peas\b)/, baseGi: 35 },
  { pattern: /\b(soj[aiye]|sojow|tofu|edamame|tempeh)/, baseGi: 18 },

  // Sweets, chocolate, spreads & pastries (ahead of dairy/fruits/vegetables/nuts)
  { pattern: /\b(czekolad\w*.*gorzk|dark chocolate)/, baseGi: 25 },
  { pattern: /\b(czekolad|chocolate|nutella|krem czekolad)/, baseGi: 45 },
  { pattern: /\b(baton\w*.*protein|protein bar)/, baseGi: 35 },
  { pattern: /\b(sernik|cheesecake)/, baseGi: 55 },
  { pattern: /\b(miod|honey)/, baseGi: 61 },
  {
    pattern:
      /\b(paczek|paczk|donut|doughnut|drozdzowk|muffin|babeczk|ciast|herbatnik|biszkopt|wafel|baton|cake|cookie|biscuit|pastry|brownie)/,
    baseGi: 68,
  },
  { pattern: /\b(dzem|konfitur|marmolad|jam\b|syrop klon|maple syrup)/, baseGi: 58 },
  { pattern: /\b(cukier|sugar|glukoz|glucose|zelk|gummies|cukierk|candy)/, baseGi: 72, excludeSugarFree: true },
  { pattern: /\b(ketchup|sos\w*\s+pomidor|barbecue|bbq\b)/, baseGi: 55 },

  // Dairy (specific before general)
  { pattern: /\b(skyr|twarog|serek wiejski|cottage cheese|quark)/, baseGi: 30 },
  { pattern: /\b(jogurt\w*.*(owoc|slodz|smakow)|fruit yogurt)/, baseGi: 45 },
  { pattern: /\b(jogurt|yogurt|kefir|maslank|buttermilk|mlek|milk\b)/, baseGi: 34 },
  { pattern: /\b(lody|lodow|ice cream)/, baseGi: 57 },
  { pattern: /\b(ser\b|serek|mozzarella|feta|gouda|cheddar|parmezan|parmesan|cheese|smietan)/, baseGi: 27 },

  // Fruits (specific before general)
  { pattern: /\b(arbuz|watermelon)/, baseGi: 76 },
  { pattern: /\b(daktyl|dates\b)/, baseGi: 62 },
  { pattern: /\b(rodzynk|raisin|suszon\w* owoc|dried fruit)/, baseGi: 64 },
  { pattern: /\b(ananas|pineapple)/, baseGi: 59 },
  { pattern: /\b(melon|cantaloupe)/, baseGi: 65 },
  { pattern: /\b(mango)\b/, baseGi: 51 },
  { pattern: /\b(kiwi)\b/, baseGi: 50 },
  { pattern: /\b(banan|banana)/, baseGi: 51 },
  { pattern: /\b(grejpfrut|grapefruit|pomelo)/, baseGi: 25 },
  { pattern: /\b(winogron|grape)/, baseGi: 53 },
  { pattern: /\b(borowk|jagod|blueberr)/, baseGi: 53 },
  { pattern: /\b(truskawk|malin|jezyn|porzeczk|agrest|zurawin|strawberr|raspberr|blackberr|berr)/, baseGi: 35 },
  { pattern: /\b(jablk|apple|gruszk|pear)/, baseGi: 36 },
  { pattern: /\b(pomarancz|mandarynk|klementynk|orange|tangerine|mandarin|clementine)/, baseGi: 43 },
  { pattern: /\b(brzoskwini|nektarynk|morel|sliwk|wisni|czeresni|peach|nectarine|apricot|plum|cherr)/, baseGi: 35 },
  { pattern: /\b(awokado|avocado)/, baseGi: 15 },

  // Non-starchy vegetables
  {
    pattern:
      /\b(pomidor|tomato|ogorek|ogork|cucumber|papryk|pepper|brokul|broccoli|kalafior|cauliflower|szpinak|spinach|salat|lettuce|rukol|cukini|zucchini|baklazan|eggplant|kapust|cabbage|sauerkraut|pieczark|grzyb|mushroom|cebul|onion|por\b|seler|celery|rzodkiew|radish|szparag|asparagus)/,
    baseGi: 15,
  },

  // Nuts & seeds
  {
    pattern:
      /\b(orzech|migdal|nerkowc|pistacj|laskow|ziemne|fistaszk|maslo orzech|peanut|almond|walnut|cashew|hazelnut|pistachio|pestk|slonecznik|siemie|chia|sezam|tahini|seeds\b)/,
    baseGi: 20,
  },
];

const MIN_ESTIMATED_GI = 15;
const MAX_ESTIMATED_GI = 100;

function applyMacroAdjustment(baseGi: number, availCarbs100: number, fiber?: number, sugars?: number): number {
  let delta = 0;

  if (fiber !== undefined && Number.isFinite(fiber) && fiber > 0) {
    const fiberPerCarb = fiber / Math.max(availCarbs100, 1);
    if (fiberPerCarb >= 0.25) {
      delta -= 5;
    } else if (fiberPerCarb >= 0.15) {
      delta -= 3;
    }
  }

  if (sugars !== undefined && Number.isFinite(sugars) && sugars > 0 && availCarbs100 > 0) {
    const sugarShare = Math.min(1, sugars / availCarbs100);
    const lowFiber = fiber === undefined || !Number.isFinite(fiber) || fiber < 2;
    if (lowFiber && baseGi >= 45) {
      if (sugarShare >= 0.8) {
        delta += 6;
      } else if (sugarShare >= 0.6) {
        delta += 4;
      }
    }
  }

  return Math.max(MIN_ESTIMATED_GI, Math.min(MAX_ESTIMATED_GI, Math.round(baseGi + delta)));
}

function isCalorieOnlyQuickAdd(
  source: FoodSource | undefined,
  carbs: number,
  protein: number | undefined,
  fat: number | undefined,
  kcal: number | undefined,
): boolean {
  if (source !== "quick-add") return false;
  const safeCarbs = Number.isFinite(carbs) ? Math.max(0, carbs) : 0;
  const safeProtein = protein !== undefined && Number.isFinite(protein) ? Math.max(0, protein) : 0;
  const safeFat = fat !== undefined && Number.isFinite(fat) ? Math.max(0, fat) : 0;
  const safeKcal = kcal !== undefined && Number.isFinite(kcal) ? Math.max(0, kcal) : 0;
  return safeCarbs === 0 && safeProtein === 0 && safeFat === 0 && safeKcal > 0;
}

function matchGiPattern(normalizedText: string, isSugarFree: boolean): number | null {
  if (!normalizedText) return null;
  for (const rule of GI_PATTERN_TABLE) {
    if (rule.excludeSugarFree && isSugarFree) {
      continue;
    }
    if (rule.pattern.test(normalizedText)) {
      return rule.baseGi;
    }
  }
  return null;
}

/**
 * Resolves a food's intrinsic Glycemic Index (0–100):
 * 1. Explicit `glycemicIndex` (0–100) → exact (`isEstimated: false`).
 * 2. Calorie-only `quick-add` entries (0 macros, >0 kcal) → unresolved (`null`).
 * 3. Negligible available carbs (< 1 g per 100 g) → `{ gi: 0, isEstimated: false }`.
 * 4. Deterministic Polish + English keyword match on food name first, falling back to non-broad
 *    category only when name has no match, with bounded sugar/fiber adjustment (`isEstimated: true`).
 * 5. Returns `null` when no reliable match exists.
 */
export function estimateFoodGlycemicIndex(input: GlycemicIndexEstimateInput): GlycemicIndexEstimate | null {
  const explicitGi = normalizeGlycemicIndex(input.glycemicIndex);
  if (explicitGi !== undefined) {
    return { gi: explicitGi, isEstimated: false };
  }

  if (
    isCalorieOnlyQuickAdd(
      input.source,
      input.per100g.carbs,
      input.per100g.protein,
      input.per100g.fat,
      input.per100g.kcal,
    )
  ) {
    return null;
  }

  const availCarbs100 = computeAvailableCarbs(input.per100g.carbs, input.per100g.fiber, input.source);
  if (availCarbs100 < 1) {
    return { gi: 0, isEstimated: false };
  }

  const normalizedName = normalizePolish(input.name);
  const nameIsSugarFree = SUGAR_FREE_RE.test(normalizedName);
  let baseGi = matchGiPattern(normalizedName, nameIsSugarFree);

  if (baseGi === null && input.category) {
    const normalizedCategory = normalizePolish(input.category);
    if (normalizedCategory && !BROAD_MIXED_CATEGORIES.has(normalizedCategory)) {
      const categoryIsSugarFree = nameIsSugarFree || SUGAR_FREE_RE.test(normalizedCategory);
      baseGi = matchGiPattern(normalizedCategory, categoryIsSugarFree);
    }
  }

  if (baseGi === null) {
    return null;
  }

  const gi = applyMacroAdjustment(baseGi, availCarbs100, input.per100g.fiber, input.per100g.sugars);
  return { gi, isEstimated: true };
}

/**
 * Resolves a logged meal item's GI (0–100) by checking explicit GI, rejecting macro-less
 * calorie-only `quick-add` entries, and scaling portion macros to per-100g for pattern estimation.
 */
export function resolveMealItemGi(item: GlycemicMealItemInput, availableCarbs?: number): GlycemicIndexEstimate | null {
  const explicitGi = normalizeGlycemicIndex(item.glycemicIndex);
  if (explicitGi !== undefined) {
    return { gi: explicitGi, isEstimated: false };
  }

  if (isCalorieOnlyQuickAdd(item.source, item.carbs, item.protein, item.fat, item.kcal)) {
    return null;
  }

  if (item.totalGrams > 0 && Number.isFinite(item.totalGrams)) {
    const scale = 100 / item.totalGrams;
    const per100g: GlycemicIndexEstimateInput["per100g"] = {
      carbs: Math.max(0, item.carbs) * scale,
      ...(item.fiber !== undefined ? { fiber: Math.max(0, item.fiber) * scale } : {}),
      ...(item.sugars !== undefined ? { sugars: Math.max(0, item.sugars) * scale } : {}),
      ...(item.kcal !== undefined ? { kcal: Math.max(0, item.kcal) * scale } : {}),
      ...(item.protein !== undefined ? { protein: Math.max(0, item.protein) * scale } : {}),
      ...(item.fat !== undefined ? { fat: Math.max(0, item.fat) * scale } : {}),
    };
    return estimateFoodGlycemicIndex({
      name: item.name,
      category: item.category,
      per100g,
      source: item.source,
    });
  }

  const resolvedAvailableCarbs = availableCarbs ?? computeAvailableCarbs(item.carbs, item.fiber, item.source);
  if (resolvedAvailableCarbs < 1) {
    return { gi: 0, isEstimated: false };
  }
  return null;
}

/**
 * Computes Wolever & Jenkins carb-weighted Meal GI and summed Meal GL across items.
 */
export function computeMealGlycemicSummary(items: ReadonlyArray<GlycemicMealItemInput>): MealGlycemicSummary | null {
  if (items.length === 0) return null;

  let totalAvailableCarbs = 0;
  let coveredAvailableCarbs = 0;
  let weightedGiSum = 0;
  let totalGl = 0;
  let isEstimated = false;
  let resolvedCount = 0;
  let hasUnresolvedCalorieOnlyQuickAdd = false;

  const intermediate = items.map((item) => {
    const availableCarbs = computeAvailableCarbs(item.carbs, item.fiber, item.source);
    const resolved = resolveMealItemGi(item, availableCarbs);
    totalAvailableCarbs += availableCarbs;

    if (resolved !== null) {
      resolvedCount += 1;
      const gl = computeFoodGlycemicLoad(resolved.gi, availableCarbs);
      coveredAvailableCarbs += availableCarbs;
      weightedGiSum += resolved.gi * availableCarbs;
      totalGl += gl;
      if (availableCarbs >= 1 && resolved.isEstimated) {
        isEstimated = true;
      }
      return {
        item,
        availableCarbs,
        gi: resolved.gi,
        gl,
        isEstimated: resolved.isEstimated,
      };
    }

    if (isCalorieOnlyQuickAdd(item.source, item.carbs, item.protein, item.fat, item.kcal)) {
      hasUnresolvedCalorieOnlyQuickAdd = true;
      isEstimated = true;
    } else if (availableCarbs >= 1) {
      isEstimated = true;
    }
    return {
      item,
      availableCarbs,
      gi: null,
      gl: null,
      isEstimated: false,
    };
  });

  if (resolvedCount === 0) {
    return null;
  }

  if (totalAvailableCarbs >= 1 && coveredAvailableCarbs < 1) {
    return null;
  }

  const breakdown: MealGlycemicItemBreakdown[] = intermediate.map((row) => ({
    name: row.item.name,
    totalGrams: row.item.totalGrams,
    availableCarbs: round1(row.availableCarbs),
    gi: row.gi,
    gl: row.gl,
    giBand: row.gi !== null ? classifyGiBand(row.gi) : null,
    glBand: row.gl !== null ? classifyFoodGlBand(row.gl) : null,
    isEstimated: row.isEstimated,
    carbSharePct:
      totalAvailableCarbs > 0
        ? Math.min(100, Math.max(0, Math.round((row.availableCarbs / totalAvailableCarbs) * 100)))
        : 0,
  }));

  if (totalAvailableCarbs < 1) {
    return {
      mealGI: 0,
      mealGL: 0,
      giBand: "low",
      glBand: "low",
      totalAvailableCarbs: round1(totalAvailableCarbs),
      coveredAvailableCarbs: round1(totalAvailableCarbs),
      carbCoveragePct: 100,
      isEstimated: hasUnresolvedCalorieOnlyQuickAdd,
      items: breakdown,
    };
  }

  const mealGI = Math.min(100, Math.max(0, Math.round(weightedGiSum / coveredAvailableCarbs)));
  const mealGL = round1(totalGl);
  const carbCoveragePct = Math.min(100, Math.max(0, Math.round((coveredAvailableCarbs / totalAvailableCarbs) * 100)));

  return {
    mealGI,
    mealGL,
    giBand: classifyGiBand(mealGI),
    glBand: classifyFoodGlBand(mealGL),
    totalAvailableCarbs: round1(totalAvailableCarbs),
    coveredAvailableCarbs: round1(coveredAvailableCarbs),
    carbCoveragePct,
    isEstimated,
    items: breakdown,
  };
}

/**
 * Aggregates daily Glycemic Load across all items logged in a day.
 */
export function computeDailyGlycemicSummary(items: ReadonlyArray<GlycemicMealItemInput>): DailyGlycemicSummary | null {
  const mealSummary = computeMealGlycemicSummary(items);
  if (!mealSummary) return null;

  return {
    dailyGL: mealSummary.mealGL,
    glBand: classifyDailyGlBand(mealSummary.mealGL),
    totalAvailableCarbs: mealSummary.totalAvailableCarbs,
    coveredAvailableCarbs: mealSummary.coveredAvailableCarbs,
    carbCoveragePct: mealSummary.carbCoveragePct,
    isEstimated: mealSummary.isEstimated,
  };
}
