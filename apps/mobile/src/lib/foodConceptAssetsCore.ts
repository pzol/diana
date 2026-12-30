import {
  BUNDLED_FOOD_CONCEPTS,
  FOOD_CONCEPT_IMAGE_KEYS,
  normalizePolish,
  resolveFoodConceptId,
  type FoodConceptImageKey,
} from "@diana/contracts";

export const BUNDLED_FOOD_CONCEPT_IMAGE_KEYS = FOOD_CONCEPT_IMAGE_KEYS;

export type BundledFoodConceptImageKey = (typeof BUNDLED_FOOD_CONCEPT_IMAGE_KEYS)[number];

const BUNDLED_KEY_SET = new Set<string>(BUNDLED_FOOD_CONCEPT_IMAGE_KEYS);
const ALL_KEY_SET = new Set<string>(FOOD_CONCEPT_IMAGE_KEYS);
const CONCEPT_IMAGE_KEY_BY_ID = new Map<string, FoodConceptImageKey>(
  BUNDLED_FOOD_CONCEPTS.map((c) => [c.id, c.imageKey]),
);

export type FoodConceptFallbackTone = "protein" | "fat" | "carbs" | "fiber" | "primary" | "muted";

export type FoodConceptFallbackVisual = {
  emoji: string;
  tone: FoodConceptFallbackTone;
};

export const FOOD_CONCEPT_FALLBACK_VISUALS: Readonly<Record<FoodConceptImageKey, FoodConceptFallbackVisual>> = {
  rice: { emoji: "🍚", tone: "carbs" },
  broccoli: { emoji: "🥦", tone: "fiber" },
  olive_oil: { emoji: "🫒", tone: "fat" },
  buckwheat: { emoji: "🌾", tone: "carbs" },
  poultry: { emoji: "🍗", tone: "protein" },
  red_meat: { emoji: "🥩", tone: "protein" },
  ham_deli: { emoji: "🥓", tone: "protein" },
  fish: { emoji: "🐟", tone: "protein" },
  seafood: { emoji: "🍤", tone: "protein" },
  eggs: { emoji: "🥚", tone: "protein" },
  tofu: { emoji: "🧈", tone: "protein" },
  yogurt: { emoji: "🥛", tone: "protein" },
  cottage_cheese: { emoji: "🥣", tone: "protein" },
  milk: { emoji: "🥛", tone: "protein" },
  protein_shake: { emoji: "🥤", tone: "protein" },
  vanilla_protein: { emoji: "🥛", tone: "protein" },
  cheese: { emoji: "🧀", tone: "fat" },
  bread: { emoji: "🍞", tone: "carbs" },
  white_bread: { emoji: "🥖", tone: "carbs" },
  tortilla: { emoji: "🫓", tone: "carbs" },
  oats: { emoji: "🥣", tone: "carbs" },
  pasta: { emoji: "🍝", tone: "carbs" },
  potato: { emoji: "🥔", tone: "carbs" },
  sweet_potato: { emoji: "🍠", tone: "carbs" },
  leafy_greens: { emoji: "🥬", tone: "fiber" },
  tomato: { emoji: "🍅", tone: "fiber" },
  cucumber: { emoji: "🥒", tone: "fiber" },
  carrots: { emoji: "🥕", tone: "fiber" },
  mushrooms: { emoji: "🍄", tone: "fiber" },
  berries: { emoji: "🫐", tone: "fiber" },
  banana: { emoji: "🍌", tone: "carbs" },
  apple: { emoji: "🍎", tone: "fiber" },
  citrus: { emoji: "🍊", tone: "fiber" },
  grapes: { emoji: "🍇", tone: "carbs" },
  avocado: { emoji: "🥑", tone: "fat" },
  pineapple: { emoji: "🍍", tone: "carbs" },
  mango: { emoji: "🥭", tone: "carbs" },
  kiwi: { emoji: "🥝", tone: "fiber" },
  watermelon: { emoji: "🍉", tone: "carbs" },
  melon: { emoji: "🍈", tone: "carbs" },
  pear: { emoji: "🍐", tone: "fiber" },
  peach: { emoji: "🍑", tone: "fiber" },
  plum: { emoji: "🍑", tone: "fiber" },
  cherries: { emoji: "🍒", tone: "fiber" },
  pomegranate: { emoji: "🍎", tone: "fiber" },
  grapefruit: { emoji: "🍊", tone: "fiber" },
  lemon_lime: { emoji: "🍋", tone: "fiber" },
  pomelo: { emoji: "🍈", tone: "fiber" },
  butter: { emoji: "🧈", tone: "fat" },
  nuts: { emoji: "🥜", tone: "fat" },
  peanut_butter: { emoji: "🥜", tone: "fat" },
  honey: { emoji: "🍯", tone: "carbs" },
  legumes: { emoji: "🫘", tone: "fiber" },
  hummus: { emoji: "🧆", tone: "fiber" },
  soup_dish: { emoji: "🍲", tone: "primary" },
  stew_dish: { emoji: "🍛", tone: "primary" },
  pierogi_dish: { emoji: "🥟", tone: "primary" },
  pancakes_waffles: { emoji: "🧇", tone: "carbs" },
  pastry_dessert: { emoji: "🥧", tone: "carbs" },
  cookies: { emoji: "🍪", tone: "carbs" },
  chocolate: { emoji: "🍫", tone: "fat" },
  savory_snack: { emoji: "🥨", tone: "carbs" },
  coffee: { emoji: "☕", tone: "muted" },
  juice_drink: { emoji: "🧃", tone: "carbs" },
  wine_beer: { emoji: "🍷", tone: "muted" },
  flour_baking: { emoji: "🌾", tone: "carbs" },
  pizza: { emoji: "🍕", tone: "carbs" },
  mayo_sauce: { emoji: "🥣", tone: "fat" },
  red_sauce: { emoji: "🍅", tone: "fiber" },
  mixed_veg: { emoji: "🥗", tone: "fiber" },
  fiber_powder: { emoji: "🌾", tone: "fiber" },
  snack_drink: { emoji: "☕", tone: "muted" },
};

export function hasBundledFoodConceptImage(key: FoodConceptImageKey): key is BundledFoodConceptImageKey {
  return BUNDLED_KEY_SET.has(key);
}

export function resolveFoodConceptAssetKey(imageKey?: string | null, category?: string | null): FoodConceptImageKey {
  if (imageKey && ALL_KEY_SET.has(imageKey)) {
    return imageKey as FoodConceptImageKey;
  }

  const norm = normalizePolish(category ?? "");
  if (norm.includes("mieso") || norm.includes("ryb") || norm.includes("drob")) return "poultry";
  if (norm.includes("nabial") || norm.includes("jaj")) return "yogurt";
  if (norm.includes("pieczyw") || norm.includes("zboz") || norm.includes("piek") || norm.includes("mak"))
    return "bread";
  if (norm.includes("owoc")) return "berries";
  if (norm.includes("warzyw")) return "broccoli";
  if (norm.includes("tluszcz") || norm.includes("orzech")) return "olive_oil";
  if (norm.includes("dani")) return "soup_dish";
  return "snack_drink";
}

export function resolveFoodConceptImageKeyForFood(food: {
  id: string;
  name: string;
  category?: string;
}): FoodConceptImageKey | null {
  const conceptId = resolveFoodConceptId(food);
  const conceptImageKey = conceptId ? CONCEPT_IMAGE_KEY_BY_ID.get(conceptId) : undefined;
  if (conceptImageKey) return conceptImageKey;
  if (food.category) return resolveFoodConceptAssetKey(undefined, food.category);
  return null;
}
