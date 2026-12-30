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

  // Specialised fruit concept tiles
  assert.equal(
    resolveFoodConceptImageKeyForFood({ id: "pl-ananas", name: "Ananas (świeży, bez skórki)" }),
    "pineapple",
  );
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f1", name: "Pineapple, Fresh" }), "pineapple");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-pomelo", name: "Pomelo (miąższ)" }), "pomelo");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-arbuz", name: "Arbuz (bez skórki)" }), "watermelon");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f2", name: "Watermelon" }), "watermelon");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-gruszka", name: "Gruszka" }), "pear");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f3", name: "Pear, Fresh" }), "pear");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-grejpfrut", name: "Grejpfrut (miąższ)" }), "grapefruit");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f4", name: "Pink Grapefruit" }), "grapefruit");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-czeresnie", name: "Czereśnie (bez pestek)" }), "cherries");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f5", name: "Cherries, Sweet" }), "cherries");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-granat", name: "Granat (pestki)" }), "pomegranate");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f6", name: "Pomegranate" }), "pomegranate");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-cytryna", name: "Cytryna (miąższ / sok)" }), "lemon_lime");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "off-f7", name: "Lemon, Fresh" }), "lemon_lime");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-mango", name: "Mango (miąższ)" }), "mango");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-kiwi", name: "Kiwi (bez skórki)" }), "kiwi");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-brzoskwinia", name: "Brzoskwinia" }), "peach");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-sliwka", name: "Śliwka" }), "plum");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-melon", name: "Melon" }), "melon");
  assert.equal(resolveFoodConceptImageKeyForFood({ id: "pl-agrest", name: "Agrest" }), "berries");
});
