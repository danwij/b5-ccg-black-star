import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";
import { attachmentCombatIds, attachmentCard, attachmentSetup, attachedRating, attackAttachment, neutralizedTeep, probeAttachmentCombat } from "./attachment-combat-fixtures";

describe("attachment combat / R1 Enhancements, Attacks, Teep; R2 Mark, Purge 1999-09-07", () => {
  for (const id of attachmentCombatIds) {
    it(`${id}: sponsorship and full printed behavior`, () => { probeAttachmentCombat(attachmentCard(id)); });
    it(`${id}: snapshot replay reproduces the complete combat or return outcome`, () => {
      const s = attachmentSetup(id); if (id === "owner:1276") neutralizedTeep(s);
      const snapshot = s.engine.snapshot();
      const run = () => id === "owner:1528" ? chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`) : attackAttachment(s).result;
      const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; };
      must(run()); const first = outcome(); s.engine.restore(snapshot);
      s.host = s.engine.state.instances[s.host.id]; s.subject = s.engine.state.instances[s.subject.id];
      must(run()); expect(outcome()).toEqual(first);
    });
    it(`${id}: source departure removes its effect or disallows its action`, () => {
      const s = attachmentSetup(id); s.subject.zone = "discard";
      if (id === "owner:1528") expect(chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`).ok).toBe(false);
      else if (id === "owner:1276") expect(attackAttachment(s).result.ok).toBe(false);
      else if (id === "owner:160") {
        expect(attachedRating(s, "diplomacy")).toBe(catalogMap().get(s.host.definitionId)!.printedAbilities.diplomacy ?? 0);
      } else { const { peer, result } = attackAttachment(s); must(result); expect(peer.normalDamage).toBe(4); }
    });
  }
  for (const id of ["owner:160", "owner:453", "owner:1059", "owner:1528"]) {
    it(`${id}: blanking removes text bonuses and actions`, () => {
      const s = attachmentSetup(id); s.subject.suppressed = true;
      if (id === "owner:1528") expect(chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`).ok).toBe(false);
      else if (id === "owner:160") expect(attachedRating(s, "diplomacy")).toBe(catalogMap().get(s.host.definitionId)!.printedAbilities.diplomacy ?? 0);
      else { const { peer, result } = attackAttachment(s); must(result); expect(peer.normalDamage).toBe(4); }
    });
    it(`${id}: target departure discards the attachment through the engine lifecycle`, () => {
      const s = attachmentSetup(id);
      (s.engine as unknown as { removeInstance(card: typeof s.host, zone: "discard"): void }).removeInstance(s.host, "discard");
      expect(s.subject.zone).toBe("discard");
    });
  }
  for (const id of ["owner:160", "owner:453", "owner:1059", "owner:1528"]) it(`${id}: wrong attachment type is rejected through the pending choice`, () => {
    const s = attachmentSetup(id); const wrong = cards(s.engine.state, HUMAN, id === "owner:453" || id === "owner:1528" ? "fixture.human.ambassador" : "fixture.human.cruiser")[0];
    s.engine.state.pending = { decisionId: "illegal-attachment", chooserSeat: s.actor, kind: "attach-enhancement", optional: false, visibility: "public", prompt: "Attach", publicPrompt: "Attach", options: [{ id: wrong.id, label: "Invalid type" }], min: 1, max: 1, resume: { flow: "attach-enhancement", instanceId: s.subject.id, openResponses: false } };
    const before = s.engine.snapshot(); expect(play(s.engine, s.actor, wrong.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(before.instances[s.subject.id].attachedTo);
    expect(s.engine.state.instances[wrong.id]).toEqual(before.instances[wrong.id]);
  });
  it("Sara: a rotated source cannot attack or apply its damage bonus", () => {
    const s = attachmentSetup("owner:1276"); s.subject.rotated = true;
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "support");
    const conflict = conflictFor(s.engine, peer.id); expect(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${peer.id}:${conflict.id}`).ok).toBe(false); expect(peer.normalDamage).toBe(0);
  });
  it("Energy Mines / Vree Scouts: the pulse precedes even first-strike damage", () => {
    const s = attachmentSetup("owner:453"); s.host.printedDelta.leadership = 30;
    const scout = injectCard(s.engine, HUMAN, attachmentCard("owner:1648"), "support"); scout.printedDelta.military = 6 - (attachmentCard("owner:1648").printedAbilities.military ?? 0);
    const conflict = conflictFor(s.engine, s.host.id, "military"); must(chooseAction(s.engine, HUMAN, `attack:${scout.id}:${s.host.id}:${conflict.id}`));
    expect(s.host.normalDamage).toBe(5); expect(scout.normalDamage).toBe(1);
  });
  it("Sara: old-turn, new-generation and foreign teeps supply no bonus", () => {
    for (const condition of ["old", "generation", "foreign"]) {
      const s = attachmentSetup("owner:1276"); const teep = neutralizedTeep(s);
      if (condition === "old") teep.neutralizedAtTurn = s.engine.state.turn - 1;
      if (condition === "generation") teep.entryGeneration += 1;
      if (condition === "foreign") teep.controllerSeat = NARN;
      const a = attackAttachment(s); must(a.result); expect(a.peer.normalDamage).toBe(4);
    }
  });
  it("Sara: blanking removes both the bonus and the extra severe damage", () => {
    const s = attachmentSetup("owner:1276"); neutralizedTeep(s); s.subject.suppressed = true;
    const a = attackAttachment(s); must(a.result); expect(a.peer.normalDamage).toBe(4);
    (s.engine as unknown as { markNeutralized(card: typeof s.subject): void }).markNeutralized(s.subject); expect(s.subject.severeDamage).toBe(0);
  });
  it("Book: printed Destiny belongs to the enhancement and follows its attachment", () => {
    const s = attachmentSetup("owner:160");
    const marks = (id: string) => (s.engine as unknown as { markTotal(card: typeof s.host, mark: "destiny"): number }).markTotal(s.engine.state.instances[id], "destiny");
    expect(marks(s.host.id)).toBe(1);
    const purger = injectCard(s.engine, NARN, attachmentCard("owner:160"), "discard");
    (s.engine as unknown as { applyOps(actor: string, source: typeof purger, ops: unknown[], targets: string[]): void }).applyOps(NARN, purger, [{ op: "purgeMark", mark: "destiny", amount: 1 }], [s.host.id]);
    expect(marks(s.host.id)).toBe(0); expect(s.subject.purgedPrintedMarks?.destiny ?? 0).toBe(0);
    s.subject.suppressed = true; expect(marks(s.host.id)).toBe(0);
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support"); s.subject.suppressed = false;
    (s.engine as unknown as { applyAttachEnhancement(actor: string, source: string, host: string, responses: boolean): void }).applyAttachEnhancement(NARN, s.subject.id, peer.id, false);
    expect(marks(s.host.id)).toBe(0); expect(marks(peer.id)).toBe(1);
  });
  for (const id of ["owner:160", "owner:453"]) it(`${id}: racial sponsor and host restrictions are enforced`, () => {
    const s = attachmentSetup(id); const wrong = cards(s.engine.state, HUMAN, id === "owner:160" ? "fixture.human.ambassador" : "fixture.human.cruiser")[0];
    expect((s.engine as unknown as { enhancementAttachmentLegal(source: typeof s.subject, host: typeof wrong): boolean }).enhancementAttachmentLegal(s.subject, wrong)).toBe(false);
    const e = startAction(); factionOf(e, HUMAN).race = "Narn"; factionOf(e, HUMAN).influenceRating = 50;
    const source = injectCard(e, HUMAN, attachmentCard(id), "hand");
    expect(chooseAction(e, HUMAN, `sponsor:${source.id}`).ok).toBe(false); expect(source.zone).toBe("hand");
  });
  it("Book: blanking and unblanking re-establishes its grant after a purge (R2 1999-08-25)", () => {
    const s = attachmentSetup("owner:160"); s.host.purgedAttachedMarks = { destiny: 1 };
    const marks = () => (s.engine as unknown as { markTotal(card: typeof s.host, mark: "destiny"): number }).markTotal(s.host, "destiny");
    expect(marks()).toBe(0);
    (s.engine as unknown as { applyOps(actor: string, source: typeof s.subject, ops: unknown[], targets: string[]): void }).applyOps(NARN, s.subject, [{ op: "blankText" }], [s.subject.id]);
    expect(marks()).toBe(0); s.subject.suppressed = false; expect(marks()).toBe(1);
    s.host.suppressed = true; expect(marks()).toBe(1);
  });
  for (const id of attachmentCombatIds) it(`${id}: non-event effects cannot be reversed by Not Meant to Be`, () => {
    const s = attachmentSetup(id);
    if (id === "owner:1528") must(chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`));
    else must(attackAttachment(s).result);
    const before = s.engine.snapshot();
    const reversal = injectCard(s.engine, s.actor, catalogMap().get("published.not-meant-to-be")!, "hand");
    expect(chooseAction(s.engine, s.actor, `play:${reversal.id}`).ok).toBe(false);
    expect(s.engine.state.eventPlays).toEqual(before.eventPlays);
    expect(s.engine.state.instances[s.subject.id]).toEqual(before.instances[s.subject.id]);
  });
  it("Book: faction purge spends the recipient's mark, not the pictured source", () => {
    const s = attachmentSetup("owner:160");
    const total = () => (s.engine as unknown as { factionMarkTotal(seat: ReturnType<typeof factionOf>, mark: "destiny"): number }).factionMarkTotal(factionOf(s.engine, NARN), "destiny");
    expect(total()).toBe(1);
    (s.engine as unknown as { applyOps(actor: string, source: typeof s.subject, ops: unknown[], targets: string[]): void }).applyOps(NARN, s.subject, [{ op: "purgeFactionMark", mark: "destiny", amount: 1 }], []);
    expect(total()).toBe(0); expect(s.host.purgedAttachedMarks?.destiny).toBe(1);
  });
  it("PPG: Weapon exclusivity rejects another Weapon target before attachment", () => {
    const s = attachmentSetup("owner:1059"); const other = injectCard(s.engine, NARN, attachmentCard("owner:1059"), "support");
    expect((s.engine as unknown as { enhancementAttachmentLegal(source: typeof other, host: typeof s.host): boolean }).enhancementAttachmentLegal(other, s.host)).toBe(false);
  });
  it("PPG: Strife counts on defense but the extra point applies only when attacking", () => {
    const s = attachmentSetup("owner:1059"); const { peer, result } = attackAttachment(s, true); must(result); expect(peer.normalDamage).toBe(6);
    const t = attachmentSetup("owner:1059"); const a = attackAttachment(t); must(a.result); expect(a.peer.normalDamage).toBe(7);
  });
  it("Third Squadron: host controller returns to the original owner's hand without rotating", () => {
    const s = attachmentSetup("owner:1528"); s.host.controllerSeat = HUMAN; s.host.rotated = true; s.host.neutralized = true; s.subject.rotated = true;
    expect(chooseAction(s.engine, NARN, `return-enhancement:${s.subject.id}`).ok).toBe(false);
    must(chooseAction(s.engine, HUMAN, `return-enhancement:${s.subject.id}`));
    const card = s.engine.state.instances[s.subject.id]; expect(card.zone).toBe("hand"); expect(card.ownerSeat).toBe(NARN); expect(card.controllerSeat).toBe(NARN); expect(card.faceDown).toBe(true);
  });
  it("Third Squadron: returning a damaged host's last Military bonus can neutralize the host", () => {
    const s = attachmentSetup("owner:1528"); s.host.normalDamage = attachedRating(s, "military") - 1;
    must(chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`)); expect(s.host.neutralized).toBe(true);
  });
  it("Energy Mines: defender's mine damages attacking fleet before its strength is calculated", () => {
    const s = attachmentSetup("owner:453"); const { peer, result } = attackAttachment(s, true); must(result);
    expect(peer.normalDamage).toBe(5); expect(s.host.normalDamage).toBe(5);
  });
  it("Energy Mines: a lethal mine pulse prevents the opponent's exchange", () => {
    const s = attachmentSetup("owner:453"); s.host.normalDamage = 0;
    const peer = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support"); peer.printedDelta.military = 1 - (catalogMap().get(peer.definitionId)!.printedAbilities.military ?? 0);
    const conflict = conflictFor(s.engine, peer.id, "military"); must(chooseAction(s.engine, s.actor, `attack:${s.host.id}:${peer.id}:${conflict.id}`));
    expect(peer.neutralized).toBe(true); expect(s.host.normalDamage).toBe(0);
  });
  it("Sara: bonus uses current in-play teeps with same-turn, same-generation history", () => {
    const s = attachmentSetup("owner:1276"); const teep = neutralizedTeep(s); teep.zone = "discard";
    const { peer, result } = attackAttachment(s); must(result); expect(peer.normalDamage).toBe(4);
    const t = attachmentSetup("owner:1276"); const healed = neutralizedTeep(t); healed.neutralized = false;
    const a = attackAttachment(t); must(a.result); expect(a.peer.normalDamage).toBe(6);
  });
  it("Sara: an actual attack neutralizes her and adds one severe damage", () => {
    const s = attachmentSetup("owner:1276"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "support");
    peer.printedDelta.psi = 4; const conflict = conflictFor(s.engine, s.subject.id, "psi");
    must(chooseAction(s.engine, NARN, `attack:${peer.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.neutralized).toBe(true); expect(s.subject.severeDamage).toBe(1);
    expect(s.subject.neutralizedAtTurn).toBe(s.engine.state.turn);
    expect(s.subject.neutralizedAtGeneration).toBe(s.subject.entryGeneration);
  });
  it("Sara: return damage receives no offensive bonus and neutralization adds exactly one severe", () => {
    const s = attachmentSetup("owner:1276"); neutralizedTeep(s); const a = attackAttachment(s, true); must(a.result); expect(a.peer.normalDamage).toBe(4);
    const t = attachmentSetup("owner:1276"); const before = t.subject.severeDamage;
    (t.engine as unknown as { markNeutralized(card: typeof t.subject): void }).markNeutralized(t.subject);
    expect(t.subject.severeDamage).toBe(before + 1);
    (t.engine as unknown as { markNeutralized(card: typeof t.subject): void }).markNeutralized(t.subject); expect(t.subject.severeDamage).toBe(before + 1);
  });
});
