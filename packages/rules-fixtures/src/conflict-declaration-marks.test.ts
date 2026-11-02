import { expect, it } from "vitest";
import { createMultiplayerMatch } from "../../../tools/import/src/computer-player-multiplayer";

it("offers On All Fronts only when the declaration's Shadow-mark requirement is met", () => {
  const engine = createMultiplayerMatch({ seed: 1103, decks: ["human-diplomacy", "centauri-shadows"], rotation: 0 });
  const seat = engine.state.factions.find(f => f.seatId === "seat-2")!;
  const conflict = Object.values(engine.state.instances).find(c => c.ownerSeat === seat.seatId && c.definitionId === "owner:1036")!;
  conflict.zone = "hand";
  engine.state.deckOrder[seat.seatId] = engine.state.deckOrder[seat.seatId].filter(id => id !== conflict.id);
  const refresh = () => {
    engine.restore(engine.snapshot());
    engine.state.factions.find(f => f.seatId === seat.seatId)!.conflictDeclared = false;
    engine.state.phase = "conflict"; engine.state.pending = null;
    engine.state.cursor = engine["turnOrder"]().indexOf(seat.seatId);
    engine["promptConflict"]();
    return engine.project(seat.seatId).pending!.decision!;
  };
  engine.state.instances[seat.ambassadorInstanceId!].marks.shadow = 2;
  expect(refresh().options.some(o => o.id === `declare:${conflict.id}`)).toBe(false);
  engine.state.instances[seat.ambassadorInstanceId!].marks.shadow = 3;
  const decision = refresh();
  expect(decision.options.some(o => o.id === `declare:${conflict.id}`)).toBe(true);
  const result = engine.apply(seat.seatId, { matchId: engine.state.matchId, commandId: "marks-declare", expectedVersion: engine.state.version,
    kind: "submitChoice", args: { decisionId: decision.decisionId, optionIds: [`declare:${conflict.id}`] } });
  expect(result.ok, result.error?.message).toBe(true);
});
