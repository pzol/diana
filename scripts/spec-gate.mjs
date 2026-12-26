import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const rawId = process.argv[2];
if (!rawId || process.argv.length !== 3) {
  console.error("failure=usage: spec-gate.mjs <spec-id>");
  process.exit(2);
}

try {
  const specDir = join(process.cwd(), "spec");
  const id = /^\d+$/.test(rawId) ? rawId.padStart(4, "0") : rawId.replace(/\.md$/, "");
  const names = readdirSync(specDir).filter((name) => name === `${id}.md` || name.startsWith(`${id}-`));

  if (names.length !== 1) {
    console.error(names.length === 0 ? `failure=unknown-spec:${rawId}` : `failure=ambiguous-spec:${rawId}`);
    process.exit(2);
  }

  const name = names[0];
  const text = readFileSync(join(specDir, name), "utf8");
  const matterEnd = text.indexOf("\n---", 4);
  const matter = text.startsWith("---\n") && matterEnd >= 0 ? text.slice(4, matterEnd) : "";
  const field = (key) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(matter)?.[1]?.trim() ?? "";
  const section = (heading) => {
    const start = text.indexOf(`## ${heading}`);
    if (start < 0) return "";
    const bodyStart = text.indexOf("\n", start);
    if (bodyStart < 0) return "";
    const next = text.indexOf("\n## ", bodyStart + 1);
    return text.slice(bodyStart + 1, next < 0 ? text.length : next).trim();
  };

  const status = field("status");
  const actions = [];
  const stages = ["brief", "plan", "reviewed", "in-progress", "built", "shipped"];
  const openBoxes = (text.match(/^- \[ \]/gm) ?? []).length;
  const tickedBoxes = (text.match(/^- \[[xX]\]/gm) ?? []).length;
  const plan = section("Implementation plan");
  const planBoxes = (plan.match(/^- \[[ xX]\]/gm) ?? []).length;
  const taskHeadings = (plan.match(/^### Task \d+:/gm) ?? []).length;
  const proceduralBoxes = (plan.match(/^- \[[ xX]\] \*\*Step \d+:/gm) ?? []).length;
  const finishedGate = status === "built" || (status === "shipped" && Boolean(field("build")));

  if (!stages.includes(status) && !["obsolete", "deferred"].includes(status))
    actions.push(`invalid-status:${status || "missing"}`);
  if (["reviewed", "in-progress", "built", "shipped"].includes(status) && /^!!!/m.test(text))
    actions.push("resolve-comments");
  if (["plan", "reviewed"].includes(status) && tickedBoxes > 0) actions.push(`untick-plan:${tickedBoxes}`);
  if (["plan", "reviewed"].includes(status) && proceduralBoxes > 0) actions.push(`compact-plan:${proceduralBoxes}`);
  if (["plan", "reviewed"].includes(status) && planBoxes !== taskHeadings)
    actions.push(`one-box-per-task:${planBoxes}/${taskHeadings}`);
  if (finishedGate && openBoxes > 0) actions.push(`finish-tasks:${openBoxes}`);
  if (finishedGate && !/^- /m.test(section("Shipped"))) actions.push("fill-shipped");
  if (["plan", "reviewed", "in-progress", "built", "shipped"].includes(status) && !section("Requirements"))
    actions.push("write-requirements");
  if (["plan", "reviewed", "in-progress", "built", "shipped"].includes(status) && !section("Implementation plan"))
    actions.push("write-plan");

  for (const match of text.matchAll(/\.\/(ADR-\d{4}[^)]+\.md)/g)) {
    if (!readdirSync(specDir).includes(match[1])) actions.push(`missing-adr:${match[1]}`);
  }

  const indexed = readFileSync(join(specDir, "SPEC.log"), "utf8")
    .split("\n")
    .some((line) => line.endsWith(`\t${basename(name)}`));
  if (!indexed) actions.push("rebuild-index");

  if (actions.length === 0) console.log(`ok status=${status}`);
  else {
    for (const action of actions) console.log(`action=${action}`);
    process.exitCode = 1;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`failure=${message}`);
  process.exitCode = 1;
}
