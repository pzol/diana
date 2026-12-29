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
  fish: require("../../assets/food-concepts/fish.webp") as ImageSourcePropType,
  eggs: require("../../assets/food-concepts/eggs.webp") as ImageSourcePropType,
  yogurt: require("../../assets/food-concepts/yogurt.webp") as ImageSourcePropType,
  cheese: require("../../assets/food-concepts/cheese.webp") as ImageSourcePropType,
  bread: require("../../assets/food-concepts/bread.webp") as ImageSourcePropType,
  oats: require("../../assets/food-concepts/oats.webp") as ImageSourcePropType,
  pasta: require("../../assets/food-concepts/pasta.webp") as ImageSourcePropType,
  potato: require("../../assets/food-concepts/potato.webp") as ImageSourcePropType,
  leafy_greens: require("../../assets/food-concepts/leafy_greens.webp") as ImageSourcePropType,
  tomato: require("../../assets/food-concepts/tomato.webp") as ImageSourcePropType,
  cucumber: require("../../assets/food-concepts/cucumber.webp") as ImageSourcePropType,
  berries: require("../../assets/food-concepts/berries.webp") as ImageSourcePropType,
  banana: require("../../assets/food-concepts/banana.webp") as ImageSourcePropType,
  avocado: require("../../assets/food-concepts/avocado.webp") as ImageSourcePropType,
  nuts: require("../../assets/food-concepts/nuts.webp") as ImageSourcePropType,
  legumes: require("../../assets/food-concepts/legumes.webp") as ImageSourcePropType,
  soup_dish: require("../../assets/food-concepts/soup_dish.webp") as ImageSourcePropType,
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
  return getFoodConceptImage(key, food.category);
}

export function getFoodConceptFallbackVisual(
  imageKey?: FoodConceptImageKey | string | null,
  category?: string | null,
): FoodConceptFallbackVisual {
  const key = resolveFoodConceptAssetKey(imageKey, category);
  return FOOD_CONCEPT_FALLBACK_VISUALS[key];
}
