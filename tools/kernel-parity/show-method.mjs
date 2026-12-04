// Prints one TypeScript engine method, its this.x() callees and the Rust already translated from it.
//
//   node tools/kernel-parity/show-method.mjs <name> [--depth 2]
//   node tools/kernel-parity/show-method.mjs --self-test
//
// Searches packages/engine-kernel/src (methods, functions, arrow-function constants) with the
// TypeScript parser, so strings, templates, comments and regexes cannot confuse the extraction.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const srcDir = "packages/engine-kernel/src";

let index;
// name -> [{ file, line, text, calls }]
export function definitions() {
  if (index) return index;
  index = new Map();
  for (const f of readdirSync(join(root, srcDir), { recursive: true })) {
    if (!f.endsWith(".ts") || f.endsWith(".test.ts")) continue;
    const file = `${srcDir}/${f.replaceAll("\\", "/")}`;
    const source = ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      const isFunction = ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isAccessor(node)) && node.body)
        || ((ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) && node.initializer
          && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
      if (isFunction && node.name) {
        const name = node.name.getText(source);
        const calls = new Set();
        const walk = (n) => {
          if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)
            && n.expression.expression.kind === ts.SyntaxKind.ThisKeyword) calls.add(n.expression.name.text);
          ts.forEachChild(n, walk);
        };
        walk(node);
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        if (!index.has(name)) index.set(name, []);
        index.get(name).push({ file, line, text: node.getText(source), calls: [...calls] });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return index;
}

// Rust `// ts:` locators naming the method, each with the fn it documents (or sits inside).
function rustLocators(name) {
  const word = new RegExp(`\\b${name}\\b`);
  const fn = /^\s*(pub(\([^)]*\))?\s+)?((const|async)\s+)?fn\s/;
  const found = [];
  for (const f of readdirSync(join(root, "crates/b5-kernel/src"), { recursive: true })) {
    if (!f.endsWith(".rs")) continue;
    const file = `crates/b5-kernel/src/${f.replaceAll("\\", "/")}`;
    const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
    lines.forEach((text, i) => {
      const at = text.indexOf("// ts:");
      if (at < 0 || !word.test(text.slice(at))) return;
      let j = i + 1;
      while (j < lines.length && /^\s*(\/\/|#\[)/.test(lines[j])) j++;
      if (!fn.test(lines[j] ?? "")) for (j = i; j >= 0 && !fn.test(lines[j]); j--);
      found.push(`${file}:${i + 1}  ${lines[j]?.trim() ?? "(no fn)"}`);
    });
  }
  return found;
}

function show(name, depth = 1) {
  const defs = definitions().get(name);
  const print = (n, d) => `// ===== ${n} (${d.file}:${d.line})\n${d.text}`;
  const out = defs ? defs.map((d) => print(name, d)) : [`No TypeScript definition of ${name} in ${srcDir}`];
  const calls = [...new Set((defs ?? []).flatMap((d) => d.calls))].filter((c) => c !== name);
  out.push(`// ----- this.* calls (${calls.length}): ${calls.join(", ") || "none"}`);
  if (depth >= 2) for (const c of calls) for (const d of definitions().get(c) ?? []) out.push(print(c, d));
  const rust = rustLocators(name);
  out.push(`// ----- Rust locators (${rust.length})`, ...rust);
  return out.join("\n");
}

function selfTest() {
  const all = definitions();
  const entries = [...all].flatMap(([name, defs]) => defs.map((d) => ({ name, ...d })));
  assert(all.get("applyOps")?.length, "applyOps found");
  // Every extraction is a whole definition, including ones with templates and nested braces.
  const templated = entries.find((d) => d.file.endsWith("/engine.ts") && d.text.includes("${") && /\{[^}]*\{/.test(d.text) && d.calls.length);
  const short = entries.find((d) => d.file.endsWith("/engine.ts") && d.text.length < 200 && d.text.endsWith("}"));
  for (const d of [templated, short]) {
    assert(d, "sample method exists");
    assert(d.text.endsWith("}") && d.text.includes(d.name), `${d.name} extracted whole`);
    assert(show(d.name).includes(d.text));
  }
  assert(show(templated.name, 2).length > show(templated.name).length, "--depth 2 adds bodies");
  assert(rustLocators("influenceInvestment").some((l) => /helpers\.rs:\d+ .*fn /.test(l)), "locator with fn");
  assert(show("noSuchMethodXyz").startsWith("No TypeScript definition"));
  console.log(`self-test ok (${entries.length} definitions; samples ${short.name}, ${templated.name})`);
}

const args = process.argv.slice(2);
if (!(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  // imported for definitions()
} else if (args.includes("--self-test")) selfTest();
else {
  const at = args.indexOf("--depth");
  const name = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1));
  if (!name || !/^#?\w+$/.test(name)) {
    console.error("usage: show-method.mjs <name> [--depth 2] | --self-test");
    process.exit(1);
  }
  console.log(show(name, at < 0 ? 1 : Number(args[at + 1])));
}
