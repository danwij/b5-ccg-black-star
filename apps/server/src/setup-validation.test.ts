import { describe, expect, it, vi } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

const entropy = vi.hoisted(() => vi.fn<(max: number) => number>(() => 123456));
vi.mock("node:crypto", async importOriginal => ({
  ...await importOriginal<typeof import("node:crypto")>(),
  randomInt: entropy,
}));

async function table() {
  const store = new MemoryMatchStore(), gateway = new GameGateway(store);
  const host = gateway.openSession("Dummy host"), guest = gateway.openSession("Dummy guest");
  const created = await gateway.handle(host.token, { type: "createLobby", displayName: "Dummy host", race: "Human" });
  const lobby = created.direct.find(m => m.type === "lobby");
  if (lobby?.type !== "lobby") throw new Error("Missing dummy lobby");
  await gateway.handle(guest.token, { type: "joinLobby", displayName: "Dummy guest", lobbyId: lobby.lobby.lobbyId, race: "Narn" });
  await gateway.handle(host.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
  return { gateway, store, host, engine: gateway.engineForSeat(host.token)! };
}

describe("authoritative setup input validation", () => {
  it.each([-1, 0, 0.5, "3", null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid card count %s without changing cards or version", async count => {
    const { gateway, host, engine } = await table();
    const deck = structuredClone(starterDeck("Human"));
    Reflect.set(deck.cards[1], "count", count);
    const before = structuredClone(engine.state.instances), version = engine.state.version;
    const response = await gateway.handle(host.token, { type: "submitCommand", command: {
      matchId: engine.state.matchId, commandId: "dummy-invalid-count", expectedVersion: version,
      kind: "submitDeck", args: { deck },
    } });
    expect(response.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: false }));
    expect(engine.state.instances).toEqual(before);
    expect(engine.state.version).toBe(version);
    expect(engine.state.decksSubmitted["seat-1"]).not.toBe(true);
  });
  it.each([null, {}, { factionRace: "Human", cards: [null] }])("rejects malformed deck structure", async deck => {
    const { engine } = await table();
    expect(engine.validateDeck("seat-1", deck)).toEqual(expect.any(String));
  });
  it("rejects offsetting duplicate counts before creating any cards", async () => {
    const { engine } = await table();
    const initial = starterDeck("Human");
    const deck = { ...initial, cards: initial.cards.map(entry => ({ ...entry })) };
    const entry = deck.cards[1], original = entry.count;
    entry.count = 4;
    deck.cards.push({ definitionId: entry.definitionId, count: original - 4 });
    const before = structuredClone(engine.state.instances);
    const result = engine.apply("seat-1", { matchId: engine.state.matchId, commandId: "dummy-offset-counts",
      expectedVersion: engine.state.version, kind: "submitDeck", args: { deck } });
    expect(result.ok).toBe(false);
    expect(engine.state.instances).toEqual(before);
  });
  it("accepts an ordinary legal deck with matching physical cardinality", async () => {
    const { gateway, host, engine } = await table();
    const deck = starterDeck("Human");
    const response = await gateway.handle(host.token, { type: "submitCommand", command: {
      matchId: engine.state.matchId, commandId: "dummy-valid-deck", expectedVersion: engine.state.version,
      kind: "submitDeck", args: { deck },
    } });
    expect(response.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: true }));
    expect(Object.values(engine.state.instances).filter(c => c.ownerSeat === "seat-1" && c.zone === "submitted"))
      .toHaveLength(deck.cards.reduce((sum, c) => sum + c.count, 0));
  });
  it("uses fresh entropy for each new table and restores saved random state", async () => {
    entropy.mockReturnValueOnce(123456).mockReturnValueOnce(789012);
    const first = await table(), second = await table();
    expect(first.engine.state.randomState).toBe(123456);
    expect(second.engine.state.randomState).toBe(789012);
    expect(entropy).toHaveBeenCalledWith(0x100000000);
    const snapshot = first.engine.snapshot();
    first.engine.restore(snapshot);
    expect(first.engine.state.randomState).toBe(123456);
  });
});
