// Usage: node tools/kernel-parity/rust-case-frontier.mjs <report.json> [baseline.json]
// Redirect stdout to retain the task list. Exit 1 for a failed case, a pass regression,
// or a changed case inventory when a full baseline report is supplied.
import { readFileSync } from "node:fs";

const [currentPath, baselinePath, ...extra] = process.argv.slice(2);
if (!currentPath || extra.length) {
  console.error("Usage: node tools/kernel-parity/rust-case-frontier.mjs <report.json> [baseline.json]");
  process.exit(2);
}

function readReport(path) {
  const { tests } = JSON.parse(readFileSync(path, "utf8"));
  const byCase = new Map();
  const occurrences = new Map();
  const totals = { pass: 0, unsupported: 0, fail: 0 };
  for (const test of tests) {
    const { file, test: name, outcome } = test;
    if (typeof file !== "string" || typeof name !== "string" || !Object.hasOwn(totals, outcome)) {
      throw new Error(`Invalid case report row in ${path}`);
    }
    // A few source tests have identical names in one file.
    const identity = JSON.stringify([file, name]);
    const occurrence = (occurrences.get(identity) ?? 0) + 1;
    occurrences.set(identity, occurrence);
    byCase.set(JSON.stringify([file, name, occurrence]), test);
    totals[outcome]++;
  }
  return { tests, byCase, totals };
}

function unsupportedStep(test) {
  const match = /^step (\d+): /.exec(test.detail);
  if (!match) return null;
  const step = Number(match[1]);
  if (!Number.isSafeInteger(step)) return null;
  return { step, reason: test.detail.slice(match[0].length) };
}

const current = readReport(currentPath);
const failures = current.tests.filter(({ outcome }) => outcome === "fail");
const byReason = new Map();
for (const test of current.tests) {
  if (test.outcome !== "unsupported") continue;
  const reason = test.detail.replace(/^step \d+: /, "");
  const group = byReason.get(reason) ?? { reason, count: 0, caseFiles: new Map() };
  group.count++;
  group.caseFiles.set(test.file, (group.caseFiles.get(test.file) ?? 0) + 1);
  byReason.set(reason, group);
}
const groups = [...byReason.values()]
  .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
  .map(({ caseFiles, ...group }) => ({
    ...group,
    caseFiles: Object.fromEntries([...caseFiles].sort(([a], [b]) => a.localeCompare(b))),
  }));
const report = { totals: current.totals, failures, groups };
if (baselinePath) {
  const baseline = readReport(baselinePath);
  const unsupportedToUnsupported = {
    laterStep: 0,
    earlierStep: 0,
    changedGuardAtSameStep: 0,
    unchangedAtSameStep: 0,
    missingStepIndex: 0,
  };
  const comparison = {
    totals: baseline.totals,
    newlyPassing: 0,
    unsupportedToUnsupported,
    regressions: [],
    added: [],
    removed: [],
  };
  for (const [identity, test] of current.byCase) {
    const previous = baseline.byCase.get(identity);
    if (!previous) comparison.added.push(JSON.parse(identity));
    else if (previous.outcome === "pass" && test.outcome !== "pass") comparison.regressions.push(test);
    else if (previous.outcome !== "pass" && test.outcome === "pass") comparison.newlyPassing++;
    else if (previous.outcome === "unsupported" && test.outcome === "unsupported") {
      const before = unsupportedStep(previous);
      const after = unsupportedStep(test);
      if (!before || !after) unsupportedToUnsupported.missingStepIndex++;
      else if (after.step > before.step) unsupportedToUnsupported.laterStep++;
      else if (after.step < before.step) unsupportedToUnsupported.earlierStep++;
      else if (after.reason !== before.reason) unsupportedToUnsupported.changedGuardAtSameStep++;
      else unsupportedToUnsupported.unchangedAtSameStep++;
    }
  }
  for (const identity of baseline.byCase.keys()) {
    if (!current.byCase.has(identity)) comparison.removed.push(JSON.parse(identity));
  }
  report.comparison = comparison;
  if (comparison.regressions.length || comparison.added.length || comparison.removed.length) {
    process.exitCode = 1;
  }
}
if (failures.length) process.exitCode = 1;
console.log(JSON.stringify(report, null, 2));
