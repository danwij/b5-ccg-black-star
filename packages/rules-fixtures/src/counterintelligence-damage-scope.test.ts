import { describe, expect, it } from "vitest";
import { startAction, HUMAN, NARN, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";
import { currentAbility } from "../../engine-kernel/src/stats";
import { beginCardAction } from "../../engine-kernel/src/action-lifetime";
import { drakhSearchSetup } from "./drakh-search-five-fixtures";

function setup(protectedSeat = HUMAN) {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const source = injectCard(engine, HUMAN, catalog.get("owner:288")!, "support");
  const base = catalog.get("fixture.human.diplomat")!;
  function person(id: string, seat: string, intrigue: number) {
    const definition = { ...base, id, identityKey: id, personalityKey: id, printedAbilities: { intrigue, leadership: 12 }, printedMarks: {}, boldTraits: [], normalizedTraits: [], behaviorRefsByRuleset: {} };
    catalog.set(id, definition);
    return injectCard(engine, seat, definition, "support");
  }
  const victim = person("scope-victim", protectedSeat, 12), attackerSeat = protectedSeat === HUMAN ? NARN : HUMAN;
  const attacker = person("scope-attacker", attackerSeat, 5), second = person("scope-second", attackerSeat, 5);
  victim.normalDamage = 8; victim.rotated = true;
  const conflict = conflictFor(engine, victim.id, "intrigue");
  must(chooseAction(engine, HUMAN, `activate:${source.id}`));
  return { engine, catalog, source, victim, attacker, second, attackerSeat, conflict };
}

describe("Counterintelligence / printed Your characters, when attacked / R1 attack damage", () => {
  it("Rimush's actual 3-Diplomacy attack neutralizes Brakiri Merchant and leaves Rimush at 1 Diplomacy from return damage", () => {
    const s = drakhSearchSetup("owner:1252"), { engine, catalog } = s, rimush = s.subject;
    const merchant = injectCard(engine, NARN, catalog.get("owner:165")!, "support");
    merchant.rotated = true;
    const counterintelligence = injectCard(engine, HUMAN, catalog.get("owner:288")!, "support");
    const intrigue = conflictFor(engine, merchant.id, "intrigue");
    intrigue.commitments = [];
    must(chooseAction(engine, HUMAN, `activate:${counterintelligence.id}`));
    const conflict = conflictFor(engine, merchant.id, "diplomacy");
    engine.state.conflicts.push(intrigue);
    expect(s.seat.drakh).toBe(true);
    expect(currentAbility(engine.state, rimush, catalog.get(rimush.definitionId)!, "diplomacy", catalog)).toBe(3);
    must(chooseAction(engine, HUMAN, `attack:${rimush.id}:${merchant.id}:${conflict.id}`));
    expect(merchant.neutralized).toBe(true);
    expect(merchant.severeDamage).toBe(1);
    expect(rimush.normalDamage).toBe(2);
    expect(currentAbility(engine.state, rimush, catalog.get(rimush.definitionId)!, "diplomacy", catalog)).toBe(1);
    const view = engine.project(HUMAN);
    expect(view.cards.find(card => card.viewRef === merchant.id)).toMatchObject({neutralized:true,severeDamage:1,abilities:{diplomacy:0}});
    expect(view.cards.find(card => card.viewRef === rimush.id)).toMatchObject({neutralized:false,normalDamage:2,abilities:{diplomacy:1}});
  });

  it("Brakiri Merchant at 2 Diplomacy is neutralized by an opposing 3-Diplomacy attacker whose faction has Counterintelligence", () => {
    const engine = startAction(), catalog = engine["deps"].catalog;
    const merchant = injectCard(engine, NARN, catalog.get("owner:165")!, "support");
    merchant.rotated = true;
    const definition = { ...catalog.get("fixture.human.diplomat")!, id: "merchant-attacker", identityKey: "merchant-attacker", printedAbilities: { diplomacy: 3 }, printedMarks: {}, boldTraits: [], normalizedTraits: [], behaviorRefsByRuleset: {} };
    catalog.set(definition.id, definition);
    const attacker = injectCard(engine, HUMAN, definition, "support");
    const counterintelligence = injectCard(engine, HUMAN, catalog.get("owner:288")!, "support");
    const otherConflict = conflictFor(engine, attacker.id, "intrigue");
    otherConflict.commitments = [];
    must(chooseAction(engine, HUMAN, `activate:${counterintelligence.id}`));
    const conflict = conflictFor(engine, merchant.id, "diplomacy");
    engine.state.conflicts.push(otherConflict);
    expect(currentAbility(engine.state, merchant, catalog.get(merchant.definitionId)!, "diplomacy", catalog)).toBe(2);
    must(chooseAction(engine, HUMAN, `attack:${attacker.id}:${merchant.id}:${conflict.id}`));
    expect(merchant.neutralized).toBe(true);
    expect(merchant.severeDamage).toBe(1);
    expect(attacker.normalDamage).toBe(2);
    const visible = engine.project(HUMAN).cards.find(card => card.viewRef === merchant.id)!;
    expect(visible.neutralized).toBe(true);
    expect(visible.abilities?.diplomacy).toBe(0);
  });

  it("does not protect the opposing faction's wounded supporting character", () => {
    const s = setup(NARN);
    must(chooseAction(s.engine, HUMAN, `attack:${s.attacker.id}:${s.victim.id}:${s.conflict.id}`));
    expect(s.victim.neutralized).toBe(true);
    expect(s.victim.normalDamage).toBe(0);
    expect(s.victim.severeDamage).toBe(1);
  });

  it("halves each incoming attack, rounds up, and neutralizes after the second hit", () => {
    const s = setup();
    must(chooseAction(s.engine, NARN, `attack:${s.attacker.id}:${s.victim.id}:${s.conflict.id}`));
    expect(s.victim.normalDamage).toBe(11);
    expect(s.victim.neutralized).toBe(false);
    expect(currentAbility(s.engine.state, s.victim, s.catalog.get(s.victim.definitionId)!, "intrigue", s.catalog)).toBe(1);
    s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));
    must(chooseAction(s.engine, NARN, `attack:${s.second.id}:${s.victim.id}:${s.conflict.id}`));
    const victim = s.engine.state.instances[s.victim.id];
    expect(victim.neutralized).toBe(true);
    expect(victim.severeDamage).toBe(2);
  });

  it("does not halve return damage when the protected faction initiates an attack", () => {
    const s = setup(NARN);
    // A fresh Human attacker participates in the protected conflict when it attacks.
    must(chooseAction(s.engine, HUMAN, `attack:${s.attacker.id}:${s.victim.id}:${s.conflict.id}`));
    expect(s.attacker.normalDamage).toBe(4);
  });

  it("does not protect a later entry using the old entry's participation", () => {
    const s = setup();
    s.conflict.commitments[0].entryGeneration = s.victim.entryGeneration;
    s.victim.entryGeneration++;
    expect(s.engine["participantHalfDamageApplies"](s.victim)).toBe(false);
  });

  it("does not protect canceled participation, a fleet leader, or a character outside play", () => {
    const s = setup(), entry = s.conflict.commitments[0];
    const action = beginCardAction(s.engine.state, s.victim, "support");
    entry.cardActionId = action.id;
    expect(s.engine["participantHalfDamageApplies"](s.victim)).toBe(true);
    action.canceled = true;
    expect(s.engine["participantHalfDamageApplies"](s.victim)).toBe(false);
    action.canceled = false;
    entry.role = "leader";
    expect(s.engine["participantHalfDamageApplies"](s.victim)).toBe(false);
    entry.role = "support";
    s.victim.zone = "discard";
    expect(s.engine["participantHalfDamageApplies"](s.victim)).toBe(false);
  });
});
