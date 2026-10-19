import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { hasCharacterTrait } from "../../engine-kernel/src/stats";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const characterTimingIds = ["owner:731", "owner:791", "owner:845", "owner:841", "owner:814"];
export const timingCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function timingSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(), definition = timingCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  seat.race = definition.printedRace ?? "Human";
  const sponsor = engine.state.instances[seat.ambassadorInstanceId!];
  // The starting version enters through setup, never ordinary sponsorship.
  const subject = id === "owner:731" ? sponsor : injectCard(engine, HUMAN, definition, "hand");
  if (id === "owner:731") subject.definitionId = definition.id;
  subject.marks = {};
  const peerDef = counterpart?.primaryType === "character" ? counterpart : { ...catalogMap().get("fixture.narn.ambassador")!, id: "fixture.timing-peer", identityKey: "fixture.timing-peer", printedAbilities: { diplomacy: 12, intrigue: 12, leadership: 12 } };
  engine["deps"].catalog.set(peerDef.id, peerDef);
  const peer = injectCard(engine, id === "owner:841" ? HUMAN : NARN, peerDef, "innerCircle"); peer.marks = {};
  const fleetDef = counterpart?.primaryType === "fleet" ? counterpart : catalogMap().get("fixture.human.cruiser")!;
  const fleet = injectCard(engine, HUMAN, fleetDef, "support"); fleet.printedDelta.military = 30;
  return { engine, definition, subject, sponsor, peer, peerDef, fleet, fleetDef };
}
export function enterTiming(s: ReturnType<typeof timingSetup>) {
  if (s.definition.id === "owner:731") return;
  must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
  if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(s.subject.zone).toBe("support");
}
export function timingRating(s: ReturnType<typeof timingSetup>) { return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, "diplomacy", s.engine["deps"].catalog); }
export function activateTiming(s: ReturnType<typeof timingSetup>, target?: string) {
  must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id));
  if (target && s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, target));
}
export function probeCharacterTiming(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = timingSetup(definition.id, counterpart); enterTiming(s);
  if (definition.id === "owner:731") {
    activateTiming(s); s.engine["setTension"]("Minbari->Human", 4); expect(s.engine.state.tensions["Minbari->Human"]).toBe(2);
    s.engine["setTension"]("Narn->Human", 4); expect(s.engine.state.tensions["Narn->Human"]).toBe(4);
  } else if (definition.id === "owner:791") {
    s.subject.leaderOf = s.fleet.id; s.subject.rotated = true; s.fleet.normalDamage = 6;
    activateTiming(s); expect(s.subject.zone).toBe("discard"); expect(s.fleet.normalDamage).toBe(2);
  } else if (definition.id === "owner:845") {
    s.engine["addNormalDamage"](s.peer, 1);
    if (s.peerDef.printedRace !== "Narn") { expect(s.engine["activatedTargetLegal"](HUMAN, s.subject, { rotate: true, target: "character", targetPrintedRace: "Narn", ops: [] }, s.peer)).toBe(false); }
    else { activateTiming(s, s.peer.id); expect(s.peer.normalDamage === 4 || s.peer.neutralized).toBe(true); }
  } else if (definition.id === "owner:841") {
    const before = timingRating(s); s.subject.zone = "innerCircle";
    expect(timingRating(s)).toBe(hasCharacterTrait(s.peer, s.peerDef, "Pak'ma'ra") ? before : Math.max(0, before - 1));
  } else {
    expect(s.engine["sponsorshipRaceFactionCount"](HUMAN, "Non-Aligned")).toBe(2);
    expect(s.engine["sponsorshipRaceFactionCount"](NARN, "Non-Aligned")).toBe(1);
    // A supported typed sponsorship gate uses the override without fabricating a faction.
    const gated = { ...s.fleetDef, printedRace: "Non-Aligned", behaviorRefsByRuleset: { "published-original-v1": "fleet.security-centauri" } };
    expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), gated)).not.toBe("illegal");
    expect(s.engine["sponsorCost"](factionOf(s.engine, NARN), gated)).toBe("illegal");
  }
  return s;
}
