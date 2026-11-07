import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { sponsorshipRoundIds, roundCard, roundSetup as setup, sponsorRound, probeSponsorshipRound } from "./sponsorship-round-fixtures";

const ready = (s: ReturnType<typeof setup>) => (s.engine as unknown as { beginReady(): void }).beginReady();
describe("Sponsorship and round hooks: published-original-v1 / R1 costs, Ready, C24", () => {
  it.each(sponsorshipRoundIds)("%s executes sponsorship and complete printed behavior", (id) => { probeSponsorshipRound(roundCard(id)); });
  it.each(sponsorshipRoundIds)("%s rejects sponsorship without a ready Inner Circle sponsor", (id) => {
    const s = setup(id); s.sponsor.rotated = true;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.subject.zone).toBe("hand");
  });

  it("Black Omega Fighters requires a Conspiracy Mark for non-Corps sponsorship", () => {
    const s = setup("owner:138");
    s.sponsor.marks.conspiracy = 0;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
    expect(s.subject.zone).toBe("hand");
    expect(s.sponsor.rotated).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    const legal = setup("owner:138");
    sponsorRound(legal);
    expect(legal.subject.zone).toBe("support");
  });

  it("Lyta counts owned in-play marks once, including neutralized hosts, and ignores enemy/offboard marks", () => {
    const s = setup("owner:846"); s.sponsor.marks.vorlon = 0;
    const marked = injectCard(s.engine, HUMAN, OWNER_POOL.find((card) => (card.printedMarks.vorlon ?? 0) > 0)!, "support");
    marked.marks = { vorlon: 2 }; marked.neutralized = true;
    const hand = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "hand"); hand.marks.vorlon = 20;
    const enemy = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support"); enemy.marks.vorlon = 20;
    sponsorRound(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(6);
  });

  it.each(["discard", "hand", "transfer"])("Lyta re-evaluates a disappearing mark source before payment: %s", (mode) => {
    const s = setup("owner:846"); s.sponsor.marks.vorlon = 0;
    const peer = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle"); peer.marks.vorlon = 3;
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick");
    if (mode === "transfer") peer.controllerSeat = NARN; else peer.zone = mode as "hand" | "discard";
    must(play(s.engine, HUMAN, s.sponsor.id));
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(8);
  });

  it("Lyta can cost zero but still rotates a sponsor; the discount is not a promotion discount", () => {
    const s = setup("owner:846"); s.sponsor.marks.vorlon = 20;
    sponsorRound(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.sponsor.rotated).toBe(true);
    s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "promote-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.subject.zone).toBe("innerCircle"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(9);
  });

  it("insufficient influence after a mark source leaves fails before spending or rotation", () => {
    const s = setup("owner:846"); factionOf(s.engine, HUMAN).influenceRating = 5;
    const extra = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
    s.sponsor.marks.vorlon = 0;
    expect(play(s.engine, HUMAN, extra.id).ok).toBe(false);
    expect(extra.rotated).toBe(false); expect(s.subject.zone).toBe("hand");
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });

  it("Sarah uses Human unrest at payment and cannot attack while her text is active", () => {
    const s = setup("owner:1277"); factionOf(s.engine, HUMAN).unrest = 5;
    sponsorRound(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(2);
    const target = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    const conflict = conflictFor(s.engine, target.id, "intrigue");
    expect(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${target.id}:${conflict.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = true;
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${target.id}:${conflict.id}`));
  });

  it("R2 1999-08-30 Sarah uses the sponsoring Human faction's unrest, not another Human faction's", () => {
    const s = setup("owner:1277"); factionOf(s.engine, HUMAN).unrest = 2;
    factionOf(s.engine, NARN).race = "Human"; factionOf(s.engine, NARN).unrest = 5;
    sponsorRound(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(5);
  });

  it("Sarah's sponsorship discount does not apply to promotion", () => {
    const s = setup("owner:1277"); sponsorRound(s); s.sponsor.rotated = false;
    const before = factionOf(s.engine, HUMAN).appliedInfluence;
    must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "promote-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(8);
  });

  it("Clark increases each active Human faction's unrest and cannot be promoted", () => {
    const s = setup("owner:1693"); factionOf(s.engine, NARN).race = "Human"; factionOf(s.engine, NARN).unrest = 5;
    sponsorRound(s); expect(factionOf(s.engine, HUMAN).unrest).toBe(2); expect(factionOf(s.engine, NARN).unrest).toBe(5);
    s.sponsor.rotated = false;
    expect(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = true;
    must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "promote-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.instances[s.subject.id].zone).toBe("innerCircle");
  });

  it("Clark does not repeat his sponsorship trigger on put-into-play or after source departure", () => {
    const s = setup("owner:1693");
    (s.engine as unknown as { enterPlay(card: typeof s.subject, zone: "support", actor: string, method: "putIntoPlay"): void }).enterPlay(s.subject, "support", HUMAN, "putIntoPlay");
    expect(factionOf(s.engine, HUMAN).unrest).toBe(1);
    s.subject.zone = "hand"; sponsorRound(s); expect(factionOf(s.engine, HUMAN).unrest).toBe(2);
    s.subject.zone = "discard"; expect(factionOf(s.engine, HUMAN).unrest).toBe(2);
  });

  it("Brakiri War Fleet suffers beginning-of-Ready damage before Ready healing", () => {
    const s = setup("owner:167"); sponsorRound(s); s.subject.normalDamage = 4;
    const leader = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support"); leader.leaderOf = s.subject.id;
    ready(s); expect(s.subject.neutralized).toBe(true); expect(leader.neutralized).toBe(true);
    expect(s.subject.severeDamage).toBe(0); expect(s.subject.neutralizedAtTurn).toBe(s.engine.state.turn);
  });

  it.each(["undamaged", "blanked", "discarded", "neutralized"])("Brakiri War Fleet does not take Ready damage when %s", (mode) => {
    const s = setup("owner:167"); sponsorRound(s); s.subject.normalDamage = mode === "undamaged" ? 0 : 1;
    if (mode === "blanked") s.subject.suppressed = true;
    if (mode === "discarded") s.subject.zone = "discard";
    if (mode === "neutralized") { s.subject.normalDamage = 0; s.subject.severeDamage = 2; s.subject.neutralized = true; }
    ready(s); expect(s.subject.normalDamage).toBe(mode === "blanked" || mode === "discarded" ? 1 : 0);
    if (mode === "neutralized") expect(s.subject.severeDamage).toBe(2);
  });

  it("Brakiri War Fleet's one-point resistance composes with half damage and Strife", () => {
    const s = setup("owner:167"); sponsorRound(s);
    const attacker = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    attacker.printedDelta.military = 2 - (catalogMap().get(attacker.definitionId)!.printedAbilities.military ?? 0); attacker.marks.strife = 1;
    s.subject.halfDamageWhenAttackedUntilEot = true;
    const conflict = conflictFor(s.engine, s.subject.id, "military");
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.normalDamage).toBe(1); // ceil((2+2)/2)-1
    ready(s); expect(s.subject.normalDamage).toBe(2); // non-attack damage bypasses resistance
  });

  it("Brakiri War Fleet also reduces return damage when attacking, without reducing its own damage", () => {
    const s = setup("owner:167"); sponsorRound(s);
    const target = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    target.printedDelta.military = 4 - (catalogMap().get(target.definitionId)!.printedAbilities.military ?? 0);
    target.printedDelta.leadership = 20;
    const conflict = conflictFor(s.engine, target.id, "military");
    must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${target.id}:${conflict.id}`));
    expect(s.subject.normalDamage).toBe(3); expect(target.normalDamage).toBe(5);
  });

  it("blanking Brakiri War Fleet removes its attack resistance", () => {
    const s = setup("owner:167"); sponsorRound(s); s.subject.suppressed = true;
    const attacker = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    attacker.printedDelta.military = 2 - (catalogMap().get(attacker.definitionId)!.printedAbilities.military ?? 0);
    const conflict = conflictFor(s.engine, s.subject.id, "military");
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.normalDamage).toBe(2);
  });

  it("Black Omega Fighters return Military damage in an Intrigue conflict, not nonexistent Intrigue", () => {
    const s = setup("owner:138"); sponsorRound(s);
    const attacker = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support"); attacker.printedDelta.military = 20;
    const conflict = conflictFor(s.engine, attacker.id, "intrigue");
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.neutralized).toBe(true); expect(attacker.normalDamage).toBe(2);
  });

  it.each(["support", "oppose"] as const)("Black Omega Fighters use Military to %s Intrigue and supply live strength", (role) => {
    const s = setup("owner:138"); sponsorRound(s);
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, "intrigue");
    must(chooseAction(s.engine, HUMAN, `${role}:${s.subject.id}:${conflict.id}`));
    const commitment = conflict.commitments.find((entry) => entry.instanceId === s.subject.id)!;
    expect([commitment.sourceAbility, commitment.asAbility]).toEqual(["military", "military"]);
    (s.engine as unknown as { scoreConflict(entry: typeof conflict): void }).scoreConflict(conflict);
    expect(role === "support" ? conflict.support : conflict.opposition).toBe(2);
  });

  it.each(["psi", "diplomacy", "blanked"])("Black Omega Fighters reject unsupported participation: %s", (mode) => {
    const s = setup("owner:138"); sponsorRound(s);
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, mode === "psi" ? "psi" : "intrigue");
    if (mode === "diplomacy") conflict.type = "diplomacy";
    if (mode === "blanked") s.subject.suppressed = true;
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    expect(s.subject.rotated).toBe(false);
  });

  it("pending sponsorship resumes from a snapshot with dynamic cost and identical paid influence", () => {
    const s = setup("owner:846"); injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    must(play(s.engine, HUMAN, s.sponsor.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(5);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.sponsor.id));
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(5); expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
  });
});
