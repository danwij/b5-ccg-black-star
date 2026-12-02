// Vitest setup for gate 2 and gate 4: while an original engine test runs, capture its commands and
// states and count its assertions. One JSON line per test into CASES_CAPTURE_OUT.
import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, expect } from "vitest";
import { startCapture, stopCapture } from "./capture";

const out = process.env.CASES_CAPTURE_OUT;
if (out) {
  beforeEach(() => startCapture());
  afterEach(context => {
    const capture = stopCapture();
    const state = context.task.result?.state ?? "unknown";
    appendFileSync(out, `${JSON.stringify({ name: expect.getState().currentTestName, passed: state === "pass", assertions: expect.getState().assertionCalls, ...capture })}\n`);
  });
}
