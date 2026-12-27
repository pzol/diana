#!/usr/bin/env node
/**
 * Stage 4 (WRAPUP) helper: safely remove a clean, merged sibling worktree.
 *
 * Usage:
 *   npm run --silent worktree:remove -- <worktree-path>
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function parseWorktreeListPorcelain(output) {
  const entries = [];
  let current = null;
  for (const line of output.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current) entries.push(current);
      current = { path: line.slice("worktree ".length).trim(), head: "", branch: "" };
    } else if (current && line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length).trim();
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).trim();
    }
  }
  if (current) entries.push(current);
  return entries;
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function canonicalPath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function main() {
  const rawTarget = process.argv[2];
  if (!rawTarget || process.argv.length !== 3) {
    console.error("failure=usage: worktree-remove.mjs <worktree-path>");
    process.exit(2);
  }

  try {
    const repoRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
    const targetPath = canonicalPath(resolve(process.cwd(), rawTarget));
    const listOutput = git(["worktree", "list", "--porcelain"], repoRoot);
    const worktrees = parseWorktreeListPorcelain(listOutput).map((wt) => ({
      ...wt,
      canonical: canonicalPath(wt.path),
    }));

    const mainWorktree = worktrees[0];
    if (!mainWorktree) throw new Error("no-worktrees-found");
    if (targetPath === mainWorktree.canonical) {
      throw new Error(`refuse-main-worktree:${targetPath}`);
    }

    const match = worktrees.find((wt) => wt.canonical === targetPath);
    if (!match) {
      throw new Error(`unknown-worktree:${targetPath}`);
    }

    const dirty = git(["status", "--porcelain", "--untracked-files=all"], targetPath);
    if (dirty) {
      throw new Error(`dirty-worktree:${targetPath}`);
    }

    if (match.head) {
      try {
        execFileSync("git", ["merge-base", "--is-ancestor", match.head, "main"], {
          cwd: mainWorktree.canonical,
          stdio: "ignore",
        });
      } catch {
        throw new Error(`unmerged-worktree:${targetPath}`);
      }
    }

    execFileSync("git", ["worktree", "remove", match.path], { cwd: mainWorktree.canonical, stdio: "inherit" });
    execFileSync("git", ["worktree", "prune"], { cwd: mainWorktree.canonical, stdio: "ignore" });
    console.log(`ok removed=${match.path}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`failure=${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
