// Summarize a shadow-harness run.
//
//   node tools/kernel-parity/shadow-summary.mjs <B5_KERNEL_SHADOW_OUT directory>
//
// Writes summary.json and summary.md into the directory and prints the markdown. Exits non-zero
// when an injected mismatch went undetected (or a struct-order control was flagged), because the
// run's numbers cannot be trusted then; when a loaded state failed the typed-model round trip; or
// when a state held an object key JavaScript enumerates out of insertion order.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2];
if (!out) {
  console.error("Usage: shadow-summary.mjs <results directory>");
  process.exit(2);
}

const files = [];
const commands = [];
const injections = [];
const arrayIndexKeys = new Map();
const probes = new Map();
for (const name of readdirSync(join(out, "commands")).filter(entry => entry.endsWith(".jsonl")).sort()) {
  for (const line of readFileSync(join(out, "commands", name), "utf8").split("\n")) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.type === "file") files.push(row);
    else if (row.type === "command") commands.push(row);
    else if (row.type === "injection") injections.push(row);
    else if (row.type === "probe") {
      const entry = probes.get(row.method) ?? { calls: 0, match: 0, diverged: 0, unsupported: 0, rustError: 0, tsError: 0, nonTrivial: 0, examples: [] };
      for (const key of ["calls", "nonTrivial", "match", "diverged", "unsupported", "rustError", "tsError"]) entry[key] += row[key] ?? 0;
      if (row.example && entry.examples.length < 3) entry.examples.push(`${row.file}: ${row.example}`);
      for (const [path, count] of Object.entries(row.unsupportedPaths ?? {})) (entry.unsupportedPaths ??= {})[path] = (entry.unsupportedPaths[path] ?? 0) + count;
      probes.set(row.method, entry);
    }
    else if (row.type === "census") {
      // One entry per object position: the resolved pattern and the key the object sits under.
      for (const [pattern, field, key, occurrences, allowed] of row.arrayIndexKeys) {
        const found = `${pattern} (${field || "root"})`;
        const entry = arrayIndexKeys.get(found) ?? { occurrences: 0, keys: new Set(), files: new Set(), allowed };
        entry.occurrences += occurrences;
        entry.keys.add(key);
        entry.files.add(row.file);
        arrayIndexKeys.set(found, entry);
      }
    }
  }
}

const count = (rows, key) => {
  const totals = {};
  for (const row of rows) {
    const value = typeof key === "function" ? key(row) : row[key];
    totals[value] = (totals[value] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(totals).sort(([, a], [, b]) => b - a));
};
const top = (rows, key, limit = 25) => Object.entries(count(rows, key)).slice(0, limit);
const percent = (part, whole) => (whole ? `${(100 * part / whole).toFixed(1)}%` : "n/a");

const categories = ["setup", "start", "gameplay"];
const verdicts = ["match", "needs-gameplay", "diverged", "rust-error", "rust-panic", "ts-stubbed"];
const byCategory = Object.fromEntries(categories.map(category => [category, count(commands.filter(row => row.category === category), "verdict")]));
// Commands a test applied with a replaced engine method have no reference outcome to match.
const gameplay = commands.filter(row => row.category === "gameplay" && row.verdict !== "ts-stubbed");
const stubbedCommands = commands.filter(row => row.verdict === "ts-stubbed");
const rulePackEdited = commands.filter(row => row.rulePackEdited);
const matchedGameplay = gameplay.filter(row => row.verdict === "match").length;

// A fixture test matches fully when every shadowed command in it matched.
const tests = new Map();
for (const row of commands) {
  const key = `${row.file} :: ${row.test}`;
  tests.set(key, (tests.get(key) ?? true) && row.verdict === "match");
}
const fullyMatchedTests = [...tests.values()].filter(Boolean).length;

const injectionTotals = {};
for (const entry of injections) {
  const totals = (injectionTotals[entry.kind] ??= { expected: entry.expected, trials: 0, ok: 0, misses: [] });
  totals.trials += 1;
  if (entry.ok) totals.ok += 1;
  else if (totals.misses.length < 5) totals.misses.push({ file: entry.file, detected: entry.detected, path: entry.path });
}
const injectionFailures = Object.values(injectionTotals).some(totals => totals.ok !== totals.trials);
const modelled = commands.filter(row => row.model);
const modelFailures = modelled.filter(row => row.model !== "match");
// States from engines a test edited (or stubbed) may hold test-built data; they are reported, but
// only failures in engine lineage fail the gate.
const engineModelFailures = modelFailures.filter(row => row.lineage !== "test-edited");
const disallowedKeys = [...arrayIndexKeys].filter(([, entry]) => !entry.allowed);
const failingProbes = [...probes].filter(([, entry]) => entry.diverged || entry.rustError);
// The structural engine runs every command that starts in setup. The pilot gate is the setup
// category (the opening selection that starts the match belongs to the gameplay spine). Gameplay
// commands it also runs (B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY) are counted apart.
const allStructuralRows = commands.filter(row => row.structural);
const structuralRows = allStructuralRows.filter(row => row.category !== "gameplay");
const gameplayStructural = allStructuralRows.filter(row => row.category === "gameplay");
// As in the model gate, a test-edited state Rust cannot load (a test-built object the types reject)
// is listed but does not fail the gate.
const testBuiltLoad = row => row.structural === "rust-error" && row.lineage === "test-edited" && row.model === "load-error";
const gameplayFailed = gameplayStructural.filter(row => (row.structural === "diverged" || row.structural === "rust-error") && !testBuiltLoad(row)
  || row.structural === "match" && row.structuralProjection && row.structuralProjection !== "match");
const structuralGate = structuralRows.filter(row => row.category === "setup" && ["acknowledge", "submitDeck", "selectOpening"].includes(row.kind));
const structuralFailures = structuralRows.filter(row => row.structural === "diverged" || row.structural === "rust-error");
const structuralMatched = structuralRows.filter(row => row.structural === "match");
const structuralProjected = structuralRows.filter(row => row.structuralProjection);
const structuralProjectionFailures = structuralProjected.filter(row => row.structuralProjection !== "match");
const pairedTs = structuralMatched.reduce((sum, row) => sum + row.tsMs, 0);
const pairedRust = structuralMatched.reduce((sum, row) => sum + (row.structuralMs ?? 0), 0);
const failures = [
  ...(injectionFailures ? ["an injected mismatch went undetected"] : []),
  ...(engineModelFailures.length ? [`${engineModelFailures.length} engine-produced states failed the typed-model round trip`] : []),
  ...(disallowedKeys.length ? [`${disallowedKeys.length} object positions held array-index keys outside the allowlist`] : []),
  ...(failingProbes.length ? [`query probes diverged or failed in Rust for ${failingProbes.map(([method]) => method).join(", ")}`] : []),
  ...(structuralFailures.length ? [`${structuralFailures.length} setup commands diverged or failed on the structural engine`] : []),
  ...(structuralProjectionFailures.length ? [`${structuralProjectionFailures.length} structural setup states project differently from TypeScript`] : []),
  ...(gameplayFailed.length ? [`${gameplayFailed.length} gameplay commands diverged, failed or projected differently on the structural engine`] : []),
];

// The sampling settings each file ran with. Files from before these settings were recorded ran
// everything (the full-run defaults).
const settingsOf = file => JSON.stringify({
  quick: file.quick ?? false, structuralEvery: file.structuralEvery ?? 1, injectEvery: file.injectEvery ?? 1,
  probeEvery: file.probeEvery ?? null, footprinting: file.footprinting ?? null, modelling: file.modelling ?? null,
});
const modes = [...new Set(files.map(settingsOf))].map(text => JSON.parse(text));
const quickRun = modes.some(mode => mode.quick || mode.structuralEvery !== 1 || mode.injectEvery !== 1);

const summary = {
  mode: quickRun ? "quick" : "full",
  settings: modes,
  files: files.length,
  commands: commands.length,
  skipped: files.reduce((sum, file) => sum + file.skipped, 0),
  headline: { gameplayMatched: matchedGameplay, gameplayTotal: gameplay.length },
  stubbed: { commands: stubbedCommands.length, methods: count(stubbedCommands, "detail") },
  byCategory,
  reload: count(commands, row => row.reload ?? "none"),
  projection: count(commands.filter(row => row.verdict === "match"), row => row.projection ?? "none"),
  tests: { total: tests.size, fullyMatched: fullyMatchedTests },
  topNeedsGameplay: top(commands.filter(row => row.verdict === "needs-gameplay"), row => `${row.category} ${row.flow ?? `(${row.status}:${row.kind})`}`),
  topDiverged: top(commands.filter(row => row.verdict === "diverged"), row => `${row.at} ${row.pattern}`),
  topRustErrors: top(commands.filter(row => row.verdict === "rust-error" || row.verdict === "rust-panic"), row => `${row.verdict} ${row.at ?? ""} ${String(row.detail).slice(0, 120)}`),
  topProjectionDivergences: top(commands.filter(row => row.projection === "diverged" || row.projection === "rust-error"), row => `${row.projection} ${row.projectionPath ?? String(row.projectionDetail).slice(0, 120)}`),
  injections: injectionTotals,
  injectionFailures,
  model: {
    checked: modelled.length,
    outcomes: count(modelled, row => `${row.model} (${row.lineage ?? "engine"})`),
    top: top(modelFailures, row => `${row.lineage ?? "engine"}: ${row.model} ${row.modelPattern ?? String(row.modelDetail).slice(0, 160)}`),
  },
  arrayIndexKeys: [...arrayIndexKeys].map(([found, entry]) => ({
    found, occurrences: entry.occurrences, keys: entry.keys.size, files: [...entry.files].sort(), allowed: entry.allowed,
  })),
  probes: Object.fromEntries([...probes].sort(([a], [b]) => a.localeCompare(b))),
  structural: {
    commands: structuralRows.length,
    rulePackEdited: rulePackEdited.filter(row => row.status === "setup").length,
    byCategory: Object.fromEntries(["setup", "start"].map(category => [category, count(structuralRows.filter(row => row.category === category), "structural")])),
    byKind: Object.fromEntries([...new Set(structuralRows.map(row => row.kind))].sort().map(kind => [kind, count(structuralRows.filter(row => row.kind === kind), "structural")])),
    gate: { matched: structuralGate.filter(row => row.structural === "match").length, total: structuralGate.length },
    projections: { ...count(structuralProjected, "structuralProjection"), total: structuralProjected.length },
    topProjectionFailures: top(structuralProjectionFailures, row => `${row.structuralProjection} ${String(row.structuralProjectionDetail).slice(0, 160)}`),
    topUnsupported: top(structuralRows.filter(row => row.structural === "unsupported"), row => `${row.category} ${row.kind}: ${row.structuralDetail}`),
    topFailures: top(structuralFailures, row => `${row.structural} ${row.structuralAt ?? ""} ${row.structuralPath ?? String(row.structuralDetail).slice(0, 160)}`),
    pairedTiming: { commands: structuralMatched.length, typescriptMs: pairedTs, rustMs: pairedRust },
  },
  structuralGameplay: {
    commands: gameplayStructural.length,
    plannerSandboxSkipped: commands.filter(row => row.plannerSandbox).length,
    outcomes: count(gameplayStructural, "structural"),
    byGroup: Object.fromEntries([...new Set(gameplayStructural.map(row => `${row.flow ?? "-"} ${row.kind} ${row.option ?? "-"}`))].sort()
      .map(group => [group, count(gameplayStructural.filter(row => `${row.flow ?? "-"} ${row.kind} ${row.option ?? "-"}` === group), "structural")])),
    projections: count(gameplayStructural.filter(row => row.structuralProjection), "structuralProjection"),
    topUnsupported: top(gameplayStructural.filter(row => row.structural === "unsupported"), row => `${row.flow ?? "-"} ${row.option ?? row.kind}: ${row.structuralDetail}`),
    topFailures: top(gameplayFailed, row => `${row.flow ?? "-"} ${row.option ?? row.kind}: ${row.structural} ${row.structuralAt ?? ""} ${row.structuralPath ?? String(row.structuralDetail ?? row.structuralProjectionDetail).slice(0, 160)}`),
  },
  failures,
};

const table = (header, rows) => [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(row => `| ${row.join(" | ")} |`)].join("\n");
const markdown = [
  "# Shadow harness run",
  "",
  ...(quickRun ? [
    `**Quick run (sampled): not gate evidence.** Settings: ${modes.map(mode => `\`${JSON.stringify(mode)}\``).join(", ")}. Structural and injection counts below cover the sampled commands only.`,
    "",
  ] : []),
  `**Gameplay commands with exact parity: ${matchedGameplay} / ${gameplay.length} (${percent(matchedGameplay, gameplay.length)}).**`,
  "",
  `${summary.files} test files, ${summary.commands} shadowed commands, ${summary.skipped} skipped over the per-test cap or without a catalog. ${fullyMatchedTests} of ${tests.size} tests matched on every command. ${stubbedCommands.length} commands ran with a test-replaced engine method (\`ts-stubbed\`) and are left out of the headline. ${rulePackEdited.length} commands ran after the test edited the shared rule pack in place; they skip probes and the structural engine.`,
  "",
  "## Commands by category and verdict",
  "",
  table(["Category", ...verdicts, "Total"], categories.map(category => {
    const totals = byCategory[category];
    const total = Object.values(totals).reduce((sum, value) => sum + value, 0);
    return [category, ...verdicts.map(verdict => String(totals[verdict] ?? 0)), String(total)];
  })),
  "",
  "## Rust reloads before a command",
  "",
  table(["Reason", "Commands", "Share"], Object.entries(summary.reload).map(([reason, value]) => [reason, String(value), percent(value, commands.length)])),
  "",
  "## Projection column (matched commands only)",
  "",
  table(["Outcome", "Commands"], Object.entries(summary.projection).map(([outcome, value]) => [outcome, String(value)])),
  "",
  "## Injected mismatches",
  "",
  injections.length
    ? table(["Kind", "Must be detected at", "Trials", "Correct"], Object.entries(injectionTotals).map(([kind, totals]) => [kind, totals.expected, String(totals.trials), String(totals.ok)]))
    : "Not run. Set B5_KERNEL_SHADOW_INJECT=1.",
  ...(injectionFailures ? ["", "**Injection check failed: the harness numbers in this run are not trustworthy.**"] : []),
  "",
  "## Typed-model round trip (states loaded into Rust)",
  "",
  modelled.length
    ? table(["Outcome (lineage)", "States"], Object.entries(summary.model.outcomes).map(([outcome, value]) => [outcome, String(value)]))
    : "Not run. The gate runs unless B5_KERNEL_SHADOW_MODEL=0.",
  ...(modelled.length ? ["", "`test-edited` states come from engines a test changed outside `apply` or ran with a replaced method; their failures are listed but do not fail the gate."] : []),
  ...(summary.model.top.length ? ["", table(["Failure", "States"], summary.model.top.map(([group, value]) => [`\`${group}\``, String(value)]))] : []),
  "",
  "## Query probes (translated read-only methods after matched commands)",
  "",
  probes.size
    ? table(["Method", "Calls", "Non-trivial", "Match", "Diverged", "Not translated yet", "Rust error", "TypeScript threw", "Example"], [...probes].sort(([a], [b]) => a.localeCompare(b)).map(([method, entry]) => [
      `\`${method}\``, String(entry.calls), String(entry.nonTrivial), String(entry.match), String(entry.diverged), String(entry.unsupported), String(entry.rustError), String(entry.tsError),
      entry.examples.length ? `\`${entry.examples[0].slice(0, 200).replace(/\|/g, "\\|")}\`` : "",
    ]))
    : "None. Probes run every B5_KERNEL_SHADOW_PROBE_EVERY-th command of an engine (default 10) once the addon has translated methods.",
  "",
  "## Structural engine (commands that start in setup)",
  "",
  structuralRows.length
    ? [
      `**Pilot gate: ${summary.structural.gate.matched} / ${summary.structural.gate.total} acknowledge, deck-submission and opening-selection commands that stay in setup match on the structural engine (${percent(summary.structural.gate.matched, summary.structural.gate.total)}).**`,
      "",
      table(["Kind", "Match", "Not translated yet", "Diverged", "Rust error"], Object.entries(summary.structural.byKind).map(([kind, outcomes]) => [
        `\`${kind}\``, String(outcomes.match ?? 0), String(outcomes.unsupported ?? 0), String(outcomes.diverged ?? 0), String(outcomes["rust-error"] ?? 0),
      ])),
      "",
      `Seat projections of the matched structural states (by the resident Rust projection code; the structural tree has no \`project\` yet): ${summary.structural.projections.match ?? 0} / ${summary.structural.projections.total} match TypeScript's.`,
      "",
      `By category: ${Object.entries(summary.structural.byCategory).map(([category, outcomes]) => `${category} ${JSON.stringify(outcomes)}`).join("; ")}.`,
      "",
      `Paired timing on the ${structuralMatched.length} matched commands: TypeScript ${pairedTs.toFixed(0)} ms, structural Rust ${pairedRust.toFixed(0)} ms through the addon (each Rust call also parses the before-state and serializes the after-state; the TypeScript time is the command alone). Indicative only.`,
      ...(summary.structural.topUnsupported.length ? ["", table(["Not translated yet (category kind: path)", "Commands"], summary.structural.topUnsupported.map(([group, value]) => [`\`${group.replace(/\|/g, "\\|")}\``, String(value)]))] : []),
      ...(summary.structural.topFailures.length ? ["", table(["Failure", "Commands"], summary.structural.topFailures.map(([group, value]) => [`\`${group.replace(/\|/g, "\\|")}\``, String(value)]))] : []),
      ...(summary.structural.topProjectionFailures.length ? ["", table(["Projection failure", "Commands"], summary.structural.topProjectionFailures.map(([group, value]) => [`\`${group.replace(/\|/g, "\\|")}\``, String(value)]))] : []),
    ].join("\n")
    : "Not run. Setup commands run on the structural engine unless B5_KERNEL_SHADOW_STRUCTURAL=0.",
  "",
  "## Structural engine (gameplay commands)",
  "",
  gameplayStructural.length
    ? [
      table(["Flow, kind, option", "Match", "Not translated yet", "Diverged", "Rust error"], Object.entries(summary.structuralGameplay.byGroup).map(([group, outcomes]) => [
        `\`${group}\``, String(outcomes.match ?? 0), String(outcomes.unsupported ?? 0), String(outcomes.diverged ?? 0), String(outcomes["rust-error"] ?? 0),
      ])),
      "",
      `${summary.structuralGameplay.plannerSandboxSkipped} selected commands from planner sandbox engines were not compared.`,
      "",
      `Outcomes: ${JSON.stringify(summary.structuralGameplay.outcomes)}. Seat projections of the matched states: ${JSON.stringify(summary.structuralGameplay.projections)}.`,
      ...(summary.structuralGameplay.topUnsupported.length ? ["", table(["Not translated yet (flow option: path)", "Commands"], summary.structuralGameplay.topUnsupported.map(([group, value]) => [`\`${group.replace(/\|/g, "\\|")}\``, String(value)]))] : []),
      ...(summary.structuralGameplay.topFailures.length ? ["", table(["Failure", "Commands"], summary.structuralGameplay.topFailures.map(([group, value]) => [`\`${group.replace(/\|/g, "\\|")}\``, String(value)]))] : []),
    ].join("\n")
    : "Not run. Action Round, aftermath and Draw Round answers run on the structural engine unless B5_KERNEL_SHADOW_STRUCTURAL_GAMEPLAY=0.",
  "",
  "## Array-index object keys",
  "",
  arrayIndexKeys.size
    ? table(["Position (field)", "Distinct keys", "Occurrences", "Files", "Allowed because"], summary.arrayIndexKeys.map(entry => [
      `\`${entry.found}\``, String(entry.keys), String(entry.occurrences), String(entry.files.length), entry.allowed ?? "**not allowed**",
    ]))
    : (modelled.length ? "None. Every object key enumerates in insertion order." : "Not checked."),
  ...(failures.length ? ["", `**Gate failed: ${failures.join("; ")}.**`] : []),
  "",
  "## Most frequent non-matches",
  "",
  ...[["needs-gameplay (category, flow)", summary.topNeedsGameplay], ["diverged (column, pattern)", summary.topDiverged], ["Rust errors", summary.topRustErrors], ["Projection", summary.topProjectionDivergences]]
    .flatMap(([title, rows]) => rows.length ? [`### ${title}`, "", table(["Group", "Commands"], rows.map(([group, value]) => [`\`${group}\``, String(value)])), ""] : []),
].join("\n");

writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 1)}\n`);
writeFileSync(join(out, "summary.md"), `${markdown}\n`);
console.log(markdown);
process.exit(failures.length ? 1 : 0);
