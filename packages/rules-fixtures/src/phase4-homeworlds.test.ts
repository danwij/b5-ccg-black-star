import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { homeworldIds, homeworldCard, homeworldSetup, homeworldConflict, resolveHomeworldConflict, probeHomeworld } from "./homeworld-fixtures";

describe("racial homeworlds / R1 pp16,23,24,34; R2 Homeworlds", () => {
  for (const id of homeworldIds) {
    it(`${id}: paid sponsorship, conflict gain, optional rotation before aftermath`, () => { probeHomeworld(homeworldCard(id)); });
    it(`${id}: decline retains ready location and the original gain`, () => {
      const s = homeworldSetup(id), before = factionOf(s.engine, HUMAN).influenceRating;
      homeworldConflict(s); resolveHomeworldConflict(s); must(play(s.engine, HUMAN, "decline"));
      expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1);
    });
    for (const mode of ["blanked", "departed", "rotated", "neutralized"]) it(`${id}: ${mode} location cannot supply bonus`, () => {
      const s = homeworldSetup(id); if (mode === "blanked") s.subject.suppressed = true; else if (mode === "departed") s.subject.zone = "discard"; else if (mode === "rotated") s.subject.rotated = true; else s.subject.neutralized = true;
      const before = factionOf(s.engine, HUMAN).influenceRating; homeworldConflict(s); resolveHomeworldConflict(s);
      expect(s.engine.state.pending?.resume.flow).not.toBe("homeworld-bonus"); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1);
    });
    it(`${id}: save/resume preserves choice and produces the same outcome`, () => {
      const s = homeworldSetup(id); homeworldConflict(s); resolveHomeworldConflict(s); const snapshot = s.engine.snapshot();
      must(play(s.engine, HUMAN, s.subject.id)); const { receipts: firstReceipts, ...first } = s.engine.snapshot();
      s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.subject.id)); const { receipts: secondReceipts, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
    });
    it(`${id}: departing or changing controller after offer rejects without a bonus`, () => {
      const s = homeworldSetup(id); homeworldConflict(s); resolveHomeworldConflict(s); const before = factionOf(s.engine, HUMAN).influenceRating;
      s.subject.controllerSeat = NARN; expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before);
      must(play(s.engine, HUMAN, "decline"));
    });
    it(`${id}: racial restriction and duplicate identity survive blanking and capture`, () => {
      const s = homeworldSetup(id); s.subject.controllerSeat = NARN; s.subject.suppressed = true; s.sponsor.rotated = false;
      const copy = injectCard(s.engine, HUMAN, homeworldCard(id), "hand"); expect(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`).ok).toBe(false);
      s.engine.state.instances[s.subject.id].zone = "discard"; factionOf(s.engine, HUMAN).race = "Drakh";
      expect(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`).ok).toBe(false);
    });
    it(`${id}: military cannot support or oppose a conflict targeting another entity`, () => {
      const s = homeworldSetup(id); const c = homeworldConflict(s); c.type = "military"; c.targetLocationId = s.subject.id;
      expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${c.id}`).ok).toBe(false);
      const live = s.engine.state.conflicts[0]; live.targetLocationId = null;
      expect(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${c.id}`).ok).toBe(false);
      s.engine.state.conflicts[0].targetLocationId = s.subject.id;
      must(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${c.id}`)); expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
    });
  }
  it("an event gain during action is not a conflict reward", () => {
    const s = homeworldSetup("owner:427"), before = factionOf(s.engine, HUMAN).influenceRating;
    const definition = [...catalogMap().values()].find(c => c.behaviorRefsByRuleset["published-original-v1"] === "event.gain-one")!;
    const event = injectCard(s.engine, HUMAN, definition, "hand"); must(chooseAction(s.engine, HUMAN, `play:${event.id}`));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1); expect(s.engine.state.pending?.resume.flow).not.toBe("homeworld-bonus"); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });
  it("an uncontested war gain also triggers; rotation prevents another bonus", () => {
    const s = homeworldSetup("owner:427"), before = factionOf(s.engine, HUMAN).influenceRating;
    const conflict = homeworldConflict(s); conflict.cardInstanceId = null; conflict.war = true; conflict.targetFactionSeat = NARN;
    resolveHomeworldConflict(s); expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus"); must(play(s.engine, HUMAN, s.subject.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 2);
    expect(s.engine.state.operations.filter(op => op.homeworldBonus)).toHaveLength(1);
  });
  it("Stolen Spoils reverses the conflict gain while leaving the independent homeworld bonus and rotation", () => {
    const s = homeworldSetup("owner:427"), before = factionOf(s.engine, HUMAN).influenceRating, otherBefore = factionOf(s.engine, NARN).influenceRating;
    const narn = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "innerCircle"); narn.marks.shadow = 2; narn.printedDelta.intrigue = 30;
    const spoils = injectCard(s.engine, NARN, [...catalogMap().values()].find(c => c.behaviorRefsByRuleset["published-original-v1"] === "aftermath.stolen-spoils")!, "hand");
    const conflict = homeworldConflict(s); conflict.commitments.push({ instanceId: narn.id, seatId: NARN, sideSeat: HUMAN, role: "support", sourceAbility: "intrigue", asAbility: "intrigue" });
    resolveHomeworldConflict(s); must(play(s.engine, HUMAN, s.subject.id));
    expect(s.engine.state.pending?.chooserSeat).toBe(NARN); must(play(s.engine, NARN, `aftermath:${spoils.id}`));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1); expect(factionOf(s.engine, NARN).influenceRating).toBe(otherBefore + 1);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); expect(s.engine.state.operations.find(op => op.homeworldBonus)?.reversed).toBe(false);
  });
  it("a conflict's transferred influence is a qualifying gain", () => {
    const s = homeworldSetup("owner:427"), before = factionOf(s.engine, HUMAN).influenceRating;
    const marked = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "innerCircle"); marked.marks.shadow = 1;
    const conflict = homeworldConflict(s, homeworldCard("owner:109")); conflict.targetFactionSeat = NARN;
    resolveHomeworldConflict(s); expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus"); must(play(s.engine, HUMAN, s.subject.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 2);
  });
  it("a new entry generation cannot satisfy a pending old homeworld rotation", () => {
    const s = homeworldSetup("owner:427"); homeworldConflict(s); resolveHomeworldConflict(s); const before = factionOf(s.engine, HUMAN).influenceRating;
    s.subject.entryGeneration += 1; expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before);
    must(play(s.engine, HUMAN, "decline")); expect(s.engine.state.pending?.resume.flow).not.toBe("homeworld-bonus");
  });
  it("captured homeworld text is suppressed, and racial recapture restores the trigger", () => {
    const s = homeworldSetup("owner:427");
    s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true }); expect(s.subject.suppressed).toBe(true);
    const c = homeworldConflict(s); c.initiatorSeat = NARN; resolveHomeworldConflict(s); expect(s.engine.state.pending?.resume.flow).not.toBe("homeworld-bonus");
    s.engine["transferControl"](s.engine.state.instances[s.subject.id], HUMAN, { asLocationCapture: true }); expect(s.engine.state.instances[s.subject.id].suppressed).toBe(false);
    homeworldConflict(s); s.engine.state.phase = "action"; resolveHomeworldConflict(s); expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus");
  });

  it("racial uniqueness is independent of title, identity, controller, and blanking", () => {
    const s = homeworldSetup("owner:427"); s.subject.controllerSeat = NARN; s.subject.suppressed = true; s.sponsor.rotated = false;
    const other = { ...s.definition, id: "fixture.other-human-homeworld", name: "Another Human Homeworld", identityKey: "fixture.other-human-homeworld" };
    s.engine["deps"].catalog.set(other.id, other);
    const source = injectCard(s.engine, HUMAN, other, "hand"); expect(chooseAction(s.engine, HUMAN, `sponsor:${source.id}`).ok).toBe(false);
  });
  it("a foreign homeworld whose text remains usable rewards its current controller", () => {
    const s = homeworldSetup("owner:427"); s.subject.controllerSeat = NARN; s.subject.suppressed = false;
    const c = homeworldConflict(s); c.initiatorSeat = NARN; const before = factionOf(s.engine, NARN).influenceRating;
    resolveHomeworldConflict(s); expect(s.engine.state.pending?.chooserSeat).toBe(NARN); must(play(s.engine, NARN, s.subject.id)); expect(factionOf(s.engine, NARN).influenceRating).toBe(before + 2);
  });

  it("Doctor Sheridan's discard sponsorship resets an old homeworld and respects racial identity", () => {
    const s = homeworldSetup("owner:427");
    const doctor = injectCard(s.engine, HUMAN, [...catalogMap().values()].find(c => c.name === "Doctor Sheridan")!, "support");
    const foreign = injectCard(s.engine, NARN, homeworldCard("owner:906"), "discard"); foreign.suppressed = true; foreign.normalDamage = 4; const generation = foreign.entryGeneration;
    must(chooseAction(s.engine, HUMAN, `activate:${doctor.id}`)); must(play(s.engine, HUMAN, "sponsor-discard-location"));
    if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, foreign.id));
    expect(foreign.zone).toBe("support"); expect(foreign.ownerSeat).toBe(NARN); expect(foreign.controllerSeat).toBe(HUMAN); expect(foreign.entryGeneration).toBe(generation + 1); expect(foreign.suppressed).toBe(false); expect(foreign.normalDamage).toBe(0);
    doctor.rotated = false; const other = { ...s.definition, id: "fixture.discard-earth", identityKey: "fixture.discard-earth" }; s.engine["deps"].catalog.set(other.id, other);
    const duplicate = injectCard(s.engine, NARN, other, "discard");
    must(chooseAction(s.engine, HUMAN, `activate:${doctor.id}`)); expect(play(s.engine, HUMAN, "sponsor-discard-location").ok).toBe(false); expect(duplicate.zone).toBe("discard");
  });

  it("Wargames rewards the leading faction's homeworld, even when it did not initiate", () => {
    const s = homeworldSetup("owner:427"); const c = homeworldConflict(s, homeworldCard("owner:1659")); c.initiatorSeat = NARN; c.initiationAutomaticSupport = 0;
    s.sponsor.printedDelta.military = 30; c.commitments = [{ instanceId: s.sponsor.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "military", asAbility: "military" }];
    const before = factionOf(s.engine, HUMAN).influenceRating; resolveHomeworldConflict(s); expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN); must(play(s.engine, HUMAN, s.subject.id)); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 2);
  });
  // D12 (owner 2026-12-12): the war gain does not depend on the loss, so a target already at 3 still gives the winner influence from the conflict.
  it("a winning war against a faction at 3 still gains influence and can trigger the homeworld", () => {
    const s = homeworldSetup("owner:427"); const c = homeworldConflict(s); c.cardInstanceId = null; c.war = true; c.targetFactionSeat = NARN; factionOf(s.engine, NARN).influenceRating = 3;
    const before = factionOf(s.engine, HUMAN).influenceRating; resolveHomeworldConflict(s); expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus"); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1); expect(factionOf(s.engine, NARN).influenceRating).toBe(3);
    must(play(s.engine, HUMAN, s.subject.id)); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 2); expect(s.subject.rotated).toBe(true);
  });
  it("two usable homeworlds may each rotate once without bonuses triggering each other", () => {
    const s = homeworldSetup("owner:427"); const foreign = injectCard(s.engine, HUMAN, homeworldCard("owner:906"), "support"); const before = factionOf(s.engine, HUMAN).influenceRating;
    homeworldConflict(s); resolveHomeworldConflict(s); must(play(s.engine, HUMAN, s.subject.id)); expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus"); must(play(s.engine, HUMAN, foreign.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 3); expect(s.engine.state.operations.filter(op => op.homeworldBonus)).toHaveLength(2);
  });

  it.each(homeworldIds)("%s: an agenda-targeting conflict receives a real agenda target",id=>{
    const s=homeworldSetup(id),definition=[...catalogMap().values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="conflict.diplomatic-intrusion")!;
    const conflict=homeworldConflict(s,definition);expect(conflict.targetCardId).not.toBeNull();resolveHomeworldConflict(s);
    const target=s.engine.state.instances[conflict.targetCardId!];expect(target.suppressed).toBe(true);expect(target.suppressedUntilTurn).toBe(s.engine.state.turn+4);
    expect(s.engine.state.pending?.resume.flow).not.toBe("homeworld-bonus");expect(s.subject.rotated).toBe(false);
  });

});
