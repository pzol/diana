import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanChangelogLine, parseLatestChangelog, parseStoredBuildNumber, shouldShowWhatsNew } from "./whatsNew";

describe("whatsNew helpers", () => {
  it("parses only the top build section and strips markdown formatting", () => {
    const md = `# Changelog

## Build 29 — unpushed

- Added **Apple HealthKit** sync (\`DianaHealthConnectModule.swift\`) for weight and body fat %.
- Fixed [keyboard overlap](https://example.com) on Add Food modal.

## Build 21 — 2026-12-23

- Older item that should not appear.
`;

    const parsed = parseLatestChangelog(md);
    assert.deepEqual(parsed, {
      build: 29,
      items: [
        "Added Apple HealthKit sync (DianaHealthConnectModule.swift) for weight and body fat %.",
        "Fixed keyboard overlap on Add Food modal.",
      ],
    });
  });

  it("caps extracted items at maxItems", () => {
    const md = `## Build 30 — unpushed
- One
- Two
- Three
`;
    const parsed = parseLatestChangelog(md, 2);
    assert.deepEqual(parsed, { build: 30, items: ["One", "Two"] });
  });

  it("returns null when no build section or no bullets exist", () => {
    assert.equal(parseLatestChangelog("# Empty"), null);
    assert.equal(parseLatestChangelog("## Build 29 — unpushed\n\nNo bullets yet."), null);
  });

  it("shows popup on first launch and on build upgrade, hides when already seen", () => {
    assert.equal(shouldShowWhatsNew(29, null, ["New feature"]), true);
    assert.equal(shouldShowWhatsNew(29, 28, ["New feature"]), true);
    assert.equal(shouldShowWhatsNew(29, 29, ["New feature"]), false);
    assert.equal(shouldShowWhatsNew(29, 30, ["New feature"]), false);
    assert.equal(shouldShowWhatsNew(29, null, []), false);
    assert.equal(shouldShowWhatsNew(0, null, ["New feature"]), false);
  });

  it("parses stored build numbers safely", () => {
    assert.equal(parseStoredBuildNumber("29"), 29);
    assert.equal(parseStoredBuildNumber(" 30 "), 30);
    assert.equal(parseStoredBuildNumber(null), null);
    assert.equal(parseStoredBuildNumber(""), null);
    assert.equal(parseStoredBuildNumber("abc"), null);
    assert.equal(parseStoredBuildNumber("-1"), null);
  });

  it("cleans inline markdown cleanly", () => {
    assert.equal(cleanChangelogLine("Added **What's New** in `Sheet.tsx`"), "Added What's New in Sheet.tsx");
  });
});
