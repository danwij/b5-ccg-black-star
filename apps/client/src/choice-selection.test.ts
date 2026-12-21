import { describe, it, expect, vi } from "vitest";
import { ChoiceSelection, choiceIsSelected } from "./choice-selection";
import { MatchSession } from "./match-session";
import { turnActionPrompt, turnPromptPage } from "./turn-action-prompt";
import { layoutMatchTable, hitTable } from "./table-layout";
import { savedBoard, savedValue } from "./recordings/saved-board";
import { cardTargetOption } from "./card-actions";
import type { SeatObservation } from "@b5/rules-api";
import type { ClientMessage } from "@b5/protocol";

const toggle = (id: string) => `local:selection:toggle:${id}`;
const confirm = "local:selection:confirm";
function setup(board = "choose-two-targets") {
  const observation = savedBoard(board), [first, second] = observation.pending!.decision!.options;
  return { first: first!, second: second!, observation, selection: new ChoiceSelection() };
}
describe("public multi-choice table controls", () => {
  it("keeps Commit, choice labels and positions fixed while updating selection state", () => {
    const s=setup();
    const before=turnActionPrompt(s.selection.view(s.observation))!;
    expect(before.commit).toMatchObject({label:"Commit",disabled:true});
    s.selection.choose(s.observation,toggle(s.first.id)); s.selection.choose(s.observation,toggle(s.second.id));
    const after=turnActionPrompt(s.selection.view(s.observation))!;
    expect(after.commit).toMatchObject({label:"Commit",disabled:false});
    expect(after.actions.map(action=>action.id)).toEqual(before.actions.map(action=>action.id));
    expect(after.actions.map(action=>action.label)).toEqual(before.actions.map(action=>action.label));
    expect(before.actions.every(action=>!action.selected)).toBe(true);
    expect(after.actions.filter(action=>action.selected)).toHaveLength(2);
    const board={x:0,y:0,w:390,h:700};
    const first=turnPromptPage(before,board),last=turnPromptPage(after,board);
    expect([last.columns,last.buttonHeight,last.top,last.height,last.commitHeight]).toEqual([first.columns,first.buttonHeight,first.top,first.height,first.commitHeight]);
    s.selection.choose(s.observation,toggle(s.first.id));
    expect(turnActionPrompt(s.selection.view(s.observation))!.commit?.disabled).toBe(true);
  });
  it("toggles selections locally and submits one authoritative set after confirmation", () => {
    const s = setup(), before = structuredClone(s.observation);
    expect(s.selection.choose(s.observation, toggle(s.first.id))).toBeUndefined();
    expect(s.selection.view(s.observation).legalActions.some(a => a.id === confirm)).toBe(false);
    s.selection.choose(s.observation, toggle(s.second.id));
    expect(s.observation).toEqual(before);
    const ids = s.selection.choose(s.observation, confirm)!; expect(ids).toEqual([s.first.id, s.second.id]);
  });
  it("zero targets remain an explicit Confirm 0 choice", () => {
    const s = setup("choose-any-number"); expect(s.selection.view(s.observation).legalActions[0].label).toBe("Confirm 0 selections");
    const ids = s.selection.choose(s.observation, confirm)!; expect(ids).toEqual([]);
  });
  it("can deselect and never exceeds the decision maximum", () => {
    const s = setup(); s.observation.pending!.decision!.max = 1; s.observation.pending!.decision!.min = 0;
    s.selection.choose(s.observation, toggle(s.first.id)); s.selection.choose(s.observation, toggle(s.second.id));
    const view=s.selection.view(s.observation);
    expect(view.legalActions.filter(a => choiceIsSelected(view,a.id))).toHaveLength(1);
    s.selection.choose(s.observation, toggle(s.first.id)); expect(s.selection.choose(s.observation, confirm)).toEqual([]);
  });
  it("minimum, stale options and repeated confirmation do not send extra commands", () => {
    const s = setup(); expect(s.selection.choose(s.observation, confirm)).toBeUndefined(); expect(s.selection.choose(s.observation, toggle("missing"))).toBeUndefined();
    s.selection.choose(s.observation, toggle(s.first.id)); s.selection.choose(s.observation, toggle(s.second.id));
    expect(s.selection.choose(s.observation, confirm)).toHaveLength(2); expect(s.selection.choose(s.observation, confirm)).toBeUndefined();
    expect(s.selection.view(s.observation).legalActions).toEqual([]);
  });
  it("new version, recipient or decision clears uncommitted selections", () => {
    for (const field of ["version", "recipient", "decision"] as const) {
      const s = setup(); s.selection.choose(s.observation, toggle(s.first.id));
      const next = structuredClone(s.observation);
      if (field === "version") next.version++; else if (field === "recipient") next.recipient = "spectator"; else next.pending!.decisionId += "-new";
      const view=s.selection.view(next);
      expect(view.legalActions.some(a => choiceIsSelected(view,a.id))).toBe(false);
    }
  });
  it("same decision retains choices across redraws and pages; a rejection permits correction", () => {
    const s = setup(); s.selection.choose(s.observation, toggle(s.first.id)); s.selection.view(s.observation); s.selection.choose(s.observation, toggle(s.second.id));
    s.selection.choose(s.observation, confirm); s.selection.retry();
    const view=s.selection.view(s.observation);
    expect(view.legalActions.filter(a => choiceIsSelected(view,a.id))).toHaveLength(2);
    s.selection.choose(s.observation, toggle(s.first.id)); expect(s.selection.view(s.observation).legalActions.some(a => a.id === confirm)).toBe(false);
  });
  for (const width of [1280, 390]) it(`selection and Confirm are hit-testable canvas controls at width ${width}`, () => {
    const s = setup(); s.selection.choose(s.observation, toggle(s.first.id)); s.selection.choose(s.observation, toggle(s.second.id));
    const view = s.selection.view(s.observation), layout = layoutMatchTable(width, 844, view);
    const hit = layout.hits.find(hit => hit.id === `action:${confirm}`)!;
    expect(hit).toBeDefined(); expect(hit.x).toBeGreaterThanOrEqual(0); expect(hit.x + hit.w).toBeLessThanOrEqual(width);
    expect(hitTable(layout.hits, hit.x + hit.w / 2, hit.y + hit.h / 2)?.id).toBe(hit.id);
  });
  it("MatchSession sends the engine's take-back as its own command, and only while the engine lists it", async () => {
    const s = setup(), session = new MatchSession({});
    session.observation = s.observation; session.lobby = { matchId: "test" } as NonNullable<MatchSession["lobby"]>;
    const sent: ClientMessage[] = []; session["send"] = message => { sent.push(message); };
    await session.chooseLegalAction("take-back");
    expect(sent.filter(message => message.type === "submitCommand" && message.command.kind === "takeBack")).toEqual([]);
    session.observation = { ...s.observation, legalActions: [...s.observation.legalActions, { id: "take-back", label: "Take back this action", explanation: "" }] };
    sent.length = 0; await session.chooseLegalAction("take-back");
    expect(sent).toMatchObject([{ type: "submitCommand", command: { kind: "takeBack", args: {}, matchId: "test", expectedVersion: s.observation.version } }]);
  });
  it("MatchSession sends selected ids together only after Confirm", async () => {
    const s = setup(), changed = vi.fn(), session = new MatchSession({ onObservation: changed });
    session.observation = s.observation; session.lobby = { matchId: "test" } as NonNullable<MatchSession["lobby"]>;
    const sent: ClientMessage[] = []; session["send"] = message => { sent.push(message); };
    await session.chooseLegalAction(toggle(s.first.id)); await session.chooseLegalAction(toggle(s.second.id));
    expect(sent).toEqual([]); expect(changed).toHaveBeenCalledTimes(2);
    await session.chooseLegalAction(confirm); const message = sent[0];
    expect(message.type).toBe("submitCommand");
    if (message.type !== "submitCommand") throw new Error("Expected command");
    expect(message.command.args.optionIds).toEqual([s.first.id, s.second.id]); expect(message.command.expectedVersion).toBe(s.observation.version);
  });
});

describe("discarding from hand", () => {
  const open = "local:selection:discard", undo = "local:selection:undo";
  /** Server states of a match saved in its Draw round: three cards in hand, then two, then one, then the round after it. */
  function drawRound() {
    const boards = savedValue<SeatObservation[]>("discard-round"), sent: string[][] = [];
    const session = new MatchSession(); session.lobby = { matchId: "match-1" } as NonNullable<MatchSession["lobby"]>;
    session["send"] = message => { if (message.type === "submitCommand") sent.push(message.command.args.optionIds as string[]); };
    session.playback.receive(boards[0]!);
    return { boards, sent, session, view: () => session.choiceObservation()!, labels: () => session.choiceObservation()!.legalActions.map(action => action.label) };
  }
  it("a card pressed while the dialog is up is not a discard", async () => {
    const { session, sent, view, labels } = drawRound();
    expect(labels()).toEqual(["Select cards to discard", "Done discarding"]);
    expect(turnActionPrompt(view())!.actions.map(action => action.label)).toEqual(labels());
    expect(cardTargetOption(view(), "inst-3")).toBeUndefined();
    await session.chooseLegalAction("discard:inst-3"); await session.chooseLegalAction(toggle("discard:inst-3"));
    expect(sent).toEqual([]); expect(view().hand).toHaveLength(3);
  });
  it("in discard mode a hand card is set aside, and the table hears of it only at Done", async () => {
    const { session, sent, view, boards } = drawRound();
    await session.chooseLegalAction(open);
    const prompt = turnActionPrompt(view())!;
    expect(prompt.actions.map(action => action.label)).toEqual([]);
    const page = turnPromptPage(prompt, { x: 0, y: 0, w: 390, h: 700 });
    expect(page.pages).toBe(1); expect(page.height).toBeGreaterThan(page.commitHeight);
    expect(prompt.commit).toMatchObject({ label: "Done discarding", disabled: false });
    for (const ref of ["inst-3", "inst-7"]) await session.chooseLegalAction(cardTargetOption(view(), ref)!);
    expect(sent).toEqual([]);
    expect(view().hand.map(card => card.viewRef)).toEqual(["inst-37"]);
    expect(turnActionPrompt(view())!.actions.map(action => action.label)).toEqual(["Undo"]);
    await session.chooseLegalAction(confirm); expect(sent).toEqual([["discard:inst-3"]]);
    expect(view().legalActions).toEqual([]);
    session.playback.receive(boards[1]!); expect(sent.at(-1)).toEqual(["discard:inst-7"]);
    expect(view().hand.map(card => card.viewRef)).toEqual(["inst-37"]);
    session.playback.receive(boards[2]!); expect(sent.at(-1)).toEqual(["none"]);
    session.playback.receive(boards[3]!); session.playback.jumpToLive(); expect(sent).toHaveLength(3);
    session["clearPendingChoice"]();
  });
  it("can discard the whole hand", async () => {
    const { session, sent, view, boards } = drawRound();
    await session.chooseLegalAction(open);
    for (const ref of ["inst-3", "inst-7", "inst-37"]) await session.chooseLegalAction(cardTargetOption(view(), ref)!);
    expect(view().hand).toEqual([]);
    await session.chooseLegalAction(confirm);
    session.playback.receive(boards[1]!); session.playback.receive(boards[2]!);
    const empty = structuredClone(boards[2]!); empty.version++; empty.hand = []; empty.pending!.decision!.options.length = 1; empty.legalActions.length = 1;
    session.playback.receive(empty);
    expect(sent).toEqual([["discard:inst-3"], ["discard:inst-7"], ["discard:inst-37"], ["none"]]);
    session["clearPendingChoice"]();
  });
  it("Undo returns the last card", async () => {
    const { session, sent, view, labels } = drawRound();
    for (const id of [open, toggle("discard:inst-3"), toggle("discard:inst-7"), undo]) await session.chooseLegalAction(id);
    expect(view().hand.map(card => card.viewRef)).toEqual(["inst-7", "inst-37"]);
    expect(view().pending!.decision!.prompt).toContain("Discarding: Fixture Diplomat");
    await session.chooseLegalAction(undo); expect(labels()).not.toContain("Undo");
    await session.chooseLegalAction(confirm); expect(sent).toEqual([["none"]]);
    session["clearPendingChoice"]();
  });
  it("offers other Draw round options on the first dialog only", () => {
    const observation = savedValue<SeatObservation[]>("discard-round")[0]!, selection = new ChoiceSelection();
    const surrender = { id: "surrender:seat-narn", label: "Surrender to Narn" };
    observation.pending!.decision!.options.push(surrender); observation.legalActions.push({ ...surrender, explanation: "" });
    const labels = () => turnActionPrompt(selection.view(observation))!.actions.map(action => action.label);
    expect(labels()).toContain(surrender.label);
    selection.choose(observation, open); expect(labels()).toEqual([]);
  });
  it("keeps the cards set aside when an answer is rejected or another player's action updates the table", async () => {
    const { session, sent, view, boards } = drawRound();
    for (const id of [open, toggle("discard:inst-3")]) await session.chooseLegalAction(id);
    session.playback.receive({ ...boards[0]!, version: boards[0]!.version + 1 });
    expect(view().hand).toHaveLength(2);
    await session.chooseLegalAction(confirm); session["choiceSelection"].retry();
    expect(view().legalActions.map(action => action.id)).toContain(undo);
    session.playback.receive({ ...boards[0]!, version: boards[0]!.version + 2 }); expect(sent).toHaveLength(1);
    session["clearPendingChoice"]();
  });
  it("Undo reaches a card the table had already discarded, after the cards set aside here", async () => {
    const { boards } = drawRound(), board = boards[1]!, session = new MatchSession(), sent: ClientMessage[] = [];
    session.lobby = { matchId: "match-1" } as NonNullable<MatchSession["lobby"]>; session["send"] = message => { sent.push(message); };
    board.legalActions.push({ id: "undo-discard", label: "Undo discard", explanation: "" });
    session.playback.receive(board);
    const actions = () => turnActionPrompt(session.choiceObservation()!)!.actions.map(action => action.id);
    expect(actions()).toEqual([open, "none"]);
    await session.chooseLegalAction(open); expect(actions()).toEqual(["undo-discard"]);
    await session.chooseLegalAction(toggle("discard:inst-7")); expect(actions()).toEqual([undo]);
    await session.chooseLegalAction(undo); expect(sent).toEqual([]);
    await session.chooseLegalAction("undo-discard");
    expect(sent).toMatchObject([{ type: "submitCommand", command: { kind: "undoDiscard", expectedVersion: board.version } }]);
    session.playback.receive({ ...boards[0]!, version: board.version + 1 });
    expect(session.choiceObservation()!.hand).toHaveLength(3); expect(actions()).toEqual([]);
    // With the whole hand discarded there is no card to press, so the dialog itself offers it.
    const empty = structuredClone(board); empty.version = board.version + 2; empty.hand = [];
    empty.pending!.decision!.options = empty.pending!.decision!.options.filter(option => option.id === "none");
    empty.legalActions = empty.legalActions.filter(action => ["none", "undo-discard"].includes(action.id));
    session.playback.receive(empty);
    expect(actions()).toEqual(["none", "undo-discard"]);
  });
  it("a required discard is picked from the hand too, and never exceeds its number", () => {
    const observation = savedValue<SeatObservation[]>("discard-round")[0]!, selection = new ChoiceSelection();
    const options = observation.hand.map(card => ({ id: card.viewRef, label: card.name! }));
    Object.assign(observation.pending!.decision!, { kind: "hand-discard", options }); observation.legalActions = options.map(option => ({ ...option, explanation: "" }));
    expect(selection.view(observation).legalActions.map(action => action.id)).toEqual([open]);
    expect(selection.choose(observation, "inst-3")).toBeUndefined();
    selection.choose(observation, open);
    expect(turnActionPrompt(selection.view(observation))!.commit).toMatchObject({ label: "Discard", disabled: true });
    expect(selection.choose(observation, confirm)).toBeUndefined();
    for (const id of [toggle("inst-3"), toggle("inst-7"), undo, toggle("inst-7"), toggle("inst-37")]) selection.choose(observation, id);
    expect(turnActionPrompt(selection.view(observation))!.commit).toMatchObject({ label: "Discard 1 card", disabled: false });
    expect(selection.choose(observation, confirm)).toEqual(["inst-7"]);
    expect(selection.view(observation).legalActions).toEqual([]);
  });
});
