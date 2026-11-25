// Method packets for the structural port (Rust port plan, phase 1 step 5). One file per Engine
// method: the method formatted one statement per line, the signatures of the engine methods it
// calls, its callers, the engine fields, state fields, helpers and imports it uses, and its
// coverage from the step 2 report. Translators read packets instead of engine.ts's packed lines;
// engine.ts itself is never modified.
//
//   node tools/kernel-parity/method-packets.mjs [--out <directory>] [--only <method>,<method>]
//
// Writes to tools/kernel-parity/out/method-packets (ignored by git) unless --out is given:
//   methods/<name>.ts   one packet per method
//   methods/<name>/<flow>.ts
//                       for flow dispatchers (methods with at least 10 top-level
//                       `if (….flow === "…")` branches, such as resolveOptionNative): one packet
//                       per branch, in source order, with its callees and the flow's commands
//   index.md            every method with size, coverage, translation rank and call counts
//   pilot.md            the pilot's methods (setup commands before the match starts), callees
//                       before callers, cycles grouped
// --only limits the packets written (the index and pilot list are always complete).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { root, ts } from "./ts-types.mjs";

const args = process.argv.slice(2);
const option = name => {
  const at = args.indexOf(name);
  if (at < 0) return undefined;
  const value = args[at + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} needs a value.`);
  return value;
};
const out = resolve(option("--out") ?? join(root, "tools/kernel-parity/out/method-packets"));
const only = option("--only")?.split(",").map(name => name.trim()).filter(Boolean);
// --order <file> also writes <file basename>.md: the methods listed in <file> (one per line), callees
// before callers, marking those the Rust engine already names in a `// ts: Engine.<method>` locator.
const orderFile = option("--order");

const enginePath = join(root, "packages/engine-kernel/src/engine.ts");
const engineText = readFileSync(enginePath, "utf8");
const engineSha256 = createHash("sha256").update(engineText).digest("hex");
const source = ts.createSourceFile(enginePath, engineText, ts.ScriptTarget.Latest, true);
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: false });
const lineOf = position => source.getLineAndCharacterOfPosition(position).line + 1;

// ---- Declarations -------------------------------------------------------------------------------

const engineClass = source.statements.find(statement => ts.isClassDeclaration(statement) && statement.name?.text === "Engine");
if (!engineClass) throw new Error("engine.ts declares no Engine class.");

const nameOfMember = member => (member.name && (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) ? member.name.text : undefined);
const methods = new Map();
const fields = new Map();
for (const member of engineClass.members) {
  const name = nameOfMember(member);
  if (!name) continue;
  if (ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
    const entry = methods.get(name) ?? { name, declarations: [] };
    entry.declarations.push(member);
    methods.set(name, entry);
  } else if (ts.isPropertyDeclaration(member)) {
    fields.set(name, member);
  }
}
// Overloads declare signatures without bodies; the implementation is the declaration with a body.
for (const entry of methods.values()) {
  entry.implementation = entry.declarations.find(declaration => declaration.body) ?? entry.declarations[0];
  entry.start = lineOf(entry.declarations[0].getStart(source));
  entry.end = lineOf(entry.implementation.getEnd());
  entry.characters = entry.declarations.reduce((sum, declaration) => sum + declaration.getEnd() - declaration.getStart(source), 0);
}

const moduleHelpers = new Map();
for (const statement of source.statements) {
  if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name && statement.name.text !== "Engine") {
    moduleHelpers.set(statement.name.text, statement);
  } else if (ts.isVariableStatement(statement)) {
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) moduleHelpers.set(declaration.name.text, statement);
    }
  }
}
const imports = new Map();
for (const statement of source.statements) {
  if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
  const from = statement.moduleSpecifier.text;
  const clause = statement.importClause;
  if (clause.name) imports.set(clause.name.text, from);
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) imports.set(element.name.text, from);
  if (bindings && ts.isNamespaceImport(bindings)) imports.set(bindings.name.text, from);
}

// ---- References ---------------------------------------------------------------------------------

const isThis = node => node.kind === ts.SyntaxKind.ThisKeyword;
const isAssigned = node => {
  const parent = node.parent;
  if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
    && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
  return (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent))
    && (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken);
};

for (const entry of methods.values()) {
  const callees = new Set();
  const engineFields = new Map();
  const stateFields = new Map();
  const helpers = new Set();
  const imported = new Set();
  const note = (map, name, written) => map.set(name, (map.get(name) ?? false) || written);
  const locals = new Set();
  const visit = node => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (isThis(node.expression)) {
        if (methods.has(name)) callees.add(name);
        // `this.state` itself is listed through the state fields below, unless it is replaced.
        else if (name !== "state" || isAssigned(node)) note(engineFields, name, isAssigned(node));
      } else if (ts.isPropertyAccessExpression(node.expression) && isThis(node.expression.expression) && node.expression.name.text === "state") {
        note(stateFields, name, isAssigned(node));
      }
    } else if (ts.isElementAccessExpression(node) && isThis(node.expression) && ts.isStringLiteralLike(node.argumentExpression)) {
      const name = node.argumentExpression.text;
      if (methods.has(name)) callees.add(name);
    } else if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const declares = (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node;
      if (declares) locals.add(node.text);
      const isName = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node)
        || (ts.isMethodDeclaration(parent) && parent.name === node);
      if (!isName && !declares && !locals.has(node.text)) {
        if (moduleHelpers.has(node.text)) helpers.add(node.text);
        else if (imports.has(node.text)) imported.add(node.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const declaration of entry.declarations) visit(declaration);
  callees.delete(entry.name);
  entry.callees = [...callees].sort();
  entry.engineFields = [...engineFields].sort(([a], [b]) => a.localeCompare(b));
  entry.stateFields = [...stateFields].sort(([a], [b]) => a.localeCompare(b));
  entry.helpers = [...helpers].sort();
  entry.imported = [...imported].sort();
  entry.recursive = callees.size !== entry.callees.length || [...entry.declarations].some(declaration => {
    let found = false;
    const scan = node => {
      if (found) return;
      if (ts.isPropertyAccessExpression(node) && isThis(node.expression) && node.name.text === entry.name) found = true;
      ts.forEachChild(node, scan);
    };
    if (declaration.body) scan(declaration.body);
    return found;
  });
}
for (const entry of methods.values()) entry.callers = [];
for (const entry of methods.values()) for (const callee of entry.callees) methods.get(callee).callers.push(entry.name);
for (const entry of methods.values()) entry.callers.sort();

// ---- Flow dispatchers ---------------------------------------------------------------------------

// A top-level `if` whose condition compares `<…>.flow` with string literals is a flow branch. The
// method keeps its full body in its own packet, because branches run in source order and the
// statements between them still apply; branch packets are views for translating one flow at a time.
const FLOW_BRANCH_MINIMUM = 10;
const flowsTested = condition => {
  const flows = [];
  const scan = node => {
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind)) {
      const [property, literal] = ts.isStringLiteralLike(node.right) ? [node.left, node.right] : [node.right, node.left];
      if (ts.isPropertyAccessExpression(property) && property.name.text === "flow" && ts.isStringLiteralLike(literal)) flows.push(literal.text);
    }
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, scan);
  };
  scan(condition);
  return [...new Set(flows)];
};
const calleesOf = node => {
  const found = new Set();
  const scan = child => {
    if (ts.isPropertyAccessExpression(child) && isThis(child.expression) && methods.has(child.name.text)) found.add(child.name.text);
    ts.forEachChild(child, scan);
  };
  scan(node);
  return [...found].sort();
};
for (const entry of methods.values()) {
  const body = entry.implementation.body;
  if (!body || !ts.isBlock(body)) continue;
  const branches = [];
  let between = 0;
  for (const statement of body.statements) {
    const flows = ts.isIfStatement(statement) ? flowsTested(statement.expression) : [];
    if (!flows.length) {
      if (branches.length) between += 1;
      continue;
    }
    branches.push({
      flows, statement, start: lineOf(statement.getStart(source)), end: lineOf(statement.getEnd()),
      characters: statement.getEnd() - statement.getStart(source), callees: calleesOf(statement), statementsBefore: between,
    });
  }
  if (branches.length < FLOW_BRANCH_MINIMUM) continue;
  const used = new Map();
  for (const branch of branches) {
    const base = branch.flows[0].replace(/[^A-Za-z0-9_-]/g, "_");
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    branch.file = `${entry.name}/${count > 1 ? `${base}-${count}` : base}.ts`;
  }
  entry.branches = branches;
}

// ---- Coverage from the step 2 report ------------------------------------------------------------

const coveragePath = join(root, "docs/generated/rust-port-coverage.json");
const coverage = existsSync(coveragePath) ? JSON.parse(readFileSync(coveragePath, "utf8")) : undefined;
const coverageOf = new Map(coverage?.methods.map(method => [method.name, method]) ?? []);
const flowNames = coverage?.flows ?? [];
const pilot = new Set(coverage?.pilot.methods ?? []);
const rank = new Map((coverage?.translationOrder ?? []).map((step, index) => [step.method, index + 1]));
// Commands per pending flow: gameplay rows by flow, and setup rows whose key names a flow.
const flowCommands = new Map();
for (const row of coverage?.byFlow ?? []) flowCommands.set(row.group, { total: row.total, match: row.match });
for (const row of coverage?.bySetup ?? []) {
  const flow = /\(([^)]+)\)$/.exec(row.group)?.[1];
  if (!flow) continue;
  const entry = flowCommands.get(flow) ?? { total: 0, match: 0 };
  flowCommands.set(flow, { total: entry.total + row.total, match: entry.match + row.match });
}
const flowCoverage = flows => {
  const known = flows.map(flow => flowCommands.get(flow)).filter(Boolean);
  if (!coverage) return "no coverage report";
  if (!known.length) return "no shadowed command was pending in this flow";
  const total = known.reduce((sum, entry) => sum + entry.total, 0);
  const match = known.reduce((sum, entry) => sum + entry.match, 0);
  return `${total} shadowed commands answered this flow (${match} matched in Rust)`;
};

// ---- Rendering ----------------------------------------------------------------------------------

const snake = name => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toLowerCase();
const signature = name => {
  const entry = methods.get(name);
  const declaration = entry.implementation;
  const parameters = declaration.parameters.map(parameter => parameter.getText(source)).join(", ");
  const returns = declaration.type ? `: ${declaration.type.getText(source)}` : "";
  const kind = ts.isGetAccessorDeclaration(declaration) ? "get " : ts.isSetAccessorDeclaration(declaration) ? "set " : "";
  return `${kind}${name}(${parameters})${returns}`;
};
const wrap = (label, items, width = 96) => {
  if (!items.length) return [`// ${label}: none`];
  const lines = [];
  let line = `// ${label}:`;
  for (const item of items) {
    if (line.length + item.length + 2 > width && line !== `// ${label}:`) {
      lines.push(`${line},`.replace(/:,$/, ":"));
      line = "//  ";
    }
    line += `${line.endsWith(":") || line === "//  " ? " " : ", "}${item}`;
  }
  lines.push(line);
  return lines;
};
const relativeEngine = relative(root, enginePath).replace(/\\/g, "/");
const coverageLines = name => {
  const entry = coverageOf.get(name);
  if (!coverage) return ["// Coverage: no docs/generated/rust-port-coverage.json"];
  if (!entry) return ["// Coverage: not in the coverage report"];
  const flows = entry.flows.map(index => flowNames[index]);
  return [
    `// Coverage: ${entry.commands} shadowed commands (setup ${entry.setup}, gameplay ${entry.gameplay})${entry.commands ? "" : entry.calledOutsideCommands ? "; ran only outside apply" : "; never executed by any fixture (no differential oracle)"}`,
    `// Pilot: ${pilot.has(name) ? "yes (setup commands execute it)" : "no"}; translation order: ${rank.has(name) ? `#${rank.get(name)}` : "not ranked"}`,
    ...wrap(`Flows (${flows.length})`, flows),
  ];
};
const packet = entry => {
  const header = [
    `// Method packet: Engine.${entry.name}. Generated by tools/kernel-parity/method-packets.mjs; do not edit.`,
    `// Source: ${relativeEngine}:${entry.start}-${entry.end} (${entry.characters} characters; engine.ts SHA-256 ${engineSha256.slice(0, 16)})`,
    `// Rust: fn ${snake(entry.name)} with the locator \`// ts: Engine.${entry.name}\``,
    ...coverageLines(entry.name),
    entry.recursive ? "// Recursive: calls itself" : "// Recursive: no",
    "//",
    `// Calls ${entry.callees.length} engine methods:`,
    ...entry.callees.map(name => `//   ${signature(name)}`),
    "//",
    ...wrap(`Called by ${entry.callers.length}`, entry.callers),
    ...wrap("Engine fields (w = written)", entry.engineFields.map(([name, written]) => (written ? `${name} (w)` : name))),
    ...wrap("State fields (w = written)", entry.stateFields.map(([name, written]) => (written ? `${name} (w)` : name))),
    ...wrap("engine.ts helpers", entry.helpers),
    ...wrap("Imports", entry.imported.map(name => `${name} from "${imports.get(name)}"`)),
    ...(entry.branches ? [
      "//",
      `// Flow branches (${entry.branches.length}, in source order; the first matching branch runs, and the statements between them apply too).`,
      `// They hold ${entry.branches.reduce((sum, branch) => sum + branch.characters, 0)} of the method's ${entry.characters} characters; the rest is shared preamble and interleaved checks:`,
      ...entry.branches.map(branch => `//   ${branch.flows.join(" | ")}: lines ${branch.start}-${branch.end}, ${branch.characters} characters, ${branch.callees.length} callees -> ${branch.file}`),
    ] : []),
    "",
  ];
  const body = entry.declarations.map(declaration => printer.printNode(ts.EmitHint.Unspecified, declaration, source)).join("\n\n");
  return `${header.join("\n")}${body}\n`;
};

// Callee-first order of a method set: Tarjan's strongly connected components over callee edges inside the pilot. Tarjan
// emits a component after every component it reaches, so callees come before their callers.
const calleeFirstComponents = set => {
  const nodes = [...set].filter(name => methods.has(name)).sort();
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), components = [];
  let counter = 0;
  for (const start of nodes) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    index.set(start, counter); low.set(start, counter); counter += 1; stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node, at] = frame;
      const targets = methods.get(node).callees.filter(name => set.has(name));
      if (at < targets.length) {
        frame[1] += 1;
        const next = targets[at];
        if (!index.has(next)) {
          index.set(next, counter); low.set(next, counter); counter += 1; stack.push(next); onStack.add(next);
          work.push([next, 0]);
        } else if (onStack.has(next)) {
          low.set(node, Math.min(low.get(node), index.get(next)));
        }
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
      if (low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        components.push(component.sort());
      }
    }
  }
  return components;
};

const branchPacket = (entry, branch, index) => [
  `// Flow branch packet: Engine.${entry.name}, flow ${branch.flows.map(flow => `"${flow}"`).join(" | ")}. Generated by tools/kernel-parity/method-packets.mjs; do not edit.`,
  `// Source: ${relativeEngine}:${branch.start}-${branch.end} (${branch.characters} characters), branch ${index + 1} of ${entry.branches.length} in ${entry.name}.ts`,
  `// Earlier statements in ${entry.name} that run before this branch and are not flow branches: ${branch.statementsBefore}. Read the method packet for them.`,
  `// Coverage: ${flowCoverage(branch.flows)}`,
  "//",
  `// Calls ${branch.callees.length} engine methods:`,
  ...branch.callees.map(name => `//   ${signature(name)}`),
  "",
  printer.printNode(ts.EmitHint.Unspecified, branch.statement, source),
  "",
].join("\n");

const table = (header, rows) => [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(row => `| ${row.join(" | ")} |`)].join("\n");
const all = [...methods.values()].sort((a, b) => a.name.localeCompare(b.name));
const link = name => `[\`${name}\`](methods/${name}.ts)`;

if (only) {
  const unknown = only.filter(name => !methods.has(name));
  if (unknown.length) throw new Error(`Unknown engine methods: ${unknown.join(", ")}`);
}
if (!only && existsSync(join(out, "methods"))) rmSync(join(out, "methods"), { recursive: true, force: true });
mkdirSync(join(out, "methods"), { recursive: true });
const selected = only ? all.filter(entry => only.includes(entry.name)) : all;
for (const entry of selected) {
  writeFileSync(join(out, "methods", `${entry.name}.ts`), packet(entry));
  if (!entry.branches) continue;
  mkdirSync(join(out, "methods", entry.name), { recursive: true });
  entry.branches.forEach((branch, index) => writeFileSync(join(out, "methods", branch.file), branchPacket(entry, branch, index)));
}

const provenance = `Generated by \`tools/kernel-parity/method-packets.mjs\` from \`${relativeEngine}\` (SHA-256 \`${engineSha256.slice(0, 16)}\`)${coverage ? ` with coverage from \`docs/generated/rust-port-coverage.json\` (run \`${coverage.provenance.run}\`)` : ""}.`;
writeFileSync(join(out, "index.md"), [
  "# Engine method packets",
  "",
  provenance,
  "",
  `${all.length} methods, ${all.reduce((sum, entry) => sum + entry.characters, 0)} characters. Pilot methods: ${pilot.size}. Never executed by a fixture: ${all.filter(entry => coverageOf.get(entry.name)?.commands === 0 && !coverageOf.get(entry.name)?.calledOutsideCommands).length}.`,
  "",
  table(["Method", "Lines", "Characters", "Commands", "Pilot", "Rank", "Calls", "Callers"], all.map(entry => {
    const covered = coverageOf.get(entry.name);
    return [link(entry.name), `${entry.start}-${entry.end}`, String(entry.characters), covered ? String(covered.commands) : "", pilot.has(entry.name) ? "yes" : "",
      rank.has(entry.name) ? String(rank.get(entry.name)) : "", String(entry.callees.length), String(entry.callers.length)];
  })),
  "",
].join("\n"));

const components = calleeFirstComponents(pilot);
writeFileSync(join(out, "pilot.md"), [
  "# Pilot translation order",
  "",
  provenance,
  "",
  `The ${pilot.size} methods setup commands execute before the match starts, callees before callers. Methods in one row call each other and are translated together.`,
  "",
  table(["#", "Methods", "Characters", "Pilot callees"], components.map((component, index) => [
    String(index + 1),
    component.map(link).join(", "),
    String(component.reduce((sum, name) => sum + methods.get(name).characters, 0)),
    String(new Set(component.flatMap(name => methods.get(name).callees.filter(callee => pilot.has(callee) && !component.includes(callee)))).size),
  ])),
  "",
].join("\n"));

if (orderFile) {
  const set = new Set(readFileSync(orderFile, "utf8").split(/\r?\n/).map(line => line.trim()).filter(Boolean));
  const unknown = [...set].filter(name => !methods.has(name));
  if (unknown.length) throw new Error(`Unknown engine methods in ${orderFile}: ${unknown.join(", ")}`);
  const engineDir = join(root, "crates/b5-kernel/src/engine");
  const translated = new Set();
  for (const file of readdirSync(engineDir).filter(name => name.endsWith(".rs"))) {
    for (const match of readFileSync(join(engineDir, file), "utf8").matchAll(/\/\/ ts: Engine\.([A-Za-z0-9_]+)/g)) translated.add(match[1]);
  }
  const ordered = calleeFirstComponents(set);
  const name = basename(orderFile).replace(/\.[^.]*$/, "");
  writeFileSync(join(out, `${name}.md`), [
    `# Translation order: ${name}`,
    "",
    provenance,
    "",
    `The ${set.size} methods listed in \`${relative(root, orderFile).replace(/\\/g, "/")}\`, callees before callers. Methods in one row call each other and are translated together. "Rust" lists the row's methods that already have a \`// ts:\` locator.`,
    "",
    table(["#", "Methods", "Characters", "Callees in set", "Rust"], ordered.map((component, index) => [
      String(index + 1),
      component.map(link).join(", "),
      String(component.reduce((sum, member) => sum + methods.get(member).characters, 0)),
      String(new Set(component.flatMap(member => methods.get(member).callees.filter(callee => set.has(callee) && !component.includes(callee)))).size),
      component.filter(member => translated.has(member)).join(", "),
    ])),
    "",
  ].join("\n"));
  console.log(`order of ${set.size} methods in ${ordered.length} groups -> ${name}.md`);
}

const dispatchers = all.filter(entry => entry.branches);
console.log(`${dispatchers.length} flow dispatchers (${dispatchers.map(entry => `${entry.name}: ${entry.branches.length}`).join(", ")})`);
console.log(`${selected.length} packets, index of ${all.length} methods, pilot order of ${pilot.size} methods in ${components.length} groups -> ${relative(root, out).replace(/\\/g, "/") || "."}`);
