import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const locationActionIds = ["owner:120", "owner:162", "owner:214", "owner:677", "owner:1546"];
export const locationCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function locationSetup(id: string, counterpart?: CardDefinition) {
 const engine = startAction(), definition = locationCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 60; seat.appliedInfluence = 0; seat.race = definition.printedRace === "Neutral" ? "Human" : definition.printedRace!;
 const sponsor = engine.state.instances[seat.ambassadorInstanceId!], subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
 const peerDef: CardDefinition = counterpart?.primaryType === "character" ? counterpart : { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.location-centauri", identityKey: "fixture.location-centauri", printedRace: "Centauri", printedAbilities: { diplomacy: 5, intrigue: 5, leadership: 0 } }; engine["deps"].catalog.set(peerDef.id, peerDef);
 const peer = injectCard(engine, NARN, peerDef, "support"); peer.marks = {};
 const fleetDef: CardDefinition = counterpart?.primaryType === "fleet" ? counterpart : { ...catalogMap().get("fixture.human.cruiser")!, id: "fixture.location-minbari-fleet", identityKey: "fixture.location-minbari-fleet", printedRace: "Minbari", printedAbilities: { military: 6 } }; engine["deps"].catalog.set(fleetDef.id, fleetDef); const fleet = injectCard(engine, HUMAN, fleetDef, "support"); fleet.marks = {};
 return { engine, definition, subject, sponsor, peer, peerDef, fleet, fleetDef };
}
export function enterLocation(s: ReturnType<typeof locationSetup>) { must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.subject.zone).toBe("support"); }
export function useLocation(s: ReturnType<typeof locationSetup>, target = s.peer.id) { must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, target)); }
export function locationFleetRating(s: ReturnType<typeof locationSetup>) { return currentAbility(s.engine.state, s.engine.state.instances[s.fleet.id], s.fleetDef, "military", s.engine["deps"].catalog); }
export function supportAmbassador(s: ReturnType<typeof locationSetup>, role: "support" | "oppose" | "leader" = "support") { const c = conflictFor(s.engine, factionOf(s.engine, HUMAN).ambassadorInstanceId!); c.commitments[0].role = role; return c; }
export function probeLocationAction(definition: CardDefinition, counterpart?: CardDefinition) {
 const s = locationSetup(definition.id, counterpart); enterLocation(s);
 if (definition.id === "owner:677" && counterpart?.primaryType === "character") { s.peer.controllerSeat = HUMAN; s.peer.zone = "innerCircle"; factionOf(s.engine, HUMAN).ambassadorInstanceId = s.peer.id; s.sponsor = s.peer; }
 if (counterpart?.primaryType === "aftermath") { const attached = injectCard(s.engine, HUMAN, counterpart, "support"); attached.attachedTo = definition.id === "owner:677" ? s.sponsor.id : s.peer.id; }
 const blocksIncrease = Boolean(counterpart?.primaryType === "aftermath" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing);
 if (definition.id === "owner:120") { const hand = Object.values(s.engine.state.instances).filter(card => card.ownerSeat === HUMAN && card.zone === "hand").length; useLocation(s); expect(s.subject.rotated).toBe(true); expect(Object.values(s.engine.state.instances).filter(card => card.ownerSeat === HUMAN && card.zone === "hand")).toHaveLength(hand + 1); }
 else if (definition.id === "owner:677") { supportAmbassador(s); const before = currentAbility(s.engine.state, s.sponsor, s.engine["deps"].catalog.get(s.sponsor.definitionId)!, "intrigue", s.engine["deps"].catalog); useLocation(s); expect(currentAbility(s.engine.state, s.sponsor, s.engine["deps"].catalog.get(s.sponsor.definitionId)!, "intrigue", s.engine["deps"].catalog)).toBe(before + (blocksIncrease ? 0 : 3)); }
 else if (definition.id === "owner:214") { const eligible = s.peerDef.printedRace === "Centauri" && currentAbility(s.engine.state, s.peer, s.peerDef, "leadership", s.engine["deps"].catalog) === 0; if (eligible) { useLocation(s); expect(currentAbility(s.engine.state, s.peer, s.peerDef, "leadership", s.engine["deps"].catalog)).toBe(blocksIncrease ? 0 : 3); } else expect(s.engine["actionOptions"](HUMAN).some(option => option.id === "activate:" + s.subject.id)).toBe(false); }
 else if (definition.id === "owner:1546") { const candidate = counterpart?.primaryType === "enhancement" ? counterpart : locationCard("owner:461"); const cost = s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate); s.subject.suppressed = true; const baseline = s.engine["sponsorCost"](factionOf(s.engine, HUMAN), candidate); s.subject.suppressed = false; expect(cost).toBe(baseline === "illegal" ? "illegal" : Math.ceil(baseline / 2)); }
 else { const c = conflictFor(s.engine, s.fleet.id, "military"); c.targetFactionSeat = HUMAN; if (counterpart?.primaryType === "conflict") { const sampled = injectCard(s.engine, HUMAN, counterpart, "support"); c.cardInstanceId = sampled.id; c.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"]; }
  const assertAura = () => { const boosted = locationFleetRating(s); s.subject.suppressed = true; const baseline = locationFleetRating(s); s.subject.suppressed = false; expect(boosted).toBe(baseline + (s.fleetDef.printedRace === "Minbari" ? 1 : 0)); }; assertAura(); s.engine.state.attackContext = { attackerId: s.peer.id, targetId: s.fleet.id, conflictId: c.id }; assertAura(); }

 return s;
}
