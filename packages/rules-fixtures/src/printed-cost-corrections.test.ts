import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { agendaSetup, sponsorAgenda } from "./agenda-economy-fixtures";
import { councilOutcomeSetup, beginCouncil, finishCouncil } from "./council-outcome-fixtures";
import { HUMAN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";

describe("owner-approved printed-cost scans, 6 November 2026; R1 no printed cost", () => {
  it("an undefined-cost agenda can still be sponsored and replaced with the required rotation", () => {
    const s = agendaSetup("owner:902");
    expect(s.definition.printedCost).toBeNull();
    sponsorAgenda(s);
    expect(s.seat.appliedInfluence).toBe(0);
    const replacement = injectCard(s.engine, HUMAN, catalogMap().get("owner:951")!, "hand");
    // Reuse the normal replacement checks, including the ready sponsor requirement.
    for (const card of Object.values(s.engine.state.instances)) {
      if (card.controllerSeat === HUMAN && card.zone === "innerCircle") card.rotated = true;
    }
    expect(chooseAction(s.engine, HUMAN, `sponsor:${replacement.id}`).ok).toBe(false);
    const sponsor = s.engine.state.instances[s.sponsor.id];
    sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${replacement.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.instances[replacement.id].zone).toBe("agenda");
    expect(s.engine.state.instances[s.subject.id].zone).toBe("removed");
    expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(true);
  });

  it("Peace Accord pays its printed 1 and cannot be played with no available influence", () => {
    const s = councilOutcomeSetup("owner:1073");
    expect(s.definition.printedCost).toBe(1);
    const unavailable = councilOutcomeSetup("owner:1073");
    unavailable.seat.appliedInfluence = unavailable.seat.influenceRating;
    expect(beginCouncil(unavailable).ok).toBe(false);
    expect(unavailable.engine.state.instances[unavailable.subject.id].zone).toBe("hand");
    must(beginCouncil(s));
    finishCouncil(s);
    expect(s.seat.appliedInfluence).toBe(1);
    expect(s.subject.zone).toBe("discard");
  });

  it("You Do Not Understand pays 1 as well as requiring a Vorlon mark and two discarded cards", () => {
    const engine = startAction(), seat = factionOf(engine, HUMAN);
    const definition = [...catalogMap().values()].find(card => card.name === "You Do Not Understand")!;
    const subject = injectCard(engine, HUMAN, definition, "hand");
    const ambassador = engine.state.instances[seat.ambassadorInstanceId!];
    ambassador.marks.vorlon = 1;
    for (let n = 0; n < 2; n++) injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "discard");
    expect(definition.printedCost).toBe(1);
    seat.appliedInfluence = seat.influenceRating;
    expect(chooseAction(engine, HUMAN, `play:${subject.id}`).ok).toBe(false);
    expect(engine.state.instances[subject.id].zone).toBe("hand");
    factionOf(engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(engine, HUMAN, `play:${subject.id}`));
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(1);
    expect(engine.state.instances[subject.id].zone).toBe("discard");
  });
});
