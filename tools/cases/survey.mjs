// `node tools/cases/survey.mjs`: what the engine test files use, for choosing vocabulary ops and
// base builders. Text patterns only (no type information), so counts are approximate.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const dirs = ["packages/rules-fixtures/src", "packages/engine-kernel/src"];
const files = dirs.flatMap(dir => readdirSync(join(root, dir), { recursive: true })
  .filter(name => String(name).endsWith(".test.ts")).map(name => join(dir, String(name)).replaceAll("\\", "/")));

const count = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const imports = new Map(), importFiles = new Map(), privates = new Map(), patterns = new Map(), setups = new Map();
const outOfScopeHints = [];
// Functions that build or return an engine / a setup bag, by naming convention.
const SETUP = /\b((?:new|start)[A-Z]\w*|\w+(?:Setup|Table|Board|Match|Engine)|startAction|setup)\(/g;
const PATTERNS = {
  "engine[\"private\"]( call": /\b\w+\["[a-z]\w*"\]\(/g,
  "engine.state.x = (direct write)": /\.state(?:\.[\w$]+|\[[^\]]+\])+\s*=[^=]/g,
  "catalog.set": /catalog\.set\(/g,
  "injectCard / put": /\b(?:injectCard|put)\(/g,
  "chooseAction": /\bchooseAction\(/g,
  "starterDeck": /\bstarterDeck\(/g,
  "currentAbility": /\bcurrentAbility\(/g,
  "restart / serviceRestart": /\b(?:restart|serviceRestart)\(/g,
  "snapshot/restore": /\.(?:snapshot|restore)\(/g,
  "project(": /\.project\(/g,
  "vi.spyOn / vi.fn": /\bvi\.(?:spyOn|fn|mock)\(/g,
  "toThrow": /\.toThrow\(/g,
  "getBehavior edit": /getBehavior\([^)]*\)\.[\w.]+\s*=/g,
  "for (... of ...) it(": /for\s*\([^)]*\)\s*it\(/g,
  "Agent / planner": /\b(?:HeuristicAgent|TurnPlanningAgent|NativePlanningAgent|LearnedActionAgent|createComputerPlayer|runSeatAgents)\b/g,
};
for (const file of files) {
  const text = readFileSync(join(root, file), "utf8");
  for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\.[^"]+)"/g)) {
    const module = match[2].replace(/^\.\//, "");
    for (const name of match[1].split(",").map(part => part.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      if (name.startsWith("type ")) continue;
      count(imports, `${module}::${name}`);
    }
    count(importFiles, module);
  }
  for (const match of text.matchAll(/\b\w+\["([a-z]\w*)"\]\(/g)) count(privates, match[1]);
  for (const [name, pattern] of Object.entries(PATTERNS)) {
    const found = text.match(pattern)?.length ?? 0;
    if (found) { count(patterns, name, found); count(patterns, `${name} (files)`); }
  }
  for (const match of text.matchAll(SETUP)) count(setups, match[1]);
  if (PATTERNS["vi.spyOn / vi.fn"].test(text) || PATTERNS["Agent / planner"].test(text)) outOfScopeHints.push(file);
}
const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
const report = {
  files: files.length,
  patterns: Object.fromEntries(top(patterns, 100)),
  setupCalls: top(setups, 60),
  fixtureModules: top(importFiles, 60),
  helpers: top(imports, 120),
  privateMethods: top(privates, 80),
  privateMethodCount: privates.size,
  likelyOutOfScope: outOfScopeHints.length,
};
writeFileSync(join(root, ".b5-cases-verify/survey.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ files: report.files, patterns: report.patterns, privateMethodCount: report.privateMethodCount, likelyOutOfScope: report.likelyOutOfScope }, null, 1));
