import {it,expect} from "vitest";
import {mkdtemp,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {recordComputerDiagnostics} from "./computer-diagnostics";

it("writes private per-match JSONL telemetry without changing the observation",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"b5-computer-diagnostics-"));
  const row={matchId:"test-match",seat:"seat-1",inspection:{diagnostics:{status:"deadline",attempts:[]}}};
  await recordComputerDiagnostics(directory,row);await recordComputerDiagnostics(directory,row);
  expect((await readFile(join(directory,"test-match.jsonl"),"utf8")).trim().split("\n").map(s=>JSON.parse(s))).toEqual([row,row]);
  await expect(recordComputerDiagnostics(directory,{matchId:"../other"})).rejects.toThrow("Invalid diagnostic match identifier");
});
it("does not write telemetry when disabled",async()=>{
  await expect(recordComputerDiagnostics(undefined,{matchId:"../ignored"})).resolves.toBeUndefined();
});
