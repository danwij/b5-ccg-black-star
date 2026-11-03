import {afterEach, expect, it, vi} from "vitest";
import {renameSync, writeFileSync} from "node:fs";
import {writeTuningJsonAtomic} from "./tune-computer-weights";

vi.mock("node:fs", async original => ({...await original<typeof import("node:fs")>(), renameSync: vi.fn(), writeFileSync: vi.fn()}));
afterEach(() => { vi.restoreAllMocks(); vi.mocked(renameSync).mockReset(); vi.mocked(writeFileSync).mockReset(); });

it.each(["EPERM", "EACCES", "EBUSY"])("retries a transient Windows %s without rewriting or deleting the destination", code => {
  const error = Object.assign(new Error("locked"), {code});
  vi.mocked(renameSync).mockImplementationOnce(() => { throw error; }).mockImplementationOnce(() => { throw error; });
  const wait = vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
  writeTuningJsonAtomic("checkpoint.json", {complete: true}, "win32");
  expect(writeFileSync).toHaveBeenCalledTimes(1);
  expect(renameSync).toHaveBeenCalledTimes(3);
  expect(renameSync).toHaveBeenLastCalledWith(`checkpoint.json.tmp-${process.pid}`, "checkpoint.json");
  expect(wait.mock.calls.map(c => c[3])).toEqual([10, 20]);
});

it("bounds persistent Windows replacement retries and propagates the original error", () => {
  const error = Object.assign(new Error("locked"), {code: "EPERM"});
  vi.mocked(renameSync).mockImplementation(() => { throw error; });
  const wait = vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
  expect(() => writeTuningJsonAtomic("checkpoint.json", {}, "win32")).toThrow(error);
  expect(renameSync).toHaveBeenCalledTimes(8);
  expect(wait.mock.calls.reduce((sum, call) => sum + Number(call[3]), 0)).toBe(450);
  expect(writeFileSync).toHaveBeenCalledTimes(1);
});

it.each([["linux", "EPERM"], ["win32", "ENOSPC"]] as const)("does not retry %s/%s", (platform, code) => {
  const error = Object.assign(new Error("cannot replace"), {code});
  vi.mocked(renameSync).mockImplementation(() => { throw error; });
  const wait = vi.spyOn(Atomics, "wait").mockReturnValue("timed-out");
  expect(() => writeTuningJsonAtomic("checkpoint.json", {}, platform)).toThrow(error);
  expect(renameSync).toHaveBeenCalledTimes(1);
  expect(wait).not.toHaveBeenCalled();
});
