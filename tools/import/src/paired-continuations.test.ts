import { it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execute } from "./paired-continuations";

it("reuses completed results after the original deadline without rerunning workers", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".b5-paired-resume-test-"));
  try {
    mkdirSync(join(directory, "job"));
    const result = { status: "finished", value: 1, directory: "original-attempt", profile: { status: "complete" } };
    writeFileSync(join(directory, "job/result.json"), JSON.stringify(result));
    expect(await execute("unused-source", directory, "job", {}, 1, 0)).toEqual(result);
    expect(readdirSync(join(directory, "job"))).toEqual(["result.json"]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it("preserves a timed-out result if the renewed deadline has also expired", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".b5-paired-resume-test-"));
  process.argv.push("--retry-timeouts");
  try {
    mkdirSync(join(directory, "job"));
    const saved = JSON.stringify({ status: "wall-timeout", profile: { status: "partial" } });
    writeFileSync(join(directory, "job/result.json"), saved);
    await expect(execute("unused-source", directory, "job", {}, 1, 0)).rejects.toThrow("time budget exhausted");
    expect(readFileSync(join(directory, "job/result.json"), "utf8")).toBe(saved);
    expect(readdirSync(join(directory, "job"))).toEqual(["result.json"]);
  } finally { process.argv.pop(); rmSync(directory, { recursive: true, force: true }); }
});
