import { describe, expect, it } from "vitest";
import { timingSetup, enterTiming, startTimingVote, snapshotTiming, HUMAN, NARN, must, play } from "./council-timing-five-fixtures";
import { powerOf } from "../../engine-kernel/src/stats";
import { powerSetup } from "./power-basis-card-fixtures";

describe("public power calculation", () => {
  it("explains influence-only restrictions without counting suppressed permanent power", () => {
    const s = powerSetup();
    s.seat.powerBonus = 9;
    const seat = s.engine.project(HUMAN).factions.find(seat => seat.seatId === HUMAN)!;
    expect(seat.power).toBe(s.seat.influenceRating);
    expect(seat.powerBreakdown!.reduce((sum,row)=>sum+row.amount,0)).toBe(seat.power);
    expect(seat.powerBreakdown!.some(row=>row.label.includes("restricted to influence only"))).toBe(true);
  });
  it("explains Payoff's permanent minus one after the action and after reconnect", () => {
    const s = timingSetup("owner:368");
    enterTiming(s);
    s.engine.state.preferences[HUMAN].autoDeclineOptional = false;
    startTimingVote(s);
    must(play(s.engine, HUMAN, `reveal:${s.subject.id}`));
    for (const engine of [s.engine, snapshotTiming(s)]) for (const recipient of [HUMAN, NARN, "spectator"]) {
      const seat = engine.project(recipient).factions.find(seat => seat.seatId === HUMAN)!;
      expect(seat.powerBreakdown).toContainEqual({label:"Diplomatic Payoff: power cost to cancel a council vote", amount:-1});
      expect(seat.powerBreakdown!.reduce((sum, row) => sum + row.amount, 0)).toBe(seat.power);
    }
  });

  it("keeps spending separate from power and reconciles legacy permanent adjustments", () => {
    const s = timingSetup("owner:368");
    s.seat.powerBonus = -3;
    s.seat.appliedInfluence = 4;
    const seat = s.engine.project(HUMAN).factions.find(seat => seat.seatId === HUMAN)!;
    expect(seat.power).toBe(s.seat.influenceRating - 3);
    expect(seat.powerBreakdown).toContainEqual({label:"Other permanent power gains / losses from previous effects", amount:-3});
    expect(seat.powerBreakdown!.reduce((sum, row) => sum + row.amount, 0)).toBe(seat.power);
  });

  it("does not name an unrevealed source in public power details", () => {
    const s = timingSetup("owner:368");
    enterTiming(s);
    s.engine["applyOps"](HUMAN, s.subject, [{op:"powerBonus",amount:-1}], []);
    const seat = s.engine.project(NARN).factions.find(seat => seat.seatId === HUMAN)!;
    expect(JSON.stringify(seat.powerBreakdown)).not.toContain("Payoff");
    expect(seat.powerBreakdown).toContainEqual({label:"Face-down card effect: previous action",amount:-1});
  });

  it("omits reversed effects and calculates the same total with and without explanation", () => {
    const s = timingSetup("owner:368");
    s.engine["recordingEventEffects"] = true;
    s.engine["applyOps"](HUMAN, s.subject, [{op:"powerBonus",amount:2}], []);
    s.engine["recordingEventEffects"] = false;
    const operation = s.engine.state.operations.find(op => op.kind === "powerBonus")!;
    s.engine["reverseBenefit"](operation);
    const rows: Array<{label:string;amount:number}> = [];
    expect(powerOf(s.seat,s.engine.state,s.catalog,false,rows)).toBe(powerOf(s.seat,s.engine.state,s.catalog));
    expect(rows.reduce((sum,row)=>sum+row.amount,0)).toBe(s.seat.influenceRating);
    expect(rows.some(row=>row.amount===2)).toBe(false);
  });
});
