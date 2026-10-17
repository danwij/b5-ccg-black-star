import { describe, expect, it } from "vitest";
import { DECISIONS } from "@b5/rules-original";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";

/**
 * D05 distinct elimination paths (R1 pp. 14, 25; spec §9.8).
 * Last-player Major Victory only when every other seat left by unconditional surrender.
 */
describe("D05 elimination paths", () => {
  it("records D05 as resolved distinct-elimination-paths with END fixtures", () => {
    const d05 = DECISIONS.find((entry) => entry.decisionId === "D05");
    expect(d05?.status).toBe("resolved");
    expect(d05?.selectedInterpretation).toBe("distinct-elimination-paths");
    expect(d05?.testIds).toEqual(expect.arrayContaining(["END07", "END08", "END09"]));
    expect(d05?.blockedCoverage).toEqual([]);
  });

  it("END07 required draw fails with only ambassador — forfeit, ambassador stays, not surrender", () => {
    const engine = startAction();
    const human = factionOf(engine, HUMAN);
    for (const card of Object.values(engine.state.instances)) {
      if (card.ownerSeat !== HUMAN) continue;
      if (card.zone === "deck") card.zone = "discard";
      if (card.zone === "innerCircle" && card.id !== human.ambassadorInstanceId) {
        card.zone = "support";
      }
    }
    expect(Object.values(engine.state.instances).filter((c) => c.ownerSeat === HUMAN && c.zone === "deck")).toHaveLength(0);

    engine.state.phase = "draw";
    engine.state.substep = "cleanup";
    engine.state.cursor = engine.state.initiative.indexOf(HUMAN);
    engine.state.pending = {
      decisionId: "end07-discard",
      chooserSeat: HUMAN,
      kind: "discard",
      optional: true,
      visibility: "chooser",
      prompt: "discard",
      publicPrompt: "discard",
      options: [{ id: "none", label: "none" }],
      min: 1,
      max: 1,
      resume: { flow: "discard" },
    };
    must(play(engine, HUMAN, "none"));
    expect(human.forfeitCause).toBe("deck-exhaustion");
    expect(human.eliminated).toBe(true);
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    expect(ambassador.zone).toBe("innerCircle");
    expect(engine.state.winners.some((winner) => winner.method === "last-survivor-surrender")).toBe(false);
  });

  it("END08 last remaining player after all others surrendered scores Major Victory", () => {
    const engine = startAction({ humanThird: "fixture.event.war" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.war", "hand")[0].id}`));
    // Faction target may prompt.
    if (engine.state.pending?.resume.flow === "target") {
      const narnOpt =
        engine.state.pending.options.find((option) => option.label === "Narn" || option.id.includes(NARN)) ??
        engine.state.pending.options.find((option) => option.id !== "pass");
      must(play(engine, HUMAN, narnOpt!.id));
    }
    expect(engine.state.relations.some((relation) => relation.kind === "war")).toBe(true);

    const humanBefore = factionOf(engine, HUMAN).influenceRating;
    engine.state.phase = "draw";
    engine.state.substep = "cleanup";
    engine.state.cursor = engine.state.initiative.indexOf(NARN);
    engine.state.pending = {
      decisionId: "end08-surrender",
      chooserSeat: NARN,
      kind: "discard",
      optional: true,
      visibility: "chooser",
      prompt: "surrender",
      publicPrompt: "surrender",
      options: [{ id: `surrender:${HUMAN}`, label: "Surrender" }],
      min: 1,
      max: 1,
      resume: { flow: "discard" },
    };
    must(play(engine, NARN, `surrender:${HUMAN}`));
    expect(factionOf(engine, NARN).forfeitCause).toBe("surrender");
    expect(factionOf(engine, NARN).eliminated).toBe(true);
    expect(factionOf(engine, HUMAN).influenceRating).toBe(humanBefore + 3);
    expect(engine.state.status).toBe("finished");
    expect(engine.state.winners).toEqual([{ seatId: HUMAN, method: "last-survivor-surrender" }]);
  });

  it("END09 sole survivor after deck-exhaustion forfeit does not get last-survivor Major Victory", () => {
    const engine = startAction();
    const narn = factionOf(engine, NARN);
    narn.eliminated = true;
    narn.forfeitCause = "deck-exhaustion";
    factionOf(engine, HUMAN).influenceRating = 5;
    expect(engine.state.factions.filter((f) => !f.eliminated && !f.forfeitCause).map((f) => f.seatId)).toEqual([HUMAN]);

    engine.state.phase = "draw";
    engine.state.cursor = engine.state.initiative.length - 1;
    engine.state.pending = {
      decisionId: "end09-check",
      chooserSeat: HUMAN,
      kind: "buy",
      optional: true,
      visibility: "public",
      prompt: "buy",
      publicPrompt: "buy",
      options: [{ id: "decline", label: "Decline" }],
      min: 1,
      max: 1,
      resume: { flow: "buy" },
    };
    must(play(engine, HUMAN, "decline"));
    expect(engine.state.winners.some((winner) => winner.method === "last-survivor-surrender")).toBe(false);
    expect(engine.state.status).not.toBe("finished");
  });
});
