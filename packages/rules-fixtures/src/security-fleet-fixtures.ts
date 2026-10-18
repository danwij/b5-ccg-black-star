import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

export const securityFleetIds = ["owner:1303", "owner:1304", "owner:1305", "owner:1306", "owner:1662"];
export const securityCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function securitySetup(definition: CardDefinition, sponsor = true) {
  const engine = startAction();
  factionOf(engine, HUMAN).race = definition.printedRace!;
  factionOf(engine, NARN).race = definition.printedRace!;
  factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsorCard = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsorCard.rotated = false;
  if (definition.id === "owner:1662") sponsorCard.marks.vorlon = 3;
  if (sponsor) {
    must(chooseAction(engine, HUMAN, `sponsor:${subject.id}`));
    while (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, sponsorCard.id));
  }
  return { engine, subject, definition, sponsor: sponsorCard };
}
export function fleetMilitary(s: ReturnType<typeof securitySetup>) {
  return currentAbility(s.engine.state, s.engine.state.instances[s.subject.id], s.definition, "military", catalogMap());
}
export function probeSecurityFleet(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = securitySetup(definition); const { engine, subject } = s;
  expect(subject.zone).toBe("support");
  if (definition.id === "owner:1303" || definition.id === "owner:1306") {
    const peer = injectCard(engine, NARN, counterpart ?? catalogMap().get("fixture.narn.cruiser")!, "support");
    const type = definition.id === "owner:1303" ? "intrigue" : "diplomacy";
    const conflict = conflictFor(engine, peer.id, "military"); conflict.type = type;
    must(chooseAction(engine, HUMAN, `support:${subject.id}:${conflict.id}`));
    const commitment = conflict.commitments.find((entry) => entry.instanceId === subject.id)!;
    expect([commitment.sourceAbility, commitment.asAbility]).toEqual(["military", "military"]);
    expect(subject.rotated).toBe(true);
  } else if (definition.id === "owner:1304") {
    // More than one Human target keeps the server's selection decision observable.
    injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    const peerDef = counterpart ?? catalogMap().get("fixture.human.diplomat")!;
    const peer = injectCard(engine, NARN, peerDef, "support");
    must(chooseAction(engine, HUMAN, `activate:${subject.id}`));
    const allowed = peerDef.printedRace === "Human";
    expect(engine.state.pending?.options.some((option) => option.id === peer.id)).toBe(allowed);
    if (allowed) {
      must(play(engine, HUMAN, peer.id));
      expect(subject.rotated).toBe(true);
      expect(peer.normalDamage === 1 || peer.neutralized).toBe(true);
    } else {
      expect(play(engine, HUMAN, peer.id).ok).toBe(false);
      expect(engine.state.instances[subject.id].rotated).toBe(false);
    }
  } else if (definition.id === "owner:1305") {
    const base = fleetMilitary(s);
    const peer = injectCard(engine, NARN, counterpart ?? OWNER_POOL.find((card) => card.name === "Grey Council Fleet")!, "support");
    const named = (counterpart ?? catalogMap().get(peer.definitionId)!).name === "Grey Council Fleet";
    expect(fleetMilitary(s)).toBe(base + (named ? 2 : 0));
    peer.zone = "discard"; expect(fleetMilitary(s)).toBe(base);
  } else {
    const peer = injectCard(engine, HUMAN, counterpart ?? catalogMap().get("fixture.human.diplomat")!, "support");
    peer.marks = { vorlon: 3 }; s.sponsor.marks.vorlon = 0;
    expect(fleetMilitary(s)).toBe(10);
  }
  return s;
}
