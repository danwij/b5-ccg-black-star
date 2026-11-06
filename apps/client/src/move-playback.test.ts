import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { MovePlayback, moveCues } from "./move-playback";
import { MatchSession } from "./match-session";

function view(version: number, summaries: string[] = []): SeatObservation {
  return { recipient: "you", version, cards: [], hand: [], factions: [{ seatId: "other", displayName: "Opponent" }],
    log: summaries.map((summary, i) => ({ sequence: i + 1, type: "public", summary, seatId: "other" })) } as unknown as SeatObservation;
}
afterEach(() => vi.useRealTimers());
describe("move playback", () => {
  it("announces victory immediately past a paused backlog and cancels stale moves", () => {
    vi.useFakeTimers(); const show = vi.fn(); const playback = new MovePlayback(show);
    playback.receive(view(1)); playback.receive(view(2, ["One", "Two"])); playback.togglePause();
    playback.receive(view(3, ["One", "Two", "Three"]));
    const finished = { ...view(4, ["One", "Two", "Three", "Victory"]), status: "finished" };
    playback.receive(finished);
    expect(show.mock.lastCall).toEqual([finished, null]);
    expect(playback.active).toBe(false); expect(playback.paused).toBe(false);
    const calls = show.mock.calls.length;
    vi.runAllTimers(); playback.receive(finished);
    expect(show).toHaveBeenCalledTimes(calls);
    expect(show.mock.lastCall).toEqual([finished, null]);
  });
  it("splits lengthy explanations into readable subtitles without losing text", () => {
    const summary = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const cues = moveCues(view(1), view(2, [summary]));
    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every(cue => cue.summary.length <= 180)).toBe(true);
    expect(cues.map(cue => cue.summary).join(" ")).toBe(summary);
  });
  it("disables stale actions until all received moves have been observed", async () => {
    vi.useFakeTimers(); const session = new MatchSession(); const send = vi.fn();
    Reflect.set(session, "send", send);
    const first = view(1), second = view(2, ["Opponent acts"]);
    second.legalActions = [{ id: "pass", label: "Pass", explanation: "Pass the action" }];
    second.pending = { decisionId: "d", chooserSeat: "you", youAreChooser: true, publicPrompt: "Choose", decision: null };
    session.playback.receive(first); session.playback.receive(second);
    expect(session.choiceObservation()?.legalActions).toEqual([]);
    expect(session.choiceObservation()?.pending?.youAreChooser).toBe(false);
    await session.chooseLegalAction("pass"); expect(send).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(session.choiceObservation()?.legalActions).toEqual(second.legalActions);
  });
  it("paces every event and intermediate board, deduplicating final broadcasts", () => {
    vi.useFakeTimers(); const show = vi.fn(); const playback = new MovePlayback(show);
    playback.receive(view(1));
    const second = view(2, ["G'Kar attacks", "Damage is applied"]);
    playback.receive(second);
    playback.receive(view(3, ["G'Kar attacks", "Damage is applied", "Opponent passes"]));
    playback.receive(second);
    expect(show).toHaveBeenCalledTimes(2);
    expect(playback.active).toBe(true);
    vi.advanceTimersByTime(2800);
    expect(show.mock.lastCall?.[1].summary).toBe("Damage is applied");
    vi.runAllTimers();
    expect(show.mock.calls.map(call => call[1]?.summary).filter(Boolean)).toEqual(["G'Kar attacks", "Damage is applied", "Opponent passes"]);
    expect(show.mock.lastCall?.[0].version).toBe(3);
    expect(playback.active).toBe(false);
  });
  it("holds a move while paused, permits stepping, and resets on reconnect", () => {
    vi.useFakeTimers(); const show = vi.fn(); const playback = new MovePlayback(show);
    playback.receive(view(1)); playback.receive(view(2, ["One", "Two"])); playback.togglePause();
    vi.runAllTimers(); expect(show.mock.lastCall?.[1].summary).toBe("One");
    playback.next(); expect(show.mock.lastCall?.[1].summary).toBe("Two");
    vi.runAllTimers(); expect(playback.active).toBe(true);
    playback.next(); expect(playback.paused).toBe(false);
    playback.reset(); playback.receive(view(9, ["Old history"]));
    expect(show.mock.lastCall?.[1]).toBeNull(); expect(playback.active).toBe(false);
  });
  it("only shows authorized public faces, retaining a discarded participant", () => {
    const before = view(1), after = view(2, ["G'Kar attacks Secret and draws Private"]);
    before.cards = [{ viewRef: "gkar", name: "G'Kar", hidden: false }] as PublicCard[];
    after.cards = [{ viewRef: "secret", name: "Secret", hidden: true }] as PublicCard[];
    after.hand = [{ viewRef: "private", name: "Private", hidden: false }] as PublicCard[];
    expect(moveCues(before, after)[0].cards.map(card => card.viewRef)).toEqual(["gkar"]);
    expect(moveCues(before, after)[0].actor).toBe("Opponent");
  });
});
