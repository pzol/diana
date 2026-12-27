import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { parseArgs, parseGradleVersionCode, shouldRunPrebuild } from "./build-android.mjs";
import { determineScope, localBin, parseGitDiffNameStatusZ, parseGitStatusPorcelainZ } from "./check.mjs";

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
