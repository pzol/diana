import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { WORKSPACES } from "./check.mjs";
import { renderSpecLogs } from "./rebuild-spec-logs.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));

test("react and react-dom are one version across both apps", () => {
  const versions = ["apps/api", "apps/mobile"].flatMap((app) => {
    const { dependencies } = readJson(`${app}/package.json`);
    return [dependencies.react, dependencies["react-dom"]];
  });
  assert.equal(new Set(versions).size, 1, `Expo native modules break on duplicate React versions: ${versions}`);
});

test("strict TypeScript flags stay on in every workspace", () => {
  for (const { dir } of WORKSPACES) {
    const { compilerOptions } = readJson(`${dir}/tsconfig.json`);
    for (const flag of ["strict", "noUncheckedIndexedAccess", "noFallthroughCasesInSwitch", "noImplicitOverride"]) {
      assert.equal(compilerOptions[flag], true, `${dir}/tsconfig.json must set ${flag}`);
    }
  }
});

test("spec and ADR numbers are unique", () => {
  const ids = readdirSync(join(ROOT, "spec")).flatMap((name) => /^(?:ADR-)?\d{4}(?=-.+\.md$)/.exec(name) ?? []);
  const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(duplicates, [], "Give each spec the next unused number");
});

test("spec indexes match the spec files", () => {
  for (const [name, expected] of Object.entries(renderSpecLogs())) {
    assert.equal(
      readFileSync(join(ROOT, "spec", name), "utf8"),
      expected,
      `spec/${name} is stale: run npm run spec:index`,
    );
  }
});
