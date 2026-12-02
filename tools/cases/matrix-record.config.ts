import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { defineConfig } from "vitest/config";
import cases from "./vitest.config";

const out = process.env.B5_CASES_MATRIX_OUT;
if (!out) throw new Error("Run the matrix recorder via matrix-record.mjs");

const setup = fileURLToPath(new URL("./matrix-record.setup.ts", import.meta.url));
const root = cases.root!;
const matrix = "packages/rules-fixtures/src/card-matrix";
const dispatcher = matrix + "/probes.ts";
const registrar = matrix + "/register-shard.ts";
const layers = new Map([
  ["probeCore", "core"],
  ["probeMechanism", "mechanism"],
  ["probeProperty", "property"],
  ["probeTypeInteraction", "type-interaction"],
  ["probeSpot", "spot"],
]);

function from(fromDirectory: string, file: string): string {
  return relative(fromDirectory, file).replaceAll("\\", "/");
}

function instrument(code: string, id: string, file: string): string {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const calls = new Map<string, { module: string; name: string }>();
  for (const declaration of source.statements.filter(ts.isImportDeclaration)) {
    if (!ts.isStringLiteral(declaration.moduleSpecifier)) continue;
    const specifier = declaration.moduleSpecifier.text;
    const named = declaration.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    if (file === registrar ? specifier !== "./probes" : !specifier.startsWith(".") || ["../helpers", "./inject"].includes(specifier)) continue;
    const module = from(root, resolve(dirname(id), specifier) + ".ts");
    for (const item of named.elements) {
      const name = (item.propertyName ?? item.name).text;
      if (!item.isTypeOnly && name !== "finishDiscardChoices") calls.set(item.name.text, { module, name });
    }
  }

  const edits: { start: number; end: number; text: string }[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const local = node.expression.text;
      const call = calls.get(local);
      if (call) {
        const [module, name] = [JSON.stringify(call.module), JSON.stringify(call.name)];
        const layer = layers.get(call.name);
        if (file === registrar && !layer) throw new Error(`Unknown matrix layer: ${call.name}`);
        const text = file === registrar
          ? `recordLayer(${module}, ${name}, ${JSON.stringify(layer)}, ${local})`
          : `recordProbe(${module}, ${name}, ${local})`;
        edits.push({ start: node.expression.getStart(source), end: node.expression.end, text });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!edits.length) throw new Error(`No matrix call sites found in ${file}`);
  let transformed = code;
  for (const edit of edits.reverse()) {
    transformed = transformed.slice(0, edit.start) + edit.text + transformed.slice(edit.end);
  }
  // Keep the original module graph and live imports. Wrap only the dispatcher call sites.
  const recorder = JSON.stringify(from(dirname(id), setup));
  return `import { recordProbe, recordLayer } from ${recorder};\n${transformed}`;
}

export default defineConfig({
  ...cases,
  cacheDir: join(out, "vite-cache"),
  plugins: [{
    name: "matrix-case-recorder",
    enforce: "pre",
    transform(code, id) {
      const file = from(root, id);
      if (file === dispatcher || file === registrar) return instrument(code, id, file);
    },
  }],
  test: {
    ...cases.test,
    include: ["packages/rules-fixtures/src/card-matrix/card-matrix-0[1-8].test.ts"],
    setupFiles: [setup],
    reporters: ["dot", "json"],
    outputFile: { json: join(out, "vitest.json") },
  },
});
