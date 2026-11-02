import { expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { startAction, HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";
import { MatchSession } from "./match-session";
import { cardTargetOption, legalCardActions } from "./card-actions";
import { livePlacements } from "./table-preview/live-placement";
import { decisionFocus } from "./table-preview/decision-focus";
import { liveMatchView } from "./table-preview/live-match-view";

function tableView(observation: NonNullable<MatchSession["observation"]>, onAction = (_id: string) => {}) {
  return liveMatchView(observation, [], "", "full", {
    enabled: false, channel: "all", messages: [], draft: "", speakingSeats: new Set(),
    micMuted: true, voiceStatus: "", humans: [], catalog: [],
  }, null, undefined, onAction, () => {}, () => {});
}

it("sponsors Secret Police with ten available influence and two ready Inner Circle characters", async () => {
  const engine = startAction();
  const seat = engine.state.factions.find(seat => seat.seatId === HUMAN)!;
  seat.influenceRating = 10; seat.appliedInfluence = 0;
  const second = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
  const group = injectCard(engine, HUMAN, catalogMap().get("owner:1294")!, "hand");
  engine["promptAction"](false);
  const session = new MatchSession();
  session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session.observation = engine.project(HUMAN);
  session["send"] = message => {
    if (message.type !== "submitCommand") throw new Error("Expected game command");
    must(engine.apply(HUMAN, message.command)); session.observation = engine.project(HUMAN);
  };
  expect(legalCardActions(session.observation, group.id).some(action => action.id === `sponsor:${group.id}`)).toBe(true);
  expect(livePlacements(session.observation).get(group.id)?.[0]?.target.id).toBe("support");
  const menu = tableView(session.observation).actions;
  expect(menu.some(action => action.id === `legal:sponsor:${group.id}`)).toBe(false);
  expect(menu.some(action => action.id.startsWith("inspect:"))).toBe(false);
  expect(menu.some(action => action.id === "legal:pass")).toBe(true);
  await session.chooseLegalAction(`sponsor:${group.id}`);
  expect(session.observation.pending?.decision?.kind).toBe("sponsor-pick");
  expect(engine.state.instances[group.id]!.zone).toBe("hand");
  const focus = decisionFocus(session.observation);
  expect(focus?.prompt).toContain("Choose a sponsor");
  expect(focus?.refs).toEqual(new Set([seat.ambassadorInstanceId, second.id]));
  expect(decisionFocus({ ...session.observation, recipient: "other-seat" })).toBeUndefined();
  const target = cardTargetOption(session.observation, second.id);
  expect(target).toBe(second.id);
  const sponsorView = tableView(session.observation);
  expect(sponsorView.actions.some(action => action.id === `legal:${second.id}`)).toBe(false);
  let selected = "";
  tableView(session.observation, id => { selected = id; }).onCard(second.id);
  expect(selected).toBe(`legal:${second.id}`);
  await session.chooseLegalAction(selected.slice(6));
  expect(engine.state.instances[group.id]!.zone).toBe("support");
  expect(decisionFocus(session.observation)).toBeUndefined();
  expect(engine.state.instances[second.id]!.rotated).toBe(true);
  expect(engine.state.instances[seat.ambassadorInstanceId!]!.rotated).toBe(false);
  expect(engine.project(HUMAN).factions.find(seat => seat.seatId === HUMAN)!.availableInfluence).toBe(4);
});
