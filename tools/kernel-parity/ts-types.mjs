// Shared TypeScript type access for the kernel-parity generators (record-paths.mjs and
// rust-model.mjs), so both classify records and structs by the same rule.
import ts from "typescript";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export { ts };
export const root = fileURLToPath(new URL("../..", import.meta.url));
export const entry = join(root, "tools/kernel-parity/record-paths.entry.ts");
const rootSlashed = root.replaceAll("\\", "/");

/**
 * Declared types the engine stores more into than they declare. TypeScript accepts the extra
 * fields because they arrive through non-literal assignments, so the generators read the declared
 * type as the wider one. Each entry names the declaring file, the type, and the exported
 * replacement in record-paths.entry.ts.
 */
export const SUBSTITUTIONS = [
  {
    file: "packages/engine-kernel/src/model.ts",
    name: "ChoiceOption",
    replacement: "RulesApiChoiceOption",
    reason: "pending choices hold the rules-api ChoiceOption the engine builds, with its preview fields",
  },
];

/** Type-check the entry file and return its checker, exported types and substitution rule. */
export function loadTypes() {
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
  const exported = name => {
    const symbol = exports.find(candidate => candidate.getName() === name);
    if (!symbol) throw new Error(`The entry file does not export ${name}.`);
    return checker.getDeclaredTypeOfSymbol(symbol);
  };
  const replacements = new Map(SUBSTITUTIONS.map(entry => [`${entry.file}#${entry.name}`, exported(entry.replacement)]));
  /** The type to read in place of `type`: its substitution, or itself. */
  const substitute = type => {
    const symbol = type.aliasSymbol ?? type.symbol;
    const declaration = symbol?.declarations?.[0];
    if (!declaration) return type;
    const file = declaration.getSourceFile().fileName.replaceAll("\\", "/");
    const relativeFile = file.startsWith(rootSlashed) ? file.slice(rootSlashed.length) : file;
    return replacements.get(`${relativeFile}#${symbol.getName()}`) ?? type;
  };
  return { checker, exported, substitute };
}

/**
 * Index signatures, `Record<K, V>` and `Partial<Record<K, V>>`. Over literal key unions the last
 * two resolve to mapped types with declared properties; their keys are still data, inserted in play
 * order. `Partial<Interface>` is a mapped type too, but its keys are fields, so the written form
 * decides.
 */
export function isRecordLike(checker, type) {
  if (checker.getIndexInfoOfType(type, ts.IndexKind.String)) return true;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  const text = checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias);
  return /^(Readonly<|Partial<|Required<)*Record</.test(text);
}

/** The value types a record holds: the index signature, or each declared key's type. */
export function recordValueTypes(checker, type) {
  const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
  if (index) return [index.type];
  return checker.getPropertiesOfType(type).map(property => checker.getTypeOfSymbol(property));
}
