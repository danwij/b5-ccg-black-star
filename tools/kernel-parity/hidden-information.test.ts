import { Engine } from "@b5/engine-kernel";
import { hiddenAlias } from "../../packages/engine-kernel/src/hidden-refs";
import { catalogMap } from "@b5/card-catalog";
import { afterAll, expect, it } from "vitest";
import { createPracticeEngine } from "../server-data/practice-decks";
import { loadRustProcessAuthority } from "./rust-process-authority";

// Hidden information: instance ids must not follow the deck list at a table with a private random key.
const key = "5a".repeat(32);
const withKey = (engine: Engine) => { engine.state.privateRandom = { algorithm: "hmac-sha256-counter-v1", key, counter: 0 }; };
type Table = ReturnType<typeof createPracticeEngine>;
/** The order the deck was submitted in (the stored list is sorted). */
const listOrder = (table: Table, seat: string) =>
  table.decks[table.setups.findIndex(setup => setup.seatId === seat)]!.deck.cards.flatMap(entry => Array<string>(entry.count).fill(entry.definitionId));
const createdOrder = ({ engine }: Table, seat: string) => Object.values(engine.state.instances)
  .filter(card => card.ownerSeat === seat).sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5))).map(card => card.definitionId);

it("creates cards in deck-list order without a private key, and in a private order with one", () => {
  const open = createPracticeEngine("minbari-fleets", "narn-war", "A", 11);
  const keyed = createPracticeEngine("minbari-fleets", "narn-war", "A", 11, withKey);
  for (const seat of ["seat-1", "seat-2"]) {
    expect(createdOrder(open, seat), seat).toEqual(listOrder(open, seat));
    expect(createdOrder(keyed, seat), seat).not.toEqual(listOrder(keyed, seat));
    expect([...createdOrder(keyed, seat)].sort(), seat).toEqual([...listOrder(keyed, seat)].sort());
  }
  expect(keyed.engine.state.status).toBe("playing");
});

const service = process.env.B5_RUST_ENGINE_SERVICE;
const process$ = service ? loadRustProcessAuthority(service) : undefined;
afterAll(() => process$?.stop());
// Setup inside createPracticeEngine is synchronous and runs in TypeScript; a seated player's own
// submitDeck goes to the process, so that path is driven here.
it.skipIf(!service)("the engine-service process creates the same private order as the TypeScript engine", async () => {
  const table = createPracticeEngine("minbari-fleets", "narn-war", "A", 11);
  const fresh = () => {
    const engine = new Engine("00000000-0000-4000-8000-000000000001", table.engine.state.manifest, table.setups, 11, { catalog: catalogMap() });
    withKey(engine); return engine;
  };
  const viaTypeScript = fresh(), viaProcess = fresh();
  for (const [index, kind] of (["acknowledge", "submitDeck"] as const).entries()) {
    const command = { matchId: viaTypeScript.state.matchId, commandId: `order-${index}`, expectedVersion: viaTypeScript.state.version, kind,
      args: kind === "submitDeck" ? { deck: table.decks[0]!.deck } : {} } as never;
    const expected = viaTypeScript.apply("seat-1", command);
    expect(expected.ok, kind).toBe(true);
    expect(await process$!.deferred(viaProcess, "seat-1", command), kind).toEqual(expected);
  }
  expect(process$!.isOpen(viaProcess)).toBe(true);
  expect(viaProcess.state).toEqual(viaTypeScript.state);
  expect(createdOrder({ ...table, engine: viaProcess }, "seat-1")).not.toEqual(listOrder(table, "seat-1"));
  process$!.release(viaProcess);
});

// Opaque references: the process must conceal and accept them exactly as the TypeScript engine does.
it.skipIf(!service)("the engine-service process conceals and accepts hidden references like the TypeScript engine", async () => {
  const viaTypeScript = createPracticeEngine("minbari-fleets", "narn-war", "A", 11, withKey).engine as Engine;
  const pending = viaTypeScript.state.pending!, chooser = pending.chooserSeat;
  const theirs = Object.values(viaTypeScript.state.instances).filter(card => card.ownerSeat !== chooser);
  const inHand = theirs.find(card => card.zone === "hand")!, inDeck = theirs.find(card => card.zone === "deck")!;
  // A choice that names another seat's hidden cards by instance id, as hidden-target choices do.
  pending.options = [...pending.options, { id: inHand.id, label: "Hidden card" }, { id: `bluff:${inDeck.id}`, label: "Hidden card 2" }];
  const viaProcess = createPracticeEngine("minbari-fleets", "narn-war", "A", 11).engine as Engine;
  viaProcess.restore(viaTypeScript.snapshot());
  const send = async (optionId: string, label: string) => {
    const command = { matchId: viaTypeScript.state.matchId, commandId: `hidden-${label}`, expectedVersion: viaTypeScript.state.version,
      kind: "submitChoice", args: { decisionId: viaTypeScript.state.pending!.decisionId, optionIds: [optionId] } } as never;
    const expected = viaTypeScript.apply(chooser, command);
    expect(await process$!.deferred(viaProcess, chooser, command), label).toEqual(expected);
    expect(viaProcess.state, label).toEqual(viaTypeScript.state);
    return expected;
  };
  expect((await send("no-such-option", "refused")).ok).toBe(false);
  const shown = JSON.stringify(viaTypeScript.project(chooser));
  expect(shown).not.toMatch(new RegExp(`(${inHand.id}|${inDeck.id})(?!\\d)`));
  expect(shown).toContain(`"id":"${hiddenAlias(key, inHand.id, inHand.secretKey)}"`);
  expect(shown).toContain(`"id":"bluff:${hiddenAlias(key, inDeck.id, inDeck.secretKey)}"`);
  for (const faction of viaTypeScript.state.factions)
    expect(process$!.view(viaProcess, faction.seatId), faction.seatId).toEqual(viaTypeScript.project(faction.seatId));
  // A legal option written with the opaque name of the card it mentions is the same command.
  const legal = viaTypeScript.state.pending!.options.map(option => option.id).find(id => /inst-\d+/.test(id) && !id.startsWith("bluff:") && id !== inHand.id)!;
  const card = viaTypeScript.state.instances[legal.match(/inst-\d+/)![0]]!;
  expect((await send(legal.replace(card.id, hiddenAlias(key, card.id, card.secretKey)), "accepted")).ok).toBe(true);
  for (const faction of viaTypeScript.state.factions)
    expect(process$!.view(viaProcess, faction.seatId), faction.seatId).toEqual(viaTypeScript.project(faction.seatId));
  process$!.release(viaProcess);
});
