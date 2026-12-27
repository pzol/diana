import { z } from "zod";
import { computeAvailableCarbs, normalizeGlycemicIndex } from "./glycemicIndex";
import { roundKcal, roundMacro } from "./nutrition";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import { FoodSourceSchema, GlycemicIndexSchema, MacrosSchema } from "./schemas";
import type { FoodItem, FoodSource, Macros, ServingOption } from "./schemas";

// ---------------------------------------------------------------------------
// Schemas & Types
// ---------------------------------------------------------------------------

export const RecipeKindSchema = z.enum(["standard", "bakers"]);
export type RecipeKind = z.infer<typeof RecipeKindSchema>;

export const RecipeIngredientSchema = z.object({
  id: z.string().min(1),
  foodId: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1).optional(),
  source: FoodSourceSchema,
  per100g: MacrosSchema,
  glycemicIndex: GlycemicIndexSchema.optional(),
  grams: z.number().positive(),
  servingLabel: z.string().min(1).optional(),
  servingGrams: z.number().positive().optional(),
  amount: z.number().positive().optional(),
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

export const YeastTypeSchema = z.enum(["idy", "ady", "fresh", "none"]);
export type YeastType = z.infer<typeof YeastTypeSchema>;

export const PrefermentTypeSchema = z.enum(["none", "poolish", "biga", "levain"]);
export type PrefermentType = z.infer<typeof PrefermentTypeSchema>;

export const BakersFlourItemSchema = z.object({
  id: z.string().min(1),
  foodId: z.string().min(1),
  name: z.string().min(1),
  per100g: MacrosSchema,
  glycemicIndex: GlycemicIndexSchema.optional(),
  pct: z.number().positive().max(100),
});
export type BakersFlourItem = z.infer<typeof BakersFlourItemSchema>;

export const BakersAddInSchema = z.object({
  id: z.string().min(1),
  foodId: z.string().min(1),
  name: z.string().min(1),
  per100g: MacrosSchema,
  glycemicIndex: GlycemicIndexSchema.optional(),
  pct: z.number().min(0).max(100),
});
export type BakersAddIn = z.infer<typeof BakersAddInSchema>;

export const PrefermentConfigSchema = z.object({
  type: PrefermentTypeSchema,
  flourPctOfTotal: z.number().min(0).max(100),
  hydrationPct: z.number().min(30).max(150),
  yeastSharePct: z.number().min(0).max(100).default(100),
});
export type PrefermentConfig = z.infer<typeof PrefermentConfigSchema>;

export const BakersToppingsScopeSchema = z.enum(["per-unit", "whole-batch"]);
export type BakersToppingsScope = z.infer<typeof BakersToppingsScopeSchema>;

export const BakersConfigSchema = z.object({
  unitCount: z.number().positive(),
  unitWeightGrams: z.number().positive(),
  unitLabel: z.string().min(1),
  slicesPerUnit: z.number().int().positive().optional(),
  flours: z.array(BakersFlourItemSchema).min(1),
  hydrationPct: z.number().min(0).max(150),
  saltPct: z.number().min(0).max(10),
  yeastPct: z.number().min(0).max(20),
  yeastType: YeastTypeSchema,
  oilPct: z.number().min(0).max(30).optional(),
  sugarPct: z.number().min(0).max(30).optional(),
  otherDoughIngredients: z.array(BakersAddInSchema).optional(),
  preferment: PrefermentConfigSchema,
  bakeLossPct: z.number().min(0).max(50).optional(),
  toppings: z.array(RecipeIngredientSchema).optional(),
  toppingsScope: BakersToppingsScopeSchema.optional(),
});
export type BakersConfig = z.infer<typeof BakersConfigSchema>;

export const StandardRecipeSchema = z.object({
  kind: z.literal("standard"),
  id: z.string().min(1),
  name: z.string().min(1),
  notes: z.string().optional(),
  ingredients: z.array(RecipeIngredientSchema).min(1),
  servingsCount: z.number().positive(),
  servingLabel: z.string().min(1),
  cookedWeightGrams: z.number().positive().optional(),
  updatedAt: z.string().min(1),
});
export type StandardRecipe = z.infer<typeof StandardRecipeSchema>;

export const BakersRecipeSchema = z.object({
  kind: z.literal("bakers"),
  id: z.string().min(1),
  name: z.string().min(1),
  notes: z.string().optional(),
  bakers: BakersConfigSchema,
  cookedWeightGrams: z.number().positive().optional(),
  updatedAt: z.string().min(1),
});
export type BakersRecipe = z.infer<typeof BakersRecipeSchema>;

export const RecipeSchema = z.discriminatedUnion("kind", [StandardRecipeSchema, BakersRecipeSchema]);
export type Recipe = z.infer<typeof RecipeSchema>;

// ---------------------------------------------------------------------------
// Internal Nutrition Accumulation Helpers
// ---------------------------------------------------------------------------

type RawMacros = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  alcohol?: number;
};

const ZERO_MACROS: Macros = { kcal: 0, protein: 0, fat: 0, carbs: 0 };

export const BAKERS_DEFAULT_SALT_PER_100G: Macros = { kcal: 0, protein: 0, fat: 0, carbs: 0, salt: 100 };
export const BAKERS_DEFAULT_OIL_PER_100G: Macros = {
  kcal: 884,
  protein: 0,
  fat: 100,
  carbs: 0,
  fiber: 0,
  sugars: 0,
  saturatedFat: 13.8,
  salt: 0,
};
export const BAKERS_DEFAULT_SUGAR_PER_100G: Macros = {
  kcal: 387,
  protein: 0,
  fat: 0,
  carbs: 100,
  fiber: 0,
  sugars: 100,
  saturatedFat: 0,
  salt: 0,
};
const DRY_YEAST_PER_100G: Macros = {
  kcal: 325,
  protein: 40.4,
  fat: 7.6,
  carbs: 14.3,
  fiber: 26.9,
  sugars: 0,
  saturatedFat: 1,
  salt: 0.13,
};
const FRESH_YEAST_PER_100G: Macros = {
  kcal: 105,
  protein: 8.4,
  fat: 1.9,
  carbs: 11.1,
  fiber: 7,
  sugars: 0,
  saturatedFat: 0.3,
  salt: 0.08,
};
export const BAKERS_DEFAULT_YEAST_PER_100G: Record<Exclude<YeastType, "none">, Macros> = {
  idy: DRY_YEAST_PER_100G,
  ady: DRY_YEAST_PER_100G,
  fresh: FRESH_YEAST_PER_100G,
};

function accumulateRawMacros(items: ReadonlyArray<{ per100g: Macros; grams: number }>): RawMacros {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;
  let sugars = 0;
  let saturatedFat = 0;
  let salt = 0;
  let alcohol = 0;
  let hasFiber = false;
  let hasSugars = false;
  let hasSaturatedFat = false;
  let hasSalt = false;
  let hasAlcohol = false;

  for (const { per100g, grams } of items) {
    const factor = Math.max(0, grams) / 100;
    kcal += per100g.kcal * factor;
    protein += per100g.protein * factor;
    fat += per100g.fat * factor;
    carbs += per100g.carbs * factor;
    if (per100g.fiber !== undefined) {
      fiber += per100g.fiber * factor;
      hasFiber = true;
    }
    if (per100g.sugars !== undefined) {
      sugars += per100g.sugars * factor;
      hasSugars = true;
    }
    if (per100g.saturatedFat !== undefined) {
      saturatedFat += per100g.saturatedFat * factor;
      hasSaturatedFat = true;
    }
    if (per100g.salt !== undefined) {
      salt += per100g.salt * factor;
      hasSalt = true;
    }
    if (per100g.alcohol !== undefined) {
      alcohol += per100g.alcohol * factor;
      hasAlcohol = true;
    }
  }

  const out: RawMacros = { kcal, protein, fat, carbs };
  if (hasFiber) out.fiber = fiber;
  if (hasSugars) out.sugars = sugars;
  if (hasSaturatedFat) out.saturatedFat = saturatedFat;
  if (hasSalt) out.salt = salt;
  if (hasAlcohol) out.alcohol = alcohol;
  return out;
}

function scaleRawMacros(raw: RawMacros, numerator: number, denominator = 1): RawMacros {
  const valid = Number.isFinite(numerator) && numerator > 0 && Number.isFinite(denominator) && denominator > 0;
  const apply = (val: number): number => (valid ? (val * numerator) / denominator : 0);
  const out: RawMacros = {
    kcal: apply(raw.kcal),
    protein: apply(raw.protein),
    fat: apply(raw.fat),
    carbs: apply(raw.carbs),
  };
  if (raw.fiber !== undefined) out.fiber = apply(raw.fiber);
  if (raw.sugars !== undefined) out.sugars = apply(raw.sugars);
  if (raw.saturatedFat !== undefined) out.saturatedFat = apply(raw.saturatedFat);
  if (raw.salt !== undefined) out.salt = apply(raw.salt);
  if (raw.alcohol !== undefined) out.alcohol = apply(raw.alcohol);
  return out;
}

function addRawMacros(a: RawMacros, b: RawMacros): RawMacros {
  const out: RawMacros = {
    kcal: a.kcal + b.kcal,
    protein: a.protein + b.protein,
    fat: a.fat + b.fat,
    carbs: a.carbs + b.carbs,
  };
  if (a.fiber !== undefined || b.fiber !== undefined) {
    out.fiber = (a.fiber ?? 0) + (b.fiber ?? 0);
  }
  if (a.sugars !== undefined || b.sugars !== undefined) {
    out.sugars = (a.sugars ?? 0) + (b.sugars ?? 0);
  }
  if (a.saturatedFat !== undefined || b.saturatedFat !== undefined) {
    out.saturatedFat = (a.saturatedFat ?? 0) + (b.saturatedFat ?? 0);
  }
  if (a.salt !== undefined || b.salt !== undefined) {
    out.salt = (a.salt ?? 0) + (b.salt ?? 0);
  }
  if (a.alcohol !== undefined || b.alcohol !== undefined) {
    out.alcohol = (a.alcohol ?? 0) + (b.alcohol ?? 0);
  }
  return out;
}

function roundMacroClean(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10 + 1e-9) / 10;
}

function roundSaltClean(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100 + 1e-9) / 100;
}

function roundMacros(raw: RawMacros): Macros {
  const out: Macros = {
    kcal: roundKcal(raw.kcal + 1e-9),
    protein: roundMacroClean(raw.protein),
    fat: roundMacroClean(raw.fat),
    carbs: roundMacroClean(raw.carbs),
  };
  if (raw.fiber !== undefined) out.fiber = roundMacroClean(raw.fiber);
  if (raw.sugars !== undefined) out.sugars = roundMacroClean(raw.sugars);
  if (raw.saturatedFat !== undefined) out.saturatedFat = roundMacroClean(raw.saturatedFat);
  if (raw.salt !== undefined) out.salt = roundSaltClean(raw.salt);
  if (raw.alcohol !== undefined) out.alcohol = roundMacroClean(raw.alcohol);
  return out;
}

function roundWeight(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10) / 10;
}

// ---------------------------------------------------------------------------
// Yeast Conversion
// ---------------------------------------------------------------------------

/** Equivalent grams per 1 g Instant Dry Yeast (IDY): 1 g IDY = 1.25 g ADY = 3.0 g Fresh. */
const YEAST_RATIO_TO_IDY: Record<Exclude<YeastType, "none">, number> = {
  idy: 1,
  ady: 1.25,
  fresh: 3,
};

export function convertYeastGrams(
  grams: number,
  from: Exclude<YeastType, "none">,
  to: Exclude<YeastType, "none">,
): number {
  const safeGrams = Number.isFinite(grams) && grams > 0 ? grams : 0;
  if (from === to) return safeGrams;
  const idyGrams = safeGrams / YEAST_RATIO_TO_IDY[from];
  return idyGrams * YEAST_RATIO_TO_IDY[to];
}

// ---------------------------------------------------------------------------
// Baker's Mode Dough & Preferment Math
// ---------------------------------------------------------------------------

export type BakersDoughOverrides = {
  unitCount?: number;
  unitWeightGrams?: number;
  totalFlourGrams?: number;
  yeastType?: YeastType;
  preferment?: Partial<PrefermentConfig>;
};

export type BakersStageFlour = {
  id: string;
  name: string;
  grams: number;
  pct: number;
};

export type BakersStageAddIn = {
  id: string;
  name: string;
  grams: number;
  pct: number;
};

export type BakersPrefermentStage = {
  enabled: boolean;
  type: PrefermentType;
  totalGrams: number;
  flours: BakersStageFlour[];
  waterGrams: number;
  yeastGrams: number;
};

export type BakersFinalDoughStage = {
  totalGrams: number;
  flours: BakersStageFlour[];
  waterGrams: number;
  saltGrams: number;
  yeastGrams: number;
  oilGrams: number;
  sugarGrams: number;
  otherIngredients: BakersStageAddIn[];
  prefermentGrams: number;
};

export type BakersToppingBatchItem = {
  id: string;
  foodId: string;
  name: string;
  per100g: Macros;
  glycemicIndex?: number;
  source: FoodSource;
  perUnitGrams: number;
  batchGrams: number;
};

export type BakersMacrosPair = {
  batch: Macros;
  perUnit: Macros;
};

export type BakersDoughComputation = {
  totalDoughGrams: number;
  totalFlourGrams: number;
  totalWaterGrams: number;
  saltGrams: number;
  yeastGrams: number;
  oilGrams: number;
  sugarGrams: number;
  unitCount: number;
  unitWeightGrams: number;
  bakedDoughWeightGrams: number;
  bakedUnitWeightGrams: number;
  prefermentStage: BakersPrefermentStage;
  finalDoughStage: BakersFinalDoughStage;
  toppingsBatch: BakersToppingBatchItem[];
  doughMacros: BakersMacrosPair;
  fullMacros: BakersMacrosPair;
};

type BakersDoughInternal = BakersDoughComputation & {
  rawDoughBatch: RawMacros;
  rawFullBatch: RawMacros;
  toppingsTotalGrams: number;
};

function computeBakersDoughInternal(bakers: BakersConfig, overrides?: BakersDoughOverrides): BakersDoughInternal {
  const effectiveYeastType: YeastType = overrides?.yeastType ?? bakers.yeastType;
  let effectiveYeastPct = bakers.yeastPct;
  if (effectiveYeastType === "none") {
    effectiveYeastPct = 0;
  } else if (bakers.yeastType !== "none" && effectiveYeastType !== bakers.yeastType) {
    effectiveYeastPct = convertYeastGrams(bakers.yeastPct, bakers.yeastType, effectiveYeastType);
  }

  const oilPct = bakers.oilPct ?? 0;
  const sugarPct = bakers.sugarPct ?? 0;
  const otherAddIns = bakers.otherDoughIngredients ?? [];
  const otherPctSum = otherAddIns.reduce((sum, item) => sum + item.pct, 0);

  const totalPct = 100 + bakers.hydrationPct + bakers.saltPct + effectiveYeastPct + oilPct + sugarPct + otherPctSum;

  let unitCount = overrides?.unitCount ?? bakers.unitCount;
  let unitWeightGrams = overrides?.unitWeightGrams ?? bakers.unitWeightGrams;
  let totalFlourGrams: number;
  let totalDoughGrams: number;

  if (
    overrides?.totalFlourGrams !== undefined &&
    Number.isFinite(overrides.totalFlourGrams) &&
    overrides.totalFlourGrams > 0
  ) {
    totalFlourGrams = overrides.totalFlourGrams;
    totalDoughGrams = totalFlourGrams * (totalPct / 100);
    if (overrides.unitCount !== undefined && overrides.unitCount > 0) {
      unitWeightGrams = totalDoughGrams / unitCount;
    } else if (unitWeightGrams > 0) {
      unitCount = totalDoughGrams / unitWeightGrams;
    }
  } else {
    totalDoughGrams = unitCount * unitWeightGrams;
    totalFlourGrams = totalDoughGrams / (totalPct / 100);
  }

  const totalWaterGrams = totalFlourGrams * (bakers.hydrationPct / 100);
  const saltGrams = totalFlourGrams * (bakers.saltPct / 100);
  const yeastGrams = totalFlourGrams * (effectiveYeastPct / 100);
  const oilGrams = totalFlourGrams * (oilPct / 100);
  const sugarGrams = totalFlourGrams * (sugarPct / 100);

  const flourPctSum = bakers.flours.reduce((sum, f) => sum + f.pct, 0);
  const safeFlourPctSum = flourPctSum > 0 ? flourPctSum : 100;

  const totalFlourItems = bakers.flours.map((f) => {
    const share = f.pct / safeFlourPctSum;
    return {
      flour: f,
      share,
      totalGrams: totalFlourGrams * share,
      normalizedPct: share * 100,
    };
  });

  const otherStageItems: BakersStageAddIn[] = otherAddIns.map((item) => ({
    id: item.id,
    name: item.name,
    grams: totalFlourGrams * (item.pct / 100),
    pct: item.pct,
  }));
  const otherGramsSum = otherStageItems.reduce((sum, item) => sum + item.grams, 0);

  const preferment: PrefermentConfig = {
    type: overrides?.preferment?.type ?? bakers.preferment.type,
    flourPctOfTotal: overrides?.preferment?.flourPctOfTotal ?? bakers.preferment.flourPctOfTotal,
    hydrationPct: overrides?.preferment?.hydrationPct ?? bakers.preferment.hydrationPct,
    yeastSharePct: overrides?.preferment?.yeastSharePct ?? bakers.preferment.yeastSharePct,
  };

  const prefermentEnabled = preferment.type !== "none" && preferment.flourPctOfTotal > 0;

  let prefermentStage: BakersPrefermentStage;
  let finalDoughStage: BakersFinalDoughStage;

  if (!prefermentEnabled) {
    prefermentStage = {
      enabled: false,
      type: preferment.type,
      totalGrams: 0,
      flours: [],
      waterGrams: 0,
      yeastGrams: 0,
    };
    finalDoughStage = {
      totalGrams: totalDoughGrams,
      flours: totalFlourItems.map((item) => ({
        id: item.flour.id,
        name: item.flour.name,
        grams: item.totalGrams,
        pct: item.normalizedPct,
      })),
      waterGrams: totalWaterGrams,
      saltGrams,
      yeastGrams,
      oilGrams,
      sugarGrams,
      otherIngredients: otherStageItems,
      prefermentGrams: 0,
    };
  } else {
    const prefFlourRatio = Math.min(1, Math.max(0, preferment.flourPctOfTotal / 100));
    const prefFlourGrams = totalFlourGrams * prefFlourRatio;
    const desiredPrefWaterGrams = prefFlourGrams * (preferment.hydrationPct / 100);
    const prefWaterGrams = Math.min(desiredPrefWaterGrams, totalWaterGrams);
    const prefYeastShare = Math.min(1, Math.max(0, preferment.yeastSharePct / 100));
    const prefYeastGrams = yeastGrams * prefYeastShare;

    const prefFlours: BakersStageFlour[] = totalFlourItems.map((item) => ({
      id: item.flour.id,
      name: item.flour.name,
      grams: item.totalGrams * prefFlourRatio,
      pct: item.normalizedPct * prefFlourRatio,
    }));

    const finalFlours: BakersStageFlour[] = totalFlourItems.map((item, idx) => {
      const prefItem = prefFlours[idx];
      const prefG = prefItem ? prefItem.grams : 0;
      const prefP = prefItem ? prefItem.pct : 0;
      return {
        id: item.flour.id,
        name: item.flour.name,
        grams: item.totalGrams - prefG,
        pct: item.normalizedPct - prefP,
      };
    });

    const prefTotalGrams = prefFlourGrams + prefWaterGrams + prefYeastGrams;
    const finalWaterGrams = totalWaterGrams - prefWaterGrams;
    const finalYeastGrams = yeastGrams - prefYeastGrams;
    const finalFlourGrams = totalFlourGrams - prefFlourGrams;

    prefermentStage = {
      enabled: true,
      type: preferment.type,
      totalGrams: prefTotalGrams,
      flours: prefFlours,
      waterGrams: prefWaterGrams,
      yeastGrams: prefYeastGrams,
    };

    finalDoughStage = {
      totalGrams:
        finalFlourGrams +
        finalWaterGrams +
        saltGrams +
        finalYeastGrams +
        oilGrams +
        sugarGrams +
        otherGramsSum +
        prefTotalGrams,
      flours: finalFlours,
      waterGrams: finalWaterGrams,
      saltGrams,
      yeastGrams: finalYeastGrams,
      oilGrams,
      sugarGrams,
      otherIngredients: otherStageItems,
      prefermentGrams: prefTotalGrams,
    };
  }

  const bakeLossPct = bakers.bakeLossPct ?? 0;
  const bakedDoughWeightGrams = totalDoughGrams * (1 - bakeLossPct / 100);
  const bakedUnitWeightGrams = unitCount > 0 ? bakedDoughWeightGrams / unitCount : 0;

  const toppingsScope: BakersToppingsScope = bakers.toppingsScope ?? "per-unit";
  const batchRatio = bakers.unitCount > 0 ? unitCount / bakers.unitCount : 1;
  const toppingsBatch: BakersToppingBatchItem[] = (bakers.toppings ?? []).map((t) => {
    const batchGrams = toppingsScope === "per-unit" ? t.grams * unitCount : t.grams * batchRatio;
    const perUnitGrams = toppingsScope === "per-unit" ? t.grams : unitCount > 0 ? batchGrams / unitCount : 0;
    return {
      id: t.id,
      foodId: t.foodId,
      name: t.name,
      per100g: t.per100g,
      ...(t.glycemicIndex !== undefined ? { glycemicIndex: t.glycemicIndex } : {}),
      source: t.source,
      perUnitGrams,
      batchGrams,
    };
  });
  const toppingsTotalGrams = toppingsBatch.reduce((sum, t) => sum + t.batchGrams, 0);

  // Compute dough macros from total flour & dough ingredients ONCE (never double-counting preferment).
  const doughMacroInputs: Array<{ per100g: Macros; grams: number }> = totalFlourItems.map((item) => ({
    per100g: item.flour.per100g,
    grams: item.totalGrams,
  }));

  if (saltGrams > 0) {
    doughMacroInputs.push({ per100g: BAKERS_DEFAULT_SALT_PER_100G, grams: saltGrams });
  }
  if (yeastGrams > 0 && effectiveYeastType !== "none") {
    doughMacroInputs.push({ per100g: BAKERS_DEFAULT_YEAST_PER_100G[effectiveYeastType], grams: yeastGrams });
  }
  if (oilGrams > 0) {
    doughMacroInputs.push({ per100g: BAKERS_DEFAULT_OIL_PER_100G, grams: oilGrams });
  }
  if (sugarGrams > 0) {
    doughMacroInputs.push({ per100g: BAKERS_DEFAULT_SUGAR_PER_100G, grams: sugarGrams });
  }
  for (let i = 0; i < otherAddIns.length; i += 1) {
    const addIn = otherAddIns[i];
    const stageItem = otherStageItems[i];
    if (addIn && stageItem && stageItem.grams > 0) {
      doughMacroInputs.push({ per100g: addIn.per100g, grams: stageItem.grams });
    }
  }

  const rawDoughBatch = accumulateRawMacros(doughMacroInputs);
  const rawToppingsBatch = accumulateRawMacros(toppingsBatch.map((t) => ({ per100g: t.per100g, grams: t.batchGrams })));
  const rawFullBatch = toppingsBatch.length > 0 ? addRawMacros(rawDoughBatch, rawToppingsBatch) : rawDoughBatch;

  const doughMacros: BakersMacrosPair = {
    batch: roundMacros(rawDoughBatch),
    perUnit: roundMacros(scaleRawMacros(rawDoughBatch, 1, unitCount)),
  };
  const fullMacros: BakersMacrosPair = {
    batch: roundMacros(rawFullBatch),
    perUnit: roundMacros(scaleRawMacros(rawFullBatch, 1, unitCount)),
  };

  return {
    totalDoughGrams,
    totalFlourGrams,
    totalWaterGrams,
    saltGrams,
    yeastGrams,
    oilGrams,
    sugarGrams,
    unitCount,
    unitWeightGrams,
    bakedDoughWeightGrams,
    bakedUnitWeightGrams,
    prefermentStage,
    finalDoughStage,
    toppingsBatch,
    doughMacros,
    fullMacros,
    rawDoughBatch,
    rawFullBatch,
    toppingsTotalGrams,
  };
}

export function computeBakersDough(bakers: BakersConfig, overrides?: BakersDoughOverrides): BakersDoughComputation {
  const {
    rawDoughBatch: _d,
    rawFullBatch: _f,
    toppingsTotalGrams: _t,
    ...result
  } = computeBakersDoughInternal(bakers, overrides);
  return result;
}

// ---------------------------------------------------------------------------
// Recipe Nutrition Rollup
// ---------------------------------------------------------------------------

export type RecipeNutrition = {
  rawWeightGrams: number;
  finishedWeightGrams: number;
  servingsCount: number;
  servingLabel: string;
  gramsPerServing: number;
  batchMacros: Macros;
  perServingMacros: Macros;
  per100gMacros: Macros;
};

export type RecipeNutritionOptions = {
  bakersScope?: "full" | "dough";
};

export function computeRecipeNutrition(recipe: Recipe, options?: RecipeNutritionOptions): RecipeNutrition {
  if (recipe.kind === "standard") {
    const rawWeightGrams = recipe.ingredients.reduce((sum, ing) => sum + ing.grams, 0);
    const finishedWeightGrams = recipe.cookedWeightGrams ?? rawWeightGrams;
    const servingsCount = recipe.servingsCount;
    const gramsPerServing = servingsCount > 0 ? finishedWeightGrams / servingsCount : 0;

    const rawBatch = accumulateRawMacros(recipe.ingredients.map((ing) => ({ per100g: ing.per100g, grams: ing.grams })));

    return {
      rawWeightGrams,
      finishedWeightGrams,
      servingsCount,
      servingLabel: recipe.servingLabel,
      gramsPerServing,
      batchMacros: roundMacros(rawBatch),
      perServingMacros: roundMacros(scaleRawMacros(rawBatch, 1, servingsCount)),
      per100gMacros:
        finishedWeightGrams > 0 ? roundMacros(scaleRawMacros(rawBatch, 100, finishedWeightGrams)) : ZERO_MACROS,
    };
  }

  const scope = options?.bakersScope ?? "full";
  const computed = computeBakersDoughInternal(recipe.bakers);
  const isDoughOnly = scope === "dough";
  const hasToppings = (recipe.bakers.toppings?.length ?? 0) > 0;
  const rawWeightGrams = isDoughOnly
    ? computed.totalDoughGrams
    : computed.totalDoughGrams + computed.toppingsTotalGrams;
  const defaultFinishedWeight = isDoughOnly
    ? computed.bakedDoughWeightGrams
    : computed.bakedDoughWeightGrams + computed.toppingsTotalGrams;
  const finishedWeightGrams =
    isDoughOnly && hasToppings ? computed.bakedDoughWeightGrams : (recipe.cookedWeightGrams ?? defaultFinishedWeight);
  const servingsCount = computed.unitCount;
  const gramsPerServing = servingsCount > 0 ? finishedWeightGrams / servingsCount : 0;
  const rawBatch = isDoughOnly ? computed.rawDoughBatch : computed.rawFullBatch;

  return {
    rawWeightGrams,
    finishedWeightGrams,
    servingsCount,
    servingLabel: recipe.bakers.unitLabel,
    gramsPerServing,
    batchMacros: roundMacros(rawBatch),
    perServingMacros: roundMacros(scaleRawMacros(rawBatch, 1, servingsCount)),
    per100gMacros:
      finishedWeightGrams > 0 ? roundMacros(scaleRawMacros(rawBatch, 100, finishedWeightGrams)) : ZERO_MACROS,
  };
}

// ---------------------------------------------------------------------------
// Standard Recipe Cooking Scaler
// ---------------------------------------------------------------------------

export type StandardRecipeScaleMode =
  | { kind: "multiplier"; value: number }
  | { kind: "servings"; value: number }
  | { kind: "weight"; grams: number }
  | { kind: "anchor"; ingredientId: string; grams: number };

export type ScaledStandardRecipe = {
  multiplier: number;
  servingsCount: number;
  rawWeightGrams: number;
  cookedWeightGrams?: number;
  ingredients: RecipeIngredient[];
};

export function scaleStandardRecipe(recipe: StandardRecipe, mode: StandardRecipeScaleMode): ScaledStandardRecipe {
  const baseRawWeight = recipe.ingredients.reduce((sum, ing) => sum + ing.grams, 0);
  const baseFinishedWeight = recipe.cookedWeightGrams ?? baseRawWeight;

  let multiplier = 1;
  switch (mode.kind) {
    case "multiplier": {
      if (Number.isFinite(mode.value) && mode.value > 0) {
        multiplier = mode.value;
      }
      break;
    }
    case "servings": {
      if (Number.isFinite(mode.value) && mode.value > 0 && recipe.servingsCount > 0) {
        multiplier = mode.value / recipe.servingsCount;
      }
      break;
    }
    case "weight": {
      if (Number.isFinite(mode.grams) && mode.grams > 0 && baseFinishedWeight > 0) {
        multiplier = mode.grams / baseFinishedWeight;
      }
      break;
    }
    case "anchor": {
      const anchor = recipe.ingredients.find((ing) => ing.id === mode.ingredientId);
      if (anchor && anchor.grams > 0 && Number.isFinite(mode.grams) && mode.grams > 0) {
        multiplier = mode.grams / anchor.grams;
      }
      break;
    }
  }

  const ingredients: RecipeIngredient[] = recipe.ingredients.map((ing) => {
    const scaledGrams = Math.max(0.1, roundWeight(ing.grams * multiplier));
    const next: RecipeIngredient = {
      ...ing,
      per100g: { ...ing.per100g },
      grams: scaledGrams,
    };
    if (ing.amount !== undefined) {
      next.amount = Math.max(0.1, roundMacro(ing.amount * multiplier));
    }
    return next;
  });

  const rawWeightGrams = roundWeight(ingredients.reduce((sum, ing) => sum + ing.grams, 0));
  const servingsCount = Math.max(0.01, Math.round(recipe.servingsCount * multiplier * 100) / 100);

  const result: ScaledStandardRecipe = {
    multiplier,
    servingsCount,
    rawWeightGrams,
    ingredients,
  };

  if (recipe.cookedWeightGrams !== undefined) {
    result.cookedWeightGrams = Math.max(1, roundWeight(recipe.cookedWeightGrams * multiplier));
  }

  return result;
}

// ---------------------------------------------------------------------------
// FoodItem Adapter (Search & Logging Integration)
// ---------------------------------------------------------------------------

function computeRecipeGlycemicIndex(recipe: Recipe, options?: RecipeNutritionOptions): number | undefined {
  type GiComponent = {
    grams: number;
    per100g: Macros;
    source?: FoodSource;
    glycemicIndex?: number;
  };

  const components: GiComponent[] = [];
  if (recipe.kind === "standard") {
    for (const ing of recipe.ingredients) {
      components.push({
        grams: ing.grams,
        per100g: ing.per100g,
        source: ing.source,
        glycemicIndex: ing.glycemicIndex,
      });
    }
  } else {
    const scope = options?.bakersScope ?? "full";
    const computed = computeBakersDoughInternal(recipe.bakers);
    const flourPctSum = recipe.bakers.flours.reduce((sum, f) => sum + f.pct, 0);
    const safeFlourPctSum = flourPctSum > 0 ? flourPctSum : 100;

    for (const flour of recipe.bakers.flours) {
      components.push({
        grams: computed.totalFlourGrams * (flour.pct / safeFlourPctSum),
        per100g: flour.per100g,
        glycemicIndex: flour.glycemicIndex,
      });
    }
    if (computed.yeastGrams > 0 && recipe.bakers.yeastType !== "none") {
      components.push({
        grams: computed.yeastGrams,
        per100g: BAKERS_DEFAULT_YEAST_PER_100G[recipe.bakers.yeastType],
        glycemicIndex: 35,
      });
    }
    if (computed.sugarGrams > 0) {
      components.push({
        grams: computed.sugarGrams,
        per100g: BAKERS_DEFAULT_SUGAR_PER_100G,
        glycemicIndex: 65,
      });
    }
    for (const addIn of recipe.bakers.otherDoughIngredients ?? []) {
      components.push({
        grams: computed.totalFlourGrams * (addIn.pct / 100),
        per100g: addIn.per100g,
        glycemicIndex: addIn.glycemicIndex,
      });
    }
    if (scope === "full") {
      for (const topping of computed.toppingsBatch) {
        components.push({
          grams: topping.batchGrams,
          per100g: topping.per100g,
          source: topping.source,
          glycemicIndex: topping.glycemicIndex,
        });
      }
    }
  }

  let totalAvailCarbs = 0;
  let coveredAvailCarbs = 0;
  let weightedGiSum = 0;
  let hasExplicitGi = false;

  for (const item of components) {
    if (item.grams <= 0) continue;
    const factor = item.grams / 100;
    const availCarbs = computeAvailableCarbs(
      item.per100g.carbs * factor,
      item.per100g.fiber !== undefined ? item.per100g.fiber * factor : undefined,
      item.source,
    );
    totalAvailCarbs += availCarbs;
    const gi = normalizeGlycemicIndex(item.glycemicIndex);
    if (gi !== undefined) {
      hasExplicitGi = true;
      coveredAvailCarbs += availCarbs;
      weightedGiSum += gi * availCarbs;
    }
  }

  if (!hasExplicitGi) return undefined;
  if (totalAvailCarbs < 1) return 0;
  if (coveredAvailCarbs < 1) return undefined;
  return Math.min(100, Math.max(0, Math.round(weightedGiSum / coveredAvailCarbs)));
}

export function recipeToFoodItem(recipe: Recipe, options?: RecipeNutritionOptions): FoodItem {
  const scope = options?.bakersScope ?? "full";
  const nutrition = computeRecipeNutrition(recipe, { bakersScope: scope });
  const servingGrams = Math.max(0.1, roundWeight(nutrition.gramsPerServing));
  const glycemicIndex = computeRecipeGlycemicIndex(recipe, { bakersScope: scope });

  const servings: ServingOption[] = [{ id: "serving", label: nutrition.servingLabel, grams: servingGrams }];

  if (recipe.kind === "bakers" && recipe.bakers.slicesPerUnit && recipe.bakers.slicesPerUnit > 1) {
    const sliceGrams = Math.max(0.1, roundWeight(nutrition.gramsPerServing / recipe.bakers.slicesPerUnit));
    servings.push({
      id: "slice",
      label: `slice (1/${recipe.bakers.slicesPerUnit})`,
      grams: sliceGrams,
    });
  }

  servings.push({ id: "100g", label: "100 g", grams: 100 });
  servings.push({ id: "g", label: "g", grams: 1 });

  const isDoughOnly = recipe.kind === "bakers" && scope === "dough";
  return {
    id: isDoughOnly ? `recipe:${recipe.id}:dough` : `recipe:${recipe.id}`,
    name: isDoughOnly ? `${recipe.name} (dough only)` : recipe.name,
    source: "custom",
    category: "Recipes",
    per100g: nutrition.per100gMacros,
    ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
    servings,
    defaultServingId: "serving",
    defaultAmount: 1,
  };
}

// ---------------------------------------------------------------------------
// Built-in Starter Templates (Baker's Mode)
// ---------------------------------------------------------------------------

function requirePolishStaple(id: string): FoodItem {
  const found = POLISH_FOOD_STAPLES.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Missing required Polish staple food: ${id}`);
  }
  return found;
}

const FLOUR_00 = requirePolishStaple("pl-maka-pszenna-00");
const FLOUR_750 = requirePolishStaple("pl-maka-pszenna-750");
const FLOUR_RYE_2000 = requirePolishStaple("pl-maka-zytnia-2000");
const FLOUR_SEMOLINA = requirePolishStaple("pl-semolina");
const PASSATA = requirePolishStaple("pl-passata-pomidorowa");
const MOZZARELLA = requirePolishStaple("pl-mozzarella");
const OLIVE_OIL = requirePolishStaple("pl-oliwa-z-oliwek");

function makeTopping(id: string, food: FoodItem, grams: number): RecipeIngredient {
  return {
    id,
    foodId: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    source: food.source,
    per100g: { ...food.per100g },
    ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
    grams,
  };
}

const TEMPLATE_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const BAKERS_RECIPE_TEMPLATES: ReadonlyArray<BakersRecipe> = [
  {
    kind: "bakers",
    id: "template-neapolitan-poolish",
    name: "Neapolitan Pizza (Poolish)",
    notes: "Overnight 30% poolish (100% hydration) for light, airy cornicione.",
    bakers: {
      unitCount: 4,
      unitWeightGrams: 260,
      unitLabel: "pizza",
      slicesPerUnit: 8,
      flours: [
        {
          id: "flour-tipo-00",
          foodId: FLOUR_00.id,
          name: FLOUR_00.name,
          per100g: { ...FLOUR_00.per100g },
          ...(FLOUR_00.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_00.glycemicIndex } : {}),
          pct: 100,
        },
      ],
      hydrationPct: 65,
      saltPct: 2.8,
      yeastPct: 0.2,
      yeastType: "idy",
      preferment: {
        type: "poolish",
        flourPctOfTotal: 30,
        hydrationPct: 100,
        yeastSharePct: 100,
      },
      bakeLossPct: 12,
      toppingsScope: "per-unit",
      toppings: [
        makeTopping("top-passata", PASSATA, 80),
        makeTopping("top-mozzarella", MOZZARELLA, 85),
        makeTopping("top-olive-oil", OLIVE_OIL, 5),
      ],
    },
    updatedAt: TEMPLATE_TIMESTAMP,
  },
  {
    kind: "bakers",
    id: "template-neapolitan-direct",
    name: "Neapolitan Pizza (Direct)",
    notes: "Classic direct dough method at 62% hydration.",
    bakers: {
      unitCount: 4,
      unitWeightGrams: 250,
      unitLabel: "pizza",
      slicesPerUnit: 8,
      flours: [
        {
          id: "flour-tipo-00",
          foodId: FLOUR_00.id,
          name: FLOUR_00.name,
          per100g: { ...FLOUR_00.per100g },
          ...(FLOUR_00.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_00.glycemicIndex } : {}),
          pct: 100,
        },
      ],
      hydrationPct: 62,
      saltPct: 2.8,
      yeastPct: 0.2,
      yeastType: "idy",
      preferment: {
        type: "none",
        flourPctOfTotal: 0,
        hydrationPct: 100,
        yeastSharePct: 100,
      },
      bakeLossPct: 12,
      toppingsScope: "per-unit",
      toppings: [
        makeTopping("top-passata", PASSATA, 80),
        makeTopping("top-mozzarella", MOZZARELLA, 85),
        makeTopping("top-olive-oil", OLIVE_OIL, 5),
      ],
    },
    updatedAt: TEMPLATE_TIMESTAMP,
  },
  {
    kind: "bakers",
    id: "template-biga-roman-pan",
    name: "Biga Pizza / Roman Pan",
    notes: "High-hydration Roman pan dough with 50% stiff biga (50% hydration) and olive oil.",
    bakers: {
      unitCount: 2,
      unitWeightGrams: 450,
      unitLabel: "pan",
      slicesPerUnit: 6,
      flours: [
        {
          id: "flour-tipo-00",
          foodId: FLOUR_00.id,
          name: FLOUR_00.name,
          per100g: { ...FLOUR_00.per100g },
          ...(FLOUR_00.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_00.glycemicIndex } : {}),
          pct: 80,
        },
        {
          id: "flour-semolina",
          foodId: FLOUR_SEMOLINA.id,
          name: FLOUR_SEMOLINA.name,
          per100g: { ...FLOUR_SEMOLINA.per100g },
          ...(FLOUR_SEMOLINA.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_SEMOLINA.glycemicIndex } : {}),
          pct: 20,
        },
      ],
      hydrationPct: 75,
      saltPct: 2.5,
      yeastPct: 0.4,
      yeastType: "idy",
      oilPct: 2,
      preferment: {
        type: "biga",
        flourPctOfTotal: 50,
        hydrationPct: 50,
        yeastSharePct: 100,
      },
      bakeLossPct: 12,
      toppingsScope: "per-unit",
      toppings: [
        makeTopping("top-passata", PASSATA, 120),
        makeTopping("top-mozzarella", MOZZARELLA, 125),
        makeTopping("top-olive-oil", OLIVE_OIL, 10),
      ],
    },
    updatedAt: TEMPLATE_TIMESTAMP,
  },
  {
    kind: "bakers",
    id: "template-sourdough-country-bread",
    name: "Sourdough Country Bread (Chleb na zakwasie)",
    notes: "70/30 wheat & whole-rye country loaf fermented with 20% active levain (100% hydration).",
    bakers: {
      unitCount: 1,
      unitWeightGrams: 900,
      unitLabel: "loaf",
      slicesPerUnit: 16,
      flours: [
        {
          id: "flour-wheat-750",
          foodId: FLOUR_750.id,
          name: FLOUR_750.name,
          per100g: { ...FLOUR_750.per100g },
          ...(FLOUR_750.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_750.glycemicIndex } : {}),
          pct: 70,
        },
        {
          id: "flour-rye-2000",
          foodId: FLOUR_RYE_2000.id,
          name: FLOUR_RYE_2000.name,
          per100g: { ...FLOUR_RYE_2000.per100g },
          ...(FLOUR_RYE_2000.glycemicIndex !== undefined ? { glycemicIndex: FLOUR_RYE_2000.glycemicIndex } : {}),
          pct: 30,
        },
      ],
      hydrationPct: 75,
      saltPct: 2,
      yeastPct: 0,
      yeastType: "none",
      preferment: {
        type: "levain",
        flourPctOfTotal: 20,
        hydrationPct: 100,
        yeastSharePct: 0,
      },
      bakeLossPct: 15,
    },
    updatedAt: TEMPLATE_TIMESTAMP,
  },
];
