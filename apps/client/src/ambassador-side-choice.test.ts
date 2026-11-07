import { expect, it } from "vitest";
import { HUMAN, NARN, cards, must, play, startAction } from "../../../packages/rules-fixtures/src/helpers";
import { MatchSession } from "./match-session";
import { cardTargetOption } from "./card-actions";
import { decisionFocus } from "./table-preview/decision-focus";
import { liveMatchView } from "./table-preview/live-match-view";
import { layoutMatchTable } from "./table-layout";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";

it.each([HUMAN, NARN])("selects support for %s by clicking that faction's ambassador", async side => {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts.find(entry => entry.initiatorSeat === HUMAN)!;
  conflict.multiSide = true;
  conflict.behaviorId = "conflict.power-politics-generated";
  const source = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
  must(play(engine, HUMAN, `support:${source.id}:${conflict.id}`));
  const observation = engine.project(HUMAN);
  const ambassador = observation.factions.find(faction => faction.seatId === side)!.ambassadorViewRef!;
  expect(cardTargetOption(observation, ambassador)).toBe(side);
  expect(cardTargetOption({ ...observation, recipient: NARN }, ambassador)).toBeUndefined();
  expect(decisionFocus(observation)?.refs.has(ambassador)).toBe(true);
  expect(decisionFocus(observation)?.prompt).toContain("ambassador");
  expect(layoutMatchTable(1440, 900, observation, null, 0, 0, true).legalViewRefs.has(ambassador)).toBe(true);
  const session = new MatchSession();
  session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session.observation = observation;
  session["send"] = message => {
    if (message.type !== "submitCommand") throw new Error("Expected game command");
    must(engine.apply(HUMAN, message.command));
  };
  let selected = "";
  const view = liveMatchView(observation, [], "", "full", {
    enabled: false, channel: "all", messages: [], draft: "", speakingSeats: new Set(),
    micMuted: true, voiceStatus: "", humans: [], catalog: [],
  }, null, undefined, id => { selected = id; }, () => {}, () => {});
  expect(view.targetCardRefs?.has(ambassador)).toBe(true);
  view.onCard(ambassador);
  expect(selected).toBe(`legal:${side}`);
  await session.chooseLegalAction(selected.slice(6));
  expect(engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments.find(entry => entry.instanceId === source.id)?.sideSeat).toBe(side);
});

it("lets separate participants support different factions in the same conflict", () => {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts.find(entry => entry.initiatorSeat === HUMAN)!;
  conflict.multiSide = true; conflict.behaviorId = "conflict.power-politics-generated";
  const first = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
  const second = injectCard(engine, HUMAN, engine["deps"].catalog.get("fixture.human.diplomat")!, "support");
  for (const [source, side] of [[first, HUMAN], [second, NARN]] as const) {
    must(play(engine, HUMAN, `support:${source.id}:${conflict.id}`));
    const observation = engine.project(HUMAN);
    const ambassador = observation.factions.find(faction => faction.seatId === side)!.ambassadorViewRef!;
    must(play(engine, HUMAN, cardTargetOption(observation, ambassador)!));
    if (source === first) must(play(engine, NARN, "pass"));
  }
  expect(engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments.filter(entry => entry.seatId === HUMAN).map(entry => [entry.instanceId, entry.sideSeat]))
    .toEqual([[first.id, HUMAN], [second.id, NARN]]);
});
