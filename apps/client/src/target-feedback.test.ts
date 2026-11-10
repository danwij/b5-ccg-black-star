import { describe, expect, it, vi } from "vitest";
import { MatchSession } from "./match-session";
import { ChoiceSelection } from "./choice-selection";
import { layoutMatchTable } from "./table-layout";
import { liveMatchView } from "./table-preview/live-match-view";
import { selectionSetup, beginSelection } from "../../../packages/rules-fixtures/src/event-selection-fixtures";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";
import type { ClientMessage } from "@b5/protocol";

function setup() {
  const s = selectionSetup("owner:106"); must(beginSelection(s));
  const observation = s.engine.project(HUMAN);
  const decision = observation.pending!.decision!;
  decision.min = decision.max = 1; decision.kind = "target";
  return { observation, option: decision.options[0]!, selection: new ChoiceSelection() };
}

describe("immediate target submission feedback", () => {
  it("publishes intent before transport, keeps authority unchanged, and blocks double clicks", async () => {
    const { observation, option } = setup(), original = structuredClone(observation), order: string[] = [];
    const session = new MatchSession({ onObservation: () => {
      order.push("feedback");
      expect(session.choiceObservation()!.pending!.publicPrompt).toBe(`Submitting: ${option.label}…`);
      expect(session.choiceObservation()!.legalActions).toEqual([]);
    } });
    session.observation = observation; session.lobby = { matchId: "test", seats: [] } as unknown as NonNullable<MatchSession["lobby"]>;
    const sent: ClientMessage[] = [];
    session["send"] = message => { order.push("send"); sent.push(message); };
    await session.chooseLegalAction(option.id);
    expect(order).toEqual(["feedback", "send"]);
    await session.chooseLegalAction(option.id);
    expect(sent).toHaveLength(1);
    expect(observation).toEqual(original);
    const command = (sent[0] as Extract<ClientMessage, { type: "submitCommand" }>).command;
    expect(command).toMatchObject({ expectedVersion: observation.version, args: { optionIds: [option.id] } });
  });

  it("invalid input does not enter a submitting state", () => {
    const { observation, selection } = setup();
    expect(selection.choose(observation, "missing")).toBeUndefined();
    expect(selection.view(observation)).toBe(observation);
  });

  it("resets pending feedback when authority advances, and permits retry after a rejection", async () => {
    const { observation, option } = setup(), error = vi.fn();
    const session = new MatchSession({ onError: error });
    session.observation = observation; session.lobby = { matchId: "test", seats: [] } as unknown as NonNullable<MatchSession["lobby"]>;
    const sent: ClientMessage[] = []; session["send"] = message => sent.push(message);
    await session.chooseLegalAction(option.id);
    const command = (sent[0] as Extract<ClientMessage, { type: "submitCommand" }>).command;
    session["onMessage"]({ type: "commandResult", commandId: "other", ok: false, error: "wrong", version: observation.version });
    expect(session.choiceObservation()!.legalActions).toEqual([]);
    session["onMessage"]({ type: "commandResult", commandId: command.commandId, ok: false, error: "stale", version: observation.version });
    expect(error).toHaveBeenCalledExactlyOnceWith("stale");
    expect(session.choiceObservation()).toBe(observation);
    await session.chooseLegalAction(option.id);
    expect(sent).toHaveLength(2);
    session.observation = { ...observation, version: observation.version + 1 };
    expect(session.choiceObservation()).toBe(session.observation);
  });

  it("same-version snapshots keep the submission locked while awaiting authority", async () => {
    vi.stubGlobal("sessionStorage", { setItem() {}, removeItem() {} });
    vi.stubGlobal("document", { querySelectorAll: () => [] });
    try {
      const { observation, option } = setup(), session = new MatchSession();
      session.observation = observation; session.lobby = { matchId: "test", seats: [] } as unknown as NonNullable<MatchSession["lobby"]>;
      session["send"] = () => {};
      await session.chooseLegalAction(option.id);
      session["onMessage"]({ type: "projection", matchId: "test", sequence: 1, observation: structuredClone(observation) });
      expect(session.choiceObservation()!.legalActions).toEqual([]);
      session.dispose();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([390, 1280].flatMap(width => [2, 5].map(seats => [width, seats])))("renders pending feedback in both canvas view models at width %s with %s seats", (width, seats) => {
    const { observation, option, selection } = setup();
    while (observation.factions.length < seats) {
      const seatId = `extra-${observation.factions.length}`;
      observation.factions.push({ ...observation.factions[1], seatId, displayName: seatId });
    }
    selection.choose(observation, option.id);
    const pending = selection.view(observation);
    expect(layoutMatchTable(width, 844, pending).prompt.text).toBe(`Submitting: ${option.label}…`);
    const view = liveMatchView(pending, [], "", "full", { enabled: false } as never, null, undefined, () => {}, () => {}, () => {});
    expect(view.summary).toContain(`Submitting: ${option.label}…`);
    expect(view.boardChoiceActions).toEqual([]);
  });
});
