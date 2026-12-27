import assert from "node:assert/strict";
import test from "node:test";

import { evaluateSpecGate } from "./spec-gate.mjs";
import { parseWorktreeListPorcelain } from "./worktree-remove.mjs";
import { parseWorktreeStartArgs } from "./worktree-start.mjs";

const SPEC_NAME = "0103-mobile-example.md";
const SPEC_LOG = `# id\ttitle\ttags\tfile\n0103-mobile-example\tExample\t[mobile]\t${SPEC_NAME}\n`;
const SPEC_FILES = [SPEC_NAME, "ADR-0001-monorepo-and-local-first-data.md"];

function makeSpec(status, body) {
  return [
    "---",
    "id: 0103-mobile-example",
    "title: Example",
    `status: ${status}`,
    "created: 2026-12-27",
    "updated: 2026-12-27",
    "owner: pzol",
    "tags: [mobile]",
    "---",
    "",
    "# Example",
    "",
    "ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)",
    "",
    body,
  ].join("\n");
}

test("Stage 1 (spec): requires Why, What, and What it costs", () => {
  const valid = makeSpec(
    "spec",
    "## Brief\n\n### Why\n\n- Problem\n\n### What\n\n- Outcome\n\n### What it costs\n\nNo material cost.\n",
  );
  assert.deepEqual(evaluateSpecGate({ name: SPEC_NAME, text: valid, specFiles: SPEC_FILES, specLog: SPEC_LOG }), {
    status: "spec",
    actions: [],
  });

  const missingCosts = makeSpec("spec", "## Brief\n\n### Why\n\n- Problem\n\n### What\n\n- Outcome\n");
  assert.deepEqual(
    evaluateSpecGate({ name: SPEC_NAME, text: missingCosts, specFiles: SPEC_FILES, specLog: SPEC_LOG }).actions,
    ["write-costs"],
  );
});

test("Stage 2 (build): requires Requirements, Implementation plan with tasks, and no !!! comments", () => {
  const incomplete = makeSpec(
    "build",
    "## Brief\n\n### Why\n\n- Problem\n\n!!! resolve this\n\n## Requirements\n\n## Implementation plan\n\nTBD\n",
  );
  assert.deepEqual(
    evaluateSpecGate({ name: SPEC_NAME, text: incomplete, specFiles: SPEC_FILES, specLog: SPEC_LOG }).actions,
    ["resolve-comments", "write-requirements", "write-plan-tasks"],
  );

  const ready = makeSpec(
    "build",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [ ] Slice 1\n- [ ] Slice 2\n",
  );
  assert.deepEqual(evaluateSpecGate({ name: SPEC_NAME, text: ready, specFiles: SPEC_FILES, specLog: SPEC_LOG }), {
    status: "build",
    actions: [],
  });
});

test("Stage 3 (review): requires all plan tasks ticked", () => {
  const openTasks = makeSpec(
    "review",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [x] Slice 1\n- [ ] Slice 2\n",
  );
  assert.deepEqual(
    evaluateSpecGate({ name: SPEC_NAME, text: openTasks, specFiles: SPEC_FILES, specLog: SPEC_LOG }).actions,
    ["finish-tasks:1"],
  );

  const allDone = makeSpec(
    "review",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [x] Slice 1\n- [x] Slice 2\n",
  );
  assert.deepEqual(evaluateSpecGate({ name: SPEC_NAME, text: allDone, specFiles: SPEC_FILES, specLog: SPEC_LOG }), {
    status: "review",
    actions: [],
  });
});

test("Stage 4 (built): requires all tasks ticked and Shipped bullets", () => {
  const missingShipped = makeSpec(
    "built",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [x] Slice 1\n\n## Shipped\n",
  );
  assert.deepEqual(
    evaluateSpecGate({ name: SPEC_NAME, text: missingShipped, specFiles: SPEC_FILES, specLog: SPEC_LOG }).actions,
    ["fill-shipped"],
  );

  const complete = makeSpec(
    "built",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [x] Slice 1\n\n## Shipped\n\n- Delivered slice 1.\n",
  );
  assert.deepEqual(evaluateSpecGate({ name: SPEC_NAME, text: complete, specFiles: SPEC_FILES, specLog: SPEC_LOG }), {
    status: "built",
    actions: [],
  });
});

test("Stage 5 (release): requires stamped build number in addition to built gates", () => {
  const missingBuild = makeSpec(
    "release",
    "## Requirements\n\n- Observable outcome\n\n## Implementation plan\n\n- [x] Slice 1\n\n## Shipped\n\n- Delivered slice 1.\n",
  );
  assert.deepEqual(
    evaluateSpecGate({ name: SPEC_NAME, text: missingBuild, specFiles: SPEC_FILES, specLog: SPEC_LOG }).actions,
    ["stamp-build"],
  );

  const released = missingBuild.replace("status: release\n", "status: release\nbuild: 40\n");
  assert.deepEqual(evaluateSpecGate({ name: SPEC_NAME, text: released, specFiles: SPEC_FILES, specLog: SPEC_LOG }), {
    status: "release",
    actions: [],
  });
});

test("parseWorktreeStartArgs validates spec id and short name", () => {
  assert.deepEqual(parseWorktreeStartArgs(["103", "ocr-polish"]), { id: "0103", shortName: "ocr-polish" });
  assert.throws(() => parseWorktreeStartArgs(["abc", "valid"]), /invalid-spec-id/);
  assert.throws(() => parseWorktreeStartArgs(["103", "Bad Name"]), /invalid-short-name/);
  assert.throws(() => parseWorktreeStartArgs(["103"]), /usage:/);
});

test("parseWorktreeListPorcelain parses main and linked worktrees", () => {
  const raw = [
    "worktree /Users/pzol/src/diana",
    "HEAD aaaaaaa",
    "branch refs/heads/main",
    "",
    "worktree /Users/pzol/src/diana-0103",
    "HEAD bbbbbbb",
    "branch refs/heads/spec/0103-example",
    "",
  ].join("\n");

  assert.deepEqual(parseWorktreeListPorcelain(raw), [
    { path: "/Users/pzol/src/diana", head: "aaaaaaa", branch: "refs/heads/main" },
    { path: "/Users/pzol/src/diana-0103", head: "bbbbbbb", branch: "refs/heads/spec/0103-example" },
  ]);
});
