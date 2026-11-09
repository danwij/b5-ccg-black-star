import { describe, it, expect, vi } from "vitest";
import { ChoiceSelection, choiceIsSelected } from "./choice-selection";
import { MatchSession } from "./match-session";
import { turnActionPrompt, turnPromptPage } from "./turn-action-prompt";
import { layoutMatchTable, hitTable } from "./table-layout";
import { eventSelectionIds, selectionSetup, beginSelection, select } from "../../../packages/rules-fixtures/src/event-selection-fixtures";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import type { ClientMessage } from "@b5/protocol";

const toggle = (id: string) => `local:selection:toggle:${id}`;
const confirm = "local:selection:confirm";
function setup(id = "owner:106") {
  const s = selectionSetup(id); must(beginSelection(s));
  return { ...s, observation: s.engine.project(HUMAN), selection: new ChoiceSelection() };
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
  for (const id of eventSelectionIds) it(`${id}: table adapter completes every engine choice and payment`, async () => {
    const s = setup(id), session = new MatchSession();
    session.observation = s.observation; session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session["send"] = message => {
      if (message.type !== "submitCommand") throw new Error("Expected choice command");
      must(s.engine.apply(HUMAN, message.command)); session.observation = s.engine.project(HUMAN);
    };
    for (let step = 0; step < 32 && s.subject.zone === "hand"; step++) {
      const pending = s.engine.state.pending!;
      if (pending.resume.stage === "payment") await session.chooseLegalAction("3");
      else if (pending.resume.stage === "diplomacy") await session.chooseLegalAction("1");
      else {
        const ids = id === "owner:1194" ? [`${s.first.id}#1`, `${s.second.id}#1`, `${s.second.id}#2`] : [s.first.id, s.second.id];
        for (const target of ids) await session.chooseLegalAction(toggle(target));
        await session.chooseLegalAction(confirm);
      }
    }
    expect(s.subject.zone).toBe("discard"); expect(s.seat.appliedInfluence).toBe(id === "owner:106" ? 2 : id === "owner:1052" ? 8 : id === "owner:1194" ? 3 : id === "owner:1301" ? 7 : 9);
  });
  it("toggles selections locally and submits one authoritative set after confirmation", () => {
    const s = setup(), version = s.engine.state.version;
    expect(s.selection.choose(s.observation, toggle(s.first.id))).toBeUndefined();
    expect(s.selection.view(s.observation).legalActions.some(a => a.id === confirm)).toBe(false);
    s.selection.choose(s.observation, toggle(s.second.id));
    expect(s.engine.state.version).toBe(version); expect(s.subject.zone).toBe("hand");
    const ids = s.selection.choose(s.observation, confirm)!; expect(ids).toEqual([s.first.id, s.second.id]);
    must(select(s, ids)); expect(s.subject.zone).toBe("discard");
  });
  it("zero targets remain an explicit Confirm 0 choice", () => {
    const s = setup("owner:1052"); expect(s.selection.view(s.observation).legalActions[0].label).toBe("Confirm 0 selections");
    const ids = s.selection.choose(s.observation, confirm)!; expect(ids).toEqual([]); must(select(s, ids)); expect(s.seat.appliedInfluence).toBe(0);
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
  it("MatchSession sends selected ids together only after Confirm", async () => {
    const s = setup(), changed = vi.fn(), session = new MatchSession({ onObservation: changed });
    session.observation = s.observation; session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    const sent: ClientMessage[] = []; session["send"] = message => { sent.push(message); };
    await session.chooseLegalAction(toggle(s.first.id)); await session.chooseLegalAction(toggle(s.second.id));
    expect(sent).toEqual([]); expect(changed).toHaveBeenCalledTimes(2);
    await session.chooseLegalAction(confirm); const message = sent[0];
    expect(message.type).toBe("submitCommand");
    if (message.type !== "submitCommand") throw new Error("Expected command");
    expect(message.command.args.optionIds).toEqual([s.first.id, s.second.id]); expect(message.command.expectedVersion).toBe(s.observation.version);
  });
});
