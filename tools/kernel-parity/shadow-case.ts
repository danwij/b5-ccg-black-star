// Replay shadow-harness case files without Vitest, under the harness comparison rule.
//
//   npx tsx tools/kernel-parity/shadow-case.ts <kernel-parity binary | b5_kernel.node> <case.json>...
//
// Exits non-zero unless every case matches.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { Comparison, compareCommand } from "./shadow-compare";

type Json = Record<string, unknown>;
type Envelope = { ok: boolean; value?: unknown; error?: string };
type Exchange = { request: Json; expected: Envelope };

const [runner, ...cases] = process.argv.slice(2);
if (!runner || cases.length === 0) {
  console.error("Usage: shadow-case.ts <kernel-parity binary | b5_kernel.node> <case.json>...");
  process.exit(2);
}

const comparison = new Comparison();
const addon = runner.endsWith(".node")
  ? createRequire(import.meta.url)(resolve(runner)) as { residentRequest(input: string): string }
  : undefined;

function inline(file: string, request: Json): Json {
  if (request.op !== "load" || typeof request.catalogFile !== "string") return request;
  const { catalogFile, ...rest } = request;
  const catalog = JSON.parse(readFileSync(resolve(dirname(file), catalogFile), "utf8")) as Json;
  return { ...rest, ...catalog };
}

function run(requests: Json[]): Envelope[] {
  if (!addon) {
    const child = spawnSync(resolve(runner), [], {
      input: `${requests.map(request => JSON.stringify(request)).join("\n")}\n`,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (child.status !== 0) throw new Error(String(child.error ?? child.stderr ?? child.status));
    return child.stdout.trimEnd().split("\n").map(line => JSON.parse(line) as Envelope);
  }
  const call = (request: Json) => JSON.parse(addon.residentRequest(JSON.stringify(request))) as Envelope;
  let handle: number | undefined;
  try {
    return requests.map(request => {
      if (request.op !== "load") return call({ ...request, handle });
      const opened = call({ ...request, op: "open" });
      if (!opened.ok) return opened;
      if (handle !== undefined) call({ op: "close", handle });
      handle = Number(opened.value);
      return { ok: true, value: null };
    });
  } finally {
    if (handle !== undefined) call({ op: "close", handle });
  }
}

let failures = 0;
for (const file of cases) {
  const { name, exchanges } = JSON.parse(readFileSync(file, "utf8")) as { name: string; exchanges: Exchange[] };
  const actual = run(exchanges.map(({ request }) => inline(file, request)));
  let verdict = "match";
  let expectedResult: unknown;
  let actualResult: unknown;
  for (const [index, { request, expected }] of exchanges.entries()) {
    const envelope = actual[index];
    if (!envelope?.ok) { verdict = `rust-error at ${String(request.op)}: ${envelope?.error}`; break; }
    if (request.op === "apply") {
      const admission = envelope.value as { status: string; result?: unknown };
      if (admission.status === "needs-gameplay") { verdict = "needs-gameplay"; break; }
      expectedResult = (expected.value as { result: unknown }).result;
      actualResult = admission.result;
    }
    if (request.op === "snapshot") {
      const outcome = compareCommand(
        comparison,
        { result: expectedResult, state: expected.value as Json },
        { result: actualResult, state: envelope.value as Json },
      );
      if (outcome.verdict === "diverged") {
        verdict = `diverged at ${outcome.at}: ${outcome.difference.path} ${outcome.difference.detail}`;
        break;
      }
    }
  }
  if (verdict !== "match") failures += 1;
  console.log(`${verdict === "match" ? "match" : "FAIL "} ${file} (${name})${verdict === "match" ? "" : `\n      ${verdict}`}`);
}
process.exit(failures ? 1 : 0);
