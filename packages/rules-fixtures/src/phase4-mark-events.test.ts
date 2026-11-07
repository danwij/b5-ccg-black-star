import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { reverseScoped } from "./scoped-event-fixtures";
import { markEventIds, markEventCard, markEventSetup, useMarkEvent, totalMarks, probeMarkEvent } from "./mark-event-fixtures";
describe("mark events / R1 marks, C33, R2 Shadow War and card conflicts", () => {
  it.each(markEventIds)("%s complete printed outcome via paid play", id => { probeMarkEvent(markEventCard(id)); });
  it.each(markEventIds)("%s deterministic settled snapshot replay", id => {
    const s = markEventSetup(id); const snapshot = s.engine.snapshot();
    useMarkEvent(s); const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; }; const first = outcome();
    s.engine.restore(snapshot); useMarkEvent(s); expect(outcome()).toEqual(first);
  });
  it.each(["owner:133", "owner:465", "owner:806", "owner:1713"])("%s rejects insufficient influence before applying text", id => {
    const s = markEventSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0;
    const result = chooseAction(s.engine, HUMAN, `play:${s.subject.id}`);
    if (result.ok && s.engine.state.pending?.resume.flow === "target") expect(play(s.engine, HUMAN, id === "owner:1713" ? s.conflict.id : s.target.id).ok).toBe(false);
    else expect(result.ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });
  it.each(["owner:133", "owner:465", "owner:1713"])("%s reverses printed benefits, retaining printed payment", id => {
    const s = markEventSetup(id); const shadow = s.engine.state.shadowInfluence; const vorlon = s.engine.state.vorlonInfluence;
    useMarkEvent(s); const paid = factionOf(s.engine, HUMAN).appliedInfluence; reverseScoped(s);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
    if (id === "owner:133") expect(totalMarks(s)).toBe(1);
    if (id === "owner:465") { expect(s.human.marks.vorlon).toBe(3); expect(s.narn.marks.shadow).toBe(1); expect(s.engine.state.shadowInfluence).toBe(shadow); }
    if (id === "owner:1713") { expect(s.conflict.status).toBe("initiated"); expect(s.conflictCard.zone).toBe("support"); expect(s.engine.state.vorlonInfluence).toBe(vorlon); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(7); }
  });
  it("Big Guns requires a current Strife mark and expires only its own grant", () => {
    const s = markEventSetup("owner:133"); s.target.marks = {};
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    s.engine.state.instances[s.target.id].marks.strife = 2; useMarkEvent(s); expect(totalMarks(s)).toBe(3);
    (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); expect(totalMarks(s)).toBe(2);
  });
  it("Big Guns temporary marks participate in the shared purge accounting", () => {
    const s = markEventSetup("owner:133"); useMarkEvent(s);
    (s.engine as unknown as { applyOps(actor: string, source: typeof s.subject, ops: unknown[], targets: string[]): void }).applyOps(HUMAN, s.subject, [{ op: "purgeMark", mark: "strife", amount: 2 }], [s.target.id]);
    expect(totalMarks(s)).toBe(0);
    (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); expect(totalMarks(s)).toBe(0);
  });
  it("Big Guns reversal does not edit a recipient's new entry generation", () => {
    const s = probeMarkEvent(markEventCard("owner:133")); s.target.entryGeneration++; s.target.temporaryMarkGrants = []; s.target.marks.strife = 3;
    reverseScoped(s); expect(totalMarks(s)).toBe(3);
  });
  it("Evidence of Shadows affects current ambassadors only, including neutralized ambassadors", () => {
    const s = markEventSetup("owner:465"); s.narn.neutralized = true; s.target.marks.shadow = 2;
    useMarkEvent(s); expect(s.narn.marks.shadow).toBe(2); expect(s.target.marks.shadow).toBe(2);
  });
  it("Evidence of Shadows supplies one extra mark per existing type, regardless of amount", () => {
    const s = markEventSetup("owner:465"); s.human.marks.vorlon = 7; s.narn.marks.shadow = 0;
    useMarkEvent(s); expect(s.human.marks.vorlon).toBe(8); expect(s.narn.marks.shadow).toBe(0);
  });
  it("Like Unto the Gods rejects missing/nonmajor agendas and an existing Shadow War", () => {
    for (const variant of ["missing", "nonmajor", "hidden", "war"]) {
      const s = markEventSetup("owner:806");
      const agenda = Object.values(s.engine.state.instances).find(card => card.controllerSeat === NARN && card.zone === "agenda")!;
      if (variant === "missing") agenda.zone = "discard";
      if (variant === "nonmajor") agenda.definitionId = catalogMap().get("fixture.agenda.generate")!.id;
      if (variant === "war") s.engine.state.shadowWar = true;
      if (variant === "hidden") agenda.faceDown = true;
      expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    }
  });
  it.each(["owner:806"])("%s cannot reverse its irreversible printed consequence", id => {
    const s = markEventSetup(id); useMarkEvent(s);
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand");
    s.engine.state.lastChanceSequence[NARN] = -1;
    expect(chooseAction(s.engine, NARN, `play:${reversal.id}`).ok).toBe(false);
  });
  it("Garrison Duty uses current Military and own unrest, and neutralizes the fleet's leader", () => {
    const s = markEventSetup("owner:577"); s.human.leaderOf = s.target.id; s.human.rotated = true;
    useMarkEvent(s); expect(s.human.neutralized).toBe(true); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Garrison Duty rejects another faction's fleet, insufficient current Military, or neutralized fleet", () => {
    for (const variant of ["other", "damaged", "neutralized"]) {
      const s = markEventSetup("owner:577");
      if (variant === "other") s.target.controllerSeat = NARN;
      if (variant === "damaged") s.target.normalDamage = 1;
      if (variant === "neutralized") s.target.neutralized = true;
      expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
      expect(factionOf(s.engine, HUMAN).unrest).toBe(4);
    }
  });
  it("You Are Not Ready requires marks without purging them and rejects cardless conflicts", () => {
    const s = markEventSetup("owner:1713"); s.human.marks.vorlon = 2;
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    s.engine.state.instances[s.human.id].marks.vorlon = 3; s.engine.state.conflicts[0].cardInstanceId = null;
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
  });
  it("You Are Not Ready leaves another conflict from the same card and Unique usage intact", () => {
    const s = markEventSetup("owner:1713");
    s.engine.state.usedUnique.push(s.engine["def"](s.conflictCard).identityKey);
    const other = { ...s.conflict, id: "second-from-card", commitments: [] }; s.engine.state.conflicts.push(other);
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.conflict.id));
    expect(other.status).toBe("initiated"); expect(s.conflict.status).toBe("canceled");
    const used = [...s.engine.state.usedUnique]; reverseScoped(s); expect(s.engine.state.usedUnique).toEqual(used);
  });
  it("Big Guns adds two outgoing attack damage per temporary Strife mark", () => {
    const s = markEventSetup("owner:133"); s.target.printedDelta.intrigue = 20; useMarkEvent(s);
    const attacker = s.human; attacker.printedDelta.intrigue = 30;
    s.conflict.commitments.push({ instanceId: attacker.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "intrigue", asAbility: "intrigue" });
    const before = attacker.normalDamage;
    must(chooseAction(s.engine, NARN, `attack:${s.target.id}:${attacker.id}:${s.conflict.id}`));
    expect(attacker.normalDamage - before).toBe(20 + (s.targetDef.printedAbilities.intrigue ?? 0) + 4);
  });
  it("Evidence reversal does not remove marks belonging to a new ambassador entry", () => {
    const s = markEventSetup("owner:465"); useMarkEvent(s); s.narn.entryGeneration++; s.narn.marks.shadow = 5;
    reverseScoped(s); expect(s.narn.marks.shadow).toBe(5);
  });

  it("Garrison Duty reverses its printed neutralization and unrest but retains secondary leader neutralization and turn restriction", () => {
    const s = markEventSetup("owner:577"); s.human.leaderOf = s.target.id; s.human.rotated = true;
    useMarkEvent(s); reverseScoped(s);
    expect(s.target.neutralized).toBe(false); expect(factionOf(s.engine, HUMAN).unrest).toBe(4);
    expect(s.human.neutralized).toBe(true); expect(s.target.neutralizedAtTurn).toBe(s.engine.state.turn);
  });
  it("Garrison Duty reversal does not unneutralize a later, separate neutralization", () => {
    const s = markEventSetup("owner:577"); useMarkEvent(s);
    s.target.neutralized = false; s.engine.state.sequence++;
    s.engine["markNeutralized"](s.target); reverseScoped(s);
    expect(s.target.neutralized).toBe(true); expect(factionOf(s.engine, HUMAN).unrest).toBe(4);
  });

  it("Big Guns can grant Strife to a neutralized recipient without readying or unneutralizing it", () => {
    const s = markEventSetup("owner:133"); s.target.neutralized = true; useMarkEvent(s);
    expect(totalMarks(s)).toBe(2); expect(s.target.neutralized).toBe(true);
  });

});
