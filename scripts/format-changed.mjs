#!/usr/bin/env node
/**
 * Formats (or checks with `--check`) only git-modified and untracked JS/TS files.
 * Calls the local Prettier binary directly to avoid `npx` startup overhead.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const IS_WIN = process.platform === "win32";
const PRETTIER_BIN = join(ROOT, "node_modules/.bin", IS_WIN ? "prettier.cmd" : "prettier");
const checkOnly = process.argv.includes("--check");
const extRe = /\.(ts|tsx|js|mjs|cjs)$/i;

function listChangedFiles() {
  const status = execFileSync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const files = new Set();
  const entries = status.split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const filePath = entry.slice(3);
    // For renames/copies (`R` or `C`), git status -z emits the original path as the next entry.
    if (code.includes("R") || code.includes("C")) {
      i += 1;
    }
    if (code.includes("D")) continue;
    if (!extRe.test(filePath)) continue;
    if (existsSync(join(ROOT, filePath))) {
      files.add(filePath);
    }
  }
  return [...files].sort();
}

const files = listChangedFiles();
if (files.length === 0) {
  console.log("No changed JS/TS files to format.");
  process.exit(0);
}

const args = [
  checkOnly ? "--check" : "--write",
  "--cache",
  "--cache-location",
  ".cache/prettier",
  "--ignore-unknown",
  ...files,
];

const result = spawnSync(PRETTIER_BIN, args, { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
if (result.error) {
  console.error(`Failed to run Prettier (${PRETTIER_BIN}): ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
