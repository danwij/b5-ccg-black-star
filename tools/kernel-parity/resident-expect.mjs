// Regenerate the lint expectations on the board-gated `resident_*` modules in
// crates/b5-kernel/src/lib.rs. Those modules are retired in phase 2, so instead of fixing them each
// `mod resident_*;` line carries `#[expect(...)]` listing exactly the lints that fire in it:
// `expect` for lints in both the library and its test build, `cfg_attr(test, expect(...))` for
// test-only ones, `cfg_attr(not(test), expect(...))` for library-only ones.
//
//   node tools/kernel-parity/resident-expect.mjs
//
// Removes the generated attributes, runs `cargo clippy --lib` and `cargo clippy --tests` (JSON),
// and writes the attributes again, one per line. Run it after changing the lint policy in
// Cargo.toml. Do not run rustfmt on lib.rs: it would also reformat the resident modules.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../..", import.meta.url));
const manifest = `${repository}crates/b5-kernel/Cargo.toml`;
const lib = `${repository}crates/b5-kernel/src/lib.rs`;
const REASON = "board-gated resident module, retired in phase 2 (RUST_PORT_COMPLETION_PLAN.md, phase 2 item 7)";

const raw = readFileSync(lib, "utf8");
const crlf = raw.includes("\r\n");
const save = text => writeFileSync(lib, crlf ? text.replace(/\n/g, "\r\n") : text);

// A generated attribute, on one line or wrapped by rustfmt: `#[expect(` or `#[cfg_attr(`, lint
// names (no `#`), the reason, then the closing parentheses and bracket.
const escaped = REASON.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const generated = new RegExp(`#\\[(?:expect|cfg_attr)\\([^#]*?reason = "${escaped}"[\\s,]*\\)?[\\s,]*\\)\\]\\n`, "g");
const stripped = raw.replace(/\r\n/g, "\n").replace(generated, "");
if (stripped.includes(REASON)) throw new Error("A generated attribute in lib.rs was not recognized; remove it by hand.");
save(stripped);

const clippy = scope => {
  const run = spawnSync("cargo", ["clippy", "--locked", scope, "--all-features", "--manifest-path", manifest, "--message-format=json"], {
    cwd: repository, encoding: "utf8", maxBuffer: 1 << 30,
  });
  if (run.error) throw run.error;
  if (!run.stdout.includes('"reason":"build-finished"')) throw new Error(`cargo clippy ${scope} did not finish:\n${run.stderr}`);
  const lints = new Map();
  for (const line of run.stdout.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    const message = JSON.parse(line);
    if (message.reason !== "compiler-message" || !message.message.code || !message.message.spans.length) continue;
    const span = message.message.spans.find(entry => entry.is_primary) ?? message.message.spans[0];
    const module = span.file_name.replace(/\\/g, "/").match(/^src\/(resident_[a-z_]+)\.rs$/)?.[1];
    if (!module) continue;
    if (!lints.has(module)) lints.set(module, new Set());
    lints.get(module).add(message.message.code.code);
  }
  return lints;
};
const library = clippy("--lib");
const tests = clippy("--tests");

let modules = 0;
const text = stripped.split("\n").flatMap(line => {
  const module = line.match(/^mod (resident_[a-z_]+);$/)?.[1];
  if (!module) return [line];
  const inLib = library.get(module) ?? new Set();
  const inTest = tests.get(module) ?? new Set();
  const both = [...inLib].filter(lint => inTest.has(lint)).sort();
  const testOnly = [...inTest].filter(lint => !inLib.has(lint)).sort();
  const libOnly = [...inLib].filter(lint => !inTest.has(lint)).sort();
  const attributes = [
    ...(both.length ? [`#[expect(${both.join(", ")}, reason = "${REASON}")]`] : []),
    ...(testOnly.length ? [`#[cfg_attr(test, expect(${testOnly.join(", ")}, reason = "${REASON}"))]`] : []),
    ...(libOnly.length ? [`#[cfg_attr(not(test), expect(${libOnly.join(", ")}, reason = "${REASON}"))]`] : []),
  ];
  if (attributes.length) modules++;
  return [...attributes, line];
}).join("\n");
save(text);
console.log(`${modules} resident modules carry lint expectations`);
