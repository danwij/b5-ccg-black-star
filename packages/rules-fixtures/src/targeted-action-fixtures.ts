import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";
export const targetedActionIds = ["owner:843", "owner:963", "owner:1391", "owner:1630", "owner:1308"];
export const targetedCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function targetedSetup(id: string, counterpart?: CardDefinition) {
  const definition = targetedCard(id);
  const base = id === "owner:1308" ? (() => { const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 40; factionOf(engine, HUMAN).appliedInfluence = 0; return { engine, subject: injectCard(engine, HUMAN, definition, "hand"), definition }; })() : characterCountSetup(definition);
  const { engine, subject } = base; subject.marks = {};
  const peerDef = counterpart && counterpart.primaryType !== "conflict" && counterpart.primaryType !== "aftermath" ? counterpart : id === "owner:1630" ? targetedCard("owner:727") : catalogMap().get("fixture.narn.diplomat")!;
  const peer = injectCard(engine, NARN, peerDef, peerDef.primaryType === "agenda" ? "agenda" : "support"); peer.marks = { conspiracy: 2 };
  if (counterpart?.primaryType === "aftermath") { const attachment = injectCard(engine, NARN, counterpart, "support"); attachment.attachedTo = peer.id; }
  const conflict = conflictFor(engine, peer.id, "intrigue");
  if (id === "owner:843" && !["character", "fleet", "location"].includes(peerDef.primaryType)) conflict.commitments = [];
  if (counterpart?.primaryType === "conflict") { const card = injectCard(engine, HUMAN, counterpart, "support"); conflict.cardInstanceId = card.id; conflict.revealedCardId = card.id; }
  const supporter = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  if (id === "owner:1308") conflict.commitments.push({ instanceId: supporter.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "intrigue", asAbility: "intrigue" });
  return { ...base, engine, subject, definition, peer, peerDef, conflict, supporter };
}
export function intrigue(s: ReturnType<typeof targetedSetup>, id = s.peer.id) { const card = s.engine.state.instances[id]; return currentAbility(s.engine.state, card, catalogMap().get(card.definitionId)!, "intrigue", catalogMap()); }
export function useTargeted(s: ReturnType<typeof targetedSetup>, role: "support" | "oppose" = "oppose") {
  must(chooseAction(s.engine, HUMAN, `${s.definition.id === "owner:1308" ? "play" : "activate"}:${s.subject.id}`));
  if (s.engine.state.pending?.resume.flow === "target" || s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.definition.id === "owner:1308" || s.definition.id === "owner:963" ? s.conflict.id : s.peer.id));
  if (s.engine.state.pending?.resume.flow === "event-participant-role") must(play(s.engine, HUMAN, role));
}
export function probeTargetedAction(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = targetedSetup(definition.id, counterpart); const before = intrigue(s); const damage = s.peer.normalDamage;
  const markCount = s.engine["markTotal"](s.peer, "conspiracy");
  const qualifies = definition.id === "owner:1630" ? s.peerDef.boldTraits.some(trait => /Media/i.test(trait)) : definition.id === "owner:843" ? s.conflict.commitments.some(value => value.instanceId === s.peer.id) : definition.id === "owner:1391" ? s.peerDef.primaryType === "character" : true;
  if (!qualifies) {
    const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
    if (result.ok && s.engine.state.pending?.resume.flow === "activate-target") expect(s.engine.state.pending.options.some(option => option.id === s.peer.id)).toBe(false);
    expect(s.peer.normalDamage).toBe(damage); expect(intrigue(s)).toBe(before);
    if (definition.id === "owner:1630") { expect(s.peer.rotated).toBe(false); expect(s.peer.textSuppressions ?? []).toHaveLength(0); }
    return s;
  }
  useTargeted(s);
  if (definition.id === "owner:843") expect(s.peer.normalDamage).toBe(s.peer.neutralized ? 0 : damage + 1);
  if (definition.id === "owner:963") { expect(s.subject.zone).toBe("discard"); expect(s.subject.rotated).toBe(true); expect(s.conflict.status).toBe("canceled"); }
  if (definition.id === "owner:1630") {
    expect(s.peer.rotated).toBe(true);
    const protectedText = s.peerDef.irrevocable || getBehavior(s.peerDef.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotBeBlanked;
    expect(s.peer.textSuppressions?.length ?? 0).toBe(protectedText ? 0 : 1);
  }
  const blocked = counterpart?.primaryType === "aftermath" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing;
  if (definition.id === "owner:1391") expect(intrigue(s)).toBe(before + (blocked ? 0 : markCount));
  if (definition.id === "owner:1308") expect(intrigue(s)).toBe(before + (s.peerDef.primaryType === "character" && !blocked ? 1 : 0));
  return s;
}
