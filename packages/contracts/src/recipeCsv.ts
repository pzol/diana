import { parseCsvRecords } from "./macroFactorCsv";
import {
  PrefermentTypeSchema,
  RecipeSchema,
  YeastTypeSchema,
  BakersToppingsScopeSchema,
  type BakersAddIn,
  type BakersFlourItem,
  type BakersRecipe,
  type BakersToppingsScope,
  type PrefermentType,
  type Recipe,
  type RecipeIngredient,
  type StandardRecipe,
  type YeastType,
} from "./recipes";
import { FoodSourceSchema, type FoodSource, type Macros } from "./schemas";

const MAX_CSV_NUMERIC_VALUE = 1_000_000;
const MAX_CSV_ROWS = 10_000;
const MAX_CSV_CELL_CHARS = 64 * 1024;
const MAX_RECIPE_ID_LENGTH = 120;
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

export const RECIPE_CSV_HEADERS = [
  "Recipe ID",
  "Recipe Name",
  "Kind",
  "Notes",
  "Servings / Units",
  "Unit Label",
  "Unit Weight (g)",
  "Slices Per Unit",
  "Cooked Weight (g)",
  "Bake Loss (%)",
  "Hydration (%)",
  "Salt (%)",
  "Yeast (%)",
  "Yeast Type",
  "Oil (%)",
  "Sugar (%)",
  "Preferment Type",
  "Preferment Flour (%)",
  "Preferment Hydration (%)",
  "Preferment Yeast Share (%)",
  "Toppings Scope",
  "Row Role",
  "Item Name",
  "Item Food ID",
  "Amount (g or %)",
  "Kcal / 100g",
  "Protein / 100g",
  "Fat / 100g",
  "Carbs / 100g",
  "Fiber / 100g",
  "Sugars / 100g",
  "Sat Fat / 100g",
  "Salt / 100g",
  "Brand",
  "Source",
  "Serving Label",
  "Serving Grams",
  "Serving Amount",
  "Alcohol / 100g",
  "GI",
] as const;

type RecipeCsvRowRole = "ingredient" | "flour" | "dough-add-in" | "topping";

export type RecipeCsvFormat = "diana" | "macrofactor" | "simple";

export type RecipeCsvParseResult = {
  recipes: Recipe[];
  format: RecipeCsvFormat;
  skippedRows: number;
  warnings: string[];
  error?: string;
};

// ---------------------------------------------------------------------------
// CSV Formatting & Parsing Helpers
// ---------------------------------------------------------------------------

function neutralizeCsvFormula(value: string): string {
  return FORMULA_TRIGGER_RE.test(value) ? `'${value}` : value;
}

function stripCsvFormulaGuard(value: string): string {
  if (value.startsWith("'") && FORMULA_TRIGGER_RE.test(value.slice(1))) {
    return value.slice(1);
  }
  return value;
}

function escapeCsvCell(value: string): string {
  const safe = neutralizeCsvFormula(value);
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatNum(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "";
  return String(value);
}

type ParsedNumber = { kind: "empty" } | { kind: "valid"; value: number } | { kind: "invalid" };

/**
 * Parses a non-negative numeric CSV cell across US (`1,250.5`), EU/Polish (`1.250,5`, `12,5`),
 * and plain formats. Rejects NaN, Infinity, negative numbers, and values > 1,000,000.
 */
function parseStrictNonNegNumber(raw: string | undefined): ParsedNumber {
  if (raw === undefined) return { kind: "empty" };
  let cleaned = raw.trim().replace(/[\s\u00A0\u202F]/g, "");
  if (!cleaned) return { kind: "empty" };

  if (cleaned.startsWith("-") || /^(?:nan|inf|-inf|\+inf|infinity)$/i.test(cleaned)) {
    return { kind: "invalid" };
  }

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (/^[1-9]\d{0,2}(,\d{3})+$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "");
  }

  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0 || n > MAX_CSV_NUMERIC_VALUE) {
    return { kind: "invalid" };
  }
  return { kind: "valid", value: n };
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    const cp = input.codePointAt(i) ?? 0;
    if (cp > 0xffff) {
      i += 1;
    }
    if (cp <= 0x7f) {
      hash ^= cp;
      hash = Math.imul(hash, 0x01000193);
    } else if (cp <= 0x7ff) {
      hash ^= 0xc0 | (cp >> 6);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | (cp & 0x3f);
      hash = Math.imul(hash, 0x01000193);
    } else if (cp <= 0xffff) {
      hash ^= 0xe0 | (cp >> 12);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | ((cp >> 6) & 0x3f);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | (cp & 0x3f);
      hash = Math.imul(hash, 0x01000193);
    } else {
      hash ^= 0xf0 | (cp >> 18);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | ((cp >> 12) & 0x3f);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | ((cp >> 6) & 0x3f);
      hash = Math.imul(hash, 0x01000193);
      hash ^= 0x80 | (cp & 0x3f);
      hash = Math.imul(hash, 0x01000193);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function makeAsciiSlug(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function makeSlug(text: string): string {
  return makeAsciiSlug(text) || "item";
}

function capRecipeId(rawId: string): string {
  if (rawId.length <= MAX_RECIPE_ID_LENGTH) return rawId;
  const hash = fnv1aHex(rawId);
  return `${rawId.slice(0, MAX_RECIPE_ID_LENGTH - hash.length - 1)}-${hash}`;
}

function makeDeterministicRecipeId(prefix: string, name: string, occurrence = 1): string {
  const normalized = name.trim();
  const hash = fnv1aHex(normalized);
  const slug = makeAsciiSlug(normalized);
  const base = slug ? `${prefix}-${slug}-${hash}` : `${prefix}-${hash}`;
  const withOccurrence = occurrence > 1 ? `${base}-${occurrence}` : base;
  return capRecipeId(withOccurrence);
}

function getCell(row: readonly string[], idx: number | undefined): string {
  if (idx === undefined) return "";
  return stripCsvFormulaGuard(row[idx] ?? "").trim();
}

function findColumnIndex(colIndex: ReadonlyMap<string, number>, candidates: readonly string[]): number | undefined {
  for (const name of candidates) {
    const idx = colIndex.get(name);
    if (idx !== undefined) return idx;
  }
  return undefined;
}

function macroCells(macros: Macros): string[] {
  return [
    formatNum(macros.kcal),
    formatNum(macros.protein),
    formatNum(macros.fat),
    formatNum(macros.carbs),
    formatNum(macros.fiber),
    formatNum(macros.sugars),
    formatNum(macros.saturatedFat),
    formatNum(macros.salt),
  ];
}

function ingredientMetaCells(ing?: RecipeIngredient): string[] {
  if (!ing) return ["", "", "", "", ""];
  return [ing.brand ?? "", ing.source, ing.servingLabel ?? "", formatNum(ing.servingGrams), formatNum(ing.amount)];
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * Exports Standard and Baker's recipes into Diana's lossless flat CSV format.
 */
export function exportRecipesToCsv(recipes: readonly Recipe[]): string {
  const lines: string[] = [RECIPE_CSV_HEADERS.map(escapeCsvCell).join(",")];

  for (const recipe of recipes) {
    if (recipe.kind === "standard") {
      const role: RecipeCsvRowRole = "ingredient";
      for (const ing of recipe.ingredients) {
        const row = [
          recipe.id,
          recipe.name,
          "standard",
          recipe.notes ?? "",
          formatNum(recipe.servingsCount),
          recipe.servingLabel,
          "",
          "",
          formatNum(recipe.cookedWeightGrams),
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          role,
          ing.name,
          ing.foodId,
          formatNum(ing.grams),
          ...macroCells(ing.per100g),
          ...ingredientMetaCells(ing),
          formatNum(ing.per100g.alcohol),
          formatNum(ing.glycemicIndex),
        ];
        lines.push(row.map(escapeCsvCell).join(","));
      }
    } else {
      const b = recipe.bakers;
      const prefix = [
        recipe.id,
        recipe.name,
        "bakers",
        recipe.notes ?? "",
        formatNum(b.unitCount),
        b.unitLabel,
        formatNum(b.unitWeightGrams),
        formatNum(b.slicesPerUnit),
        formatNum(recipe.cookedWeightGrams),
        formatNum(b.bakeLossPct),
        formatNum(b.hydrationPct),
        formatNum(b.saltPct),
        formatNum(b.yeastPct),
        b.yeastType,
        formatNum(b.oilPct),
        formatNum(b.sugarPct),
        b.preferment.type,
        formatNum(b.preferment.flourPctOfTotal),
        formatNum(b.preferment.hydrationPct),
        formatNum(b.preferment.yeastSharePct),
        b.toppingsScope ?? "",
      ];

      const flourRole: RecipeCsvRowRole = "flour";
      for (const flour of b.flours) {
        const row = [
          ...prefix,
          flourRole,
          flour.name,
          flour.foodId,
          formatNum(flour.pct),
          ...macroCells(flour.per100g),
          ...ingredientMetaCells(),
          formatNum(flour.per100g.alcohol),
          formatNum(flour.glycemicIndex),
        ];
        lines.push(row.map(escapeCsvCell).join(","));
      }

      const addInRole: RecipeCsvRowRole = "dough-add-in";
      for (const addIn of b.otherDoughIngredients ?? []) {
        const row = [
          ...prefix,
          addInRole,
          addIn.name,
          addIn.foodId,
          formatNum(addIn.pct),
          ...macroCells(addIn.per100g),
          ...ingredientMetaCells(),
          formatNum(addIn.per100g.alcohol),
          formatNum(addIn.glycemicIndex),
        ];
        lines.push(row.map(escapeCsvCell).join(","));
      }

      const toppingRole: RecipeCsvRowRole = "topping";
      for (const topping of b.toppings ?? []) {
        const row = [
          ...prefix,
          toppingRole,
          topping.name,
          topping.foodId,
          formatNum(topping.grams),
          ...macroCells(topping.per100g),
          ...ingredientMetaCells(topping),
          formatNum(topping.per100g.alcohol),
          formatNum(topping.glycemicIndex),
        ];
        lines.push(row.map(escapeCsvCell).join(","));
      }
    }
  }

  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// Format Detection
// ---------------------------------------------------------------------------

function detectCsvFormat(colIndex: ReadonlyMap<string, number>): RecipeCsvFormat | null {
  // 1. Diana lossless Recipe CSV
  if (colIndex.has("recipe name") && colIndex.has("kind") && colIndex.has("row role") && colIndex.has("item name")) {
    return "diana";
  }

  // 2. MacroFactor Recipes CSV
  if (
    colIndex.has("recipe name") &&
    colIndex.has("ingredients") &&
    (colIndex.has("calories (kcal)") || colIndex.has("calories"))
  ) {
    return "macrofactor";
  }

  // 3. Minimal hand-crafted Standard Recipe CSV
  const hasRecipeName = colIndex.has("recipe name");
  const hasItemName = findColumnIndex(colIndex, ["item name", "ingredient name", "ingredient"]) !== undefined;
  const hasAmount =
    findColumnIndex(colIndex, ["amount (g or %)", "amount (g)", "amount", "grams", "weight (g)"]) !== undefined;
  const hasKcal =
    findColumnIndex(colIndex, ["kcal / 100g", "kcal", "calories / 100g", "calories (kcal)", "calories"]) !== undefined;
  const hasProtein = findColumnIndex(colIndex, ["protein / 100g", "protein (g)", "protein"]) !== undefined;
  const hasFat = findColumnIndex(colIndex, ["fat / 100g", "fat (g)", "fat"]) !== undefined;
  const hasCarbs = findColumnIndex(colIndex, ["carbs / 100g", "carbs (g)", "carbs"]) !== undefined;

  if (hasRecipeName && hasItemName && hasAmount && hasKcal && hasProtein && hasFat && hasCarbs) {
    return "simple";
  }

  return null;
}

// ---------------------------------------------------------------------------
// Macro Parsing Helper
// ---------------------------------------------------------------------------

type MacroColIndices = {
  kcal: number | undefined;
  protein: number | undefined;
  fat: number | undefined;
  carbs: number | undefined;
  fiber: number | undefined;
  sugars: number | undefined;
  satFat: number | undefined;
  salt: number | undefined;
  alcohol: number | undefined;
};

function parseMacrosFromRow(
  row: readonly string[],
  cols: MacroColIndices,
  rowNumber: number,
  warnings: string[],
): Macros | null {
  const pKcal = parseStrictNonNegNumber(cols.kcal !== undefined ? row[cols.kcal] : undefined);
  const pProtein = parseStrictNonNegNumber(cols.protein !== undefined ? row[cols.protein] : undefined);
  const pFat = parseStrictNonNegNumber(cols.fat !== undefined ? row[cols.fat] : undefined);
  const pCarbs = parseStrictNonNegNumber(cols.carbs !== undefined ? row[cols.carbs] : undefined);

  if (pKcal.kind === "invalid" || pProtein.kind === "invalid" || pFat.kind === "invalid" || pCarbs.kind === "invalid") {
    warnings.push(`Row ${rowNumber}: invalid macro value (negative, NaN, Infinity, or out of range).`);
    return null;
  }

  const out: Macros = {
    kcal: pKcal.kind === "valid" ? pKcal.value : 0,
    protein: pProtein.kind === "valid" ? pProtein.value : 0,
    fat: pFat.kind === "valid" ? pFat.value : 0,
    carbs: pCarbs.kind === "valid" ? pCarbs.value : 0,
  };

  const optionalFields: Array<
    [keyof Pick<Macros, "fiber" | "sugars" | "saturatedFat" | "salt" | "alcohol">, number | undefined]
  > = [
    ["fiber", cols.fiber],
    ["sugars", cols.sugars],
    ["saturatedFat", cols.satFat],
    ["salt", cols.salt],
    ["alcohol", cols.alcohol],
  ];

  for (const [field, idx] of optionalFields) {
    if (idx === undefined) continue;
    const parsed = parseStrictNonNegNumber(row[idx]);
    if (parsed.kind === "invalid") {
      warnings.push(`Row ${rowNumber}: ignored invalid ${field} value.`);
    } else if (parsed.kind === "valid") {
      out[field] = parsed.value;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Format 1: Diana Lossless Recipe CSV Parser
// ---------------------------------------------------------------------------

type DianaRecipeRow = {
  rowNumber: number;
  row: string[];
};

function parseDianaRecipesCsv(
  records: readonly string[][],
  colIndex: ReadonlyMap<string, number>,
  timestamp: string,
): RecipeCsvParseResult {
  const idxId = colIndex.get("recipe id");
  const idxName = colIndex.get("recipe name");
  const idxKind = colIndex.get("kind");
  const idxNotes = colIndex.get("notes");
  const idxServings = colIndex.get("servings / units");
  const idxUnitLabel = colIndex.get("unit label");
  const idxUnitWeight = colIndex.get("unit weight (g)");
  const idxSlicesPerUnit = colIndex.get("slices per unit");
  const idxCookedWeight = colIndex.get("cooked weight (g)");
  const idxBakeLoss = colIndex.get("bake loss (%)");
  const idxHydration = colIndex.get("hydration (%)");
  const idxSaltPct = colIndex.get("salt (%)");
  const idxYeastPct = colIndex.get("yeast (%)");
  const idxYeastType = colIndex.get("yeast type");
  const idxOilPct = colIndex.get("oil (%)");
  const idxSugarPct = colIndex.get("sugar (%)");
  const idxPrefType = colIndex.get("preferment type");
  const idxPrefFlour = colIndex.get("preferment flour (%)");
  const idxPrefHydration = colIndex.get("preferment hydration (%)");
  const idxPrefYeastShare = colIndex.get("preferment yeast share (%)");
  const idxToppingsScope = colIndex.get("toppings scope");
  const idxRowRole = colIndex.get("row role");
  const idxItemName = colIndex.get("item name");
  const idxItemFoodId = colIndex.get("item food id");
  const idxAmount = colIndex.get("amount (g or %)");
  const idxBrand = colIndex.get("brand");
  const idxSource = colIndex.get("source");
  const idxServingLabel = colIndex.get("serving label");
  const idxServingGrams = colIndex.get("serving grams");
  const idxServingAmount = colIndex.get("serving amount");
  const idxGi = colIndex.get("gi");

  const macroCols: MacroColIndices = {
    kcal: colIndex.get("kcal / 100g"),
    protein: colIndex.get("protein / 100g"),
    fat: colIndex.get("fat / 100g"),
    carbs: colIndex.get("carbs / 100g"),
    fiber: colIndex.get("fiber / 100g"),
    sugars: colIndex.get("sugars / 100g"),
    satFat: colIndex.get("sat fat / 100g"),
    salt: colIndex.get("salt / 100g"),
    alcohol: colIndex.get("alcohol / 100g"),
  };

  const groups = new Map<string, DianaRecipeRow[]>();
  const warnings: string[] = [];
  let skippedRows = 0;

  const parseIngredientMeta = (
    row: readonly string[],
    rowNumber: number,
  ): {
    brand?: string;
    source: FoodSource;
    servingLabel?: string;
    servingGrams?: number;
    amount?: number;
  } => {
    const brand = getCell(row, idxBrand) || undefined;
    const rawSource = getCell(row, idxSource);
    let source: FoodSource = "custom";
    if (rawSource) {
      const parsedSource = FoodSourceSchema.safeParse(rawSource);
      if (parsedSource.success) {
        source = parsedSource.data;
      } else {
        warnings.push(`Row ${rowNumber}: invalid Source "${rawSource}", falling back to "custom".`);
      }
    }
    const servingLabel = getCell(row, idxServingLabel) || undefined;
    const pServingGrams = parseStrictNonNegNumber(idxServingGrams !== undefined ? row[idxServingGrams] : undefined);
    let servingGrams: number | undefined;
    if (pServingGrams.kind === "valid" && pServingGrams.value > 0) {
      servingGrams = pServingGrams.value;
    } else if (pServingGrams.kind !== "empty") {
      warnings.push(`Row ${rowNumber}: ignored invalid Serving Grams.`);
    }
    const pServingAmount = parseStrictNonNegNumber(idxServingAmount !== undefined ? row[idxServingAmount] : undefined);
    let amount: number | undefined;
    if (pServingAmount.kind === "valid" && pServingAmount.value > 0) {
      amount = pServingAmount.value;
    } else if (pServingAmount.kind !== "empty") {
      warnings.push(`Row ${rowNumber}: ignored invalid Serving Amount.`);
    }
    return {
      ...(brand !== undefined ? { brand } : {}),
      source,
      ...(servingLabel !== undefined ? { servingLabel } : {}),
      ...(servingGrams !== undefined ? { servingGrams } : {}),
      ...(amount !== undefined ? { amount } : {}),
    };
  };

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i];
    if (!row) continue;
    const rowNumber = i + 1;
    const recipeId = getCell(row, idxId);
    const recipeName = getCell(row, idxName);
    if (!recipeName) {
      skippedRows += 1;
      warnings.push(`Row ${rowNumber}: missing Recipe Name.`);
      continue;
    }
    const key = recipeId ? `id:${recipeId}` : `name:${recipeName.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) {
      existing.push({ rowNumber, row });
    } else {
      groups.set(key, [{ rowNumber, row }]);
    }
  }

  const recipes: Recipe[] = [];
  const generatedNameCounts = new Map<string, number>();

  for (const groupRows of groups.values()) {
    const firstEntry = groupRows[0];
    if (!firstEntry) continue;
    const firstRow = firstEntry.row;

    const rawId = getCell(firstRow, idxId);
    const name = getCell(firstRow, idxName);
    let id: string;
    if (rawId) {
      id = capRecipeId(rawId);
    } else {
      const count = (generatedNameCounts.get(name) ?? 0) + 1;
      generatedNameCounts.set(name, count);
      id = makeDeterministicRecipeId("recipe", name, count);
    }
    const rawKind = getCell(firstRow, idxKind).toLowerCase();
    const kind: "standard" | "bakers" = rawKind === "bakers" ? "bakers" : "standard";
    const notes = getCell(firstRow, idxNotes) || undefined;

    const pCookedWeight = parseStrictNonNegNumber(
      idxCookedWeight !== undefined ? firstRow[idxCookedWeight] : undefined,
    );
    const cookedWeightGrams =
      pCookedWeight.kind === "valid" && pCookedWeight.value > 0 ? pCookedWeight.value : undefined;
    if (pCookedWeight.kind === "invalid") {
      warnings.push(`Recipe "${name}": ignored invalid Cooked Weight (g).`);
    }

    if (kind === "standard") {
      const pServings = parseStrictNonNegNumber(idxServings !== undefined ? firstRow[idxServings] : undefined);
      const servingsCount = pServings.kind === "valid" && pServings.value > 0 ? pServings.value : 1;
      if (pServings.kind !== "empty" && (pServings.kind !== "valid" || pServings.value <= 0)) {
        warnings.push(`Recipe "${name}": invalid Servings / Units, falling back to 1.`);
      }
      const servingLabel = getCell(firstRow, idxUnitLabel) || "serving";

      const ingredients: RecipeIngredient[] = [];
      for (const { rowNumber, row } of groupRows) {
        const itemName = getCell(row, idxItemName);
        if (!itemName) {
          skippedRows += 1;
          warnings.push(`Row ${rowNumber}: missing Item Name.`);
          continue;
        }
        const pAmount = parseStrictNonNegNumber(idxAmount !== undefined ? row[idxAmount] : undefined);
        if (pAmount.kind !== "valid" || pAmount.value <= 0) {
          skippedRows += 1;
          warnings.push(`Row ${rowNumber}: invalid ingredient amount for "${itemName}".`);
          continue;
        }
        const per100g = parseMacrosFromRow(row, macroCols, rowNumber, warnings);
        if (!per100g) {
          skippedRows += 1;
          continue;
        }
        const itemFoodId = getCell(row, idxItemFoodId) || `custom-${makeSlug(itemName)}-${ingredients.length + 1}`;
        const meta = parseIngredientMeta(row, rowNumber);
        const pGi = parseStrictNonNegNumber(idxGi !== undefined ? row[idxGi] : undefined);
        const glycemicIndex = pGi.kind === "valid" && pGi.value <= 100 ? Math.round(pGi.value) : undefined;
        if (pGi.kind !== "empty" && glycemicIndex === undefined) {
          warnings.push(`Row ${rowNumber}: ignored invalid GI value.`);
        }
        ingredients.push({
          id: `ing-${ingredients.length + 1}`,
          foodId: itemFoodId,
          name: itemName,
          ...meta,
          per100g,
          ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
          grams: pAmount.value,
        });
      }

      const candidate: StandardRecipe = {
        kind: "standard",
        id,
        name,
        ...(notes !== undefined ? { notes } : {}),
        ingredients,
        servingsCount,
        servingLabel,
        ...(cookedWeightGrams !== undefined ? { cookedWeightGrams } : {}),
        updatedAt: timestamp,
      };

      const validated = RecipeSchema.safeParse(candidate);
      if (validated.success) {
        recipes.push(validated.data);
      } else {
        skippedRows += ingredients.length;
        warnings.push(`Recipe "${name}": failed validation (${validated.error.issues[0]?.message ?? "invalid data"}).`);
      }
      continue;
    }

    // Baker's recipe
    const pUnitCount = parseStrictNonNegNumber(idxServings !== undefined ? firstRow[idxServings] : undefined);
    const unitCount = pUnitCount.kind === "valid" && pUnitCount.value > 0 ? pUnitCount.value : 1;
    if (pUnitCount.kind !== "empty" && (pUnitCount.kind !== "valid" || pUnitCount.value <= 0)) {
      warnings.push(`Recipe "${name}": invalid Servings / Units, falling back to 1.`);
    }
    const unitLabel = getCell(firstRow, idxUnitLabel) || "ball";

    const pUnitWeight = parseStrictNonNegNumber(idxUnitWeight !== undefined ? firstRow[idxUnitWeight] : undefined);
    const unitWeightGrams = pUnitWeight.kind === "valid" && pUnitWeight.value > 0 ? pUnitWeight.value : 250;
    if (pUnitWeight.kind !== "empty" && (pUnitWeight.kind !== "valid" || pUnitWeight.value <= 0)) {
      warnings.push(`Recipe "${name}": invalid Unit Weight (g), falling back to 250.`);
    }

    const pSlices = parseStrictNonNegNumber(idxSlicesPerUnit !== undefined ? firstRow[idxSlicesPerUnit] : undefined);
    const slicesPerUnit =
      pSlices.kind === "valid" && pSlices.value > 0 && Number.isInteger(pSlices.value) ? pSlices.value : undefined;
    if (pSlices.kind !== "empty" && slicesPerUnit === undefined) {
      warnings.push(`Recipe "${name}": ignored invalid Slices Per Unit.`);
    }

    const pBakeLoss = parseStrictNonNegNumber(idxBakeLoss !== undefined ? firstRow[idxBakeLoss] : undefined);
    const bakeLossPct = pBakeLoss.kind === "valid" && pBakeLoss.value <= 50 ? pBakeLoss.value : undefined;
    if (pBakeLoss.kind !== "empty" && bakeLossPct === undefined) {
      warnings.push(`Recipe "${name}": ignored invalid Bake Loss (%).`);
    }

    const pHydration = parseStrictNonNegNumber(idxHydration !== undefined ? firstRow[idxHydration] : undefined);
    const hydrationPct = pHydration.kind === "valid" && pHydration.value <= 150 ? pHydration.value : 65;
    if (pHydration.kind !== "empty" && (pHydration.kind !== "valid" || pHydration.value > 150)) {
      warnings.push(`Recipe "${name}": invalid Hydration (%), falling back to 65%.`);
    }

    const pSaltPct = parseStrictNonNegNumber(idxSaltPct !== undefined ? firstRow[idxSaltPct] : undefined);
    const saltPct = pSaltPct.kind === "valid" && pSaltPct.value <= 10 ? pSaltPct.value : 2;
    if (pSaltPct.kind !== "empty" && (pSaltPct.kind !== "valid" || pSaltPct.value > 10)) {
      warnings.push(`Recipe "${name}": invalid Salt (%), falling back to 2%.`);
    }

    const pYeastPct = parseStrictNonNegNumber(idxYeastPct !== undefined ? firstRow[idxYeastPct] : undefined);
    const yeastPct = pYeastPct.kind === "valid" && pYeastPct.value <= 20 ? pYeastPct.value : 0;
    if (pYeastPct.kind !== "empty" && (pYeastPct.kind !== "valid" || pYeastPct.value > 20)) {
      warnings.push(`Recipe "${name}": invalid Yeast (%), falling back to 0%.`);
    }

    const rawYeastType = getCell(firstRow, idxYeastType).toLowerCase();
    const parsedYeastType = YeastTypeSchema.safeParse(rawYeastType);
    const yeastType: YeastType = parsedYeastType.success ? parsedYeastType.data : "idy";
    if (rawYeastType && !parsedYeastType.success) {
      warnings.push(`Recipe "${name}": invalid Yeast Type "${rawYeastType}", falling back to "idy".`);
    }

    const pOilPct = parseStrictNonNegNumber(idxOilPct !== undefined ? firstRow[idxOilPct] : undefined);
    const oilPct = pOilPct.kind === "valid" && pOilPct.value <= 30 ? pOilPct.value : undefined;
    if (pOilPct.kind !== "empty" && oilPct === undefined) {
      warnings.push(`Recipe "${name}": ignored invalid Oil (%).`);
    }

    const pSugarPct = parseStrictNonNegNumber(idxSugarPct !== undefined ? firstRow[idxSugarPct] : undefined);
    const sugarPct = pSugarPct.kind === "valid" && pSugarPct.value <= 30 ? pSugarPct.value : undefined;
    if (pSugarPct.kind !== "empty" && sugarPct === undefined) {
      warnings.push(`Recipe "${name}": ignored invalid Sugar (%).`);
    }

    const rawPrefType = getCell(firstRow, idxPrefType).toLowerCase();
    const parsedPrefType = PrefermentTypeSchema.safeParse(rawPrefType);
    const prefType: PrefermentType = parsedPrefType.success ? parsedPrefType.data : "none";
    if (rawPrefType && !parsedPrefType.success) {
      warnings.push(`Recipe "${name}": invalid Preferment Type "${rawPrefType}", falling back to "none".`);
    }

    const pPrefFlour = parseStrictNonNegNumber(idxPrefFlour !== undefined ? firstRow[idxPrefFlour] : undefined);
    const prefFlourPct = pPrefFlour.kind === "valid" && pPrefFlour.value <= 100 ? pPrefFlour.value : 0;
    if (pPrefFlour.kind !== "empty" && (pPrefFlour.kind !== "valid" || pPrefFlour.value > 100)) {
      warnings.push(`Recipe "${name}": invalid Preferment Flour (%), falling back to 0%.`);
    }

    const pPrefHydration = parseStrictNonNegNumber(
      idxPrefHydration !== undefined ? firstRow[idxPrefHydration] : undefined,
    );
    const prefHydrationPct =
      pPrefHydration.kind === "valid" && pPrefHydration.value >= 30 && pPrefHydration.value <= 150
        ? pPrefHydration.value
        : 100;
    if (
      pPrefHydration.kind !== "empty" &&
      (pPrefHydration.kind !== "valid" || pPrefHydration.value < 30 || pPrefHydration.value > 150)
    ) {
      warnings.push(`Recipe "${name}": invalid Preferment Hydration (%), falling back to 100%.`);
    }

    const pPrefYeast = parseStrictNonNegNumber(
      idxPrefYeastShare !== undefined ? firstRow[idxPrefYeastShare] : undefined,
    );
    const prefYeastSharePct = pPrefYeast.kind === "valid" && pPrefYeast.value <= 100 ? pPrefYeast.value : 100;
    if (pPrefYeast.kind !== "empty" && (pPrefYeast.kind !== "valid" || pPrefYeast.value > 100)) {
      warnings.push(`Recipe "${name}": invalid Preferment Yeast Share (%), falling back to 100%.`);
    }

    const rawToppingsScope = getCell(firstRow, idxToppingsScope).toLowerCase();
    const parsedToppingsScope = BakersToppingsScopeSchema.safeParse(rawToppingsScope);
    const toppingsScope: BakersToppingsScope | undefined = parsedToppingsScope.success
      ? parsedToppingsScope.data
      : undefined;
    if (rawToppingsScope && !parsedToppingsScope.success) {
      warnings.push(`Recipe "${name}": ignored invalid Toppings Scope "${rawToppingsScope}".`);
    }

    const flours: BakersFlourItem[] = [];
    const otherDoughIngredients: BakersAddIn[] = [];
    const toppings: RecipeIngredient[] = [];
    let acceptedRowsInGroup = 0;

    for (const { rowNumber, row } of groupRows) {
      const role = getCell(row, idxRowRole).toLowerCase();
      const itemName = getCell(row, idxItemName);
      if (!itemName) {
        skippedRows += 1;
        warnings.push(`Row ${rowNumber}: missing Item Name.`);
        continue;
      }
      const pAmount = parseStrictNonNegNumber(idxAmount !== undefined ? row[idxAmount] : undefined);
      if (pAmount.kind !== "valid") {
        skippedRows += 1;
        warnings.push(`Row ${rowNumber}: invalid amount for "${itemName}".`);
        continue;
      }
      const per100g = parseMacrosFromRow(row, macroCols, rowNumber, warnings);
      if (!per100g) {
        skippedRows += 1;
        continue;
      }

      const pGi = parseStrictNonNegNumber(idxGi !== undefined ? row[idxGi] : undefined);
      const glycemicIndex = pGi.kind === "valid" && pGi.value <= 100 ? Math.round(pGi.value) : undefined;
      if (pGi.kind !== "empty" && glycemicIndex === undefined) {
        warnings.push(`Row ${rowNumber}: ignored invalid GI value.`);
      }

      if (role === "flour") {
        if (pAmount.value <= 0 || pAmount.value > 100) {
          skippedRows += 1;
          warnings.push(`Row ${rowNumber}: flour percentage must be between 0 and 100.`);
          continue;
        }
        const itemFoodId = getCell(row, idxItemFoodId) || `custom-${makeSlug(itemName)}-${flours.length + 1}`;
        flours.push({
          id: `flour-${flours.length + 1}`,
          foodId: itemFoodId,
          name: itemName,
          per100g,
          ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
          pct: pAmount.value,
        });
        acceptedRowsInGroup += 1;
      } else if (role === "dough-add-in") {
        if (pAmount.value > 100) {
          skippedRows += 1;
          warnings.push(`Row ${rowNumber}: dough add-in percentage must be <= 100.`);
          continue;
        }
        const itemFoodId =
          getCell(row, idxItemFoodId) || `custom-${makeSlug(itemName)}-${otherDoughIngredients.length + 1}`;
        otherDoughIngredients.push({
          id: `addin-${otherDoughIngredients.length + 1}`,
          foodId: itemFoodId,
          name: itemName,
          per100g,
          ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
          pct: pAmount.value,
        });
        acceptedRowsInGroup += 1;
      } else if (role === "topping") {
        if (pAmount.value <= 0) {
          skippedRows += 1;
          warnings.push(`Row ${rowNumber}: topping weight must be positive.`);
          continue;
        }
        const itemFoodId = getCell(row, idxItemFoodId) || `custom-${makeSlug(itemName)}-${toppings.length + 1}`;
        const meta = parseIngredientMeta(row, rowNumber);
        toppings.push({
          id: `top-${toppings.length + 1}`,
          foodId: itemFoodId,
          name: itemName,
          ...meta,
          per100g,
          ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
          grams: pAmount.value,
        });
        acceptedRowsInGroup += 1;
      } else {
        skippedRows += 1;
        warnings.push(`Row ${rowNumber}: unknown baker's Row Role "${role}".`);
      }
    }

    const candidate: BakersRecipe = {
      kind: "bakers",
      id,
      name,
      ...(notes !== undefined ? { notes } : {}),
      bakers: {
        unitCount,
        unitWeightGrams,
        unitLabel,
        ...(slicesPerUnit !== undefined ? { slicesPerUnit } : {}),
        flours,
        hydrationPct,
        saltPct,
        yeastPct,
        yeastType,
        ...(oilPct !== undefined ? { oilPct } : {}),
        ...(sugarPct !== undefined ? { sugarPct } : {}),
        ...(otherDoughIngredients.length > 0 ? { otherDoughIngredients } : {}),
        preferment: {
          type: prefType,
          flourPctOfTotal: prefFlourPct,
          hydrationPct: prefHydrationPct,
          yeastSharePct: prefYeastSharePct,
        },
        ...(bakeLossPct !== undefined ? { bakeLossPct } : {}),
        ...(toppings.length > 0 ? { toppings } : {}),
        ...(toppingsScope !== undefined ? { toppingsScope } : {}),
      },
      ...(cookedWeightGrams !== undefined ? { cookedWeightGrams } : {}),
      updatedAt: timestamp,
    };

    const validated = RecipeSchema.safeParse(candidate);
    if (validated.success) {
      recipes.push(validated.data);
    } else {
      skippedRows += acceptedRowsInGroup;
      warnings.push(`Recipe "${name}": failed validation (${validated.error.issues[0]?.message ?? "invalid data"}).`);
    }
  }

  return {
    recipes,
    format: "diana",
    skippedRows,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Format 2: MacroFactor Recipes CSV Parser
// ---------------------------------------------------------------------------

type ParsedMacroFactorIngredient = {
  name: string;
  servingLabel?: string;
  grams: number;
};

type ParsedMacroFactorIngredientsResult = {
  ingredients: ParsedMacroFactorIngredient[];
  unparsedSegments: string[];
};

const WEIGHT_UNITS = ["grams", "gram", "g", "ml"] as const;

function isAsciiAlphaNum(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Scans a leading `<number> <g|gram|grams|ml>` token in linear O(n) time without backtracking.
 */
function parseLeadingWeightToken(input: string): { grams: number; remainder: string } | null {
  const len = input.length;
  let pos = 0;
  while (pos < len && (input[pos] === " " || input[pos] === "\t")) pos += 1;

  const numStart = pos;
  while (pos < len) {
    const ch = input[pos];
    if ((ch !== undefined && ch >= "0" && ch <= "9") || ch === "." || ch === ",") {
      pos += 1;
    } else {
      break;
    }
  }
  if (pos === numStart) return null;
  const numStr = input.slice(numStart, pos);

  while (pos < len && (input[pos] === " " || input[pos] === "\t")) pos += 1;

  const restLower = input.slice(pos, pos + 6).toLowerCase();
  let unitLen = 0;
  for (const unit of WEIGHT_UNITS) {
    if (restLower.startsWith(unit)) {
      const afterUnitIdx = pos + unit.length;
      if (afterUnitIdx >= len || !isAsciiAlphaNum(input.charCodeAt(afterUnitIdx))) {
        unitLen = unit.length;
        break;
      }
    }
  }
  if (unitLen === 0) return null;

  const parsedNum = parseStrictNonNegNumber(numStr);
  if (parsedNum.kind !== "valid" || parsedNum.value <= 0) return null;

  return {
    grams: parsedNum.value,
    remainder: input.slice(pos + unitLen),
  };
}

/**
 * Parses MacroFactor's `Ingredients` cell containing entries like
 * `Food Name | Serving Qty Label | 267.2 g` separated by newlines or spaces in linear O(n) time.
 */
function parseMacroFactorIngredients(raw: string): ParsedMacroFactorIngredientsResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ingredients: [], unparsedSegments: [] };

  const ingredients: ParsedMacroFactorIngredient[] = [];
  const unparsedSegments: string[] = [];

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const parts = line.split("|");
    if (parts.length < 3) {
      unparsedSegments.push(line.slice(0, 80));
      continue;
    }

    let currentName = parts[0] ?? "";
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const rawServing = (parts[i] ?? "").trim();
      const weightAndNext = parts[i + 1] ?? "";
      const cleanedName = currentName.replace(/^[\s,;]+/, "").trim();
      const parsedWeight = parseLeadingWeightToken(weightAndNext);

      if (!cleanedName || !parsedWeight) {
        const snippet = `${cleanedName || "(unnamed)"} | ${rawServing} | ${weightAndNext.trim()}`.slice(0, 80);
        unparsedSegments.push(snippet);
        currentName = "";
        continue;
      }

      ingredients.push({
        name: cleanedName,
        ...(rawServing ? { servingLabel: rawServing } : {}),
        grams: parsedWeight.grams,
      });
      currentName = parsedWeight.remainder;
    }

    if (parts.length % 2 === 0) {
      const trailing = `${currentName.trim()} | ${(parts[parts.length - 1] ?? "").trim()}`.slice(0, 80);
      unparsedSegments.push(trailing);
    } else if (currentName.trim().length > 0) {
      unparsedSegments.push(currentName.trim().slice(0, 80));
    }
  }

  return { ingredients, unparsedSegments };
}

function buildMacroFactorNotes(
  description: string,
  prepTimeRaw: string,
  cookTimeRaw: string,
  link: string,
): string | undefined {
  const parts: string[] = [];
  if (description) parts.push(description);

  const pPrep = parseStrictNonNegNumber(prepTimeRaw);
  const pCook = parseStrictNonNegNumber(cookTimeRaw);
  const timeParts: string[] = [];
  if (pPrep.kind === "valid" && pPrep.value > 0) {
    timeParts.push(`Prep: ${pPrep.value} min`);
  }
  if (pCook.kind === "valid" && pCook.value > 0) {
    timeParts.push(`Cook: ${pCook.value} min`);
  }
  if (timeParts.length > 0) {
    parts.push(timeParts.join(" · "));
  }

  if (link) parts.push(link);

  return parts.length > 0 ? parts.join("\n") : undefined;
}

function parseMacroFactorRecipesCsv(
  records: readonly string[][],
  colIndex: ReadonlyMap<string, number>,
  timestamp: string,
): RecipeCsvParseResult {
  const idxName = colIndex.get("recipe name");
  const idxTotalWeight = colIndex.get("total weight (g)");
  const idxServingQty = colIndex.get("serving qty");
  const idxIngredients = colIndex.get("ingredients");
  const idxPrepTime = colIndex.get("preparation time (min)");
  const idxCookTime = colIndex.get("cooking time (min)");
  const idxDescription = colIndex.get("description");
  const idxLink = colIndex.get("link");

  const idxKcal = findColumnIndex(colIndex, ["calories (kcal)", "calories"]);
  const idxProtein = findColumnIndex(colIndex, ["protein (g)", "protein"]);
  const idxFat = findColumnIndex(colIndex, ["fat (g)", "fat"]);
  const idxCarbs = findColumnIndex(colIndex, ["carbs (g)", "carbs"]);
  const idxFiber = findColumnIndex(colIndex, ["fiber (g)", "fiber"]);
  const idxSugars = findColumnIndex(colIndex, ["sugars (g)", "sugars"]);
  const idxSatFat = findColumnIndex(colIndex, ["saturated fat (g)", "sat fat (g)", "saturated fat"]);
  const idxSodium = findColumnIndex(colIndex, ["sodium (mg)", "sodium"]);
  const idxAlcohol = findColumnIndex(colIndex, ["alcohol (g)", "alcohol"]);

  const recipes: Recipe[] = [];
  const warnings: string[] = [];
  const generatedNameCounts = new Map<string, number>();
  let skippedRows = 0;

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i];
    if (!row) continue;
    const rowNumber = i + 1;

    const name = getCell(row, idxName);
    if (!name) {
      skippedRows += 1;
      warnings.push(`Row ${rowNumber}: missing Recipe Name.`);
      continue;
    }

    const pTotalWeight = parseStrictNonNegNumber(idxTotalWeight !== undefined ? row[idxTotalWeight] : undefined);
    const totalWeightGrams = pTotalWeight.kind === "valid" && pTotalWeight.value > 0 ? pTotalWeight.value : undefined;
    if (pTotalWeight.kind === "invalid") {
      warnings.push(`Row ${rowNumber}: ignored invalid Total Weight (g) for "${name}".`);
    }

    const pServingQty = parseStrictNonNegNumber(idxServingQty !== undefined ? row[idxServingQty] : undefined);
    const servingsCount = pServingQty.kind === "valid" && pServingQty.value > 0 ? pServingQty.value : 1;
    if (pServingQty.kind !== "empty" && (pServingQty.kind !== "valid" || pServingQty.value <= 0)) {
      warnings.push(`Row ${rowNumber}: invalid Serving Qty for "${name}", falling back to 1.`);
    }

    const pKcal = parseStrictNonNegNumber(idxKcal !== undefined ? row[idxKcal] : undefined);
    const pProtein = parseStrictNonNegNumber(idxProtein !== undefined ? row[idxProtein] : undefined);
    const pFat = parseStrictNonNegNumber(idxFat !== undefined ? row[idxFat] : undefined);
    const pCarbs = parseStrictNonNegNumber(idxCarbs !== undefined ? row[idxCarbs] : undefined);

    if (
      pKcal.kind === "invalid" ||
      pProtein.kind === "invalid" ||
      pFat.kind === "invalid" ||
      pCarbs.kind === "invalid"
    ) {
      skippedRows += 1;
      warnings.push(`Row ${rowNumber}: invalid macro totals for "${name}".`);
      continue;
    }

    const batchKcal = pKcal.kind === "valid" ? pKcal.value : 0;
    const batchProtein = pProtein.kind === "valid" ? pProtein.value : 0;
    const batchFat = pFat.kind === "valid" ? pFat.value : 0;
    const batchCarbs = pCarbs.kind === "valid" ? pCarbs.value : 0;

    const pFiber = parseStrictNonNegNumber(idxFiber !== undefined ? row[idxFiber] : undefined);
    const pSugars = parseStrictNonNegNumber(idxSugars !== undefined ? row[idxSugars] : undefined);
    const pSatFat = parseStrictNonNegNumber(idxSatFat !== undefined ? row[idxSatFat] : undefined);
    const pSodium = parseStrictNonNegNumber(idxSodium !== undefined ? row[idxSodium] : undefined);
    const pAlcohol = parseStrictNonNegNumber(idxAlcohol !== undefined ? row[idxAlcohol] : undefined);

    const batchFiber = pFiber.kind === "valid" ? pFiber.value : undefined;
    const batchSugars = pSugars.kind === "valid" ? pSugars.value : undefined;
    const batchSatFat = pSatFat.kind === "valid" ? pSatFat.value : undefined;
    const batchSalt = pSodium.kind === "valid" ? (pSodium.value * 2.5) / 1000 : undefined;
    const batchAlcohol = pAlcohol.kind === "valid" ? pAlcohol.value : undefined;

    const rawIngredientsText = getCell(row, idxIngredients);
    const { ingredients: parsedIngs, unparsedSegments } = parseMacroFactorIngredients(rawIngredientsText);
    for (const seg of unparsedSegments) {
      warnings.push(`Row ${rowNumber} ("${name}"): could not parse ingredient segment "${seg}".`);
    }

    const effectiveIngs: ParsedMacroFactorIngredient[] =
      parsedIngs.length > 0 ? parsedIngs : [{ name, grams: totalWeightGrams ?? 100 }];

    const sumIngredientGrams = effectiveIngs.reduce((sum, item) => sum + item.grams, 0);
    const scaleTo100g = sumIngredientGrams > 0 ? 100 / sumIngredientGrams : 1;

    const per100g: Macros = {
      kcal: batchKcal * scaleTo100g,
      protein: batchProtein * scaleTo100g,
      fat: batchFat * scaleTo100g,
      carbs: batchCarbs * scaleTo100g,
      ...(batchFiber !== undefined ? { fiber: batchFiber * scaleTo100g } : {}),
      ...(batchSugars !== undefined ? { sugars: batchSugars * scaleTo100g } : {}),
      ...(batchSatFat !== undefined ? { saturatedFat: batchSatFat * scaleTo100g } : {}),
      ...(batchSalt !== undefined ? { salt: batchSalt * scaleTo100g } : {}),
      ...(batchAlcohol !== undefined ? { alcohol: batchAlcohol * scaleTo100g } : {}),
    };

    const ingredients: RecipeIngredient[] = effectiveIngs.map((item, idx) => ({
      id: `ing-${idx + 1}`,
      foodId: `mf-${makeSlug(item.name)}-${idx + 1}`,
      name: item.name,
      source: "custom",
      per100g: { ...per100g },
      grams: item.grams,
      ...(item.servingLabel !== undefined ? { servingLabel: item.servingLabel } : {}),
    }));

    const notes = buildMacroFactorNotes(
      getCell(row, idxDescription),
      getCell(row, idxPrepTime),
      getCell(row, idxCookTime),
      getCell(row, idxLink),
    );

    const nameCount = (generatedNameCounts.get(name) ?? 0) + 1;
    generatedNameCounts.set(name, nameCount);

    const candidate: StandardRecipe = {
      kind: "standard",
      id: makeDeterministicRecipeId("mf-recipe", name, nameCount),
      name,
      ...(notes !== undefined ? { notes } : {}),
      ingredients,
      servingsCount,
      servingLabel: "serving",
      ...(totalWeightGrams !== undefined ? { cookedWeightGrams: totalWeightGrams } : {}),
      updatedAt: timestamp,
    };

    const validated = RecipeSchema.safeParse(candidate);
    if (validated.success) {
      recipes.push(validated.data);
    } else {
      skippedRows += 1;
      warnings.push(
        `Row ${rowNumber} ("${name}"): failed validation (${validated.error.issues[0]?.message ?? "invalid data"}).`,
      );
    }
  }

  return {
    recipes,
    format: "macrofactor",
    skippedRows,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Format 3: Minimal Hand-Crafted Standard Recipe CSV Parser
// ---------------------------------------------------------------------------

function parseSimpleRecipesCsv(
  records: readonly string[][],
  colIndex: ReadonlyMap<string, number>,
  timestamp: string,
): RecipeCsvParseResult {
  const idxId = colIndex.get("recipe id");
  const idxName = colIndex.get("recipe name");
  const idxNotes = colIndex.get("notes");
  const idxServings = findColumnIndex(colIndex, ["servings / units", "servings", "serving qty"]);
  const idxUnitLabel = findColumnIndex(colIndex, ["unit label", "serving label"]);
  const idxCookedWeight = findColumnIndex(colIndex, ["cooked weight (g)", "cooked weight"]);
  const idxItemName = findColumnIndex(colIndex, ["item name", "ingredient name", "ingredient"]);
  const idxItemFoodId = findColumnIndex(colIndex, ["item food id", "food id"]);
  const idxAmount = findColumnIndex(colIndex, ["amount (g or %)", "amount (g)", "amount", "grams", "weight (g)"]);
  const idxGi = findColumnIndex(colIndex, ["gi", "glycemic index"]);

  const macroCols: MacroColIndices = {
    kcal: findColumnIndex(colIndex, ["kcal / 100g", "kcal", "calories / 100g", "calories (kcal)", "calories"]),
    protein: findColumnIndex(colIndex, ["protein / 100g", "protein (g)", "protein"]),
    fat: findColumnIndex(colIndex, ["fat / 100g", "fat (g)", "fat"]),
    carbs: findColumnIndex(colIndex, ["carbs / 100g", "carbs (g)", "carbs"]),
    fiber: findColumnIndex(colIndex, ["fiber / 100g", "fiber (g)", "fiber"]),
    sugars: findColumnIndex(colIndex, ["sugars / 100g", "sugars (g)", "sugars"]),
    satFat: findColumnIndex(colIndex, ["sat fat / 100g", "saturated fat / 100g", "sat fat", "saturated fat"]),
    salt: findColumnIndex(colIndex, ["salt / 100g", "salt (g)", "salt"]),
    alcohol: findColumnIndex(colIndex, ["alcohol / 100g", "alcohol (g)", "alcohol"]),
  };

  const groups = new Map<string, DianaRecipeRow[]>();
  const warnings: string[] = [];
  let skippedRows = 0;

  for (let i = 1; i < records.length; i += 1) {
    const row = records[i];
    if (!row) continue;
    const rowNumber = i + 1;
    const recipeId = getCell(row, idxId);
    const recipeName = getCell(row, idxName);
    if (!recipeName) {
      skippedRows += 1;
      warnings.push(`Row ${rowNumber}: missing Recipe Name.`);
      continue;
    }
    const key = recipeId ? `id:${recipeId}` : `name:${recipeName.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) {
      existing.push({ rowNumber, row });
    } else {
      groups.set(key, [{ rowNumber, row }]);
    }
  }

  const recipes: Recipe[] = [];
  const generatedNameCounts = new Map<string, number>();

  for (const groupRows of groups.values()) {
    const firstEntry = groupRows[0];
    if (!firstEntry) continue;
    const firstRow = firstEntry.row;

    const rawId = getCell(firstRow, idxId);
    const name = getCell(firstRow, idxName);
    let id: string;
    if (rawId) {
      id = capRecipeId(rawId);
    } else {
      const count = (generatedNameCounts.get(name) ?? 0) + 1;
      generatedNameCounts.set(name, count);
      id = makeDeterministicRecipeId("recipe", name, count);
    }
    const notes = getCell(firstRow, idxNotes) || undefined;

    const pServings = parseStrictNonNegNumber(idxServings !== undefined ? firstRow[idxServings] : undefined);
    const servingsCount = pServings.kind === "valid" && pServings.value > 0 ? pServings.value : 1;
    if (pServings.kind !== "empty" && (pServings.kind !== "valid" || pServings.value <= 0)) {
      warnings.push(`Recipe "${name}": invalid Servings / Units, falling back to 1.`);
    }
    const servingLabel = getCell(firstRow, idxUnitLabel) || "serving";

    const pCookedWeight = parseStrictNonNegNumber(
      idxCookedWeight !== undefined ? firstRow[idxCookedWeight] : undefined,
    );
    const cookedWeightGrams =
      pCookedWeight.kind === "valid" && pCookedWeight.value > 0 ? pCookedWeight.value : undefined;

    const ingredients: RecipeIngredient[] = [];
    for (const { rowNumber, row } of groupRows) {
      const itemName = getCell(row, idxItemName);
      if (!itemName) {
        skippedRows += 1;
        warnings.push(`Row ${rowNumber}: missing Item Name.`);
        continue;
      }
      const pAmount = parseStrictNonNegNumber(idxAmount !== undefined ? row[idxAmount] : undefined);
      if (pAmount.kind !== "valid" || pAmount.value <= 0) {
        skippedRows += 1;
        warnings.push(`Row ${rowNumber}: invalid ingredient amount for "${itemName}".`);
        continue;
      }
      const per100g = parseMacrosFromRow(row, macroCols, rowNumber, warnings);
      if (!per100g) {
        skippedRows += 1;
        continue;
      }
      const itemFoodId = getCell(row, idxItemFoodId) || `custom-${makeSlug(itemName)}-${ingredients.length + 1}`;
      const pGi = parseStrictNonNegNumber(idxGi !== undefined ? row[idxGi] : undefined);
      const glycemicIndex = pGi.kind === "valid" && pGi.value <= 100 ? Math.round(pGi.value) : undefined;
      if (pGi.kind !== "empty" && glycemicIndex === undefined) {
        warnings.push(`Row ${rowNumber}: ignored invalid GI value.`);
      }
      ingredients.push({
        id: `ing-${ingredients.length + 1}`,
        foodId: itemFoodId,
        name: itemName,
        source: "custom",
        per100g,
        ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
        grams: pAmount.value,
      });
    }

    const candidate: StandardRecipe = {
      kind: "standard",
      id,
      name,
      ...(notes !== undefined ? { notes } : {}),
      ingredients,
      servingsCount,
      servingLabel,
      ...(cookedWeightGrams !== undefined ? { cookedWeightGrams } : {}),
      updatedAt: timestamp,
    };

    const validated = RecipeSchema.safeParse(candidate);
    if (validated.success) {
      recipes.push(validated.data);
    } else {
      skippedRows += ingredients.length;
      warnings.push(`Recipe "${name}": failed validation (${validated.error.issues[0]?.message ?? "invalid data"}).`);
    }
  }

  return {
    recipes,
    format: "simple",
    skippedRows,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Public Auto-Detecting Entry Point
// ---------------------------------------------------------------------------

/**
 * Parses a Recipe CSV into validated `Recipe` objects, auto-detecting:
 * 1. Diana lossless Recipe CSV (standard & baker's recipes)
 * 2. MacroFactor Recipes CSV (batch totals + multi-ingredient list)
 * 3. Minimal hand-crafted Standard Recipe CSV
 */
export function parseRecipesCsv(input: string, nowIso?: string): RecipeCsvParseResult {
  const records = parseCsvRecords(input);
  if (records.length < 2) {
    return {
      recipes: [],
      format: "diana",
      skippedRows: 0,
      warnings: [],
      error: "CSV file has no data rows.",
    };
  }

  if (records.length > MAX_CSV_ROWS + 1) {
    return {
      recipes: [],
      format: "diana",
      skippedRows: 0,
      warnings: [],
      error: `CSV file exceeds maximum supported row limit (${MAX_CSV_ROWS} rows).`,
    };
  }

  for (let r = 0; r < records.length; r += 1) {
    const row = records[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c];
      if (cell !== undefined && cell.length > MAX_CSV_CELL_CHARS) {
        return {
          recipes: [],
          format: "diana",
          skippedRows: 0,
          warnings: [],
          error: `CSV cell at row ${r + 1} exceeds maximum supported size (64 KB).`,
        };
      }
    }
  }

  const headerRow = records[0];
  if (!headerRow) {
    return {
      recipes: [],
      format: "diana",
      skippedRows: 0,
      warnings: [],
      error: "CSV file is missing a header row.",
    };
  }

  const colIndex = new Map<string, number>();
  headerRow.forEach((h, idx) => {
    colIndex.set(h.trim().toLowerCase(), idx);
  });

  const format = detectCsvFormat(colIndex);
  if (!format) {
    return {
      recipes: [],
      format: "diana",
      skippedRows: 0,
      warnings: [],
      error:
        'Unrecognized recipe CSV headers. Expected Diana Recipe CSV, MacroFactor Recipes CSV ("Recipe Name", "Ingredients", "Calories (kcal)"), or minimal Standard Recipe CSV ("Recipe Name", "Item Name", "Grams", "Kcal", "Protein", "Fat", "Carbs").',
    };
  }

  const timestamp = nowIso && nowIso.trim().length > 0 ? nowIso.trim() : new Date().toISOString();

  switch (format) {
    case "diana":
      return parseDianaRecipesCsv(records, colIndex, timestamp);
    case "macrofactor":
      return parseMacroFactorRecipesCsv(records, colIndex, timestamp);
    case "simple":
      return parseSimpleRecipesCsv(records, colIndex, timestamp);
  }
}
