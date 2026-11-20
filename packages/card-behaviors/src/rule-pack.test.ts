import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { BEHAVIORS, getBehavior } from "./index";
import { cardRulePack } from "./rule-pack";

it("type-checks the portable pack as card behavior data", () => {
  const folder = dirname(fileURLToPath(import.meta.url));
  const filename = join(folder, "card-rules.typecheck.ts");
  const payload = readFileSync(join(folder, "card-rules.v1.json"), "utf8");
  const options: ts.CompilerOptions = {
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022, noEmit: true, resolveJsonModule: true,
    strict: true, skipLibCheck: true, types: [],
  };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile;
  const input = 'import type { CardRulePack } from "./rule-pack";\nconst pack: CardRulePack = ' + payload;
  host.getSourceFile = (file, target, onError, createNew) =>
    file === filename ? ts.createSourceFile(file, input, target) : original(file, target, onError, createNew);
  const program = ts.createProgram([filename], options, host);
  const source = program.getSourceFile(filename)!;
  const diagnostics = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
  expect(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => folder, getNewLine: () => "\n",
  })).toBe("");
}, 30_000);

it("preserves registry identity for definitions and aliases", () => {
  for (const behavior of BEHAVIORS) expect(getBehavior(behavior.id)).toBe(behavior);
  for (const [alias, target] of Object.entries(cardRulePack.aliases)) {
    expect(getBehavior(alias)).toBe(getBehavior(target));
    expect(getBehavior(`${alias}@cost=17`)?.event?.influenceCost).toBe(17);
  }
});
