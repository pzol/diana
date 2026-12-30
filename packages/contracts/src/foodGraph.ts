import { z } from "zod";
import { estimateFoodGlycemicIndex } from "./glycemicIndex";
import { inferFoodHealthMetadata, resolveActiveAllergenSet } from "./healthProfiles";
import {
  aggregateMealNutriScoreInput,
  computeMealNutriScore,
  type MealNutriScoreInput,
  type MealNutriScoreResult,
} from "./nutriScore";
import { computeEntryNutrition, computeTotalGrams, parseDateKey, resolveServing, toDateKey } from "./nutrition";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import { normalizePolish } from "./polishText";
import type {
  AllergenId,
  DateKey,
  FoodEntry,
  FoodItem,
  HealthPreferences,
  NutriScoreGrade,
  NutriScoreSystem,
} from "./schemas";

export const FOOD_CONCEPT_IMAGE_KEYS = [
  "rice",
  "broccoli",
  "olive_oil",
  "buckwheat",
  "poultry",
  "red_meat",
  "ham_deli",
  "fish",
  "seafood",
  "eggs",
  "tofu",
  "yogurt",
  "cottage_cheese",
  "milk",
  "protein_shake",
  "vanilla_protein",
  "cheese",
  "bread",
  "white_bread",
  "tortilla",
  "oats",
  "pasta",
  "potato",
  "sweet_potato",
  "leafy_greens",
  "tomato",
  "cucumber",
  "carrots",
  "mushrooms",
  "berries",
  "banana",
  "apple",
  "citrus",
  "grapes",
  "avocado",
  "pineapple",
  "mango",
  "kiwi",
  "watermelon",
  "melon",
  "pear",
  "peach",
  "plum",
  "cherries",
  "pomegranate",
  "grapefruit",
  "lemon_lime",
  "pomelo",
  "butter",
  "nuts",
  "peanut_butter",
  "honey",
  "legumes",
  "hummus",
  "soup_dish",
  "stew_dish",
  "pierogi_dish",
  "pancakes_waffles",
  "pastry_dessert",
  "cookies",
  "chocolate",
  "savory_snack",
  "coffee",
  "juice_drink",
  "wine_beer",
  "flour_baking",
  "pizza",
  "mayo_sauce",
  "red_sauce",
  "mixed_veg",
  "fiber_powder",
  "snack_drink",
] as const;

export const FoodConceptImageKeySchema = z.enum(FOOD_CONCEPT_IMAGE_KEYS);
export type FoodConceptImageKey = z.infer<typeof FoodConceptImageKeySchema>;

export const FoodConceptMealRoleSchema = z.enum([
  "protein",
  "carb",
  "vegetable",
  "fruit",
  "fat",
  "dairy",
  "condiment",
  "dish",
  "snack",
  "drink",
  "baking",
]);
export type FoodConceptMealRole = z.infer<typeof FoodConceptMealRoleSchema>;

export const FoodFlavorProfileSchema = z.enum(["savory", "sweet", "neutral"]);
export type FoodFlavorProfile = z.infer<typeof FoodFlavorProfileSchema>;

export const FoodGraphEdgeTypeSchema = z.enum(["PAIRS_WITH", "SUBSTITUTE_FOR", "IS_A"]);
export type FoodGraphEdgeType = z.infer<typeof FoodGraphEdgeTypeSchema>;

export const FoodConceptSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9._-]+$/, "Concept id must contain only lowercase letters, digits, dots, underscores, or hyphens"),
  label: z.string().trim().min(1).max(120),
  mealRole: FoodConceptMealRoleSchema,
  flavorProfile: FoodFlavorProfileSchema,
  representativeFoodId: z.string().trim().min(1).max(120),
  typicalPortionGrams: z.number().finite().positive().max(2000),
  imageKey: FoodConceptImageKeySchema,
  categoryFallback: z.string().trim().min(1).max(80).optional(),
  archived: z.boolean().optional(),
});
export type FoodConcept = z.infer<typeof FoodConceptSchema>;

export const FoodGraphEdgeSchema = z.object({
  sourceConceptId: z.string().trim().min(1).max(80),
  targetConceptId: z.string().trim().min(1).max(80),
  relation: FoodGraphEdgeTypeSchema,
  weight: z.number().finite().gt(0).lte(1),
  archived: z.boolean().optional(),
});
export type FoodGraphEdge = z.infer<typeof FoodGraphEdgeSchema>;

export const FoodGraphSnapshotSchema = z.object({
  version: z.number().int().min(1),
  updatedAt: z.string().nullable(),
  concepts: z.array(FoodConceptSchema),
  edges: z.array(FoodGraphEdgeSchema),
});
export type FoodGraphSnapshot = z.infer<typeof FoodGraphSnapshotSchema>;

export const FoodGraphOverlaySchema = z.object({
  updatedAt: z.string().nullable().optional(),
  concepts: z.array(FoodConceptSchema).optional(),
  edges: z.array(FoodGraphEdgeSchema).optional(),
});
export type FoodGraphOverlay = z.infer<typeof FoodGraphOverlaySchema>;

export const BUNDLED_FOOD_GRAPH_VERSION = 6;

export const BUNDLED_FOOD_CONCEPTS: ReadonlyArray<FoodConcept> = [
  // Proteins
  {
    id: "protein.poultry",
    label: "Poultry",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-piers-z-kurczaka",
    typicalPortionGrams: 150,
    imageKey: "poultry",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "poultry.lean",
    label: "Lean poultry",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-piers-z-kurczaka",
    typicalPortionGrams: 150,
    imageKey: "poultry",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "poultry.dark",
    label: "Chicken thigh",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-udko-kurczaka",
    typicalPortionGrams: 150,
    imageKey: "poultry",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "meat.red",
    label: "Red meat",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-mielone-wolowe",
    typicalPortionGrams: 150,
    imageKey: "red_meat",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "meat.processed",
    label: "Cold cuts & sausages",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-szynka-indyk",
    typicalPortionGrams: 45,
    imageKey: "ham_deli",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "protein.fish",
    label: "Fish & seafood",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-losos-swiezy",
    typicalPortionGrams: 150,
    imageKey: "fish",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "fish.fatty",
    label: "Fatty fish",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-losos-swiezy",
    typicalPortionGrams: 150,
    imageKey: "fish",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "fish.lean",
    label: "Lean fish",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-dorsz-filet",
    typicalPortionGrams: 150,
    imageKey: "fish",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "fish.seafood",
    label: "Seafood",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-krewetki",
    typicalPortionGrams: 120,
    imageKey: "seafood",
    categoryFallback: "Mięso i ryby",
  },
  {
    id: "eggs.whole",
    label: "Eggs",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-jajko-kurze",
    typicalPortionGrams: 112,
    imageKey: "eggs",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "plant.tofu",
    label: "Tofu & soy protein",
    mealRole: "protein",
    flavorProfile: "neutral",
    representativeFoodId: "pl-tofu-naturalne",
    typicalPortionGrams: 125,
    imageKey: "tofu",
    categoryFallback: "Mięso i ryby",
  },

  // Dairy & protein supplements
  {
    id: "dairy.yogurt",
    label: "Yogurt & skyr",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-skyr-naturalny",
    typicalPortionGrams: 150,
    imageKey: "yogurt",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.fermented_drink",
    label: "Kefir & buttermilk",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-kefir-naturalny",
    typicalPortionGrams: 250,
    imageKey: "milk",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.cottage",
    label: "Cottage cheese & quark",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-serek-wiejski",
    typicalPortionGrams: 200,
    imageKey: "cottage_cheese",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.cheese",
    label: "Cheese",
    mealRole: "dairy",
    flavorProfile: "savory",
    representativeFoodId: "pl-mozzarella-light",
    typicalPortionGrams: 60,
    imageKey: "cheese",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.milk",
    label: "Milk",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-mleko-2",
    typicalPortionGrams: 250,
    imageKey: "milk",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.plant_milk",
    label: "Plant milk",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-napoj-owsiany",
    typicalPortionGrams: 250,
    imageKey: "milk",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "dairy.cream",
    label: "Cream",
    mealRole: "dairy",
    flavorProfile: "neutral",
    representativeFoodId: "pl-smietana-18",
    typicalPortionGrams: 30,
    imageKey: "yogurt",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "supplement.protein",
    label: "Protein powder",
    mealRole: "protein",
    flavorProfile: "sweet",
    representativeFoodId: "pl-bialko-wpc",
    typicalPortionGrams: 30,
    imageKey: "vanilla_protein",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "supplement.protein_chocolate",
    label: "Chocolate protein powder",
    mealRole: "protein",
    flavorProfile: "sweet",
    representativeFoodId: "pl-bialko-wpc",
    typicalPortionGrams: 30,
    imageKey: "protein_shake",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "supplement.fiber",
    label: "Psyllium & fiber supplements",
    mealRole: "vegetable",
    flavorProfile: "neutral",
    representativeFoodId: "pl-platki-owsiane",
    typicalPortionGrams: 10,
    imageKey: "fiber_powder",
    categoryFallback: "Pieczywo i zboża",
  },

  // Grains, breads & starches
  {
    id: "grain.rice",
    label: "Rice",
    mealRole: "carb",
    flavorProfile: "neutral",
    representativeFoodId: "pl-ryz-ugotowany",
    typicalPortionGrams: 150,
    imageKey: "rice",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "grain.buckwheat",
    label: "Buckwheat",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-kasza-gryczana",
    typicalPortionGrams: 70,
    imageKey: "buckwheat",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "grain.millet_bulgur",
    label: "Millet & bulgur",
    mealRole: "carb",
    flavorProfile: "neutral",
    representativeFoodId: "pl-kasza-bulgur",
    typicalPortionGrams: 70,
    imageKey: "buckwheat",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "grain.oats",
    label: "Oats",
    mealRole: "carb",
    flavorProfile: "neutral",
    representativeFoodId: "pl-platki-owsiane",
    typicalPortionGrams: 60,
    imageKey: "oats",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "grain.pasta",
    label: "Pasta",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-makaron-pszenny",
    typicalPortionGrams: 80,
    imageKey: "pasta",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "grain.pasta_wholegrain",
    label: "Wholegrain pasta",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-makaron-pelnoziarnisty",
    typicalPortionGrams: 80,
    imageKey: "pasta",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "bread.rye_wholegrain",
    label: "Rye & wholegrain bread",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-chleb-zytni",
    typicalPortionGrams: 70,
    imageKey: "bread",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "bread.white",
    label: "White bread & rolls",
    mealRole: "carb",
    flavorProfile: "neutral",
    representativeFoodId: "pl-chleb-pszenny",
    typicalPortionGrams: 70,
    imageKey: "white_bread",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "bread.tortilla",
    label: "Tortilla wrap",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-tortilla-pszenna",
    typicalPortionGrams: 62,
    imageKey: "tortilla",
    categoryFallback: "Pieczywo i zboża",
  },
  {
    id: "starch.potato",
    label: "Potatoes",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-ziemniaki",
    typicalPortionGrams: 200,
    imageKey: "potato",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "starch.sweet_potato",
    label: "Sweet potatoes",
    mealRole: "carb",
    flavorProfile: "savory",
    representativeFoodId: "pl-bataty",
    typicalPortionGrams: 200,
    imageKey: "sweet_potato",
    categoryFallback: "Owoce i warzywa",
  },

  // Vegetables & legumes
  {
    id: "veg.cruciferous",
    label: "Broccoli & cruciferous",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-brokuly",
    typicalPortionGrams: 150,
    imageKey: "broccoli",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.leafy",
    label: "Leafy greens",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-szpinak",
    typicalPortionGrams: 80,
    imageKey: "leafy_greens",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.tomato_pepper",
    label: "Tomato & bell pepper",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-pomidor",
    typicalPortionGrams: 140,
    imageKey: "tomato",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.tomato_sauce",
    label: "Tomato passata",
    mealRole: "condiment",
    flavorProfile: "savory",
    representativeFoodId: "pl-passata-pomidorowa",
    typicalPortionGrams: 150,
    imageKey: "tomato",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.cucumber",
    label: "Cucumber",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-ogorek-zielony",
    typicalPortionGrams: 120,
    imageKey: "cucumber",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.root",
    label: "Carrots & root veg",
    mealRole: "vegetable",
    flavorProfile: "neutral",
    representativeFoodId: "pl-marchewka",
    typicalPortionGrams: 100,
    imageKey: "carrots",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.squash_mushroom",
    label: "Zucchini & mushrooms",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-cukinia",
    typicalPortionGrams: 150,
    imageKey: "mushrooms",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.fermented",
    label: "Pickles & sauerkraut",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-ogorek-kiszony",
    typicalPortionGrams: 100,
    imageKey: "cucumber",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "veg.mixed",
    label: "Mixed vegetables",
    mealRole: "vegetable",
    flavorProfile: "savory",
    representativeFoodId: "pl-brokuly",
    typicalPortionGrams: 150,
    imageKey: "mixed_veg",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "legume.beans_chickpeas",
    label: "Beans & chickpeas",
    mealRole: "protein",
    flavorProfile: "savory",
    representativeFoodId: "pl-ciecierzyca",
    typicalPortionGrams: 120,
    imageKey: "legumes",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "legume.hummus",
    label: "Hummus",
    mealRole: "condiment",
    flavorProfile: "savory",
    representativeFoodId: "pl-hummus",
    typicalPortionGrams: 50,
    imageKey: "hummus",
    categoryFallback: "Tłuszcze i orzechy",
  },

  // Fruits
  {
    id: "fruit.berries",
    label: "Berries",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-borowki",
    typicalPortionGrams: 100,
    imageKey: "berries",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.banana",
    label: "Banana",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-banan",
    typicalPortionGrams: 120,
    imageKey: "banana",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.apple",
    label: "Apples",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-jablko",
    typicalPortionGrams: 160,
    imageKey: "apple",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.apple_citrus",
    label: "Citrus & orchard fruits",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-mandarynka",
    typicalPortionGrams: 160,
    imageKey: "citrus",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.grapes",
    label: "Grapes",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-winogrona",
    typicalPortionGrams: 120,
    imageKey: "grapes",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.avocado",
    label: "Avocado",
    mealRole: "fat",
    flavorProfile: "neutral",
    representativeFoodId: "pl-awokado",
    typicalPortionGrams: 70,
    imageKey: "avocado",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.pineapple",
    label: "Pineapple",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-ananas",
    typicalPortionGrams: 150,
    imageKey: "pineapple",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.mango",
    label: "Mango",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-mango",
    typicalPortionGrams: 150,
    imageKey: "mango",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.kiwi",
    label: "Kiwi",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-kiwi",
    typicalPortionGrams: 75,
    imageKey: "kiwi",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.watermelon",
    label: "Watermelon",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-arbuz",
    typicalPortionGrams: 200,
    imageKey: "watermelon",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.melon",
    label: "Melon",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-melon",
    typicalPortionGrams: 150,
    imageKey: "melon",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.pear",
    label: "Pears",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-gruszka",
    typicalPortionGrams: 180,
    imageKey: "pear",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.peach",
    label: "Peaches, nectarines & apricots",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-brzoskwinia",
    typicalPortionGrams: 150,
    imageKey: "peach",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.plum",
    label: "Plums",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-sliwka",
    typicalPortionGrams: 135,
    imageKey: "plum",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.cherries",
    label: "Cherries",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-czeresnie",
    typicalPortionGrams: 150,
    imageKey: "cherries",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.pomegranate",
    label: "Pomegranate",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-granat",
    typicalPortionGrams: 100,
    imageKey: "pomegranate",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.grapefruit",
    label: "Grapefruit",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-grejpfrut",
    typicalPortionGrams: 125,
    imageKey: "grapefruit",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.lemon_lime",
    label: "Lemons & limes",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-cytryna",
    typicalPortionGrams: 30,
    imageKey: "lemon_lime",
    categoryFallback: "Owoce i warzywa",
  },
  {
    id: "fruit.pomelo",
    label: "Pomelo",
    mealRole: "fruit",
    flavorProfile: "sweet",
    representativeFoodId: "pl-pomelo",
    typicalPortionGrams: 300,
    imageKey: "pomelo",
    categoryFallback: "Owoce i warzywa",
  },

  // Fats & condiments
  {
    id: "fat.olive_oil",
    label: "Olive & cooking oil",
    mealRole: "fat",
    flavorProfile: "savory",
    representativeFoodId: "pl-oliwa-z-oliwek",
    typicalPortionGrams: 10,
    imageKey: "olive_oil",
    categoryFallback: "Tłuszcze i orzechy",
  },
  {
    id: "fat.butter",
    label: "Butter",
    mealRole: "fat",
    flavorProfile: "neutral",
    representativeFoodId: "pl-maslo-82",
    typicalPortionGrams: 10,
    imageKey: "butter",
    categoryFallback: "Nabiał i jaja",
  },
  {
    id: "fat.nuts_seeds",
    label: "Nuts & seeds",
    mealRole: "fat",
    flavorProfile: "neutral",
    representativeFoodId: "pl-orzechy-wloskie",
    typicalPortionGrams: 25,
    imageKey: "nuts",
    categoryFallback: "Tłuszcze i orzechy",
  },
  {
    id: "fat.peanut_butter",
    label: "Peanut butter",
    mealRole: "fat",
    flavorProfile: "neutral",
    representativeFoodId: "pl-maslo-orzechowe",
    typicalPortionGrams: 20,
    imageKey: "peanut_butter",
    categoryFallback: "Tłuszcze i orzechy",
  },
  {
    id: "condiment.savory",
    label: "Creamy sauces & dips",
    mealRole: "condiment",
    flavorProfile: "savory",
    representativeFoodId: "pl-majonez",
    typicalPortionGrams: 20,
    imageKey: "mayo_sauce",
    categoryFallback: "Tłuszcze i orzechy",
  },
  {
    id: "condiment.red_sauce",
    label: "Ketchup, chili & BBQ sauces",
    mealRole: "condiment",
    flavorProfile: "savory",
    representativeFoodId: "pl-ketchup",
    typicalPortionGrams: 20,
    imageKey: "red_sauce",
    categoryFallback: "Tłuszcze i orzechy",
  },
  {
    id: "condiment.sweet",
    label: "Honey & syrups",
    mealRole: "condiment",
    flavorProfile: "sweet",
    representativeFoodId: "pl-miod-pszczeli",
    typicalPortionGrams: 15,
    imageKey: "honey",
    categoryFallback: "Tłuszcze i orzechy",
  },

  // Dishes, snacks, drinks & baking
  {
    id: "dish.polish_savory",
    label: "Savory dishes",
    mealRole: "dish",
    flavorProfile: "savory",
    representativeFoodId: "pl-pierogi-ruskie",
    typicalPortionGrams: 250,
    imageKey: "pierogi_dish",
    categoryFallback: "Polskie dania",
  },
  {
    id: "dish.pizza",
    label: "Pizza",
    mealRole: "dish",
    flavorProfile: "savory",
    representativeFoodId: "pl-pizza-margherita",
    typicalPortionGrams: 150,
    imageKey: "pizza",
    categoryFallback: "Polskie dania",
  },
  {
    id: "dish.soup",
    label: "Soups",
    mealRole: "dish",
    flavorProfile: "savory",
    representativeFoodId: "pl-pomidorowa",
    typicalPortionGrams: 300,
    imageKey: "soup_dish",
    categoryFallback: "Polskie dania",
  },
  {
    id: "dish.stew",
    label: "Stews, curries & chili",
    mealRole: "dish",
    flavorProfile: "savory",
    representativeFoodId: "pl-bigos",
    typicalPortionGrams: 250,
    imageKey: "stew_dish",
    categoryFallback: "Polskie dania",
  },
  {
    id: "dish.sweet",
    label: "Sweet dishes",
    mealRole: "dish",
    flavorProfile: "sweet",
    representativeFoodId: "pl-nalesniki-z-serem",
    typicalPortionGrams: 200,
    imageKey: "pancakes_waffles",
    categoryFallback: "Polskie dania",
  },
  {
    id: "snack.sweet",
    label: "Pastries & cakes",
    mealRole: "snack",
    flavorProfile: "sweet",
    representativeFoodId: "pl-paczek",
    typicalPortionGrams: 60,
    imageKey: "pastry_dessert",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "snack.cookies",
    label: "Cookies & biscuits",
    mealRole: "snack",
    flavorProfile: "sweet",
    representativeFoodId: "pl-drozdzowka-ser",
    typicalPortionGrams: 30,
    imageKey: "cookies",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "snack.chocolate",
    label: "Chocolate",
    mealRole: "snack",
    flavorProfile: "sweet",
    representativeFoodId: "pl-czekolada-gorzka",
    typicalPortionGrams: 25,
    imageKey: "chocolate",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "snack.savory",
    label: "Savory snacks",
    mealRole: "snack",
    flavorProfile: "savory",
    representativeFoodId: "pl-chipsy",
    typicalPortionGrams: 30,
    imageKey: "savory_snack",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "drink.coffee_tea",
    label: "Coffee & tea",
    mealRole: "drink",
    flavorProfile: "neutral",
    representativeFoodId: "pl-kawa-czarna",
    typicalPortionGrams: 200,
    imageKey: "coffee",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "drink.soft",
    label: "Juices & soft drinks",
    mealRole: "drink",
    flavorProfile: "sweet",
    representativeFoodId: "pl-sok-pomaranczowy",
    typicalPortionGrams: 250,
    imageKey: "juice_drink",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "drink.water",
    label: "Water",
    mealRole: "drink",
    flavorProfile: "neutral",
    representativeFoodId: "pl-woda",
    typicalPortionGrams: 250,
    imageKey: "juice_drink",
    categoryFallback: "Pieczenie i mąki",
  },
  {
    id: "drink.alcohol",
    label: "Alcoholic drinks",
    mealRole: "drink",
    flavorProfile: "neutral",
    representativeFoodId: "pl-piwo-jasne",
    typicalPortionGrams: 330,
    imageKey: "wine_beer",
    categoryFallback: "Przekąski i napoje",
  },
  {
    id: "baking.flour",
    label: "Flours & starters",
    mealRole: "baking",
    flavorProfile: "neutral",
    representativeFoodId: "pl-maka-pszenna-550",
    typicalPortionGrams: 50,
    imageKey: "flour_baking",
    categoryFallback: "Pieczenie i mąki",
  },
  {
    id: "baking.leavening_salt",
    label: "Yeast & salt",
    mealRole: "baking",
    flavorProfile: "neutral",
    representativeFoodId: "pl-sol",
    typicalPortionGrams: 5,
    imageKey: "flour_baking",
    categoryFallback: "Pieczenie i mąki",
  },
];

export const POLISH_STAPLE_CONCEPT_MAP: Readonly<Record<string, string>> = {
  // Nabiał i jaja
  "pl-jajko-kurze": "eggs.whole",
  "pl-twarog-poltlusty": "dairy.cottage",
  "pl-twarog-chudy": "dairy.cottage",
  "pl-twarog-tlusty": "dairy.cottage",
  "pl-serek-wiejski": "dairy.cottage",
  "pl-serek-wiejski-lekki": "dairy.cottage",
  "pl-skyr-naturalny": "dairy.yogurt",
  "pl-skyr-pitny": "dairy.fermented_drink",
  "pl-jogurt-naturalny": "dairy.yogurt",
  "pl-jogurt-grecki": "dairy.yogurt",
  "pl-kefir-naturalny": "dairy.fermented_drink",
  "pl-maslanka-naturalna": "dairy.fermented_drink",
  "pl-mleko-2": "dairy.milk",
  "pl-mleko-32": "dairy.milk",
  "pl-napoj-owsiany": "dairy.plant_milk",
  "pl-ser-gouda": "dairy.cheese",
  "pl-mozzarella": "dairy.cheese",
  "pl-mozzarella-light": "dairy.cheese",
  "pl-ser-feta": "dairy.cheese",
  "pl-ser-almette": "dairy.cheese",
  "pl-maslo-82": "fat.butter",
  "pl-smietana-18": "dairy.cream",
  "pl-bialko-wpc": "supplement.protein",

  // Mięso, ryby i białko roślinne
  "pl-piers-z-kurczaka": "poultry.lean",
  "pl-piers-kurczaka-pieczona": "poultry.lean",
  "pl-piers-z-indyka": "poultry.lean",
  "pl-udko-kurczaka": "poultry.dark",
  "pl-mielone-indyk": "poultry.lean",
  "pl-mielone-wolowe": "meat.red",
  "pl-schab-surowy": "meat.red",
  "pl-szynka-indyk": "meat.processed",
  "pl-szynka-wieprzowa": "meat.processed",
  "pl-kabanosy": "meat.processed",
  "pl-parowki-z-szynki": "meat.processed",
  "pl-losos-swiezy": "fish.fatty",
  "pl-losos-wedzony": "fish.fatty",
  "pl-tunczyk-sos-wlasny": "fish.lean",
  "pl-dorsz-filet": "fish.lean",
  "pl-makrela-wedzona": "fish.fatty",
  "pl-sledz-matjas": "fish.fatty",
  "pl-krewetki": "fish.seafood",
  "pl-tofu-naturalne": "plant.tofu",
  "pl-tofu-wedzone": "plant.tofu",

  // Pieczywo i zboża
  "pl-chleb-zytni": "bread.rye_wholegrain",
  "pl-chleb-pszenny": "bread.white",
  "pl-bulka-kajzerka": "bread.white",
  "pl-bulka-grahamka": "bread.rye_wholegrain",
  "pl-tortilla-pszenna": "bread.tortilla",
  "pl-platki-owsiane": "grain.oats",
  "pl-ryz-bialy": "grain.rice",
  "pl-ryz-basmati": "grain.rice",
  "pl-ryz-ugotowany": "grain.rice",
  "pl-kasza-gryczana": "grain.buckwheat",
  "pl-kasza-jaglana": "grain.millet_bulgur",
  "pl-kasza-bulgur": "grain.millet_bulgur",
  "pl-makaron-pszenny": "grain.pasta",
  "pl-makaron-pelnoziarnisty": "grain.pasta_wholegrain",
  "pl-wafle-ryzowe": "bread.white",
  "pl-pieczywo-wasa": "bread.rye_wholegrain",

  // Owoce i warzywa
  "pl-banan": "fruit.banana",
  "pl-jablko": "fruit.apple",
  "pl-pomarancza": "fruit.apple_citrus",
  "pl-mandarynka": "fruit.apple_citrus",
  "pl-pomelo": "fruit.pomelo",
  "pl-ananas": "fruit.pineapple",
  "pl-mango": "fruit.mango",
  "pl-kiwi": "fruit.kiwi",
  "pl-grejpfrut": "fruit.grapefruit",
  "pl-cytryna": "fruit.lemon_lime",
  "pl-limonka": "fruit.lemon_lime",
  "pl-granat": "fruit.pomegranate",
  "pl-arbuz": "fruit.watermelon",
  "pl-melon": "fruit.melon",
  "pl-gruszka": "fruit.pear",
  "pl-brzoskwinia": "fruit.peach",
  "pl-nektarynka": "fruit.peach",
  "pl-sliwka": "fruit.plum",
  "pl-morela": "fruit.peach",
  "pl-czeresnie": "fruit.cherries",
  "pl-wisnie": "fruit.cherries",
  "pl-borowki": "fruit.berries",
  "pl-truskawki": "fruit.berries",
  "pl-maliny": "fruit.berries",
  "pl-jezyny": "fruit.berries",
  "pl-porzeczki": "fruit.berries",
  "pl-agrest": "fruit.berries",
  "pl-jagody": "fruit.berries",
  "pl-winogrona": "fruit.grapes",
  "pl-awokado": "fruit.avocado",
  "pl-ziemniaki": "starch.potato",
  "pl-bataty": "starch.sweet_potato",
  "pl-pomidor": "veg.tomato_pepper",
  "pl-ogorek-zielony": "veg.cucumber",
  "pl-ogorek-kiszony": "veg.fermented",
  "pl-papryka-czerwona": "veg.tomato_pepper",
  "pl-brokuly": "veg.cruciferous",
  "pl-marchewka": "veg.root",
  "pl-szpinak": "veg.leafy",
  "pl-cukinia": "veg.squash_mushroom",
  "pl-pieczarki": "veg.squash_mushroom",
  "pl-kapusta-kiszona": "veg.fermented",
  "pl-fasola-czerwona": "legume.beans_chickpeas",
  "pl-ciecierzyca": "legume.beans_chickpeas",
  "pl-passata-pomidorowa": "veg.tomato_sauce",

  // Tłuszcze i orzechy
  "pl-oliwa-z-oliwek": "fat.olive_oil",
  "pl-olej-rzepakowy": "fat.olive_oil",
  "pl-maslo-orzechowe": "fat.peanut_butter",
  "pl-orzechy-wloskie": "fat.nuts_seeds",
  "pl-migdaly": "fat.nuts_seeds",
  "pl-orzechy-nerkowca": "fat.nuts_seeds",
  "pl-pestki-dyni": "fat.nuts_seeds",
  "pl-majonez": "condiment.savory",
  "pl-ketchup": "condiment.red_sauce",
  "pl-hummus": "legume.hummus",
  "pl-miod-pszczeli": "condiment.sweet",

  // Polskie dania
  "pl-pierogi-ruskie": "dish.polish_savory",
  "pl-pierogi-z-miesem": "dish.polish_savory",
  "pl-zurek": "dish.soup",
  "pl-rosol": "dish.soup",
  "pl-pomidorowa": "dish.soup",
  "pl-kotlet-schabowy": "dish.polish_savory",
  "pl-golabki": "dish.polish_savory",
  "pl-bigos": "dish.stew",
  "pl-nalesniki-z-serem": "dish.sweet",
  "pl-placki-ziemniaczane": "dish.polish_savory",
  "pl-jajecznica": "eggs.whole",
  "pl-pizza-margherita": "dish.pizza",
  "pl-kebab-tortilla": "bread.tortilla",

  // Przekąski i napoje
  "pl-czekolada-gorzka": "snack.chocolate",
  "pl-czekolada-mleczna": "snack.chocolate",
  "pl-baton-proteinowy": "snack.chocolate",
  "pl-paczek": "snack.sweet",
  "pl-drozdzowka-ser": "snack.sweet",
  "pl-chipsy": "snack.savory",
  "pl-kawa-czarna": "drink.coffee_tea",
  "pl-kawa-latte": "drink.coffee_tea",
  "pl-sok-pomaranczowy": "drink.soft",
  "pl-cola-zero": "drink.soft",
  "pl-cola-klasyczna": "drink.soft",
  "pl-piwo-jasne": "drink.alcohol",
  "pl-piwo-ipa": "drink.alcohol",
  "pl-piwo-stout": "drink.alcohol",
  "pl-piwo-pszeniczne": "drink.alcohol",
  "pl-piwo-bezalkoholowe": "drink.alcohol",
  "pl-wino-czerwone": "drink.alcohol",
  "pl-wino-biale": "drink.alcohol",
  "pl-wino-rozowe": "drink.alcohol",
  "pl-wino-polslodkie": "drink.alcohol",
  "pl-prosecco": "drink.alcohol",
  "pl-cydr": "drink.alcohol",
  "pl-hard-seltzer": "drink.alcohol",
  "pl-wodka": "drink.alcohol",
  "pl-tequila": "drink.alcohol",
  "pl-whisky": "drink.alcohol",
  "pl-gin": "drink.alcohol",
  "pl-rum": "drink.alcohol",
  "pl-brandy-koniak": "drink.alcohol",
  "pl-likier-ziolowy": "drink.alcohol",
  "pl-baileys": "drink.alcohol",
  "pl-nalewka": "drink.alcohol",
  "pl-aperol-spritz": "drink.alcohol",
  "pl-gin-tonic": "drink.alcohol",
  "pl-margarita": "drink.alcohol",
  "pl-mojito": "drink.alcohol",
  "pl-negroni": "drink.alcohol",
  "pl-old-fashioned": "drink.alcohol",

  // Pieczenie i mąki
  "pl-maka-pszenna-00": "baking.flour",
  "pl-maka-pszenna-550": "baking.flour",
  "pl-maka-pszenna-750": "baking.flour",
  "pl-maka-zytnia-2000": "baking.flour",
  "pl-semolina": "baking.flour",
  "pl-woda": "drink.water",
  "pl-sol": "baking.leavening_salt",
  "pl-drozdze-suszone": "baking.leavening_salt",
  "pl-drozdze-swieze": "baking.leavening_salt",
  "pl-zakwas-chlebowy": "baking.flour",
};

function edge(
  sourceConceptId: string,
  targetConceptId: string,
  relation: FoodGraphEdgeType,
  weight: number,
): FoodGraphEdge {
  return { sourceConceptId, targetConceptId, relation, weight };
}

export const BUNDLED_FOOD_GRAPH_EDGES: ReadonlyArray<FoodGraphEdge> = [
  // Taxonomy inheritance (IS_A)
  edge("poultry.lean", "protein.poultry", "IS_A", 1),
  edge("poultry.dark", "protein.poultry", "IS_A", 1),
  edge("fish.fatty", "protein.fish", "IS_A", 1),
  edge("fish.lean", "protein.fish", "IS_A", 1),
  edge("fish.seafood", "protein.fish", "IS_A", 1),

  // Substitutions (SUBSTITUTE_FOR)
  edge("grain.rice", "grain.buckwheat", "SUBSTITUTE_FOR", 0.85),
  edge("grain.rice", "grain.millet_bulgur", "SUBSTITUTE_FOR", 0.8),
  edge("grain.pasta", "grain.pasta_wholegrain", "SUBSTITUTE_FOR", 0.9),
  edge("bread.white", "bread.rye_wholegrain", "SUBSTITUTE_FOR", 0.9),
  edge("starch.potato", "starch.sweet_potato", "SUBSTITUTE_FOR", 0.85),
  edge("starch.potato", "grain.buckwheat", "SUBSTITUTE_FOR", 0.75),
  edge("meat.red", "poultry.lean", "SUBSTITUTE_FOR", 0.8),
  edge("meat.red", "fish.fatty", "SUBSTITUTE_FOR", 0.75),
  edge("meat.red", "plant.tofu", "SUBSTITUTE_FOR", 0.7),
  edge("meat.processed", "poultry.lean", "SUBSTITUTE_FOR", 0.85),
  edge("meat.processed", "eggs.whole", "SUBSTITUTE_FOR", 0.75),
  edge("meat.processed", "dairy.cottage", "SUBSTITUTE_FOR", 0.75),
  edge("fat.butter", "fat.olive_oil", "SUBSTITUTE_FOR", 0.85),
  edge("fat.butter", "fruit.avocado", "SUBSTITUTE_FOR", 0.8),
  edge("condiment.savory", "legume.hummus", "SUBSTITUTE_FOR", 0.8),
  edge("condiment.savory", "veg.tomato_sauce", "SUBSTITUTE_FOR", 0.8),
  edge("dairy.cream", "dairy.yogurt", "SUBSTITUTE_FOR", 0.85),
  edge("dairy.milk", "dairy.plant_milk", "SUBSTITUTE_FOR", 0.8),
  edge("snack.sweet", "fruit.berries", "SUBSTITUTE_FOR", 0.8),
  edge("snack.sweet", "fruit.apple_citrus", "SUBSTITUTE_FOR", 0.75),
  edge("snack.savory", "fat.nuts_seeds", "SUBSTITUTE_FOR", 0.8),

  // Culinary pairings (PAIRS_WITH) — Poultry
  edge("protein.poultry", "grain.rice", "PAIRS_WITH", 0.95),
  edge("protein.poultry", "grain.buckwheat", "PAIRS_WITH", 0.9),
  edge("protein.poultry", "grain.millet_bulgur", "PAIRS_WITH", 0.8),
  edge("protein.poultry", "starch.potato", "PAIRS_WITH", 0.85),
  edge("protein.poultry", "starch.sweet_potato", "PAIRS_WITH", 0.85),
  edge("protein.poultry", "grain.pasta_wholegrain", "PAIRS_WITH", 0.8),
  edge("protein.poultry", "veg.cruciferous", "PAIRS_WITH", 0.95),
  edge("protein.poultry", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("protein.poultry", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("protein.poultry", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("protein.poultry", "veg.squash_mushroom", "PAIRS_WITH", 0.8),
  edge("protein.poultry", "veg.root", "PAIRS_WITH", 0.75),
  edge("protein.poultry", "veg.fermented", "PAIRS_WITH", 0.8),
  edge("protein.poultry", "fat.olive_oil", "PAIRS_WITH", 0.9),
  edge("protein.poultry", "fruit.avocado", "PAIRS_WITH", 0.8),
  edge("protein.poultry", "legume.beans_chickpeas", "PAIRS_WITH", 0.75),

  // Red meat
  edge("meat.red", "starch.potato", "PAIRS_WITH", 0.9),
  edge("meat.red", "grain.buckwheat", "PAIRS_WITH", 0.9),
  edge("meat.red", "grain.rice", "PAIRS_WITH", 0.8),
  edge("meat.red", "grain.pasta_wholegrain", "PAIRS_WITH", 0.8),
  edge("meat.red", "veg.cruciferous", "PAIRS_WITH", 0.9),
  edge("meat.red", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("meat.red", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("meat.red", "veg.tomato_sauce", "PAIRS_WITH", 0.85),
  edge("meat.red", "veg.fermented", "PAIRS_WITH", 0.9),
  edge("meat.red", "veg.squash_mushroom", "PAIRS_WITH", 0.8),
  edge("meat.red", "veg.root", "PAIRS_WITH", 0.75),
  edge("meat.red", "fat.olive_oil", "PAIRS_WITH", 0.8),
  edge("meat.red", "legume.beans_chickpeas", "PAIRS_WITH", 0.8),

  // Processed meat (sandwiches / breakfast)
  edge("meat.processed", "bread.rye_wholegrain", "PAIRS_WITH", 0.9),
  edge("meat.processed", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("meat.processed", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("meat.processed", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("meat.processed", "veg.fermented", "PAIRS_WITH", 0.8),
  edge("meat.processed", "eggs.whole", "PAIRS_WITH", 0.8),

  // Fish & seafood
  edge("protein.fish", "grain.rice", "PAIRS_WITH", 0.9),
  edge("protein.fish", "grain.buckwheat", "PAIRS_WITH", 0.85),
  edge("protein.fish", "grain.millet_bulgur", "PAIRS_WITH", 0.8),
  edge("protein.fish", "starch.potato", "PAIRS_WITH", 0.85),
  edge("protein.fish", "starch.sweet_potato", "PAIRS_WITH", 0.85),
  edge("protein.fish", "veg.cruciferous", "PAIRS_WITH", 0.95),
  edge("protein.fish", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("protein.fish", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("protein.fish", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("protein.fish", "veg.squash_mushroom", "PAIRS_WITH", 0.8),
  edge("protein.fish", "veg.fermented", "PAIRS_WITH", 0.8),
  edge("protein.fish", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("protein.fish", "fruit.avocado", "PAIRS_WITH", 0.9),
  edge("protein.fish", "bread.rye_wholegrain", "PAIRS_WITH", 0.8),

  // Eggs
  edge("eggs.whole", "bread.rye_wholegrain", "PAIRS_WITH", 0.95),
  edge("eggs.whole", "bread.white", "PAIRS_WITH", 0.8),
  edge("eggs.whole", "bread.tortilla", "PAIRS_WITH", 0.8),
  edge("eggs.whole", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("eggs.whole", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("eggs.whole", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("eggs.whole", "veg.squash_mushroom", "PAIRS_WITH", 0.8),
  edge("eggs.whole", "fruit.avocado", "PAIRS_WITH", 0.9),
  edge("eggs.whole", "dairy.cottage", "PAIRS_WITH", 0.85),
  edge("eggs.whole", "dairy.cheese", "PAIRS_WITH", 0.75),
  edge("eggs.whole", "fat.olive_oil", "PAIRS_WITH", 0.8),
  edge("eggs.whole", "fat.butter", "PAIRS_WITH", 0.75),

  // Tofu
  edge("plant.tofu", "grain.rice", "PAIRS_WITH", 0.9),
  edge("plant.tofu", "grain.buckwheat", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "grain.millet_bulgur", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "grain.pasta_wholegrain", "PAIRS_WITH", 0.8),
  edge("plant.tofu", "veg.cruciferous", "PAIRS_WITH", 0.95),
  edge("plant.tofu", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("plant.tofu", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "veg.squash_mushroom", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "veg.root", "PAIRS_WITH", 0.8),
  edge("plant.tofu", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "fruit.avocado", "PAIRS_WITH", 0.85),
  edge("plant.tofu", "legume.beans_chickpeas", "PAIRS_WITH", 0.75),

  // Dairy & breakfast bowls
  edge("dairy.yogurt", "fruit.berries", "PAIRS_WITH", 0.95),
  edge("dairy.yogurt", "fruit.banana", "PAIRS_WITH", 0.9),
  edge("dairy.yogurt", "fruit.apple_citrus", "PAIRS_WITH", 0.8),
  edge("dairy.yogurt", "grain.oats", "PAIRS_WITH", 0.95),
  edge("dairy.yogurt", "fat.nuts_seeds", "PAIRS_WITH", 0.9),
  edge("dairy.yogurt", "fat.peanut_butter", "PAIRS_WITH", 0.85),
  edge("dairy.yogurt", "condiment.sweet", "PAIRS_WITH", 0.7),
  edge("dairy.yogurt", "supplement.protein", "PAIRS_WITH", 0.85),

  edge("dairy.cottage", "bread.rye_wholegrain", "PAIRS_WITH", 0.9),
  edge("dairy.cottage", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("dairy.cottage", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("dairy.cottage", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("dairy.cottage", "fruit.berries", "PAIRS_WITH", 0.85),
  edge("dairy.cottage", "fruit.banana", "PAIRS_WITH", 0.8),
  edge("dairy.cottage", "fat.nuts_seeds", "PAIRS_WITH", 0.8),
  edge("dairy.cottage", "fruit.avocado", "PAIRS_WITH", 0.8),
  edge("dairy.cottage", "grain.oats", "PAIRS_WITH", 0.75),

  edge("dairy.cheese", "bread.rye_wholegrain", "PAIRS_WITH", 0.9),
  edge("dairy.cheese", "bread.white", "PAIRS_WITH", 0.8),
  edge("dairy.cheese", "bread.tortilla", "PAIRS_WITH", 0.8),
  edge("dairy.cheese", "veg.tomato_pepper", "PAIRS_WITH", 0.95),
  edge("dairy.cheese", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("dairy.cheese", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("dairy.cheese", "grain.pasta_wholegrain", "PAIRS_WITH", 0.8),
  edge("dairy.cheese", "veg.tomato_sauce", "PAIRS_WITH", 0.85),
  edge("dairy.cheese", "fruit.avocado", "PAIRS_WITH", 0.8),

  edge("dairy.milk", "grain.oats", "PAIRS_WITH", 0.95),
  edge("dairy.milk", "fruit.banana", "PAIRS_WITH", 0.85),
  edge("dairy.milk", "fruit.berries", "PAIRS_WITH", 0.85),
  edge("dairy.milk", "supplement.protein", "PAIRS_WITH", 0.9),
  edge("dairy.milk", "drink.coffee_tea", "PAIRS_WITH", 0.8),

  edge("dairy.plant_milk", "grain.oats", "PAIRS_WITH", 0.95),
  edge("dairy.plant_milk", "fruit.berries", "PAIRS_WITH", 0.85),
  edge("dairy.plant_milk", "fruit.banana", "PAIRS_WITH", 0.85),
  edge("dairy.plant_milk", "supplement.protein", "PAIRS_WITH", 0.85),

  // Oats
  edge("grain.oats", "fruit.berries", "PAIRS_WITH", 0.95),
  edge("grain.oats", "fruit.banana", "PAIRS_WITH", 0.9),
  edge("grain.oats", "fruit.apple_citrus", "PAIRS_WITH", 0.85),
  edge("grain.oats", "fat.nuts_seeds", "PAIRS_WITH", 0.9),
  edge("grain.oats", "fat.peanut_butter", "PAIRS_WITH", 0.9),
  edge("grain.oats", "supplement.protein", "PAIRS_WITH", 0.85),
  edge("grain.oats", "condiment.sweet", "PAIRS_WITH", 0.7),

  // Rice, buckwheat, pasta, breads & potatoes
  edge("grain.rice", "veg.cruciferous", "PAIRS_WITH", 0.9),
  edge("grain.rice", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("grain.rice", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("grain.rice", "veg.cucumber", "PAIRS_WITH", 0.8),
  edge("grain.rice", "veg.squash_mushroom", "PAIRS_WITH", 0.8),
  edge("grain.rice", "veg.root", "PAIRS_WITH", 0.75),
  edge("grain.rice", "legume.beans_chickpeas", "PAIRS_WITH", 0.85),
  edge("grain.rice", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("grain.rice", "fruit.avocado", "PAIRS_WITH", 0.8),

  edge("grain.buckwheat", "veg.cruciferous", "PAIRS_WITH", 0.9),
  edge("grain.buckwheat", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("grain.buckwheat", "veg.fermented", "PAIRS_WITH", 0.9),
  edge("grain.buckwheat", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("grain.buckwheat", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("grain.buckwheat", "veg.squash_mushroom", "PAIRS_WITH", 0.85),
  edge("grain.buckwheat", "dairy.fermented_drink", "PAIRS_WITH", 0.85),
  edge("grain.buckwheat", "fat.olive_oil", "PAIRS_WITH", 0.8),
  edge("grain.buckwheat", "eggs.whole", "PAIRS_WITH", 0.8),

  edge("grain.pasta", "veg.tomato_sauce", "PAIRS_WITH", 0.95),
  edge("grain.pasta", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("grain.pasta", "veg.squash_mushroom", "PAIRS_WITH", 0.85),
  edge("grain.pasta", "veg.cruciferous", "PAIRS_WITH", 0.85),
  edge("grain.pasta", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("grain.pasta", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("grain.pasta", "legume.beans_chickpeas", "PAIRS_WITH", 0.8),
  edge("grain.pasta", "poultry.lean", "PAIRS_WITH", 0.85),

  edge("grain.pasta_wholegrain", "veg.tomato_sauce", "PAIRS_WITH", 0.95),
  edge("grain.pasta_wholegrain", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("grain.pasta_wholegrain", "veg.squash_mushroom", "PAIRS_WITH", 0.85),
  edge("grain.pasta_wholegrain", "veg.cruciferous", "PAIRS_WITH", 0.85),
  edge("grain.pasta_wholegrain", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("grain.pasta_wholegrain", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("grain.pasta_wholegrain", "legume.beans_chickpeas", "PAIRS_WITH", 0.8),

  edge("bread.rye_wholegrain", "legume.hummus", "PAIRS_WITH", 0.9),
  edge("bread.rye_wholegrain", "fruit.avocado", "PAIRS_WITH", 0.9),
  edge("bread.rye_wholegrain", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("bread.rye_wholegrain", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("bread.rye_wholegrain", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("bread.rye_wholegrain", "veg.fermented", "PAIRS_WITH", 0.8),
  edge("bread.rye_wholegrain", "fat.peanut_butter", "PAIRS_WITH", 0.75),

  edge("bread.white", "legume.hummus", "PAIRS_WITH", 0.85),
  edge("bread.white", "fruit.avocado", "PAIRS_WITH", 0.85),
  edge("bread.white", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("bread.white", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("bread.white", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("bread.white", "dairy.cottage", "PAIRS_WITH", 0.85),

  edge("bread.tortilla", "poultry.lean", "PAIRS_WITH", 0.9),
  edge("bread.tortilla", "legume.beans_chickpeas", "PAIRS_WITH", 0.9),
  edge("bread.tortilla", "legume.hummus", "PAIRS_WITH", 0.85),
  edge("bread.tortilla", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("bread.tortilla", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("bread.tortilla", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("bread.tortilla", "fruit.avocado", "PAIRS_WITH", 0.9),

  edge("starch.potato", "veg.cruciferous", "PAIRS_WITH", 0.9),
  edge("starch.potato", "veg.leafy", "PAIRS_WITH", 0.85),
  edge("starch.potato", "veg.fermented", "PAIRS_WITH", 0.9),
  edge("starch.potato", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("starch.potato", "veg.tomato_pepper", "PAIRS_WITH", 0.8),
  edge("starch.potato", "dairy.fermented_drink", "PAIRS_WITH", 0.9),
  edge("starch.potato", "eggs.whole", "PAIRS_WITH", 0.85),

  edge("starch.sweet_potato", "veg.cruciferous", "PAIRS_WITH", 0.9),
  edge("starch.sweet_potato", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("starch.sweet_potato", "legume.beans_chickpeas", "PAIRS_WITH", 0.85),
  edge("starch.sweet_potato", "fruit.avocado", "PAIRS_WITH", 0.85),
  edge("starch.sweet_potato", "fat.olive_oil", "PAIRS_WITH", 0.85),

  // Dishes, snacks & legumes
  edge("dish.polish_savory", "veg.fermented", "PAIRS_WITH", 0.95),
  edge("dish.polish_savory", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("dish.polish_savory", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("dish.polish_savory", "veg.tomato_pepper", "PAIRS_WITH", 0.85),
  edge("dish.polish_savory", "veg.cruciferous", "PAIRS_WITH", 0.85),
  edge("dish.polish_savory", "dairy.fermented_drink", "PAIRS_WITH", 0.85),

  edge("dish.soup", "bread.rye_wholegrain", "PAIRS_WITH", 0.9),
  edge("dish.soup", "eggs.whole", "PAIRS_WITH", 0.85),
  edge("dish.soup", "veg.leafy", "PAIRS_WITH", 0.8),
  edge("dish.soup", "legume.beans_chickpeas", "PAIRS_WITH", 0.8),

  edge("dish.sweet", "fruit.berries", "PAIRS_WITH", 0.95),
  edge("dish.sweet", "dairy.yogurt", "PAIRS_WITH", 0.9),
  edge("dish.sweet", "fat.nuts_seeds", "PAIRS_WITH", 0.8),
  edge("dish.sweet", "fruit.banana", "PAIRS_WITH", 0.8),

  edge("snack.sweet", "fruit.berries", "PAIRS_WITH", 0.9),
  edge("snack.sweet", "dairy.yogurt", "PAIRS_WITH", 0.85),
  edge("snack.sweet", "fat.nuts_seeds", "PAIRS_WITH", 0.85),

  edge("snack.savory", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("snack.savory", "veg.root", "PAIRS_WITH", 0.85),
  edge("snack.savory", "legume.hummus", "PAIRS_WITH", 0.85),
  edge("snack.savory", "veg.tomato_pepper", "PAIRS_WITH", 0.8),

  edge("legume.beans_chickpeas", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("legume.beans_chickpeas", "veg.leafy", "PAIRS_WITH", 0.9),
  edge("legume.beans_chickpeas", "veg.cucumber", "PAIRS_WITH", 0.85),
  edge("legume.beans_chickpeas", "veg.tomato_sauce", "PAIRS_WITH", 0.85),
  edge("legume.beans_chickpeas", "fat.olive_oil", "PAIRS_WITH", 0.85),
  edge("legume.beans_chickpeas", "fruit.avocado", "PAIRS_WITH", 0.85),

  edge("legume.hummus", "veg.cucumber", "PAIRS_WITH", 0.9),
  edge("legume.hummus", "veg.tomato_pepper", "PAIRS_WITH", 0.9),
  edge("legume.hummus", "veg.root", "PAIRS_WITH", 0.9),
  edge("legume.hummus", "veg.leafy", "PAIRS_WITH", 0.85),

  // Fruit hierarchy (inherits dairy/oats pairings & Nutri-Score boosters from fruit.apple_citrus)
  edge("fruit.apple", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.pineapple", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.mango", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.kiwi", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.watermelon", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.melon", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.pear", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.peach", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.plum", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.cherries", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.pomegranate", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.grapefruit", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.lemon_lime", "fruit.apple_citrus", "IS_A", 1),
  edge("fruit.pomelo", "fruit.apple_citrus", "IS_A", 1),
];

export const BUNDLED_FOOD_GRAPH_SNAPSHOT: FoodGraphSnapshot = {
  version: BUNDLED_FOOD_GRAPH_VERSION,
  updatedAt: null,
  concepts: [...BUNDLED_FOOD_CONCEPTS],
  edges: [...BUNDLED_FOOD_GRAPH_EDGES],
};

interface ConceptKeywordRule {
  conceptId: string;
  pattern: RegExp;
}

const CONCEPT_KEYWORD_RULES: ReadonlyArray<ConceptKeywordRule> = [
  // High-precision compound dish rules first (prevent inner ingredients like "milk", "water", "chicken", "egg" from hijacking)
  { conceptId: "starch.potato", pattern: /\b(?:mashed\s+potato\w*|patatas\s+bravas|puree\s+ziemniacz\w*)\b/ },
  { conceptId: "snack.savory", pattern: /\b(?:tortilla\s+chips|doritos|nachos)\b/ },
  {
    conceptId: "veg.mixed",
    pattern:
      /\b(?:potato\s+salad|salatk\w*\s+(?:jarzynow\w*|ziemniacz\w*|wegetarian\w*)|surowk\w*|coleslaw|fasolk\w*\s+szparag\w*|green\s+beans?)\b/,
  },
  { conceptId: "veg.leafy", pattern: /\b(?:caesar\s+salad|salatk\w*\s+cezar\w*)\b/ },
  { conceptId: "fruit.apple_citrus", pattern: /\b(?:fruit\s+salad|salatk\w*\s+owocow\w*)\b/ },
  { conceptId: "grain.rice", pattern: /\b(?:fried\s+rice|risotto)\b/ },
  {
    conceptId: "grain.oats",
    pattern: /\b(?:owsiank\w*|(?:oatmeal|porridge|granol\w*|musli|muesli)(?!\s+(?:cookie|biscuit|bar)))\b/,
  },
  { conceptId: "grain.pasta", pattern: /\b(?:rice\s+noodles?|makaron\w*\s+ryzow\w*)\b/ },
  { conceptId: "bread.white", pattern: /\b(?:sandwich\w*|kanapk\w*)\b/ },

  // Tomato sauces/pastes before soups so "Sos pomidorowy" / "Przecier pomidorowy" / "Koncentrat pomidorowy" don't match soup
  {
    conceptId: "veg.tomato_sauce",
    pattern:
      /\b(?:passat\w*|przecier\w*\s+pomidor\w*|koncentrat\w*\s+pomidor\w*|sos\w*\s+pomidor\w*|past[ay]\s+pomidor\w*|tomato\s+(?:sauce|paste|puree|passata)|marinara)\b/,
  },

  // Prepared dishes & soups first (avoid matching inner ingredients)
  { conceptId: "dish.pizza", pattern: /\b(?:pizz\w*)\b/ },
  {
    conceptId: "dish.stew",
    pattern:
      /\b(?:chili\s+con\s+carne|bigos|curry|bourguignon|bourginon|gulasz\w*|goulash|stew|lasagn\w*|kapust\w*\s+zasmazan\w*)\b/,
  },
  { conceptId: "bread.tortilla", pattern: /\b(?:tortill\w*(?!\s+de\s+patatas)|wrap\w*|burrito|kebab|pita\b|lavash)\b/ },
  { conceptId: "dish.soup", pattern: /\b(?:zurek|rosol|pomidorowa\b|zup\w*|barszcz|soup|broth|ramen|pho\b)\b/ },
  { conceptId: "dish.sweet", pattern: /\b(?:nalesnik\w*|pancake\w*|gofr\w*|waffle\w*|racuch\w*)\b/ },
  {
    conceptId: "dish.polish_savory",
    pattern:
      /\b(?:pierog\w*|krokiet\w*|dumpling\w*|gyoza|potsticker\w*|ravioli|gnocchi|kopytk\w*|klusk\w*|kotlet\w*|schabow\w*|golabk\w*|bigos|plack\w*\s+ziemniacz\w*|lasagn\w*|burger|curry|sushi|tacos?)\b/,
  },

  // Supplements & sweets (split chocolate protein vs vanilla/neutral, and cookies vs chocolate vs pastries)
  {
    conceptId: "supplement.fiber",
    pattern: /\b(?:psyllium|babk\w*\s+jajowat\w*|inulin\w*|blonnik\w*\s+(?:witalny|proszek))\b/,
  },
  {
    conceptId: "supplement.protein_chocolate",
    pattern:
      /\b(?:(?:odzywk\w*\s+bialk\w*|bialk\w*\s+wpc|whey|casein\w*|kazein\w*|protein\s+(?:powder|power|shake|milk\s*shake)|izolat).*(?:chocolat\w*|czekolad\w*|cocoa|kakao|hazelnut|orzech\w*)|(?:chocolat\w*|czekolad\w*|cocoa|kakao|hazelnut).*(?:whey|casein\w*|kazein\w*|protein\s+(?:powder|power|shake)))\b/,
  },
  {
    conceptId: "supplement.protein",
    pattern:
      /\b(?:odzywk\w*\s+bialk\w*|bialk\w*\s+wpc|whey|casein\w*|kazein\w*|protein\s+(?:powder|power|shake|milk\s*shake)|izolat)\b/,
  },
  {
    conceptId: "snack.cookies",
    pattern:
      /\b(?:biscoff|biscuit\w*|cantuccini|gingerbread\s*cookie\w*|ginger\s*bread|piernik\w*|cookie\w*|herbatnik\w*|ciasteczk\w*|wafer\w*|wafelek|wafelk\w*)\b/,
  },
  {
    conceptId: "snack.chocolate",
    pattern:
      /\b(?:czekolad\w*|chocolate|cocoa|kinder\b|monte\b|tronky|baton\w*|protein bar|krowk\w*|pralin\w*|truffl\w*)\b/,
  },
  {
    conceptId: "snack.sweet",
    pattern:
      /\b(?:pacz(?:ek|ki|k\w*)|donut|drozdzowk\w*|makowiec|ciast\w*|cake|tiramisu|pie\b|tart[as]?\b|strudel|brownie\w*|cheesecake|sernik\w*|szarlotk\w*|croissant\w*|pastry|pastries|dessert|deser\w*|muffin|lody|ice cream|cukierk\w*|candy|zelk\w*)\b/,
  },
  {
    conceptId: "snack.savory",
    pattern:
      /\b(?:chips\w*|chrupk\w*|prazynk\w*|pretzel\w*|precel\w*|paluszk\w*|krakers\w*|cracker\w*|popcorn|nachos)\b/,
  },

  // Drinks & alcohol (water moved near bottom so "Cooked in Salted Water" / "Tuna in water" resolve to the main food)
  {
    conceptId: "drink.alcohol",
    pattern:
      /\b(?:piw\w*|beer|lager|ipa\b|stout|win[oa]\b|wine|sangri\w*|prosecco|szampan|champagne|cydr|cider|seltzer|wodk\w*|vodka|tequil\w*|whisk\w*|bourbon|gin\b|rum\b|brandy|koniak|likier|baileys|nalewk\w*|aperol|margarit\w*|mojito|negroni|koktajl\w*\s+alkohol\w*|cocktail)\b/,
  },
  {
    conceptId: "drink.coffee_tea",
    pattern: /\b(?:kaw(?:a|y|e|ie|ow\w*)?\b|espresso|latte|cappuccino|coffee|herbat\w*|tea|matcha)\b/,
  },
  {
    conceptId: "drink.soft",
    pattern:
      /\b(?:sok\w*|juice|cola|pepsi|sprite|fanta|lemoniad\w*|lemonade|limeade|soda|energetyk|energy drink|napoj\w*\s+gazow\w*)\b/,
  },

  // Baking flours
  { conceptId: "baking.flour", pattern: /\b(?:mak[aiye]\b|flour|semolin\w*|zakwas\b|sourdough starter)\b/ },

  // Sweet spreads & hummus (before dairy/nuts)
  { conceptId: "fat.peanut_butter", pattern: /\b(?:masl\w*\s+orzechow\w*|peanut butter|krem orzechow\w*)\b/ },
  { conceptId: "legume.hummus", pattern: /\b(?:hummus)\b/ },
  {
    conceptId: "condiment.sweet",
    pattern: /\b(?:miod\w*|honey|syrop\w*\s+klon\w*|maple syrup|dzem|konfitur\w*|jam\b)\b/,
  },

  // Plant milk before dairy & oats
  {
    conceptId: "dairy.plant_milk",
    pattern:
      /\b(?:napoj\w*\s+(?:owsian\w*|sojow\w*|migdal\w*|kokos\w*|ryzow\w*)|(?:oat|soy|almond|coconut|rice)\s+milk)\b/,
  },

  // Proteins (processed deli meats except bacon before poultry so "Kabanosy z kurczaka" / "Szynka z indyka" match deli)
  {
    conceptId: "meat.processed",
    pattern: /\b(?:szynk\w*|kabanos\w*|parowk\w*|kielbas\w*|salami|wedlin\w*|prosciutto|ham\b|sausage)\b/,
  },
  { conceptId: "poultry.dark", pattern: /\b(?:udk\w*\s+.*kurczak|chicken thigh|chicken leg)\b/ },
  { conceptId: "poultry.lean", pattern: /\b(?:kurczak\w*|indyk\w*|chicken|turkey|poulet|drob\w*|poultry)\b/ },
  { conceptId: "meat.processed", pattern: /\b(?:boczek|bekon|bacon)\b/ },
  {
    conceptId: "meat.red",
    pattern:
      /\b(?:wolow\w*|schab\w*|wieprz\w*|karkowk\w*|stek\w*|roast\s*beef|beef|pork|steak|lamb|meatball\w*|pulpet\w*|klops\w*|albondig\w*)\b/,
  },
  { conceptId: "fish.seafood", pattern: /\b(?:krewetk\w*|kalmar\w*|malz\w*|owoce morza|shrimp|prawn|seafood|crab)\b/ },
  {
    conceptId: "fish.fatty",
    pattern: /\b(?:losos\w*|makrel\w*|sledz\w*|matjas|sardynk\w*|pstrag\w*|salmon|mackerel|herring|sardine|trout)\b/,
  },
  {
    conceptId: "fish.lean",
    pattern: /\b(?:dorsz\w*|tunczyk\w*|mintaj\w*|halibut|morszczuk|cod\b|tuna\b|fish\b|ryb\w*)\b/,
  },
  { conceptId: "eggs.whole", pattern: /\b(?:jajk\w*|jajo\b|jaja\b|jajecznic\w*|eggs?\b|omlet\w*|omelette)\b/ },
  { conceptId: "plant.tofu", pattern: /\b(?:tofu|tempeh|seitan|edamame)\b/ },

  // Dairy (cheese before cream so "cream cheese" resolves to cheese)
  { conceptId: "dairy.fermented_drink", pattern: /\b(?:kefir\w*|maslank\w*|buttermilk|skyr pitny)\b/ },
  { conceptId: "dairy.yogurt", pattern: /\b(?:skyr\w*|jogurt\w*|yogurt\w*|yaourt\w*)\b/ },
  { conceptId: "dairy.cottage", pattern: /\b(?:twarog\w*|twaroz\w*|serek wiejski|ser bialy|cottage cheese|quark)\b/ },
  {
    conceptId: "dairy.cheese",
    pattern:
      /\b(?:ser\b|serek\b|gouda|mozzarell\w*|feta|favita|almette|cheddar|parmezan|parmesan|raclette|emmental\w*|philadelphia|brie|camembert|ricotta|mascarpone|cheese)\b/,
  },
  { conceptId: "dairy.cream", pattern: /\b(?:smietan\w*|cream\b)\b/ },
  { conceptId: "dairy.milk", pattern: /\b(?:mlek\w*|milk\b)\b/ },

  // Grains, breads & starches (oats/muesli/granola before nuts; potatoes before butter)
  {
    conceptId: "grain.oats",
    pattern: /\b(?:platk\w*\s+owsian\w*|owsiank\w*|granol\w*|musli|muesli|oats?\b|oatmeal|porridge)\b/,
  },
  { conceptId: "grain.rice", pattern: /\b(?:ryz\w*|rice\b|basmati|risotto)\b/ },
  { conceptId: "grain.buckwheat", pattern: /\b(?:gryczan\w*|buckwheat)\b/ },
  {
    conceptId: "grain.millet_bulgur",
    pattern: /\b(?:jaglan\w*|bulgur|peczak|komos\w*|quinoa|kuskus|couscous|millet)\b/,
  },
  {
    conceptId: "grain.pasta_wholegrain",
    pattern:
      /\b(?:makaron\w*.*(?:pelnoziarn\w*|razow\w*|zytn\w*|soczewic\w*|ciecierzyc\w*)|whole\s*(?:wheat|grain)\s*pasta)\b/,
  },
  {
    conceptId: "grain.pasta",
    pattern: /\b(?:makaron\w*|spaghetti|penne|rigatoni|fusilli|tagliatelle|pasta\b|noodles?)\b/,
  },
  { conceptId: "bread.tortilla", pattern: /\b(?:tortill\w*|wrap\b|pita\b|lavash)\b/ },
  {
    conceptId: "bread.rye_wholegrain",
    pattern:
      /\b(?:chleb\w*.*(?:zytn\w*|razow\w*|pelnoziarn\w*|graham\w*|orkisz\w*)|grahamk\w*|wasa|pieczywo chrupkie|rye bread|whole\s*grain bread)\b/,
  },
  {
    conceptId: "bread.white",
    pattern:
      /\b(?:chleb\w*|bulk[aiye]|kajzerk\w*|bagietk\w*|bagel\w*|brioche|ciabatt\w*|wafle ryzow\w*|bread|toast|roll)\b/,
  },
  { conceptId: "starch.sweet_potato", pattern: /\b(?:batat\w*|sweet potato)\b/ },
  { conceptId: "starch.potato", pattern: /\b(?:ziemniak\w*|kartof\w*|potato\w*|frytk\w*)\b/ },

  // Vegetables & legumes
  {
    conceptId: "veg.mixed",
    pattern: /\b(?:warzywa\s+na\s+patelni\w*|mixed\s+(?:frozen\s+)?vegetables|salatk\w*\s+jarzynow\w*)\b/,
  },
  {
    conceptId: "veg.fermented",
    pattern: /\b(?:ogor\w*\s+kiszon\w*|kapust\w*\s+kiszon\w*|kiszon\w*|kimchi|sauerkraut|pickle\w*)\b/,
  },
  {
    conceptId: "veg.cruciferous",
    pattern: /\b(?:brokul\w*|kalafior\w*|kapust\w*|brukselk\w*|broccoli|cauliflower|cabbage)\b/,
  },
  {
    conceptId: "veg.leafy",
    pattern: /\b(?:szpinak\w*|salat\w*|rukol\w*|jarmuz\w*|roszponk\w*|spinach|lettuce|arugula|kale|greens)\b/,
  },
  { conceptId: "veg.tomato_pepper", pattern: /\b(?:pomidor\w*|papryk\w*|tomato\w*|bell pepper|peppers?\b)\b/ },
  { conceptId: "veg.cucumber", pattern: /\b(?:ogorek|ogork\w*|cucumber)\b/ },
  {
    conceptId: "veg.root",
    pattern: /\b(?:marchew\w*|burak\w*|buracz\w*|pietruszk\w*|seler\w*|rzodkiew\w*|carrot\w*|beet\w*|radish)\b/,
  },
  {
    conceptId: "veg.squash_mushroom",
    pattern: /\b(?:cukini\w*|pieczark\w*|grzyb\w*|baklazan\w*|dyni\w*|zucchini|mushroom\w*|eggplant|pumpkin)\b/,
  },
  {
    conceptId: "legume.beans_chickpeas",
    pattern: /\b(?:fasol\w*|ciecierzyc\w*|soczewic\w*|groch\w*|groszek|beans?\b|chickpea\w*|lentil\w*|peas?\b)\b/,
  },

  // Fruits
  { conceptId: "fruit.avocado", pattern: /\b(?:awokado|avocado)\b/ },
  { conceptId: "fruit.banana", pattern: /\b(?:banan\w*)\b/ },
  {
    conceptId: "fruit.berries",
    pattern:
      /\b(?:borowk\w*|truskawk\w*|malin\w*|jagod\w*|jezyn\w*|porzeczk\w*|agrest\w*|berr\w*|blueberr\w*|strawberr\w*|raspberr\w*|blackberr\w*|gooseberr\w*|bilberr\w*|blackcurrant\w*|redcurrant\w*|currant\w*)\b/,
  },
  { conceptId: "fruit.apple", pattern: /\b(?:jablk\w*|apples?\b|applesauce)\b/ },
  { conceptId: "fruit.pineapple", pattern: /\b(?:ananas\w*|pineapple\w*)\b/ },
  { conceptId: "fruit.grapefruit", pattern: /\b(?:grejpfrut\w*|grapefruit\w*)\b/ },
  { conceptId: "fruit.grapes", pattern: /\b(?:winogron\w*|grapes?)\b/ },
  { conceptId: "fruit.watermelon", pattern: /\b(?:arbuz\w*|watermelon\w*)\b/ },
  { conceptId: "fruit.melon", pattern: /\b(?:melon\w*|cantaloupe\w*|honeydew\w*|kantalup\w*)\b/ },
  { conceptId: "fruit.mango", pattern: /\b(?:mango(?:es|s)?)\b/ },
  { conceptId: "fruit.kiwi", pattern: /\b(?:kiwi(?:s|fruit)?)\b/ },
  { conceptId: "fruit.pear", pattern: /\b(?:gruszk\w*|pears?)\b/ },
  {
    conceptId: "fruit.peach",
    pattern: /\b(?:brzoskwini\w*|nektarynk\w*|morel\w*|peach(?:es)?|nectarine\w*|apricot\w*)\b/,
  },
  { conceptId: "fruit.plum", pattern: /\b(?:sliwk\w*|wegierk\w*|plums?)\b/ },
  { conceptId: "fruit.cherries", pattern: /\b(?:czeresni\w*|wisni\w*|cherr(?:y|ies))\b/ },
  { conceptId: "fruit.pomegranate", pattern: /\b(?:granat\w*|pomegranate\w*)\b/ },
  { conceptId: "fruit.lemon_lime", pattern: /\b(?:cytryn\w*|limonk\w*|lemons?|limes?)\b/ },
  { conceptId: "fruit.pomelo", pattern: /\b(?:pomelos?)\b/ },
  {
    conceptId: "fruit.apple_citrus",
    pattern: /\b(?:pomarancz\w*|mandarynk\w*|klementynk\w*|orange\w*|clementine\w*|tangerine\w*|mandarin\w*|citrus)\b/,
  },

  // Oils, butter & nuts/seeds (after proteins, starches, veggies & oats so "Mashed Potatoes With Butter" / "Tomato with olive oil" / "Muesli with seeds" resolve to the main food)
  { conceptId: "fat.olive_oil", pattern: /\b(?:oliw\w*|olive oil|olej\w*|rapeseed oil|vegetable oil|oil\b)\b/ },
  { conceptId: "fat.butter", pattern: /\b(?:masl[oa]\b|butter\b)\b/ },
  {
    conceptId: "fat.nuts_seeds",
    pattern:
      /\b(?:orzech\w*|migdal\w*|nerkowc\w*|pistacj\w*|pestk\w*|siemie|chia|slonecznik|sezam|walnut\w*|almond\w*|cashew\w*|hazelnut\w*|nuts?\b|seeds?\b)\b/,
  },

  // Water, sauces & leavening/salt last so inner seasoning words never hijack real foods
  { conceptId: "drink.water", pattern: /\b(?:wod[ay]\b|water\b)/ },
  {
    conceptId: "condiment.red_sauce",
    pattern: /\b(?:ketchup|sriracha|chili\s+sauce|bbc\s+sauce|bbq)\b/,
  },
  {
    conceptId: "condiment.savory",
    pattern:
      /\b(?:majonez\w*|mayonnaise|mayo\b|aioli|musztard\w*|mustard|sos\w*\s+sojow\w*|soy sauce|pesto|sauce|sos\b)\b/,
  },
  {
    conceptId: "baking.leavening_salt",
    pattern:
      /\b(?:drozdze|yeast|proszek do pieczenia|(?<!without\s)(?<!with\s)sol\b|(?<!without\s)(?<!with\s)salt\b)\b/,
  },
];

const CATEGORY_FALLBACK_RULES: ReadonlyArray<ConceptKeywordRule> = [
  { conceptId: "dairy.yogurt", pattern: /\b(?:nabial|dairy)\b/ },
  { conceptId: "fish.fatty", pattern: /\b(?:ryby|fish|seafood)\b/ },
  { conceptId: "poultry.lean", pattern: /\b(?:mieso|meat|poultry)\b/ },
  { conceptId: "bread.rye_wholegrain", pattern: /\b(?:pieczywo|zboza|bread|grains|bakery)\b/ },
  { conceptId: "veg.leafy", pattern: /\b(?:warzywa|vegetables)\b/ },
  { conceptId: "fruit.apple_citrus", pattern: /\b(?:owoce|fruits)\b/ },
  { conceptId: "fat.olive_oil", pattern: /\b(?:tluszcze|oleje|fats|oils)\b/ },
  { conceptId: "fat.nuts_seeds", pattern: /\b(?:orzechy|nasiona|nuts|seeds)\b/ },
  { conceptId: "dish.polish_savory", pattern: /\b(?:polskie dania|dania|meals|dishes)\b/ },
  { conceptId: "drink.soft", pattern: /\b(?:napoje|drinks|beverages)\b/ },
  { conceptId: "snack.sweet", pattern: /\b(?:przekaski|slodycze|snacks|sweets)\b/ },
  { conceptId: "baking.flour", pattern: /\b(?:pieczenie|maki|baking|flours)\b/ },
];

/**
 * Deterministically maps any food item to a concept ID using:
 * 1. Explicit `POLISH_STAPLE_CONCEPT_MAP[food.id]` lookup
 * 2. Normalized Polish + English keyword rules on `food.name`
 * 3. Category fallback rules on `food.category`
 */
export function resolveFoodConceptId(
  food: Pick<FoodItem, "id" | "name" | "category">,
  concepts?: ReadonlyArray<FoodConcept>,
): string | null {
  const validConceptIds = concepts ? new Set(concepts.filter((c) => !c.archived).map((c) => c.id)) : null;
  const isValid = (id: string): boolean => (validConceptIds ? validConceptIds.has(id) : true);

  const explicit = Object.hasOwn(POLISH_STAPLE_CONCEPT_MAP, food.id) ? POLISH_STAPLE_CONCEPT_MAP[food.id] : undefined;
  if (explicit && isValid(explicit)) {
    return explicit;
  }

  const normalizedName = normalizePolish(food.name);
  if (normalizedName) {
    for (const rule of CONCEPT_KEYWORD_RULES) {
      if (rule.pattern.test(normalizedName) && isValid(rule.conceptId)) {
        return rule.conceptId;
      }
    }
  }

  if (food.category) {
    const normalizedCategory = normalizePolish(food.category);
    if (normalizedCategory) {
      for (const rule of CATEGORY_FALLBACK_RULES) {
        if (rule.pattern.test(normalizedCategory) && isValid(rule.conceptId)) {
          return rule.conceptId;
        }
      }
    }
  }

  return null;
}

function edgeKey(e: Pick<FoodGraphEdge, "sourceConceptId" | "relation" | "targetConceptId">): string {
  return `${e.sourceConceptId}|${e.relation}|${e.targetConceptId}`;
}

/**
 * Merges a server food-graph overlay onto the bundled snapshot without mutating either input.
 * Concepts or edges with `archived: true` are removed, and edges referencing removed concepts
 * are pruned cleanly.
 */
export function mergeFoodGraphOverlay(
  bundled: FoodGraphSnapshot,
  overlay?: FoodGraphOverlay | null,
): FoodGraphSnapshot {
  const conceptMap = new Map<string, FoodConcept>();
  for (const concept of bundled.concepts) {
    if (!concept.archived) {
      conceptMap.set(concept.id, { ...concept });
    }
  }

  if (overlay?.concepts) {
    for (const concept of overlay.concepts) {
      if (concept.archived) {
        conceptMap.delete(concept.id);
      } else {
        const { archived: _archived, ...clean } = concept;
        conceptMap.set(clean.id, clean);
      }
    }
  }

  const edgeMap = new Map<string, FoodGraphEdge>();
  for (const e of bundled.edges) {
    if (!e.archived) {
      edgeMap.set(edgeKey(e), { ...e });
    }
  }

  if (overlay?.edges) {
    for (const e of overlay.edges) {
      const key = edgeKey(e);
      if (e.archived) {
        edgeMap.delete(key);
      } else {
        const { archived: _archived, ...clean } = e;
        edgeMap.set(key, clean);
      }
    }
  }

  const survivingEdges: FoodGraphEdge[] = [];
  for (const e of edgeMap.values()) {
    if (conceptMap.has(e.sourceConceptId) && conceptMap.has(e.targetConceptId)) {
      survivingEdges.push(e);
    }
  }

  return {
    version: bundled.version,
    updatedAt: overlay?.updatedAt !== undefined ? overlay.updatedAt : bundled.updatedAt,
    concepts: Array.from(conceptMap.values()),
    edges: survivingEdges,
  };
}

export interface CoOccurrenceCompanionStats {
  foodId: string;
  coCount: number;
  recencyScore: number;
  lastCoLoggedDate: DateKey;
}

export interface PersonalFoodUsageStats {
  foodId: string;
  mostFrequentServingId: string;
  mostFrequentAmount: number;
  latestEntry: FoodEntry;
}

export interface CoOccurrenceCluster {
  date: DateKey;
  recencyWeight: number;
  foodIds: ReadonlyArray<string>;
}

export interface PersonalCoOccurrenceIndex {
  pairingsByFoodId: Map<string, Map<string, CoOccurrenceCompanionStats>>;
  usageByFoodId: Map<string, PersonalFoodUsageStats>;
  clusters: ReadonlyArray<CoOccurrenceCluster>;
  clusterIndicesByFoodId: Map<string, number[]>;
}

const RECENCY_HALF_LIFE_DAYS = 30;
const MS_PER_DAY = 86_400_000;

function daysBetweenDateKeys(older: DateKey, newer: DateKey): number {
  const olderMs = parseDateKey(older).getTime();
  const newerMs = parseDateKey(newer).getTime();
  return Math.max(0, Math.round((newerMs - olderMs) / MS_PER_DAY));
}

function clusterDayEntries(dayEntries: ReadonlyArray<FoodEntry>): FoodEntry[][] {
  const clusters: FoodEntry[][] = [];
  const byMealId = new Map<string, FoodEntry[]>();
  const ungrouped: FoodEntry[] = [];

  for (const entry of dayEntries) {
    if (entry.mealId) {
      const bucket = byMealId.get(entry.mealId);
      if (bucket) {
        bucket.push(entry);
      } else {
        byMealId.set(entry.mealId, [entry]);
      }
    } else {
      ungrouped.push(entry);
    }
  }

  for (const group of byMealId.values()) {
    clusters.push(group);
  }

  if (ungrouped.length > 0) {
    const sorted = [...ungrouped].sort((a, b) => a.hour - b.hour || a.loggedAt.localeCompare(b.loggedAt));
    let currentCluster: FoodEntry[] = [];
    let clusterStartHour = -99;

    for (const entry of sorted) {
      if (currentCluster.length === 0) {
        currentCluster = [entry];
        clusterStartHour = entry.hour;
      } else if (entry.hour - clusterStartHour <= 1) {
        currentCluster.push(entry);
      } else {
        clusters.push(currentCluster);
        currentCluster = [entry];
        clusterStartHour = entry.hour;
      }
    }
    if (currentCluster.length > 0) {
      clusters.push(currentCluster);
    }
  }

  return clusters;
}

/**
 * Builds an on-device co-occurrence index from logged `FoodEntry[]`, grouping entries by
 * `(date, mealId)` or within ±1 hour on the same date, applying 30-day half-life recency decay,
 * and tracking each food's most frequent `{ servingId, amount }`.
 */
export function buildPersonalCoOccurrenceIndex(
  entries: ReadonlyArray<FoodEntry>,
  nowDate?: DateKey,
): PersonalCoOccurrenceIndex {
  const pairingsByFoodId = new Map<string, Map<string, CoOccurrenceCompanionStats>>();
  const usageByFoodId = new Map<string, PersonalFoodUsageStats>();
  const clusters: CoOccurrenceCluster[] = [];
  const clusterIndicesByFoodId = new Map<string, number[]>();

  const loggedEntries = entries.filter((entry) => entry.status !== "planned");
  if (loggedEntries.length === 0) {
    return { pairingsByFoodId, usageByFoodId, clusters, clusterIndicesByFoodId };
  }

  let referenceDate: DateKey = nowDate ?? toDateKey(new Date());
  if (!nowDate) {
    let maxDate: DateKey | null = null;
    for (const entry of loggedEntries) {
      if (maxDate === null || entry.date > maxDate) {
        maxDate = entry.date;
      }
    }
    if (maxDate !== null) {
      referenceDate = maxDate;
    }
  }

  const byDate = new Map<DateKey, FoodEntry[]>();
  const servingCountsByFood = new Map<
    string,
    Map<string, { servingId: string; amount: number; count: number; latestLoggedAt: string }>
  >();
  const latestEntryByFood = new Map<string, FoodEntry>();

  for (const entry of loggedEntries) {
    const dayBucket = byDate.get(entry.date);
    if (dayBucket) {
      dayBucket.push(entry);
    } else {
      byDate.set(entry.date, [entry]);
    }

    const prevLatest = latestEntryByFood.get(entry.foodId);
    if (
      !prevLatest ||
      entry.date > prevLatest.date ||
      (entry.date === prevLatest.date && entry.loggedAt > prevLatest.loggedAt)
    ) {
      latestEntryByFood.set(entry.foodId, entry);
    }

    let foodServings = servingCountsByFood.get(entry.foodId);
    if (!foodServings) {
      foodServings = new Map();
      servingCountsByFood.set(entry.foodId, foodServings);
    }
    const servingKey = `${entry.servingId}|${entry.amount}`;
    const existingCount = foodServings.get(servingKey);
    if (existingCount) {
      existingCount.count += 1;
      if (entry.loggedAt > existingCount.latestLoggedAt) {
        existingCount.latestLoggedAt = entry.loggedAt;
      }
    } else {
      foodServings.set(servingKey, {
        servingId: entry.servingId,
        amount: entry.amount,
        count: 1,
        latestLoggedAt: entry.loggedAt,
      });
    }
  }

  for (const [foodId, latestEntry] of latestEntryByFood.entries()) {
    const counts = servingCountsByFood.get(foodId);
    let bestServingId = latestEntry.servingId;
    let bestAmount = latestEntry.amount;
    let bestCount = -1;
    let bestLoggedAt = "";

    if (counts) {
      for (const candidate of counts.values()) {
        if (candidate.count > bestCount || (candidate.count === bestCount && candidate.latestLoggedAt > bestLoggedAt)) {
          bestCount = candidate.count;
          bestServingId = candidate.servingId;
          bestAmount = candidate.amount;
          bestLoggedAt = candidate.latestLoggedAt;
        }
      }
    }

    usageByFoodId.set(foodId, {
      foodId,
      mostFrequentServingId: bestServingId,
      mostFrequentAmount: bestAmount,
      latestEntry,
    });
  }

  for (const [date, dayEntries] of byDate.entries()) {
    const daysAgo = daysBetweenDateKeys(date, referenceDate);
    const recencyWeight = Math.pow(0.5, daysAgo / RECENCY_HALF_LIFE_DAYS);
    const dayClusters = clusterDayEntries(dayEntries);

    for (const cluster of dayClusters) {
      const distinctFoodIds = Array.from(new Set(cluster.map((e) => e.foodId)));
      if (distinctFoodIds.length < 2) continue;

      const clusterIdx = clusters.length;
      clusters.push({ date, recencyWeight, foodIds: distinctFoodIds });

      for (let i = 0; i < distinctFoodIds.length; i += 1) {
        const sourceId = distinctFoodIds[i];
        if (!sourceId) continue;

        const foodClusters = clusterIndicesByFoodId.get(sourceId);
        if (foodClusters) {
          foodClusters.push(clusterIdx);
        } else {
          clusterIndicesByFoodId.set(sourceId, [clusterIdx]);
        }

        let companionMap = pairingsByFoodId.get(sourceId);
        if (!companionMap) {
          companionMap = new Map();
          pairingsByFoodId.set(sourceId, companionMap);
        }

        for (let j = 0; j < distinctFoodIds.length; j += 1) {
          if (i === j) continue;
          const targetId = distinctFoodIds[j];
          if (!targetId) continue;

          const existing = companionMap.get(targetId);
          if (existing) {
            existing.coCount += 1;
            existing.recencyScore += recencyWeight;
            if (date > existing.lastCoLoggedDate) {
              existing.lastCoLoggedDate = date;
            }
          } else {
            companionMap.set(targetId, {
              foodId: targetId,
              coCount: 1,
              recencyScore: recencyWeight,
              lastCoLoggedDate: date,
            });
          }
        }
      }
    }
  }

  return { pairingsByFoodId, usageByFoodId, clusters, clusterIndicesByFoodId };
}

export interface PairingContextItem {
  food: FoodItem;
  servingId: string;
  amount: number;
}

export interface PairingRecentFood {
  food: FoodItem;
  lastServingId: string;
  lastAmount: number;
}

export interface SuggestFoodPairingsInput {
  contextItems: ReadonlyArray<PairingContextItem>;
  quickContextNutrition?: ReadonlyArray<MealNutriScoreInput>;
  entries: ReadonlyArray<FoodEntry>;
  coOccurrenceIndex?: PersonalCoOccurrenceIndex;
  catalogFoods: ReadonlyArray<FoodItem>;
  recentFoods?: ReadonlyArray<PairingRecentFood>;
  customFoods?: ReadonlyArray<FoodItem>;
  graph?: FoodGraphSnapshot;
  nutriScoreSystem: NutriScoreSystem;
  healthPreferences?: HealthPreferences;
  nowDate?: DateKey;
  maxOftenWith?: number;
  maxBoosters?: number;
}

export type FoodPairingSuggestionKind = "often_with" | "nutri_booster";

export interface FoodPairingSuggestion {
  kind: FoodPairingSuggestionKind;
  food: FoodItem;
  conceptId: string | null;
  imageKey?: FoodConceptImageKey;
  servingId: string;
  amount: number;
  totalGrams: number;
  kcal: number;
  reasonLabel: string;
  coCount?: number;
  projectedNutriScore?: MealNutriScoreResult | null;
}

export interface SuggestFoodPairingsResult {
  oftenWith: FoodPairingSuggestion[];
  nutriBoosters: FoodPairingSuggestion[];
  currentMealNutriScore: MealNutriScoreResult | null;
}

const GRADE_RANK: Readonly<Record<NutriScoreGrade, number>> = {
  E: 0,
  D: 1,
  C: 2,
  B: 3,
  A: 4,
};

const DEFAULT_MAX_OFTEN_WITH = 4;
const DEFAULT_MAX_BOOSTERS = 4;
const INHERITED_EDGE_FACTOR = 0.9;

function foodContainsActiveAllergen(food: FoodItem, activeAllergens: ReadonlySet<AllergenId>): boolean {
  if (activeAllergens.size === 0) return false;
  const meta = inferFoodHealthMetadata({
    name: food.name,
    category: food.category,
    novaGroup: food.novaGroup,
    allergens: food.allergens,
    traces: food.traces,
    dietaryTags: food.dietaryTags,
    ingredientMetadataSource: food.ingredientMetadataSource,
  });
  const hasAllergen = meta.allergens?.some((allergen) => activeAllergens.has(allergen)) ?? false;
  if (hasAllergen) return true;
  return meta.traces?.some((trace) => activeAllergens.has(trace)) ?? false;
}

function buildFoodItemFromEntry(entry: FoodEntry): FoodItem {
  const scale = entry.totalGrams > 0 ? 100 / entry.totalGrams : 1;
  const servings =
    entry.servingId === "g"
      ? [{ id: "g", label: "g", grams: 1 }]
      : [
          { id: "g", label: "g", grams: 1 },
          { id: entry.servingId, label: entry.servingLabel, grams: entry.servingGrams },
        ];
  return {
    id: entry.foodId,
    name: entry.name,
    ...(entry.brand ? { brand: entry.brand } : {}),
    source: entry.source,
    per100g: {
      kcal: Math.round(entry.kcal * scale * 10) / 10,
      protein: Math.round(entry.protein * scale * 10) / 10,
      fat: Math.round(entry.fat * scale * 10) / 10,
      carbs: Math.round(entry.carbs * scale * 10) / 10,
      ...(entry.fiber !== undefined ? { fiber: Math.round(entry.fiber * scale * 10) / 10 } : {}),
      ...(entry.sugars !== undefined ? { sugars: Math.round(entry.sugars * scale * 10) / 10 } : {}),
      ...(entry.saturatedFat !== undefined ? { saturatedFat: Math.round(entry.saturatedFat * scale * 10) / 10 } : {}),
      ...(entry.salt !== undefined ? { salt: Math.round(entry.salt * scale * 100) / 100 } : {}),
      ...(entry.alcohol !== undefined ? { alcohol: Math.round(entry.alcohol * scale * 10) / 10 } : {}),
    },
    ...(entry.glycemicIndex !== undefined ? { glycemicIndex: entry.glycemicIndex } : {}),
    ...(entry.novaGroup !== undefined ? { novaGroup: entry.novaGroup } : {}),
    ...(entry.allergens ? { allergens: entry.allergens } : {}),
    ...(entry.traces ? { traces: entry.traces } : {}),
    ...(entry.dietaryTags ? { dietaryTags: entry.dietaryTags } : {}),
    ...(entry.ingredientMetadataSource ? { ingredientMetadataSource: entry.ingredientMetadataSource } : {}),
    servings,
    defaultServingId: entry.servingId,
    defaultAmount: entry.amount,
  };
}

function toMealNutriScoreInput(item: PairingContextItem): {
  nutriInput: MealNutriScoreInput;
  totalGrams: number;
  kcal: number;
  fiber: number;
  protein: number;
  carbs: number;
} {
  const serving = resolveServing(item.food, item.servingId);
  const totalGrams = computeTotalGrams(serving.grams, item.amount);
  const macros = computeEntryNutrition(item.food.per100g, totalGrams);
  const nutriInput: MealNutriScoreInput = {
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
    totalGrams,
    ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
    ...(macros.sugars !== undefined ? { sugars: macros.sugars } : {}),
    ...(macros.saturatedFat !== undefined ? { saturatedFat: macros.saturatedFat } : {}),
    ...(macros.salt !== undefined ? { salt: macros.salt } : {}),
  };
  return {
    nutriInput,
    totalGrams,
    kcal: macros.kcal,
    fiber: macros.fiber ?? 0,
    protein: macros.protein,
    carbs: macros.carbs,
  };
}

function isStrictNutriScoreImprovement(
  current: MealNutriScoreResult,
  projected: MealNutriScoreResult,
): { improved: boolean; gradeDelta: number; scoreImprovement: number } {
  const gradeDelta = GRADE_RANK[projected.grade] - GRADE_RANK[current.grade];
  const scoreImprovement =
    current.system === "nutriscore-2023" ? current.score - projected.score : projected.score - current.score;
  const improved = gradeDelta > 0 || (gradeDelta === 0 && scoreImprovement > 0);
  return { improved, gradeDelta, scoreImprovement };
}

function buildBoosterReasonLabel(
  current: MealNutriScoreResult,
  projected: MealNutriScoreResult,
  scoreImprovement: number,
  candidateFood: FoodItem,
  candidateFiber: number,
  candidateProtein: number,
  candidateCarbs: number,
): string {
  const parts: string[] = [];
  if (projected.grade !== current.grade) {
    parts.push(`${current.grade} → ${projected.grade}`);
  }

  if (candidateFiber >= 2.0) {
    parts.push(`+${candidateFiber.toFixed(1)}g fiber`);
  } else if (candidateProtein >= 10) {
    parts.push(`+${Math.round(candidateProtein)}g protein`);
  } else {
    const giEstimate = estimateFoodGlycemicIndex({
      name: candidateFood.name,
      category: candidateFood.category,
      glycemicIndex: candidateFood.glycemicIndex,
      per100g: candidateFood.per100g,
      source: candidateFood.source,
    });
    if (giEstimate && giEstimate.gi <= 55 && candidateCarbs >= 10) {
      parts.push("Low GI");
    } else if (parts.length === 0) {
      const ptsLabel = current.system === "nutriscore-2023" ? `-${scoreImprovement} pts` : `+${scoreImprovement} pts`;
      parts.push(ptsLabel);
    }
  }

  return parts.join(" · ");
}

function resolveImageKeyForConcept(
  conceptId: string | null,
  conceptById: ReadonlyMap<string, FoodConcept>,
): FoodConceptImageKey | undefined {
  if (conceptId) {
    const concept = conceptById.get(conceptId);
    if (concept) return concept.imageKey;
  }
  return undefined;
}

function collectAncestorConceptIds(
  startConceptId: string,
  edges: ReadonlyArray<FoodGraphEdge>,
): Array<{ conceptId: string; depth: number }> {
  const visited = new Set<string>([startConceptId]);
  const result: Array<{ conceptId: string; depth: number }> = [{ conceptId: startConceptId, depth: 0 }];
  const queue: Array<{ conceptId: string; depth: number }> = [{ conceptId: startConceptId, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    for (const e of edges) {
      if (
        !e.archived &&
        e.relation === "IS_A" &&
        e.sourceConceptId === current.conceptId &&
        !visited.has(e.targetConceptId)
      ) {
        visited.add(e.targetConceptId);
        const next = { conceptId: e.targetConceptId, depth: current.depth + 1 };
        result.push(next);
        queue.push(next);
      }
    }
  }

  return result;
}

function collectDescendantConceptIds(startConceptId: string, edges: ReadonlyArray<FoodGraphEdge>): string[] {
  const visited = new Set<string>([startConceptId]);
  const result: string[] = [startConceptId];
  const queue: string[] = [startConceptId];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    for (const e of edges) {
      if (!e.archived && e.relation === "IS_A" && e.targetConceptId === current && !visited.has(e.sourceConceptId)) {
        visited.add(e.sourceConceptId);
        result.push(e.sourceConceptId);
        queue.push(e.sourceConceptId);
      }
    }
  }

  return result;
}

/**
 * Pure, offline-first pairing & Nutri-Score booster engine.
 * Produces non-overlapping `oftenWith` (personal co-logging history) and `nutriBoosters`
 * (culinary-compatible graph neighbors verified via live `computeMealNutriScore` simulation).
 */
export function suggestFoodPairings(input: SuggestFoodPairingsInput): SuggestFoodPairingsResult {
  const {
    contextItems,
    quickContextNutrition = [],
    entries,
    coOccurrenceIndex,
    catalogFoods,
    recentFoods = [],
    customFoods = [],
    graph = BUNDLED_FOOD_GRAPH_SNAPSHOT,
    nutriScoreSystem,
    healthPreferences,
    nowDate,
    maxOftenWith = DEFAULT_MAX_OFTEN_WITH,
    maxBoosters = DEFAULT_MAX_BOOSTERS,
  } = input;

  if (contextItems.length === 0 && quickContextNutrition.length === 0) {
    return {
      oftenWith: [],
      nutriBoosters: [],
      currentMealNutriScore: null,
    };
  }

  const conceptById = new Map<string, FoodConcept>();
  for (const concept of graph.concepts) {
    if (!concept.archived) {
      conceptById.set(concept.id, concept);
    }
  }
  const activeConcepts = Array.from(conceptById.values());

  const foodById = new Map<string, FoodItem>();
  for (const staple of POLISH_FOOD_STAPLES) {
    foodById.set(staple.id, staple);
  }
  for (const item of catalogFoods) {
    foodById.set(item.id, item);
  }
  for (const item of customFoods) {
    foodById.set(item.id, item);
  }
  for (const recent of recentFoods) {
    foodById.set(recent.food.id, recent.food);
  }

  const contextFoodIds = new Set<string>(contextItems.map((item) => item.food.id));
  const contextNutriParts = contextItems.map((item) => toMealNutriScoreInput(item));
  const contextNutriInputs: MealNutriScoreInput[] = [
    ...contextNutriParts.map((part) => part.nutriInput),
    ...quickContextNutrition,
  ];
  const aggregatedContext = aggregateMealNutriScoreInput(contextNutriInputs);
  const currentMealNutriScore = computeMealNutriScore(aggregatedContext, nutriScoreSystem);

  // 1. Personal "Often logged with" suggestions
  const oftenWith: FoodPairingSuggestion[] = [];
  const oftenWithFoodIds = new Set<string>();

  if (maxOftenWith > 0 && contextItems.length > 0 && (coOccurrenceIndex !== undefined || entries.length > 0)) {
    const coIndex = coOccurrenceIndex ?? buildPersonalCoOccurrenceIndex(entries, nowDate);
    const matchingClusterIndices = new Set<number>();

    for (const ctxItem of contextItems) {
      const indices = coIndex.clusterIndicesByFoodId.get(ctxItem.food.id);
      if (!indices) continue;
      for (const idx of indices) {
        matchingClusterIndices.add(idx);
      }
    }

    const aggregatedCompanions = new Map<string, { coCount: number; recencyScore: number }>();
    for (const clusterIdx of matchingClusterIndices) {
      const cluster = coIndex.clusters[clusterIdx];
      if (!cluster) continue;
      for (const companionId of cluster.foodIds) {
        if (contextFoodIds.has(companionId)) continue;
        const existing = aggregatedCompanions.get(companionId);
        if (existing) {
          existing.coCount += 1;
          existing.recencyScore += cluster.recencyWeight;
        } else {
          aggregatedCompanions.set(companionId, {
            coCount: 1,
            recencyScore: cluster.recencyWeight,
          });
        }
      }
    }

    const rankedCompanions = Array.from(aggregatedCompanions.entries()).sort(
      (a, b) => b[1].recencyScore - a[1].recencyScore || b[1].coCount - a[1].coCount || a[0].localeCompare(b[0]),
    );

    for (const [companionId, stats] of rankedCompanions) {
      if (oftenWith.length >= maxOftenWith) break;
      const usage = coIndex.usageByFoodId.get(companionId);
      const food = foodById.get(companionId) ?? (usage ? buildFoodItemFromEntry(usage.latestEntry) : undefined);
      if (!food) continue;

      const desiredServingId = usage?.mostFrequentServingId ?? food.defaultServingId;
      const serving = resolveServing(food, desiredServingId);
      const amount =
        usage && usage.mostFrequentAmount > 0
          ? serving.id === desiredServingId
            ? usage.mostFrequentAmount
            : food.defaultAmount
          : food.defaultAmount;
      const totalGrams = computeTotalGrams(serving.grams, amount);
      if (totalGrams <= 0) continue;

      const nutrition = computeEntryNutrition(food.per100g, totalGrams);
      const conceptId = resolveFoodConceptId(food, activeConcepts);
      const imageKey = resolveImageKeyForConcept(conceptId, conceptById);

      oftenWith.push({
        kind: "often_with",
        food,
        conceptId,
        ...(imageKey !== undefined ? { imageKey } : {}),
        servingId: serving.id,
        amount,
        totalGrams,
        kcal: nutrition.kcal,
        reasonLabel: `${stats.coCount}× together`,
        coCount: stats.coCount,
      });
      oftenWithFoodIds.add(food.id);
    }
  }

  // 2. Graph + Live Simulation "Boost Nutri-Score" suggestions
  const nutriBoosters: FoodPairingSuggestion[] = [];

  if (maxBoosters > 0 && contextItems.length > 0 && nutriScoreSystem !== "off" && currentMealNutriScore !== null) {
    const contextConceptIds = new Set<string>();
    const excludedConceptIds = new Set<string>();
    let hasSavory = false;
    let hasSweet = false;

    for (const ctxItem of contextItems) {
      const cid = resolveFoodConceptId(ctxItem.food, activeConcepts);
      if (cid) {
        contextConceptIds.add(cid);
        for (const { conceptId: ancestorId } of collectAncestorConceptIds(cid, graph.edges)) {
          excludedConceptIds.add(ancestorId);
        }
        const concept = conceptById.get(cid);
        if (concept?.flavorProfile === "savory") hasSavory = true;
        if (concept?.flavorProfile === "sweet") hasSweet = true;
      }
    }

    const isFlavorCompatible = (concept: FoodConcept): boolean => {
      if (hasSavory && !hasSweet) return concept.flavorProfile !== "sweet";
      if (hasSweet && !hasSavory) return concept.flavorProfile !== "savory";
      return true;
    };

    const neighborWeightByConceptId = new Map<string, number>();
    for (const ctxConceptId of contextConceptIds) {
      const chain = collectAncestorConceptIds(ctxConceptId, graph.edges);
      for (const { conceptId: ancestorId, depth } of chain) {
        const depthFactor = depth === 0 ? 1 : Math.pow(INHERITED_EDGE_FACTOR, depth);
        for (const e of graph.edges) {
          if (e.archived || e.relation !== "PAIRS_WITH") continue;
          let neighborId: string | null = null;
          if (e.sourceConceptId === ancestorId) {
            neighborId = e.targetConceptId;
          } else if (e.targetConceptId === ancestorId) {
            neighborId = e.sourceConceptId;
          }
          if (!neighborId || excludedConceptIds.has(neighborId)) continue;
          const neighborConcept = conceptById.get(neighborId);
          if (!neighborConcept || !isFlavorCompatible(neighborConcept)) continue;

          const effectiveWeight = e.weight * depthFactor;
          const prevWeight = neighborWeightByConceptId.get(neighborId) ?? 0;
          if (effectiveWeight > prevWeight) {
            neighborWeightByConceptId.set(neighborId, effectiveWeight);
          }
        }
      }
    }

    const activeAllergens = resolveActiveAllergenSet(healthPreferences);

    // Pre-index user recent & custom foods by conceptId for fast local preference
    const recentByConcept = new Map<string, PairingRecentFood[]>();
    for (const recent of recentFoods) {
      const cid = resolveFoodConceptId(recent.food, activeConcepts);
      if (!cid) continue;
      const list = recentByConcept.get(cid);
      if (list) list.push(recent);
      else recentByConcept.set(cid, [recent]);
    }

    const customByConcept = new Map<string, FoodItem[]>();
    for (const custom of customFoods) {
      const cid = resolveFoodConceptId(custom, activeConcepts);
      if (!cid) continue;
      const list = customByConcept.get(cid);
      if (list) list.push(custom);
      else customByConcept.set(cid, [custom]);
    }

    interface ScoredBooster {
      suggestion: FoodPairingSuggestion;
      gradeDelta: number;
      normalizedScoreGain: number;
      edgeWeight: number;
    }

    const candidates: ScoredBooster[] = [];
    const seenCandidateFoodIds = new Set<string>();

    for (const [conceptId, edgeWeight] of neighborWeightByConceptId.entries()) {
      const concept = conceptById.get(conceptId);
      if (!concept) continue;

      let resolvedFood: FoodItem | null = null;
      let resolvedServingId = "g";
      let resolvedAmount = concept.typicalPortionGrams;

      const lookupConceptIds = collectDescendantConceptIds(conceptId, graph.edges);

      // Prefer user's recent food in this concept (or any IS_A descendant concept)
      for (const lookupCid of lookupConceptIds) {
        const recentMatches = recentByConcept.get(lookupCid) ?? [];
        for (const recent of recentMatches) {
          if (
            contextFoodIds.has(recent.food.id) ||
            oftenWithFoodIds.has(recent.food.id) ||
            seenCandidateFoodIds.has(recent.food.id) ||
            foodContainsActiveAllergen(recent.food, activeAllergens)
          ) {
            continue;
          }
          resolvedFood = recent.food;
          const serving = resolveServing(recent.food, recent.lastServingId);
          resolvedServingId = serving.id;
          resolvedAmount = serving.id === recent.lastServingId ? recent.lastAmount : recent.food.defaultAmount;
          break;
        }
        if (resolvedFood) break;
      }

      // Else user's custom food in this concept (or any IS_A descendant concept)
      if (!resolvedFood) {
        for (const lookupCid of lookupConceptIds) {
          const customMatches = customByConcept.get(lookupCid) ?? [];
          for (const custom of customMatches) {
            if (
              contextFoodIds.has(custom.id) ||
              oftenWithFoodIds.has(custom.id) ||
              seenCandidateFoodIds.has(custom.id) ||
              foodContainsActiveAllergen(custom, activeAllergens)
            ) {
              continue;
            }
            resolvedFood = custom;
            const gramServing = custom.servings.find((s) => s.id === "g");
            if (gramServing) {
              resolvedServingId = "g";
              resolvedAmount = concept.typicalPortionGrams;
            } else {
              const serving = resolveServing(custom, custom.defaultServingId);
              resolvedServingId = serving.id;
              resolvedAmount = custom.defaultAmount;
            }
            break;
          }
          if (resolvedFood) break;
        }
      }

      // Else representative staple food
      if (!resolvedFood) {
        const rep = foodById.get(concept.representativeFoodId);
        if (
          rep &&
          !contextFoodIds.has(rep.id) &&
          !oftenWithFoodIds.has(rep.id) &&
          !seenCandidateFoodIds.has(rep.id) &&
          !foodContainsActiveAllergen(rep, activeAllergens)
        ) {
          resolvedFood = rep;
          const gramServing = rep.servings.find((s) => s.id === "g");
          if (gramServing) {
            resolvedServingId = "g";
            resolvedAmount = concept.typicalPortionGrams;
          } else {
            const serving = resolveServing(rep, rep.defaultServingId);
            resolvedServingId = serving.id;
            resolvedAmount = rep.defaultAmount;
          }
        }
      }

      if (!resolvedFood) continue;

      const candidateCalc = toMealNutriScoreInput({
        food: resolvedFood,
        servingId: resolvedServingId,
        amount: resolvedAmount,
      });
      if (candidateCalc.totalGrams <= 0) continue;

      const projectedAggregated = aggregateMealNutriScoreInput([...contextNutriInputs, candidateCalc.nutriInput]);
      const projectedNutriScore = computeMealNutriScore(projectedAggregated, nutriScoreSystem);
      if (!projectedNutriScore) continue;

      const { improved, gradeDelta, scoreImprovement } = isStrictNutriScoreImprovement(
        currentMealNutriScore,
        projectedNutriScore,
      );
      if (!improved) continue;

      const reasonLabel = buildBoosterReasonLabel(
        currentMealNutriScore,
        projectedNutriScore,
        scoreImprovement,
        resolvedFood,
        candidateCalc.fiber,
        candidateCalc.protein,
        candidateCalc.carbs,
      );

      const normalizedScoreGain =
        currentMealNutriScore.system === "nutriscore-2023" ? scoreImprovement * 4 : scoreImprovement;

      seenCandidateFoodIds.add(resolvedFood.id);
      candidates.push({
        suggestion: {
          kind: "nutri_booster",
          food: resolvedFood,
          conceptId,
          imageKey: concept.imageKey,
          servingId: resolvedServingId,
          amount: resolvedAmount,
          totalGrams: candidateCalc.totalGrams,
          kcal: candidateCalc.kcal,
          reasonLabel,
          projectedNutriScore,
        },
        gradeDelta,
        normalizedScoreGain,
        edgeWeight,
      });
    }

    candidates.sort(
      (a, b) =>
        b.gradeDelta - a.gradeDelta ||
        b.normalizedScoreGain - a.normalizedScoreGain ||
        b.edgeWeight - a.edgeWeight ||
        a.suggestion.food.id.localeCompare(b.suggestion.food.id),
    );

    for (const item of candidates.slice(0, maxBoosters)) {
      nutriBoosters.push(item.suggestion);
    }
  }

  return {
    oftenWith,
    nutriBoosters,
    currentMealNutriScore,
  };
}
