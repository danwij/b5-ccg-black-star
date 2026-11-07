import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { sponsorshipPermissionIds, permissionCard, permissionSetup, sponsorOn, drawRequired, playOnSandra, probeSponsorshipPermission } from "./sponsorship-permission-fixtures";

describe("sponsorship permissions / R1 entry and draw; R2 Max 2000-08-22, Bester 1998-11-23", () => {
  for (const id of sponsorshipPermissionIds) {
    it(`${id}: real sponsorship and complete printed behavior`, () => { probeSponsorshipPermission(permissionCard(id)); });
    for (const state of ["blanked", "departed"]) it(`${id}: ${state} source removes its permission`, () => {
      const s = permissionSetup(id); if (state === "blanked") s.subject.suppressed = true; else s.subject.zone = "discard";
      if (id === "owner:127") { const before = Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length; drawRequired(s); expect(Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length - before).toBe(1); }
      else if (id === "owner:413") {
        const source = injectCard(s.engine, HUMAN, permissionCard("owner:1059"), "hand");
        const cost = (s.engine as unknown as { sponsorCost(seat: ReturnType<typeof factionOf>, definition: typeof s.definition, host: string): number }).sponsorCost(factionOf(s.engine, HUMAN), permissionCard("owner:1059"), s.subject.id); expect(cost).toBe(4); void source;
      } else if (id === "owner:1275") {
        const event = injectCard(s.engine, HUMAN, permissionCard("owner:924"), "hand");
        expect((s.engine as unknown as { eventInfluenceCost(actor: string, source: typeof event, target: string): number }).eventInfluenceCost(HUMAN, event, s.subject.id)).toBe(6);
      } else {
        const book = injectCard(s.engine, HUMAN, permissionCard("owner:160"), "hand");
        expect((s.engine as unknown as { enhancementSponsorLegal(source: typeof book, sponsor: typeof s.subject): boolean }).enhancementSponsorLegal(book, s.subject)).toBe(false);
      }
    });
    it(`${id}: snapshot replay reproduces its authoritative outcome`, () => {
      const s = permissionSetup(id); const snapshot = s.engine.snapshot();
      const run = () => { if (id === "owner:127") drawRequired(s); else if (id === "owner:413") sponsorOn(s, permissionCard("owner:1059")); else if (id === "owner:1275") playOnSandra(s); else sponsorOn(s, permissionCard("owner:160")); };
      const outcome = () => { const { receipts, ...state } = s.engine.snapshot(); return state; };
      run(); const first = outcome(); s.engine.restore(snapshot); s.subject = s.engine.state.instances[s.subject.id]; s.sponsor = s.engine.state.instances[s.sponsor.id]; run(); expect(outcome()).toEqual(first);
    });
  }
  it("Drigo: selecting him makes a four-cost enhancement affordable with two influence", () => {
    const s = permissionSetup("owner:413"); const seat = factionOf(s.engine, HUMAN); seat.influenceRating = 2; seat.appliedInfluence = 0;
    const result = sponsorOn(s, permissionCard("owner:1059")); expect(result.paid).toBe(2); expect(result.enhancement.attachedTo).toBe(s.subject.id);
  });
  it("Drigo: target-specific price is shown before spending and survives save/resume", () => {
    const s = permissionSetup("owner:413"); const source = injectCard(s.engine, HUMAN, permissionCard("owner:1059"), "hand");
    must(chooseAction(s.engine, HUMAN, `sponsor:${source.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("sponsor-enhancement-host");
    expect(s.engine.state.pending?.options.find(o => o.id === s.subject.id)?.label).toContain("2 influence");
    const snapshot = s.engine.snapshot(), before = factionOf(s.engine, HUMAN).appliedInfluence;
    must(play(s.engine, HUMAN, s.subject.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(2);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.subject.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(2);
  });
  it("Drigo: a host leaving before selection is rejected without paying or rotating", () => {
    const s = permissionSetup("owner:413"); const source = injectCard(s.engine, HUMAN, permissionCard("owner:1059"), "hand");
    must(chooseAction(s.engine, HUMAN, `sponsor:${source.id}`)); const before = factionOf(s.engine, HUMAN).appliedInfluence; s.subject.zone = "discard";
    expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before); expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);
  });
  it("Drigo: another controller does not receive the discount", () => {
    const s = permissionSetup("owner:413"); s.subject.controllerSeat = NARN;
    const result = sponsorOn(s, permissionCard("owner:1059")); expect(result.paid).toBe(4);
  });
  it("Sandra: own events have a zero minimum, foreign events retain their full cost", () => {
    const s = permissionSetup("owner:1275"); expect(playOnSandra(s, permissionCard("owner:924"), NARN).paid).toBe(6);
    const t = permissionSetup("owner:1275"); expect(playOnSandra(t, permissionCard("owner:26")).paid).toBe(0);
  });
  it("Sandra: Not Meant to Be pays the discounted actual cost and restores the marks", () => {
    const s = permissionSetup("owner:1275"); s.subject.marks.destiny = 2; playOnSandra(s); const original = s.engine.state.eventPlays.at(-1)!; expect(original.influencePaid).toBe(3);
    s.engine.state.lastChanceSequence[NARN] = -1; factionOf(s.engine, NARN).influenceRating = 30;
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand"); must(chooseAction(s.engine, NARN, `play:${reversal.id}`));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, NARN, original.id));
    expect(factionOf(s.engine, NARN).appliedInfluence).toBe(3); expect(s.subject.marks.destiny).toBe(2);
  });
  for (const id of ["owner:885", "owner:886"]) {
    it(`${id}: cannot sponsor while rotated, but still can receive racial enhancements`, () => {
      const s = permissionSetup(id); s.subject.rotated = true;
      const book = injectCard(s.engine, HUMAN, permissionCard("owner:160"), "hand");
      expect(chooseAction(s.engine, HUMAN, `sponsor:${book.id}`).ok).toBe(false);
      expect((s.engine as unknown as { enhancementAttachmentLegal(source: typeof book, host: typeof s.subject): boolean }).enhancementAttachmentLegal(book, s.subject)).toBe(true);
    });
    it(`${id}: racial permission does not bypass a Ranger trait requirement`, () => {
      const s = permissionSetup(id); const training = [...catalogMap().values()].find(card => card.name === "Advanced Training")!;
      const source = injectCard(s.engine, HUMAN, training, "hand");
      expect((s.engine as unknown as { enhancementAttachmentLegal(candidate: typeof source, host: typeof s.subject): boolean }).enhancementAttachmentLegal(source, s.subject)).toBe(false);
    });
  }
  it("Max: blanking after sponsorship does not discard an already legal racial enhancement", () => {
    const s = permissionSetup("owner:885"); const result = sponsorOn(s, permissionCard("owner:160")); s.subject.suppressed = true;
    expect(result.enhancement.attachedTo).toBe(s.subject.id); expect(result.enhancement.zone).toBe("support");
    expect((s.engine as unknown as { enhancementAttachmentLegal(candidate: typeof result.enhancement, host: typeof s.subject): boolean }).enhancementAttachmentLegal(result.enhancement, s.subject)).toBe(false);
  });
  it("Max: both printings share one card identity and personality while preserving printing ids", () => {
    const a = permissionCard("owner:885"), b = permissionCard("owner:886"); expect(a.identityKey).toBe(b.identityKey); expect(a.personalityKey).toBe(b.personalityKey); expect(a.printingIds).not.toEqual(b.printingIds);
    const s = permissionSetup(a.id); const duplicate = injectCard(s.engine, HUMAN, b, "hand"); expect(chooseAction(s.engine, HUMAN, `sponsor:${duplicate.id}`).ok).toBe(false);
  });
  it("Bester: promotion is prohibited and two cards are mandatory before any paid draw", () => {
    const s = permissionSetup("owner:127"); expect(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`).ok).toBe(false);
    const before = factionOf(s.engine, HUMAN).appliedInfluence; drawRequired(s); expect(s.engine.state.pending?.kind).toBe("buy"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before);
  });
  it("Drigo: losing the discount after target selection rechecks payment before spending", () => {
    const s = permissionSetup("owner:413"); const extra = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    const source = injectCard(s.engine, HUMAN, permissionCard("owner:1059"), "hand");
    const seat = factionOf(s.engine, HUMAN); seat.influenceRating = 2; seat.appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, `sponsor:${source.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-enhancement-host") must(play(s.engine, HUMAN, s.subject.id));
    expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick"); s.subject.suppressed = true;
    expect(play(s.engine, HUMAN, extra.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Bester: two replacement free-draw sources use a maximum rather than adding", () => {
    const s = permissionSetup("owner:127"); const peer = injectCard(s.engine, HUMAN, permissionCard("owner:127"), "support");
    const before = Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length;
    drawRequired(s); expect(Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length - before).toBe(2); void peer;
  });
  it("Bester: neutralized supporting Bester leaves in Draw cleanup before the free draw", () => {
    const s = permissionSetup("owner:127"); s.subject.neutralized = true;
    (s.engine as unknown as { beginDraw(): void }).beginDraw(); expect(s.subject.zone).toBe("discard");
  });
  it("Bester: an empty deck costs one Inner Circle discard for the unfulfilled mandatory draw (R1 Draw Step 3)", () => {
    const s = permissionSetup("owner:127"); for (const card of Object.values(s.engine.state.instances)) if (card.ownerSeat === HUMAN && card.zone === "deck") card.zone = "discard";
    const first = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    const second = injectCard(s.engine, HUMAN, catalogMap().get("fixture.narn.diplomat")!, "innerCircle");
    drawRequired(s); expect(s.engine.state.pending?.resume.remaining).toBe(2); must(play(s.engine, HUMAN, first.id));
    expect(s.engine.state.instances[first.id].zone).toBe("discard"); expect(s.engine.state.instances[second.id].zone).toBe("innerCircle");
    expect(s.engine.state.pending?.chooserSeat === HUMAN && s.engine.state.pending?.resume.flow === "forfeit-pick").toBe(false);
  });
  it("Bester: a missing second mandatory draw retains the exhaustion continuation", () => {
    const s = permissionSetup("owner:127"); const deck = Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "deck"); for (const card of deck.slice(1)) card.zone = "discard";
    const sacrifice = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.narn.diplomat")!, "innerCircle"); drawRequired(s);
    expect(s.engine.state.pending?.resume.flow).toBe("forfeit-pick"); expect(s.engine.state.pending?.resume.remaining).toBe(1);
    const snapshot = s.engine.snapshot(); must(play(s.engine, HUMAN, sacrifice.id)); expect(s.engine.state.instances[sacrifice.id].zone).toBe("discard");
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, sacrifice.id)); expect(s.engine.state.instances[sacrifice.id].zone).toBe("discard");
  });
});
