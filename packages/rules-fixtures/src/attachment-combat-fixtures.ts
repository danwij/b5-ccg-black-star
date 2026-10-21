import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility, type CardInstance } from "@b5/engine-kernel";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const attachmentCombatIds = ["owner:160", "owner:453", "owner:1059", "owner:1276", "owner:1528"];
export const attachmentCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function attachmentSetup(id: string, counterpart?: CardDefinition) {
  const definition = attachmentCard(id);
  if (id === "owner:1276") {
    const s = characterCountSetup(definition); s.subject.marks = {};
    return { ...s, host: s.subject, actor: HUMAN };
  }
  const engine = startAction(); const actor = NARN;
  factionOf(engine, actor).influenceRating = 50; factionOf(engine, actor).appliedInfluence = 0;
  const sponsor = cards(engine.state, actor, "fixture.narn.ambassador")[0]; sponsor.rotated = false;
  const subject = injectCard(engine, actor, definition, "hand"); subject.marks = {};
  const type = id === "owner:453" || id === "owner:1528" ? "fleet" : "character";
  const sampled = counterpart?.primaryType === type ? injectCard(engine, actor, counterpart, "support") : undefined;
  if (sampled) sampled.marks = {};
  const racial = id === "owner:160" || id === "owner:453";
  const host = sampled && (!racial || counterpart?.printedRace === "Narn") ? sampled : cards(engine.state, actor, type === "fleet" ? "fixture.narn.cruiser" : "fixture.narn.ambassador")[0];
  host.zone = type === "fleet" ? "support" : "innerCircle"; host.faceDown = false;
  must(chooseAction(engine, actor, `sponsor:${subject.id}`));
  for (let i = 0; i < 20 && engine.state.pending; i++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "action") break;
    if (pending.resume.flow === "attach-enhancement" && sampled && racial && counterpart?.printedRace !== "Narn") expect(pending.options.some(o => o.id === sampled.id)).toBe(false);
    must(play(engine, pending.chooserSeat, pending.resume.flow === "sponsor-pick" ? sponsor.id : pending.kind === "response" ? "decline" : host.id));
  }
  expect(subject.attachedTo).toBe(host.id);
  return { engine, subject, host, sponsor, actor, definition };
}
export function attachedRating(s: ReturnType<typeof attachmentSetup>, ability: AbilityName) {
  return currentAbility(s.engine.state, s.engine.state.instances[s.host.id], catalogMap().get(s.host.definitionId)!, ability, catalogMap());
}
export function attackAttachment(s: ReturnType<typeof attachmentSetup>, reverse = false) {
  const fleet = catalogMap().get(s.host.definitionId)!.primaryType === "fleet";
  const peer = injectCard(s.engine, HUMAN === s.actor ? NARN : HUMAN, catalogMap().get(fleet ? "fixture.human.cruiser" : "fixture.human.ambassador")!, "support");
  const ability = fleet ? "military" as const : "diplomacy" as const;
  s.host.rotated = false; s.host.printedDelta[ability] = 4 - (catalogMap().get(s.host.definitionId)!.printedAbilities[ability] ?? 0);
  s.host.printedDelta.leadership = 30;
  peer.printedDelta[ability] = 6 - (catalogMap().get(peer.definitionId)!.printedAbilities[ability] ?? 0);
  peer.printedDelta.leadership = 40;
  const conflict = conflictFor(s.engine, reverse ? s.host.id : peer.id, ability);
  const attacker = reverse ? peer : s.host; const target = reverse ? s.host : peer;
  const initialAbility = currentAbility(s.engine.state, s.host, catalogMap().get(s.host.definitionId)!, ability, catalogMap());
  const result = chooseAction(s.engine, attacker.controllerSeat, `attack:${attacker.id}:${target.id}:${conflict.id}`);
  return { peer, conflict, result, initialAbility };
}
export function neutralizedTeep(s: ReturnType<typeof attachmentSetup>, definition?: CardDefinition): CardInstance {
  const def = definition?.primaryType === "character" ? definition : attachmentCard("owner:1276");
  const teep = injectCard(s.engine, s.actor, def, "support"); teep.marks = {};
  teep.neutralized = true; teep.neutralizedAtTurn = s.engine.state.turn; teep.neutralizedAtGeneration = teep.entryGeneration;
  return teep;
}
export function probeAttachmentCombat(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = attachmentSetup(definition.id, definition.id === "owner:1276" ? undefined : counterpart);
  if (definition.id === "owner:160") {
    const d = attachedRating(s, "diplomacy"), l = attachedRating(s, "leadership");
    s.subject.zone = "discard"; expect(attachedRating(s, "diplomacy")).toBe(d - 2); expect(attachedRating(s, "leadership")).toBe(l - 1);
  } else if (definition.id === "owner:1528") {
    const before = attachedRating(s, "military"); must(chooseAction(s.engine, s.actor, `return-enhancement:${s.subject.id}`));
    expect(s.subject.zone).toBe("hand"); expect(s.subject.attachedTo).toBeNull(); expect(attachedRating(s, "military")).toBe(before - 1);
  } else if (definition.id === "owner:1276") {
    const teep = neutralizedTeep(s, counterpart); const qualifies = (catalogMap().get(teep.definitionId)!.printedAbilities.psi ?? 0) > 0;
    const { peer, result } = attackAttachment(s); must(result); expect(peer.normalDamage).toBe(4 + (qualifies ? 2 : 0));
  } else {
    const { peer, result, initialAbility } = attackAttachment(s);
    if (!result.ok) {
      const flags = getBehavior(catalogMap().get(s.host.definitionId)!.behaviorRefsByRuleset["published-original-v1"])?.character;
      expect(Boolean(flags?.cannotAttack || flags?.participationRequiresOwnOrTargetedConflict)).toBe(true); return s;
    }
    if (definition.id === "owner:453") { expect(peer.normalDamage).toBe(5); expect(s.host.normalDamage).toBe(5); }
    else expect(peer.normalDamage).toBe(initialAbility + 3 + 2 * (catalogMap().get(s.host.definitionId)!.printedMarks.strife ?? 0));
  }
  return s;
}
