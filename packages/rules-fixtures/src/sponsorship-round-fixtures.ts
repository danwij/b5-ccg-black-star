import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

export const sponsorshipRoundIds = ["owner:846", "owner:1277", "owner:1693", "owner:167", "owner:138"];
export const roundCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function roundSetup(id: string, counterpart?: CardDefinition) {
  const definition = roundCard(id); const engine = startAction();
  const seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  if (definition.printedRace && definition.printedRace !== "Neutral") seat.race = definition.printedRace;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const sponsor = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]; sponsor.rotated = false;
  const peer = counterpart ? injectCard(engine, HUMAN, counterpart, "support") : sponsor;
  // Non-Corps factions need a Conspiracy Mark for the printed Psi Corps Fleet trait.
  if (id === "owner:138") sponsor.marks.conspiracy = 1;
  if (id === "owner:846") peer.marks.vorlon = 3;
  if (id === "owner:1277") seat.unrest = 4;
  return { engine, definition, subject, sponsor, peer };
}
export function sponsorRound(s: ReturnType<typeof roundSetup>) {
  must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
  for (let i = 0; i < 20 && s.engine.state.pending; i++) {
    const pending = s.engine.state.pending;
    if (pending.resume.flow === "action") break;
    must(play(s.engine, pending.chooserSeat, pending.resume.flow === "sponsor-pick" ? s.sponsor.id : "decline"));
  }
}
export function probeSponsorshipRound(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = roundSetup(definition.id, definition.id === "owner:846" ? counterpart : undefined);
  const human = factionOf(s.engine, HUMAN);
  const before = human.appliedInfluence; const unrest = human.unrest;
  sponsorRound(s); expect(s.subject.zone).toBe("support"); expect(s.sponsor.rotated).toBe(true);
  // Lyta costs 8 minus three Vorlon marks. Melat reduces character costs by one;
  // ready Underground Railroad reduces Neutral teep sponsorship by two (its printed text).
  if (definition.id === "owner:846") expect(human.appliedInfluence - before).toBe(counterpart?.id === "owner:896" ? 4 : counterpart?.id === "owner:1583" ? 3 : 5);
  if (definition.id === "owner:1277") expect(human.appliedInfluence - before).toBe(3);
  if (definition.id === "owner:1693") expect(human.unrest).toBe(unrest + 1);
  if (definition.id === "owner:167") {
    s.subject.printedDelta.military = 30;
    const peerDef = counterpart ?? catalogMap().get("fixture.narn.cruiser")!;
    const attacker = injectCard(s.engine, NARN, peerDef, "support"); attacker.marks = {};
    attacker.printedDelta.military = 2 - (peerDef.printedAbilities.military ?? 0);
    const conflict = conflictFor(s.engine, s.subject.id, "military");
    const outgoing = currentAbility(s.engine.state, attacker, peerDef, "military", catalogMap()) + 2 * (peerDef.printedMarks.strife ?? 0);
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    const damage = Math.max(0, outgoing - 1);
    expect(s.subject.normalDamage).toBe(damage);
    (s.engine as unknown as { beginReady(): void }).beginReady();
    expect(s.subject.normalDamage).toBe(damage > 0 ? damage + 1 : 0);
  }
  if (definition.id === "owner:138") {
    const peer = injectCard(s.engine, NARN, counterpart ?? catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, "intrigue");
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(conflict.commitments.find((entry) => entry.instanceId === s.subject.id)).toMatchObject({ sourceAbility: "military", asAbility: "military", role: "support" });
  }
  return s;
}
