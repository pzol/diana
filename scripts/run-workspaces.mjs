#!/usr/bin/env node
/**
 * Bounded-concurrency workspace script runner.
 *
 * Runs a target npm script across workspaces in parallel (capped by DIANA_MAX_CONCURRENCY, default 3),
 * buffering per-workspace output so logs never interleave and exiting non-zero if any workspace fails.
 */

import { spawn } from "node:child_process";
import process from "node:process";

const WORKSPACES = ["@diana/contracts", "@diana/api", "@diana/mobile"];

function parseConcurrency(raw) {
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  if (Number.isFinite(parsed) && parsed >= 1) {
    return Math.min(parsed, WORKSPACES.length);
  }
  return WORKSPACES.length;
}

function runWorkspaceScript(workspace, scriptName) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const chunks = [];
    const child = spawn("npm", ["run", scriptName, "--workspace", workspace, "--if-present"], {
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
      env: process.env,
    });

    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (err) => {
      resolve({
        workspace,
        code: 1,
        durationMs: Date.now() - startedAt,
        output: Buffer.concat(chunks).toString("utf8") + `\n${err.message}\n`,
      });
    });
    child.on("close", (code) => {
      resolve({
        workspace,
        code: code ?? 1,
        durationMs: Date.now() - startedAt,
        output: Buffer.concat(chunks).toString("utf8"),
      });
    });
  });
}

async function main() {
  const scriptName = process.argv[2];
  if (!scriptName) {
    console.error("Usage: node scripts/run-workspaces.mjs <script>");
    process.exit(2);
  }

  const maxConcurrency = parseConcurrency(process.env.DIANA_MAX_CONCURRENCY);
  const queue = [...WORKSPACES];
  const results = [];

  async function worker() {
    while (queue.length > 0) {
      const workspace = queue.shift();
      if (!workspace) break;
      const result = await runWorkspaceScript(workspace, scriptName);
      results.push(result);
    }
  }

  const startedAt = Date.now();
  await Promise.all(Array.from({ length: maxConcurrency }, () => worker()));
  const totalMs = Date.now() - startedAt;

  let failed = false;
  for (const ws of WORKSPACES) {
    const res = results.find((r) => r.workspace === ws);
    if (!res) continue;
    const status = res.code === 0 ? "PASS" : `FAIL (exit ${res.code})`;
    const secs = (res.durationMs / 1000).toFixed(2);
    console.log(`[${ws}] ${scriptName}: ${status} (${secs}s)`);
    if (res.code !== 0) {
      failed = true;
      if (res.output.trim().length > 0) {
        process.stderr.write(res.output);
      }
    }
  }

  console.log(`Total wall time (${scriptName}, concurrency=${maxConcurrency}): ${(totalMs / 1000).toFixed(2)}s`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
