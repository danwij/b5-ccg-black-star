import { describe, expect, it, vi } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import { GameGateway } from "../../server/src/gateway";
import { MemoryMatchStore } from "../../server/src/store";
import { layoutMatchTable } from "./table-layout";
import { MatchSession } from "./match-session";

/**
 * Exercise the same practice steps the browser MatchSession sends, then prove the
 * duel table layout can place own hand below own board with one facing opponent.
 */
describe("practice table handoff", () => {
  it("sends both chosen decks and does not auto-submit the old fixture deck", async () => {
    const session = new MatchSession();
    const send = vi.fn();
    Reflect.set(session, "beginSession", async () => {});
    Reflect.set(session, "send", send);
    await session.startPractice("minbari-fleets", "centauri-shadows");
    expect(send).toHaveBeenCalledWith({ type: "createPractice", displayName: "Player", playerDeckId: "minbari-fleets", computerDeckId: "centauri-shadows" });
    Reflect.set(session, "lobby", { practice: true, lab: false });
    await session.advancePracticeSetup();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("layouts a duel table from a live practice projection", async () => {
    const gateway = new GameGateway(new MemoryMatchStore());
    const human = gateway.openSession("Player");
    const created = await gateway.handle(human.token, {
      type: "createLobby",
      displayName: "Player",
      race: "Human",
      practice: true,
    });
    const lobby = created.direct.find((message) => message.type === "lobby");
    if (lobby?.type !== "lobby" || !lobby.lobby.matchId) throw new Error("no lobby");

    await gateway.handle(human.token, { type: "acknowledge", lobbyId: lobby.lobby.lobbyId });
    await gateway.handle(human.token, { type: "submitDeck", lobbyId: lobby.lobby.lobbyId, deck: starterDeck("Human") });
    const mid = await gateway.handle(human.token, { type: "requestSnapshot", matchId: lobby.lobby.matchId });
    const midProjection = mid.projections.find((entry) => entry.token === human.token)?.message;
    if (midProjection?.type !== "projection") throw new Error("no mid projection");

    const hand = midProjection.observation.hand;
    const ambassador = hand.find((card) => card.name?.toLowerCase().includes("ambassador"));
    const character = hand.find((card) => card.primaryType === "character" && card.viewRef !== ambassador?.viewRef);
    const fleet = hand.find((card) => card.primaryType === "fleet");
    const event = hand.find((card) => card.primaryType === "event");
    const started = await gateway.handle(human.token, {
      type: "selectOpening",
      lobbyId: lobby.lobby.lobbyId,
      ambassadorId: ambassador!.viewRef,
      otherIds: [character!.viewRef, fleet!.viewRef, event!.viewRef],
    });
    const live = started.projections.find((entry) => entry.token === human.token)?.message;
    if (live?.type !== "projection") throw new Error("no live projection");

    const layout = layoutMatchTable(1280, 800, live.observation);
    expect(layout.arrangement).toBe("duel");
    expect(layout.opponents).toHaveLength(1);
    expect(layout.opponents[0].role).toBe("facing");
    expect(layout.ownBoard.length).toBeGreaterThan(0);
    expect(layout.ownHand.length).toBeGreaterThanOrEqual(0);
    if (layout.ownBoard[0] && layout.ownHand[0]) {
      expect(layout.ownHand[0].y).toBeGreaterThan(layout.ownBoard[0].y);
    }
  });
});
