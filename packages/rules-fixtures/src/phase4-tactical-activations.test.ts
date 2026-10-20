import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { abilities, tacticalCard, tacticalIds, tacticalRating, tacticalSetup, useTactical, probeTactical } from "./tactical-activation-fixtures";

const setup = (id: string) => tacticalSetup(tacticalCard(id));
const expire = (s: ReturnType<typeof setup>) => (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn();

describe("Tactical activations: R1 targets / damage / modifiers / duration; C24 / REV", () => {
  it.each(tacticalIds)("%s executes its complete command path", (id) => { probeTactical(tacticalCard(id)); });

  it("Command Ship can boost another faction's fleet but cannot target itself", () => {
    const s = setup("owner:250");
    s.peer.zone = "discard";
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    s.engine.state.instances[s.peer.id].zone = "support";
    useTactical(s);
    expect(s.engine["attackOutgoingBonus"](s.engine.state.instances[s.peer.id])).toBe(2);
  });

  it("Lorkans cannot boost another player's character", () => {
    const s = setup("owner:830"); s.peer.controllerSeat = NARN;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.options.some((option) => option.id === s.peer.id)).toBe(false);
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it.each(["owner:250", "owner:830"])("%s bonus lasts through source departure and expires at end of turn", (id) => {
    const s = setup(id); useTactical(s);
    s.subject.zone = "discard";
    expect(s.engine["attackOutgoingBonus"](s.peer)).toBe(2);
    expire(s); expect(s.engine["attackOutgoingBonus"](s.peer)).toBe(0);
  });

  it("Command Ship bonus composes with Strife, half damage, and resistance", () => {
    const s = setup("owner:250"); useTactical(s);
    s.peer.rotated = false; s.peer.marks.strife = 1; s.peer.printedDelta.military = 20;
    const target = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    target.printedDelta.military = 50; target.halfDamageWhenAttackedUntilEot = true; target.attackDamageResistUntilEot = 1;
    const conflict = conflictFor(s.engine, target.id, "military");
    const raw = tacticalRating(s, "military") + 2 + 2;
    must(chooseAction(s.engine, NARN, `attack:${s.peer.id}:${target.id}:${conflict.id}`));
    expect(target.normalDamage).toBe(Math.ceil(raw / 2) - 1);
  });

  it("Minbari Telepath affects a printed ability already reduced to zero by damage", () => {
    const s = setup("owner:913");
    s.peer.printedDelta.diplomacy = 6 - (s.peerDef.printedAbilities.diplomacy ?? 0);
    s.peer.printedDelta.leadership = 20; s.peer.normalDamage = 6;
    expect(tacticalRating(s, "diplomacy")).toBe(0);
    useTactical(s); s.peer.normalDamage = 0;
    expect(tacticalRating(s, "diplomacy")).toBe(4);
    expect(tacticalRating(s, "psi")).toBe(0);
    s.peer.continuous.push({ ability: "psi", amount: 3, until: "endOfTurn", sourceId: s.subject.id, createsPsi: true });
    expect(tacticalRating(s, "psi")).toBe(1);
  });

  it("Minbari Telepath stages all reductions before checking neutralization and excess damage", () => {
    const s = setup("owner:913");
    for (const ability of abilities) s.peer.printedDelta[ability] = 5 - (s.peerDef.printedAbilities[ability] ?? 0);
    s.peer.normalDamage = 4;
    useTactical(s);
    expect(s.peer.neutralized).toBe(true); expect(s.peer.severeDamage).toBe(1);
    expect(s.peer.normalDamage).toBe(0);
  });

  it("Minbari Telepath's reductions survive source departure and expire normally", () => {
    const s = setup("owner:913"); const before = tacticalRating(s, "diplomacy"); useTactical(s);
    s.subject.zone = "discard"; expect(tacticalRating(s, "diplomacy")).toBe(Math.max(0, before - 2));
    expire(s); expect(tacticalRating(s, "diplomacy")).toBe(before);
  });

  it("Robert Conner leaves severe damage and neutralization untouched", () => {
    const s = setup("owner:1258"); s.peer.neutralized = true; s.peer.normalDamage = 0;
    useTactical(s);
    expect(s.peer.neutralized).toBe(true); expect(s.peer.severeDamage).toBe(2); expect(s.peer.normalDamage).toBe(0);
  });

  it("Robert Conner respects Catastrophic Damage's total per-turn repair cap", () => {
    const s = setup("owner:1258");
    const cap = injectCard(s.engine, HUMAN, OWNER_POOL.find((card) => card.name === "Catastrophic Damage")!, "support"); cap.attachedTo = s.peer.id;
    useTactical(s);
    expect(s.peer.normalDamage).toBe(2); expect(s.peer.normalDamageRemovedThisTurn).toBe(1);
    expect(chooseAction(s.engine, HUMAN, `repair:${s.peer.id}`).ok).toBe(false);
    expire(s); expect(s.engine.state.instances[s.peer.id].normalDamageRemovedThisTurn).toBe(0);
  });

  it("Robert Conner discards Catastrophic Damage when fully repaired", () => {
    const s = setup("owner:1258"); s.peer.normalDamage = 1; s.peer.severeDamage = 0;
    const cap = injectCard(s.engine, HUMAN, OWNER_POOL.find((card) => card.name === "Catastrophic Damage")!, "support"); cap.attachedTo = s.peer.id;
    useTactical(s); expect(s.peer.normalDamage).toBe(0); expect(cap.zone).toBe("discard");
  });

  it("Robert Conner rejects an enemy's fleet and a character", () => {
    const s = setup("owner:1258");
    const second = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support"); second.normalDamage = 2;
    const enemy = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.options.some((option) => option.id === enemy.id)).toBe(false);
    expect(s.engine.state.pending?.options.some((option) => option.id === s.subject.id)).toBe(false);
    expect(play(s.engine, HUMAN, enemy.id).ok).toBe(false);
  });

  it.each(["oppose", "attack", "no-location", "resolved"])("Bombing Run rejects an ineligible fleet: %s", (mode) => {
    const s = setup("owner:159"); const conflict = s.engine.state.conflicts[0];
    if (mode === "oppose" || mode === "attack") conflict.commitments[0].role = mode;
    if (mode === "no-location") conflict.targetLocationId = null;
    if (mode === "resolved") conflict.status = "resolved";
    expect(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });

  it("Bombing Run reverses only its own modifier and leaves influence paid", () => {
    const s = setup("owner:159"); const before = tacticalRating(s, "military"); useTactical(s);
    const def = [...catalogMap().values()].find((card) => card.name.toLowerCase() === "not meant to be")!;
    const reverse = injectCard(s.engine, NARN, def, "hand"); factionOf(s.engine, NARN).influenceRating = 50;
    must(chooseAction(s.engine, NARN, `play:${reverse.id}`));
    expect(tacticalRating(s, "military")).toBe(before);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(1);
  });

  it.each(["reverse", "expire"])("Bombing Run's disappearing bonus rechecks damage capacity: %s", (mode) => {
    const s = setup("owner:159"); const baseline = tacticalRating(s, "military"); useTactical(s);
    s.peer.normalDamage = baseline + 1; // damage received while the +5 bonus was protecting the fleet
    if (mode === "expire") expire(s);
    else {
      const def = [...catalogMap().values()].find((card) => card.name.toLowerCase() === "not meant to be")!;
      const reverse = injectCard(s.engine, NARN, def, "hand"); factionOf(s.engine, NARN).influenceRating = 50;
      must(chooseAction(s.engine, NARN, `play:${reverse.id}`));
    }
    expect(s.peer.neutralized).toBe(true); expect(s.peer.severeDamage).toBe(1);
  });

  it("Bombing Run rechecks a target that stops supporting, and resumes from a snapshot", () => {
    const s = setup("owner:159");
    const extra = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = s.engine.state.conflicts[0];
    conflict.commitments.push({ instanceId: extra.id, seatId: NARN, sideSeat: NARN, role: "support", sourceAbility: "military", asAbility: "military" });
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("target");
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    conflict.commitments[0].role = "oppose";
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    s.engine.restore(snapshot);
    must(play(s.engine, HUMAN, s.peer.id));
    expect(s.engine.state.instances[s.peer.id].continuous.some((mod) => mod.ability === "military" && mod.amount === 5)).toBe(true);
  });

  it("activation rechecks a departed source before rotating or applying its effect", () => {
    const s = setup("owner:830");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    s.subject.zone = "discard";
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(s.engine["attackOutgoingBonus"](s.engine.state.instances[s.peer.id])).toBe(0);
  });
});
