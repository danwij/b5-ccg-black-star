#!/usr/bin/env node
const { readFileSync, readdirSync } = require("node:fs");
const { basename, join } = require("node:path");

const root = join(__dirname, "../..");
const [list = join(root, ".b5-cases-verify/list.json"), coveragePath, gatesPath] = process.argv.slice(2);
const json = file => JSON.parse(readFileSync(file, "utf8"));
const fixtures = join(root, "packages/rules-fixtures/cases");

const excludedGenerated = new Set([
  "activated-source-zones-audit", "blanked-card-abilities-audit", "blanked-card-combat-audit", "blanked-activation-audit", "conflict-types",
]);
const nonMatrixTotal = json(list).filter(entry => {
  const path = String(entry.file).replaceAll("\\", "/");
  return !path.includes("/card-matrix/") && !excludedGenerated.has(basename(path, ".test.ts"));
}).length;
let translated = 0;
let excluded = 0;
const files = readdirSync(fixtures, { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith(".json"));
for (const { name } of files) {
  const file = json(join(fixtures, name));
  translated += file.tests?.length ?? 0;
  excluded += file.outOfScope?.length ?? 0;
}
const pct = (count, total) => total ? (100 * count / total).toFixed(1) + "%" : "n/a";
console.log("Non-matrix: " + files.length + " files, " + (translated + excluded) + " of " + nonMatrixTotal
  + " accounted for (" + pct(translated + excluded, nonMatrixTotal) + "), including " + excluded + " out of scope");

if (coveragePath) {
  const coverage = json(coveragePath);
  const scope = coverage.total - coverage.outOfScope;
  console.log("Matrix: " + coverage.generated + " of " + scope + " engine instances generated ("
    + pct(coverage.generated, scope) + "), " + coverage.outOfScope + " out of scope");
  if (gatesPath) {
    const gates = json(gatesPath);
    if (gates.coverage.sourceRevision !== coverage.sourceRevision
      || gates.coverage.total !== coverage.total || gates.coverage.generated !== coverage.generated) {
      throw new Error("Coverage and gate results are from different revisions or generated populations");
    }
    const passed = gates.modules.reduce((total, module) => total + (module.gates["2-same"]?.passed ?? 0), 0);
    console.log("Matrix Gate 2: " + passed + " of " + scope + " matched (" + pct(passed, scope) + ")");
  }
}
