// Coverage report and method map for the Rust port (plan phase 1, step 2).
//
//   node tools/kernel-parity/coverage-report.mjs <shadow results directory> [--out <directory>]
//
// Reads a shadow-harness run made with method footprints (the default) and writes
// rust-port-coverage.md and rust-port-coverage.json into --out (default docs/generated):
//   - commands by outcome per flow, per effect op and per fixture file;
//   - fixture tests in which every command matched;
//   - a translation order that unlocks the most gameplay commands per unit of source;
//   - the engine methods no fixture executes.
// Method sizes come from parsing packages/engine-kernel/src/engine.ts. Module-level helper
// functions in that file are not methods and are not attributed to any command.
import ts from "typescript";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const run = args[0];
const outIndex = args.indexOf("--out");
const outDir = resolve(outIndex >= 0 ? args[outIndex + 1] : join(root, "docs/generated"));
if (!run || (outIndex >= 0 && !args[outIndex + 1])) {
  console.error("Usage: coverage-report.mjs <shadow results directory> [--out <directory>]");
  process.exit(2);
}

// ---- Load the run ----------------------------------------------------------------------------

const files = [];
const commands = [];
const called = new Set();
const footprintByFile = new Map(); // file -> Map(id -> signature)
for (const name of readdirSync(join(run, "commands")).filter(entry => entry.endsWith(".jsonl")).sort()) {
  for (const line of readFileSync(join(run, "commands", name), "utf8").split("\n")) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.type === "file") files.push(row);
    else if (row.type === "command") commands.push(row);
    else if (row.type === "footprint") {
      if (!footprintByFile.has(row.file)) footprintByFile.set(row.file, new Map());
      footprintByFile.get(row.file).set(row.id, row.methods.join(","));
    } else if (row.type === "called") for (const index of row.methods) called.add(index);
  }
}
const distinct = key => [...new Set(files.map(file => file[key]))];
const methodKeys = distinct("methods");
if (methodKeys.length !== 1 || methodKeys[0] === null) {
  console.error(`The run must have method footprints from one engine build; found method lists ${JSON.stringify(methodKeys)}.`);
  process.exit(1);
}
const methodNames = JSON.parse(readFileSync(join(run, `methods-${methodKeys[0]}.json`), "utf8"));
const missingFootprints = commands.filter(row => row.footprint === undefined).length;
const signatureOf = row => footprintByFile.get(row.file)?.get(row.footprint);

// ---- Method sizes from the engine source ------------------------------------------------------

const enginePath = join(root, "packages/engine-kernel/src/engine.ts");
const engineText = readFileSync(enginePath, "utf8");
const engineSha256 = createHash("sha256").update(engineText).digest("hex");
const sourceFile = ts.createSourceFile(enginePath, engineText, ts.ScriptTarget.Latest, false);
const size = new Map();
const position = new Map();
for (const statement of sourceFile.statements) {
  if (!ts.isClassDeclaration(statement) || statement.name?.text !== "Engine") continue;
  for (const member of statement.members) {
    if (!member.name || !(ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name))) continue;
    if (!ts.isMethodDeclaration(member)) continue;
    const name = member.name.text;
    size.set(name, (size.get(name) ?? 0) + member.getEnd() - member.getStart(sourceFile));
    if (!position.has(name)) position.set(name, member.getStart(sourceFile));
  }
}
const sizeOf = name => size.get(name) ?? 0;
const unsized = methodNames.filter(name => !size.has(name));
const methodSource = methodNames.reduce((sum, name) => sum + sizeOf(name), 0);

// ---- Outcomes -----------------------------------------------------------------------------------

const verdicts = ["match", "needs-gameplay", "diverged", "rust-error", "rust-panic", "ts-stubbed"];
const categories = ["setup", "start", "gameplay"];
const tally = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    for (const value of [key(row)].flat()) {
      if (!groups.has(value)) groups.set(value, Object.fromEntries(verdicts.map(verdict => [verdict, 0])));
      groups.get(value)[row.verdict] += 1;
    }
  }
  return [...groups].map(([group, totals]) => ({ group, ...totals, total: verdicts.reduce((sum, verdict) => sum + totals[verdict], 0) }))
    .sort((a, b) => b.total - a.total || String(a.group).localeCompare(String(b.group)));
};
const gameplay = commands.filter(row => row.category === "gameplay");
const reference = gameplay.filter(row => row.verdict !== "ts-stubbed");
const setupKey = row => `${row.category}: ${row.status} ${row.kind}${row.flow ? ` (${row.flow})` : ""}`;
const byCategory = tally(commands, row => row.category).sort((a, b) => categories.indexOf(a.group) - categories.indexOf(b.group));
const bySetup = tally(commands.filter(row => row.category !== "gameplay"), setupKey);
const byFlow = tally(gameplay, row => row.flow ?? `(${row.status}:${row.kind})`);
const byOp = tally(gameplay, row => row.ops?.length ? row.ops : "(no effect op)");

const tests = new Map();
for (const row of commands) {
  const key = `${row.file} :: ${row.test}`;
  const entry = tests.get(key) ?? { file: row.file, test: row.test, matched: true };
  entry.matched &&= row.verdict === "match";
  tests.set(key, entry);
}
const matchedTests = [...tests.values()].filter(entry => entry.matched);
const perFile = new Map();
const fileEntry = file => {
  if (!perFile.has(file)) perFile.set(file, { gameplay: 0, gameplayMatch: 0, tests: 0, testsMatched: 0 });
  return perFile.get(file);
};
for (const row of reference) {
  const entry = fileEntry(row.file);
  entry.gameplay += 1;
  if (row.verdict === "match") entry.gameplayMatch += 1;
}
for (const test of tests.values()) {
  const entry = fileEntry(test.file);
  entry.tests += 1;
  if (test.matched) entry.testsMatched += 1;
}
const byFile = tally(commands, row => row.file).map(entry => ({ ...entry, ...fileEntry(entry.group) }))
  .sort((a, b) => a.group.localeCompare(b.group));

// ---- Method map ---------------------------------------------------------------------------------

const perMethod = methodNames.map(() => ({ commands: 0, setup: 0, gameplay: 0, flows: new Set() }));
const signatureCounts = { setup: new Map(), gameplay: new Map() };
for (const row of commands) {
  if (row.verdict === "ts-stubbed") continue;
  const signature = signatureOf(row);
  if (signature === undefined) continue;
  const methods = signature ? signature.split(",").map(Number) : [];
  const flow = row.flow ?? `(${row.status}:${row.kind})`;
  for (const index of methods) {
    const entry = perMethod[index];
    entry.commands += 1;
    if (row.category === "gameplay") entry.gameplay += 1; else entry.setup += 1;
    entry.flows.add(flow);
  }
  // The pilot covers setup commands; the command that starts the match belongs to the gameplay spine.
  const counts = row.category === "setup" ? signatureCounts.setup : signatureCounts.gameplay;
  counts.set(signature, (counts.get(signature) ?? 0) + 1);
}
const groupsOf = counts => [...counts].map(([signature, count]) => ({ methods: signature ? signature.split(",").map(Number) : [], count }));
const setupGroups = groupsOf(signatureCounts.setup);
const gameplayGroups = groupsOf(signatureCounts.gameplay);
const gameplayTotal = gameplayGroups.reduce((sum, group) => sum + group.count, 0);
const pilot = new Set(setupGroups.flatMap(group => group.methods));
const pilotSource = [...pilot].reduce((sum, index) => sum + sizeOf(methodNames[index]), 0);
const executed = new Set(perMethod.flatMap((entry, index) => (entry.commands ? [index] : [])));

// ---- Translation order --------------------------------------------------------------------------

// Greedy, seeded with the pilot's methods: repeatedly finish the gameplay footprint with the most
// commands per untranslated character. A max-heap holds one entry per group and score change;
// scores only rise as methods are translated, so stale entries are recognized by their cost.
class Heap {
  items = [];
  push(item) {
    const items = this.items;
    items.push(item);
    for (let at = items.length - 1; at > 0;) {
      const parent = (at - 1) >> 1;
      if (items[parent].score >= items[at].score) break;
      [items[parent], items[at]] = [items[at], items[parent]];
      at = parent;
    }
  }
  pop() {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      for (let at = 0; ;) {
        const left = 2 * at + 1, right = left + 1;
        let best = at;
        if (left < items.length && items[left].score > items[best].score) best = left;
        if (right < items.length && items[right].score > items[best].score) best = right;
        if (best === at) break;
        [items[best], items[at]] = [items[at], items[best]];
        at = best;
      }
    }
    return top;
  }
  get size() { return this.items.length; }
}

const cost = index => Math.max(1, sizeOf(methodNames[index]));
const translate = (groups, seed, choose) => {
  const done = new Set(seed);
  const missing = groups.map(group => new Set(group.methods.filter(index => !done.has(index))));
  const missingCost = missing.map(set => [...set].reduce((sum, index) => sum + cost(index), 0));
  const members = new Map();
  groups.forEach((group, at) => {
    for (const index of missing[at]) {
      if (!members.has(index)) members.set(index, []);
      members.get(index).push(at);
    }
  });
  let unlocked = groups.reduce((sum, group, at) => sum + (missing[at].size ? 0 : group.count), 0);
  let translated = [...done].reduce((sum, index) => sum + sizeOf(methodNames[index]), 0);
  const steps = [];
  const finish = index => {
    if (done.has(index)) return;
    done.add(index);
    translated += sizeOf(methodNames[index]);
    for (const at of members.get(index) ?? []) {
      missing[at].delete(index);
      missingCost[at] -= cost(index);
      if (!missing[at].size) unlocked += groups[at].count;
      else choose.update?.(at, missingCost[at]);
    }
    steps.push({ index, translated, unlocked });
  };
  const start = { translated, unlocked };
  choose.run({ groups, missing, missingCost, finish, done });
  return { start, steps };
};

const greedyChooser = () => {
  const heap = new Heap();
  let state;
  return {
    update(at, groupCost) { heap.push({ at, cost: groupCost, score: state.groups[at].count / groupCost }); },
    run(context) {
      state = context;
      context.groups.forEach((group, at) => {
        if (context.missing[at].size) heap.push({ at, cost: context.missingCost[at], score: group.count / context.missingCost[at] });
      });
      while (heap.size) {
        const { at, cost: groupCost } = heap.pop();
        if (!context.missing[at].size || groupCost !== context.missingCost[at]) continue;
        // Translate the cheapest missing methods first so the curve rises within a group too.
        for (const index of [...context.missing[at]].sort((a, b) => cost(a) - cost(b))) context.finish(index);
      }
    },
  };
};
const sourceOrderChooser = order => ({ run(context) { for (const index of order) context.finish(index); } });

const greedy = translate(gameplayGroups, pilot, greedyChooser());
const used = new Set(gameplayGroups.flatMap(group => group.methods));
const sourceOrder = [...used].sort((a, b) => (position.get(methodNames[a]) ?? 0) - (position.get(methodNames[b]) ?? 0));
const bySource = translate(gameplayGroups, pilot, sourceOrderChooser(sourceOrder));

const curve = (result, marks) => marks.map(share => {
  const limit = share * methodSource;
  let point = result.start.translated <= limit ? result.start : undefined;
  for (const step of result.steps) if (step.translated <= limit) point = step;
  return point ? point.unlocked : null;
});
const marks = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1];

// ---- Provenance ---------------------------------------------------------------------------------

const git = (...gitArgs) => {
  try { return execFileSync("git", gitArgs, { cwd: root, encoding: "utf8" }).trim(); } catch { return null; }
};
const provenance = {
  run: relative(root, resolve(run)).replace(/\\/g, "/"),
  files: files.length,
  addonSha256: distinct("addonSha256"),
  engineSha256: distinct("engineSha256"),
  engineSha256AtReport: engineSha256,
  methodList: methodKeys[0],
  commit: git("rev-parse", "HEAD"),
  dirtyEngine: git("status", "--porcelain", "--", "packages/engine-kernel/src") !== "",
  injecting: distinct("injecting"),
  cap: distinct("cap"),
};
const engineMatches = provenance.engineSha256.length === 1 && provenance.engineSha256[0] === engineSha256;

// ---- Write --------------------------------------------------------------------------------------

const percent = (part, whole) => (whole ? `${(100 * part / whole).toFixed(1)}%` : "n/a");
const kb = chars => `${(chars / 1000).toFixed(0)}k`;
const table = (header, rows) => [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(row => `| ${row.join(" | ")} |`)].join("\n");
const verdictTable = (label, rows, limit = rows.length) => table([label, ...verdicts, "Total"],
  rows.slice(0, limit).map(entry => [`\`${entry.group}\``, ...verdicts.map(verdict => String(entry[verdict])), String(entry.total)]));
const details = (summary, body) => [`<details><summary>${summary}</summary>`, "", body, "", "</details>"].join("\n");

const neverExecuted = methodNames.map((name, index) => ({ name, index, size: sizeOf(name) }))
  .filter(entry => !called.has(entry.index) && !executed.has(entry.index))
  .sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
const outsideCommands = methodNames.map((name, index) => ({ name, index, size: sizeOf(name) }))
  .filter(entry => called.has(entry.index) && !executed.has(entry.index))
  .sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
const neverSource = neverExecuted.reduce((sum, entry) => sum + entry.size, 0);
const outsideSource = outsideCommands.reduce((sum, entry) => sum + entry.size, 0);
const referenceMatched = reference.filter(row => row.verdict === "match").length;
const ORDER_ROWS = 150;

const markdown = [
  "# Rust port coverage report",
  "",
  "Generated by `node tools/kernel-parity/coverage-report.mjs` from a shadow-harness run ([`docs/kernel-shadow-harness.md`](../kernel-shadow-harness.md)). Phase 1 step 2 of [`RUST_PORT_COMPLETION_PLAN.md`](../../RUST_PORT_COMPLETION_PLAN.md). Do not edit by hand.",
  "",
  `- Run: \`${provenance.run}\`, ${files.length} test files, ${commands.length} shadowed commands.`,
  `- Commit at report time: \`${provenance.commit}\`${provenance.dirtyEngine ? " (engine sources modified)" : ""}. engine.ts SHA-256 \`${engineSha256.slice(0, 16)}\`${engineMatches ? ", the same as during the run" : `; **the run used ${provenance.engineSha256.map(hash => `\`${String(hash).slice(0, 16)}\``).join(", ")}**`}.`,
  `- Addon SHA-256 during the run: ${provenance.addonSha256.map(hash => `\`${String(hash).slice(0, 16)}\``).join(", ")}.`,
  `- Engine methods: ${methodNames.length}, ${kb(methodSource)} characters of method source.${unsized.length ? ` ${unsized.length} prototype methods were not found in engine.ts and count as size 0.` : ""}`,
  ...(missingFootprints ? [`- **${missingFootprints} commands have no footprint.**`] : []),
  "",
  "## Headline",
  "",
  `- Gameplay commands with exact parity: **${referenceMatched} / ${reference.length} (${percent(referenceMatched, reference.length)})**. ${gameplay.length - reference.length} gameplay commands ran with a test-replaced engine method (\`ts-stubbed\`) and are excluded.`,
  `- Fixture tests in which every command matched: **${matchedTests.length} / ${tests.size}**.`,
  `- Methods executed by at least one shadowed command: ${executed.size} (${kb([...executed].reduce((sum, index) => sum + sizeOf(methodNames[index]), 0))} characters). Executed only outside commands: ${outsideCommands.length} (${kb(outsideSource)}). Never executed: ${neverExecuted.length} (${kb(neverSource)}).`,
  `- Setup commands before the match starts (the pilot) execute ${pilot.size} methods, ${kb(pilotSource)} characters (${percent(pilotSource, methodSource)} of method source).`,
  "",
  "## Commands by category",
  "",
  verdictTable("Category", byCategory),
  "",
  "## Setup and opening commands",
  "",
  verdictTable("Category: status kind (flow)", bySetup),
  "",
  "## Gameplay commands by flow",
  "",
  verdictTable("Flow", byFlow),
  "",
  "## Gameplay commands by effect op",
  "",
  "A command counts once under each effect op it applied, so the rows overlap.",
  "",
  verdictTable("Effect op", byOp),
  "",
  "## Pilot",
  "",
  `The ${pilot.size} methods setup commands execute before the match starts, ${kb(pilotSource)} characters. The largest:`,
  "",
  table(["Method", "Characters", "Setup commands", "All commands"], [...pilot].sort((x, y) => sizeOf(methodNames[y]) - sizeOf(methodNames[x])).slice(0, 15)
    .map(index => [`\`${methodNames[index]}\``, String(sizeOf(methodNames[index])), String(perMethod[index].setup), String(perMethod[index].commands)])),
  "",
  "## Translation order",
  "",
  `Gameplay commands, including the command that starts the match, unlocked (every method in the command's footprint translated) against the share of method source translated, starting from the pilot's ${pilot.size} methods (${percent(pilotSource, methodSource)}). The greedy order repeatedly finishes the footprint with the most commands per untranslated character; the source order translates the same methods in engine.ts order. ${gameplayGroups.length} distinct footprints, ${used.size} methods. A method counts as executed when it was entered, even if it returned at its first guard, so footprints overstate the logic a command needs.`,
  "",
  table(["Method source translated", "Greedy order", "Source order"], marks.map((share, at) => {
    const g = curve(greedy, marks)[at], s = curve(bySource, marks)[at];
    return [`${Math.round(share * 100)}%`, g === null ? "(pilot exceeds)" : percent(g, gameplayTotal), s === null ? "(pilot exceeds)" : percent(s, gameplayTotal)];
  })),
  "",
  `First ${ORDER_ROWS} methods of the greedy order after the pilot (the full order is in \`rust-port-coverage.json\`):`,
  "",
  details(`Greedy order, first ${ORDER_ROWS}`, table(["#", "Method", "Characters", "Source translated", "Gameplay unlocked"],
    greedy.steps.slice(0, ORDER_ROWS).map((step, at) => [String(at + 1), `\`${methodNames[step.index]}\``, String(sizeOf(methodNames[step.index])), percent(step.translated, methodSource), percent(step.unlocked, gameplayTotal)]))),
  "",
  "## Fixture files",
  "",
  details(`${byFile.length} files`, table(["File", "Commands", "Gameplay matched", "needs-gameplay", "Other non-match", "ts-stubbed", "Tests fully matched"],
    byFile.map(entry => [`\`${entry.group}\``, String(entry.total), `${entry.gameplayMatch} / ${entry.gameplay}`, String(entry["needs-gameplay"]),
      String(entry.diverged + entry["rust-error"] + entry["rust-panic"]), String(entry["ts-stubbed"]), `${entry.testsMatched} / ${entry.tests}`]))),
  "",
  "The fully matched tests are listed by file in `rust-port-coverage.json` (`matchedTests`). Its `methods` entries give each method's size, command counts and flows (indices into `flows`).",
  "",
  "## Methods no fixture executes",
  "",
  `${neverExecuted.length} methods (${kb(neverSource)} characters) never ran during the fixture suite, inside or outside a command. They have no differential oracle yet. A further ${outsideCommands.length} (${kb(outsideSource)}) ran only outside \`apply\`, for example in projections or queries a test called directly.`,
  "",
  details(`Never executed (${neverExecuted.length})`, table(["Method", "Characters"], neverExecuted.map(entry => [`\`${entry.name}\``, String(entry.size)]))),
  "",
  details(`Executed only outside commands (${outsideCommands.length})`, table(["Method", "Characters"], outsideCommands.map(entry => [`\`${entry.name}\``, String(entry.size)]))),
  "",
].join("\n");

// Compact forms keep the committed JSON small: flows are indices into `flows`, tests are grouped by file.
const flowNames = [...new Set(perMethod.flatMap(entry => [...entry.flows]))].sort();
const flowIndex = new Map(flowNames.map((flow, index) => [flow, index]));
const matchedByFile = {};
for (const entry of matchedTests) (matchedByFile[entry.file] ??= []).push(entry.test);
for (const list of Object.values(matchedByFile)) list.sort();
const json = {
  provenance,
  headline: { gameplayMatched: referenceMatched, gameplayTotal: reference.length, stubbedGameplay: gameplay.length - reference.length, testsMatched: matchedTests.length, tests: tests.size },
  byCategory, bySetup, byFlow, byOp, byFile,
  matchedTests: Object.fromEntries(Object.entries(matchedByFile).sort(([a], [b]) => a.localeCompare(b))),
  flows: flowNames,
  pilot: { methods: [...pilot].map(index => methodNames[index]).sort(), characters: pilotSource },
  translationOrder: greedy.steps.map(step => ({ method: methodNames[step.index], characters: sizeOf(methodNames[step.index]), translated: step.translated, unlocked: step.unlocked })),
  translationTargets: gameplayTotal,
  methods: methodNames.map((name, index) => ({
    name, characters: sizeOf(name), commands: perMethod[index].commands, setup: perMethod[index].setup, gameplay: perMethod[index].gameplay,
    calledOutsideCommands: called.has(index) && !executed.has(index), flows: [...perMethod[index].flows].map(flow => flowIndex.get(flow)).sort((a, b) => a - b),
  })),
  methodSource,
};

if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "rust-port-coverage.md"), markdown);
writeFileSync(join(outDir, "rust-port-coverage.json"), `${JSON.stringify(json)}\n`);
console.log(`Wrote ${relative(root, join(outDir, "rust-port-coverage.md"))} and rust-port-coverage.json.`);
console.log(`Gameplay parity ${referenceMatched} / ${reference.length}; ${matchedTests.length} / ${tests.size} tests fully matched; ${neverExecuted.length} methods never executed.`);
if (!engineMatches) console.warn("Warning: engine.ts changed since the run; method sizes may not match the footprints.");
