import { describe, expect, it } from "vitest";
import { additionalSetup, enterAdditional, HUMAN, NARN, must, play } from "../../../packages/rules-fixtures/src/additional-conflicts-five-fixtures";
import { conflictRoundPanel } from "./conflict-initiation-view";

// Bug 12 (R1 p. 12 step 2): the Conflict Round panel from each seat's own projection, through a real initiation.
describe("Conflict Round panel through the engine", () => {
  it("shows Sebastian's target being named to both seats, then closes once it is named", () => {
    const s = additionalSetup("owner:1285");
    enterAdditional(s);
    s.engine.state.turn++; s.engine.state.phase = "conflict";
    s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN); s.engine["promptConflict"]();
    expect(conflictRoundPanel(s.engine.project(HUMAN))).toBeUndefined();
    must(play(s.engine, HUMAN, `declare-printed:${s.subject.id}:${s.subject.entryGeneration}`));
    expect(s.engine.state.pending?.resume.flow).toBe("printed-conflict-target");

    const own = conflictRoundPanel(s.engine.project(HUMAN))!;
    expect(own.header).toBe("Initiating 1 of 1 — You are choosing a target");
    expect(own.rows).toEqual([expect.objectContaining({ initiator: "You", source: "Sebastian · diplomacy", target: "You are choosing a target", highlighted: true })]);
    const other = conflictRoundPanel(s.engine.project(NARN))!;
    expect(other.rows[0]).toEqual(expect.objectContaining({ initiator: s.engine.state.factions.find(f => f.seatId === HUMAN)!.displayName, state: "choosing" }));
    expect(other.waiting).toContain("Still to name a target:");
    expect(conflictRoundPanel(s.engine.project("spectator"))?.rows[0].state).toBe("choosing");

    must(play(s.engine, HUMAN, s.target.id));
    expect(conflictRoundPanel(s.engine.project(HUMAN))).toBeUndefined();
    expect(s.engine.project(NARN).conflicts.at(-1)?.briefing?.targetLabel).toBeTruthy();
  });
});
