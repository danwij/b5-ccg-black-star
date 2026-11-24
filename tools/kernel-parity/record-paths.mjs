// Derive which JSON positions of the match checkpoint, command result and public events are
// records (TypeScript index signatures, `Record<…>` and mapped types). The shadow harness
// compares record entries in insertion order and struct fields in any order.
//
//   node tools/kernel-parity/record-paths.mjs [--check]
//
// Writes tools/kernel-parity/generated/record-paths.json. With --check, exits non-zero when the
// committed file is out of date instead of writing it. The phase 1 typed-model generator will
// take this over; until then this is the single source of the comparison rule's record list.
import ts from "typescript";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const output = join(root, "tools/kernel-parity/generated/record-paths.json");
const entry = join(root, "tools/kernel-parity/record-paths.entry.ts");

// Each root names the value the harness compares and the exported type that describes it.
const roots = [
  ["state", "MatchState"],
  ["result", "CommandResult"],
  ["event", "PublicEvent"],
];

const program = ts.createProgram([entry], {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  resolveJsonModule: true,
  types: [],
  baseUrl: root,
  // Workspace links may be Windows junctions; resolve packages from source directly.
  paths: { "@b5/*": ["packages/*/src/index.ts"] },
});
const checker = program.getTypeChecker();
const source = program.getSourceFile(entry);
if (!source) throw new Error(`Cannot read ${entry}.`);
const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source));

const records = new Set();
const structs = new Set();
const opaque = new Set();
const truncated = new Set();
// A recursive type continues at the pattern where the same type was first entered.
const aliases = new Map();
const MAX_DEPTH = 48;

const isRecordLike = type => {
  if (checker.getIndexInfoOfType(type, ts.IndexKind.String)) return true;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  // Record<K, V> and Partial<Record<K, V>> over literal key unions resolve to mapped types with
  // declared properties. Their keys are still data, inserted in play order. Partial<Interface>
  // is a mapped type too, but its keys are fields, so look at the written form.
  const text = checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias);
  return /^(Readonly<|Partial<|Required<)*Record</.test(text);
};

const recordValueType = type => {
  const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
  if (index) return [index.type];
  return checker.getPropertiesOfType(type).map(property => checker.getTypeOfSymbol(property));
};

function walk(type, pattern, stack) {
  const earlier = stack.find(frame => frame.type === type);
  if (earlier) {
    aliases.set(pattern, earlier.pattern);
    return;
  }
  if (stack.length > MAX_DEPTH) {
    truncated.add(pattern);
    return;
  }
  if (type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) {
    opaque.add(pattern);
    return;
  }
  if (type.isUnion()) {
    for (const member of type.types) walk(member, pattern, stack);
    return;
  }
  if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return;
  if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length) return;
  const next = [...stack, { type, pattern }];
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    for (const element of checker.getTypeArguments(type)) walk(element, `${pattern}.[]`, next);
    return;
  }
  if (isRecordLike(type)) {
    records.add(pattern);
    for (const value of recordValueType(type)) walk(value, `${pattern}.{}`, next);
    return;
  }
  structs.add(pattern);
  for (const property of checker.getPropertiesOfType(type)) {
    walk(checker.getTypeOfSymbol(property), `${pattern}.${property.getName()}`, next);
  }
}

for (const [name, typeName] of roots) {
  const symbol = exports.find(candidate => candidate.getName() === typeName);
  if (!symbol) throw new Error(`The entry file does not export ${typeName}.`);
  walk(checker.getDeclaredTypeOfSymbol(symbol), name, []);
}

// A position typed as a record in one union member and a struct in another compares in order.
const conflicts = [...records].filter(pattern => structs.has(pattern)).sort();
const document = {
  generatedBy: "tools/kernel-parity/record-paths.mjs",
  roots: Object.fromEntries(roots),
  records: [...records].sort(),
  opaque: [...opaque].sort(),
  aliases: Object.fromEntries([...aliases].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
  truncated: [...truncated].sort(),
  recordStructConflicts: conflicts,
};
const text = `${JSON.stringify(document, null, 1)}\n`;
if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(output, "utf8"); } catch { /* missing counts as stale */ }
  if (current.replace(/\r\n/g, "\n") !== text) {
    console.error("tools/kernel-parity/generated/record-paths.json is out of date. Run node tools/kernel-parity/record-paths.mjs.");
    process.exit(1);
  }
  console.log(`record paths current: ${document.records.length} records`);
} else {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, text);
  console.log(`${document.records.length} records, ${document.opaque.length} opaque, ${aliases.size} aliases, ${document.truncated.length} truncated, ${conflicts.length} conflicts -> ${output}`);
}
