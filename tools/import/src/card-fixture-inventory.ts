import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { buildCardTestPlan } from "../../../packages/rules-fixtures/src/card-matrix/plan";

const RULESET = "published-original-v1";
const slash = (path: string) => path.replaceAll("\\", "/");
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const tokens = (value: unknown, prefix = ""): string[] => {
  if (Array.isArray(value)) return [...new Set(value.flatMap(v => tokens(v, `${prefix}[]`)))];
  if (value && typeof value === "object") return Object.entries(value).filter(([key]) => key !== "id")
    .flatMap(([key, v]) => tokens(v, prefix ? `${prefix}.${key}` : key));
  return prefix ? [prefix] : [];
};

/** A source inventory for review; registration and string references are not behavioral proof. */
export function buildCardFixtureInventory(root: string) {
  const references = new Map<string, Array<{ file: string; line: number }>>();
  const sourceHashes: Record<string, string> = {};
  function walk(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!entry.name.endsWith(".ts")) continue;
      const file = slash(relative(root, path));
      const source = readFileSync(path, "utf8"); sourceHashes[file] = hash(source);
      // Matrix dispatch tables are registration, not independent fixture evidence.
      if (file.includes("/card-matrix/") || entry.name === "audit-card-dispatch.ts") continue;
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      const hasAssertions = /\bexpect\s*\(/.test(source);
      if (!hasAssertions) continue;
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node)) {
          const list = references.get(node.text) ?? [];
          const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
          if (!list.some(r => r.file === file && r.line === line)) list.push({ file, line });
          references.set(node.text, list);
        }
        ts.forEachChild(node, visit);
      };
      visit(ast);
    }
  }
  walk(join(root, "packages/rules-fixtures/src"));
  for (const file of ["packages/card-catalog/src/generated/owner-pool.json", "packages/card-behaviors/src/index.ts",
    "packages/card-behaviors/src/card-rules.v1.json",
    "packages/engine-kernel/src/engine.ts", "packages/engine-kernel/src/stats.ts"]) {
    sourceHashes[file] = hash(readFileSync(join(root, file), "utf8"));
  }
  const cards = CATALOG.filter(c => /^(owner:|published\.)/.test(c.id) && c.coverageByRuleset[RULESET] === "enabled")
    .map(card => {
      const plan = buildCardTestPlan(card);
      const evidence = [card.id, card.name, plan.behaviorId, plan.behaviorId?.replace(/@cost=.*/, "")]
        .filter((s): s is string => !!s).flatMap(s => references.get(s) ?? []);
      const sourceReferences = [...new Map(evidence.map(e => [`${e.file}:${e.line}`, e])).values()]
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
      return { id: card.id, name: card.name, type: card.primaryType, behaviorId: plan.behaviorId,
        effectiveText: card.effectiveTextByRuleset[RULESET], clarificationIds: card.clarificationIds,
        ruleFields: [...new Set(tokens(plan.behavior))].sort(), mechanisms: plan.mechanismKeys,
        interactionTypes: plan.interactsWith, sourceReferences,
        classification: plan.vanilla ? "printed-body-and-traits" : sourceReferences.length ? "fixture-source-linked" : "needs-fixture-review" };
    }).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { schema: "b5.card-fixture-inventory.v1", rulesetId: RULESET,
    note: "Source references locate assertions for human review. They do not certify every rule clause, native path, lifetime, or sampled pairing. Passing validation is recorded separately.",
    counts: { enabled: cards.length, owner: cards.filter(c => c.id.startsWith("owner:")).length,
      published: cards.filter(c => c.id.startsWith("published.")).length,
      printedBodyAndTraits: cards.filter(c => c.classification === "printed-body-and-traits").length,
      needingFixtureReview: cards.filter(c => c.classification === "needs-fixture-review").length },
    sourceHashes: Object.fromEntries(Object.entries(sourceHashes).sort(([a], [b]) => a.localeCompare(b))), cards };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const inventory = buildCardFixtureInventory(root);
  const target = join(root, "docs/generated/enabled-card-fixture-inventory.json");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(inventory, null, 2) + "\n");
  console.log(JSON.stringify({ file: slash(relative(root, target)), ...inventory.counts,
    missing: inventory.cards.filter(c => c.classification === "needs-fixture-review").map(c => ({ id: c.id, name: c.name })) }));
  if (inventory.counts.needingFixtureReview) process.exitCode = 1;
}
