// TypeScript harness for engine case files (docs/conformance-cases-plan.md). Runs one case test's
// steps against the TypeScript engine and reports each expectation. The vocabulary is defined in
// packages/rules-fixtures/cases/VOCABULARY.md; every op here must be listed there.
import { createHash } from "node:crypto";
import { vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import * as kernel from "@b5/engine-kernel";
import { Engine, type CardInstance } from "@b5/engine-kernel";
import type { CardDefinition, CommandResult, MatchCommand, SeatObservation, ZoneName } from "@b5/rules-api";
import { injectCard } from "../../packages/rules-fixtures/src/card-matrix/inject";

import { expandCaseTemplates } from "./matrix-templates";

export const CASES_DIR = fileURLToPath(new URL("../../packages/rules-fixtures/cases/", import.meta.url));

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Step = { op: string; [key: string]: Json };
export type CaseTest = { name: string; steps: Step[]; notes?: string[] };
export type CaseFile = { schema: string; source: string; tests: CaseTest[]; outOfScope?: Array<{ name: string; reason: string }> };
export type Base = {
  name: string; skipCommands: number; discardedEngines?: number; bindings: Record<string, unknown>;
  catalogPatches: Record<string, CardDefinition | null>; state: kernel.MatchState;
};

export type Outcome = { step: number; op: string; ok: boolean; detail?: string };
export type RunResult = { expectations: Outcome[]; error?: { step: number; op: string; message: string } };

/** Root cases and the generated matrix files share the same runners and base index. */
export function caseFiles(): string[] {
  const jsonFiles = (path: string) => readdirSync(path, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".json")).map(entry => entry.name);
  const matrix = join(CASES_DIR, "matrix");
  return [...jsonFiles(CASES_DIR), ...(existsSync(matrix) ? jsonFiles(matrix).map(name => "matrix/" + name) : [])].sort();
}

export const readCase = (file: string): CaseFile => expandCaseTemplates(JSON.parse(readFileSync(file, "utf8")), file);

/** A base reference: a named builder (`base`) or a fixture function and its arguments (`fixture`, `args`). */
export type BaseRef = { base?: string; fixture?: string; args?: Json[] };
export const baseRef = (step: Step): BaseRef => ({
  ...(typeof step.base === "string" ? { base: step.base } : {}),
  ...(typeof step.fixture === "string" ? { fixture: step.fixture, args: Array.isArray(step.args) ? step.args : [] } : {}),
});
/** The base file for a reference, relative to `cases/bases`. Fixture bases are keyed by a hash of their arguments. */
export function basePath(ref: BaseRef): string {
  if (ref.base) return `${ref.base}.json`;
  const [module, fn] = (ref.fixture ?? "").split("#");
  if (!/^[a-z0-9/-]+$/.test(module ?? "") || !/^\w+$/.test(fn ?? "")) throw new Error(`bad fixture reference ${ref.fixture}; use "<module>#<function>"`);
  const hash = createHash("sha256").update(JSON.stringify(ref.args ?? [])).digest("hex").slice(0, 16);
  return `fixture/${module}/${fn}/${hash}.json`;
}
const bases = new Map<string, Base>();
export const readBase = (ref: BaseRef): Base => {
  const path = basePath(ref);
  let base = bases.get(path);
  if (!base) {
    let text: string;
    try { text = readFileSync(join(CASES_DIR, "bases", path), "utf8"); } catch { throw new Error(`no base file for ${JSON.stringify(ref)}; run npm run cases:bases`); }
    bases.set(path, (base = JSON.parse(text) as Base));
  }
  return base;
};

/** Modules `call` may reach by `<module>.<function>`: engine-kernel source files, loaded by `prepare`. */
const modules = new Map<string, Record<string, unknown>>();
/** Load the modules a case file's `call` and `scope` steps name. Run before `runTest`. */
export async function prepare(cases: CaseFile): Promise<void> {
  for (const test of cases.tests) for (const step of flatSteps(test.steps)) {
    const spied = (step.op === "spy" || step.op === "unspy") && typeof step.module === "string" ? step.module : undefined;
    if (spied === undefined && ((step.op !== "call" && step.op !== "scope") || typeof step.function !== "string" || !step.function.includes("."))) continue;
    const module = spied ?? String(step.function).slice(0, String(step.function).lastIndexOf("."));
    if (modules.has(module)) continue;
    if (!/^[a-z0-9-]+$/.test(module)) throw new Error(`bad module name ${module}`);
    // `card-behaviors.<function>`: the rule-content package (`getBehavior`); otherwise an engine-kernel source file.
    modules.set(module, (module === "card-behaviors"
      ? await import("@b5/card-behaviors")
      : await import(`../../packages/engine-kernel/src/${module}`)) as Record<string, unknown>);
  }
}
const callable = (name: string): unknown => {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return (kernel as unknown as Record<string, unknown>)[name];
  const module = modules.get(name.slice(0, dot));
  if (!module) throw new Error(`module ${name.slice(0, dot)} not loaded; call prepare() first`);
  return module[name.slice(dot + 1)];
};

/** Paths: `state.a.b`, `x[3]`, `x[-1]`, `x[key=value]` (first element whose key equals value), roots
 * `state`, `result` (last command result), `view.<seat>` (engine.project(seat)), `catalog.<id>`, `$name`. */
const segments = (path: string): string[] => {
  const out: string[] = [];
  // A `${x.a}` reference is one piece of a segment: its dots do not split the path.
  for (const match of path.matchAll(/((?:\$\{[^}]*\}|[^.[\]])+)|\[([^\]]*)\]/g)) out.push(match[1] !== undefined ? match[1] : `[${match[2]}]`);
  return out;
};
const plain = (value: unknown): unknown => {
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, entry]) => [key, plain(entry)]));
  if (value instanceof Set) return [...value].map(plain);
  return value;
};
// Conditions `key=value` (equal as strings) or `key~=text` (contains), joined by `&`. A key may be
// nested (`a.b`); `@` is the element itself (arrays of strings).
const filterMatcher = (conditions: string) => {
  const groups = conditions.split("||").map(filterConjunction);
  return (item: unknown) => groups.some(matches => matches(item));
};

const filterConjunction = (conditions: string) => {
  const parsed = conditions.split("&").map(condition => {
    // `key in a,b` (or a JSON list, as Rust interpolates one): the key equals one of the listed values.
    // `key !in a,b`: it equals none of them (a missing key counts as not listed).
    const among = / (!?)in (.*)$/.exec(condition);
    if (among) {
      const key = condition.slice(0, among.index), list = among[2].startsWith("[") ? (JSON.parse(among[2]) as unknown[]).map(String) : among[2].split(",");
      return { keys: key === "@" ? [] : key.split("."), wanted: "", contains: among[1] === "!" ? "!in" : "", list, truthy: false };
    }
    const at = condition.indexOf("=");
    // `key>n` / `key<n`: a number field compared with a number (`row.sequence > accepted`).
    const compared = at < 0 ? /^([^<>]+)([<>])(.+)$/.exec(condition) : null;
    if (compared) return { keys: compared[1] === "@" ? [] : compared[1].split("."), wanted: compared[3], contains: compared[2], list: undefined as string[] | undefined, truthy: false };
    // A bare key checks truthiness. A leading ! matches a falsy or missing field.
    if (at < 0 && condition.startsWith("!")) return { keys: condition.slice(1).split("."), wanted: "", contains: "!", list: undefined as string[] | undefined, truthy: true };
    if (at < 0) return { keys: condition === "@" ? [] : condition.split("."), wanted: "", contains: "", list: undefined as string[] | undefined, truthy: true };
    // `~=` contains, `^=` starts with, `$=` ends with (`options[*id^=support:]`).
    const contains = "~^$".includes(condition[at - 1] ?? "") ? condition[at - 1] : "";
    const key = condition.slice(0, contains ? at - 1 : at);
    return { keys: key === "@" ? [] : key.split("."), wanted: condition.slice(at + 1), contains, list: undefined as string[] | undefined, truthy: false };
  });
  return (item: unknown) => item !== null && item !== undefined && parsed.every(({ keys, wanted, contains, list, truthy }) => {
    let found: unknown = item;
    for (const key of keys) found = found && typeof found === "object" ? (found as Record<string, unknown>)[key] : undefined;
    if (truthy) return contains === "!" ? !found : Boolean(found);
    if (list && contains === "!in") return found === undefined || found === null || !list.includes(String(found));
    if (found === undefined || found === null) return false;
    if (list) return list.includes(String(found));
    if (contains === ">" || contains === "<") {
      // Numeric text (option IDs such as "3") compares as its number.
      const number = typeof found === "number" ? found : typeof found === "string" && found.trim() !== "" && !Number.isNaN(Number(found)) ? Number(found) : undefined;
      return number !== undefined && (contains === ">" ? number > Number(wanted) : number < Number(wanted));
    }
    const text = String(found);
    return contains === "~" ? text.includes(wanted) : contains === "^" ? text.startsWith(wanted) : contains === "$" ? text.endsWith(wanted) : text === wanted;
  });
};
const descend = (value: unknown, segment: string): unknown => {
  value = plain(value);
  if (value === null || value === undefined) return undefined;
  // `$map:<field>`: that field of every element (`options.map(o => o.id)`).
  if (segment.startsWith("$map:")) {
    // `>` also separates keys, since the path itself splits at dots: `$map:cases>0>definitionId`, `$map:seats>length`.
    const keys = segment.slice(5).split(/[.>]/);
    return Array.isArray(value) ? value.map(item => keys.reduce((found: unknown, key) => found && typeof found === "object" ? (found as Record<string, unknown>)[key] : undefined, item)) : undefined;
  }
  // `$indexOf:<value>`: the position of that element in an array (-1 when absent), for order checks.
  if (segment.startsWith("$indexOf:")) return Array.isArray(value) ? value.findIndex(item => String(item) === segment.slice(9)) : undefined;
  // `$values`: an object's values (`Object.values(x)`).
  if (segment === "$values") return typeof value === "object" ? Object.values(value as object) : undefined;
  // `$min` / `$max`: the least / greatest of an array's numbers or an object's values (`Math.min(...x)`).
  if (segment === "$min" || segment === "$max") return value && typeof value === "object" ? (segment === "$min" ? Math.min : Math.max)(...(Object.values(value as object) as number[])) : undefined;
  // `$sum`: the sum of an array's elements or an object's values (`Object.values(x).reduce((n, v) => n + v, 0)`).
  if (segment === "$sum") return value && typeof value === "object" ? (Object.values(value as object) as number[]).reduce((n, v) => n + v, 0) : undefined;
  // `$size`: an array's length or an object's key count. `$from:<n>`: an array from index n (`slice(n)`).
  // `$values`: an object's values (`Object.values(x)`).
  if (segment === "$values") return typeof value === "object" ? Object.values(value as object) : undefined;
  // `$keys`: an object's keys (`Object.keys(x)`).
  if (segment === "$keys") return typeof value === "object" && !Array.isArray(value) ? Object.keys(value as object) : undefined;
  // `$sorted`: a sorted copy of an array (`[...x].sort()`, JavaScript's default text order).
  // `$pick:a,b`: each element reduced to those fields (`xs.map(({a, b}) => ({a, b}))`); missing fields stay missing.
  if (segment.startsWith("$pick:")) {
    const keys = segment.slice(6).split(",");
    return Array.isArray(value) ? value.map(item => item && typeof item === "object" ? Object.fromEntries(keys.filter(key => key in (item as object)).map(key => [key, (item as Record<string, unknown>)[key]])) : item) : undefined;
  }
  // `$slice:a,b`: `x.slice(a, b)` of an array or string (b optional).
  if (segment.startsWith("$slice:")) {
    const [start, end] = segment.slice(7).split(",").map(part => part === "" ? undefined : Number(part));
    return Array.isArray(value) || typeof value === "string" ? value.slice(start, end) : undefined;
  }
  // `$split:<text>`: a string split on that text (`s.split(text)`), for occurrence counts.
  if (segment.startsWith("$split:")) return typeof value === "string" ? value.split(segment.slice(7)) : undefined;
  // `$reversed`: a reversed copy of an array (`[...x].reverse()`).
  if (segment === "$reversed") return Array.isArray(value) ? [...value].reverse() : undefined;
  if (segment === "$sorted") return Array.isArray(value) ? [...value].sort() : undefined;
  // `$duplicates`: the elements that occur more than once (`new Set(xs).size === xs.length` is `length: 0` on it).
  if (segment === "$duplicates") return Array.isArray(value) ? value.filter((item, index) => value.findIndex(other => deepEqual(other, item)) !== index) : undefined;
  if (segment === "$size") return Array.isArray(value) ? value.length : typeof value === "object" ? Object.keys(value as object).length : undefined;
  if (segment.startsWith("$from:")) return Array.isArray(value) ? value.slice(Number(segment.slice(6))) : undefined;
  // `$json`: the value's JSON text (`JSON.stringify(x)`), for `contains` / `notContains`.
  if (segment === "$json") return JSON.stringify(value);
  // `$sum:<field>`: the sum of that numeric field over an array (missing fields count 0).
  if (segment.startsWith("$sum:")) {
    const field = segment.slice(5);
    return Array.isArray(value) ? value.reduce((total: number, item) => total + Number((item as Record<string, unknown>)?.[field] ?? 0), 0) : undefined;
  }
  // `["key.with.dots"]`: an object key written whole.
  if (segment.startsWith("[\"") && segment.endsWith("\"]")) return (value as Record<string, unknown>)[segment.slice(2, -2)];
  if (segment.startsWith("[")) {
    const inner = segment.slice(1, -1);
    // A filter on an object (a record such as `state.instances`) searches its values.
    if (!Array.isArray(value) && typeof value === "object" && !/^-?\d+$/.test(inner)) value = Object.values(value as object);
    if (!Array.isArray(value)) return undefined;
    if (/^-?\d+$/.test(inner)) return value.at(Number(inner));
    // `[k=v&k2=v2]`: the first element matching every condition; `[*…]`: all of them (an array).
    // A key may be nested (`behaviorRefsByRuleset.published-original-v1`).
    const all = inner.startsWith("*");
    const matches = filterMatcher(all ? inner.slice(1) : inner);
    return all ? value.filter(matches) : value.find(matches);
  }
  return (value as Record<string, unknown>)[segment];
};

class Run {
  engine!: Engine;
  engines = new Map<string, Engine>();
  bindings = new Map<string, unknown>();
  saved = new Map<string, kernel.MatchState>();
  /** Named computer seat controllers (`agent` `create`); they keep their state (a random seed, a script position). */
  agents = new Map<string, kernel.SyncDecisionAgent>();
  result: CommandResult | undefined;
  commandSerial = 0;

  /** Split first, then fill `${name}` references in each segment, so values with dots stay one key. */
  segments(path: string): string[] {
    return segments(path).map(segment => segment.replace(/\$\{([^}]+)\}/g, (_, name: string) => this.interpolated(name)));
  }

  /** A `${name}` inside a path or string. Nothing there is an error, so a check never passes on "undefined". */
  interpolated(name: string): string {
    const value = this.value(`$${name}`);
    if (value === undefined || value === null) throw new Error(`\${${name}} holds nothing (bound to a missing value?)`);
    return String(value);
  }

  value(path: string): unknown {
    harnessReads++;
    try { return this.readValue(path); } finally { harnessReads--; }
  }

  private readValue(path: string): unknown {
    const [root, ...rest] = /^\$[^.[]+$/.test(path) ? [path] : this.segments(path);
    let value: unknown;
    if (root === "state") value = this.engine.state;
    else if (root === "result") value = this.result;
    // The engine object itself, for fields that are not state (`discardOrigins`, `discardBatch`).
    else if (root === "engine") value = this.engine;
    else if (root === "view") { value = this.engine.project(rest.shift() ?? ""); }
    else if (root === "catalog" || root === "referenceCatalog") {
      const catalog = root === "referenceCatalog" ? catalogMap() : this.catalog();
      const first = rest[0] ?? "";
      const quoted = first.startsWith("[\"") && first.endsWith("\"]");
      if (first.startsWith("[") && !quoted) value = [...catalog.values()];
      else { rest.shift(); value = catalog.get(quoted ? first.slice(2, -2) : first); }
    }
    else if (root.startsWith("$")) {
      if (!this.bindings.has(root.slice(1))) throw new Error(`unbound name ${root}`);
      value = this.bindings.get(root.slice(1));
    } else throw new Error(`unknown path root ${root}`);
    for (const segment of rest) value = descend(value, segment);
    return plain(value);
  }

  /** `${name}` and `${name.path}` inside strings; a string that is only a reference keeps the value's type. */
  substitute(value: Json): unknown {
    // `{"$number": "NaN" | "Infinity" | "-Infinity"}`: numbers JSON cannot hold.
    if (value && typeof value === "object" && !Array.isArray(value) && typeof value.$number === "string" && Object.keys(value).length === 1) return Number(value.$number);
    // `{"$add": [a, b, …]}` / `{"$mul": [a, b, …]}`: arithmetic on bound reads (`before + 2`);
    // `{"$floorDiv": [a, b]}` / `{"$ceilDiv": [a, b]}`: `Math.floor(a / b)` / `Math.ceil(a / b)`.
    for (const op of ["$add", "$mul", "$min", "$max", "$floorDiv", "$ceilDiv"] as const) {
      if (value && typeof value === "object" && !Array.isArray(value) && Array.isArray(value[op]) && Object.keys(value).length === 1) {
        const terms = (value[op] as Json[]).map(term => Number(this.substitute(term)));
        if (op === "$floorDiv" || op === "$ceilDiv") return (op === "$floorDiv" ? Math.floor : Math.ceil)(terms[0] / terms[1]);
        return op === "$add" ? terms.reduce((a, b) => a + b, 0) : op === "$mul" ? terms.reduce((a, b) => a * b, 1) : op === "$min" ? Math.min(...terms) : Math.max(...terms);
      }
    }
    // `{"$in": [value, list]}`: whether the list holds the value (compared as strings).
    if (value && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.$in) && Object.keys(value).length === 1) {
      const [needle, list] = (value.$in as Json[]).map(term => this.substitute(term));
      if (!Array.isArray(list)) throw new Error("$in: the second term is not a list");
      return list.map(String).includes(String(needle));
    }
    // `{"$undefined": true}`: JavaScript's undefined (an argument, or a Set/array member to look for).
    if (value && typeof value === "object" && !Array.isArray(value) && value.$undefined === true && Object.keys(value).length === 1) return undefined;
    if (value && typeof value === "object" && !Array.isArray(value) && typeof value.$deck === "string" && Object.keys(value).length === 1) {
      return starterDeck(String(this.substitute(value.$deck)));
    }
    if (typeof value === "string") {
      const whole = /^\$\{([^}]+)\}$/.exec(value);
      // A copy, so a pushed or assigned value never aliases the binding.
      if (whole) return structuredClone(this.value(`$${whole[1]}`));
      return value.replace(/\$\{([^}]+)\}/g, (_, name: string) => this.interpolated(name));
    }
    if (Array.isArray(value)) return value.map(item => this.substitute(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.substitute(item)]));
    return value;
  }

  /**
   * An argument for `invoke` or `call`: `{"$ref": path}` the live object at a state path (for methods
   * that change their argument), `{"$path": path}` a copy of any path's value, `{"$set": [...]}` a Set,
   * `{"$invoke": {"method", "args"}}` the live result of an engine method; anything else as written.
   */
  argument(arg: Json): unknown {
    if (Array.isArray(arg)) return arg.map(item => this.argument(item));
    if (arg && typeof arg === "object" && !Array.isArray(arg)) {
      const special = ["$undefined", "$not", "$ref", "$path", "$jsonCopy", "$set", "$engine", "$card", "$catalog", "$catalogValues", "$invoke", "$deck", "$number", "$add", "$mul", "$min", "$max", "$floorDiv", "$ceilDiv", "$in", "$out", "$fn", "$newMap", "$and", "$or", "$record", "$catalogCopy", "$partial"];
      // An ordinary object: its fields are arguments too, so a `$ref` inside it stays live.
      if (!Object.keys(arg).some(key => special.includes(key))) return Object.fromEntries(Object.entries(arg).map(([key, item]) => [key, this.argument(item)]));
      if (typeof arg.$ref === "string") return this.rawValue(this.segments(arg.$ref));
      // `{"$out": name}`: a new array the callee fills (an out-parameter), bound as `name`.
      if (typeof arg.$out === "string") { const out: unknown[] = []; this.bindings.set(arg.$out, out); return out; }
      // `{"$fn": <argument>}`: a callback that evaluates that argument each time it is called. With
      // `"param": "card"` its first argument is bound as `card` first (a predicate such as `card => …`).
      // `{"$not": <argument>}`: the negation of an argument (`card => !engine.hostTextBlanked(card)`).
      if (arg.$not !== undefined) return !this.argument(arg.$not as Json);
      if (arg.$undefined === true) return undefined;
      if (arg.$fn !== undefined) {
        const body = arg.$fn as Json, param = typeof arg.param === "string" ? arg.param : undefined;
        return (value?: unknown) => { if (param) this.bindings.set(param, cloneOrKeep(plain(value))); return this.argument(body); };
      }
      if (arg.$newMap === true) return new Map();
      // `{"$and": [a, b]}` / `{"$or": [a, b]}`: `a && b` / `a || b` over arguments (inside a `$fn` predicate).
      if (Array.isArray(arg.$and)) return (arg.$and as Json[]).every(item => Boolean(this.argument(item)));
      if (Array.isArray(arg.$or)) return (arg.$or as Json[]).some(item => Boolean(this.argument(item)));
      // `{"$partial": [value, expected]}`: whether the value matches `expected` as an `equals`-free partial match (matchers allowed).
      if (Array.isArray(arg.$partial) && arg.$partial.length === 2) return partial(this.argument((arg.$partial as Json[])[0]), (arg.$partial as Json[])[1]);
      // `{"$record": name}`: a callback that appends each call's arguments to the list bound as `name`.
      if (typeof arg.$record === "string") {
        const calls: unknown[] = [];
        this.bindings.set(arg.$record, calls);
        return (...values: unknown[]) => { calls.push(cloneOrKeep(plain(values))); };
      }
      // `{"$catalogCopy": {"set": {"<id>": <definition>}}}`: `new Map(catalog)` with those definitions replaced.
      if (arg.$catalogCopy && typeof arg.$catalogCopy === "object" && !Array.isArray(arg.$catalogCopy)) {
        const copy = new Map(this.catalog());
        const replaced = ((arg.$catalogCopy as { set?: Record<string, Json> }).set ?? {});
        for (const [id, definition] of Object.entries(replaced)) copy.set(String(this.substitute(id)), this.argument(definition) as CardDefinition);
        return copy;
      }
      if (typeof arg.$path === "string") return structuredClone(this.value(arg.$path));
      // `JSON.parse(JSON.stringify(x))` in the original: functions and undefined fields drop out.
      if (typeof arg.$jsonCopy === "string") return JSON.parse(JSON.stringify(this.value(arg.$jsonCopy)) ?? "null");
      if (Array.isArray(arg.$set) || typeof arg.$set === "string") return new Set(this.substitute(arg.$set) as unknown[]);
      if (arg.$engine === true) return this.engine;
      if (typeof arg.$card === "string") {
        const card = this.catalog().get(String(this.substitute(arg.$card)));
        if (!card) throw new Error(`no card ${String(arg.$card)}`);
        return card;
      }
      if (arg.$catalog === true) return this.catalog();
      if (arg.$catalogValues === true) return this.catalog().values();
      if (arg.$invoke && typeof arg.$invoke === "object" && !Array.isArray(arg.$invoke)) {
        const { method, args, path } = arg.$invoke as { method: string; args?: Json[]; path?: string };
        const engine = this.engine as unknown as Record<string, (...a: unknown[]) => unknown>;
        if (typeof engine[method] !== "function") throw new Error(`no engine method ${method}`);
        const result = engine[method].apply(this.engine, (args ?? []).map(item => this.argument(item)));
        // `path`: one part of the result (`behavior(x)?.agenda?.major` is `"path": "agenda.major"`).
        return path === undefined ? result : this.segments(path).reduce(descend, result);
      }
    }
    return this.substitute(arg);
  }

  catalog(): Map<string, CardDefinition> {
    return (this.engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog;
  }

  parentOf(path: string): { parent: Record<string, unknown> | unknown[]; key: string | number } {
    const all = this.segments(path);
    const last = all.pop() ?? "";
    const parent = this.rawValue(all) as Record<string, unknown> | unknown[];
    if (!parent || typeof parent !== "object") throw new Error(`no object at ${all.join(".")}`);
    if (last.startsWith("[\"") && last.endsWith("\"]")) return { parent, key: last.slice(2, -2) };
    if (last.startsWith("[")) {
      const inner = last.slice(1, -1);
      if (!Array.isArray(parent)) throw new Error(`cannot assign ${last}`);
      // `[k=v]`: the first matching element's index.
      const numeric = /^-?\d+$/.test(inner);
      const index = numeric ? Number(inner) : parent.findIndex(filterMatcher(inner));
      if (!numeric && index === -1) throw new Error(`no element matches ${last}`);
      return { parent, key: index < 0 ? parent.length + index : index };
    }
    return { parent, key: last };
  }

  /** Like value() but without converting Maps, for writes. Only `state`, `catalog` and `$` roots. */
  rawValue(all: string[]): unknown {
    const [root, ...rest] = all;
    let value: unknown = root === "state" ? this.engine.state : root === "catalog" ? undefined : root?.startsWith("$") ? this.bindings.get(root.slice(1)) : undefined;
    if (root === "catalog") value = this.catalog().get(rest.shift() ?? "");
    if (value === undefined) throw new Error(`cannot write under ${root}`);
    for (const segment of rest) value = descend(value, segment);
    return value;
  }

  /** `id` is the step's `commandId`, for tests whose outcome depends on it (the same ID on two engines). */
  command(actor: string, kind: string, args: Record<string, unknown>, id?: unknown): CommandResult {
    this.commandSerial += 1;
    return this.engine.apply(actor, {
      matchId: this.engine.state.matchId, commandId: id === undefined ? `case-${this.commandSerial}` : String(id),
      expectedVersion: this.engine.state.version, kind, args,
    });
  }
}

const fail = (message: string): never => { throw new Error(message); };
/** A copy of a result, or the result itself when it holds functions (`$jsonCopy` then reads it as JSON). */
const cloneOrKeep = (value: unknown): unknown => { try { return structuredClone(value); } catch { return value; } };
const str = (value: unknown, name: string): string => typeof value === "string" ? value : fail(`${name} must be a string`);

function newEngineFromBase(run: Run, ref: BaseRef): Engine {
  const base = readBase(ref);
  const name = JSON.stringify(ref);
  const catalog = catalogMap();
  for (const [id, definition] of Object.entries(base.catalogPatches)) {
    if (definition === null) catalog.delete(id); else catalog.set(id, structuredClone(definition));
  }
  const state = structuredClone(base.state);
  const engine = new Engine(state.matchId, state.manifest, [], 1, { catalog }, state);
  if (JSON.stringify(engine.state) !== JSON.stringify(base.state)) fail(`base ${name}: loading changed the state; regenerate the base`);
  for (const [key, value] of Object.entries(base.bindings)) run.bindings.set(key, structuredClone(value));
  return engine;
}

const deepEqual = (left: unknown, right: unknown): boolean => JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sorted(item)]));
  return value;
};
/** toMatchObject: every key of `expected` matches, recursively; arrays element by element. */
const partial = (actual: unknown, expected: unknown): boolean => {
  // Matchers inside expected values: `{"$includes": "x"}` (a string containing x), `{"$matches": "re"}`.
  if (expected && typeof expected === "object" && !Array.isArray(expected)) {
    const matcher = expected as { $includes?: unknown; $matches?: unknown; $some?: unknown; $none?: unknown; $every?: unknown; $absent?: unknown; $length?: unknown; $gt?: unknown; $lt?: unknown };
    // `{"$all": [a, b]}`: the value matches every listed expectation (two `$some`s on one list).
    const all = (expected as { $all?: unknown }).$all;
    if (Array.isArray(all)) return all.every(item => partial(actual, item));
    if (typeof matcher.$includes === "string") return typeof actual === "string" && actual.includes(matcher.$includes);
    if (typeof matcher.$matches === "string") return typeof actual === "string" && new RegExp(matcher.$matches).test(actual);
    // `{"$some": x}`: an array with an element matching x (a nested `.some(...)`).
    // `{"$length": n}`: an array or string of that length.
    if (typeof matcher.$length === "number") return (Array.isArray(actual) || typeof actual === "string") && actual.length === matcher.$length;
    // `{"$absent": true}`: the field is missing (`=== undefined`).
    // `{"$gt": n}` / `{"$lt": n}`: a number above / below n (`t.amount > 0` inside a `some`).
    if (typeof matcher.$gt === "number") return typeof actual === "number" && actual > matcher.$gt;
    if (typeof matcher.$lt === "number") return typeof actual === "number" && actual < matcher.$lt;
    if (matcher.$absent === true) return actual === undefined;
    // `{"$absent": false}`: the field is present (`!== undefined`).
    if (matcher.$absent === false) return actual !== undefined;
    if ("$some" in matcher) return Array.isArray(actual) && actual.some(item => partial(item, matcher.$some));
    // `{"$every": x}`: an array whose every element matches x (a nested `.every(...)`).
    if ("$every" in matcher) return Array.isArray(actual) && actual.every(item => partial(item, matcher.$every));
    // `{"$none": x}`: an array with no element matching x (a missing list has none either).
    if ("$none" in matcher) return actual === undefined || Array.isArray(actual) && !actual.some(item => partial(item, matcher.$none));
  }
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((item, index) => partial(actual[index], item));
  // `{"$eqField": "other"}` / `{"$atLeastField": "other"}`: the field equals / is at least a sibling field of the same element.
  if (expected && typeof expected === "object") return !!actual && typeof actual === "object" && Object.entries(expected).every(([key, item]) => {
    const own = actual as Record<string, unknown>;
    const sibling = item && typeof item === "object" && !Array.isArray(item) ? item as { $eqField?: unknown; $atLeastField?: unknown; $ltField?: unknown } : undefined;
    if (typeof sibling?.$eqField === "string") return deepEqual(own[key], own[sibling.$eqField]);
    if (typeof sibling?.$atLeastField === "string") return typeof own[key] === "number" && typeof own[sibling.$atLeastField] === "number" && (own[key] as number) >= (own[sibling.$atLeastField] as number);
    // `{"$ltField": "other"}`: the field is strictly below a sibling field.
    if (typeof sibling?.$ltField === "string") return typeof own[key] === "number" && typeof own[sibling.$ltField] === "number" && (own[key] as number) < (own[sibling.$ltField] as number);
    return partial(own[key], item);
  });
  return deepEqual(actual, expected);
};
/** Module exports wrapped by `spy` (`stats.currentAbility`), with how to restore each. */
const moduleSpies = new Map<string, () => void>();
/** The unwrapped methods of active spies, for `invoke` with `original: true` (an oracle bound before the spy). */
const spyOriginals = new Map<string, (...args: unknown[]) => unknown>();
/** Nonzero while the harness itself reads a path, so `watch` counts only the engine's reads. */
let harnessReads = 0;
/** The object a `spy` wraps: the engine (default), or `"object": "performance"` for the clock (`vi.spyOn(performance, "now")`). */
const spyTarget = (run: { engine: unknown }, step: Record<string, unknown>): Record<string, unknown> => {
  // `"module": "stats"`: an engine-kernel module export (`vi.spyOn(stats, "currentAbility")`), which the engine's own calls go through.
  if (typeof step.module === "string") { const module = modules.get(step.module); return module ?? fail(`spy: module ${step.module} not loaded`); }
  if (step.object === undefined || step.object === "engine") return run.engine as unknown as Record<string, unknown>;
  if (step.object === "performance") return performance as unknown as Record<string, unknown>;
  // `"object": "prototype"`: `Engine.prototype`, so engines a helper builds later are wrapped too.
  if (step.object === "prototype") return Engine.prototype as unknown as Record<string, unknown>;
  return fail(`spy: unknown object ${String(step.object)}`);
};
const show = (value: unknown) => (JSON.stringify(value) ?? "undefined").slice(0, 200);

/** The expectation kinds of an `expect` step, in the order checked. Exactly one per step. */
export const EXPECTATION_KINDS = ["equals", "notEquals", "partial", "contains", "notContains", "length", "some", "none", "absent", "defined", "closeTo", "matches", "notMatches", "greaterThan", "lessThan", "atLeast", "atMost", "noKey", "every", "typeOf"] as const;

/** True when some object at any depth of `value` has `key`. */
const hasKeyDeep = (value: unknown, key: string): boolean => {
  if (Array.isArray(value)) return value.some(item => hasKeyDeep(item, key));
  if (value && typeof value === "object") return (Object.hasOwn(value, key) && (value as Record<string, unknown>)[key] !== undefined) || Object.values(value).some(item => hasKeyDeep(item, key));
  return false;
};

function check(run: Run, step: Step): string | undefined {
  // `anyOf`: a list of expectations (each with its own path); passes when one does (the original's `a || b`).
  if (step.anyOf !== undefined) {
    if (!Array.isArray(step.anyOf) || step.anyOf.length < 2) return "anyOf needs a list of at least two expectations";
    const details = (step.anyOf as Step[]).map(inner => check(run, inner));
    // Gate 3's mutation of an `anyOf` is its exact negation: no alternative may pass.
    if (step.negated === true) return details.every(detail => detail) ? undefined : "an alternative passed";
    return details.some(detail => !detail) ? undefined : `no alternative passed: ${details.join("; ")}`;
  }
  // `default`: the value to check when the path holds nothing (the original's `?? value`).
  const found = run.value(str(step.path, "path"));
  const actual = found === undefined && "default" in step ? step.default : found;
  const kinds = EXPECTATION_KINDS.filter(kind => kind in step);
  if (kinds.length !== 1) return `expect needs exactly one of ${EXPECTATION_KINDS.join(", ")}`;
  const kind = kinds[0];
  const expected = run.substitute(step[kind]);
  const got = `got ${show(actual)}`;
  switch (kind) {
    case "equals": return deepEqual(actual, expected) ? undefined : `expected ${show(expected)}, ${got}`;
    // As vitest's `not.toEqual`: a missing value is also "not equal".
    case "notEquals": return !deepEqual(actual, expected) ? undefined : `expected a value other than ${show(expected)}, ${got}`;
    case "partial": return partial(actual, expected) ? undefined : `expected to match ${show(expected)}, ${got}`;
    case "contains":
      if (typeof actual === "string") return actual.includes(String(expected)) ? undefined : `expected to contain ${show(expected)}, ${got}`;
      return Array.isArray(actual) && actual.some(item => deepEqual(item, expected)) ? undefined : `expected to contain ${show(expected)}, ${got}`;
    case "notContains":
      if (typeof actual === "string") return !actual.includes(String(expected)) ? undefined : `expected not to contain ${show(expected)}, ${got}`;
      return Array.isArray(actual) && !actual.some(item => deepEqual(item, expected)) ? undefined : `expected not to contain ${show(expected)}, ${got}`;
    case "length": return (actual as { length?: unknown })?.length === expected ? undefined : `expected length ${show(expected)}, ${got}`;
    case "some": return Array.isArray(actual) && actual.some(item => partial(item, expected)) ? undefined : `expected an element matching ${show(expected)}, ${got}`;
    // As `(list?.some(...) ?? false)` being false: a missing list has no matching element.
    case "none": return actual === undefined || Array.isArray(actual) && !actual.some(item => partial(item, expected)) ? undefined : `expected no element matching ${show(expected)}, ${got}`;
    case "every": return Array.isArray(actual) && actual.every(item => partial(item, expected)) ? undefined : `expected every element to match ${show(expected)}, ${got}`;
    // `"finite"`: `Number.isFinite(x)`.
    case "typeOf": return (expected === "finite" ? Number.isFinite(actual) : typeof actual === expected) ? undefined : `expected typeof ${show(expected)}, ${got}`;
    case "absent": return actual === undefined || (expected === "null-or-missing" && actual === null) ? undefined : `expected absent, ${got}`;
    case "defined": return actual !== undefined && actual !== null ? undefined : `expected a value, ${got}`;
    case "closeTo": {
      const digits = typeof step.digits === "number" ? step.digits : 2;
      return typeof actual === "number" && Math.abs(actual - Number(expected)) < 10 ** -digits / 2 ? undefined : `expected ${show(expected)} to ${digits} digits, ${got}`;
    }
    case "notMatches": return typeof actual === "string" && !new RegExp(String(expected), String(step.flags ?? "")).test(actual) ? undefined : `expected not to match /${String(expected)}/, ${got}`;
    case "matches": return typeof actual === "string" && new RegExp(String(expected), String(step.flags ?? "")).test(actual) ? undefined : `expected to match /${String(expected)}/, ${got}`;
    case "greaterThan": return typeof actual === "number" && actual > Number(expected) ? undefined : `expected > ${show(expected)}, ${got}`;
    case "lessThan": return typeof actual === "number" && actual < Number(expected) ? undefined : `expected < ${show(expected)}, ${got}`;
    case "atLeast": return typeof actual === "number" && actual >= Number(expected) ? undefined : `expected >= ${show(expected)}, ${got}`;
    case "atMost": return typeof actual === "number" && actual <= Number(expected) ? undefined : `expected <= ${show(expected)}, ${got}`;
    case "noKey": return actual !== undefined && !hasKeyDeep(actual, String(expected)) ? undefined : `expected no key ${show(expected)} at any depth, ${actual === undefined ? got : "found one"}`;
  }
}

// Every field a catalog definition has. A `set` or `merge` key outside it is a typo the engine would
// silently ignore (the Rust harness rejects it when it reads the definition).
let cardFields: Set<string> | undefined;
function checkCardFields(op: string, ...parts: unknown[]): void {
  cardFields ??= new Set([...catalogMap().values()].flatMap(definition => Object.keys(definition)));
  for (const part of parts) for (const key of Object.keys((part ?? {}) as object)) if (!cardFields.has(key)) fail(`${op}: no card field ${key}`);
}

/** Run one test. A failed expectation is reported and the run continues; a failed step stops it. */
/** `stopAtFailure`: stop after the first top-level step with a failed expectation (gate 3 needs nothing after it). */
export function runTest(test: CaseTest, onEngine?: (engine: Engine, skip: number, parent?: Engine, discarded?: number) => void, stopAtFailure = false, onStep?: (step: Step, engine: Engine, when: "before" | "after") => void): RunResult {
  const run = new Run();
  const expectations: Outcome[] = [];
  // Spies and watches still installed when the run ends (an error, or no `unspy`) are undone then, like `restoreMocks`.
  const undo: (() => void)[] = [];
  const setEngine = (engine: Engine, name = "main", skip = 0, parent?: Engine, discarded = 0) => { run.engine = engine; run.engines.set(name, engine); onEngine?.(engine, skip, parent, discarded); };
  // One step; `scope` runs its nested steps through this too, inside the callback it passes.
  const exec = (step: Step, index: number): void => {
      onStep?.(step, run.engine, "before");
      execStep(step, index);
      onStep?.(step, run.engine, "after");
  };
  const execStep = (step: Step, index: number): void => {
      const at = (key: string) => run.substitute(step[key] ?? null);
      // `each`: run the step once per element of that list (usually IDs), with the element bound as `item`.
      if (step.each !== undefined && (step.op === "expect" || step.throws !== undefined)) fail("`each` is for steps that change or read the board, not for expectations");
      const items = step.each === undefined ? [undefined] : run.value(str(step.each, "each"));
      if (!Array.isArray(items)) fail(`each: no list at ${String(step.each)}`);
      for (const item of items as unknown[]) {
      if (step.each !== undefined) run.bindings.set("item", structuredClone(item));
      switch (step.op) {
        case "base": { const ref = baseRef(step), base = readBase(ref); setEngine(newEngineFromBase(run, ref), typeof step.as === "string" ? step.as : "main", base.skipCommands, undefined, base.discardedEngines ?? 0); break; }
        case "use": {
          // A name from `base`/`restart` `as`, or `$name`: an engine a `call` with `live: true` returned (`sampleContinuation`).
          // `${e}` lets a `for` visit several engines (`for (const e of [s.engine, restored])`).
          const name = String(run.substitute(str(step.engine, "engine")));
          const engine = name.startsWith("$") ? run.bindings.get(name.slice(1)) : run.engines.get(name);
          if (!(engine instanceof Engine)) fail(`no engine ${name}`);
          run.engine = engine as Engine;
          break;
        }
        case "restart": {
          // `state`: start from a bound state instead (`new Engine(…, JSON.parse(saved))`).
          const snapshot = JSON.parse(JSON.stringify(step.state === undefined ? run.engine.snapshot() : at("state"))) as kernel.MatchState;
          const deps = (run.engine as unknown as { deps: ConstructorParameters<typeof Engine>[4] }).deps;
          setEngine(new Engine(snapshot.matchId, snapshot.manifest, [], 1, deps, snapshot), typeof step.as === "string" ? step.as : "main", 0, run.engine);
          break;
        }
        case "command": {
          run.result = run.command(str(at("actor"), "actor"), str(step.kind, "kind"), (at("args") ?? {}) as Record<string, unknown>, step.commandId === undefined ? undefined : at("commandId"));
          if (!run.result.ok && !step.allowError) fail(`command ${String(step.kind)} failed: ${run.result.error?.message}`);
          break;
        }
        case "choose": {
          const pending = run.engine.state.pending;
          if (!pending) fail("choose: nothing pending");
          const actor = step.actor === undefined ? pending!.chooserSeat : str(at("actor"), "actor");
          if (pending!.chooserSeat !== actor) fail(`choose: expected ${actor} to choose, pending ${pending!.chooserSeat}`);
          // A number (a bound index or `$add` result) is sent as its text, as the original's `String(n)`.
          const option = at("option");
          const options = step.options !== undefined ? at("options") as string[] : [typeof option === "number" ? String(option) : str(option, "option")];
          run.result = run.command(actor, "submitChoice", { decisionId: pending!.decisionId, optionIds: options }, step.commandId === undefined ? undefined : at("commandId"));
          if (!run.result.ok && !step.allowError) fail(`choose ${options.join(",")} failed: ${run.result.error?.message}`);
          break;
        }
        case "action": {
          // The fixtures' chooseAction: a one-option Action prompt, then its answer.
          const actor = str(at("actor"), "actor"), option = str(at("option"), "option");
          const prefix = step.prefix === undefined ? "wave-action" : str(at("prefix"), "prefix");
          // Helpers that also open the Action round for the actor: `phase` and `opportunitySeat: true`.
          if (step.phase !== undefined) run.engine.state.phase = str(at("phase"), "phase") as kernel.MatchState["phase"];
          if (step.opportunitySeat === true) (run.engine.state as unknown as { actionOpportunitySeat: string }).actionOpportunitySeat = actor;
          run.engine.state.pending = { decisionId: `${prefix}-${run.engine.state.nextSerial++}`, chooserSeat: actor, kind: "action", optional: false,
            visibility: "public", prompt: "Action", publicPrompt: "Action", options: [{ id: option, label: option }], min: 1, max: 1, resume: { flow: "action" } } as kernel.MatchState["pending"];
          run.result = run.command(actor, "submitChoice", { decisionId: run.engine.state.pending!.decisionId, optionIds: [option] }, step.commandId === undefined ? undefined : at("commandId"));
          if (!run.result.ok && !step.allowError) fail(`action ${option} failed: ${run.result.error?.message}`);
          break;
        }
        case "set": { const { parent, key } = run.parentOf(str(step.path, "path")); (parent as Record<string | number, unknown>)[key] = at("value"); break; }
        case "merge": Object.assign(run.rawValue(run.segments(str(step.path, "path"))) as object, at("value")); break;
        case "push": {
          // A missing array is created first, as the original's `x ??= []` does.
          const { parent, key } = run.parentOf(str(step.path, "path"));
          const holder = parent as Record<string | number, unknown>;
          if (holder[key] === undefined) holder[key] = [];
          const target = holder[key];
          if (!Array.isArray(target)) fail("push: not an array");
          const items = Array.isArray(step.value) ? at("value") as unknown[] : [at("value")];
          // `at`: insert at that index instead of appending (0 is the front, as `unshift`).
          if (typeof step.at === "number") (target as unknown[]).splice(step.at, 0, ...items);
          else (target as unknown[]).push(...items);
          break;
        }
        case "delete": { const { parent, key } = run.parentOf(str(step.path, "path")); if (Array.isArray(parent)) parent.splice(Number(key), 1); else delete (parent as Record<string, unknown>)[key]; break; }
        case "defineCard": {
          const from = step.from === undefined ? undefined : run.catalog().get(str(at("from"), "from"));
          if (step.from !== undefined && !from) fail(`defineCard: no card ${String(step.from)}`);
          const id = str(at("id"), "id");
          checkCardFields("defineCard", at("set"));
          run.catalog().set(id, { ...(from ?? {}), ...(at("set") as object ?? {}), id } as CardDefinition);
          break;
        }
        case "patchCard": {
          const id = str(at("id"), "id");
          const card = run.catalog().get(id);
          if (!card) fail(`patchCard: no card ${id}`);
          checkCardFields("patchCard", at("set"), at("merge"));
          const merged: Record<string, unknown> = { ...card!, ...((at("set") ?? {}) as object) };
          for (const [key, value] of Object.entries((at("merge") ?? {}) as Record<string, unknown>)) merged[key] = { ...(merged[key] as object), ...(value as object) };
          run.catalog().set(id, merged as unknown as CardDefinition);
          break;
        }
        case "inject": {
          const definition = run.catalog().get(str(at("definition"), "definition"));
          if (!definition) fail(`inject: no card ${String(step.definition)}`);
          const card: CardInstance = injectCard(run.engine, str(at("seat"), "seat"), definition!, (at("zone") ?? "support") as ZoneName);
          if (step.set !== undefined) Object.assign(card, at("set"));
          if (typeof step.as === "string") run.bindings.set(step.as, card.id);
          break;
        }
        // An engine field that stays set (`recordingEventEffects`), unlike `invoke` flags.
        // Its value is an argument, so it can hold live objects (`{"$ref": "state"}`, `{"$newMap": true}`).
        case "engineFlag": (run.engine as unknown as Record<string, unknown>)[str(step.name, "name")] = run.argument((step.value ?? null) as Json); break;
        case "serial": run.bindings.set(str(step.as, "as"), run.engine.state.nextSerial++); break;
        case "find": {
          const seat = step.seat === undefined ? undefined : str(at("seat"), "seat");
          const zone = step.zone === undefined ? undefined : str(at("zone"), "zone");
          const definition = str(at("definition"), "definition");
          const found = Object.values(run.engine.state.instances).filter(card => (!seat || card.ownerSeat === seat) && card.definitionId === definition && (!zone || card.zone === zone));
          const card = found[typeof step.index === "number" ? step.index : 0];
          if (!card) fail(`find: no ${definition} for ${seat ?? "any seat"} in ${zone ?? "any zone"}`);
          run.bindings.set(str(step.as, "as"), card!.id);
          break;
        }
        case "bind": {
          // `value` instead of `path`: a literal (a lookup table the original computed); `default`: the value
          // to bind when the path holds nothing (the original's `?? value`).
          if ("value" in step) { run.bindings.set(str(step.as, "as"), structuredClone(at("value"))); break; }
          const found = run.value(str(step.path, "path"));
          // `where` (+ `param`): keep the elements for which that argument is truthy, each bound as `param`
          // first (`list.filter(card => engine.inPlay(card) && !engine.hostTextBlanked(card))`).
          if (step.where !== undefined) {
            if (!Array.isArray(found)) fail("bind where: the path is not a list");
            const param = str(step.param, "param");
            run.bindings.set(str(step.as, "as"), structuredClone((found as unknown[]).filter(item => { run.bindings.set(param, structuredClone(item)); return Boolean(run.argument(step.where as Json)); })));
            break;
          }
          run.bindings.set(str(step.as, "as"), structuredClone(found === undefined && "default" in step ? at("default") : found));
          break;
        }
        // `agent`: computer seat controllers. `create` + `kind` (legal-pass, legal-random with `seed`, scripted with
        // `steps`, heuristic) makes a named controller. `rank` asks a heuristic one for its ranking of `observation`. `decide` asks one to answer `observation` (a path; the decision is its
        // `pending.decision`). `run` drives seats ({seat: controller name}) with runSeatAgentsSync, `deadlineMs`
        // (default 1000) and `limit` (default 400). `as` binds the answer or report; `throws` expects an error.
        case "agent": {
          if (step.create !== undefined) {
            const kind = str(step.kind, "kind");
            const agent = kind === "legal-pass" ? new kernel.LegalPassAgent() : kind === "legal-random" ? new kernel.LegalRandomAgent(Number(at("seed") ?? 1))
              : kind === "scripted" ? new kernel.ScriptedController(at("steps") as string[][])
              // The heuristic player reads the current engine's catalog, as `new HeuristicAgent(engine.deps.catalog.values())`;
              // before any `base` it has none (`new HeuristicAgent([])`).
              : kind === "heuristic" ? new kernel.HeuristicAgent(run.engine ? (run.engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog.values() : [])
              : fail(`agent: unknown kind ${kind}`);
            run.agents.set(str(step.create, "create"), agent);
            break;
          }
          // `apply`: submit a command an agent returned, unchanged (`engine.apply(actor, decision.command)`).
          if (step.apply !== undefined) {
            run.result = run.engine.apply(str(at("actor"), "actor"), at("apply") as unknown as MatchCommand);
            if (!run.result.ok && !step.allowError) fail(`agent apply failed: ${run.result.error?.message}`);
            break;
          }
          const named = (name: string) => run.agents.get(name) ?? fail(`agent: no controller ${name}`);
          try {
            let value: unknown;
            if (step.decide !== undefined || step.rank !== undefined) {
              const observation = run.value(str(step.observation, "observation")) as SeatObservation;
              const input = { observation, decision: observation.pending?.decision ?? null, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
              if (step.decide !== undefined) value = named(str(step.decide, "decide")).choose(input);
              else {
                const agent = named(str(step.rank, "rank"));
                if (!(agent instanceof kernel.HeuristicAgent)) fail("agent rank: only a heuristic controller ranks");
                value = (agent as kernel.HeuristicAgent).rank(input);
              }
            } else if (step.run !== undefined) {
              const seats = Object.fromEntries(Object.entries(at("run") as Record<string, string>).map(([seat, name]) => [seat, named(name)]));
              value = kernel.runSeatAgentsSync(run.engine, seats, { maxSteps: 1, deadlineMs: Number(at("deadlineMs") ?? 1000) }, Number(at("limit") ?? 400));
            } else fail("agent: needs create, decide, rank or run");
            if (step.throws !== undefined) expectations.push({ step: index, op: "agent", ok: false, detail: `expected the agent to throw /${String(step.throws)}/, it returned` });
            else if (typeof step.as === "string") run.bindings.set(step.as, cloneOrKeep(plain(value)));
          } catch (error) {
            if (step.throws === undefined) throw error;
            const message = error instanceof Error ? error.message : String(error);
            const ok = step.throws === true || new RegExp(String(at("throws")), "i").test(message);
            expectations.push({ step: index, op: "agent", ok, detail: ok ? undefined : `expected /${String(step.throws)}/, threw ${message}` });
          }
          break;
        }
        case "invoke": {
          const engine = run.engine as unknown as Record<string, unknown>;
          const method = str(step.method, "method");
          if (typeof engine[method] !== "function") fail(`invoke: no engine method ${method}`);
          const flags = (at("flags") ?? {}) as Record<string, unknown>;
          const previous = Object.fromEntries(Object.keys(flags).map(key => [key, engine[key]]));
          Object.assign(engine, flags);
          try {
            const args = ((step.args ?? []) as Json[]).map(arg => run.argument(arg));
            // `original: true`: the method as it was before a `spy` wrapped it (`const oracle = engine.x.bind(engine)` taken earlier).
            const fn = step.original === true ? spyOriginals.get(method) ?? fail(`invoke original: ${method} is not spied`) : engine[method];
            const value = (fn as (...args: unknown[]) => unknown).apply(run.engine, args);
            if (step.throws !== undefined) {
              expectations.push({ step: index, op: "invoke", ok: false, detail: `expected ${method} to throw /${String(step.throws)}/, it returned` });
            } else if (typeof step.as === "string") run.bindings.set(step.as, step.live === true ? value : cloneOrKeep(plain(value)));
          } catch (error) {
            if (step.throws === undefined) throw error;
            const message = error instanceof Error ? error.message : String(error);
            // `"throws": true` accepts any error; a string is a case-insensitive regex.
            const ok = step.throws === true || new RegExp(String(at("throws")), "i").test(message);
            expectations.push({ step: index, op: "invoke", ok, detail: ok ? undefined : `expected /${String(step.throws)}/, threw ${message}` });
          } finally { Object.assign(engine, previous); }
          break;
        }
        // `spy`: wrap an engine method with a pass-through recorder (`vi.spyOn(engine, method)`). Each call is
        // appended to the list bound as `as`: the plain argument array, or with `fields` (`["0.id", "1.id", "2"]`)
        // one `":"`-joined text per call. `throwOnce`: the first call throws that message instead
        // (`mockImplementationOnce(() => { throw ... })`), later calls pass through. `unspy` restores the method.
        case "spy": {
          const target = spyTarget(run, step);
          const method = str(step.method, "method");
          const original = target[method];
          if (typeof original !== "function") fail(`spy: no method ${method}`);
          const moduleKey = typeof step.module === "string" ? `${step.module}.${method}` : step.object === "prototype" ? `prototype.${method}` : undefined;
          spyOriginals.set(method, original as (...args: unknown[]) => unknown);
          undo.push(() => spyOriginals.delete(method));
          if (moduleKey !== undefined ? moduleSpies.has(moduleKey) : Object.prototype.hasOwnProperty.call(target, method)) fail(`spy: ${method} is already wrapped`);
          const calls: unknown[] = [];
          run.bindings.set(str(step.as, "as"), calls);
          const fields = step.fields === undefined ? undefined : (step.fields as Json[]).map(field => String(field));
          const capture = step.capture as Record<string, Json> | undefined;
          let throwing = step.throwOnce === undefined ? undefined : String(step.throwOnce);
          const sequence = step.returnsSequence === undefined ? undefined : (step.returnsSequence as Json[]).map(item => run.argument(item));
          const fixed = "returns" in step ? run.argument(step.returns as Json) : undefined;
          // `forwardArgs`: `{"2": false}` calls the original with those arguments replaced (`original.call(this, a, b, false)`).
          const forward = step.forwardArgs === undefined ? undefined : Object.entries(step.forwardArgs as Record<string, Json>).map(([at, value]) => [Number(at), run.argument(value)] as const);
          let turn = 0;
          const wrapper = function (this: unknown, ...args: unknown[]) {
            const pick = (field: string) => field.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], args);
            calls.push(capture !== undefined ? Object.fromEntries(Object.entries(capture).map(([name, path]) => [name, cloneOrKeep(plain(String(path).startsWith("arg.") ? pick(String(path).slice(4)) : String(path).startsWith("this.") ? String(path).slice(5).split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], this) : run.value(String(path))))]))
              : fields === undefined ? cloneOrKeep(plain(args)) : fields.map(field => String(pick(field))).join(":"));
            if (throwing !== undefined) { const message = throwing; throwing = undefined; throw new Error(message); }
            if (step.throws !== undefined && step.throwOnCall === undefined && step.throwWhen === undefined) throw new Error(String(step.throws));
            // `throwOnCall: n` (with `throws`): only the nth call throws (`if (++calls === n) throw ...`), the others pass through.
            if (typeof step.throwOnCall === "number" && calls.length === step.throwOnCall) throw new Error(String(step.throws ?? "stub failure"));
            // `throwWhen: <argument>` (with `throws`): the call throws when that argument is truthy, with the call's arguments bound as `$args`.
            if (step.throwWhen !== undefined) { run.bindings.set("args", args); if (run.argument(step.throwWhen as Json)) throw new Error(String(step.throws ?? "stub failure")); }
            if (sequence !== undefined) return sequence[Math.min(turn++, sequence.length - 1)];
            if ("returns" in step) return fixed;
            // `returnsWith: <argument>`: a value computed from each call's arguments, bound as `$args` (`s => Object.values(s.instances)` is `{"$ref": "$args.0.instances.$values"}`).
            if (step.returnsWith !== undefined) { run.bindings.set("args", args); return run.argument(step.returnsWith as Json); }
            if (typeof step.callsArg === "number") return (args[step.callsArg] as () => unknown)();
            // `redirect: "other"`: calls that method instead (`mockImplementation((...a) => engine.calculateX(...a))`).
            if (typeof step.redirect === "string") return ((this as Record<string, unknown>)[step.redirect] as (...args: unknown[]) => unknown).apply(this, args);
            if (forward !== undefined) { const changed = [...args]; for (const [at, value] of forward) changed[at] = value; return (original as (...args: unknown[]) => unknown).apply(this, changed); }
            return (original as (...args: unknown[]) => unknown).apply(this, args);
          };
          if (moduleKey !== undefined) {
            const mock = vi.spyOn(target, method as never).mockImplementation(wrapper as never);
            moduleSpies.set(moduleKey, () => { mock.mockRestore(); moduleSpies.delete(moduleKey); });
            undo.push(() => moduleSpies.get(moduleKey)?.());
          } else {
            undo.push(() => { if (target[method] !== original) delete target[method]; });
            target[method] = wrapper;
          }
          break;
        }
        case "unspy": {
          const target = spyTarget(run, step);
          const method = str(step.method, "method");
          spyOriginals.delete(method);
          if (typeof step.module === "string" || step.object === "prototype") {
            const restore = moduleSpies.get(typeof step.module === "string" ? `${step.module}.${method}` : `prototype.${method}`);
            if (!restore) fail(`unspy: ${method} is not wrapped`);
            restore!();
            break;
          }
          if (!Object.prototype.hasOwnProperty.call(target, method)) fail(`unspy: ${method} is not wrapped`);
          delete target[method];
          break;
        }
        // `watch`: count the engine's reads of one field (the harness's own path reads are not counted) (`Object.defineProperty(obj, field, {get: () => { reads++; ... }})`):
        // each read appends 1 to the list bound as `as`. `unwatch` puts the plain value back.
        case "watch": {
          const holder = run.argument({ $ref: str(step.path, "path") }) as Record<string, unknown>;
          const field = str(step.field, "field");
          if (!holder || typeof holder !== "object") fail(`watch: nothing at ${String(step.path)}`);
          const reads: unknown[] = [];
          run.bindings.set(str(step.as, "as"), reads);
          let value = holder[field];
          undo.push(() => { const descriptor = Object.getOwnPropertyDescriptor(holder, field); if (descriptor?.get) { const plainValue = holder[field]; Object.defineProperty(holder, field, { enumerable: true, configurable: true, writable: true, value: plainValue }); } });
          Object.defineProperty(holder, field, { enumerable: true, configurable: true, get: () => { if (harnessReads === 0) reads.push(1); return value; }, set: next => { value = next; } });
          break;
        }
        case "unwatch": {
          const holder = run.argument({ $ref: str(step.path, "path") }) as Record<string, unknown>;
          const field = str(step.field, "field");
          const descriptor = Object.getOwnPropertyDescriptor(holder, field);
          if (!descriptor?.get) fail(`unwatch: ${field} is not watched`);
          const value = holder[field];
          Object.defineProperty(holder, field, { enumerable: true, configurable: true, writable: true, value });
          break;
        }
        case "call": {
          const name = str(step.function, "function");
          const fn = callable(name);
          if (typeof fn !== "function") fail(`call: no function ${name}`);
          const args = ((step.args ?? []) as Json[]).map(arg => run.argument(arg));
          let result: unknown;
          try {
            result = (fn as (...a: unknown[]) => unknown)(...args);
          } catch (error) {
            // `throws`, as on `invoke`: the call must throw that error (a case-insensitive regex, or `true`).
            if (step.throws === undefined) throw error;
            const message = error instanceof Error ? error.message : String(error);
            const ok = step.throws === true || new RegExp(String(at("throws")), "i").test(message);
            expectations.push({ step: index, op: "call", ok, detail: ok ? undefined : `expected /${String(step.throws)}/, threw ${message}` });
            break;
          }
          if (step.throws !== undefined) { expectations.push({ step: index, op: "call", ok: false, detail: `expected ${name} to throw /${String(step.throws)}/, it returned` }); break; }
          // `live: true` binds the result itself, so `{"$ref": "$name.part"}` passes the same object on.
          if (typeof step.as === "string") run.bindings.set(step.as, step.live === true ? result : cloneOrKeep(plain(result)));
          break;
        }
        case "save": run.saved.set(str(step.name, "name"), run.engine.snapshot()); break;
        case "restore": { const saved = run.saved.get(str(step.name, "name")); if (!saved) fail(`restore: nothing saved as ${String(step.name)}`); run.engine.restore(saved!); break; }
        case "expect": { const detail = check(run, step); expectations.push({ step: index, op: "expect", ok: !detail, detail }); break; }
        case "scope": {
          // The original's `withX(…, () => { … })`: an engine method (`method`) or a module function
          // (`function`), called with `args` and then a callback that runs the nested `steps`.
          const body = () => { for (const inner of (step.steps ?? []) as Step[]) exec(inner, index); };
          const args = [...((step.args ?? []) as Json[]).map(arg => run.argument(arg)), body];
          const name = typeof step.method === "string" ? step.method : str(step.function, "function");
          const target = typeof step.method === "string" ? (run.engine as unknown as Record<string, unknown>)[step.method] : callable(name);
          if (typeof target !== "function") fail(`scope: no ${typeof step.method === "string" ? "engine method" : "function"} ${name}`);
          try {
            (target as (...args: unknown[]) => unknown).apply(typeof step.method === "string" ? run.engine : undefined, args);
            // `throws`, as on `invoke`: the scope must end with that error (a case-insensitive regex, or `true`).
            if (step.throws !== undefined) expectations.push({ step: index, op: "scope", ok: false, detail: `expected ${name} to throw /${String(step.throws)}/, it returned` });
          } catch (error) {
            if (step.throws === undefined) throw error;
            const message = error instanceof Error ? error.message : String(error);
            const ok = step.throws === true || new RegExp(String(at("throws")), "i").test(message);
            expectations.push({ step: index, op: "scope", ok, detail: ok ? undefined : `expected /${String(step.throws)}/, threw ${message}` });
          }
          break;
        }
        case "for": {
          // The original's nested `for` loops: every combination of the `over` lists, in key order (the
          // last key varies fastest), each name bound, then the nested `steps` (expectations included).
          const lists = Object.entries((step.over ?? {}) as Record<string, Json>).map(([name, list]) => {
            const values = typeof list === "string" ? run.value(list) : run.substitute(list);
            if (!Array.isArray(values)) fail(`for: ${name} is not a list`);
            return [name, values as unknown[]] as const;
          });
          const visit = (depth: number): void => {
            if (depth === lists.length) { for (const inner of (step.steps ?? []) as Step[]) exec(inner, index); return; }
            const [name, values] = lists[depth];
            for (const value of values) { run.bindings.set(name, structuredClone(value)); visit(depth + 1); }
          };
          visit(0);
          break;
        }
        case "refused": {
          // The nested steps write a state outside the typed model (VOCABULARY.md): TypeScript runs them
          // all, so the original's own checks must refuse it; Rust expects its typed model to.
          const inner = (step.steps ?? []) as Step[];
          if (!inner.some(s => s.op === "expect" || s.throws !== undefined)) fail("refused: the nested steps need the original's check");
          for (const s of inner) exec(s, index);
          break;
        }
        // The original's own `throw new Error(message)` inside a callback, so a `scope` with `throws` can end on it.
        case "raise": throw new Error(str(at("message"), "message"));
        default: fail(`unknown op ${step.op}`);
      }
      }
  };
  try {
    for (const [index, step] of test.steps.entries()) {
      try {
        exec(step, index);
      } catch (error) {
        return { expectations, error: { step: index, op: step.op, message: error instanceof Error ? error.message : String(error) } };
      }
      if (stopAtFailure && expectations.some(outcome => !outcome.ok)) break;
    }
    return { expectations };
  } finally { for (const restore of undo.reverse()) restore(); }
}

/** Gate 3: a copy of the test with expectation `n` (counting expect steps and invoke `throws`) changed so it must fail. */
export function mutated(test: CaseTest, n: number): CaseTest {
  const copy = structuredClone(test);
  let seen = -1;
  for (const step of flatSteps(copy.steps)) {
    if ((step.op === "invoke" || step.op === "scope" || step.op === "call") && step.throws !== undefined && ++seen === n) { step.throws = "^\u0000never$"; return copy; }
    if (step.op !== "expect" || ++seen !== n) continue;
    if (step.anyOf !== undefined) step.negated = true;
    else mutateExpectation(step);
    return copy;
  }
  throw new Error(`no expectation ${n}`);
}

function mutateExpectation(step: Step): void {
  {
    const kind = EXPECTATION_KINDS.find(entry => entry in step)!;
    const value = step[kind];
    if (kind === "none") { delete step.none; step.some = value; }
    else if (kind === "some") { delete step.some; step.none = value; }
    else if (kind === "every") { delete step.every; step.none = value; }
    else if (kind === "absent") { delete step.absent; step.defined = true; }
    else if (kind === "defined") { delete step.defined; step.absent = true; }
    else if (kind === "matches") step.matches = "^\u0000never$";
    else if (kind === "noKey") { delete step.noKey; step.absent = true; }
    else if (kind === "notEquals") { delete step.notEquals; step.equals = value; }
    else if (kind === "notContains") { delete step.notContains; step.contains = value; }
    else if (kind === "notMatches") { delete step.notMatches; step.matches = value; }
    else if (typeof value === "number") step[kind] = kind === "closeTo" ? value + 1 : kind === "greaterThan" || kind === "atLeast" ? 1e15 : kind === "lessThan" || kind === "atMost" ? -1e15 : value + 1;
    else if (typeof value === "boolean") step[kind] = !value;
    else if (typeof value === "string") step[kind] = kind === "contains" ? "\u0000never" : `${value}\u0000`;
    else if (value === null) step[kind] = "\u0000never";
    else if (Array.isArray(value)) step[kind] = [...value, "\u0000never"];
    else step[kind] = { ...(value as object), "\u0000never": true };
  }
}

/** Every step in run order, a `scope`'s nested steps in its place. */
export function* flatSteps(steps: Step[]): Generator<Step> {
  for (const step of steps) {
    yield step;
    if (step.op === "scope" || step.op === "for" || step.op === "refused") yield* flatSteps((step.steps ?? []) as Step[]);
  }
}

export const expectationCount = (test: CaseTest): number =>
  [...flatSteps(test.steps)].filter(step => step.op === "expect" || ((step.op === "invoke" || step.op === "scope" || step.op === "call") && step.throws !== undefined)).length;
