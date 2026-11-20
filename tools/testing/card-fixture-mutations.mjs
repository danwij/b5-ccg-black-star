import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
if (!existsSync(join(root, "validation-workspace.json")) || existsSync(join(root, "frozen-run.json"))) {
  throw new Error("Mutation checks require an editable experiment:workspace validation directory.");
}
const sha = text => createHash("sha256").update(text).digest("hex");
const engineFile = "packages/engine-kernel/src/engine.ts", statsFile = "packages/engine-kernel/src/stats.ts";
const nativeFile = "packages/rules-fixtures/src/enabled-card-audit.test.ts", seedFile = "packages/rules-fixtures/src/published-seed-audit.test.ts";
const engine = readFileSync(join(root, engineFile), "utf8"), stats = readFileSync(join(root, statsFile), "utf8");
const original = new Map([[engineFile, engine], [statsFile, stats]]);
const output = join(root, ".test-results", `${new Date().toISOString().replace(/[:.]/g, "-")}-card-audit-mutations`);
mkdirSync(output, { recursive: true });
for (const [file, text] of original) {
  const local = relative(realpathSync(root), realpathSync(join(root, file)));
  if (isAbsolute(local) || local.startsWith("..")) throw new Error("Cannot mutate a source junction or external file.");
  const backup = join(output, "originals", file); mkdirSync(dirname(backup), { recursive: true }); writeFileSync(backup, text);
}
const skipOp = op => [`(op.op === "${op}") {`, `(op.op === "${op}") { continue; // audit effect suppression\n`];
const cases = [
  ["protection", "owner:278", "^owner:278 native protection", ...skipOp("grantHalfDamageWhenAttacked"), "play"],
  ["boost", "owner:483", "^owner:483 group boost", ...skipOp("continuousAbility"), "activate"],
  ["alternate", "owner:1272", "^owner:1272 alternate participation", ...skipOp("grantAlternateParticipation"), "play"],
  ["political", "owner:227", "^owner:227 political delta 1", ...skipOp("adjustTension"), "play"],
  ["ready-heal", "owner:416", "^Du.Nar heals one normal", "if (heal > 0 && card.normalDamage > 0", "if (false && heal > 0 && card.normalDamage > 0", "pass"],
  ["fleet-condition", "owner:525", "^owner:525 actual fleet participation", "if (militaryWhile) total += militaryWhileBonus(state, card, militaryWhile);", "if (false && militaryWhile) total += militaryWhileBonus(state, card, militaryWhile);", "support", statsFile],
  ["mark-aftermath", "owner:997", "^owner:997 native participant mark", ...skipOp("addMark"), "aftermath"],
  ["location-aftermath", "owner:1707", "^Wrong Place and Time targets.*neutralization", ...skipOp("dealSevereDamage"), "aftermath"],
  ["outside-vote", "owner:1298", "^Secrets of Success native target.*yes,yes", ...skipOp("playerVoteTakeOutsideIntoHand"), "play"],
  ["picket", "owner:1092", "^Picket Duty native placement", ...skipOp("grantOtherConflictParticipantsCannotBeAttacked"), "place"],
  ["spin-doctors", "owner:1384", "^Spin Doctors halves actual damage", ...skipOp("grantParticipantHalfDamage"), "activate"],
  ["stealth", "owner:1400", "^Stealth Technology native sponsorship.*Doom=false", "enhancementHalf = true;", "enhancementHalf = false;", "sponsor"],
  ["authority", "owner:98", "^Assume Authority native declaration and winning power", ...skipOp("powerBonus"), "declare"],
  ["seed-aide", "published.non-aligned-aide", "^published.non-aligned-aide pays one printed", ...skipOp("addConflictSupport"), "activate", engineFile, seedFile],
  ["seed-captain", "published.non-aligned-captain", "^published.non-aligned-captain returns only the top", ...skipOp("returnTopFleetToHand"), "activate", engineFile, seedFile],
];
const boundaryCases = [
  ["blanked-own-ability", "owner:525", "^owner:525 ", "const militaryWhile = !cardTextBlanked(state, card, catalog) ? behavior?.fleet?.militaryWhile : undefined;", "const militaryWhile = behavior?.fleet?.militaryWhile;", undefined, statsFile, "packages/rules-fixtures/src/blanked-card-abilities-audit.test.ts"],
  ["blanked-own-combat", "owner:164", "^owner:164 ", "const permanentHalf = !this.hostTextBlanked(card) && Boolean(this.behavior(card)?.fleet?.halfDamageWhenAttacked);", "const permanentHalf = Boolean(this.behavior(card)?.fleet?.halfDamageWhenAttacked);", undefined, engineFile, "packages/rules-fixtures/src/blanked-card-combat-audit.test.ts"],
  ["blanked-attachment", "owner:156", "^owner:156 ", 'const reduction = this.behavior(attached)?.enhancement?.hostAttackDamageReduction ?? 0;\n      if (this.hostTextBlanked(attached)) continue;', 'const reduction = this.behavior(attached)?.enhancement?.hostAttackDamageReduction ?? 0;', undefined, engineFile, "packages/rules-fixtures/src/blanked-attachment-combat-audit.test.ts"],
  ["blanked-activation", "owner:483", "^owner:483 ", 'if (this.hostTextBlanked(card)) continue;\n      const behavior = this.behavior(card);\n      const shared=this.activationChoices(card);', 'const behavior = this.behavior(card);\n      const shared=this.activationChoices(card);', undefined, engineFile, "packages/rules-fixtures/src/blanked-activation-audit.test.ts"],
  ["inactive-source", "owner:421", "^owner:421 .*source in hand", 'if (card.zone !== "innerCircle" && card.zone !== "support" && !(card.zone==="agenda" && !card.faceDown && this.activationChoices(card).length>0)) continue;', 'if (card.definitionId !== "owner:421" && card.zone !== "innerCircle" && card.zone !== "support" && !(card.zone==="agenda" && !card.faceDown && this.activationChoices(card).length>0)) continue;', undefined, engineFile, "packages/rules-fixtures/src/activated-source-zones-audit.test.ts"],
  ["command-replay", "published.non-aligned-aide", "^published.non-aligned-aide same-engine command replay", "private resolveAction(actor: string, option: string, mercenary: boolean): void {", 'private resolveAction(actor: string, option: string, mercenary: boolean): void {\n    if (option === "pass") return;', "pass", engineFile, seedFile],
];
const summary = { schema: "b5.card-audit-mutations.v1", node: process.version, workers: 1,
  validationManifestSha256: sha(readFileSync(join(root, "validation-workspace.json"))),
  candidateHashes: Object.fromEntries([...original].map(([file, text]) => [file, sha(text)])), results: [] };
summary.sourceHashes = {};
function recordSources(directory) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) recordSources(file);
    else if (entry.name.endsWith(".ts")) summary.sourceHashes[file] = sha(readFileSync(join(root, file)));
  }
}
recordSources("packages/rules-fixtures/src");
summary.sourceHashes["packages/card-behaviors/src/index.ts"] = sha(readFileSync(join(root, "packages/card-behaviors/src/index.ts")));
summary.sourceHashes["packages/card-behaviors/src/card-rules.v1.json"] = sha(readFileSync(join(root, "packages/card-behaviors/src/card-rules.v1.json")));
function run(name, files, pattern) {
  const directory = join(output, name); mkdirSync(join(directory, "temp"), { recursive: true });
  const report = join(directory, "vitest.json");
  const args = ["node_modules/vitest/vitest.mjs", "run", ...files, "--maxWorkers=1", "--reporter=json", `--outputFile=${report}`, ...(pattern ? ["--testNamePattern", pattern] : [])];
  const env = { ...process.env, TEMP: join(directory, "temp"), TMP: join(directory, "temp"), TMPDIR: join(directory, "temp") }; delete env.B5_MATRIX_CARD_IDS;
  const start = performance.now(), result = spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8" });
  writeFileSync(join(directory, "stdout.txt"), result.stdout ?? ""); writeFileSync(join(directory, "stderr.txt"), result.stderr ?? "");
  const data = existsSync(report) ? JSON.parse(readFileSync(report, "utf8")) : undefined;
  const failures = data?.testResults.flatMap(file => file.assertionResults.filter(t => t.status === "failed").map(t => ({ name: t.fullName, messages: t.failureMessages }))) ?? [];
  const record = { name, command: [process.execPath, ...args], pattern, exitCode: result.status, durationMs: Math.round(performance.now() - start), total: data?.numTotalTests, passed: data?.numPassedTests, failed: data?.numFailedTests, failures };
  writeFileSync(join(directory, "result.json"), JSON.stringify(record, null, 2) + "\n");
  return record;
}
function assertRestored() { for (const [file, text] of original) if (readFileSync(join(root, file), "utf8") !== text) throw new Error(`Candidate was not restored: ${file}`); }
function mutate(name, file, before, after, testFile, pattern) {
  assertRestored(); const source = original.get(file);
  const newline = source?.includes("\r\n") ? "\r\n" : "\n";
  const anchor = new RegExp(before.split(/\r?\n/).map(line => line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\r?\\n"), "g");
  const matches = source ? [...source.matchAll(anchor)] : [];
  after = after.replace(/\r?\n/g, newline);
  if (!source || matches.length !== 1) throw new Error(`Mutation anchor must occur once: ${name} (${matches.length})`);
  before = matches[0][0];
  const mutated = source.replace(before, after), target = join(root, file), directory = join(output, name); mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "mutation.json"), JSON.stringify({ file, before, after, candidateSha256: sha(source), mutatedSha256: sha(mutated) }, null, 2));
  let result;
  try { writeFileSync(target, mutated); result = run(name, [testFile], pattern); }
  finally { writeFileSync(target, source); assertRestored(); }
  const detected = result.exitCode !== 0 && result.failed > 0 && result.failures.length > 0 && result.failures.every(f => new RegExp(pattern).test(f.name));
  summary.results.push({ ...result, detected }); writeFileSync(join(output, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify({ name, detected, failed: result.failed }));
  if (!detected) throw new Error(`Probe did not detect the intended mutation: ${name}`);
}
const baseline = run("baseline", [nativeFile, seedFile]);
summary.baseline = baseline;
if (baseline.exitCode !== 0 || !baseline.passed || baseline.failed) throw new Error("The unmodified focused baseline must pass.");
const selectedNames = process.argv.find(arg => arg.startsWith("--case="))?.slice(7).split(",");
const selectedCases = (process.argv.includes("--boundaries") ? boundaryCases : cases).filter(c => !selectedNames || selectedNames.includes(c[0]));
if (!selectedCases.length || selectedNames?.some(name => !selectedCases.some(c => c[0] === name))) throw new Error("Unknown mutation case selection.");
for (const [name, id, pattern, before, after, action, file = engineFile, testFile = nativeFile] of selectedCases) {
  mutate(`${name}-effect-suppressed`, file, before, after, testFile, pattern);
  if (!action) continue;
  const method = action === "declare" ? "private resolveDeclare(actor: string, option: string): void {"
    : action === "aftermath" ? "private resolveAftermath(actor: string, option: string): void {"
    : "private resolveAction(actor: string, option: string, mercenary: boolean): void {";
  const condition = action === "pass" ? 'option === "pass"' : `option.startsWith(${JSON.stringify(action + ":")}) && this.state.instances[option.split(":")[1]]?.definitionId === ${JSON.stringify(id)}`;
  mutate(`${name}-known-legal-rejected`, engineFile, method, `${method}\n    if (${condition}) throw new Error("AUDIT_MUTATION_REJECT");`, testFile, pattern);
}
assertRestored(); summary.restored = true; summary.final = run("restored-baseline", [nativeFile, seedFile]);
writeFileSync(join(output, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ directory: relative(root, output), mutations: summary.results.length, detected: summary.results.filter(r => r.detected).length, restored: true, finalPassed: summary.final.exitCode === 0 }));
if (summary.final.exitCode !== 0) process.exitCode = 1;
