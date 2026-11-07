import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { agendaEconomyIds, agendaCard, agendaSetup, sponsorAgenda, agendaPeer, agendaPower, probeAgendaEconomy } from "./agenda-economy-fixtures";
const fleetDef = () => [...catalogMap().values()].find(card => card.primaryType === "fleet" && card.printedRace === "Human" && card.printedCost !== null)!;
describe("Agenda economy / R1 pp16-17, R2 19 May 2000 and Support of the Mighty 8 March 1999", () => {
 it.each(agendaEconomyIds)("%s complete legal behavior", id => { probeAgendaEconomy(agendaCard(id)); });
 it.each(agendaEconomyIds)("%s JSON snapshot resumes identically", id => {
  const s = probeAgendaEconomy(agendaCard(id)), snap = JSON.parse(JSON.stringify(s.engine.snapshot()));
  const run = () => { must(chooseAction(s.engine, NARN, "pass")); const { receipts, ...rest } = s.engine.snapshot(); return rest; };
  const first = run(); s.engine.restore(snap); expect(run()).toEqual(first);
 });
 it.each(agendaEconomyIds)("%s replacement requires a ready IC and removes the prior agenda", id => {
  const s = agendaSetup(id), old = injectCard(s.engine, HUMAN, agendaCard(id === "owner:861" ? "owner:902" : "owner:861"), "agenda"); s.sponsor.rotated = true;
  for (const card of Object.values(s.engine.state.instances)) if (card.controllerSeat === HUMAN && card.zone === "innerCircle") card.rotated = true;
  expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false);
  s.engine.state.instances[s.sponsor.id].rotated = false; sponsorAgenda(s); expect(s.engine.state.instances[old.id].zone).toBe("removed"); expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(true); expect(Object.values(s.engine.state.instances).filter(card => card.controllerSeat === HUMAN && card.zone === "agenda")).toHaveLength(1);
 });
 it.each(agendaEconomyIds.slice(0,4))("%s first entry does not rotate any character", id => { const s = agendaSetup(id); s.sponsor.rotated = true; sponsorAgenda(s); expect(s.sponsor.rotated).toBe(true); });
 it("Support of the Mighty needs an IC sponsor on first entry", () => { const s = agendaSetup("owner:1430"); for (const card of Object.values(s.engine.state.instances)) if (card.controllerSeat === HUMAN && card.zone === "innerCircle") card.rotated = true; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); });
 it("Build Infrastructure pays full racial character cost and promotes without rotating IC", () => {
  const s = agendaSetup("owner:176"); sponsorAgenda(s); s.sponsor.rotated = true; const peer = agendaPeer(s); peer.zone = "hand"; const before = s.seat.appliedInfluence;
  must(chooseAction(s.engine, HUMAN, "sponsor:" + peer.id)); expect(s.seat.appliedInfluence - before).toBe(6); expect(peer.zone).toBe("support"); expect(s.sponsor.rotated).toBe(true);
  const cost = s.engine["promotionCost"](s.seat, peer), paid = s.seat.appliedInfluence; must(chooseAction(s.engine, HUMAN, "promote:" + peer.id)); expect(peer.zone).toBe("innerCircle"); expect(s.seat.appliedInfluence - paid).toBe(cost); expect(s.sponsor.rotated).toBe(true);
 });
 it("Build Infrastructure cannot promote a rotated recipient or bypass Drakh entry", () => {
  const s = agendaSetup("owner:176"); sponsorAgenda(s); const peer = agendaPeer(s); peer.rotated = true; expect(chooseAction(s.engine, HUMAN, "promote:" + peer.id).ok).toBe(false);
  const def = { ...s.engine["deps"].catalog.get(peer.definitionId)!, id: "fixture.agenda-drakh", identityKey: "fixture.agenda-drakh", subtypes: ["Drakh"] }; s.engine["deps"].catalog.set(def.id, def); const drakh = injectCard(s.engine, HUMAN, def, "hand"); expect(chooseAction(s.engine, HUMAN, "sponsor:" + drakh.id).ok).toBe(false);
 });
 it.each(["blank", "hidden", "gone"])("Build Infrastructure permission ends with %s", condition => {
  const s = agendaSetup("owner:176"); sponsorAgenda(s); for (const card of Object.values(s.engine.state.instances)) if (card.controllerSeat === HUMAN && card.zone === "innerCircle") card.rotated = true;
  if (condition === "blank") s.subject.suppressed = true; else if (condition === "hidden") s.subject.faceDown = true; else s.engine["removeInstance"](s.subject, "discard");
  const peer = agendaPeer(s); peer.zone = "hand"; expect(chooseAction(s.engine, HUMAN, "sponsor:" + peer.id).ok).toBe(false);
 });
 it("Military Buildup counts even neutralized fleets and allows a new discount after the last leaves", () => {
  const s = agendaSetup("owner:902"); sponsorAgenda(s); const def = fleetDef(), baseline = def.printedCost!, cost = s.engine["sponsorCost"](s.seat, def); expect(cost).toBe(Math.max(0, baseline - 4));
  const fleet = injectCard(s.engine, HUMAN, def, "support"); fleet.neutralized = true; expect(s.engine["sponsorCost"](s.seat, def)).toBe(baseline); s.engine["removeInstance"](fleet, "discard"); expect(s.engine["sponsorCost"](s.seat, def)).toBe(cost);
  const hand = injectCard(s.engine, HUMAN, def, "hand"), before = s.seat.appliedInfluence; must(chooseAction(s.engine, HUMAN, "sponsor:" + hand.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.seat.appliedInfluence - before).toBe(cost);
 });
 it("Muster Support includes IC and neutralized characters, checks before entry, and affects promotion", () => {
  const s = agendaSetup("owner:951"); sponsorAgenda(s); const peer = agendaPeer(s); const def = s.engine["deps"].catalog.get(peer.definitionId)!;
  while (Object.values(s.engine.state.instances).filter(card => card.controllerSeat === HUMAN && ["support", "innerCircle"].includes(card.zone) && s.engine["deps"].catalog.get(card.definitionId)?.primaryType === "character").length < 4) agendaPeer(s).neutralized = true;
  expect(s.engine["sponsorCost"](s.seat, def)).toBe(4); peer.zone = "hand"; const added = agendaPeer(s); expect(s.engine["sponsorCost"](s.seat, def)).toBe(4);
  must(chooseAction(s.engine, HUMAN, "sponsor:" + peer.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.engine["sponsorCost"](s.seat, def)).toBe(6);
  s.subject.suppressed = true; const full = s.engine["promotionCost"](s.seat, peer); s.subject.suppressed = false; expect(s.engine["promotionCost"](s.seat, peer)).toBe(full); added.zone = "discard"; expect(s.engine["promotionCost"](s.seat, peer)).toBe(full - 2);
 });
 it("Mighty power counts each ready current-six character once and follows damage, modifiers and control", () => {
  const s = agendaSetup("owner:1430"); sponsorAgenda(s); const peer = agendaPeer(s), base = agendaPower(s); peer.normalDamage = 1; expect(agendaPower(s)).toBe(base - 1); peer.printedDelta.diplomacy = 1; expect(agendaPower(s)).toBe(base); peer.rotated = true; expect(agendaPower(s)).toBe(base - 1); peer.rotated = false; peer.controllerSeat = NARN; expect(agendaPower(s)).toBe(base - 1); peer.controllerSeat = HUMAN; peer.neutralized = true; expect(agendaPower(s)).toBe(base - 1); peer.neutralized = false; s.subject.suppressed = true; expect(agendaPower(s)).toBe(s.seat.influenceRating + s.seat.powerBonus);
 });
 it("Mighty sponsorship discount is not a promotion discount or granted to an ability five", () => {
  const s = agendaSetup("owner:1430"); sponsorAgenda(s); const peer = agendaPeer(s,5), def = s.engine["deps"].catalog.get(peer.definitionId)!; expect(s.engine["sponsorCost"](s.seat,def)).toBe(6); s.subject.suppressed = true; const full = s.engine["promotionCost"](s.seat,peer); s.subject.suppressed = false; expect(s.engine["promotionCost"](s.seat,peer)).toBe(full);
 });
 it("Managed Growth saves the private hand decision and cycles the bottom after drawing the top", () => {
  const s = agendaSetup("owner:861"); sponsorAgenda(s); const peer = agendaPeer(s); peer.zone = "hand"; const top = injectCard(s.engine, HUMAN, fleetDef(), "deck"); s.engine.state.deckOrder[HUMAN] = [top.id];
  must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); const snap = JSON.parse(JSON.stringify(s.engine.snapshot()));
  const run = () => { must(play(s.engine, HUMAN, peer.id)); const { receipts, ...state } = s.engine.snapshot(); return state; }; const first = run(); s.engine.restore(snap); expect(run()).toEqual(first); expect(s.engine.state.instances[peer.id].zone).toBe("deck"); expect(s.engine.state.instances[top.id].zone).toBe("hand");
 });
 it.each(["source-left", "source-reentered", "hand-left", "hand-reentered", "wrong-seat", "blank"])("Managed Growth rejects stale or illegal decision: %s", condition => {
  const s = agendaSetup("owner:861"); sponsorAgenda(s); const peer = agendaPeer(s); peer.zone = "hand"; must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id));
  if (condition === "source-left") s.engine["removeInstance"](s.subject,"discard"); if (condition === "source-reentered") s.subject.entryGeneration++;
  if (condition === "hand-left") peer.zone = "discard"; if (condition === "hand-reentered") peer.entryGeneration++; if (condition === "blank") s.subject.suppressed = true;
  const result = condition === "wrong-seat" ? command(s.engine,NARN,"submitChoice",{decisionId:s.engine.state.pending!.decisionId, optionIds:[peer.id]}) : play(s.engine,HUMAN,peer.id);
  expect(result.ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
 });
 it("Managed Growth can redraw the only card after bottoming it into an empty deck", () => {
  const s = agendaSetup("owner:861"); sponsorAgenda(s); const peer = agendaPeer(s); peer.zone = "hand"; s.engine.state.deckOrder[HUMAN] = []; const key = peer.secretKey;
  must(chooseAction(s.engine,HUMAN,"activate:" + s.subject.id)); must(play(s.engine,HUMAN,peer.id)); expect(peer.zone).toBe("hand"); expect(peer.secretKey).not.toBe(key); expect(s.subject.rotated).toBe(true); expect(s.engine.state.deckOrder[HUMAN]).toEqual([]);
 });
 it("Replacing a Multiple agenda permits another copy, but a Limited agenda identity stays banned", () => {
  const s = agendaSetup("owner:861"), prior = injectCard(s.engine,HUMAN,agendaCard("owner:902"),"agenda"); sponsorAgenda(s); expect(s.engine.state.instances[prior.id].zone).toBe("removed");
  const copy = injectCard(s.engine,HUMAN,agendaCard("owner:902"),"hand"); s.sponsor.rotated=false; expect(s.engine["canSponsor"](s.seat,copy)).toBe(true);
  const limited = { ...agendaCard("owner:951"), id:"fixture.agenda-limited", identityKey:"fixture.agenda-limited", identityClass:"limited" as const }; s.engine["deps"].catalog.set(limited.id,limited); s.engine["removeInstance"](s.subject,"discard"); injectCard(s.engine,HUMAN,limited,"agenda");
  must(chooseAction(s.engine,HUMAN,"sponsor:" + copy.id)); if(s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine,HUMAN,s.sponsor.id)); expect(s.engine.state.bannedIdentityKeys).toContain(limited.identityKey);
 });
 it("A normal agenda cannot replace a Major agenda", () => { const s = agendaSetup("owner:861"); injectCard(s.engine,HUMAN,catalogMap().get("fixture.agenda.hidden-major")!,"agenda"); expect(chooseAction(s.engine,HUMAN,"sponsor:" + s.subject.id).ok).toBe(false); });
 it("Managed Growth keeps hand choices and the bottom card private from the opponent", () => {
  const s = agendaSetup("owner:861"); sponsorAgenda(s); const peer=agendaPeer(s); peer.zone="hand"; must(chooseAction(s.engine,HUMAN,"activate:" + s.subject.id));
  const own=JSON.stringify(s.engine.project(HUMAN)), other=JSON.stringify(s.engine.project(NARN)); expect(own).toContain(s.engine["deps"].catalog.get(peer.definitionId)!.name); expect(other).not.toContain(peer.id); expect(other).not.toContain(peer.secretKey);
  must(play(s.engine,HUMAN,peer.id)); expect(JSON.stringify(s.engine.project(NARN))).not.toContain(peer.id);
 });
 it("Removing a discount source does not retroactively charge a completed sponsorship", () => {
  const s=agendaSetup("owner:951"); sponsorAgenda(s); const peer=agendaPeer(s); peer.zone="hand"; const paid=s.seat.appliedInfluence;
  must(chooseAction(s.engine,HUMAN,"sponsor:"+peer.id)); if(s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine,HUMAN,s.sponsor.id)); expect(s.seat.appliedInfluence-paid).toBe(4); const after=s.seat.appliedInfluence; s.engine["removeInstance"](s.subject,"discard"); expect(s.seat.appliedInfluence).toBe(after);
 });

 it("Mighty sponsorship pays its discount and rejects insufficient influence before rotation", () => {
  const s=agendaSetup("owner:1430"); sponsorAgenda(s); s.sponsor.rotated=false; const peer=agendaPeer(s); peer.zone="hand"; s.seat.influenceRating=3; s.seat.appliedInfluence=0;
  expect(chooseAction(s.engine,HUMAN,"sponsor:"+peer.id).ok).toBe(false); expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);
  const seat=factionOf(s.engine,HUMAN); seat.influenceRating=4; must(chooseAction(s.engine,HUMAN,"sponsor:"+peer.id)); if(s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine,HUMAN,s.sponsor.id)); expect(seat.appliedInfluence).toBe(4); expect(s.engine.state.instances[peer.id].zone).toBe("support");
 });
 it("Mighty counts an ongoing ability bonus and loses it with its source", () => {
  const s=agendaSetup("owner:1430"); sponsorAgenda(s); const peer=agendaPeer(s,5), before=agendaPower(s), source=agendaPeer(s,1);
  peer.continuous.push({ability:"diplomacy",amount:1,until:"whileSourceInPlay",sourceId:source.id,sourceGeneration:source.entryGeneration,createsPsi:false}); expect(agendaPower(s)).toBe(before+1); s.engine["removeInstance"](source,"discard"); expect(agendaPower(s)).toBe(before);
 });
 it("Managed Growth cannot act twice while rotated or act with no hand cards", () => {
  const s=probeAgendaEconomy(agendaCard("owner:861")); expect(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id).ok).toBe(false);
  s.engine.state.instances[s.subject.id].rotated=false; for(const card of Object.values(s.engine.state.instances)) if(card.ownerSeat === HUMAN && card.zone === "hand") card.zone="discard";
  expect(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id).ok).toBe(false);
 });
});
