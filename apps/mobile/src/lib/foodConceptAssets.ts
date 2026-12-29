import type { ImageSourcePropType } from "react-native";
import type { FoodConceptImageKey } from "@diana/contracts";
import {
  FOOD_CONCEPT_FALLBACK_VISUALS,
  hasBundledFoodConceptImage,
  resolveFoodConceptAssetKey,
  type BundledFoodConceptImageKey,
  type FoodConceptFallbackVisual,
} from "./foodConceptAssetsCore";

const BUNDLED_CONCEPT_IMAGES: Readonly<Record<BundledFoodConceptImageKey, ImageSourcePropType>> = {
  rice: require("../../assets/food-concepts/rice.webp") as ImageSourcePropType,
  broccoli: require("../../assets/food-concepts/broccoli.webp") as ImageSourcePropType,
  olive_oil: require("../../assets/food-concepts/olive_oil.webp") as ImageSourcePropType,
  buckwheat: require("../../assets/food-concepts/buckwheat.webp") as ImageSourcePropType,
  poultry: require("../../assets/food-concepts/poultry.webp") as ImageSourcePropType,
  avocado: require("../../assets/food-concepts/avocado.webp") as ImageSourcePropType,
  cucumber: require("../../assets/food-concepts/cucumber.webp") as ImageSourcePropType,
  yogurt: require("../../assets/food-concepts/yogurt.webp") as ImageSourcePropType,
  berries: require("../../assets/food-concepts/berries.webp") as ImageSourcePropType,
  bread: require("../../assets/food-concepts/bread.webp") as ImageSourcePropType,
};

export {
  BUNDLED_FOOD_CONCEPT_IMAGE_KEYS,
  FOOD_CONCEPT_FALLBACK_VISUALS,
  hasBundledFoodConceptImage,
  resolveFoodConceptAssetKey,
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

export function getFoodConceptFallbackVisual(
  imageKey?: FoodConceptImageKey | string | null,
  category?: string | null,
): FoodConceptFallbackVisual {
  const key = resolveFoodConceptAssetKey(imageKey, category);
  return FOOD_CONCEPT_FALLBACK_VISUALS[key];
}
