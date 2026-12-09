// Golden vectors for the JavaScript semantics the Rust port reproduces (Rust port plan, phase 1
// step 4; Milestone B of docs/rust-kernel-migration-plan.md). Node computes every expected value.
//
//   npx tsx tools/kernel-parity/js-vectors.mjs [--check]
//
// Writes crates/b5-kernel/src/model/js-vectors.json, which the tests in model/js.rs read. With
// --check, exits non-zero when the committed file is out of date. Numbers are written as the hex
// bits of the double, so -0, NaN and the exact value survive JSON.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalString, contentHash } from "../../packages/rules-api/src/index.ts";
import { root } from "./ts-types.mjs";

const output = join(root, "crates/b5-kernel/src/model/js-vectors.json");

const view = new DataView(new ArrayBuffer(8));
const bits = value => {
  view.setFloat64(0, value);
  return view.getBigUint64(0).toString(16).padStart(16, "0");
};
const fromBits = hex => {
  view.setBigUint64(0, BigInt(`0x${hex}`));
  return view.getFloat64(0);
};

// A fixed LCG, so the vectors do not depend on Math.random.
let seed = 0x2545f491;
const next = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};

const edges = [
  0, -0, 1, -1, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 0.49999999999999994, -0.49999999999999994, 0.1, 0.2, 0.1 + 0.2,
  1 / 3, -2 / 3, 123.456, -123.456, 1e-6, 1e-7, 1.5e-7, 0.000001, 0.0000012345, 1e-5, 5e-324, -5e-324,
  2.2250738585072014e-308, Number.EPSILON, 1e20, 1e21, 1.5e21, 123456789012345680000, 1.2345678901234568e20,
  2 ** 31 - 1, 2 ** 31, -(2 ** 31), -(2 ** 31) - 1, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, -(2 ** 32), 2 ** 52, 2 ** 53,
  2 ** 53 + 2, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 2 ** 63, 2 ** 64, 1e300, -1e300, 1.7976931348623157e308,
  Number.MAX_VALUE, -Number.MAX_VALUE, Infinity, -Infinity, NaN, 4294967296.5, -4294967296.5, 3000000000.7, -3000000000.7,
  1664525, 1013904223, 16777619, 2166136261, 0.30000000000000004, 100, 1000000, 1e15, 1e16, 1e17, 999999999999999900000,
];
const generated = [];
for (let index = 0; index < 160; index += 1) {
  const magnitude = Math.floor(next() * 60) - 30;
  const value = (next() - 0.5) * 2 * 10 ** magnitude;
  generated.push(value, Math.round(value), Math.floor(value * 1000) / 1000);
}
const numbers = [...edges, ...generated];

const unary = numbers.map(x => ({
  x: bits(x),
  string: String(x),
  json: JSON.stringify(x),
  floor: bits(Math.floor(x)),
  ceil: bits(Math.ceil(x)),
  trunc: bits(Math.trunc(x)),
  round: bits(Math.round(x)),
  sign: bits(Math.sign(x)),
  int32: x | 0,
  uint32: x >>> 0,
}));

const pairs = [];
const pairEdges = [0, -0, 1, -1, 2.5, -2.5, 7, -7, 3, NaN, Infinity, -Infinity, 2 ** 32 + 5, -(2 ** 31), 1e300, 0.1];
for (const a of pairEdges) for (const b of pairEdges) pairs.push([a, b]);
for (let index = 0; index < 120; index += 1) pairs.push([numbers[Math.floor(next() * numbers.length)], numbers[Math.floor(next() * numbers.length)]]);
const binary = pairs.map(([a, b]) => ({
  a: bits(a), b: bits(b),
  max: bits(Math.max(a, b)), min: bits(Math.min(a, b)), remainder: bits(a % b), imul: Math.imul(a, b),
}));

const strings = [
  "", "plain", "quote \" and backslash \\", "slash / stays", "\b\f\n\r\t", "\u0000\u0001\u001f\u007f", "é ü ß", "日本語",
  "emoji 😀 and 🂡", "  ", "<script>", "tab\tin\tmiddle", " private use", "� replacement",
].map(input => ({ input, json: JSON.stringify(input) }));

const sortInputs = [
  ["b", "a", "c", "B", "A", "_", "1", "10", "9", "-"],
  ["owner:267", "owner:1528", "owner:39", "Owner:1", "owner-2", "owner_3"],
  ["", "😀", "￿", "z", "é", "e"],
  ["seat-1", "seat-10", "seat-2", "seat:1", "seat.1"],
];
const sorts = sortInputs.map(input => ({ input, sorted: [...input].sort() }));

// String.prototype.localeCompare (ICU root collation) on printable ASCII, which the port supports;
// other characters make Rust's js::locale_compare decline. Pairs share prefixes so later
// characters and the case tiebreak decide.
const ascii = Array.from({ length: 95 }, (_, index) => String.fromCharCode(32 + index));
const alphabet = "aAbBzZ09:-._ ~\"!/";
const collationPairs = [["a", "A"], ["ab", "Aa"], ["aB", "Ab"], ["a-b", "ab"], ["a b", "ab"], ["owner:10", "owner:9"],
  ["owner:1126", "owner:112"], ["", "a"], ["a", "a"], ["Z", "a"], ["_", "-"]];
for (const a of ascii) collationPairs.push([a, "m"], [`x${a}`, "x"]);
for (let index = 0; index < 400; index += 1) {
  const word = () => Array.from({ length: 1 + Math.floor(next() * 5) }, () => alphabet[Math.floor(next() * alphabet.length)]).join("");
  const stem = next() < 0.5 ? "owner:" : "";
  collationPairs.push([stem + word(), stem + word()]);
}
const collations = collationPairs.map(([a, b]) => ({ a, b, order: Math.sign(a.localeCompare(b)) }));

const keyInputs = ["0", "1", "7", "10", "01", "00", "-1", "1.5", "1e3", "4294967294", "4294967295", "4294967296", " 1", "1 ",
  "abc", "", "123abc", "9007199254740993", "+1", "٣"];
const keys = keyInputs.map(key => {
  const probe = {};
  probe.z = true;
  probe[key] = true;
  return { key, arrayIndex: key !== "z" && Object.keys(probe)[0] === key };
});

const hashValues = [
  null, true, 0, -0, 1.5, 1e21, "text", [], {}, [1, "a", null],
  { b: 1, a: 2, c: { z: [3, 2, 1], y: "é" } },
  { "😀": 1, "": 2, a: 3, A: 4, "_": 5 },
  { manifest: { rulesetId: "published-original-v1", rulesetVersion: "1.0.0", packages: [{ id: "x", version: "1", contentHash: "00000000" }] } },
  { number: 123456789012345680000, small: 1e-7, fraction: 0.1 + 0.2, negative: -12.5, big: 1.7976931348623157e308 },
  { quote: "\"\\\n", nested: [[[]], [{}]], unicode: "日本語 😀" },
];
const hashes = hashValues.map(value => ({ value, json: JSON.stringify(value), canonical: canonicalString(value), hash: contentHash(value) }));

for (const entry of unary) {
  // Guard the encoding itself.
  const x = fromBits(entry.x);
  if (String(x) !== entry.string) throw new Error(`bit encoding lost ${entry.string}`);
}

// Array.prototype.sort with an inconsistent comparator (a sum that is not associative): the order
// depends on V8's exact comparisons, which `sort_by_js_comparator` reproduces: binary insertion below
// 64 elements, TimSort's runs and galloping merges from 64 (the last 30 cases).
const comparatorPool = [109.9, 109.7, 47.18181818181818, 44.13181818181818, 25, 37, 0.1, 0.2, 0.3, 1 / 3, 2 / 3];
const comparatorSorts = Array.from({ length: 130 }, (_, index) => {
  const n = index < 100 ? 1 + Math.floor(next() * 63) : 64 + Math.floor(next() * 640);
  const items = Array.from({ length: n }, (_, id) => ({ id,
    score: comparatorPool[Math.floor(next() * comparatorPool.length)] + (next() < 0.3 ? 0 : Math.floor(next() * 3)),
    weight: next() < 0.5 ? 150 : next() < 0.5 ? 100 : 0 }));
  const order = [...items].sort((a, b) => b.score + b.weight - a.score - a.weight).map(item => item.id);
  return { scores: items.map(item => bits(item.score)), weights: items.map(item => bits(item.weight)), order };
});

const document = {
  generatedBy: "tools/kernel-parity/js-vectors.mjs",
  node: process.versions.node,
  v8: process.versions.v8,
  unary, binary, strings, sorts, comparatorSorts, collations, keys, hashes,
};
// The Node and V8 versions are recorded but do not make the file stale.
const comparable = text => text.replace(/"node": "[^"]*",\n "v8": "[^"]*",\n/, "");
const text = `${JSON.stringify(document, null, 1)}\n`;
if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(output, "utf8"); } catch { /* missing counts as stale */ }
  if (comparable(current.replace(/\r\n/g, "\n")) !== comparable(text)) {
    console.error("crates/b5-kernel/src/model/js-vectors.json is out of date. Run npx tsx tools/kernel-parity/js-vectors.mjs.");
    process.exit(1);
  }
  console.log(`JS vectors current: ${unary.length} unary, ${binary.length} binary`);
} else {
  writeFileSync(output, text);
  console.log(`${unary.length} unary, ${binary.length} binary, ${strings.length} strings, ${sorts.length} sorts, ${collations.length} collations, ${keys.length} keys, ${hashes.length} hashes -> ${output}`);
}
