import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ACTIVE_STAGES = ["spec", "build", "review", "built", "release"];
const LEGACY_STAGES = ["brief", "plan", "reviewed", "in-progress", "shipped"];
const TERMINAL_STATUSES = ["obsolete", "deferred"];

function extractFrontMatter(text) {
  const matterEnd = text.indexOf("\n---", 4);
  return text.startsWith("---\n") && matterEnd >= 0 ? text.slice(4, matterEnd) : "";
}

function getField(matter, key) {
  return new RegExp(`^${key}:\\s*(.+)$`, "m").exec(matter)?.[1]?.trim() ?? "";
}

function getSection(text, heading, level = "##") {
  const prefix = `${level} ${heading}`;
  const lines = text.split("\n");
  const startIdx = lines.findIndex((line) => line.trim() === prefix);
  if (startIdx < 0) return "";
  const stopRe = level === "##" ? /^## / : /^#{2,3} /;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (stopRe.test(lines[i] ?? "")) {
      endIdx = i;
      break;
    }
  }
  return lines
    .slice(startIdx + 1, endIdx)
    .join("\n")
    .trim();
}

export function evaluateSpecGate({ name, text, specFiles, specLog }) {
  const matter = extractFrontMatter(text);
  const status = getField(matter, "status");
  const actions = [];

  const allValid = [...ACTIVE_STAGES, ...LEGACY_STAGES, ...TERMINAL_STATUSES];
  const openBoxes = (text.match(/^- \[ \]/gm) ?? []).length;
  const tickedBoxes = (text.match(/^- \[[xX]\]/gm) ?? []).length;
  const brief = getSection(text, "Brief");
  const plan = getSection(text, "Implementation plan");
  const planBoxes = (plan.match(/^- \[[ xX]\]/gm) ?? []).length;
  const taskHeadings = (plan.match(/^### Task \d+:/gm) ?? []).length;
  const proceduralBoxes = (plan.match(/^- \[[ xX]\] \*\*Step \d+:/gm) ?? []).length;
  const finishedGate =
    status === "built" || status === "release" || (status === "shipped" && Boolean(getField(matter, "build")));

  if (!allValid.includes(status)) {
    actions.push(`invalid-status:${status || "missing"}`);
  }

  if (status === "spec" || status === "brief") {
    if (!getSection(brief, "Why", "###")) actions.push("write-why");
    if (!getSection(brief, "What", "###")) actions.push("write-what");
    if (!getSection(brief, "What it costs", "###")) actions.push("write-costs");
  }

  if (
    ["build", "review", "reviewed", "in-progress", "built", "release", "shipped"].includes(status) &&
    /^!!!/m.test(text)
  ) {
    actions.push("resolve-comments");
  }

  if (["plan", "reviewed"].includes(status) && tickedBoxes > 0) actions.push(`untick-plan:${tickedBoxes}`);
  if (["plan", "reviewed"].includes(status) && proceduralBoxes > 0) actions.push(`compact-plan:${proceduralBoxes}`);
  if (["plan", "reviewed"].includes(status) && planBoxes !== taskHeadings) {
    actions.push(`one-box-per-task:${planBoxes}/${taskHeadings}`);
  }

  if (["build", "review", "plan", "reviewed", "in-progress", "built", "release", "shipped"].includes(status)) {
    if (!getSection(text, "Requirements")) actions.push("write-requirements");
    if (!plan) actions.push("write-plan");
  }

  if (status === "build" && plan && planBoxes === 0) {
    actions.push("write-plan-tasks");
  }

  if (status === "review" && openBoxes > 0) {
    actions.push(`finish-tasks:${openBoxes}`);
  }

  if (finishedGate && openBoxes > 0) actions.push(`finish-tasks:${openBoxes}`);
  if (finishedGate && !/^- /m.test(getSection(text, "Shipped"))) actions.push("fill-shipped");
  if (status === "release" && !/^\d+$/.test(getField(matter, "build"))) actions.push("stamp-build");

  for (const match of text.matchAll(/\.\/(ADR-\d{4}[^)]+\.md)/g)) {
    if (!specFiles.includes(match[1])) actions.push(`missing-adr:${match[1]}`);
  }

  const indexed = specLog.split("\n").some((line) => line.endsWith(`\t${basename(name)}`));
  if (!indexed) actions.push("rebuild-index");

  return { status, actions };
}

function main() {
  const rawId = process.argv[2];
  if (!rawId || process.argv.length !== 3) {
    console.error("failure=usage: spec-gate.mjs <spec-id>");
    process.exit(2);
  }

  try {
    const specDir = join(process.cwd(), "spec");
    const id = /^\d+$/.test(rawId) ? rawId.padStart(4, "0") : rawId.replace(/\.md$/, "");
    const specFiles = readdirSync(specDir);
    const names = specFiles.filter((name) => name === `${id}.md` || name.startsWith(`${id}-`));

    if (names.length !== 1) {
      console.error(names.length === 0 ? `failure=unknown-spec:${rawId}` : `failure=ambiguous-spec:${rawId}`);
      process.exit(2);
    }

    const name = names[0];
    const text = readFileSync(join(specDir, name), "utf8");
    const specLog = readFileSync(join(specDir, "SPEC.log"), "utf8");
    const { status, actions } = evaluateSpecGate({ name, text, specFiles, specLog });

    if (actions.length === 0) {
      console.log(`ok status=${status}`);
    } else {
      for (const action of actions) console.log(`action=${action}`);
      process.exitCode = 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`failure=${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
