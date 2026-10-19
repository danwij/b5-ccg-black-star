import { describe, expect, it } from "vitest";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { locationActionIds, locationCard, locationSetup, enterLocation, useLocation, locationFleetRating, supportAmbassador, probeLocationAction } from "./location-action-fixtures";
const rating = (s: ReturnType<typeof locationSetup>, ability: "leadership" | "intrigue", target = s.peer) => currentAbility(s.engine.state, target, s.engine["deps"].catalog.get(target.definitionId)!, ability, s.engine["deps"].catalog);
describe("Location actions / R1 and dated Tolonius ruling", () => {
 it.each(locationActionIds)("%s complete legal command path", id => { probeLocationAction(locationCard(id)); });
 it.each(locationActionIds)("%s JSON replay preserves the next action", id => {
  const s = probeLocationAction(locationCard(id)), snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
  const run = () => must(chooseAction(s.engine, NARN, "pass")); run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
 });
 it.each(locationActionIds)("%s rejects unaffordable entry", id => { const s = locationSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand"); });
 it.each(["owner:120", "owner:214", "owner:677"])("%s rejects inactive and used sources", id => {
  for (const condition of ["blank", "gone", "rotated", "neutralized", "history"]) {
   const s = locationSetup(id); enterLocation(s); supportAmbassador(s);
   if (condition === "blank") s.subject.suppressed = true; if (condition === "gone") s.subject.zone = "discard"; if (condition === "rotated") s.subject.rotated = true; if (condition === "neutralized") s.subject.neutralized = true; if (condition === "history") s.subject.neutralizedAtTurn = s.engine.state.turn;
   expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
  }
 });
 it("Balus removes and bans its identity at neutralization, rather than leaving a capturable location", () => {
  const s = locationSetup("owner:120"); enterLocation(s); s.engine["addNormalDamage"](s.subject, 8); s.engine["checkNeutralization"](s.subject); expect(s.subject.zone).toBe("removed");
  const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); s.sponsor.rotated = false; expect(chooseAction(s.engine, HUMAN, "sponsor:" + copy.id).ok).toBe(false);
 });
 it("Balus blanking suppresses removal; restoring text removes an already neutralized Balus", () => {
  const s = locationSetup("owner:120"); enterLocation(s); s.subject.suppressed = true; s.engine["markNeutralized"](s.subject); expect(s.subject.zone).toBe("support"); s.subject.suppressed = false; must(chooseAction(s.engine, NARN, "pass")); expect(s.subject.zone).toBe("removed");
 });
 it("Balus draws through the ordinary deck pipeline without an event reversal ledger", () => { const s = probeLocationAction(locationCard("owner:120")); expect(s.engine.state.eventPlays).toHaveLength(0); expect(s.subject.rotated).toBe(true); });
 it("Beta accepts a foreign Centauri with current zero Leadership and refuses current nonzero Leadership", () => {
  const s = locationSetup("owner:214"); enterLocation(s); useLocation(s); expect(rating(s, "leadership")).toBe(3); expect(s.peer.controllerSeat).toBe(NARN);
  const t = locationSetup("owner:214"); enterLocation(t); t.peer.printedDelta.leadership = 1; expect(chooseAction(t.engine, HUMAN, "activate:" + t.subject.id).ok).toBe(false);
 });
 it("Beta rechecks the saved target entry before paying rotation", () => {
  const s = locationSetup("owner:214"); enterLocation(s); const other = injectCard(s.engine, NARN, s.peerDef, "support"); must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); expect(s.engine.state.pending?.resume.flow).toBe("activate-target"); s.engine["enterPlay"](s.peer, "support", NARN, "returnToPlay"); expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(other.id).not.toBe(s.peer.id);
 });
 it("Beta can sustain without its own +3 invalidating the zero-Leadership condition", () => {
  const s = probeLocationAction(locationCard("owner:214")); expect(s.engine["canSustainAbility"](s.subject)).toBe(true); s.engine["expireEndOfTurn"](); expect(rating(s, "leadership")).toBe(3); s.engine["stopSustainedAbility"](s.subject); expect(rating(s, "leadership")).toBe(0);
 });
 it.each(["blank", "gone", "recipient", "otherBonus"])("Beta sustain teardown: %s", condition => {
  const s = probeLocationAction(locationCard("owner:214")); if (condition === "blank") s.subject.suppressed = true; if (condition === "gone") s.engine["removeInstance"](s.subject, "discard"); if (condition === "recipient") s.engine["enterPlay"](s.peer, "support", NARN, "returnToPlay"); if (condition === "otherBonus") s.peer.printedDelta.leadership = 1;
  expect(s.engine["canSustainAbility"](s.subject)).toBe(false); s.engine["expireEndOfTurn"](); expect(rating(s, "leadership")).toBe(condition === "otherBonus" ? 1 : 0);
 });
 it.each(["none", "oppose", "leader", "resolved"])("Immolan requires actual current ambassador support: %s", condition => {
  const s = locationSetup("owner:677"); enterLocation(s); if (condition !== "none") { const c = supportAmbassador(s, condition === "resolved" ? "support" : condition as "oppose" | "leader"); if (condition === "resolved") c.status = "resolved"; } expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
 });
 it("Immolan fixes the recipient at use, survives support ending this turn, but cannot renew after it ends", () => {
  const s = probeLocationAction(locationCard("owner:677")); const boosted = rating(s, "intrigue", s.sponsor); expect(s.engine["canSustainAbility"](s.subject)).toBe(true); s.engine.state.conflicts = []; expect(rating(s, "intrigue", s.sponsor)).toBe(boosted); expect(s.engine["canSustainAbility"](s.subject)).toBe(false); s.engine["expireEndOfTurn"](); expect(rating(s, "intrigue", s.sponsor)).toBe(boosted - 3);
 });
 it.each(["blank", "gone", "foreign"])("Border World live defense aura teardown: %s", condition => {
  const s = probeLocationAction(locationCard("owner:162")); const boosted = locationFleetRating(s); if (condition === "blank") s.subject.suppressed = true; if (condition === "gone") s.engine["removeInstance"](s.subject, "discard"); if (condition === "foreign") s.subject.controllerSeat = NARN; expect(locationFleetRating(s)).toBe(boosted - 1);
 });
 it("Border World distinguishes faction defense, card defense, unrelated conflicts, and attack targets", () => {
  const s = locationSetup("owner:162"); enterLocation(s); const base = locationFleetRating(s), c = conflictFor(s.engine, s.fleet.id, "military"); expect(locationFleetRating(s)).toBe(base); c.targetCardId = s.sponsor.id; expect(locationFleetRating(s)).toBe(base + 1); c.targetCardId = s.peer.id; expect(locationFleetRating(s)).toBe(base); c.commitments = []; s.engine.state.attackContext = { attackerId: s.peer.id, targetId: s.fleet.id, conflictId: c.id }; expect(locationFleetRating(s)).toBe(base + 1); s.engine.state.attackContext = { attackerId: s.fleet.id, targetId: s.peer.id, conflictId: c.id }; expect(locationFleetRating(s)).toBe(base);
 });
 it("Border World passive text survives source rotation and neutralization, but only boosts controlled Minbari fleets", () => {
  const s = probeLocationAction(locationCard("owner:162")); const boosted = locationFleetRating(s); s.subject.rotated = true; s.subject.neutralized = true; expect(locationFleetRating(s)).toBe(boosted); s.fleet.controllerSeat = NARN; expect(locationFleetRating(s)).toBe(boosted - 1); s.fleet.controllerSeat = HUMAN; s.fleetDef.printedRace = "Human"; expect(locationFleetRating(s)).toBe(boosted - 1);
 });
 it("Border World loss rechecks damage that had been held below the neutralization threshold", () => {
  const s = probeLocationAction(locationCard("owner:162")); s.fleet.normalDamage = 6; expect(s.fleet.neutralized).toBe(false); s.engine["removeInstance"](s.subject, "discard"); must(chooseAction(s.engine, NARN, "pass")); expect(s.fleet.neutralized).toBe(true);
 });
 it("Tolonius halves before Research Station flat discounts, rounds up, and does not compound", () => {
  const s = locationSetup("owner:1546"); enterLocation(s); const candidate = { ...locationCard("owner:461"), printedCost: 7 }; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate)).toBe(4); injectCard(s.engine, HUMAN, s.definition, "support"); expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate)).toBe(4);
  const station = injectCard(s.engine, HUMAN, locationCard("owner:1237"), "support"); station.attachedTo = s.subject.id; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate)).toBe(3);
 });
 it.each(["blank", "gone", "foreign"])("Tolonius cost text teardown: %s", condition => {
  const s = locationSetup("owner:1546"); enterLocation(s); const candidate = { ...locationCard("owner:461"), printedCost: 7 }; if (condition === "blank") s.subject.suppressed = true; if (condition === "gone") s.engine["removeInstance"](s.subject, "discard"); if (condition === "foreign") s.subject.controllerSeat = NARN; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate)).toBe(7);
 });
 it("Tolonius applies only to enhancements and keeps passive cost text while rotated or neutralized", () => {
  const s = locationSetup("owner:1546"); enterLocation(s); s.subject.rotated = true; s.subject.neutralized = true; expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), locationCard("owner:461"))).toBe(Math.ceil(locationCard("owner:461").printedCost! / 2)); expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), s.definition)).toBe(s.definition.printedCost);
 });
 it.each(locationActionIds)("%s supplies Military only in opposition to its own location", id => {
  const s = locationSetup(id); enterLocation(s); const c = conflictFor(s.engine, s.fleet.id, "military"); c.targetFactionSeat = HUMAN; expect(s.engine["canParticipate"](s.subject, c, "oppose")).toBe(false); c.targetLocationId = s.subject.id; expect(s.engine["canParticipate"](s.subject, c, "support")).toBe(false); must(chooseAction(s.engine, HUMAN, "oppose:" + s.subject.id + ":" + c.id)); expect(s.subject.rotated).toBe(true); expect(c.commitments.some(entry => entry.instanceId === s.subject.id && entry.role === "oppose")).toBe(true);
 });
 it.each(["owner:214", "owner:677", "owner:1546", "owner:162"])("%s captured racial text grants no ability to a foreign captor", id => {
  const s = locationSetup(id); enterLocation(s); s.engine["transferControl"](s.subject, NARN, { asLocationCapture: true }); expect(s.subject.suppressed).toBe(true);
  if (id === "owner:214" || id === "owner:677") expect(chooseAction(s.engine, NARN, "activate:" + s.subject.id).ok).toBe(false);
  if (id === "owner:1546") expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), locationCard("owner:461"))).toBe(locationCard("owner:461").printedCost);
  if (id === "owner:162") { s.fleet.controllerSeat = NARN; const c = conflictFor(s.engine, s.fleet.id, "military"); c.targetFactionSeat = NARN; expect(locationFleetRating(s)).toBe(6); }
 });
 it("Border World adds Military during the real attack exchange without lingering after it", () => {
  const s = locationSetup("owner:162"); enterLocation(s); const attacker = injectCard(s.engine, NARN, { ...s.fleetDef, id: "fixture.location-attacker", identityKey: "fixture.location-attacker", printedRace: "Narn", printedAbilities: { military: 3 } }, "support"); s.engine["deps"].catalog.set(attacker.definitionId, { ...s.fleetDef, id: attacker.definitionId, identityKey: attacker.definitionId, printedRace: "Narn", printedAbilities: { military: 3 } });
  const c = conflictFor(s.engine, s.fleet.id, "military"); const base = locationFleetRating(s); must(chooseAction(s.engine, NARN, "attack:" + attacker.id + ":" + s.fleet.id + ":" + c.id)); expect(attacker.neutralized).toBe(true); expect(attacker.severeDamage).toBe(4); expect(s.fleet.normalDamage).toBe(3); expect(locationFleetRating(s)).toBe(base - 3);
 });
 it("Tolonius pays its reduced enhancement cost through sponsorship", () => {
  const s = locationSetup("owner:1546"); enterLocation(s); s.sponsor.rotated = false; const card = injectCard(s.engine, HUMAN, locationCard("owner:1237"), "hand"), before = factionOf(s.engine, HUMAN).appliedInfluence; must(chooseAction(s.engine, HUMAN, "sponsor:" + card.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); if (s.engine.state.pending?.resume.flow === "attach-enhancement") must(play(s.engine, HUMAN, s.subject.id)); expect(card.zone).toBe("support"); expect(card.attachedTo).toBe(s.subject.id); expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(2);
 });

 it.each(["owner:214", "owner:677"])("%s offers saved sustain and decline choices without stacking", id => {
  const s = probeLocationAction(locationCard(id)), target = id === "owner:677" ? s.sponsor : s.peer, ability = id === "owner:677" ? "intrigue" : "leadership", boosted = rating(s, ability, target); s.engine["expireEndOfTurn"](); s.engine["beginReady"](); expect(s.engine.state.pending?.options.some(o => o.id === "sustain:" + s.subject.id)).toBe(true); const snap = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, HUMAN, "sustain:" + s.subject.id)); expect(rating(s, ability, target)).toBe(boosted); expect(s.engine.state.instances[s.subject.id].rotated).toBe(true); s.engine.restore(snap); must(play(s.engine, HUMAN, "sustain:none")); expect(rating(s, ability, s.engine.state.instances[target.id])).toBe(boosted - 3); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
 });

 it.each(["gone", "foreign", "neutralized"])("Immolan rejects a stale ambassador commitment: %s", condition => {
  const s = locationSetup("owner:677"); enterLocation(s); supportAmbassador(s); if (condition === "gone") s.engine["removeInstance"](s.sponsor, "discard"); if (condition === "foreign") s.sponsor.controllerSeat = NARN; if (condition === "neutralized") s.sponsor.neutralized = true; expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
 });

});
