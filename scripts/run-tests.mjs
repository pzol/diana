import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localBin, SCRIPTS_TEST_ARGS, WORKSPACES } from "./check.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const jobs = [
  ...WORKSPACES.map(({ name, dir, testCmd: [bin, ...args] }) => {
    const cwd = path.join(rootDir, dir);
    return { name, cwd, bin: localBin(bin, cwd), args };
  }),
  { name: "scripts", cwd: rootDir, bin: process.execPath, args: SCRIPTS_TEST_ARGS },
];

function runJob(job) {
  return new Promise((resolve) => {
    const start = performance.now();
    const child = spawn(job.bin, job.args, {
      cwd: job.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.on("error", (err) => {
      resolve({
        name: job.name,
        code: 1,
        ms: Math.round(performance.now() - start),
        output: `${output}\nFailed to spawn ${job.bin}: ${err.message}\n`,
      });
    });
    child.on("close", (code) => {
      resolve({
        name: job.name,
        code: code ?? 1,
        ms: Math.round(performance.now() - start),
        output,
      });
    });
  });
}

const results = await Promise.all(jobs.map(runJob));
let failed = false;
for (const r of results) {
  console.log(`\n> ${r.name} (${r.ms}ms)`);
  process.stdout.write(r.output);
  if (r.code !== 0) failed = true;
}
if (failed) process.exit(1);
