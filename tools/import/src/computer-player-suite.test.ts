import { describe, expect, it } from "vitest";
import { classifyRun, runSuite } from "./computer-player-suite";

const finished = { run: { reason: "finished" }, final: { status: "finished" } };

describe("curated benchmark outcome classification", () => {
  it("requires both a normal process exit and an authoritative finished game", () => {
    expect(classifyRun("completed-run", finished)).toBe("finished");
    expect(classifyRun("completed-run", { ...finished, final: { status: "playing" } })).toBe("incomplete");
    expect(classifyRun("completed-run", { ...finished, run: { reason: "no-pending-decision" } })).toBe("incomplete");
  });

  it("keeps budget stops separate from finished games", () => {
    expect(classifyRun("completed-run", { ...finished, run: { reason: "decision-limit" } })).toBe("decision-limit");
    expect(classifyRun("wall-timeout", finished)).toBe("wall-timeout");
    expect(classifyRun("wall-timeout")).toBe("wall-timeout");
  });

  it("does not accept stale wins or failed reports", () => {
    expect(classifyRun("failed", finished)).toBe("failed");
    expect(classifyRun("completed-run", { ...finished, failure: "Rejected command" })).toBe("failed");
    expect(classifyRun("completed-run")).toBe("failed");
  });

  it.each([
    { seeds: [], limit: 10, seconds: 1 },
    { seeds: [1, 1], limit: 10, seconds: 1 },
    { seeds: [1.5], limit: 10, seconds: 1 },
    { seeds: [1], limit: 0, seconds: 1 },
    { seeds: [1], limit: 10, seconds: Infinity },
  ])("rejects invalid workloads before starting processes: %j", async ({ seeds, limit, seconds }) => {
    await expect(runSuite(seeds, limit, seconds, "unused-invalid-suite")).rejects.toThrow("distinct integer seeds");
  });
});
