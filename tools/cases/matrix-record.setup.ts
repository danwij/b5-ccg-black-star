import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect } from "vitest";
import { startCapture, stopCapture } from "./capture";

type Probe = { module: string; function: string; args: unknown[] };
type Layer = "core" | "mechanism" | "property" | "type-interaction" | "spot";
type Binding = { layer: Layer; subject: string; subjectType: string; peer?: string; interactionType?: string };

let binding: Binding | undefined;
let probes: Probe[] | undefined;

function cardId(value: unknown): string {
  if (typeof value !== "object" || value === null || !("id" in value) || typeof value.id !== "string") {
    throw new Error("Expected a matrix card definition");
  }
  return value.id;
}

function recordArg(value: unknown): unknown {
  if (typeof value === "object" && value !== null) {
    if ("card" in value) return { card: cardId(value.card) };
    if ("id" in value && "primaryType" in value) return cardId(value);
    return { type: "object" };
  }
  return typeof value === "function" ? { type: "callback" } : value;
}

export function recordProbe<Args extends unknown[], Result>(
  module: string, name: string, fn: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => {
    const current = probes;
    if (!current) return fn(...args);
    const call = { module, function: name, args: args.map(recordArg) };
    current.push(call);
    const result = fn(...args);
    // This dispatcher helper returns false when it leaves the test to another probe.
    if (name === "probeSampledBoundary" && result === false) current.splice(current.indexOf(call), 1);
    return result;
  };
}

export function recordLayer<Args extends unknown[], Result>(
  module: string, name: string, layer: Layer, fn: (...args: Args) => Result,
): (...args: Args) => Result {
  return (...args) => {
    if (binding || !probes) throw new Error(`Unexpected matrix layer call ${name}`);
    const [plan, peer, interactionType] = args as unknown as [{ card: { primaryType: string } }, unknown?, string?];
    const current = binding = {
      layer, subject: cardId(plan.card), subjectType: plan.card.primaryType, peer: peer === undefined ? undefined : cardId(peer), interactionType,
    };
    try {
      return fn(...args);
    } finally {
      // Some layer branches live in probes.ts itself.
      if (probes.length === 0) probes.push({ module, function: name, args: [current] });
    }
  };
}

const out = process.env.B5_CASES_MATRIX_OUT;
if (!out) throw new Error("Run the matrix recorder via matrix-record.mjs");

beforeEach(() => {
  binding = undefined;
  probes = [];
  startCapture();
});

afterEach(({ task }) => {
  const capture = stopCapture();
  const assertions = expect.getState().assertionCalls;
  const name = expect.getState().currentTestName;
  const file = task.file.name;
  const passed = task.result?.state === "pass";
  const record = { name, passed, assertions, ...binding, probes };
  const path = join(out, file.split(/[\\/]/).at(-1)!.replace(/\.test\.ts$/, ""));
  const raw = Buffer.from(JSON.stringify({ ...record, ...capture }) + "\n");
  appendFileSync(path + ".original.jsonl", raw);
  appendFileSync(path + ".index.jsonl", JSON.stringify({
    ...record, title: task.name, bytes: raw.length, engines: capture.finals.length,
    commandKinds: capture.commands.map(({ kind }) => kind),
  }) + "\n");
  probes = undefined;
});
