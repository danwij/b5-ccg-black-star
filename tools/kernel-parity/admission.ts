import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { Engine, type MatchState } from "@b5/engine-kernel";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { MatchCommand } from "@b5/rules-api";

const [binary, ...fixtures] = process.argv.slice(2);
if (!binary) throw new Error("Usage: tsx tools/kernel-parity/admission.ts <kernel-parity executable> [snapshot.json ...]");

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const catalog = catalogMap();
const open = (snapshot: MatchState) =>
  new Engine(snapshot.matchId, snapshot.manifest, [], 1, {catalog}, json(snapshot));

type Exchange = { request: object; expected: object };
const ok = (value: unknown) => ({ok: true, value});
function script(snapshot: MatchState, actor: string): Exchange[] {
  let oracle = open(snapshot);
  const exchanges: Exchange[] = [];
  const queue = (request: object, value: unknown) => exchanges.push({request, expected: ok(value)});
  const checkpoint = () => {
    queue({op:"decision-stamp"}, json(oracle.decisionStamp()));
    queue({op:"snapshot"}, json(oracle.snapshot()));
  };
  const command = (commandId: string, expectedVersion: number): MatchCommand => ({
    commandId, expectedVersion, matchId:snapshot.matchId, kind:"acknowledge", args:{},
  });
  const recorded = (input: MatchCommand) => {
    const before = json(oracle.snapshot());
    const result = json(oracle.apply(actor,input));
    queue({op:"admit",command:input}, {status:"recorded",result});
    assert.equal(oracle.state.version,before.version);
    checkpoint();
    return result;
  };

  queue({op:"load",snapshot:json(oracle.snapshot())},null);
  checkpoint();
  const stale = command("migration-stale",snapshot.version + 1);
  assert.ok(!Object.hasOwn(snapshot.receipts,stale.commandId));
  assert.equal(recorded(stale).error?.code,"stale-version");
  // Retry with a corrected version and the same ID still returns the original receipt.
  assert.equal(recorded({...stale,expectedVersion:snapshot.version}).error?.code,"stale-version");

  const acceptedId = Object.keys(snapshot.receipts).find(id =>
    id.includes("-") && /^[a-z0-9-]+$/i.test(id) && snapshot.receipts[id].ok);
  if (acceptedId) assert.equal(recorded(command(acceptedId,snapshot.version + 1)).ok,true);

  const saved = json(oracle.snapshot());
  oracle = open(saved);
  queue({op:"load",snapshot:saved},null);
  checkpoint();
  assert.equal(recorded(stale).error?.code,"stale-version");
  queue({op:"admit",command:command("migration-ready",snapshot.version)}, {status:"needs-gameplay"});
  checkpoint();
  return exchanges;
}

const manifest = resolvePackages(PHASE3_SELECTION,PRODUCT_REGISTRY);
const setup = new Engine("parity-setup",manifest,[],7,{catalog});
const actor = "seat-1";
const earlier = setup.apply(actor,{matchId:"parity-setup",commandId:"migration-accepted",
  expectedVersion:0,kind:"acknowledge",args:{}});
assert.equal(earlier.ok,true);
const inputs = [
  {name:"generated setup",snapshot:json(setup.snapshot()),actor},
  ...fixtures.map(file => {
    const snapshot: MatchState = JSON.parse(readFileSync(file,"utf8"));
    return {name:file,snapshot,actor:snapshot.factions[0].seatId};
  }),
];
for (const {name,snapshot,actor} of inputs) {
  const exchanges = script(snapshot,actor);
  const child = spawnSync(resolve(binary),[],{
    input:exchanges.map(x => JSON.stringify(x.request)).join("\n")+"\n", encoding:"utf8",
    maxBuffer:32*1024*1024,
  });
  if (child.status !== 0) throw new Error(String(child.error ?? child.stderr ?? child.status));
  const actual = child.stdout.trimEnd().split("\n").map(line=>JSON.parse(line));
  assert.equal(actual.length,exchanges.length);
  for (const [i,{request,expected}] of exchanges.entries()) {
    // Avoid printing private checkpoints into test logs on mismatch.
    try { assert.deepStrictEqual(actual[i],expected); }
    catch { throw new Error(`${name}: Rust/TypeScript mismatch at operation ${i+1} (${Reflect.get(request,"op")})`); }
  }
  console.log(`${name}: ${exchanges.length} matching operations`);
}
