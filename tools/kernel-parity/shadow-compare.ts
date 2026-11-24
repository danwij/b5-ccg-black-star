// The shadow harness comparison rule. Struct fields compare in any order, because TypeScript
// serializes objects of one type with their keys in conflicting orders. Record entries and array
// elements compare in order, because insertion order is behavior (`Object.values(instances)`).
// Record positions come from generated/record-paths.json (see record-paths.mjs). Positions typed
// `unknown` (untyped resume payloads, command args, event data) compare as structs until their
// flows are typed.
import { readFileSync } from "node:fs";

const generated = (): RecordPaths =>
  JSON.parse(readFileSync(new URL("./generated/record-paths.json", import.meta.url), "utf8")) as RecordPaths;

export type RecordPaths = { records: readonly string[]; aliases: Readonly<Record<string, string>> };

export type Difference = {
  /** Concrete JSON path, for example `$.instances["c12"].zone`. */
  path: string;
  /** The same position with record keys and array indexes erased, for grouping. */
  pattern: string;
  detail: string;
};

export class Comparison {
  private readonly records: ReadonlySet<string>;
  private readonly aliases: ReadonlyMap<string, string>;

  constructor(paths: RecordPaths = generated()) {
    this.records = new Set(paths.records);
    this.aliases = new Map(Object.entries(paths.aliases));
  }

  /** Values must be JSON data. `root` is a root name from record-paths.json, such as `state`. */
  first(root: string, expected: unknown, actual: unknown): Difference | undefined {
    return this.walk(expected, actual, root, "$");
  }

  isRecord(pattern: string): boolean {
    return this.records.has(this.resolve(pattern));
  }

  /**
   * Record every number and object key in `value` under its resolved pattern, the same patterns
   * differences report (`state.instances.{}.marks.destiny`). `census` accumulates across calls.
   */
  survey(root: string, value: unknown, census: Census): void {
    // `field` is the key the item sits under, kept because record patterns erase it.
    const visit = (item: unknown, pattern: string, field = "") => {
      const resolved = this.resolve(pattern);
      if (typeof item === "number") {
        const entry = census.numbers.get(resolved) ?? { count: 0, fractional: 0, unsafe: 0, min: item, max: item };
        entry.count += 1;
        if (!Number.isInteger(item)) entry.fractional += 1;
        else if (!Number.isSafeInteger(item)) entry.unsafe += 1;
        if (item < entry.min) entry.min = item;
        if (item > entry.max) entry.max = item;
        census.numbers.set(resolved, entry);
        return;
      }
      if (!isObject(item)) return;
      if (Array.isArray(item)) {
        for (const element of item) visit(element, `${resolved}.[]`);
        return;
      }
      const record = this.records.has(resolved);
      for (const [key, child] of Object.entries(item)) {
        if (isArrayIndex(key)) {
          const found = `${resolved}\u0000${field}\u0000${key}`;
          census.arrayIndexKeys.set(found, (census.arrayIndexKeys.get(found) ?? 0) + 1);
        }
        visit(child, record ? `${resolved}.{}` : `${resolved}.${key}`, key);
      }
    };
    visit(value, root);
  }

  private resolve(pattern: string): string {
    // A recursive type continues at the pattern where it was first entered. Child patterns are
    // always built from a resolved parent, so one lookup suffices.
    return this.aliases.get(pattern) ?? pattern;
  }

  private walk(expected: unknown, actual: unknown, pattern: string, path: string): Difference | undefined {
    if (Object.is(expected, actual)) return undefined;
    const resolved = this.resolve(pattern);
    const differ = (detail: string): Difference => ({ path, pattern: resolved, detail });
    if (!isObject(expected) || !isObject(actual) || Array.isArray(expected) !== Array.isArray(actual)) {
      return differ(`expected ${summary(expected)}, got ${summary(actual)}`);
    }
    if (Array.isArray(expected) && Array.isArray(actual)) {
      const length = Math.min(expected.length, actual.length);
      for (let index = 0; index < length; index += 1) {
        const nested = this.walk(expected[index], actual[index], `${resolved}.[]`, `${path}[${index}]`);
        if (nested) return nested;
      }
      if (expected.length !== actual.length) {
        return differ(`expected ${expected.length} elements, got ${actual.length}`);
      }
      return undefined;
    }
    const left = expected as Record<string, unknown>;
    const right = actual as Record<string, unknown>;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key)) return { path: `${path}[${JSON.stringify(key)}]`, pattern: resolved, detail: "missing in Rust" };
    }
    for (const key of rightKeys) {
      if (!Object.hasOwn(left, key)) return { path: `${path}[${JSON.stringify(key)}]`, pattern: resolved, detail: "only in Rust" };
    }
    const record = this.records.has(resolved);
    for (const key of leftKeys) {
      const child = record ? `${resolved}.{}` : `${resolved}.${key}`;
      const nested = this.walk(left[key], right[key], child, `${path}[${JSON.stringify(key)}]`);
      if (nested) return nested;
    }
    if (record) {
      const index = leftKeys.findIndex((key, position) => rightKeys[position] !== key);
      if (index >= 0) {
        return differ(`record order differs at entry ${index}: expected ${JSON.stringify(leftKeys[index])}, got ${JSON.stringify(rightKeys[index])}`);
      }
    }
    return undefined;
  }
}

/** Per pattern: how many numbers, how many fractional or beyond 2^53, and their range. */
export type NumberCensus = { count: number; fractional: number; unsafe: number; min: number; max: number };
export type Census = {
  numbers: Map<string, NumberCensus>;
  /**
   * `pattern\0field\0key` -> occurrences of an object key JavaScript enumerates before insertion
   * order. `field` is the key the object sits under.
   */
  arrayIndexKeys: Map<string, number>;
};

/**
 * Objects the engine deliberately keys by array index. JavaScript enumerates these keys in numeric
 * order whatever the insertion order, so the port must build them as index-ordered maps, not as
 * records. Each entry is a resolved pattern, the key the object sits under, and the reason.
 */
export const ALLOWED_ARRAY_INDEX_KEYS: ReadonlyArray<{ pattern: RegExp; field: string; reason: string }> = [
  {
    pattern: /(^|\.)resume\.\{\}$/,
    field: "selections",
    reason: "the policy-action resume keys its selections by option index, String(index)",
  },
];

/** The allowlist entry that covers an array-index key found under `pattern` and `field`, if any. */
export const allowedArrayIndexKey = (pattern: string, field: string) =>
  ALLOWED_ARRAY_INDEX_KEYS.find(entry => entry.pattern.test(pattern) && entry.field === field);
export const emptyCensus = (): Census => ({ numbers: new Map(), arrayIndexKeys: new Map() });

/** A key JavaScript treats as an array index (canonical integer below 2^32 - 1), as `js::is_array_index`. */
export const isArrayIndex = (key: string): boolean =>
  /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < 4294967295;

const isObject = (value: unknown): value is object => value !== null && typeof value === "object";
const summary = (value: unknown) => (JSON.stringify(value) ?? "undefined").slice(0, 160);

/** Fields that hold the deterministic random state. They are compared as their own column. */
export const RANDOM_FIELDS = ["randomState", "privateRandom", "randomLog"] as const;

export function randomState(state: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(RANDOM_FIELDS.filter(key => Object.hasOwn(state, key)).map(key => [key, state[key]]));
}

export type Column = "result" | "random" | "state";
export type CommandVerdict =
  | { verdict: "match" }
  | { verdict: "diverged"; at: Column; difference: Difference };

type Json = Record<string, unknown>;

/** Compare one recorded command: the result, then the random state, then the whole checkpoint. */
export function compareCommand(
  comparison: Comparison,
  expected: { result: unknown; state: Json },
  actual: { result: unknown; state: Json },
): CommandVerdict {
  const result = comparison.first("result", expected.result, actual.result);
  if (result) return { verdict: "diverged", at: "result", difference: result };
  const random = comparison.first("state", randomState(expected.state), randomState(actual.state));
  if (random) return { verdict: "diverged", at: "random", difference: random };
  const state = comparison.first("state", expected.state, actual.state);
  if (state) return { verdict: "diverged", at: "state", difference: state };
  return { verdict: "match" };
}

export type Projection = { recipient: string | null; seat?: unknown; events: unknown };

/** Seat projections compare without a record list: arrays in order, objects in any order. */
export function compareProjections(
  comparison: Comparison,
  expected: readonly Projection[],
  actual: readonly Projection[],
): Difference | undefined {
  return comparison.first("projection", expected, actual);
}

export const INJECTIONS = ["result", "state", "record-order", "random", "projection", "struct-order"] as const;
export type Injection = typeof INJECTIONS[number];

const reversed = (record: Json): Json => Object.fromEntries(Object.entries(record).reverse());

/**
 * Corrupt a copy of a matching Rust response in one way. Every kind except `struct-order` must be
 * detected; `struct-order` reorders struct fields only and must still match. Returns undefined
 * when the state has nothing to corrupt in that way (for example fewer than two instances).
 */
export function inject(
  kind: Injection,
  actual: { result: Json; state: Json; projections: Projection[] },
): { result: Json; state: Json; projections: Projection[] } | undefined {
  const copy = structuredClone(actual);
  switch (kind) {
    case "result":
      copy.result.version = Number(copy.result.version) + 1;
      return copy;
    case "state":
      copy.state.phase = `${String(copy.state.phase)}-injected`;
      return copy;
    case "record-order": {
      for (const field of ["instances", "receipts"]) {
        const record = copy.state[field];
        if (record && typeof record === "object" && Object.keys(record).length >= 2) {
          copy.state[field] = reversed(record as Json);
          return copy;
        }
      }
      return undefined;
    }
    case "random":
      copy.state.randomState = Number(copy.state.randomState) + 1;
      return copy;
    case "projection": {
      const first = copy.projections[0];
      if (!first) return undefined;
      first.events = [...(first.events as unknown[]), { injected: true }];
      return copy;
    }
    case "struct-order":
      copy.state = reversed(copy.state);
      copy.result = reversed(copy.result);
      return copy;
  }
}

/** The column at which an injection must be detected, or "none" when it must still match. */
export const EXPECTED_DETECTION: Record<Injection, Column | "projection" | "none"> = {
  result: "result",
  state: "state",
  "record-order": "state",
  random: "random",
  projection: "projection",
  "struct-order": "none",
};
