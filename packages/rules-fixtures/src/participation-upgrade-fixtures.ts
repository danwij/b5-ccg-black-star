import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { preDamageAbility } from "../../engine-kernel/src/stats";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const participationUpgradeIds = ["owner:248", "owner:595", "owner:620", "owner:932", "owner:1424"];
export const participationCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function participationSetup(id: string) {
  const s = factionStatSetup(id); s.seat.race = s.definition.printedRace ?? "Human";
  if(s.engine["psiCorpsCard"](s.definition))s.seat.psiCorps=true;
  const military = id !== "owner:595";
  const target = statPeer(s, "Narn", military && id !== "owner:620" ? "fleet" : "character", 20, NARN);
  const conflict = conflictFor(s.engine, target.id, military ? "military" : "diplomacy");
  conflict.initiatorSeat = NARN; conflict.targetFactionSeat = HUMAN;
  if (id === "owner:595") { conflict.targetCardId = target.id; conflict.targetCardGeneration = target.entryGeneration; }
  const host = id === "owner:932" ? injectCard(s.engine, HUMAN, participationCard("owner:1094"), "support") : s.subject;
  return { ...s, target, conflict, host };
}
export type ParticipationSetup = ReturnType<typeof participationSetup>;
export function enterParticipation(s: ParticipationSetup, mode = "opposition") {
  must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
  for (let i = 0; i < 8; i++) {
    const p = s.engine.state.pending;
    if (p?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    else if (p?.resume.flow === "fleet-mode") must(play(s.engine, HUMAN, mode));
    else if (p?.resume.flow === "attach-enhancement") must(play(s.engine, HUMAN, s.host.id));
    else break;
  }
  expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
}
export function opposeParticipation(s: ParticipationSetup, card = s.subject) {
  return chooseAction(s.engine, HUMAN, `oppose:${card.id}:${s.conflict.id}`);
}
export function probeParticipationUpgrade(id: string, counterpart?: CardDefinition) {
  const s = participationSetup(id);
  if (counterpart?.primaryType === "conflict") {
    enterParticipation(s);
    const peer = injectCard(s.engine, NARN, counterpart, "support"); s.conflict.cardInstanceId = peer.id;
    s.conflict.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"];
    const spec = getBehavior(s.conflict.behaviorId)?.conflict;
    s.conflict.type = spec?.conflictType ?? "diplomacy";
    const card = id === "owner:932" ? s.host : s.subject, definition = s.engine["deps"].catalog.get(card.definitionId)!;
    if(counterpart.id==="owner:1530"){s.conflict.targetCardId=null;s.conflict.targetFactionSeat=null;s.conflict.chosenParticipationAbilities=["intrigue","military"];s.conflict.alternateParticipationAbilities=["intrigue","military"];s.conflict.alternateOppositionAbilities=["intrigue","military"];}
    const ability = ["military", "diplomacy", "intrigue", "psi", "leadership"].includes(s.conflict.type)
      ? s.conflict.type as AbilityName
      : "diplomacy";
    // Thirdspace permits either printed ability, but is not an ordinary Military conflict.
    const hasAbility = counterpart.id === "owner:1530"
      ? (definition.printedAbilities.intrigue ?? 0) > 0 || (definition.printedAbilities.military ?? 0) > 0
      : (definition.printedAbilities[ability] ?? 0) > 0 || (id === "owner:620" && ability === "military");
    const traitAllowed = (!spec?.participationRequireBoldTrait || s.engine["effectiveBoldTraits"](card).some(trait => trait.toLowerCase().includes(spec.participationRequireBoldTrait!.toLowerCase()))) && (!spec?.participantAnyTraits || definition.primaryType==="character" && spec.participantAnyTraits.some(trait=>s.engine["effectiveBoldTraits"](card).some(actual=>actual.toLowerCase()===trait.toLowerCase())));
    if(spec?.opposeOnlyTargetRace)s.conflict.targetRace=s.engine.state.factions.find(seat=>seat.seatId===s.conflict.targetFactionSeat)!.race;
    const raceAllowed = (!spec?.participationRequireInitiatorRace || s.engine["race"](card)===s.engine.state.factions.find(f=>f.seatId===s.conflict.initiatorSeat)!.race) && (!spec?.participationRequireActorRaceFleets || (definition.primaryType === "fleet" && definition.printedRace === "Narn")) && (!spec?.opposeOnlyTargetRace || s.engine["race"](card)===s.conflict.targetRace);
    expect(opposeParticipation(s, card).ok).toBe(hasAbility && traitAllowed && raceAllowed);
    if (hasAbility && traitAllowed && raceAllowed) expect(s.engine.state.conflicts[0].commitments.some(entry => entry.instanceId === card.id)).toBe(true);
    return s;
  }
  if (counterpart && id === "owner:248") {
    enterParticipation(s, counterpart.primaryType === "character" ? "leadership" : "pre-attack");
    const peer = injectCard(s.engine, counterpart.primaryType === "character" ? HUMAN : NARN, counterpart, "support"); peer.marks = {};
    if (counterpart.primaryType === "fleet") { expect(s.engine["fleetPreludeDamage"](s.subject, peer)).toBe(1); s.subject.suppressed = true; expect(s.engine["fleetPreludeDamage"](s.subject, peer)).toBe(0); }
    else if (counterpart.primaryType === "character") {
      const leadership = statRating(s, peer, "leadership");
      expect(chooseAction(s.engine, HUMAN, `lead:${peer.id}:${s.subject.id}`).ok).toBe(leadership > 0);
      if (leadership > 0) { s.subject.suppressed = true; const before = preDamageAbility(s.engine.state, peer, counterpart, "leadership", s.engine["deps"].catalog); s.subject.suppressed = false; expect(preDamageAbility(s.engine.state, peer, counterpart, "leadership", s.engine["deps"].catalog)).toBe(before + 2); }
    }
    return s;
  }
  if (counterpart && id === "owner:620" && ["character", "fleet"].includes(counterpart.primaryType)) {
    enterParticipation(s); must(opposeParticipation(s));
    const peer = injectCard(s.engine, NARN, counterpart, "support"); peer.marks = {};
    const choices = ["psi", "leadership"].flatMap(ability => s.engine["abilityUseSources"](peer, ability as AbilityName).map(source => `${ability}:${source}`));
    if (!s.engine["cannotDeclareAttack"](peer, s.conflict) && !s.engine["cannotBeAttacked"](s.subject, peer)) {
      expect(s.engine["attackTargets"](peer, s.conflict).some(target => target.id === s.subject.id)).toBe(choices.length > 0);
      if (choices.length > 0) {
        must(chooseAction(s.engine, NARN, `attack:${peer.id}:${s.subject.id}:${s.conflict.id}`));
        if (choices.length > 1) expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(choices);
        else expect(s.conflict.commitments.some(entry => entry.instanceId === peer.id && entry.role === "attack")).toBe(true);
      }
    }
    return s;
  }
  if (id === "owner:932" && counterpart?.primaryType === "fleet") {
    const peer = injectCard(s.engine, HUMAN, counterpart, "support");
    const behavior = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.fleet;
    const eligible = !!behavior?.homeDefenseOnly && !/homeworld/i.test(counterpart.name) && !counterpart.boldTraits.some(t => /homeworld/i.test(t));
    expect(s.engine["enhancementHostLegal"](s.engine["behavior"](s.subject)!.enhancement, peer)).toBe(eligible);
    if (eligible) s.host.zone = "removed", s.host = peer; else peer.zone = "discard";
  }
  // Separate the counterparty observation from the stable, paid core command oracle.
  if (counterpart && ["character", "fleet"].includes(counterpart.primaryType) && id === "owner:595") {
    const peer = injectCard(s.engine, NARN, counterpart, "support"); peer.marks = {};
    expect(s.engine["cannotBeAttacked"](s.subject, peer)).toBe(counterpart.primaryType !== "character" || !s.engine["effectiveBoldTraits"](peer).some(t => /psi corps/i.test(t)));
  }
  s.conflict.behaviorId = "conflict.military";
  enterParticipation(s);
  if (id === "owner:932") {
    s.conflict.targetFactionSeat = NARN;
    must(opposeParticipation(s, s.host)); expect(s.subject.attachedTo).toBe(s.host.id);
  } else if (id === "owner:595") {
    const before = statRating(s); must(opposeParticipation(s)); expect(statRating(s)).toBe(before + 2); expect(statRating(s, s.subject, "psi")).toBe(6);
  } else if (id === "owner:620") {
    must(opposeParticipation(s)); const entry = s.conflict.commitments.find(c => c.instanceId === s.subject.id)!;
    expect(entry.sourceAbility).toBe("psi"); expect(entry.asAbility).toBe("psi"); expect(s.engine["contribution"](entry, s.conflict)).toBe(7);
  } else if (id === "owner:248") {
    must(opposeParticipation(s)); const entry = s.conflict.commitments.find(c => c.instanceId === s.subject.id)!;
    const before = s.engine["contribution"](entry, s.conflict); s.engine.state.phase = "resolution"; expect(s.engine["contribution"](entry, s.conflict)).toBe(before + 4);
  } else {
    must(opposeParticipation(s)); const peer = counterpart?.primaryType === "fleet" ? injectCard(s.engine, HUMAN, counterpart, "support") : statPeer(s, "Non-Aligned", "fleet", 20, HUMAN);
    s.conflict.commitments.push({ instanceId: peer.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "military", asAbility: "military", entryGeneration: peer.entryGeneration });
    expect(s.engine["coParticipantFleetResistance"](peer)).toBe(s.engine["race"](peer) === "Non-Aligned" ? 1 : 0);
  }
  return s;
}
export { HUMAN, NARN, must, play, chooseAction, injectCard, statPeer, statRating };
