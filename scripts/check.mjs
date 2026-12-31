#!/usr/bin/env node
/**
 * Parallel and diff-scoped quality gate runner for Diana.
 *
 * Replaces slow sequential `npm run format:check && npm run typecheck && npm run lint && npm run test`
 * chains by running independent workspace tasks concurrently and invoking workspace-local binaries
 * (falling back to root `node_modules/.bin`).
 *
 * Usage:
 *   npm run check                      # Full monorepo checks in parallel
 *   npm run check:changed              # Touched workspaces in parallel (uncommitted or branch diff vs origin/main)
 *   npm run check:changed -- --fix     # Format changed files first, then run changed checks
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const IS_WIN = process.platform === "win32";
const NODE_TEST_CMD = ["tsx", "--import", "../../scripts/no-network.mjs", "--test", "src/**/*.test.ts"];
export const SCRIPTS_TEST_ARGS = ["--test", "scripts/*.test.mjs"];
export const WORKSPACES = [
  { name: "@diana/contracts", dir: "packages/contracts", key: "contracts", testCmd: NODE_TEST_CMD },
  { name: "@diana/api", dir: "apps/api", key: "api", testCmd: ["vitest", "run"] },
  { name: "@diana/mobile", dir: "apps/mobile", key: "mobile", testCmd: NODE_TEST_CMD },
];
const FORMAT_EXT_RE = /\.(ts|tsx|js|mjs|cjs)$/i;

/**
 * Resolves a CLI binary from `<cwd>/node_modules/.bin` first so workspace-specific versions
 * (e.g. TypeScript 6 in `@diana/mobile`, ESLint 10 in `@diana/api`) match `npm run --workspace`,
 * falling back to root `node_modules/.bin`.
 */
export function localBin(name, cwd = ROOT, rootDir = ROOT, isWin = IS_WIN) {
  const binName = isWin ? `${name}.cmd` : name;
  const wsBin = join(cwd, "node_modules", ".bin", binName);
  if (existsSync(wsBin)) return wsBin;
  return join(rootDir, "node_modules", ".bin", binName);
}

function parseArgs(argv) {
  return {
    changedOnly: argv.includes("--changed"),
    fix: argv.includes("--fix"),
  };
}

export function parseGitStatusPorcelainZ(statusOutput, rootDir = ROOT) {
  const affectedPaths = new Set();
  const existingFiles = new Set();
  const entries = statusOutput.split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const filePath = entry.slice(3);
    affectedPaths.add(filePath);
    if (code.includes("R") || code.includes("C")) {
      const oldPath = entries[++i];
      if (oldPath) affectedPaths.add(oldPath);
    }
    if (!code.includes("D") && existsSync(join(rootDir, filePath))) {
      existingFiles.add(filePath);
    }
  }
  return {
    affectedPaths: [...affectedPaths].sort(),
    existingFiles: [...existingFiles].sort(),
  };
}

export function parseGitDiffNameStatusZ(diffOutput, rootDir = ROOT) {
  const affectedPaths = new Set();
  const existingFiles = new Set();
  const tokens = diffOutput.split("\0").filter((t) => t.length > 0);
  for (let i = 0; i < tokens.length; i += 1) {
    const status = tokens[i];
    if (!status) continue;
    const kind = status[0];
    if (kind === "R" || kind === "C") {
      const oldPath = tokens[++i];
      const newPath = tokens[++i];
      if (oldPath) affectedPaths.add(oldPath);
      if (newPath) {
        affectedPaths.add(newPath);
        if (existsSync(join(rootDir, newPath))) existingFiles.add(newPath);
      }
    } else {
      const filePath = tokens[++i];
      if (!filePath) continue;
      affectedPaths.add(filePath);
      if (kind !== "D" && existsSync(join(rootDir, filePath))) {
        existingFiles.add(filePath);
      }
    }
  }
  return {
    affectedPaths: [...affectedPaths].sort(),
    existingFiles: [...existingFiles].sort(),
  };
}

function listChangedFiles() {
  const status = execFileSync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const working = parseGitStatusPorcelainZ(status, ROOT);
  if (working.affectedPaths.length > 0) return working;

  // Clean working tree: fall back to committed changes on the current branch vs origin/main.
  try {
    const base = execFileSync("git", ["merge-base", "origin/main", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!base) return working;
    const diff = execFileSync("git", ["diff", "--name-status", "-z", `${base}...HEAD`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    return parseGitDiffNameStatusZ(diff, ROOT);
  } catch {
    return working;
  }
}

function runTask(label, command, args, cwd = ROOT) {
  return new Promise((resolveTask) => {
    const t0 = Date.now();
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], shell: IS_WIN });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (code, extraErr = "") => {
      if (settled) return;
      settled = true;
      resolveTask({
        label,
        ok: code === 0,
        code,
        ms: Date.now() - t0,
        output: (stdout + stderr + extraErr).trim(),
      });
    };
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      finish(1, `\nFailed to spawn ${command}: ${err.message}`);
    });
    child.on("close", (code) => {
      finish(code ?? 1);
    });
  });
}

export function determineScope(affectedPaths) {
  const touchedWorkspaces = new Set();
  let rootConfigChanged = false;

  for (const file of affectedPaths) {
    const ws = WORKSPACES.find((w) => file.startsWith(`${w.dir}/`));
    if (ws) {
      touchedWorkspaces.add(ws.key);
    } else if (
      /^(package\.json|package-lock\.json|\.prettierrc|\.prettierignore)/.test(file) ||
      file === "scripts/no-network.mjs"
    ) {
      rootConfigChanged = true;
    }
  }

  if (rootConfigChanged) {
    for (const ws of WORKSPACES) {
      touchedWorkspaces.add(ws.key);
    }
  } else if (touchedWorkspaces.has("contracts")) {
    // Both api and mobile import @diana/contracts directly.
    touchedWorkspaces.add("api");
    touchedWorkspaces.add("mobile");
  }

  return { touchedWorkspaces, rootConfigChanged };
}

async function main() {
  const { changedOnly, fix } = parseArgs(process.argv.slice(2));
  const totalStart = Date.now();
  const { affectedPaths, existingFiles } = changedOnly ? listChangedFiles() : { affectedPaths: [], existingFiles: [] };

  if (changedOnly && affectedPaths.length === 0) {
    console.log("No changed files detected (working tree or branch vs origin/main); skipping checks.");
    process.exit(0);
  }

  const { touchedWorkspaces } = changedOnly
    ? determineScope(affectedPaths)
    : { touchedWorkspaces: new Set(WORKSPACES.map((w) => w.key)) };

  const formatTargets = changedOnly ? existingFiles.filter((f) => FORMAT_EXT_RE.test(f)) : ["**/*.{ts,tsx,js,mjs,cjs}"];

  const prettierBin = localBin("prettier", ROOT);
  if (fix && formatTargets.length > 0) {
    const fmt = await runTask("format (write)", prettierBin, ["--write", "--ignore-unknown", ...formatTargets]);
    console.log(`${fmt.ok ? "PASS" : "FAIL"}  ${fmt.label.padEnd(24)} ${(fmt.ms / 1000).toFixed(2)}s`);
    if (!fmt.ok) {
      console.error(fmt.output);
      process.exit(fmt.code);
    }
  }

  const tasks = [runTask("test:scripts", process.execPath, SCRIPTS_TEST_ARGS)];

  if (!fix && formatTargets.length > 0) {
    tasks.push(runTask("format:check", prettierBin, ["--check", "--ignore-unknown", ...formatTargets]));
  }

  for (const ws of WORKSPACES) {
    if (!touchedWorkspaces.has(ws.key)) continue;
    const wsCwd = join(ROOT, ws.dir);

    tasks.push(runTask(`typecheck:${ws.key}`, localBin("tsc", wsCwd), ["--noEmit"], wsCwd));

    const [testBin, ...testArgs] = ws.testCmd;
    tasks.push(runTask(`test:${ws.key}`, localBin(testBin, wsCwd), testArgs, wsCwd));

    // Lint each affected workspace in full so cross-file type-aware rules
    // (no-floating-promises, no-misused-promises, switch-exhaustiveness-check) are never missed.
    tasks.push(runTask(`lint:${ws.key}`, localBin("eslint", wsCwd), ["."], wsCwd));
  }

  const results = await Promise.all(tasks);
  const totalSec = ((Date.now() - totalStart) / 1000).toFixed(2);

  console.log("");
  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label.padEnd(24)} ${(r.ms / 1000).toFixed(2)}s`);
  }
  console.log(`\nTotal wall time (${changedOnly ? "changed" : "full"} parallel): ${totalSec}s`);

  const failures = results.filter((r) => !r.ok);
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n--- ${f.label} (exit ${f.code}) ---\n${f.output}`);
    }
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
