import { LABEL_EXTENDED_NUTRIENT_KEYS } from "./nutrition";
import { DEFAULT_NUTRI_SCORE_SYSTEM, type NutriScoreGrade, type NutriScoreSystem } from "./schemas";

/** Numeric quality rank for Nutri-Score grades (`E = 0` lowest through `A = 4` highest). */
export const NUTRI_SCORE_GRADE_RANK: Readonly<Record<NutriScoreGrade, number>> = {
  E: 0,
  D: 1,
  C: 2,
  B: 3,
  A: 4,
};

export type OptionalNutriScoreNutrient = (typeof LABEL_EXTENDED_NUTRIENT_KEYS)[number];

export type MealNutriScoreInput = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  totalGrams: number;
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  partialNutrients?: ReadonlyArray<OptionalNutriScoreNutrient>;
};

export type NutriScorePillar = {
  key: string;
  label: string;
  valueLabel: string;
  points: number;
  maxPoints: number;
  polarity: "positive" | "negative" | "balance";
};

export type MealNutriScoreResult = {
  grade: NutriScoreGrade;
  score: number;
  maxScore: number;
  system: Exclude<NutriScoreSystem, "off">;
  isEstimated: boolean;
  missingNutrients: OptionalNutriScoreNutrient[];
  pillars: NutriScorePillar[];
};

const ENERGY_KJ_THRESHOLDS = [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350] as const;
const SAT_FAT_THRESHOLDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const SUGARS_THRESHOLDS = [3.4, 6.8, 10, 14, 17, 20, 24, 27, 31, 34, 37, 41, 44, 48, 51] as const;
const SALT_THRESHOLDS = [
  0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0, 3.2, 3.4, 3.6, 3.8, 4.0,
] as const;
const FIBER_THRESHOLDS = [3.0, 4.1, 5.2, 6.3, 7.4] as const;
const PROTEIN_THRESHOLDS = [2.4, 4.8, 7.2, 9.6, 12, 14, 17] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function safeNonNeg(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function isKnownNumber(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value);
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function thresholdPoints(value: number, thresholds: readonly number[]): number {
  let pts = 0;
  for (const t of thresholds) {
    if (value > t) {
      pts += 1;
    } else {
      break;
    }
  }
  return pts;
}

function gradeFromSatietyScore(score: number, capAtB: boolean): NutriScoreGrade {
  if (score >= 80) return capAtB ? "B" : "A";
  if (score >= 65) return "B";
  if (score >= 45) return "C";
  if (score >= 25) return "D";
  return "E";
}

function gradeFromNutriScore2023(score: number): NutriScoreGrade {
  if (score <= 0) return "A";
  if (score <= 2) return "B";
  if (score <= 10) return "C";
  if (score <= 18) return "D";
  return "E";
}

export function aggregateMealNutriScoreInput(items: ReadonlyArray<MealNutriScoreInput>): MealNutriScoreInput {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let totalGrams = 0;
  const totals: Record<OptionalNutriScoreNutrient, number> = {
    fiber: 0,
    sugars: 0,
    saturatedFat: 0,
    salt: 0,
  };
  const hasAny: Record<OptionalNutriScoreNutrient, boolean> = {
    fiber: false,
    sugars: false,
    saturatedFat: false,
    salt: false,
  };
  const missingOnCaloricItem: Record<OptionalNutriScoreNutrient, boolean> = {
    fiber: false,
    sugars: false,
    saturatedFat: false,
    salt: false,
  };
  const nestedPartial: Record<OptionalNutriScoreNutrient, boolean> = {
    fiber: false,
    sugars: false,
    saturatedFat: false,
    salt: false,
  };

  for (const item of items) {
    const itemKcal = safeNonNeg(item.kcal);
    kcal += itemKcal;
    protein += safeNonNeg(item.protein);
    fat += safeNonNeg(item.fat);
    carbs += safeNonNeg(item.carbs);
    totalGrams += safeNonNeg(item.totalGrams);

    for (const key of LABEL_EXTENDED_NUTRIENT_KEYS) {
      const value = item[key];
      if (isKnownNumber(value)) {
        totals[key] += Math.max(0, value);
        hasAny[key] = true;
      } else if (itemKcal > 0) {
        missingOnCaloricItem[key] = true;
      }
      if (item.partialNutrients?.includes(key)) {
        nestedPartial[key] = true;
      }
    }
  }

  const result: MealNutriScoreInput = {
    kcal,
    protein,
    fat,
    carbs,
    totalGrams,
  };
  const partialNutrients: OptionalNutriScoreNutrient[] = [];
  for (const key of LABEL_EXTENDED_NUTRIENT_KEYS) {
    if (hasAny[key]) {
      result[key] = totals[key];
      if (missingOnCaloricItem[key] || nestedPartial[key]) {
        partialNutrients.push(key);
      }
    }
  }
  if (partialNutrients.length > 0) {
    result.partialNutrients = partialNutrients;
  }
  return result;
}

function computeSatietyScore(input: MealNutriScoreInput): MealNutriScoreResult {
  const kcal = input.kcal;
  const totalGrams = input.totalGrams;
  const protein = safeNonNeg(input.protein);
  const fat = safeNonNeg(input.fat);
  const carbs = safeNonNeg(input.carbs);

  const fiberKnown = isKnownNumber(input.fiber);
  const fiber = isKnownNumber(input.fiber) ? Math.max(0, input.fiber) : 0;
  const sugarsKnown = isKnownNumber(input.sugars);
  const sugars = isKnownNumber(input.sugars) ? Math.max(0, input.sugars) : 0;

  const proteinPer100Kcal = (protein * 100) / kcal;
  const proteinPts = clamp((proteinPer100Kcal / 8.0) * 40, 0, 40);

  const fiberPer100Kcal = fiberKnown ? (fiber * 100) / kcal : 0;
  const fiberPts = fiberKnown ? clamp((fiberPer100Kcal / 2.5) * 30, 0, 30) : 0;

  const kcalPer100g = (kcal / totalGrams) * 100;
  const densityPts = clamp(((360 - kcalPer100g) / 240) * 20, 0, 20);

  const fatPct = ((fat * 9) / kcal) * 100;
  const carbsPct = ((carbs * 4) / kcal) * 100;
  const sugarsPct = sugarsKnown ? ((sugars * 4) / kcal) * 100 : 0;

  let balancePts: number;
  if (fatPct >= 15 && fatPct <= 35) {
    balancePts = 10;
  } else if (fatPct < 15) {
    balancePts = 8 + (fatPct / 15) * 2;
  } else if (fatPct <= 55) {
    balancePts = ((55 - fatPct) / 20) * 10;
  } else {
    const highFatPenalty = Math.min(10, (fatPct - 55) / 3);
    balancePts = fiberKnown && fiberPer100Kcal >= 1.5 ? -highFatPenalty / 2 : -highFatPenalty;
  }

  const refinedCarbPenalty =
    (fiberKnown &&
      fiberPer100Kcal < 0.8 &&
      ((carbsPct > 65 && proteinPer100Kcal < 3.0) || (sugarsKnown && sugarsPct > 25))) ||
    (!fiberKnown && sugarsKnown && sugarsPct > 25 && proteinPer100Kcal < 3.0);

  if (refinedCarbPenalty) {
    balancePts -= 10;
  }

  balancePts = clamp(balancePts, -15, 10);

  const fiberPartial = fiberKnown && Boolean(input.partialNutrients?.includes("fiber"));
  let score: number;
  let isEstimated = false;
  const missingNutrients: OptionalNutriScoreNutrient[] = [];

  if (fiberKnown) {
    score = clamp(Math.round(proteinPts + fiberPts + densityPts + balancePts), 0, 100);
    if (fiberPartial) {
      isEstimated = true;
      missingNutrients.push("fiber");
    }
  } else {
    const raw = proteinPts + densityPts + balancePts;
    score = clamp(Math.round((raw / 70) * 100), 0, 100);
    isEstimated = true;
    missingNutrients.push("fiber");
  }

  const grade = gradeFromSatietyScore(score, !fiberKnown);

  const pillars: NutriScorePillar[] = [
    {
      key: "protein",
      label: "Protein density",
      valueLabel: `${proteinPer100Kcal.toFixed(1)} g/100 kcal`,
      points: Math.round(proteinPts),
      maxPoints: 40,
      polarity: "positive",
    },
    {
      key: "fiber",
      label: "Fiber density",
      valueLabel: fiberKnown ? `${fiberPer100Kcal.toFixed(1)} g/100 kcal` : "Unknown",
      points: Math.round(fiberPts),
      maxPoints: 30,
      polarity: "positive",
    },
    {
      key: "density",
      label: "Energy density",
      valueLabel: `${Math.round(kcalPer100g)} kcal/100 g`,
      points: Math.round(densityPts),
      maxPoints: 20,
      polarity: "positive",
    },
    {
      key: "balance",
      label: "Macro balance",
      valueLabel: `${Math.round(fatPct)}% fat`,
      points: Math.round(balancePts),
      maxPoints: 10,
      polarity: "balance",
    },
  ];

  return {
    grade,
    score,
    maxScore: 100,
    system: "satiety",
    isEstimated,
    missingNutrients,
    pillars,
  };
}

function computeNutriScore2023(input: MealNutriScoreInput): MealNutriScoreResult {
  const kcal = input.kcal;
  const totalGrams = input.totalGrams;
  const protein = safeNonNeg(input.protein);

  const fiberKnown = isKnownNumber(input.fiber);
  const sugarsKnown = isKnownNumber(input.sugars);
  const satFatKnown = isKnownNumber(input.saturatedFat);
  const saltKnown = isKnownNumber(input.salt);

  const partialSet = new Set(input.partialNutrients ?? []);
  const missingNutrients: OptionalNutriScoreNutrient[] = [];
  if (!fiberKnown || partialSet.has("fiber")) missingNutrients.push("fiber");
  if (!sugarsKnown || partialSet.has("sugars")) missingNutrients.push("sugars");
  if (!satFatKnown || partialSet.has("saturatedFat")) missingNutrients.push("saturatedFat");
  if (!saltKnown || partialSet.has("salt")) missingNutrients.push("salt");

  const fiber = isKnownNumber(input.fiber) ? Math.max(0, input.fiber) : 0;
  const sugars = isKnownNumber(input.sugars) ? Math.max(0, input.sugars) : 0;
  const saturatedFat = isKnownNumber(input.saturatedFat) ? Math.max(0, input.saturatedFat) : 0;
  const salt = isKnownNumber(input.salt) ? Math.max(0, input.salt) : 0;

  const per100gFactor = 100 / totalGrams;
  const kcalPer100g = kcal * per100gFactor;
  const energyKj100g = round6(kcalPer100g * 4.184);
  const satFat100g = round6(saturatedFat * per100gFactor);
  const sugars100g = round6(sugars * per100gFactor);
  const salt100g = round6(salt * per100gFactor);
  const fiber100g = round6(fiber * per100gFactor);
  const protein100g = round6(protein * per100gFactor);

  const energyPts = thresholdPoints(energyKj100g, ENERGY_KJ_THRESHOLDS);
  const satFatPts = thresholdPoints(satFat100g, SAT_FAT_THRESHOLDS);
  const sugarsPts = thresholdPoints(sugars100g, SUGARS_THRESHOLDS);
  const saltPts = thresholdPoints(salt100g, SALT_THRESHOLDS);
  const negativePts = energyPts + satFatPts + sugarsPts + saltPts;

  const fiberPts = thresholdPoints(fiber100g, FIBER_THRESHOLDS);
  const proteinCapped = negativePts >= 11;
  const proteinPts = proteinCapped ? 0 : thresholdPoints(protein100g, PROTEIN_THRESHOLDS);
  const positivePts = fiberPts + proteinPts;

  const score = negativePts - positivePts;
  const grade = gradeFromNutriScore2023(score);

  const pillars: NutriScorePillar[] = [
    {
      key: "energy",
      label: "Energy",
      valueLabel: `${Math.round(energyKj100g)} kJ/100 g`,
      points: energyPts,
      maxPoints: 10,
      polarity: "negative",
    },
    {
      key: "saturatedFat",
      label: "Saturated fat",
      valueLabel: satFatKnown ? `${satFat100g.toFixed(1)} g/100 g` : "Unknown",
      points: satFatPts,
      maxPoints: 10,
      polarity: "negative",
    },
    {
      key: "sugars",
      label: "Sugars",
      valueLabel: sugarsKnown ? `${sugars100g.toFixed(1)} g/100 g` : "Unknown",
      points: sugarsPts,
      maxPoints: 15,
      polarity: "negative",
    },
    {
      key: "salt",
      label: "Salt",
      valueLabel: saltKnown ? `${salt100g.toFixed(2)} g/100 g` : "Unknown",
      points: saltPts,
      maxPoints: 20,
      polarity: "negative",
    },
    {
      key: "fiber",
      label: "Fiber",
      valueLabel: fiberKnown ? `${fiber100g.toFixed(1)} g/100 g` : "Unknown",
      points: fiberPts,
      maxPoints: 5,
      polarity: "positive",
    },
    {
      key: "protein",
      label: "Protein",
      valueLabel: proteinCapped ? `${protein100g.toFixed(1)} g/100 g (capped)` : `${protein100g.toFixed(1)} g/100 g`,
      points: proteinPts,
      maxPoints: 7,
      polarity: "positive",
    },
  ];

  return {
    grade,
    score,
    maxScore: 55,
    system: "nutriscore-2023",
    isEstimated: missingNutrients.length > 0,
    missingNutrients,
    pillars,
  };
}

export function computeMealNutriScore(
  input: MealNutriScoreInput,
  system: NutriScoreSystem = DEFAULT_NUTRI_SCORE_SYSTEM,
): MealNutriScoreResult | null {
  if (system === "off") {
    return null;
  }
  if (!Number.isFinite(input.kcal) || input.kcal <= 0) {
    return null;
  }
  if (!Number.isFinite(input.totalGrams) || input.totalGrams <= 0) {
    return null;
  }

  switch (system) {
    case "satiety":
      return computeSatietyScore(input);
    case "nutriscore-2023":
      return computeNutriScore2023(input);
  }
}
