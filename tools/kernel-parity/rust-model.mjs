// Generate the typed Rust match-state model from the TypeScript `MatchState` type, plus the content
// the engine reads (`CardDefinition`, `Behavior`) (Rust port plan, phase 1 steps 3 and 6).
//
//   node tools/kernel-parity/rust-model.mjs [--check]
//
// Writes crates/b5-kernel/src/model/generated.rs. With --check, exits non-zero when the committed
// file is out of date instead of writing it.
//
// Mapping:
//   - Records (index signatures, Record<…>, Partial<Record<…>>) become insertion-ordered
//     `JsRecord<V>`, which refuses array-index keys; struct-like objects become structs with `deny_unknown_fields`, so a
//     field the types do not declare fails to load instead of being dropped.
//   - Optional fields distinguish missing from null: `field?: T` is `Option<T>` that may be
//     missing but not null; `field: T | null` must be present; `field?: T | null` is
//     `Option<Option<T>>` (missing, null, value).
//   - `number` is `i64` where generated/number-kinds.json (from a full shadow run's census) saw
//     the field and only safe integers in it, and `JsNumber` (an f64 with JavaScript
//     serialization) where it saw a fraction or never saw the field; string
//     literal unions are enums; unions of objects that share a
//     literal-valued property become internally tagged enums; other unions are untagged enums.
//     An untagged union of objects that all have a required literal property whose values
//     overlap (`EffectOp`'s `op`) gets an accessor for it, so code never names variants by number.
//   - `unknown` and `any` (the `resume` payloads, command arguments) stay `serde_json::Value`.
// Declared types the engine stores more into are read as their wider substitutes (ts-types.mjs).
// Anonymous object types with the same shape share one struct. References inside a cycle of
// direct containment are boxed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecordLike, loadTypes, recordValueTypes, root, ts } from "./ts-types.mjs";

const output = join(root, "crates/b5-kernel/src/model/generated.rs");
const recordPaths = JSON.parse(readFileSync(join(root, "tools/kernel-parity/generated/record-paths.json"), "utf8"));
const numberKindsFile = join(root, "tools/kernel-parity/generated/number-kinds.json");
const numberKinds = existsSync(numberKindsFile) ? JSON.parse(readFileSync(numberKindsFile, "utf8")).positions : {};

// Optional fields the engine writes that no TypeScript type declares, keyed by generated struct
// name. The generator fails when an entry no longer names a struct or the field becomes declared,
// so the table cannot go stale.
const UNDECLARED_FIELDS = [
  {
    struct: "ChoiceOptionContextualControl", field: "grantId", type: { k: "string" }, after: "payerRef",
    reason: "contextualControlPreviews spreads its internal Plan, which carries grantId, into each preview",
  },
  {
    struct: "ChoiceOption", field: "generation", type: { k: "number" }, after: "label",
    reason: "the conscript-entry prompt passes its host and faction choices, which carry generation, as options",
  },
  // Matrix fixtures write these into state; TypeScript stores and ignores them (cards 889, 268, 691).
  { struct: "TurnRuleEffect", field: "actor", type: { k: "string" }, after: "sourceId", reason: "fixture-set turn rules (meddling tax) carry actor" },
  { struct: "TurnRuleEffect", field: "sourceGeneration", type: { k: "number" }, after: "sourceId", reason: "fixture-set turn rules (meddling tax) carry sourceGeneration" },
  { struct: "ConflictStateAttacks", field: "targetId", type: { k: "string" }, after: "targetType", reason: "fixture-set attack records carry targetId" },
  { struct: "ConflictStateAttacks", field: "attackerId", type: { k: "string" }, after: "targetType", reason: "fixture-set attack records carry attackerId" },
];

// Continuations the engine builds as `{...root, …}`, where `root` is the command frame being
// replayed (`replayingCommand`), carry that frame's own fields too. Each `into` struct gains the
// fields of every `from` struct it does not declare, as optional fields of the same type.
const FRAME_SPREADS = {
  into: ["DiscardCommandContinuation", "GuardedDiscardContinuation", "ContinuityRuleChoice"],
  from: ["DiscardCommandContinuation", "GuardedDiscardContinuation", "ContinuityRuleChoice", "DamageCommandContinuation"],
  reason: "built as {...root} from the replayed command frame, which may be another continuation",
};
const F = ts.TypeFlags;
const { checker, exported, substitute } = loadTypes();
const typeText = type => checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);

// ---- Names ----------------------------------------------------------------------------------------

const words = text => String(text)
  .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
  .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);
const pascal = text => {
  const joined = words(text).map(word => word[0].toUpperCase() + word.slice(1)).join("");
  if (!joined) return "Empty";
  return /^[0-9]/.test(joined) ? `N${joined}` : joined;
};
const RUST_KEYWORDS = new Set(["as", "async", "await", "break", "const", "continue", "dyn", "else", "enum", "extern", "false",
  "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return", "static", "struct",
  "trait", "true", "type", "unsafe", "use", "where", "while", "abstract", "become", "box", "do", "final", "gen", "macro",
  "override", "priv", "try", "typeof", "unsized", "virtual", "yield"]);
const UNRAWABLE = new Set(["self", "Self", "super", "crate", "_"]);
const snake = text => {
  let name = words(text).map(word => word.toLowerCase()).join("_") || "field";
  if (/^[0-9]/.test(name)) name = `n_${name}`;
  if (UNRAWABLE.has(name)) return `${name}_`;
  return RUST_KEYWORDS.has(name) ? `r#${name}` : name;
};
// Type names the generated module uses or that would shadow the prelude.
const RESERVED_TYPES = new Set(["Option", "Some", "None", "Result", "Ok", "Err", "Vec", "String", "Box", "Value", "JsNumber",
  "JsRecord", "IndexMap", "Default", "Self", "Serialize", "Deserialize", "Clone", "Debug", "PartialEq", "Copy", "Eq", "Hash", "Map"]);

// ---- Definitions ---------------------------------------------------------------------------------

// A Rust type expression: { k: "string" | "number" | "bool" | "value" } | { k: "def", id }
// | { k: "vec" | "map", of } | { k: "tuple", items }.
const defs = [];
const byType = new Map();
const byLiterals = new Map();
const byShape = new Map();
const newDef = (kind, hint, type, extra) => {
  const def = { id: defs.length, kind, hints: [hint], alias: namedType(type), canonical: undefined, ...extra };
  defs.push(def);
  return def;
};
const canonical = id => {
  let def = defs[id];
  while (def.canonical !== undefined) def = defs[def.canonical];
  return def.id;
};

// The TypeScript name of an interface or alias without type arguments, if any.
function namedType(type) {
  if (!type) return undefined;
  if (type.aliasSymbol && !type.aliasTypeArguments?.length) return type.aliasSymbol.getName();
  const symbol = type.symbol;
  const generic = (type.flags & F.Object) && (type.objectFlags & ts.ObjectFlags.Reference) && checker.getTypeArguments(type).length;
  if (symbol && (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class)) && !generic) {
    const name = symbol.getName();
    if (name && !name.startsWith("__")) return name;
  }
  return undefined;
}

const fail = (message, type, hint) => {
  throw new Error(`${message} at ${hint}: ${type ? typeText(type) : ""}`);
};

const isObjectish = type => (type.flags & (F.Object | F.Intersection)) !== 0;
const isStringish = type => (type.flags & (F.String | F.StringLiteral | F.TemplateLiteral | F.StringMapping)) !== 0;
const isNumberish = type => (type.flags & (F.Number | F.NumberLiteral)) !== 0;
const isBoolish = type => (type.flags & (F.Boolean | F.BooleanLiteral)) !== 0;

/** Resolve a TypeScript type to a Rust type expression plus whether null and undefined occur. */
function resolve(declared, hint) {
  const type = substitute(declared);
  if (type.flags & (F.Any | F.Unknown)) return { ty: { k: "value" }, nullable: false, undef: false };
  if (type.isUnion()) return resolveUnion(type, hint);
  if (type.flags & F.Null) return { ty: { k: "value" }, nullable: false, undef: false };
  if (type.flags & (F.Undefined | F.Void)) fail("A position typed only as undefined", type, hint);
  return { ty: resolveMember([type], hint, type), nullable: false, undef: false };
}

function resolveUnion(type, hint) {
  let nullable = false;
  let undef = false;
  const members = [];
  for (const declaredMember of type.types) {
    const member = substitute(declaredMember);
    if (member.flags & (F.Any | F.Unknown)) return { ty: { k: "value" }, nullable: false, undef: false };
    if (member.flags & F.Null) nullable = true;
    else if (member.flags & (F.Undefined | F.Void)) undef = true;
    else members.push(member);
  }
  if (!members.length) return { ty: { k: "value" }, nullable: false, undef };
  // TypeScript interns unions by their members, so the non-nullable part keeps its alias name.
  const core = nullable || undef ? checker.getNonNullableType(type) : type;
  return { ty: resolveMember(members, hint, core), nullable, undef };
}

/** Resolve one or more non-null union members that share a JSON position. */
function resolveMember(members, hint, whole) {
  const strings = members.filter(isStringish);
  const numbers = members.filter(isNumberish);
  const bools = members.filter(isBoolish);
  const arrays = members.filter(member => isObjectish(member) && (checker.isArrayType(member) || checker.isTupleType(member)));
  const objects = members.filter(member => isObjectish(member) && !arrays.includes(member));
  const other = members.filter(member => ![strings, numbers, bools, arrays, objects].some(group => group.includes(member)));
  if (other.length) fail("Unsupported type", other[0], hint);
  const kinds = [strings, numbers, bools, arrays, objects].filter(group => group.length).length;
  if (kinds === 1) {
    if (strings.length) return resolveStrings(strings, hint, namedType(whole));
    if (numbers.length) return { k: "number" };
    if (bools.length) return { k: "bool" };
    if (arrays.length === 1) return resolveObject(arrays[0], hint);
    if (objects.length === 1) return resolveObject(objects[0], hint);
  }
  return resolveMixedUnion({ strings, numbers, bools, arrays, objects }, hint, whole);
}

function resolveStrings(strings, hint, name) {
  if (strings.some(member => !(member.flags & F.StringLiteral))) return { k: "string" };
  const values = [...new Set(strings.map(member => member.value))];
  const key = `${name ?? ""}|${[...values].sort().join("\u0000")}`;
  let def = byLiterals.get(key);
  if (!def) {
    def = newDef("literals", hint, undefined, { values });
    def.alias = name;
    byLiterals.set(key, def);
  } else {
    def.hints.push(hint);
  }
  return { k: "def", id: def.id };
}

function resolveObject(declared, hint) {
  const type = substitute(declared);
  if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length) fail("A function in the match state", type, hint);
  if (checker.isTupleType(type)) {
    return { k: "tuple", items: checker.getTypeArguments(type).map((item, index) => requiredOnly(resolve(item, `${hint}Item${index}`), hint)) };
  }
  if (checker.isArrayType(type)) {
    const [element] = checker.getTypeArguments(type);
    return { k: "vec", of: requiredOnly(resolve(element, hint), hint) };
  }
  if (isRecordLike(checker, type)) {
    if (checker.getIndexInfoOfType(type, ts.IndexKind.String) && checker.getPropertiesOfType(type).length) {
      fail("A record with declared properties", type, hint);
    }
    const values = [...new Set(recordValueTypes(checker, type))];
    // Mapped records over literal keys repeat one value type per key; undefined marks a missing key.
    const texts = new Set(values.map(value => typeText(checker.getNonNullableType(value)) + (value.flags & F.Null ? "|null" : "")));
    if (texts.size > 1) fail("A record whose keys hold different value types", type, hint);
    const resolved = resolve(values[0], `${hint}Value`);
    return { k: "map", of: resolved.nullable ? { k: "nullable", of: resolved.ty } : resolved.ty };
  }
  const known = byType.get(type);
  if (known !== undefined) {
    defs[known].hints.push(hint);
    // A reference back into a struct still being built: its identity must survive deduplication.
    if (defs[known].inProgress) defs[known].selfReferenced = true;
    return { k: "def", id: known };
  }
  const def = newDef("struct", hint, type, { fields: [], inProgress: true, selfReferenced: false });
  byType.set(type, def.id);
  // Top-level fields are named without the MatchState prefix.
  const base = def.alias === "MatchState" ? "" : def.alias ?? hint;
  def.fields = fieldsOf(checker.getPropertiesOfType(type), base, type);
  def.inProgress = false;
  return { k: "def", id: dedupeShape(def) };
}

function fieldsOf(properties, hint, owner, skip) {
  const fields = [];
  const seen = new Map();
  for (const property of properties) {
    const name = property.getName();
    if (name === skip) continue;
    const declared = checker.getTypeOfSymbol(property);
    const resolved = resolve(declared, hint + pascal(name));
    const rust = snake(name);
    if (seen.has(rust)) fail(`Fields ${seen.get(rust)} and ${name} share the Rust name ${rust}`, owner, hint);
    seen.set(rust, name);
    fields.push({
      name, rust, ty: resolved.ty, nullable: resolved.nullable,
      optional: (property.flags & ts.SymbolFlags.Optional) !== 0 || resolved.undef,
    });
  }
  return fields;
}

// Two anonymous structs with the same fields are one Rust type. A struct that refers to itself
// keeps its own identity, because its shape is not final until its fields are.
function dedupeShape(def) {
  if (def.alias || def.selfReferenced) return def.id;
  const shape = JSON.stringify(def.fields.map(field => [field.name, field.optional, field.nullable, shapeOf(field.ty)]));
  const existing = byShape.get(shape);
  if (existing === undefined) {
    byShape.set(shape, def.id);
    return def.id;
  }
  defs[existing].hints.push(...def.hints);
  def.canonical = existing;
  return existing;
}
const shapeOf = ty => {
  if (ty.k === "def") return `#${canonical(ty.id)}`;
  if (ty.k === "vec" || ty.k === "map" || ty.k === "nullable") return [ty.k, shapeOf(ty.of)];
  if (ty.k === "tuple") return ["tuple", ty.items.map(shapeOf)];
  return ty.k;
};

const requiredOnly = (resolved, hint) => {
  if (resolved.undef) fail("An optional element", undefined, hint);
  return resolved.nullable ? { k: "nullable", of: resolved.ty } : resolved.ty;
};

/** The string-literal values of a required property, or undefined. */
const literalsOf = (object, name) => {
  const property = checker.getPropertyOfType(object, name);
  if (!property || property.flags & ts.SymbolFlags.Optional) return undefined;
  const type = checker.getTypeOfSymbol(property);
  const parts = type.isUnion() ? type.types : [type];
  if (!parts.every(part => part.flags & F.StringLiteral)) return undefined;
  return parts.map(part => part.value);
};

/** A literal-valued property every object member has, with disjoint values, or undefined. */
function discriminant(objects) {
  for (const property of checker.getPropertiesOfType(objects[0])) {
    const name = property.getName();
    const sets = objects.map(object => literalsOf(object, name));
    if (sets.some(set => !set)) continue;
    const all = sets.flat();
    if (new Set(all).size === all.length) return { name, sets };
  }
  return undefined;
}

/** A literal-valued property every object member has, its values possibly shared, or undefined. */
function sharedLiteral(objects) {
  return checker.getPropertiesOfType(objects[0]).map(property => property.getName())
    .find(name => objects.every(object => literalsOf(object, name)));
}

function resolveMixedUnion(groups, hint, whole) {
  const known = whole && byType.get(whole);
  if (known !== undefined) {
    defs[known].hints.push(hint);
    return { k: "def", id: known };
  }
  const { strings, numbers, bools, arrays, objects } = groups;
  const onlyObjects = !strings.length && !numbers.length && !bools.length && !arrays.length;
  const tag = onlyObjects ? discriminant(objects) : undefined;
  if (tag) {
    const def = newDef("tagged", hint, whole, { tag: tag.name, variants: [] });
    if (whole) byType.set(whole, def.id);
    const base = def.alias ?? hint;
    objects.forEach((object, index) => {
      const values = tag.sets[index];
      const contentHint = base + pascal(values[0]);
      const content = newDef("struct", contentHint, undefined, { fields: [], inProgress: true, selfReferenced: false });
      content.fields = fieldsOf(checker.getPropertiesOfType(object), contentHint, object, tag.name);
      content.inProgress = false;
      const contentId = dedupeShape(content);
      for (const value of values) def.variants.push({ value, ty: { k: "def", id: contentId } });
    });
    return { k: "def", id: def.id };
  }
  const def = newDef("untagged", hint, whole, { variants: [] });
  if (whole) byType.set(whole, def.id);
  const base = def.alias ?? hint;
  if (numbers.length) def.variants.push({ label: "Number", ty: { k: "number" } });
  if (strings.length) def.variants.push({ label: strings.every(member => member.flags & F.StringLiteral) ? "Literal" : "Text", ty: resolveStrings(strings, `${base}Literal`, undefined) });
  if (bools.length) def.variants.push({ label: "Bool", ty: { k: "bool" } });
  arrays.forEach((array, index) => def.variants.push({ label: arrays.length > 1 ? `List${index}` : "List", ty: resolveObject(array, `${base}List`) }));
  if (objects.length) {
    // Several untagged objects: try the variant with the most required fields first.
    const ordered = [...objects].sort((a, b) => requiredCount(b) - requiredCount(a));
    ordered.forEach((object, index) => def.variants.push({
      label: objects.length > 1 ? `Object${index}` : "Object", ty: resolveObject(object, `${base}Object${objects.length > 1 ? index : ""}`),
    }));
    if (onlyObjects && objects.length > 1) def.tag = sharedLiteral(ordered);
  }
  return { k: "def", id: def.id };
}
const requiredCount = object => checker.getPropertiesOfType(object).filter(property => !(property.flags & ts.SymbolFlags.Optional)).length;

const rootDef = resolveObject(exported("MatchState"), "MatchState");
if (rootDef.k !== "def") throw new Error("MatchState is not a struct.");
// Content the engine reads: catalog definitions (already reachable through the state, which keeps
// definition snapshots) and card behaviors from the rule pack. Number kinds come from the state
// census only, so content-only number fields stay JsNumber; the content round trip checks them.
for (const name of ["CardDefinition", "Behavior"]) {
  if (resolveObject(exported(name), name).k !== "def") throw new Error(`${name} is not a struct.`);
}
const live = defs.filter(def => def.canonical === undefined);

// ---- Recursion: box references inside a strongly connected component ----------------------------

const directTargets = (ty, into) => {
  if (ty.k === "def") into.add(canonical(ty.id));
  else if (ty.k === "nullable") directTargets(ty.of, into);
  else if (ty.k === "tuple") for (const item of ty.items) directTargets(item, into);
  return into;
};
const edges = new Map(live.map(def => {
  const targets = new Set();
  for (const field of def.fields ?? []) directTargets(field.ty, targets);
  for (const variant of def.variants ?? []) directTargets(variant.ty, targets);
  return [def.id, [...targets]];
}));
const component = new Map();
{
  // Tarjan's algorithm, iterative.
  let counter = 0;
  const index = new Map(), low = new Map(), stack = [], onStack = new Set();
  for (const start of edges.keys()) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    index.set(start, counter); low.set(start, counter); counter += 1; stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const [node, at] = frame;
      const targets = edges.get(node) ?? [];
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
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.set(member, node);
        } while (member !== node);
      }
    }
  }
}
const boxed = (from, to) => component.get(from) === component.get(to);

// ---- Number kinds ---------------------------------------------------------------------------------

// Walk the type graph with the harness's position patterns (record-paths.json aliases resolve
// recursive types to the pattern where they first occur) and collect every pattern each number
// type expression occupies.
const aliases = new Map(Object.entries(recordPaths.aliases));
const resolvePattern = pattern => aliases.get(pattern) ?? pattern;
const numberPatterns = new Map();
const defPatterns = new Map();
const valuePatterns = new Set();
const visited = new Set();
const visitType = (ty, pattern) => {
  const resolved = resolvePattern(pattern);
  switch (ty.k) {
    case "number": {
      const patterns = numberPatterns.get(ty) ?? new Set();
      patterns.add(resolved);
      numberPatterns.set(ty, patterns);
      return;
    }
    case "nullable": return visitType(ty.of, resolved);
    case "vec": return visitType(ty.of, `${resolved}.[]`);
    case "map": return visitType(ty.of, `${resolved}.{}`);
    case "tuple": for (const item of ty.items) visitType(item, `${resolved}.[]`); return;
    case "def": return visitDef(canonical(ty.id), resolved);
    case "value": valuePatterns.add(resolved); return;
    default: return;
  }
};
const visitDef = (id, pattern) => {
  const key = `${id}@${pattern}`;
  if (visited.has(key)) return;
  visited.add(key);
  defPatterns.set(id, (defPatterns.get(id) ?? new Set()).add(pattern));
  const def = defs[id];
  for (const field of def.fields ?? []) visitType(field.ty, `${pattern}.${field.name}`);
  for (const variant of def.variants ?? []) visitType(variant.ty, pattern);
};
visitDef(canonical(rootDef.id), "state");
// i64 where the census saw the field and every value it saw, at any of the field's positions, was a
// safe integer. Positions the census never saw hold no value in any state the suite loads, and
// they are the same TypeScript field, so they take the kind of the positions it saw.
const integerType = ty => {
  const seen = [...(numberPatterns.get(ty) ?? [])].map(pattern => numberKinds[pattern]).filter(Boolean);
  return seen.length > 0 && seen.every(entry => entry.kind === "integer");
};

// ---- Final names ----------------------------------------------------------------------------------

const taken = new Set(RESERVED_TYPES);
const nameOf = new Map();
const claim = base => {
  let name = base;
  for (let suffix = 2; taken.has(name); suffix += 1) name = `${base}${suffix}`;
  taken.add(name);
  return name;
};
// Interface and alias names first, so they keep their TypeScript spelling.
for (const def of live) if (def.alias) nameOf.set(def.id, claim(pascal(def.alias)));
for (const def of live) {
  if (nameOf.has(def.id)) continue;
  const uses = new Set(def.hints).size;
  let base = pascal(def.hints[0]);
  if (def.kind === "struct" && uses >= 3 && def.fields.length && def.fields.length <= 3) {
    base = def.fields.map(field => pascal(field.name)).join("");
  } else if (def.kind === "literals" && uses >= 2 && def.values.length <= 3) {
    base = def.values.map(value => pascal(value)).join("Or");
  }
  nameOf.set(def.id, claim(base));
}

// ---- Undeclared fields ----------------------------------------------------------------------------

for (const extra of UNDECLARED_FIELDS) {
  const def = live.find(candidate => nameOf.get(candidate.id) === extra.struct);
  if (!def || def.kind !== "struct") throw new Error(`UNDECLARED_FIELDS names ${extra.struct}, which is not a generated struct.`);
  if (def.fields.some(field => field.name === extra.field)) throw new Error(`${extra.struct}.${extra.field} is declared now; remove it from UNDECLARED_FIELDS.`);
  const at = def.fields.findIndex(field => field.name === extra.after);
  if (at < 0) throw new Error(`${extra.struct} has no field ${extra.after} to place ${extra.field} after.`);
  const field = { name: extra.field, rust: snake(extra.field), ty: { ...extra.type }, optional: true, nullable: false, undeclared: extra.reason };
  def.fields.splice(at + 1, 0, field);
  for (const pattern of defPatterns.get(def.id) ?? []) visitType(field.ty, `${pattern}.${field.name}`);
}
{
  const structNamed = name => {
    const def = live.find(candidate => nameOf.get(candidate.id) === name);
    if (!def || def.kind !== "struct") throw new Error(`FRAME_SPREADS names ${name}, which is not a generated struct.`);
    return def;
  };
  const sources = FRAME_SPREADS.from.map(structNamed);
  // Fields every frame declares are the shared CommandDecisionFrame base.
  const shared = new Set(sources[0].fields.map(field => field.name).filter(name => sources.every(def => def.fields.some(field => field.name === name))));
  for (const target of FRAME_SPREADS.into.map(structNamed)) {
    const added = new Map();
    for (const source of sources) {
      for (const field of source.fields) {
        if (shared.has(field.name) || target.fields.some(existing => existing.name === field.name)) continue;
        const type = JSON.stringify(shapeOf(field.ty)) + (field.nullable ? "|null" : "");
        const earlier = added.get(field.name);
        if (earlier && earlier.type !== type) throw new Error(`FRAME_SPREADS: ${field.name} has different types in ${earlier.from} and ${nameOf.get(source.id)}.`);
        if (earlier) continue;
        added.set(field.name, { type, from: nameOf.get(source.id) });
        const copy = {
          name: field.name, rust: field.rust, ty: JSON.parse(JSON.stringify(field.ty)), optional: true, nullable: field.nullable,
          undeclared: `from ${nameOf.get(source.id)}, ${FRAME_SPREADS.reason}`,
        };
        target.fields.push(copy);
        for (const pattern of defPatterns.get(target.id) ?? []) visitType(copy.ty, `${pattern}.${copy.name}`);
      }
    }
  }
}

// A census position no number field occupies is inside an untyped value (kept as JSON), or a
// field the types do not declare, which the round-trip gate reports as a load error.
const occupied = new Set([...numberPatterns.values()].flatMap(patterns => [...patterns]));
const insideValue = pattern => [...valuePatterns].some(prefix => pattern === prefix || pattern.startsWith(`${prefix}.`));
const unplaced = Object.keys(numberKinds).filter(pattern => !occupied.has(pattern) && !insideValue(pattern));
if (unplaced.length) {
  console.warn(`${unplaced.length} census number positions match no declared field (the round-trip gate reports these):`);
  for (const pattern of unplaced) console.warn(`  ${pattern}`);
}
const numberStats = { integer: 0, float: 0, partial: 0, unseen: 0 };
for (const [ty, patterns] of numberPatterns) {
  const seen = [...patterns].map(pattern => numberKinds[pattern]).filter(Boolean);
  if (integerType(ty)) {
    numberStats.integer += 1;
    if (seen.length < patterns.size) numberStats.partial += 1;
  } else if (seen.length) numberStats.float += 1;
  else numberStats.unseen += 1;
}

// ---- Render ---------------------------------------------------------------------------------------

const rustType = (ty, from, direct = true) => {
  switch (ty.k) {
    case "string": return "String";
    case "number": return integerType(ty) ? "i64" : "JsNumber";
    case "bool": return "bool";
    case "value": return "Value";
    case "nullable": return `Option<${rustType(ty.of, from, direct)}>`;
    case "vec": return `Vec<${rustType(ty.of, from, false)}>`;
    case "map": return `JsRecord<${rustType(ty.of, from, false)}>`;
    case "tuple": return `(${ty.items.map(item => rustType(item, from, direct)).join(", ")})`;
    case "def": {
      const id = canonical(ty.id);
      const name = nameOf.get(id);
      return direct && boxed(from, id) ? `Box<${name}>` : name;
    }
    default: throw new Error(`Unknown type expression ${ty.k}`);
  }
};
const quote = text => JSON.stringify(text);
const variantNames = labels => {
  const used = new Set();
  return labels.map(label => {
    let name = pascal(label);
    if (RESERVED_TYPES.has(name)) name = `${name}Value`;
    let unique = name;
    for (let suffix = 2; used.has(unique); suffix += 1) unique = `${name}${suffix}`;
    used.add(unique);
    return unique;
  });
};

// Accessors for an untagged union's shared literal property: a single-value variant returns its
// literal, a multi-value one asks its field's enum, which then gets `as_str`.
const accessors = new Map();
const needsAsStr = new Set();
for (const def of live) {
  if (def.kind !== "untagged" || !def.tag) continue;
  const names = variantNames(def.variants.map(variant => variant.label));
  const arms = def.variants.map((variant, index) => {
    const struct = defs[canonical(variant.ty.id)];
    const field = struct.fields.find(entry => entry.name === def.tag);
    const literals = field?.ty.k === "def" ? defs[canonical(field.ty.id)] : undefined;
    if (literals?.kind !== "literals") throw new Error(`${nameOf.get(def.id)}: ${def.tag} is not a literal field.`);
    if (literals.values.length === 1) return `            Self::${names[index]}(_) => ${quote(literals.values[0])},`;
    needsAsStr.add(literals.id);
    return `            Self::${names[index]}(value) => value.${field.rust}.as_str(),`;
  });
  accessors.set(def.id, [
    `impl ${nameOf.get(def.id)} {`,
    `    /// The \`${def.tag}\` value of this variant (TypeScript \`value.${def.tag}\`).`,
    `    pub fn ${snake(def.tag)}(&self) -> &'static str {`,
    "        match self {", ...arms, "        }", "    }", "}",
  ].join("\n"));
}

// Structs whose optional struct-typed parts are boxed. A card instance has dozens of optional parts,
// most of them absent on most cards; inline they make every `CardInstance` about 12 KB, which every
// state copy moves once per card. Boxed, an absent part is 8 bytes. A pack `Behavior` (1,894 of them)
// has one part of about a dozen, each up to 6 KB: inline, every behavior is about 27 KB.
const BOXED_OPTIONAL_PARTS = new Set(["CardInstance", "Behavior"]);
const kindOf = new Map(live.map(def => [def.id, def.kind]));
const blocks = [];
for (const def of live) {
  const name = nameOf.get(def.id);
  const origin = def.alias ? `TypeScript \`${def.alias}\`` : `\`${[...new Set(def.hints)].slice(0, 3).join("`, `")}\`${new Set(def.hints).size > 3 ? " and others" : ""}`;
  if (def.kind === "struct") {
    const lines = [`/// ${origin}`, "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]", "#[serde(deny_unknown_fields)]", `pub struct ${name} {`];
    for (const field of def.fields) {
      let inner = rustType(field.ty, def.id);
      if (BOXED_OPTIONAL_PARTS.has(name) && (field.optional || field.nullable) && field.ty.k === "def"
        && kindOf.get(canonical(field.ty.id)) === "struct" && !inner.startsWith("Box<")) inner = `Box<${inner}>`;
      const attributes = [`rename = ${quote(field.name)}`];
      let type = inner;
      if (field.optional) {
        type = field.nullable ? `Option<Option<${inner}>>` : `Option<${inner}>`;
        attributes.push("default", 'skip_serializing_if = "Option::is_none"', 'deserialize_with = "present"');
      } else if (field.nullable) {
        type = `Option<${inner}>`;
        attributes.push('deserialize_with = "required_nullable"');
      }
      if (field.undeclared) lines.push(`    /// Not declared in TypeScript: ${field.undeclared}.`);
      lines.push(`    #[serde(${attributes.join(", ")})]`, `    pub ${field.rust}: ${type},`);
    }
    lines.push("}");
    blocks.push(lines.join("\n"));
  } else if (def.kind === "literals") {
    const names = variantNames(def.values);
    const lines = [`/// ${origin}`, "#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]", `pub enum ${name} {`];
    def.values.forEach((value, index) => lines.push(`    #[serde(rename = ${quote(value)})]`, `    ${names[index]},`));
    lines.push("}");
    if (needsAsStr.has(def.id)) {
      lines.push("", `impl ${name} {`, "    /// The TypeScript string literal.", "    pub fn as_str(self) -> &'static str {", "        match self {");
      def.values.forEach((value, index) => lines.push(`            Self::${names[index]} => ${quote(value)},`));
      lines.push("        }", "    }", "}");
    }
    blocks.push(lines.join("\n"));
  } else if (def.kind === "tagged") {
    const names = variantNames(def.variants.map(variant => variant.value));
    const lines = [`/// ${origin}`, "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]", `#[serde(tag = ${quote(def.tag)})]`, `pub enum ${name} {`];
    def.variants.forEach((variant, index) => lines.push(`    #[serde(rename = ${quote(variant.value)})]`, `    ${names[index]}(${rustType(variant.ty, def.id)}),`));
    lines.push("}");
    blocks.push(lines.join("\n"));
  } else if (def.kind === "untagged") {
    const names = variantNames(def.variants.map(variant => variant.label));
    const lines = [`/// ${origin}`, "#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]", "#[serde(untagged)]", `pub enum ${name} {`];
    def.variants.forEach((variant, index) => lines.push(`    ${names[index]}(${rustType(variant.ty, def.id)}),`));
    lines.push("}");
    if (accessors.has(def.id)) lines.push("", accessors.get(def.id));
    blocks.push(lines.join("\n"));
  }
}

const counts = live.reduce((totals, def) => ({ ...totals, [def.kind]: (totals[def.kind] ?? 0) + 1 }), {});
const text = `${[
  "// @generated by tools/kernel-parity/rust-model.mjs from the TypeScript `MatchState` type. Do not edit;",
  "// change the TypeScript types and regenerate with `node tools/kernel-parity/rust-model.mjs`.",
  `// ${live.length} types: ${Object.entries(counts).map(([kind, count]) => `${count} ${kind}`).join(", ")}.`,
  `// Number fields: ${numberStats.integer} i64 (only safe integers in the census; ${numberStats.partial} of them seen at only some of their`,
  `// positions); JsNumber for ${numberStats.float} with fractional or unsafe values and ${numberStats.unseen} never seen. Census: generated/number-kinds.json.`,
  "",
  "use super::{JsNumber, JsRecord, present, required_nullable};",
  "use serde::{Deserialize, Serialize};",
  "use serde_json::Value;",
  "",
  blocks.join("\n\n"),
].join("\n")}\n`;

if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(output, "utf8"); } catch { /* missing counts as stale */ }
  if (current.replace(/\r\n/g, "\n") !== text) {
    console.error("crates/b5-kernel/src/model/generated.rs is out of date. Run node tools/kernel-parity/rust-model.mjs.");
    process.exit(1);
  }
  console.log(`Rust model current: ${live.length} types`);
} else {
  writeFileSync(output, text);
  console.log(`${live.length} types (${Object.entries(counts).map(([kind, count]) => `${count} ${kind}`).join(", ")}) -> ${output}`);
}
