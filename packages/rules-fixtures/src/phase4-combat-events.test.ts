import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { attackCombatVictim, combatCard, combatEventIds, combatEventSetup, expireCombat, probeCombatEvent, reverseCombat, useCombatEvent } from "./combat-event-fixtures";

describe("temporary combat restrictions / R1 Events, R2 Inconclusive Strike", () => {
  for (const id of combatEventIds) {
    it(`${id}: complete event command and effect ledger`, () => { probeCombatEvent(combatCard(id)); });
    it(`${id}: enforces influence payment while allowing an event with no influence payment`, () => {
      const s = combatEventSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0;
      let result = chooseAction(s.engine, HUMAN, `play:${s.source.id}`);
      if (result.ok && s.engine.state.pending?.resume.flow === "target") result = play(s.engine, HUMAN, s.victim.id);
      if (id === "owner:1365") {
        expect(s.definition.printedCost).toBeNull();
        expect(result.ok).toBe(true);
        expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
        expect(s.engine.state.instances[s.source.id].zone).toBe("discard");
        expect(s.engine.state.instances[s.victim.id].combatRestrictions?.length).toBeGreaterThan(0);
        return;
      }
      expect(result.ok).toBe(false);
      expect(s.engine.state.instances[s.victim.id].combatRestrictions ?? []).toHaveLength(0);
      if (s.mage) expect(s.engine.state.instances[s.mage.id].rotated).toBe(false);
    });
    it(`${id}: effect survives discarded source and recipient blanking, expires at end of turn`, () => {
      const s = combatEventSetup(id); useCombatEvent(s); s.source.zone = "removed"; s.victim.suppressed = true;
      expect(s.victim.combatRestrictions?.length).toBeGreaterThan(0); expireCombat(s);
      expect(s.victim.combatRestrictions ?? []).toHaveLength(0);
    });
    it(`${id}: snapshot preserves effects and reversal removes only recorded grants`, () => {
      const s = combatEventSetup(id); useCombatEvent(s); const snapshot = s.engine.snapshot();
      expireCombat(s); s.engine.restore(snapshot); expect(s.engine.state.instances[s.victim.id].combatRestrictions?.length).toBeGreaterThan(0);
      reverseCombat(s); expect(s.engine.state.instances[s.victim.id].combatRestrictions ?? []).toHaveLength(0);
    });
    it(`${id}: departure and new entry generation cannot inherit previous protection`, () => {
      const s = combatEventSetup(id); useCombatEvent(s); s.victim.entryGeneration += 1;
      const has = (s.engine as unknown as { hasCombatRestriction(card: typeof s.victim, kind: string): boolean }).hasCombatRestriction.bind(s.engine);
      for (const effect of s.victim.combatRestrictions ?? []) expect(has(s.victim, effect.kind)).toBe(false);
      reverseCombat(s); expect(s.engine.state.instances[s.victim.id].entryGeneration).toBe(s.victim.entryGeneration);
    });
  }
  it("Inconclusive Strike: still attackable, neither side inflicts damage; previous damage stays", () => {
    const s = combatEventSetup("owner:688"); s.victim.normalDamage = 1; s.attacker.marks.strife = 2;
    useCombatEvent(s); must(attackCombatVictim(s));
    expect(s.engine.state.instances[s.victim.id].normalDamage).toBe(1); expect(s.engine.state.instances[s.attacker.id].normalDamage).toBe(0);
  });
  it("Inconclusive Strike: protected attacker may attack and both damage directions remain zero", () => {
    const s = combatEventSetup("owner:688"); useCombatEvent(s); s.victim.rotated = false;
    s.conflict = conflictFor(s.engine, s.attacker.id, s.ability);
    must(chooseAction(s.engine, s.victim.controllerSeat, `attack:${s.victim.id}:${s.attacker.id}:${s.conflict.id}`));
    expect(s.victim.normalDamage).toBe(0); expect(s.attacker.normalDamage).toBe(0);
  });
  it("Mysterious Protections: target returns full damage when attacked but can be damaged while attacking", () => {
    const s = combatEventSetup("owner:957"); useCombatEvent(s); must(attackCombatVictim(s));
    expect(s.victim.normalDamage).toBe(0); expect(s.attacker.normalDamage).toBeGreaterThan(0); expect(s.mage!.rotated).toBe(true);
    s.victim.rotated = false; s.attacker.normalDamage = 0; s.attacker.neutralized = false;
    const c = conflictFor(s.engine, s.attacker.id, s.ability);
    must(chooseAction(s.engine, s.victim.controllerSeat, `attack:${s.victim.id}:${s.attacker.id}:${c.id}`));
    expect(s.engine.state.instances[s.victim.id].normalDamage).toBeGreaterThan(0);
  });
  it("Skirmish: printed Military 5 is forbidden even if reduced; printed 4 remains legal after bonuses", () => {
    const s = combatEventSetup("owner:1365"); useCombatEvent(s);
    const large = injectCard(s.engine, HUMAN, combatCard("owner:167"), "support"); large.printedDelta.military = -1;
    expect(chooseAction(s.engine, HUMAN, `attack:${large.id}:${s.victim.id}:${s.conflict.id}`).ok).toBe(false);
    const small = injectCard(s.engine, HUMAN, combatCard("owner:164"), "support"); small.printedDelta.military = 5;
    must(chooseAction(s.engine, HUMAN, `attack:${small.id}:${s.victim.id}:${s.conflict.id}`));
    expect(s.engine.state.instances[s.victim.id].normalDamage).toBeGreaterThan(0);
  });
  it("Skirmish: target printed Military cutoff is rechecked after a snapshot", () => {
    const s = combatEventSetup("owner:1365"); const large = injectCard(s.engine, NARN, combatCard("owner:167"), "support");
    must(chooseAction(s.engine, HUMAN, `play:${s.source.id}`));
    expect(s.engine.state.pending?.options.some(o => o.id === large.id) ?? false).toBe(false);
  });
  it("Diplomatic Immunity: target faction's ambassador and all assistants, excluding ordinary characters", () => {
    const s = combatEventSetup("owner:366"); const assistant = injectCard(s.engine, NARN, combatCard("owner:761"), "support");
    const ordinary = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support"); useCombatEvent(s);
    expect(assistant.combatRestrictions?.[0].kind).toBe("no-being-attacked"); expect(ordinary.combatRestrictions ?? []).toHaveLength(0);
    expect(s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].combatRestrictions ?? []).toHaveLength(0);
  });
  it("Written in the Stars: marked controlled characters cannot attack or be attacked; others unaffected", () => {
    const s = combatEventSetup("owner:1706"); const ordinary = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    useCombatEvent(s); expect(s.victim.combatRestrictions?.map(e => e.kind)).toEqual(["no-attack", "no-being-attacked"]);
    expect(ordinary.combatRestrictions ?? []).toHaveLength(0); expect(s.attacker.combatRestrictions ?? []).toHaveLength(0);
    const c = conflictFor(s.engine, s.attacker.id); expect(chooseAction(s.engine, HUMAN, `attack:${s.victim.id}:${s.attacker.id}:${c.id}`).ok).toBe(false);
  });
  it("stacked independent Inconclusive Strikes: reversing one preserves the other", () => {
    const s = combatEventSetup("owner:688"); useCombatEvent(s);
    const second = injectCard(s.engine, HUMAN, combatCard("owner:688"), "hand"); s.source = second; useCombatEvent(s);
    expect(s.victim.combatRestrictions).toHaveLength(2); reverseCombat(s); expect(s.engine.state.instances[s.victim.id].combatRestrictions).toHaveLength(1);
  });
  for (const id of ["owner:688", "owner:957"]) {
    it(`${id}: attack protection does not prevent damage from an ordinary event`, () => {
      const s = combatEventSetup(id); useCombatEvent(s);
      const injury = injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.direct-damage")!, "hand");
      must(chooseAction(s.engine, HUMAN, `play:${injury.id}`));
      if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.victim.id));
      expect(s.engine.state.instances[s.victim.id].normalDamage).toBe(3);
    });
  }
  it("Mysterious Protections: rotation choice retains target and rechecks departed recipients before payment", () => {
    const s = combatEventSetup("owner:957"); injectCard(s.engine, HUMAN, combatCard("owner:66"), "support");
    must(chooseAction(s.engine, HUMAN, `play:${s.source.id}`)); must(play(s.engine, HUMAN, s.victim.id));
    expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost"); const snapshot = s.engine.snapshot();
    s.victim.zone = "discard"; expect(play(s.engine, HUMAN, s.mage!.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.instances[s.mage!.id].rotated).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.mage!.id));
    expect(s.engine.state.instances[s.victim.id].combatRestrictions?.[0].kind).toBe("no-damage-when-attacked");
  });
  it("Mysterious Protections: the controlled Techno-mage may be the faction ambassador", () => {
    const s = combatEventSetup("owner:957"); factionOf(s.engine, HUMAN).ambassadorInstanceId = s.mage!.id;
    useCombatEvent(s); expect(s.engine.state.instances[s.mage!.id].rotated).toBe(true);
    expect(s.victim.combatRestrictions?.[0].kind).toBe("no-damage-when-attacked");
  });
  it("Inconclusive Strike: fleets still attack with both directions of damage prevented", () => {
    const s = combatEventSetup("owner:688"); s.victim = injectCard(s.engine, NARN, combatCard("owner:164"), "support");
    s.attacker = injectCard(s.engine, HUMAN, combatCard("owner:167"), "support"); s.conflict = conflictFor(s.engine, s.victim.id, "military");
    useCombatEvent(s); must(attackCombatVictim(s)); expect(s.victim.normalDamage).toBe(0); expect(s.attacker.normalDamage).toBe(0);
  });

  it("Mysterious Protections / R2 boldface: blanking ordinary effect text does not remove Techno-mage", () => {
    const s = combatEventSetup("owner:957"); s.mage!.suppressed = true;
    useCombatEvent(s); expect(s.engine.state.instances[s.mage!.id].rotated).toBe(true);
    expect(s.victim.combatRestrictions?.[0].kind).toBe("no-damage-when-attacked");
  });

});
