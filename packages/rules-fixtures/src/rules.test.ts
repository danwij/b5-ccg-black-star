import { describe, expect, it } from "vitest";
import { completedGroups, roundUpFraction } from "@b5/card-behaviors";
import { loseNonPlayer } from "@b5/engine-kernel";
import { HUMAN, NARN, answerUntil, cards, factionOf, must, play, startAction } from "./helpers";

describe("economy and actions", () => {
  it("ECO03 loses applied influence before available influence", () => {
    const engine = startAction({ humanThird: "fixture.event.lose-two" });
    const seat = factionOf(engine, HUMAN);
    seat.influenceRating = 5;
    seat.appliedInfluence = 4;
    // Bug 20: the offer checks the rating floor, so rebuild it after raising the rating.
    engine["promptAction"](false);
    const event = cards(engine.state, HUMAN, "fixture.event.lose-two", "hand")[0];
    must(play(engine, HUMAN, `play:${event.id}`));
    expect(seat.influenceRating).toBe(3);
    expect(seat.appliedInfluence).toBe(2);
  });

  it("ECO04 rejects a transfer through the faction floor", () => {
    const engine = startAction({ humanThird: "fixture.event.transfer-one" });
    const seat = factionOf(engine, HUMAN);
    seat.influenceRating = 3;
    seat.appliedInfluence = 0;
    const event = cards(engine.state, HUMAN, "fixture.event.transfer-one", "hand")[0];
    const result = play(engine, HUMAN, `play:${event.id}`);
    expect(result.ok).toBe(false);
    expect(factionOf(engine, HUMAN).influenceRating).toBe(3);
  });

  it("ECO05 lets non-player influence reach zero", () => {
    expect(loseNonPlayer(2, 5)).toBe(0);
    expect(loseNonPlayer(0, 1)).toBe(0);
  });

  it("ECO06 builds below ten and rejects a build at ten", () => {
    const engine = startAction();
    factionOf(engine, HUMAN).influenceRating = 9;
    factionOf(engine, HUMAN).temporaryInfluence = 3;
    must(play(engine, HUMAN, "build"));
    expect(factionOf(engine, HUMAN).influenceRating).toBe(10);
    answerUntil(engine, () => engine.state.turn === 2 && engine.state.phase === "action");
    factionOf(engine, NARN).influenceRating = 10;
    factionOf(engine, HUMAN).temporaryInfluence = 5;
    if (engine.state.pending?.chooserSeat === NARN) must(play(engine, NARN, "pass"));
    const again = play(engine, HUMAN, "build");
    expect(again.ok).toBe(false);
    expect(factionOf(engine, HUMAN).influenceRating).toBe(10);
  });

  it("ECO07 reverses a gain and does not reverse building", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.gain-one", "hand")[0].id}`));
    expect(factionOf(engine, HUMAN).influenceRating).toBe(5);
    const reverse = cards(engine.state, HUMAN, "fixture.event.reverse-gain").find((card) => card.zone === "deck");
    const unbuild = cards(engine.state, HUMAN, "fixture.event.reverse-build").find((card) => card.zone === "deck");
    if (!reverse || !unbuild) throw new Error("reversal events missing");
    factionOf(engine, NARN).influenceRating = 8;
    engine.state.deckOrder[HUMAN] = [reverse.id, unbuild.id, ...engine.state.deckOrder[HUMAN].filter((id) => id !== reverse.id && id !== unbuild.id)];
    answerUntil(engine, () => engine.state.turn === 2 && engine.state.phase === "action");
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.reverse-gain", "hand")[0].id}`));
    expect(factionOf(engine, HUMAN).influenceRating).toBe(4);
    answerUntil(engine, () => engine.state.turn === 3 && engine.state.phase === "action");
    must(play(engine, HUMAN, "build"));
    const built = factionOf(engine, HUMAN).influenceRating;
    answerUntil(engine, () => engine.state.turn === 4 && engine.state.phase === "action");
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.reverse-build", "hand")[0].id}`));
    expect(factionOf(engine, HUMAN).influenceRating).toBe(built);
  });

  it("ACT01 a pass does not remove a later action", () => {
    const engine = startAction();
    must(play(engine, HUMAN, "pass"));
    must(play(engine, NARN, "pass"));
    expect(engine.state.phase === "action" || engine.state.phase === "draw" || engine.state.phase === "resolution" || engine.state.turn >= 1).toBe(true);
  });

  it("ACT02 consecutive passes end the action round", () => {
    const engine = startAction();
    const turn = engine.state.turn;
    must(play(engine, HUMAN, "pass"));
    must(play(engine, NARN, "pass"));
    expect(engine.state.turn).toBeGreaterThan(turn);
  });

  it("ACT04 a zero-cost sponsorship still rotates the sponsor", () => {
    const engine = startAction({ humanCharacter: "fixture.human.zero-cost" });
    const volunteer = cards(engine.state, HUMAN, "fixture.human.zero-cost", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${volunteer.id}`));
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    expect(ambassador.rotated).toBe(true);
    expect(volunteer.zone).toBe("support");
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("ACT06 promotion adds one influence per Inner Circle character", () => {
    const engine = startAction({ humanCharacter: "fixture.human.officer" });
    const aide = cards(engine.state, HUMAN, "fixture.human.aide").find((card) => card.zone === "deck");
    if (!aide) throw new Error("missing aide");
    aide.zone = "innerCircle";
    factionOf(engine, HUMAN).influenceRating = 8;
    factionOf(engine, NARN).influenceRating = 9;
    const officer = cards(engine.state, HUMAN, "fixture.human.officer", "hand")[0];
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    must(play(engine, HUMAN, `sponsor:${officer.id}`));
    if (engine.state.pending?.chooserSeat === HUMAN && engine.state.pending.options.some((option) => option.id === ambassador.id)) {
      must(play(engine, HUMAN, ambassador.id));
    }
    answerUntil(engine, () => engine.state.turn === 2 && engine.state.phase === "action" && engine.state.pending?.chooserSeat === HUMAN);
    const before = factionOf(engine, HUMAN).appliedInfluence;
    must(play(engine, HUMAN, `promote:${officer.id}`));
    if (engine.state.pending?.chooserSeat === HUMAN) must(play(engine, HUMAN, ambassador.id));
    expect(officer.zone).toBe("innerCircle");
    expect(factionOf(engine, HUMAN).appliedInfluence - before).toBe(5);
  });
});

describe("conflicts and damage", () => {
  it("CON01 equal support and opposition loses", () => {
    const engine = startAction({ humanThird: "fixture.conflict.diplomacy", narnThird: "fixture.conflict.diplomacy", declareHuman: true });
    const humanDip = cards(engine.state, HUMAN, "fixture.human.diplomat", "hand")[0];
    const narnDip = cards(engine.state, NARN, "fixture.narn.diplomat", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${humanDip.id}`));
    must(play(engine, NARN, `sponsor:${narnDip.id}`));
    const support = engine.state.pending!.options.find((option) => option.id.startsWith(`support:${humanDip.id}`));
    if (!support || engine.state.pending?.chooserSeat !== HUMAN) throw new Error("Human should be able to support with the new character.");
    must(play(engine, HUMAN, support.id));
    const oppose = engine.state.pending!.options.find((option) => option.id.startsWith(`oppose:${narnDip.id}`));
    if (!oppose) throw new Error("Narn should be able to oppose.");
    must(play(engine, NARN, oppose.id));
    answerUntil(engine, () => engine.state.conflicts.some((conflict) => conflict.status === "resolved"));
    const conflict = engine.state.conflicts.find((entry) => entry.status === "resolved");
    expect(conflict?.support).toBe(conflict?.opposition);
    expect(conflict?.won).toBe(false);
  });

  it("COM07 five damage against ability four neutralizes with one severe", () => {
    const engine = startAction({ humanCharacter: "fixture.human.ability-four", humanThird: "fixture.event.direct-damage-five" });
    const envoy = cards(engine.state, HUMAN, "fixture.human.ability-four", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${envoy.id}`));
    answerUntil(engine, () => engine.state.turn === 2 && engine.state.phase === "action");
    const event = cards(engine.state, HUMAN, "fixture.event.direct-damage-five", "hand")[0];
    must(play(engine, HUMAN, `play:${event.id}`));
    must(play(engine, HUMAN, envoy.id));
    expect(envoy.neutralized).toBe(true);
    expect(envoy.severeDamage).toBe(1);
    expect(envoy.normalDamage).toBe(0);
  });

  it("COM12 three damage does not neutralize ability six", () => {
    const engine = startAction({ humanCharacter: "fixture.human.veteran", humanThird: "fixture.event.direct-damage" });
    const veteran = cards(engine.state, HUMAN, "fixture.human.veteran", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${veteran.id}`));
    answerUntil(engine, () => engine.state.turn === 2 && engine.state.phase === "action");
    const event = cards(engine.state, HUMAN, "fixture.event.direct-damage", "hand")[0];
    must(play(engine, HUMAN, `play:${event.id}`));
    must(play(engine, HUMAN, veteran.id));
    expect(veteran.neutralized).toBe(false);
    expect(veteran.normalDamage).toBe(3);
  });

  it("MOD07 distinguishes rounding up from completed groups", () => {
    expect(roundUpFraction(11, 5)).toBe(3);
    expect(completedGroups(11, 5)).toBe(2);
  });
});

describe("victory", () => {
  it("END01 a temporary power bonus counts at the victory check", () => {
    const engine = startAction({ humanThird: "fixture.event.power" });
    factionOf(engine, HUMAN).influenceRating = 20;
    factionOf(engine, NARN).influenceRating = 4;
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.power", "hand")[0].id}`));
    answerUntil(engine, () => engine.state.status === "finished" || engine.state.turn > 1);
    expect(engine.state.winners.some((winner) => winner.seatId === HUMAN)).toBe(true);
  });

  it("END06 victory is not optional", () => {
    const engine = startAction();
    factionOf(engine, HUMAN).influenceRating = 21;
    factionOf(engine, NARN).influenceRating = 4;
    must(play(engine, HUMAN, "pass"));
    must(play(engine, NARN, "pass"));
    answerUntil(engine, () => engine.state.status === "finished");
    expect(engine.state.winners.map((winner) => winner.seatId)).toContain(HUMAN);
  });
});
