import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FOOD_CONCEPT_IMAGE_KEYS } from "@diana/contracts";
import {
  BUNDLED_FOOD_CONCEPT_IMAGE_KEYS,
  FOOD_CONCEPT_FALLBACK_VISUALS,
  hasBundledFoodConceptImage,
  resolveFoodConceptAssetKey,
  resolveFoodConceptImageKeyForFood,
} from "./foodConceptAssetsCore";

const ASSETS_DIR = path.resolve(import.meta.dirname, "../../assets/food-concepts");

void test("every bundled concept image key has a non-empty .webp asset on disk", () => {
  for (const key of BUNDLED_FOOD_CONCEPT_IMAGE_KEYS) {
    const filePath = path.join(ASSETS_DIR, `${key}.webp`);
    assert.equal(existsSync(filePath), true, `Missing asset file: ${filePath}`);
    assert.ok(statSync(filePath).size > 500, `Asset too small: ${filePath}`);
    assert.equal(hasBundledFoodConceptImage(key), true);
  }
});

void test("every canonical FoodConceptImageKey has a fallback visual", () => {
  for (const key of FOOD_CONCEPT_IMAGE_KEYS) {
    const visual = FOOD_CONCEPT_FALLBACK_VISUALS[key];
    assert.ok(visual, `Missing fallback visual for ${key}`);
    assert.ok(visual.emoji.length > 0);
  }
});

void test("resolveFoodConceptAssetKey honors valid keys and falls back by Polish category", () => {
  assert.equal(resolveFoodConceptAssetKey("broccoli"), "broccoli");
  assert.equal(resolveFoodConceptAssetKey("unknown-key", "Mięso i ryby"), "poultry");
  assert.equal(resolveFoodConceptAssetKey(null, "Nabiał i jaja"), "yogurt");
  assert.equal(resolveFoodConceptAssetKey(undefined, "Pieczywo i zboża"), "bread");
  assert.equal(resolveFoodConceptAssetKey(undefined, "Owoce i warzywa"), "berries");
  assert.equal(resolveFoodConceptAssetKey(undefined, "Tłuszcze i orzechy"), "olive_oil");
  assert.equal(resolveFoodConceptAssetKey(undefined, "Polskie dania"), "soup_dish");
  assert.equal(resolveFoodConceptAssetKey(undefined, undefined), "snack_drink");
});

void test("resolveFoodConceptImageKeyForFood resolves staples and English/Polish food names", () => {
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "borowki", name: "Borówki amerykańskie" }), "berries");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-1", name: "Blueberries, Fresh" }), "berries");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-2", name: "Skyr Naturalny" }), "yogurt");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-3", name: "Chicken Breast" }), "poultry");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-4", name: "Clementine, Fresh" }), "citrus");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-4b", name: "Apple, Fresh, With Skin" }), "apple");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-4c", name: "Ciabatta Roll" }), "white_bread");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-4d", name: "Hot Chili Sauce (Sriracha)" }), "red_sauce");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-5", name: "Tiramisu" }), "pastry_dessert");
  assert.equal(
    resolveFoodConceptImageKeyForFood({ id: "off-6", name: "Pan-fried dumpling (half piece, gyoza/potsticker style)" }),
    "pierogi_dish",
  );
  assert.equal(
    resolveFoodConceptImageKeyForFood({
      id: "off-7",
      name: "Potato salad (Olivier style with mayonnaise, carrots, and peas)",
    }),
    "mixed_veg",
  );
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-unknown", name: "Smash!" }), null);
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-8", name: "Micellar Casein Chocolate" }), "protein_shake");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-8b", name: "Protein power vanilla" }), "vanilla_protein");
  assert.equal(
    resolveFoodConceptImageKeyForFood({ id: "off-8c", name: "Biscoff Europe's Favourite Cookie With Coffee" }),
    "cookies",
  );
  assert.equal(
    resolveFoodConceptImageKeyForFood({ id: "off-8d", name: "Excellence 70% Cocoa Intense Dark" }),
    "chocolate",
  );
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-8e", name: "Wrap teriyaki chicken" }), "tortilla");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-9", name: "Homemade apple pie" }), "pastry_dessert");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-10", name: "Homemade Plain Waffles" }), "pancakes_waffles");
});
