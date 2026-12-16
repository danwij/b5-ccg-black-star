import { describe, expect, it } from "vitest";
import { matchPresentation } from "./table-preview/match-presentation";
import { savedBoard } from "./recordings/saved-board";
import { turnActionPrompt } from "./turn-action-prompt";

describe("the card a question comes from", () => {
  it.each([
    ["cheat-fate-character", "matrix-owner-230-266", "Cheat Fate"],
    ["cheat-fate-amount", "matrix-owner-230-266", "Cheat Fate"],
    ["cheat-fate-tokens", "matrix-owner-230-266", "Cheat Fate"],
    ["what-do-you-want-second-player", "matrix-owner-1681-266", "What Do You Want?"],
    ["who-are-you-second-player", "matrix-owner-1686-266", "Who Are You?"],
    ["efficiency", "matrix-owner-429-266", "Efficiency"],
    ["find-focus", "matrix-owner-508-266", "Find Focus"],
    ["find-focus-hidden-source", "matrix-owner-508-266", "Find Focus"],
    ["corps-is-father", "matrix-owner-1481-266", "The Corps is Father"],
    ["something-in-the-air", "matrix-owner-1377-267", "Something in the Air"],
    ["dark-legacy", "matrix-owner-311-267", "Dark Legacy"],
  ])("%s", (board, viewRef, name) => {
    expect(turnActionPrompt(savedBoard(board))?.source).toEqual({ viewRef, name });
  });

  it.each(["efficiency-after", "cheat-fate-after", "hidden-source"])("%s names no card", board => {
    const prompt = turnActionPrompt(savedBoard(board));
    expect(prompt).toBeDefined();
    expect(prompt!.source).toBeUndefined();
  });

  it("asks Mass Rioting's question with the event beside it", () => {
    expect(turnActionPrompt(savedBoard("mass-rioting"))).toMatchObject({ question: "Choose how to play this event.", source: { viewRef: "matrix-owner-876-266", name: "Mass Rioting" } });
  });
});

describe("cards shown for inspection", () => {
  it.each([
    ["abbut-page", ["inst-161", "inst-177", "inst-141"]],
    ["telepathic-scan-page-1", ["matrix-fixture.narn.diplomat-269", "inst-93", "matrix-fixture.narn.diplomat-272"]],
    ["telepathic-scan-page-2", ["matrix-fixture.narn.diplomat-268"]],
    ["snoop", ["matrix-owner-994-267"]],
  ])("%s", (board, refs) => {
    expect(turnActionPrompt(savedBoard(board))?.inspectionCards?.map(card => card.viewRef)).toEqual(refs);
  });

  const scanned = ["matrix-fixture.narn.diplomat-269", "inst-93", "matrix-fixture.narn.diplomat-272", "matrix-fixture.narn.diplomat-268"];
  it.each([["telepathic-scan-page-1", scanned.slice(0, 3)], ["telepathic-scan-page-2", scanned.slice(3)]])("%s draws only that page's cards, never on the table", (board, refs) => {
    const observation = savedBoard(board);
    const otherOpponent = { ...observation.factions.find(faction => faction.seatId === "seat-narn")!, seatId: "third-seat" };
    const presentation = matchPresentation({ ...observation, factions: [...observation.factions, otherOpponent] }, [], otherOpponent.seatId);
    expect(presentation.faces.filter(face => scanned.includes(face.id)).map(face => face.id)).toEqual(refs);
    expect(presentation.state.cards.some(card => scanned.includes(card.instanceId))).toBe(false);
  });

  it("offers each scanned card by its face when one must be discarded", () => {
    const observation = savedBoard("telepathic-scan-discard");
    expect(turnActionPrompt(observation)?.actions.map(action => [action.id, action.viewRef, action.showFace])).toEqual(scanned.map(id => [id, id, true]));
    expect(matchPresentation(observation, []).faces.filter(face => scanned.includes(face.id)).map(face => face.id)).toEqual(scanned);
  });

  it("shows Looking Ahead's top card beside the option to leave it in place", () => {
    expect(turnActionPrompt(savedBoard("looking-ahead"))?.actions).toEqual([
      { id: "decline", label: "Leave the deck in its original order" },
      { id: "inst-61", label: "Fixture Babylon Rising", viewRef: "inst-61", showFace: true },
    ]);
  });

  it("shows the face of each Deep Scan choice", () => {
    const actions = turnActionPrompt(savedBoard("deep-scan"))!.actions;
    for (const id of ["inst-93", "inst-99", "inst-105"]) expect(actions.find(action => action.id === id)).toMatchObject({ viewRef: id, showFace: true });
  });
});
