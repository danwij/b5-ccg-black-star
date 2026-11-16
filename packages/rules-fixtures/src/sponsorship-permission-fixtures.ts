import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const sponsorshipPermissionIds = ["owner:127", "owner:413", "owner:885", "owner:886", "owner:1275"];
export const permissionCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function permissionSetup(id: string) {
  const s = characterCountSetup(permissionCard(id)); s.subject.marks = {};
  if (id === "owner:885" || id === "owner:886") {
    s.sponsor.rotated = false; must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
    for (let i = 0; i < 10 && s.engine.state.pending && s.engine.state.pending.resume.flow !== "action"; i++) must(play(s.engine, s.engine.state.pending.chooserSeat, s.engine.state.pending.resume.flow === "sponsor-pick" ? s.sponsor.id : "decline"));
    expect(s.subject.zone).toBe("innerCircle");
  }
  s.sponsor.rotated = false; return s;
}
export function sponsorOn(s: ReturnType<typeof permissionSetup>, definition: CardDefinition, hostId = s.subject.id) {
  if (getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.requireLinkedLocation) {
    const location = [...catalogMap().values()].find(card => card.primaryType === "location" && card.coverageByRuleset["published-original-v1"] === "enabled")!; injectCard(s.engine, HUMAN, location, "support");
  }
  const enhancement = injectCard(s.engine, HUMAN, definition, "hand"); enhancement.marks = {};
  const before = factionOf(s.engine, HUMAN).appliedInfluence;
  must(chooseAction(s.engine, HUMAN, `sponsor:${enhancement.id}`));
  for (let i = 0; i < 20 && s.engine.state.pending && s.engine.state.pending.resume.flow !== "action"; i++) {
    const pending = s.engine.state.pending;
    must(play(s.engine, pending.chooserSeat, pending.resume.flow === "sponsor-pick" ? s.subject.zone === "innerCircle" ? s.subject.id : s.sponsor.id : pending.kind === "response" ? "decline" : hostId));
  }
  expect(enhancement.attachedTo).toBe(hostId);
  return { enhancement, paid: factionOf(s.engine, HUMAN).appliedInfluence - before };
}
export function drawRequired(s: ReturnType<typeof permissionSetup>) {
  s.engine.state.preferences[HUMAN] = { autoDeclineOptional: false };
  (s.engine as unknown as { beginDraw(): void }).beginDraw();
  must(play(s.engine, HUMAN, "none"));
}
export function playOnSandra(s: ReturnType<typeof permissionSetup>, definition = permissionCard("owner:924"), actor = HUMAN) {
  if (actor !== HUMAN) factionOf(s.engine, actor).influenceRating = 30;
  const event = injectCard(s.engine, actor, definition, "hand"); s.subject.marks.destiny = 2;
  const before = factionOf(s.engine, actor).appliedInfluence;
  must(chooseAction(s.engine, actor, `play:${event.id}`));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, actor, s.subject.id));
  return { event, paid: factionOf(s.engine, actor).appliedInfluence - before };
}
export function probeSponsorshipPermission(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = permissionSetup(definition.id);
  if (definition.id === "owner:127") {
    const before = Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length;
    drawRequired(s); expect(Object.values(s.engine.state.instances).filter(c => c.ownerSeat === HUMAN && c.zone === "hand").length - before).toBe(2);
  } else if (definition.id === "owner:1275") {
    if (counterpart) {
      const sample = injectCard(s.engine, HUMAN, counterpart, "hand");
      const cost = (s.engine as unknown as { eventInfluenceCost(actor: string, source: typeof sample, target: string): number }).eventInfluenceCost(HUMAN, sample, s.subject.id);
      expect(cost).toBe(Math.max(0, (getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.event?.influenceCost ?? 0) - 3));
      sample.zone = "discard";
    }
    expect(playOnSandra(s).paid).toBe(3);
  } else if (definition.id === "owner:413") {
    if (counterpart) {
      const sample = injectCard(s.engine, HUMAN, counterpart, "hand");
      const effect = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement;
      const legal = (s.engine as unknown as { enhancementAttachmentLegal(source: typeof sample, host: typeof s.subject): boolean }).enhancementAttachmentLegal(sample, s.subject);
      if (effect?.attachTo === "character" && legal) { sample.zone = "discard"; const outcome = sponsorOn(s, counterpart); expect(outcome.paid).toBe(Math.max(0, (counterpart.printedCost ?? 0) - 2)); return s; }
      sample.zone = "discard";
    }
    expect(sponsorOn(s, permissionCard("owner:1059")).paid).toBe(2);
  } else {
    if (counterpart) {
      const sample = injectCard(s.engine, HUMAN, counterpart, "hand");
      const allowed = (s.engine as unknown as { enhancementSponsorLegal(source: typeof sample, sponsor: typeof s.subject): boolean }).enhancementSponsorLegal(sample, s.subject);
      const ambassadorOnly=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.ambassadorOnlySponsor===true||getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.requireSponsorTrait==="Techno-mage";
      expect(allowed).toBe(!ambassadorOnly); // Printed ambassador-only requirements still apply to Max.
      if(counterpart.id==="owner:1510"){const paid=factionOf(s.engine,HUMAN).appliedInfluence;expect(chooseAction(s.engine,HUMAN,`sponsor:${sample.id}`).ok).toBe(false);expect(sample.zone).toBe("hand");expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(paid);}
      if(ambassadorOnly&&counterpart.id!=="owner:1510")expect(s.engine["sponsorshipSponsors"](factionOf(s.engine,HUMAN),sample).some(sponsor=>sponsor.id===s.subject.id)).toBe(false);
      sample.zone = "discard";
    }
    const outcome = sponsorOn(s, permissionCard("owner:160")); expect(outcome.paid).toBe(8); expect(s.subject.marks).toEqual({}); expect(definition.printedRace).toBe("Neutral");
  }
  return s;
}
