#!/usr/bin/env node
/**
 * Parallel and diff-scoped quality gate runner for Diana.
 *
 * Replaces slow sequential `npm run format:check && npm run typecheck && npm run lint && npm run test`
 * chains by running independent workspace tasks concurrently and invoking local binaries directly
 * (avoiding repeated `npm` / `npx` process startup overhead).
 *
 * Usage:
 *   npm run check                      # Full monorepo checks in parallel
 *   npm run check:changed              # Only touched files/workspaces in parallel
 *   npm run check:changed -- --fix     # Format changed files first, then run changed checks
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const BIN = join(ROOT, "node_modules/.bin");
const IS_WIN = process.platform === "win32";
const WORKSPACES = [
  {
    name: "@diana/contracts",
    dir: "packages/contracts",
    key: "contracts",
    testCmd: ["tsx", "--test", "src/**/*.test.ts"],
  },
  { name: "@diana/api", dir: "apps/api", key: "api", testCmd: ["vitest", "run"] },
  { name: "@diana/mobile", dir: "apps/mobile", key: "mobile", testCmd: ["tsx", "--test", "src/**/*.test.ts"] },
];
const FORMAT_EXT_RE = /\.(ts|tsx|js|mjs|cjs)$/i;
const LINT_EXT_RE = /\.(ts|tsx|js|mjs|cjs)$/i;
const WS_CONFIG_RE = /^(eslint\.config\.[^/]+|tsconfig\.json|package\.json)$/;

function localBin(name) {
  return join(BIN, IS_WIN ? `${name}.cmd` : name);
}

function parseArgs(argv) {
  return {
    changedOnly: argv.includes("--changed"),
    fix: argv.includes("--fix"),
  };
}

function listChangedFiles() {
  const status = execFileSync("git", ["status", "--porcelain", "-z", "--untracked-files=all"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const affectedPaths = new Set();
  const existingFiles = new Set();
  const entries = status.split("\0");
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
    if (!code.includes("D") && existsSync(join(ROOT, filePath))) {
      existingFiles.add(filePath);
    }
  }
  return {
    affectedPaths: [...affectedPaths].sort(),
    existingFiles: [...existingFiles].sort(),
  };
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

function determineScope(affectedPaths) {
  const touchedWorkspaces = new Set();
  const fullLintWorkspaces = new Set();
  let rootConfigChanged = false;

  for (const file of affectedPaths) {
    const ws = WORKSPACES.find((w) => file.startsWith(`${w.dir}/`));
    if (ws) {
      touchedWorkspaces.add(ws.key);
      const rel = relative(ws.dir, file);
      if (WS_CONFIG_RE.test(rel)) {
        fullLintWorkspaces.add(ws.key);
      }
    } else if (/^(package\.json|package-lock\.json|\.prettierrc|\.prettierignore)/.test(file)) {
      rootConfigChanged = true;
    }
  }

  if (rootConfigChanged) {
    for (const ws of WORKSPACES) {
      touchedWorkspaces.add(ws.key);
      fullLintWorkspaces.add(ws.key);
    }
  } else if (touchedWorkspaces.has("contracts")) {
    // Both api and mobile import @diana/contracts directly.
    touchedWorkspaces.add("api");
    touchedWorkspaces.add("mobile");
  }

  return { touchedWorkspaces, fullLintWorkspaces, rootConfigChanged };
}

async function main() {
  const { changedOnly, fix } = parseArgs(process.argv.slice(2));
  const totalStart = Date.now();
  const { affectedPaths, existingFiles } = changedOnly ? listChangedFiles() : { affectedPaths: [], existingFiles: [] };

  if (changedOnly && affectedPaths.length === 0) {
    console.log("No changed files detected; skipping checks.");
    process.exit(0);
  }

  const { touchedWorkspaces, fullLintWorkspaces } = changedOnly
    ? determineScope(affectedPaths)
    : {
        touchedWorkspaces: new Set(WORKSPACES.map((w) => w.key)),
        fullLintWorkspaces: new Set(WORKSPACES.map((w) => w.key)),
      };

  const formatTargets = changedOnly ? existingFiles.filter((f) => FORMAT_EXT_RE.test(f)) : ["**/*.{ts,tsx,js,mjs,cjs}"];

  const prettierBin = localBin("prettier");
  if (fix && formatTargets.length > 0) {
    const fmt = await runTask("format (write)", prettierBin, ["--write", "--ignore-unknown", ...formatTargets]);
    console.log(`${fmt.ok ? "PASS" : "FAIL"}  ${fmt.label.padEnd(24)} ${(fmt.ms / 1000).toFixed(2)}s`);
    if (!fmt.ok) {
      console.error(fmt.output);
      process.exit(fmt.code);
    }
  }

  const tasks = [];

  if (!fix && formatTargets.length > 0) {
    tasks.push(runTask("format:check", prettierBin, ["--check", "--ignore-unknown", ...formatTargets]));
  }

  for (const ws of WORKSPACES) {
    if (!touchedWorkspaces.has(ws.key)) continue;
    const wsCwd = join(ROOT, ws.dir);

    tasks.push(runTask(`typecheck:${ws.key}`, localBin("tsc"), ["--noEmit"], wsCwd));

    const [testBin, ...testArgs] = ws.testCmd;
    tasks.push(runTask(`test:${ws.key}`, localBin(testBin), testArgs, wsCwd));

    if (changedOnly && !fullLintWorkspaces.has(ws.key)) {
      const wsLintFiles = existingFiles
        .filter((f) => f.startsWith(`${ws.dir}/`) && LINT_EXT_RE.test(f))
        .map((f) => relative(ws.dir, f));
      if (wsLintFiles.length > 0) {
        tasks.push(runTask(`lint:${ws.key} (${wsLintFiles.length}f)`, localBin("eslint"), wsLintFiles, wsCwd));
      }
    } else {
      tasks.push(runTask(`lint:${ws.key}`, localBin("eslint"), ["."], wsCwd));
    }
  }

  if (tasks.length === 0) {
    console.log("No code workspaces or JS/TS files affected.");
    process.exit(0);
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

await main();
