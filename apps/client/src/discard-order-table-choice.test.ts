import { expect, it } from "vitest";
import { discardCleanupSetup, reachDiscardCleanup, HUMAN, must } from "../../../packages/rules-fixtures/src/discard-integration-fixtures";
import { orderedDiscard } from "../../../packages/engine-kernel/src/discard-order";
import { MatchSession } from "./match-session";
import { layoutMatchTable } from "./table-layout";
import { liveMatchView } from "./table-preview/live-match-view";

it("offers simultaneous discard positions as buttons in both table renderers and resumes the command", async () => {
  const s = discardCleanupSetup();
  reachDiscardCleanup(s);
  const observation = s.engine.project(HUMAN);
  expect(s.engine.state.pending?.resume.flow).toBe("discard-command-order");
  const options = observation.pending!.decision!.options;
  expect(options).toHaveLength(2);
  expect(options.every(option => observation.cards.some(card => card.viewRef === option.id && card.zone === "discard"))).toBe(true);
  for (const quality of ["full", "reduced"] as const) {
    const view = liveMatchView(observation, [], "", quality, {
      enabled: false, channel: "all", messages: [], draft: "", speakingSeats: new Set(),
      micMuted: true, voiceStatus: "", humans: [], catalog: [],
    }, null, undefined, () => {}, () => {}, () => {});
    for (const option of options) expect(view.actions).toContainEqual({ id: `legal:${option.id}`, label: option.label, disabled: false });
  }
  for (const width of [1440, 390]) {
    const layout = layoutMatchTable(width, 900, observation, null, 0, 0, true);
    for (const option of options) expect(layout.hits.some(hit => hit.id === `action:${option.id}` && hit.kind === "action")).toBe(true);
  }
  const session = new MatchSession();
  session.lobby = { matchId: s.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session.observation = observation;
  session["send"] = message => {
    if (message.type !== "submitCommand") throw new Error("Expected game command");
    must(s.engine.apply(HUMAN, message.command));
    session.observation = s.engine.project(HUMAN);
  };
  await session.chooseLegalAction(options[1]!.id);
  expect(s.engine.state.discardCommandContinuation).toBeUndefined();
  expect(orderedDiscard(s.engine.state, HUMAN)).toEqual([options[1]!.id, options[0]!.id]);
});
