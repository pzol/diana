import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SETTINGS_PULL_SEARCH_THRESHOLD,
  SETTINGS_SEARCH_ITEMS,
  searchSettings,
  shouldRevealSettingsSearch,
  type SettingsRoute,
  type SettingsSearchItem,
} from "./settingsSearchIndex";

const ALL_SETTINGS_ROUTES: readonly SettingsRoute[] = [
  "/settings/sync",
  "/settings/friends",
  "/settings/ai-credits",
  "/settings/weight",
  "/settings/appearance",
  "/settings/dashboard",
  "/settings/preferences",
  "/settings/health-profiles",
  "/settings/reminders",
  "/settings/privacy",
  "/settings/food-database",
  "/settings/data",
  "/onboarding?replay=1",
];

describe("settingsSearchIndex", () => {
  it("covers all settings routes with unique item IDs and valid targets", () => {
    const routes = new Set(SETTINGS_SEARCH_ITEMS.map((item) => item.route));
    for (const route of ALL_SETTINGS_ROUTES) {
      assert.ok(routes.has(route), `Missing route in SETTINGS_SEARCH_ITEMS: ${route}`);
    }

    for (const item of SETTINGS_SEARCH_ITEMS) {
      assert.ok(item.route || item.action, `Search item must define a route or action: ${item.id}`);
    }

    const ids = SETTINGS_SEARCH_ITEMS.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length, "All settings search item IDs must be unique");
  });

  it("returns an empty list for empty or whitespace-only queries", () => {
    assert.deepEqual(searchSettings(""), []);
    assert.deepEqual(searchSettings("   \t\n  "), []);
  });

  it("ranks exact and prefix title matches ahead of substring and keyword-only matches", () => {
    const fixture: readonly SettingsSearchItem[] = [
      {
        id: "kw-only",
        title: "Diagnostics",
        section: "Privacy",
        description: "Send logs",
        route: "/settings/privacy",
        icon: "settings",
        keywords: ["theme"],
      },
      {
        id: "title-contains",
        title: "Color theme",
        section: "Appearance",
        description: "Pick a palette",
        route: "/settings/appearance",
        icon: "sun",
        keywords: [],
      },
      {
        id: "title-prefix",
        title: "Theme mode",
        section: "Appearance",
        description: "System, Light, or Dark",
        route: "/settings/appearance",
        icon: "sun",
        keywords: [],
      },
      {
        id: "title-exact",
        title: "Theme",
        section: "Appearance",
        description: "Exact title",
        route: "/settings/appearance",
        icon: "sun",
        keywords: [],
      },
    ];

    const results = searchSettings("theme", fixture);
    assert.deepEqual(
      results.map((item) => item.id),
      ["title-exact", "title-prefix", "title-contains", "kw-only"],
    );
  });

  it("matches multi-token queries across title, section, description, and keywords", () => {
    const bowelCsv = searchSettings("bowel csv");
    assert.equal(bowelCsv[0]?.id, "data-export-bowel-csv");
    assert.equal(bowelCsv[0]?.route, "/settings/data");

    const darkMode = searchSettings("dark mode");
    assert.equal(darkMode[0]?.id, "appearance-mode");
    assert.equal(darkMode[0]?.route, "/settings/appearance");

    const offUs = searchSettings("open food facts us");
    assert.equal(offUs[0]?.id, "fooddb-off-us");
    assert.equal(offUs[0]?.route, "/settings/food-database");
  });

  it("handles punctuation, diacritics, and key domain synonyms via normalizePolish", () => {
    assert.equal(searchSettings("nutri-score")[0]?.route, "/settings/food-database");
    assert.equal(searchSettings("gi")[0]?.id, "fooddb-glycemic-index");
    assert.equal(searchSettings("gi/gl")[0]?.id, "fooddb-glycemic-index");
    assert.equal(searchSettings("apple-health")[0]?.route, "/settings/weight");
    assert.equal(searchSettings("standard-drink")[0]?.id, "prefs-standard-drink-size");
    assert.equal(searchSettings("bristol")[0]?.route, "/settings/preferences");
    assert.equal(searchSettings("optional trackers")[0]?.route, "/settings/preferences");
    assert.equal(searchSettings("quiet")[0]?.id, "reminders-quiet-hours");
    assert.equal(searchSettings("fatsecret")[0]?.id, "fooddb-fatsecret");
    assert.equal(searchSettings("delete account")[0]?.id, "sync-delete-account");
    assert.equal(searchSettings("friends")[0]?.route, "/settings/friends");
    assert.equal(searchSettings("copy meals")[0]?.route, "/settings/friends");
    assert.equal(searchSettings("reorder dashboard")[0]?.route, "/settings/dashboard");
    assert.equal(searchSettings("log food location")[0]?.id, "privacy-log-food-location");
    assert.equal(searchSettings("log food location")[0]?.route, "/settings/privacy");
    assert.deepEqual(searchSettings("Żółć"), searchSettings("zolc"));
  });

  it("matches Guided Setup and What's New Tour queries", () => {
    const guidedSetup = searchSettings("guided setup");
    assert.equal(guidedSetup[0]?.id, "help-guided-setup");
    assert.equal(guidedSetup[0]?.route, "/onboarding?replay=1");

    const onboarding = searchSettings("onboarding");
    assert.equal(onboarding[0]?.id, "help-guided-setup");
    assert.equal(onboarding[0]?.route, "/onboarding?replay=1");

    const whatsNew = searchSettings("what's new");
    assert.equal(whatsNew[0]?.id, "help-whats-new-tour");
    assert.equal(whatsNew[0]?.action, "open-whats-new");

    const changelog = searchSettings("changelog");
    assert.equal(changelog[0]?.id, "help-whats-new-tour");
    assert.equal(changelog[0]?.action, "open-whats-new");
  });

  it("evaluates pull-down reveal threshold for active iOS drag, Android pullDeltaY, and alreadyOpen", () => {
    assert.equal(SETTINGS_PULL_SEARCH_THRESHOLD, 36);

    assert.equal(shouldRevealSettingsSearch({ offsetY: -36, isDragging: true, alreadyOpen: false }), true);
    assert.equal(shouldRevealSettingsSearch({ offsetY: -35, isDragging: true, alreadyOpen: false }), false);
    assert.equal(shouldRevealSettingsSearch({ offsetY: -50, isDragging: false, alreadyOpen: false }), false);
    assert.equal(shouldRevealSettingsSearch({ offsetY: -50, alreadyOpen: false }), false);
    assert.equal(shouldRevealSettingsSearch({ offsetY: -50, isDragging: true, alreadyOpen: true }), false);

    assert.equal(shouldRevealSettingsSearch({ pullDeltaY: 36, alreadyOpen: false }), true);
    assert.equal(shouldRevealSettingsSearch({ pullDeltaY: 35, alreadyOpen: false }), false);
    assert.equal(shouldRevealSettingsSearch({ pullDeltaY: 60, alreadyOpen: true }), false);

    assert.equal(shouldRevealSettingsSearch({ alreadyOpen: false }), false);
  });
});
