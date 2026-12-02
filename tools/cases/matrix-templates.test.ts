import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { expandCaseTemplates } from "./matrix-templates";

function contract() {
  return JSON.parse(readFileSync(new URL("./matrix-template-contract.json", import.meta.url), "utf8"));
}

it("expands the same contract as the Rust runner", () => {
  const { input, expected } = contract();
  expect(expandCaseTemplates(input, "matrix template contract")).toEqual(expected);
});

it("rejects a missing binding before an engine starts", () => {
  const { input } = contract();
  delete input.instances[0].args.peer;
  expect(() => expandCaseTemplates(input, "matrix template contract")).toThrow("missing argument peer");
});
