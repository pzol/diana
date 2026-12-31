import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { parseArgs, parseGradleVersionCode, shouldRunPrebuild } from "./build-android.mjs";
import { determineScope, localBin, parseGitDiffNameStatusZ, parseGitStatusPorcelainZ } from "./check.mjs";
import {
  buildSigningXcconfig,
  distributeExternalTestFlightBuild,
  extractChangelogWhatsNew,
  parseReleaseIosArgs,
  verifyDistributionEntitlements,
} from "./release-ios.mjs";

describe("scripts/check.mjs helpers", () => {
  test("localBin prefers workspace-local node_modules/.bin over root", () => {
    const tmp = mkdtempSync(join(tmpdir(), "diana-check-bin-"));
    try {
      const wsDir = join(tmp, "apps/mobile");
      mkdirSync(join(tmp, "node_modules/.bin"), { recursive: true });
      mkdirSync(join(wsDir, "node_modules/.bin"), { recursive: true });
      writeFileSync(join(tmp, "node_modules/.bin/tsc"), "");
      writeFileSync(join(wsDir, "node_modules/.bin/tsc"), "");
      writeFileSync(join(tmp, "node_modules/.bin/prettier"), "");

      assert.equal(localBin("tsc", wsDir, tmp, false), join(wsDir, "node_modules/.bin/tsc"));
      assert.equal(localBin("prettier", wsDir, tmp, false), join(tmp, "node_modules/.bin/prettier"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("parseGitStatusPorcelainZ tracks modifications, deletions, and renames", () => {
    const tmp = mkdtempSync(join(tmpdir(), "diana-check-status-"));
    try {
      mkdirSync(join(tmp, "apps/mobile/src"), { recursive: true });
      writeFileSync(join(tmp, "apps/mobile/src/newName.ts"), "");
      const raw = [
        "R  apps/mobile/src/newName.ts",
        "apps/api/src/oldName.ts",
        " D packages/contracts/src/removed.ts",
        "",
      ].join("\0");
      const { affectedPaths, existingFiles } = parseGitStatusPorcelainZ(raw, tmp);
      assert.deepEqual(affectedPaths, [
        "apps/api/src/oldName.ts",
        "apps/mobile/src/newName.ts",
        "packages/contracts/src/removed.ts",
      ]);
      assert.deepEqual(existingFiles, ["apps/mobile/src/newName.ts"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("parseGitDiffNameStatusZ tracks committed branch diffs including renames and deletions", () => {
    const tmp = mkdtempSync(join(tmpdir(), "diana-check-diff-"));
    try {
      mkdirSync(join(tmp, "apps/api/src"), { recursive: true });
      writeFileSync(join(tmp, "apps/api/src/renamed.ts"), "");
      const raw = ["R100", "apps/api/src/orig.ts", "apps/api/src/renamed.ts", "D", "apps/mobile/src/gone.ts", ""].join(
        "\0",
      );
      const { affectedPaths, existingFiles } = parseGitDiffNameStatusZ(raw, tmp);
      assert.deepEqual(affectedPaths, ["apps/api/src/orig.ts", "apps/api/src/renamed.ts", "apps/mobile/src/gone.ts"]);
      assert.deepEqual(existingFiles, ["apps/api/src/renamed.ts"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test("determineScope cascades @diana/contracts changes to api and mobile", () => {
    const scope = determineScope(["packages/contracts/src/tdee.ts"]);
    assert.deepEqual([...scope.touchedWorkspaces].sort(), ["api", "contracts", "mobile"]);
    assert.equal(scope.rootConfigChanged, false);

    const mobileOnly = determineScope(["apps/mobile/src/app/index.tsx"]);
    assert.deepEqual([...mobileOnly.touchedWorkspaces], ["mobile"]);

    // Every workspace preloads this file in its tests.
    assert.equal(determineScope(["scripts/no-network.mjs"]).touchedWorkspaces.size, 3);
  });
});

describe("scripts/build-android.mjs helpers", () => {
  test("parseGradleVersionCode extracts integer versionCode", () => {
    const sample = `
      android {
        defaultConfig {
          applicationId 'app.diana.calories'
          versionCode 35
          versionName "1.0.0"
        }
      }
    `;
    assert.equal(parseGradleVersionCode(sample), 35);
    assert.equal(parseGradleVersionCode("android {}"), null);
  });

  test("shouldRunPrebuild triggers on missing gradlew, --prebuild, or versionCode mismatch", () => {
    assert.equal(
      shouldRunPrebuild({
        forcePrebuild: false,
        gradlewExists: true,
        gradleVersionCode: 35,
        expectedBuildNumber: 35,
      }).run,
      false,
    );
    assert.equal(
      shouldRunPrebuild({
        forcePrebuild: false,
        gradlewExists: true,
        gradleVersionCode: 35,
        expectedBuildNumber: 36,
      }).run,
      true,
    );
    assert.equal(
      shouldRunPrebuild({
        forcePrebuild: false,
        gradlewExists: false,
        gradleVersionCode: 35,
        expectedBuildNumber: 35,
      }).run,
      true,
    );
    assert.equal(
      shouldRunPrebuild({
        forcePrebuild: true,
        gradlewExists: true,
        gradleVersionCode: 35,
        expectedBuildNumber: 35,
      }).run,
      true,
    );
  });

  test("parseArgs rejects conflicting or unknown flags", () => {
    assert.throws(() => parseArgs(["--universal", "--abi", "arm64-v8a"]));
    assert.throws(() => parseArgs(["--abi", "--prebuild"]));
    assert.throws(() => parseArgs(["--bogus"]));
    assert.equal(parseArgs([]).abi, "arm64-v8a");
  });
});

describe("scripts/release-ios.mjs helpers", () => {
  test("buildSigningXcconfig maps Diana and widget targets to manual App Store profiles", () => {
    const xcconfig = buildSigningXcconfig("ZR4B96XRJP");
    assert.match(xcconfig, /DIANA_PROFILE_Diana = Diana App Store/);
    assert.match(xcconfig, /DIANA_PROFILE_DianaWidgetExtension = Diana Widget App Store/);
    assert.match(xcconfig, /DEVELOPMENT_TEAM = ZR4B96XRJP/);
    assert.match(xcconfig, /PROVISIONING_PROFILE_SPECIFIER = \$\(DIANA_PROFILE_\$\(TARGET_NAME\)\)/);
  });

  test("verifyDistributionEntitlements passes when all required entitlements are present", () => {
    const summary = {
      "Diana.ipa": [
        {
          name: "Diana.app",
          entitlements: {
            "aps-environment": "production",
            "com.apple.developer.healthkit": true,
            "com.apple.developer.applesignin": ["Default"],
            "com.apple.security.application-groups": ["group.app.diana.calories"],
          },
          embeddedBinaries: [
            {
              name: "DianaWidgetExtension.appex",
              entitlements: {
                "com.apple.security.application-groups": ["group.app.diana.calories"],
              },
            },
          ],
        },
      ],
    };
    assert.doesNotThrow(() => verifyDistributionEntitlements(summary));
  });

  test("verifyDistributionEntitlements fails when HealthKit or App Groups entitlements are stripped", () => {
    const strippedSummary = {
      "Diana.ipa": [
        {
          name: "Diana.app",
          entitlements: {
            "application-identifier": "ZR4B96XRJP.app.diana.calories",
          },
          embeddedBinaries: [
            {
              name: "DianaWidgetExtension.appex",
              entitlements: {
                "application-identifier": "ZR4B96XRJP.app.diana.calories.widget",
              },
            },
          ],
        },
      ],
    };
    assert.throws(
      () => verifyDistributionEntitlements(strippedSummary),
      /com\.apple\.developer\.healthkit[\s\S]*com\.apple\.developer\.applesignin[\s\S]*DianaWidgetExtension\.appex/,
    );
  });

  test("parseReleaseIosArgs handles flags and rejects invalid combinations", () => {
    assert.deepEqual(parseReleaseIosArgs([]), {
      noUpload: false,
      noExternal: false,
      betaGroup: "Beta Testers",
      distributeBuild: null,
    });
    assert.deepEqual(parseReleaseIosArgs(["--distribute-build", "47", "--beta-group", "Public"]), {
      noUpload: false,
      noExternal: false,
      betaGroup: "Public",
      distributeBuild: 47,
    });
    assert.throws(() => parseReleaseIosArgs(["--distribute-build", "47", "--no-external"]));
    assert.throws(() => parseReleaseIosArgs(["--distribute-build", "0"]));
    assert.throws(() => parseReleaseIosArgs(["--unknown"]));
  });

  test("extractChangelogWhatsNew parses target build bullets and strips markdown", () => {
    const md = [
      "# Changelog",
      "## Build 48 — unpushed",
      "- Future change",
      "## Build 47 — 2026-12-27",
      "- Fixed **HealthKit** entitlements in `scripts/release-ios.mjs`.",
      "- Added [diagnostics](/diagnostics) error logging.",
      "## Build 46 — 2026-12-27",
      "- Older change",
    ].join("\n");

    assert.equal(
      extractChangelogWhatsNew(md, 47),
      "• Fixed HealthKit entitlements in scripts/release-ios.mjs.\n• Added diagnostics error logging.",
    );
    assert.equal(extractChangelogWhatsNew(md, 99), null);
  });

  test("distributeExternalTestFlightBuild polls processing, sets notes, attaches group, and submits review", async () => {
    const calls = [];
    let buildPollCount = 0;
    let submitted = false;

    const mockFetch = async (url, init = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(init.body) : null;
      const path = url.replace("https://api.appstoreconnect.apple.com", "");
      calls.push({ method, path, body });

      const respond = (status, data) => ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => (data === undefined ? "" : JSON.stringify(data)),
      });

      if (method === "GET" && path.startsWith("/v1/apps?")) {
        return respond(200, { data: [{ id: "app-1", type: "apps" }] });
      }
      if (method === "GET" && path.startsWith("/v1/apps/app-1/betaGroups")) {
        return respond(200, {
          data: [
            { id: "grp-int", attributes: { name: "Internal Team", isInternalGroup: true } },
            {
              id: "grp-ext",
              attributes: {
                name: "Beta Testers",
                isInternalGroup: false,
                publicLink: "https://testflight.apple.com/join/hFrezf6u",
              },
            },
          ],
        });
      }
      if (method === "GET" && path.startsWith("/v1/builds?")) {
        buildPollCount += 1;
        return respond(200, {
          data: [
            {
              id: "build-47",
              attributes: { version: "47", processingState: buildPollCount === 1 ? "PROCESSING" : "VALID" },
            },
          ],
        });
      }
      if (method === "GET" && path.startsWith("/v1/builds/build-47/betaBuildLocalizations")) {
        return respond(200, { data: [] });
      }
      if (method === "POST" && path === "/v1/betaBuildLocalizations") {
        return respond(201, { data: { id: "loc-1" } });
      }
      if (method === "POST" && path === "/v1/betaGroups/grp-ext/relationships/builds") {
        return respond(204);
      }
      if (method === "GET" && path.startsWith("/v1/builds/build-47?")) {
        return respond(200, {
          data: {
            id: "build-47",
            relationships: {
              buildBetaDetail: { data: { type: "buildBetaDetails", id: "detail-1" } },
              betaAppReviewSubmission: submitted
                ? { data: { type: "betaAppReviewSubmissions", id: "rev-1" } }
                : { data: null },
            },
          },
          included: [
            {
              type: "buildBetaDetails",
              id: "detail-1",
              attributes: { externalBuildState: submitted ? "IN_BETA_TESTING" : "READY_FOR_BETA_SUBMISSION" },
            },
            ...(submitted
              ? [{ type: "betaAppReviewSubmissions", id: "rev-1", attributes: { betaReviewState: "APPROVED" } }]
              : []),
          ],
        });
      }
      if (method === "POST" && path === "/v1/betaAppReviewSubmissions") {
        submitted = true;
        return respond(201, { data: { id: "rev-1", attributes: { betaReviewState: "APPROVED" } } });
      }
      throw new Error(`Unexpected request: ${method} ${path}`);
    };

    const result = await distributeExternalTestFlightBuild({
      buildNumber: 47,
      groupName: "Beta Testers",
      whatsNew: "• Fixed HealthKit",
      token: "test-jwt",
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      pollIntervalMs: 1,
      log: () => {},
    });

    assert.equal(buildPollCount, 2);
    assert.equal(result.buildId, "build-47");
    assert.equal(result.groupId, "grp-ext");
    assert.equal(result.externalState, "IN_BETA_TESTING");
    assert.equal(result.betaReviewState, "APPROVED");
    assert.equal(
      calls.some((c) => c.method === "POST" && c.path === "/v1/betaGroups/grp-ext/relationships/builds"),
      true,
    );
    assert.equal(
      calls.some((c) => c.method === "POST" && c.path === "/v1/betaAppReviewSubmissions"),
      true,
    );
  });
});
