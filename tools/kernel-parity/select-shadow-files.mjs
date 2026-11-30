// Pick the test files a Rust kernel change can affect, for a quick shadow run.
//
//   node tools/kernel-parity/select-shadow-files.mjs <footprint run> [--base <git ref>] [--pool <file list>]
//
// Run it inside the checkout whose change you want to test. It reads the changed lines of
// crates/b5-kernel/src between --base (default origin/rust-port) and the working tree, finds
// the Rust item around each change and the `// ts: ... Engine.<method>` locators of the
// function, walking up to the Rust functions that call a helper or name a constant that has
// none, and prints the test files whose recorded footprints, or methods called outside apply,
// include one of those engine methods. --pool limits the output to a whitespace-separated
// file list. Exit 0: the list is on stdout. Exit 3: a change could not be mapped (outside any
// item, or no caller chain reaches a locator), so run the full sample instead; the reasons are
// on stderr. Footprints come from a shadow run with B5_KERNEL_SHADOW_FOOTPRINT on.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const run = args[0];
if (!run || run.startsWith("--")) {
  console.error("Usage: select-shadow-files.mjs <footprint run> [--base <git ref>] [--pool <file list>]");
  process.exit(2);
}
const base = option("--base") ?? "origin/rust-port";
const src = "crates/b5-kernel/src";

// ---- Rust items and their locators -----------------------------------------------------------

const rustFiles = execFileSync("git", ["ls-files", src], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((f) => f.endsWith(".rs"));
const fnLine = /^\s*(pub(?:\([^)]*\))?\s+)?(?:const\s+)?fn\s+([A-Za-z_]\w*)/;
// Other named items are mapped through the functions that use them.
const itemLine = /^(pub(?:\([^)]*\))?\s+)?(?:const|static|struct|enum|type)\s+([A-Za-z_]\w*)/;
const useLine = /^\s*(pub(\([^)]*\))?\s+)?use\s/;
const items = []; // { file, name, pub, isFn, start, end, locators, body }
const useLines = new Map(); // file -> line numbers inside `use` statements

for (const file of rustFiles) {
  const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
  const inUse = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (!useLine.test(lines[i])) continue;
    for (let j = i; j < lines.length; j++) {
      inUse.add(j + 1);
      if (lines[j].trimEnd().endsWith(";")) { i = j; break; }
    }
  }
  useLines.set(file, inUse);
  for (let i = 0; i < lines.length; i++) {
    const isFn = fnLine.test(lines[i]);
    const m = isFn ? lines[i].match(fnLine) : lines[i].match(itemLine);
    if (!m) continue;
    let start = i;
    while (start > 0 && /^\s*(\/\/|#\[)/.test(lines[start - 1])) start--;
    // The item ends where its braces balance again, or at its `;`.
    let depth = 0, opened = false, end = i;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j].replace(/\/\/.*$/, "").replace(/"(?:[^"\\]|\\.)*"/g, "")) {
        if (ch === "{" || (!isFn && ch === "[")) { depth++; opened = true; }
        else if (ch === "}" || (!isFn && ch === "]")) depth--;
      }
      if (opened && depth <= 0) { end = j; break; }
      if (lines[j].trimEnd().endsWith(";") && depth <= 0) { end = j; break; }
    }
    const body = lines.slice(start, end + 1).join("\n");
    const locators = isFn
      ? [...body.matchAll(/\/\/ ts:[^\n]*/g)].flatMap((c) => [...c[0].matchAll(/Engine\.(\w+)/g)].map((x) => x[1]))
      : [];
    items.push({ file, name: m[2], pub: Boolean(m[1]), isFn, start: start + 1, end: end + 1, locators, body });
  }
}

// ---- Changed lines -----------------------------------------------------------------------------

const diff = execFileSync("git", ["diff", "-U0", base, "--", src], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
const changed = new Map(); // file -> line numbers in the new version (a deletion marks the line after)
let current;
for (const line of diff.split("\n")) {
  const file = line.match(/^\+\+\+ b\/(.*)$/);
  if (file) { current = file[1]; changed.set(current, changed.get(current) ?? []); continue; }
  const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
  if (!hunk || !current) continue;
  const at = Number(hunk[1]), count = hunk[2] === undefined ? 1 : Number(hunk[2]);
  for (let n = 0; n < Math.max(count, 1); n++) changed.get(current).push(at + n);
}

const unmapped = [];
const touched = new Set();
for (const [file, lineNumbers] of changed) {
  if (!file.endsWith(".rs")) { unmapped.push(`${file}: not Rust source`); continue; }
  const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
  for (const n of lineNumbers) {
    if (useLines.get(file)?.has(n)) continue;
    const inside = items.filter((f) => f.file === file && f.start <= n && n <= f.end);
    if (inside.length) { inside.forEach((f) => touched.add(f)); continue; } // a nested fn is inside its outer one too
    // Blank lines, comments, module declarations and impl braces change no behavior on their own.
    const text = lines[n - 1] ?? "";
    if (!/^\s*((pub(\([^)]*\))?\s*)?mod\s|impl\b.*\{\s*$|\}?\s*$|\/\/)/.test(text)) unmapped.push(`${file}:${n} outside any item`);
  }
}

// ---- Locators, through callers where an item has none --------------------------------------------

// A private item is used only in its own file; a function is called, other items are named.
const users = (item) => {
  const use = new RegExp(item.isFn ? `\\b${item.name}\\s*(::<[^>]*>)?\\(` : `\\b${item.name}\\b`);
  return items.filter((f) => f !== item && f.isFn && (item.pub || f.file === item.file) && use.test(f.body));
};
const methods = new Set();
for (const item of touched) {
  let frontier = [item];
  const seen = new Set(frontier);
  let reached = false;
  for (let depth = 0; frontier.length && depth < 6; depth++) {
    const next = [];
    for (const f of frontier) {
      if (f.locators.length) { f.locators.forEach((m) => methods.add(m)); reached = true; continue; }
      for (const u of users(f)) if (!seen.has(u)) { seen.add(u); next.push(u); }
    }
    frontier = next;
  }
  if (!reached) unmapped.push(`${item.file}: ${item.name} reaches no locator within six callers`);
}

// ---- Files whose footprints include those methods ---------------------------------------------------

const commandsDir = join(run, "commands");
const names = JSON.parse(readFileSync(join(run, readdirSync(run).find((f) => /^methods-.*\.json$/.test(f))), "utf8"));
const wanted = new Set(names.flatMap((name, index) => (methods.has(name) ? [index] : [])));
const missing = [...methods].filter((m) => !names.includes(m));
const selected = new Set();
const filesOf = new Map(); // method index -> files, for --explain
for (const entry of readdirSync(commandsDir)) {
  for (const line of readFileSync(join(commandsDir, entry), "utf8").split("\n")) {
    if (!line.includes('"type":"footprint"') && !line.includes('"type":"called"')) continue;
    const record = JSON.parse(line);
    for (const m of record.methods ?? []) {
      if (!wanted.has(m)) continue;
      selected.add(record.file);
      (filesOf.get(m) ?? filesOf.set(m, new Set()).get(m)).add(record.file);
    }
  }
}
if (args.includes("--explain")) {
  for (const [m, set] of [...filesOf].sort((a, b) => b[1].size - a[1].size)) console.error(`  ${names[m]}: ${set.size} files`);
}

const poolFile = option("--pool");
const pool = poolFile ? new Set(readFileSync(poolFile, "utf8").trim().split(/\s+/)) : undefined;
// --max-files N: leave out methods entered by more than N files (dispatchers such as applyOps),
// whose changes the merge gate covers.
const maxFiles = Number(option("--max-files") ?? Infinity);
const kept = new Set([...filesOf].flatMap(([, set]) => (set.size <= maxFiles ? [...set] : [])));
const files = [...(Number.isFinite(maxFiles) ? kept : selected)].filter((f) => !pool || pool.has(f)).sort();

console.error(`${touched.size} changed items, ${methods.size} engine methods, ${files.length} files${pool ? ` of a ${pool.size}-file pool` : ""}`);
if (missing.length) console.error(`not executed in that run: ${missing.sort().join(", ")}`);
console.log(files.join("\n"));
if (unmapped.length) {
  console.error(`unmapped, run the full sample instead:\n  ${[...new Set(unmapped)].join("\n  ")}`);
  process.exit(3);
}
