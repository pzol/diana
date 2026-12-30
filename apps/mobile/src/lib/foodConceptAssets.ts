import type { ImageSourcePropType } from "react-native";
import type { FoodConceptImageKey } from "@diana/contracts";
import {
  FOOD_CONCEPT_FALLBACK_VISUALS,
  hasBundledFoodConceptImage,
  resolveFoodConceptAssetKey,
  resolveFoodConceptImageKeyForFood,
  type BundledFoodConceptImageKey,
  type FoodConceptFallbackVisual,
} from "./foodConceptAssetsCore";

const BUNDLED_CONCEPT_IMAGES: Readonly<Record<BundledFoodConceptImageKey, ImageSourcePropType>> = {
  rice: require("../../assets/food-concepts/rice.webp") as ImageSourcePropType,
  broccoli: require("../../assets/food-concepts/broccoli.webp") as ImageSourcePropType,
  olive_oil: require("../../assets/food-concepts/olive_oil.webp") as ImageSourcePropType,
  buckwheat: require("../../assets/food-concepts/buckwheat.webp") as ImageSourcePropType,
  poultry: require("../../assets/food-concepts/poultry.webp") as ImageSourcePropType,
  red_meat: require("../../assets/food-concepts/red_meat.webp") as ImageSourcePropType,
  ham_deli: require("../../assets/food-concepts/ham_deli.webp") as ImageSourcePropType,
  fish: require("../../assets/food-concepts/fish.webp") as ImageSourcePropType,
  seafood: require("../../assets/food-concepts/seafood.webp") as ImageSourcePropType,
  eggs: require("../../assets/food-concepts/eggs.webp") as ImageSourcePropType,
  tofu: require("../../assets/food-concepts/tofu.webp") as ImageSourcePropType,
  yogurt: require("../../assets/food-concepts/yogurt.webp") as ImageSourcePropType,
  cottage_cheese: require("../../assets/food-concepts/cottage_cheese.webp") as ImageSourcePropType,
  milk: require("../../assets/food-concepts/milk.webp") as ImageSourcePropType,
  protein_shake: require("../../assets/food-concepts/protein_shake.webp") as ImageSourcePropType,
  vanilla_protein: require("../../assets/food-concepts/vanilla_protein.webp") as ImageSourcePropType,
  cheese: require("../../assets/food-concepts/cheese.webp") as ImageSourcePropType,
  bread: require("../../assets/food-concepts/bread.webp") as ImageSourcePropType,
  white_bread: require("../../assets/food-concepts/white_bread.webp") as ImageSourcePropType,
  tortilla: require("../../assets/food-concepts/tortilla.webp") as ImageSourcePropType,
  oats: require("../../assets/food-concepts/oats.webp") as ImageSourcePropType,
  pasta: require("../../assets/food-concepts/pasta.webp") as ImageSourcePropType,
  potato: require("../../assets/food-concepts/potato.webp") as ImageSourcePropType,
  sweet_potato: require("../../assets/food-concepts/sweet_potato.webp") as ImageSourcePropType,
  leafy_greens: require("../../assets/food-concepts/leafy_greens.webp") as ImageSourcePropType,
  tomato: require("../../assets/food-concepts/tomato.webp") as ImageSourcePropType,
  cucumber: require("../../assets/food-concepts/cucumber.webp") as ImageSourcePropType,
  carrots: require("../../assets/food-concepts/carrots.webp") as ImageSourcePropType,
  mushrooms: require("../../assets/food-concepts/mushrooms.webp") as ImageSourcePropType,
  berries: require("../../assets/food-concepts/berries.webp") as ImageSourcePropType,
  banana: require("../../assets/food-concepts/banana.webp") as ImageSourcePropType,
  apple: require("../../assets/food-concepts/apple.webp") as ImageSourcePropType,
  citrus: require("../../assets/food-concepts/citrus.webp") as ImageSourcePropType,
  grapes: require("../../assets/food-concepts/grapes.webp") as ImageSourcePropType,
  avocado: require("../../assets/food-concepts/avocado.webp") as ImageSourcePropType,
  pineapple: require("../../assets/food-concepts/pineapple.webp") as ImageSourcePropType,
  mango: require("../../assets/food-concepts/mango.webp") as ImageSourcePropType,
  kiwi: require("../../assets/food-concepts/kiwi.webp") as ImageSourcePropType,
  watermelon: require("../../assets/food-concepts/watermelon.webp") as ImageSourcePropType,
  melon: require("../../assets/food-concepts/melon.webp") as ImageSourcePropType,
  pear: require("../../assets/food-concepts/pear.webp") as ImageSourcePropType,
  peach: require("../../assets/food-concepts/peach.webp") as ImageSourcePropType,
  plum: require("../../assets/food-concepts/plum.webp") as ImageSourcePropType,
  cherries: require("../../assets/food-concepts/cherries.webp") as ImageSourcePropType,
  pomegranate: require("../../assets/food-concepts/pomegranate.webp") as ImageSourcePropType,
  grapefruit: require("../../assets/food-concepts/grapefruit.webp") as ImageSourcePropType,
  lemon_lime: require("../../assets/food-concepts/lemon_lime.webp") as ImageSourcePropType,
  pomelo: require("../../assets/food-concepts/pomelo.webp") as ImageSourcePropType,
  butter: require("../../assets/food-concepts/butter.webp") as ImageSourcePropType,
  nuts: require("../../assets/food-concepts/nuts.webp") as ImageSourcePropType,
  peanut_butter: require("../../assets/food-concepts/peanut_butter.webp") as ImageSourcePropType,
  honey: require("../../assets/food-concepts/honey.webp") as ImageSourcePropType,
  legumes: require("../../assets/food-concepts/legumes.webp") as ImageSourcePropType,
  hummus: require("../../assets/food-concepts/hummus.webp") as ImageSourcePropType,
  soup_dish: require("../../assets/food-concepts/soup_dish.webp") as ImageSourcePropType,
  stew_dish: require("../../assets/food-concepts/stew_dish.webp") as ImageSourcePropType,
  pierogi_dish: require("../../assets/food-concepts/pierogi_dish.webp") as ImageSourcePropType,
  pancakes_waffles: require("../../assets/food-concepts/pancakes_waffles.webp") as ImageSourcePropType,
  pastry_dessert: require("../../assets/food-concepts/pastry_dessert.webp") as ImageSourcePropType,
  cookies: require("../../assets/food-concepts/cookies.webp") as ImageSourcePropType,
  chocolate: require("../../assets/food-concepts/chocolate.webp") as ImageSourcePropType,
  savory_snack: require("../../assets/food-concepts/savory_snack.webp") as ImageSourcePropType,
  coffee: require("../../assets/food-concepts/coffee.webp") as ImageSourcePropType,
  juice_drink: require("../../assets/food-concepts/juice_drink.webp") as ImageSourcePropType,
  wine_beer: require("../../assets/food-concepts/wine_beer.webp") as ImageSourcePropType,
  flour_baking: require("../../assets/food-concepts/flour_baking.webp") as ImageSourcePropType,
  pizza: require("../../assets/food-concepts/pizza.webp") as ImageSourcePropType,
  mayo_sauce: require("../../assets/food-concepts/mayo_sauce.webp") as ImageSourcePropType,
  red_sauce: require("../../assets/food-concepts/red_sauce.webp") as ImageSourcePropType,
  mixed_veg: require("../../assets/food-concepts/mixed_veg.webp") as ImageSourcePropType,
  fiber_powder: require("../../assets/food-concepts/fiber_powder.webp") as ImageSourcePropType,
  snack_drink: require("../../assets/food-concepts/snack_drink.webp") as ImageSourcePropType,
};

export {
  BUNDLED_FOOD_CONCEPT_IMAGE_KEYS,
  FOOD_CONCEPT_FALLBACK_VISUALS,
  hasBundledFoodConceptImage,
  resolveFoodConceptAssetKey,
  resolveFoodConceptImageKeyForFood,
  type BundledFoodConceptImageKey,
  type FoodConceptFallbackTone,
  type FoodConceptFallbackVisual,
} from "./foodConceptAssetsCore";

export function getFoodConceptImage(
  imageKey?: FoodConceptImageKey | string | null,
  category?: string | null,
): ImageSourcePropType | null {
  const key = resolveFoodConceptAssetKey(imageKey, category);
  if (hasBundledFoodConceptImage(key)) {
    return BUNDLED_CONCEPT_IMAGES[key];
  }
  return null;
}

export function getFoodConceptImageForFood(food: {
  id: string;
  name: string;
  category?: string;
}): ImageSourcePropType | null {
  const key = resolveFoodConceptImageKeyForFood(food);
  if (!key) return null;
  return getFoodConceptImage(key, food.category);
}

export function getFoodConceptFallbackVisual(
  imageKey?: FoodConceptImageKey | string | null,
  category?: string | null,
): FoodConceptFallbackVisual {
  const key = resolveFoodConceptAssetKey(imageKey, category);
  return FOOD_CONCEPT_FALLBACK_VISUALS[key];
}
