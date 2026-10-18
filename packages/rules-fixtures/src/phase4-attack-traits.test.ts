import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { attackTraitIds, attackTraitCard, attackTraitSetup as setup, attackSubject, probeAttackTrait, traitRating } from "./attack-trait-fixtures";

const expire = (s: ReturnType<typeof setup>) => (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn();
describe("Attack traits: R1 resolving attacks, damage and neutralization", () => {
  it.each(attackTraitIds)("%s sponsors and executes its complete combat text", (id) => { probeAttackTrait(attackTraitCard(id)); });

  it.each(attackTraitIds)("%s rejects an attack against a nonparticipant without side effects", (id) => {
    const s = setup(id); s.conflict.commitments = [];
    const unrest = factionOf(s.engine, NARN).unrest;
    expect(attackSubject(s).ok).toBe(false);
    expect(s.peer.rotated).toBe(false); expect(s.subject.normalDamage).toBe(0);
    expect(s.subject.continuous).toHaveLength(0); expect(factionOf(s.engine, NARN).unrest).toBe(unrest);
  });

  it.each(attackTraitIds)("%s cannot attack or be attacked after leaving play", (id) => {
    const s = setup(id); s.subject.zone = "discard";
    expect(attackSubject(s).ok).toBe(false); expect(s.peer.rotated).toBe(false);
    s.subject.zone = "support"; s.peer.zone = "discard";
    expect(attackSubject(s).ok).toBe(false);
    expect(s.subject.normalDamage).toBe(0);
  });

  it("Adira gains after her own attack and keeps the permanent bonus when blanked and across turns", () => {
    const s = setup("owner:33");
    s.conflict.commitments[0].instanceId = s.peer.id; s.conflict.commitments[0].seatId = NARN;
    const before = traitRating(s);
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.peer.id}:${s.conflict.id}`));
    expect(traitRating(s)).toBe(before - 2 + 1);
    expect(s.subject.continuous[0].until).toBe("permanent");
    s.subject.suppressed = true; expect(traitRating(s)).toBe(before - 2 + 1);
    expire(s); expect(traitRating(s)).toBe(before - 2 + 1);
  });

  it("Adira's new Intrigue cannot prevent neutralization or inflate simultaneous return damage", () => {
    const s = setup("owner:33");
    s.subject.printedDelta.intrigue = 0;
    s.peer.printedDelta.intrigue = 100;
    must(attackSubject(s));
    expect(s.subject.neutralized).toBe(true); expect(s.subject.continuous).toHaveLength(0);
    expect(s.peer.normalDamage).toBe(s.definition.printedAbilities.intrigue);
  });

  it("blanked Adira gains no new bonus", () => {
    const s = setup("owner:33"); s.subject.suppressed = true;
    must(attackSubject(s)); expect(s.subject.continuous).toHaveLength(0);
  });

  it("Dhaliri adds exactly one severe damage at equality and does not retrigger while neutralized", () => {
    const s = setup("owner:360");
    s.peer.printedDelta.intrigue = traitRating(s) - (catalogMap().get(s.peer.definitionId)!.printedAbilities.intrigue ?? 0);
    must(attackSubject(s));
    expect(s.subject.neutralized).toBe(true); expect(s.subject.severeDamage).toBe(1);
    (s.engine as unknown as { checkNeutralization(card: typeof s.subject): void }).checkNeutralization(s.subject);
    expect(s.subject.severeDamage).toBe(1);
  });

  it("blanked Dhaliri takes ordinary excess damage only", () => {
    const s = setup("owner:360"); s.subject.suppressed = true;
    s.peer.printedDelta.intrigue = traitRating(s) + 3 - (catalogMap().get(s.peer.definitionId)!.printedAbilities.intrigue ?? 0);
    must(attackSubject(s)); expect(s.subject.severeDamage).toBe(3);
  });

  it("Dhaliri also triggers when a led fleet is neutralized, once per transition", () => {
    const s = setup("owner:360");
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    s.subject.leaderOf = fleet.id;
    fleet.normalDamage = 100;
    (s.engine as unknown as { checkNeutralization(card: typeof fleet): void }).checkNeutralization(fleet);
    expect(s.subject.neutralized).toBe(true); expect(s.subject.severeDamage).toBe(1);
    (s.engine as unknown as { neutralizeFleetLeaders(card: typeof fleet): void }).neutralizeFleetLeaders(fleet);
    expect(s.subject.severeDamage).toBe(1);
  });

  it("Kalika increases only the attacking controller's unrest and respects the cap", () => {
    const s = setup("owner:746"); factionOf(s.engine, NARN).unrest = 5;
    const before = factionOf(s.engine, HUMAN).unrest;
    must(attackSubject(s));
    expect(factionOf(s.engine, NARN).unrest).toBe(5); expect(factionOf(s.engine, HUMAN).unrest).toBe(before);
  });

  it("blanked Kalika does not increase unrest", () => {
    const s = setup("owner:746"); s.subject.suppressed = true;
    const before = factionOf(s.engine, NARN).unrest;
    must(attackSubject(s)); expect(factionOf(s.engine, NARN).unrest).toBe(before);
  });

  it("Kalika does not trigger when she initiates an attack", () => {
    const s = setup("owner:746"); s.conflict.commitments[0].instanceId = s.peer.id; s.conflict.commitments[0].seatId = NARN;
    const before = factionOf(s.engine, HUMAN).unrest;
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.peer.id}:${s.conflict.id}`));
    expect(factionOf(s.engine, HUMAN).unrest).toBe(before);
  });

  it.each(["psi", "intrigue"] as const)("Matthew caps non-Psi damage only: %s", (ability) => {
    const s = setup("owner:884"); s.conflict.type = ability;
    s.conflict.commitments[0].asAbility = ability; s.conflict.commitments[0].sourceAbility = ability;
    s.peer.printedDelta[ability] = 7; s.subject.printedDelta[ability] = 20;
    must(attackSubject(s));
    expect(s.subject.normalDamage).toBe(ability === "psi" ? 7 : 1);
  });

  it("Matthew's cap does not reduce return damage when he initiates", () => {
    const s = setup("owner:884"); s.conflict.commitments[0].instanceId = s.peer.id; s.conflict.commitments[0].seatId = NARN;
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.peer.id}:${s.conflict.id}`));
    expect(s.subject.normalDamage).toBe(2);
  });

  it("Matthew's cap composes with Strife and resistance without manufacturing damage", () => {
    const s = setup("owner:884"); s.peer.marks.strife = 4; s.subject.attackDamageResistUntilEot = 20;
    must(attackSubject(s)); expect(s.subject.normalDamage).toBe(0);
  });

  it("blanked Matthew has no cap", () => {
    const s = setup("owner:884"); s.subject.suppressed = true;
    must(attackSubject(s)); expect(s.subject.normalDamage).toBe(2);
  });

  it("Main Battlefleet counts the attacker's leader marks, not fleet or defender marks, before resistance", () => {
    const s = setup("owner:852");
    s.peer.marks.destiny = 7; s.subject.marks.vorlon = 9;
    s.subject.halfDamageWhenAttackedUntilEot = true; s.subject.attackDamageResistUntilEot = 1;
    must(attackSubject(s)); expect(s.subject.normalDamage).toBe(2); // ceil((2+3)/2)-1
  });

  it.each(["departed", "unlinked", "blanked-fleet"])("Main Battlefleet ignores inactive dependencies: %s", (mode) => {
    const s = setup("owner:852");
    if (mode === "departed") s.leader!.zone = "discard";
    if (mode === "unlinked") s.leader!.leaderOf = null;
    if (mode === "blanked-fleet") s.subject.suppressed = true;
    must(attackSubject(s)); expect(s.subject.normalDamage).toBe(2);
  });

  it("Main Battlefleet takes no leader-mark penalty when it initiates", () => {
    const s = setup("owner:852"); s.conflict.commitments[0].instanceId = s.peer.id; s.conflict.commitments[0].seatId = NARN;
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.peer.id}:${s.conflict.id}`));
    expect(s.subject.normalDamage).toBe(2);
  });

  it("Nowhere But Down prevents Adira's otherwise mandatory increase", () => {
    const s = setup("owner:33");
    const aftermath = injectCard(s.engine, HUMAN, OWNER_POOL.find((card) => card.name === "Nowhere But Down")!, "support");
    aftermath.attachedTo = s.subject.id;
    must(attackSubject(s)); expect(s.subject.continuous).toHaveLength(0);
  });

  it("C24 non-attack damage bypasses Matthew's attack cap", () => {
    const s = setup("owner:884");
    const event = injectCard(s.engine, NARN, catalogMap().get("fixture.event.direct-damage")!, "hand");
    must(chooseAction(s.engine, NARN, `play:${event.id}`));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, NARN, s.subject.id));
    expect(s.subject.normalDamage).toBe(3);
  });

  it("Dhaliri's forced neutralization trigger is independent of excess normal damage", () => {
    const s = setup("owner:360");
    (s.engine as unknown as { markNeutralized(card: typeof s.subject): void }).markNeutralized(s.subject);
    expect(s.subject.severeDamage).toBe(1);
    expect(s.subject.neutralizedAtTurn).toBe(s.engine.state.turn);
  });

  it("Kalika's declaration trigger survives snapshot/resume and damage prevention without firing twice", () => {
    const s = setup("owner:746");
    const contingency = injectCard(s.engine, HUMAN, OWNER_POOL.find((card) => card.name === "Why Are You Hitting Me?")!, "support");
    contingency.faceDown = true; contingency.attachedTo = s.subject.id;
    s.engine.state.tensions[`${factionOf(s.engine, NARN).race}->${factionOf(s.engine, HUMAN).race}`] = 2;
    const before = factionOf(s.engine, NARN).unrest;
    must(attackSubject(s));
    expect(factionOf(s.engine, NARN).unrest).toBe(before + 1);
    expect(s.engine.state.pending?.kind).toBe("response");
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const settle = () => {
      for (let i = 0; i < 12 && s.engine.state.pending?.kind === "response"; i++) {
        const pending = s.engine.state.pending!;
        const reveal = pending.options.find((option) => option.id === `reveal:${contingency.id}`);
        must(play(s.engine, pending.chooserSeat, reveal?.id ?? "decline"));
      }
      expect(s.engine.state.instances[s.subject.id].normalDamage).toBe(0);
      expect(factionOf(s.engine, NARN).unrest).toBe(before + 1);
    };
    settle(); s.engine.restore(snapshot); settle();
  });

  it("attack snapshots replay identically with permanent gains and neutralization triggers", () => {
    for (const id of attackTraitIds) {
      const s = setup(id); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
      must(attackSubject(s)); const settled = s.engine.snapshot(); settled.receipts = {};
      s.engine.restore(snapshot); must(attackSubject(s));
      const replay = s.engine.snapshot(); replay.receipts = {};
      expect(replay).toEqual(settled);
    }
  });
});
