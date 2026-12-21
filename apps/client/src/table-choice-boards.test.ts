import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { cardTargetOption, legalCardActions } from "./card-actions";
import { optionViewRef } from "./choice-targeting";
import { decisionChoiceCard } from "./decision-card-choices";
import { turnActionPrompt } from "./turn-action-prompt";
import { savedBoard } from "./recordings/saved-board";
import { hitTable, layoutMatchTable } from "./table-layout";
import { decisionFocus } from "./table-preview/decision-focus";
import { livePlacements } from "./table-preview/live-placement";
import { liveMatchView } from "./table-preview/live-match-view";

const HUMAN = "seat-human", NARN = "seat-narn";
const tableView = (observation: SeatObservation, onAction = (_id: string) => {}) =>
  liveMatchView(observation, [], "", "full", null, undefined, onAction, () => {});

it.each([HUMAN, NARN])("selects support for %s by clicking that faction's ambassador", side => {
  const observation = savedBoard("ambassador-side");
  const ambassador = observation.factions.find(faction => faction.seatId === side)!.ambassadorViewRef!;
  expect(cardTargetOption(observation, ambassador)).toBe(side);
  expect(cardTargetOption({ ...observation, recipient: NARN }, ambassador)).toBeUndefined();
  expect(decisionFocus(observation)?.refs.has(ambassador)).toBe(true);
  expect(decisionFocus(observation)?.prompt).toContain("ambassador");
  expect(layoutMatchTable(1440, 900, observation, 0, 0, true).legalViewRefs.has(ambassador)).toBe(true);
  let selected = "";
  const view = tableView(observation, id => { selected = id; });
  expect(view.targetCardRefs?.has(ambassador)).toBe(true);
  view.onCard(ambassador);
  expect(selected).toBe(`legal:${side}`);
});

it.each([["level-conflict-card", true], ["level-conflict-token", false]] as const)("selects a conflict from its card or its token (%s)", (board, physical) => {
  const observation = savedBoard(board), conflict = observation.conflicts![0]!.id;
  const ref = physical ? observation.cards.find(card => card.definitionId === "fixture.conflict.diplomacy" && card.zone === "support")!.viewRef : `conflict-token:${conflict}`;
  expect(decisionChoiceCard(observation, conflict)?.viewRef).toBe(ref);
  expect(cardTargetOption(observation, ref)).toBe(conflict);
  // The question before it asks for a character, so the conflict is not a target yet.
  if (physical) expect(cardTargetOption(savedBoard("level-target"), ref)).toBeUndefined();
});

describe("Secret Police", () => {
  const group = "matrix-owner-1294-267", second = "matrix-fixture.human.diplomat-266";
  it("is sponsored from the hand card, not from the menu", () => {
    const observation = savedBoard("secret-police-menu");
    expect(legalCardActions(observation, group).some(action => action.id === `sponsor:${group}`)).toBe(true);
    expect(livePlacements(observation).get(group)?.[0]?.target.id).toBe("support");
    const menu = tableView(observation).actions;
    expect(menu.some(action => action.id === `legal:sponsor:${group}`)).toBe(false);
    expect(menu.some(action => action.id.startsWith("inspect:"))).toBe(false);
    expect(menu.some(action => action.id === "legal:pass")).toBe(true);
  });
  it("lights up both possible sponsors and takes a click on either", () => {
    const observation = savedBoard("secret-police-sponsor"), focus = decisionFocus(observation);
    expect(focus?.prompt).toContain("Choose a sponsor");
    expect(focus?.refs).toEqual(new Set(["inst-1", second]));
    expect(decisionFocus({ ...observation, recipient: "other-seat" })).toBeUndefined();
    expect(cardTargetOption(observation, second)).toBe(second);
    let selected = "";
    const view = tableView(observation, id => { selected = id; });
    expect(view.actions.some(action => action.id === `legal:${second}`)).toBe(false);
    view.onCard(second);
    expect(selected).toBe(`legal:${second}`);
    expect(decisionFocus(savedBoard("secret-police-after"))).toBeUndefined();
  });
});

describe("an enhancement's host", () => {
  // The engine asks this as "attach-enhancement", not "target"; every answer is still a card on the table.
  const hosts = ["inst-1", "matrix-fixture.human.diplomat-266"];
  const ask = (ids: string[]) => {
    const observation = savedBoard("secret-police-sponsor"), decision = observation.pending!.decision!;
    const options = ids.map(id => ({ id, label: id }));
    observation.pending = { ...observation.pending!, decision: { ...decision, kind: "attach-enhancement", optional: false,
      prompt: "Choose a host for this enhancement.", sourceCardRef: undefined, sourceRef: undefined, sourceCardName: "Covert Allies", options } };
    observation.legalActions = options.map(option => ({ ...option, explanation: "" }));
    return observation;
  };
  it("is picked on the table, with the question on the folded button", () => {
    const observation = ask(hosts);
    expect(turnActionPrompt(observation)).toMatchObject({ startCollapsed: true, foldedQuestion: "Covert Allies: Choose a host for this enhancement." });
    expect(decisionFocus(observation)?.refs).toEqual(new Set(hosts));
    let selected = "";
    tableView(observation, id => { selected = id; }).onCard(hosts[1]!);
    expect(selected).toBe(`legal:${hosts[1]}`);
  });
  it("keeps the refusal in the folded list", () => {
    const prompt = turnActionPrompt(ask([...hosts, "decline"]));
    expect(prompt?.startCollapsed).toBe(true);
    expect(prompt?.actions.map(action => action.id)).toContain("decline");
  });
  it("opens the list when an answer is not a card on the table", () => {
    const observation = ask([...hosts, "somewhere-else"]);
    expect(turnActionPrompt(observation)?.startCollapsed).toBe(false);
    expect(decisionFocus(observation)).toBeUndefined();
  });
});

it.each(["support", "oppose"])("offers Londo's %s of Test Their Mettle on his own card", role => {
  const id = `${role}:inst-59:conflict-358`;
  expect(legalCardActions(savedBoard("test-their-mettle"), "inst-59").find(action => action.id === id)?.label).toContain("Test Their Mettle");
  expect(optionViewRef(id)).toBe("inst-59");
});

it("offers simultaneous discard positions as buttons in both table renderers", () => {
  const observation = savedBoard("discard-order"), options = observation.pending!.decision!.options;
  expect(options).toHaveLength(2);
  for (const quality of ["full", "reduced"] as const) {
    const view = liveMatchView(observation, [], "", quality, null, undefined, () => {}, () => {});
    for (const option of options) expect(view.actions).toContainEqual({ id: `legal:${option.id}`, label: option.label, disabled: false });
  }
  for (const width of [1440, 390]) {
    const layout = layoutMatchTable(width, 900, observation, 0, 0, true);
    for (const option of options) expect(layout.hits.some(hit => hit.id === `action:${option.id}` && hit.kind === "action")).toBe(true);
  }
});

it.each([390, 1280])("gives each Combined Fleet mode its own button at width %s", width => {
  const layout = layoutMatchTable(width, 844, savedBoard("combined-fleet"));
  for (const mode of ["pre-attack", "leadership", "opposition"]) {
    const hit = layout.hits.find(hit => hit.id === `action:${mode}`)!;
    expect(hit).toBeDefined();
    expect(hitTable(layout.hits, hit.x + hit.w / 2, hit.y + hit.h / 2)?.id).toBe(hit.id);
  }
});
