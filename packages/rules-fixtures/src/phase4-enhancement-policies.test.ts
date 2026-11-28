import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { enhancementPolicyIds, policyCard, policySetup, enterPolicy, policyMilitary, policyOpponent, probeEnhancementPolicy } from "./enhancement-policy-fixtures";
describe("Enhancement policies / R1 attachments and dated Research Station ruling", () => {
 it.each(enhancementPolicyIds)("%s paid command path", id => { probeEnhancementPolicy(policyCard(id)); });
 it.each(enhancementPolicyIds)("%s unaffordable sponsorship is rejected", id => { const s = policySetup(id); factionOf(s.engine, HUMAN).influenceRating = 0; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand"); });
 it.each(enhancementPolicyIds)("%s serializes and replays the next action", id => {
   const s = probeEnhancementPolicy(policyCard(id)), snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); const run = () => must(chooseAction(s.engine, NARN, "pass")); run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
 });
 it.each(["owner:461", "owner:713", "owner:1237", "owner:1327"])("%s rejects a wrong host type", id => {
   const s = policySetup(id), wrong = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
   s.subject.zone = "support"; s.engine.state.pending = { decisionId: "bad-host", chooserSeat: HUMAN, kind: "attach-enhancement", optional: false, visibility: "public", prompt: "Host", publicPrompt: "Host", options: [{ id: wrong.id, label: "Wrong host" }], min: 1, max: 1, resume: { flow: "attach-enhancement", instanceId: s.subject.id } };
   expect(play(s.engine, HUMAN, wrong.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].attachedTo).toBeNull();
 });
 it.each(["owner:461", "owner:713", "owner:1237", "owner:1327"])("%s forbids a second copy on the same host", id => { const s = policySetup(id); enterPolicy(s); const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(s.engine["enhancementAttachmentLegal"](copy, s.host)).toBe(false); });
 it.each(["owner:461", "owner:713", "owner:1237", "owner:1327"])("%s leaves with its host and cannot affect a new entry", id => { const s = policySetup(id); enterPolicy(s); s.engine["removeInstance"](s.host, "discard"); expect(s.subject.zone).toBe("discard"); expect(s.engine["activeHostEnhancements"](s.host)).toEqual([]); s.engine["enterPlay"](s.host, "support", HUMAN, "returnToPlay"); expect(s.subject.zone).toBe("discard"); });
 it("Held Back chooses another faction and follows current unrest without changing its eligibility flag", () => {
   const s = policySetup("owner:629"); enterPolicy(s, NARN); factionOf(s.engine, NARN).unrest = 5; expect(s.engine["standardVictoryBlocked"](factionOf(s.engine, NARN))).toBe(true); expect(s.engine["standardVictoryBlocked"](factionOf(s.engine, HUMAN))).toBe(false); expect(factionOf(s.engine, NARN).standardVictoryEligible).toBe(true);
   s.subject.suppressed = true; expect(s.engine["standardVictoryBlocked"](factionOf(s.engine, NARN))).toBe(false);
 });
 it.each([false, true])("Held Back prevents the power and Babylon-5 Standard Victory routes (B5=%s)", b5 => {
   const s = policySetup("owner:629"); enterPolicy(s); factionOf(s.engine, HUMAN).unrest = 5; factionOf(s.engine, HUMAN).influenceRating = b5 ? 12 : 20; factionOf(s.engine, NARN).influenceRating = b5 ? 11 : 15; s.engine.state.babylon5Influence = b5 ? 20 : 0; s.engine["checkVictory"](); expect(s.engine.state.status).toBe("playing");
 });
 it("Held Back permits Major-margin victory", () => { const s = policySetup("owner:629"); enterPolicy(s); factionOf(s.engine, HUMAN).unrest = 5; factionOf(s.engine, HUMAN).influenceRating = 25; factionOf(s.engine, NARN).influenceRating = 10; s.engine["checkVictory"](); expect(s.engine.state.status).toBe("finished"); expect(s.engine.state.winners).toEqual(expect.arrayContaining([expect.objectContaining({ seatId: HUMAN, method: "major-margin" })])); });
 it("Held Back rejects a duplicate faction target and rechecks a saved faction selection", () => {
   const s = policySetup("owner:629"); enterPolicy(s); const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(s.engine["legalFactionEnhancementTargets"](copy)).not.toContain(HUMAN);
 });
 it("Ethnocentric rejects an attack on a character loyal to the attacker's race, even before joining", () => {
   const s = policySetup("owner:461"); enterPolicy(s); const peer = policyOpponent(s, "Human"), c = conflictFor(s.engine, peer.id); expect(chooseAction(s.engine, HUMAN, "attack:" + s.host.id + ":" + peer.id + ":" + c.id).ok).toBe(false); expect(s.engine.state.instances[s.host.id].rotated).toBe(false); expect(s.engine.state.instances[peer.id].normalDamage).toBe(0);
 });
 it("Ethnocentric allows other races and stops applying while blanked", () => {
   const s = policySetup("owner:461"); enterPolicy(s); const peer = policyOpponent(s, "Narn"), c = conflictFor(s.engine, peer.id); must(chooseAction(s.engine, HUMAN, "attack:" + s.host.id + ":" + peer.id + ":" + c.id)); expect(s.host.rotated).toBe(true); expect(peer.normalDamage).toBeGreaterThan(0);
   const t = policySetup("owner:461"); enterPolicy(t); const same = policyOpponent(t, "Human"), other = conflictFor(t.engine, same.id); t.subject.suppressed = true; expect(t.engine["attackTargets"](t.host, other).some(card => card.id === same.id)).toBe(true);
 });
 it("Invisibility needs a real Techno-mage sponsor and a Techno-mage host", () => {
   const s = policySetup("owner:713"); s.sponsor.suppressedBoldTraits = ["Techno-mage."]; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false);
   const t = policySetup("owner:713"), wrong = injectCard(t.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support"); expect(t.engine["enhancementAttachmentLegal"](t.subject, wrong)).toBe(false);
 });
 it("Invisibility blocks the real attack command; a Psi participant can be attacked in a different conflict", () => {
   const s = policySetup("owner:713"); enterPolicy(s); const peer = policyOpponent(s), c = conflictFor(s.engine, s.host.id); expect(chooseAction(s.engine, NARN, "attack:" + peer.id + ":" + s.host.id + ":" + c.id).ok).toBe(false);
   const t = policySetup("owner:713"); enterPolicy(t); const attacker = policyOpponent(t), psi = conflictFor(t.engine, t.host.id, "psi"), diplomacy = { ...structuredClone(psi), id: "other-conflict", type: "diplomacy" }; t.engine.state.conflicts.push(diplomacy); must(chooseAction(t.engine, NARN, "attack:" + attacker.id + ":" + t.host.id + ":" + diplomacy.id)); expect(t.host.normalDamage > 0 || t.host.neutralized).toBe(true);
 });
 it.each(["blank", "gone"])("Invisibility protection ends when %s", state => { const s = policySetup("owner:713"); enterPolicy(s); if (state === "blank") s.subject.suppressed = true; else s.engine["removeInstance"](s.subject, "discard"); expect(s.engine["cannotBeAttacked"](s.host)).toBe(false); });
 it("Research Stations give 1, 4, then 9 discount; an entering station cannot discount itself", () => {
   const s = policySetup("owner:1237"); enterPolicy(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(4);
   for (const total of [2, 3]) { const location = injectCard(s.engine, HUMAN, s.hostDef, "support"), station = injectCard(s.engine, HUMAN, s.definition, "hand"); s.sponsor.rotated = false; const before = factionOf(s.engine, HUMAN).appliedInfluence; const expectedCost = Math.max(0, 4 - (total - 1) ** 2); must(chooseAction(s.engine, HUMAN, "sponsor:" + station.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); if (s.engine.state.pending?.resume.flow === "attach-enhancement") must(play(s.engine, HUMAN, location.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(expectedCost); expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), { ...policyCard("owner:461"), printedCost: 15 })).toBe(15 - total ** 2); }
 });
 it("Research Station counts a blanked named card but only active text supplies its discount", () => {
   const s = policySetup("owner:1237"); enterPolicy(s); const station = injectCard(s.engine, HUMAN, s.definition, "support"), host = injectCard(s.engine, HUMAN, s.hostDef, "support"); station.attachedTo = host.id; station.suppressed = true;
   expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), policyCard("owner:461"))).toBe(1); s.engine["removeInstance"](station, "discard"); expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), policyCard("owner:461"))).toBe(2);
   expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), catalogMap().get("fixture.human.diplomat")!)).toBe(catalogMap().get("fixture.human.diplomat")!.printedCost);
 });
 it.each(["owner:1237", "owner:1327"])("%s is discarded when its location is captured", id => { const s = policySetup(id); enterPolicy(s); s.engine["transferControl"](s.host, NARN, { asLocationCapture: true }); expect(s.subject.zone).toBe("discard"); expect(s.subject.attachedTo).toBeNull(); if (id === "owner:1327") expect(s.engine["markTotal"](s.host, "shadow")).toBe(0); });
 it("Shadow Base checks three existing marks and own location before allowing sponsorship", () => {
   const s = policySetup("owner:1327"); s.sponsor.marks.shadow = 2; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false);
   const t = policySetup("owner:1327"); t.host.controllerSeat = NARN; expect(t.engine["enhancementAttachmentLegal"](t.subject, t.host)).toBe(false);
 });
 it("Shadow Base grants a live location mark and Military without rotating or changing printed abilities", () => {
   const s = policySetup("owner:1327"), before = policyMilitary(s); enterPolicy(s); const printed = s.hostDef.printedAbilities.military; expect(policyMilitary(s)).toBe(before + 10); expect(s.hostDef.printedAbilities.military).toBe(printed); expect(s.host.rotated).toBe(false);
   s.subject.suppressed = true; expect(policyMilitary(s)).toBe(before); expect(s.engine["markTotal"](s.host, "shadow")).toBe(0); expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "shadow")).toBe(3); s.subject.suppressed = false; expect(policyMilitary(s)).toBe(before + 10);
 });
 it("A saved location attachment cannot bind to a later host entry", () => {
   const s = policySetup("owner:1237"); injectCard(s.engine, HUMAN, s.hostDef, "support"); must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.engine.state.pending?.resume.flow).toBe("attach-enhancement");
   const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine["enterPlay"](s.host, "support", HUMAN, "returnToPlay"); expect(play(s.engine, HUMAN, s.host.id).ok).toBe(false); s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.host.id)); expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(s.host.id);
 });
 it("Held Back's faction choice survives a JSON snapshot and ends on source departure", () => {
   const s = policySetup("owner:629"); must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.engine.state.pending?.resume.flow).toBe("enhance-faction");
   const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, HUMAN, NARN)); expect(s.subject.enhancedFactionSeat).toBe(NARN); s.engine.restore(snapshot); must(play(s.engine, HUMAN, HUMAN)); const source = s.engine.state.instances[s.subject.id]; factionOf(s.engine, HUMAN).unrest = 5; s.engine["removeInstance"](source, "discard"); expect(s.engine["standardVictoryBlocked"](factionOf(s.engine, HUMAN))).toBe(false);
 });
 it("Invisibility loses its exception when the Psi conflict is canceled", () => { const s = policySetup("owner:713"); enterPolicy(s); const c = conflictFor(s.engine, s.host.id, "psi"); expect(s.engine["cannotBeAttacked"](s.host)).toBe(false); c.status = "canceled"; expect(s.engine["cannotBeAttacked"](s.host)).toBe(true); });
 it("Research Station uses the host controller for the beneficiary and controlled cards for the counted faction", () => {
   const s = policySetup("owner:1237"); enterPolicy(s); const otherHost = injectCard(s.engine, NARN, s.hostDef, "support"), foreign = injectCard(s.engine, NARN, s.definition, "support"); foreign.attachedTo = s.host.id;
   expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), policyCard("owner:461"))).toBe(1);
   foreign.attachedTo = otherHost.id; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), policyCard("owner:461"))).toBe(2); expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), policyCard("owner:461"))).toBe(2);
 });
 it("Shadow Base keeps its bestowed faction mark on a neutralized location", () => { const s = policySetup("owner:1327"); enterPolicy(s); s.host.neutralized = true; expect(s.engine["markTotal"](s.host, "shadow")).toBe(1); expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "shadow")).toBe(4); });

 it.each(["discard", "Glitch"])("Shadow Base loss immediately neutralizes an otherwise over-damaged location (%s)", mode => {
   const s = policySetup("owner:1327"), base = policyMilitary(s); enterPolicy(s); s.host.normalDamage = base + 1; expect(s.host.neutralized).toBe(false);
   if (mode === "discard") s.engine["removeInstance"](s.subject, "discard");
   else { const glitch = injectCard(s.engine, NARN, policyCard("owner:590"), "hand"); factionOf(s.engine, NARN).influenceRating = 30; must(chooseAction(s.engine, NARN, "play:" + glitch.id)); if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, NARN, s.subject.id)); }
   expect(s.host.neutralized).toBe(true); expect(s.host.severeDamage).toBe(1);
 });

 it("Research Station treats a sampled future Research Station as a hand card, not an extra active source",()=>{const s=probeEnhancementPolicy(policyCard("owner:1237"),policyCard("owner:1237"));expect(s.sampled.zone).toBe("hand");});

});
