import { describe, expect, it } from "vitest";
import { cardTargetOption } from "./card-actions";
import { ChoiceSelection } from "./choice-selection";
import { conflictRoundPanel } from "./conflict-initiation-view";
import { civilWarNotice } from "./politics-model";
import { savedBoard } from "./recordings/saved-board";
import { turnActionPrompt } from "./turn-action-prompt";

it("keeps the hand inspection private and clears the civil-war notice on a changed public state", () => {
  const owner = savedBoard("civil-war-owner");
  owner.hand = [{ ...owner.hand[0]!, viewRef: "private-war", definitionId: "owner:323", hidden: false }];
  expect(civilWarNotice(owner)).toMatchObject({ own: true, inspectRef: "private-war" });
  expect(civilWarNotice(savedBoard("civil-war-outsider"))).toMatchObject({ own: false, title: "Londo → Refa · 5", inspectRef: undefined });
  owner.hand = [];
  expect(civilWarNotice(owner)?.inspectRef).toBeUndefined();
  expect(civilWarNotice(savedBoard("civil-war-started"))).toBeUndefined();
  expect(civilWarNotice(savedBoard("civil-war-lower-tension"))).toBeUndefined();
});

it.each([["border-raid", false], ["border-raid-civil-war", true]] as const)("previews the selected defender and loss before a raid is confirmed (%s)", (board, civil) => {
  const projected = savedBoard(board), selection = new ChoiceSelection();
  const key = "faction-target:seat-league", toggle = `local:selection:toggle:${key}`;
  const refa = projected.factions.find(faction => faction.seatId === "seat-league")!.ambassadorViewRef!;
  selection.view(projected);
  expect(selection.choose(projected, key)).toBeUndefined();
  expect(cardTargetOption(selection.view(projected), refa)).toBe(toggle);
  expect(selection.choose(projected, toggle)).toBeUndefined();
  const prompt = turnActionPrompt(selection.view(projected))!;
  expect(prompt.question).toContain(civil ? "Refa loses 1 influence" : "each lose 1 influence");
  expect(prompt.commit?.label).toBe("Target Refa");
  expect(prompt.actions.find(action => action.selected)?.id).toBe(toggle);
  expect(selection.choose(projected, "local:selection:confirm")).toEqual([key]);
  expect(selection.choose(projected, "local:selection:confirm")).toBeUndefined();
});

// Bug 12 (R1 p. 12 step 2): the Conflict Round panel from each seat's own board.
describe("Conflict Round panel", () => {
  it("shows Sebastian's target being named to both seats, then closes once it is named", () => {
    expect(conflictRoundPanel(savedBoard("sebastian-before"))).toBeUndefined();
    const own = conflictRoundPanel(savedBoard("sebastian-own"))!;
    expect(own.header).toBe("Initiating 1 of 1 — You are choosing a target");
    expect(own.rows).toEqual([expect.objectContaining({ initiator: "You", source: "Sebastian · diplomacy", target: "You are choosing a target", highlighted: true })]);
    const other = conflictRoundPanel(savedBoard("sebastian-other"))!;
    expect(other.rows[0]).toEqual(expect.objectContaining({ initiator: "Human", state: "choosing" }));
    expect(other.waiting).toContain("Still to name a target:");
    expect(conflictRoundPanel(savedBoard("sebastian-spectator"))?.rows[0]?.state).toBe("choosing");
    expect(conflictRoundPanel(savedBoard("sebastian-named"))).toBeUndefined();
  });
});
