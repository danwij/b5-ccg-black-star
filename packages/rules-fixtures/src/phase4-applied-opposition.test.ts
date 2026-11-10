import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import {
  isolate,
  live,
  openedConflict,
  oppositionTable,
  person,
  playAntiPsi,
  playSolo,
  useAntiPsi,
} from "./applied-opposition-fixtures";

describe("applied opposition", () => {
  it("applies one current ability, or half Psi rounded up, and can return to hand", () => {
    const engine = oppositionTable();
    const rotator = person(engine, HUMAN, "Human", { diplomacy: 1, intrigue: 6, psi: 5 }, "support");
    rotator.continuous.push({ ability: "diplomacy", amount: 10, until: "endOfTurn", sourceId: rotator.id, createsPsi: false });
    const conflict = openedConflict(engine, { id: "solo-live" });
    const spare = person(engine, HUMAN, "Human", { diplomacy: 1 }, "hand");
    const event = playSolo(engine, rotator, conflict, "diplomacy", spare.id);
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!).opposition).toBe(11);
    expect(live(engine, event.id).zone).toBe("hand");
    expect(live(engine, spare.id).zone).toBe("discard");
    engine["reverseEventPlay"](NARN, engine.state.eventPlays.find(entry => entry.sourceInstanceId === event.id)!.id);
    expect(live(engine, event.id).zone).toBe("discard");
    expect(live(engine, spare.id).zone).toBe("hand");
    expect(live(engine, rotator.id).rotated).toBe(true);
    expect(engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!).opposition).toBe(0);

    const half = oppositionTable();
    const teep = person(half, HUMAN, "Human", { psi: 5 }, "support");
    const psiConflict = openedConflict(half, { id: "solo-half" });
    playSolo(half, teep, psiConflict, "half-psi");
    expect(half["conflictStrength"](half.state.conflicts.find(entry => entry.id === psiConflict.id)!).opposition).toBe(3);

    const zero = oppositionTable();
    const blank = person(zero, HUMAN, "Human", { diplomacy: 0, psi: 1 }, "support");
    const quiet = openedConflict(zero, { id: "solo-zero" });
    playSolo(zero, blank, quiet, "diplomacy");
    expect(live(zero, blank.id).rotated).toBe(true);
    expect(zero.state.conflicts.find(entry => entry.id === quiet.id)!.strengthAdjustments ?? []).toEqual([]);
    expect(zero["conflictStrength"](zero.state.conflicts.find(entry => entry.id === quiet.id)!).opposition).toBe(0);

    const odd = oppositionTable();
    const one = person(odd, HUMAN, "Human", { psi: 1 }, "support");
    const rounded = openedConflict(odd, { id: "solo-odd" });
    playSolo(odd, one, rounded, "half-psi");
    expect(odd["conflictStrength"](odd.state.conflicts.find(entry => entry.id === rounded.id)!).opposition).toBe(1);

    const blocked = oppositionTable();
    isolate(blocked);
    openedConflict(blocked, { id: "solo-none", multiSide: true });
    const eventCard = injectCard(blocked, HUMAN, blocked["deps"].catalog.get("owner:1375")!, "hand");
    expect(chooseAction(blocked, HUMAN, `play:${eventCard.id}`).ok).toBe(false);
  });

  it("lets a character with no Psi add +2 opposition without participating", () => {
    const engine = oppositionTable();
    const character = person(engine, HUMAN, "Human", { diplomacy: 1 }, "support");
    const conflict = openedConflict(engine, { id: "anti-live", type: "psi", behaviorId: "conflict.psi" });
    const before = factionOf(engine, HUMAN).appliedInfluence;
    const event = playAntiPsi(engine, conflict);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before + 2);
    useAntiPsi(engine, character, conflict);
    const scored = engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!);
    expect(scored.opposition).toBe(2);
    expect(scored.opposingParticipants).toBe(0);
    expect(engine.state.conflicts.find(entry => entry.id === conflict.id)!.commitments).toEqual([]);
    engine["reverseEventPlay"](NARN, engine.state.eventPlays.find(entry => entry.sourceInstanceId === event.id)!.id);
    expect(engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!).opposition).toBe(0);
    expect(live(engine, character.id).rotated).toBe(true);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(before);
    expect(engine["antiPsiOptions"](HUMAN)).toEqual([]);

    const closed = oppositionTable();
    const later = person(closed, HUMAN, "Human", { diplomacy: 1 }, "support");
    const psi = openedConflict(closed, { id: "anti-window", type: "psi", behaviorId: "conflict.psi" });
    playAntiPsi(closed, psi);
    closed.state.turn += 1;
    expect(closed["antiPsiOptions"](HUMAN)).toEqual([]);
    expect(live(closed, later.id).rotated).toBe(false);

    const wrong = oppositionTable();
    openedConflict(wrong, { id: "anti-diplomacy" });
    const denied = injectCard(wrong, HUMAN, wrong["deps"].catalog.get("owner:80")!, "hand");
    expect(chooseAction(wrong, HUMAN, `play:${denied.id}`).ok).toBe(false);
    const sided = oppositionTable();
    openedConflict(sided, { id: "anti-multi", type: "psi", behaviorId: "conflict.psi", multiSide: true });
    const multi = injectCard(sided, HUMAN, sided["deps"].catalog.get("owner:80")!, "hand");
    expect(chooseAction(sided, HUMAN, `play:${multi.id}`).ok).toBe(false);

    const poor = oppositionTable();
    factionOf(poor, HUMAN).appliedInfluence = 29;
    openedConflict(poor, { id: "anti-poor", type: "psi", behaviorId: "conflict.psi" });
    const expensive = injectCard(poor, HUMAN, poor["deps"].catalog.get("owner:80")!, "hand");
    expect(chooseAction(poor, HUMAN, `play:${expensive.id}`).ok).toBe(false);
    expect(factionOf(poor, HUMAN).appliedInfluence).toBe(29);
  });

  it("applies the discarded card's printed ability and offers both sides", () => {
    const engine = oppositionTable();
    const priest = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:166")!, "support");
    priest.faceDown = false;
    const discarded = person(engine, HUMAN, "Non-Aligned", { diplomacy: 2, intrigue: 5 }, "hand", "brakiri-discard");
    discarded.continuous.push({ ability: "diplomacy", amount: 10, until: "endOfTurn", sourceId: discarded.id, createsPsi: false });
    const conflict = openedConflict(engine, { id: "brakiri-live" });
    must(chooseAction(engine, HUMAN, `activate:${priest.id}`));
    for (let step = 0; step < 3 && engine.state.pending && engine.state.pending.resume.flow !== "brakiri-role"; step++) {
      const flow = String(engine.state.pending.resume.flow);
      const option = flow === "brakiri-card" ? discarded.id : flow === "brakiri-conflict" ? conflict.id : engine.state.pending.options[0].id;
      must(play(engine, HUMAN, option));
    }
    expect(engine.state.pending?.resume.flow).toBe("brakiri-role");
    expect(engine.state.pending!.options.map(option => option.id).sort()).toEqual(["oppose", "support"]);
    must(play(engine, HUMAN, "oppose"));
    const scored = engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!);
    expect(scored.opposition).toBe(2);
    expect(scored.support).toBe(0);
    expect(scored.opposingParticipants).toBe(0);
    expect(live(engine, priest.id).rotated).toBe(true);
    expect(live(engine, discarded.id).zone).toBe("discard");

    const military = oppositionTable();
    const fighter = injectCard(military, HUMAN, military["deps"].catalog.get("owner:166")!, "support");
    fighter.faceDown = false;
    person(military, HUMAN, "Non-Aligned", { military: 8, diplomacy: 3 }, "hand", "military-only");
    openedConflict(military, { id: "brakiri-military", type: "military", behaviorId: "conflict.military" });
    expect(chooseAction(military, HUMAN, `activate:${fighter.id}`).ok).toBe(false);

    const human = oppositionTable();
    const native = injectCard(human, HUMAN, human["deps"].catalog.get("owner:166")!, "support");
    native.faceDown = false;
    person(human, HUMAN, "Human", { diplomacy: 4 }, "hand");
    openedConflict(human, { id: "brakiri-human" });
    expect(chooseAction(human, HUMAN, `activate:${native.id}`).ok).toBe(false);

    const duplicate = oppositionTable();
    const copy = injectCard(duplicate, HUMAN, duplicate["deps"].catalog.get("owner:166")!, "support");
    copy.faceDown = false;
    person(duplicate, HUMAN, "Non-Aligned", { diplomacy: 4 }, "support", "same-version");
    person(duplicate, HUMAN, "Non-Aligned", { diplomacy: 4 }, "hand", "same-version");
    openedConflict(duplicate, { id: "brakiri-version" });
    expect(chooseAction(duplicate, HUMAN, `activate:${copy.id}`).ok).toBe(false);

    const saved = engine.snapshot();
    engine.restore(saved);
    expect(live(engine, priest.id).rotated).toBe(true);
    expect(engine["conflictStrength"](engine.state.conflicts.find(entry => entry.id === conflict.id)!).opposition).toBe(2);
  });
});
