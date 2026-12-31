import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanChangelogLine,
  filterUserFacingChangelogItems,
  isTechOrDiagnosticsChangelogItem,
  parseLatestChangelog,
  parseStoredBuildNumber,
  shouldShowWhatsNew,
} from "./whatsNew";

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

  it("identifies pure technical, tooling, and /diagnostics changelog items", () => {
    // Build 73 real example
    assert.equal(
      isTechOrDiagnosticsChangelogItem(
        "Added a Top 10 User Session Patterns section to the internal /diagnostics dashboard (and /api/diagnostics/summary) showing the most common multi-step user journeys.",
      ),
      true,
    );
    // Build 71 real examples
    assert.equal(
      isTechOrDiagnosticsChangelogItem(
        "Fixed the /diagnostics AI Gateway Cost & Profit card to show Avg Cost / Snap as the primary figure.",
      ),
      true,
    );
    assert.equal(
      isTechOrDiagnosticsChangelogItem(
        "Added automatic checks behind the scenes that stop updates from breaking syncing for older versions of Diana (no visible change in the app).",
      ),
      true,
    );
    // Build 70 & 62 real examples
    assert.equal(
      isTechOrDiagnosticsChangelogItem(
        "Added built-in API version negotiation across all mobile API calls so features remain backwards-compatible.",
      ),
      true,
    );
    assert.equal(
      isTechOrDiagnosticsChangelogItem("Fixed developer tooling on Windows and workspace typecheck/lint runner."),
      true,
    );
    assert.equal(
      isTechOrDiagnosticsChangelogItem(
        "Refactored sync queue internals and added ESLint lint rule coverage to the test suite.",
      ),
      true,
    );
    assert.equal(isTechOrDiagnosticsChangelogItem("   "), true);
  });

  it("keeps genuine user-facing mobile features when filtering changelog items", () => {
    const mixed = [
      "Added a Top 10 User Session Patterns section to the internal /diagnostics dashboard (and /api/diagnostics/summary).",
      "Fixed the meal photo lightbox on wide screens and mixed portrait/landscape galleries so every photo is centered.",
      "Cleaned up populated Food Log hour headers by collapsing secondary hour actions into a compact menu.",
      "Added individual food Nutri-Score badges on each Food Log entry card and in the Entry Edit Sheet.",
      "Added individual meal sharing on the Food Log timeline and upgraded multi-photo meal headers to a swipeable gallery.",
      "Upgraded the Dashboard This Week's Focus card for Nutri-Score goals with an interactive Mon–Sun grade stamp strip.",
      "Surfaced existing Diana friends first in Plan → Shopping → Share (backed by backwards-compatible friend-ID invites).",
      "Added automatic checks behind the scenes (no visible change in the app).",
    ];

    const filtered = filterUserFacingChangelogItems(mixed);
    assert.deepEqual(filtered, mixed.slice(1, 7));
  });
});
