import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), "spec");
const catalogueDir = join(dir, "catalogue");

function frontMatter(text) {
  if (!text.startsWith("---\n")) return "";
  const end = text.indexOf("\n---", 4);
  return end === -1 ? "" : text.slice(4, end);
}

function field(matter, name) {
  return new RegExp(`^${name}:\\s*(.+)$`, "m").exec(matter)?.[1]?.trim() ?? "";
}

function linesFor(targetDir, pattern, columns, prefix = "") {
  if (!existsSync(targetDir)) return [];
  return readdirSync(targetDir)
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => {
      const matter = frontMatter(readFileSync(join(targetDir, name), "utf8"));
      const relFile = prefix ? `${prefix}/${name}` : name;
      return columns.map((column) => (column === "file" ? relFile : field(matter, column))).join("\t");
    });
}

try {
  const specs = linesFor(dir, /^(?:\d{4}-.+|spec|ui)\.md$/, ["id", "title", "tags", "file"]);
  const adrs = linesFor(dir, /^ADR-\d{4}-.+\.md$/, ["id", "status", "scope", "title", "file"]);
  const catalogue = linesFor(
    catalogueDir,
    /^CAT-\d{4}-.+\.md$/,
    ["id", "domain", "title", "tags", "file"],
    "catalogue",
  );

  writeFileSync(
    join(dir, "SPEC.log"),
    ["# Search first; open only matching specs.", "# id\ttitle\ttags\tfile", ...specs, ""].join("\n"),
  );
  writeFileSync(
    join(dir, "ADR.log"),
    [
      "# Search during planning and review; scope names affected modules.",
      "# id\tstatus\tscope\ttitle\tfile",
      ...adrs,
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "CATALOGUE.log"),
    [
      "# Living domain catalogues; primary source of truth for capabilities.",
      "# id\tdomain\ttitle\ttags\tfile",
      ...catalogue,
      "",
    ].join("\n"),
  );
  console.log("ok");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`failure=${message}`);
  process.exitCode = 1;
}
