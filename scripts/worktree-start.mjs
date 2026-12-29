#!/usr/bin/env node
/**
 * Stage 2 helper: create a dedicated sibling worktree for a committed spec.
 *
 * Usage:
 *   npm run --silent worktree:start -- <spec-id> <short-name>
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SHORT_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const ENV_LOCAL_CANDIDATES = [".env.local", "apps/api/.env.local", "apps/mobile/.env.local"];

export function parseWorktreeStartArgs(argv) {
  const [rawId, shortName] = argv;
  if (!rawId || !shortName || argv.length !== 2) {
    throw new Error("usage: worktree-start.mjs <spec-id> <short-name>");
  }
  if (!/^\d{1,4}$/.test(rawId)) {
    throw new Error(`invalid-spec-id:${rawId}`);
  }
  if (!SHORT_NAME_RE.test(shortName)) {
    throw new Error(`invalid-short-name:${shortName}`);
  }
  return {
    id: rawId.padStart(4, "0"),
    shortName,
  };
}

export function findSpecFile(specDir, id) {
  const matches = readdirSync(specDir).filter((name) => name === `${id}.md` || name.startsWith(`${id}-`));
  if (matches.length === 0) throw new Error(`unknown-spec:${id}`);
  if (matches.length > 1) throw new Error(`ambiguous-spec:${id}`);
  return matches[0];
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function branchExists(branch, cwd) {
  try {
    execFileSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function linkLocalEnvFiles(repoRoot, worktreePath) {
  const linked = [];
  for (const rel of ENV_LOCAL_CANDIDATES) {
    const src = join(repoRoot, rel);
    const dst = join(worktreePath, rel);
    if (existsSync(src) && !existsSync(dst)) {
      symlinkSync(src, dst);
      linked.push(rel);
    }
  }
  return linked;
}

function main() {
  try {
    const { id, shortName } = parseWorktreeStartArgs(process.argv.slice(2));
    const repoRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
    const specDir = join(repoRoot, "spec");
    const specFile = findSpecFile(specDir, id);
    const relSpec = `spec/${specFile}`;

    try {
      execFileSync("git", ["cat-file", "-e", `main:${relSpec}`], { cwd: repoRoot, stdio: "ignore" });
    } catch {
      throw new Error(`spec-not-committed-on-main:${relSpec}`);
    }

    const dirtySpec = git(["status", "--porcelain", "--", relSpec], repoRoot);
    if (dirtySpec) {
      throw new Error(`spec-has-uncommitted-changes:${relSpec}`);
    }

    const worktreePath = join(dirname(repoRoot), `${basename(repoRoot)}-${id}`);
    if (existsSync(worktreePath)) {
      throw new Error(`worktree-path-exists:${worktreePath}`);
    }

    const branch = `spec/${id}-${shortName}`;
    if (branchExists(branch, repoRoot)) {
      execFileSync("git", ["worktree", "add", worktreePath, branch], { cwd: repoRoot, stdio: "inherit" });
    } else {
      execFileSync("git", ["worktree", "add", "-b", branch, worktreePath, "main"], { cwd: repoRoot, stdio: "inherit" });
    }

    const linkedEnv = linkLocalEnvFiles(repoRoot, worktreePath);

    if (!existsSync(join(worktreePath, "node_modules"))) {
      try {
        execFileSync("npm", ["ci", "--prefer-offline", "--no-audit", "--no-fund"], {
          cwd: worktreePath,
          stdio: "inherit",
          shell: process.platform === "win32",
        });
      } catch {
        execFileSync("npm", ["install", "--no-audit", "--no-fund"], {
          cwd: worktreePath,
          stdio: "inherit",
          shell: process.platform === "win32",
        });
      }
    }

    console.log(`ok`);
    console.log(`worktree=${worktreePath}`);
    console.log(`branch=${branch}`);
    console.log(`spec=${relSpec}`);
    if (linkedEnv.length > 0) console.log(`env=${linkedEnv.join(",")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`failure=${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
