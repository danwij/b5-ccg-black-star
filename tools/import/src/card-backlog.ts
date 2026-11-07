import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CARD_BACKLOG_PLAN } from "./card-backlog-plan";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const ruleset = "published-original-v1";
type Card = { id: string; name: string; primaryType: string; effectiveTextByRuleset: Record<string, string>; coverageByRuleset: Record<string, string> };
const cards: Card[] = JSON.parse(readFileSync(join(root, "packages/card-catalog/src/generated/owner-pool.json"), "utf8"));
const byId = new Map(cards.map(card => [card.id, card]));
const assigned = new Set<string>();
const taskIds = new Set<string>();
const tasks = CARD_BACKLOG_PLAN.map(task => {
  if (taskIds.has(task.id)) throw new Error(`Duplicate task ${task.id}`);
  taskIds.add(task.id);
  const members = task.cards.map(number => {
    const id = `owner:${number}`;
    const card = byId.get(id);
    if (!card || assigned.has(id)) throw new Error(`Unknown or duplicate card ${id}`);
    assigned.add(id);
    return { id, name: card.name, type: card.primaryType, coverage: card.coverageByRuleset[ruleset], effectiveText: card.effectiveTextByRuleset[ruleset] };
  });
  return { ...task, blockedCount: members.filter(card => card.coverage === "blocked").length, cards: members };
});
const blocked = cards.filter(card => card.coverageByRuleset[ruleset] === "blocked");
const unreviewed = blocked.filter(card => !assigned.has(card.id));
const assessed = blocked.length - unreviewed.length;
const output = {
  ruleset,
  assessmentDate: "2026-10-21",
  scope: "Curated text-and-code assessments, initially the first three blocked printings of each primary type, expanded by shared mechanisms during implementation. Completed groups retain reusable evidence; planning-only groups are not adjudicated unlock estimates.",
  blockedCount: blocked.length,
  assessedBlockedCount: assessed,
  unreviewedCount: unreviewed.length,
  tasks,
  unreviewed: unreviewed.map(card => ({ id: card.id, name: card.name, type: card.primaryType, category: "unreviewed" })),
};
writeFileSync(join(root, "tools/import/out/card-backlog.json"), JSON.stringify(output, null, 2) + "\n");
const lines = [
  "# Card mechanism backlog", "",
  `Ruleset: ${ruleset}. Initial assessment: ${output.assessmentDate}.`, "",
  output.scope, "",
  `Current generated pool: ${blocked.length} blocked printings; ${assessed} assessed; ${unreviewed.length} unreviewed. ${tasks.length} work packages cover the assessed sample. These are not ${tasks.length} missing engine primitives.`, "",
  "## How to use", "",
  "- existing-functionality: mapping candidate; verify every clause against the hook before enabling.",
  "- extension-needed: reuse named infrastructure, then implement and test the listed gap.",
  "- new-mechanism-candidate: cross-cutting behavior needs a deeper engine audit before deciding whether it is genuinely new.",
  "- rules-clarification-needed: use when a specific unresolved ruling blocks a worksheet; none assigned solely from text in this initial pass.",
  "- unreviewed: no capability estimate yet. All remaining blocked printings are explicitly recorded in the JSON export.", "",
  "Counts are candidate coverage, not promised unlocks. A package may contain several capabilities; separate per-card differences before implementation. No coverage state is changed by this backlog.", "",
  "## Initial implementation order", "",
  "1. Crusade variants require a bounded setup/identity/target-protection extension; pileTrait-only mapping failed the full-text audit.",
  "2. Typed next-sponsor discounts, construction banks and group sponsorship authority are implemented; reuse them for matching printings. Kha'Mak's direct rating accounting is also implemented.",
  "3. Review homeworld-replacement and persistent-conflict-results: shared entry/lifecycle work across two printings each, with distinct follow-up effects.",
  "4. Review scoped-effect-immunity before scheduling implementation. The former discard-replacement-offer assessment is consolidated into discard-destinations-five with immediate paid response and lifecycle evidence.", "",
  "This order uses reuse and bounded scope within the sample, not a claim about the highest-yield mechanisms across the whole pool. Next, expand by matching text in these families, then reassess priority using fully reviewed dependencies.", "",
  "## Work packages", "",
];
for (const task of tasks) {
  lines.push(`### ${task.id}`, "", `Classification: ${task.category}. Currently blocked: ${task.blockedCount}.`, "",
    `Capability: ${task.capability}.`, "", "Cards:", "",
    ...task.cards.map(card => `- ${card.name} (${card.id}; ${card.type}; ${card.coverage})`), "",
    `Existing code to inspect: ${task.evidence}.`, "", `Remaining assessment/work: ${task.gap}`, "",
    `Acceptance focus: ${task.acceptance}`, "");
}
lines.push("## Completion gate and maintenance", "",
  "Before implementing a package, complete the behavior worksheet: published errata/rulings, entry/timing/cost/target clauses, dynamic versus snapshot values, duration, blanking, control changes, teardown and reversal. A rules question becomes a concrete clarification task with source locators; this initial classification does not settle it.", "",
  "Enable only after legal/illegal command scenarios, applicable lifecycle and recovery tests, a distinguishing interaction, and all five card-matrix layers pass. Follow docs/card-testing.md. Shared work must cover every clause of each printing before that printing is enabled.", "",
  "Maintain curated assessments in tools/import/src/card-backlog-plan.ts. Run npm run triage:cards and then npm run backlog:cards to refresh current coverage and counts. Enabled sample cards remain visible as completed coverage; unreviewed contains only currently blocked cards. Reclassification is manual, not a text-parser claim of support.", "");
writeFileSync(join(root, "docs/generated/card-backlog.md"), lines.join("\n"));
console.log(JSON.stringify({ blocked: blocked.length, assessed, unreviewed: unreviewed.length, packages: tasks.length }));
