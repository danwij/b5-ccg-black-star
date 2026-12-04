// Drafts Rust for the effect ops TypeScript's engine handles and Rust does not match yet.
//
//   node tools/kernel-parity/op-drafts.mjs [--list] [--op <name>]... [--out <file>]
//
// Finds every `if (op.op === "<name>") { ... }` block in packages/engine-kernel/src/engine.ts and
// treats an op as translated when crates/b5-kernel/src contains `"<name>" =>`. --list prints each op
// with its TypeScript size and status. Otherwise, for each untranslated op (or the --op ones), it
// prints the TypeScript block and a draft made by plain text rewrites (this.x( -> self.x(, camelCase
// -> snake_case, === -> ==, continue -> return Ok(())). The draft does not compile as is: it is a
// starting point for a model or a person to finish against the TypeScript, never code to merge
// unread. shortcut: a text rewrite, not a parser; upgrade to the TypeScript compiler API if drafts
// need hand-fixing on most lines.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
// The block after `if (op.op === "x")` up to its balancing brace (strings and comments ignored).
export function opBlocks() {
  const ts = readFileSync(join(root, "packages/engine-kernel/src/engine.ts"), "utf8");
  const blocks = [];
  for (const m of ts.matchAll(/if\s*\(\s*op\.op\s*===\s*"(\w+)"\s*\)\s*\{/g)) {
    let depth = 0, i = m.index + m[0].length - 1, quote = null;
    for (; i < ts.length; i++) {
      const c = ts[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "/" && ts[i + 1] === "/") i = ts.indexOf("\n", i);
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    const line = ts.slice(0, m.index).split("\n").length;
    blocks.push({ op: m[1], line, body: ts.slice(m.index + m[0].length, i).trim() });
  }
  return blocks;
}

function main() {
  const args = process.argv.slice(2);
  const wanted = args.flatMap((arg, i) => (args[i - 1] === "--op" ? [arg] : []));
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : undefined;
  const rust = execFileSync("git", ["grep", "-h", "-o", '"[A-Za-z]*" =>', "--", "crates/b5-kernel/src"], { cwd: root, encoding: "utf8" });
  const translated = new Set([...rust.matchAll(/"(\w+)" =>/g)].map((m) => m[1]));
  const blocks = opBlocks();

  const snake = (name) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const draft = (body) => body
    .replace(/this\.state\.(\w+)/g, (_, f) => `self.state.${snake(f)}`)
    .replace(/this\.(\w+)\(/g, (_, f) => `self.${snake(f)}(`)
    .replace(/this\.deps\.catalog/g, "self.content")
    .replace(/\bop\.(\w+)/g, (_, f) => `op.${snake(f)}`)
    .replace(/\b(const|let)\s+/g, "let ")
    .replace(/===/g, "==").replace(/!==/g, "!=")
    .replace(/\?\?/g, "/* ?? */ .unwrap_or")
    .replace(/\bcontinue\s*;/g, "return Ok(());")
    .replace(/throw new Error\(([^)]*)\)/g, "return rejected($1)")
    .replace(/\b([a-z]+[A-Z]\w*)\(/g, (_, f) => `${snake(f)}(`);

  if (args.includes("--list")) {
    for (const b of blocks) console.log(`${translated.has(b.op) ? "done " : "TODO "} ${b.op.padEnd(40)} ${String(b.body.length).padStart(6)} chars  engine.ts:${b.line}`);
    const todo = blocks.filter((b) => !translated.has(b.op)).length;
    console.log(`${blocks.length} ops, ${blocks.length - todo} matched in Rust, ${todo} to do`);
    process.exit(0);
  }
  const chosen = blocks.filter((b) => (wanted.length ? wanted.includes(b.op) : !translated.has(b.op)));
  const text = chosen.map((b) => `// ===== ${b.op} (engine.ts:${b.line})\n/* TypeScript:\n${b.body}\n*/\n// ts: Engine.applyOps, the ${b.op} op (draft, unchecked)\n"${b.op}" => {\n${draft(b.body)}\n}\n`).join("\n");
  if (out) writeFileSync(out, text); else console.log(text);
  console.error(`${chosen.length} drafts`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
