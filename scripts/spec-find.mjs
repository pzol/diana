import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const kinds = new Set(["catalogue", "spec", "adr"]);
let selected = new Set(kinds);
const terms = [];

for (const arg of args) {
  if (arg === "--spec") selected = new Set(["spec"]);
  else if (arg === "--adr") selected = new Set(["adr"]);
  else if (arg === "--catalogue") selected = new Set(["catalogue"]);
  else if (arg === "--brief" || arg === "--history") selected = new Set(["spec", "adr"]);
  else terms.push(arg.toLowerCase());
}

if (terms.length === 0) {
  console.error("failure=usage: spec-find.mjs [--catalogue|--spec|--adr|--brief] <terms...>");
  process.exit(2);
}

function rows(file, kind) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const columns = line.split("\t");
      const title = kind === "catalogue" ? columns[2] : kind === "spec" ? columns[1] : columns[3];
      const metadata = kind === "catalogue" ? `${columns[1]} ${columns[3]}` : kind === "spec" ? columns[2] : columns[2];
      const filename = kind === "catalogue" ? columns[4] : kind === "spec" ? columns[3] : columns[4];
      const haystack = line.toLowerCase();
      const score = terms.reduce((total, term) => {
        if (!haystack.includes(term)) return total;
        const inMetadata = (metadata ?? "").toLowerCase().includes(term) ? 4 : 0;
        const inTitle = (title ?? "").toLowerCase().includes(term) ? 2 : 0;
        const catalogueBonus = kind === "catalogue" ? 20 : 0;
        return total + 1 + inMetadata + inTitle + catalogueBonus;
      }, 0);
      return { kind, title, filename, score };
    })
    .filter((row) => row.score > 0);
}

try {
  const specDir = join(process.cwd(), "spec");
  const matches = [
    ...(selected.has("catalogue") ? rows(join(specDir, "CATALOGUE.log"), "catalogue") : []),
    ...(selected.has("spec") ? rows(join(specDir, "SPEC.log"), "spec") : []),
    ...(selected.has("adr") ? rows(join(specDir, "ADR.log"), "adr") : []),
  ]
    .sort((a, b) => b.score - a.score || (a.filename ?? "").localeCompare(b.filename ?? ""))
    .slice(0, 8);

  if (matches.length === 0) console.log("ok none");
  else for (const match of matches) console.log(`${match.kind}\tspec/${match.filename}\t${match.title}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`failure=${message}`);
  process.exitCode = 1;
}
