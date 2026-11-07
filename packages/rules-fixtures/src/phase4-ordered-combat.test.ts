import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { orderedAttack, orderedCard, orderedCombatIds, orderedSetup, probeOrderedCombat } from "./ordered-combat-fixtures";

describe("combat order and participation / R1 attacks, R2 Draal 1998-07-01", () => {
  for (const id of orderedCombatIds) {
    it(`${id}: sponsored source and authoritative command path`, () => { probeOrderedCombat(orderedCard(id)); });
    it(`${id}: unavailable source rejects without new damage`, () => {
      const s = orderedSetup(id); s.subject.rotated = true;
      expect(orderedAttack(s).ok).toBe(false); expect(s.engine.state.instances[s.peer.id].normalDamage).toBe(0);
    });
    for (const unavailable of ["departure", "neutralization"]) it(`${id}: ${unavailable} prevents participation and attack`, () => {
      const s = orderedSetup(id);
      if (unavailable === "departure") s.subject.zone = "discard"; else s.subject.neutralized = true;
      const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!];
      const before = ambassador.normalDamage;
      const result = id === "owner:231" ? chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`) : orderedAttack(s);
      expect(result.ok).toBe(false);
      expect(s.engine.state.instances[ambassador.id].normalDamage).toBe(before);
      expect(s.engine.state.instances[s.peer.id].normalDamage).toBe(0);
    });
    it(`${id}: snapshot and repeated command reproduce the same complete outcome`, () => {
      const s = orderedSetup(id); const snap = s.engine.snapshot();
      const action = () => id === "owner:231" ? chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`) : orderedAttack(s);
      const first = action(); const result = [s.engine.state.instances[s.subject.id].normalDamage, s.engine.state.instances[s.peer.id].normalDamage, s.engine.state.instances[s.subject.id].neutralized, s.engine.state.instances[s.peer.id].neutralized, s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].normalDamage];
      s.engine.restore(snap); expect(action().ok).toBe(first.ok);
      expect([s.engine.state.instances[s.subject.id].normalDamage, s.engine.state.instances[s.peer.id].normalDamage, s.engine.state.instances[s.subject.id].neutralized, s.engine.state.instances[s.peer.id].neutralized, s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].normalDamage]).toEqual(result);
    });
  }
  for (const id of ["owner:403", "owner:1648"]) {
    it(`${id}: first damage reduces the surviving opponent's return strength`, () => {
      const s = orderedSetup(id); must(orderedAttack(s));
      expect(s.peer.normalDamage).toBe(4); expect(s.subject.normalDamage).toBe(2); expect(s.subject.neutralized).toBe(false);
    });
    it(`${id}: neutralizing the opponent prevents all return damage`, () => {
      const s = orderedSetup(id); s.subject.printedDelta[s.ability] = (s.subject.printedDelta[s.ability] ?? 0) + 2; must(orderedAttack(s));
      expect(s.peer.neutralized).toBe(true); expect(s.subject.normalDamage).toBe(0);
    });
    it(`${id}: defending first striker damages attacker before its attack`, () => {
      const s = orderedSetup(id); must(orderedAttack(s, true));
      expect(s.peer.normalDamage).toBe(4); expect(s.subject.normalDamage).toBe(2);
    });
    it(`${id}: blanking changes the exchange to normal simultaneous damage`, () => {
      const s = orderedSetup(id); s.subject.suppressed = true; must(orderedAttack(s));
      expect(s.subject.neutralized).toBe(true); expect(s.peer.normalDamage).toBe(4);
    });
  }
  for (const id of ["owner:403", "owner:1648"]) it(`${id}: Strife adds damage to the weakened survivor's return`, () => {
    const s = orderedSetup(id); s.peer.marks.strife = 1; s.subject.printedDelta.leadership = 20; must(orderedAttack(s));
    expect(s.peer.normalDamage).toBe(4); expect(s.subject.normalDamage).toBe(4);
    expect(s.subject.neutralized).toBe(false);
  });
  it("Vree Scouts / Alexander: two first-strike effects deal simultaneous damage", () => {
    const s = orderedSetup("owner:1648"); const enhanced = injectCard(s.engine, NARN, catalogMap().get("fixture.enhancement.alexander-combat")!, "support"); enhanced.attachedTo = s.peer.id;
    const leader = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "innerCircle"); leader.leaderOf = s.peer.id; leader.printedDelta.leadership = 8;
    must(orderedAttack(s)); expect(s.peer.normalDamage).toBe(4); expect(s.subject.neutralized).toBe(true);
  });
  it("Andre: Doom on attacker forbids the attack; purging it permits the attack", () => {
    const s = orderedSetup("owner:76"); s.peer.marks.doom = 1; expect(orderedAttack(s, true).ok).toBe(false);
    s.engine.state.instances[s.peer.id].marks.doom = 0; must(orderedAttack(s, true)); expect(s.engine.state.instances[s.subject.id].neutralized).toBe(true);
  });
  it("Andre: attacking a Doom character prevents return damage, but ordinary targets damage him", () => {
    const s = orderedSetup("owner:76"); s.peer.marks.doom = 1; must(orderedAttack(s)); expect(s.subject.normalDamage).toBe(0);
    const t = orderedSetup("owner:76"); must(orderedAttack(t)); expect(t.subject.neutralized).toBe(true);
  });
  it("Andre: blanking removes Doom-based protection", () => {
    const s = orderedSetup("owner:76"); s.subject.suppressed = true; s.peer.marks.doom = 1; must(orderedAttack(s, true)); expect(s.subject.neutralized).toBe(true);
  });
  it("Chen: support, opposition and attack each damage the current controller's ambassador", () => {
    for (const role of ["support", "oppose", "attack"]) {
      const s = orderedSetup("owner:231"); s.subject.marks.doom = 2; const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!]; ambassador.printedDelta.leadership = 20;
      if (role === "attack") must(orderedAttack(s)); else must(chooseAction(s.engine, HUMAN, `${role}:${s.subject.id}:${s.conflict.id}`));
      expect(ambassador.normalDamage).toBe(3);
    }
  });
  it("Chen: blanking suppresses the trigger and zero Doom inflicts zero damage", () => {
    for (const blanked of [false, true]) {
      const s = orderedSetup("owner:231"); s.subject.suppressed = blanked; s.subject.marks.doom = blanked ? 2 : 0; if (!blanked) s.subject.purgedPrintedMarks = { doom: 1 };
      must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${s.conflict.id}`)); expect(s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].normalDamage).toBe(0);
    }
  });
  it("Chen: leading an already participating fleet triggers participation damage", () => {
    const s = orderedSetup("owner:231"); s.subject.marks.doom = 1; s.subject.printedDelta.leadership = 2;
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support"); s.conflict = conflictFor(s.engine, fleet.id, "military");
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`)); expect(s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].normalDamage).toBe(2);
  });
  it("Chen: an existing leader joins when its fleet participates, without a second rotation", () => {
    const s = orderedSetup("owner:231"); s.subject.marks.doom = 1; s.subject.printedDelta.leadership = 2; s.engine.state.conflicts = [];
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support"); must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`));
    s.conflict = conflictFor(s.engine, s.peer.id, "military"); must(chooseAction(s.engine, HUMAN, `support:${fleet.id}:${s.conflict.id}`));
    expect(s.conflict.commitments.some(c => c.instanceId === s.subject.id && c.role === "leader")).toBe(true);
    expect(s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!].normalDamage).toBe(2);
  });
  it("Vengeance: live other-fleet count excludes prior turns, foreign fleets and departed cards", () => {
    const s = orderedSetup("owner:1618"); const damage = () => (s.engine as unknown as { outgoingDamage(card: typeof s.subject, ability: typeof s.ability): number }).outgoingDamage(s.subject, s.ability);
    const base = damage(); const peer = injectCard(s.engine, HUMAN, orderedCard("owner:164"), "support"); peer.neutralizedAtTurn = s.engine.state.turn; peer.neutralizedAtGeneration = peer.entryGeneration;
    expect(damage()).toBe(base + 2); peer.neutralized = false; expect(damage()).toBe(base + 2);
    peer.controllerSeat = NARN; expect(damage()).toBe(base); peer.controllerSeat = HUMAN; peer.neutralizedAtTurn -= 1; expect(damage()).toBe(base);
    peer.neutralizedAtTurn = s.engine.state.turn; peer.entryGeneration += 1; expect(damage()).toBe(base);
  });
  it("Vengeance: damage bonus applies on defense too and is blankable", () => {
    const s = orderedSetup("owner:1618"); const peer = injectCard(s.engine, HUMAN, orderedCard("owner:164"), "support"); peer.neutralizedAtTurn = s.engine.state.turn;
    s.subject.printedDelta.military = 20; s.peer.printedDelta.military = 40 - (s.peerDef.printedAbilities.military ?? 0); must(orderedAttack(s, true)); expect(s.peer.normalDamage).toBe(25);
    const t = orderedSetup("owner:1618"); t.subject.suppressed = true;
    const lost = injectCard(t.engine, HUMAN, orderedCard("owner:164"), "support"); lost.neutralizedAtTurn = t.engine.state.turn;
    const amount = (t.engine as unknown as { outgoingDamage(card: typeof t.subject, ability: typeof t.ability): number }).outgoingDamage(t.subject, t.ability); expect(amount).toBe(4);
  });
});
